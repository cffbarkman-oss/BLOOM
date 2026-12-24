/**
 * Bollinger bands study (CH05-STUDIES): a moving average with a band of k standard deviations on
 * each side.
 *
 * Like the moving averages in `studies.ts`, a band is a claim about the price. It must say how it
 * was computed, and must not show a value it has no basis for:
 *
 *   - The spec names the formula version, the period, the source field, the deviation kind, the
 *     multiplier k and the output rounding. None of them has a default. The result echoes the spec.
 *   - The deviation is the POPULATION standard deviation (divide by `period`), not the sample one
 *     (divide by `period - 1`). The spec must say `deviation: "population"`, so a surface cannot
 *     silently assume the other kind; any other value is refused.
 *   - k is an exact rational, `numerator / denominator`, both integers, so "2" and "2.1" are what
 *     they say and not a binary approximation of them.
 *   - Warm-up and unknown input work exactly as in `studies.ts`: the first `period - 1` points of
 *     each run of known inputs are "warm-up"; an unknown input (`value: null`) is "unknown-input"
 *     and the window restarts after it. The three series are aligned: one point per sample in each,
 *     same times, and at every index the three have the same status and reason.
 *   - Samples must be evenly spaced in time, with positive finite values or null; the same rule as
 *     `studies.ts`, so `samplesFromCandles` produces valid input.
 *
 * Formula (version 1, fixed; a change is a new version string):
 *
 *   bb@1  over the last `period` inputs x_1 .. x_n of the current run (n = period):
 *         middle = mean = (x_1 + ... + x_n) / n
 *         sigma  = sqrt(((x_1 - mean)^2 + ... + (x_n - mean)^2) / n)      (population)
 *         upper  = middle + k * sigma
 *         lower  = middle - k * sigma
 *
 * Exactness: every input is a binary64 number, so each one is an exact dyadic rational. The window sums
 * of x and x^2 are kept as exact bigints, so the mean and the variance are exact rationals and a
 * band is exactly (A + t * sqrt(Q)) / B for integers A, Q, B and t = +1 or -1. No float sum, no
 * cancellation error: a constant series has sigma exactly 0 and its bands equal the middle, and the
 * middle is the exact mean (sma@1's formula, without sma@1's binary64 sum, so at 16 or 17 digits it
 * can differ from `sma` in the last digit; it is the correctly rounded one).
 *
 * Rounding: internal state is never rounded. Each available value of each series is rounded once,
 * from its exact value, to `significantDigits` significant digits, half away from zero (an exact
 * tie takes the larger magnitude, the tie rule `studies.ts` gets from `toPrecision`), then converted
 * to the nearest binary64. The square root is never approximated for the decision: the digits and
 * the tie are settled by exact integer comparisons of squares. The bands are not built from the
 * rounded middle, so upper - middle and middle - lower can differ in the last digit.
 *
 * Sign: middle and upper are always positive. lower is a statistical band, not a price: it is zero
 * when k * sigma equals the mean exactly and negative when it is larger. A zero lower band is a
 * computed 0 (never -0). It never stands for "unknown". A log-scale axis has to clip such a band,
 * not treat it as missing.
 *
 * Everything here is pure and deterministic. Display data only, not an executable price.
 */

import {
  MAX_SIGNIFICANT_DIGITS,
  MAX_STUDY_PERIOD,
  MAX_STUDY_SAMPLES,
  STUDY_SOURCES,
  type StudyPoint,
  type StudySample,
  type StudySource,
} from "./studies.js";

export const BOLLINGER_FORMULA = "bb@1";

/** The only deviation kind bb@1 uses: divide by the period, not by period - 1. */
export const BOLLINGER_DEVIATION = "population";

/** Largest multiplier k a spec may ask for. */
export const MAX_BOLLINGER_K = 50;

/** Largest numerator or denominator of k, so k has at most six decimal places of resolution. */
export const MAX_BOLLINGER_K_TERM = 1_000_000;

/** The multiplier k as the exact fraction numerator / denominator. */
export interface BollingerMultiplier {
  /** An integer from 0 to MAX_BOLLINGER_K_TERM; 0 makes both bands equal the middle. */
  numerator: number;
  /** An integer from 1 to MAX_BOLLINGER_K_TERM. */
  denominator: number;
}

export interface BollingerSpec {
  formula: typeof BOLLINGER_FORMULA;
  /** Inputs per window: an integer from 1 to MAX_STUDY_PERIOD. */
  period: number;
  /** Candle field the samples were taken from; recorded so the bands can say what they measure. */
  source: StudySource;
  /** Must be "population"; stated so no surface assumes the sample deviation. */
  deviation: typeof BOLLINGER_DEVIATION;
  /** Band width in standard deviations, from 0 to MAX_BOLLINGER_K. */
  k: BollingerMultiplier;
  /** Output rounding, an integer from 1 to MAX_SIGNIFICANT_DIGITS. */
  significantDigits: number;
}

export interface BollingerResult {
  /** Copy of the validated spec the points were computed with (k copied too). */
  spec: Readonly<Omit<BollingerSpec, "k"> & { k: Readonly<BollingerMultiplier> }>;
  /** Unavailable points at the start of each run of known inputs: `period - 1`. */
  warmUp: number;
  /** Mean of the window. One point per input sample; values always positive. */
  middle: StudyPoint[];
  /** middle + k * sigma. Aligned with `middle`; values always positive. */
  upper: StudyPoint[];
  /** middle - k * sigma. Aligned with `middle`; an available value may be 0 or negative. */
  lower: StudyPoint[];
}

function checkedTerm(value: unknown, name: string, min: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > MAX_BOLLINGER_K_TERM) {
    throw new Error("bollinger k " + name + " must be an integer from " + min + " to " + MAX_BOLLINGER_K_TERM);
  }
  return value;
}

function checkedSpec(spec: BollingerSpec): BollingerResult["spec"] {
  if (typeof spec !== "object" || spec === null) throw new Error("bollinger spec must be an object");
  if (spec.formula !== BOLLINGER_FORMULA) throw new Error("bollinger formula must be " + BOLLINGER_FORMULA);
  if (typeof spec.period !== "number" || !Number.isInteger(spec.period) || spec.period < 1 ||
      spec.period > MAX_STUDY_PERIOD) {
    throw new Error("bollinger period must be an integer from 1 to " + MAX_STUDY_PERIOD);
  }
  if (typeof spec.source !== "string" || !(STUDY_SOURCES as readonly string[]).includes(spec.source)) {
    throw new Error("bollinger source must be one of " + STUDY_SOURCES.join(", "));
  }
  if (spec.deviation !== BOLLINGER_DEVIATION) {
    throw new Error("bollinger deviation must be \"" + BOLLINGER_DEVIATION + "\" (divide by the period); " +
      BOLLINGER_FORMULA + " has no sample deviation");
  }
  const k: unknown = spec.k;
  if (typeof k !== "object" || k === null) {
    throw new Error("bollinger k must be an object with numerator and denominator");
  }
  const numerator = checkedTerm((k as BollingerMultiplier).numerator, "numerator", 0);
  const denominator = checkedTerm((k as BollingerMultiplier).denominator, "denominator", 1);
  // Both terms are at most 10^6, so the product is an exact integer.
  if (numerator > MAX_BOLLINGER_K * denominator) throw new Error("bollinger k must be at most " + MAX_BOLLINGER_K);
  if (typeof spec.significantDigits !== "number" || !Number.isInteger(spec.significantDigits) ||
      spec.significantDigits < 1 || spec.significantDigits > MAX_SIGNIFICANT_DIGITS) {
    throw new Error("bollinger significantDigits must be an integer from 1 to " + MAX_SIGNIFICANT_DIGITS);
  }
  return Object.freeze({
    formula: BOLLINGER_FORMULA,
    period: spec.period,
    source: spec.source,
    deviation: BOLLINGER_DEVIATION,
    k: Object.freeze({ numerator, denominator }),
    significantDigits: spec.significantDigits,
  });
}

function assertBollingerSamples(samples: readonly StudySample[]): void {
  if (!Array.isArray(samples)) throw new Error("bollinger samples must be an array");
  if (samples.length > MAX_STUDY_SAMPLES) throw new Error("bollinger takes at most " + MAX_STUDY_SAMPLES + " samples");
  let previous = -1;
  let step: number | undefined;
  for (const sample of samples) {
    if (typeof sample !== "object" || sample === null) throw new Error("bollinger sample must be an object");
    if (typeof sample.time !== "number" || !Number.isFinite(sample.time) || sample.time < 0) {
      throw new Error("bollinger sample time must be a finite nonnegative number");
    }
    if (sample.time <= previous) throw new Error("bollinger samples must be strictly increasing in time");
    if (previous >= 0) {
      const gap = sample.time - previous;
      if (step === undefined) {
        step = gap;
      } else if (gap !== step) {
        // An uneven step means a bucket is missing; a window across it would mix prices over the hole.
        throw new Error("bollinger samples must be evenly spaced in time; send a missing bucket as value null, at " +
          sample.time);
      }
    }
    previous = sample.time;
    if (sample.value === null) continue;
    if (typeof sample.value !== "number" || !Number.isFinite(sample.value) || sample.value <= 0) {
      throw new Error("bollinger sample value must be a positive finite number or null for unknown, at " + sample.time);
    }
  }
}

// Every nonnegative finite binary64 is an integer multiple of 2^-1074, so scaling by 2^1074 is exact.
const DYADIC_SHIFT = 1074n;

/** The exact value of a nonnegative finite binary64 times 2^1074, as a bigint. */
function dyadicUnits(value: number): bigint {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  const exponent = (bits >> 52n) & 0x7ffn;
  const fraction = bits & ((1n << 52n) - 1n);
  if (exponent === 0n) return fraction; // zero or subnormal: fraction * 2^-1074
  return (fraction | (1n << 52n)) << (exponent - 1n);
}

/** A nonnegative safe integer as a bigint, exactly. */
function integerUnits(value: number): bigint {
  return dyadicUnits(value) >> DYADIC_SHIFT;
}

/** 10^power for a nonnegative integer power, by repeated squaring. */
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

/**
 * The largest shift d, from 0 to 1074, for which 2^d divides `dyadicUnits` of every known sample, so
 * shifting each of them right by d loses no bit. 0 when no sample is known. An OR has as many trailing
 * zero bits as its operand with the fewest. The cap keeps the reduced scale 2^(1074 - d) an integer:
 * inputs that are all multiples of 2 share more than 1074 zero bits.
 */
function sharedShift(samples: readonly StudySample[]): bigint {
  let combined = 0n;
  for (const sample of samples) {
    if (sample.value !== null) combined |= dyadicUnits(sample.value);
  }
  if (combined === 0n) return 0n;
  // combined & -combined keeps only the lowest set bit.
  const trailingZeros = integerUnits(bitLength(combined & -combined) - 1);
  return trailingZeros < DYADIC_SHIFT ? trailingZeros : DYADIC_SHIFT;
}

/** floor(sqrt(value)) for value >= 0, by Newton's method from above. */
function isqrt(value: bigint): bigint {
  if (value < 2n) return value;
  // 2^ceil(bits / 2) >= sqrt(value), so the iteration starts above the root and decreases to its floor.
  let x = 1n << integerUnits(Math.ceil(bitLength(value) / 2));
  for (;;) {
    const y = (x + value / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}

/** floor(numerator / denominator) for a positive denominator; bigint `/` truncates toward zero. */
function floorDiv(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator;
  return numerator % denominator < 0n ? quotient - 1n : quotient;
}

/** Sign of s * sqrt(q) - r, for s = +1 or -1 and q >= 0, decided exactly by comparing squares. */
function signOfSurdMinus(s: 1 | -1, q: bigint, r: bigint): -1 | 0 | 1 {
  if (s === 1) {
    if (r < 0n) return 1;
    const square = r * r;
    return q > square ? 1 : q === square ? 0 : -1;
  }
  // -sqrt(q) - r
  if (r > 0n) return -1;
  if (r === 0n) return q === 0n ? 0 : -1;
  const square = r * r;
  return square > q ? 1 : square === q ? 0 : -1;
}

/**
 * Rounds the exact value (a + t * sqrt(q)) / b, for a > 0, q >= 0, b > 0 and t = +1 or -1, to
 * `digits` significant digits, half away from zero, and returns the nearest binary64 to that decimal.
 * Exact zero is returned as 0. Throws when the rounded value overflows or underflows binary64.
 */
function roundSurdToSignificant(a: bigint, t: 1 | -1, q: bigint, b: bigint, digits: number): number {
  // Sign of the value: a > 0, so only a - sqrt(q) can be zero or negative.
  const sign = t === 1 ? 1 : a * a > q ? 1 : a * a === q ? 0 : -1;
  if (sign === 0) return 0;
  // Magnitude, always positive: m = (sa + ss * sqrt(q)) / b.
  const sa = sign === 1 ? a : -a;
  const ss: 1 | -1 = sign === t ? 1 : -1;
  /** Sign of m - n / d (n nonnegative, d positive). */
  const compare = (n: bigint, d: bigint): -1 | 0 | 1 => signOfSurdMinus(ss, d * d * q, n * b - sa * d);
  const atPower = (power: number): -1 | 0 | 1 => power >= 0 ? compare(pow10(power), 1n) : compare(1n, pow10(-power));

  // Estimate log2(m) from bit lengths; when the two terms have opposite signs, use the cancellation-free
  // form |a^2 - q| / (b * (a + sqrt(q))). The estimate is only a start: the loops below make it exact.
  const rootBits = Math.ceil(bitLength(q) / 2);
  const larger = Math.max(bitLength(a), rootBits);
  const log2 = ss === 1 && sa > 0n
    ? larger - bitLength(b)
    : bitLength(sa * sa > q ? sa * sa - q : q - sa * sa) - bitLength(b) - larger;
  let exponent = Math.floor(log2 * Math.log10(2));
  // Decimal exponent of the leading digit: 10^exponent <= m < 10^(exponent + 1).
  while (atPower(exponent) < 0) exponent -= 1;
  while (atPower(exponent + 1) >= 0) exponent += 1;

  // m * 10^shift lies in [10^(digits - 1), 10^digits); scale = scaleNumerator / scaleDenominator.
  const shift = digits - 1 - exponent;
  const scaleNumerator = shift >= 0 ? pow10(shift) : 1n;
  const scaleDenominator = shift >= 0 ? 1n : pow10(-shift);
  // Here m * scale = (sa * N + ss * sqrt(X)) / (b * D), where X is N^2 * q. Its floor is exact with
  // the root's floor for ss = +1 and the root's ceiling for ss = -1: when sqrt(X) is not an integer,
  // the open interval between the integer numerator used here and the true one holds no integer, so
  // no multiple of b * D.
  const radicand = scaleNumerator * scaleNumerator * q;
  const floorRoot = isqrt(radicand);
  const root = ss === 1 || floorRoot * floorRoot === radicand ? floorRoot : floorRoot + 1n;
  let mantissa = floorDiv(sa * scaleNumerator + (ss === 1 ? root : -root), b * scaleDenominator);
  // Self-check, exact: mantissa <= m * scale < mantissa + 1.
  if (compare(mantissa * scaleDenominator, scaleNumerator) < 0 ||
      compare((mantissa + 1n) * scaleDenominator, scaleNumerator) >= 0) {
    throw new Error("bollinger rounding invariant broken");
  }
  // Half away from zero: the magnitude goes up when m * scale - mantissa is at least 1/2.
  if (compare((2n * mantissa + 1n) * scaleDenominator, 2n * scaleNumerator) >= 0) mantissa += 1n;
  if (mantissa < pow10(digits - 1) || mantissa > pow10(digits)) {
    throw new Error("bollinger rounding invariant broken");
  }
  // mantissa has `digits` digits, or is 10^digits after a carry; the decimal value is the same either way.
  const result = Number((sign < 0 ? "-" : "") + mantissa.toString() + "e" + String(-shift));
  if (!Number.isFinite(result) || result === 0) {
    throw new Error("bollinger value is not representable as a finite nonzero binary64 number after rounding");
  }
  return result;
}

/**
 * Computes Bollinger bands (bb@1) over samples: middle, upper and lower series aligned with the
 * input. Refuses an invalid spec or invalid samples; never returns NaN, Infinity or -0, and never a
 * value for a warm-up or unknown-input point. The inputs are not modified.
 */
export function bollinger(samples: readonly StudySample[], spec: BollingerSpec): BollingerResult {
  const pinned = checkedSpec(spec);
  assertBollingerSamples(samples);
  const { period, significantDigits } = pinned;
  const n = integerUnits(period);
  const p = integerUnits(pinned.k.numerator);
  const q = integerUnits(pinned.k.denominator);
  // The reduced scale is 2^(1074 - drop), where 2^drop is the power of two every known input shares at
  // the 2^1074 scale. It is exact: each dropped bit is a trailing zero of every input, and numerators and
  // denominators shrink by the same 2^drop, so every quotient that gets rounded keeps its exact value.
  const drop = sharedShift(samples);
  const scale = DYADIC_SHIFT - drop;
  // Denominators of the middle, S1 / (n * 2^scale), and of the bands, (q * S1 +- p * sqrt(W)) / (q * n * 2^scale).
  const middleDenominator = n << scale;
  const bandDenominator = q * middleDenominator;

  const middle: StudyPoint[] = [];
  const upper: StudyPoint[] = [];
  const lower: StudyPoint[] = [];
  const unavailable = (time: number, reason: "warm-up" | "unknown-input"): void => {
    for (const series of [middle, upper, lower]) series.push({ time, status: "unavailable", reason });
  };

  // Known inputs of the current run (since the start or the last unknown input), times 2^scale: exact
  // integers, because 2^drop divides every input at the 2^1074 scale.
  let run: bigint[] = [];
  // Exact sums over the last `period` entries of `run`: sum(x * 2^scale) and sum((x * 2^scale)^2).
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
    const units = dyadicUnits(sample.value) >> drop;
    run.push(units);
    sum += units;
    sumOfSquares += units * units;
    if (run.length > period) {
      // Exact bigint sums: removing the oldest input leaves no rounding residue, so no drift.
      const oldest = run[run.length - 1 - period] as bigint;
      sum -= oldest;
      sumOfSquares -= oldest * oldest;
    }
    if (run.length < period) {
      unavailable(sample.time, "warm-up");
      continue;
    }

    // Population variance = W / (n * 2^scale)^2 with W = n * sum(x^2) - (sum x)^2 >= 0 (Cauchy-Schwarz),
    // where x is an input times 2^scale. Reducing the scale divides W by 2^(2 * drop) and its root by
    // 2^drop, the same factor as the denominator, so the bands stay exact.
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

  return { spec: pinned, warmUp: period - 1, middle, upper, lower };
}
