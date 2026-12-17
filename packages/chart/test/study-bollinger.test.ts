import assert from "node:assert/strict";
import { test } from "node:test";
import type { Candle } from "../src/candles.js";
import {
  BOLLINGER_DEVIATION,
  BOLLINGER_FORMULA,
  bollinger,
  MAX_BOLLINGER_K,
  MAX_BOLLINGER_K_TERM,
  type BollingerResult,
  type BollingerSpec,
} from "../src/study-bollinger.js";
import {
  MAX_SIGNIFICANT_DIGITS,
  MAX_STUDY_PERIOD,
  MAX_STUDY_SAMPLES,
  samplesFromCandles,
  sma,
  SMA_FORMULA,
  unavailableSpans,
  type StudyPoint,
  type StudySample,
} from "../src/studies.js";

function series(values: (number | null)[], start = 0, step = 60): StudySample[] {
  return values.map((value, index) => ({ time: start + index * step, value }));
}

function bbSpec(period: number, numerator = 2, denominator = 1, significantDigits = 12): BollingerSpec {
  return {
    formula: BOLLINGER_FORMULA,
    period,
    source: "close",
    deviation: BOLLINGER_DEVIATION,
    k: { numerator, denominator },
    significantDigits,
  };
}

function values(points: StudyPoint[]): (number | string)[] {
  return points.map((point) => (point.status === "available" ? point.value : point.reason));
}

function bands(result: BollingerResult): { middle: (number | string)[]; upper: (number | string)[]; lower: (number | string)[] } {
  return { middle: values(result.middle), upper: values(result.upper), lower: values(result.lower) };
}

function candle(time: number, close: number): Candle {
  return { time, open: close, high: close, low: close, close, volumeBase: 1n, volumeQuote: 1n, trades: 1 };
}

// Mean 10; deviations -4, 1, 1, 1, 1; squares sum to 20; population variance 4, so sigma is exactly 2.
const FIVE_BARS = [6, 11, 11, 11, 11];

test("hand-computed five-bar window: middle 10, sigma 2, upper 14, lower 6", () => {
  const result = bollinger(series(FIVE_BARS), bbSpec(5));
  assert.deepEqual(bands(result), {
    middle: ["warm-up", "warm-up", "warm-up", "warm-up", 10],
    upper: ["warm-up", "warm-up", "warm-up", "warm-up", 14],
    lower: ["warm-up", "warm-up", "warm-up", "warm-up", 6],
  });
  assert.equal(result.warmUp, 4);
  assert.deepEqual(result.spec, {
    formula: "bb@1",
    period: 5,
    source: "close",
    deviation: "population",
    k: { numerator: 2, denominator: 1 },
    significantDigits: 12,
  });
  assert.ok(Object.isFrozen(result.spec));
  assert.ok(Object.isFrozen(result.spec.k));
});

test("bands use the population deviation, not the sample deviation", () => {
  const upper = bollinger(series(FIVE_BARS), bbSpec(5)).upper[4];
  // Sample variance would be 20 / 4 = 5, giving upper = 10 + 2 * sqrt(5) = 14.4721359550.
  assert.deepEqual(upper, { time: 240, status: "available", value: 14 });
  assert.equal(Number((10 + 2 * Math.sqrt(5)).toPrecision(12)), 14.472135955);
  for (const deviation of ["sample", "Population", undefined, null]) {
    assert.throws(
      () => bollinger(series(FIVE_BARS), { ...bbSpec(5), deviation } as unknown as BollingerSpec),
      /bollinger deviation must be "population" \(divide by the period\); bb@1 has no sample deviation/,
    );
  }
});

test("the window slides one bar at a time with exact sums", () => {
  // Second window 11, 11, 11, 11, 16: mean 12, squares of deviations sum to 20, sigma 2.
  const result = bollinger(series([...FIVE_BARS, 16]), bbSpec(5));
  assert.deepEqual(result.middle.slice(4).map((point) => point.status === "available" && point.value), [10, 12]);
  assert.deepEqual(result.upper.slice(4).map((point) => point.status === "available" && point.value), [14, 16]);
  assert.deepEqual(result.lower.slice(4).map((point) => point.status === "available" && point.value), [6, 8]);
});

test("an irrational sigma rounds to the stated significant digits", () => {
  // 1..5: mean 3, population variance 2, sigma sqrt(2); 3 +- 2 * 1.41421356237309505
  const result = bollinger(series([1, 2, 3, 4, 5]), bbSpec(5));
  assert.deepEqual(values(result.middle).slice(4), [3]);
  assert.deepEqual(values(result.upper).slice(4), [5.82842712475]);
  assert.deepEqual(values(result.lower).slice(4), [0.171572875254]);
});

test("a constant series collapses both bands onto the middle exactly", () => {
  // 0.1 is not exact in binary. A float sum of squares can leave a residue; exact sums leave none.
  for (const value of [0.1, 1 / 3, 123456.789, 5e-324, Number.MAX_VALUE / 2]) {
    const result = bollinger(series(new Array<number>(30).fill(value)), bbSpec(7, 2, 1, 17));
    for (let index = 6; index < 30; index += 1) {
      assert.deepEqual(result.upper[index], result.middle[index]);
      assert.deepEqual(result.lower[index], result.middle[index]);
      assert.deepEqual(result.middle[index], { time: index * 60, status: "available", value });
    }
  }
});

test("k = 0 puts both bands on the middle", () => {
  const result = bollinger(series([3, 9, 1.5, 7, 2, 8.25, 4]), bbSpec(3, 0, 7, 17));
  assert.deepEqual(values(result.upper), values(result.middle));
  assert.deepEqual(values(result.lower), values(result.middle));
  assert.deepEqual(result.spec.k, { numerator: 0, denominator: 7 });
});

test("a rational k is applied exactly and echoed unreduced", () => {
  const threeHalves = bollinger(series(FIVE_BARS), bbSpec(5, 3, 2));
  assert.deepEqual(values(threeHalves.upper).slice(4), [13]);
  assert.deepEqual(values(threeHalves.lower).slice(4), [7]);
  const sixQuarters = bollinger(series(FIVE_BARS), bbSpec(5, 6, 4));
  assert.deepEqual(bands(sixQuarters), bands(threeHalves));
  assert.deepEqual(sixQuarters.spec.k, { numerator: 6, denominator: 4 });
});

test("warm-up leaves period - 1 points unavailable in all three series", () => {
  const short = bollinger(series([10, 20, 30]), bbSpec(4));
  for (const points of [short.middle, short.upper, short.lower]) {
    assert.deepEqual(values(points), ["warm-up", "warm-up", "warm-up"]);
  }
  const long = bollinger(series([10, 20, 30, 40, 50, 60]), bbSpec(4));
  for (const points of [long.middle, long.upper, long.lower]) {
    assert.deepEqual(values(points).slice(0, 3), ["warm-up", "warm-up", "warm-up"]);
    assert.ok(points.slice(3).every((point) => point.status === "available"));
  }
  const empty = bollinger([], bbSpec(4));
  assert.deepEqual([empty.middle, empty.upper, empty.lower], [[], [], []]);
});

test("an unknown input is never zero and restarts the window with a fresh warm-up", () => {
  const input = series([...FIVE_BARS, null, ...FIVE_BARS]);
  const result = bollinger(input, bbSpec(5));
  const expected = (value: number): (number | string)[] =>
    ["warm-up", "warm-up", "warm-up", "warm-up", value, "unknown-input", "warm-up", "warm-up", "warm-up", "warm-up", value];
  assert.deepEqual(bands(result), { middle: expected(10), upper: expected(14), lower: expected(6) });
  assert.deepEqual(unavailableSpans(result.upper).map((span) => [span.reason, span.points]),
    [["warm-up", 4], ["unknown-input", 1], ["warm-up", 4]]);
  // A leading unknown and back-to-back unknowns keep restarting.
  const leading = bollinger(series([null, null, 4, 4]), bbSpec(2));
  assert.deepEqual(values(leading.lower), ["unknown-input", "unknown-input", "warm-up", 4]);
});

test("the three series stay aligned point by point", () => {
  const input = series([5, 6, null, 7, 8, 9, 10, null, 11, 12, 13], 1_000, 300);
  const result = bollinger(input, bbSpec(2, 7, 3, 9));
  for (const points of [result.middle, result.upper, result.lower]) {
    assert.equal(points.length, input.length);
    assert.deepEqual(points.map((point) => point.time), input.map((sample) => sample.time));
  }
  for (let index = 0; index < input.length; index += 1) {
    const [middle, upper, lower] = [result.middle[index], result.upper[index], result.lower[index]] as StudyPoint[];
    assert.equal(upper.status, middle.status);
    assert.equal(lower.status, middle.status);
    if (middle.status === "unavailable" && upper.status === "unavailable" && lower.status === "unavailable") {
      assert.equal(upper.reason, middle.reason);
      assert.equal(lower.reason, middle.reason);
    } else if (middle.status === "available" && upper.status === "available" && lower.status === "available") {
      assert.ok(lower.value <= middle.value && middle.value <= upper.value);
    }
  }
});

test("the lower band can be exactly zero or negative but never minus zero", () => {
  // Mean 10, sigma 2: k = 5 reaches 0 exactly, and k = 6 goes below it.
  const zero = bollinger(series(FIVE_BARS), bbSpec(5, 5)).lower[4];
  assert.ok(zero?.status === "available" && Object.is(zero.value, 0));
  assert.deepEqual(values(bollinger(series(FIVE_BARS), bbSpec(5, 6)).lower).slice(4), [-2]);
  const widest = bollinger(series(FIVE_BARS), bbSpec(5, MAX_BOLLINGER_K));
  assert.deepEqual([values(widest.upper)[4], values(widest.lower)[4]], [110, -90]);
});

test("cancellation near zero is exact: lower band equals minus epsilon", () => {
  // 1 and 3 + 2^-51: mean 2 + 2^-52, sigma 1 + 2^-52, so mean - 2 * sigma = -2^-52 exactly.
  const result = bollinger(series([1, 3 + 2 ** -51]), bbSpec(2, 2, 1, 17));
  assert.deepEqual(values(result.lower), ["warm-up", -Number.EPSILON]);
});

test("period 2 with k = 1 gives the exact pair min and max", () => {
  // mean +- |b - a| / 2 is exactly the max and the min. 17 digits round-trip every binary64.
  let seed = 0x2545f491;
  const next = (): number => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    return seed / 2 ** 32;
  };
  const input: number[] = [];
  for (let index = 0; index < 400; index += 1) input.push((next() + 1e-9) * 10 ** Math.floor(next() * 24 - 12));
  const result = bollinger(series(input), bbSpec(2, 1, 1, 17));
  for (let index = 1; index < input.length; index += 1) {
    const pair = [input[index - 1] as number, input[index] as number];
    assert.deepEqual(result.upper[index], { time: index * 60, status: "available", value: Math.max(...pair) });
    assert.deepEqual(result.lower[index], { time: index * 60, status: "available", value: Math.min(...pair) });
  }
});

test("rounding takes the exact mean, unlike a binary64 left-to-right sum", () => {
  // The exact mean of the binary values of 0.1, 0.2 and 0.3 is 0.20000000000000000185.... A float sum gives 0.6000000000000001.
  const input = series([0.1, 0.2, 0.3]);
  const result = bollinger(input, bbSpec(3, 0, 1, 17));
  assert.deepEqual(values(result.middle), ["warm-up", "warm-up", 0.2]);
  const floatSma = sma(input, { formula: SMA_FORMULA, period: 3, source: "close", significantDigits: 17 });
  assert.deepEqual(values(floatSma.points), ["warm-up", "warm-up", 0.20000000000000004]);
});

test("an exact decimal tie rounds half away from zero, either sign", () => {
  // Mean 10, sigma 2, k = 81/16: bands 20.125 and -0.125, both exact in binary.
  const at = (digits: number): (number | string)[] => {
    const result = bollinger(series(FIVE_BARS), bbSpec(5, 81, 16, digits));
    return [values(result.upper)[4] as number, values(result.lower)[4] as number];
  };
  assert.deepEqual(at(4), [20.13, -0.125]);
  assert.deepEqual(at(2), [20, -0.13]);
  assert.deepEqual(at(3), [20.1, -0.125]);
  assert.deepEqual(at(1), [20, -0.1]);
  assert.deepEqual(values(bollinger(series([0.125]), bbSpec(1, 1, 1, 2)).middle), [0.13]);
});

// Independent oracle: two-pass deviations from the mean, a decimal fixed point with 80 extra digits,
// and half-up rounding on the digit string. Different method from the module, same definition.
function oracleBand(window: readonly number[], numerator: number, denominator: number, sign: 1 | 0 | -1,
  digits: number): number | "near-tie" {
  let shift = 0;
  const scaled = window.map((value) => {
    let current = value;
    let power = 0;
    while (!Number.isInteger(current)) {
      current *= 2;
      power += 1;
    }
    shift = Math.max(shift, power);
    return { current, power };
  });
  const units = scaled.map(({ current, power }) => BigInt(current) << BigInt(shift - power));
  const n = BigInt(window.length);
  const total = units.reduce((sum, value) => sum + value, 0n);
  // Deviations scaled by n: n * x_i - total; population variance = sum(dev^2) / n^3 in these units.
  const squares = units.reduce((sum, value) => sum + (n * value - total) ** 2n, 0n);
  const extra = 80n;
  const ten = 10n ** extra;
  // value * 10^80 * n * 2^shift * q = q * total * 10^80 + sign * p * sqrt(squares * 10^160 / n)
  const radicand = squares * ten * ten / n;
  let root = 0n;
  if (radicand > 0n) {
    root = 1n << BigInt(Math.ceil(radicand.toString(2).length / 2));
    for (;;) {
      const nextRoot = (root + radicand / root) >> 1n;
      if (nextRoot >= root) break;
      root = nextRoot;
    }
  }
  const scaledValue = BigInt(denominator) * total * ten + BigInt(sign) * BigInt(numerator) * root;
  const divisor = n * (1n << BigInt(shift)) * BigInt(denominator);
  const negative = scaledValue < 0n;
  const magnitude = (negative ? -scaledValue : scaledValue) / divisor;
  if (magnitude === 0n) return 0;
  const text = magnitude.toString();
  const head = text.slice(0, digits);
  const tail = text.slice(digits).padEnd(1, "0");
  // The oracle is accurate to within a few units in its last place; a tail this close to half is not decided here.
  if (/^(?:49{20,}|50{20,})/u.test(tail.slice(0, -4))) return "near-tie";
  let mantissa = BigInt(head);
  if (Number(tail[0]) >= 5) mantissa += 1n;
  const exponent = text.length - digits - Number(extra);
  return Number((negative ? "-" : "") + mantissa.toString() + "e" + String(exponent));
}

test("agrees with an independent two-pass decimal oracle to every stated digit", () => {
  let seed = 7;
  const next = (): number => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed / 2 ** 32;
  };
  let compared = 0;
  let skipped = 0;
  for (let round = 0; round < 80; round += 1) {
    const period = 1 + Math.floor(next() * 12);
    const denominator = 1 + Math.floor(next() * 100);
    const numerator = Math.floor(next() * (MAX_BOLLINGER_K * denominator + 1));
    const digits = 1 + Math.floor(next() * MAX_SIGNIFICANT_DIGITS);
    const scale = 10 ** Math.floor(next() * 16 - 8);
    const input: number[] = [];
    for (let index = 0; index < period + 6; index += 1) input.push((0.5 + next()) * scale);
    const result = bollinger(series(input), bbSpec(period, numerator, denominator, digits));
    for (let end = period - 1; end < input.length; end += 1) {
      const window = input.slice(end - period + 1, end + 1);
      for (const [points, sign] of [[result.middle, 0], [result.upper, 1], [result.lower, -1]] as const) {
        const expected = oracleBand(window, numerator, denominator, sign, digits);
        if (expected === "near-tie") {
          skipped += 1;
          continue;
        }
        assert.deepEqual(points[end], { time: end * 60, status: "available", value: expected },
          "period " + period + " k " + numerator + "/" + denominator + " digits " + digits + " end " + end);
        compared += 1;
      }
    }
  }
  assert.ok(compared > 1_500 && skipped < 3, "compared " + compared + ", skipped " + skipped);
});

test("period bounds match studies.ts and period 1 has a zero sigma", () => {
  for (const period of [0, -1, 1.5, MAX_STUDY_PERIOD + 1, Number.NaN, "5"]) {
    assert.throws(() => bollinger(series([1, 2]), { ...bbSpec(1), period } as unknown as BollingerSpec),
      /bollinger period must be an integer from 1 to 1000/);
  }
  const single = bollinger(series([5, 7.5, 9]), bbSpec(1, MAX_BOLLINGER_K, 1, 17));
  assert.equal(single.warmUp, 0);
  for (const points of [single.middle, single.upper, single.lower]) assert.deepEqual(values(points), [5, 7.5, 9]);
  const widest = bollinger(series(new Array<number>(MAX_STUDY_PERIOD).fill(2)), bbSpec(MAX_STUDY_PERIOD));
  assert.deepEqual(values(widest.upper).slice(-1), [2]);
  assert.equal(widest.warmUp, MAX_STUDY_PERIOD - 1);
});

test("k bounds: integer terms, a positive denominator and at most 50 are enforced", () => {
  const withK = (k: unknown): BollingerSpec => ({ ...bbSpec(5), k } as unknown as BollingerSpec);
  for (const numerator of [-1, 1.5, MAX_BOLLINGER_K_TERM + 1, Number.NaN, "2", 2n, null]) {
    assert.throws(() => bollinger(series(FIVE_BARS), withK({ numerator, denominator: 1 })),
      /bollinger k numerator must be an integer from 0 to 1000000/);
  }
  for (const denominator of [0, -1, 0.5, MAX_BOLLINGER_K_TERM + 1, Number.POSITIVE_INFINITY, undefined]) {
    assert.throws(() => bollinger(series(FIVE_BARS), withK({ numerator: 2, denominator })),
      /bollinger k denominator must be an integer from 1 to 1000000/);
  }
  for (const k of [{ numerator: 51, denominator: 1 }, { numerator: MAX_BOLLINGER_K_TERM, denominator: 19_999 }]) {
    assert.throws(() => bollinger(series(FIVE_BARS), withK(k)), /bollinger k must be at most 50/);
  }
  for (const k of [2, null, undefined, "2/1"]) {
    assert.throws(() => bollinger(series(FIVE_BARS), withK(k)), /bollinger k must be an object with numerator and denominator/);
  }
  const edge = bollinger(series(FIVE_BARS), withK({ numerator: MAX_BOLLINGER_K_TERM, denominator: 20_000 }));
  assert.deepEqual(values(edge.upper).slice(4), [110]);
});

test("formula, source and significant digits are refused when invalid", () => {
  const cases: [unknown, RegExp][] = [
    [null, /bollinger spec must be an object/],
    [{ ...bbSpec(5), formula: SMA_FORMULA }, /bollinger formula must be bb@1/],
    [{ ...bbSpec(5), formula: "bb@2" }, /bollinger formula must be bb@1/],
    [{ ...bbSpec(5), source: "volume" }, /bollinger source must be one of open, high, low, close/],
    [{ ...bbSpec(5), source: undefined }, /bollinger source must be one of/],
    [{ ...bbSpec(5), significantDigits: 0 }, /bollinger significantDigits must be an integer from 1 to 17/],
    [{ ...bbSpec(5), significantDigits: 18 }, /bollinger significantDigits must be an integer from 1 to 17/],
    [{ ...bbSpec(5), significantDigits: 2.5 }, /bollinger significantDigits must be an integer from 1 to 17/],
  ];
  for (const [spec, message] of cases) {
    assert.throws(() => bollinger(series(FIVE_BARS), spec as BollingerSpec), message);
  }
});

test("invalid samples are refused, never read as zero or averaged across a hole", () => {
  const cases: [unknown, RegExp][] = [
    ["not an array", /bollinger samples must be an array/],
    [[null], /bollinger sample must be an object/],
    [[{ time: -1, value: 1 }], /bollinger sample time must be a finite nonnegative number/],
    [[{ time: 0, value: 1 }, { time: 0, value: 2 }], /strictly increasing in time/],
    [[{ time: 0, value: 1 }, { time: 60, value: 2 }, { time: 180, value: 3 }], /evenly spaced in time; send a missing bucket as value null, at 180/],
    [series([1, 0]), /positive finite number or null for unknown, at 60/],
    [series([1, -2]), /positive finite number or null for unknown/],
    [series([Number.NaN]), /positive finite number or null for unknown/],
    [series([Number.POSITIVE_INFINITY]), /positive finite number or null for unknown/],
    [[{ time: 0, value: "1" }], /positive finite number or null for unknown/],
    [[{ time: 0 }], /positive finite number or null for unknown/],
    [series(new Array<number>(MAX_STUDY_SAMPLES + 1).fill(1)), /bollinger takes at most 10000 samples/],
  ];
  for (const [samples, message] of cases) {
    assert.throws(() => bollinger(samples as StudySample[], bbSpec(1)), message);
  }
});

test("a band that rounds past binary64 range throws instead of drawing Infinity or zero", () => {
  assert.throws(() => bollinger(series([Number.MAX_VALUE, Number.MAX_VALUE]), bbSpec(2, 0, 1, 1)),
    /bollinger value is not representable as a finite nonzero binary64 number after rounding/);
  assert.throws(() => bollinger(series([1e308, 1.7e308]), bbSpec(2, MAX_BOLLINGER_K)),
    /not representable as a finite nonzero binary64 number/);
  // 5e-324 and 1e-323: mean 1.5 units, sigma 0.5 units; k = 2 leaves half a unit, below binary64's smallest step.
  assert.throws(() => bollinger(series([5e-324, 1e-323]), bbSpec(2, 2, 1, 17)), /not representable/);
  assert.deepEqual(values(bollinger(series([5e-324, 1e-323]), bbSpec(2, 1, 1, 17)).lower), ["warm-up", 5e-324]);
});

test("inputs stay unmodified and later edits never reach the result", () => {
  const input = series([...FIVE_BARS, null, 3]);
  const before = structuredClone(input);
  const spec = bbSpec(5, 3, 2);
  const result = bollinger(input, spec);
  assert.deepEqual(input, before);
  spec.k.numerator = 9;
  spec.period = 2;
  assert.deepEqual(result.spec.k, { numerator: 3, denominator: 2 });
  assert.equal(result.spec.period, 5);
  assert.deepEqual(bands(bollinger(input, bbSpec(5, 3, 2))), bands(result));
});

test("samplesFromCandles input: an empty bucket becomes unknown input in every band", () => {
  const candles = [60, 120, 180, 240, 300].map((time, index) => candle(time, FIVE_BARS[index] as number));
  const withHole = [...candles.slice(0, 2), ...candles.slice(3)];
  const full = bollinger(samplesFromCandles(candles, "1m", "close", 60, 300), bbSpec(5));
  assert.deepEqual(values(full.upper).slice(4), [14]);
  const holed = bollinger(samplesFromCandles(withHole, "1m", "close", 60, 300), bbSpec(2));
  assert.deepEqual(values(holed.middle), ["warm-up", 8.5, "unknown-input", "warm-up", 11]);
  // 6 and 11: mean 8.5, sigma 2.5, lower 8.5 - 5 = 3.5.
  assert.deepEqual(values(holed.lower), ["warm-up", 3.5, "unknown-input", "warm-up", 11]);
});

test("the full sample and period limits compute without error", () => {
  const input: number[] = [];
  for (let index = 0; index < MAX_STUDY_SAMPLES; index += 1) input.push(100 + (index % 37) * 0.25 + (index % 11) * 1e-6);
  const result = bollinger(series(input), bbSpec(MAX_STUDY_PERIOD, 2, 1, MAX_SIGNIFICANT_DIGITS));
  assert.equal(result.upper.filter((point) => point.status === "available").length, MAX_STUDY_SAMPLES - MAX_STUDY_PERIOD + 1);
  const last = MAX_STUDY_SAMPLES - 1;
  const window = input.slice(last - MAX_STUDY_PERIOD + 1);
  assert.deepEqual(result.lower[last], {
    time: last * 60, status: "available", value: oracleBand(window, 2, 1, -1, MAX_SIGNIFICANT_DIGITS),
  });
});
