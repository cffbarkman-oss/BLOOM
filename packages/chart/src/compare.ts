/**
 * Comparison series (CH04-COMPARE).
 *
 * A comparison puts several candle series on one chart. Two things make that easy to get wrong, so
 * this contract keeps them explicit instead of smoothing them over:
 *
 *   - History start. Series start trading at different times. Each series reports its own first
 *     candle time, and the comparison names one basis time. A series with no candle at or before
 *     that time is unavailable and says when its history starts; it is never re-based silently on a
 *     later candle, because that would draw two lines that start at 0% on different days.
 *   - Quote currency. A price is quote units per base unit. Two raw prices share an axis only when
 *     both quote mints, quote decimals and base decimals are known and equal. Otherwise the shared
 *     raw axis is unavailable with the reason; it is never converted with a guessed rate.
 *
 * Normalised performance is kept apart from raw price. It is a unitless percent change of each
 * series against its own basis close, so it can be drawn across different quote currencies, but
 * the comparison then says so ("different-quote" or "quote-unknown"): the line of a token quoted in
 * one currency also moves with that currency.
 *
 * This is display data, not an executable price, a quote or a statement of profit.
 */

import { assertCandles, type Candle } from "./candles.js";

/** The quote a series is denominated in, as its candles declare it. */
export type CompareQuote =
  | {
      status: "known";
      quoteMint: string;
      /** Null when the source did not supply the quote precision. */
      quoteDecimals: number | null;
    }
  | { status: "unknown" };

export interface CompareSeriesInput {
  /** Caller id of the series (for example a mint); unique within one comparison. */
  id: string;
  /** A validated candle series (sorted, one quote); may be empty. */
  candles: Candle[];
  /** Base token precision, declared by the caller; absent or null when unknown. */
  baseDecimals?: number | null;
}

export interface CompareOptions {
  /**
   * Unix seconds the performance basis belongs to. When absent, the basis is the common start: the
   * latest first-candle time among the series that have history.
   */
  basisTime?: number;
}

export type RawAxisUnavailableReason =
  | "no-series"
  | "quote-unknown"
  | "quote-mismatch"
  | "quote-decimals-unknown"
  | "quote-decimals-mismatch"
  | "base-decimals-unknown"
  | "base-decimals-mismatch";

/** Whether raw prices of all series can share one price axis. */
export type RawAxis =
  | { status: "shared"; quoteMint: string; quoteDecimals: number; baseDecimals: number }
  | { status: "unavailable"; reason: RawAxisUnavailableReason };

/** One series in raw price, exactly as supplied. */
export interface RawCompareSeries {
  id: string;
  kind: "raw-price";
  quote: CompareQuote;
  baseDecimals: number | null;
  /** First candle time, or null for an empty series. */
  historyStart: number | null;
  /** Last candle time, or null for an empty series. */
  lastTime: number | null;
  candles: Candle[];
}

/** One performance point: percent change of the candle close against the series basis close. */
export interface PerformancePoint {
  time: number;
  percent: number;
}

export type PerformanceUnavailableReason =
  | "series-empty"
  | "history-starts-after-basis"
  | "out-of-range";

export type PerformanceSeries =
  | {
      id: string;
      kind: "performance-percent";
      status: "available";
      quote: CompareQuote;
      historyStart: number;
      /** Time of the candle whose close is the basis: the latest candle at or before the basis time. */
      basisCandleTime: number;
      /** The close that maps to 0%, in the series' own raw price units. */
      basisClose: number;
      /** Candles at or after the basis time; empty when the series has no candle since then. */
      points: PerformancePoint[];
    }
  | {
      id: string;
      kind: "performance-percent";
      status: "unavailable";
      reason: PerformanceUnavailableReason;
      quote: CompareQuote;
      /** First candle time, or null for an empty series. */
      historyStart: number | null;
    };

/**
 * How the quotes of the series relate. Performance across "different-quote" or "quote-unknown"
 * series is still drawn, but it also contains the moves of the quote currencies.
 */
export type QuoteRelation = "same-quote" | "different-quote" | "quote-unknown";

export type PerformanceBasis =
  | { status: "available"; basisTime: number; source: "declared" | "common-start" }
  | { status: "unavailable"; reason: "no-history" };

export interface Comparison {
  raw: { axis: RawAxis; series: RawCompareSeries[] };
  performance: {
    basis: PerformanceBasis;
    quoteRelation: QuoteRelation;
    series: PerformanceSeries[];
  };
}

function checkedDecimals(value: number | null | undefined, what: string): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 255) {
    throw new Error(what + " must be an integer from 0 to 255, or null when unknown");
  }
  return value;
}

function quoteOf(candles: Candle[]): CompareQuote {
  const first = candles[0];
  if (first === undefined || typeof first.quoteMint !== "string" || first.quoteMint === "") {
    return { status: "unknown" };
  }
  return { status: "known", quoteMint: first.quoteMint, quoteDecimals: first.quoteDecimals ?? null };
}

function rawAxisOf(series: RawCompareSeries[]): RawAxis {
  const first = series[0];
  if (first === undefined) return { status: "unavailable", reason: "no-series" };
  const quotes: Extract<CompareQuote, { status: "known" }>[] = [];
  for (const entry of series) {
    if (entry.quote.status !== "known") return { status: "unavailable", reason: "quote-unknown" };
    quotes.push(entry.quote);
  }
  const mint = quotes[0]!.quoteMint;
  if (quotes.some((quote) => quote.quoteMint !== mint)) {
    return { status: "unavailable", reason: "quote-mismatch" };
  }
  const quoteDecimals = quotes[0]!.quoteDecimals;
  if (quotes.some((quote) => quote.quoteDecimals === null) || quoteDecimals === null) {
    return { status: "unavailable", reason: "quote-decimals-unknown" };
  }
  if (quotes.some((quote) => quote.quoteDecimals !== quoteDecimals)) {
    return { status: "unavailable", reason: "quote-decimals-mismatch" };
  }
  const baseDecimals = first.baseDecimals;
  if (series.some((entry) => entry.baseDecimals === null) || baseDecimals === null) {
    return { status: "unavailable", reason: "base-decimals-unknown" };
  }
  if (series.some((entry) => entry.baseDecimals !== baseDecimals)) {
    return { status: "unavailable", reason: "base-decimals-mismatch" };
  }
  return { status: "shared", quoteMint: mint, quoteDecimals, baseDecimals };
}

function quoteRelationOf(series: RawCompareSeries[]): QuoteRelation {
  const mints: string[] = [];
  for (const entry of series) {
    if (entry.quote.status !== "known") return "quote-unknown";
    mints.push(entry.quote.quoteMint);
  }
  return mints.every((mint) => mint === mints[0]) ? "same-quote" : "different-quote";
}

function performanceOf(entry: RawCompareSeries, basisTime: number | null): PerformanceSeries {
  const head = { id: entry.id, kind: "performance-percent" as const, quote: entry.quote };
  const unavailable = (reason: PerformanceUnavailableReason): PerformanceSeries => ({
    ...head,
    status: "unavailable",
    reason,
    historyStart: entry.historyStart,
  });
  if (entry.historyStart === null || basisTime === null) return unavailable("series-empty");
  let basisIndex = -1;
  for (let index = 0; index < entry.candles.length; index += 1) {
    if (entry.candles[index]!.time > basisTime) break;
    basisIndex = index;
  }
  if (basisIndex < 0) return unavailable("history-starts-after-basis");
  const basisCandle = entry.candles[basisIndex]!;
  const basisClose = basisCandle.close;
  const points: PerformancePoint[] = [];
  for (const candle of entry.candles) {
    if (candle.time < basisTime) continue;
    const percent = ((candle.close - basisClose) / basisClose) * 100;
    if (!Number.isFinite(percent)) return unavailable("out-of-range");
    points.push({ time: candle.time, percent });
  }
  return {
    ...head,
    status: "available",
    historyStart: entry.historyStart,
    basisCandleTime: basisCandle.time,
    basisClose,
    points,
  };
}

/**
 * Builds a comparison of candle series: raw prices (with whether they may share an axis) and,
 * separately, normalised performance from one basis time.
 *
 * Refuses (throws) on caller errors: an empty or duplicate id, an invalid candle series, invalid
 * base decimals, or a basis time that is not a finite nonnegative number. Data that cannot be
 * compared is returned as an explicit unavailable state instead. The output keeps input order.
 */
export function compareSeries(inputs: readonly CompareSeriesInput[], options: CompareOptions = {}): Comparison {
  const seen: string[] = [];
  const raw: RawCompareSeries[] = inputs.map((input) => {
    if (typeof input.id !== "string" || input.id === "") throw new Error("comparison series id must be a nonempty string");
    if (seen.includes(input.id)) throw new Error("duplicate comparison series id: " + input.id);
    seen.push(input.id);
    if (!Array.isArray(input.candles)) throw new Error("comparison series candles must be an array");
    assertCandles(input.candles);
    const candles = input.candles.map((candle) => ({ ...candle }));
    return {
      id: input.id,
      kind: "raw-price",
      quote: quoteOf(candles),
      baseDecimals: checkedDecimals(input.baseDecimals, "base decimals"),
      historyStart: candles[0]?.time ?? null,
      lastTime: candles[candles.length - 1]?.time ?? null,
      candles,
    };
  });

  const declared = options.basisTime;
  if (declared !== undefined && (typeof declared !== "number" || !Number.isFinite(declared) || declared < 0)) {
    throw new Error("basis time must be a finite nonnegative number");
  }

  let basis: PerformanceBasis;
  if (declared !== undefined) {
    basis = { status: "available", basisTime: declared, source: "declared" };
  } else {
    const starts = raw.flatMap((entry) => (entry.historyStart === null ? [] : [entry.historyStart]));
    basis = starts.length === 0
      ? { status: "unavailable", reason: "no-history" }
      : { status: "available", basisTime: Math.max(...starts), source: "common-start" };
  }
  const basisTime = basis.status === "available" ? basis.basisTime : null;

  return {
    raw: { axis: rawAxisOf(raw), series: raw },
    performance: {
      basis,
      quoteRelation: quoteRelationOf(raw),
      series: raw.map((entry) => performanceOf(entry, basisTime)),
    },
  };
}
