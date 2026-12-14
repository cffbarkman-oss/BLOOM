import { BPS_DENOMINATOR, denominationKey, NATIVE_SOL_MINT, type Denomination } from "@bark/solana";

/**
 * Liquidity depth of a constant-product pool, from one reserve observation: the price impact of
 * standard trade sizes and, per price-move limit, the largest buy and sell that stay within it.
 *
 * Exact bigint arithmetic over raw base units, no floating point. Each figure is reproducible from
 * the reserves in the report's evidence. Pure and offline: the caller decodes the pool and reads its
 * reserves; this module never fetches anything.
 *
 * Only a constant-product curve (x * y = k on the pricing reserves) is priced. Concentrated-liquidity,
 * bin, stable-swap and other curves return "unavailable", and a curve the caller could not identify
 * returns "unknown": approximating them as constant product would report depth they do not have.
 *
 * Trade sizes are quote amounts on both sides:
 *   - a buy of size S spends exactly S quote; the base it receives floors, as a pool pays out:
 *     floor(Xb * S / (Xq + S));
 *   - a sell of size S receives exactly S quote; the base it must put in rounds up:
 *     ceil(Xb * S / (Xq - S)).
 * Xq and Xb are the pricing reserves: real balance plus virtual depth (PumpSwap's virtual quote, a
 * pump.fun-style curve's virtual reserves). Only the real balance can be paid out.
 *
 * Two impact measures, both rounded up so that neither is ever understated:
 *   - priceImpactBps: how far the trade moves the pool's spot price (Xq / Xb). This is the meaning of
 *     priceImpact in @bark/pumpswap and @bark/pumpfun, and the measure the depth limits use.
 *   - averagePriceGapBps: how much worse the trade's average price is than the spot price before it.
 *     It includes the output rounding, so a dust buy that receives one unit instead of 1.9 shows it.
 *
 * Fees are not applied: the amounts are the curve's, before any venue fee (venueFee "not-applied"), so
 * a caller must not read them as what a trader receives. Bark adds no fee (barkFeeBps is always 0,
 * zero-fee policy).
 *
 * A sell is modelled as the exact-out trade that pays exactly S. A venue that only sells exact-in pays
 * floor(Xq * in / (Xb + in)) for the same input: at least S, and less than S plus the spot value of one
 * base unit (Xq / Xb), because the input was rounded up by less than one unit. Its price falls by that
 * difference more than reported here.
 */

/** Curve kinds a caller can report. Only "constant-product" is priced. */
export const POOL_CURVE_KINDS = [
  "constant-product",
  "concentrated-liquidity",
  "bin-liquidity",
  "stable-swap",
  "other",
  "unknown",
] as const;

export type PoolCurveKind = typeof POOL_CURVE_KINDS[number];

/** 0.1, 0.5, 1, 5, 10 and 50 SOL in lamports: the default sizes for a native SOL quote. */
export const STANDARD_SOL_SIZES: readonly bigint[] = [
  100_000_000n, 500_000_000n, 1_000_000_000n, 5_000_000_000n, 10_000_000_000n, 50_000_000_000n,
];

/** Default spot-price move limits: 1%, 2%, 5% and 10%. */
export const DEFAULT_DEPTH_LIMITS_BPS: readonly bigint[] = [100n, 200n, 500n, 1_000n];

export interface ConstantProductReserves {
  /** Real balances the pool can pay out, in raw base units. Never negative. */
  base: bigint;
  quote: bigint;
  /**
   * Virtual depth the curve adds to each real balance when it prices. Signed: PumpSwap's virtual quote
   * can be negative. 0n only for a pool that genuinely has none.
   */
  virtualBase: bigint;
  virtualQuote: bigint;
}

export interface PoolReserveObservation {
  /** Pool account address or venue pool id. */
  pool: string;
  /** Provenance of the observation, for example the venue decoder that read it. */
  source: string;
  /** The pool's pricing model, as decoded from its venue program. */
  curve: PoolCurveKind;
  /** The asset being priced. */
  base: Denomination;
  /** The asset sizes and prices are measured in. */
  quote: Denomination;
  /** null when the reserves could not be read: depth is then unavailable, never zero. */
  reserves: ConstantProductReserves | null;
  /** Unix seconds of the reserve read; null when not established. */
  observedAt: number | null;
  slot: number | null;
}

export interface LiquidityDepthOptions {
  /**
   * Trade sizes in raw quote units, strictly increasing. Default: STANDARD_SOL_SIZES for a native SOL
   * quote; no default for any other quote, whose size table is then unavailable.
   */
  sizes?: readonly bigint[];
  /** Spot-price move limits in bps, strictly increasing, each within [1, 9999]. */
  limitsBps?: readonly bigint[];
}

export type LiquidityDepthUnavailableReason =
  /** The caller reported a curve other than constant product. */
  | "curve-not-constant-product"
  /** No reserve observation was supplied. */
  | "reserves-unavailable";

export type LiquidityDepthUnknownReason =
  /** The caller could not identify the pool's curve. */
  | "curve-unknown"
  /** The base or quote asset identity or precision is not established. */
  | "denomination-unknown"
  /** Base and quote are the same mint: such a pool has no price. */
  | "self-paired"
  /** A pricing reserve (real plus virtual) is zero or negative. */
  | "no-priceable-depth";

export interface LiquidityDepthEvidence {
  pool: string;
  source: string;
  curve: PoolCurveKind;
  observedAt: number | null;
  slot: number | null;
  /** A copy of the reserves the figures were computed from; null when none were supplied. */
  reserves: ConstantProductReserves | null;
  method: "constant-product-exact";
}

export type TradeImpact =
  | {
    fill: "filled";
    /** Raw quote units: spent by a buy, received by a sell. */
    quote: bigint;
    /** Raw base units: received by a buy (floored), put in by a sell (rounded up). */
    base: bigint;
    /** Spot-price move, rounded up: a rise for a buy, a fall for a sell. */
    priceImpactBps: bigint;
    /** Average price against the spot price before the trade, rounded up. Always at least 1. */
    averagePriceGapBps: bigint;
  }
  /** Buy only: the curve pays nothing for this size. */
  | { fill: "zero-output" }
  /** The trade needs more than the pool's real balance can pay. */
  | { fill: "exceeds-reserve" };

export interface SizeImpact {
  /** Raw quote units. */
  size: bigint;
  buy: TradeImpact;
  sell: TradeImpact;
}

export type SizeImpacts =
  | { status: "observed"; basis: "standard-sol" | "caller"; bySize: SizeImpact[] }
  | { status: "unavailable"; reason: "no-standard-sizes-for-quote" };

export interface DepthLevel {
  limitBps: bigint;
  /** Largest quote a filled buy can spend with the spot price rising at most limitBps; 0n when none can. */
  buyQuote: bigint;
  /** Base that buy receives. */
  buyBase: bigint;
  /** Largest quote a sell can receive with the spot price falling at most limitBps; 0n when none can. */
  sellQuote: bigint;
  /** Base that sell puts in. */
  sellBase: bigint;
}

interface ReportCommon {
  evidence: LiquidityDepthEvidence;
  base: Denomination;
  quote: Denomination;
}

export type LiquidityDepthReport =
  | (ReportCommon & {
    status: "observed";
    /** Spot price as an exact ratio: `quote` quote units per `base` base units (the pricing reserves). */
    spotPrice: { quote: bigint; base: bigint };
    sizes: SizeImpacts;
    depth: DepthLevel[];
    barkFeeBps: 0;
    venueFee: "not-applied";
  })
  | (ReportCommon & { status: "unavailable"; reason: LiquidityDepthUnavailableReason })
  | (ReportCommon & { status: "unknown"; reason: LiquidityDepthUnknownReason });

function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator;
  return numerator % denominator === 0n ? quotient : quotient + 1n;
}

function requireText(name: string, value: unknown): void {
  if (typeof value !== "string" || value.trim() === "" || value.trim() !== value) {
    throw new TypeError(name + " must be a nonempty trimmed string");
  }
}

function requireOrdinal(name: string, value: unknown): void {
  if (value !== null && (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)) {
    throw new RangeError(name + " must be null or a nonnegative safe integer");
  }
}

function requireIncreasing(name: string, values: readonly bigint[], min: bigint, max: bigint | null): void {
  if (!Array.isArray(values) || values.length === 0) throw new RangeError(name + " must be a nonempty array");
  let previous: bigint | null = null;
  for (const value of values) {
    if (typeof value !== "bigint" || value < min || (max !== null && value > max)) {
      throw new RangeError(name + " must hold bigints within [" + min + ", " + (max ?? "inf") + "]");
    }
    if (previous !== null && value <= previous) throw new RangeError(name + " must be strictly increasing");
    previous = value;
  }
}

function requireDenomination(name: string, value: Denomination): void {
  if (typeof value !== "object" || value === null) throw new TypeError(name + " must be a denomination object");
}

function requireReserves(reserves: ConstantProductReserves | null): void {
  if (reserves === null) return;
  if (typeof reserves !== "object") throw new TypeError("reserves must be an object or null");
  if (typeof reserves.base !== "bigint" || reserves.base < 0n || typeof reserves.quote !== "bigint" || reserves.quote < 0n) {
    throw new RangeError("real reserves must be nonnegative bigint units");
  }
  if (typeof reserves.virtualBase !== "bigint" || typeof reserves.virtualQuote !== "bigint") {
    throw new TypeError("virtual reserves must be bigint units (0n when the pool has none)");
  }
}

/** The pricing and payable reserves one quote runs against. */
interface Curve {
  /** Pricing reserves, both positive. */
  xb: bigint;
  xq: bigint;
  /** Real balances: the most the pool can pay. */
  payBase: bigint;
  payQuote: bigint;
}

function buyOutput(curve: Curve, quoteIn: bigint): bigint {
  return curve.xb * quoteIn / (curve.xq + quoteIn);
}

/** True when a buy of quoteIn does not need more base than the pool holds and moves the price at most limitBps. */
function buyWithin(curve: Curve, quoteIn: bigint, limitBps: bigint): boolean {
  const out = buyOutput(curve, quoteIn);
  return out <= curve.payBase
    && BPS_DENOMINATOR * (curve.xq + quoteIn) * curve.xb <= (BPS_DENOMINATOR + limitBps) * (curve.xb - out) * curve.xq;
}

function buyImpact(curve: Curve, quoteIn: bigint): TradeImpact {
  const out = buyOutput(curve, quoteIn);
  if (out === 0n) return { fill: "zero-output" };
  if (out > curve.payBase) return { fill: "exceeds-reserve" };
  // Spot before xq/xb, after (xq + in)/(xb - out); out < xb, so the new base reserve is positive.
  const after = (curve.xb - out) * curve.xq;
  const priceImpactBps = ceilDiv(BPS_DENOMINATOR * ((curve.xq + quoteIn) * curve.xb - after), after);
  // Average price paid in/out against xq/xb: in * xb > out * xq because out floors in * xb / (xq + in).
  const paid = out * curve.xq;
  const averagePriceGapBps = ceilDiv(BPS_DENOMINATOR * (quoteIn * curve.xb - paid), paid);
  return { fill: "filled", quote: quoteIn, base: out, priceImpactBps, averagePriceGapBps };
}

/** Smallest base input the curve accepts for exactly quoteOut; quoteOut must be below xq. */
function sellInput(curve: Curve, quoteOut: bigint): bigint {
  return ceilDiv(curve.xb * quoteOut, curve.xq - quoteOut);
}

function sellPayable(curve: Curve, quoteOut: bigint): boolean {
  return quoteOut <= curve.payQuote && quoteOut < curve.xq;
}

/** True when a sell paying quoteOut is payable and moves the price down at most limitBps. */
function sellWithin(curve: Curve, quoteOut: bigint, limitBps: bigint): boolean {
  if (!sellPayable(curve, quoteOut)) return false;
  const input = sellInput(curve, quoteOut);
  return (BPS_DENOMINATOR - limitBps) * (curve.xb + input) * curve.xq <= BPS_DENOMINATOR * (curve.xq - quoteOut) * curve.xb;
}

function sellImpact(curve: Curve, quoteOut: bigint): TradeImpact {
  if (!sellPayable(curve, quoteOut)) return { fill: "exceeds-reserve" };
  const input = sellInput(curve, quoteOut);
  // Spot before xq/xb, after (xq - out)/(xb + in).
  const before = (curve.xb + input) * curve.xq;
  const priceImpactBps = ceilDiv(BPS_DENOMINATOR * (before - (curve.xq - quoteOut) * curve.xb), before);
  // Average price out/in against xq/xb: in * xq > out * xb because in rounds up xb * out / (xq - out).
  const received = input * curve.xq;
  const averagePriceGapBps = ceilDiv(BPS_DENOMINATOR * (received - quoteOut * curve.xb), received);
  return { fill: "filled", quote: quoteOut, base: input, priceImpactBps, averagePriceGapBps };
}

/**
 * Largest amount in [0, max] for which `within` holds, given that it holds at 0 and, once false,
 * stays false for every larger amount.
 */
function largestWithin(max: bigint, within: (amount: bigint) => boolean): bigint {
  let low = 0n;
  let high = max;
  while (low < high) {
    const middle = (low + high + 1n) / 2n;
    if (within(middle)) low = middle;
    else high = middle - 1n;
  }
  return low;
}

/**
 * Both searches are exact. The buy's spot price after the trade, (xq + in)/(xb - out), rises strictly
 * with the input because out never falls; the sell's, (xq - out)/(xb + in), falls strictly with the
 * output because in never falls. Payability is lost once and never regained. So each condition holds
 * on a prefix of amounts. And each move is at least amount / xq (the base side only adds to it), so no
 * amount above limit * xq / 10,000 can stay within the limit: that bounds the search.
 */
function depthLevel(curve: Curve, limitBps: bigint): DepthLevel {
  const bound = limitBps * curve.xq / BPS_DENOMINATOR;
  const buyMax = largestWithin(bound, amount => buyWithin(curve, amount, limitBps));
  // A buy whose output floors to zero is not a fill, whatever its price move.
  const buyBase = buyOutput(curve, buyMax);
  const buyQuote = buyBase === 0n ? 0n : buyMax;
  const sellQuote = largestWithin(bound, amount => sellWithin(curve, amount, limitBps));
  return { limitBps, buyQuote, buyBase, sellQuote, sellBase: sellInput(curve, sellQuote) };
}

/**
 * Price impact at standard sizes and depth per price-move limit for one constant-product pool.
 *
 * Malformed input (a wrong type, negative real reserves, an invalid size or limit list) throws.
 * Well-formed evidence that cannot be priced returns "unavailable" or "unknown" with the first reason
 * that applies, in this order: curve kind, missing reserves, denomination, self-pairing, pricing
 * reserves. No figure is then reported, so a missing measurement can never read as a deep pool.
 */
export function analyseLiquidityDepth(
  observation: PoolReserveObservation,
  options: LiquidityDepthOptions = {},
): LiquidityDepthReport {
  requireText("pool", observation.pool);
  requireText("source", observation.source);
  if (!(POOL_CURVE_KINDS as readonly unknown[]).includes(observation.curve)) throw new TypeError("invalid curve kind");
  requireOrdinal("observedAt", observation.observedAt);
  requireOrdinal("slot", observation.slot);
  requireDenomination("base", observation.base);
  requireDenomination("quote", observation.quote);
  requireReserves(observation.reserves);
  if (options.sizes !== undefined) requireIncreasing("sizes", options.sizes, 1n, null);
  const limits = options.limitsBps ?? DEFAULT_DEPTH_LIMITS_BPS;
  requireIncreasing("limitsBps", limits, 1n, BPS_DENOMINATOR - 1n);

  const reserves = observation.reserves === null ? null : {
    base: observation.reserves.base,
    quote: observation.reserves.quote,
    virtualBase: observation.reserves.virtualBase,
    virtualQuote: observation.reserves.virtualQuote,
  };
  const common: ReportCommon = {
    evidence: {
      pool: observation.pool,
      source: observation.source,
      curve: observation.curve,
      observedAt: observation.observedAt,
      slot: observation.slot,
      reserves,
      method: "constant-product-exact",
    },
    base: { mint: observation.base.mint, decimals: observation.base.decimals },
    quote: { mint: observation.quote.mint, decimals: observation.quote.decimals },
  };

  if (observation.curve === "unknown") return { ...common, status: "unknown", reason: "curve-unknown" };
  if (observation.curve !== "constant-product") return { ...common, status: "unavailable", reason: "curve-not-constant-product" };
  if (reserves === null) return { ...common, status: "unavailable", reason: "reserves-unavailable" };
  if (denominationKey(common.base) === null || denominationKey(common.quote) === null) {
    return { ...common, status: "unknown", reason: "denomination-unknown" };
  }
  if (common.base.mint === common.quote.mint) return { ...common, status: "unknown", reason: "self-paired" };
  const curve: Curve = {
    xb: reserves.base + reserves.virtualBase,
    xq: reserves.quote + reserves.virtualQuote,
    payBase: reserves.base,
    payQuote: reserves.quote,
  };
  if (curve.xb <= 0n || curve.xq <= 0n) return { ...common, status: "unknown", reason: "no-priceable-depth" };

  const solQuote = common.quote.mint === NATIVE_SOL_MINT && common.quote.decimals === 9;
  const sizeList = options.sizes ?? (solQuote ? STANDARD_SOL_SIZES : null);
  const sizes: SizeImpacts = sizeList === null
    ? { status: "unavailable", reason: "no-standard-sizes-for-quote" }
    : {
      status: "observed",
      basis: options.sizes === undefined ? "standard-sol" : "caller",
      bySize: sizeList.map(size => ({ size, buy: buyImpact(curve, size), sell: sellImpact(curve, size) })),
    };

  return {
    ...common,
    status: "observed",
    spotPrice: { quote: curve.xq, base: curve.xb },
    sizes,
    depth: limits.map(limit => depthLevel(curve, limit)),
    barkFeeBps: 0,
    venueFee: "not-applied",
  };
}
