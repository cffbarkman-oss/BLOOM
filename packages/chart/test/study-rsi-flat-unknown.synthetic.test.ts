import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_SIGNIFICANT_DIGITS,
  MAX_STUDY_PERIOD,
  STUDY_SOURCES,
  type StudySample,
} from "../src/studies.js";
import { MIN_RSI_PERIOD, rsi, RSI_FORMULA, type RsiPoint, type RsiSpec } from "../src/study-rsi.js";

// When rsi@1 has no value, the reason it gives, and how it rounds. Synthetic prices only.
// Expected values are written by hand or come from the exact fraction below.

const STEP = 60;

function series(values: readonly (number | null)[]): StudySample[] {
  return values.map((value, index) => ({ time: index * STEP, value }));
}

function rsiSpec(period: number, significantDigits = 12): RsiSpec {
  return { formula: RSI_FORMULA, period, source: "close", significantDigits };
}

/** Each point as its value or its reason; one test below checks the full point shape. */
function drawn(values: readonly (number | null)[], period: number, significantDigits = 12): (number | string)[] {
  return rsi(series(values), rsiSpec(period, significantDigits)).points.map((point) =>
    point.status === "available" ? point.value : point.reason);
}

function times<T>(count: number, value: T): T[] {
  return new Array<T>(count).fill(value);
}

/** Prices from `first` on, moved by each change in turn. */
function walk(first: number, changes: readonly number[]): number[] {
  const prices = [first];
  for (const change of changes) prices.push((prices.at(-1) as number) + change);
  return prices;
}

/** 100 * part / whole, rounded half up to `digits` significant digits with bigints. */
function roundedPercent(part: bigint, whole: bigint, digits: number): number {
  if (part === 0n) return 0;
  const top = 100n * part;
  // The leading digit of top / whole stands for 10^exponent.
  let exponent = 2;
  while (exponent >= 0 ? top < whole * 10n ** BigInt(exponent) : top * 10n ** BigInt(-exponent) < whole) exponent -= 1;
  const shift = digits - 1 - exponent;
  const numerator = shift >= 0 ? top * 10n ** BigInt(shift) : top;
  const denominator = shift >= 0 ? whole : whole * 10n ** BigInt(-shift);
  return Number(`${(2n * numerator + denominator) / (2n * denominator)}e${-shift}`);
}

/**
 * The last point of `inputs`, straight from the definition. Look back to the
 * nearest unknown, then give each change of that run its closed-form weight:
 *   seed change   (p - 1)^(n - p)
 *   later change  (p - 1)^(n - i) * p^(i - p)
 */
function lastPoint(inputs: readonly (number | null)[], period: number, digits: number): number | string {
  const gap = inputs.lastIndexOf(null);
  const run = inputs.slice(gap + 1) as number[];
  const n = run.length - 1;
  if (n < period) return gap === -1 ? "warm-up" : "unknown-input";
  const p = BigInt(period);
  let gains = 0n;
  let losses = 0n;
  for (let i = 1; i <= n; i += 1) {
    const change = BigInt(run[i] as number) - BigInt(run[i - 1] as number);
    const weight = i <= period ? (p - 1n) ** BigInt(n - period) : (p - 1n) ** BigInt(n - i) * p ** BigInt(i - period);
    if (change > 0n) gains += change * weight;
    else losses -= change * weight;
  }
  return gains + losses === 0n ? "flat" : roundedPercent(gains, gains + losses, digits);
}

test("the first candidate value sits at index period, up to the largest period", () => {
  for (const period of [MIN_RSI_PERIOD, 3, 14, MAX_STUDY_PERIOD]) {
    const rising = Array.from({ length: period + 1 }, (_, index) => index + 1);
    const result = rsi(series(rising), rsiSpec(period));
    assert.equal(result.warmUp, period);
    assert.deepEqual(drawn(rising, period), [...times(period, "warm-up"), 100]);
    // One input fewer has no value, never a partial average.
    assert.deepEqual(drawn(rising.slice(0, period), period), times(period, "warm-up"));
  }
});

test("a point carries its time and either a value or a reason, never both", () => {
  assert.deepEqual(rsi(series([5, 5, 5, 6, null, 7]), rsiSpec(2)).points, [
    { time: 0, status: "unavailable", reason: "warm-up" },
    { time: 60, status: "unavailable", reason: "warm-up" },
    { time: 120, status: "unavailable", reason: "flat" },
    { time: 180, status: "available", value: 100 },
    { time: 240, status: "unavailable", reason: "unknown-input" },
    { time: 300, status: "unavailable", reason: "unknown-input" },
  ] satisfies RsiPoint[]);
});

test("one move anywhere in the seed window decides the first value", () => {
  const period = 5;
  for (let position = 0; position < period; position += 1) {
    const changes = times(period, 0);
    changes[position] = 1;
    assert.deepEqual(drawn(walk(10, changes), period), [...times(period, "warm-up"), 100], `gain at ${position}`);
    changes[position] = -1;
    // Strict equality tells 0 from -0, so this is plain zero.
    assert.deepEqual(drawn(walk(10, changes), period), [...times(period, "warm-up"), 0], `loss at ${position}`);
  }
});

test("only gains is exactly 100 and only losses exactly 0, even when the steps are inexact", () => {
  for (const period of [2, 7, 14]) {
    const rising = Array.from({ length: 60 }, (_, index) => 0.1 * 1.07 ** index);
    const falling = [...rising].reverse();
    // At 17 digits nothing is hidden by the rounding.
    assert.deepEqual(drawn(rising, period, 17), [...times(period, "warm-up"), ...times(60 - period, 100)]);
    assert.deepEqual(drawn(falling, period, 17), [...times(period, "warm-up"), ...times(60 - period, 0)]);
  }
});

test("a price that never moves stays flat for as long as the run lasts", () => {
  for (const price of [Number.MIN_VALUE, 0.1, 1, Number.MAX_VALUE]) {
    assert.deepEqual(drawn(times(300, price), 14), [...times(14, "warm-up"), ...times(286, "flat")], String(price));
  }
});

test("flat means no move since the run began, not a still window later on", () => {
  // From index 4 on the last two changes are 0. The averages still hold the first moves.
  // Gains 3 and losses 1 halve together on every still bar, so the value stays 75.
  assert.deepEqual(drawn([10, 13, 12, 12, 12, 12, 12, 12], 2), ["warm-up", "warm-up", ...times(6, 75)]);
  // The smallest move a double can hold also ends flat, in both directions.
  const tiny = Number.EPSILON;
  assert.deepEqual(drawn([1, 1, 1, 1 + tiny, 1 + tiny], 2), ["warm-up", "warm-up", "flat", 100, 100]);
  assert.deepEqual(drawn([1 + tiny, 1 + tiny, 1 + tiny, 1, 1], 2), ["warm-up", "warm-up", "flat", 0, 0]);
});

test("an unknown blanks its own point and the next period points, at any index", () => {
  const period = 4;
  const length = 14;
  for (let gap = 0; gap < length; gap += 1) {
    const prices: (number | null)[] = Array.from({ length }, (_, index) => index + 1);
    prices[gap] = null;
    const expected = Array.from({ length }, (_, index) => {
      if (index < gap) return index < period ? "warm-up" : 100;
      return index <= gap + period ? "unknown-input" : 100;
    });
    assert.deepEqual(drawn(prices, period), expected, `gap at ${gap}`);
  }
});

test("the restarted warm-up says unknown-input, and warmUp still counts the start of the series", () => {
  const result = rsi(series([null, 3, 4, 5]), rsiSpec(2));
  assert.equal(result.warmUp, 2);
  assert.deepEqual(drawn([null, 3, 4, 5], 2), ["unknown-input", "unknown-input", "unknown-input", 100]);
  assert.deepEqual(drawn(times(5, null), 2), times(5, "unknown-input"));
  // Known runs of exactly period inputs never complete a seed, however many of them there are.
  assert.deepEqual(drawn([1, 2, null, 3, 4, null, 5, 6, null], 2), [
    "warm-up", "warm-up", ...times(7, "unknown-input"),
  ]);
});

test("nothing from before an unknown reaches the values after it", () => {
  const after = [20, 21, 19, 19, 24, 23, 23, 25];
  const period = 3;
  const alone = drawn(after, period);
  assert.deepEqual(alone.slice(0, 4), ["warm-up", "warm-up", "warm-up", 33.3333333333]);
  // Large falls, large rises, no move, and two runs too short for a value.
  const histories = [[900, 500, 100, 7, 2], [2, 7, 100, 500, 900], times(6, 20), [900, 1], [20]];
  for (const before of histories) {
    const joined = drawn([...before, null, ...after], period);
    assert.deepEqual(joined.slice(before.length + 1), [...times(period, "unknown-input"), ...alone.slice(period)],
      `after ${before.join(", ")}`);
  }
});

test("flat and moving runs do not mix across an unknown", () => {
  assert.deepEqual(drawn([5, 5, 5, null, 5, 5, 5, 6], 2), [
    "warm-up", "warm-up", "flat", "unknown-input", "unknown-input", "unknown-input", "flat", 100,
  ]);
  // The price is at another level after the gap; that jump is not a change, so the run is flat.
  assert.deepEqual(drawn([1, 2, 3, null, 9, 9, 9], 2), [
    "warm-up", "warm-up", 100, "unknown-input", "unknown-input", "unknown-input", "flat",
  ]);
});

test("all short series over three prices and unknown match an exact fraction oracle", () => {
  const alphabet = [null, 1, 2, 4];
  const length = 6;
  const seen = new Map<number | string, number>();
  for (let code = 0; code < alphabet.length ** length; code += 1) {
    const inputs = Array.from({ length }, (_, index) =>
      alphabet[Math.floor(code / alphabet.length ** index) % alphabet.length] as number | null);
    for (const period of [2, 3]) {
      const got = drawn(inputs, period, 10);
      const want = inputs.map((_, index) => lastPoint(inputs.slice(0, index + 1), period, 10));
      // Compared as text first: a message is built only for a series that differs.
      if (got.join() !== want.join()) assert.deepEqual(got, want, `period ${period}: ${inputs.join(", ")}`);
      for (const point of got) seen.set(point, (seen.get(point) ?? 0) + 1);
    }
  }
  // The sweep reached every state and both ends of the scale.
  for (const state of ["warm-up", "unknown-input", "flat", 0, 100, 50, 33.33333333]) {
    assert.ok((seen.get(state) ?? 0) > 0, `never saw ${state}`);
  }
});

test("significantDigits counts digits from the first nonzero one, not decimals", () => {
  // Gain 2 against loss 1 is two thirds; the reverse is a third.
  const twoThirds = [70, 67, 66.7, 66.67, 66.667, 66.6667];
  const oneThird = [30, 33, 33.3, 33.33, 33.333, 33.3333];
  // Gain 1 against loss 1023 is 100 / 1024 = 0.09765625, exact in binary.
  const small = [0.1, 0.098, 0.0977, 0.09766, 0.097656, 0.0976563, 0.09765625, 0.09765625];
  twoThirds.forEach((value, index) => assert.equal(drawn([10, 12, 11], 2, index + 1)[2], value));
  oneThird.forEach((value, index) => assert.equal(drawn([10, 11, 9], 2, index + 1)[2], value));
  small.forEach((value, index) => assert.equal(drawn([2000, 2001, 978], 2, index + 1)[2], value));
});

test("a value halfway between two roundings goes up, not to the even digit", () => {
  // Gain and loss in eighths and sixteenths give exact ties at two digits.
  assert.equal(drawn([10, 11, 4], 2, 2)[2], 13); // 1 / 8 is 12.5
  assert.equal(drawn([10, 15, 12], 2, 2)[2], 63); // 5 / 8 is 62.5
  assert.equal(drawn([20, 21, 6], 2, 2)[2], 6.3); // 1 / 16 is 6.25
});

test("rounding is applied to what is drawn and never fed back into the averages", () => {
  const prices = walk(1_000, Array.from({ length: 80 }, (_, index) => ((index * 37) % 23) - 11));
  const period = 5;
  const full = drawn(prices, period, MAX_SIGNIFICANT_DIGITS);
  for (let digits = 1; digits <= MAX_SIGNIFICANT_DIGITS; digits += 1) {
    const rounded = drawn(prices, period, digits);
    assert.equal(rounded.length, prices.length);
    for (let index = period; index < rounded.length; index += 1) {
      const value = rounded[index] as number;
      assert.ok(Number.isFinite(value) && value >= 0 && value <= 100, `${value} at ${index}`);
      // A fed-back average would drift away from the full series.
      assert.equal(value, Number((full[index] as number).toPrecision(digits)), `${digits} digits at ${index}`);
    }
  }
});

test("a value near an end of the scale can round to 100 but never to 0", () => {
  // Gain 999 against loss 1 is 99.9; the reverse is 0.1.
  assert.deepEqual([1, 2, 3].map((digits) => drawn([1, 1000, 999], 2, digits)[2]), [100, 100, 99.9]);
  assert.deepEqual([1, 2, 3].map((digits) => drawn([1000, 1001, 2], 2, digits)[2]), [0.1, 0.1, 0.1]);
  // Gain 3 against loss 2^40, where the textbook form cancels most digits away.
  assert.deepEqual([1, 12].map((digits) => drawn([2 ** 41, 2 ** 41 + 3, 2 ** 40 + 3], 2, digits)[2]), [3e-10, 2.72848410531e-10]);
});

test("each pinned spec field is echoed as given, up to its last allowed value", () => {
  for (const source of STUDY_SOURCES) {
    for (const [period, significantDigits] of [[MIN_RSI_PERIOD, 1], [MAX_STUDY_PERIOD, MAX_SIGNIFICANT_DIGITS]] as const) {
      const spec: RsiSpec = { formula: RSI_FORMULA, period, source, significantDigits };
      const result = rsi([], spec);
      assert.deepEqual(result, { spec, warmUp: period, points: [] });
    }
  }
});

test("a bad spec is refused by field name, even for an empty series", () => {
  const period = /^rsi period must be an integer from 2 to 1000$/;
  const digits = /^rsi significantDigits must be an integer from 1 to 17$/;
  const formula = /^rsi formula must be rsi@1$/;
  const cases: readonly (readonly [Record<string, unknown>, RegExp])[] = [
    [{ period: MIN_RSI_PERIOD - 1 }, period],
    [{ period: MAX_STUDY_PERIOD + 1 }, period],
    [{ period: 14n }, period],
    [{ period: null }, period],
    [{ period: Object(14) }, period],
    [{ significantDigits: 0 }, digits],
    [{ significantDigits: -1 }, digits],
    [{ significantDigits: MAX_SIGNIFICANT_DIGITS + 1 }, digits],
    [{ significantDigits: 1.5 }, digits],
    [{ significantDigits: NaN }, digits],
    [{ significantDigits: Infinity }, digits],
    [{ significantDigits: "4" }, digits],
    [{ significantDigits: null }, digits],
    [{ formula: undefined }, formula],
    [{ formula: "rsi" }, formula],
    [{ formula: "RSI@1" }, formula],
    [{ formula: ["rsi@1"] }, formula],
    [{ source: ["close"] }, /^rsi source must be one of open, high, low, close$/],
  ];
  for (const [change, message] of cases) {
    const spec = { ...rsiSpec(14), ...change } as unknown as RsiSpec;
    assert.throws(() => rsi([], spec), { name: "Error", message }, message.source);
    assert.throws(() => rsi(series([1, 2, 3]), spec), { name: "Error", message }, message.source);
  }
  assert.throws(() => rsi([], "rsi@1" as unknown as RsiSpec), { message: "rsi spec must be an object" });
});

test("one bad sample refuses the whole series, wherever it sits, and names its time", () => {
  const good = series([1, 2, 3, 4, 5, 6]);
  const badValue = (index: number): string =>
    `rsi sample value must be a positive finite number or null for unknown, at ${index * STEP}`;
  for (let index = 0; index < good.length; index += 1) {
    for (const value of [0, -0, -1, NaN, Infinity, undefined, "3", 3n, false]) {
      const samples = good.map((sample, at) => (at === index ? { time: sample.time, value } : sample));
      assert.throws(() => rsi(samples as StudySample[], rsiSpec(2)), { name: "Error", message: badValue(index) });
    }
  }
});

test("an unknown sample still needs a valid time on the grid", () => {
  const withLast = (time: unknown): StudySample[] => [...series([1, 2, 3]), { time: time as number, value: null }];
  assert.equal(rsi(withLast(180), rsiSpec(2)).points.length, 4);
  for (const time of [NaN, Infinity, -60, "180", undefined]) {
    assert.throws(() => rsi(withLast(time), rsiSpec(2)), { message: "rsi sample time must be a finite nonnegative number" });
  }
  for (const time of [120, 60]) {
    assert.throws(() => rsi(withLast(time), rsiSpec(2)), { message: "rsi samples must be strictly increasing in time" });
  }
  // A dropped bucket must be sent as null; a wider or narrower step is refused with the time it shows up at.
  for (const time of [179, 240]) {
    assert.throws(() => rsi(withLast(time), rsiSpec(2)), {
      message: `rsi samples must be evenly spaced in time; send a missing bucket as value null, at ${time}`,
    });
  }
  // A hole in the array is not an unknown sample either.
  const holed = series([1, 2, 3]);
  delete holed[1];
  assert.throws(() => rsi(holed, rsiSpec(2)), { message: "rsi sample must be an object" });
});
