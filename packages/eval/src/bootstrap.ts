/**
 * Seeded bootstrap confidence intervals for detector metrics.
 *
 * A point estimate from a small labelled set looks more certain than it is. The bootstrap
 * resamples the evaluation rows with replacement, recomputes the metric on each resample and
 * reports a percentile interval, so a reader sees how much the number moves when the sample does.
 *
 * Rules, in the style of the rest of this package:
 * - Deterministic: the same rows, metric, seed and resample count give byte-identical output.
 *   The generator is mulberry32 (as in audit.ts); indices are drawn by rejection sampling on the
 *   raw 32-bit outputs, so every row index is exactly equally likely.
 * - Too few rows is a refusal ("insufficient-samples"), not a narrow interval.
 * - A metric that returns null (for example precision with nothing flagged) is unmeasured, never 0.
 *   Unmeasured resamples are counted and left out of the percentiles; the interval is then
 *   conditional on the resample being measurable, and the counts say how often it was not.
 * - Percentiles use linear interpolation between order statistics (Hyndman-Fan type 7, the
 *   default of R `quantile` and numpy `percentile`). The arithmetic is plain IEEE double; equal
 *   inputs give equal outputs on every platform, and tests compare against hand-computed values
 *   exactly or within a documented 1e-12.
 *
 * Limits: a percentile bootstrap assumes rows are independent and identically distributed. It
 * does not correct for temporal dependence, label error, sampling bias or retrospective
 * measurement, and it undercovers for small samples and skewed or bounded metrics. It is a
 * research measure, not evidence of live predictive validity.
 */

/** A metric of a sample of rows. Return null when the metric is undefined on that sample. */
export type BootstrapMetric<T> = (sample: readonly T[]) => number | null;

export interface BootstrapOptions {
  /** Unsigned 32-bit seed. */
  seed: number;
  /** Number of resamples, 1..1_000_000. Use at least 1_000 for a reported interval. */
  resamples: number;
  /** Two-sided nominal confidence in (0, 1). Default 0.95. */
  confidence?: number;
  /** Fewest rows the bootstrap will run on, at least 2. Default DEFAULT_MIN_SAMPLES. */
  minSamples?: number;
}

export interface BootstrapInterval {
  low: number;
  high: number;
}

export type BootstrapResult =
  | {
      status: "insufficient-samples";
      sampleCount: number;
      minSamples: number;
      estimate: null;
      interval: null;
    }
  | {
      /** The metric is undefined on the full sample, so there is nothing to put an interval on. */
      status: "unmeasured";
      sampleCount: number;
      estimate: null;
      interval: null;
    }
  | {
      status: "measured";
      method: "percentile";
      sampleCount: number;
      /** The metric on the full, unresampled rows. */
      estimate: number;
      /** Null only when no resample was measurable. */
      interval: BootstrapInterval | null;
      confidence: number;
      seed: number;
      resamples: number;
      measuredResamples: number;
      unmeasuredResamples: number;
    };

/** Below about 20-30 rows percentile intervals are known to undercover badly. */
export const DEFAULT_MIN_SAMPLES = 30;
export const DEFAULT_CONFIDENCE = 0.95;
export const MAX_RESAMPLES = 1_000_000;

const UINT32_RANGE = 4_294_967_296;

/** mulberry32 returning the raw unsigned 32-bit output. */
export function mulberry32Uint32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return (value ^ (value >>> 14)) >>> 0;
  };
}

/** A uniform integer in 0..bound-1 for 1 <= bound <= 2^32, by rejection on the raw output. */
export function uniformIndex(next: () => number, bound: number): number {
  if (!Number.isSafeInteger(bound) || bound < 1 || bound > UINT32_RANGE) {
    throw new Error("index bound must be an integer within 1..2^32");
  }
  const limit = UINT32_RANGE - (UINT32_RANGE % bound);
  for (;;) {
    const value = next();
    if (value < limit) return value % bound;
  }
}

/**
 * Type-7 percentile of values already sorted ascending, q within 0..1.
 * h = (n - 1) q; result = x[floor h] + (h - floor h) (x[floor h + 1] - x[floor h]).
 */
export function percentileSorted(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) throw new Error("percentile of an empty sample");
  if (!Number.isFinite(q) || q < 0 || q > 1) throw new Error("percentile must be within 0..1");
  for (let index = 0; index < sorted.length; index += 1) {
    const value = sorted[index] as number;
    if (!Number.isFinite(value)) throw new Error("percentile values must be finite");
    if (index > 0 && value < (sorted[index - 1] as number)) throw new Error("percentile values must be sorted ascending");
  }
  const h = (sorted.length - 1) * q;
  const lower = Math.floor(h);
  const below = sorted[lower] as number;
  if (lower === sorted.length - 1) return below;
  const fraction = h - lower;
  return fraction === 0 ? below : below + fraction * ((sorted[lower + 1] as number) - below);
}

function measure<T>(metric: BootstrapMetric<T>, sample: readonly T[]): number | null {
  const value = metric(sample);
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error("bootstrap metric must return a finite number or null (unmeasured)");
  }
  return value;
}

/**
 * Percentile bootstrap interval for `metric` over `rows`.
 *
 * The input array is never mutated; each resample is a new array of `rows.length` rows drawn
 * with replacement. The metric is called once on the full rows and once per resample, in order.
 */
export function bootstrapInterval<T>(
  rows: readonly T[],
  metric: BootstrapMetric<T>,
  options: BootstrapOptions,
): BootstrapResult {
  if (!Array.isArray(rows)) throw new Error("bootstrap rows must be an array");
  if (typeof metric !== "function") throw new Error("bootstrap metric must be a function");
  const { seed, resamples } = options;
  const confidence = options.confidence ?? DEFAULT_CONFIDENCE;
  const minSamples = options.minSamples ?? DEFAULT_MIN_SAMPLES;
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error("bootstrap seed must be an unsigned 32-bit integer");
  }
  if (!Number.isSafeInteger(resamples) || resamples < 1 || resamples > MAX_RESAMPLES) {
    throw new Error("bootstrap resamples must be an integer within 1.." + MAX_RESAMPLES);
  }
  if (!Number.isFinite(confidence) || confidence <= 0 || confidence >= 1) {
    throw new Error("bootstrap confidence must be within (0, 1)");
  }
  if (!Number.isSafeInteger(minSamples) || minSamples < 2) {
    throw new Error("bootstrap minimum sample count must be an integer of at least 2");
  }
  const sampleCount = rows.length;
  if (sampleCount < minSamples) {
    return { status: "insufficient-samples", sampleCount, minSamples, estimate: null, interval: null };
  }
  if (sampleCount > UINT32_RANGE) throw new Error("bootstrap rows exceed 2^32");
  const estimate = measure(metric, rows);
  if (estimate === null) return { status: "unmeasured", sampleCount, estimate: null, interval: null };

  const next = mulberry32Uint32(seed);
  const values: number[] = [];
  for (let round = 0; round < resamples; round += 1) {
    const resample: T[] = new Array<T>(sampleCount);
    for (let slot = 0; slot < sampleCount; slot += 1) {
      resample[slot] = rows[uniformIndex(next, sampleCount)] as T;
    }
    const value = measure(metric, resample);
    if (value !== null) values.push(value);
  }
  values.sort((left, right) => left - right);
  const tail = (1 - confidence) / 2;
  return {
    status: "measured",
    method: "percentile",
    sampleCount,
    estimate,
    interval: values.length === 0
      ? null
      : { low: percentileSorted(values, tail), high: percentileSorted(values, 1 - tail) },
    confidence,
    seed,
    resamples,
    measuredResamples: values.length,
    unmeasuredResamples: resamples - values.length,
  };
}
