/**
 * Conservation audit of a `resampleOhlcv` result against its claimed source bars.
 *
 * A chart, a cached rollup or a result that came over the wire should be checkable against
 * the exact minute bars it was built from. This helper recomputes every bucket from the source
 * bars independently and reports each place where the result loses, invents or moves value:
 *
 * - Volume: each bar bucket's volume must equal the exact bigint sum of the source volumes
 *   inside `[startMs, endMs)`. A gap holds no source bar. Every source bar is counted by exactly
 *   one bucket. A bar counted by k buckets gives one finding that carries k, never one per claim,
 *   so overlapping buckets in an untrusted result cannot multiply the findings. Only the output is
 *   bounded: time still grows with the number of bars each bucket spans.
 * - Envelope: each bar bucket's high must be >= the highest source high and its low must be <=
 *   the lowest of the source lows. A breach (`high-below-source`, `low-above-source`) means a traded
 *   price is hidden. A wider envelope (`high-above-source`, `low-below-source`) is reported too,
 *   since it invents a price that never traded.
 * - Open, close and source counts must match the first bar, the last bar and the number of bars.
 * - Grid: status, coverage, bucket bounds, `partial` and `expectedSourceBars` must match what
 *   `resampleOhlcv` gives for these bars, intervals and window, when the result names one.
 * - The coverage figures count what the result's own bucket list holds, by the same rules as
 *   `summarizeResampleCoverage`, so gaps stay gaps: they are counted, never filled, and add no
 *   volume. That function refuses a list that contradicts the reported range. The audit reports
 *   each contradiction as a finding instead. Its figures may then not describe that range.
 *
 * Fail closed. Source bars `resampleOhlcv` refuses (misaligned, duplicate, inconsistent, outside
 * the result's window) throw its `ResampleError`. A result shape the resampler could never
 * produce, such as an `empty` result with buckets, throws a `TypeError` or `RangeError`. An empty
 * audit is not "safe": it says only that nothing was observed.
 *
 * Pure: no clock, no I/O, inputs are not mutated.
 */
import { tallyResampleBuckets, type ResampleCoverageSummary } from "./coverage-summary.js";
import { resampleOhlcv, type OhlcvBar, type ResampleOptions, type ResampleResult } from "./resample.js";

export type ResampleAuditFindingCode =
  // Result level: the result does not describe the range the source bars give.
  | "status-mismatch"
  | "coverage-start-mismatch"
  | "coverage-end-mismatch"
  | "bucket-count-mismatch"
  // Bucket grid: the bucket is not where, or not flagged as, the resampler would put it.
  | "bucket-bounds-mismatch"
  | "partial-mismatch"
  | "expected-count-mismatch"
  // Conservation: the bucket loses, invents or moves value.
  | "gap-holds-source"
  | "bar-without-source"
  | "volume-mismatch"
  | "high-below-source"
  | "low-above-source"
  | "high-above-source"
  | "low-below-source"
  | "open-mismatch"
  | "close-mismatch"
  | "source-count-mismatch"
  // Source level: a source bar that no bucket counts, or that two or more buckets count.
  | "source-double-counted"
  | "source-unbucketed";

export interface ResampleAuditFinding {
  code: ResampleAuditFindingCode;
  /** `result`: the whole result. `bucket`: one bucket of it. `source`: one source bar. */
  subject: "result" | "bucket" | "source";
  /** Bucket position in the result, or source bar position in the caller's input; null for `result`. */
  position: number | null;
  /**
   * What the source bars give. Prices and volume in minor units; bucket bounds as "start..end" ms.
   * `source-double-counted`: 1. `source-unbucketed`: the bar's start in ms.
   */
  expected: bigint | number | boolean | string | null;
  /** What the audited result says. `source-double-counted`: how many buckets count the bar. */
  actual: bigint | number | boolean | string | null;
}

export interface OhlcvResampleAudit {
  /** Status of the audited result. */
  status: ResampleResult["status"];
  /** What the audited bucket list holds. With findings present it may not describe the reported range. */
  coverage: ResampleCoverageSummary;
  /** Source bars supplied. */
  sourceBars: number;
  /** Exact sum of the source bars' volumes, in minor units. */
  sourceVolume: bigint;
  /** `coverage.totalVolume - sourceVolume`. Zero does not prove conservation: value can move between buckets. */
  volumeDelta: bigint;
  /** No bucket loses, invents or moves volume; every source bar is counted exactly once. */
  volumeConserved: boolean;
  /** Every source bar's price range lies inside one bar bucket's low..high, and no bar is invented. */
  envelopeConserved: boolean;
  /** No finding at all: the result is exactly what these source bars give. */
  exact: boolean;
  /** Every finding, result level first, then by bucket position, then by source time (at most one per source bar). */
  findings: ResampleAuditFinding[];
}

/** Findings that mean volume was lost, invented or moved. */
const VOLUME_CODES: readonly ResampleAuditFindingCode[] = [
  "status-mismatch", "gap-holds-source", "volume-mismatch", "source-double-counted", "source-unbucketed",
];

/** Findings that mean a source price lies outside every bar's envelope, or a bar has no source. */
const ENVELOPE_CODES: readonly ResampleAuditFindingCode[] = [
  "status-mismatch", "gap-holds-source", "bar-without-source", "high-below-source", "low-above-source", "source-unbucketed",
];

interface PlacedBar {
  bar: OhlcvBar;
  /** Position in the caller's input. */
  position: number;
}

function requireSafeInteger(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new TypeError(what + " must be a safe integer");
  }
  return value;
}

function requireBigint(value: unknown, what: string): bigint {
  if (typeof value !== "bigint") {
    throw new TypeError(what + " must be a bigint in minor units");
  }
  return value;
}

/** First position in `sorted` whose bar starts at or after `startMs`. */
function lowerBound(sorted: readonly PlacedBar[], startMs: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]!.bar.startMs < startMs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The window the audited result names, so the reference resample covers the same range. */
function referenceOptions(result: ResampleResult): ResampleOptions {
  const options: ResampleOptions = { baseIntervalMs: result.baseIntervalMs, targetIntervalMs: result.targetIntervalMs };
  if (result.status !== "resampled") return options;
  const coverage: unknown = result.coverage;
  if (typeof coverage !== "object" || coverage === null) {
    throw new TypeError("resampled result must carry a coverage object");
  }
  const { startMs, endMs, from } = coverage as { startMs?: unknown; endMs?: unknown; from?: unknown };
  requireSafeInteger(startMs, "coverage startMs");
  requireSafeInteger(endMs, "coverage endMs");
  if (from === "window") return { ...options, window: { startMs: startMs as number, endMs: endMs as number } };
  if (from !== "bars") throw new TypeError("unknown coverage source: " + String(from));
  return options;
}

/**
 * Audit `result` against the source `bars` it claims to resample.
 *
 * Returns every finding instead of stopping at the first one, so a caller can show what is wrong
 * where. `exact` is true only when the result is bucket for bucket what `resampleOhlcv` would
 * build from these bars and every bucket's values are recomputed and equal.
 */
export function summarizeOhlcvResampleAudit(bars: readonly OhlcvBar[], result: ResampleResult): OhlcvResampleAudit {
  // Shape checks first: status, bucket array, holes, kinds, partial flags and bar volumes.
  const coverage = tallyResampleBuckets(result);
  // Validates every source bar and both intervals, and gives the bucket grid the result must match.
  const reference = resampleOhlcv(bars, referenceOptions(result));

  const sorted: PlacedBar[] = [];
  let sourceVolume = 0n;
  for (let position = 0; position < bars.length; position += 1) {
    const bar = bars[position]!;
    sorted.push({ bar, position });
    sourceVolume += bar.volume;
  }
  sorted.sort((a, b) => a.bar.startMs - b.bar.startMs);

  const findings: ResampleAuditFinding[] = [];
  const resultFinding = (code: ResampleAuditFindingCode, expected: ResampleAuditFinding["expected"], actual: ResampleAuditFinding["actual"]): void => {
    findings.push({ code, subject: "result", position: null, expected, actual });
  };

  if (reference.status !== result.status) {
    resultFinding("status-mismatch", reference.status, result.status);
  }
  const auditedBuckets = result.status === "resampled" ? result.buckets : [];
  const referenceBuckets = reference.status === "resampled" ? reference.buckets : [];
  if (result.status === "resampled" && reference.status === "resampled") {
    if (result.coverage.startMs !== reference.coverage.startMs) {
      resultFinding("coverage-start-mismatch", reference.coverage.startMs, result.coverage.startMs);
    }
    if (result.coverage.endMs !== reference.coverage.endMs) {
      resultFinding("coverage-end-mismatch", reference.coverage.endMs, result.coverage.endMs);
    }
  }
  if (auditedBuckets.length !== referenceBuckets.length) {
    resultFinding("bucket-count-mismatch", referenceBuckets.length, auditedBuckets.length);
  }

  // How many buckets, gaps included, count each source bar. Reported once per bar after the loop.
  const claims: number[] = sorted.map(() => 0);
  for (let position = 0; position < auditedBuckets.length; position += 1) {
    const bucket = auditedBuckets[position]!;
    const where = "bucket " + position;
    const at = (code: ResampleAuditFindingCode, expected: ResampleAuditFinding["expected"], actual: ResampleAuditFinding["actual"]): void => {
      findings.push({ code, subject: "bucket", position, expected, actual });
    };
    const startMs = requireSafeInteger(bucket.startMs, where + " startMs");
    const endMs = requireSafeInteger(bucket.endMs, where + " endMs");

    const expectedBucket = referenceBuckets[position];
    if (expectedBucket !== undefined) {
      if (startMs !== expectedBucket.startMs || endMs !== expectedBucket.endMs) {
        at("bucket-bounds-mismatch", expectedBucket.startMs + ".." + expectedBucket.endMs, startMs + ".." + endMs);
      }
      if (bucket.partial !== expectedBucket.partial) {
        at("partial-mismatch", expectedBucket.partial, bucket.partial);
      }
    }

    // Source bars inside [startMs, endMs). An inverted bucket holds none.
    const first = lowerBound(sorted, startMs);
    const last = Math.max(first, lowerBound(sorted, endMs));
    for (let source = first; source < last; source += 1) claims[source]! += 1;
    const held = last - first;

    if (bucket.kind === "gap") {
      if (held > 0) at("gap-holds-source", 0, held);
      continue;
    }

    const open = requireBigint(bucket.open, where + " open");
    const high = requireBigint(bucket.high, where + " high");
    const low = requireBigint(bucket.low, where + " low");
    const close = requireBigint(bucket.close, where + " close");
    const volume = bucket.volume;
    const sourceCount = requireSafeInteger(bucket.sourceBars, where + " sourceBars");
    const expectedCount = requireSafeInteger(bucket.expectedSourceBars, where + " expectedSourceBars");
    if (low > high) {
      throw new RangeError(where + " low must not exceed high");
    }
    if (expectedCount !== result.targetIntervalMs / result.baseIntervalMs) {
      at("expected-count-mismatch", result.targetIntervalMs / result.baseIntervalMs, expectedCount);
    }

    if (held === 0) {
      at("bar-without-source", 0, sourceCount);
      if (volume !== 0n) at("volume-mismatch", 0n, volume);
      continue;
    }

    const head = sorted[first]!.bar;
    let maxHigh = head.high;
    let minLow = head.low;
    let sum = 0n;
    for (let source = first; source < last; source += 1) {
      const bar = sorted[source]!.bar;
      if (bar.high > maxHigh) maxHigh = bar.high;
      if (bar.low < minLow) minLow = bar.low;
      sum += bar.volume;
    }
    const tail = sorted[last - 1]!.bar;
    if (volume !== sum) at("volume-mismatch", sum, volume);
    if (high < maxHigh) at("high-below-source", maxHigh, high);
    if (low > minLow) at("low-above-source", minLow, low);
    if (high > maxHigh) at("high-above-source", maxHigh, high);
    if (low < minLow) at("low-below-source", minLow, low);
    if (open !== head.open) at("open-mismatch", head.open, open);
    if (close !== tail.close) at("close-mismatch", tail.close, close);
    if (sourceCount !== held) at("source-count-mismatch", held, sourceCount);
  }

  for (let source = 0; source < sorted.length; source += 1) {
    const { bar, position } = sorted[source]!;
    const count = claims[source]!;
    if (count === 0) {
      findings.push({ code: "source-unbucketed", subject: "source", position, expected: bar.startMs, actual: null });
    } else if (count > 1) {
      findings.push({ code: "source-double-counted", subject: "source", position, expected: 1, actual: count });
    }
  }

  return {
    status: result.status,
    coverage,
    sourceBars: sorted.length,
    sourceVolume,
    volumeDelta: coverage.totalVolume - sourceVolume,
    volumeConserved: !findings.some((finding) => VOLUME_CODES.includes(finding.code)),
    envelopeConserved: !findings.some((finding) => ENVELOPE_CODES.includes(finding.code)),
    exact: findings.length === 0,
    findings,
  };
}
