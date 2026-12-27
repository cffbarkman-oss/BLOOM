import { requireReconCompliance } from "@bark/compliance";
import { isWalletAddress, WalletTrackingInputError } from "./store.js";
import type { TrackingChain } from "./types.js";
import type { PortfolioCandleClose, PortfolioPriceObservation } from "./portfolio.js";

// Matches the observed S70 market interval contract. No trade-price floats,
// quote endpoints, price conversion service or on-chain access is used.
const intervals = { "1s": 1, "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 } as const;
export type PortfolioCandleInterval = keyof typeof intervals;
// The portfolio store's own ceiling: it refuses a price or a close past this.
const MAX_TIME = 253402041599;

export interface PortfolioCandleRequest {
  readonly synthetic: true;
  readonly chain: TrackingChain;
  readonly mint: string;
  readonly decimals: number | "unknown";
  readonly quoteMint: string;
  readonly quoteDecimals: number;
  readonly interval: PortfolioCandleInterval;
  readonly closedAt: number;
}

/** Narrow read port structurally implemented by MarketService.candles, keeping
 * the reporting package independent of marketplace/venue implementations.
 * Returned ratios are raw quote base units per raw token base unit. */
export interface PortfolioCandleSource {
  candles(asset: { readonly chain: string; readonly address: string }, request: {
    readonly interval: PortfolioCandleInterval; readonly commitment: "finalized"; readonly from: number; readonly to: number;
  }): {
    readonly synthetic: true;
    readonly candles: readonly {
      readonly time: number;
      readonly status: string;
      readonly finality: string;
      readonly orderingUncertain: boolean;
      readonly priceStatus: string;
      readonly quoteMint: string | null;
      readonly priceRatios: { readonly close: { readonly numerator: string; readonly denominator: string } | null };
    }[];
    readonly stats: { readonly asset: { readonly chain: string; readonly address: string }; readonly to: number };
  } | null;
}

type SourceCandle = NonNullable<ReturnType<PortfolioCandleSource["candles"]>>["candles"][number];

/** A string only: an array or object that reads as a key is not an interval. */
function supported(value: unknown): value is PortfolioCandleInterval {
  return typeof value === "string" && Object.hasOwn(intervals, value);
}
function seconds(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_TIME;
}
function precision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 255;
}
function positive(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]{0,127}$/.test(value);
}

/** Host-only closed-candle adapter. The host supplies its accepted close
 * watermark and explicitly observed mint/quote precision. The observed price
 * timestamp denotes the closed bucket, not the timestamp of an individual fill.
 * Stage all relevant prices at a close before recording any wallet snapshot.
 * A gap or ambiguous ratio is an explicit unpriced reading, never zero or a
 * previous quote. Absent, malformed or unbound source results read as null:
 * none of them can attest a close. An invalid request or missing source port
 * is refused as bad_request before any read. Source failures still surface. */
export function readPortfolioCandleClose(source: PortfolioCandleSource, request: PortfolioCandleRequest,
  watermark: number): { readonly synthetic: true; readonly indicative: true;
    readonly price: PortfolioPriceObservation; readonly close: PortfolioCandleClose } | null {
  requireReconCompliance("privacy");
  // Each request field is read once, so the checked values are the values used.
  const { synthetic, chain, mint, decimals, quoteMint, quoteDecimals, interval, closedAt } =
    (request ?? {}) as Partial<PortfolioCandleRequest>;
  // The watermark is only a ceiling, so MAX_TIME bounds the close and not it.
  if (synthetic !== true || !supported(interval) ||
      (chain !== "solana-localnet" && chain !== "solana-devnet") ||
      !isWalletAddress(mint) || !isWalletAddress(quoteMint) || mint === quoteMint ||
      (decimals !== "unknown" && !precision(decimals)) || !precision(quoteDecimals) ||
      !Number.isSafeInteger(watermark) || !seconds(closedAt) ||
      closedAt < intervals[interval] || closedAt > watermark || closedAt % intervals[interval] !== 0 ||
      typeof source?.candles !== "function")
    throw new WalletTrackingInputError("bad_request", "Invalid portfolio candle close");
  const from = closedAt - intervals[interval];
  const result = source.candles({ chain, address: mint },
    { interval, commitment: "finalized", from, to: closedAt });
  if (result?.synthetic !== true || result.stats?.asset?.chain !== chain ||
      result.stats.asset.address !== mint || result.stats.to !== closedAt ||
      !Array.isArray(result.candles) || result.candles.length !== 1) return null;
  const candle: SourceCandle | undefined = result.candles[0];
  if (candle?.time !== from) return null;
  if ((candle.status === "observed" && candle.finality !== "finalized") ||
      (candle.status !== "observed" && candle.status !== "no-observations")) return null;
  const close: PortfolioCandleClose = { synthetic: true, chain, mint, quoteMint, quoteDecimals, closedAt,
    source: "market-candles-finalized:" + interval };
  const metadata = { synthetic: true as const, chain: close.chain, mint: close.mint,
    quoteMint: close.quoteMint, quoteDecimals: close.quoteDecimals, source: close.source,
    observedAt: close.closedAt, candleClosed: true as const };
  const ratio = candle.priceRatios?.close;
  const numerator = ratio?.numerator;
  const denominator = ratio?.denominator;
  // Only an explicit false attests the ordering: an absent flag is not certainty.
  const price: PortfolioPriceObservation = decimals !== "unknown" &&
    candle.status === "observed" && candle.orderingUncertain === false &&
    candle.priceStatus === "observed" && candle.quoteMint === quoteMint &&
    positive(numerator) && positive(denominator)
    ? { ...metadata, decimals, numerator: BigInt(numerator) * 10n ** BigInt(decimals),
        denominator: BigInt(denominator) }
    : { ...metadata, decimals, numerator: "unknown", denominator: "unknown" };
  return { synthetic: true, indicative: true, price, close };
}
