/**
 * Observed candles as study input (CH05-STUDIES).
 *
 * The market model (`@bark/market`, `MarketDataSeries.candles`) publishes an observed candle per
 * bucket with exact price ratios and explicit states: a bucket where nothing was observed, a bucket
 * whose trade order is uncertain, a bucket that is not yet finalized, a bucket whose prices cannot be
 * compared. The studies (`studies.ts`, `study-rsi.ts`, `study-bollinger.ts`, `study-vwap.ts`) take
 * float samples. This module is the one honest bridge between the two: every state that means "we do
 * not know this price" becomes an unknown sample with its reason, never a number, never zero.
 *
 * `@bark/market` depends on this package, so the input is a structural type (`ObservedCandleLike`)
 * that the market's `ObservedCandle` satisfies as it is. No package dependency is added.
 *
 * Rules, applied to every bucket in this order. The first rule that applies names the reason, so the
 * most lasting reason always comes first:
 *
 *   1. `status: "no-observations"` is "no-observations": unknown. The source saw nothing; that is
 *      not a statement that nothing traded, so a VWAP sample is `bar: null`, never `"no-trades"`.
 *   2. A price status other than "observed" (unknown denomination, mixed denomination, invalid
 *      amount) is unknown with that status as the reason: the bucket has no comparable price.
 *   3. `orderingUncertain` makes open and close "ordering-uncertain": the first and last trade
 *      cannot be named, even when the producer still published an open or a close. High and low do
 *      not depend on order and stay usable. A VWAP bar needs its close, so that whole bar is then unknown.
 *   4. VWAP only: an observed bucket without a reported base volume is "volume-unknown".
 *   5. With `requireFinality: true`, a bucket whose finality is not "finalized" (provisional, or
 *      unknown) is "not-finalized". With `requireFinality: false` finality does not gate a value.
 *      The option has no default, so two surfaces cannot draw different lines by accident.
 *
 * Prices: the float comes from the exact ratio (raw quote units per raw base unit), rounded once to
 * the nearest binary64 with ties to even (`ratioToNearestNumber`). The producer's decimal text is not
 * read. For a recurring ratio that text is already rounded; rounding it a second time could land one
 * unit off.
 *
 * Input that contradicts itself is refused, not repaired: a no-observations bucket that carries a
 * price, volume or finality, a priced bucket missing a price it should have, a high below its low,
 * an open or close outside the range, a gap or a misaligned time in the bucket sequence.
 *
 * Everything here is pure and deterministic. Display data only, not an executable price.
 */

import { bucketStart, INTERVAL_SECONDS, isInterval, type Interval } from "./candles.js";
import { MAX_STUDY_SAMPLES, STUDY_SOURCES, type StudySource } from "./studies.js";
import type { VwapBar } from "./study-vwap.js";

/**
 * Longest numerator or denominator, in decimal digits. The market reference model bounds every
 * amount below 10^128, so a ratio lies within [10^-128, 10^128] and is always a normal binary64.
 */
export const MAX_OBSERVED_RATIO_DIGITS = 128;

/** An exact observed price in raw quote units per raw base unit, written as two positive decimal integer strings. */
export interface ObservedPriceRatio {
  readonly numerator: string;
  readonly denominator: string;
}

export type ObservedFinality = "finalized" | "provisional" | "unknown";

export type ObservedPriceStatus =
  "observed" | "unknown-denomination" | "mixed-denomination" | "invalid-amount" | "no-observations";

/**
 * The fields of an observed candle this module reads. `@bark/market`'s `ObservedCandle` has them all.
 * It has more fields, such as the decimal price text, which this module does not read.
 */
export interface ObservedCandleLike {
  /** Bucket start, unix seconds. */
  readonly time: number;
  readonly status: "observed" | "no-observations";
  readonly finality: ObservedFinality;
  readonly orderingUncertain: boolean;
  readonly priceStatus: ObservedPriceStatus;
  /** Base volume in raw units, null when not reported. */
  readonly volumeBase: bigint | null;
  readonly priceRatios: Readonly<Record<StudySource, ObservedPriceRatio | null>>;
}

export type ObservedUnknownReason =
  | "no-observations"
  | "unknown-denomination"
  | "mixed-denomination"
  | "invalid-amount"
  | "ordering-uncertain"
  | "volume-unknown"
  | "not-finalized";

export const OBSERVED_UNKNOWN_REASONS: readonly ObservedUnknownReason[] = Object.freeze([
  "no-observations",
  "unknown-denomination",
  "mixed-denomination",
  "invalid-amount",
  "ordering-uncertain",
  "volume-unknown",
  "not-finalized",
]);

export interface ObservedSampleOptions {
  /** True: only finalized buckets give a value. False: provisional buckets give a value too. */
  requireFinality: boolean;
}

/** A study sample that says why it is unknown. It is a `StudySample`, so it goes straight into a study. */
export type ObservedStudySample =
  | { time: number; value: number; unknown: null }
  | { time: number; value: null; unknown: ObservedUnknownReason };

/** A VWAP sample that says why it is unknown. Never `"no-trades"`: observation is not coverage. */
export type ObservedVwapSample =
  | { time: number; bar: VwapBar; unknown: null }
  | { time: number; bar: null; unknown: ObservedUnknownReason };

const FINALITIES: readonly string[] = ["finalized", "provisional", "unknown"];
const PRICE_STATUSES: readonly string[] =
  ["observed", "unknown-denomination", "mixed-denomination", "invalid-amount", "no-observations"];
const DECIMAL_INTEGER = /^[1-9][0-9]*$/;

interface ExactRatio {
  numerator: bigint;
  denominator: bigint;
}

/** One validated bucket: the states that decide a value, and the parsed exact prices. */
interface CheckedCandle {
  time: number;
  observed: boolean;
  finalized: boolean;
  orderingUncertain: boolean;
  priceStatus: ObservedPriceStatus;
  volumeBase: bigint | null;
  prices: Record<StudySource, ExactRatio | null>;
}

function bitLength(value: bigint): number {
  return value.toString(2).length;
}

/**
 * Returns the binary64 nearest to the exact positive rational numerator/denominator, rounded once
 * from the exact value, with ties to even (the IEEE 754 default). Subnormal results are rounded the same way.
 * Throws when the inputs are not positive bigints, or when the nearest binary64 is zero or infinite.
 */
export function ratioToNearestNumber(numerator: bigint, denominator: bigint): number {
  if (typeof numerator !== "bigint" || typeof denominator !== "bigint" || numerator <= 0n || denominator <= 0n) {
    throw new Error("price ratio must have a positive bigint numerator and denominator");
  }
  // Leading-bit exponent: 2^exponent <= ratio < 2^(exponent + 1).
  let exponent = bitLength(numerator) - bitLength(denominator);
  const below = exponent >= 0
    ? numerator < denominator << BigInt(exponent)
    : numerator << BigInt(-exponent) < denominator;
  if (below) exponent -= 1;
  if (exponent > 1023) throw new Error("price ratio is above the largest binary64");
  // Weight of the last kept bit: 52 bits below the leading bit, and never finer than the subnormal step.
  const unit = Math.max(exponent - 52, -1074);
  const scaledNumerator = unit <= 0 ? numerator << BigInt(-unit) : numerator;
  const scaledDenominator = unit <= 0 ? denominator : denominator << BigInt(unit);
  let mantissa = scaledNumerator / scaledDenominator;
  const twiceRemainder = (scaledNumerator % scaledDenominator) * 2n;
  if (twiceRemainder > scaledDenominator || (twiceRemainder === scaledDenominator && mantissa % 2n === 1n)) {
    mantissa += 1n;
  }
  // mantissa is at most 2^53. One formula covers normal results, the carry to the next binade, and
  // subnormal results (unit -1074 gives bits equal to the mantissa, exponent field 0 or 1).
  const bits = (BigInt(unit + 1075) << 52n) + mantissa - (1n << 52n);
  const view = new DataView(new ArrayBuffer(8));
  view.setBigUint64(0, bits);
  const result = view.getFloat64(0);
  if (result === 0) throw new Error("price ratio rounds to zero as a binary64");
  if (!Number.isFinite(result)) throw new Error("price ratio rounds above the largest binary64");
  return result;
}

function exactRatio(value: unknown, field: StudySource, time: number): ExactRatio {
  if (typeof value !== "object" || value === null) {
    throw new Error("observed price ratio must be an object or null, " + field + " at " + time);
  }
  const { numerator, denominator } = value as ObservedPriceRatio;
  for (const part of [numerator, denominator]) {
    if (typeof part !== "string" || part.length > MAX_OBSERVED_RATIO_DIGITS || !DECIMAL_INTEGER.test(part)) {
      throw new Error("observed price ratio parts must be positive decimal integer strings of at most " +
        MAX_OBSERVED_RATIO_DIGITS + " digits, " + field + " at " + time);
    }
  }
  return { numerator: BigInt(numerator), denominator: BigInt(denominator) };
}

function exactlyBelow(a: ExactRatio, b: ExactRatio): boolean {
  return a.numerator * b.denominator < b.numerator * a.denominator;
}

function checkedCandle(candle: ObservedCandleLike, interval: Interval): CheckedCandle {
  if (typeof candle !== "object" || candle === null) throw new Error("observed candle must be an object");
  const { time } = candle;
  if (typeof time !== "number" || !Number.isSafeInteger(time) || time < 0 || bucketStart(time, interval) !== time) {
    throw new Error("observed candle time must be a nonnegative bucket start of the interval, at " + String(time));
  }
  if (candle.status !== "observed" && candle.status !== "no-observations") {
    throw new Error("observed candle status must be observed or no-observations, at " + time);
  }
  if (!FINALITIES.includes(candle.finality)) {
    throw new Error("observed candle finality must be finalized, provisional or unknown, at " + time);
  }
  if (typeof candle.orderingUncertain !== "boolean") {
    throw new Error("observed candle orderingUncertain must be a boolean, at " + time);
  }
  if (!PRICE_STATUSES.includes(candle.priceStatus)) {
    throw new Error("observed candle priceStatus is not a known status, at " + time);
  }
  const { volumeBase } = candle;
  if (volumeBase !== null && (typeof volumeBase !== "bigint" || volumeBase < 0n)) {
    throw new Error("observed candle volumeBase must be a nonnegative bigint or null, at " + time);
  }
  const ratios = candle.priceRatios;
  if (typeof ratios !== "object" || ratios === null) {
    throw new Error("observed candle priceRatios must be an object, at " + time);
  }
  const parsed = (field: StudySource) => ratios[field] === null ? null : exactRatio(ratios[field], field, time);
  const prices = { open: parsed("open"), high: parsed("high"), low: parsed("low"), close: parsed("close") };
  const priced = STUDY_SOURCES.filter((field) => prices[field] !== null);

  if (candle.status === "no-observations") {
    if (candle.priceStatus !== "no-observations" || priced.length > 0 || volumeBase !== null ||
        candle.finality !== "unknown") {
      throw new Error("a no-observations candle carries no price, volume or finality, at " + time);
    }
  } else if (candle.priceStatus === "no-observations") {
    throw new Error("an observed candle cannot have price status no-observations, at " + time);
  } else if (candle.priceStatus !== "observed") {
    if (priced.length > 0) {
      throw new Error("an unpriced candle (" + candle.priceStatus + ") carries no price, at " + time);
    }
  } else {
    const { open, high, low, close } = prices;
    if (high === null || low === null) throw new Error("a priced candle needs its high and low, at " + time);
    if (exactlyBelow(high, low)) throw new Error("observed candle high is below its low, at " + time);
    if (!candle.orderingUncertain) {
      if (open === null || close === null) {
        throw new Error("a priced candle with certain ordering must carry its open and close, at " + time);
      }
      for (const [field, value] of [["open", open], ["close", close]] as const) {
        if (exactlyBelow(value, low) || exactlyBelow(high, value)) {
          throw new Error("observed candle " + field + " is outside its high-low range, at " + time);
        }
      }
    }
  }
  return {
    time,
    observed: candle.status === "observed",
    finalized: candle.finality === "finalized",
    orderingUncertain: candle.orderingUncertain,
    priceStatus: candle.priceStatus,
    volumeBase,
    prices,
  };
}

function checkedArguments(
  candles: readonly ObservedCandleLike[],
  interval: Interval,
  options: ObservedSampleOptions,
): CheckedCandle[] {
  if (!isInterval(interval)) throw new Error("unsupported candle interval");
  if (typeof options !== "object" || options === null || typeof options.requireFinality !== "boolean") {
    throw new Error("observed samples need requireFinality set to true or false; there is no default");
  }
  if (!Array.isArray(candles)) throw new Error("observed candles must be an array");
  if (candles.length > MAX_STUDY_SAMPLES) {
    throw new Error("observed samples take at most " + MAX_STUDY_SAMPLES + " candles");
  }
  const size = INTERVAL_SECONDS[interval];
  let previous: number | undefined;
  return candles.map((candle) => {
    const checked = checkedCandle(candle, interval);
    if (previous !== undefined && checked.time !== previous + size) {
      // A missing bucket must arrive as a no-observations candle. Skipping it would let a study bridge the hole.
      throw new Error("observed candles must be consecutive buckets of the interval, at " + checked.time);
    }
    previous = checked.time;
    return checked;
  });
}

/** Rules 1 and 2: the reasons that hold for every field of a bucket. */
function bucketReason(candle: CheckedCandle): ObservedUnknownReason | null {
  if (!candle.observed) return "no-observations";
  if (candle.priceStatus !== "observed") return candle.priceStatus;
  return null;
}

/**
 * One study sample per observed candle, for one price field. Feed the result to `computeStudy`,
 * `sma`, `ema`, `rsi` or `bollinger`: an unknown sample becomes "unknown-input" there, so no price is
 * carried across it. Candles must be consecutive buckets of `interval`. The inputs are not modified.
 */
export function observedStudySamples(
  candles: readonly ObservedCandleLike[],
  interval: Interval,
  source: StudySource,
  options: ObservedSampleOptions,
): ObservedStudySample[] {
  if (!(STUDY_SOURCES as readonly unknown[]).includes(source)) {
    throw new Error("study source must be one of " + STUDY_SOURCES.join(", "));
  }
  const checked = checkedArguments(candles, interval, options);
  const orderDependent = source === "open" || source === "close";
  return checked.map((candle): ObservedStudySample => {
    const reason = bucketReason(candle) ??
      (orderDependent && candle.orderingUncertain ? "ordering-uncertain" : null) ??
      (options.requireFinality && !candle.finalized ? "not-finalized" : null);
    if (reason !== null) return { time: candle.time, value: null, unknown: reason };
    const price = candle.prices[source] as ExactRatio;
    return { time: candle.time, value: ratioToNearestNumber(price.numerator, price.denominator), unknown: null };
  });
}

/**
 * One VWAP sample per observed candle, with the base volume as the weight. Any unknown bucket becomes
 * `bar: null` (VWAP "unknown-input") and never `"no-trades"`. Candles must be consecutive buckets of
 * `interval`. Use that same interval in the VWAP spec. The inputs are not modified.
 */
export function observedVwapSamples(
  candles: readonly ObservedCandleLike[],
  interval: Interval,
  options: ObservedSampleOptions,
): ObservedVwapSample[] {
  const checked = checkedArguments(candles, interval, options);
  return checked.map((candle): ObservedVwapSample => {
    const reason = bucketReason(candle) ??
      (candle.orderingUncertain ? "ordering-uncertain" : null) ??
      (candle.volumeBase === null ? "volume-unknown" : null) ??
      (options.requireFinality && !candle.finalized ? "not-finalized" : null);
    if (reason !== null) return { time: candle.time, bar: null, unknown: reason };
    const float = (field: "high" | "low" | "close") => {
      const price = candle.prices[field] as ExactRatio;
      return ratioToNearestNumber(price.numerator, price.denominator);
    };
    // Rule 4 returned above when the volume is null.
    const volume = candle.volumeBase as bigint;
    const bar = { high: float("high"), low: float("low"), close: float("close"), volume };
    return { time: candle.time, bar, unknown: null };
  });
}
