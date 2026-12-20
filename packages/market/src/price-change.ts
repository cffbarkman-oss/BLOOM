/**
 * Market 1h/24h price change from observed candles. Display only: no quote,
 * fill, settlement or execution authority, and no USD valuation.
 *
 * The window is half-open, [asOf - window, asOf). The baseline price is the
 * open, the first observed trade, of the candle that starts the window. The
 * current price is the close, the last observed trade, of the final candle. The
 * candle interval is the caller's endpoint tolerance: each endpoint trade
 * lies somewhere in its own [time, until) bucket.
 *
 * Proposal (open question: the token page staleness thresholds are "a later
 * tuning decision", docs/TOKEN_PAGE_SPEC.md section 4.3). An empty endpoint
 * bucket makes the change unknown. A stale last trade is never carried
 * forward, because that would publish a fabricated 0% for a token nobody traded.
 */
import type { CanonicalTokenId } from "@bark/project";
import {
  DISPLAY_ONLY, MARKET_INTERVAL_SECONDS, MarketDataInputError, isMarketInterval,
  type MarketDataSeries, type MarketFinality, type MarketInterval, type MarketPriceRatio,
  type MarketPriceStatus, type ObservedCandle,
} from "./candles.js";

export type MarketPriceChangeWindow = "1h" | "24h";
export const MARKET_PRICE_CHANGE_WINDOW_SECONDS: Readonly<Record<MarketPriceChangeWindow, number>> =
  Object.freeze({ "1h": 3_600, "24h": 86_400 });

/**
 * Why no change is published. `no-baseline` and `no-current` mean that an
 * endpoint candle holds no observations (status `unknown`). The rest mean trades were
 * observed but no comparable exact price exists (status `unavailable`).
 */
export type MarketPriceChangeReason =
  | "no-baseline" | "no-current"
  | "unknown-denomination" | "mixed-denomination" | "invalid-amount"
  | "ordering-unknown" | "denomination-mismatch";

export interface MarketPriceChangeEndpoint {
  /** Candle bucket [time, until) in Unix seconds. Candles do not carry the trade's own block time. */
  readonly time: number;
  readonly until: number;
  readonly status: "observed" | "no-observations";
  readonly priceStatus: MarketPriceStatus;
  /** Exact observed witness in raw quote units per raw base unit: the baseline
   * candle's open or the current candle's close. Null when unknown or unavailable. */
  readonly price: MarketPriceRatio | null;
  readonly quoteMint: string | null;
  readonly coverage: "partial" | "unknown";
  readonly finality: MarketFinality;
  readonly orderingUncertain: boolean;
}

export interface MarketPriceChange {
  readonly asset: CanonicalTokenId;
  readonly window: MarketPriceChangeWindow;
  readonly interval: MarketInterval;
  /** Unix seconds; half-open window [from, to). */
  readonly from: number;
  readonly to: number;
  readonly status: "observed" | "unknown" | "unavailable";
  readonly reason: MarketPriceChangeReason | null;
  /**
   * (current - baseline) / baseline in lowest terms: signed numerator, positive
   * denominator; times 100 is the percent. Present only when status is
   * `observed`, so an unknown or unavailable change is never shown as 0%.
   */
  readonly change: MarketPriceRatio | null;
  readonly baseline: MarketPriceChangeEndpoint;
  readonly current: MarketPriceChangeEndpoint;
  /** Common quote denomination of both endpoints; null unless observed. */
  readonly quoteMint: string | null;
  /** Inherited from the two endpoint candles: the weaker of each. */
  readonly coverage: "partial" | "unknown";
  readonly finality: MarketFinality;
  readonly orderingUncertain: boolean;
  /** A change in quote units is not a USD change; no qualified USD source exists here. */
  readonly usd: "unavailable";
  readonly disclosure: typeof DISPLAY_ONLY;
}

export interface MarketPriceChangeRequest {
  readonly asset: CanonicalTokenId;
  readonly window: MarketPriceChangeWindow;
  /** Endpoint candle width; it must divide the window. */
  readonly interval: MarketInterval;
  /** Window end, aligned to the interval. Pass a time at or before now so both endpoint candles are closed. */
  readonly asOf: number;
}

/** A `MarketDataSeries`, or any reader with the same candle contract. */
export type MarketCandleSource = Pick<MarketDataSeries, "candles">;

interface EndpointReading {
  readonly endpoint: MarketPriceChangeEndpoint;
  readonly reason: MarketPriceChangeReason | null;
}

// Candle witnesses never exceed the series' amount limit of 10^128 - 1 (128 digits).
const WITNESS_DIGITS = /^[1-9][0-9]{0,127}$/;
const UNAVAILABLE_STATUSES: readonly MarketPriceStatus[] =
  ["unknown-denomination", "mixed-denomination", "invalid-amount"];

function fail(message: string): never {
  throw new MarketDataInputError(message);
}
function text(value: unknown, maxLength = 512): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength &&
    value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
}
function ordinal(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function assetIdentity(asset: CanonicalTokenId): CanonicalTokenId {
  if (!asset || !text(asset.chain, 128) || !text(asset.address, 128)) return fail("invalid market asset");
  return { chain: asset.chain, address: asset.address };
}
function witness(value: MarketPriceRatio | null | undefined): MarketPriceRatio | null {
  if (value === null) return null;
  if (!value || typeof value !== "object" ||
      typeof value.numerator !== "string" || !WITNESS_DIGITS.test(value.numerator) ||
      typeof value.denominator !== "string" || !WITNESS_DIGITS.test(value.denominator))
    return fail("invalid market candle price");
  return { numerator: value.numerator, denominator: value.denominator };
}

function candleAt(source: MarketCandleSource, interval: MarketInterval, time: number, step: number): ObservedCandle {
  const rows: unknown = source.candles(interval, time, time + step);
  if (!Array.isArray(rows) || rows.length !== 1) return fail("invalid market candle source");
  const candle = rows[0] as ObservedCandle;
  if (!candle || typeof candle !== "object" || candle.time !== time) return fail("invalid market candle source");
  return candle;
}

/** Read one endpoint, failing closed on a candle that breaks the series contract. */
function readEndpoint(candle: ObservedCandle, step: number, field: "open" | "close",
  missing: "no-baseline" | "no-current"): EndpointReading {
  const ratios = candle.priceRatios;
  if (!ratios || typeof ratios !== "object") return fail("invalid market candle");
  const price = witness(ratios[field]);
  const base = { time: candle.time, until: candle.time + step, priceStatus: candle.priceStatus, price,
    quoteMint: candle.quoteMint, coverage: candle.coverage, finality: candle.finality,
    orderingUncertain: candle.orderingUncertain };
  if (candle.status === "no-observations") {
    // A gap is not a known no-trade period: nothing about it may be asserted.
    if (candle.priceStatus !== "no-observations" || price !== null || candle.quoteMint !== null ||
        candle.coverage !== "unknown" || candle.finality !== "unknown" || candle.orderingUncertain !== false)
      return fail("invalid market candle");
    return { endpoint: { ...base, status: "no-observations" }, reason: missing };
  }
  if (candle.status !== "observed" || candle.coverage !== "partial" ||
      (candle.finality !== "finalized" && candle.finality !== "provisional") ||
      typeof candle.orderingUncertain !== "boolean")
    return fail("invalid market candle");
  const endpoint = { ...base, status: "observed" as const };
  if (UNAVAILABLE_STATUSES.includes(candle.priceStatus)) {
    if (price !== null || (candle.quoteMint !== null && !text(candle.quoteMint))) return fail("invalid market candle");
    return { endpoint, reason: candle.priceStatus as MarketPriceChangeReason };
  }
  if (candle.priceStatus !== "observed" || !text(candle.quoteMint)) return fail("invalid market candle");
  // Observed trades whose chronology cannot name the open or close trade.
  return { endpoint, reason: price === null ? "ordering-unknown" : null };
}

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}
/** (P1 - P0) / P0 with P = quote / base, exactly and in lowest terms. */
function exactChange(baseline: MarketPriceRatio, current: MarketPriceRatio): MarketPriceRatio {
  const q0 = BigInt(baseline.numerator), b0 = BigInt(baseline.denominator);
  const q1 = BigInt(current.numerator), b1 = BigInt(current.denominator);
  const numerator = q1 * b0 - q0 * b1, denominator = q0 * b1;
  const divisor = gcd(numerator < 0n ? -numerator : numerator, denominator);
  return { numerator: (numerator / divisor).toString(), denominator: (denominator / divisor).toString() };
}
function weakerFinality(a: MarketFinality, b: MarketFinality): MarketFinality {
  return a === "unknown" || b === "unknown" ? "unknown" :
    a === "finalized" && b === "finalized" ? "finalized" : "provisional";
}

/**
 * Price change over the last hour or day, from exactly two endpoint candles.
 * Only those two buckets are read, so a 24h window at 1m resolution stays
 * within the series' candle limit. Invalid requests and contract-breaking
 * candles throw `MarketDataInputError`; missing evidence never does.
 */
export function marketPriceChange(source: MarketCandleSource, request: MarketPriceChangeRequest): MarketPriceChange {
  if (!source || typeof source.candles !== "function" || !request || typeof request !== "object")
    return fail("invalid market price change request");
  const asset = assetIdentity(request.asset);
  const { window, interval, asOf } = request;
  if (typeof window !== "string" || !Object.hasOwn(MARKET_PRICE_CHANGE_WINDOW_SECONDS, window) ||
      !isMarketInterval(interval)) return fail("invalid market price change window");
  const span = MARKET_PRICE_CHANGE_WINDOW_SECONDS[window], step = MARKET_INTERVAL_SECONDS[interval];
  if (span % step !== 0 || !ordinal(asOf) || asOf % step !== 0 || asOf < span)
    return fail("invalid market price change window");
  const from = asOf - span;
  const first = candleAt(source, interval, from, step);
  // When the window is one candle wide, both endpoints come from that candle.
  const last = from === asOf - step ? first : candleAt(source, interval, asOf - step, step);
  const baseline = readEndpoint(first, step, "open", "no-baseline");
  const current = readEndpoint(last, step, "close", "no-current");
  // Unknown outranks unavailable: a missing endpoint stays missing whatever the other endpoint shows.
  const missing = [baseline.reason, current.reason].find(r => r === "no-baseline" || r === "no-current");
  const reason = missing ?? baseline.reason ?? current.reason ??
    (baseline.endpoint.quoteMint !== current.endpoint.quoteMint ? "denomination-mismatch" : null);
  const status = reason === null ? "observed" : missing !== undefined ? "unknown" : "unavailable";
  const change = reason === null ? exactChange(baseline.endpoint.price!, current.endpoint.price!) : null;
  const a = baseline.endpoint, b = current.endpoint;
  return { asset, window, interval, from, to: asOf, status, reason, change,
    baseline: a, current: b, quoteMint: status === "observed" ? a.quoteMint : null,
    coverage: a.coverage === "partial" && b.coverage === "partial" ? "partial" : "unknown",
    finality: weakerFinality(a.finality, b.finality),
    orderingUncertain: a.orderingUncertain || b.orderingUncertain,
    usd: "unavailable", disclosure: DISPLAY_ONLY };
}
