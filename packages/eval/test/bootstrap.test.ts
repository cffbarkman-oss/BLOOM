import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  bootstrapInterval,
  DEFAULT_MIN_SAMPLES,
  MAX_RESAMPLES,
  mulberry32Uint32,
  percentileSorted,
  uniformBelow,
} from "../src/bootstrap.js";
import { confusionMatrix, type Labeled } from "../src/metrics.js";

// Independent reference: mulberry32 written with BigInt arithmetic modulo 2^32, so it shares no
// Math.imul or >>> coercion with the module under test.
const M32 = 1n << 32n;
function referenceMulberry32(seed: number): () => number {
  let state = BigInt(seed) % M32;
  const mul = (a: bigint, b: bigint): bigint => (a * b) % M32;
  return () => {
    state = (state + 0x6d2b79f5n) % M32;
    let t = state;
    t = mul(t ^ (t >> 15n), t | 1n);
    t = (t ^ ((t + mul(t ^ (t >> 7n), t | 61n)) % M32)) % M32;
    return Number(t ^ (t >> 14n));
  };
}

function referenceIndex(next: () => number, bound: number): number {
  const range = 2 ** 32;
  for (;;) {
    const value = next();
    if (value < range - (range % bound)) return value % bound;
  }
}

/** Reference bootstrap: same draw order, naive nearest-order-statistic interpolation by formula. */
function referenceBootstrap(rows: number[], metric: (sample: number[]) => number | null, seed: number, resamples: number, confidence: number) {
  const next = referenceMulberry32(seed);
  const values: number[] = [];
  let unmeasured = 0;
  for (let round = 0; round < resamples; round += 1) {
    const sample: number[] = [];
    for (let slot = 0; slot < rows.length; slot += 1) sample.push(rows[referenceIndex(next, rows.length)] as number);
    const value = metric(sample);
    if (value === null) unmeasured += 1;
    else values.push(value);
  }
  values.sort((a, b) => a - b);
  const at = (q: number): number => {
    const h = (values.length - 1) * q;
    const lo = Math.floor(h);
    const hi = Math.min(lo + 1, values.length - 1);
    return (values[lo] as number) + (h - lo) * ((values[hi] as number) - (values[lo] as number));
  };
  const tail = (1 - confidence) / 2;
  return { low: at(tail), high: at(1 - tail), unmeasured };
}

const mean = (sample: readonly number[]): number | null =>
  sample.length === 0 ? null : sample.reduce((sum, value) => sum + value, 0) / sample.length;

// 40 synthetic rows with a fixed, irregular spread.
const rows = Array.from({ length: 40 }, (_, index) => ((index * 37) % 23) / 7);

describe("seeded percentile bootstrap", () => {
  test("mulberry32 matches an independent BigInt reference", () => {
    for (const seed of [0, 1, 7, 0x6d2b79f5, 0xffffffff]) {
      const actual = mulberry32Uint32(seed);
      const expected = referenceMulberry32(seed);
      for (let step = 0; step < 64; step += 1) assert.equal(actual(), expected(), `seed ${seed} step ${step}`);
    }
  });

  test("uniform index rejects the biased top of the 32-bit range", () => {
    // 2^32 mod 3 = 1, so the one value 2^32 - 1 is rejected and the next value is used.
    const outputs = [4_294_967_295, 4_294_967_294, 5];
    let calls = 0;
    const next = () => outputs[calls++] as number;
    assert.equal(uniformBelow(next, 3), 2);
    assert.equal(calls, 2);
    assert.equal(uniformBelow(() => 4_294_967_295, 2 ** 32), 4_294_967_295);
    assert.equal(uniformBelow(() => 123, 1), 0);
    for (const bad of [0, -1, 1.5, 2 ** 32 + 1, Number.NaN]) {
      assert.throws(() => uniformBelow(() => 0, bad), /index bound/);
    }
  });

  test("type-7 percentiles match hand-computed values", () => {
    const sorted = [1, 2, 3, 4];
    // h = 3q: q = 0.025 -> 1 + 0.075; q = 0.975 -> 3 + 0.925 (within 1e-12 of the decimal values).
    assert.ok(Math.abs(percentileSorted(sorted, 0.025) - 1.075) < 1e-12);
    assert.ok(Math.abs(percentileSorted(sorted, 0.975) - 3.925) < 1e-12);
    assert.equal(percentileSorted(sorted, 0.5), 2.5);
    assert.equal(percentileSorted(sorted, 0), 1);
    assert.equal(percentileSorted(sorted, 1), 4);
    assert.equal(percentileSorted([0, 10], 0.25), 2.5);
    assert.equal(percentileSorted([5], 0.3), 5);
    assert.throws(() => percentileSorted([], 0.5), /empty/);
    assert.throws(() => percentileSorted([2, 1], 0.5), /sorted/);
    assert.throws(() => percentileSorted([1, Number.NaN], 0.5), /finite/);
    assert.throws(() => percentileSorted([1, 2], 1.1), /within 0..1/);
  });

  test("constant rows give a zero-width interval at the constant", () => {
    // 0.5 is exact in binary, so sums of it and the mean are exact.
    const result = bootstrapInterval(Array(30).fill(0.5), mean, { seed: 1, resamples: 200 });
    assert.equal(result.status, "measured");
    assert.ok(result.status === "measured");
    assert.equal(result.estimate, 0.5);
    assert.deepEqual(result.interval, { low: 0.5, high: 0.5 });
    assert.equal(result.measuredResamples, 200);
    assert.equal(result.unmeasuredResamples, 0);
  });

  test("two rows {0, 1}: resample means span exactly 0..1", () => {
    // Resample means are 0, 0.5 or 1 with probability 1/4, 1/2, 1/4; both tails hold the extremes.
    const result = bootstrapInterval([0, 1], mean, { seed: 3, resamples: 1_000, minSamples: 2 });
    assert.ok(result.status === "measured");
    assert.equal(result.estimate, 0.5);
    assert.deepEqual(result.interval, { low: 0, high: 1 });
  });

  test("the interval equals an independent reimplementation exactly", () => {
    for (const [seed, confidence] of [[0, 0.95], [42, 0.9], [0xffffffff, 0.99]] as const) {
      const result = bootstrapInterval(rows, mean, { seed, resamples: 2_000, confidence });
      const expected = referenceBootstrap(rows, mean, seed, 2_000, confidence);
      assert.ok(result.status === "measured");
      assert.equal(result.estimate, mean(rows));
      assert.deepEqual(result.interval, { low: expected.low, high: expected.high });
      assert.equal(result.confidence, confidence);
      assert.equal(result.seed, seed);
      assert.ok(result.interval !== null && result.interval.low <= (result.estimate as number));
      assert.ok(result.interval !== null && result.interval.high >= (result.estimate as number));
    }
  });

  test("the first resample of a fixed seed is pinned", () => {
    const seen: number[][] = [];
    bootstrapInterval([10, 11, 12, 13, 14], (sample) => { seen.push([...sample]); return 0; }, { seed: 7, resamples: 1, minSamples: 5 });
    const next = referenceMulberry32(7);
    const expected = Array.from({ length: 5 }, () => 10 + referenceIndex(next, 5));
    assert.deepEqual(seen[1], expected);
    assert.deepEqual(seen[0], [10, 11, 12, 13, 14]);
  });

  test("same seed is byte-identical; another seed differs; input is not mutated", () => {
    const copy = [...rows];
    const first = bootstrapInterval(rows, mean, { seed: 9, resamples: 500 });
    const second = bootstrapInterval(rows, mean, { seed: 9, resamples: 500 });
    assert.equal(JSON.stringify(first), JSON.stringify(second));
    assert.notDeepEqual(bootstrapInterval(rows, mean, { seed: 10, resamples: 500 }).interval, first.interval);
    assert.deepEqual(rows, copy);
  });

  test("fewer rows than the minimum is a refusal and the metric is never called", () => {
    let calls = 0;
    const counting = (sample: readonly number[]) => { calls += 1; return mean(sample); };
    const result = bootstrapInterval(rows.slice(0, DEFAULT_MIN_SAMPLES - 1), counting, { seed: 1, resamples: 100 });
    assert.deepEqual(result, {
      status: "insufficient-samples", sampleCount: DEFAULT_MIN_SAMPLES - 1, minSamples: DEFAULT_MIN_SAMPLES, estimate: null, interval: null,
    });
    assert.equal(calls, 0);
    assert.equal(bootstrapInterval([], mean, { seed: 1, resamples: 100 }).status, "insufficient-samples");
    assert.equal(bootstrapInterval(rows.slice(0, 5), mean, { seed: 1, resamples: 10, minSamples: 6 }).status, "insufficient-samples");
    assert.equal(bootstrapInterval(rows.slice(0, 5), mean, { seed: 1, resamples: 10, minSamples: 5 }).status, "measured");
  });

  test("a metric undefined on the full rows is unmeasured, never zero", () => {
    const result = bootstrapInterval(rows, () => null, { seed: 1, resamples: 50 });
    assert.deepEqual(result, { status: "unmeasured", sampleCount: rows.length, estimate: null, interval: null });
  });

  test("unmeasured resamples are counted and left out of the percentiles", () => {
    // Detector precision: undefined on a resample where nothing is flagged.
    const labelled: Labeled[] = Array.from({ length: 30 }, (_, index) => ({
      id: "m" + index,
      label: index % 3 === 0 ? 1 : 0,
      score: index < 2 ? 0.9 : 0.1,
    }));
    const precision = (sample: readonly Labeled[]): number | null => {
      const matrix = confusionMatrix([...sample], 0.5);
      return matrix.truePositives + matrix.falsePositives === 0 ? null : matrix.precision;
    };
    const result = bootstrapInterval(labelled, precision, { seed: 5, resamples: 1_000 });
    assert.ok(result.status === "measured");
    assert.equal(result.estimate, 0.5);
    assert.equal(result.measuredResamples + result.unmeasuredResamples, 1_000);
    // P(neither flagged row drawn) = (28/30)^30, about 12.6%; a fixed seed makes the count exact.
    assert.ok(result.unmeasuredResamples > 60 && result.unmeasuredResamples < 200, String(result.unmeasuredResamples));
    assert.deepEqual(result.interval, { low: 0, high: 1 });
    // the same count from the independent reference on the rows' indices
    const byIndex = (sample: number[]) => precision(sample.map((index) => labelled[index] as Labeled));
    const reference = referenceBootstrap(labelled.map((_, index) => index), byIndex, 5, 1_000, 0.95);
    assert.equal(result.unmeasuredResamples, reference.unmeasured);
  });

  test("no measurable resample leaves the interval null but keeps the estimate", () => {
    let first = true;
    const onlyOnce = (sample: readonly number[]) => { if (first) { first = false; return mean(sample); } return null; };
    const result = bootstrapInterval(rows, onlyOnce, { seed: 1, resamples: 20 });
    assert.ok(result.status === "measured");
    assert.equal(result.interval, null);
    assert.equal(result.unmeasuredResamples, 20);
  });

  test("the metric is called once on the rows and once per resample, each with n rows", () => {
    const lengths: number[] = [];
    bootstrapInterval(rows, (sample) => { lengths.push(sample.length); return 1; }, { seed: 2, resamples: 25 });
    assert.equal(lengths.length, 26);
    assert.ok(lengths.every((length) => length === rows.length));
  });

  test("invalid options and metric outputs throw", () => {
    const ok = { seed: 1, resamples: 10 };
    for (const seed of [-1, 2 ** 32, 1.5, Number.NaN]) {
      assert.throws(() => bootstrapInterval(rows, mean, { ...ok, seed }), /seed/);
    }
    for (const resamples of [0, -1, 2.5, MAX_RESAMPLES + 1]) {
      assert.throws(() => bootstrapInterval(rows, mean, { ...ok, resamples }), /resamples/);
    }
    for (const confidence of [0, 1, -0.1, Number.NaN]) {
      assert.throws(() => bootstrapInterval(rows, mean, { ...ok, confidence }), /confidence/);
    }
    for (const minSamples of [1, 0, 2.5]) {
      assert.throws(() => bootstrapInterval(rows, mean, { ...ok, minSamples }), /minimum sample/);
    }
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, "0.5"]) {
      assert.throws(() => bootstrapInterval(rows, () => bad as unknown as number, ok), /finite number or null/);
    }
    assert.throws(() => bootstrapInterval("abc" as unknown as number[], mean, ok), /array/);
    assert.throws(() => bootstrapInterval(rows, null as unknown as typeof mean, ok), /function/);
  });
});
