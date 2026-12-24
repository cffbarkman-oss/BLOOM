import assert from "node:assert/strict";
import { test } from "node:test";
import { bollinger, type BollingerResult, type BollingerSpec } from "../src/study-bollinger.js";
import type { StudyPoint, StudySample } from "../src/studies.js";

// bb@1 divides every input by the power of two they all share before it does exact arithmetic. That
// may change the size of the integers and nothing else. The reference below is a copy of the algorithm
// as it was before the reduction (main at 7dfe2a66), with every input at the full 2^1074 scale and
// without the input checks. Every comparison is exact, -0 and the thrown error included.
// Synthetic inputs only: no value here was read from a market.

const DYADIC_SHIFT = 1074n;

function dyadicUnits(value: number): bigint {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  const exponent = (bits >> 52n) & 0x7ffn;
  const fraction = bits & ((1n << 52n) - 1n);
  if (exponent === 0n) return fraction;
  return (fraction | (1n << 52n)) << (exponent - 1n);
}

function integerUnits(value: number): bigint {
  return dyadicUnits(value) >> DYADIC_SHIFT;
}

function pow10(power: number): bigint {
  let result = 1n;
  let base = 10n;
  for (let rest = power; rest > 0; rest = Math.floor(rest / 2)) {
    if (rest % 2 === 1) result *= base;
    base *= base;
  }
  return result;
}

function bitLength(value: bigint): number {
  return value === 0n ? 0 : value.toString(2).length;
}

function isqrt(value: bigint): bigint {
  if (value < 2n) return value;
  let x = 1n << integerUnits(Math.ceil(bitLength(value) / 2));
  for (;;) {
    const y = (x + value / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}

function floorDiv(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator;
  return numerator % denominator < 0n ? quotient - 1n : quotient;
}

function signOfSurdMinus(s: 1 | -1, q: bigint, r: bigint): -1 | 0 | 1 {
  if (s === 1) {
    if (r < 0n) return 1;
    const square = r * r;
    return q > square ? 1 : q === square ? 0 : -1;
  }
  if (r > 0n) return -1;
  if (r === 0n) return q === 0n ? 0 : -1;
  const square = r * r;
  return square > q ? 1 : square === q ? 0 : -1;
}

function roundSurdToSignificant(a: bigint, t: 1 | -1, q: bigint, b: bigint, digits: number): number {
  const sign = t === 1 ? 1 : a * a > q ? 1 : a * a === q ? 0 : -1;
  if (sign === 0) return 0;
  const sa = sign === 1 ? a : -a;
  const ss: 1 | -1 = sign === t ? 1 : -1;
  const compare = (n: bigint, d: bigint): -1 | 0 | 1 => signOfSurdMinus(ss, d * d * q, n * b - sa * d);
  const atPower = (power: number): -1 | 0 | 1 => power >= 0 ? compare(pow10(power), 1n) : compare(1n, pow10(-power));
  const rootBits = Math.ceil(bitLength(q) / 2);
  const larger = Math.max(bitLength(a), rootBits);
  const log2 = ss === 1 && sa > 0n
    ? larger - bitLength(b)
    : bitLength(sa * sa > q ? sa * sa - q : q - sa * sa) - bitLength(b) - larger;
  let exponent = Math.floor(log2 * Math.log10(2));
  while (atPower(exponent) < 0) exponent -= 1;
  while (atPower(exponent + 1) >= 0) exponent += 1;
  const shift = digits - 1 - exponent;
  const scaleNumerator = shift >= 0 ? pow10(shift) : 1n;
  const scaleDenominator = shift >= 0 ? 1n : pow10(-shift);
  const radicand = scaleNumerator * scaleNumerator * q;
  const floorRoot = isqrt(radicand);
  const root = ss === 1 || floorRoot * floorRoot === radicand ? floorRoot : floorRoot + 1n;
  let mantissa = floorDiv(sa * scaleNumerator + (ss === 1 ? root : -root), b * scaleDenominator);
  if (compare(mantissa * scaleDenominator, scaleNumerator) < 0 ||
      compare((mantissa + 1n) * scaleDenominator, scaleNumerator) >= 0) {
    throw new Error("bollinger rounding invariant broken");
  }
  if (compare((2n * mantissa + 1n) * scaleDenominator, 2n * scaleNumerator) >= 0) mantissa += 1n;
  if (mantissa < pow10(digits - 1) || mantissa > pow10(digits)) {
    throw new Error("bollinger rounding invariant broken");
  }
  const result = Number((sign < 0 ? "-" : "") + mantissa.toString() + "e" + String(-shift));
  if (!Number.isFinite(result) || result === 0) {
    throw new Error("bollinger value is not representable as a finite nonzero binary64 number after rounding");
  }
  return result;
}

/** The algorithm before the reduction: every input at the full 2^1074 scale. */
function fullScaleBollinger(samples: readonly StudySample[], spec: BollingerSpec): BollingerResult {
  const { period, significantDigits } = spec;
  const n = integerUnits(period);
  const p = integerUnits(spec.k.numerator);
  const q = integerUnits(spec.k.denominator);
  const middleDenominator = n << DYADIC_SHIFT;
  const bandDenominator = q * middleDenominator;
  const middle: StudyPoint[] = [];
  const upper: StudyPoint[] = [];
  const lower: StudyPoint[] = [];
  const unavailable = (time: number, reason: "warm-up" | "unknown-input"): void => {
    for (const series of [middle, upper, lower]) series.push({ time, status: "unavailable", reason });
  };
  let run: bigint[] = [];
  let sum = 0n;
  let sumOfSquares = 0n;
  for (const sample of samples) {
    if (sample.value === null) {
      run = [];
      sum = 0n;
      sumOfSquares = 0n;
      unavailable(sample.time, "unknown-input");
      continue;
    }
    const units = dyadicUnits(sample.value);
    run.push(units);
    sum += units;
    sumOfSquares += units * units;
    if (run.length > period) {
      const oldest = run[run.length - 1 - period] as bigint;
      sum -= oldest;
      sumOfSquares -= oldest * oldest;
    }
    if (run.length < period) {
      unavailable(sample.time, "warm-up");
      continue;
    }
    const spread = n * sumOfSquares - sum * sum;
    if (spread < 0n) throw new Error("bollinger variance invariant broken");
    const radicand = p * p * spread;
    const time = sample.time;
    middle.push({ time, status: "available",
      value: roundSurdToSignificant(sum, 1, 0n, middleDenominator, significantDigits) });
    upper.push({ time, status: "available",
      value: roundSurdToSignificant(q * sum, 1, radicand, bandDenominator, significantDigits) });
    lower.push({ time, status: "available",
      value: roundSurdToSignificant(q * sum, -1, radicand, bandDenominator, significantDigits) });
  }
  return { spec: { ...spec, k: { ...spec.k } }, warmUp: period - 1, middle, upper, lower };
}

type Multiplier = readonly [numerator: number, denominator: number];
type Outcome = { kind: "computed"; result: BollingerResult } | { kind: "threw"; name: string; message: string };

const SMALLEST_SUBNORMAL = Number.MIN_VALUE;
const LARGEST_SUBNORMAL = 2 ** -1022 - 2 ** -1074;
const SMALLEST_NORMAL = 2 ** -1022;
const NOT_REPRESENTABLE = "bollinger value is not representable as a finite nonzero binary64 number after rounding";

function series(values: readonly (number | null)[]): StudySample[] {
  return values.map((value, index) => ({ time: index * 60, value }));
}

function bbSpec(period: number, [numerator, denominator]: Multiplier, significantDigits: number): BollingerSpec {
  return { formula: "bb@1", period, source: "close", deviation: "population", k: { numerator, denominator }, significantDigits };
}

function outcome(compute: () => BollingerResult): Outcome {
  try {
    return { kind: "computed", result: compute() };
  } catch (error) {
    assert.ok(error instanceof Error);
    return { kind: "threw", name: error.name, message: error.message };
  }
}

/** Both algorithms on the same input: the same points, or the same error. Returns what they agreed on. */
function assertParity(values: readonly (number | null)[], period: number, k: Multiplier, digits: number): Outcome {
  const spec = bbSpec(period, k, digits);
  const expected = outcome(() => fullScaleBollinger(series(values), spec));
  const actual = outcome(() => bollinger(series(values), spec));
  // Strict deep equality uses Object.is on numbers, so a -0 fails here, and so does one ulp.
  assert.deepEqual(actual, expected, "period " + period + ", k " + k.join("/") + ", digits " + digits);
  return actual;
}

/** Parity on an input that must compute; returns the available [middle, upper, lower] triples. */
function computedBands(values: readonly (number | null)[], period: number, k: Multiplier, digits: number): number[][] {
  const agreed = assertParity(values, period, k, digits);
  assert.ok(agreed.kind === "computed", "expected values, got an error");
  const { middle, upper, lower } = agreed.result;
  const triples: number[][] = [];
  middle.forEach((point, index) => {
    const [high, low] = [upper[index], lower[index]];
    if (point.status === "available" && high?.status === "available" && low?.status === "available") {
      triples.push([point.value, high.value, low.value]);
    }
  });
  return triples;
}

/** Deterministic numbers in [0, 1), so a failure repeats. */
function generator(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

function times(count: number, value: (index: number) => number): number[] {
  return Array.from({ length: count }, (_, index) => value(index));
}

// Mean 10 and population sigma exactly 2.
const FIVE_BARS = [6, 11, 11, 11, 11];

test("ordinary prices give the same bands as the full 2^1074 scale", () => {
  const next = generator(11);
  for (const magnitude of [1e-9, 0.0004, 1, 187.25, 64_000, 3e9]) {
    const decimals = times(45, () => Number((magnitude * (0.8 + 0.4 * next())).toPrecision(7)));
    assert.equal(computedBands(decimals, 20, [2, 1], 12).length, 26);
    const fullPrecision = times(45, () => magnitude * (0.8 + 0.4 * next()));
    assert.equal(computedBands(fullPrecision, 20, [2, 1], 17).length, 26);
  }
});

test("a long series slides without drift from the full scale", () => {
  const next = generator(23);
  let price = 150;
  const walk = times(600, () => (price = Number((price * (0.99 + 0.02 * next())).toFixed(6))));
  assert.equal(computedBands(walk, 20, [2, 1], 12).length, 581);
});

test("integers, equal values and powers of two give the same bands", () => {
  const next = generator(37);
  assert.equal(computedBands(times(30, () => 1 + Math.floor(next() * 1_000_000)), 5, [2, 1], 12).length, 26);
  assert.equal(computedBands(times(30, () => Number.MAX_SAFE_INTEGER - Math.floor(next() * 9)), 5, [2, 1], 17).length, 26);
  for (const value of [0.1, 1, 3, 4096, 123_456.789, 2 ** -1000, 2 ** 1000]) {
    // Sigma is 0, so all three series carry the value itself.
    assert.deepEqual(computedBands(times(9, () => value), 7, [2, 1], 17), times(3, () => value).map((v) => [v, v, v]));
  }
  // Ascending, descending and scattered exponents, below and above one.
  const exponents = times(24, (index) => index - 12);
  assert.equal(computedBands(exponents.map((power) => 2 ** power), 4, [3, 2], 17).length, 21);
  assert.equal(computedBands(exponents.map((power) => 2 ** -power), 4, [3, 2], 17).length, 21);
  assert.equal(computedBands(exponents.map((power) => 2 ** ((power * 7) % 40)), 4, [3, 2], 9).length, 21);
});

test("inputs that share more than 1074 trailing zero bits stop at an integer scale", () => {
  // 2 is 2^1075 units, so an uncapped shift would need a scale of 2^-1 and more for the larger factors.
  for (const power of [0, 1, 2, 52, 53, 60, 500, 1000]) {
    const factor = 2 ** power;
    assert.deepEqual(computedBands(FIVE_BARS.map((value) => value * factor), 5, [2, 1], 17),
      [[10 * factor, 14 * factor, 6 * factor]]);
    assert.deepEqual(computedBands([factor], 1, [2, 1], 17), [[factor, factor, factor]]);
  }
});

test("exact zero bands and exact decimal ties survive every common power of two", () => {
  for (const power of [-1000, -60, -1, 0, 1, 60, 1000]) {
    const scaled = FIVE_BARS.map((value) => value * 2 ** power);
    // Mean 10 and sigma 2: k = 5 puts the lower band on zero exactly, a positive zero.
    const zero = computedBands(scaled, 5, [5, 1], 12)[0]?.[2];
    assert.ok(Object.is(zero, 0), "power " + power + " gave " + zero);
    for (const digits of [1, 2, 3, 4]) computedBands(scaled, 5, [81, 16], digits);
  }
  // Unscaled, k = 81/16 gives 20.125 and -0.125: exact ties at four and two digits.
  assert.deepEqual(computedBands(FIVE_BARS, 5, [81, 16], 4), [[10, 20.13, -0.125]]);
  assert.deepEqual(computedBands(FIVE_BARS, 5, [81, 16], 2), [[10, 20, -0.13]]);
});

test("the smallest and largest binary64 inputs match alone and mixed", () => {
  const large = Number.MAX_VALUE / 4;
  const extremes = [SMALLEST_SUBNORMAL, LARGEST_SUBNORMAL, SMALLEST_NORMAL, large];
  for (const value of extremes) {
    assert.deepEqual(computedBands([value], 1, [2, 1], 17), [[value, value, value]]);
    assert.deepEqual(computedBands([value, value, value], 3, [2, 1], 17), [[value, value, value]]);
  }
  for (const first of extremes) {
    for (const second of extremes) {
      // Period 2 with k = 1 is exactly the larger and the smaller input.
      const [bands] = computedBands([first, second], 2, [1, 1], 17);
      assert.deepEqual(bands?.slice(1), [Math.max(first, second), Math.min(first, second)]);
    }
  }
  const mixed = [SMALLEST_SUBNORMAL, 1, large, 0.1, SMALLEST_NORMAL, 3, LARGEST_SUBNORMAL, 2 ** 1000, 187.25];
  assert.equal(computedBands(mixed, 3, [2, 1], 17).length, 7);
  assert.equal(computedBands([...mixed].reverse(), 4, [21, 10], 12).length, 6);
});

test("the one input with the lowest set bit limits the shift wherever it stands", () => {
  // The other inputs are all multiples of 2^20. A shift chosen without the fine one would drop its bits.
  const coarse = [3, 5, 9, 6, 7, 12].map((value) => value * 2 ** 20);
  for (const fine of [SMALLEST_SUBNORMAL, 2 ** -52, 0.1, 1, 1 + Number.EPSILON]) {
    for (let position = 0; position <= coarse.length; position += 1) {
      const values: (number | null)[] = [...coarse.slice(0, position), fine, ...coarse.slice(position)];
      const single = computedBands(values, 1, [2, 1], 17);
      assert.deepEqual(single[position], [fine, fine, fine], "position " + position);
      assert.equal(computedBands(values, 3, [2, 1], 17).length, 5);
      // Alone in its own run, after or before an unknown input.
      assert.equal(computedBands([...coarse, null, fine, null, ...coarse], 1, [2, 1], 17).length, 13);
    }
  }
});

test("null gaps, all-null, empty and warm-up-only input keep their unavailable points", () => {
  const gaps = [null, 6, 11.5, null, null, 0.1, 0.2, 0.3, 0.4, null, 2 ** 40, 2 ** 41, 2 ** 42, null];
  assert.equal(computedBands(gaps, 2, [2, 1], 12).length, 6);
  assert.equal(computedBands(gaps, 3, [2, 1], 17).length, 3);
  const reasons = (values: readonly (number | null)[], period: number): string[] => {
    const agreed = assertParity(values, period, [2, 1], 12);
    assert.ok(agreed.kind === "computed");
    return agreed.result.lower.map((point) => (point.status === "available" ? "available" : point.reason));
  };
  assert.deepEqual(reasons([null, null, null], 2), ["unknown-input", "unknown-input", "unknown-input"]);
  assert.deepEqual(reasons([], 2), []);
  assert.deepEqual(reasons([0.1, 7, SMALLEST_SUBNORMAL], 4), ["warm-up", "warm-up", "warm-up"]);
  assert.deepEqual(reasons([0.1, null, 7], 2), ["warm-up", "unknown-input", "warm-up"]);
});

test("every period, multiplier and digit setting in the grid agrees", () => {
  const next = generator(53);
  const prices = times(24, () => Number((187 + 4 * next()).toFixed(4)));
  const spread = times(24, () => (0.5 + next()) * 10 ** Math.floor(next() * 24 - 12));
  const multipliers: Multiplier[] = [[0, 1], [1, 3], [2, 1], [21, 10], [1_000_000, 20_000]];
  let points = 0;
  for (const values of [prices, spread]) {
    for (const period of [1, 2, 5, 20]) {
      for (const k of multipliers) {
        for (const digits of [1, 9, 12, 17]) points += computedBands(values, period, k, digits).length;
      }
    }
  }
  // 24 + 23 + 20 + 5 windows for the four periods, times 2 series * 5 multipliers * 4 digits.
  assert.equal(points, 72 * 40);
});

test("a value that is not representable throws the same error at either scale", () => {
  const cases: [string, (number | null)[], number, Multiplier, number][] = [
    ["the middle rounds up past the largest value", [Number.MAX_VALUE, Number.MAX_VALUE], 2, [0, 1], 1],
    ["the upper band overflows", [1e308, 1.7e308], 2, [50, 1], 12],
    ["the upper band overflows on inputs past the shift cap", [2 ** 1023, 1.5 * 2 ** 1023], 2, [50, 1], 17],
    ["the lower band underflows", [5e-324, 1e-323], 2, [2, 1], 17],
    ["the last window overflows after ordinary ones", [1, 2, 3, 0.1, Number.MAX_VALUE], 2, [50, 1], 12],
    ["an underflow follows an unknown input", [187.25, null, 5e-324, 1e-323], 2, [2, 1], 17],
  ];
  for (const [label, values, period, k, digits] of cases) {
    assert.deepEqual(assertParity(values, period, k, digits),
      { kind: "threw", name: "Error", message: NOT_REPRESENTABLE }, label);
  }
});

test("ordinary prices are rounded on short integers, not on padded ones", (t) => {
  // Both algorithms size their integers with toString(2), so the lengths of its results are the bit widths
  // that every rounding step works on.
  const prices = [187.25, 187.5, 186.1, 188.0625, 187.9, 186.7, 187.3];
  const spec = bbSpec(5, [2, 1], 12);
  const bitWidths = (compute: () => BollingerResult): number[] => {
    const spy = t.mock.method(BigInt.prototype, "toString");
    try {
      assert.equal(compute().middle.length, prices.length);
      return spy.mock.calls.filter((call) => call.arguments[0] === 2).map((call) => String(call.result).length);
    } finally {
      spy.mock.restore();
    }
  };
  const before = bitWidths(() => fullScaleBollinger(series(prices), spec));
  const after = bitWidths(() => bollinger(series(prices), spec));
  // Three windows, three values in each, several measured integers per value.
  assert.ok(before.length > 9 && before.every((width) => width > 1_000), "full scale widths " + before.join(" "));
  // One wide integer is left per call. It is the lowest set bit of all inputs, sized once for the shift.
  assert.equal(after.length, before.length + 1);
  assert.equal(after.filter((width) => width > 300).length, 1, "reduced scale widths " + after.join(" "));
});
