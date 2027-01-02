/**
 * Coverage summary for one `resampleOhlcv` result.
 *
 * Shows how much of a resampled range holds observed bars and how much is gap, before a chart
 * or report presents it. The rules:
 *
 * - A gap stays a gap. It is counted, never turned into a flat bar, and adds no volume.
 * - `totalVolume` is the exact bigint sum of the observed bars' volumes; nothing is rounded.
 * - `gapRatioBps` is floor(gapCount * 10000 / totalBuckets) as an exact integer. It is null
 *   when there are no buckets, because "no buckets" carries no ratio (it is not 0% gaps).
 * - `partialCount` counts buckets of either kind that are flagged as reaching outside the observed
 *   range. The flags are counted as given; `summarizeOhlcvResampleAudit` checks them.
 * - A malformed result is refused: an unknown status or bucket kind, a hole in the bucket array, a
 *   non-boolean `partial`, or a volume that is not a nonnegative bigint. Nothing is guessed or skipped.
 * - A result that contradicts itself is refused: an `empty` one that still carries buckets, or a
 *   bucket list other than the exact one `resampleOhlcv` builds for the reported range (its count, its
 *   order and its bucket times). Any figure from such a list would describe the wrong range.
 *
 * Each refusal is a `TypeError` or `RangeError` with a stable `reason`. A chart can branch on
 * `resampleCoverageRefusal(error)` to explain why it shows no coverage figure.
 *
 * `uncoveredMs` answers the same question for data without buckets: how much of a time range nobody observed.
 *
 * Pure: no clock, no I/O, input is not mutated.
 */
import { isResampleRange, positiveSafeInteger, RESAMPLE_MAX_BUCKETS, resampleGrid, type ResampleResult } from "./resample.js";

export interface ResampleCoverageSummary {
  /** Buckets holding at least one source bar. */
  barCount: number;
  /** Buckets with no source bar. Not zero-volume bars, and not evidence that nobody traded. */
  gapCount: number;
  /** Buckets (bars and gaps) that lie partly outside the observed range. */
  partialCount: number;
  /** barCount + gapCount. Zero for an `empty` result. */
  totalBuckets: number;
  /** Exact sum of the observed bars' volumes, in minor units. Gaps contribute nothing. */
  totalVolume: bigint;
  /** floor(gapCount * 10000 / totalBuckets); null when totalBuckets is 0. */
  gapRatioBps: number | null;
}

/** Why there is no coverage summary. Each value is stable, so a caller may branch on it. */
export type ResampleCoverageRefusalReason =
  /** Not a resample result: wrong type, unknown status, or no bucket list. */
  | "malformed-result"
  /** One bucket is a hole or has a field of the wrong type. */
  | "malformed-bucket"
  /** The status says nothing was observed, yet the result carries buckets. */
  | "empty-with-buckets"
  /** The intervals or the reported range are ones `resampleOhlcv` refuses. */
  | "invalid-coverage-range"
  /** A bucket starts at the same time as the previous one. */
  | "repeated-bucket"
  /** A bucket starts before the one ahead of it. */
  | "out-of-order-bucket"
  /** More or fewer buckets than the reported range touches. */
  | "bucket-count-mismatch"
  /** The count and order fit, but a bucket does not sit where the reported range puts it. */
  | "misplaced-bucket";

export interface ResampleCoverageRefusal {
  reason: ResampleCoverageRefusalReason;
  /** Position of the offending bucket in the result, or null when no single bucket is at fault. */
  position: number | null;
}

const REASONS: Readonly<Record<ResampleCoverageRefusalReason, true>> = Object.freeze({
  "malformed-result": true,
  "malformed-bucket": true,
  "empty-with-buckets": true,
  "invalid-coverage-range": true,
  "repeated-bucket": true,
  "out-of-order-bucket": true,
  "bucket-count-mismatch": true,
  "misplaced-bucket": true,
});

function refusal(error: TypeError | RangeError, reason: ResampleCoverageRefusalReason, position: number | null = null): Error {
  return Object.assign(error, { reason, position } satisfies ResampleCoverageRefusal);
}

function malformedBucket(position: number, what: string): Error {
  return refusal(new TypeError("bucket " + position + " " + what), "malformed-bucket", position);
}

/**
 * The reason and position carried by a thrown coverage refusal, or null for any other thrown
 * value. Null means "not a coverage refusal": let that error pass on.
 */
export function resampleCoverageRefusal(error: unknown): ResampleCoverageRefusal | null {
  if (!(error instanceof TypeError || error instanceof RangeError)) return null;
  const { reason, position } = error as { reason?: unknown; position?: unknown };
  if (typeof reason !== "string" || !Object.hasOwn(REASONS, reason)) return null;
  return { reason: reason as ResampleCoverageRefusalReason, position: typeof position === "number" ? position : null };
}

const BPS = 10_000;

/**
 * Exact floor(part * 10000 / whole) for integers 0 <= part <= whole.
 *
 * `whole` is a bucket count, so it is at most the maximum array length (2^32 - 1). Then
 * part * 10000 stays below 2^53, so the product, the remainder and the final quotient are all
 * exact in a double. The result equals Number((BigInt(part) * 10_000n) / BigInt(whole)).
 */
function computeFloorBps(part: number, whole: number): number {
  const scaled = part * BPS;
  return (scaled - (scaled % whole)) / whole;
}

/**
 * Count what a result's own bucket list holds, without comparing the list to the reported range.
 *
 * Only for `summarizeOhlcvResampleAudit`, which reports every contradiction as a finding of its own
 * and so needs the figures of a damaged list. Everyone else wants `summarizeResampleCoverage`.
 */
export function tallyResampleBuckets(result: ResampleResult): ResampleCoverageSummary {
  if (typeof result !== "object" || result === null) {
    throw refusal(new TypeError("resample result must be an object"), "malformed-result");
  }
  const { status, buckets } = result as { status?: unknown; buckets?: unknown };
  if (status === "empty") {
    if (buckets !== undefined && !Array.isArray(buckets)) {
      throw refusal(new TypeError("empty result carries buckets that are not an array"), "malformed-result");
    }
    if (buckets !== undefined && buckets.length > 0) {
      throw refusal(new RangeError("empty result still carries buckets: " + buckets.length), "empty-with-buckets");
    }
    return { barCount: 0, gapCount: 0, partialCount: 0, totalBuckets: 0, totalVolume: 0n, gapRatioBps: null };
  }
  if (status !== "resampled") {
    throw refusal(new TypeError("unknown resample status: " + String(status)), "malformed-result");
  }
  if (!Array.isArray(buckets)) {
    throw refusal(new TypeError("resampled result must carry a buckets array"), "malformed-result");
  }

  let barCount = 0;
  let gapCount = 0;
  let partialCount = 0;
  let totalVolume = 0n;
  for (let position = 0; position < buckets.length; position += 1) {
    // A hole is not a bucket the resampler produced, so it is refused rather than skipped.
    if (!Object.hasOwn(buckets, position)) throw malformedBucket(position, "is a hole in a sparse array");
    const bucket: unknown = buckets[position];
    if (typeof bucket !== "object" || bucket === null) throw malformedBucket(position, "is not an object");
    const { kind, partial } = bucket as { kind?: unknown; partial?: unknown };
    if (typeof partial !== "boolean") throw malformedBucket(position, "partial must be a boolean");
    if (kind === "bar") {
      const volume = (bucket as { volume?: unknown }).volume;
      if (typeof volume !== "bigint") throw malformedBucket(position, "volume must be a bigint in minor units");
      if (volume < 0n) {
        throw refusal(new RangeError("bucket " + position + " volume must be nonnegative"), "malformed-bucket", position);
      }
      barCount += 1;
      totalVolume += volume;
    } else if (kind === "gap") {
      gapCount += 1;
    } else {
      throw malformedBucket(position, "has unknown kind: " + String(kind));
    }
    if (partial) partialCount += 1;
  }

  const totalBuckets = barCount + gapCount;
  return {
    barCount,
    gapCount,
    partialCount,
    totalBuckets,
    totalVolume,
    gapRatioBps: totalBuckets === 0 ? null : computeFloorBps(gapCount, totalBuckets),
  };
}

/**
 * Refuse a bucket list other than the one `resampleOhlcv` builds for the range.
 *
 * A repeated or out-of-order bucket is named before a wrong count, because it is the closer cause:
 * one bucket sent twice also makes the list one too long.
 */
function requireReportedGrid(result: Extract<ResampleResult, { status: "resampled" }>): void {
  const { baseIntervalMs, targetIntervalMs, coverage, buckets } = result;
  if (!positiveSafeInteger(baseIntervalMs) || !positiveSafeInteger(targetIntervalMs) || targetIntervalMs % baseIntervalMs !== 0) {
    throw refusal(new RangeError("target interval must be a whole multiple of the base interval, and both positive safe integers"), "invalid-coverage-range");
  }
  if (typeof coverage !== "object" || coverage === null) {
    throw refusal(new TypeError("resampled result must carry a coverage object"), "malformed-result");
  }
  const { startMs: fromMs, endMs: toMs } = coverage;
  if (!isResampleRange(fromMs, toMs, baseIntervalMs)) {
    throw refusal(new RangeError("coverage must be a nonempty range with both ends on base interval boundaries"), "invalid-coverage-range");
  }
  const { firstStartMs, lastEndMs, bucketCount } = resampleGrid(fromMs, toMs, targetIntervalMs);
  if (!Number.isSafeInteger(lastEndMs) || bucketCount > RESAMPLE_MAX_BUCKETS) {
    throw refusal(new RangeError("coverage touches more buckets than a resample result can hold"), "invalid-coverage-range");
  }

  let previousMs = -1;
  let misplaced: number | null = null;
  for (let position = 0; position < buckets.length; position += 1) {
    const { startMs, endMs } = buckets[position]!;
    if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs)) {
      throw malformedBucket(position, "startMs and endMs must be safe integers");
    }
    if (position > 0 && startMs === previousMs) {
      throw refusal(new RangeError("bucket " + position + " repeats the start time " + startMs), "repeated-bucket", position);
    }
    if (position > 0 && startMs < previousMs) {
      throw refusal(new RangeError("bucket " + position + " starts at " + startMs + ", before the previous bucket at " + previousMs), "out-of-order-bucket", position);
    }
    previousMs = startMs;
    const expectedMs = firstStartMs + position * targetIntervalMs;
    if (misplaced === null && (startMs !== expectedMs || endMs !== expectedMs + targetIntervalMs)) misplaced = position;
  }
  if (buckets.length !== bucketCount) {
    throw refusal(new RangeError("bucket count must be " + bucketCount + " for the coverage range, got " + buckets.length), "bucket-count-mismatch");
  }
  if (misplaced !== null) {
    throw refusal(new RangeError("bucket " + misplaced + " does not sit where the coverage range puts it"), "misplaced-bucket", misplaced);
  }
}

/**
 * Count observed bars, gaps and partial buckets in a resample result, and sum its volume.
 *
 * An `empty` result (no bars and no window) gives zero counts and a null gap ratio. A malformed
 * or self-contradicting result is refused; `resampleCoverageRefusal` reads the reason.
 */
export function summarizeResampleCoverage(result: ResampleResult): ResampleCoverageSummary {
  const summary = tallyResampleBuckets(result);
  if (result.status === "resampled") requireReportedGrid(result);
  return summary;
}

/** Half-open time `[startMs, endMs)` in which everything was observed. */
export interface ObservedRange {
  readonly startMs: number;
  readonly endMs: number;
}

/**
 * How many milliseconds of `range` nobody observed. The observed ranges may overlap, touch and come in any order.
 * Every range must pass `isResampleRange`, except that `range` may start before the epoch.
 */
export function uncoveredMs(observed: readonly ObservedRange[], range: ObservedRange): number {
  let missing = 0;
  let reachedMs = range.startMs;
  for (const { startMs, endMs } of [...observed].sort((a, b) => a.startMs - b.startMs)) {
    if (startMs >= range.endMs) break;
    missing += Math.max(0, startMs - reachedMs);
    reachedMs = Math.max(reachedMs, endMs);
  }
  return missing + Math.max(0, range.endMs - reachedMs);
}
