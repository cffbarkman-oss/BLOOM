import { requireReconCompliance } from "@bark/compliance";
import { isWalletAddress } from "./store.js";
import type { TrackingChain } from "./types.js";
import type { PortfolioCandleClose, PortfolioPriceObservation } from "./portfolio.js";

// Matches the observed S70 market interval contract. No trade-price floats,
// quote endpoints, price conversion service or on-chain access is used.
const intervals = { "1s": 1, "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 } as const;
export type PortfolioCandleInterval = keyof typeof intervals;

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
 * previous quote. Absent/unbound source results cannot attest a close. */
export function readPortfolioCandleClose(source: PortfolioCandleSource, request: PortfolioCandleRequest,
  watermark: number): { readonly synthetic: true; readonly indicative: true;
    readonly price: PortfolioPriceObservation; readonly close: PortfolioCandleClose } | null {
  requireReconCompliance("privacy");
  const size = intervals[request?.interval];
  if (request?.synthetic !== true || !Object.hasOwn(intervals, request.interval) ||
      (request.chain !== "solana-localnet" && request.chain !== "solana-devnet") ||
      !isWalletAddress(request.mint) || !isWalletAddress(request.quoteMint) || request.mint === request.quoteMint ||
      (request.decimals !== "unknown" && !precision(request.decimals)) || !precision(request.quoteDecimals) ||
      !Number.isSafeInteger(watermark) || !Number.isSafeInteger(request.closedAt) ||
      request.closedAt < size || request.closedAt > watermark || request.closedAt % size !== 0)
    throw new Error("Invalid portfolio candle close");
  const from = request.closedAt - size;
  const result = source.candles({ chain: request.chain, address: request.mint },
    { interval: request.interval, commitment: "finalized", from, to: request.closedAt });
  if (result?.synthetic !== true || result.stats.asset.chain !== request.chain ||
      result.stats.asset.address !== request.mint || result.stats.to !== request.closedAt ||
      result.candles.length !== 1 || result.candles[0]?.time !== from) return null;
  const candle = result.candles[0]!;
  if ((candle.status === "observed" && candle.finality !== "finalized") ||
      (candle.status !== "observed" && candle.status !== "no-observations")) return null;
  const close: PortfolioCandleClose = { synthetic: true, chain: request.chain, mint: request.mint,
    quoteMint: request.quoteMint, quoteDecimals: request.quoteDecimals, closedAt: request.closedAt,
    source: "market-candles-finalized:" + request.interval };
  const metadata = { synthetic: true as const, chain: close.chain, mint: close.mint,
    quoteMint: close.quoteMint, quoteDecimals: close.quoteDecimals, source: close.source,
    observedAt: close.closedAt, candleClosed: true as const };
  const ratio = candle.priceRatios.close;
  const price: PortfolioPriceObservation = request.decimals !== "unknown" &&
    candle.status === "observed" && candle.finality === "finalized" && !candle.orderingUncertain &&
    candle.priceStatus === "observed" && candle.quoteMint === request.quoteMint &&
    positive(ratio?.numerator) && positive(ratio?.denominator)
    ? { ...metadata, decimals: request.decimals, numerator: BigInt(ratio.numerator) * 10n ** BigInt(request.decimals),
        denominator: BigInt(ratio.denominator) }
    : { ...metadata, decimals: request.decimals, numerator: "unknown", denominator: "unknown" };
  return { synthetic: true, indicative: true, price, close };
}
