/**
 * Session VWAP study (CH05-STUDIES): volume-weighted average of the typical price, reset at
 * caller-given session starts.
 *
 * Like the moving averages in `studies.ts`, a VWAP line is a claim about the price. It must say how
 * it was computed and must not draw a value where it has no basis for one:
 *
 *   - The spec names the formula version, the bar interval, the warm-up and the output rounding.
 *     None of them has a default. The result echoes the spec and the session starts it used.
 *   - Sessions are explicit. The caller gives every session start as a UTC instant in milliseconds
 *     (for example each 00:00 UTC for a daily VWAP, or one launch instant for an anchored VWAP). A
 *     start must fall on a bar start of the interval, because a bar's volume cannot be split.
 *   - The first `warmUpBars` points of every session are "warm-up": unavailable, never a value.
 *   - An unknown input (no bar for a bucket, or a bar whose volume was not reported) is
 *     "unknown-input", and so is every later point of the same session: the session VWAP includes
 *     that bar, so without it the session's line is unknown until the next session starts. Nothing
 *     is carried over and no unknown volume is weighted as zero. Points of a session whose start
 *     lies before the first sample, or before which no session start was given, are "unknown-input"
 *     too: the bars from the session start up to the first sample are missing.
 *   - A bucket with no trades must be sent explicitly as `"no-trades"` (the caller's statement that
 *     its source covers that bucket and saw nothing). It weighs nothing. While a session's cumulative
 *     volume is zero its points are "zero-volume": unavailable, never a price and never zero.
 *   - Samples are consecutive buckets of the interval: an absent bucket is refused, not skipped.
 *
 * Formula (version 1, fixed; a change is a new version string):
 *
 *   vwap@1  typical_i = (high_i + low_i + close_i) / 3
 *           value_t = sum(typical_i * volume_i) / sum(volume_i), both sums over the bars of the
 *           current session up to and including t. `volume` is the bar's base volume in raw units.
 *
 * Exactness: every price is a binary64 number, which is an exact dyadic rational, and every volume
 * is a bigint. The sums are kept as exact bigint rationals, so the value is the exact VWAP of the
 * inputs: no float addition order, no lost low bits on large volumes, no drift across a session.
 *
 * Rounding: internal state is never rounded. Each available output value is the exact VWAP rounded
 * to `significantDigits` significant digits, half up (an exact tie takes the larger magnitude, the
 * same tie rule `studies.ts` gets from `toPrecision`), then converted to the nearest binary64.
 * Unlike `toPrecision` on an already rounded float, the tie and the digits are decided on the exact
 * value. Significant digits, not decimal places, so a tiny positive price cannot round to zero.
 *
 * Everything here is pure and deterministic. Display data only, not an executable price.
 */

import { assertCandles, bucketStart, INTERVAL_SECONDS, isInterval, type Candle, type Interval } from "./candles.js";
import { MAX_SIGNIFICANT_DIGITS, MAX_STUDY_PERIOD, MAX_STUDY_SAMPLES, type StudyUnavailableReason } from "./studies.js";

export const VWAP_FORMULA = "vwap@1";

/** Most session starts one study run may take. */
export const MAX_VWAP_SESSIONS = MAX_STUDY_SAMPLES;

/** Largest base volume one bar may carry (u128), so a bad input cannot grow the sums without bound. */
export const MAX_VWAP_BAR_VOLUME = (1n << 128n) - 1n;

export interface VwapSpec {
  formula: typeof VWAP_FORMULA;
  /** Bar interval; every sample time and every session start is a bucket start of it. */
  interval: Interval;
  /** Unavailable points at the start of each session, an integer from 0 to MAX_STUDY_PERIOD. */
  warmUpBars: number;
  /** Output rounding, an integer from 1 to MAX_SIGNIFICANT_DIGITS. */
  significantDigits: number;
}

/** One bar's prices and its base volume in raw units. `volume: null` means the source did not report it. */
export interface VwapBar {
  high: number;
  low: number;
  close: number;
  volume: bigint | null;
}

/**
 * One input bucket. `bar: null` means unknown (no bar for that bucket). `"no-trades"` is the caller's
 * explicit statement that the bucket had no trades; it is never inferred from an absent bar.
 */
export interface VwapSample {
  /** Unix seconds, a bucket start of the spec interval, one interval after the previous sample. */
  time: number;
  bar: VwapBar | "no-trades" | null;
}

export type VwapUnavailableReason = StudyUnavailableReason | "zero-volume";

export type VwapPoint =
  | { time: number; status: "available"; value: number }
  | { time: number; status: "unavailable"; reason: VwapUnavailableReason };

export interface VwapResult {
  /** Copy of the validated spec the points were computed with. */
  spec: Readonly<VwapSpec>;
  /** Copy of the validated session starts, UTC milliseconds, strictly increasing. */
  sessionStartsMs: readonly number[];
  /** Unavailable points at the start of each session: `warmUpBars`. */
  warmUp: number;
  /** One point per input sample, same times, same order. */
  points: VwapPoint[];
}

function checkedSpec(spec: VwapSpec): Readonly<VwapSpec> {
  if (typeof spec !== "object" || spec === null) throw new Error("vwap spec must be an object");
  if (spec.formula !== VWAP_FORMULA) throw new Error("vwap formula must be " + VWAP_FORMULA);
  if (!isInterval(spec.interval)) throw new Error("vwap interval must be a supported candle interval");
  if (typeof spec.warmUpBars !== "number" || !Number.isInteger(spec.warmUpBars) || spec.warmUpBars < 0 ||
      spec.warmUpBars > MAX_STUDY_PERIOD) {
    throw new Error("vwap warmUpBars must be an integer from 0 to " + MAX_STUDY_PERIOD);
  }
  if (typeof spec.significantDigits !== "number" || !Number.isInteger(spec.significantDigits) ||
      spec.significantDigits < 1 || spec.significantDigits > MAX_SIGNIFICANT_DIGITS) {
    throw new Error("vwap significantDigits must be an integer from 1 to " + MAX_SIGNIFICANT_DIGITS);
  }
  return Object.freeze({
    formula: VWAP_FORMULA,
    interval: spec.interval,
    warmUpBars: spec.warmUpBars,
    significantDigits: spec.significantDigits,
  });
}

function checkedSessionStarts(starts: readonly number[], interval: Interval): readonly number[] {
  if (!Array.isArray(starts)) throw new Error("vwap session starts must be an array");
  if (starts.length === 0) throw new Error("vwap needs at least one session start");
  if (starts.length > MAX_VWAP_SESSIONS) throw new Error("vwap takes at most " + MAX_VWAP_SESSIONS + " session starts");
  const copy: number[] = [];
  let previous = -1;
  for (const start of starts) {
    if (typeof start !== "number" || !Number.isSafeInteger(start) || start < 0) {
      throw new Error("vwap session start must be a nonnegative safe integer of UTC milliseconds");
    }
    if (start <= previous) throw new Error("vwap session starts must be strictly increasing");
    // A start inside a bar would split that bar's volume between two sessions, which the bar cannot tell.
    if (start % 1_000 !== 0 || bucketStart(start / 1_000, interval) !== start / 1_000) {
      throw new Error("vwap session start must be a bar start of the interval, at " + start);
    }
    copy.push(start);
    previous = start;
  }
  return Object.freeze(copy);
}

function assertPrice(value: unknown, time: number): asserts value is number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error("vwap bar prices must be positive finite numbers, at " + time);
  }
}

function assertVwapSamples(samples: readonly VwapSample[], interval: Interval): void {
  if (!Array.isArray(samples)) throw new Error("vwap samples must be an array");
  if (samples.length > MAX_STUDY_SAMPLES) throw new Error("vwap takes at most " + MAX_STUDY_SAMPLES + " samples");
  const size = INTERVAL_SECONDS[interval];
  let previous: number | undefined;
  for (const sample of samples) {
    if (typeof sample !== "object" || sample === null) throw new Error("vwap sample must be an object");
    const { time, bar } = sample;
    if (typeof time !== "number" || !Number.isSafeInteger(time) || time < 0 || bucketStart(time, interval) !== time) {
      throw new Error("vwap sample time must be a bucket start of the interval");
    }
    if (previous !== undefined && time !== previous + size) {
      // A skipped bucket is neither known to be empty nor known to hold trades; it must be sent explicitly.
      throw new Error("vwap samples must be consecutive buckets; send a missing bucket as bar null or \"no-trades\", at " +
        time);
    }
    previous = time;
    if (bar === null || bar === "no-trades") continue;
    if (typeof bar !== "object") throw new Error("vwap sample bar must be an object, null or \"no-trades\", at " + time);
    assertPrice(bar.high, time);
    assertPrice(bar.low, time);
    assertPrice(bar.close, time);
    if (bar.high < bar.low) throw new Error("vwap bar high is below its low at " + time);
    if (bar.close < bar.low || bar.close > bar.high) throw new Error("vwap bar close is outside its range at " + time);
    if (bar.volume === null) continue;
    if (typeof bar.volume !== "bigint" || bar.volume < 0n || bar.volume > MAX_VWAP_BAR_VOLUME) {
      throw new Error("vwap bar volume must be a bigint from 0 to 2^128 - 1, or null for unknown, at " + time);
    }
  }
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

// Every positive finite binary64 is an integer multiple of 2^-1074, so scaling by 2^1074 is exact.
const DYADIC_SHIFT = 1074n;

/** The exact value of a positive finite binary64 times 2^1074, as a bigint. */
function dyadicUnits(value: number): bigint {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  const exponent = (bits >> 52n) & 0x7ffn;
  const fraction = bits & ((1n << 52n) - 1n);
  if (exponent === 0n) return fraction; // subnormal: fraction * 2^-1074
  return (fraction | (1n << 52n)) << (exponent - 1n);
}

/**
 * Rounds the exact positive rational numerator / denominator to `digits` significant digits, half up,
 * and returns the nearest binary64 to that decimal. Throws when it is not a positive finite number.
 */
export function roundRatioToSignificant(numerator: bigint, denominator: bigint, digits: number): number {
  if (typeof numerator !== "bigint" || typeof denominator !== "bigint" || numerator <= 0n || denominator <= 0n) {
    throw new Error("vwap ratio must have a positive numerator and denominator");
  }
  if (!Number.isInteger(digits) || digits < 1 || digits > MAX_SIGNIFICANT_DIGITS) {
    throw new Error("vwap significantDigits must be an integer from 1 to " + MAX_SIGNIFICANT_DIGITS);
  }
  // Decimal exponent of the leading digit: 10^exponent <= ratio < 10^(exponent + 1).
  let exponent = numerator.toString().length - denominator.toString().length;
  const atLeast = exponent >= 0
    ? numerator >= denominator * pow10(exponent)
    : numerator * pow10(-exponent) >= denominator;
  if (!atLeast) exponent -= 1;
  const shift = digits - 1 - exponent;
  const scaledNumerator = shift >= 0 ? numerator * pow10(shift) : numerator;
  const scaledDenominator = shift >= 0 ? denominator : denominator * pow10(-shift);
  let quotient = scaledNumerator / scaledDenominator;
  const remainder = scaledNumerator % scaledDenominator;
  if (remainder * 2n >= scaledDenominator) quotient += 1n;
  // quotient now has `digits` digits, or is 10^digits after a carry; the decimal value is the same either way.
  const result = Number(quotient.toString() + "e" + String(-shift));
  // Rounding up near Number.MAX_VALUE can overflow.
  if (!Number.isFinite(result) || result <= 0) throw new Error("vwap value is not a positive finite number after rounding");
  return result;
}

/**
 * Computes a session VWAP over samples. Refuses an invalid spec, invalid session starts or invalid
 * samples; never returns NaN, Infinity or zero as a value. The inputs are not modified.
 */
export function vwap(samples: readonly VwapSample[], sessionStartsMs: readonly number[], spec: VwapSpec): VwapResult {
  const pinned = checkedSpec(spec);
  const starts = checkedSessionStarts(sessionStartsMs, pinned.interval);
  assertVwapSamples(samples, pinned.interval);
  const { warmUpBars, significantDigits } = pinned;
  const points: VwapPoint[] = [];

  // Session of the previous sample, as a position in `starts` (-1: before the first start).
  let session = -2;
  let next = 0;
  let barsInSession = 0;
  let unknown = false;
  // Exact sums for the current session: sum((h + l + c) * 2^1074 * volume) and sum(volume).
  let weighted = 0n;
  let volume = 0n;

  for (const sample of samples) {
    const timeMs = sample.time * 1_000;
    while (next < starts.length && (starts[next] as number) <= timeMs) next += 1;
    const current = next - 1;
    if (current !== session) {
      session = current;
      barsInSession = 0;
      weighted = 0n;
      volume = 0n;
      // Samples are consecutive buckets and starts are bucket starts, so a session that begins after
      // the first sample begins exactly at a sample. A start earlier than this sample (only possible
      // for the first one) means the session's first bars are missing; no start at all means its
      // beginning is unknown. Either way the session's line is unknown.
      unknown = current < 0 || starts[current] !== timeMs;
    }
    barsInSession += 1;

    const { bar } = sample;
    if (bar === null || (bar !== "no-trades" && bar.volume === null)) unknown = true;
    if (!unknown && bar !== null && bar !== "no-trades" && bar.volume !== null && bar.volume > 0n) {
      weighted += (dyadicUnits(bar.high) + dyadicUnits(bar.low) + dyadicUnits(bar.close)) * bar.volume;
      volume += bar.volume;
    }

    if (unknown) {
      points.push({ time: sample.time, status: "unavailable", reason: "unknown-input" });
    } else if (barsInSession <= warmUpBars) {
      points.push({ time: sample.time, status: "unavailable", reason: "warm-up" });
    } else if (volume === 0n) {
      points.push({ time: sample.time, status: "unavailable", reason: "zero-volume" });
    } else {
      const value = roundRatioToSignificant(weighted, (3n * volume) << DYADIC_SHIFT, significantDigits);
      points.push({ time: sample.time, status: "available", value });
    }
  }

  return { spec: pinned, sessionStartsMs: starts, warmUp: warmUpBars, points };
}

/**
 * Turns candles into VWAP samples over every bucket of a window, `from` to `to` inclusive, with the
 * candle's base volume as the weight. A bucket with no candle becomes what `emptyBucket` says:
 * `"unknown"` (bar null) when the candle source may have gaps, or `"no-trades"` only when the
 * caller knows the source covers the whole window. There is no default. Candles outside the window
 * are ignored; start the window at a session start so the first session is complete.
 */
export function vwapSamplesFromCandles(
  candles: Candle[],
  interval: Interval,
  from: number,
  to: number,
  emptyBucket: "unknown" | "no-trades",
): VwapSample[] {
  if (!isInterval(interval)) throw new Error("unsupported candle interval");
  if (emptyBucket !== "unknown" && emptyBucket !== "no-trades") {
    throw new Error("vwap emptyBucket must be \"unknown\" or \"no-trades\"");
  }
  assertCandles(candles);
  for (const bound of [from, to]) {
    if (typeof bound !== "number" || !Number.isSafeInteger(bound) || bound < 0 || bucketStart(bound, interval) !== bound) {
      throw new Error("vwap window bounds must be bucket starts of the interval");
    }
  }
  if (to < from) throw new Error("vwap window must not end before it starts");
  const size = INTERVAL_SECONDS[interval];
  const slots = (to - from) / size + 1;
  if (slots > MAX_STUDY_SAMPLES) throw new Error("vwap window holds at most " + MAX_STUDY_SAMPLES + " buckets");
  for (const candle of candles) {
    if (bucketStart(candle.time, interval) !== candle.time) {
      throw new Error("candle time is not a bucket start of the interval at " + candle.time);
    }
  }

  // Candles are strictly increasing (assertCandles), so one forward walk pairs them with buckets.
  const filled: VwapSample[] = [];
  let next = 0;
  for (let slot = 0; slot < slots; slot += 1) {
    const time = from + slot * size;
    while (next < candles.length && (candles[next] as Candle).time < time) next += 1;
    const candle = candles[next];
    if (candle !== undefined && candle.time === time) {
      filled.push({ time, bar: { high: candle.high, low: candle.low, close: candle.close, volume: candle.volumeBase } });
    } else {
      filled.push({ time, bar: emptyBucket === "unknown" ? null : "no-trades" });
    }
  }
  return filled;
}
