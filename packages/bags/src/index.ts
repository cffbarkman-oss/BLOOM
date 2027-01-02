import { decodeBase58, encodeBase58 } from "@bark/solana";
import {
  DBC_MAX_CURVE_POINTS, METEORA_DBC_PROGRAM_ID, type DbcCurvePoint, type DbcDynamicFeeConfig, type DbcQuoteConfig,
} from "./dbc-quote.js";

export {
  DBC_BOUND_QUOTE_SCHEMA, DBC_FEE_DENOMINATOR, DBC_MAX_CURVE_POINTS, DBC_MAX_FEE_NUMERATOR,
  METEORA_DBC_PROGRAM_ID, bindDbcQuote, checkBoundDbcQuote, quoteDbcBoundedExactIn, quoteDbcExactIn,
} from "./dbc-quote.js";
export type {
  DbcBaseFeeConfig, DbcBindErrorCode, DbcBindRequest, DbcBindResult, DbcBoundMarket, DbcBoundQuote,
  DbcBoundQuoteCheck, DbcBoundedQuoteError, DbcBoundedQuoteErrorCode, DbcBoundedQuoteResult, DbcCheckErrorCode,
  DbcCheckResult, DbcCurvePoint, DbcDynamicFeeConfig, DbcFeeSplit, DbcNetwork, DbcNetworkCost,
  DbcQuote, DbcQuoteConfig, DbcQuoteError, DbcQuoteErrorCode, DbcQuoteRequest, DbcQuoteResult,
} from "./dbc-quote.js";
export { BAGS_MARKET_MAX_TRADE_SIZES, createBagsMarketFeed } from "./bags-devnet-market-data.js";
export type {
  BagsMarketAccount, BagsMarketAsset, BagsMarketClosedReason, BagsMarketDetail, BagsMarketFeed, BagsMarketFeedOptions,
  BagsMarketPhase, BagsMarketPrice, BagsMarketReads, BagsMarketSide, BagsMarketSuccessor, BagsMarketUnavailable,
  BagsMarketUnavailableReason, BagsMarketUnknownReason, BagsMarketView, BagsTradeEstimate,
} from "./bags-devnet-market-data.js";
export type { DammV2QuoteErrorCode } from "./bags-graduated-market-data.js";

/**
 * The two Meteora programs bags.fm actually runs on, decoded from Meteora's official IDLs.
 *
 * Corrected finding: this module used to call cpamdp... the "bags Swap" program. It is not. It is
 * Meteora DAMM v2 (cp_amm v0.2.5), and dbcij3... is Meteora Dynamic Bonding Curve (dynamic_bonding_curve
 * v0.2.2), not a "bags Swap2". Both publish IDLs, so this file is derived from them rather than from
 * instruction-shape guesswork.
 *
 * Offsets below come from the MIT-licensed @meteora-ag/cp-amm-sdk 1.5.1 and
 * @meteora-ag/dynamic-bonding-curve-sdk 2.0.1 IDLs in ../idl (see provenance there).
 * scripts/meteora-offsets.mjs derives offsets by walking the explicitly padded,
 * fixed-width fields; a test checks these constants against its output.
 */

export const METEORA_DAMM_V2_PROGRAM_ID = "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG";

/** Account discriminators, first eight bytes of every account, from the IDLs. */
export const ACCOUNT_DISCRIMINATORS = {
  pool: "f19a6d0411b16dbc",
  virtualPool: "d5e005d16245775c",
  poolConfig: "1a6c0e7b74e6812b",
} as const;

/** Full account sizes; decoders require the known prefix, not the entire account. */
export const ACCOUNT_SIZES = {
  pool: 1112,
  virtualPool: 424,
  poolConfig: 1048,
} as const;

/** Absolute byte offsets, including the eight-byte discriminator. */
export const DAMM_V2_POOL_OFFSETS = {
  "pool_fees.base_fee.base_fee_info.data": 8,
  "pool_fees.protocol_fee_percent": 48,
  "pool_fees.dynamic_fee.initialized": 56,
  "pool_fees.dynamic_fee.variable_fee_control": 68,
  "pool_fees.dynamic_fee.bin_step": 72,
  "pool_fees.dynamic_fee.volatility_accumulator": 120,
  "pool_fees.init_sqrt_price": 152,
  token_a_mint: 168,
  token_b_mint: 200,
  token_a_vault: 232,
  token_b_vault: 264,
  liquidity: 360,
  sqrt_min_price: 424,
  sqrt_max_price: 440,
  sqrt_price: 456,
  activation_point: 472,
  activation_type: 480,
  pool_status: 481,
  token_a_flag: 482,
  token_b_flag: 483,
  collect_fee_mode: 484,
  fee_version: 486,
  creator: 648,
  token_a_amount: 680,
  token_b_amount: 688,
  layout_version: 696,
} as const;

/** Absolute byte offsets of fields inside VirtualPool.pool_state. */
export const DBC_VIRTUAL_POOL_OFFSETS = {
  "volatility_tracker.volatility_accumulator": 40,
  config: 72,
  creator: 104,
  base_mint: 136,
  base_vault: 168,
  quote_vault: 200,
  base_reserve: 232,
  quote_reserve: 240,
  sqrt_price: 280,
  activation_point: 296,
  pool_type: 304,
  is_migrated: 305,
  migration_progress: 308,
  creator_base_fee: 352,
  creator_quote_fee: 360,
} as const;

/**
 * Absolute byte offsets in the DBC PoolConfig account: what quotes and migrations need. They come from the full IDL
 * in the pinned DBC SDK tarball (SHA-256 in ../idl/README.md). The excerpt in ../idl leaves this account out, so the
 * market data test walks the IDL's field list and compares.
 */
export const DBC_POOL_CONFIG_OFFSETS = {
  quote_mint: 8,
  "pool_fees.base_fee.cliff_fee_numerator": 104,
  "pool_fees.base_fee.second_factor": 112,
  "pool_fees.base_fee.third_factor": 120,
  "pool_fees.base_fee.first_factor": 128,
  "pool_fees.base_fee.base_fee_mode": 130,
  "pool_fees.dynamic_fee.initialized": 136,
  "pool_fees.dynamic_fee.variable_fee_control": 148,
  "pool_fees.dynamic_fee.bin_step": 152,
  collect_fee_mode: 232,
  migration_option: 233,
  activation_type: 234,
  token_decimal: 235,
  quote_token_flag: 238,
  migration_fee_option: 243,
  migration_quote_threshold: 264,
  migration_sqrt_price: 280,
  sqrt_start_price: 392,
  curve: 408,
} as const;

/**
 * Instruction discriminators. swap is shared by both programs, which is why a swap cannot be
 * attributed to one of them from its data alone - the program id in the message decides.
 */
export const INSTRUCTION_DISCRIMINATORS = {
  swap: "f8c69e91e17587c8",
  swap2: "414b3f4ceb5b5b88",
} as const;

export type MeteoraInstruction = "swap" | "swap2";

export class MeteoraDecodeError extends Error {
  public override readonly name = "MeteoraDecodeError";
}

function hex(bytes: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i += 1) out += (bytes[offset + i] as number).toString(16).padStart(2, "0");
  return out;
}

/** A little-endian unsigned integer of `length` bytes. */
function uint(bytes: Uint8Array, offset: number, length: number): bigint {
  let value = 0n;
  for (let i = length - 1; i >= 0; i -= 1) value = (value << 8n) | BigInt(bytes[offset + i] as number);
  return value;
}

const u64 = (bytes: Uint8Array, offset: number): bigint => uint(bytes, offset, 8);
const u128 = (bytes: Uint8Array, offset: number): bigint => uint(bytes, offset, 16);

function pubkey(bytes: Uint8Array, offset: number): string {
  return encodeBase58(bytes.slice(offset, offset + 32));
}

export interface DammV2Pool {
  tokenAMint: string;
  tokenBMint: string;
  tokenAVault: string;
  tokenBVault: string;
  liquidity: bigint;
  sqrtPrice: bigint;
  creator: string;
  tokenAAmount: bigint;
  tokenBAmount: bigint;
  layoutVersion: number;
  /** The IDL's pool-wide status field, not a circuit-breaker or exit guarantee. */
  poolStatus: DammV2PoolStatus;
}

export type DammV2PoolStatus =
  | { readonly status: "observed"; readonly raw: 0 | 1; readonly value: "enabled" | "disabled" }
  | { readonly status: "unsupported"; readonly raw: number; readonly reason: string };

function decodeDammV2PoolStatus(raw: number, layoutVersion: number): DammV2PoolStatus {
  if (layoutVersion !== 0 && layoutVersion !== 1) {
    return { status: "unsupported", raw, reason: "Unknown DAMM v2 pool layout" };
  }
  if (raw === 0) return { status: "observed", raw, value: "enabled" };
  if (raw === 1) return { status: "observed", raw, value: "disabled" };
  return { status: "unsupported", raw, reason: "Unknown DAMM v2 pool status" };
}

/** Meteora DAMM v2 Pool account (1112 bytes). Requires the fields below, not the whole account. */
export function decodeDammV2Pool(data: Uint8Array): DammV2Pool {
  const offsets = DAMM_V2_POOL_OFFSETS;
  if (data.length < offsets.layout_version + 1) throw new MeteoraDecodeError("DAMM v2 pool account is truncated: " + data.length + " bytes");
  if (hex(data, 0, 8) !== ACCOUNT_DISCRIMINATORS.pool) throw new MeteoraDecodeError("Not a Meteora DAMM v2 Pool account");
  const layoutVersion = data[offsets.layout_version] as number;
  // TODO(frontier: F15): decode the DAMM v2 circuit-breaker bitmask once its layout
  // is documented. The pinned IDL describes pool_status, not a circuit-breaker bitmask.
  return {
    tokenAMint: pubkey(data, offsets.token_a_mint),
    tokenBMint: pubkey(data, offsets.token_b_mint),
    tokenAVault: pubkey(data, offsets.token_a_vault),
    tokenBVault: pubkey(data, offsets.token_b_vault),
    liquidity: u128(data, offsets.liquidity),
    sqrtPrice: u128(data, offsets.sqrt_price),
    creator: pubkey(data, offsets.creator),
    tokenAAmount: u64(data, offsets.token_a_amount),
    tokenBAmount: u64(data, offsets.token_b_amount),
    layoutVersion,
    poolStatus: decodeDammV2PoolStatus(data[offsets.pool_status] as number, layoutVersion),
  };
}

/**
 * The stored BaseFeeInfo of a DAMM v2 pool. base_fee_mode decides what the fields mean. By time: 0 linear, 1
 * exponential. By price: 3 linear, 4 exponential. 2 is the rate limiter.
 */
export interface DammV2BaseFee {
  baseFeeMode: number;
  cliffFeeNumerator: bigint;
  /** number_of_period (u16). */
  numberOfPeriod: bigint;
  /**
   * Eight bytes, kept raw. By time: period_frequency. By price: sqrt_price_step_bps is the low half.
   * scheduler_expiration_duration is the high one.
   */
  secondFactor: bigint;
  reductionFactor: bigint;
}

/** A DAMM v2 Pool plus what its swap quote reads (src/bags-graduated-market-data.ts). Flags and modes stay raw. */
export interface DammV2QuotePool extends DammV2Pool {
  baseFee: DammV2BaseFee;
  dynamicFee: DbcDynamicFeeConfig;
  volatilityAccumulator: bigint;
  /** Percent of the venue fee that goes to the protocol. */
  protocolFeePercent: bigint;
  /** 0 caps the fee at 50%, 1 at 99%. */
  feeVersion: number;
  initSqrtPrice: bigint;
  sqrtMinPrice: bigint;
  sqrtMaxPrice: bigint;
  activationPoint: bigint;
  /** 0 slot, 1 unix timestamp. */
  activationType: number;
  /** 0 is an SPL Token mint, 1 a Token-2022 one. */
  tokenAFlag: number;
  tokenBFlag: number;
  /** 0 fees in the output token, 1 in token B, 2 in token B with a part that stays in the pool ("compounding"). */
  collectFeeMode: number;
}

/**
 * decodeDammV2Pool and the quote fields. All of them lie inside the same 697-byte prefix. BaseFeeInfo's own fields are
 * in the full IDL: PodAlignedFeeTimeScheduler and PodAlignedFeeMarketCapScheduler.
 */
export function decodeDammV2QuotePool(data: Uint8Array): DammV2QuotePool {
  const offsets = DAMM_V2_POOL_OFFSETS;
  const baseFee = offsets["pool_fees.base_fee.base_fee_info.data"];
  return {
    ...decodeDammV2Pool(data),
    baseFee: {
      cliffFeeNumerator: u64(data, baseFee),
      baseFeeMode: data[baseFee + 8] as number,
      numberOfPeriod: uint(data, baseFee + 14, 2),
      secondFactor: u64(data, baseFee + 16),
      reductionFactor: u64(data, baseFee + 24),
    },
    dynamicFee: {
      initialized: data[offsets["pool_fees.dynamic_fee.initialized"]] as number,
      binStep: uint(data, offsets["pool_fees.dynamic_fee.bin_step"], 2),
      variableFeeControl: uint(data, offsets["pool_fees.dynamic_fee.variable_fee_control"], 4),
    },
    volatilityAccumulator: u128(data, offsets["pool_fees.dynamic_fee.volatility_accumulator"]),
    protocolFeePercent: uint(data, offsets["pool_fees.protocol_fee_percent"], 1),
    feeVersion: data[offsets.fee_version] as number,
    initSqrtPrice: u128(data, offsets["pool_fees.init_sqrt_price"]),
    sqrtMinPrice: u128(data, offsets.sqrt_min_price),
    sqrtMaxPrice: u128(data, offsets.sqrt_max_price),
    activationPoint: u64(data, offsets.activation_point),
    activationType: data[offsets.activation_type] as number,
    tokenAFlag: data[offsets.token_a_flag] as number,
    tokenBFlag: data[offsets.token_b_flag] as number,
    collectFeeMode: data[offsets.collect_fee_mode] as number,
  };
}

export interface DbcVirtualPool {
  config: string;
  creator: string;
  baseMint: string;
  baseVault: string;
  quoteVault: string;
  baseReserve: bigint;
  quoteReserve: bigint;
  sqrtPrice: bigint;
  isMigrated: boolean;
  migrationProgress: number;
  creatorBaseFee: bigint;
  creatorQuoteFee: bigint;
}

/** Meteora Dynamic Bonding Curve VirtualPool account (424 bytes). */
export function decodeDbcVirtualPool(data: Uint8Array): DbcVirtualPool {
  const offsets = DBC_VIRTUAL_POOL_OFFSETS;
  if (data.length < offsets.creator_quote_fee + 8) throw new MeteoraDecodeError("DBC virtual pool account is truncated: " + data.length + " bytes");
  if (hex(data, 0, 8) !== ACCOUNT_DISCRIMINATORS.virtualPool) throw new MeteoraDecodeError("Not a Meteora DBC VirtualPool account");
  const isMigrated = data[offsets.is_migrated];
  // The boolean projection knows only 0 and 1; an unsupported byte is not observed false.
  if (isMigrated !== 0 && isMigrated !== 1) throw new MeteoraDecodeError("Unsupported DBC is_migrated flag: " + isMigrated);
  return {
    config: pubkey(data, offsets.config),
    creator: pubkey(data, offsets.creator),
    baseMint: pubkey(data, offsets.base_mint),
    baseVault: pubkey(data, offsets.base_vault),
    quoteVault: pubkey(data, offsets.quote_vault),
    baseReserve: u64(data, offsets.base_reserve),
    quoteReserve: u64(data, offsets.quote_reserve),
    sqrtPrice: u128(data, offsets.sqrt_price),
    isMigrated: isMigrated === 1,
    migrationProgress: data[offsets.migration_progress] as number,
    creatorBaseFee: u64(data, offsets.creator_base_fee),
    creatorQuoteFee: u64(data, offsets.creator_quote_fee),
  };
}

/** A DBC VirtualPool plus the three pool_state fields the curve quote reads (src/dbc-quote.ts). */
export interface DbcQuotePool extends DbcVirtualPool {
  /** pool_state.activation_point: a slot or a unix time, as the config's activation_type says. */
  activationPoint: bigint;
  /** pool_state.pool_type, kept raw: 0 is an SPL Token base mint, 1 a Token-2022 one. */
  poolType: number;
  /** pool_state.volatility_tracker.volatility_accumulator, which the dynamic fee reads. */
  volatilityAccumulator: bigint;
}

/** decodeDbcVirtualPool and the quote fields. All of them lie inside the same 368-byte prefix. */
export function decodeDbcQuotePool(data: Uint8Array): DbcQuotePool {
  const offsets = DBC_VIRTUAL_POOL_OFFSETS;
  return {
    ...decodeDbcVirtualPool(data),
    activationPoint: u64(data, offsets.activation_point),
    poolType: data[offsets.pool_type] as number,
    volatilityAccumulator: u128(data, offsets["volatility_tracker.volatility_accumulator"]),
  };
}

/** A DBC PoolConfig: what the curve quote reads, and two facts that tie it to its mints. */
export interface DbcPoolConfig extends DbcQuoteConfig {
  quoteMint: string;
  /** token_decimal: the decimals of every base mint launched from this config. */
  tokenDecimal: number;
}

/**
 * Meteora DBC PoolConfig account (1048 bytes), read from `address`. Mode and flag bytes stay raw: quoteDbcExactIn
 * refuses the ones it does not know. The caller checks the account's owner.
 */
export function decodeDbcPoolConfig(address: string, data: Uint8Array): DbcPoolConfig {
  const offsets = DBC_POOL_CONFIG_OFFSETS;
  if (data.length < ACCOUNT_SIZES.poolConfig) throw new MeteoraDecodeError("DBC pool config account is truncated: " + data.length + " bytes");
  if (hex(data, 0, 8) !== ACCOUNT_DISCRIMINATORS.poolConfig) throw new MeteoraDecodeError("Not a Meteora DBC PoolConfig account");
  const curve: DbcCurvePoint[] = [];
  for (let i = 0; i < DBC_MAX_CURVE_POINTS; i += 1) {
    const at = offsets.curve + 32 * i;
    curve.push({ sqrtPrice: u128(data, at), liquidity: u128(data, at + 16) });
  }
  return {
    address,
    quoteMint: pubkey(data, offsets.quote_mint),
    tokenDecimal: data[offsets.token_decimal] as number,
    collectFeeMode: data[offsets.collect_fee_mode] as number,
    activationType: data[offsets.activation_type] as number,
    quoteTokenFlag: data[offsets.quote_token_flag] as number,
    migrationQuoteThreshold: u64(data, offsets.migration_quote_threshold),
    migrationSqrtPrice: u128(data, offsets.migration_sqrt_price),
    sqrtStartPrice: u128(data, offsets.sqrt_start_price),
    curve,
    baseFee: {
      cliffFeeNumerator: u64(data, offsets["pool_fees.base_fee.cliff_fee_numerator"]),
      firstFactor: uint(data, offsets["pool_fees.base_fee.first_factor"], 2),
      secondFactor: u64(data, offsets["pool_fees.base_fee.second_factor"]),
      thirdFactor: u64(data, offsets["pool_fees.base_fee.third_factor"]),
      baseFeeMode: data[offsets["pool_fees.base_fee.base_fee_mode"]] as number,
    },
    dynamicFee: {
      initialized: data[offsets["pool_fees.dynamic_fee.initialized"]] as number,
      binStep: uint(data, offsets["pool_fees.dynamic_fee.bin_step"], 2),
      variableFeeControl: uint(data, offsets["pool_fees.dynamic_fee.variable_fee_control"], 4),
    },
  };
}

/** Which Meteora instruction a data buffer carries, when it is one of the two swaps. */
export function identifyMeteoraInstruction(data: Uint8Array): MeteoraInstruction | null {
  if (data.length < 8) return null;
  const tag = hex(data, 0, 8);
  if (tag === INSTRUCTION_DISCRIMINATORS.swap) return "swap";
  if (tag === INSTRUCTION_DISCRIMINATORS.swap2) return "swap2";
  return null;
}

/** An already observed instruction with its positional account keys resolved.
 * This is a read-only identity observation, not an instruction builder, proof
 * of successful execution, or financial/lifecycle finality. */
export interface MeteoraIdentityInput {
  readonly programId: string;
  readonly slot: number;
  readonly signature: string;
  readonly data: Uint8Array;
  readonly accounts: readonly string[];
}

interface MeteoraIdentity {
  readonly programId: string;
  readonly slot: number;
  readonly signature: string;
  readonly poolId: string;
  readonly baseMint: string;
  readonly quoteMint: string;
  readonly layoutVersion: string;
}

export interface DbcMigrationIdentity extends MeteoraIdentity {
  readonly kind: "migration";
  readonly curveId: string;
  readonly mintOrder: "base-quote";
}

export interface DammV2InitializationIdentity extends MeteoraIdentity {
  readonly kind: "pool-initialization";
  /** The pool stores token A/B, not economic base/quote orientation. */
  readonly mintOrder: "token-a-b";
}

export type MeteoraIdentityResult<T> =
  | { readonly status: "decoded"; readonly value: T }
  | { readonly status: "unsupported"; readonly reason: string };

const unsupported = (reason: string): MeteoraIdentityResult<never> => ({ status: "unsupported", reason });

const validMetadata = (input: MeteoraIdentityInput): boolean =>
  Number.isSafeInteger(input.slot) && input.slot >= 0 &&
  typeof input.signature === "string" && input.signature.trim().length > 0;

function validAccountKey(key: unknown): key is string {
  if (typeof key !== "string" || key.length < 32 || key.length > 44) return false;
  try {
    const bytes = decodeBase58(key);
    return bytes.length === 32 && encodeBase58(bytes) === key;
  } catch {
    return false;
  }
}

function validAccounts(accounts: readonly string[], count: number): boolean {
  if (!Array.isArray(accounts) || accounts.length < count) return false;
  for (let position = 0; position < accounts.length; position += 1) {
    if (!validAccountKey(accounts[position])) return false;
  }
  return true;
}

const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";
const TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

/** Decode DBC migration_damm_v2, not the metadata-only or DAMM v1 variants.
 * Optional second-position accounts occupy their pinned positional slots. A
 * compact or unresolved account list has no reliable identity interpretation. */
export function decodeDbcMigration(input: MeteoraIdentityInput): MeteoraIdentityResult<DbcMigrationIdentity> {
  if (input.programId !== METEORA_DBC_PROGRAM_ID) return unsupported("wrong program");
  if (!validMetadata(input)) return unsupported("invalid observation metadata");
  if (!(input.data instanceof Uint8Array) || input.data.length < 8) return unsupported("truncated data");
  if (hex(input.data, 0, 8) !== "9ca9e66735e45040") return unsupported("unknown migration discriminator");
  // Pinned IDL migration_damm_v2 has no args. Unknown argument tails are
  // unsupported; additional remaining account keys do not alter its prefix.
  if (input.data.length !== 8) return unsupported("unknown migration argument tail");
  if (!validAccounts(input.accounts, 25)) return unsupported("truncated or invalid resolved accounts");
  if (input.accounts[3] !== "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM" ||
      input.accounts[12] !== METEORA_DAMM_V2_PROGRAM_ID || input.accounts[24] !== SYSTEM_PROGRAM_ID) {
    return unsupported("unexpected pinned account role");
  }
  const [curveId, poolId, baseMint, quoteMint] = [input.accounts[0], input.accounts[4], input.accounts[13], input.accounts[14]] as const;
  if ([curveId, poolId, baseMint, quoteMint].includes(SYSTEM_PROGRAM_ID) || new Set([curveId, poolId, baseMint, quoteMint]).size !== 4) return unsupported("conflicting identity roles");
  return { status: "decoded", value: {
    kind: "migration", programId: input.programId, slot: input.slot, signature: input.signature,
    curveId, poolId, baseMint, quoteMint, mintOrder: "base-quote", layoutVersion: "dbc-0.2.2:migration_damm_v2",
  } };
}

/** Known DAMM init layouts. The account positions come from the pinned IDL's
 * account lists. Validate the full known Borsh argument prefix structurally,
 * without exposing or interpreting any amount or fee parameters. */
function validInitializationData(data: Uint8Array, customizable: boolean): boolean {
  // InitializePoolParameters: two u128 fields, then Option<u64>.
  let activationPointOffset = 40;
  if (customizable) {
    // PoolFeeParameters: 27-byte base-fee field, u16, u8, Option<32-byte
    // DynamicFeeParameters>. Following fixed fields place the final option
    // tag at offset 106 without the dynamic-fee payload.
    const dynamicFee = data[38];
    if (dynamicFee !== 0 && dynamicFee !== 1) return false;
    const dynamicFeeWidth = dynamicFee === 1 ? 32 : 0;
    const hasAlphaVault = data[71 + dynamicFeeWidth];
    if (hasAlphaVault !== 0 && hasAlphaVault !== 1) return false;
    activationPointOffset = 106 + dynamicFeeWidth;
  }
  const activationPoint = data[activationPointOffset];
  if (activationPoint !== 0 && activationPoint !== 1) return false;
  return data.length === activationPointOffset + 1 + (activationPoint === 1 ? 8 : 0);
}

/** Recognize all three pool initialization instructions in cp_amm 0.2.5. */
export function decodeDammV2PoolInitialization(input: MeteoraIdentityInput): MeteoraIdentityResult<DammV2InitializationIdentity> {
  if (input.programId !== METEORA_DAMM_V2_PROGRAM_ID) return unsupported("wrong program");
  if (!validMetadata(input)) return unsupported("invalid observation metadata");
  if (!(input.data instanceof Uint8Array) || input.data.length < 8) return unsupported("truncated data");
  let name: string;
  let poolOffset: number;
  let customizable: boolean;
  switch (hex(input.data, 0, 8)) {
    case "14a1f118bdddb402":
      name = "initialize_customizable_pool"; poolOffset = 5; customizable = true; break;
    case "5fb40aac54aee828":
      name = "initialize_pool"; poolOffset = 6; customizable = false; break;
    case "955248c5fdfc440f":
      name = "initialize_pool_with_dynamic_config"; poolOffset = 7; customizable = true; break;
    default: return unsupported("unknown pool initialization discriminator");
  }
  if (!validInitializationData(input.data, customizable)) return unsupported("truncated or invalid initialization data");
  if (!validAccounts(input.accounts, poolOffset + 14)) return unsupported("truncated or invalid resolved accounts");
  if (input.accounts[poolOffset - 1] !== "HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC" ||
      input.accounts[poolOffset + 10] !== TOKEN_2022_PROGRAM_ID || input.accounts[poolOffset + 11] !== SYSTEM_PROGRAM_ID) {
    return unsupported("unexpected pinned account role");
  }
  const [poolId, baseMint, quoteMint] = [input.accounts[poolOffset], input.accounts[poolOffset + 2], input.accounts[poolOffset + 3]] as const;
  if ([poolId, baseMint, quoteMint].includes(SYSTEM_PROGRAM_ID) || new Set([poolId, baseMint, quoteMint]).size !== 3) return unsupported("conflicting identity roles");
  return { status: "decoded", value: {
    kind: "pool-initialization", programId: input.programId, slot: input.slot, signature: input.signature,
    poolId, baseMint, quoteMint, mintOrder: "token-a-b", layoutVersion: "cp-amm-0.2.5:" + name,
  } };
}
