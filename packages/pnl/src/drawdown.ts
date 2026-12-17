/**
 * Drawdown statistics from an equity series: every peak-to-trough decline, the largest by amount and
 * by share of its peak, the longest, and when (or whether) each one recovered.
 *
 * Input is a time-ordered equity series in integer minor units of one quote denomination (bigint)
 * with Unix millisecond timestamps. It is read as given: deposits and withdrawals are not taken out,
 * so pass equity net of external cash flows (or a unitized value) when those should not count as
 * gains or losses. All amounts and ratios are exact integer maths; no floating point is used.
 *
 * Definitions:
 * - The running peak (high-water mark) is the highest equity seen at or before any given point. A
 *   drawdown starts when equity falls below it; its peak is the latest point at that mark before
 *   equity fell.
 * - It recovers at the first later point whose equity is at or above the peak; equal equity counts.
 * - Its trough is the lowest point between the peak and the recovery (or the end); on equal lows the
 *   earliest one is the trough. Its amount is peak equity minus trough equity, always above 0.
 * - bps = ceil(amount * 10,000 / peak equity), only when the peak is above 0. Rounding up means that a
 *   positive drawdown never shows as 0 bps, and the figure never understates the loss. It can exceed
 *   10,000 when equity falls below zero. With a peak of 0 or less there is no meaningful share of the
 *   peak, so bps is unavailable, never 0 and never a division by zero.
 * - Duration runs from the peak to the recovery. A drawdown that has not recovered by the last point
 *   is "not-recovered" and its duration runs to the last point, a lower bound.
 *
 * Selections: the largest amount, the largest exact ratio (compared by cross-multiplication, not by
 * the rounded bps) and the longest duration; on a tie the earliest drawdown wins. The largest ratio is
 * unavailable when any drawdown had a peak of 0 or less, because such a loss has no finite ratio and
 * ranking only the others would understate the worst one.
 *
 * Fewer than two points cannot show any drawdown, so the result is "insufficient" and never zero. Bad
 * input throws a DrawdownInputError. Reporting only: not settlement, accounting, risk sign-off or advice.
 */
import { PnlError } from "./pnl.js";

/** One observation of account equity. */
export interface EquityPoint {
  /** Unix milliseconds, a safe integer of 0 or more; strictly increasing along the series. */
  readonly atMs: number;
  /** Equity in integer minor units of one quote denomination; zero and negative values are both allowed. */
  readonly equity: bigint;
}

export type DrawdownInputCode =
  | "invalid-series" | "invalid-point" | "invalid-timestamp" | "invalid-equity"
  | "unordered-timestamps" | "duplicate-timestamp";

/**
 * Refused input. A PnlError, and `name` stays "PnlError" (the package's error family); `code` names
 * the broken rule, and `index` is the offending point, or null when the series itself is wrong.
 */
export class DrawdownInputError extends PnlError {
  constructor(public readonly code: DrawdownInputCode, public readonly index: number | null, message: string) {
    super(message);
  }
}

/** A drawdown as basis points of its peak, rounded up; unavailable when the peak is 0 or less. */
export type DrawdownBps =
  | { readonly status: "observed"; readonly value: bigint; readonly rounding: "ceil" }
  | { readonly status: "unavailable"; readonly reason: "peak-not-positive" };

export type DrawdownRecovery =
  | {
    readonly status: "recovered";
    /** First point at or above the peak after the trough. */
    readonly atMs: number;
    readonly equity: bigint;
    /** Recovery time: from the trough to the recovery. */
    readonly troughToRecoveryMs: number;
  }
  | {
    readonly status: "not-recovered";
    /** The last point of the series; the drawdown had not recovered by then. */
    readonly asOfMs: number;
  };

export interface DrawdownEpisode {
  readonly peakAtMs: number;
  readonly peakEquity: bigint;
  readonly troughAtMs: number;
  readonly troughEquity: bigint;
  /** peakEquity - troughEquity, above 0. */
  readonly amount: bigint;
  readonly bps: DrawdownBps;
  /** From the peak to the trough. */
  readonly declineMs: number;
  /** From the peak to the recovery; to the last point (a lower bound) when not recovered. */
  readonly durationMs: number;
  readonly recovery: DrawdownRecovery;
}

export type MaxRelativeDrawdown =
  | { readonly status: "observed"; readonly episode: DrawdownEpisode }
  | {
    readonly status: "unavailable";
    readonly reason: "peak-not-positive";
    /** Drawdowns whose peak was 0 or less; they all come before equity first rose above 0. */
    readonly unratedEpisodes: number;
  };

export type DrawdownReport =
  | {
    readonly purpose: "reporting-only";
    readonly status: "insufficient";
    readonly reason: "empty-series" | "single-point";
    readonly points: 0 | 1;
  }
  | {
    readonly purpose: "reporting-only";
    /** At least two points and no point below the running peak: the drawdown is exactly zero. */
    readonly status: "no-drawdown";
    readonly points: number;
    readonly firstAtMs: number;
    readonly lastAtMs: number;
  }
  | {
    readonly purpose: "reporting-only";
    readonly status: "drawdown";
    readonly points: number;
    readonly firstAtMs: number;
    readonly lastAtMs: number;
    /** Every drawdown, oldest first; only the last can be not-recovered. */
    readonly episodes: readonly DrawdownEpisode[];
    /** Largest amount in minor units; earliest on a tie. */
    readonly maxDrawdown: DrawdownEpisode;
    /** Largest exact share of the peak; earliest on a tie. */
    readonly maxRelativeDrawdown: MaxRelativeDrawdown;
    /** Longest duration; earliest on a tie. */
    readonly longestDrawdown: DrawdownEpisode;
  };

const BPS = 10_000n;

/** Reads each field once, so a getter cannot answer the check and the maths differently. */
function inputPoint(value: unknown, index: number): EquityPoint {
  if (typeof value !== "object" || value === null) {
    throw new DrawdownInputError("invalid-point", index, "equity point " + index + " must be an object");
  }
  const { atMs, equity } = value as { atMs?: unknown; equity?: unknown };
  if (typeof atMs !== "number" || !Number.isSafeInteger(atMs) || atMs < 0) {
    throw new DrawdownInputError("invalid-timestamp", index,
      "equity point " + index + " needs atMs: a safe integer of Unix milliseconds, not negative");
  }
  if (typeof equity !== "bigint") {
    throw new DrawdownInputError("invalid-equity", index,
      "equity point " + index + " needs equity as a bigint of integer minor units");
  }
  return { atMs, equity };
}

function bpsOf(amount: bigint, peak: bigint): DrawdownBps {
  if (peak <= 0n) return { status: "unavailable", reason: "peak-not-positive" };
  return { status: "observed", value: (amount * BPS + peak - 1n) / peak, rounding: "ceil" };
}

interface OpenDrawdown {
  peakAtMs: number;
  peakEquity: bigint;
  troughAtMs: number;
  troughEquity: bigint;
}

function episode(open: OpenDrawdown, endAtMs: number, recovery: DrawdownRecovery): DrawdownEpisode {
  const amount = open.peakEquity - open.troughEquity;
  return {
    peakAtMs: open.peakAtMs, peakEquity: open.peakEquity,
    troughAtMs: open.troughAtMs, troughEquity: open.troughEquity,
    amount, bps: bpsOf(amount, open.peakEquity),
    declineMs: open.troughAtMs - open.peakAtMs, durationMs: endAtMs - open.peakAtMs, recovery,
  };
}

/** a.amount / a.peak > b.amount / b.peak, exactly; both peaks above 0. */
function largerRatio(a: DrawdownEpisode, b: DrawdownEpisode): boolean {
  return a.amount * b.peakEquity > b.amount * a.peakEquity;
}

/**
 * Drawdown statistics of a time-ordered equity series; see the module comment for the definitions.
 * Throws DrawdownInputError on a non-array, a point that is not an object, a timestamp that is not a
 * safe integer of 0 or more, equity that is not a bigint, or timestamps that do not strictly increase.
 * Every point is checked before any result, so a single bad point throws rather than returning
 * "insufficient". The input is not modified.
 */
export function drawdownStats(series: readonly EquityPoint[]): DrawdownReport {
  if (!Array.isArray(series)) {
    throw new DrawdownInputError("invalid-series", null, "equity series must be an array");
  }
  const count = series.length;
  const points: EquityPoint[] = [];
  for (let i = 0; i < count; i++) {
    const point = inputPoint(series[i], i);
    if (i > 0) {
      const previous = points[i - 1]!.atMs;
      if (point.atMs === previous) {
        throw new DrawdownInputError("duplicate-timestamp", i,
          "equity point " + i + " repeats the timestamp of point " + (i - 1));
      }
      if (point.atMs < previous) {
        throw new DrawdownInputError("unordered-timestamps", i,
          "equity point " + i + " is earlier than point " + (i - 1) + "; the series must be in time order");
      }
    }
    points.push(point);
  }
  if (count === 0) return { purpose: "reporting-only", status: "insufficient", reason: "empty-series", points: 0 };
  if (count === 1) return { purpose: "reporting-only", status: "insufficient", reason: "single-point", points: 1 };

  const firstAtMs = points[0]!.atMs;
  const lastAtMs = points[count - 1]!.atMs;
  const episodes: DrawdownEpisode[] = [];
  let peakAtMs = firstAtMs;
  let peakEquity = points[0]!.equity;
  let open: OpenDrawdown | null = null;

  for (let i = 1; i < count; i++) {
    const { atMs, equity } = points[i]!;
    if (open === null) {
      if (equity >= peakEquity) {
        // A new high, or a repeat of it: the next drawdown counts from the latest such point.
        peakAtMs = atMs;
        peakEquity = equity;
      } else {
        open = { peakAtMs, peakEquity, troughAtMs: atMs, troughEquity: equity };
      }
    } else if (equity >= open.peakEquity) {
      episodes.push(episode(open, atMs,
        { status: "recovered", atMs, equity, troughToRecoveryMs: atMs - open.troughAtMs }));
      open = null;
      peakAtMs = atMs;
      peakEquity = equity;
    } else if (equity < open.troughEquity) {
      open.troughAtMs = atMs;
      open.troughEquity = equity;
    }
  }
  if (open !== null) episodes.push(episode(open, lastAtMs, { status: "not-recovered", asOfMs: lastAtMs }));

  if (episodes.length === 0) {
    return { purpose: "reporting-only", status: "no-drawdown", points: count, firstAtMs, lastAtMs };
  }

  let maxDrawdown = episodes[0]!;
  let longestDrawdown = episodes[0]!;
  let maxRatio: DrawdownEpisode | null = null;
  let unratedEpisodes = 0;
  for (const candidate of episodes) {
    // Strict comparisons keep the earliest drawdown on a tie.
    if (candidate.amount > maxDrawdown.amount) maxDrawdown = candidate;
    if (candidate.durationMs > longestDrawdown.durationMs) longestDrawdown = candidate;
    if (candidate.peakEquity <= 0n) unratedEpisodes++;
    else if (maxRatio === null || largerRatio(candidate, maxRatio)) maxRatio = candidate;
  }
  const maxRelativeDrawdown: MaxRelativeDrawdown = unratedEpisodes > 0 || maxRatio === null
    ? { status: "unavailable", reason: "peak-not-positive", unratedEpisodes }
    : { status: "observed", episode: maxRatio };

  return {
    purpose: "reporting-only", status: "drawdown", points: count, firstAtMs, lastAtMs,
    episodes, maxDrawdown, maxRelativeDrawdown, longestDrawdown,
  };
}
