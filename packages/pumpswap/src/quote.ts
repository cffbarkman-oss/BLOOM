import { applyBps } from "@bark/solana";
import {
  quoteBuy,
  quoteBuyForBase,
  quoteSell,
  splitFromGross,
  type AmmFeeConfig,
  type AmmFees,
  type AmmSellQuote,
  type PoolReserves,
} from "./math.js";

/**
 * PumpSwap quotes for a consent screen: one swap's exact-in or exact-out
 * amounts, every fee itemised, and the slippage bounds. Read-only: no
 * network, no transaction, no signing.
 *
 * Every amount comes from math.ts unchanged (quoteBuy, quoteBuyForBase,
 * quoteSell, splitFromGross). This module checks the request, calls the
 * matching function and labels the parts. It quotes the three modes the
 * program has:
 *   - buy exact-in  (buy_exact_quote_in): spend `amount` quote, fees included.
 *   - buy exact-out (buy): receive exactly `amount` base.
 *   - sell exact-in (sell): sell exactly `amount` base.
 * PumpSwap has no exact-out sell instruction, so there is no such quote.
 *
 * Fees are in the quote token and each rounds up. A buy charges them on the
 * net quote the curve prices, a sell on the gross quote the curve releases
 * (docs/pumpswap.md). The rates are the pool's LP, protocol and coin-creator
 * rates; the caller reads them from the pool's fee configuration and passes
 * null when it could not, which is refused, never priced at 0. Bark adds no
 * fee: the bark line is always 0 bps and 0 (zero-fee policy, owner H17,
 * 7 Dec 2026; F1, 8 Dec 2026).
 *
 * Slippage bounds round as pump.fun's minimumOut and maximumIn do:
 *   exact-in:  minimumOut = floor(amountOut x (10,000 - slippageBps) / 10,000)
 *   exact-out: maximumIn  = floor(amountIn  x (10,000 + slippageBps) / 10,000)
 * The amount the user fixed carries no slippage: an exact-in quote's maximumIn
 * is the amount offered, an exact-out quote's minimumOut the amount asked for.
 * slippageBps is an integer from 0 to 10,000 (owner N7, 8 Dec 2026).
 *
 * Not covered, so a caller must not read them as zero:
 *   - Token-2022 transfer fees on either mint (token2022TransferFee says
 *     "not-applied"), and network and priority fees.
 *   - Cashback and holder-reward amounts (pool flags is_cashback_coin and
 *     is_holder_reward). Both were 0 on the two recorded trades; the buyback
 *     amount those events carry is half the protocol fee, not an extra charge.
 *   - Whether the deployed program still matches math.ts: its rounding is
 *     pinned to one recorded sell and one recorded buy, not to program source.
 */

/** Refusal reasons, so a consent screen can say why there is no quote. */
export type PumpswapQuoteErrorCode =
  /** No fee rates, or a rate that is not a whole number of bps from 0 to 10,000. */
  | "unknown-fee-config"
  /** slippageBps is not an integer from 0 to 10,000. */
  | "invalid-slippage"
  /** An amount or reserve that is not a bigint, or is negative. */
  | "invalid-amount"
  | "zero-amount"
  /** The amount, or an exact-out quote's maximumIn, is above u64. */
  | "overflow"
  /** No base reserve, or no positive effective quote depth. */
  | "no-depth"
  /** A buy of the whole base reserve or more, or a sell paying out more quote than the pool holds. */
  | "exceeds-reserve"
  /** Exact-in only: the user would receive nothing, or the fees exceed a sell's gross output. */
  | "zero-output";

export class PumpswapQuoteError extends RangeError {
  constructor(public readonly code: PumpswapQuoteErrorCode, message: string) {
    super(message);
    this.name = "PumpswapQuoteError";
  }
}

export interface PumpswapQuoteRequest {
  /**
   * Pre-trade reserves: both pool token-account balances and the pool's signed
   * virtual quote reserve (see PoolReserves).
   */
  reserves: PoolReserves;
  /** The pool's fee rates. null when they could not be read: refused, never priced at 0. */
  fees: AmmFeeConfig | null;
  /**
   * Buy exact-in: quote offered, every fee included. Buy exact-out: base to
   * receive. Sell exact-in: base to sell.
   */
  amount: bigint;
  /** Integer from 0 to 10,000. */
  slippageBps: number;
}

export interface PumpswapFeeLine {
  bps: number;
  /** In quote units. */
  amount: bigint;
}

export interface PumpswapFeeBreakdown {
  /** Stays in the pool for its liquidity providers. */
  lp: PumpswapFeeLine;
  protocol: PumpswapFeeLine;
  coinCreator: PumpswapFeeLine;
  /** Bark adds no fee (zero-fee policy). */
  bark: { bps: 0; amount: 0n };
  /** lp + protocol + coinCreator. */
  total: bigint;
  /** A buy charges fees on the net quote the curve prices, a sell on the gross quote it releases. */
  chargedOn: "net-quote" | "gross-quote";
}

export interface PumpswapQuote {
  side: "buy" | "sell";
  kind: "exact-in" | "exact-out";
  /** What the user pays: quote with every fee on a buy, base on a sell. */
  amountIn: bigint;
  /** What the user receives: base on a buy, quote after every fee on a sell. */
  amountOut: bigint;
  /** Quote before fees come off: a buy's amountIn, or the quote a sell takes from the curve. */
  grossQuote: bigint;
  /** grossQuote minus every fee: what a buy's curve prices, or a sell's amountOut. */
  netQuote: bigint;
  fees: PumpswapFeeBreakdown;
  /** Buy exact-in only: offered quote that is not charged (GrossSplit.unspent). 0 otherwise. */
  unspentQuote: bigint;
  slippageBps: number;
  /** The least the user accepts to receive. */
  minimumOut: bigint;
  /** The most the user may pay. */
  maximumIn: bigint;
  token2022TransferFee: "not-applied";
}

const U64_MAX = 0xffff_ffff_ffff_ffffn;
const MAX_BPS = 10_000;

function refuse(code: PumpswapQuoteErrorCode, message: string): never {
  throw new PumpswapQuoteError(code, message);
}

function checkRate(name: string, bps: unknown): void {
  if (typeof bps !== "number" || !Number.isInteger(bps) || bps < 0 || bps > MAX_BPS) {
    refuse("unknown-fee-config", name + " must be a whole number of bps from 0 to 10,000");
  }
}

function checkAmount(name: string, value: unknown): void {
  if (typeof value !== "bigint" || value < 0n) refuse("invalid-amount", name + " must be a non-negative bigint");
}

/** The checks every mode shares; returns the fee rates, known to be present. */
function checkRequest(request: PumpswapQuoteRequest): AmmFeeConfig {
  const { reserves, fees, amount, slippageBps } = request;
  if (fees === null || typeof fees !== "object") {
    refuse("unknown-fee-config", "no fee rates were supplied; the quote is refused, never priced at 0");
  }
  checkRate("lpFeeBps", fees.lpFeeBps);
  checkRate("protocolFeeBps", fees.protocolFeeBps);
  checkRate("coinCreatorFeeBps", fees.coinCreatorFeeBps);
  if (typeof slippageBps !== "number" || !Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > MAX_BPS) {
    refuse("invalid-slippage", "slippageBps must be an integer from 0 to 10,000");
  }
  checkAmount("amount", amount);
  if (amount === 0n) refuse("zero-amount", "amount must be above 0");
  if (amount > U64_MAX) refuse("overflow", "amount is above u64");
  checkAmount("reserves.base", reserves.base);
  checkAmount("reserves.quote", reserves.quote);
  if (typeof reserves.virtualQuote !== "bigint") refuse("invalid-amount", "reserves.virtualQuote must be a bigint");
  if (reserves.base === 0n || reserves.quote + reserves.virtualQuote <= 0n) {
    refuse("no-depth", "the pool has no base reserve or no positive effective depth");
  }
  return fees;
}

function feeLines(rates: AmmFeeConfig, fees: AmmFees, chargedOn: PumpswapFeeBreakdown["chargedOn"]): PumpswapFeeBreakdown {
  return {
    lp: { bps: rates.lpFeeBps, amount: fees.lp },
    protocol: { bps: rates.protocolFeeBps, amount: fees.protocol },
    coinCreator: { bps: rates.coinCreatorFeeBps, amount: fees.coinCreator },
    bark: { bps: 0, amount: 0n },
    total: fees.total,
    chargedOn,
  };
}

/** floor(amount x (10,000 - slippageBps) / 10,000). */
function lessSlippage(amount: bigint, slippageBps: number): bigint {
  return amount - applyBps(amount, slippageBps, "ceil");
}

/** floor(amount x (10,000 + slippageBps) / 10,000). */
function plusSlippage(amount: bigint, slippageBps: number): bigint {
  return amount + applyBps(amount, slippageBps, "floor");
}

/** buy_exact_quote_in: spend `amount` quote, every fee included; returns the base received. */
export function quotePumpswapBuyExactIn(request: PumpswapQuoteRequest): PumpswapQuote {
  const rates = checkRequest(request);
  const { reserves, amount, slippageBps } = request;
  const buy = quoteBuy(reserves, amount, rates);
  if (buy.baseOut === 0n) refuse("zero-output", "amount is too small to buy any base");
  return {
    side: "buy",
    kind: "exact-in",
    amountIn: buy.userQuoteIn,
    amountOut: buy.baseOut,
    grossQuote: buy.userQuoteIn,
    netQuote: buy.netQuote,
    fees: feeLines(rates, buy.fees, "net-quote"),
    unspentQuote: buy.unspentQuote,
    slippageBps,
    minimumOut: lessSlippage(buy.baseOut, slippageBps),
    // the instruction may spend the whole offer, uncharged remainder included
    maximumIn: amount,
    token2022TransferFee: "not-applied",
  };
}

/** buy: receive exactly `amount` base; returns the quote it costs, every fee included. */
export function quotePumpswapBuyExactOut(request: PumpswapQuoteRequest): PumpswapQuote {
  const rates = checkRequest(request);
  const { reserves, amount, slippageBps } = request;
  if (amount >= reserves.base) refuse("exceeds-reserve", "cannot buy the whole base reserve or more");
  const cost = quoteBuyForBase(reserves, amount, rates);
  // cost is net + fees(net) for the curve's net, and net + fees(net) grows with
  // net, so the largest net that fits in cost is that net, with nothing unspent.
  const split = splitFromGross(cost, rates);
  const maximumIn = plusSlippage(cost, slippageBps);
  if (maximumIn > U64_MAX) refuse("overflow", "the most the buyer may pay is above u64");
  return {
    side: "buy",
    kind: "exact-out",
    amountIn: cost,
    amountOut: amount,
    grossQuote: cost,
    netQuote: split.net,
    fees: feeLines(rates, split.fees, "net-quote"),
    unspentQuote: 0n,
    slippageBps,
    minimumOut: amount,
    maximumIn,
    token2022TransferFee: "not-applied",
  };
}

/** sell: sell exactly `amount` base; returns the quote received after every fee. */
export function quotePumpswapSellExactIn(request: PumpswapQuoteRequest): PumpswapQuote {
  const rates = checkRequest(request);
  const { reserves, amount, slippageBps } = request;
  let sell: AmmSellQuote;
  try {
    sell = quoteSell(reserves, amount, rates);
  } catch (error) {
    // checkRequest rules out quoteSell's other refusals, so this is the payout one
    if (error instanceof RangeError) refuse("exceeds-reserve", "the sell would pay out more quote than the pool holds");
    throw error;
  }
  // math.ts leaves netQuote negative when the three fee ceilings exceed a tiny gross
  if (sell.netQuote <= 0n) refuse("zero-output", "the fees take the whole output of this sell");
  return {
    side: "sell",
    kind: "exact-in",
    amountIn: amount,
    amountOut: sell.netQuote,
    grossQuote: sell.grossQuote,
    netQuote: sell.netQuote,
    fees: feeLines(rates, sell.fees, "gross-quote"),
    unspentQuote: 0n,
    slippageBps,
    minimumOut: lessSlippage(sell.netQuote, slippageBps),
    maximumIn: amount,
    token2022TransferFee: "not-applied",
  };
}
