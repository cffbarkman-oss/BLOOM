/**
 * Momentum study (CH05-STUDIES): Wilder's relative strength index, formula rsi@1.
 *
 * Same contract as the trend studies in studies.ts: the spec pins every input that changes the
 * number, none of them has a default, the result echoes the spec, and "no value" is its own state
 * with a stated reason. Samples use the same evenly spaced `StudySample` form (build them with
 * `samplesFromCandles`) and the same limits (`MAX_STUDY_PERIOD`, `MAX_STUDY_SAMPLES`,
 * `MAX_SIGNIFICANT_DIGITS`).
 *
 * Formula (version 1, fixed; a change is a new version string). Over one run of known inputs
 * x_0, x_1, ... (a run starts at the first sample or after an unknown input):
 *
 *   change_i  = x_i - x_{i-1} for i >= 1; gain_i = max(change_i, 0), loss_i = max(-change_i, 0).
 *   Seed      avgGain_p = (gain_1 + ... + gain_p) / p, summed left to right; avgLoss_p likewise.
 *   Wilder    avgGain_i = (avgGain_{i-1} * (p - 1) + gain_i) / p for i > p; avgLoss_i likewise.
 *   Value     rsi_i = 100 * avgGain_i / (avgGain_i + avgLoss_i), computed as
 *             (avgGain_i / (avgGain_i + avgLoss_i)) * 100, for i >= p.
 *
 * This is the classic Wilder (1978) recursion, the one TA-Lib's RSI uses. The value form
 * 100 * G / (G + L) equals the textbook 100 - 100 / (1 + G / L) but avoids its cancellation near
 * 0, so a low RSI keeps its significant digits, and it gives exactly 100 when every change in the
 * window is a gain (L = 0) and exactly 0 when every change is a loss (G = 0).
 *
 * States:
 *   - "warm-up": the first `period` points of the series. The seed needs `period` changes, so
 *     `period + 1` known inputs; the first value is at index `period`. Never 0, never 50, never a
 *     partial average.
 *   - "unknown-input": an unknown sample (value null), and every point after it until the run that
 *     restarts after it again holds `period + 1` known inputs. Wilder's averages carry the whole
 *     past, so nothing crosses an unknown: the averages are seeded afresh and the points in between
 *     say why they have no value (the gap), not "warm-up".
 *   - "flat": both averages are 0, which means the price has not moved once since the run started.
 *     RSI is 0 / 0 there. Libraries disagree (TA-Lib draws 0, a common chart script draws 100,
 *     others draw 50); each of those would claim momentum that was never observed, so rsi@1 draws
 *     nothing. A single change of any size ends "flat" for the rest of the run, because a Wilder
 *     average of nonnegative changes stays positive once it is positive.
 *
 * Floating point limit, stated rather than hidden: each Wilder step multiplies an average by
 * (p - 1) / p. Only after a very long motionless stretch (about 1,000 bars at period 2, far more
 * at larger periods) can an average underflow to 0; the point then reads as 100, 0 or "flat"
 * where the exact recursion would still repeat the last value.
 *
 * Rounding: internal averages are never rounded. Each available value is rounded to
 * `significantDigits` significant digits with ECMAScript `Number.prototype.toPrecision`, as in
 * studies.ts. A value in [0, 100] stays in [0, 100] after rounding.
 *
 * Everything here is pure and deterministic. Display data only, not an executable price or a
 * trading signal.
 */

import {
  MAX_SIGNIFICANT_DIGITS,
  MAX_STUDY_PERIOD,
  MAX_STUDY_SAMPLES,
  STUDY_SOURCES,
  type StudySample,
  type StudySource,
  type StudyUnavailableReason,
} from "./studies.js";

export const RSI_FORMULA = "rsi@1";

/** Smallest RSI period. Period 1 would compare one change with itself and only ever draw 0 or 100. */
export const MIN_RSI_PERIOD = 2;

export interface RsiSpec {
  formula: typeof RSI_FORMULA;
  /** Number of price changes in the seed and the Wilder divisor, an integer from 2 to MAX_STUDY_PERIOD. */
  period: number;
  /** Candle field the samples were taken from; recorded so the line can say what it measures. */
  source: StudySource;
  /** Output rounding, an integer from 1 to MAX_SIGNIFICANT_DIGITS. */
  significantDigits: number;
}

export type RsiUnavailableReason = StudyUnavailableReason | "flat";

export type RsiPoint =
  | { time: number; status: "available"; value: number }
  | { time: number; status: "unavailable"; reason: RsiUnavailableReason };

export interface RsiResult {
  /** Copy of the validated spec the points were computed with. */
  spec: Readonly<RsiSpec>;
  /** Points without a value at the start of the series: `period`. */
  warmUp: number;
  /** One point per input sample, same times, same order. Available values lie in [0, 100]. */
  points: RsiPoint[];
}

function knownSource(value: unknown): value is StudySource {
  return typeof value === "string" && (STUDY_SOURCES as readonly string[]).includes(value);
}

function checkedRsiSpec(spec: RsiSpec): Readonly<RsiSpec> {
  if (typeof spec !== "object" || spec === null) throw new Error("rsi spec must be an object");
  if (spec.formula !== RSI_FORMULA) throw new Error("rsi formula must be " + RSI_FORMULA);
  if (typeof spec.period !== "number" || !Number.isInteger(spec.period) || spec.period < MIN_RSI_PERIOD ||
      spec.period > MAX_STUDY_PERIOD) {
    throw new Error("rsi period must be an integer from " + MIN_RSI_PERIOD + " to " + MAX_STUDY_PERIOD);
  }
  if (!knownSource(spec.source)) throw new Error("rsi source must be one of " + STUDY_SOURCES.join(", "));
  if (typeof spec.significantDigits !== "number" || !Number.isInteger(spec.significantDigits) ||
      spec.significantDigits < 1 || spec.significantDigits > MAX_SIGNIFICANT_DIGITS) {
    throw new Error("rsi significantDigits must be an integer from 1 to " + MAX_SIGNIFICANT_DIGITS);
  }
  return Object.freeze({
    formula: RSI_FORMULA,
    period: spec.period,
    source: spec.source,
    significantDigits: spec.significantDigits,
  });
}

/** Same sample rules as studies.ts: evenly spaced times, positive finite values or null for unknown. */
function assertRsiSamples(samples: readonly StudySample[]): void {
  if (!Array.isArray(samples)) throw new Error("rsi samples must be an array");
  if (samples.length > MAX_STUDY_SAMPLES) throw new Error("rsi takes at most " + MAX_STUDY_SAMPLES + " samples");
  let previous = -1;
  let step: number | undefined;
  for (const sample of samples) {
    if (typeof sample !== "object" || sample === null) throw new Error("rsi sample must be an object");
    if (typeof sample.time !== "number" || !Number.isFinite(sample.time) || sample.time < 0) {
      throw new Error("rsi sample time must be a finite nonnegative number");
    }
    if (sample.time <= previous) throw new Error("rsi samples must be strictly increasing in time");
    if (previous >= 0) {
      const gap = sample.time - previous;
      if (step === undefined) {
        step = gap;
      } else if (gap !== step) {
        // An uneven step hides a missing bucket; a change measured across it would span two bars.
        throw new Error("rsi samples must be evenly spaced in time; send a missing bucket as value null, at " +
          sample.time);
      }
    }
    previous = sample.time;
    if (sample.value === null) continue;
    if (typeof sample.value !== "number" || !Number.isFinite(sample.value) || sample.value <= 0) {
      throw new Error("rsi sample value must be a positive finite number or null for unknown, at " + sample.time);
    }
  }
}

function finiteAverage(value: number): number {
  // Only inputs near Number.MAX_VALUE can get here; drawing Infinity or NaN would be a false line.
  if (!Number.isFinite(value)) throw new Error("rsi average is not finite; input changes are too large");
  return value;
}

/**
 * Wilder RSI over evenly spaced samples. Refuses an invalid spec or invalid samples; every
 * available value is a finite number from 0 to 100.
 */
export function rsi(samples: readonly StudySample[], spec: RsiSpec): RsiResult {
  const pinned = checkedRsiSpec(spec);
  assertRsiSamples(samples);
  const { period, significantDigits } = pinned;
  const points: RsiPoint[] = [];
  // Run of known inputs since the start or the last unknown input.
  let runLength = 0;
  let previousValue = 0;
  let afterUnknown = false;
  let gainSum = 0;
  let lossSum = 0;
  let averageGain = 0;
  let averageLoss = 0;

  for (const sample of samples) {
    if (sample.value === null) {
      runLength = 0;
      afterUnknown = true;
      points.push({ time: sample.time, status: "unavailable", reason: "unknown-input" });
      continue;
    }
    const index = runLength;
    runLength += 1;
    if (index === 0) {
      gainSum = 0;
      lossSum = 0;
    } else {
      const change = sample.value - previousValue;
      const gain = change > 0 ? change : 0;
      const loss = change < 0 ? -change : 0;
      if (index < period) {
        gainSum += gain;
        lossSum += loss;
      } else if (index === period) {
        averageGain = finiteAverage((gainSum + gain) / period);
        averageLoss = finiteAverage((lossSum + loss) / period);
      } else {
        averageGain = finiteAverage((averageGain * (period - 1) + gain) / period);
        averageLoss = finiteAverage((averageLoss * (period - 1) + loss) / period);
      }
    }
    previousValue = sample.value;

    if (index < period) {
      points.push({ time: sample.time, status: "unavailable", reason: afterUnknown ? "unknown-input" : "warm-up" });
      continue;
    }
    const total = finiteAverage(averageGain + averageLoss);
    if (total === 0) {
      points.push({ time: sample.time, status: "unavailable", reason: "flat" });
      continue;
    }
    const value = (averageGain / total) * 100;
    points.push({ time: sample.time, status: "available", value: Number(value.toPrecision(significantDigits)) });
  }

  return { spec: pinned, warmUp: period, points };
}
