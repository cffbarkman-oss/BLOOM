import { isProxy } from "node:util/types";
import {
  quoteSuccessor, successorFeeNumerator, successorSpot,
  type DammV2QuoteErrorCode, type SuccessorQuote, type TransferFee,
} from "./bags-graduated-market-data.js";
import { isAddress } from "./dbc-quote.js";
import type { DammV2QuotePool } from "./index.js";

const U64 = (1n << 64n) - 1n;
const U128 = (1n << 128n) - 1n;
const BPS = 10_000n;
const MAX_AGE_MS = 30_000; // Same inclusive default as createBagsMarketFeed.
const MAX_BANK_LAG_MS = 120_000n;

/** The verified successor, mint fee and Clock share one devnet bank. */
export interface GraduatedSellRequest {
  readonly network: "devnet";
  readonly pool: DammV2QuotePool | null;
  /** Gross token A base units. */
  readonly amountIn: bigint;
  /** Null means unreported. Supply an explicit zero rate for a known fee-free mint. */
  readonly assetTransferFee: TransferFee | null;
  /** 0–9,999 whole basis points. A zero minimum is refused as in quoteDbcBoundedExactIn. */
  readonly slippageBps: number;
  readonly clock: { readonly slot: bigint; readonly unixTimestamp: bigint };
  /** Local observation and evaluation times in Unix milliseconds. */
  readonly observedAtMs: number;
  readonly nowMs: number;
}

type UnavailableReason =
  | "invalid-request" | "invalid-amount" | "invalid-slippage" | "zero-minimum-out"
  | "missing-pool" | "unreadable-pool" | "stale" | "pool-disabled" | "not-activated" | "no-liquidity"
  | "unknown-transfer-fee" | "unknown-venue-fee" | DammV2QuoteErrorCode;

export type GraduatedSellPreview =
  | {
    readonly status: "unavailable";
    readonly reason: UnavailableReason;
    readonly venueFee?: "unknown";
    readonly assetTransferFee?: "unknown";
  }
  | {
    readonly status: "quoted";
    readonly network: "devnet";
    readonly side: "sell";
    readonly observedAtMs: number;
    readonly slot: bigint;
    readonly baseMint: string;
    readonly quoteMint: string;
    readonly amountIn: bigint;
    /** Token B base units after both fees. */
    readonly expectedQuoteOut: bigint;
    /** Floor of expectedQuoteOut × (10,000 − slippageBps) / 10,000. */
    readonly worstQuoteOut: bigint;
    readonly venueFee: SuccessorQuote["venueFee"] & { readonly token: "quote" };
    /** Token A base units withheld from amountIn. */
    readonly assetTransferFee: bigint;
    readonly barkFee: 0n;
    readonly barkFeeBps: 0;
  };

function unavailable(reason: UnavailableReason): GraduatedSellPreview {
  return { status: "unavailable", reason };
}

function unknownVenueFee(reason: UnavailableReason = "unknown-venue-fee"): GraduatedSellPreview {
  return { status: "unavailable", reason, venueFee: "unknown" };
}

// Only copy named data fields. Reject accessors and proxies without invoking caller code.
function fields<T extends object, K extends keyof T>(source: T | null | undefined, ...keys: K[]): Pick<T, K> | null {
  if (source == null || typeof source !== "object" || isProxy(source) || Array.isArray(source)) return null;
  const proto = Object.getPrototypeOf(source);
  if (proto !== Object.prototype && proto !== null) return null;
  const copy = Object.create(null) as Pick<T, K>;
  for (const key of keys) {
    const field = Object.getOwnPropertyDescriptor(source, key);
    if (!field || !Object.hasOwn(field, "value")) return null;
    copy[key] = field.value;
  }
  return copy;
}

function uint(value: bigint, max: bigint): boolean {
  return typeof value === "bigint" && value >= 0n && value <= max;
}

function whole(value: number, max: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= max;
}

function venueTerms(source: DammV2QuotePool) {
  const terms = fields(source, "baseFee", "dynamicFee", "feeVersion", "protocolFeePercent", "volatilityAccumulator", "initSqrtPrice");
  if (!terms || !whole(terms.feeVersion, 1) || !uint(terms.protocolFeePercent, 100n) ||
      !uint(terms.volatilityAccumulator, U128) || !uint(terms.initSqrtPrice, U128)) return null;
  const baseFee = fields(terms.baseFee, "baseFeeMode", "cliffFeeNumerator", "numberOfPeriod", "secondFactor", "reductionFactor");
  const dynamicFee = fields(terms.dynamicFee, "initialized", "binStep", "variableFeeControl");
  if (!baseFee || !whole(baseFee.baseFeeMode, 4) || !uint(baseFee.cliffFeeNumerator, U64) ||
      !uint(baseFee.numberOfPeriod, 0xffffn) || !uint(baseFee.secondFactor, U64) || !uint(baseFee.reductionFactor, U64) ||
      !dynamicFee || !whole(dynamicFee.initialized, 1) || !uint(dynamicFee.binStep, 0xffffn) ||
      !uint(dynamicFee.variableFeeControl, 0xffff_ffffn)) return null;
  return { ...terms, baseFee, dynamicFee };
}

function poolDetails(source: DammV2QuotePool) {
  const pool = fields(source, "tokenAMint", "tokenBMint", "tokenAVault", "tokenBVault", "creator", "layoutVersion",
    "poolStatus", "tokenAFlag", "tokenBFlag", "collectFeeMode", "activationType", "activationPoint",
    "liquidity", "tokenAAmount", "tokenBAmount", "sqrtPrice", "sqrtMinPrice", "sqrtMaxPrice");
  if (!pool || pool.layoutVersion !== 1 || !whole(pool.collectFeeMode, 2) ||
      !whole(pool.tokenAFlag, 1) || !whole(pool.tokenBFlag, 1) || !whole(pool.activationType, 1) ||
      !uint(pool.activationPoint, U64) || !uint(pool.liquidity, U128) ||
      !uint(pool.tokenAAmount, U64) || !uint(pool.tokenBAmount, U64) ||
      !uint(pool.sqrtPrice, U128) || !uint(pool.sqrtMinPrice, U128) || !uint(pool.sqrtMaxPrice, U128) ||
      pool.sqrtPrice === 0n || pool.sqrtPrice < pool.sqrtMinPrice || pool.sqrtPrice > pool.sqrtMaxPrice) return null;
  const addresses = [pool.tokenAMint, pool.tokenBMint, pool.tokenAVault, pool.tokenBVault];
  if (!addresses.every((key, i) => isAddress(key) && addresses.indexOf(key) === i) || !isAddress(pool.creator)) return null;
  const status: { status: string; raw: number; value?: string } = pool.poolStatus;
  const observed = fields(status, "status", "raw", "value");
  if (observed?.status !== "observed") return null;
  const { raw, value } = observed;
  if (!(raw === 0 && value === "enabled") && !(raw === 1 && value === "disabled")) return null;
  return { ...pool, poolStatus: { status: observed.status, raw, value } as const };
}

/**
 * Read-only estimate for one observation. The caller verifies pool identity and bank ordering.
 * The observation expires after 30 seconds. At observation, bank lag may reach 120 seconds.
 * Only the bank clock selects the fee period.
 * No transaction, wallet, network access or retained quote.
 */
export function graduatedSellPreview(request: GraduatedSellRequest): GraduatedSellPreview {
  const input = fields(request, "network", "amountIn", "slippageBps", "clock", "observedAtMs", "nowMs");
  if (!input || input.network !== "devnet") return unavailable("invalid-request");
  const { amountIn, slippageBps, observedAtMs, nowMs } = input;
  if (!whole(observedAtMs, Number.MAX_SAFE_INTEGER) || !whole(nowMs, Number.MAX_SAFE_INTEGER)) {
    return unavailable("invalid-request");
  }
  if (nowMs < observedAtMs || nowMs - observedAtMs > MAX_AGE_MS) return unavailable("stale");
  if (!uint(amountIn, U64) || amountIn === 0n) return unavailable("invalid-amount");
  if (!whole(slippageBps, 9_999)) return unavailable("invalid-slippage");
  const clock = fields(input.clock, "slot", "unixTimestamp");
  if (!clock || !uint(clock.slot, U64) || !uint(clock.unixTimestamp, U64 >> 1n)) return unavailable("invalid-request");
  if (BigInt(observedAtMs) - clock.unixTimestamp * 1_000n > MAX_BANK_LAG_MS) return unavailable("stale");

  const source = fields(request, "pool")?.pool;
  if (source == null) return unavailable("missing-pool");
  const details = poolDetails(source);
  if (!details) return unavailable("unreadable-pool");
  if (details.poolStatus.value === "disabled") return unavailable("pool-disabled");
  if (details.tokenBFlag !== 0) return unavailable("unsupported-quote-token");
  const point = details.activationType === 0 ? clock.slot : clock.unixTimestamp;
  if (point < details.activationPoint) return unavailable("not-activated");

  const terms = venueTerms(source);
  if (!terms) return unknownVenueFee();
  const pool = { ...details, ...terms };
  if (successorSpot(pool) === null) return unavailable("no-liquidity");
  const numerator = successorFeeNumerator(pool, point);
  if (typeof numerator !== "bigint") return unknownVenueFee(numerator);

  // quoteSuccessor interprets null as a known zero. Never pass missing evidence through.
  const reported = fields(request, "assetTransferFee")?.assetTransferFee;
  const fee = fields(reported, "basisPoints", "maximumFee");
  if (!fee || !whole(fee.basisPoints, 10_000) || !uint(fee.maximumFee, U64) ||
      (pool.tokenAFlag === 0 && fee.basisPoints > 0 && fee.maximumFee > 0n)) {
    return { status: "unavailable", reason: "unknown-transfer-fee", assetTransferFee: "unknown" };
  }
  const result = quoteSuccessor(pool, numerator, fee, "sell", amountIn);
  if (!result.ok) return unavailable(result.error.code);
  const { amountOut, venueFee, assetTransferFee } = result.quote;
  if (venueFee.token !== "quote") return unknownVenueFee();
  const worstQuoteOut = amountOut * (BPS - BigInt(slippageBps)) / BPS;
  if (worstQuoteOut === 0n) return unavailable("zero-minimum-out");
  return {
    status: "quoted", network: "devnet", side: "sell", observedAtMs, slot: clock.slot,
    baseMint: pool.tokenAMint, quoteMint: pool.tokenBMint, amountIn,
    expectedQuoteOut: amountOut, worstQuoteOut, venueFee: { ...venueFee, token: venueFee.token },
    assetTransferFee, barkFee: 0n, barkFeeBps: 0,
  };
}
