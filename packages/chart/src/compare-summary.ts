/**
 * Comparison summary (CH04-COMPARE, M2).
 *
 * `compareSeries` returns everything a multi-asset chart needs, spread over a raw part and a
 * performance part. A chart header, a legend or an API answer needs the short version: can these
 * series share one raw price axis, and if not, exactly why; which series draw from the basis time;
 * and which do not, with the time their own history starts. This module gives that short version.
 *
 * Three rules hold:
 *
 *   - Nothing is converted. Series quoted in different or unknown currencies are reported as
 *     "normalized-only" with the reason ("different-quote" or "quote-unknown"). No exchange rate is
 *     looked up, assumed or fabricated, and a raw axis is never claimed across two quotes.
 *   - Nothing is re-based. The basis time is reported exactly as the comparison holds it. A series
 *     whose history starts after it stays unavailable and keeps its own first candle time; the
 *     earliest basis all series could share is reported beside it, never put in its place.
 *   - Nothing is taken on trust. The summary rebuilds the comparison from the raw candles it carries
 *     and refuses (throws) when any reported field disagrees, so a hand-edited or stale comparison
 *     cannot claim a shared axis, a basis or an availability its candles do not support.
 *
 * Pure and deterministic. Display data, not an executable price, a quote or a statement of profit.
 */

import {
  compareSeries,
  type CompareOptions,
  type Comparison,
  type PerformanceBasis,
  type PerformanceUnavailableReason,
  type QuoteRelation,
  type RawAxisUnavailableReason,
} from "./compare.js";

/** Why the percent view mixes quote currencies. */
export type NormalizedOnlyReason = "different-quote" | "quote-unknown";

/** The one raw price axis every series shares. */
export interface SharedRawAxis {
  quoteMint: string;
  quoteDecimals: number;
  baseDecimals: number;
}

/** A series that has no performance line from the basis time, and why. */
export interface ComparisonUnavailableSeries {
  id: string;
  reason: PerformanceUnavailableReason;
  /** The series' own first candle time (null for an empty series), never replaced by the basis. */
  historyStart: number | null;
  /**
   * Seconds from the basis time to the first candle, when the reason is
   * "history-starts-after-basis"; null for every other reason.
   */
  startsAfterBasisBy: number | null;
}

export interface ComparisonSummary {
  seriesCount: number;
  /** True only when every series has the same known quote mint, quote decimals and base decimals. */
  sharedRawAxisAvailable: boolean;
  /** The shared axis when available, otherwise null. */
  sharedRawAxis: SharedRawAxis | null;
  /** The exact reason from `compareSeries` when the raw axis is unavailable, otherwise null. */
  rawAxisUnavailableReason: RawAxisUnavailableReason | null;
  quoteRelation: QuoteRelation;
  /**
   * Set when the series are not all quoted in one known mint, so only a normalised (percent) view is
   * offered and its lines also contain quote-currency moves. Null when every series shares one known
   * quote mint (the raw axis can then still be unavailable for a precision reason, which
   * `rawAxisUnavailableReason` names) and for an empty comparison.
   */
  normalizedOnlyReason: NormalizedOnlyReason | null;
  /** The performance basis exactly as the comparison holds it. */
  basis: PerformanceBasis;
  /** Series with a performance line from the basis, in input order. */
  availableSeriesIds: string[];
  /** Series without one, in input order. */
  unavailableSeries: ComparisonUnavailableSeries[];
  /**
   * The earliest time at which every series has a candle at or before it, which is the latest
   * first-candle time. Null when there are no series or any series is empty, since no basis is then common to
   * all. Reported for the caller to offer; the summary never moves the basis there.
   */
  earliestCommonBasisTime: number | null;
}

type ComparisonShape = ReturnType<typeof describeComparison>;

/** Every reported field of a comparison except the raw candles, which are the source of truth. */
function describeComparison(comparison: Comparison) {
  return {
    axis: comparison.raw.axis.status === "shared"
      ? {
        status: comparison.raw.axis.status,
        quoteMint: comparison.raw.axis.quoteMint,
        quoteDecimals: comparison.raw.axis.quoteDecimals,
        baseDecimals: comparison.raw.axis.baseDecimals,
      }
      : { status: comparison.raw.axis.status, reason: comparison.raw.axis.reason },
    raw: comparison.raw.series.map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      quote: entry.quote.status === "known"
        ? { status: entry.quote.status, quoteMint: entry.quote.quoteMint, quoteDecimals: entry.quote.quoteDecimals }
        : { status: entry.quote.status },
      baseDecimals: entry.baseDecimals,
      historyStart: entry.historyStart,
      lastTime: entry.lastTime,
    })),
    basis: comparison.performance.basis.status === "available"
      ? {
        status: comparison.performance.basis.status,
        basisTime: comparison.performance.basis.basisTime,
        source: comparison.performance.basis.source,
      }
      : { status: comparison.performance.basis.status, reason: comparison.performance.basis.reason },
    quoteRelation: comparison.performance.quoteRelation,
    performance: comparison.performance.series.map((entry) => entry.status === "available"
      ? {
        id: entry.id,
        kind: entry.kind,
        status: entry.status,
        historyStart: entry.historyStart,
        basisCandleTime: entry.basisCandleTime,
        basisClose: entry.basisClose,
        points: entry.points.map((point) => [point.time, point.percent]),
      }
      : { id: entry.id, kind: entry.kind, status: entry.status, reason: entry.reason, historyStart: entry.historyStart }),
  };
}

/** Deep equality of plain data: equal array lengths, equal own keys and `Object.is` on each leaf value. */
function sameShape(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((value, position) => sameShape(value, right[position]));
  }
  if (typeof left === "object" && left !== null && typeof right === "object" && right !== null) {
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length
      && keys.every((key) => Object.hasOwn(right, key)
        && sameShape((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key]));
  }
  return Object.is(left, right);
}

function checkSameShape(supplied: ComparisonShape, rebuilt: ComparisonShape): void {
  for (const field of ["axis", "raw", "basis", "quoteRelation", "performance"] as const) {
    if (!sameShape(supplied[field], rebuilt[field])) {
      throw new Error("comparison " + field + " does not match what its raw candles give");
    }
  }
}

/** Rebuilds the comparison from its own raw candles and basis declaration. Throws on any mismatch. */
function rebuildComparison(comparison: Comparison): Comparison {
  if (typeof comparison !== "object" || comparison === null
    || typeof comparison.raw !== "object" || comparison.raw === null || !Array.isArray(comparison.raw.series)
    || typeof comparison.raw.axis !== "object" || comparison.raw.axis === null
    || typeof comparison.performance !== "object" || comparison.performance === null
    || typeof comparison.performance.basis !== "object" || comparison.performance.basis === null
    || !Array.isArray(comparison.performance.series)) {
    throw new Error("comparison must be the output of compareSeries");
  }
  for (const entry of comparison.raw.series) {
    if (typeof entry !== "object" || entry === null || typeof entry.quote !== "object" || entry.quote === null) {
      throw new Error("comparison raw series must be the output of compareSeries");
    }
  }
  for (const entry of comparison.performance.series) {
    if (typeof entry !== "object" || entry === null || (entry.status === "available" && !Array.isArray(entry.points))) {
      throw new Error("comparison performance series must be the output of compareSeries");
    }
  }
  const basis = comparison.performance.basis;
  const options: CompareOptions = basis.status === "available" && basis.source === "declared"
    ? { basisTime: basis.basisTime }
    : {};
  const rebuilt = compareSeries(
    comparison.raw.series.map((entry) => ({ id: entry.id, candles: entry.candles, baseDecimals: entry.baseDecimals })),
    options,
  );
  checkSameShape(describeComparison(comparison), describeComparison(rebuilt));
  return rebuilt;
}

/**
 * Summarises a comparison built by `compareSeries`: whether the raw prices can share one axis (and
 * the exact reason when not), whether only a normalised view across quote currencies is offered,
 * which series draw from the basis time, which do not (with their own history start and how far
 * after the basis it is), and the earliest basis every series could share.
 *
 * Refuses (throws) when the comparison is not what `compareSeries` gives for the raw candles it
 * carries, including a forged shared axis, a moved basis or a changed availability. Does not change
 * its input, and the result holds no references into it.
 */
export function summarizeComparison(comparison: Comparison): ComparisonSummary {
  const checked = rebuildComparison(comparison);
  const axis = checked.raw.axis;
  const basis = checked.performance.basis;
  const basisTime = basis.status === "available" ? basis.basisTime : null;
  const relation = checked.performance.quoteRelation;
  const seriesCount = checked.raw.series.length;

  const starts = checked.raw.series.map((entry) => entry.historyStart);
  const earliestCommonBasisTime = seriesCount === 0 || starts.some((start) => start === null)
    ? null
    : Math.max(...(starts as number[]));

  return {
    seriesCount,
    sharedRawAxisAvailable: axis.status === "shared",
    sharedRawAxis: axis.status === "shared"
      ? { quoteMint: axis.quoteMint, quoteDecimals: axis.quoteDecimals, baseDecimals: axis.baseDecimals }
      : null,
    rawAxisUnavailableReason: axis.status === "shared" ? null : axis.reason,
    quoteRelation: relation,
    normalizedOnlyReason: seriesCount > 0 && relation !== "same-quote" ? relation : null,
    basis: basis.status === "available"
      ? { status: "available", basisTime: basis.basisTime, source: basis.source }
      : { status: "unavailable", reason: basis.reason },
    availableSeriesIds: checked.performance.series
      .filter((entry) => entry.status === "available")
      .map((entry) => entry.id),
    unavailableSeries: checked.performance.series.flatMap((entry) => entry.status === "available"
      ? []
      : [{
        id: entry.id,
        reason: entry.reason,
        historyStart: entry.historyStart,
        startsAfterBasisBy: entry.reason === "history-starts-after-basis" && entry.historyStart !== null && basisTime !== null
          ? entry.historyStart - basisTime
          : null,
      }]),
    earliestCommonBasisTime,
  };
}
