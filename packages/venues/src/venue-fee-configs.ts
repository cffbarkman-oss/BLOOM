import { encodeBase58 } from "@bark/solana";

/**
 * Read-only fee-config decoders for the launch venues (queue item venue-fee-live-read).
 *
 * Six account kinds are covered: DBC PoolConfig, DAMM v2 Config and Pool, LaunchLab GlobalConfig and PlatformConfig,
 * and CPMM AmmConfig. Each decoder checks the exact data length and the Anchor discriminator
 * (the first 8 bytes of sha256("account:" + account name)). Then it reads the fee fields only. Anything else is
 * refused with a VenueFeeConfigError: another length or discriminator, or an enum or flag byte the pinned program
 * does not define. A decoder does not judge whether a stored rate is sensible. The quote modules
 * refuse rates that cannot price (launchlab-quote.ts, raydium-cpmm-quote.ts).
 *
 * observeVenueFees() turns already-fetched bytes into one reading per fee field. With bytes, a field is "observed"
 * and carries the slot of the read, with one exception. A type-1 (dynamic) DAMM v2 Config holds no pool fees, so its
 * fee fields are "unavailable" and name the DAMM v2 Pool to read instead.
 * Undefined bytes, from a failed or missing read, make every field "unknown" and
 * never 0 (F5). Malformed bytes throw, which is not the same as unknown. This module holds no venue fee value, no
 * endpoint, no environment read and no default network: a venue fee is read live, never kept as a constant
 * (LAUNCH-VENUE-ZERO-FEE-PROFILE.md section 7.1).
 *
 * The caller checks the account's owner program first: a discriminator names an account type, not a program.
 *
 * Offsets below are absolute, so they include the 8 discriminator bytes. Citation keys (reference reading only;
 * no venue code is copied here):
 * - DBC: Meteora DBC program source, commit 4d8f638b, files under programs/dynamic-bonding-curve/src/.
 * - DAMM: Meteora DAMM v2 program source, damm-v2@bc7c433f, files under programs/cp-amm/src/.
 * - LL-IDL: the deployed devnet LaunchLab IDL (raydium_launchpad 0.2.0, JSON sha256 90d07f96...). LaunchLab source
 *   is not public. These offsets are unverified against program source and the mainnet IDL.
 * - CPMM: raydium-cp-swap@3d691227, files under programs/cp-swap/src/.
 */

/**
 * One fee field: "observed" was read from a fetched account at that slot; "unknown" was not read. "unavailable" was
 * read at that slot, but the account holds no such fee. Its `readFrom` names the kind of account that holds the fee,
 * and its `reason` says who sets it there. Only a type-1 (dynamic) DAMM v2 Config gives it.
 */
export type FeeReading<T> =
  | { readonly state: "observed"; readonly value: T; readonly slot: number }
  | { readonly state: "unknown" }
  | {
    readonly state: "unavailable";
    readonly reason: FeeUnavailableReason;
    readonly readFrom: VenueFeeAccountKind;
    readonly slot: number;
  };

/**
 * Why a fee field of a type-1 (dynamic) DAMM v2 Config is "unavailable". The program writes no fee into such a config
 * (DAMM:state/config.rs:326-336). Each of its pools stores its own fees in the DAMM v2 Pool account:
 * - "set by the pool creator": the creator's parameters set the base fee, dynamic fee, compounding fee and collect
 *   mode (DAMM:instructions/initialize_pool/ix_initialize_pool_with_dynamic_config.rs:188-199, 240-256).
 * - "set by the program for each pool": the protocol and referral percents, which are program constants
 *   (DAMM:params/fee_parameters.rs:96-97, 106-107).
 */
export type FeeUnavailableReason = "set by the pool creator" | "set by the program for each pool";

/**
 * The dynamic-fee parameters, stored in the same order by DBC:state/config.rs:295-303, DAMM:state/config.rs:144-152
 * and DAMM:state/fee.rs:243-251. The live volatility state of a pool is not decoded.
 */
export interface MeteoraDynamicFee {
  /** 0 off, 1 on. Any other byte is refused (see dynamicFee below). */
  readonly initialized: 0 | 1;
  /** u32. */
  readonly maxVolatilityAccumulator: bigint;
  /** u32. */
  readonly variableFeeControl: bigint;
  /** u16. */
  readonly binStep: bigint;
  /** u16. */
  readonly filterPeriod: bigint;
  /** u16. */
  readonly decayPeriod: bigint;
  /** u16. */
  readonly reductionFactor: bigint;
}

/**
 * DBC BaseFeeConfig as stored (DBC:state/config.rs:235-243), with field names from the DBC quote config type.
 * The cliff numerator is over 1,000,000,000. The factors mean different things per mode (DBC:state/config.rs:237-238
 * for the schedulers, 253-257 for the rate limiter).
 */
export interface DbcBaseFee {
  /** 0 fee scheduler linear, 1 fee scheduler exponential, 2 rate limiter, deprecated (DBC:state/config.rs:60-67). */
  readonly baseFeeMode: 0 | 1 | 2;
  /** u64. */
  readonly cliffFeeNumerator: bigint;
  /** u16: number_of_period in modes 0 and 1, fee_increment_bps in mode 2. */
  readonly firstFactor: bigint;
  /** u64: period_frequency in modes 0 and 1, max_limiter_duration in mode 2. */
  readonly secondFactor: bigint;
  /** u64: reduction_factor in modes 0 and 1, reference_amount in mode 2. */
  readonly thirdFactor: bigint;
}

/**
 * DAMM v2 BaseFeeInfo is 32 bytes. Their meaning follows the mode byte at offset 8 of the blob
 * (DAMM:base_fee/base_fee_serde.rs:37). The cliff numerator is over 1,000,000,000.
 */
export type DammV2BaseFee =
  | {
    /** 0 time scheduler linear, 1 time scheduler exponential (DAMM:state/fee.rs:44-49). */
    readonly baseFeeMode: 0 | 1;
    readonly cliffFeeNumerator: bigint;
    /** u16. */
    readonly numberOfPeriod: bigint;
    /** u64. */
    readonly periodFrequency: bigint;
    /** u64. */
    readonly reductionFactor: bigint;
  }
  | {
    /**
     * 2 rate limiter, deprecated: no new config or pool can choose it (DAMM:params/fee_parameters.rs:38-41,
     * instructions/initialize_pool/ix_initialize_pool.rs:219). For an existing pool, the program charges the cliff as a
     * flat base fee at any point and size (DAMM:base_fee/fee_rate_limiter.rs:105-113). The limiter fields below are
     * stored, but they do not change the fee. The cp-amm SDK 1.5.1 quote still applies the limiter
     * (src/math/poolFees/baseFee/baseFeesHandler.ts:70-99). So inside the limiter window it can quote more than the
     * pool charges.
     */
    readonly baseFeeMode: 2;
    readonly cliffFeeNumerator: bigint;
    /** u16. */
    readonly feeIncrementBps: bigint;
    /** u32. */
    readonly maxLimiterDuration: bigint;
    /** u32. */
    readonly maxFeeBps: bigint;
    /** u64. */
    readonly referenceAmount: bigint;
  }
  | {
    /** 3 market-cap scheduler linear, 4 market-cap scheduler exponential (DAMM:state/fee.rs:52-57). */
    readonly baseFeeMode: 3 | 4;
    readonly cliffFeeNumerator: bigint;
    /** u16. */
    readonly numberOfPeriod: bigint;
    /** u32. */
    readonly sqrtPriceStepBps: bigint;
    /** u32. */
    readonly schedulerExpirationDuration: bigint;
    /** u64. */
    readonly reductionFactor: bigint;
  };

/** Fee fields of a DBC PoolConfig. DBC has no instruction that changes them (MR section 2.1). */
export interface DbcPoolConfigFees {
  /** The partner address that claims the partner share of trading fees. */
  readonly feeClaimer: string;
  readonly baseFee: DbcBaseFee;
  readonly dynamicFee: MeteoraDynamicFee;
  /** 0 fees in the quote token, 1 fees in the output token (DBC:state/virtual_pool.rs:40-45). */
  readonly collectFeeMode: 0 | 1;
  /** u8 percent of the non-protocol trading fee that goes to the creator (DBC:state/config.rs:1206-1225). */
  readonly creatorTradingFeePercentage: bigint;
  /** u64 lamports. */
  readonly poolCreationFee: bigint;
  /** Options 0 to 5 are fixed DAMM fee tiers and 6 is Customizable (DBC:state/config.rs:544-552). */
  readonly migrationFeeOption: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  /** u8 percent of the quote amount at migration taken as a migration fee. */
  readonly migrationFeePercentage: bigint;
  /** u8 percent of that migration fee that goes to the creator. */
  readonly creatorMigrationFeePercentage: bigint;
  /**
   * u16: the base fee of the migrated pool in basis points, for option 6. The other migrated-pool fee fields
   * (DBC:state/config.rs:660-672) are not read: after migration, read the DAMM v2 Pool.
   */
  readonly migratedPoolFeeBps: bigint;
}

/**
 * Fee fields of a DAMM v2 Config. Every pool made from a static config (type 0) takes these fees
 * (DAMM:state/config.rs:121-140). A dynamic config (type 1) gives none. Its fee bytes stay 0, and each of its pools
 * keeps its own fees. observeVenueFees() reads each of those fields as "unavailable" (FeeUnavailableReason), never as
 * an observed 0.
 */
export interface DammV2ConfigFees {
  readonly baseFee: DammV2BaseFee;
  readonly dynamicFee: MeteoraDynamicFee;
  /** u8 percent of the trading fee taken by the protocol. */
  readonly protocolFeePercent: bigint;
  /** u8 percent of the protocol fee paid to a referrer. */
  readonly referralFeePercent: bigint;
  /** u16 basis points, only non-zero with collect mode 2 (DAMM:state/config.rs:47-48). */
  readonly compoundingFeeBps: bigint;
  /** 0 both tokens, 1 only token B, 2 compounding (DAMM:state/pool.rs:49-57). */
  readonly collectFeeMode: 0 | 1 | 2;
  /** 0 static: pools take these fees. 1 dynamic: each pool keeps its own (DAMM:state/config.rs:30-36). */
  readonly configType: 0 | 1;
}

/** Fee fields of a DAMM v2 Pool: the fees it charges at the read. An operator may change them. */
export interface DammV2PoolFees {
  readonly baseFee: DammV2BaseFee;
  readonly dynamicFee: MeteoraDynamicFee;
  /** u8 percent of the trading fee taken by the protocol. */
  readonly protocolFeePercent: bigint;
  /** u8 percent of the protocol fee paid to a referrer. */
  readonly referralFeePercent: bigint;
  /** u16 basis points, only non-zero with collect mode 2. */
  readonly compoundingFeeBps: bigint;
  /** 0 both tokens, 1 only token B, 2 compounding (DAMM:state/pool.rs:49-57). */
  readonly collectFeeMode: 0 | 1 | 2;
  /** 0 caps the total fee at 50%, 1 caps it at 99% (DAMM:state/pool.rs:157-158, constants.rs:143-149). */
  readonly feeVersion: 0 | 1;
}

/** Fee fields of a LaunchLab GlobalConfig. Rates are over 1,000,000 (launchlab-quote.ts). */
export interface LaunchLabGlobalConfigFees {
  /** u64: Raydium's protocol fee rate on curve trades. */
  readonly tradeFeeRate: bigint;
  /** u64 lamports charged at migration. */
  readonly migrateFee: bigint;
  /** u64: the highest share fee rate a trade may carry. */
  readonly maxShareFeeRate: bigint;
}

/** Fee fields of a LaunchLab PlatformConfig. Rates and scales are over 1,000,000. */
export interface LaunchLabPlatformConfigFees {
  /** u64: the platform's fee rate on curve trades. */
  readonly feeRate: bigint;
  /** u64: the token creator's fee rate on curve trades. */
  readonly creatorFeeRate: bigint;
  /** u64: the platform's share of the migrated LP. */
  readonly platformScale: bigint;
  /** u64: the creator's share of the migrated LP. */
  readonly creatorScale: bigint;
  /** u64: the burned share of the migrated LP. */
  readonly burnScale: bigint;
  /** u64: the share of base tokens vested to the platform. */
  readonly platformVestingScale: bigint;
  /** Who becomes the CPMM creator of record at migration; the default key leaves the launch creator. */
  readonly platformCpCreator: string;
  /** The CPMM AmmConfig that a migrated pool uses; its rates apply after graduation. */
  readonly cpswapConfig: string;
}

/** Fee fields of a CPMM AmmConfig. Rates are over 1,000,000 (CPMM:curve/fees.rs:3). */
export interface CpmmAmmConfigFees {
  /** u64 (CPMM:states/config.rs:15-16). */
  readonly tradeFeeRate: bigint;
  /** u64: share of the trade fee kept by the protocol (CPMM:states/config.rs:17-18). */
  readonly protocolFeeRate: bigint;
  /** u64: share of the trade fee kept by the fund (CPMM:states/config.rs:19-20). */
  readonly fundFeeRate: bigint;
  /** u64 (CPMM:states/config.rs:27-28). */
  readonly creatorFeeRate: bigint;
  /**
   * u64: share of the creator fee kept by the protocol. A CreatorFeeShare account of the pool creator overrides it;
   * that account is not read here (CPMM:states/config.rs:29-32).
   */
  readonly creatorFeeShareRate: bigint;
  /** u64 lamports charged to create a pool (CPMM:states/config.rs:21-22). */
  readonly createPoolFee: bigint;
}

export interface VenueFeeFieldsByKind {
  readonly "dbc-pool-config": DbcPoolConfigFees;
  readonly "damm-v2-config": DammV2ConfigFees;
  readonly "damm-v2-pool": DammV2PoolFees;
  readonly "launchlab-global-config": LaunchLabGlobalConfigFees;
  readonly "launchlab-platform-config": LaunchLabPlatformConfigFees;
  readonly "cpmm-amm-config": CpmmAmmConfigFees;
}

export type VenueFeeAccountKind = keyof VenueFeeFieldsByKind;

export type VenueFeeReadings<K extends VenueFeeAccountKind> = {
  readonly [F in keyof VenueFeeFieldsByKind[K]]: FeeReading<VenueFeeFieldsByKind[K][F]>;
};

export interface VenueFeeAccountSpec {
  /** The Anchor account name; its discriminator is the first 8 bytes of sha256("account:" + account). */
  readonly account: string;
  /** The exact data length, discriminator included. */
  readonly size: number;
  /** Lowercase hex of the 8 discriminator bytes. */
  readonly discriminator: string;
  /** Where the layout comes from. */
  readonly layout: string;
}

export const VENUE_FEE_ACCOUNTS: { readonly [K in VenueFeeAccountKind]: VenueFeeAccountSpec } = Object.freeze({
  "dbc-pool-config": Object.freeze({
    account: "PoolConfig", size: 1048, discriminator: "1a6c0e7b74e6812b",
    layout: "DBC:state/config.rs:585-681, INIT_SPACE 1040 plus the discriminator",
  }),
  "damm-v2-config": Object.freeze({
    account: "Config", size: 328, discriminator: "9b0caae01efacc82",
    layout: "DAMM:state/config.rs:182-209, INIT_SPACE 320 plus the discriminator",
  }),
  "damm-v2-pool": Object.freeze({
    account: "Pool", size: 1112, discriminator: "f19a6d0411b16dbc",
    layout: "DAMM:state/pool.rs:110-185, INIT_SPACE 1104 plus the discriminator",
  }),
  "launchlab-global-config": Object.freeze({
    account: "GlobalConfig", size: 371, discriminator: "95089ccaa0fcb0d9",
    layout: "LL-IDL account GlobalConfig (devnet deployed IDL)",
  }),
  "launchlab-platform-config": Object.freeze({
    account: "PlatformConfig", size: 944, discriminator: "a04e8000f853e6a0",
    layout: "LL-IDL account PlatformConfig (devnet deployed IDL)",
  }),
  "cpmm-amm-config": Object.freeze({
    account: "AmmConfig", size: 236, discriminator: "daf42168cbcb2b6f",
    layout: "CPMM:states/config.rs:8-39, LEN 236 with the discriminator",
  }),
});

/** The fields observeVenueFees() returns for each kind, in the order the decoders build them. */
export const VENUE_FEE_FIELD_NAMES = Object.freeze({
  "dbc-pool-config": Object.freeze([
    "feeClaimer", "baseFee", "dynamicFee", "collectFeeMode", "creatorTradingFeePercentage", "poolCreationFee",
    "migrationFeeOption", "migrationFeePercentage", "creatorMigrationFeePercentage", "migratedPoolFeeBps",
  ] as const),
  "damm-v2-config": Object.freeze([
    "baseFee", "dynamicFee", "protocolFeePercent", "referralFeePercent", "compoundingFeeBps", "collectFeeMode", "configType",
  ] as const),
  "damm-v2-pool": Object.freeze([
    "baseFee", "dynamicFee", "protocolFeePercent", "referralFeePercent", "compoundingFeeBps", "collectFeeMode", "feeVersion",
  ] as const),
  "launchlab-global-config": Object.freeze(["tradeFeeRate", "migrateFee", "maxShareFeeRate"] as const),
  "launchlab-platform-config": Object.freeze([
    "feeRate", "creatorFeeRate", "platformScale", "creatorScale", "burnScale", "platformVestingScale",
    "platformCpCreator", "cpswapConfig",
  ] as const),
  "cpmm-amm-config": Object.freeze([
    "tradeFeeRate", "protocolFeeRate", "fundFeeRate", "creatorFeeRate", "creatorFeeShareRate", "createPoolFee",
  ] as const),
}) satisfies { readonly [K in VenueFeeAccountKind]: readonly (keyof VenueFeeFieldsByKind[K])[] };

export type VenueFeeConfigErrorCode = "kind" | "bytes" | "size" | "discriminator" | "value" | "slot";

/** Bytes or arguments that are not a readable fee account. Distinct from "unknown", which means not read. */
export class VenueFeeConfigError extends Error {
  constructor(readonly code: VenueFeeConfigErrorCode, message: string) {
    super(message);
    this.name = "VenueFeeConfigError";
  }
}

const FLAG = Object.freeze([0, 1] as const);
const DBC_BASE_FEE_MODES = Object.freeze([0, 1, 2] as const);
const DBC_COLLECT_FEE_MODES = Object.freeze([0, 1] as const);
const DBC_MIGRATION_FEE_OPTIONS = Object.freeze([0, 1, 2, 3, 4, 5, 6] as const);
const DAMM_BASE_FEE_MODES = Object.freeze([0, 1, 2, 3, 4] as const);
const DAMM_COLLECT_FEE_MODES = Object.freeze([0, 1, 2] as const);
const DAMM_CONFIG_TYPES = Object.freeze([0, 1] as const);
const DAMM_FEE_VERSIONS = Object.freeze([0, 1] as const);

function accountView(data: Uint8Array, kind: VenueFeeAccountKind): DataView {
  const spec = VENUE_FEE_ACCOUNTS[kind];
  if (!(data instanceof Uint8Array)) throw new VenueFeeConfigError("bytes", kind + ": account data must be a Uint8Array");
  if (data.length !== spec.size) {
    throw new VenueFeeConfigError("size",
      kind + ": " + spec.account + " data is " + String(spec.size) + " bytes, got " + String(data.length));
  }
  let seen = "";
  for (let at = 0; at < 8; at += 1) seen += data[at].toString(16).padStart(2, "0");
  if (seen !== spec.discriminator) {
    throw new VenueFeeConfigError("discriminator", kind + ": the first 8 bytes are not the " + spec.account + " discriminator");
  }
  return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

const u8 = (view: DataView, at: number): bigint => BigInt(view.getUint8(at));
const u16 = (view: DataView, at: number): bigint => BigInt(view.getUint16(at, true));
const u32 = (view: DataView, at: number): bigint => BigInt(view.getUint32(at, true));
const u64 = (view: DataView, at: number): bigint => view.getBigUint64(at, true);
const address = (data: Uint8Array, at: number): string => encodeBase58(data.subarray(at, at + 32));

/** An enum or flag byte, refused unless the pinned program defines that value. */
function code<T extends number>(view: DataView, at: number, allowed: readonly T[], what: string): T {
  const value = view.getUint8(at);
  if (!(allowed as readonly number[]).includes(value)) {
    throw new VenueFeeConfigError("value", what + " is " + String(value) + ", not one of " + allowed.join(", "));
  }
  return value as T;
}

/**
 * The dynamic-fee block at `at`, with the same relative offsets in all three structs: initialized +0,
 * max_volatility_accumulator +8, variable_fee_control +12, bin_step +16, filter_period +18, decay_period +20,
 * reduction_factor +22. Only 0 and 1 are accepted for initialized. DAMM's two config readers disagree on other
 * bytes: DAMM:state/config.rs:97 checks for 1 and :162 checks for 0. DBC and DAMM pools read any non-zero byte as on
 * (DBC:state/config.rs:311-313, DAMM:state/fee.rs:327-329), and Bark's DBC quote refuses it
 * (packages/bags/src/dbc-quote.ts:305). DAMM writes only 0 or 1 into a pool (DAMM:state/config.rs:162-166).
 */
function dynamicFee(view: DataView, at: number, what: string): MeteoraDynamicFee {
  return Object.freeze({
    initialized: code(view, at, FLAG, what + " dynamic_fee.initialized"),
    maxVolatilityAccumulator: u32(view, at + 8),
    variableFeeControl: u32(view, at + 12),
    binStep: u16(view, at + 16),
    filterPeriod: u16(view, at + 18),
    decayPeriod: u16(view, at + 20),
    reductionFactor: u16(view, at + 22),
  });
}

/**
 * The 32-byte DAMM v2 BaseFeeInfo at `at`: cliff_fee_numerator u64 at +0 and base_fee_mode u8 at +8 in every mode
 * (DAMM:base_fee/base_fee_serde.rs:37; the program refuses another mode at :43). The other fields follow the pod
 * struct for the mode: DAMM:base_fee/fee_time_scheduler.rs:53-60, fee_rate_limiter.rs:53-61 and
 * fee_market_cap_scheduler.rs:56-64.
 */
function dammBaseFee(view: DataView, at: number, what: string): DammV2BaseFee {
  const cliffFeeNumerator = u64(view, at);
  const baseFeeMode = code(view, at + 8, DAMM_BASE_FEE_MODES, what + " base_fee_mode");
  if (baseFeeMode === 0 || baseFeeMode === 1) {
    return Object.freeze({
      baseFeeMode, cliffFeeNumerator,
      numberOfPeriod: u16(view, at + 14), periodFrequency: u64(view, at + 16), reductionFactor: u64(view, at + 24),
    });
  }
  if (baseFeeMode === 2) {
    return Object.freeze({
      baseFeeMode, cliffFeeNumerator,
      feeIncrementBps: u16(view, at + 14), maxLimiterDuration: u32(view, at + 16), maxFeeBps: u32(view, at + 20),
      referenceAmount: u64(view, at + 24),
    });
  }
  return Object.freeze({
    baseFeeMode, cliffFeeNumerator,
    numberOfPeriod: u16(view, at + 14), sqrtPriceStepBps: u32(view, at + 16),
    schedulerExpirationDuration: u32(view, at + 20), reductionFactor: u64(view, at + 24),
  });
}

/** DBC PoolConfig, 1048 bytes. Offsets: DBC:state/config.rs, fields in declaration order (585-679). */
export function decodeDbcPoolConfigFees(data: Uint8Array): DbcPoolConfigFees {
  const view = accountView(data, "dbc-pool-config");
  const what = "dbc-pool-config";
  return Object.freeze({
    feeClaimer: address(data, 40), // :589
    // pool_fees at 104 (:593) holds base_fee at 104 (:72, BaseFeeConfig :235-243) and dynamic_fee at 136 (:73, :295-305).
    baseFee: Object.freeze({
      baseFeeMode: code(view, 130, DBC_BASE_FEE_MODES, what + " base_fee_mode"), // :242, variants :60-67
      cliffFeeNumerator: u64(view, 104), // :236
      firstFactor: u16(view, 128), // :241
      secondFactor: u64(view, 112), // :239
      thirdFactor: u64(view, 120), // :240
    }),
    dynamicFee: dynamicFee(view, 136, what),
    // DBC:state/virtual_pool.rs:40-45 defines the modes; DBC:state/fee.rs:126-127 refuses others.
    collectFeeMode: code(view, 232, DBC_COLLECT_FEE_MODES, what + " collect_fee_mode"), // :611
    creatorTradingFeePercentage: u8(view, 245), // :637
    poolCreationFee: u64(view, 368), // :670
    migrationFeeOption: code(view, 243, DBC_MIGRATION_FEE_OPTIONS, what + " migration_fee_option"), // :633
    migrationFeePercentage: u8(view, 247), // :641
    creatorMigrationFeePercentage: u8(view, 248), // :643
    migratedPoolFeeBps: u16(view, 362), // :664
  });
}

/**
 * DAMM v2 Config, 328 bytes. Offsets: DAMM:state/config.rs (Config :182-207, PoolFeesConfig :40-50). It returns the
 * stored bytes for both config types. In a type-1 config they are zeros that no pool pays. Show fees through
 * observeVenueFees(), which reads them as "unavailable".
 */
export function decodeDammV2ConfigFees(data: Uint8Array): DammV2ConfigFees {
  const view = accountView(data, "damm-v2-config");
  const what = "damm-v2-config";
  return Object.freeze({
    baseFee: dammBaseFee(view, 72, what), // pool_fees at 72 (:188), base_fee (:41, BaseFeeInfo :57-59)
    dynamicFee: dynamicFee(view, 104, what), // :42, DynamicFeeConfig :144-155
    protocolFeePercent: u8(view, 152), // :43
    referralFeePercent: u8(view, 154), // :45
    compoundingFeeBps: u16(view, 158), // :48
    collectFeeMode: code(view, 201, DAMM_COLLECT_FEE_MODES, what + " collect_fee_mode"), // :192, DAMM:state/pool.rs:49-57
    configType: code(view, 202, DAMM_CONFIG_TYPES, what + " config_type"), // :194, variants :30-36; type 1 holds no pool fees
  });
}

/** DAMM v2 Pool, 1112 bytes. Offsets: DAMM:state/pool.rs (Pool :110-183) and DAMM:state/fee.rs (:66-90). */
export function decodeDammV2PoolFees(data: Uint8Array): DammV2PoolFees {
  const view = accountView(data, "damm-v2-pool");
  const what = "damm-v2-pool";
  return Object.freeze({
    baseFee: dammBaseFee(view, 8, what), // pool_fees at 8 (pool.rs:112), base_fee (fee.rs:70, BaseFeeStruct :96-99)
    dynamicFee: dynamicFee(view, 56, what), // fee.rs:87, DynamicFeeStruct :243-257
    protocolFeePercent: u8(view, 48), // fee.rs:76
    referralFeePercent: u8(view, 50), // fee.rs:80
    compoundingFeeBps: u16(view, 54), // fee.rs:84
    collectFeeMode: code(view, 484, DAMM_COLLECT_FEE_MODES, what + " collect_fee_mode"), // pool.rs:154, :49-57
    feeVersion: code(view, 486, DAMM_FEE_VERSIONS, what + " fee_version"), // pool.rs:158, constants.rs:143-149
  });
}

/** LaunchLab GlobalConfig, 371 bytes. Offsets: LL-IDL GlobalConfig, fields in IDL order. */
export function decodeLaunchLabGlobalConfigFees(data: Uint8Array): LaunchLabGlobalConfigFees {
  const view = accountView(data, "launchlab-global-config");
  return Object.freeze({
    tradeFeeRate: u64(view, 27), // trade_fee_rate
    migrateFee: u64(view, 19), // migrate_fee
    maxShareFeeRate: u64(view, 35), // max_share_fee_rate
  });
}

/**
 * LaunchLab PlatformConfig, 944 bytes. Offsets: LL-IDL PlatformConfig, fields in IDL order. The name, web and img
 * text (bytes 112 to 688) is not read.
 */
export function decodeLaunchLabPlatformConfigFees(data: Uint8Array): LaunchLabPlatformConfigFees {
  const view = accountView(data, "launchlab-platform-config");
  return Object.freeze({
    feeRate: u64(view, 104), // fee_rate
    creatorFeeRate: u64(view, 720), // creator_fee_rate
    platformScale: u64(view, 80), // platform_scale
    creatorScale: u64(view, 88), // creator_scale
    burnScale: u64(view, 96), // burn_scale
    platformVestingScale: u64(view, 792), // platform_vesting_scale
    platformCpCreator: address(data, 800), // platform_cp_creator
    cpswapConfig: address(data, 688), // cpswap_config
  });
}

/** CPMM AmmConfig, 236 bytes. Offsets: CPMM:states/config.rs:8-34; Borsh with no padding between fields. */
export function decodeCpmmAmmConfigFees(data: Uint8Array): CpmmAmmConfigFees {
  const view = accountView(data, "cpmm-amm-config");
  return Object.freeze({
    tradeFeeRate: u64(view, 12), // :16
    protocolFeeRate: u64(view, 20), // :18
    fundFeeRate: u64(view, 28), // :20
    creatorFeeRate: u64(view, 108), // :28
    creatorFeeShareRate: u64(view, 116), // :32
    createPoolFee: u64(view, 36), // :22
  });
}

const DECODERS: { readonly [K in VenueFeeAccountKind]: (data: Uint8Array) => VenueFeeFieldsByKind[K] } = Object.freeze({
  "dbc-pool-config": decodeDbcPoolConfigFees,
  "damm-v2-config": decodeDammV2ConfigFees,
  "damm-v2-pool": decodeDammV2PoolFees,
  "launchlab-global-config": decodeLaunchLabGlobalConfigFees,
  "launchlab-platform-config": decodeLaunchLabPlatformConfigFees,
  "cpmm-amm-config": decodeCpmmAmmConfigFees,
});

const UNKNOWN: FeeReading<never> = Object.freeze({ state: "unknown" });

/**
 * The reason of each fee field in a type-1 DAMM v2 Config (FeeUnavailableReason). configType is left out: it stays
 * observed, and its value withholds the rest.
 */
const DAMM_DYNAMIC_CONFIG_REASONS = Object.freeze({
  baseFee: "set by the pool creator",
  dynamicFee: "set by the pool creator",
  protocolFeePercent: "set by the program for each pool",
  referralFeePercent: "set by the program for each pool",
  compoundingFeeBps: "set by the pool creator",
  collectFeeMode: "set by the pool creator",
} satisfies { readonly [F in Exclude<keyof DammV2ConfigFees, "configType">]: FeeUnavailableReason });

/**
 * One reading per fee field of `kind`, from bytes the caller already fetched.
 * - `data` undefined, a failed or missing read: every field is { state: "unknown" } and never 0 (F5).
 * - `data` present: every field is { state: "observed", value, slot }, except in the case below. The slot must be a
 *   non-negative safe integer.
 * - A type-1 (dynamic) DAMM v2 Config is the exception. Its configType is observed, and each other field is
 *   { state: "unavailable", reason, readFrom: "damm-v2-pool", slot }. The fees are in the Pool, never 0 here.
 * - Bytes of another length or discriminator, or an undefined enum or flag byte: VenueFeeConfigError, never unknown.
 */
export function observeVenueFees<K extends VenueFeeAccountKind>(
  kind: K, data: Uint8Array | undefined, slot: number | undefined,
): VenueFeeReadings<K> {
  if (typeof kind !== "string" || !Object.hasOwn(VENUE_FEE_ACCOUNTS, kind)) {
    throw new VenueFeeConfigError("kind", "not a venue fee account kind: " + String(kind));
  }
  const names: readonly string[] = VENUE_FEE_FIELD_NAMES[kind];
  if (data === undefined) return Object.freeze(Object.fromEntries(names.map((name) => [name, UNKNOWN]))) as VenueFeeReadings<K>;
  if (typeof slot !== "number" || !Number.isSafeInteger(slot) || slot < 0) {
    throw new VenueFeeConfigError("slot", kind + ": the read slot must be a non-negative safe integer");
  }
  const fees = DECODERS[kind](data) as unknown as Readonly<Record<string, unknown>>;
  // Only a static config (type 0) holds pool fees. The decoder refuses any type byte but 0 and 1.
  // Any other type is withheld too, so a new type can never read as an observed 0.
  const withheld: Readonly<Record<string, FeeUnavailableReason>> | undefined =
    kind === "damm-v2-config" && fees.configType !== 0 ? DAMM_DYNAMIC_CONFIG_REASONS : undefined;
  return Object.freeze(Object.fromEntries(names.map((name) => [
    name, Object.freeze(withheld !== undefined && Object.hasOwn(withheld, name)
      ? { state: "unavailable", reason: withheld[name], readFrom: "damm-v2-pool", slot }
      : { state: "observed", value: fees[name], slot }),
  ]))) as VenueFeeReadings<K>;
}
