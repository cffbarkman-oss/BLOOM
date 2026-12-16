/**
 * Bounded latency histogram.
 *
 * `percentile()` in percentiles.ts keeps every sample. That is right for a test run and wrong for a
 * process that times orders all day. This histogram keeps a fixed array of counts instead, so its
 * memory does not grow with the number of samples, and two histograms can be merged.
 *
 * Inputs are integer microseconds from 0 to Number.MAX_SAFE_INTEGER (2^53 - 1). Anything else
 * throws: a negative, fractional or unsafe duration is a bug in the instrumentation, and recording
 * it would hide that bug behind a plausible number.
 *
 * Layout. Each value below 256 has its own bucket. Above that, every power-of-two range
 * [2^e, 2^(e+1)) for e = 8..52 is split into 128 equal buckets, so no bucket is wider than 1/128 of
 * its lowest value. That is 256 + 45 * 128 = 6,016 buckets, allocated once per histogram as one
 * Float64Array (47 KiB), whatever is recorded.
 *
 * Error bound. A percentile uses the same nearest rank as `percentile()`, then reports the highest
 * value of the bucket holding that rank, capped at the exact observed maximum. If t is what
 * `percentile()` returns for the same samples and r is what the histogram reports, then t <= r and
 * r - t < t / 128 (under 0.79%). Below 256 microseconds r equals t. The error only ever rounds up,
 * so a slow tail is never understated. The minimum and maximum are kept exactly.
 *
 * Merge. Merging adds the counts bucket by bucket and keeps the overall minimum and maximum. Counts
 * are integers and stay exact while the total stays below 2^53 samples, so merging is associative
 * and commutative: any grouping or order of the same histograms gives the same buckets, and the
 * same buckets as recording every sample into one histogram.
 */

const SUB_BUCKET_BITS = 7;
const SUB_BUCKETS = 2 ** SUB_BUCKET_BITS;
const TWO_POW_32 = 2 ** 32;

/** Buckets per histogram: 256 exact values, then 128 for each power of two from 2^8 to 2^52. */
export const LATENCY_HISTOGRAM_BUCKETS = 6_016;
/** Values below this many microseconds are kept exactly. */
export const LATENCY_HISTOGRAM_EXACT_BELOW_US = 2 * SUB_BUCKETS;
/** A reported percentile r and the exact one t satisfy t <= r < t * (1 + this). */
export const LATENCY_HISTOGRAM_RELATIVE_ERROR = 1 / SUB_BUCKETS;

export interface LatencyBucket {
  /** Lowest microsecond value the bucket holds (inclusive). */
  lowUs: number;
  /** Highest microsecond value the bucket holds (inclusive). */
  highUs: number;
  /** Samples recorded in the bucket. */
  count: number;
}

export interface LatencySummary {
  count: number;
  /** Exact smallest sample. */
  minUs: number;
  /** Percentiles within the stated relative error, rounded up. */
  p50Us: number;
  p95Us: number;
  p99Us: number;
  /** Exact largest sample. */
  maxUs: number;
}

export interface LatencyHistogram {
  /** Number of recorded samples. */
  readonly count: number;
  /** Exact smallest sample, or null while empty: no samples is not a zero latency. */
  readonly minUs: number | null;
  /** Exact largest sample, or null while empty. */
  readonly maxUs: number | null;
  /** Adds one sample: a nonnegative safe integer number of microseconds. Anything else throws. */
  record(us: number): void;
  /** Nearest-rank percentile for 0 < p <= 100, within the stated relative error and rounded up. */
  percentile(p: number): number;
  /** Count, exact min and max, and p50, p95 and p99. Throws while empty. */
  summary(): LatencySummary;
  /** Buckets holding at least one sample, in ascending order. */
  buckets(): LatencyBucket[];
}

interface Tally {
  readonly counts: Float64Array;
  total: number;
  min: number;
  max: number;
}

const contents = Symbol("latency histogram contents");
type Recorder = LatencyHistogram & { readonly [contents]: Tally };

function bitLength(us: number): number {
  const high = Math.floor(us / TWO_POW_32);
  return high > 0 ? 64 - Math.clz32(high) : 32 - Math.clz32(us);
}

/** Bucket of a checked sample. Division by a power of two and floor are exact below 2^53. */
function bucketOf(us: number): number {
  const shift = Math.max(0, bitLength(us) - SUB_BUCKET_BITS - 1);
  return shift * SUB_BUCKETS + Math.floor(us / 2 ** shift);
}

function boundsOf(bucket: number): { lowUs: number; highUs: number } {
  const shift = Math.max(0, Math.floor(bucket / SUB_BUCKETS) - 1);
  const mantissa = bucket - shift * SUB_BUCKETS;
  return { lowUs: mantissa * 2 ** shift, highUs: (mantissa + 1) * 2 ** shift - 1 };
}

/** Same rank rule as `percentile()` in percentiles.ts. */
function rankOf(p: number, total: number): number {
  if (total === 0) throw new Error("cannot take a percentile of no values");
  if (!Number.isFinite(p) || p <= 0 || p > 100) {
    throw new Error("percentile must be finite and within 0..100");
  }
  return Math.min(total, Math.max(1, Math.ceil((p / 100) * total)));
}

function valueAtRank(tally: Tally, rank: number): number {
  let seen = 0;
  for (let bucket = 0; bucket < LATENCY_HISTOGRAM_BUCKETS; bucket += 1) {
    seen += tally.counts[bucket]!;
    if (seen >= rank) return Math.min(boundsOf(bucket).highUs, tally.max);
  }
  throw new Error("histogram counts do not add up to its total");
}

function recorder(): Recorder {
  const tally: Tally = {
    counts: new Float64Array(LATENCY_HISTOGRAM_BUCKETS),
    total: 0,
    min: Number.POSITIVE_INFINITY,
    max: Number.NEGATIVE_INFINITY,
  };
  return {
    [contents]: tally,
    get count() {
      return tally.total;
    },
    get minUs() {
      return tally.total === 0 ? null : tally.min;
    },
    get maxUs() {
      return tally.total === 0 ? null : tally.max;
    },
    record(us) {
      if (!Number.isSafeInteger(us) || us < 0) {
        throw new Error("latency must be a nonnegative safe integer of microseconds");
      }
      // -0 passes the check above; count it as 0 so the minimum is never -0.
      const value = us === 0 ? 0 : us;
      const bucket = bucketOf(value);
      tally.counts[bucket] = tally.counts[bucket]! + 1;
      tally.total += 1;
      if (value < tally.min) tally.min = value;
      if (value > tally.max) tally.max = value;
    },
    percentile(p) {
      return valueAtRank(tally, rankOf(p, tally.total));
    },
    summary() {
      if (tally.total === 0) throw new Error("cannot summarize no values");
      return {
        count: tally.total,
        minUs: tally.min,
        p50Us: valueAtRank(tally, rankOf(50, tally.total)),
        p95Us: valueAtRank(tally, rankOf(95, tally.total)),
        p99Us: valueAtRank(tally, rankOf(99, tally.total)),
        maxUs: tally.max,
      };
    },
    buckets() {
      const filled: LatencyBucket[] = [];
      for (let bucket = 0; bucket < LATENCY_HISTOGRAM_BUCKETS; bucket += 1) {
        const count = tally.counts[bucket]!;
        if (count > 0) filled.push({ ...boundsOf(bucket), count });
      }
      return filled;
    },
  };
}

/** An empty histogram with its fixed bucket array already allocated. */
export function createLatencyHistogram(): LatencyHistogram {
  return recorder();
}

function tallyOf(part: LatencyHistogram): Tally {
  const tally = typeof part === "object" && part !== null ? (part as Partial<Recorder>)[contents] : undefined;
  if (tally === undefined) throw new Error("can only merge histograms made by createLatencyHistogram");
  return tally;
}

/**
 * A new histogram holding every sample of every part. The parts are not changed. Associative and
 * commutative; merging no parts gives an empty histogram.
 */
export function mergeLatencyHistograms(parts: readonly LatencyHistogram[]): LatencyHistogram {
  const merged = recorder();
  const into = merged[contents];
  for (const part of parts) {
    const from = tallyOf(part);
    for (let bucket = 0; bucket < LATENCY_HISTOGRAM_BUCKETS; bucket += 1) {
      into.counts[bucket] = into.counts[bucket]! + from.counts[bucket]!;
    }
    into.total += from.total;
    into.min = Math.min(into.min, from.min);
    into.max = Math.max(into.max, from.max);
  }
  return merged;
}
