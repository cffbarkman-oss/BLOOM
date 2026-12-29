/**
 * Edge tests for summarizeResampleCoverage, next to the main cases in
 * coverage-summary.synthetic.test.ts.
 *
 * They aim at mistakes the main cases would let through: float ratios past small bucket counts,
 * partial bars and partial gaps mixed up, holes hidden by an inherited element, negative volume
 * hidden by a positive total, and values that only look like a kind, status, flag or volume.
 *
 * Every bucket is made up here. No network, no clock, no environment, no files.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeResampleCoverage, type ResampleCoverageSummary } from "../src/coverage-summary.js";
import { resampleOhlcv, type ResampleResult } from "../src/resample.js";

const MINUTE = 60_000;
const T0 = Date.UTC(2026, 11, 27, 0, 0, 0);
const MAX_SAFE = 9_007_199_254_740_991n;

const NOTHING: ResampleCoverageSummary = {
  barCount: 0, gapCount: 0, partialCount: 0, totalBuckets: 0, totalVolume: 0n, gapRatioBps: null,
};

function gap(partial: unknown = false): object {
  return { kind: "gap", startMs: T0, endMs: T0 + MINUTE, partial };
}

function filled(volume: unknown, partial: unknown = false): object {
  return {
    kind: "bar", startMs: T0, endMs: T0 + MINUTE, open: 100n, high: 102n, low: 99n, close: 101n,
    volume, sourceBars: 1, expectedSourceBars: 1, partial,
  };
}

/** A resampled result around any bucket list, well formed or not. */
function around(buckets: unknown, minutes = 1): ResampleResult {
  return {
    status: "resampled", baseIntervalMs: MINUTE, targetIntervalMs: MINUTE,
    coverage: { startMs: T0, endMs: T0 + minutes * MINUTE, from: "window" }, buckets,
  } as unknown as ResampleResult;
}

/** Summarizes the buckets as consecutive minutes from T0, over a range that fits them. */
function summarizeBuckets(buckets: readonly object[]): ResampleCoverageSummary {
  const placed = buckets.map((bucket, at) => ({ ...bucket, startMs: T0 + at * MINUTE, endMs: T0 + (at + 1) * MINUTE }));
  return summarizeResampleCoverage(around(placed, placed.length));
}

function split(gaps: number, total: number): object[] {
  const one = filled(1n);
  const none = gap();
  return Array.from({ length: total }, (_, index) => (index < gaps ? none : one));
}

/** Checks the exact class and the exact text, so neither error can stand in for the other. */
function refuses(result: unknown, kind: typeof TypeError | typeof RangeError, message: string, label: string): void {
  assert.throws(() => summarizeResampleCoverage(result as ResampleResult), (error: unknown) => {
    assert.ok(error instanceof Error, label);
    assert.equal(error.constructor, kind, label);
    assert.equal(error.message, message, label);
    return true;
  }, label);
}

test("an empty status gives zero counts and a null ratio, an empty bucket list is refused", () => {
  const empty = { status: "empty", baseIntervalMs: MINUTE, targetIntervalMs: MINUTE } as const;
  assert.deepEqual(summarizeResampleCoverage(empty), NOTHING);
  // Only the status can say that nothing was observed: a reported range always touches a bucket.
  refuses(around([]), RangeError, "bucket count must be 1 for the coverage range, got 0", "no buckets");
  // Each call builds its own summary, so editing one cannot change the next.
  const first = summarizeResampleCoverage(empty);
  first.barCount = 9;
  assert.deepEqual(summarizeResampleCoverage(empty), NOTHING);
});

test("uneven ratios floor exactly at bucket counts where a float ratio is one short", () => {
  // Expected values are written out: gaps * 10000 / total, fraction dropped.
  const cases = [
    [43, 125, 3440], [57, 200, 2850], [113, 200, 5650], // gaps / total * 10000 lands just below these
    [1, 7, 1428], [6, 7, 8571], [2, 3, 6666],
    [1, 9_973, 1], [4_987, 9_973, 5_000], [9_972, 9_973, 9_998],
    [1, 20_001, 0], [20_000, 20_001, 9_999], // nearly all gaps is still not 10000
  ] as const;
  for (const [gaps, total, expected] of cases) {
    const label = gaps + " of " + total;
    const summary = summarizeBuckets(split(gaps, total));
    assert.equal(summary.gapRatioBps, expected, label);
    // The definition of floor, in bigint, without dividing.
    const scaled = BigInt(gaps) * 10_000n;
    assert.ok(BigInt(expected) * BigInt(total) <= scaled, label);
    assert.ok(scaled < BigInt(expected + 1) * BigInt(total), label);
  }
  // Proves the first three rows can tell exact arithmetic from the float shortcut.
  assert.deepEqual([43 / 125, 57 / 200, 113 / 200].map((ratio) => Math.floor(ratio * 10_000)), [3439, 2849, 5649]);
});

test("no gaps gives 0 and all gaps gives 10000, whatever the bucket count is", () => {
  for (const total of [1, 2, 3, 7, 9_973, 20_001]) {
    assert.deepEqual(summarizeBuckets(split(0, total)), {
      barCount: total, gapCount: 0, partialCount: 0, totalBuckets: total, totalVolume: BigInt(total), gapRatioBps: 0,
    }, total + " bars");
    assert.deepEqual(summarizeBuckets(split(total, total)), {
      barCount: 0, gapCount: total, partialCount: 0, totalBuckets: total, totalVolume: 0n, gapRatioBps: 10_000,
    }, total + " gaps");
  }
});

test("bars with zero volume are bars, not gaps", () => {
  assert.deepEqual(summarizeBuckets([filled(0n), gap(), filled(0n)]), {
    barCount: 2, gapCount: 1, partialCount: 0, totalBuckets: 3, totalVolume: 0n, gapRatioBps: 3333,
  });
});

test("single units added past the safe integer limit are all kept, in any order", () => {
  // A float total sticks at 2^53 and drops every following unit.
  const units = Array.from({ length: 5 }, () => filled(1n));
  const ordered = [filled(MAX_SAFE), ...units.slice(0, 2), gap(), ...units.slice(2)];
  for (const buckets of [ordered, [...ordered].reverse()]) {
    const summary = summarizeBuckets(buckets);
    assert.equal(summary.totalVolume, 9_007_199_254_740_996n);
    assert.equal(summary.barCount, 6);
    assert.equal(summary.gapCount, 1);
  }
  let float = Number(MAX_SAFE);
  for (let unit = 0; unit < 5; unit += 1) float += 1;
  assert.equal(float, 9_007_199_254_740_992);
});

test("a total past 64 bits does not wrap", () => {
  const u64Max = 18_446_744_073_709_551_615n;
  assert.equal(summarizeBuckets([filled(u64Max), gap(true), filled(u64Max), filled(2n)]).totalVolume,
    36_893_488_147_419_103_232n);
});

test("partial bars and partial gaps share one count and full buckets stay out", () => {
  // Four different counts, so a swap of any two shows up.
  const buckets = [
    ...Array.from({ length: 1 }, () => filled(10n, true)),
    ...Array.from({ length: 2 }, () => gap(true)),
    ...Array.from({ length: 4 }, () => filled(100n, false)),
    ...Array.from({ length: 8 }, () => gap(false)),
  ];
  assert.deepEqual(summarizeBuckets(buckets), {
    barCount: 5, gapCount: 10, partialCount: 3, totalBuckets: 15, totalVolume: 410n, gapRatioBps: 6666,
  });
});

test("a bucket wider than its window is partial, both as a bar and as a gap", () => {
  const options = {
    baseIntervalMs: MINUTE, targetIntervalMs: 5 * MINUTE,
    window: { startMs: T0 + MINUTE, endMs: T0 + 2 * MINUTE },
  };
  const source = { startMs: T0 + MINUTE, open: 5n, high: 5n, low: 5n, close: 5n, volume: MAX_SAFE + 2n };
  assert.deepEqual(summarizeResampleCoverage(resampleOhlcv([source], options)), {
    barCount: 1, gapCount: 0, partialCount: 1, totalBuckets: 1, totalVolume: 9_007_199_254_740_993n, gapRatioBps: 0,
  });
  assert.deepEqual(summarizeResampleCoverage(resampleOhlcv([], options)), {
    barCount: 0, gapCount: 1, partialCount: 1, totalBuckets: 1, totalVolume: 0n, gapRatioBps: 10_000,
  });
});

test("holes are refused at the start, middle and end, even with an inherited element", () => {
  const hole = (position: number): string => "bucket " + position + " is a hole in a sparse array";
  refuses(around(new Array(3)), TypeError, hole(0), "only holes");
  const middle = [gap(), filled(1n), gap()];
  delete middle[1];
  refuses(around(middle), TypeError, hole(1), "middle");
  const trailing = [filled(1n), gap()];
  trailing.length = 3;
  refuses(around(trailing), TypeError, hole(2), "trailing");
  // Index 1 reads as a valid gap from the prototype, yet the array has a hole there.
  const inherited = [gap(), filled(1n), gap()];
  delete inherited[1];
  Object.setPrototypeOf(inherited, Object.assign(Object.create(Array.prototype) as object, { 1: gap() }));
  assert.deepEqual(inherited[1], gap());
  refuses(around(inherited), TypeError, hole(1), "inherited");
});

test("a bucket that is not an object is refused by position", () => {
  // An own undefined element is not a hole and gets the other message.
  for (const value of [undefined, null, 0, 1n, "gap", true, Symbol("gap"), () => gap()]) {
    refuses(around([gap(), filled(1n), value]), TypeError, "bucket 2 is not an object", String(value));
  }
});

test("partial must be a real boolean on bars and gaps alike", () => {
  for (const value of [undefined, null, 0, 1, "", "true", 1n, Object(true) as unknown]) {
    const label = typeof value + " " + String(value);
    refuses(around([filled(1n), { ...gap(), partial: value }]), TypeError, "bucket 1 partial must be a boolean", label);
    refuses(around([{ ...filled(1n), partial: value }]), TypeError, "bucket 0 partial must be a boolean", label);
  }
});

test("a bar volume of any other type is refused, never converted", () => {
  for (const value of [undefined, null, 0, 5, -1, Number.NaN, "5", true, Object(5n) as unknown]) {
    refuses(around([gap(), filled(value)]), TypeError, "bucket 1 volume must be a bigint in minor units",
      typeof value + " " + String(value));
  }
});

test("a negative bar volume is refused even when the total would stay positive", () => {
  refuses(around([filled(1_000n), filled(-1n)]), RangeError, "bucket 1 volume must be nonnegative", "minus one");
  refuses(around([filled(-1n), filled(1_000n)]), RangeError, "bucket 0 volume must be nonnegative", "first");
  // Wrapped to 64 bits this value would read as zero.
  refuses(around([filled(-(2n ** 64n))]), RangeError, "bucket 0 volume must be nonnegative", "past 64 bits");
});

test("an unknown kind is refused, near misses included", () => {
  for (const kind of [undefined, null, "", "Bar", "GAP", "gap ", "flat", 0, Symbol("bar"), ["bar"], ["gap"]]) {
    refuses(around([gap(), { ...filled(1n), kind }]), TypeError, "bucket 1 has unknown kind: " + String(kind), String(kind));
  }
});

test("an unknown status is refused before the buckets are looked at", () => {
  for (const status of [undefined, null, "", "Empty", "RESAMPLED", "resampled ", 0, Symbol("empty"), ["empty"]]) {
    refuses({ status, buckets: [null] }, TypeError, "unknown resample status: " + String(status), String(status));
  }
  refuses([], TypeError, "unknown resample status: undefined", "a bare bucket array");
});

test("a result that is not an object is refused", () => {
  for (const value of [undefined, null, 0, 1n, true, "empty", Symbol("empty"), () => NOTHING]) {
    refuses(value, TypeError, "resample result must be an object", String(value));
  }
});

test("buckets must be a real array, lookalikes are refused", () => {
  const lookalikes = [undefined, null, "gap", { length: 0 }, { 0: gap(), length: 1 }, new Set([gap()]), new Uint8Array(1)];
  for (const [index, value] of lookalikes.entries()) {
    refuses(around(value), TypeError, "resampled result must carry a buckets array", "lookalike " + index);
  }
});

test("one bad bucket at the end of a long list voids the whole summary", () => {
  const buckets = split(500, 5_000);
  assert.equal(summarizeBuckets(buckets).gapRatioBps, 1_000);
  refuses(around([...buckets, filled(-1n)]), RangeError, "bucket 5000 volume must be nonnegative", "last");
});

test("two halves add up to the whole at every cut", () => {
  const whole = Array.from({ length: 60 }, (_, index) =>
    index % 7 < 3 ? gap(index % 4 === 0) : filled(MAX_SAFE + BigInt(index), index % 5 === 0));
  const all = summarizeBuckets(whole);
  // Hand count: indexes 0..59 with index % 7 below 3 are 8 full weeks of 3, then 56, 57 and 58.
  assert.equal(all.gapCount, 27);
  assert.equal(all.barCount, 33);
  assert.equal(all.gapRatioBps, 4_500);
  for (let cut = 1; cut < whole.length; cut += 1) {
    const left = summarizeBuckets(whole.slice(0, cut));
    const right = summarizeBuckets(whole.slice(cut));
    assert.deepEqual({
      barCount: left.barCount + right.barCount,
      gapCount: left.gapCount + right.gapCount,
      partialCount: left.partialCount + right.partialCount,
      totalBuckets: left.totalBuckets + right.totalBuckets,
      totalVolume: left.totalVolume + right.totalVolume,
      gapRatioBps: Number((BigInt(left.gapCount + right.gapCount) * 10_000n) / 60n),
    }, all, "cut at " + cut);
  }
});
