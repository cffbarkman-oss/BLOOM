/**
 * Trend studies (CH05-STUDIES): simple and exponential moving averages.
 *
 * A study line is a claim about the price. It must say exactly how it was computed, and it must not
 * draw a value where it has no basis for one. So this module pins every input that changes the
 * number, and keeps "no value" as its own state:
 *
 *   - The spec names the formula version, the period, the source field, the EMA seed and the
 *     output rounding. None of them has a default, so two surfaces cannot draw different lines from
 *     the same bars by relying on different defaults. The result echoes the spec it was built from.
 *   - The first `period - 1` points are "warm-up": unavailable, never zero and never a partial
 *     average over fewer values.
 *   - An unknown input (a bucket with no bar, or a value the source did not report) is
 *     "unknown-input". The average restarts after it with a fresh warm-up: no price is carried
 *     across the gap and the unknown is never counted as zero.
 *   - Samples must be evenly spaced in time. A missing bucket has to arrive as an explicit
 *     `value: null` sample; a series with an uneven step (for example candles mapped straight from
 *     `buildCandles`, which makes no candle for an empty bucket) is refused rather than averaged
 *     across the hole. `samplesFromCandles` produces the evenly spaced form.
 *
 * Formulas (version 1, fixed; a change is a new version string):
 *
 *   sma@1  value_t = (x_{t-period+1} + ... + x_t) / period, summed left to right over the window
 *          on every point (no running sum, so no drift).
 *   ema@1  alpha = 2 / (period + 1); value_t = alpha * x_t + (1 - alpha) * value_{t-1}.
 *          Seed "sma": the first value (index period - 1 of a run) is the sma@1 of that run's first
 *          `period` inputs. Seed "first": the recursion starts at the run's first input; the first
 *          `period - 1` points are still warm-up.
 *
 * Rounding: internal state is never rounded. Each available output value is rounded to
 * `significantDigits` significant digits with ECMAScript `Number.prototype.toPrecision`, which works
 * on the exact binary value and takes the larger magnitude on an exact tie. Significant digits, not
 * decimal places, so a tiny positive price cannot round to zero.
 *
 * Everything here is pure and deterministic. Display data only, not an executable price.
 */

import { assertCandles, bucketStart, INTERVAL_SECONDS, isInterval, type Candle, type Interval } from "./candles.js";

export type StudySource = "open" | "high" | "low" | "close";

export const STUDY_SOURCES: readonly StudySource[] = Object.freeze(["open", "high", "low", "close"]);

export const SMA_FORMULA = "sma@1";
export const EMA_FORMULA = "ema@1";

export type EmaSeed = "sma" | "first";

export const EMA_SEEDS: readonly EmaSeed[] = Object.freeze(["sma", "first"]);

/** Largest period a study may ask for. */
export const MAX_STUDY_PERIOD = 1_000;

/** Most input points one study run may take, so a bad range cannot allocate without bound. */
export const MAX_STUDY_SAMPLES = 10_000;

export const MAX_SIGNIFICANT_DIGITS = 17;

export interface SmaSpec {
  formula: typeof SMA_FORMULA;
  /** Number of inputs averaged, an integer from 1 to MAX_STUDY_PERIOD. */
  period: number;
  /** Candle field the samples were taken from; recorded so the line can say what it averages. */
  source: StudySource;
  /** Output rounding, an integer from 1 to MAX_SIGNIFICANT_DIGITS. */
  significantDigits: number;
}

export interface EmaSpec {
  formula: typeof EMA_FORMULA;
  period: number;
  source: StudySource;
  seed: EmaSeed;
  significantDigits: number;
}

export type StudySpec = SmaSpec | EmaSpec;

/**
 * One input point. `value: null` means the value is unknown (no bar for that bucket, or the source
 * did not report it). Zero is not a stand-in for unknown and is refused.
 */
export interface StudySample {
  /** Unix seconds, strictly increasing by one constant step along a sample series. */
  time: number;
  value: number | null;
}

export type StudyUnavailableReason = "warm-up" | "unknown-input";

export type StudyPoint =
  | { time: number; status: "available"; value: number }
  | { time: number; status: "unavailable"; reason: StudyUnavailableReason };

export interface StudyResult {
  /** Copy of the validated spec the points were computed with. */
  spec: Readonly<StudySpec>;
  /** Unavailable points at the start of each run of known inputs: `period - 1`. */
  warmUp: number;
  /** One point per input sample, same times, same order. */
  points: StudyPoint[];
}

/** A maximal run of consecutive unavailable points with the same reason. */
export interface StudyUnavailableSpan {
  from: number;
  to: number;
  reason: StudyUnavailableReason;
  points: number;
}

function hasOwnSource(value: unknown): value is StudySource {
  return typeof value === "string" && (STUDY_SOURCES as readonly string[]).includes(value);
}

function checkedSpec(spec: StudySpec): Readonly<StudySpec> {
  if (typeof spec !== "object" || spec === null) throw new Error("study spec must be an object");
  if (spec.formula !== SMA_FORMULA && spec.formula !== EMA_FORMULA) {
    throw new Error("study formula must be " + SMA_FORMULA + " or " + EMA_FORMULA);
  }
  if (typeof spec.period !== "number" || !Number.isInteger(spec.period) || spec.period < 1 ||
      spec.period > MAX_STUDY_PERIOD) {
    throw new Error("study period must be an integer from 1 to " + MAX_STUDY_PERIOD);
  }
  if (!hasOwnSource(spec.source)) {
    throw new Error("study source must be one of " + STUDY_SOURCES.join(", "));
  }
  if (typeof spec.significantDigits !== "number" || !Number.isInteger(spec.significantDigits) ||
      spec.significantDigits < 1 || spec.significantDigits > MAX_SIGNIFICANT_DIGITS) {
    throw new Error("study significantDigits must be an integer from 1 to " + MAX_SIGNIFICANT_DIGITS);
  }
  if (spec.formula === EMA_FORMULA) {
    if (!(EMA_SEEDS as readonly unknown[]).includes(spec.seed)) {
      throw new Error("ema seed must be one of " + EMA_SEEDS.join(", "));
    }
    return Object.freeze({
      formula: EMA_FORMULA,
      period: spec.period,
      source: spec.source,
      seed: spec.seed,
      significantDigits: spec.significantDigits,
    });
  }
  return Object.freeze({
    formula: SMA_FORMULA,
    period: spec.period,
    source: spec.source,
    significantDigits: spec.significantDigits,
  });
}

function assertSamples(samples: readonly StudySample[]): void {
  if (!Array.isArray(samples)) throw new Error("study samples must be an array");
  if (samples.length > MAX_STUDY_SAMPLES) {
    throw new Error("study takes at most " + MAX_STUDY_SAMPLES + " samples");
  }
  let previous = -1;
  let step: number | undefined;
  for (const sample of samples) {
    if (typeof sample !== "object" || sample === null) throw new Error("study sample must be an object");
    if (typeof sample.time !== "number" || !Number.isFinite(sample.time) || sample.time < 0) {
      throw new Error("study sample time must be a finite nonnegative number");
    }
    if (sample.time <= previous) throw new Error("study samples must be strictly increasing in time");
    if (previous >= 0) {
      const gap = sample.time - previous;
      if (step === undefined) {
        step = gap;
      } else if (gap !== step) {
        // An uneven step means a bucket is missing; averaging across it would carry a price over the hole.
        throw new Error("study samples must be evenly spaced in time; send a missing bucket as value null, at " +
          sample.time);
      }
    }
    previous = sample.time;
    if (sample.value === null) continue;
    if (typeof sample.value !== "number" || !Number.isFinite(sample.value) || sample.value <= 0) {
      throw new Error("study sample value must be a positive finite number or null for unknown, at " + sample.time);
    }
  }
}

function rounded(value: number, significantDigits: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error("study value is not a positive finite number");
  }
  const result = Number(value.toPrecision(significantDigits));
  // Rounding up near Number.MAX_VALUE can overflow (toPrecision(1) of it is "2e+308").
  if (!Number.isFinite(result)) throw new Error("study value is not a positive finite number after rounding");
  return result;
}

function windowMean(values: readonly number[], end: number, period: number): number {
  let sum = 0;
  for (let index = end - period + 1; index <= end; index += 1) sum += values[index] as number;
  return sum / period;
}

/**
 * Computes a study over samples. Refuses an invalid spec or invalid samples; never returns NaN,
 * Infinity or zero as a value.
 */
export function computeStudy(samples: readonly StudySample[], spec: StudySpec): StudyResult {
  const pinned = checkedSpec(spec);
  assertSamples(samples);
  const { period, significantDigits } = pinned;
  const alpha = 2 / (period + 1);
  const points: StudyPoint[] = [];
  // Known values of the current run (since the start or the last unknown input).
  let run: number[] = [];
  let ema = 0;

  for (const sample of samples) {
    if (sample.value === null) {
      run = [];
      points.push({ time: sample.time, status: "unavailable", reason: "unknown-input" });
      continue;
    }
    run.push(sample.value);
    const index = run.length - 1;

    if (pinned.formula === EMA_FORMULA) {
      if (pinned.seed === "first") {
        ema = index === 0 ? sample.value : alpha * sample.value + (1 - alpha) * ema;
      } else if (index === period - 1) {
        ema = windowMean(run, index, period);
      } else if (index >= period) {
        ema = alpha * sample.value + (1 - alpha) * ema;
      }
    }

    if (index < period - 1) {
      points.push({ time: sample.time, status: "unavailable", reason: "warm-up" });
      continue;
    }
    const value = pinned.formula === SMA_FORMULA ? windowMean(run, index, period) : ema;
    points.push({ time: sample.time, status: "available", value: rounded(value, significantDigits) });
  }

  return { spec: pinned, warmUp: period - 1, points };
}

/** Simple moving average. Same as `computeStudy` with an sma@1 spec. */
export function sma(samples: readonly StudySample[], spec: SmaSpec): StudyResult {
  if (spec?.formula !== SMA_FORMULA) throw new Error("sma needs an " + SMA_FORMULA + " spec");
  return computeStudy(samples, spec);
}

/** Exponential moving average. Same as `computeStudy` with an ema@1 spec. */
export function ema(samples: readonly StudySample[], spec: EmaSpec): StudyResult {
  if (spec?.formula !== EMA_FORMULA) throw new Error("ema needs an " + EMA_FORMULA + " spec");
  return computeStudy(samples, spec);
}

/**
 * Samples one candle field over every bucket of a window, `from` to `to` inclusive. A bucket with
 * no candle becomes an unknown sample (null): no price is carried forward and no zero is invented.
 * Candles outside the window are ignored; start the window early enough to cover the warm-up.
 */
export function samplesFromCandles(
  candles: Candle[],
  interval: Interval,
  source: StudySource,
  from: number,
  to: number,
): StudySample[] {
  if (!isInterval(interval)) throw new Error("unsupported candle interval");
  if (!hasOwnSource(source)) throw new Error("study source must be one of " + STUDY_SOURCES.join(", "));
  assertCandles(candles);
  for (const bound of [from, to]) {
    if (typeof bound !== "number" || !Number.isFinite(bound) || bound < 0 || bucketStart(bound, interval) !== bound) {
      throw new Error("study window bounds must be bucket starts of the interval");
    }
  }
  if (to < from) throw new Error("study window must not end before it starts");
  const size = INTERVAL_SECONDS[interval];
  const slots = (to - from) / size + 1;
  if (slots > MAX_STUDY_SAMPLES) throw new Error("study window holds at most " + MAX_STUDY_SAMPLES + " buckets");

  for (const candle of candles) {
    if (bucketStart(candle.time, interval) !== candle.time) {
      throw new Error("candle time is not a bucket start of the interval at " + candle.time);
    }
  }

  // Candles are strictly increasing (assertCandles), so one forward walk pairs them with buckets.
  const filled: StudySample[] = [];
  let next = 0;
  for (let slot = 0; slot < slots; slot += 1) {
    const time = from + slot * size;
    while (next < candles.length && (candles[next] as Candle).time < time) next += 1;
    const candle = candles[next];
    filled.push({ time, value: candle !== undefined && candle.time === time ? candle[source] : null });
  }
  return filled;
}

/** Groups consecutive unavailable points with the same reason into spans, in time order. */
export function unavailableSpans(points: readonly StudyPoint[]): StudyUnavailableSpan[] {
  const spans: StudyUnavailableSpan[] = [];
  let current: StudyUnavailableSpan | undefined;
  for (const point of points) {
    if (point.status === "available") {
      current = undefined;
      continue;
    }
    if (current !== undefined && current.reason === point.reason) {
      current.to = point.time;
      current.points += 1;
      continue;
    }
    current = { from: point.time, to: point.time, reason: point.reason, points: 1 };
    spans.push(current);
  }
  return spans;
}
