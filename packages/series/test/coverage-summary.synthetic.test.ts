/**
 * Synthetic tests for summarizeResampleCoverage.
 *
 * Every bar here is made up in the test. No network, no clock, no environment, no files.
 * Results come from the real resampleOhlcv where possible; hand-built results cover shapes
 * the resampler never emits (the fail-closed cases and very large bucket counts).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeResampleCoverage, type ResampleCoverageSummary } from "../src/coverage-summary.js";
import * as series from "../src/index.js";
import { resampleOhlcv, type OhlcvBar, type ResampleResult, type ResampledBucket } from "../src/resample.js";

const MINUTE = 60_000;
const FIVE = 5 * MINUTE;
const T0 = Date.UTC(2026, 11, 17, 12, 0, 0);
const OPTIONS = { baseIntervalMs: MINUTE, targetIntervalMs: FIVE };

function bar(minute: number, volume: bigint, price = 100n): OhlcvBar {
  return { startMs: T0 + minute * MINUTE, open: price, high: price + 2n, low: price - 1n, close: price + 1n, volume };
}

function gap(index: number, partial = false): ResampledBucket {
  return { kind: "gap", startMs: T0 + index * FIVE, endMs: T0 + (index + 1) * FIVE, partial };
}

function filledBar(index: number, volume: bigint, partial = false): ResampledBucket {
  return {
    kind: "bar", startMs: T0 + index * FIVE, endMs: T0 + (index + 1) * FIVE,
    open: 100n, high: 102n, low: 99n, close: 101n, volume, sourceBars: 5, expectedSourceBars: 5, partial,
  };
}

function handBuilt(buckets: ResampledBucket[]): ResampleResult {
  return {
    status: "resampled", baseIntervalMs: MINUTE, targetIntervalMs: FIVE,
    coverage: { startMs: T0, endMs: T0 + buckets.length * FIVE, from: "window" }, buckets,
  };
}

/** The item spec's reference formula: bigint floor division. */
function referenceBps(gaps: number, total: number): number {
  return Number((BigInt(gaps) * 10_000n) / BigInt(total));
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
    Object.freeze(value);
  }
  return value;
}

test("continuous bars: no gaps, ratio zero, exact volume", () => {
  const bars = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((minute) => bar(minute, BigInt(minute + 1) * 7n));
  const result = resampleOhlcv(bars, OPTIONS);
  const summary = summarizeResampleCoverage(result);
  assert.deepEqual(summary, {
    barCount: 2, gapCount: 0, partialCount: 0, totalBuckets: 2, totalVolume: 385n, gapRatioBps: 0,
  } satisfies ResampleCoverageSummary);
});

test("mixed bars and gaps: ratio floors to whole bps", () => {
  // Buckets 0 and 2 hold bars; bucket 1 (minutes 5..9) is a gap. 1/3 = 3333.33 bps, floored.
  const result = resampleOhlcv([bar(0, 11n), bar(3, 13n), bar(12, 17n)], OPTIONS);
  assert.equal(result.status, "resampled");
  const summary = summarizeResampleCoverage(result);
  assert.equal(summary.barCount, 2);
  assert.equal(summary.gapCount, 1);
  assert.equal(summary.totalBuckets, 3);
  assert.equal(summary.totalVolume, 41n);
  assert.equal(summary.gapRatioBps, 3333);
  // Coverage comes from the bars and ends at minute 13, so the last bucket is partial.
  assert.equal(summary.partialCount, 1);
});

test("two gaps of three floor to 6666, never round up", () => {
  const summary = summarizeResampleCoverage(handBuilt([gap(0), filledBar(1, 5n), gap(2)]));
  assert.equal(summary.gapRatioBps, 6666);
  assert.equal(summary.gapCount, 2);
  assert.equal(summary.barCount, 1);
});

test("all gaps: a window with no bars", () => {
  const result = resampleOhlcv([], { ...OPTIONS, window: { startMs: T0, endMs: T0 + 4 * FIVE } });
  const summary = summarizeResampleCoverage(result);
  assert.deepEqual(summary, {
    barCount: 0, gapCount: 4, partialCount: 0, totalBuckets: 4, totalVolume: 0n, gapRatioBps: 10_000,
  } satisfies ResampleCoverageSummary);
});

test("partial leading and trailing buckets are counted", () => {
  // Window minutes 2..13: bucket 0 starts before it and bucket 2 ends after it.
  const window = { startMs: T0 + 2 * MINUTE, endMs: T0 + 13 * MINUTE };
  const result = resampleOhlcv([bar(2, 3n), bar(12, 4n)], { ...OPTIONS, window });
  assert.equal(result.status, "resampled");
  if (result.status !== "resampled") return;
  assert.deepEqual(result.buckets.map((bucket) => [bucket.kind, bucket.partial]), [
    ["bar", true], ["gap", false], ["bar", true],
  ]);
  const summary = summarizeResampleCoverage(result);
  assert.equal(summary.partialCount, 2);
  assert.equal(summary.barCount, 2);
  assert.equal(summary.gapCount, 1);
  assert.equal(summary.totalVolume, 7n);
});

test("partial gap buckets count as partial too", () => {
  // Leading bucket is a partial gap, middle is a full bar, trailing is a partial gap.
  const window = { startMs: T0 + 3 * MINUTE, endMs: T0 + 12 * MINUTE };
  const result = resampleOhlcv([bar(5, 9n)], { ...OPTIONS, window });
  assert.equal(result.status, "resampled");
  if (result.status !== "resampled") return;
  assert.deepEqual(result.buckets.map((bucket) => [bucket.kind, bucket.partial]), [
    ["gap", true], ["bar", false], ["gap", true],
  ]);
  const summary = summarizeResampleCoverage(result);
  assert.equal(summary.partialCount, 2);
  assert.equal(summary.gapCount, 2);
  assert.equal(summary.gapRatioBps, 6666);
});

test("empty result: zero counts and a null ratio", () => {
  const result = resampleOhlcv([], OPTIONS);
  assert.equal(result.status, "empty");
  const summary = summarizeResampleCoverage(result);
  assert.deepEqual(summary, {
    barCount: 0, gapCount: 0, partialCount: 0, totalBuckets: 0, totalVolume: 0n, gapRatioBps: null,
  } satisfies ResampleCoverageSummary);
  // null means "no ratio", which is not the same as zero gaps.
  assert.notEqual(summary.gapRatioBps, 0);
});

test("resampled result with no buckets is refused", () => {
  const { status } = handBuilt([]);
  assert.equal(status, "resampled");
  // The resampler refuses an empty range, and any other range touches a bucket.
  assert.throws(() => summarizeResampleCoverage(handBuilt([])), { name: "RangeError", message: /coverage must be a nonempty range/ });
  const ranged = { ...handBuilt([gap(0), gap(1)]), buckets: [] };
  assert.throws(() => summarizeResampleCoverage(ranged), { name: "RangeError", message: /bucket count must be 2 for the coverage range, got 0/ });
});

test("volume above 2^53 sums exactly in bigint", () => {
  const big = 2n ** 53n + 1n;
  const result = resampleOhlcv([bar(0, big), bar(1, big), bar(7, big)], OPTIONS);
  const summary = summarizeResampleCoverage(result);
  assert.equal(summary.totalVolume, 27_021_597_764_222_979n);
  assert.equal(summary.totalVolume, big * 3n);
  // A float sum would lose the low bits; this proves the check above can tell.
  assert.notEqual(BigInt(Number(big) * 3), big * 3n);
});

test("very large volumes across many buckets stay exact", () => {
  const huge = 2n ** 200n + 12_345n;
  const buckets = [filledBar(0, huge), gap(1), filledBar(2, huge), filledBar(3, 1n)];
  const summary = summarizeResampleCoverage(handBuilt(buckets));
  assert.equal(summary.totalVolume, huge * 2n + 1n);
  assert.equal(summary.gapRatioBps, 2500);
});

test("gaps never become bars and add no volume", () => {
  const result = resampleOhlcv([bar(0, 5n), bar(20, 6n)], OPTIONS);
  assert.equal(result.status, "resampled");
  if (result.status !== "resampled") return;
  const kindsBefore = result.buckets.map((bucket) => bucket.kind);
  const summary = summarizeResampleCoverage(result);
  assert.deepEqual(result.buckets.map((bucket) => bucket.kind), kindsBefore);
  assert.equal(summary.gapCount, kindsBefore.filter((kind) => kind === "gap").length);
  assert.equal(summary.gapCount, 3);
  assert.equal(summary.totalVolume, 11n);
  // A gap carrying a stray volume field is still a gap: its volume is not summed.
  const stray = { ...gap(1), volume: 1_000n } as unknown as ResampledBucket;
  const strayed = summarizeResampleCoverage(handBuilt([filledBar(0, 5n), stray]));
  assert.equal(strayed.totalVolume, 5n);
  assert.equal(strayed.gapCount, 1);
});

test("input is not mutated and frozen input works", () => {
  const result = resampleOhlcv([bar(0, 5n), bar(12, 6n)], OPTIONS);
  const before = structuredClone(result);
  deepFreeze(result);
  const summary = summarizeResampleCoverage(result);
  assert.deepEqual(result, before);
  assert.equal(summary.totalBuckets, 3);
  // A second call over the same input gives the same answer.
  assert.deepEqual(summarizeResampleCoverage(result), summary);
});

test("ratio matches the bigint reference for every small split", () => {
  for (let total = 1; total <= 120; total += 1) {
    for (let gaps = 0; gaps <= total; gaps += 1) {
      const buckets: ResampledBucket[] = [];
      for (let index = 0; index < total; index += 1) {
        buckets.push(index < gaps ? gap(index) : filledBar(index, 1n));
      }
      const summary = summarizeResampleCoverage(handBuilt(buckets));
      assert.equal(summary.gapRatioBps, referenceBps(gaps, total), gaps + " of " + total);
    }
  }
});

test("one gap reaches one basis point at exactly ten thousand buckets", () => {
  for (const [total, expected] of [[9_999, 1], [10_000, 1], [10_001, 0]] as const) {
    const buckets = Array.from({ length: total }, (_, index) => (index === 0 ? gap(0) : filledBar(index, 1n)));
    assert.equal(summarizeResampleCoverage(handBuilt(buckets)).gapRatioBps, expected, "1 of " + total);
  }
});

test("ratio stays exact at a million buckets", () => {
  const total = 1_000_000;
  for (const gaps of [99, 999_999]) {
    const buckets: ResampledBucket[] = [];
    for (let index = 0; index < total; index += 1) buckets.push(index < gaps ? gap(index) : filledBar(index, 1n));
    const summary = summarizeResampleCoverage(handBuilt(buckets));
    assert.equal(summary.gapRatioBps, referenceBps(gaps, total), String(gaps));
    assert.equal(summary.barCount, total - gaps);
  }
});

test("unknown shapes are refused, not guessed", () => {
  const refuse = (value: unknown, kind: typeof TypeError | typeof RangeError, message: RegExp): void => {
    assert.throws(() => summarizeResampleCoverage(value as ResampleResult), (error: unknown) => {
      assert.ok(error instanceof kind, "wrong error class");
      assert.match((error as Error).message, message);
      return true;
    });
  };
  refuse(null, TypeError, /must be an object/);
  refuse("resampled", TypeError, /must be an object/);
  refuse({ status: "done", buckets: [] }, TypeError, /unknown resample status: done/);
  refuse({ status: "resampled" }, TypeError, /buckets array/);
  const holed: ResampledBucket[] = [gap(0)];
  holed[2] = gap(2);
  refuse(handBuilt(holed), TypeError, /bucket 1 is a hole/);
  refuse(handBuilt([gap(0), null as unknown as ResampledBucket]), TypeError, /bucket 1 is not an object/);
  refuse(handBuilt([{ ...gap(0), kind: "flat" } as unknown as ResampledBucket]), TypeError, /unknown kind: flat/);
  refuse(handBuilt([{ ...gap(0), partial: "no" } as unknown as ResampledBucket]), TypeError, /partial must be a boolean/);
  refuse(handBuilt([{ ...filledBar(0, 1n), volume: 5 } as unknown as ResampledBucket]), TypeError, /volume must be a bigint/);
  refuse(handBuilt([filledBar(0, 1n), filledBar(1, -1n)]), RangeError, /bucket 1 volume must be nonnegative/);
});

test("the package index re-exports the helper", () => {
  assert.equal(series.summarizeResampleCoverage, summarizeResampleCoverage);
});
