/**
 * Pins for summarizeResampleCoverage over whole families of thin input.
 *
 * The sibling files pin single examples and full occupancy grids. This file sweeps four cases
 * where a coverage figure is easiest to get wrong: nothing observed, one sample, a run of missing
 * buckets of any length, and samples that arrive out of time order. Buckets out of order are refused.
 *
 * Every figure goes through `figures`, which refuses NaN, Infinity, fractions and a ratio outside
 * 0..10000 bps (0..1). Every bar is made up here. No network, no clock, no environment, no files.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeResampleCoverage, type ResampleCoverageSummary } from "../src/coverage-summary.js";
import { resampleOhlcv, type OhlcvBar, type ResampleOptions, type ResampleResult, type ResampledBucket } from "../src/resample.js";

const MINUTE = 60_000;
const DAY = 1_440;
const T0 = Date.UTC(2026, 11, 29, 0, 0, 0);
const BIG = 9_007_199_254_740_993n; // 2^53 + 1, which no double can hold

const NOTHING: ResampleCoverageSummary = {
  barCount: 0, gapCount: 0, partialCount: 0, totalBuckets: 0, totalVolume: 0n, gapRatioBps: null,
};

function sample(minute: number, volume: bigint): OhlcvBar {
  return { startMs: T0 + minute * MINUTE, open: 7n, high: 9n, low: 5n, close: 6n, volume };
}

/** Rolls minutes up by `factor`, over the first `minutes` after T0 when given. */
function rollUp(factor: number, minutes?: number): ResampleOptions {
  const options = { baseIntervalMs: MINUTE, targetIntervalMs: factor * MINUTE };
  return minutes === undefined ? options : { ...options, window: { startMs: T0, endMs: T0 + minutes * MINUTE } };
}

function around(buckets: ResampledBucket[]): ResampleResult {
  return {
    status: "resampled", baseIntervalMs: MINUTE, targetIntervalMs: MINUTE,
    coverage: { startMs: T0, endMs: T0 + buckets.length * MINUTE, from: "window" }, buckets,
  };
}

/** The summary, after checking that every figure in it is a usable number. */
function figures(result: ResampleResult, label: string): ResampleCoverageSummary {
  const summary = summarizeResampleCoverage(result);
  for (const key of ["barCount", "gapCount", "partialCount", "totalBuckets"] as const) {
    assert.ok(Number.isSafeInteger(summary[key]) && summary[key] >= 0, label + ": " + key);
  }
  assert.equal(summary.barCount + summary.gapCount, summary.totalBuckets, label);
  assert.ok(summary.partialCount <= summary.totalBuckets, label);
  const ratio = summary.gapRatioBps;
  if (summary.totalBuckets === 0) {
    assert.equal(ratio, null, label);
  } else {
    assert.ok(ratio !== null && Number.isSafeInteger(ratio) && ratio >= 0 && ratio <= 10_000, label + ": ratio " + String(ratio));
  }
  return summary;
}

function orderings<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, at) => orderings([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [item, ...rest]));
}

test("an empty series is unknown without a window and all gaps with one", () => {
  // A result that claims a range but lists no buckets is a contradiction, not an unknown.
  assert.throws(() => summarizeResampleCoverage(around([])), RangeError);
  for (const factor of [1, 2, 5, 60, DAY]) {
    // Nobody said what was watched, so there is no ratio at any interval.
    assert.deepEqual(figures(resampleOhlcv([], rollUp(factor)), "no window, factor " + factor), NOTHING);
    // A stated window was watched and held nothing, which is a known 100%.
    for (const buckets of [1, 2, 3, 7, 48]) {
      const label = buckets + " buckets, factor " + factor;
      assert.deepEqual(figures(resampleOhlcv([], rollUp(factor, buckets * factor)), label), {
        ...NOTHING, gapCount: buckets, totalBuckets: buckets, gapRatioBps: 10_000,
      }, label);
    }
  }
});

test("a sole sample fills exactly one bucket wherever it falls in the window", () => {
  // Written out: (buckets - 1) * 10000 / buckets, fraction dropped.
  const ratios = [[1, 0], [2, 5_000], [3, 6_666], [4, 7_500], [6, 8_333], [7, 8_571], [11, 9_090]] as const;
  for (const [buckets, gapRatioBps] of ratios) {
    const expected = { barCount: 1, gapCount: buckets - 1, partialCount: 0, totalBuckets: buckets, totalVolume: BIG, gapRatioBps };
    for (let minute = 0; minute < buckets * 5; minute += 1) {
      const label = "minute " + minute + " of " + buckets + " buckets";
      assert.deepEqual(figures(resampleOhlcv([sample(minute, BIG)], rollUp(5, buckets * 5)), label), expected, label);
    }
  }
});

test("a sole sample with no window has no gaps and is partial above its own interval", () => {
  for (const factor of [1, 2, 5, 60, DAY]) {
    for (const minute of [0, 1, 4, 59, DAY - 1]) {
      // The observed range is the sample itself, so a wider bucket always reaches outside it.
      const label = "minute " + minute + ", factor " + factor;
      assert.deepEqual(figures(resampleOhlcv([sample(minute, 0n)], rollUp(factor)), label), {
        barCount: 1, gapCount: 0, partialCount: factor === 1 ? 0 : 1, totalBuckets: 1, totalVolume: 0n, gapRatioBps: 0,
      }, label);
    }
  }
});

test("a longer run of missing buckets never lowers the ratio or reaches all gaps", () => {
  const seen = new Map<number, number>();
  let previous = -1;
  for (let missing = 0; missing <= 1_500; missing += 1) {
    const label = missing + " missing";
    const summary = figures(resampleOhlcv([sample(0, BIG), sample(missing + 1, 1n)], rollUp(1)), label);
    assert.equal(summary.barCount, 2, label);
    assert.equal(summary.gapCount, missing, label);
    assert.equal(summary.totalVolume, BIG + 1n, label);
    const ratio = summary.gapRatioBps!;
    assert.ok(ratio >= previous && ratio < 10_000, label + ": " + previous + " then " + ratio);
    previous = ratio;
    seen.set(missing, ratio);
  }
  // Written out: missing * 10000 / (missing + 2), fraction dropped.
  assert.deepEqual([0, 1, 2, 5, 98, 1_500].map((missing) => seen.get(missing)), [0, 3_333, 5_000, 7_142, 9_800, 9_986]);
});

test("a missing run gives the same figures wherever it sits in the window", () => {
  const minutes = 12;
  for (let missing = 1; missing < minutes; missing += 1) {
    for (let from = 0; from + missing <= minutes; from += 1) {
      const kept = Array.from({ length: minutes }, (_, minute) => minute).filter((minute) => minute < from || minute >= from + missing);
      const label = missing + " missing from minute " + from;
      assert.deepEqual(figures(resampleOhlcv(kept.map((minute) => sample(minute, 3n)), rollUp(1, minutes)), label), {
        barCount: minutes - missing, gapCount: missing, partialCount: 0, totalBuckets: minutes,
        totalVolume: 3n * BigInt(minutes - missing),
        gapRatioBps: [833, 1_666, 2_500, 3_333, 4_166, 5_000, 5_833, 6_666, 7_500, 8_333, 9_166][missing - 1]!,
      }, label);
    }
  }
});

test("samples in any arrival order give one coverage summary", () => {
  // Minutes 1, 2, 7, 21 and 33 in five minute buckets 0..6: buckets 0, 1, 4 and 6 are filled.
  const samples = [sample(1, BIG), sample(2, 20n), sample(7, 300n), sample(21, 4_000n), sample(33, 50_000n)];
  const orders = orderings(samples);
  assert.equal(orders.length, 120);
  for (const [at, order] of orders.entries()) {
    assert.deepEqual(figures(resampleOhlcv(order, rollUp(5)), "order " + at), {
      barCount: 4, gapCount: 3, partialCount: 2, totalBuckets: 7, totalVolume: BIG + 54_320n, gapRatioBps: 4_285,
    }, "order " + at);
  }
});

test("buckets count only in time order, and a refused list stays as it was", () => {
  const span = (minute: number, partial: boolean) => ({ startMs: T0 + minute * MINUTE, endMs: T0 + (minute + 1) * MINUTE, partial });
  const bar = (minute: number, volume: bigint, partial: boolean): ResampledBucket =>
    ({ kind: "bar", ...span(minute, partial), open: 7n, high: 9n, low: 5n, close: 6n, volume, sourceBars: 1, expectedSourceBars: 1 });
  const gap = (minute: number, partial: boolean): ResampledBucket => ({ kind: "gap", ...span(minute, partial) });
  const buckets = [bar(0, BIG, true), gap(1, false), bar(2, 5n, false), gap(3, false), bar(4, 70n, false), gap(5, true)];
  const orders = orderings(buckets);
  assert.equal(orders.length, 720);
  let accepted = 0;
  for (const [at, order] of orders.entries()) {
    const arrival = [...order];
    const label = "order " + at;
    if (order.every((bucket, position) => bucket === buckets[position])) {
      accepted += 1;
      assert.deepEqual(figures(around(order), label), {
        barCount: 3, gapCount: 3, partialCount: 2, totalBuckets: 6, totalVolume: BIG + 75n, gapRatioBps: 5_000,
      }, label);
    } else {
      assert.throws(() => summarizeResampleCoverage(around(order)), { name: "RangeError", message: /before the previous bucket/ }, label);
    }
    assert.equal(order.length, arrival.length);
    for (const [position, bucket] of arrival.entries()) {
      assert.equal(order[position], bucket, label + " position " + position);
    }
  }
  assert.equal(accepted, 1);
});

test("no write reaches the result, its bucket list or any bucket, even on refusal", () => {
  // Unlike a frozen input, this also catches a write that is undone later or skipped when frozen.
  const writes: string[] = [];
  const watch = <T extends object>(target: T, name: string): T => {
    const note = (action: string) => (_: T, key: unknown): boolean => {
      writes.push(action + " " + name + (typeof key === "string" ? "." + key : ""));
      return true;
    };
    return new Proxy(target, {
      set: note("set"), defineProperty: note("define"), deleteProperty: note("delete"),
      setPrototypeOf: note("prototype"),
    });
  };
  const watched = (result: ResampleResult, damage?: object): ResampleResult => {
    if (result.status === "empty") return watch(result, "result");
    const buckets = result.buckets.map((bucket, at) =>
      watch(damage !== undefined && at === result.buckets.length - 1 ? { ...bucket, ...damage } : bucket, "bucket " + at));
    return watch({ ...result, buckets: watch(buckets, "buckets") }, "result");
  };

  // Control: the recorder sees an in-place reorder and a field write.
  const control = watched(resampleOhlcv([sample(0, 1n), sample(2, 2n)], rollUp(1)));
  assert.ok(control.status === "resampled");
  control.buckets.reverse();
  control.buckets[0]!.partial = true;
  assert.ok(writes.includes("set buckets.0") && writes.includes("set bucket 0.partial"), writes.join(", "));
  writes.length = 0;

  const gappy = resampleOhlcv([sample(0, BIG), sample(11, 2n), sample(3, 1n)], rollUp(5));
  assert.deepEqual(figures(watched(resampleOhlcv([], rollUp(5))), "empty"), NOTHING);
  assert.deepEqual(figures(watched(gappy), "gappy"), {
    barCount: 2, gapCount: 1, partialCount: 1, totalBuckets: 3, totalVolume: BIG + 3n, gapRatioBps: 3_333,
  });
  assert.throws(() => summarizeResampleCoverage(watched(gappy, { volume: -1n })), RangeError);
  assert.throws(() => summarizeResampleCoverage(watched(gappy, { kind: "flat" })), TypeError);
  assert.deepEqual(writes, []);
});
