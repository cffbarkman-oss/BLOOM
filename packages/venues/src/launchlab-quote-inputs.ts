import { findProgramAddress, PublicKey } from "@bark/solana";
import type { LaunchLabFeeRates } from "./launchlab-quote.js";
import { LAUNCHLAB_DEVNET_PROGRAM_ID, LAUNCHLAB_TRADE_SEEDS } from "./launchlab-trade-ix.js";
import { decodeRaydiumLaunchPool, LAUNCHLAB_POOL_DISCRIMINATOR, LAUNCHLAB_POOL_SIZE } from "./raydium-launchlab.js";
import type { RaydiumLaunchPool } from "./raydium-launchlab.js";
import {
  decodeLaunchLabGlobalConfigFees,
  decodeLaunchLabPlatformConfigFees,
  VenueFeeConfigError,
} from "./venue-fee-configs.js";

/**
 * Raydium LaunchLab quote inputs from chain accounts. Rehearsal steps D6 and D7 use them.
 *
 * launchLabQuoteInputs() reads three accounts: a pool, its global config and its platform config.
 * It returns { pool, totalBaseSell, curveType, feeRates }, a LaunchLabCurveRequest.
 * Add amountIn, then call a quote function of launchlab-quote.ts.
 * Read-only: no network, no signing, no transaction.
 *
 * Checks. Each failure is a named refusal, never a value of 0.
 *   - The request names the devnet LaunchLab program. Mainnet is refused.
 *   - Each account goes through four steps, in this order:
 *       1. It is present and well formed.
 *       2. A config sits at the address the pool stores.
 *       3. Its owner is the devnet program.
 *       4. Its size and discriminator fit its type.
 *   - The accounts go in the order pool, global config, platform config.
 *     Each one finishes its checks before the next one opens.
 *   - Pool, after step 4: its address is its mints' PDA.
 *   - Global config, after step 4: it holds the pool's quote mint.
 *     And its own seeds derive its address.
 * Step 2 runs before steps 3 and 4. A swapped config is then named as a swap.
 * Step 3 runs before step 4. A discriminator names a type, not a program.
 * The venue-fee-configs.ts decoders do step 4 for the configs.
 * They are imported unchanged.
 *
 * Passed through unjudged:
 *   - curve_type, any byte. Only the quote functions judge it.
 *     They price curve 0 and refuse every other curve.
 *     The seed check still binds that byte to the address.
 *   - The pool status, the reserves and the fee rates.
 *     The quote functions refuse values they cannot price.
 *
 * Layout sources. Offsets count the 8 discriminator bytes.
 * Line numbers cite Raydium's LaunchLab IDL of 2026-09-09.
 * Repository raydium-io/raydium-docs-v1, commit 2d040c47, MIT.
 * File public/idl/launchlab/2026-09-09/raydium_launchpad.json.
 * Its SHA-256 starts 94f2405a. packages/venues/idl/README.md pins it.
 * The 2026-12-07 release declares the same three structs.
 *   - PoolState: total_base_sell :5926. global_config :6004. platform_config :6012.
 *   - GlobalConfig: curve_type :5069. index :5078. quote_mint :5141.
 *   - Its curve types: 0 constant product, 1 fixed price, 2 linear price (:5071-5073).
 *   - The global config is a PDA. See create_config, seeds at :1545-1578.
 *     Its seeds: "global_config", the quote mint, curve_type, index.
 *     The account stores index little-endian, but the seed is big-endian.
 *     The IDL seed gives no byte order. Devnet shows it.
 *     Config DQe2B8w3RYKsUkWBRipt1iNCuy6YwmN6krgdQspQBfrd holds index 1.
 *     Only the big-endian seed derives its address, with bump 254.
 *     The test records it, read at slot 534543831.
 *     Raydium's CPMM seeds its config index the same way.
 *     See raydium-cp-swap 3d691227, admin/create_config.rs line 21 (Apache-2.0).
 *   - buy_exact_in (:74-85) and sell_exact_in (:4056-4067) read both configs.
 *     From global_config: "protocol fee rates and curve type".
 *     From platform_config: the "platform fee rate".
 * Recorded devnet bytes pin the same offsets.
 * The test is packages/frontier-solana/test/launchlab-layout.recorded.test.ts, lines 44 to 58.
 * No SDK code (GPL-3.0) and no program code is used.
 * The LaunchLab program source is not public.
 *
 * Not covered. A caller must not read these as checked:
 *   - The platform config's bytes against its address.
 *     Its PDA seed is the platform admin, which no account stores.
 *     So the caller pairs that address with the bytes it read.
 *     Read all three accounts in one getMultipleAccounts call, by address.
 *   - Slots. This module sees none.
 *   - The platform's fees against Bark's zero-fee profile.
 *     That check is LAUNCH-VENUE-ZERO-FEE-PROFILE.md section 4.5.
 *   - token_program_flag. Quotes mark Token-2022 transfer fees "not-applied".
 *   - The vaults and the creator. launchlab-trade-ix.ts checks those.
 *
 * Evidence: three finalized devnet trades with their account bytes.
 * They are in packages/frontier-solana/test/fixtures/recorded/devnet/.
 * The file is launchlab-account-bytes.recorded.json.
 * The inputs from those accounts reproduce every TradeEvent output and fee.
 * See launchlab-quote-inputs.synthetic.test.ts. That is devnet evidence only.
 * It does not qualify the mainnet program.
 * Bark adds no fee: quotes from these inputs carry barkFeeBps 0.
 */

/** PoolState.total_base_sell, u64 (IDL :5926). */
const POOL_TOTAL_BASE_SELL = 29;
/** PoolState.global_config, 32 bytes (IDL :6004). */
const POOL_GLOBAL_CONFIG = 141;
/** PoolState.platform_config, 32 bytes (IDL :6012). */
const POOL_PLATFORM_CONFIG = 173;
/** GlobalConfig.curve_type, u8 (IDL :5069). */
const GLOBAL_CURVE_TYPE = 16;
/** GlobalConfig.index, u16 (IDL :5078). Stored little-endian, seeded big-endian. */
const GLOBAL_INDEX = 17;
/** GlobalConfig.quote_mint, 32 bytes (IDL :5141). */
const GLOBAL_QUOTE_MINT = 83;
/** The constant first seed of the global config PDA (IDL :1548-1563). */
const GLOBAL_CONFIG_PREFIX = "global_config";

/** One account as the caller read it. */
export interface LaunchLabAccountRead {
  /** The base58 address the data was read from. */
  readonly address: string;
  /** The base58 owner program that the read reported. */
  readonly owner: string;
  /** The account data as read, discriminator included. */
  readonly data: Uint8Array;
}

export interface LaunchLabQuoteInputsRequest {
  /** The LaunchLab program. Only LAUNCHLAB_DEVNET_PROGRAM_ID is accepted. */
  readonly programId: string;
  /** The PoolState account. Null when the read found no account. */
  readonly pool: LaunchLabAccountRead | null;
  /** The GlobalConfig account at the address the pool stores. */
  readonly globalConfig: LaunchLabAccountRead | null;
  /** The PlatformConfig account at the address the pool stores. */
  readonly platformConfig: LaunchLabAccountRead | null;
}

/** decodeRaydiumLaunchPool's fields plus total_base_sell: the `pool` the quote functions take. */
export type LaunchLabQuotePool = RaydiumLaunchPool & { readonly totalBaseSell: bigint };

/** A LaunchLabCurveRequest built from chain accounts. Add amountIn for a trade quote. */
export interface LaunchLabQuoteInputs {
  readonly pool: Readonly<LaunchLabQuotePool>;
  /** PoolState.total_base_sell. The same value as pool.totalBaseSell. */
  readonly totalBaseSell: bigint;
  /** GlobalConfig.curve_type as read. The quote functions refuse every curve but 0. */
  readonly curveType: number;
  /** GlobalConfig.trade_fee_rate, PlatformConfig.fee_rate and creator_fee_rate, in millionths. */
  readonly feeRates: Readonly<LaunchLabFeeRates>;
}

/** The input a refusal is about. */
export type LaunchLabQuoteInputsAccount = "request" | "pool" | "globalConfig" | "platformConfig";

export type LaunchLabQuoteInputsErrorCode =
  /** The request is not an object. */
  | "invalid-request"
  /** programId is not LAUNCHLAB_DEVNET_PROGRAM_ID. Mainnet is refused too. */
  | "wrong-program"
  /** Null or undefined: no read, or the read found no account. */
  | "missing-account"
  /** Not an object, or a bad address, owner or data field. */
  | "invalid-account"
  /** The owner is not the devnet LaunchLab program. */
  | "wrong-owner"
  /** The data length is not the size of the account type. */
  | "wrong-size"
  /** The first 8 bytes are not the type's discriminator. */
  | "wrong-discriminator"
  /** The pool address is not the pool PDA of the pool's own mints. */
  | "pool-seeds-mismatch"
  /** The global config address is not PoolState.global_config. */
  | "global-config-mismatch"
  /** The platform config address is not PoolState.platform_config. */
  | "platform-config-mismatch"
  /** GlobalConfig.quote_mint is not the pool's quote mint. */
  | "quote-mint-mismatch"
  /** The global config's own seeds derive another address. */
  | "global-config-seeds-mismatch";

export interface LaunchLabQuoteInputsError {
  readonly code: LaunchLabQuoteInputsErrorCode;
  readonly account: LaunchLabQuoteInputsAccount;
  /** Says what failed. It never echoes an address or the data. */
  readonly message: string;
}

export type LaunchLabQuoteInputsResult =
  | { readonly ok: true; readonly inputs: LaunchLabQuoteInputs }
  | { readonly ok: false; readonly error: LaunchLabQuoteInputsError };

type Refusal = { readonly ok: false; readonly error: LaunchLabQuoteInputsError };

interface OpenedAccount {
  readonly ok: true;
  readonly address: PublicKey;
  /** A copy taken at open time, so every check reads the same bytes. */
  readonly data: Uint8Array;
}

/** A config's stored address, and the refusal for another address. */
interface StoredAddress {
  readonly address: PublicKey;
  readonly code: "global-config-mismatch" | "platform-config-mismatch";
  readonly message: string;
}

function refuse(code: LaunchLabQuoteInputsErrorCode, account: LaunchLabQuoteInputsAccount, message: string): Refusal {
  return { ok: false, error: Object.freeze({ code, account, message }) };
}

/** Steps 1 to 3 for one account. Shape, a config's stored address, then the owner. */
function openAccount(read: unknown, account: LaunchLabQuoteInputsAccount, stored: StoredAddress | null): OpenedAccount | Refusal {
  if (read === null || read === undefined) return refuse("missing-account", account, "no account was read");
  if (typeof read !== "object") return refuse("invalid-account", account, "the account read must be an object");
  const { address, owner, data } = read as Partial<Record<keyof LaunchLabAccountRead, unknown>>;
  if (typeof address !== "string") return refuse("invalid-account", account, "address must be a base58 string");
  let key: PublicKey;
  try {
    key = new PublicKey(address);
  } catch {
    return refuse("invalid-account", account, "address is not a 32-byte base58 address");
  }
  if (typeof owner !== "string") return refuse("invalid-account", account, "owner must be a base58 string");
  if (!(data instanceof Uint8Array)) return refuse("invalid-account", account, "data must be a Uint8Array");
  if (stored !== null && !key.equals(stored.address)) return refuse(stored.code, account, stored.message);
  if (owner !== LAUNCHLAB_DEVNET_PROGRAM_ID) {
    return refuse("wrong-owner", account, "the owner is not the devnet LaunchLab program");
  }
  return { ok: true, address: key, data: Uint8Array.from(data) };
}

function discriminatorOf(data: Uint8Array): string {
  let hex = "";
  for (let at = 0; at < 8; at += 1) hex += data[at].toString(16).padStart(2, "0");
  return hex;
}

/** Step 4 for a config, by its venue-fee-configs decoder. Its errors become named refusals. */
function configFees<T>(account: LaunchLabQuoteInputsAccount, read: () => T): { readonly ok: true; readonly fees: T } | Refusal {
  try {
    return { ok: true, fees: read() };
  } catch (error) {
    if (!(error instanceof VenueFeeConfigError)) throw error;
    if (error.code === "size") return refuse("wrong-size", account, error.message);
    if (error.code === "discriminator") return refuse("wrong-discriminator", account, error.message);
    return refuse("invalid-account", account, error.message);
  }
}

/**
 * Builds LaunchLab quote inputs from a pool and its two configs.
 * A refusal is { ok: false, error }. The error names the code and the account.
 * Nothing is read as 0.
 */
export function launchLabQuoteInputs(request: LaunchLabQuoteInputsRequest): LaunchLabQuoteInputsResult {
  if (request === null || typeof request !== "object") return refuse("invalid-request", "request", "the request must be an object");
  if (request.programId !== LAUNCHLAB_DEVNET_PROGRAM_ID) {
    return refuse("wrong-program", "request", "only the devnet LaunchLab program " + LAUNCHLAB_DEVNET_PROGRAM_ID + " is accepted");
  }
  const program = new PublicKey(LAUNCHLAB_DEVNET_PROGRAM_ID);

  const pool = openAccount(request.pool, "pool", null);
  if (!pool.ok) return pool;
  if (pool.data.length !== LAUNCHLAB_POOL_SIZE) {
    return refuse("wrong-size", "pool", "PoolState data is " + String(LAUNCHLAB_POOL_SIZE) + " bytes, got " + String(pool.data.length));
  }
  if (discriminatorOf(pool.data) !== LAUNCHLAB_POOL_DISCRIMINATOR) {
    return refuse("wrong-discriminator", "pool", "the first 8 bytes are not the PoolState discriminator");
  }
  const decoded = decodeRaydiumLaunchPool(pool.data);
  const quoteMint = new PublicKey(decoded.quoteMint);
  // Seeds of LAUNCHLAB_TRADE_SEEDS.pool_state: "pool", then both mints.
  const poolSeeds = [LAUNCHLAB_TRADE_SEEDS.pool_state.prefix, new PublicKey(decoded.baseMint).toBytes(), quoteMint.toBytes()];
  if (!findProgramAddress(poolSeeds, program).address.equals(pool.address)) {
    return refuse("pool-seeds-mismatch", "pool", "the pool address is not the LaunchLab pool PDA of its own mints");
  }
  const totalBaseSell = new DataView(pool.data.buffer, pool.data.byteOffset, pool.data.byteLength)
    .getBigUint64(POOL_TOTAL_BASE_SELL, true);

  const global = openAccount(request.globalConfig, "globalConfig", {
    address: new PublicKey(pool.data.subarray(POOL_GLOBAL_CONFIG, POOL_GLOBAL_CONFIG + 32)),
    code: "global-config-mismatch",
    message: "the address is not the pool's global_config",
  });
  if (!global.ok) return global;
  const globalFees = configFees("globalConfig", () => decodeLaunchLabGlobalConfigFees(global.data));
  if (!globalFees.ok) return globalFees;
  const globalQuoteMint = global.data.subarray(GLOBAL_QUOTE_MINT, GLOBAL_QUOTE_MINT + 32);
  if (!quoteMint.equals(globalQuoteMint)) {
    return refuse("quote-mint-mismatch", "globalConfig", "the global config holds another quote mint");
  }
  const globalSeeds = [
    GLOBAL_CONFIG_PREFIX,
    globalQuoteMint,
    global.data.subarray(GLOBAL_CURVE_TYPE, GLOBAL_CURVE_TYPE + 1),
    // The stored little-endian index, its two bytes swapped: the big-endian seed.
    Uint8Array.of(global.data[GLOBAL_INDEX + 1], global.data[GLOBAL_INDEX]),
  ];
  if (!findProgramAddress(globalSeeds, program).address.equals(global.address)) {
    return refuse("global-config-seeds-mismatch", "globalConfig",
      "its quote mint, curve type and index derive another address");
  }

  const platform = openAccount(request.platformConfig, "platformConfig", {
    address: new PublicKey(pool.data.subarray(POOL_PLATFORM_CONFIG, POOL_PLATFORM_CONFIG + 32)),
    code: "platform-config-mismatch",
    message: "the address is not the pool's platform_config",
  });
  if (!platform.ok) return platform;
  const platformFees = configFees("platformConfig", () => decodeLaunchLabPlatformConfigFees(platform.data));
  if (!platformFees.ok) return platformFees;

  return {
    ok: true,
    inputs: Object.freeze({
      pool: Object.freeze({ ...decoded, totalBaseSell }),
      totalBaseSell,
      curveType: global.data[GLOBAL_CURVE_TYPE],
      feeRates: Object.freeze({
        protocolFeeRate: globalFees.fees.tradeFeeRate,
        platformFeeRate: platformFees.fees.feeRate,
        creatorFeeRate: platformFees.fees.creatorFeeRate,
      }),
    }),
  };
}
