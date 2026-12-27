import { DlmmDecodeError, LB_PAIR_DISCRIMINATOR, LB_PAIR_SIZE, type MeteoraLbPair } from "./meteora-dlmm.js";

/**
 * Meteora DLMM exact-in quote: a read-only walk over caller-supplied, decoded bins.
 *
 * A DLMM pair holds liquidity in bins. Bin `i` trades at the fixed price (1 + binStep/10,000)^i, raw Y per
 * raw X, in Q64.64. A swap fills the active bin first and moves one bin at a time: X in (`xToY`) drains Y
 * and walks down, Y in (`yToX`) drains X and walks up. Every bin charges its own fee rate, because the
 * variable part grows with the distance from the reference bin.
 *
 * The arithmetic follows the public lb_clmm program (Q64.64 `pow`, bin swap, base and variable fee,
 * volatility references), written independently in TypeScript with exact bigint maths. No Meteora source
 * is copied. Rounding matches the program: the input a bin needs and every fee round up, what the trader
 * receives rounds down. A value the program would refuse to cast to u64 is refused here too.
 *
 * What this quote does not do (each is the caller's job, or stays unknown):
 * - It never extrapolates. The walk stops with `DlmmInsufficientLiquidityError` at the first bin id it
 *   needs that the caller did not supply, even if the real pool holds liquidity there. Supply initialised
 *   empty bins as zero amounts; an uninitialised gap ends the walk.
 * - It checks the pair status, but not the activation point, the pre-activation window or the pair's
 *   bin-id range.
 * - Amounts are what the pool receives and sends. Token-2022 transfer fees are not applied.
 * - It is not qualified against on-chain swap simulation (reference model only). It adds no Bark fee:
 *   Bark's fee is 0 bps (zero-fee policy); the fee reported is the venue's own LP and protocol fee.
 */

const SCALE_OFFSET = 64n;
const ONE = 1n << SCALE_OFFSET;
const U32_MAX = (1n << 32n) - 1n;
const U64_MAX = (1n << 64n) - 1n;
const U128_MAX = (1n << 128n) - 1n;

/** Fee rates are in parts per 1e9. */
export const DLMM_FEE_PRECISION = 1_000_000_000n;
/** The program caps base plus variable fee at 10%. */
export const DLMM_MAX_FEE_RATE = 100_000_000n;
export const DLMM_BASIS_POINT_MAX = 10_000n;
/** |bin id| at or above this has no Q64.64 price in the program. */
export const DLMM_MAX_EXPONENTIAL = 0x80000;
/** PairStatus::Enabled. */
export const DLMM_PAIR_STATUS_ENABLED = 0;

/** The LbPair StaticParameters and VariableParameters a fee needs (lb_clmm 0.12.0 IDL offsets). */
export interface DlmmFeeParameters {
  baseFactor: number;
  filterPeriod: number;
  decayPeriod: number;
  reductionFactor: number;
  variableFeeControl: number;
  maxVolatilityAccumulator: number;
  baseFeePowerFactor: number;
  volatilityAccumulator: number;
  volatilityReference: number;
  indexReference: number;
  lastUpdateTimestamp: bigint;
}

/** One decoded bin. Amounts are raw token units. */
export interface DlmmBin {
  binId: number;
  amountX: bigint;
  amountY: bigint;
}

export type DlmmSwapDirection = "xToY" | "yToX";

export interface DlmmQuoteRequest {
  pair: Pick<MeteoraLbPair, "activeId" | "binStep" | "status">;
  fees: DlmmFeeParameters;
  /** The bins the walk may use, in any order. Each bin id at most once. */
  bins: readonly DlmmBin[];
  /** Exact input, raw units of X (`xToY`) or Y (`yToX`), fee included. */
  amountIn: bigint;
  direction: DlmmSwapDirection;
  /** Cluster unix time the swap would see. The variable fee depends on it. */
  nowUnixSeconds: bigint;
}

export interface DlmmFeeRates {
  base: bigint;
  variable: bigint;
  /** min(base + variable, DLMM_MAX_FEE_RATE). */
  total: bigint;
}

export interface DlmmBinFill {
  binId: number;
  /** Q64.64 raw Y per raw X. */
  price: bigint;
  /** Input the bin took, fee included. */
  amountIn: bigint;
  amountOut: bigint;
  fee: bigint;
  volatilityAccumulator: number;
  feeRates: DlmmFeeRates;
}

export interface DlmmQuote {
  direction: DlmmSwapDirection;
  amountIn: bigint;
  amountOut: bigint;
  /** Venue fee in the input token (LP plus protocol share). */
  fee: bigint;
  /** Bins that traded, in walk order. Empty bins that were crossed are not listed. */
  fills: DlmmBinFill[];
  /** Active bin after the swap. */
  endActiveId: number;
}

export class DlmmQuoteError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "DlmmQuoteError";
  }
}

/** The supplied bins ran out before the input was used up. No partial quote is returned. */
export class DlmmInsufficientLiquidityError extends DlmmQuoteError {
  public constructor(
    public readonly nextBinId: number,
    public readonly amountInRemaining: bigint,
  ) {
    super("insufficient decoded liquidity: bin " + nextBinId + " was not supplied, " + amountInRemaining + " input left");
    this.name = "DlmmInsufficientLiquidityError";
  }
}

function u16(data: Uint8Array, offset: number): number {
  return (data[offset] as number) | ((data[offset + 1] as number) << 8);
}

function u32(data: Uint8Array, offset: number): number {
  return (((data[offset] as number) | ((data[offset + 1] as number) << 8) | ((data[offset + 2] as number) << 16) | ((data[offset + 3] as number) << 24)) >>> 0);
}

function i32(data: Uint8Array, offset: number): number {
  return u32(data, offset) | 0;
}

function i64(data: Uint8Array, offset: number): bigint {
  let value = 0n;
  for (let i = 7; i >= 0; i -= 1) value = (value << 8n) | BigInt(data[offset + i] as number);
  return value >= 2n ** 63n ? value - 2n ** 64n : value;
}

/** Reads the fee parameters from a raw 904-byte LbPair account. */
export function decodeDlmmFeeParameters(data: Uint8Array): DlmmFeeParameters {
  if (data.length !== LB_PAIR_SIZE) throw new DlmmDecodeError("LbPair must be 904 bytes, got " + data.length);
  let disc = "";
  for (let i = 0; i < 8; i += 1) disc += (data[i] as number).toString(16).padStart(2, "0");
  if (disc !== LB_PAIR_DISCRIMINATOR) throw new DlmmDecodeError("Not a Meteora DLMM LbPair account");
  return {
    baseFactor: u16(data, 8),
    filterPeriod: u16(data, 10),
    decayPeriod: u16(data, 12),
    reductionFactor: u16(data, 14),
    variableFeeControl: u32(data, 16),
    maxVolatilityAccumulator: u32(data, 20),
    baseFeePowerFactor: data[34] as number,
    volatilityAccumulator: u32(data, 40),
    volatilityReference: u32(data, 44),
    indexReference: i32(data, 48),
    lastUpdateTimestamp: i64(data, 56),
  };
}

function checkU64(value: bigint, what: string): bigint {
  if (value < 0n || value > U64_MAX) throw new DlmmQuoteError(what + " does not fit in u64");
  return value;
}

function checkU128(value: bigint, what: string): bigint {
  if (value > U128_MAX) throw new DlmmQuoteError(what + " overflows u128");
  return value;
}

function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

function requireInteger(value: number, min: number, max: number, what: string): number {
  if (!Number.isInteger(value) || value < min || value > max) throw new DlmmQuoteError(what + " must be an integer in " + min + ".." + max);
  return value;
}

/**
 * The squaring ladder of one bin step: entry `bit` is (1 / base)^(2^bit) in Q64.64, base = 1 + binStep/10,000.
 * It depends only on the bin step, so one ladder serves a whole quote. 19 entries cover every |bin id| below
 * DLMM_MAX_EXPONENTIAL (2^19). base > 1 always here, so 1/base is squared: the products stay below 2^128.
 */
function squaresFor(binStep: number): bigint[] {
  const base = ONE + (BigInt(binStep) << SCALE_OFFSET) / DLMM_BASIS_POINT_MAX;
  let squared = U128_MAX / base;
  const squares = [squared];
  while (squares.length < 19) {
    squared = (squared * squared) >> SCALE_OFFSET;
    squares.push(squared);
  }
  return squares;
}

/**
 * Price of a range-checked, non-zero bin id from `squaresFor(binStep)`. An id outside the range would lose
 * its high bits and get a wrong price, so callers check it first.
 */
function priceAt(binId: number, binStep: number, squares: readonly bigint[]): bigint {
  const exp = Math.abs(binId);
  let result = ONE;
  for (let bit = 0; bit < squares.length; bit += 1) {
    if ((exp & (1 << bit)) !== 0) result = (result * (squares[bit] as bigint)) >> SCALE_OFFSET;
  }
  if (result === 0n) throw new DlmmQuoteError("bin " + binId + " has no representable price at bin step " + binStep);
  // `result` is (1 / base)^|id|: already the price below bin 0, its inverse above.
  return binId < 0 ? result : U128_MAX / result;
}

/** Bin price, Q64.64 raw Y per raw X, as the program's `get_price_from_id` computes it. */
export function dlmmBinPrice(binId: number, binStep: number): bigint {
  requireInteger(binId, -(DLMM_MAX_EXPONENTIAL - 1), DLMM_MAX_EXPONENTIAL - 1, "binId");
  requireInteger(binStep, 1, 0xffff, "binStep");
  return binId === 0 ? ONE : priceAt(binId, binStep, squaresFor(binStep));
}

/** Base, variable and capped total fee rate (parts per 1e9) at a volatility accumulator. */
export function dlmmFeeRates(fees: DlmmFeeParameters, binStep: number, volatilityAccumulator: number): DlmmFeeRates {
  const step = BigInt(binStep);
  const base = checkU128(BigInt(fees.baseFactor) * step * 10n * 10n ** BigInt(fees.baseFeePowerFactor), "base fee rate");
  let variable = 0n;
  if (fees.variableFeeControl > 0) {
    const scaled = BigInt(volatilityAccumulator) * step;
    variable = ceilDiv(checkU128(BigInt(fees.variableFeeControl) * scaled * scaled, "variable fee"), 100_000_000_000n);
  }
  const sum = base + variable;
  return { base, variable, total: sum < DLMM_MAX_FEE_RATE ? sum : DLMM_MAX_FEE_RATE };
}

/** Fee to add on top of an amount that excludes it (the program's `compute_fee`). */
function feeOnTop(amount: bigint, rate: bigint): bigint {
  return checkU64(ceilDiv(amount * rate, DLMM_FEE_PRECISION - rate), "fee");
}

/** Fee inside an amount that includes it (the program's `compute_fee_from_amount`). */
function feeInside(amountWithFee: bigint, rate: bigint): bigint {
  return checkU64(ceilDiv(amountWithFee * rate, DLMM_FEE_PRECISION), "fee");
}

function validateFees(fees: DlmmFeeParameters): void {
  requireInteger(fees.baseFactor, 0, 0xffff, "baseFactor");
  requireInteger(fees.filterPeriod, 0, 0xffff, "filterPeriod");
  requireInteger(fees.decayPeriod, 0, 0xffff, "decayPeriod");
  requireInteger(fees.reductionFactor, 0, 0xffff, "reductionFactor");
  requireInteger(fees.variableFeeControl, 0, 0xffffffff, "variableFeeControl");
  requireInteger(fees.maxVolatilityAccumulator, 0, 0xffffffff, "maxVolatilityAccumulator");
  requireInteger(fees.baseFeePowerFactor, 0, 0xff, "baseFeePowerFactor");
  requireInteger(fees.volatilityAccumulator, 0, 0xffffffff, "volatilityAccumulator");
  requireInteger(fees.volatilityReference, 0, 0xffffffff, "volatilityReference");
  requireInteger(fees.indexReference, -0x80000000, 0x7fffffff, "indexReference");
  if (typeof fees.lastUpdateTimestamp !== "bigint") throw new DlmmQuoteError("lastUpdateTimestamp must be a bigint");
}

/** Walks the supplied bins from the active bin and returns the exact-in quote. */
export function quoteDlmmExactIn(request: DlmmQuoteRequest): DlmmQuote {
  const { pair, fees, direction, amountIn, nowUnixSeconds } = request;
  if (direction !== "xToY" && direction !== "yToX") throw new DlmmQuoteError("direction must be xToY or yToX");
  if (typeof amountIn !== "bigint" || amountIn <= 0n || amountIn > U64_MAX) throw new DlmmQuoteError("amountIn must be a positive u64");
  if (typeof nowUnixSeconds !== "bigint") throw new DlmmQuoteError("nowUnixSeconds must be a bigint");
  if (pair.status !== DLMM_PAIR_STATUS_ENABLED) throw new DlmmQuoteError("pair status " + pair.status + " is not enabled");
  requireInteger(pair.binStep, 1, 0xffff, "binStep");
  requireInteger(pair.activeId, -0x80000000, 0x7fffffff, "activeId");
  validateFees(fees);

  // Keys are always integers, so no lookup can reach an Object.prototype property.
  const bins: Record<number, DlmmBin | undefined> = {};
  for (const bin of request.bins) {
    requireInteger(bin.binId, -0x80000000, 0x7fffffff, "binId");
    if (typeof bin.amountX !== "bigint" || typeof bin.amountY !== "bigint") throw new DlmmQuoteError("bin " + bin.binId + " amounts must be bigints");
    checkU64(bin.amountX, "bin " + bin.binId + " amountX");
    checkU64(bin.amountY, "bin " + bin.binId + " amountY");
    if (bins[bin.binId] !== undefined) throw new DlmmQuoteError("bin " + bin.binId + " was supplied twice");
    bins[bin.binId] = bin;
  }

  // update_references: once per swap, before the walk.
  let indexReference = fees.indexReference;
  let volatilityReference = BigInt(fees.volatilityReference);
  const elapsed = nowUnixSeconds - fees.lastUpdateTimestamp;
  if (elapsed >= BigInt(fees.filterPeriod)) {
    indexReference = pair.activeId;
    if (elapsed < BigInt(fees.decayPeriod)) {
      const product = BigInt(fees.volatilityAccumulator) * BigInt(fees.reductionFactor);
      if (product > U32_MAX) throw new DlmmQuoteError("volatility reference overflows u32");
      volatilityReference = product / DLMM_BASIS_POINT_MAX;
    } else {
      volatilityReference = 0n;
    }
  }
  const maxVolatility = BigInt(fees.maxVolatilityAccumulator);

  const xToY = direction === "xToY";
  let activeId = pair.activeId;
  let remaining = amountIn;
  let amountOut = 0n;
  let feeTotal = 0n;
  const fills: DlmmBinFill[] = [];
  let squares: readonly bigint[] | undefined;

  while (remaining > 0n) {
    const bin = bins[activeId];
    if (bin === undefined) throw new DlmmInsufficientLiquidityError(activeId, remaining);
    // update_volatility_accumulator: runs for every bin visited, empty or not.
    const distance = BigInt(Math.abs(indexReference - activeId));
    const accumulator = volatilityReference + distance * DLMM_BASIS_POINT_MAX;
    const volatilityAccumulator = Number(accumulator < maxVolatility ? accumulator : maxVolatility);
    const maxOut = xToY ? bin.amountY : bin.amountX;
    if (maxOut > 0n) {
      // dlmmBinPrice, with the ladder kept for the rest of this quote. The id range is checked for every bin.
      requireInteger(activeId, -(DLMM_MAX_EXPONENTIAL - 1), DLMM_MAX_EXPONENTIAL - 1, "binId");
      squares ??= squaresFor(pair.binStep);
      const price = activeId === 0 ? ONE : priceAt(activeId, pair.binStep, squares);
      const feeRates = dlmmFeeRates(fees, pair.binStep, volatilityAccumulator);
      const maxInBeforeFee = checkU64(xToY ? ceilDiv(maxOut << SCALE_OFFSET, price) : ceilDiv(maxOut * price, ONE), "bin " + activeId + " max input");
      const maxFee = feeOnTop(maxInBeforeFee, feeRates.total);
      const maxIn = checkU64(maxInBeforeFee + maxFee, "bin " + activeId + " max input with fee");
      let takenIn: bigint;
      let givenOut: bigint;
      let fee: bigint;
      if (remaining > maxIn) {
        takenIn = maxIn;
        givenOut = maxOut;
        fee = maxFee;
      } else {
        takenIn = remaining;
        fee = feeInside(remaining, feeRates.total);
        const afterFee = remaining - fee;
        const out = checkU64(xToY ? (afterFee * price) >> SCALE_OFFSET : (afterFee << SCALE_OFFSET) / price, "bin " + activeId + " output");
        givenOut = out < maxOut ? out : maxOut;
      }
      remaining -= takenIn;
      amountOut = checkU64(amountOut + givenOut, "total output");
      feeTotal = checkU64(feeTotal + fee, "total fee");
      fills.push({ binId: activeId, price, amountIn: takenIn, amountOut: givenOut, fee, volatilityAccumulator, feeRates });
    }
    if (remaining > 0n) activeId += xToY ? -1 : 1;
  }

  return { direction, amountIn, amountOut, fee: feeTotal, fills, endActiveId: activeId };
}
