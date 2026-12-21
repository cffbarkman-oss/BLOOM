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
 * - `partialCount` counts buckets of either kind that reach outside the observed range.
 * - Input that the resampler could never produce is refused with a `TypeError` or `RangeError`:
 *   an unknown status or bucket kind, a hole in the bucket array, a non-boolean `partial`, or a
 *   volume that is not a nonnegative bigint. Nothing is guessed or skipped.
 *
 * Pure: no clock, no I/O, input is not mutated.
 */
import type { ResampleResult } from "./resample.js";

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
 * Count observed bars, gaps and partial buckets in a resample result, and sum its volume.
 *
 * An `empty` result (no bars and no window) gives zero counts and a null gap ratio.
 */
export function summarizeResampleCoverage(result: ResampleResult): ResampleCoverageSummary {
  if (typeof result !== "object" || result === null) {
    throw new TypeError("resample result must be an object");
  }
  const status: unknown = result.status;
  if (status === "empty") {
    return { barCount: 0, gapCount: 0, partialCount: 0, totalBuckets: 0, totalVolume: 0n, gapRatioBps: null };
  }
  if (status !== "resampled") {
    throw new TypeError("unknown resample status: " + String(status));
  }
  const buckets: unknown = (result as { buckets?: unknown }).buckets;
  if (!Array.isArray(buckets)) {
    throw new TypeError("resampled result must carry a buckets array");
  }

  let barCount = 0;
  let gapCount = 0;
  let partialCount = 0;
  let totalVolume = 0n;
  for (let position = 0; position < buckets.length; position += 1) {
    // A hole is not a bucket the resampler produced, so it is refused rather than skipped.
    if (!Object.hasOwn(buckets, position)) {
      throw new TypeError("bucket " + position + " is a hole in a sparse array");
    }
    const bucket: unknown = buckets[position];
    if (typeof bucket !== "object" || bucket === null) {
      throw new TypeError("bucket " + position + " is not an object");
    }
    const { kind, partial } = bucket as { kind?: unknown; partial?: unknown };
    if (typeof partial !== "boolean") {
      throw new TypeError("bucket " + position + " partial must be a boolean");
    }
    if (kind === "bar") {
      const volume = (bucket as { volume?: unknown }).volume;
      if (typeof volume !== "bigint") {
        throw new TypeError("bucket " + position + " volume must be a bigint in minor units");
      }
      if (volume < 0n) {
        throw new RangeError("bucket " + position + " volume must be nonnegative");
      }
      barCount += 1;
      totalVolume += volume;
    } else if (kind === "gap") {
      gapCount += 1;
    } else {
      throw new TypeError("bucket " + position + " has unknown kind: " + String(kind));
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
