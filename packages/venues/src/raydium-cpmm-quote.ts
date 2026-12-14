import type { RaydiumCpmmPool } from "./raydium-cpmm.js";

/**
 * Raydium CPMM quotes: the exact-in and exact-out amounts of one swap against a decoded pool. Read-only:
 * no network, no transaction, no signing.
 *
 * The math follows raydium-cp-swap at 3d69122790e97cd6aff24e8ba95940793773f58c (Apache-2.0), the commit
 * raydium-cpmm.ts decodes against: curve/calculator.rs (swap_base_input, swap_base_output), curve/fees.rs,
 * curve/constant_product.rs, utils/math.rs (checked_ceil_div), the checks in instructions/swap_base_input.rs
 * and swap_base_output.rs, and states/pool.rs (vault_amount_without_fee, is_creator_fee_on_input,
 * adjust_creator_fee_rate). It is an independent bigint implementation of those formulas, not copied code. No
 * recorded swap has been replayed through it, so whether the deployed program still matches that commit is
 * unqualified.
 *
 * Rounding, every step in the pool's favour:
 *   - a fee charged on an amount rounds up: ceil(amount x rate / 1e6);
 *   - protocol and fund fees are floored shares of the trade fee, and the creator part of a combined input
 *     fee is floor(total x creatorRate / (tradeRate + creatorRate));
 *   - exact-in output floors: floor(in x reserveOut / (reserveIn + in));
 *   - exact-out input rounds up: ceil(reserveIn x out / (reserveOut - out)), then is grossed up for fees with
 *     ceil(x x 1e6 / (1e6 - rate)).
 *
 * Reserves are the vault balances minus the protocol, fund and creator fees the pool has accrued and not yet
 * collected: those tokens sit in the vaults but are not curve liquidity.
 *
 * Fees applied: the venue trade fee (its protocol and fund parts are shares of it, not extra) and, only while
 * the pool's enable_creator_fee flag is set, the creator fee at the AmmConfig's creator_fee_rate. creator_fee_on
 * and the trade direction decide whether the creator fee is taken from the input or from the output. Bark adds
 * no fee: barkFeeBps is always 0 (zero-fee policy).
 *
 * Not covered, so a caller must not read them as zero:
 *   - Token-2022 transfer fees. amountIn is what reaches the input vault and amountOut what leaves the output
 *     vault; token2022TransferFee says "not-applied".
 *   - open_time. raydium-cpmm.ts does not decode it; the program refuses swaps before it.
 *   - Slippage bounds. This module builds no instruction.
 */

/** FEE_RATE_DENOMINATOR_VALUE: CPMM fee rates are in millionths. */
export const RAYDIUM_CPMM_FEE_RATE_DENOMINATOR = 1_000_000n;

const U64_MAX = 0xffff_ffff_ffff_ffffn;
/** PoolStatusBitIndex::Swap: bit 2 set means swaps are disabled. */
const SWAP_DISABLED_BIT = 4;

/**
 * The rates of the pool's AmmConfig account, in millionths. creator_fee_share_rate is left out on purpose: it
 * splits an accrued creator fee between creator and protocol at collection and does not change swap amounts.
 */
export interface RaydiumCpmmFeeConfig {
  /** The AmmConfig account the rates were read from. Rates from any other account are refused. */
  address: string;
  tradeFeeRate: bigint;
  protocolFeeRate: bigint;
  fundFeeRate: bigint;
  creatorFeeRate: bigint;
}

/** SPL token balances of pool.token0Vault and pool.token1Vault, in base units. */
export interface RaydiumCpmmVaultBalances {
  token0: bigint;
  token1: bigint;
}

/**
 * Protocol and fund fees the pool has accrued and not collected (PoolState u64s at offsets 341, 349, 357 and
 * 365). raydium-cpmm.ts does not decode them, so the caller supplies them; they are never assumed to be 0. The
 * accrued creator fees come from the decoded pool.
 */
export interface RaydiumCpmmAccruedFees {
  protocolFeesToken0: bigint;
  protocolFeesToken1: bigint;
  fundFeesToken0: bigint;
  fundFeesToken1: bigint;
}

export interface RaydiumCpmmQuoteRequest {
  pool: RaydiumCpmmPool;
  /** null when the AmmConfig could not be read: the quote is then refused, never priced at 0. */
  feeConfig: RaydiumCpmmFeeConfig | null;
  vaults: RaydiumCpmmVaultBalances;
  accruedFees: RaydiumCpmmAccruedFees;
  /** pool.token0Mint or pool.token1Mint. */
  inputMint: string;
  /** Exact-in: the amount the input vault receives. Exact-out: the amount the output vault sends. */
  amount: bigint;
}

export type RaydiumCpmmQuoteErrorCode =
  /** No fee config, a config for another AmmConfig, or rates or a creator-fee mode the program would not hold. */
  | "unknown-fee-config"
  /** Status bit 2 is set. */
  | "swap-disabled"
  /** The input mint is neither pool mint. */
  | "unknown-mint"
  /** An amount or balance that is not a non-negative bigint. */
  | "invalid-amount"
  | "zero-amount"
  /** A value or result above u64, as the program's checked math and unwraps refuse. */
  | "overflow"
  /** A vault holds less than the fees accrued in it (InsufficientVault). */
  | "insufficient-vault"
  /** A reserve is 0 after the accrued fees are taken out. */
  | "zero-reserve"
  /**
   * The creator fee is on the input side and tradeFeeRate plus the effective creator fee rate is 0: the
   * program's split_creator_fee then divides by zero and the swap fails with ZeroTradingTokens.
   */
  | "fee-split-undefined"
  /** Exact-in only: the trader would receive nothing; the program requires a positive amount out. */
  | "zero-output"
  /** Exact-out only: the output plus any output-side creator fee is not below the output reserve. */
  | "exceeds-reserve";

export interface RaydiumCpmmQuoteError {
  code: RaydiumCpmmQuoteErrorCode;
  message: string;
}

export interface RaydiumCpmmQuote {
  kind: "exact-in" | "exact-out";
  direction: "zero-for-one" | "one-for-zero";
  inputMint: string;
  outputMint: string;
  /** What the input vault receives, every input-side fee included. */
  amountIn: bigint;
  /** What the output vault sends, any output-side creator fee already taken out. */
  amountOut: bigint;
  /** The net reserves the curve priced against. */
  reserveIn: bigint;
  reserveOut: bigint;
  /** Venue trade fee, in the input token. protocolFee and fundFee are parts of it; the rest stays with LPs. */
  tradeFee: bigint;
  protocolFee: bigint;
  fundFee: bigint;
  /** In creatorFeeMint. 0 while the pool's creator fee is disabled. */
  creatorFee: bigint;
  creatorFeeEnabled: boolean;
  creatorFeeOnInput: boolean;
  creatorFeeMint: string;
  /** The net reserves after this swap, as the next quote on the updated vaults and accrued fees sees them. */
  reserveInAfter: bigint;
  reserveOutAfter: bigint;
  feeConfigAddress: string;
  barkFeeBps: 0;
  token2022TransferFee: "not-applied";
}

export type RaydiumCpmmQuoteResult =
  | { ok: true; quote: RaydiumCpmmQuote }
  | { ok: false; error: RaydiumCpmmQuoteError };

interface PricedSwap {
  direction: "zero-for-one" | "one-for-zero";
  inputMint: string;
  outputMint: string;
  amount: bigint;
  vaultIn: bigint;
  reserveIn: bigint;
  reserveOut: bigint;
  tradeFeeRate: bigint;
  protocolFeeRate: bigint;
  fundFeeRate: bigint;
  /** After adjust_creator_fee_rate: 0 while the creator fee is disabled. */
  creatorFeeRate: bigint;
  creatorFeeEnabled: boolean;
  creatorFeeOnInput: boolean;
  feeConfigAddress: string;
}

type Prepared = { ok: true; swap: PricedSwap } | { ok: false; error: RaydiumCpmmQuoteError };

const D = RAYDIUM_CPMM_FEE_RATE_DENOMINATOR;

function refuse(code: RaydiumCpmmQuoteErrorCode, message: string): { ok: false; error: RaydiumCpmmQuoteError } {
  return { ok: false, error: { code, message } };
}

function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

/** calculate_pre_fee_amount: the smallest gross amount that leaves `net` after a fee at `rate`. */
function grossUp(net: bigint, rate: bigint): bigint {
  return rate === 0n ? net : ceilDiv(net * D, D - rate);
}

function amountProblem(name: string, value: unknown): { ok: false; error: RaydiumCpmmQuoteError } | null {
  if (typeof value !== "bigint" || value < 0n) return refuse("invalid-amount", name + " must be a non-negative bigint");
  if (value > U64_MAX) return refuse("overflow", name + " is above u64");
  return null;
}

function feeConfigProblem(pool: RaydiumCpmmPool, config: RaydiumCpmmFeeConfig | null): string | null {
  if (config === null || typeof config !== "object") return "no AmmConfig fee rates were supplied";
  if (config.address !== pool.ammConfig) {
    return "fee rates are from " + String(config.address) + ", the pool uses AmmConfig " + pool.ammConfig;
  }
  const rates: [string, unknown][] = [
    ["tradeFeeRate", config.tradeFeeRate],
    ["protocolFeeRate", config.protocolFeeRate],
    ["fundFeeRate", config.fundFeeRate],
    ["creatorFeeRate", config.creatorFeeRate],
  ];
  for (const [name, rate] of rates) {
    if (typeof rate !== "bigint" || rate < 0n || rate > U64_MAX) return name + " must be a u64 bigint";
  }
  // The bounds create_amm_config and update_amm_config assert; a config outside them is not one the program holds.
  if (config.tradeFeeRate + config.creatorFeeRate >= D) return "tradeFeeRate + creatorFeeRate must be below 1,000,000";
  if (config.protocolFeeRate + config.fundFeeRate > D) return "protocolFeeRate + fundFeeRate must be at most 1,000,000";
  return null;
}

function prepare(request: RaydiumCpmmQuoteRequest): Prepared {
  const { pool, feeConfig, vaults, accruedFees, inputMint, amount } = request;
  const configProblem = feeConfigProblem(pool, feeConfig);
  if (configProblem !== null || feeConfig === null) {
    return refuse("unknown-fee-config", configProblem ?? "no AmmConfig fee rates were supplied");
  }
  if (pool.creatorFeeOn !== 0 && pool.creatorFeeOn !== 1 && pool.creatorFeeOn !== 2) {
    return refuse("unknown-fee-config", "creator_fee_on must be 0, 1 or 2, got " + String(pool.creatorFeeOn));
  }
  if (typeof pool.enableCreatorFee !== "boolean") {
    return refuse("unknown-fee-config", "enable_creator_fee must be a boolean");
  }
  if ((pool.status & SWAP_DISABLED_BIT) !== 0) return refuse("swap-disabled", "pool status disables swaps");

  let zeroForOne: boolean;
  if (inputMint === pool.token0Mint) zeroForOne = true;
  else if (inputMint === pool.token1Mint) zeroForOne = false;
  else return refuse("unknown-mint", "input mint " + String(inputMint) + " is not a mint of this pool");

  const amountRefusal = amountProblem("amount", amount);
  if (amountRefusal !== null) return amountRefusal;
  if (amount === 0n) return refuse("zero-amount", "amount must be above 0");

  const balances: [string, unknown][] = [
    ["vaults.token0", vaults.token0],
    ["vaults.token1", vaults.token1],
    ["accruedFees.protocolFeesToken0", accruedFees.protocolFeesToken0],
    ["accruedFees.protocolFeesToken1", accruedFees.protocolFeesToken1],
    ["accruedFees.fundFeesToken0", accruedFees.fundFeesToken0],
    ["accruedFees.fundFeesToken1", accruedFees.fundFeesToken1],
    ["pool.creatorFeesToken0", pool.creatorFeesToken0],
    ["pool.creatorFeesToken1", pool.creatorFeesToken1],
  ];
  for (const [name, value] of balances) {
    const refusal = amountProblem(name, value);
    if (refusal !== null) return refusal;
  }

  // vault_amount_without_fee: the accrued sums use checked u64 adds, then come out of the vault balances.
  const accrued0 = accruedFees.protocolFeesToken0 + accruedFees.fundFeesToken0 + pool.creatorFeesToken0;
  const accrued1 = accruedFees.protocolFeesToken1 + accruedFees.fundFeesToken1 + pool.creatorFeesToken1;
  if (accrued0 > U64_MAX || accrued1 > U64_MAX) return refuse("overflow", "accrued fees of one token sum above u64");
  if (vaults.token0 < accrued0 || vaults.token1 < accrued1) {
    return refuse("insufficient-vault", "a vault holds less than the fees accrued in it");
  }
  const reserve0 = vaults.token0 - accrued0;
  const reserve1 = vaults.token1 - accrued1;
  if (reserve0 === 0n || reserve1 === 0n) return refuse("zero-reserve", "a pool reserve is 0 after accrued fees");

  const creatorFeeOnInput = pool.creatorFeeOn === 0 || (pool.creatorFeeOn === 1 ? zeroForOne : !zeroForOne);
  const creatorFeeRate = pool.enableCreatorFee ? feeConfig.creatorFeeRate : 0n;
  if (creatorFeeOnInput && feeConfig.tradeFeeRate + creatorFeeRate === 0n) {
    return refuse("fee-split-undefined", "the program cannot split a 0 rate input fee (ZeroTradingTokens)");
  }

  return {
    ok: true,
    swap: {
      direction: zeroForOne ? "zero-for-one" : "one-for-zero",
      inputMint,
      outputMint: zeroForOne ? pool.token1Mint : pool.token0Mint,
      amount,
      vaultIn: zeroForOne ? vaults.token0 : vaults.token1,
      reserveIn: zeroForOne ? reserve0 : reserve1,
      reserveOut: zeroForOne ? reserve1 : reserve0,
      tradeFeeRate: feeConfig.tradeFeeRate,
      protocolFeeRate: feeConfig.protocolFeeRate,
      fundFeeRate: feeConfig.fundFeeRate,
      creatorFeeRate,
      creatorFeeEnabled: pool.enableCreatorFee,
      creatorFeeOnInput,
      feeConfigAddress: feeConfig.address,
    },
  };
}

function finish(
  swap: PricedSwap,
  kind: RaydiumCpmmQuote["kind"],
  amountIn: bigint,
  amountOut: bigint,
  tradeFee: bigint,
  creatorFee: bigint,
): RaydiumCpmmQuoteResult {
  // The vault holds at least 1, so this also refuses an exact-out input above u64 (the program's u64::try_from).
  if (swap.vaultIn + amountIn > U64_MAX) return refuse("overflow", "input vault balance plus amountIn is above u64");
  const protocolFee = (tradeFee * swap.protocolFeeRate) / D;
  const fundFee = (tradeFee * swap.fundFeeRate) / D;
  const onInput = swap.creatorFeeOnInput;
  return {
    ok: true,
    quote: {
      kind,
      direction: swap.direction,
      inputMint: swap.inputMint,
      outputMint: swap.outputMint,
      amountIn,
      amountOut,
      reserveIn: swap.reserveIn,
      reserveOut: swap.reserveOut,
      tradeFee,
      protocolFee,
      fundFee,
      creatorFee,
      creatorFeeEnabled: swap.creatorFeeEnabled,
      creatorFeeOnInput: onInput,
      creatorFeeMint: onInput ? swap.inputMint : swap.outputMint,
      // update_fees books protocol and fund fees, and an input-side creator fee, on the input token; an
      // output-side creator fee stays in the output vault as an accrued creator fee.
      reserveInAfter: swap.reserveIn + amountIn - protocolFee - fundFee - (onInput ? creatorFee : 0n),
      reserveOutAfter: swap.reserveOut - amountOut - (onInput ? 0n : creatorFee),
      feeConfigAddress: swap.feeConfigAddress,
      barkFeeBps: 0,
      token2022TransferFee: "not-applied",
    },
  };
}

/** swap_base_input: `amount` enters the input vault; returns what the output vault sends. */
export function quoteRaydiumCpmmExactIn(request: RaydiumCpmmQuoteRequest): RaydiumCpmmQuoteResult {
  const prepared = prepare(request);
  if (!prepared.ok) return prepared;
  const swap = prepared.swap;
  const amountIn = swap.amount;

  let tradeFee: bigint;
  let creatorFee = 0n;
  let toCurve: bigint;
  if (swap.creatorFeeOnInput) {
    const totalRate = swap.tradeFeeRate + swap.creatorFeeRate;
    const totalFee = ceilDiv(amountIn * totalRate, D);
    creatorFee = (totalFee * swap.creatorFeeRate) / totalRate;
    tradeFee = totalFee - creatorFee;
    toCurve = amountIn - totalFee;
  } else {
    tradeFee = ceilDiv(amountIn * swap.tradeFeeRate, D);
    toCurve = amountIn - tradeFee;
  }

  const fromCurve = (toCurve * swap.reserveOut) / (swap.reserveIn + toCurve);
  let amountOut = fromCurve;
  if (!swap.creatorFeeOnInput) {
    creatorFee = ceilDiv(fromCurve * swap.creatorFeeRate, D);
    amountOut = fromCurve - creatorFee;
  }
  if (amountOut === 0n) return refuse("zero-output", "amount is too small to receive any output");
  return finish(swap, "exact-in", amountIn, amountOut, tradeFee, creatorFee);
}

/** swap_base_output: the output vault sends exactly `amount`; returns what the input vault must receive. */
export function quoteRaydiumCpmmExactOut(request: RaydiumCpmmQuoteRequest): RaydiumCpmmQuoteResult {
  const prepared = prepare(request);
  if (!prepared.ok) return prepared;
  const swap = prepared.swap;
  const amountOut = swap.amount;

  let creatorFee = 0n;
  let fromCurve = amountOut;
  if (!swap.creatorFeeOnInput) {
    fromCurve = grossUp(amountOut, swap.creatorFeeRate);
    creatorFee = fromCurve - amountOut;
  }
  if (fromCurve >= swap.reserveOut) {
    return refuse("exceeds-reserve", "amount plus any output creator fee reaches the output reserve");
  }

  const toCurve = ceilDiv(swap.reserveIn * fromCurve, swap.reserveOut - fromCurve);
  let amountIn: bigint;
  let tradeFee: bigint;
  if (swap.creatorFeeOnInput) {
    const totalRate = swap.tradeFeeRate + swap.creatorFeeRate;
    amountIn = grossUp(toCurve, totalRate);
    const totalFee = amountIn - toCurve;
    creatorFee = (totalFee * swap.creatorFeeRate) / totalRate;
    tradeFee = totalFee - creatorFee;
  } else {
    amountIn = grossUp(toCurve, swap.tradeFeeRate);
    tradeFee = amountIn - toCurve;
  }
  return finish(swap, "exact-out", amountIn, amountOut, tradeFee, creatorFee);
}
