import type { RaydiumLaunchPool } from "./raydium-launchlab.js";

/**
 * Raydium LaunchLab bonding-curve quotes: buy exact-in, sell exact-in and the distance to the end of the curve,
 * from a decoded pool. Read-only: no network, no transaction, no signing.
 *
 * Where the math comes from. The LaunchLab program source is not public and the Raydium SDK is GPL-3.0, so
 * neither is used or copied here. This is an independent bigint implementation of the documented virtual-reserve
 * constant product (Raydium docs, LaunchLab bonding-curve and instructions pages, kept under
 * phase-a/launchpad/research/public-docs/) and of the PoolState, GlobalConfig and PlatformConfig field meanings in
 * the published IDL. The rounding was pinned by replaying the three finalized devnet trades recorded in
 * packages/frontier-solana/test/fixtures/recorded/devnet/launchlab-account-bytes.recorded.json (devnet program
 * DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6: two buy_exact_in, one sell_exact_in). Every amount, fee and
 * reserve of their TradeEvents comes out exactly. That is evidence for those paths on that devnet deployment, not
 * a qualification of the mainnet program.
 *
 * Constant product (curve_type 0), every rounding step in the pool's favour:
 *   - reserves: base = virtual_base - real_base and quote = virtual_quote + real_quote, where real_base is the base
 *     the curve has sold and real_quote the quote it has taken in after fees;
 *   - the venue fee on an amount rounds up: ceil(amount x totalRate / 1e6), totalRate = protocol + platform +
 *     creator. The platform gets floor(fee x platformRate / totalRate), the creator likewise, and the protocol
 *     keeps the remainder (the recorded sell pins this split);
 *   - buy exact-in: the fee comes off the input, then base out = floor(net x baseReserve / (quoteReserve + net));
 *   - sell exact-in: gross = floor(baseIn x quoteReserve / (baseReserve + baseIn)), then the fee comes off gross;
 *   - a buy never takes more than total_base_sell - real_base. A larger buy takes exactly that remainder and is
 *     charged ceil(quoteReserve x remaining / (baseReserve - remaining)) grossed up to ceil(net x 1e6 /
 *     (1e6 - totalRate)), less than the amount offered. The docs describe this partial fill; no recorded capped buy
 *     has been replayed, so the rounding of the cap is unqualified.
 *
 * Fixed-price (1) and linear-price (2) curves exist in the program but are refused: no recorded trade or public
 * source pins their rounding. Any other curve_type is refused as unknown.
 *
 * Fees: the GlobalConfig trade fee (Raydium's protocol fee) and the PlatformConfig platform and creator fees. They
 * live in those accounts, not in the pool, so the caller supplies them. Missing rates refuse the quote; they are
 * never priced at 0. Bark passes share_fee_rate 0, so there is no referral share and barkFeeBps is always 0
 * (zero-fee policy).
 *
 * Not covered, so a caller must not read them as zero or as checked:
 *   - Token-2022 transfer fees on either mint (token2022TransferFee: "not-applied"). Amounts are vault amounts.
 *   - Whether the rates come from the pool's own global_config and platform_config: raydium-launchlab.ts does not
 *     decode those two addresses, nor total_base_sell, which the caller adds to the decoded pool.
 *   - Migration. A sold-out curve is reported as complete; moving it to a CPMM pool is the program's and the
 *     migration wallet's decision (see launch-graduation.ts).
 *   - Slippage bounds. This module builds no instruction.
 */

/** LaunchLab fee rates are in millionths ("hundredths of a bip" in the IDL). */
export const LAUNCHLAB_FEE_RATE_DENOMINATOR = 1_000_000n;
/** GlobalConfig.curve_type 0: the only curve this module quotes. */
export const LAUNCHLAB_CURVE_CONSTANT_PRODUCT = 0;

const CURVE_FIXED_PRICE = 1;
const CURVE_LINEAR_PRICE = 2;
const U64_MAX = 0xffff_ffff_ffff_ffffn;
const D = LAUNCHLAB_FEE_RATE_DENOMINATOR;

/** PoolState.status: 0 funding (the curve trades), 1 funding ended and waiting for migration, 2 migrated. */
const STATUS_FUNDING = 0;
const STATUS_MIGRATE = 1;
const STATUS_MIGRATED = 2;

/** The venue's fee rates for one pool, in millionths. */
export interface LaunchLabFeeRates {
  /** GlobalConfig.trade_fee_rate: Raydium's protocol fee. */
  protocolFeeRate: bigint;
  /** PlatformConfig.fee_rate: the launch platform's fee. */
  platformFeeRate: bigint;
  /** PlatformConfig.creator_fee_rate: the token creator's fee. */
  creatorFeeRate: bigint;
}

/**
 * The decoded pool plus total_base_sell (PoolState u64 at offset 29, "total sell amount of the base token"),
 * which decodeRaydiumLaunchPool does not expose yet.
 */
export type LaunchLabCurvePool = Pick<
  RaydiumLaunchPool,
  "status" | "virtualBase" | "virtualQuote" | "realBase" | "realQuote" | "totalQuoteFundRaising"
> & { totalBaseSell: bigint };

export interface LaunchLabCurveRequest {
  pool: LaunchLabCurvePool;
  /** GlobalConfig.curve_type of the pool's global config. */
  curveType: number;
  /** null when the config accounts could not be read: the quote is then refused, never priced at 0. */
  feeRates: LaunchLabFeeRates | null;
}

export interface LaunchLabTradeRequest extends LaunchLabCurveRequest {
  /** Buy: the quote the trader offers. Sell: the base the trader sells. In token base units. */
  amountIn: bigint;
}

export type LaunchLabQuoteErrorCode =
  /** curve_type is none of the program's three curves. */
  | "unknown-curve-type"
  /** Fixed-price (1) or linear-price (2): known to the program, but no evidence pins their rounding here. */
  | "unsupported-curve-type"
  /** No fee rates, a rate that is not a u64 bigint, or rates that add up to 1,000,000 or more. */
  | "unknown-fee-config"
  /** PoolState.status is not 0, 1 or 2. */
  | "unknown-pool-status"
  /** Status 1 or 2: the curve takes no more trades. */
  | "curve-closed"
  /** A pool field that is not a u64 bigint, or reserves no initialized constant-product pool holds. */
  | "invalid-pool"
  /** amountIn is not a bigint, is negative or is above u64. */
  | "invalid-amount"
  | "zero-amount"
  /** The trader would receive nothing. */
  | "zero-output"
  /** Buy only: real_base has reached total_base_sell, the curve has no base left to sell. */
  | "curve-sold-out"
  /** Sell only: more base than the curve has sold (real_base). */
  | "exceeds-sold-base"
  /** Sell only: the gross proceeds would be more than real_quote. */
  | "exceeds-real-quote";

export interface LaunchLabQuoteError {
  code: LaunchLabQuoteErrorCode;
  message: string;
}

/** The venue fees of one trade, in the quote token. */
export interface LaunchLabFeeSplit {
  total: bigint;
  /** Takes the rounding remainder of the split. */
  protocol: bigint;
  platform: bigint;
  creator: bigint;
}

export interface LaunchLabQuote {
  kind: "buy-exact-in" | "sell-exact-in";
  /** The amount the request offered: quote for a buy, base for a sell. */
  requestedAmountIn: bigint;
  /** What leaves the trader. Equal to requestedAmountIn, except for a capped buy, which is charged less. */
  amountIn: bigint;
  /** What the trader receives: base for a buy, quote after venue fees for a sell. */
  amountOut: bigint;
  /** Quote on the curve side: a buy's input after fees (real_quote grows by it), a sell's proceeds before fees. */
  curveQuote: bigint;
  fees: LaunchLabFeeSplit;
  /** Buy only: true when the buy reached total_base_sell and took only the base that was left. */
  capped: boolean;
  realBaseAfter: bigint;
  realQuoteAfter: bigint;
  /** total_base_sell - realBaseAfter: 0 means this trade sold the curve out. */
  baseRemainingAfter: bigint;
  barkFeeBps: 0;
  token2022TransferFee: "not-applied";
}

export type LaunchLabQuoteResult = { ok: true; quote: LaunchLabQuote } | { ok: false; error: LaunchLabQuoteError };

export interface LaunchLabGraduationDistance {
  /** The decoded total_quote_fund_raising. */
  targetQuote: bigint;
  /** targetQuote - real_quote, never below 0: the same distance launchProgress measures. */
  quoteToTarget: bigint;
  /** total_base_sell - real_base: the base the curve still sells before it closes. */
  baseRemaining: bigint;
  /**
   * Quote the curve must still take in, after fees, to sell baseRemaining (exact-out, rounded up). It can differ
   * from quoteToTarget by the rounding earlier trades left in the pool.
   */
  curveQuoteToComplete: bigint;
  /** What one buy would be charged, venue fees included, to take all of baseRemaining. 0 once complete. */
  amountInToComplete: bigint;
  feesToComplete: LaunchLabFeeSplit;
  /** True when no base is left to sell or the pool has left funding. Migration is still the program's decision. */
  curveComplete: boolean;
  barkFeeBps: 0;
}

export type LaunchLabGraduationResult =
  | { ok: true; distance: LaunchLabGraduationDistance }
  | { ok: false; error: LaunchLabQuoteError };

interface PricedCurve {
  baseReserve: bigint;
  quoteReserve: bigint;
  /** total_base_sell - real_base. */
  remaining: bigint;
  /** protocol + platform + creator, below 1e6. */
  rate: bigint;
  rates: LaunchLabFeeRates;
}

type Prepared = { ok: true; curve: PricedCurve } | { ok: false; error: LaunchLabQuoteError };

function refuse(code: LaunchLabQuoteErrorCode, message: string): { ok: false; error: LaunchLabQuoteError } {
  return { ok: false, error: { code, message } };
}

function isU64(value: unknown): value is bigint {
  return typeof value === "bigint" && value >= 0n && value <= U64_MAX;
}

function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

/** The smallest amount that leaves `net` after a fee at `rate`. */
function grossUp(net: bigint, rate: bigint): bigint {
  return rate === 0n ? net : ceilDiv(net * D, D - rate);
}

function splitFee(total: bigint, curve: PricedCurve): LaunchLabFeeSplit {
  if (curve.rate === 0n) return { total, protocol: total, platform: 0n, creator: 0n };
  const platform = (total * curve.rates.platformFeeRate) / curve.rate;
  const creator = (total * curve.rates.creatorFeeRate) / curve.rate;
  return { total, protocol: total - platform - creator, platform, creator };
}

function prepare(request: LaunchLabCurveRequest, trading: boolean): Prepared {
  const { pool, curveType, feeRates } = request;
  if (curveType === CURVE_FIXED_PRICE || curveType === CURVE_LINEAR_PRICE) {
    return refuse("unsupported-curve-type", "curve_type " + String(curveType) + " is not quoted: only 0 (constant product) is");
  }
  if (curveType !== LAUNCHLAB_CURVE_CONSTANT_PRODUCT) {
    return refuse("unknown-curve-type", "curve_type " + String(curveType) + " is not a LaunchLab curve");
  }

  if (feeRates === null || typeof feeRates !== "object") return refuse("unknown-fee-config", "no fee rates were supplied");
  const rates: [string, unknown][] = [
    ["protocolFeeRate", feeRates.protocolFeeRate],
    ["platformFeeRate", feeRates.platformFeeRate],
    ["creatorFeeRate", feeRates.creatorFeeRate],
  ];
  for (const [name, rate] of rates) {
    if (!isU64(rate)) return refuse("unknown-fee-config", name + " must be a u64 bigint");
  }
  const rate = feeRates.protocolFeeRate + feeRates.platformFeeRate + feeRates.creatorFeeRate;
  if (rate >= D) return refuse("unknown-fee-config", "the fee rates add up to 1,000,000 or more");

  if (pool === null || typeof pool !== "object") return refuse("invalid-pool", "no pool was supplied");
  if (pool.status !== STATUS_FUNDING && pool.status !== STATUS_MIGRATE && pool.status !== STATUS_MIGRATED) {
    return refuse("unknown-pool-status", "pool status " + String(pool.status) + " is not 0, 1 or 2");
  }
  const fields: [string, unknown][] = [
    ["virtualBase", pool.virtualBase],
    ["virtualQuote", pool.virtualQuote],
    ["realBase", pool.realBase],
    ["realQuote", pool.realQuote],
    ["totalBaseSell", pool.totalBaseSell],
    ["totalQuoteFundRaising", pool.totalQuoteFundRaising],
  ];
  for (const [name, value] of fields) {
    if (!isU64(value)) return refuse("invalid-pool", "pool." + name + " must be a u64 bigint");
  }
  if (pool.virtualQuote === 0n) return refuse("invalid-pool", "virtual quote is 0");
  if (pool.totalQuoteFundRaising === 0n) return refuse("invalid-pool", "the fund-raising target is 0");
  if (pool.totalBaseSell >= pool.virtualBase) return refuse("invalid-pool", "total_base_sell must be below virtual_base");
  if (pool.realBase > pool.totalBaseSell) return refuse("invalid-pool", "real_base is above total_base_sell");
  if (trading && pool.status !== STATUS_FUNDING) {
    return refuse("curve-closed", "pool status " + String(pool.status) + ": the curve takes no more trades");
  }

  return {
    ok: true,
    curve: {
      baseReserve: pool.virtualBase - pool.realBase,
      quoteReserve: pool.virtualQuote + pool.realQuote,
      remaining: pool.totalBaseSell - pool.realBase,
      rate,
      rates: feeRates,
    },
  };
}

function amountProblem(amount: unknown): { ok: false; error: LaunchLabQuoteError } | null {
  if (!isU64(amount)) return refuse("invalid-amount", "amountIn must be a u64 bigint");
  if (amount === 0n) return refuse("zero-amount", "amountIn must be above 0");
  return null;
}

/** buy_exact_in: the trader offers `amountIn` quote; returns the base out and what is charged. */
export function quoteLaunchLabBuyExactIn(request: LaunchLabTradeRequest): LaunchLabQuoteResult {
  const prepared = prepare(request, true);
  if (!prepared.ok) return prepared;
  const amountRefusal = amountProblem(request.amountIn);
  if (amountRefusal !== null) return amountRefusal;
  const curve = prepared.curve;
  const pool = request.pool;
  if (curve.remaining === 0n) return refuse("curve-sold-out", "real_base has reached total_base_sell");

  const requested = request.amountIn;
  let amountIn = requested;
  let fee = ceilDiv(requested * curve.rate, D);
  let net = requested - fee;
  let amountOut = (net * curve.baseReserve) / (curve.quoteReserve + net);
  let capped = false;
  if (amountOut > curve.remaining) {
    // The last buy: take exactly the base that is left and charge only what it costs.
    capped = true;
    amountOut = curve.remaining;
    net = ceilDiv(curve.quoteReserve * amountOut, curve.baseReserve - amountOut);
    amountIn = grossUp(net, curve.rate);
    fee = amountIn - net;
  }
  if (amountOut === 0n) return refuse("zero-output", "amountIn is too small to buy any base");

  return {
    ok: true,
    quote: {
      kind: "buy-exact-in",
      requestedAmountIn: requested,
      amountIn,
      amountOut,
      curveQuote: net,
      fees: splitFee(fee, curve),
      capped,
      realBaseAfter: pool.realBase + amountOut,
      realQuoteAfter: pool.realQuote + net,
      baseRemainingAfter: curve.remaining - amountOut,
      barkFeeBps: 0,
      token2022TransferFee: "not-applied",
    },
  };
}

/** sell_exact_in: the trader sells `amountIn` base; returns the quote out after venue fees. */
export function quoteLaunchLabSellExactIn(request: LaunchLabTradeRequest): LaunchLabQuoteResult {
  const prepared = prepare(request, true);
  if (!prepared.ok) return prepared;
  const amountRefusal = amountProblem(request.amountIn);
  if (amountRefusal !== null) return amountRefusal;
  const curve = prepared.curve;
  const pool = request.pool;
  const amountIn = request.amountIn;
  if (amountIn > pool.realBase) return refuse("exceeds-sold-base", "amountIn is more base than the curve has sold");

  const gross = (amountIn * curve.quoteReserve) / (curve.baseReserve + amountIn);
  if (gross > pool.realQuote) return refuse("exceeds-real-quote", "the proceeds would be more than real_quote");
  const fee = ceilDiv(gross * curve.rate, D);
  const amountOut = gross - fee;
  if (amountOut === 0n) return refuse("zero-output", "amountIn is too small to receive any quote");

  return {
    ok: true,
    quote: {
      kind: "sell-exact-in",
      requestedAmountIn: amountIn,
      amountIn,
      amountOut,
      curveQuote: gross,
      fees: splitFee(fee, curve),
      capped: false,
      realBaseAfter: pool.realBase - amountIn,
      realQuoteAfter: pool.realQuote - gross,
      baseRemainingAfter: curve.remaining + amountIn,
      barkFeeBps: 0,
      token2022TransferFee: "not-applied",
    },
  };
}

/** How far the pool is from the end of its curve: the decoded quote target and the base left to sell. */
export function launchLabGraduationDistance(request: LaunchLabCurveRequest): LaunchLabGraduationResult {
  const prepared = prepare(request, false);
  if (!prepared.ok) return prepared;
  const curve = prepared.curve;
  const pool = request.pool;
  const open = pool.status === STATUS_FUNDING && curve.remaining > 0n;
  const curveQuoteToComplete = open ? ceilDiv(curve.quoteReserve * curve.remaining, curve.baseReserve - curve.remaining) : 0n;
  const amountInToComplete = open ? grossUp(curveQuoteToComplete, curve.rate) : 0n;
  return {
    ok: true,
    distance: {
      targetQuote: pool.totalQuoteFundRaising,
      quoteToTarget: pool.realQuote >= pool.totalQuoteFundRaising ? 0n : pool.totalQuoteFundRaising - pool.realQuote,
      baseRemaining: curve.remaining,
      curveQuoteToComplete,
      amountInToComplete,
      feesToComplete: splitFee(amountInToComplete - curveQuoteToComplete, curve),
      curveComplete: !open,
      barkFeeBps: 0,
    },
  };
}
