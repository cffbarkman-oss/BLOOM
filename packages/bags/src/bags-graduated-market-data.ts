import {
  baseDelta, baseFeeNumerator, ceilDiv, feeOn, meteoraAddresses, priceAfterBaseIn, quoteDelta, variableFeeNumerator,
  type DbcFeeSplit, type DbcQuoteErrorCode,
} from "./dbc-quote.js";
import { DBC_POOL_CONFIG_OFFSETS, METEORA_DAMM_V2_PROGRAM_ID, type DammV2QuotePool } from "./index.js";

/**
 * Where a graduated bags.fm asset trades and what that costs. bags-devnet-market-data.ts reads the accounts and shows
 * the result. This module does no I/O and holds no state. It signs and builds nothing.
 *
 * Which pool. A full DBC curve migrates to one Meteora DAMM v2 pool. The curve's config names the DAMM v2 config, and
 * that config and the two mints give the only address the pool can have. Such a config lets no one but the DBC program
 * create a pool. So another pool of the same mint is never the successor, whatever it claims. On devnet, 30 Dec 2026,
 * all 3,266 migrated curves that were read had their pool there.
 *
 * Where the math comes from. DAMM v2's program source has Meteora's own licence, so it is not used. This is an
 * independent bigint implementation of the exact-in quote in the MIT-licensed @meteora-ag/cp-amm-sdk 1.5.1
 * (src/math/swapQuote.ts, feeMath.ts, poolFees/ and liquidity/), the tarball that ../idl pins by digest. The
 * migration always creates the pool with the asset as token A and the quote token as token B.
 *
 *   - Fee modes 0 and 1: one price range with constant liquidity, so the curve math of dbc-quote.ts applies.
 *   - Fee mode 2, "compounding": the two reserves multiply to a constant. The pool keeps part of its fee.
 *   - The venue fee is a base fee, by time or by price, plus the dynamic fee from the stored volatility. The pool's fee
 *     version caps the sum. A sell pays it from the quote it receives. A buy pays it in the asset in mode 0, otherwise in
 *     quote token.
 *   - The asset's own Token-2022 transfer fee applies to what a sell sends in and to what a buy pays out. The token
 *     program rounds it up and stops at its maximum.
 *   - The deprecated rate-limiter base fee is refused, as it is on the curve.
 */

/** The DAMM v2 config for each DBC migration_fee_option. Meteora publishes them for mainnet and devnet. */
const SUCCESSOR_CONFIGS: readonly string[] = [
  "7F6dnUcRuyM2TwR8myT1dYypFXpPSxqwKNSFNkxyNESd", // 0.25%
  "2nHK1kju6XjphBLbNxpM5XRGFj7p9U8vvNzyZiha1z6k", // 0.3%
  "Hv8Lmzmnju6m7kcokVKvwqz7QPmdX9XfKjJsXz8RXcjp", // 1%
  "2c4cYd4reUYVRAB9kUUkrq55VPyy2FNQ3FDL4o12JXmq", // 2%
  "AkmQWebAwFvWk55wBoCr5D62C6VVDTzi84NJuD9H7cFD", // 4%
  "DbCRBj8McvPYHJG1ukj8RE15h2dCNUdTAESG49XpQ44u", // 6%
  "A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck", // set by the launch
];
/** migration_option. DAMM v1 is deprecated: no new launch can choose it. */
const TO_DAMM_V1 = 0;
const TO_DAMM_V2 = 1;

/** base_fee_mode. Modes 3 and 4 are the linear and exponential scheduler again, by price. */
const RATE_LIMITER = 2;
const BY_PRICE = 3;
const LAST_FEE_MODE = 4;
/** collect_fee_mode. */
const FEE_IN_OUTPUT = 0;
const COMPOUNDING = 2;
/** The largest fee numerator over 1e9, by fee_version. */
const FEE_CAPS: readonly bigint[] = [500_000_000n, 990_000_000n];

const Q128 = 1n << 128n;
const BPS = 10_000n;
const U32 = 0xffff_ffffn;
const U64_MAX = 0xffff_ffff_ffff_ffffn;

/** Why a graduated pool gives no quote. Names shared with the curve quote mean the same. */
export type DammV2QuoteErrorCode =
  | Extract<DbcQuoteErrorCode,
    | "unknown-activation-type" | "unknown-base-fee-mode" | "unsupported-base-fee-mode" | "unknown-fee-config"
    | "unsupported-quote-token" | "fee-math-error" | "zero-amount" | "zero-output" | "exceeds-reserve" | "overflow">
  /** The trade would move the price out of the pool's range. */
  | "exceeds-range";

/** @internal */
export interface SuccessorAddresses {
  readonly config: string;
  readonly pool: string;
  readonly baseVault: string;
  readonly quoteVault: string;
}

/**
 * @internal The DAMM v2 config that a DBC config migrates to. Null for the older DAMM v1, which Bark does not read.
 * It throws on an option that this module does not know.
 */
export function successorConfigOf(dbcConfig: Uint8Array): string | null {
  const option = dbcConfig[DBC_POOL_CONFIG_OFFSETS.migration_option];
  if (option === TO_DAMM_V1) return null;
  const config = SUCCESSOR_CONFIGS[dbcConfig[DBC_POOL_CONFIG_OFFSETS.migration_fee_option] as number];
  if (option !== TO_DAMM_V2 || config === undefined) throw new RangeError("unknown migration target");
  return config;
}

/** @internal The only addresses that the successor pool of these mints can have. */
export function successorAddresses(config: string, baseMint: string, quoteMint: string): SuccessorAddresses {
  return { config, ...meteoraAddresses(METEORA_DAMM_V2_PROGRAM_ID, config, baseMint, quoteMint) };
}

/** @internal Quote base units per base unit of the asset, exactly, before any fee. */
export interface SpotPrice {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

/** @internal The price before any trade, or null when the pool holds nothing to trade against. */
export function successorSpot(pool: DammV2QuotePool): SpotPrice | null {
  if (pool.collectFeeMode !== COMPOUNDING) {
    return pool.liquidity === 0n ? null : { numerator: pool.sqrtPrice * pool.sqrtPrice, denominator: Q128 };
  }
  // The stored price is a rounded root of these reserves, and the program trades against the reserves.
  return pool.tokenAAmount === 0n || pool.tokenBAmount === 0n ? null
    : { numerator: pool.tokenBAmount, denominator: pool.tokenAAmount };
}

/** @internal What decides the amount of a Token-2022 transfer fee. */
export interface TransferFee {
  readonly basisPoints: number;
  readonly maximumFee: bigint;
}

/** @internal */
export interface SuccessorQuote {
  /** What leaves the trader, and what arrives after every fee. */
  readonly amountIn: bigint;
  readonly amountOut: bigint;
  /** What the pool itself swaps: no fee is in either amount. */
  readonly poolAmountIn: bigint;
  readonly poolAmountOut: bigint;
  readonly venueFee: Pick<DbcFeeSplit, "token" | "total" | "protocol" | "trading">;
  /** The asset's own transfer fee, in base units of the asset. */
  readonly assetTransferFee: bigint;
}

/** @internal */
export type SuccessorQuoteResult =
  | { readonly ok: true; readonly quote: SuccessorQuote }
  | { readonly ok: false; readonly error: { readonly code: DammV2QuoteErrorCode } };

const refuse = (code: DammV2QuoteErrorCode): SuccessorQuoteResult => ({ ok: false, error: { code } });

/** The base fee numerator at `point`, or null where the program's arithmetic fails. */
function scheduledFee(pool: DammV2QuotePool, point: bigint): bigint | null {
  const { baseFeeMode, cliffFeeNumerator, numberOfPeriod, secondFactor, reductionFactor } = pool.baseFee;
  const scheduler = { cliffFeeNumerator, firstFactor: numberOfPeriod, thirdFactor: reductionFactor };
  if (baseFeeMode < BY_PRICE) return baseFeeNumerator({ ...scheduler, secondFactor, baseFeeMode }, point, pool.activationPoint);

  const stepBps = secondFactor & U32;
  const duration = secondFactor >> 32n;
  let period = 0n;
  if (point > pool.activationPoint + duration) {
    period = numberOfPeriod;
  } else if (pool.sqrtPrice > pool.initSqrtPrice) {
    if (pool.initSqrtPrice === 0n || stepBps === 0n) return null;
    period = (pool.sqrtPrice - pool.initSqrtPrice) * BPS / pool.initSqrtPrice / stepBps;
  }
  // With periods of one point from 0, `period` is the point. The scheduler itself stops at the last period.
  return baseFeeNumerator({ ...scheduler, secondFactor: 1n, baseFeeMode: baseFeeMode - BY_PRICE }, period, 0n);
}

/** @internal The venue's fee numerator over 1e9 at `point`, or why it is unknown. */
export function successorFeeNumerator(pool: DammV2QuotePool, point: bigint): bigint | DammV2QuoteErrorCode {
  const cap = FEE_CAPS[pool.feeVersion];
  if (cap === undefined || pool.dynamicFee.initialized > 1 || pool.protocolFeePercent > 100n) return "unknown-fee-config";
  if (pool.baseFee.baseFeeMode === RATE_LIMITER) return "unsupported-base-fee-mode";
  if (pool.baseFee.baseFeeMode > LAST_FEE_MODE) return "unknown-base-fee-mode";
  const base = scheduledFee(pool, point);
  if (base === null) return "fee-math-error";
  const total = base + variableFeeNumerator(pool.dynamicFee, pool.volatilityAccumulator);
  return total < cap ? total : cap;
}

/** Token-2022's own rule: rounded up, then at most the maximum. */
function transferFeeOn(amount: bigint, fee: TransferFee | null): bigint {
  if (fee === null) return 0n;
  const charged = ceilDiv(amount * BigInt(fee.basisPoints), BPS);
  return charged < fee.maximumFee ? charged : fee.maximumFee;
}

/** What the pool pays for `amountIn`, both without a fee. */
function swapped(pool: DammV2QuotePool, side: "buy" | "sell", amountIn: bigint): bigint | "exceeds-range" {
  const { liquidity, sqrtPrice, tokenAAmount, tokenBAmount } = pool;
  if (pool.collectFeeMode === COMPOUNDING) {
    return side === "buy" ? tokenAAmount * amountIn / (tokenBAmount + amountIn) : tokenBAmount * amountIn / (tokenAAmount + amountIn);
  }
  if (side === "buy") {
    const next = sqrtPrice + (amountIn << 128n) / liquidity;
    return next > pool.sqrtMaxPrice ? "exceeds-range" : baseDelta(sqrtPrice, next, liquidity, false);
  }
  const next = priceAfterBaseIn(sqrtPrice, liquidity, amountIn);
  return next < pool.sqrtMinPrice ? "exceeds-range" : quoteDelta(next, sqrtPrice, liquidity, false);
}

/**
 * @internal Price one exact-in trade. The caller has a pool with a spot price, its fee numerator, and the asset's
 * transfer fee in the bank's epoch, null when it is zero. The output never falls as the amount in grows.
 */
export function quoteSuccessor(
  pool: DammV2QuotePool, feeNumerator: bigint, transferFee: TransferFee | null, side: "buy" | "sell", amountIn: bigint,
): SuccessorQuoteResult {
  if (amountIn === 0n) return refuse("zero-amount");
  const buy = side === "buy";
  const [reserveIn, reserveOut] = buy ? [pool.tokenBAmount, pool.tokenAAmount] : [pool.tokenAAmount, pool.tokenBAmount];
  const inputTransferFee = buy ? 0n : transferFeeOn(amountIn, transferFee);
  const received = amountIn - inputTransferFee;
  if (reserveIn + received > U64_MAX) return refuse("overflow");

  const feeOnInput = buy && pool.collectFeeMode !== FEE_IN_OUTPUT;
  const inputFee = feeOnInput ? feeOn(received, feeNumerator) : 0n;
  const poolAmountIn = received - inputFee;
  const poolAmountOut = swapped(pool, side, poolAmountIn);
  if (typeof poolAmountOut === "string") return refuse(poolAmountOut);
  if (poolAmountOut > reserveOut) return refuse("exceeds-reserve");

  const total = feeOnInput ? inputFee : feeOn(poolAmountOut, feeNumerator);
  const sent = feeOnInput ? poolAmountOut : poolAmountOut - total;
  const outputTransferFee = buy ? transferFeeOn(sent, transferFee) : 0n;
  const amountOut = sent - outputTransferFee;
  if (amountOut === 0n) return refuse("zero-output");
  const protocol = total * pool.protocolFeePercent / 100n;
  return {
    ok: true,
    quote: {
      amountIn, amountOut, poolAmountIn, poolAmountOut,
      venueFee: { token: buy && !feeOnInput ? "base" : "quote", total, protocol, trading: total - protocol },
      assetTransferFee: inputTransferFee + outputTransferFee,
    },
  };
}
