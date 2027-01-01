import { createHash } from "node:crypto";
import { isProxy } from "node:util/types";
import { findProgramAddress, NATIVE_SOL_MINT, PublicKey, SYSTEM_PROGRAM } from "@bark/solana";
import type { DbcQuotePool } from "./index.js";

/**
 * Meteora Dynamic Bonding Curve (bags.fm) exact-in quotes on the virtual curve, from a decoded VirtualPool and the
 * pool's config. Read-only: no network, no transaction, no signing.
 *
 * Where the math comes from. The DBC program source is under Meteora's non-commercial licence, so it is neither
 * used nor copied (6 Dec #6). This is an independent bigint implementation of the swap-quote arithmetic in the
 * MIT-licensed @meteora-ag/dynamic-bonding-curve-sdk 2.0.1 (src/math/swapQuote.ts, curve.ts, feeMath.ts,
 * feeAmount.ts, safeMath.ts, poolFees/feeScheduler.ts and dynamicFee.ts), the same tarball the IDL excerpt in
 * ../idl comes from. The SDK documents each step as the program's. Parity with the deployed program is not
 * verified here (OPEN F6-14): no recorded DBC trade has been replayed.
 *
 * The curve. PoolConfig.curve holds up to 20 points (sqrt_price, liquidity); the program stops at the first
 * point with a zero field. The range from sqrt_start_price to point 0 has point 0's liquidity, and the range
 * above point i up to point i + 1 has point i + 1's liquidity. Prices are Q64.64 square roots.
 *   - buy (quote in): walk up from the pool's sqrt_price, never past migration_sqrt_price. A segment takes
 *     ceil(L x (upper - lower) / 2^128) quote; a part segment moves the price to sqrt + floor(in x 2^128 / L)
 *     and pays floor(L x (next - sqrt) / (sqrt x next)) base.
 *   - sell (base in): walk down, never below sqrt_start_price. A segment takes
 *     ceil(L x (upper - lower) / (upper x lower)) base; a part segment moves the price to
 *     ceil(L x sqrt / (L + in x sqrt)) and pays floor(L x (sqrt - next) / 2^128) quote.
 *   - Exact-in only: input the curve cannot take refuses the quote (the program's InsufficientLiquidity),
 *     as does a pool whose quote_reserve has reached migration_quote_threshold (PoolIsCompleted).
 *
 * Fees, all from the config. Numerator over 1e9: the fee scheduler's base fee (linear or exponential, by the
 * period since activation_point) plus the dynamic fee from the pool's stored volatility_accumulator, capped
 * at 990,000,000. The fee on an amount is ceil(amount x numerator / 1e9). collect_fee_mode 0 takes it from a
 * buy's quote input, 1 from a buy's base output; a sell always pays it from its quote output. The protocol
 * takes floor(20% of the fee); the rest is the trading fee that the config splits between partner and
 * creator (that split is not computed here). Bark passes no referral account and charges nothing:
 * barkFeeBps is always 0 (zero-fee policy).
 *
 * Refused, never priced as zero or as checked:
 *   - a curve, fee or flag the program does not define (unknown-*), or a config the caller could not read;
 *   - the rate-limiter base fee mode, a Token-2022 quote mint, and a base mint whose Token-2022 transfer fee is
 *     not zero or was not read (pool_type 1 needs the caller's read of the mint);
 *   - a pool before its activation point (conservative: the program's own check is not verified here);
 *   - a migrated pool, and a pool whose state the curve cannot hold.
 * The first-swap minimum fee only applies to a swap bundled with initialize_pool, which this quote is not.
 * quoteDbcBoundedExactIn adds the minimum output for a slippage tolerance. This module builds no instruction.
 */

/** Fee numerators are over 1e9. */
export const DBC_FEE_DENOMINATOR = 1_000_000_000n;
/** The program caps the base plus dynamic fee numerator at 99%. */
export const DBC_MAX_FEE_NUMERATOR = 990_000_000n;
/** PoolConfig.curve has 20 stored points. */
export const DBC_MAX_CURVE_POINTS = 20;

const U16_MAX = 0xffffn;
const U32_MAX = 0xffff_ffffn;
const U64_MAX = 0xffff_ffff_ffff_ffffn;
const U128_MAX = (1n << 128n) - 1n;
const ONE_Q64 = 1n << 64n;
const BASIS_POINTS = 10_000n;
const PROTOCOL_FEE_PERCENT = 20n;
const DYNAMIC_FEE_SCALING = 100_000_000_000n;

/** BaseFeeConfig.base_fee_mode. */
const FEE_SCHEDULER_LINEAR = 0;
const FEE_SCHEDULER_EXPONENTIAL = 1;
const RATE_LIMITER = 2;

/** One stored PoolConfig.curve point. */
export interface DbcCurvePoint {
  sqrtPrice: bigint;
  liquidity: bigint;
}

/** PoolConfig.pool_fees.base_fee. For the fee scheduler the three factors are its period count, period length and reduction. */
export interface DbcBaseFeeConfig {
  cliffFeeNumerator: bigint;
  /** first_factor (u16): number_of_period. */
  firstFactor: bigint;
  /** second_factor (u64): period_frequency, in the units of the config's activation_type. */
  secondFactor: bigint;
  /** third_factor (u64): reduction_factor, per period (linear: numerator units; exponential: basis points). */
  thirdFactor: bigint;
  /** 0 fee scheduler linear, 1 fee scheduler exponential, 2 rate limiter. */
  baseFeeMode: number;
}

/** PoolConfig.pool_fees.dynamic_fee: the fields the fee reads. */
export interface DbcDynamicFeeConfig {
  /** 0 off, 1 on. */
  initialized: number;
  /** bin_step (u16). */
  binStep: bigint;
  /** variable_fee_control (u32). */
  variableFeeControl: bigint;
}

/** PoolConfig fields the quote reads, as the caller decoded them from the pool's config account. */
export interface DbcQuoteConfig {
  /** The config account address. It must equal the pool's config field. */
  address: string;
  /** 0 fees in the quote token, 1 fees in the output token. */
  collectFeeMode: number;
  /** 0 slot, 1 unix timestamp. */
  activationType: number;
  /** 0 SPL Token quote mint, 1 Token-2022. */
  quoteTokenFlag: number;
  migrationQuoteThreshold: bigint;
  migrationSqrtPrice: bigint;
  sqrtStartPrice: bigint;
  /** The stored points; unused points are all zero and come after the used ones. */
  curve: readonly DbcCurvePoint[];
  baseFee: DbcBaseFeeConfig;
  dynamicFee: DbcDynamicFeeConfig;
}

export interface DbcQuoteRequest {
  pool: DbcQuotePool;
  /** null when the config account could not be read: the quote is then refused, never priced. */
  config: DbcQuoteConfig | null;
  /** Buy: quote in, base out. Sell: base in, quote out. */
  side: "buy" | "sell";
  /** In token base units, before any fee. */
  amountIn: bigint;
  /** The chain clock. The config's activation_type picks which one the fee scheduler reads. */
  clock: { slot: bigint; unixTimestamp: bigint };
  /**
   * The base mint's Token-2022 transfer fee this epoch, as the caller read the mint: "none" (no TransferFeeConfig,
   * or a zero fee), "charged" (a non-zero fee), or null (not read). Only a Token-2022 base mint (pool_type 1)
   * needs it.
   */
  baseTransferFee: "none" | "charged" | null;
}

export type DbcQuoteErrorCode =
  /** No config, or a config field that is not of the type and range the account stores. */
  | "unknown-config"
  /** The config is not the pool's (its address differs from pool.config). */
  | "config-mismatch"
  /** Curve points out of order, used points after an unused one, more than 20 points, or prices outside the curve. */
  | "unknown-curve"
  | "unknown-collect-fee-mode"
  | "unknown-activation-type"
  | "unknown-base-fee-mode"
  /** The rate limiter: a program mode this quote does not price. */
  | "unsupported-base-fee-mode"
  /** A fee factor outside its stored width, a cliff fee at or above 1e9, or a dynamic fee flag other than 0 or 1. */
  | "unknown-fee-config"
  /** A Token-2022 quote mint. */
  | "unsupported-quote-token"
  | "unknown-quote-token"
  | "unknown-pool-type"
  /** A Token-2022 base mint whose transfer fee the caller did not read. */
  | "unknown-transfer-fee"
  /** A non-zero transfer fee on the base mint. */
  | "unsupported-transfer-fee"
  /** A pool field that is not of the stored type, or a price outside the config's curve. */
  | "invalid-pool"
  | "migrated"
  /** quote_reserve has reached migration_quote_threshold. */
  | "curve-complete"
  /** The clock is before the pool's activation point. */
  | "not-activated"
  /** The program's fee arithmetic would fail at this period (a linear fee below 0, an exponential fee of 0). */
  | "fee-math-error"
  | "invalid-amount"
  | "zero-amount"
  /** The curve cannot take the whole input: a buy past migration_sqrt_price or a sell below sqrt_start_price. */
  | "exceeds-curve"
  /** The output would be more than the pool's reserve of that token. */
  | "exceeds-reserve"
  /** An amount above u64 or a price above u128 on the way. */
  | "overflow"
  /** The trader would receive nothing. */
  | "zero-output";

export interface DbcQuoteError {
  code: DbcQuoteErrorCode;
  message: string;
}

/** The venue fee of one trade. */
export interface DbcFeeSplit {
  /** The token the fee is paid in. */
  token: "quote" | "base";
  /** Base plus dynamic fee numerator over 1e9. */
  numerator: bigint;
  total: bigint;
  /** floor(20% of total). */
  protocol: bigint;
  /** total - protocol: the partner and creator share. */
  trading: bigint;
  /** Bark passes no referral account. */
  referral: 0n;
}

export interface DbcQuote {
  side: "buy" | "sell";
  /** What leaves the trader: quote for a buy, base for a sell. */
  amountIn: bigint;
  /** What enters the curve: amountIn less a fee taken from the input. */
  curveAmountIn: bigint;
  /** What the curve pays before a fee taken from the output. */
  curveAmountOut: bigint;
  /** What the trader receives: base for a buy, quote for a sell. */
  amountOut: bigint;
  /** The pool's sqrt_price after the trade. */
  nextSqrtPrice: bigint;
  fee: DbcFeeSplit;
  barkFeeBps: 0;
  /** "not-applicable" for an SPL Token base mint; "none" when the caller read no transfer fee on a Token-2022 one. */
  baseTransferFee: "not-applicable" | "none";
}

export type DbcQuoteResult = { ok: true; quote: DbcQuote } | { ok: false; error: DbcQuoteError };

type Refusal = { ok: false; error: DbcQuoteError };
type Walk = { ok: true; out: bigint; next: bigint } | Refusal;

function refuse(code: DbcQuoteErrorCode, message: string): Refusal {
  return { ok: false, error: { code, message } };
}

function isUint(value: unknown, max: bigint): value is bigint {
  return typeof value === "bigint" && value >= 0n && value <= max;
}

/** @internal The denominator is positive and the numerator is not negative. */
export function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

function min(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

/** The used points: the program stops at the first point with a zero field; every later point must be all zero. */
function liveCurve(config: DbcQuoteConfig): DbcCurvePoint[] | Refusal {
  const curve = config.curve;
  if (!Array.isArray(curve) || curve.length === 0 || curve.length > DBC_MAX_CURVE_POINTS) {
    return refuse("unknown-curve", "the curve must have 1 to " + DBC_MAX_CURVE_POINTS + " stored points");
  }
  const live: DbcCurvePoint[] = [];
  let ended = false;
  let previous = config.sqrtStartPrice;
  for (const point of curve) {
    if (point === null || typeof point !== "object" || !isUint(point.sqrtPrice, U128_MAX) || !isUint(point.liquidity, U128_MAX)) {
      return refuse("unknown-curve", "a curve point is not two u128 bigints");
    }
    if (point.sqrtPrice === 0n && point.liquidity === 0n) {
      ended = true;
      continue;
    }
    if (ended || point.sqrtPrice === 0n || point.liquidity === 0n) {
      return refuse("unknown-curve", "a used curve point comes after an unused one, or has one zero field");
    }
    if (point.sqrtPrice <= previous) {
      return refuse("unknown-curve", "curve prices must rise strictly from sqrt_start_price");
    }
    previous = point.sqrtPrice;
    live.push(point);
  }
  if (live.length === 0) return refuse("unknown-curve", "the curve has no used point");
  if (config.migrationSqrtPrice <= config.sqrtStartPrice || config.migrationSqrtPrice > previous) {
    return refuse("unknown-curve", "migration_sqrt_price must be above sqrt_start_price and at most the last curve price");
  }
  return live;
}

/** Avoid coercion hooks on malformed caller data. */
function flagText(value: unknown): string {
  return typeof value === "number" ? String(value) : "unknown";
}

function configProblem(config: DbcQuoteConfig | null, pool: PricingPool): Refusal | null {
  if (config === null || typeof config !== "object") return refuse("unknown-config", "no config was supplied");
  if (typeof config.address !== "string" || config.address !== pool.config) {
    return refuse("config-mismatch", "the config is not the pool's config account");
  }
  const prices: [string, unknown][] = [
    ["sqrtStartPrice", config.sqrtStartPrice],
    ["migrationSqrtPrice", config.migrationSqrtPrice],
  ];
  for (const [name, value] of prices) {
    if (!isUint(value, U128_MAX) || value === 0n) return refuse("unknown-config", name + " must be a non-zero u128 bigint");
  }
  if (!isUint(config.migrationQuoteThreshold, U64_MAX) || config.migrationQuoteThreshold === 0n) {
    return refuse("unknown-config", "migrationQuoteThreshold must be a non-zero u64 bigint");
  }
  if (config.collectFeeMode !== 0 && config.collectFeeMode !== 1) {
    return refuse("unknown-collect-fee-mode", "collect_fee_mode " + flagText(config.collectFeeMode) + " is not 0 or 1");
  }
  if (config.activationType !== 0 && config.activationType !== 1) {
    return refuse("unknown-activation-type", "activation_type " + flagText(config.activationType) + " is not 0 or 1");
  }
  if (config.quoteTokenFlag === 1) return refuse("unsupported-quote-token", "a Token-2022 quote mint is not quoted");
  if (config.quoteTokenFlag !== 0) {
    return refuse("unknown-quote-token", "quote_token_flag " + flagText(config.quoteTokenFlag) + " is not 0 or 1");
  }

  const baseFee = config.baseFee;
  if (baseFee === null || typeof baseFee !== "object") return refuse("unknown-config", "no base fee config was supplied");
  if (baseFee.baseFeeMode === RATE_LIMITER) return refuse("unsupported-base-fee-mode", "the rate-limiter base fee is not quoted");
  if (baseFee.baseFeeMode !== FEE_SCHEDULER_LINEAR && baseFee.baseFeeMode !== FEE_SCHEDULER_EXPONENTIAL) {
    return refuse("unknown-base-fee-mode", "base_fee_mode " + flagText(baseFee.baseFeeMode) + " is not 0, 1 or 2");
  }
  if (!isUint(baseFee.cliffFeeNumerator, DBC_FEE_DENOMINATOR - 1n)) {
    return refuse("unknown-fee-config", "cliffFeeNumerator must be a bigint below 1e9");
  }
  if (!isUint(baseFee.firstFactor, U16_MAX) || !isUint(baseFee.secondFactor, U64_MAX) || !isUint(baseFee.thirdFactor, U64_MAX)) {
    return refuse("unknown-fee-config", "the base fee factors must be a u16, a u64 and a u64 bigint");
  }
  const dynamicFee = config.dynamicFee;
  if (dynamicFee === null || typeof dynamicFee !== "object") return refuse("unknown-config", "no dynamic fee config was supplied");
  if (dynamicFee.initialized !== 0 && dynamicFee.initialized !== 1) {
    return refuse("unknown-fee-config", "dynamic fee initialized " + flagText(dynamicFee.initialized) + " is not 0 or 1");
  }
  if (!isUint(dynamicFee.binStep, U16_MAX) || !isUint(dynamicFee.variableFeeControl, U32_MAX)) {
    return refuse("unknown-fee-config", "the dynamic fee bin step and control must be a u16 and a u32 bigint");
  }
  return null;
}

function poolProblem(pool: PricingPool, baseTransferFee: DbcQuoteRequest["baseTransferFee"]): Refusal | null {
  if (pool === null || typeof pool !== "object") return refuse("invalid-pool", "no pool was supplied");
  const fields: [string, unknown, bigint][] = [
    ["baseReserve", pool.baseReserve, U64_MAX],
    ["quoteReserve", pool.quoteReserve, U64_MAX],
    ["activationPoint", pool.activationPoint, U64_MAX],
    ["sqrtPrice", pool.sqrtPrice, U128_MAX],
    ["volatilityAccumulator", pool.volatilityAccumulator, U128_MAX],
  ];
  for (const [name, value, max] of fields) {
    if (!isUint(value, max)) return refuse("invalid-pool", "pool." + name + " is not a bigint of its stored width");
  }
  if (typeof pool.isMigrated !== "boolean") return refuse("invalid-pool", "pool.isMigrated is not a boolean");
  if (pool.poolType !== 0 && pool.poolType !== 1) {
    return refuse("unknown-pool-type", "pool_type " + flagText(pool.poolType) + " is not 0 or 1");
  }
  if (baseTransferFee === "charged") return refuse("unsupported-transfer-fee", "a base mint transfer fee is not quoted");
  if (pool.poolType === 1 && baseTransferFee !== "none") {
    return refuse("unknown-transfer-fee", "a Token-2022 base mint needs the caller's read of its transfer fee");
  }
  if (baseTransferFee !== null && baseTransferFee !== "none") {
    return refuse("unknown-transfer-fee", "baseTransferFee must be \"none\", \"charged\" or null");
  }
  return null;
}

/** (x * y) >> 64 with the program's u128 bound on the product. */
function mulQ64(x: bigint, y: bigint): bigint | null {
  const product = x * y;
  return product > U128_MAX ? null : product >> 64n;
}

/** The program's Q64 power; null where the program errors. A base at or above 1 is inverted through u128::MAX. */
function powQ64(base: bigint, exponent: bigint): bigint | null {
  if (exponent === 0n) return ONE_Q64;
  let invert = false;
  let squared: bigint | null = base;
  if (squared >= ONE_Q64) {
    squared = U128_MAX / squared;
    invert = true;
  }
  let result: bigint | null = ONE_Q64;
  for (let remaining = exponent; remaining > 0n; remaining >>= 1n) {
    if ((remaining & 1n) === 1n) {
      result = mulQ64(result, squared);
      if (result === null) return null;
    }
    squared = mulQ64(squared, squared);
    if (squared === null) return null;
  }
  if (result === 0n) return null;
  return invert ? U128_MAX / result : result;
}

/** The fee scheduler's base fee numerator at `point`; null where the program's arithmetic fails. @internal */
export function baseFeeNumerator(fee: DbcBaseFeeConfig, point: bigint, activationPoint: bigint): bigint | null {
  const cliff = fee.cliffFeeNumerator;
  if (fee.secondFactor === 0n) return cliff;
  const period = min((point - activationPoint) / fee.secondFactor, fee.firstFactor);
  if (fee.baseFeeMode === FEE_SCHEDULER_LINEAR) {
    const reduction = period * fee.thirdFactor;
    return reduction > cliff ? null : cliff - reduction;
  }
  if (period === 0n) return cliff;
  const step = (fee.thirdFactor << 64n) / BASIS_POINTS;
  if (step > ONE_Q64) return null;
  const factor = powQ64(ONE_Q64 - step, period);
  return factor === null ? null : (cliff * factor) / ONE_Q64;
}

/** ceil((accumulator x bin_step)^2 x variable_fee_control / 1e11), or 0 when the dynamic fee is off. @internal */
export function variableFeeNumerator(fee: DbcDynamicFeeConfig, accumulator: bigint): bigint {
  if (fee.initialized === 0) return 0n;
  const scaled = accumulator * fee.binStep;
  return ceilDiv(scaled * scaled * fee.variableFeeControl, DYNAMIC_FEE_SCALING);
}

/** @internal Base delta between two sqrt prices: L x (upper - lower) / (upper x lower). */
export function baseDelta(lower: bigint, upper: bigint, liquidity: bigint, roundUp: boolean): bigint {
  const numerator = liquidity * (upper - lower);
  const denominator = lower * upper;
  return roundUp ? ceilDiv(numerator, denominator) : numerator / denominator;
}

/** @internal Quote delta between two sqrt prices: L x (upper - lower) / 2^128. */
export function quoteDelta(lower: bigint, upper: bigint, liquidity: bigint, roundUp: boolean): bigint {
  const product = liquidity * (upper - lower);
  return roundUp ? ceilDiv(product, 1n << 128n) : product >> 128n;
}

/** Buy: walk quote input up the curve, never past `stop`. */
function walkUp(live: readonly DbcCurvePoint[], sqrtPrice: bigint, amountIn: bigint, stop: bigint): Walk {
  let out = 0n;
  let sqrt = sqrtPrice;
  let left = amountIn;
  for (const point of live) {
    const reference = min(stop, point.sqrtPrice);
    if (reference <= sqrt) continue;
    const capacity = quoteDelta(sqrt, reference, point.liquidity, true);
    if (left < capacity) {
      const next = sqrt + (left << 128n) / point.liquidity;
      out += baseDelta(sqrt, next, point.liquidity, false);
      if (out > U64_MAX) return refuse("overflow", "the base output is above u64");
      return { ok: true, out, next };
    }
    out += baseDelta(sqrt, reference, point.liquidity, false);
    if (out > U64_MAX) return refuse("overflow", "the base output is above u64");
    sqrt = reference;
    left -= capacity;
    if (sqrt === stop) break;
  }
  if (left !== 0n) return refuse("exceeds-curve", "the buy would move the price past migration_sqrt_price");
  return { ok: true, out, next: sqrt };
}

/** ceil(L x sqrt / (L + amount x sqrt)): the sqrt price after `amount` base enters a segment. @internal */
export function priceAfterBaseIn(sqrt: bigint, liquidity: bigint, amount: bigint): bigint {
  return amount === 0n ? sqrt : ceilDiv(liquidity * sqrt, liquidity + amount * sqrt);
}

/** Sell: walk base input down the curve, never below sqrt_start_price. */
function walkDown(live: readonly DbcCurvePoint[], sqrtPrice: bigint, amountIn: bigint, start: bigint): Walk {
  let out = 0n;
  let sqrt = sqrtPrice;
  let left = amountIn;
  for (let i = live.length - 2; i >= 0; i -= 1) {
    const lower = (live[i] as DbcCurvePoint).sqrtPrice;
    const liquidity = (live[i + 1] as DbcCurvePoint).liquidity;
    if (lower >= sqrt) continue;
    const capacity = baseDelta(lower, sqrt, liquidity, true);
    if (left < capacity) {
      const next = priceAfterBaseIn(sqrt, liquidity, left);
      out += quoteDelta(next, sqrt, liquidity, false);
      if (out > U64_MAX) return refuse("overflow", "the quote output is above u64");
      return { ok: true, out, next };
    }
    out += quoteDelta(lower, sqrt, liquidity, false);
    if (out > U64_MAX) return refuse("overflow", "the quote output is above u64");
    sqrt = lower;
    left -= capacity;
  }
  if (left === 0n) return { ok: true, out, next: sqrt };
  // The first segment runs down to sqrt_start_price. Past it, the price stops there and the segment takes
  // only the base that move needs; the exact-in trade fails if any input is then left.
  const liquidity = (live[0] as DbcCurvePoint).liquidity;
  let next = priceAfterBaseIn(sqrt, liquidity, left);
  if (next < start) {
    const used = baseDelta(start, sqrt, liquidity, true);
    if (used > U64_MAX) return refuse("overflow", "the base the curve takes is above u64");
    if (used > left) return refuse("exceeds-curve", "the sell would move the price below sqrt_start_price");
    next = start;
    left -= used;
  } else {
    left = 0n;
  }
  out += quoteDelta(next, sqrt, liquidity, false);
  if (out > U64_MAX) return refuse("overflow", "the quote output is above u64");
  if (left !== 0n) return refuse("exceeds-curve", "the sell would move the price below sqrt_start_price");
  return { ok: true, out, next };
}

/** @internal The fee on an amount that includes it, rounded up. */
export function feeOn(amount: bigint, numerator: bigint): bigint {
  return ceilDiv(amount * numerator, DBC_FEE_DENOMINATOR);
}

const PRICING_POOL_FIELDS = [
  "config", "baseReserve", "quoteReserve", "sqrtPrice", "activationPoint", "poolType", "volatilityAccumulator", "isMigrated",
] as const;
type PricingPool = Pick<DbcQuotePool, typeof PRICING_POOL_FIELDS[number]>;
type PricingFields = Omit<DbcQuoteRequest, "pool" | "amountIn" | "side"> & { pool: PricingPool };

function ownData<T extends object, K extends keyof T>(source: T, key: K): T[K] {
  const field = Object.getOwnPropertyDescriptor(source, key);
  if (!field?.enumerable || !("value" in field)) throw new TypeError("expected own data");
  return field.value;
}

function requireRecord(value: unknown): void {
  if (!value || typeof value !== "object" || isProxy(value) || Array.isArray(value)) throw new TypeError("expected record");
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw new TypeError("expected plain data");
}

/** Copy only the requested fields. The binding requires own data, including at the leaves. */
function pick<T extends object, K extends keyof T>(source: T, keys: readonly K[], strict: boolean): Pick<T, K> {
  if (source === null || typeof source !== "object") return source;
  if (strict) requireRecord(source);
  const copy = {} as Pick<T, K>;
  for (const key of keys) copy[key] = strict ? ownData(source, key) : source[key];
  return copy;
}

/** @internal Capture pricing inputs once per request or ladder. */
export function snapshotDbcPricing(source: PricingFields, strict = false): PricingFields {
  const { pool, config, clock, baseTransferFee } = pick(source, ["pool", "config", "clock", "baseTransferFee"], strict);
  const snapshot = pick(pool, PRICING_POOL_FIELDS, strict);
  const settings = config == null ? config : pick(config, [
    "address", "collectFeeMode", "activationType", "quoteTokenFlag", "migrationQuoteThreshold",
    "migrationSqrtPrice", "sqrtStartPrice", "curve", "baseFee", "dynamicFee",
  ], strict);
  if (settings !== null && typeof settings === "object") {
    settings.baseFee = pick(settings.baseFee, [
      "cliffFeeNumerator", "firstFactor", "secondFactor", "thirdFactor", "baseFeeMode",
    ], strict);
    settings.dynamicFee = pick(settings.dynamicFee, ["initialized", "binStep", "variableFeeControl"], strict);
    const points = settings.curve;
    if (strict && isProxy(points)) throw new TypeError("expected curve data");
    const count = Array.isArray(points) ? points.length : 0;
    const curve: DbcCurvePoint[] = [];
    if (Number.isSafeInteger(count) && count > 0 && count <= DBC_MAX_CURVE_POINTS) {
      for (let i = 0; i < count; ++i) {
        const point = strict ? ownData(points, i) : points[i];
        curve.push(pick(point, ["sqrtPrice", "liquidity"], strict));
      }
    }
    settings.curve = curve;
  }
  return { pool: snapshot, config: settings, clock: pick(clock, ["slot", "unixTimestamp"], strict), baseTransferFee };
}

/** Price an exact-in DBC trade. */
export function quoteDbcExactIn(request: DbcQuoteRequest): DbcQuoteResult {
  if (request === null || typeof request !== "object") return refuse("invalid-amount", "no request was supplied");
  return priceDbcSnapshot({ ...snapshotDbcPricing(request), side: request.side, amountIn: request.amountIn });
}

/** @internal Price only the detached snapshot. */
export function priceDbcSnapshot(request: PricingFields & Pick<DbcQuoteRequest, "side" | "amountIn">): DbcQuoteResult {
  const { pool, config, side, amountIn, clock, baseTransferFee } = request;
  const poolRefusal = poolProblem(pool, baseTransferFee);
  if (poolRefusal !== null) return poolRefusal;
  const configRefusal = configProblem(config, pool);
  if (configRefusal !== null || config === null) return configRefusal ?? refuse("unknown-config", "no config was supplied");
  const live = liveCurve(config);
  if (!Array.isArray(live)) return live;
  if (pool.sqrtPrice < config.sqrtStartPrice || pool.sqrtPrice > config.migrationSqrtPrice) {
    return refuse("invalid-pool", "the pool's sqrt_price is outside the config's curve");
  }
  if (pool.isMigrated) return refuse("migrated", "the pool has migrated; its curve takes no more trades");
  if (pool.quoteReserve >= config.migrationQuoteThreshold) {
    return refuse("curve-complete", "quote_reserve has reached migration_quote_threshold");
  }
  if (side !== "buy" && side !== "sell") return refuse("invalid-amount", "side must be \"buy\" or \"sell\"");
  if (!isUint(amountIn, U64_MAX)) return refuse("invalid-amount", "amountIn must be a u64 bigint");
  if (amountIn === 0n) return refuse("zero-amount", "amountIn must be above 0");
  if (clock === null || typeof clock !== "object") return refuse("invalid-amount", "no clock was supplied");
  const point = config.activationType === 0 ? clock.slot : clock.unixTimestamp;
  if (!isUint(point, U64_MAX)) return refuse("invalid-amount", "the clock value must be a u64 bigint");
  if (point < pool.activationPoint) return refuse("not-activated", "the clock is before the pool's activation point");

  const base = baseFeeNumerator(config.baseFee, point, pool.activationPoint);
  if (base === null) return refuse("fee-math-error", "the program's base fee arithmetic fails at this period");
  const numerator = min(base + variableFeeNumerator(config.dynamicFee, pool.volatilityAccumulator), DBC_MAX_FEE_NUMERATOR);
  const feeOnInput = side === "buy" && config.collectFeeMode === 0;

  const inputFee = feeOnInput ? feeOn(amountIn, numerator) : 0n;
  const curveAmountIn = amountIn - inputFee;
  const walk = side === "buy"
    ? walkUp(live, pool.sqrtPrice, curveAmountIn, config.migrationSqrtPrice)
    : walkDown(live, pool.sqrtPrice, curveAmountIn, config.sqrtStartPrice);
  if (!walk.ok) return walk;
  const reserve = side === "buy" ? pool.baseReserve : pool.quoteReserve;
  if (walk.out > reserve) return refuse("exceeds-reserve", "the curve output is more than the pool's reserve");
  const total = feeOnInput ? inputFee : feeOn(walk.out, numerator);
  const amountOut = feeOnInput ? walk.out : walk.out - total;
  if (amountOut === 0n) return refuse("zero-output", "amountIn is too small to receive anything");
  const protocol = (total * PROTOCOL_FEE_PERCENT) / 100n;

  return {
    ok: true,
    quote: {
      side,
      amountIn,
      curveAmountIn,
      curveAmountOut: walk.out,
      amountOut,
      nextSqrtPrice: walk.next,
      fee: {
        token: side === "buy" && config.collectFeeMode === 1 ? "base" : "quote",
        numerator,
        total,
        protocol,
        trading: total - protocol,
        referral: 0n,
      },
      barkFeeBps: 0,
      baseTransferFee: pool.poolType === 1 ? "none" : "not-applicable",
    },
  };
}

/** At 10,000 bps every minimum output is 0, which bounds nothing. */
const MAX_SLIPPAGE_BPS = 9_999;

function validSlippage(bps: number): boolean {
  return Number.isInteger(bps) && bps >= 0 && bps <= MAX_SLIPPAGE_BPS;
}

export type DbcBoundedQuoteErrorCode =
  | DbcQuoteErrorCode
  /** slippageBps is missing, or is not a whole number from 0 to 9,999. */
  | "invalid-slippage"
  /** The minimum output rounds down to 0, which would bound nothing. */
  | "zero-minimum-out";

export interface DbcBoundedQuoteError {
  code: DbcBoundedQuoteErrorCode;
  message: string;
}

export type DbcBoundedQuoteResult =
  | {
    ok: true;
    /** quoteDbcExactIn's quote, unchanged. */
    quote: DbcQuote;
    /** The least output the trader accepts. Same units as quote.amountOut. */
    minimumOut: bigint;
  }
  | { ok: false; error: DbcBoundedQuoteError };

/**
 * An exact-in DBC quote with the least output the trader accepts:
 * minimumOut = floor(amountOut x (10,000 - slippageBps) / 10,000).
 *
 * The bound is on amountOut, which is after every venue fee. slippageBps is the caller's choice and has no default.
 * It is checked before the quote runs. A quote refusal is returned as quoteDbcExactIn gave it. Rounding down can
 * loosen the bound by less than one base unit, which is a large share of a very small output: 2 units at 1 bps
 * give a minimum of 1.
 */
export function quoteDbcBoundedExactIn(request: DbcQuoteRequest, slippageBps: number): DbcBoundedQuoteResult {
  if (!validSlippage(slippageBps)) {
    return { ok: false, error: { code: "invalid-slippage", message: "slippageBps must be a whole number from 0 to 9,999" } };
  }
  const result = quoteDbcExactIn(request);
  if (!result.ok) return result;
  return boundOutput(result.quote, slippageBps);
}

function boundOutput(quote: DbcQuote, slippageBps: number): DbcBoundedQuoteResult {
  const minimumOut = (quote.amountOut * (BASIS_POINTS - BigInt(slippageBps))) / BASIS_POINTS;
  if (minimumOut === 0n) {
    return { ok: false, error: { code: "zero-minimum-out", message: "the minimum output rounds down to 0 at this slippage" } };
  }
  return { ok: true, quote, minimumOut };
}

/** One unsigned exact-in consent. Changing the digest layout requires a new schema. */
export const DBC_BOUND_QUOTE_SCHEMA = "bark.dbc-bound-quote.v1";
export const METEORA_DBC_PROGRAM_ID = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";

export type DbcNetwork = "devnet" | "localnet";

export interface DbcNetworkCost {
  networkFeeLamports: bigint;
  priorityFeeLamports: bigint;
  rentLamports: bigint;
}

export interface DbcBindRequest {
  /** Price the decoded pool directly. A detached amount cannot establish pool identity. */
  quote: DbcQuoteRequest;
  programId: string;
  poolAddress: string;
  /** From PoolConfig. The virtual pool itself omits this mint. */
  quoteMint: string;
  network: DbcNetwork;
  recipient: string;
  slippageBps: number;
  /** Supply both expiry fields from the same blockhash read. */
  blockhash: string;
  lastValidBlockHeight: bigint;
  /** Unknown costs refuse binding. Explicit zero priority and rent are allowed. */
  networkCost: DbcNetworkCost | null;
}

export interface DbcBoundMarket {
  readonly programId: typeof METEORA_DBC_PROGRAM_ID;
  readonly pool: string;
  readonly config: string;
  readonly baseMint: string;
  readonly quoteMint: string;
  readonly baseVault: string;
  readonly quoteVault: string;
}

export interface DbcBoundQuote extends Readonly<Omit<DbcQuote, "fee" | "barkFeeBps">> {
  readonly schema: typeof DBC_BOUND_QUOTE_SCHEMA;
  readonly network: DbcNetwork;
  readonly market: DbcBoundMarket;
  readonly recipient: string;
  readonly blockhash: string;
  readonly lastValidBlockHeight: bigint;
  readonly slippageBps: number;
  readonly minimumOut: bigint;
  readonly charges: {
    readonly bark: { readonly bps: 0; readonly amount: 0n };
    readonly venue: Readonly<DbcFeeSplit>;
    readonly network: Readonly<DbcNetworkCost> & { readonly totalLamports: bigint };
  };
  /** Wrapped SOL input counts toward lamports. Other inputs retain their own units. */
  readonly totalPotentialDebit: {
    readonly lamports: bigint;
    readonly baseUnits: bigint;
    readonly quoteUnits: bigint;
  };
  readonly digest: string;
}

export interface DbcBoundQuoteCheck {
  /** Independently supplied expectations and current confirmed block height. */
  network: DbcNetwork;
  recipient: string;
  blockHeight: bigint;
  /** Retain the confirmed digest separately from the presented quote. */
  consentedDigest: string;
  /** Include every previously handed-off consent, even for an unknown outcome. */
  consumedDigests: readonly string[];
}

export type DbcBindErrorCode = DbcBoundedQuoteErrorCode
  | "invalid-request" | "invalid-network" | "invalid-market" | "pool-mismatch"
  | "invalid-recipient" | "invalid-expiry" | "missing-charge" | "invalid-charge" | "invalid-quote";

export type DbcCheckErrorCode =
  | "invalid-check-input" | "altered" | "not-consented" | "network-mismatch" | "recipient-mismatch"
  | "expired" | "reused";

type BindingResult<C> = { ok: true; bound: DbcBoundQuote } | { ok: false; error: { code: C; message: string } };
export type DbcBindResult = BindingResult<DbcBindErrorCode>;
export type DbcCheckResult = BindingResult<DbcCheckErrorCode>;

function denied<C extends DbcBindErrorCode | DbcCheckErrorCode>(code: C, message: string) {
  return { ok: false as const, error: { code, message } };
}

function isNetwork(value: unknown): value is DbcNetwork {
  return value === "devnet" || value === "localnet";
}

function isDigest(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

/** @internal The canonical base58 text of 32 bytes, except the system program. */
export function isAddress(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 32 || value.length > 44) return false;
  try {
    const key = new PublicKey(value);
    return !key.equals(SYSTEM_PROGRAM) && key.toBase58() === value;
  } catch {
    return false;
  }
}

// docs/frontier/meteora-raydium-transactions.md, M9. Sort raw mint bytes for the pool only.
// Each vault uses its own mint, regardless of trade direction.
/** @internal The pool and both vaults for a config and its two mints. DBC and DAMM v2 use the same seeds. */
export function meteoraAddresses(
  programId: string, config: string, baseMint: string, quoteMint: string,
): { pool: string; baseVault: string; quoteVault: string } {
  const program = new PublicKey(programId);
  const base = new PublicKey(baseMint).toBytes();
  const quote = new PublicKey(quoteMint).toBytes();
  const [greater, lesser] = Buffer.compare(base, quote) > 0 ? [base, quote] : [quote, base];
  const pool = findProgramAddress(["pool", new PublicKey(config).toBytes(), greater, lesser], program).address;
  const vault = (mint: Uint8Array) => findProgramAddress(["token_vault", mint, pool.toBytes()], program).address.toBase58();
  return { pool: pool.toBase58(), baseVault: vault(base), quoteVault: vault(quote) };
}

/** @internal Whether the pool and both vaults are the program's own addresses for this config and these mints. */
export function matchesPool(market: Omit<DbcBoundMarket, "programId">): boolean {
  const own = meteoraAddresses(METEORA_DBC_PROGRAM_ID, market.config, market.baseMint, market.quoteMint);
  return own.pool === market.pool && own.baseVault === market.baseVault && own.quoteVault === market.quoteVault;
}

/** LaunchLab canonical JSON on this closed schema. All keys and strings are ASCII words. */
function canonicalText(value: unknown): string {
  if (typeof value === "bigint") return '"' + value.toString(10) + '"';
  if (typeof value === "number" && Number.isSafeInteger(value)) return value.toString(10);
  if (typeof value === "string" && /^[A-Za-z0-9.-]+$/.test(value)) return '"' + value + '"';
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    return "{" + Object.keys(record).sort().map(key => canonicalText(key) + ":" + canonicalText(record[key])).join(",") + "}";
  }
  throw new TypeError("unsupported DBC binding field");
}

type Consent = Pick<DbcBindRequest, "network" | "recipient" | "blockhash" | "lastValidBlockHeight" | "slippageBps">;

/** Rebuild all derived terms for both entry points. Only detached values reach this function. */
function assemble(
  consent: Consent, market: DbcBoundMarket, quote: DbcQuote, cost: DbcNetworkCost | null,
): DbcBindResult {
  const { network, recipient, blockhash, lastValidBlockHeight, slippageBps } = consent;
  if (!isNetwork(network)) return denied("invalid-network", "expected devnet or localnet");
  if (!isAddress(recipient)) return denied("invalid-recipient", "expected a recipient address");
  if (!isAddress(blockhash) || !isUint(lastValidBlockHeight, U64_MAX) || lastValidBlockHeight === 0n) {
    return denied("invalid-expiry", "expected a blockhash and positive u64 expiry height");
  }
  const { programId, pool, config, baseMint, quoteMint, baseVault, quoteVault } = market;
  if (programId !== METEORA_DBC_PROGRAM_ID || baseMint === quoteMint ||
      ![pool, config, baseMint, quoteMint, baseVault, quoteVault].every(isAddress)) {
    return denied("invalid-market", "expected the DBC program, canonical addresses and distinct mints");
  }
  if (!matchesPool(market)) return denied("pool-mismatch", "pool or vault address disagrees with config and mints");
  if (!validSlippage(slippageBps) || Object.is(slippageBps, -0)) {
    return denied("invalid-slippage", "expected whole basis points from 0 to 9,999");
  }
  const { side, amountIn, curveAmountIn, curveAmountOut, amountOut, nextSqrtPrice, baseTransferFee, fee } = quote;
  if ((side !== "buy" && side !== "sell") || !isUint(nextSqrtPrice, U128_MAX) || nextSqrtPrice === 0n ||
      ![amountIn, curveAmountIn, curveAmountOut, amountOut].every(v => isUint(v, U64_MAX) && v > 0n) ||
      (baseTransferFee !== "none" && baseTransferFee !== "not-applicable")) {
    return denied("invalid-quote", "invalid DBC amounts, side or transfer fee evidence");
  }
  const { token, numerator, total, trading, protocol, referral } = fee;
  const inputFee = side === "buy" && token === "quote";
  if ((token !== "quote" && !(side === "buy" && token === "base")) ||
      !isUint(numerator, DBC_MAX_FEE_NUMERATOR) || total !== feeOn(inputFee ? amountIn : curveAmountOut, numerator) ||
      protocol !== total * PROTOCOL_FEE_PERCENT / 100n || trading !== total - protocol || referral !== 0n ||
      curveAmountIn !== amountIn - (inputFee ? total : 0n) || amountOut !== curveAmountOut - (inputFee ? 0n : total) ||
      quote.barkFeeBps !== 0) {
    return denied("invalid-charge", "venue split, fee token or net amounts disagree");
  }
  const bounded = boundOutput(quote, slippageBps);
  if (!bounded.ok) return bounded;
  if (cost == null) return denied("missing-charge", "network costs are required");
  const { networkFeeLamports, priorityFeeLamports, rentLamports } = cost;
  const costs = [networkFeeLamports, priorityFeeLamports, rentLamports];
  if (costs.some(v => v == null) || networkFeeLamports === 0n) return denied("missing-charge", "missing network charge");
  if (!costs.every(v => isUint(v, U64_MAX))) return denied("invalid-charge", "expected u64 lamport charges");
  const totalLamports = networkFeeLamports + priorityFeeLamports + rentLamports;
  const nativeInput = (side === "buy" ? quoteMint : baseMint) === NATIVE_SOL_MINT;
  const lamports = totalLamports + (nativeInput ? amountIn : 0n);
  if (lamports > U64_MAX) return denied("invalid-charge", "lamport debit exceeds u64");

  const fields: Omit<DbcBoundQuote, "digest"> = {
    schema: DBC_BOUND_QUOTE_SCHEMA, network, recipient, blockhash, lastValidBlockHeight,
    market: Object.freeze({ programId, pool, config, baseMint, quoteMint, baseVault, quoteVault }),
    side, amountIn, curveAmountIn, curveAmountOut, amountOut, nextSqrtPrice, baseTransferFee,
    slippageBps, minimumOut: bounded.minimumOut,
    charges: Object.freeze({
      bark: Object.freeze({ bps: 0, amount: 0n }),
      venue: Object.freeze({ token, numerator, total, trading, protocol, referral }),
      network: Object.freeze({ networkFeeLamports, priorityFeeLamports, rentLamports, totalLamports }),
    }),
    totalPotentialDebit: Object.freeze({
      lamports,
      baseUnits: !nativeInput && side === "sell" ? amountIn : 0n,
      quoteUnits: !nativeInput && side === "buy" ? amountIn : 0n,
    }),
  };
  const digest = createHash("sha256").update(canonicalText(fields), "utf8").digest("hex");
  return { ok: true, bound: Object.freeze({ ...fields, digest }) };
}

/** One shallow data snapshot per record. Keep extra keys for exact comparison during verification. */
function record<T extends object>(input: T, allowed?: readonly (keyof T)[]): T {
  requireRecord(input);
  const copy = Object.create(null);
  for (const key of Reflect.ownKeys(input)) {
    if (typeof key !== "string" || (allowed && !allowed.includes(key as keyof T))) throw new TypeError("unknown field");
    copy[key] = ownData(input, key as keyof T);
  }
  return copy;
}

/**
 * Price and bind one caller-supplied snapshot. No RPC, clock read, signature or transaction.
 * The caller remains responsible for account ownership, cluster evidence and freshness.
 */
export function bindDbcQuote(request: DbcBindRequest): DbcBindResult {
  try {
    const input = record(request, [
      "quote", "programId", "poolAddress", "quoteMint", "network", "recipient",
      "slippageBps", "blockhash", "lastValidBlockHeight", "networkCost",
    ]);
    const quote = record(input.quote, ["pool", "config", "clock", "baseTransferFee", "amountIn", "side"]);
    const pool = record(quote.pool);
    const pricing = snapshotDbcPricing({ ...quote, pool }, true);
    const result = priceDbcSnapshot({ ...pricing, side: quote.side, amountIn: quote.amountIn });
    if (!result.ok) return result;
    if (input.programId !== METEORA_DBC_PROGRAM_ID) return denied("invalid-market", "expected the DBC program");
    const { config, baseMint, baseVault, quoteVault } = pool;
    const cost = input.networkCost == null ? null :
      record(input.networkCost, ["networkFeeLamports", "priorityFeeLamports", "rentLamports"]);
    return assemble(input, {
      programId: input.programId, pool: input.poolAddress, config, baseMint, quoteMint: input.quoteMint, baseVault, quoteVault,
    }, result.quote, cost);
  } catch {
    return denied("invalid-request", "expected plain DBC quote data");
  }
}

/** Compare the detached records, including types, derived amounts and every key. */
function sameFields(actual: unknown, expected: unknown): boolean {
  if (expected === null || typeof expected !== "object") return Object.is(actual, expected);
  if (actual === null || typeof actual !== "object") return false;
  const keys = Object.keys(expected);
  return Object.keys(actual).length === keys.length && keys.every(key => Object.hasOwn(actual, key) &&
    sameFields((actual as Record<string, unknown>)[key], (expected as Record<string, unknown>)[key]));
}

/**
 * Return only the rebuilt frozen quote. A digest by itself cannot authenticate consent.
 * The caller must record consumption before handing off the returned data.
 */
export function checkBoundDbcQuote(bound: DbcBoundQuote, context: DbcBoundQuoteCheck): DbcCheckResult {
  const invalid = denied("invalid-check-input", "expected independent consent, height, recipient, network and usage data");
  let check: DbcBoundQuoteCheck;
  let reused = false;
  try {
    check = record(context);
    const { network, recipient, blockHeight, consentedDigest, consumedDigests } = check;
    if (!isNetwork(network) || !isAddress(recipient) || !isUint(blockHeight, U64_MAX) || !isDigest(consentedDigest) ||
        isProxy(consumedDigests) || !Array.isArray(consumedDigests)) return invalid;
    const count = consumedDigests.length;
    for (let i = 0; i < count; i++) {
      const digest = ownData(consumedDigests, i);
      if (!isDigest(digest)) return invalid;
      if (digest === consentedDigest) reused = true;
    }
  } catch {
    return invalid;
  }

  const altered = denied("altered", "the supplied fields do not reproduce the bound quote");
  try {
    const value = record(bound);
    const charges = record(value.charges);
    const bark = record(charges.bark);
    const venue = record(charges.venue);
    const network = record(charges.network);
    const market = record(value.market);
    const totalPotentialDebit = record(value.totalPotentialDebit);
    const rebuilt = assemble(value, market, {
      side: value.side, amountIn: value.amountIn, curveAmountIn: value.curveAmountIn, curveAmountOut: value.curveAmountOut,
      amountOut: value.amountOut, nextSqrtPrice: value.nextSqrtPrice, baseTransferFee: value.baseTransferFee,
      fee: venue, barkFeeBps: bark.bps,
    }, network);
    if (!rebuilt.ok || !sameFields({
      ...value, market, totalPotentialDebit, charges: { ...charges, bark, venue, network },
    }, rebuilt.bound)) return altered;
    const verified = rebuilt.bound;
    if (verified.network !== check.network) return denied("network-mismatch", "different network");
    if (verified.recipient !== check.recipient) return denied("recipient-mismatch", "different recipient");
    if (verified.digest !== check.consentedDigest) return denied("not-consented", "the operator confirmed a different digest");
    if (reused) return denied("reused", "consent already used");
    if (check.blockHeight >= verified.lastValidBlockHeight) return denied("expired", "the expiry height has been reached");
    return rebuilt;
  } catch {
    return altered;
  }
}
