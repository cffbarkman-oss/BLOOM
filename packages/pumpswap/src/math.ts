import { BPS_DENOMINATOR, mulDivCeil, mulDivFloor } from "@bark/solana";

/**
 * PumpSwap pricing.
 *
 * Two facts make this different from a plain x*y=k pool, and getting either
 * wrong produces quotes that look plausible and are badly wrong.
 *
 * 1. **Effective depth includes a virtual quote reserve.** Pricing runs over
 *    base x (quote + virtual_quote_reserves). On the pool captured here the
 *    real quote reserve was 11.9 SOL against a virtual offset of 17.6 SOL -
 *    ignoring it prices the pool at 40% of its true depth.
 *
 * 2. **Event reserves are PRE-trade.** The pool fields in a swap event describe
 *    the state before the swap, not after. Reconstructing a trade from what
 *    looked like post-state reserves inverted the direction of every delta.
 *
 * With both in place the model reproduces the captured trades exactly: the
 * sell's 8,415,430,628 gross lamports and the buy's 19,063,707 base units.
 * The invariant base x effectiveQuote holds across consecutive events to
 * within 0.00024% (the residue is LP fees accumulating in the pool).
 *
 * Rounding, pinned to those captures in the tests:
 *   - what the trader receives floors: floor(in x reserveOut / (reserveIn + in)).
 *     The pool keeps the remainder, so its product never shrinks by rounding.
 *   - what the trader pays for an exact output rounds up (ceiling).
 *   - every fee rounds up.
 *
 * The virtual reserve is **signed**: the captured buy's pool runs at -9,398,851,
 * i.e. slightly less depth than its token account holds.
 *
 * Fee bases differ by side, and so do the amounts the curve prices against:
 *   sell: fee = ceil(gross_output x bps); curve input = gross_output
 *   buy:  fee = ceil(net_input x bps);    curve input = net_input
 * Feeding a buy's net+LP amount into the curve overstates its output by exactly
 * the LP fee rate - 0.25% on the captured trade.
 *
 * Inputs are checked before anything is priced. A value of the wrong type is a
 * TypeError and a value out of range is a RangeError, each naming the field,
 * so a malformed input never reaches BigInt(NaN) or a negative fee.
 */

export interface PoolReserves {
  /** Base token reserve: a non-negative bigint. */
  base: bigint;
  /** Real quote token reserve: a non-negative bigint. */
  quote: bigint;
  /**
   * Virtual quote depth. Read it from the pool account or the swap event; a
   * value of zero is only correct for a pool that genuinely has none. It is
   * signed (see above), so only its type is checked.
   */
  virtualQuote: bigint;
}

/**
 * Venue fee rates. Each is a whole number of bps from 0 to 10,000;
 * together the three may not exceed 10,000 (100%). splitAmmFees and
 * splitFromGross refuse anything else.
 */
export interface AmmFeeConfig {
  lpFeeBps: number;
  protocolFeeBps: number;
  coinCreatorFeeBps: number;
}

export const DEFAULT_AMM_FEES: AmmFeeConfig = {
  lpFeeBps: 20,
  protocolFeeBps: 5,
  coinCreatorFeeBps: 75,
};

/** The highest single rate, and the highest sum of rates: 100%. */
const MAX_FEE_BPS = 10_000;

function checkAmount(name: string, value: unknown): asserts value is bigint {
  if (typeof value !== "bigint") {
    throw new TypeError(name + " must be a bigint");
  }
  if (value < 0n) {
    throw new RangeError(name + " must be non-negative");
  }
}

function checkRate(name: keyof AmmFeeConfig, value: unknown): number {
  if (typeof value !== "number") {
    throw new TypeError("fees." + name + " must be a number of bps");
  }
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_FEE_BPS) {
    throw new RangeError("fees." + name + " must be a whole number of bps from 0 to 10,000");
  }
  return value;
}

/**
 * Checks a fee configuration and returns a copy of the rates it checked. Each
 * rate is read exactly once, so the rates charged are the rates checked even
 * when the caller's object changes, or computes its fields, while in use.
 */
function readFeeConfig(fees: unknown): AmmFeeConfig {
  if (fees === null || typeof fees !== "object") {
    throw new TypeError("fees must be an AmmFeeConfig object");
  }
  const { lpFeeBps, protocolFeeBps, coinCreatorFeeBps } = fees as Record<keyof AmmFeeConfig, unknown>;
  const rates: AmmFeeConfig = {
    lpFeeBps: checkRate("lpFeeBps", lpFeeBps),
    protocolFeeBps: checkRate("protocolFeeBps", protocolFeeBps),
    coinCreatorFeeBps: checkRate("coinCreatorFeeBps", coinCreatorFeeBps),
  };
  if (rates.lpFeeBps + rates.protocolFeeBps + rates.coinCreatorFeeBps > MAX_FEE_BPS) {
    throw new RangeError("fees must sum to at most 10,000 bps");
  }
  return rates;
}

/**
 * Quote depth the curve actually prices against: quote + virtualQuote.
 *
 * Refuses a reserves value that is not an object, a base or quote that is not
 * a non-negative bigint, and a virtualQuote that is not a bigint.
 */
export function effectiveQuote(reserves: PoolReserves): bigint {
  return readDepth(reserves).effQuote;
}

/** Keep the validated base alongside the signed depth for spot pricing. */
function readDepth(reserves: PoolReserves): { base: bigint; effQuote: bigint } {
  if (reserves === null || typeof reserves !== "object") {
    throw new TypeError("reserves must be a PoolReserves object");
  }
  const { base, quote, virtualQuote } = reserves as Record<keyof PoolReserves, unknown>;
  checkAmount("reserves.base", base);
  checkAmount("reserves.quote", quote);
  if (typeof virtualQuote !== "bigint") {
    throw new TypeError("reserves.virtualQuote must be a bigint");
  }
  return { base, effQuote: quote + virtualQuote };
}

export interface AmmFees {
  lp: bigint;
  protocol: bigint;
  coinCreator: bigint;
  total: bigint;
}

/**
 * Fees charged on a gross amount - the SELL side.
 *
 * Refuses an `amount` that is not a non-negative bigint and an invalid `fees`.
 */
export function splitAmmFees(amount: bigint, fees: AmmFeeConfig): AmmFees {
  checkAmount("amount", amount);
  return chargeFees(amount, readFeeConfig(fees));
}

/** Every fee rounds up. Takes rates already checked by readFeeConfig. */
function chargeFees(amount: bigint, rates: AmmFeeConfig): AmmFees {
  const lp = mulDivCeil(amount, BigInt(rates.lpFeeBps), BPS_DENOMINATOR);
  const protocol = mulDivCeil(amount, BigInt(rates.protocolFeeBps), BPS_DENOMINATOR);
  const coinCreator = mulDivCeil(amount, BigInt(rates.coinCreatorFeeBps), BPS_DENOMINATOR);
  return { lp, protocol, coinCreator, total: lp + protocol + coinCreator };
}

export interface GrossSplit {
  net: bigint;
  fees: AmmFees;
  intoPool: bigint;
  /**
   * Input that is not charged. Fees are ceilings on the net amount, so not
   * every input equals net + fees for a whole net; the shortfall stays with
   * the payer. net + fees.total + unspent is always exactly the input.
   */
  unspent: bigint;
}

/**
 * Splits a BUY payment into fees and the amount that enters the pool.
 *
 * The buy side charges fees on the net amount. Verified on a live buy: the
 * user paid 37,575,185,568 lamports and the protocol fee was
 * ceil(37,462,797,176 x 5 bps) = 18,731,399 - on the net, not the gross.
 *
 * Returns the largest net whose fees still fit: net + fees(net) <= gross. No
 * part is ever negative, and the parts plus `unspent` sum to the input. An
 * input too small to carry any net amount is returned whole as `unspent`.
 *
 * `gross` must be a non-negative bigint and `fees` a valid AmmFeeConfig; the
 * checked rates guarantee the non-negative parts promised above.
 */
export function splitFromGross(gross: bigint, fees: AmmFeeConfig): GrossSplit {
  checkAmount("gross", gross);
  const rates = readFeeConfig(fees);
  const totalBps = BigInt(rates.lpFeeBps + rates.protocolFeeBps + rates.coinCreatorFeeBps);
  // Ceilings only add to the fees, so the answer is never above this estimate.
  // The estimate's net plus fees exceeds the input by at most 2 (three
  // ceilings, each under one unit), so at most two steps down reach it.
  let net = mulDivFloor(gross, BPS_DENOMINATOR, BPS_DENOMINATOR + totalBps);
  let split = chargeFees(net, rates);
  while (net > 0n && net + split.total > gross) {
    net -= 1n;
    split = chargeFees(net, rates);
  }
  return { net, fees: split, intoPool: net + split.lp, unspent: gross - net - split.total };
}

export interface AmmSellQuote {
  baseIn: bigint;
  /** Quote removed from the curve, before fees. */
  grossQuote: bigint;
  fees: AmmFees;
  netQuote: bigint;
  reservesAfter: PoolReserves;
  priceBefore: number;
  priceAfter: number;
  priceImpact: number;
}

export interface AmmBuyQuote {
  /** What the user is charged: net plus every fee. Never more than the amount offered. */
  userQuoteIn: bigint;
  /** Offered quote that is not charged (see GrossSplit.unspent). */
  unspentQuote: bigint;
  /** What the pool's quote balance absorbs: net + LP fee. */
  quoteIntoPool: bigint;
  /** What the curve priced against: net, after every fee. */
  netQuote: bigint;
  fees: AmmFees;
  baseOut: bigint;
  reservesAfter: PoolReserves;
  priceBefore: number;
  priceAfter: number;
  priceImpact: number;
}

/**
 * Quote units per base unit. Effective depth must be positive,
 * even for an empty base (which returns zero).
 */
export function spotPrice(reserves: PoolReserves): number {
  const { base, effQuote } = readDepth(reserves);
  assertPositiveDepth(effQuote);
  return base === 0n ? 0 : Number(effQuote) / Number(base);
}

function assertPositiveDepth(depth: bigint): void {
  if (depth <= 0n) {
    throw new RangeError("Pool has no priceable depth");
  }
}

/** Trade quotes require positive depth on both sides. */
function assertPriceable(reserves: PoolReserves): bigint {
  const effQuote = effectiveQuote(reserves);
  assertPositiveDepth(reserves.base);
  assertPositiveDepth(effQuote);
  return effQuote;
}

/**
 * Quotes a sell of an exact base amount.
 *
 * Refuses a sell whose gross proceeds exceed the real quote reserve. Pricing
 * runs on effective depth, but only the real reserve can be paid out. The
 * comparison uses gross, the amount this model takes from the quote reserve;
 * it does not rely on the pool keeping the LP fee to make a sell fillable.
 */
export function quoteSell(
  reserves: PoolReserves,
  baseIn: bigint,
  fees: AmmFeeConfig = DEFAULT_AMM_FEES,
): AmmSellQuote {
  if (baseIn < 0n) {
    throw new RangeError("baseIn must be non-negative");
  }
  const effQuote = assertPriceable(reserves);
  const newBase = reserves.base + baseIn;
  const grossQuote = mulDivFloor(baseIn, effQuote, newBase);
  if (grossQuote > reserves.quote) {
    throw new RangeError("Sell would pay out more quote than the pool holds");
  }
  const split = splitAmmFees(grossQuote, fees);

  const reservesAfter: PoolReserves = {
    base: newBase,
    quote: reserves.quote - grossQuote,
    virtualQuote: reserves.virtualQuote,
  };
  const priceBefore = spotPrice(reserves);
  const priceAfter = spotPrice(reservesAfter);

  return {
    baseIn,
    grossQuote,
    fees: split,
    netQuote: grossQuote - split.total,
    reservesAfter,
    priceBefore,
    priceAfter,
    priceImpact: priceBefore === 0 ? 0 : priceAfter / priceBefore - 1,
  };
}

/** Quotes a buy for a quote amount that includes every fee. */
export function quoteBuy(
  reserves: PoolReserves,
  userQuoteIn: bigint,
  fees: AmmFeeConfig = DEFAULT_AMM_FEES,
): AmmBuyQuote {
  if (userQuoteIn < 0n) {
    throw new RangeError("userQuoteIn must be non-negative");
  }
  const effQuote = assertPriceable(reserves);
  const grossSplit = splitFromGross(userQuoteIn, fees);
  const split = grossSplit.fees;
  const quoteIntoPool = grossSplit.intoPool;

  // Pricing runs on the NET amount; the pool still absorbs net + LP fee.
  // Verified exactly on a captured buy: feeding the net+LP amount instead
  // overstates the output by the LP fee rate (0.25%).
  const baseOut = mulDivFloor(reserves.base, grossSplit.net, effQuote + grossSplit.net);

  // The pool absorbs net + LP fee, while the curve advanced by net. The
  // difference is booked against the virtual reserve, which is exactly how a
  // signed offset can carry retained fees.
  const reservesAfter: PoolReserves = {
    base: reserves.base - baseOut,
    quote: reserves.quote + quoteIntoPool,
    virtualQuote: reserves.virtualQuote - split.lp,
  };
  const priceBefore = spotPrice(reserves);
  const priceAfter = spotPrice(reservesAfter);

  return {
    userQuoteIn: userQuoteIn - grossSplit.unspent,
    unspentQuote: grossSplit.unspent,
    quoteIntoPool,
    netQuote: grossSplit.net,
    fees: split,
    baseOut,
    reservesAfter,
    priceBefore,
    priceAfter,
    priceImpact: priceBefore === 0 ? 0 : priceAfter / priceBefore - 1,
  };
}

/**
 * Quote required to buy an exact base amount, fees included.
 *
 * The inverse of quoteBuy: the smallest net amount the curve needs for
 * `baseOut`, rounded up, plus the LP, protocol and creator fees on that net,
 * each rounded up exactly as splitAmmFees charges them. Spending the result
 * through quoteBuy returns at least `baseOut`; one unit less does not.
 */
export function quoteBuyForBase(
  reserves: PoolReserves,
  baseOut: bigint,
  fees: AmmFeeConfig = DEFAULT_AMM_FEES,
): bigint {
  if (baseOut < 0n) {
    throw new RangeError("baseOut must be non-negative");
  }
  const effQuote = assertPriceable(reserves);
  if (baseOut >= reserves.base) {
    throw new RangeError("Cannot buy the entire pool");
  }
  const net = mulDivCeil(baseOut, effQuote, reserves.base - baseOut);
  return net + splitAmmFees(net, fees).total;
}
