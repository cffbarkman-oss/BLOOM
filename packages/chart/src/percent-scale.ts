/**
 * Percent price scale (CH03-PCT).
 *
 * A percent scale shows each price relative to one declared basis: 0% is the basis, +50% is one
 * and a half times it, -50% is half of it. The basis is the whole meaning of the axis, so it is
 * never guessed. When no basis was declared, or the declared one is zero, negative or not finite,
 * the scale is unavailable and says why; it does not fall back to 1, to the last price or to any
 * other invented number. A renderer that gets an unavailable scale shows the plain price axis.
 *
 * This is display data, not an executable price, a quote or a statement of profit.
 */

import { assertCandles, type Candle } from "./candles.js";

/** Why a percent scale or a percent value could not be computed. */
export type PercentUnavailableReason =
  | "basis-missing"
  | "basis-not-finite"
  | "basis-not-positive"
  | "series-empty"
  | "value-not-finite"
  | "price-not-positive"
  | "percent-at-or-below-minus-100"
  | "out-of-range";

export interface PercentUnavailable {
  status: "unavailable";
  reason: PercentUnavailableReason;
}

/** Where the basis came from, so the axis can say what 0% means. */
export type PercentBasisSource = "declared" | "first-open";

export type PercentBasis =
  | {
      status: "available";
      /** The price that maps to 0%, in the same units as the candle prices. */
      basis: number;
      source: PercentBasisSource;
      /** Unix seconds the basis belongs to, or null when the caller declared none. */
      basisTime: number | null;
    }
  | PercentUnavailable;

export type PercentValue = { status: "available"; percent: number } | PercentUnavailable;

export type PriceValue = { status: "available"; price: number } | PercentUnavailable;

/** A candle with its prices expressed in percent of the basis. Time and volumes are unchanged. */
export interface PercentCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volumeBase: bigint;
  volumeQuote: bigint;
  /** Same denomination as the source candles; percent prices are unitless, volumes are not. */
  quoteMint?: string;
  quoteDecimals?: number | null;
  trades: number;
}

export type PercentSeries =
  | { status: "available"; basis: number; source: PercentBasisSource; basisTime: number | null; candles: PercentCandle[] }
  | PercentUnavailable;

function unavailable(reason: PercentUnavailableReason): PercentUnavailable {
  return { status: "unavailable", reason };
}

function checkedBasisTime(basisTime: number | null): number | null {
  if (basisTime === null) return null;
  if (typeof basisTime !== "number" || !Number.isFinite(basisTime) || basisTime < 0) {
    throw new Error("basis time must be a finite nonnegative number or null");
  }
  return basisTime;
}

function basisFrom(basis: unknown, basisTime: number | null, source: PercentBasisSource): PercentBasis {
  const time = checkedBasisTime(basisTime);
  if (typeof basis !== "number") return unavailable("basis-missing");
  if (!Number.isFinite(basis)) return unavailable("basis-not-finite");
  if (basis <= 0) return unavailable("basis-not-positive");
  return { status: "available", basis, source, basisTime: time };
}

/**
 * Declares the basis for a percent scale. A missing (null or undefined, or not a number), non-finite
 * or non-positive basis gives an unavailable scale with the reason, never a substitute value.
 */
export function declarePercentBasis(basis: number | null | undefined, basisTime: number | null = null): PercentBasis {
  return basisFrom(basis, basisTime, "declared");
}

/**
 * The common terminal choice: the open of the first candle in the series the caller displays.
 * An empty series has no first open, so the scale is unavailable. The series is validated first,
 * like any series headed for a renderer.
 */
export function firstOpenPercentBasis(candles: Candle[]): PercentBasis {
  assertCandles(candles);
  const first = candles[0];
  if (first === undefined) return unavailable("series-empty");
  return basisFrom(first.open, first.time, "first-open");
}

/** Price to percent of the basis: (price - basis) / basis * 100. The basis itself maps to exactly 0. */
export function toPercent(price: number, basis: PercentBasis): PercentValue {
  if (basis.status !== "available") return basis;
  if (typeof price !== "number" || !Number.isFinite(price)) return unavailable("value-not-finite");
  if (price <= 0) return unavailable("price-not-positive");
  const percent = ((price - basis.basis) / basis.basis) * 100;
  if (!Number.isFinite(percent)) return unavailable("out-of-range");
  return { status: "available", percent };
}

/**
 * Percent of the basis back to a price, for axis ticks: basis * (1 + percent / 100).
 * -100% and below would be a zero or negative price, which no chart price can be.
 */
export function fromPercent(percent: number, basis: PercentBasis): PriceValue {
  if (basis.status !== "available") return basis;
  if (typeof percent !== "number" || !Number.isFinite(percent)) return unavailable("value-not-finite");
  if (percent <= -100) return unavailable("percent-at-or-below-minus-100");
  const price = basis.basis + (basis.basis * percent) / 100;
  if (!Number.isFinite(price)) return unavailable("out-of-range");
  if (price <= 0) return unavailable("out-of-range");
  return { status: "available", price };
}

/**
 * Re-expresses a validated candle series in percent of the basis. Because the basis is positive the
 * mapping keeps order, so high stays at or above low. If any price does not fit in a finite number
 * the whole series is unavailable rather than drawn with a gap or a clamped bar.
 */
export function percentCandles(candles: Candle[], basis: PercentBasis): PercentSeries {
  assertCandles(candles);
  if (basis.status !== "available") return basis;
  const out: PercentCandle[] = [];
  for (const candle of candles) {
    const open = toPercent(candle.open, basis);
    const high = toPercent(candle.high, basis);
    const low = toPercent(candle.low, basis);
    const close = toPercent(candle.close, basis);
    if (open.status !== "available") return open;
    if (high.status !== "available") return high;
    if (low.status !== "available") return low;
    if (close.status !== "available") return close;
    out.push({
      time: candle.time,
      open: open.percent,
      high: high.percent,
      low: low.percent,
      close: close.percent,
      volumeBase: candle.volumeBase,
      volumeQuote: candle.volumeQuote,
      ...(candle.quoteMint === undefined ? {} : { quoteMint: candle.quoteMint }),
      ...(candle.quoteDecimals === undefined ? {} : { quoteDecimals: candle.quoteDecimals }),
      trades: candle.trades,
    });
  }
  return { status: "available", basis: basis.basis, source: basis.source, basisTime: basis.basisTime, candles: out };
}
