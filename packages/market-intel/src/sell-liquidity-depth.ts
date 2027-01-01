import { BPS_DENOMINATOR, quoteDenomination, UNKNOWN_QUOTE_MINT } from "@bark/solana";
import {
  analyseLiquidityDepth,
  type LiquidityDepthEvidence,
  type LiquidityDepthUnavailableReason,
  type LiquidityDepthUnknownReason,
  type PoolReserveObservation,
  type TradeImpact,
} from "./liquidity-depth.js";

/**
 * Whether one pool has observed depth for one marketplace sell.
 *
 * `analyseLiquidityDepth` decides if the pool can be priced at all. Its "unknown" and "unavailable" pass
 * through with their reason. Only a priced pool with a reading of known, allowed age gets an answer:
 *   - "observed": the pool can pay for the whole sell, within the caller's price-move limit;
 *   - "not-covered": it cannot, as measured.
 * No other status carries an amount or an impact, so none of them reads as enough or too little.
 *
 * The size is an exact amount of the token, in raw base units, as on a marketplace sell ticket. Sizes
 * in liquidity-depth.ts are quote amounts instead. This sell is the exact-in trade described there. It
 * pays floor(Xq * in / (Xb + in)), from the real balance only. Both impact measures keep their meaning
 * and round up.
 *
 * A limit is required because a pool without virtual quote can pay for any size, at a collapsing price.
 * Fees are not applied, as in liquidity-depth.ts. So `sell.quote` is not what the seller receives.
 *
 * Pure and offline. An answer holds for `asOf` only: ask again with a new clock reading to show it later.
 */

/** One marketplace sell. A sell ticket request has these fields too. */
export interface MarketplaceSellSize {
  /** The token being sold. */
  tokenMint: string;
  /** The asset the seller is paid in. */
  quoteMint: string;
  /** The whole sell, in raw base units of the token. */
  amount: bigint;
}

/** Host policy. There are no defaults. */
export interface SellDepthPolicy {
  /** The largest spot-price fall that still counts as depth. In bps, from 1 to 9,999. */
  limitBps: bigint;
  /** The host's clock, in Unix seconds. */
  asOf: number;
  /** An older reading is stale. An age equal to this limit still passes. */
  maxAgeSeconds: number;
}

export type SellNotCoveredReason =
  /** The sell is too small to pay out one quote unit. */
  | "zero-output"
  /** The pool's real balance cannot pay for the whole sell. */
  | "exceeds-reserve"
  /** The spot price falls by more than the limit. */
  | "exceeds-price-limit";

interface SellDepthCommon extends MarketplaceSellSize {
  limitBps: bigint;
  asOf: number;
}

export type SellLiquidityDepth = SellDepthCommon & (
  | {
    status: "observed";
    evidence: LiquidityDepthEvidence;
    ageSeconds: number;
    /** `base` is the whole amount sold. `quote` is what the curve pays for it. */
    sell: Extract<TradeImpact, { fill: "filled" }>;
    barkFeeBps: 0;
    venueFee: "not-applied";
  }
  | { status: "not-covered"; reason: SellNotCoveredReason; evidence: LiquidityDepthEvidence; ageSeconds: number }
  /** The reading is too old to say anything about now. */
  | { status: "stale"; evidence: LiquidityDepthEvidence; ageSeconds: number }
  | { status: "unavailable"; reason: LiquidityDepthUnavailableReason; evidence: LiquidityDepthEvidence }
  /** "age-unknown": the reading has no time, or a time after `asOf`. */
  | { status: "unknown"; reason: LiquidityDepthUnknownReason | "age-unknown"; evidence: LiquidityDepthEvidence }
  /** No depth was supplied for this token and payment asset. */
  | { status: "unknown"; reason: "no-matching-depth"; evidence: null }
);

function requireMint(name: string, value: unknown): void {
  if (quoteDenomination(value).mint === UNKNOWN_QUOTE_MINT) throw new TypeError(name + " must be an established mint");
}

function requireSeconds(name: string, value: unknown): void {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(name + " must be a nonnegative safe integer");
  }
}

/** Reads each caller field once, so what is checked is also what is priced and reported. */
function copyObservation(depth: PoolReserveObservation): PoolReserveObservation {
  const { pool, source, curve, base, quote, reserves, observedAt, slot } = depth;
  return {
    pool,
    source,
    curve,
    base: { mint: base.mint, decimals: base.decimals },
    quote: { mint: quote.mint, decimals: quote.decimals },
    reserves: reserves === null ? null : {
      base: reserves.base,
      quote: reserves.quote,
      virtualBase: reserves.virtualBase,
      virtualQuote: reserves.virtualQuote,
    },
    observedAt,
    slot,
  };
}

/** `part / whole` in bps, rounded up. Both are positive. */
function bpsUp(part: bigint, whole: bigint): bigint {
  return (BPS_DENOMINATOR * part + whole - 1n) / whole;
}

/**
 * Depth of one pool for one sell. Pass null when there is no reading. The observation's base is the asset
 * it prices, so a reading whose base is not the token, or whose quote is not the payment asset, is
 * ignored: the result equals the one for null.
 *
 * Malformed input throws. The first check that fails decides: matching pair, priceable pool, age, then
 * coverage.
 */
export function sellLiquidityDepth(
  size: MarketplaceSellSize,
  depth: PoolReserveObservation | null,
  policy: SellDepthPolicy,
): SellLiquidityDepth {
  const { tokenMint, quoteMint, amount } = size;
  const { limitBps, asOf, maxAgeSeconds } = policy;
  requireMint("tokenMint", tokenMint);
  requireMint("quoteMint", quoteMint);
  if (typeof amount !== "bigint" || amount < 1n) throw new RangeError("amount must be a positive bigint");
  if (typeof limitBps !== "bigint" || limitBps < 1n || limitBps >= BPS_DENOMINATOR) {
    throw new RangeError("limitBps must be a bigint within [1, 9999]");
  }
  requireSeconds("asOf", asOf);
  requireSeconds("maxAgeSeconds", maxAgeSeconds);

  const common: SellDepthCommon = { tokenMint, quoteMint, amount, limitBps, asOf };
  const observation = depth === null ? null : copyObservation(depth);
  if (observation === null || observation.base.mint !== tokenMint || observation.quote.mint !== quoteMint) {
    return { ...common, status: "unknown", reason: "no-matching-depth", evidence: null };
  }

  const report = analyseLiquidityDepth(observation, { limitsBps: [limitBps] });
  const { evidence } = report;
  if (report.status === "unknown") return { ...common, status: "unknown", reason: report.reason, evidence };
  if (report.status === "unavailable") return { ...common, status: "unavailable", reason: report.reason, evidence };
  if (evidence.reserves === null) throw new Error("a priced pool must carry its reserves");

  const { observedAt } = evidence;
  if (observedAt === null || observedAt > asOf) return { ...common, status: "unknown", reason: "age-unknown", evidence };
  const ageSeconds = asOf - observedAt;
  if (ageSeconds > maxAgeSeconds) return { ...common, status: "stale", evidence, ageSeconds };

  const { base: xb, quote: xq } = report.spotPrice;
  const paid = xq * amount / (xb + amount);
  const notCovered = (reason: SellNotCoveredReason): SellLiquidityDepth =>
    ({ ...common, status: "not-covered", reason, evidence, ageSeconds });
  if (paid === 0n) return notCovered("zero-output");
  if (paid > evidence.reserves.quote) return notCovered("exceeds-reserve");
  // Spot before xq/xb, after (xq - paid)/(xb + amount). The bps round up, so they pass an integer limit only if the exact fall does.
  const before = xq * (xb + amount);
  const priceImpactBps = bpsUp(before - (xq - paid) * xb, before);
  if (priceImpactBps > limitBps) return notCovered("exceeds-price-limit");
  // Average price paid/amount against xq/xb.
  const atSpot = amount * xq;
  const averagePriceGapBps = bpsUp(atSpot - paid * xb, atSpot);
  return {
    ...common,
    status: "observed",
    evidence,
    ageSeconds,
    sell: { fill: "filled", quote: paid, base: amount, priceImpactBps, averagePriceGapBps },
    barkFeeBps: 0,
    venueFee: "not-applied",
  };
}
