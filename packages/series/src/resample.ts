/**
 * OHLCV resampling: roll bars at a base interval up to a coarser interval.
 *
 * Every chart, study and report that wants 5m, 1h or 1d bars from 1m bars should use this one
 * rule set, so two screens cannot disagree about what an hour was:
 *
 * - Buckets are aligned to the UTC Unix epoch: a bucket starts at `startMs - startMs % targetMs`.
 *   Unix time has no leap seconds, so a 1d bucket is exactly one UTC calendar day. A 7d bucket
 *   starts on a Thursday (1970-01-01 was one); calendar months are not fixed-length intervals and
 *   are not supported.
 * - open = open of the first source bar, close = close of the last, high/low = the extremes,
 *   volume = the exact bigint sum. Prices and volume are integer minor units; nothing is rounded.
 * - A target bucket with no source bar is a `gap`, never a flat bar carrying the previous close.
 *   A gap means "no source bar here": it does not say whether nobody traded or nobody watched.
 * - A bucket that reaches outside the observed range is flagged `partial`. Without an explicit
 *   window the observed range runs from the first bar's start to the last bar's end, so a final
 *   bucket the series did not fill is partial even if its missing minutes were simply quiet.
 * - Misaligned bars, duplicate bars, inconsistent bars and a target that is not a whole multiple
 *   of the base are refused with a `ResampleError`; nothing is guessed or silently dropped.
 *   Options that are not an object are refused as `invalid-interval`. A sparse `bars` array is
 *   refused as `invalid-bar` at its first hole: a hole is not a bar, so it is never skipped.
 *
 * Pure: no clock, no I/O, input is not mutated.
 */

/** One source bar. Prices and volume are integer minor units. */
export interface OhlcvBar {
  /** Bar start, Unix epoch milliseconds (UTC). Must be a multiple of the base interval. */
  startMs: number;
  open: bigint;
  high: bigint;
  low: bigint;
  close: bigint;
  volume: bigint;
}

/** A target bucket that holds at least one source bar. */
export interface ResampledBar {
  kind: "bar";
  /** Bucket start (inclusive), Unix epoch milliseconds, aligned to the target interval. */
  startMs: number;
  /** Bucket end (exclusive). */
  endMs: number;
  open: bigint;
  high: bigint;
  low: bigint;
  close: bigint;
  volume: bigint;
  /** Source bars that fell into this bucket. */
  sourceBars: number;
  /** Source bars a fully populated bucket would hold (target / base). Fewer is not proof of quiet. */
  expectedSourceBars: number;
  /** True when part of the bucket lies outside the observed range. */
  partial: boolean;
}

/** A target bucket with no source bar. Not a zero-volume bar, and not evidence that nobody traded. */
export interface ResampledGap {
  kind: "gap";
  startMs: number;
  endMs: number;
  /** True when part of the bucket lies outside the observed range. */
  partial: boolean;
}

export type ResampledBucket = ResampledBar | ResampledGap;

/** Half-open observed range `[startMs, endMs)`, and where it came from. */
export interface ResampleCoverage {
  startMs: number;
  endMs: number;
  /** `window`: the caller stated it. `bars`: first bar start to last bar end. */
  from: "window" | "bars";
}

export type ResampleResult =
  | {
      status: "resampled";
      baseIntervalMs: number;
      targetIntervalMs: number;
      coverage: ResampleCoverage;
      /** Every target bucket touching the coverage, in time order, gaps included. */
      buckets: ResampledBucket[];
    }
  | {
      /** No bars and no window: nothing was observed, so there is nothing to say (not "flat"). */
      status: "empty";
      baseIntervalMs: number;
      targetIntervalMs: number;
    };

export interface ResampleOptions {
  /** Interval of the source bars, in milliseconds. */
  baseIntervalMs: number;
  /** Interval of the result, in milliseconds. A whole multiple of the base (equal is allowed). */
  targetIntervalMs: number;
  /**
   * The range the caller actually observed, half-open, both ends multiples of the base interval.
   * Lets leading and trailing buckets with no bars show as gaps, and a live bucket that has not
   * closed yet (end = now, floored to the base) show as partial. Every bar must lie inside it.
   */
  window?: { startMs: number; endMs: number };
}

export type ResampleErrorCode =
  | "invalid-interval"
  | "non-multiple-target"
  | "invalid-window"
  | "invalid-bar"
  | "inconsistent-bar"
  | "misaligned-bar"
  | "duplicate-bar"
  | "bar-outside-window"
  | "too-many-buckets";

export class ResampleError extends Error {
  /**
   * @param code Stable refusal kind, for callers that branch on it.
   * @param position Position of the offending bar in the caller's input, or null.
   */
  constructor(public readonly code: ResampleErrorCode, message: string, public readonly position: number | null = null) {
    super(message);
    this.name = "ResampleError";
  }
}

/**
 * Upper bound on buckets in one result. Source bars far apart at a fine target interval would
 * otherwise ask for billions of gap markers; the request is refused before anything is built.
 */
export const RESAMPLE_MAX_BUCKETS = 1_000_000;

/** The target buckets that touch a range. Bucket `i` starts at `firstStartMs + i * targetMs`. */
export interface ResampleGrid {
  firstStartMs: number;
  /** End (exclusive) of the last bucket. Not a safe integer when the range ends too late. */
  lastEndMs: number;
  /** Exact whenever `lastEndMs` is a safe integer. */
  bucketCount: number;
}

/**
 * The one rule for which buckets a result holds. `resampleOhlcv` builds its list from this grid.
 * `summarizeResampleCoverage` refuses any other list.
 *
 * The range must pass `isResampleRange`, and `targetMs` must be a positive safe integer.
 */
export function resampleGrid(startMs: number, endMs: number, targetMs: number): ResampleGrid {
  const firstStartMs = startMs - (startMs % targetMs);
  const endRemainder = endMs % targetMs;
  const lastEndMs = endRemainder === 0 ? endMs : endMs - endRemainder + targetMs;
  return { firstStartMs, lastEndMs, bucketCount: (lastEndMs - firstStartMs) / targetMs };
}

/** A usable observed range: not empty, from the epoch on, with both ends on base interval boundaries. */
export function isResampleRange(startMs: unknown, endMs: unknown, baseMs: number): boolean {
  return nonNegativeSafeInteger(startMs) && nonNegativeSafeInteger(endMs) &&
    startMs < endMs && startMs % baseMs === 0 && endMs % baseMs === 0;
}

export function positiveSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function nonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Refuses a bar that is not a well-formed OHLCV bar at the base interval. */
function checkBar(bar: unknown, position: number, baseMs: number): OhlcvBar {
  const where = "bar " + position;
  if (typeof bar !== "object" || bar === null) {
    throw new ResampleError("invalid-bar", where + " is not an object", position);
  }
  const candidate = bar as Partial<Record<keyof OhlcvBar, unknown>>;
  const startMs = candidate.startMs;
  if (!nonNegativeSafeInteger(startMs) || !Number.isSafeInteger(startMs + baseMs)) {
    throw new ResampleError("invalid-bar", where + " startMs must be a nonnegative safe integer of epoch milliseconds", position);
  }
  for (const field of ["open", "high", "low", "close", "volume"] as const) {
    if (typeof candidate[field] !== "bigint") {
      throw new ResampleError("invalid-bar", where + " " + field + " must be a bigint in minor units", position);
    }
  }
  const { open, high, low, close, volume } = candidate as OhlcvBar;
  if (low <= 0n) {
    throw new ResampleError("inconsistent-bar", where + " prices must be positive", position);
  }
  if (high < low || open < low || open > high || close < low || close > high) {
    throw new ResampleError("inconsistent-bar", where + " open and close must lie within low..high", position);
  }
  if (volume < 0n) {
    throw new ResampleError("inconsistent-bar", where + " volume must be nonnegative", position);
  }
  if (startMs % baseMs !== 0) {
    throw new ResampleError("misaligned-bar", where + " starts at " + startMs + ", not on a " + baseMs + " ms boundary", position);
  }
  return { startMs, open, high, low, close, volume };
}

/**
 * Resample OHLCV bars from `baseIntervalMs` to `targetIntervalMs`.
 *
 * Bars may arrive in any order; they are ordered by start time. The result lists every target
 * bucket from the one holding the coverage start to the one holding the coverage end, so a
 * consumer never has to infer a missing bucket from a jump in timestamps.
 */
export function resampleOhlcv(bars: readonly OhlcvBar[], options: ResampleOptions): ResampleResult {
  // Untyped callers (JSON, JS) can pass anything; refuse with the typed error, never a raw TypeError.
  if (typeof options !== "object" || options === null) {
    throw new ResampleError("invalid-interval", "options must be an object holding baseIntervalMs and targetIntervalMs");
  }
  const baseMs = options.baseIntervalMs;
  const targetMs = options.targetIntervalMs;
  if (!positiveSafeInteger(baseMs) || !positiveSafeInteger(targetMs)) {
    throw new ResampleError("invalid-interval", "base and target intervals must be positive safe integers of milliseconds");
  }
  if (targetMs < baseMs || targetMs % baseMs !== 0) {
    throw new ResampleError("non-multiple-target", "target interval " + targetMs + " ms is not a whole multiple of base interval " + baseMs + " ms");
  }
  if (!Array.isArray(bars)) {
    throw new ResampleError("invalid-bar", "bars must be an array");
  }

  const window = options.window;
  if (window !== undefined) {
    if (typeof window !== "object" || window === null || !isResampleRange(window.startMs, window.endMs, baseMs)) {
      throw new ResampleError("invalid-window", "window must be a nonempty range with both ends on base interval boundaries");
    }
  }

  // A plain index loop, not Array.prototype.map, which skips holes and so never shows them to
  // checkBar. A hole, or an index the array only inherits from its prototype, is not a bar the
  // caller sent, so it is refused at its position.
  const ordered: { bar: OhlcvBar; position: number }[] = [];
  for (let position = 0; position < bars.length; position += 1) {
    if (!Object.hasOwn(bars, position)) {
      throw new ResampleError("invalid-bar", "bar " + position + " is a hole in a sparse array", position);
    }
    ordered.push({ bar: checkBar(bars[position], position, baseMs), position });
  }
  ordered.sort((a, b) => a.bar.startMs - b.bar.startMs);
  for (let at = 1; at < ordered.length; at += 1) {
    const previous = ordered[at - 1]!;
    const current = ordered[at]!;
    if (current.bar.startMs === previous.bar.startMs) {
      const first = Math.min(previous.position, current.position);
      const second = Math.max(previous.position, current.position);
      throw new ResampleError("duplicate-bar", "bars " + first + " and " + second + " both start at " + current.bar.startMs, second);
    }
  }

  if (window !== undefined) {
    for (const { bar, position } of ordered) {
      if (bar.startMs < window.startMs || bar.startMs + baseMs > window.endMs) {
        throw new ResampleError("bar-outside-window", "bar " + position + " lies outside the observed window", position);
      }
    }
  }

  if (window === undefined && ordered.length === 0) {
    return { status: "empty", baseIntervalMs: baseMs, targetIntervalMs: targetMs };
  }

  const coverage: ResampleCoverage = window !== undefined
    ? { startMs: window.startMs, endMs: window.endMs, from: "window" }
    : { startMs: ordered[0]!.bar.startMs, endMs: ordered[ordered.length - 1]!.bar.startMs + baseMs, from: "bars" };

  const { firstStartMs, lastEndMs, bucketCount } = resampleGrid(coverage.startMs, coverage.endMs, targetMs);
  if (!Number.isSafeInteger(lastEndMs)) {
    throw new ResampleError("too-many-buckets", "the last target bucket ends beyond the safe integer range");
  }
  if (bucketCount > RESAMPLE_MAX_BUCKETS) {
    throw new ResampleError("too-many-buckets", bucketCount + " target buckets exceed the limit of " + RESAMPLE_MAX_BUCKETS);
  }

  const expectedSourceBars = targetMs / baseMs;
  const out: ResampledBucket[] = [];
  let next = 0;
  for (let startMs = firstStartMs; startMs < lastEndMs; startMs += targetMs) {
    const endMs = startMs + targetMs;
    const partial = startMs < coverage.startMs || endMs > coverage.endMs;
    const head = ordered[next]?.bar;
    if (head === undefined || head.startMs >= endMs) {
      out.push({ kind: "gap", startMs, endMs, partial });
      continue;
    }
    let { high, low, close, volume } = head;
    let sourceBars = 1;
    next += 1;
    for (let bar = ordered[next]?.bar; bar !== undefined && bar.startMs < endMs; bar = ordered[next]?.bar) {
      if (bar.high > high) high = bar.high;
      if (bar.low < low) low = bar.low;
      close = bar.close;
      volume += bar.volume;
      sourceBars += 1;
      next += 1;
    }
    out.push({ kind: "bar", startMs, endMs, open: head.open, high, low, close, volume, sourceBars, expectedSourceBars, partial });
  }

  return { status: "resampled", baseIntervalMs: baseMs, targetIntervalMs: targetMs, coverage, buckets: out };
}
