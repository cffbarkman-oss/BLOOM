import assert from "node:assert/strict";
import { test } from "node:test";
import { breaches, createLatencyHistogram, nearestRank, percentile, summarize, type Budget } from "../src/index.js";

// Synthetic, offline and deterministic: all samples, percentiles and budgets here are invented.

const MAX = Number.MAX_SAFE_INTEGER;

/** n down to 1, so each percentile also proves the samples were sorted. */
const descending = (n: number) => Array.from({ length: n }, (_, i) => n - i);

/** The float rank used before this fix, kept only to show which cases it got wrong. */
const floatRank = (p: number, n: number) => Math.ceil((p / 100) * n);

/** ceil(a / b) for nonnegative safe integers; the remainder is exact, so nothing rounds. */
const ceilDiv = (a: number, b: number) => (a - (a % b)) / b + (a % b === 0 ? 0 : 1);

/**
 * Independent oracle for an integer p of up to 2^53 - 1 samples. With n = 100q + r,
 * p * n / 100 = p * q + p * r / 100, and every product stays a safe integer (p * q <= n, p * r <= 9,900).
 */
function integerOracle(p: number, n: number): number {
  const r = n % 100;
  return p * ((n - r) / 100) + ceilDiv(p * r, 100);
}

/** Deterministic 32-bit generator (mulberry32), so every run sees the same percentiles. */
function generator(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

test("every integer percentile of 1..100 is exactly that value", () => {
  const values = descending(100);
  for (let p = 1; p <= 100; p += 1) assert.equal(percentile(values, p), p, `p${p}`);
  // The float form put these five one rank too high: (14 / 100) * 100 is 14.000000000000002.
  for (const p of [7, 14, 28, 55, 56]) assert.equal(floatRank(p, 100), p + 1, `p${p} drifted before`);
  assert.deepEqual(summarize(values), { count: 100, min: 1, p50: 50, p90: 90, p99: 99, max: 100 });
});

test("integer percentiles match an independent exact oracle for every count up to 1,000", () => {
  let drifted = 0;
  for (let n = 1; n <= 1_000; n += 1) {
    for (let p = 1; p <= 100; p += 1) {
      const expected = integerOracle(p, n);
      assert.equal(nearestRank(p, n), expected, `p${p} of ${n}`);
      if (floatRank(p, n) !== expected) drifted += 1;
    }
  }
  assert.equal(drifted, 141, "ranks the float form got wrong in this grid");
});

test("counts near 2^53 keep the exact rank where the float form slips either way", () => {
  // [p, count, exact rank, float rank before this fix]
  const cases: [number, number, number, number][] = [
    [7, 1e15, 70_000_000_000_000, 70_000_000_000_001],
    [14, 1e15, 140_000_000_000_000, 140_000_000_000_001],
    [55, 1e15, 550_000_000_000_000, 550_000_000_000_001],
    [55, MAX, 4_953_959_590_107_546, 4_953_959_590_107_545],
    [95, MAX, 8_556_839_292_003_942, 8_556_839_292_003_941],
    // Below the exact rank the float form understated the slow tail.
    [99, MAX, 8_917_127_262_193_582, 8_917_127_262_193_581],
    [1, MAX, 90_071_992_547_410, 90_071_992_547_410],
    [50, MAX, 4_503_599_627_370_496, 4_503_599_627_370_496],
    [100, MAX, MAX, MAX],
  ];
  for (const [p, n, exact, float] of cases) {
    assert.equal(integerOracle(p, n), exact, `oracle p${p} of ${n}`);
    assert.equal(nearestRank(p, n), exact, `p${p} of ${n}`);
    assert.equal(floatRank(p, n), float, `float p${p} of ${n}`);
  }
});

test("decimal percentiles count as written, not as the nearest binary double", () => {
  // [p, count, exact rank = ceil(p * count / 100) in decimal, float rank before this fix]
  const cases: [number, number, number, number][] = [
    [99.9, 1_000, 999, 1_000],
    [99.9, 10_000, 9_990, 9_991],
    [0.9, 1_000, 9, 10],
    [99.99, 10_000, 9_999, 9_999],
    [33.3, 1_000, 333, 333],
    [57.5, 200, 115, 115],
    [99.5, 200, 199, 199],
    [12.5, 8, 1, 1],
    [0.1, 1_000, 1, 1],
    [0.001, 100_000, 1, 1],
    [0.001, 100_001, 2, 2],
  ];
  for (const [p, n, exact, float] of cases) {
    assert.equal(nearestRank(p, n), exact, `p${p} of ${n}`);
    assert.equal(floatRank(p, n), float, `float p${p} of ${n}`);
  }
  // p99.9 of 1,000 samples is the 999th value, not the maximum.
  assert.equal(percentile(descending(1_000), 99.9), 999);

  let tenths = 0;
  for (let t = 1; t <= 1_000; t += 1) {
    for (const n of [10, 100, 1_000, 10_000]) {
      const expected = ceilDiv(t * n, 1_000);
      assert.equal(nearestRank(t / 10, n), expected, `p${t / 10} of ${n}`);
      if (floatRank(t / 10, n) !== expected) tenths += 1;
    }
  }
  let hundredths = 0;
  for (let t = 1; t <= 10_000; t += 1) {
    for (const n of [100, 1_000, 10_000]) {
      const expected = ceilDiv(t * n, 10_000);
      assert.equal(nearestRank(t / 100, n), expected, `p${t / 100} of ${n}`);
      if (floatRank(t / 100, n) !== expected) hundredths += 1;
    }
  }
  assert.deepEqual({ tenths, hundredths }, { tenths: 270, hundredths: 1_410 });
});

test("tiny, computed and maximal percentiles keep exact ranks at both ends", () => {
  // Below 1e-6 a number prints with an exponent: "5e-324", "1e-7", "1.5e-7".
  assert.equal(nearestRank(Number.MIN_VALUE, MAX), 1);
  assert.equal(nearestRank(1e-7, 1e9), 1);
  assert.equal(nearestRank(1e-7, 1e9 + 1), 2);
  assert.equal(nearestRank(1.5e-7, 2e9), 3);
  assert.equal(nearestRank(1.5e-7, 2e9 + 1), 4);
  // Sixteen and seventeen significant digits: more than a double holds as an integer.
  assert.equal(nearestRank(99.99999999999999, 1e15), 1e15);
  assert.equal(nearestRank(99.99999999999999, 1e14 + 1), 1e14 + 1);
  assert.equal(nearestRank(99.99999999999999, MAX), MAX);
  // A computed p is taken at the value it prints as. 100 / 3 prints as 33.333333333333336, a hair
  // above a third of 100, so 3 samples need rank 2; (1 / 3) * 100 prints as 33.33333333333333, below it.
  assert.equal(String(100 / 3), "33.333333333333336");
  assert.equal(nearestRank(100 / 3, 3), 2);
  assert.equal(nearestRank((1 / 3) * 100, 3), 1);
  assert.equal(nearestRank(33.3, 3), 1);
  assert.equal(nearestRank(100, 1), 1);
  assert.equal(nearestRank(100, MAX), MAX);
});

test("arbitrary doubles stay within one rank of the real value and inside 1..n", () => {
  const next = generator(0x5eed_0019);
  for (let i = 0; i < 20_000; i += 1) {
    // Any double in (0, 100], including long fractions, and counts from 1 up to 2^53 - 1.
    const p = 100 - next() * 100;
    const n = i % 4 === 0 ? MAX - (i % 1_000) : 1 + Math.floor(next() * 10 ** (1 + (i % 15)));
    const rank = nearestRank(p, n);
    const real = (p / 100) * n;
    assert.ok(Number.isSafeInteger(rank) && rank >= 1 && rank <= n, `p${p} of ${n}: ${rank}`);
    // The slack covers only the float rounding of `real`, a few units in the last place.
    const slack = 4 * Number.EPSILON * real;
    assert.ok(rank >= real - slack && rank - 1 < real + slack, `p${p} of ${n}: ${rank} vs ${real}`);
  }
});

test("the bounded histogram reports the same exact ranks as percentile()", () => {
  const hundred = createLatencyHistogram();
  for (const value of descending(100)) hundred.record(value);
  for (const p of [7, 14, 28, 55, 56]) assert.equal(hundred.percentile(p), p, `p${p}`);

  // Every value is below 256 and has its own bucket, so the histogram must match percentile() exactly.
  const samples = Array.from({ length: 1_000 }, (_, i) => (i * 7) % 250);
  const thousand = createLatencyHistogram();
  for (const value of samples) thousand.record(value);
  for (let t = 1; t <= 1_000; t += 1) {
    assert.equal(thousand.percentile(t / 10), percentile(samples, t / 10), `p${t / 10}`);
  }
});

test("non-array samples are refused with a clear error", () => {
  const notArrays: unknown[] = [
    null, undefined, 42, "12345", { length: 2, 0: 1, 1: 2 }, new Set([1, 2]), new Float64Array([1, 2]),
  ];
  for (const bad of notArrays) {
    assert.throws(() => percentile(bad as number[], 50), /samples must be an array of numbers/, String(bad));
    assert.throws(() => summarize(bad as number[]), /samples must be an array of numbers/, String(bad));
  }
  // Real arrays still work, frozen ones included, and empty ones keep their own error.
  assert.equal(percentile(Object.freeze([3, 1, 2]) as number[], 50), 2);
  assert.throws(() => percentile([], 50), /no values/);
  assert.throws(() => summarize([]), /no values/);
});

test("sample counts and percentiles outside the domain throw", () => {
  for (const count of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "5"]) {
    assert.throws(() => nearestRank(50, count as number), /nonnegative safe integer/, String(count));
  }
  assert.throws(() => nearestRank(50, 0), /no values/);
  for (const p of [0, -0, -1, 100.00000000000001, Number.NaN, Number.POSITIVE_INFINITY, -Infinity, "50"]) {
    assert.throws(() => nearestRank(p as number, 10), /within 0\.\.100/, String(p));
  }
});

/** Calls breaches() the way an untyped caller or a JSON config does. */
const judge = (budget: unknown) => breaches(summarize(descending(100)), budget as Budget);

/** The exact refusal for one unknown key. */
const neverChecked = (key: string) => ({
  name: "Error", message: `budget.${key} is never checked here: a budget bounds only p50Ms, p90Ms and p99Ms`,
});

test("a budget key that breaches() never checks throws and is named", () => {
  const unknown = [
    // Percentiles and statistics that a budget cannot bound.
    "p95Ms", "p999Ms", "p100Ms", "minMs", "maxMs", "count",
    // Typos of the three real keys: case, unit, spacing, a missing suffix.
    "p99", "p99ms", "P99Ms", "p99MS", "p99Us", "p99Ms ", " p99Ms", "p99_ms", "p50Ms,p90Ms", "", "0",
    // Names every object inherits, which a lookup with `in` would wave through.
    "constructor", "toString", "hasOwnProperty", "__proto__",
  ];
  const generous = { p50Ms: 1_000, p90Ms: 1_000, p99Ms: 1_000 };
  assert.deepEqual(judge(generous), [], "the generous budget holds on its own");
  for (const key of unknown) {
    // A computed key is always an own property, "__proto__" included.
    assert.throws(() => judge({ [key]: 10 }), neverChecked(key), `alone: ${key}`);
    // Neither a budget that holds nor one that breaches hides the unknown key, wherever it stands.
    assert.throws(() => judge({ ...generous, [key]: 10 }), neverChecked(key), `last: ${key}`);
    assert.throws(() => judge({ [key]: 10, p50Ms: 0 }), neverChecked(key), `first: ${key}`);
    // The name is what is wrong, so an unset value does not excuse it.
    assert.throws(() => judge({ [key]: undefined }), neverChecked(key), `unset: ${key}`);
  }
  assert.throws(() => judge(JSON.parse('{ "p95Ms": 10 }')), neverChecked("p95Ms"));
  // Keys that Object.keys() does not list would go unchecked just the same.
  assert.throws(() => judge({ [Symbol("p99Ms")]: 10 }), neverChecked("Symbol(p99Ms)"));
  assert.throws(() => judge(Object.defineProperty({}, "p95Ms", { value: 10 })), neverChecked("p95Ms"));
  // The budget is checked first, so a broken summary cannot hide a broken budget.
  assert.throws(() => breaches({ ...summarize([1]), count: 0 }, { p95Ms: 10 } as Budget), neverChecked("p95Ms"));
});

test("a budget that is not a plain object throws instead of reading as empty", () => {
  class Limits { p99Ms = 10; }
  const notPlain: [string, unknown][] = [
    ["null", null], ["undefined", undefined], ["number", 10], ["bigint", 10n], ["boolean", true], ["string", "p99Ms"],
    ["symbol", Symbol("p99Ms")], ["function", () => ({ p99Ms: 10 })], ["empty array", []], ["array", [10, 10, 10]],
    ["Map", new Map([["p99Ms", 10]])], ["Set", new Set(["p99Ms"])], ["Date", new Date(0)],
    ["class instance", new Limits()], ["inherited threshold", Object.create({ p99Ms: 10 })],
    ["inherited unknown key", Object.create({ p95Ms: 10 })],
  ];
  for (const [label, budget] of notPlain) {
    assert.throws(() => judge(budget), { name: "Error", message: "budget must be a plain object" }, label);
  }
});

test("each mix of known and unknown budget keys is judged in full or refused by name", () => {
  // Over 1..100 each percentile is its own rank, so `tight` breaches all three and `exact` breaches none.
  const known = { p50Ms: ["p50", 50], p90Ms: ["p90", 90], p99Ms: ["p99", 99] } as const;
  const keys = ["p95Ms", "p99Ms", "maxMs", "p90Ms", "p50ms", "p50Ms"] as const;
  let judged = 0;
  let refused = 0;
  for (let mask = 0; mask < 2 ** keys.length; mask += 1) {
    const chosen = keys.filter((_, bit) => (mask >> bit) % 2 === 1);
    const [exact, tight] = [0, 1].map(below => Object.freeze(Object.fromEntries(
      chosen.map(key => [key, (key in known ? known[key as keyof typeof known][1] : 10) - below]))));
    const firstUnknown = chosen.find(key => !(key in known));
    if (firstUnknown !== undefined) {
      for (const budget of [exact, tight]) assert.throws(() => judge(budget), neverChecked(firstUnknown), chosen.join());
      refused += 1;
      continue;
    }
    const expected = Object.entries(known).filter(([key]) => (chosen as readonly string[]).includes(key))
      .map(([, [metric, rank]]) => ({ metric, budgetMs: rank - 1, actualMs: rank }));
    assert.deepEqual(judge(exact), [], `equal holds: ${chosen.join()}`);
    assert.deepEqual(judge(tight), expected, `one below breaches: ${chosen.join()}`);
    // A null prototype is still a plain object, and an unset known key still bounds nothing.
    assert.deepEqual(judge(Object.assign(Object.create(null), tight)), expected, `null prototype: ${chosen.join()}`);
    assert.deepEqual(judge({ p50Ms: undefined, p90Ms: undefined, p99Ms: undefined, ...tight }), expected, `unset: ${chosen.join()}`);
    judged += 1;
  }
  assert.deepEqual({ judged, refused }, { judged: 8, refused: 56 });
});
