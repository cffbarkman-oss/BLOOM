import { decodeOrcaWhirlpool, type OrcaWhirlpool } from "./orca-whirlpool.js";

/**
 * Orca Whirlpool quotes for one swap that stays inside the current tick-spacing interval of a decoded pool.
 * Read-only: no network, no transaction, no signing.
 *
 * Reference: orca-so/whirlpools at e528dd23bb41571f92cfdb49a2f15d4fa0b01bec (26 Feb 2025), the last commit
 * published under Apache-2.0. From 27 Feb 2025 that repository is under the non-commercial "Orca License", so
 * no later commit is used. Files: programs/whirlpool/src/math/tick_math.rs (sqrt_price_from_tick_index),
 * token_math.rs (try_get_amount_delta_a/b, get_next_sqrt_price_from_a_round_up and _from_b_round_down),
 * swap_math.rs (compute_swap), bit_math.rs, manager/swap_manager.rs (swap) and state/whirlpool.rs. This is an
 * independent bigint implementation of those formulas, not copied code. The tick factors are the program's
 * fixed-point values of sqrt(1.0001)^(+/-2^k), pinned by that commit's own test vectors. The deployed program
 * has been upgraded since, and no recorded swap has been replayed through this module, so whether it still
 * matches the deployed program is unqualified.
 *
 * Why one interval. Liquidity changes only at initialized ticks, and an initialized tick can only sit on a
 * multiple of tickSpacing. The pool account does not say which multiples are initialized (the tick arrays do,
 * and they are not read here), so the boundary is the nearest multiple in the trade direction: at or below
 * tickCurrentIndex when selling token A, the next one above it when selling token B, clamped to the program's
 * tick bounds. Between the price and that boundary the pool's liquidity is the liquidity the swap uses. A
 * trade whose price would reach the boundary is refused as "crosses-tick", with the largest amount that stays
 * strictly inside, instead of being guessed. Reaching the boundary exactly already crosses it in the program,
 * which then changes liquidity if that tick is initialized.
 *
 * Inside the interval the program takes one compute_swap step that stops before its target, and such a step
 * does not depend on where the real next initialized tick is. So the quote is exact whether or not the
 * boundary tick is initialized.
 *
 * Rounding, every step in the pool's favour, as the program does: exact-in takes the fee off first,
 * floor(amount x (1e6 - feeRate) / 1e6); the new sqrt price rounds so that the pool pays out less; the input
 * delta rounds up and the output delta down; exact-in charges as fee whatever the price move did not use;
 * exact-out charges ceil(amountIn x feeRate / (1e6 - feeRate)) on top.
 *
 * Fees: the pool's static fee_rate (hundredths of a basis point) only; the protocol fee is a floored share of
 * it, not extra. The reference program always stores tick_spacing_seed (bytes 43-44) equal to tick_spacing. A
 * pool where they differ was made by a later program version whose fee rules this module does not model, so it
 * is refused, as is a pool whose seed was not read. Bark adds no fee: barkFeeBps is always 0 (zero-fee policy).
 *
 * Not covered, so a caller must not read them as zero:
 *   - Token-2022 transfer fees. amountIn is what reaches the input vault and amountOut what leaves the output
 *     vault; token2022TransferFee says "not-applied".
 *   - Slippage bounds and sqrt price limits. This module builds no instruction.
 *   - Any trade that crosses a tick. That needs the tick arrays.
 */

export const WHIRLPOOL_MIN_TICK_INDEX = -443_636;
export const WHIRLPOOL_MAX_TICK_INDEX = 443_636;
/** sqrt_price_from_tick_index at the two tick bounds, Q64.64. */
export const WHIRLPOOL_MIN_SQRT_PRICE_X64 = 4_295_048_016n;
export const WHIRLPOOL_MAX_SQRT_PRICE_X64 = 79_226_673_515_401_279_992_447_579_055n;
/** fee_rate is in hundredths of a basis point: a fee is amount x feeRate / 1,000,000. */
export const WHIRLPOOL_FEE_RATE_DENOMINATOR = 1_000_000n;
/** MAX_FEE_RATE: 60,000 = 6%. A stored rate above it cannot come from the program. */
export const WHIRLPOOL_MAX_FEE_RATE = 60_000;
/** protocol_fee_rate is in basis points of the fee. */
export const WHIRLPOOL_PROTOCOL_FEE_RATE_DENOMINATOR = 10_000n;
/** MAX_PROTOCOL_FEE_RATE: 2,500 = 25% of the fee. */
export const WHIRLPOOL_MAX_PROTOCOL_FEE_RATE = 2_500;

const U64_MAX = 0xffff_ffff_ffff_ffffn;
const U128_MAX = (1n << 128n) - 1n;
const Q64 = 1n << 64n;
const Q64_MASK = Q64 - 1n;
const ONE_X96 = 1n << 96n;
/** checked_shift_word_left: a 256-bit product shifted left by one 64-bit word overflows from 2^192 up. */
const SHIFT_WORD_LIMIT = 1n << 192n;
const D = WHIRLPOOL_FEE_RATE_DENOMINATOR;

/**
 * get_sqrt_price_positive_tick: entry 0 is the start for an odd tick, entry k (1..18) the factor for tick bit k,
 * all Q96; each multiplication shifts right by 96 and the result by 32 more.
 */
const POSITIVE_TICK_FACTORS_X96: readonly bigint[] = [
  79232123823359799118286999567n,
  79236085330515764027303304731n,
  79244008939048815603706035061n,
  79259858533276714757314932305n,
  79291567232598584799939703904n,
  79355022692464371645785046466n,
  79482085999252804386437311141n,
  79736823300114093921829183326n,
  80248749790819932309965073892n,
  81282483887344747381513967011n,
  83390072131320151908154831281n,
  87770609709833776024991924138n,
  97234110755111693312479820773n,
  119332217159966728226237229890n,
  179736315981702064433883588727n,
  407748233172238350107850275304n,
  2098478828474011932436660412517n,
  55581415166113811149459800483533n,
  38992368544603139932233054999993551n,
];

/** get_sqrt_price_negative_tick: the same layout for |tick|, all Q64; each multiplication shifts right by 64. */
const NEGATIVE_TICK_FACTORS_X64: readonly bigint[] = [
  18445821805675392311n,
  18444899583751176498n,
  18443055278223354162n,
  18439367220385604838n,
  18431993317065449817n,
  18417254355718160513n,
  18387811781193591352n,
  18329067761203520168n,
  18212142134806087854n,
  17980523815641551639n,
  17526086738831147013n,
  16651378430235024244n,
  15030750278693429944n,
  12247334978882834399n,
  8131365268884726200n,
  3584323654723342297n,
  696457651847595233n,
  26294789957452057n,
  37481735321082n,
];

/** The tick spacing interval a quote may not leave, and the largest amount of one kind that stays inside it. */
export interface WhirlpoolRange {
  /** The nearest multiple of tickSpacing in the trade direction (clamped to the tick bounds). */
  boundaryTickIndex: number;
  boundarySqrtPriceX64: bigint;
  /**
   * The largest amount of this quote's kind whose price stays strictly inside; 0 when none does. A smaller
   * amount can still be refused as "overflow" where the program's checked maths would fail.
   */
  maxAmountInRange: bigint;
}

export interface WhirlpoolQuoteRequest {
  pool: OrcaWhirlpool;
  /**
   * tick_spacing_seed, the u16 at bytes 43-44 of the same account (readWhirlpoolQuoteInput reads it). null when
   * it was not read: the quote is then refused, never assumed to be a static-fee pool.
   */
  tickSpacingSeed: number | null;
  /** pool.tokenMintA (sell A for B) or pool.tokenMintB (sell B for A). */
  inputMint: string;
  /** Exact-in: what the input vault receives, the fee included. Exact-out: what the output vault sends. */
  amount: bigint;
}

export type WhirlpoolQuoteErrorCode =
  /** A decoded field outside what the program can store, or a sqrt price outside its tick. */
  | "invalid-pool"
  /** tick_spacing_seed was not read or differs from tick_spacing. */
  | "unknown-fee-model"
  /** The input mint is neither pool mint. */
  | "unknown-mint"
  /** An amount that is not a non-negative bigint. */
  | "invalid-amount"
  | "zero-amount"
  /** An amount above u64, or a step the program's checked maths would refuse. */
  | "overflow"
  /** The current interval holds no liquidity: any swap would cross into another range. */
  | "zero-liquidity"
  /** The price would reach the interval boundary. Carries the range and the largest amount that stays inside. */
  | "crosses-tick"
  /** Exact-in only: the trader would receive nothing, the whole amount going to the fee and rounding. */
  | "zero-output";

export type WhirlpoolQuoteError =
  | ({ code: "crosses-tick"; message: string } & WhirlpoolRange)
  | { code: Exclude<WhirlpoolQuoteErrorCode, "crosses-tick">; message: string };

export interface WhirlpoolQuote extends WhirlpoolRange {
  kind: "exact-in" | "exact-out";
  direction: "a-to-b" | "b-to-a";
  inputMint: string;
  outputMint: string;
  /** What the input vault receives, feeAmount included. */
  amountIn: bigint;
  /** What the output vault sends. */
  amountOut: bigint;
  /** Venue fee in the input token, part of amountIn. */
  feeAmount: bigint;
  /** floor(feeAmount x protocolFeeRateBps / 10,000): the protocol's part of feeAmount. */
  protocolFee: bigint;
  /** feeAmount - protocolFee: the part that accrues to liquidity providers. */
  lpFee: bigint;
  feeRateHundredthsBps: number;
  protocolFeeRateBps: number;
  liquidity: bigint;
  sqrtPriceBeforeX64: bigint;
  /** Strictly between sqrtPriceBeforeX64 and boundarySqrtPriceX64. */
  sqrtPriceAfterX64: bigint;
  barkFeeBps: 0;
  token2022TransferFee: "not-applied";
}

export type WhirlpoolQuoteResult = { ok: true; quote: WhirlpoolQuote } | { ok: false; error: WhirlpoolQuoteError };

/** A decoded pool plus the one field the decoder leaves out and the quote needs. */
export interface WhirlpoolQuoteInput {
  pool: OrcaWhirlpool;
  tickSpacingSeed: number;
}

/** Decodes a raw 653-byte Whirlpool account (size and discriminator checked) and reads its tick_spacing_seed. */
export function readWhirlpoolQuoteInput(account: Uint8Array): WhirlpoolQuoteInput {
  const pool = decodeOrcaWhirlpool(account);
  return { pool, tickSpacingSeed: (account[43] as number) | ((account[44] as number) << 8) };
}

/** sqrt_price_from_tick_index: the Q64.64 sqrt price at a tick in [-443636, 443636]. */
export function whirlpoolSqrtPriceAtTick(tick: number): bigint {
  if (!Number.isInteger(tick) || tick < WHIRLPOOL_MIN_TICK_INDEX || tick > WHIRLPOOL_MAX_TICK_INDEX) {
    throw new RangeError("tick must be an integer in [-443636, 443636], got " + String(tick));
  }
  const positive = tick >= 0;
  const abs = Math.abs(tick);
  const factors = positive ? POSITIVE_TICK_FACTORS_X96 : NEGATIVE_TICK_FACTORS_X64;
  const shift = positive ? 96n : 64n;
  let ratio = (abs & 1) === 1 ? (factors[0] as bigint) : positive ? ONE_X96 : Q64;
  for (let bit = 1; bit < factors.length; bit += 1) {
    if ((abs & (1 << bit)) !== 0) ratio = (ratio * (factors[bit] as bigint)) >> shift;
  }
  return positive ? ratio >> 32n : ratio;
}

/** Sell token A or B for the other at an exact input amount, inside the current tick spacing interval. */
export function quoteWhirlpoolExactIn(request: WhirlpoolQuoteRequest): WhirlpoolQuoteResult {
  return quote(request, true);
}

/** Receive an exact output amount, inside the current tick spacing interval. */
export function quoteWhirlpoolExactOut(request: WhirlpoolQuoteRequest): WhirlpoolQuoteResult {
  return quote(request, false);
}

type Refusal = { ok: false; error: WhirlpoolQuoteError };

function refuse(code: Exclude<WhirlpoolQuoteErrorCode, "crosses-tick">, message: string): Refusal {
  return { ok: false, error: { code, message } };
}

function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

function isInteger(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

/** The decoded pool stores its two rates as u16 numbers; this moves a checked one into bigint maths bit by bit. */
function u16Bigint(value: number): bigint {
  let out = 0n;
  for (let bit = 15; bit >= 0; bit -= 1) out = (out << 1n) | (((value >> bit) & 1) === 1 ? 1n : 0n);
  return out;
}

function poolProblem(pool: OrcaWhirlpool): string | null {
  if (!isInteger(pool.tickSpacing, 1, 0xffff)) return "tick spacing must be an integer in [1, 65535]";
  if (!isInteger(pool.feeRateHundredthsBps, 0, WHIRLPOOL_MAX_FEE_RATE)) {
    return "fee rate must be an integer in [0, 60000] hundredths of a basis point";
  }
  if (!isInteger(pool.protocolFeeRateBps, 0, WHIRLPOOL_MAX_PROTOCOL_FEE_RATE)) {
    return "protocol fee rate must be an integer in [0, 2500] basis points";
  }
  if (typeof pool.liquidity !== "bigint" || pool.liquidity < 0n || pool.liquidity > U128_MAX) {
    return "liquidity must be a u128 bigint";
  }
  if (typeof pool.sqrtPrice !== "bigint" || pool.sqrtPrice < WHIRLPOOL_MIN_SQRT_PRICE_X64 || pool.sqrtPrice > WHIRLPOOL_MAX_SQRT_PRICE_X64) {
    return "sqrt price is outside the program's bounds";
  }
  const tick = pool.tickCurrentIndex;
  if (!isInteger(tick, WHIRLPOOL_MIN_TICK_INDEX, WHIRLPOOL_MAX_TICK_INDEX)) {
    return "current tick must be an integer in [-443636, 443636]";
  }
  // The program keeps sqrt(tick) <= price < sqrt(tick + 1), except that a sale of A ending exactly on a tick
  // leaves the price on that tick and the index one below it, so the upper end is inclusive.
  const upper = tick === WHIRLPOOL_MAX_TICK_INDEX ? WHIRLPOOL_MAX_SQRT_PRICE_X64 : whirlpoolSqrtPriceAtTick(tick + 1);
  if (pool.sqrtPrice < whirlpoolSqrtPriceAtTick(tick) || pool.sqrtPrice > upper) {
    return "sqrt price " + pool.sqrtPrice.toString() + " does not belong to tick " + String(tick);
  }
  return null;
}

function amountProblem(amount: unknown): Refusal | null {
  if (typeof amount !== "bigint" || amount < 0n) return refuse("invalid-amount", "amount must be a non-negative bigint");
  if (amount === 0n) return refuse("zero-amount", "amount is 0; the program refuses a zero swap");
  if (amount > U64_MAX) return refuse("overflow", "amount is above u64");
  return null;
}

/** try_get_amount_delta_a: token A between two sqrt prices; null where the program reports ExceedsMax. */
function deltaA(p0: bigint, p1: bigint, liquidity: bigint, roundUp: boolean): bigint | null {
  const lower = p0 < p1 ? p0 : p1;
  const upper = p0 < p1 ? p1 : p0;
  const product = liquidity * (upper - lower);
  if (product >= SHIFT_WORD_LIMIT) return null;
  const numerator = product << 64n;
  const denominator = upper * lower;
  const quotient = numerator / denominator;
  const result = roundUp && numerator % denominator !== 0n ? quotient + 1n : quotient;
  return result > U64_MAX ? null : result;
}

/** try_get_amount_delta_b: token B between two sqrt prices; null where the program reports ExceedsMax. */
function deltaB(p0: bigint, p1: bigint, liquidity: bigint, roundUp: boolean): bigint | null {
  const difference = p0 < p1 ? p1 - p0 : p0 - p1;
  if (liquidity === 0n || difference === 0n) return 0n;
  const product = liquidity * difference;
  if (product > U128_MAX) return null;
  const result = product >> 64n;
  const roundsUp = roundUp && (product & Q64_MASK) !== 0n;
  if (roundsUp && result === U64_MAX) return null;
  return roundsUp ? result + 1n : result;
}

/** get_amount_fixed_delta: the token whose amount the caller fixed (A for sell-A exact-in or buy-A exact-out). */
function fixedDelta(current: bigint, target: bigint, liquidity: bigint, exactIn: boolean, aToB: boolean): bigint | null {
  return aToB === exactIn ? deltaA(current, target, liquidity, exactIn) : deltaB(current, target, liquidity, exactIn);
}

/** get_amount_unfixed_delta: the other token, rounded the other way. */
function unfixedDelta(current: bigint, target: bigint, liquidity: bigint, exactIn: boolean, aToB: boolean): bigint | null {
  return aToB === exactIn ? deltaB(current, target, liquidity, !exactIn) : deltaA(current, target, liquidity, !exactIn);
}

/** get_next_sqrt_price for a non-zero liquidity; null where the program returns an error. */
function nextSqrtPrice(current: bigint, liquidity: bigint, amount: bigint, exactIn: boolean, aToB: boolean): bigint | null {
  if (exactIn === aToB) {
    // get_next_sqrt_price_from_a_round_up: liquidity x price x 2^64 / (liquidity x 2^64 +/- price x amount), ceil.
    if (amount === 0n) return current;
    const scaled = liquidity * current;
    if (scaled >= SHIFT_WORD_LIMIT) return null;
    const product = current * amount;
    const shiftedLiquidity = liquidity << 64n;
    if (!exactIn && shiftedLiquidity <= product) return null;
    const price = ceilDiv(scaled << 64n, exactIn ? shiftedLiquidity + product : shiftedLiquidity - product);
    if (price > U128_MAX || price < WHIRLPOOL_MIN_SQRT_PRICE_X64 || price > WHIRLPOOL_MAX_SQRT_PRICE_X64) return null;
    return price;
  }
  // get_next_sqrt_price_from_b_round_down: price +/- amount x 2^64 / liquidity, rounded so the price ends lower.
  const shifted = amount << 64n;
  const price = exactIn ? current + shifted / liquidity : current - ceilDiv(shifted, liquidity);
  return price < 0n || price > U128_MAX ? null : price;
}

/**
 * The largest amount whose step stops strictly before the boundary S (the swap then never reaches compute_swap's
 * max branch, and the rounded price never lands on S):
 *   - exact-in: floor(amount x (1e6 - f) / 1e6) < toBoundary, so amount <= ceil(toBoundary x 1e6 / (1e6 - f)) - 1;
 *   - exact-out: amount < toBoundary, and the rounded next price is not S itself. Selling A that is
 *     ceil(amount x 2^64 / L) < price - S; selling B that is ceil(L x price x 2^64 / (L x 2^64 - price x amount)) < S.
 * toBoundary is the fixed-token delta from the price to S; when the program reports it above u64, no u64 amount
 * reaches S. A price already on S gives toBoundary 0 and a negative bound, so the result is 0.
 */
function maxInRange(current: bigint, boundary: bigint, liquidity: bigint, exactIn: boolean, aToB: boolean, feeRate: bigint): bigint {
  const toBoundary = fixedDelta(current, boundary, liquidity, exactIn, aToB);
  let max: bigint;
  if (exactIn) {
    max = toBoundary === null ? U64_MAX : ceilDiv(toBoundary * D, D - feeRate) - 1n;
  } else {
    const belowBoundary = toBoundary === null ? U64_MAX : toBoundary - 1n;
    const priceBeforeBoundary = aToB
      ? ((current - boundary - 1n) * liquidity) >> 64n
      : (liquidity * Q64 * (boundary - 1n - current)) / (current * (boundary - 1n));
    max = belowBoundary < priceBeforeBoundary ? belowBoundary : priceBeforeBoundary;
  }
  return max < 0n ? 0n : max > U64_MAX ? U64_MAX : max;
}

function rangeFor(pool: OrcaWhirlpool, exactIn: boolean, aToB: boolean, feeRate: bigint): WhirlpoolRange {
  const base = Math.floor(pool.tickCurrentIndex / pool.tickSpacing) * pool.tickSpacing;
  const boundaryTickIndex = aToB ? Math.max(base, WHIRLPOOL_MIN_TICK_INDEX) : Math.min(base + pool.tickSpacing, WHIRLPOOL_MAX_TICK_INDEX);
  const boundarySqrtPriceX64 = whirlpoolSqrtPriceAtTick(boundaryTickIndex);
  return {
    boundaryTickIndex,
    boundarySqrtPriceX64,
    maxAmountInRange: maxInRange(pool.sqrtPrice, boundarySqrtPriceX64, pool.liquidity, exactIn, aToB, feeRate),
  };
}

function quote(request: WhirlpoolQuoteRequest, exactIn: boolean): WhirlpoolQuoteResult {
  const { pool } = request;
  const problem = poolProblem(pool);
  if (problem !== null) return refuse("invalid-pool", problem);
  if (request.tickSpacingSeed === null) {
    return refuse("unknown-fee-model", "tick_spacing_seed was not read, so the fee model is unknown");
  }
  if (request.tickSpacingSeed !== pool.tickSpacing) {
    return refuse("unknown-fee-model", "tick_spacing_seed " + String(request.tickSpacingSeed) + " differs from tick spacing "
      + String(pool.tickSpacing) + "; this pool was not made by the reference program");
  }
  let aToB: boolean;
  if (request.inputMint === pool.tokenMintA) aToB = true;
  else if (request.inputMint === pool.tokenMintB) aToB = false;
  else return refuse("unknown-mint", "input mint " + String(request.inputMint) + " is neither pool mint");
  const amountRefusal = amountProblem(request.amount);
  if (amountRefusal !== null) return amountRefusal;
  if (pool.liquidity === 0n) return refuse("zero-liquidity", "the current price range holds no liquidity");

  const amount = request.amount;
  const feeRate = u16Bigint(pool.feeRateHundredthsBps);
  const range = rangeFor(pool, exactIn, aToB, feeRate);
  if (amount > range.maxAmountInRange) {
    return {
      ok: false,
      error: {
        code: "crosses-tick",
        message: "the price would reach tick " + String(range.boundaryTickIndex) + "; at most "
          + range.maxAmountInRange.toString() + " stays inside the current interval",
        ...range,
      },
    };
  }

  const current = pool.sqrtPrice;
  const liquidity = pool.liquidity;
  // amount <= maxAmountInRange, so this is compute_swap's branch that stops before its target.
  const moved = exactIn ? (amount * (D - feeRate)) / D : amount;
  const next = nextSqrtPrice(current, liquidity, moved, exactIn, aToB);
  if (next === null) return refuse("overflow", "the program's sqrt price step overflows for this liquidity and price");
  const fixed = fixedDelta(current, next, liquidity, exactIn, aToB);
  const unfixed = unfixedDelta(current, next, liquidity, exactIn, aToB);
  if (fixed === null || unfixed === null) return refuse("overflow", "a token amount of this swap is above u64");

  let amountIn: bigint;
  let amountOut: bigint;
  let feeAmount: bigint;
  if (exactIn) {
    if (unfixed === 0n) return refuse("zero-output", "the trader would receive 0 for " + amount.toString());
    feeAmount = amount - fixed;
    amountIn = amount;
    amountOut = unfixed;
  } else {
    feeAmount = ceilDiv(unfixed * feeRate, D - feeRate);
    amountIn = unfixed + feeAmount;
    amountOut = fixed > amount ? amount : fixed;
    if (amountIn > U64_MAX) return refuse("overflow", "the input amount with its fee is above u64");
  }
  const protocolFee = (feeAmount * u16Bigint(pool.protocolFeeRateBps)) / WHIRLPOOL_PROTOCOL_FEE_RATE_DENOMINATOR;
  return {
    ok: true,
    quote: {
      kind: exactIn ? "exact-in" : "exact-out",
      direction: aToB ? "a-to-b" : "b-to-a",
      inputMint: aToB ? pool.tokenMintA : pool.tokenMintB,
      outputMint: aToB ? pool.tokenMintB : pool.tokenMintA,
      amountIn,
      amountOut,
      feeAmount,
      protocolFee,
      lpFee: feeAmount - protocolFee,
      feeRateHundredthsBps: pool.feeRateHundredthsBps,
      protocolFeeRateBps: pool.protocolFeeRateBps,
      liquidity,
      sqrtPriceBeforeX64: current,
      sqrtPriceAfterX64: next,
      ...range,
      barkFeeBps: 0,
      token2022TransferFee: "not-applied",
    },
  };
}
