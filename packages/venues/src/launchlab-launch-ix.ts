import { isProxy } from "node:util/types";
import {
  findMetadataAddress,
  findProgramAddress,
  MAX_METADATA_NAME_LENGTH,
  MAX_METADATA_SYMBOL_LENGTH,
  MAX_METADATA_URI_LENGTH,
  NATIVE_SOL_MINT,
  PublicKey,
  SPL_TOKEN_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_METADATA_PROGRAM,
} from "@bark/solana";
import type { ProgramAddress } from "@bark/solana";
import { LAUNCHLAB_DEVNET_PROGRAM_ID, LAUNCHLAB_TRADE_SEEDS } from "./launchlab-trade-ix.js";
import type { LaunchLabAccountMeta, LaunchLabSeedAddress, LaunchLabTradeSeed } from "./launchlab-trade-ix.js";
import { decodeLaunchLabGlobalConfigFees, decodeLaunchLabPlatformConfigFees } from "./venue-fee-configs.js";

/**
 * Unsigned Raydium LaunchLab initialize_v2 (launch) instruction for the devnet rehearsal: step D5 of
 * scripts/frontier/devnet-e2e-rehearsal.mjs (docs/frontier/devnet-plan.md, "launch (D5): one initialize_v2
 * transaction").
 *
 * Output is plain data: a program id, 18 account metas in order and the argument bytes. Nothing here signs,
 * compiles a message, reads the network or sends. Sending still needs a reviewed message compiler, the reviewed
 * signer and the rehearsal script's plan checks.
 *
 * Devnet only. The one accepted program is LAUNCHLAB_DEVNET_PROGRAM_ID; every other id, mainnet included, is refused.
 *
 * Sources. The layout is packages/venues/idl/raydium-launchlab-initialize.json, a layout-only excerpt of
 * raydium-io/raydium-docs-v1 public/idl/launchlab/2026-09-09/raydium_launchpad.json at LAUNCHLAB_DOCS_COMMIT (MIT,
 * provenance and full IDL SHA-256 in packages/venues/idl/README.md). The tests decode the built bytes and accounts
 * with that excerpt; this module does not load it at run time. Facts from products/launchlab/instructions.mdx at the
 * same commit are cited, not copied (CC-BY-4.0 terms in packages/venues/idl/NOTICE):
 *   - section InitializeV2: the deprecated `initialize` always fails, so only initialize_v2 is built;
 *     migrate_type must be 1 (CPMM); a vesting total of 0 needs cliff and unlock periods of 0; the curve variant
 *     must match GlobalConfig.curve_type; there is no fee argument;
 *   - sections Platform GlobalConfig allowlist and Platform launch-parameter rules: a platform with
 *     restrict_global_config or restrict_curve_param set needs extra remaining accounts, which this builder never adds.
 * No SDK code (GPL-3.0) and no program code is used.
 *
 * Deployed program. LAUNCHLAB_REVIEWED_DEPLOYMENT (launchlab-trade-ix.ts) names the devnet deployment this layout was
 * checked against. Its IDL release holds the same initialize_v2 entry, argument types and config types as the excerpt.
 * No document states two facts used below, so they come from that deployment. One is the byte order of the GlobalConfig
 * index seed. The other is the refusal of an empty uri. Evidence: docs/frontier/devnet-launchlab-layout-review.md.
 *
 * Signers (spec S4 in docs/bark/backend/DEVNET-E2E-REHEARSAL.md): exactly {creator, fresh mint}. The IDL makes payer
 * and base_mint the only signers and leaves creator unsigned; the builder sets payer to the creator, so the creator's
 * own signature authorises the launch recorded in their name (docs/frontier/meteora-raydium-transactions.md, F6
 * LaunchLab create interface). checkLaunchLabLaunchSigners re-checks that signer set, the program and the creator role,
 * and nothing else.
 *
 * Before a signer sees an instruction, call checkConfirmedLaunchLabLaunch. It rebuilds the launch that the creator
 * confirmed. Every account, flag and argument byte has to be the same.
 *
 * Fees. initialize_v2 has no fee argument, so this code sets no fee. It reads PlatformConfig and refuses unless:
 *   - fee_rate and creator_fee_rate equal the plan's values, and the plan's values are 0
 *     (zero-fee profile V8-12, V8-13: docs/bark/backend/LAUNCH-VENUE-ZERO-FEE-PROFILE.md section 5);
 *   - the platform takes nothing at graduation: platform_scale 0, creator_scale 0, burn_scale 1,000,000,
 *     platform_vesting_scale 0 and platform_cp_creator the default key (V8-14, V8-15, V8-17);
 *   - the PlatformConfig address is the one the plan names, so a launch never falls back to another platform (V8-19).
 * The Raydium protocol fee in GlobalConfig.trade_fee_rate is the venue's, disclosed by the quote path; it is not a
 * Bark fee and is not checked here. Bark's fee is 0 bps.
 *
 * Where each account comes from:
 *   - from the caller: creator (also the payer), the fresh mint, global_config, platform_config;
 *   - read from the GlobalConfig bytes: quote_mint;
 *   - derived here: authority, pool_state, both vaults and event_authority (LAUNCHLAB_TRADE_SEEDS of
 *     launchlab-trade-ix.ts), metadata_account (findMetadataAddress of @bark/solana);
 *   - fixed: both token programs, the metadata program, the system program, the rent sysvar and LaunchLab itself.
 * The GlobalConfig address must be the PDA of its own quote_mint, curve_type and index, so the bytes and the address
 * cannot come from two different accounts. The account stores index little-endian; the seed is big-endian.
 * The PlatformConfig PDA is seeded by its admin, which the account does not
 * store; the plan's address binds it instead. The caller checks that LaunchLab owns both accounts it read.
 *
 * Evidence: the recorded devnet launch uQWk7SAg...vpTu5Ebf (packages/solana/test/receipt-replay.synthetic.test.ts,
 * slot 534188678) signed with two keys, payer and mint. The tests rebuild its pool, both vaults, metadata account
 * and event authority to the recorded addresses. Devnet program evidence, not a qualification of the mainnet program.
 *
 * Refused on purpose (fail closed):
 *   - any curve but Constant (GlobalConfig.curve_type 0): launchlab-quote.ts prices the constant-product curve only;
 *   - any quote mint but wrapped SOL, the plan's quote, whose token program is SPL Token;
 *   - creator vesting (total_locked_amount stays 0), Token-2022 base mints (initialize_with_token_2022) and
 *     amm_fee_on other than QuoteToken (zero-fee profile section 4.4);
 *   - token text that is empty (the deployed program refuses an empty name, symbol or uri), longer than the
 *     Metaplex limits, ill-formed or carrying control or
 *     bidirectional-format characters, which could disguise a name;
 *   - a curve with a zero amount, or one that sells the whole supply and leaves no base for the CPMM pool;
 *   - an account in two roles, except payer with creator, or the two token programs.
 * GlobalConfig floors (min_base_supply, rates and min_quote_fund_raising) are enforced by the program, whose rounding
 * is not public; the rehearsal's dry-run simulation catches them. They are not re-implemented here.
 *
 * Messages never echo the caller's token text or addresses. They may state rates read from a config account.
 */

/** The raydium-docs-v1 IDL release the excerpt is cut from (packages/venues/idl/raydium-launchlab-initialize.json). */
export const LAUNCHLAB_LAUNCH_IDL_RELEASE = "2026-09-09";

/**
 * Base mint decimals. instructions.mdx (InitializeV2) says the value must equal the program's BASE_MINT_DECIMALS
 * without stating it; every recorded devnet LaunchLab pool stores base_decimals 6
 * (packages/frontier-solana/test/fixtures/recorded/devnet/launchlab-account-bytes.recorded.json).
 */
export const LAUNCHLAB_BASE_MINT_DECIMALS = 6;

/** PlatformConfig.burn_scale that burns all migrated LP; scales are over 1,000,000. */
export const LAUNCHLAB_FULL_BURN_SCALE = 1_000_000n;

const PROGRAM = new PublicKey(LAUNCHLAB_DEVNET_PROGRAM_ID);
const U64_MAX = 0xffff_ffff_ffff_ffffn;
/** IDL initialize_v2.accounts[15].address. */
const RENT_SYSVAR = new PublicKey("SysvarRent111111111111111111111111111111111");
/** Pubkey::default(): an unset key field. */
const DEFAULT_KEY = new PublicKey(new Uint8Array(32)).toBase58();

/** IDL initialize_v2.discriminator, 4399af27da102620. */
const INITIALIZE_V2 = [67, 153, 175, 39, 218, 16, 38, 32] as const;
/** CurveParams variant 0, Constant (ConstantCurve). */
const CURVE_CONSTANT = 0;
/** ConstantCurve.migrate_type 1, CPMM: the only value initialize_v2 accepts. */
const MIGRATE_TO_CPMM = 1;
/** AmmCreatorFeeOn variant 0, QuoteToken. */
const AMM_FEE_ON_QUOTE_TOKEN = 0;

/** GlobalConfig byte offsets, IDL field order after the 8-byte account discriminator. */
const GLOBAL_CURVE_TYPE_OFFSET = 16;
const GLOBAL_INDEX_OFFSET = 17;
const GLOBAL_QUOTE_MINT_OFFSET = 83;
/** PlatformConfig byte offsets, IDL field order after the 8-byte account discriminator. */
const PLATFORM_RESTRICT_GLOBAL_CONFIG_OFFSET = 832;
const PLATFORM_RESTRICT_CURVE_PARAM_OFFSET = 833;

/** Account roles of initialize_v2, in instruction order. */
export type LaunchLabLaunchRoleName =
  | "payer" | "creator" | "global_config" | "platform_config" | "authority" | "pool_state" | "base_mint"
  | "quote_mint" | "base_vault" | "quote_vault" | "metadata_account" | "base_token_program"
  | "quote_token_program" | "metadata_program" | "system_program" | "rent_program" | "event_authority" | "program";

export interface LaunchLabLaunchRole {
  readonly role: LaunchLabLaunchRoleName;
  readonly signer: boolean;
  readonly writable: boolean;
}

function role(name: LaunchLabLaunchRoleName, signer: boolean, writable: boolean): LaunchLabLaunchRole {
  return Object.freeze({ role: name, signer, writable });
}

/** The 18 initialize_v2 accounts with the excerpt's flags. No remaining accounts follow. */
export const LAUNCHLAB_LAUNCH_ACCOUNT_ROLES: readonly LaunchLabLaunchRole[] = Object.freeze([
  role("payer", true, true),
  role("creator", false, false),
  role("global_config", false, false),
  role("platform_config", false, false),
  role("authority", false, false),
  role("pool_state", false, true),
  role("base_mint", true, true),
  role("quote_mint", false, false),
  role("base_vault", false, true),
  role("quote_vault", false, true),
  role("metadata_account", false, true),
  role("base_token_program", false, false),
  role("quote_token_program", false, false),
  role("metadata_program", false, false),
  role("system_program", false, false),
  role("rent_program", false, false),
  role("event_authority", false, false),
  role("program", false, false),
]);

/**
 * Seeds of the GlobalConfig PDA: prefix, quote_mint, one curve_type byte, index as u16 big-endian.
 * The IDL names the index argument and gives no byte order. Devnet shows it: the wrapped-SOL config that stores index 1
 * sits at the big-endian address, and the deployed program launches with it. launchlab-quote-inputs.ts agrees.
 */
export const LAUNCHLAB_GLOBAL_CONFIG_SEED = Object.freeze({
  prefix: "global_config",
  sources: Object.freeze(["public/idl/launchlab/2026-09-09/raydium_launchpad.json#create_config.accounts[1].pda"]),
});

export type LaunchLabLaunchIxErrorCode =
  /** The request is not an object, or its token, curve or plan is not. */
  | "invalid-request"
  /** programId is not LAUNCHLAB_DEVNET_PROGRAM_ID: mainnet and every other program are refused. */
  | "wrong-program"
  /** creator, mint or a config address is not a 32-byte base58 address string. */
  | "invalid-address"
  /** A curve amount or planned fee rate is not a bigint from 0 to 2^64 - 1. */
  | "invalid-amount"
  /** A curve amount is 0, or totalBaseSell is not below supply. */
  | "invalid-curve"
  /** name, symbol or uri is not well-formed, empty where required, too long or carries a control character. */
  | "invalid-token-text"
  /** globalConfigData is not a 371-byte GlobalConfig account. */
  | "invalid-global-config"
  /** GlobalConfig.curve_type is not 0 (Constant). */
  | "unqualified-curve-type"
  /** GlobalConfig.quote_mint is not wrapped SOL. */
  | "unqualified-quote-mint"
  /** The globalConfig address is not the PDA of its own quote_mint, curve_type and index. */
  | "global-config-mismatch"
  /** The platformConfig address is not the one the plan names. */
  | "platform-config-not-planned"
  /** platformConfigData is not a 944-byte PlatformConfig account. */
  | "invalid-platform-config"
  /** The plan's platform or creator fee rate is not 0. */
  | "fee-not-zero"
  /** PlatformConfig.fee_rate or creator_fee_rate differs from the plan. */
  | "fee-mismatch"
  /** The platform takes LP, tokens or the CPMM creator role when the curve graduates. */
  | "platform-take-not-zero"
  /** The platform restricts global configs or curve parameters, which would need remaining accounts. */
  | "platform-restricted"
  /** One account in two roles, except payer with creator, or the two token programs. */
  | "duplicate-account"
  /** The instruction's signers are not exactly the creator as payer and the fresh mint as base_mint. */
  | "signer-set-mismatch"
  /**
   * The instruction is not the one rebuilt from the confirmed launch. The message names the first place that differs.
   * An account there is its position in LAUNCHLAB_LAUNCH_ACCOUNT_ROLES.
   */
  | "launch-mismatch";

/** The one error the builder and both checks throw. `code` names the refusal. */
export class LaunchLabLaunchIxError extends Error {
  constructor(public readonly code: LaunchLabLaunchIxErrorCode, message: string) {
    super(message);
    this.name = "LaunchLabLaunchIxError";
  }
}

/** The Metaplex metadata the launch writes for the new mint. */
export interface LaunchLabLaunchToken {
  /** 1 to 32 UTF-8 bytes. */
  name: string;
  /** 1 to 10 UTF-8 bytes. */
  symbol: string;
  /** 1 to 200 UTF-8 bytes. The deployed program refuses an empty uri with InvalidInput (6002). */
  uri: string;
}

/** ConstantCurve amounts. migrate_type is always 1 (CPMM) and is not an input. */
export interface LaunchLabLaunchCurve {
  /** All base minted at launch, in base units (LAUNCHLAB_BASE_MINT_DECIMALS decimals). A u64 above 0. */
  supply: bigint;
  /** Base units the curve sells before graduation. Above 0 and below supply. */
  totalBaseSell: bigint;
  /** Lamports the curve raises before graduation. A u64 above 0. */
  totalQuoteFundRaising: bigint;
}

/** The launch rows of the approved rehearsal plan. Rates are over 1,000,000, as in PlatformConfig. */
export interface LaunchLabLaunchPlan {
  /** The PlatformConfig address the plan approved. */
  platformConfig: string;
  /** PlatformConfig.fee_rate the plan approved. Must be 0. */
  platformFeeRate: bigint;
  /** PlatformConfig.creator_fee_rate the plan approved. Must be 0. */
  creatorFeeRate: bigint;
}

export interface LaunchLabLaunchIxRequest {
  /** The program to call. Only LAUNCHLAB_DEVNET_PROGRAM_ID is accepted. */
  programId: string;
  /** The creator's wallet: it pays, signs and is recorded as the pool creator. */
  creator: string;
  /** The public key of the fresh mint keypair this step generated. It signs as base_mint. */
  mint: string;
  /** The GlobalConfig address. */
  globalConfig: string;
  /** That account's data, 371 bytes, as read. */
  globalConfigData: Uint8Array;
  /** The PlatformConfig address. */
  platformConfig: string;
  /** That account's data, 944 bytes, as read. */
  platformConfigData: Uint8Array;
  token: LaunchLabLaunchToken;
  curve: LaunchLabLaunchCurve;
  plan: LaunchLabLaunchPlan;
}

/** An unsigned instruction, not a transaction: a reviewed message compiler takes it from here. */
export interface LaunchLabLaunchInstruction {
  readonly programId: string;
  /** In LAUNCHLAB_LAUNCH_ACCOUNT_ROLES order. */
  readonly accounts: readonly LaunchLabAccountMeta[];
  /** Discriminator, then MintParams, CurveParams::Constant, VestingParams and AmmCreatorFeeOn in Borsh. */
  readonly data: Uint8Array;
}

function refusal(code: LaunchLabLaunchIxErrorCode, message: string): LaunchLabLaunchIxError {
  return new LaunchLabLaunchIxError(code, message);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

function u64(name: string, value: unknown): bigint {
  if (typeof value !== "bigint" || value < 0n || value > U64_MAX) {
    throw refusal("invalid-amount", name + " must be a bigint from 0 to 2^64 - 1");
  }
  return value;
}

function addressOf(name: string, value: unknown): PublicKey {
  if (typeof value !== "string") throw refusal("invalid-address", name + " must be a base58 address string");
  try {
    return new PublicKey(value);
  } catch {
    throw refusal("invalid-address", name + " is not a 32-byte base58 address");
  }
}

/** A lone UTF-16 surrogate, which has no UTF-8 form. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
/** C0 controls (NUL included), DEL, C1 controls and bidirectional formatting characters. */
const CONTROL_OR_BIDI = /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/;

function tokenText(name: string, value: unknown, minimum: number, maximum: number): Uint8Array {
  if (typeof value !== "string") throw refusal("invalid-token-text", name + " must be a string");
  if (LONE_SURROGATE.test(value)) throw refusal("invalid-token-text", name + " is not well-formed Unicode");
  if (CONTROL_OR_BIDI.test(value)) {
    throw refusal("invalid-token-text", name + " carries a control or bidirectional formatting character");
  }
  const bytes = new TextEncoder().encode(value);
  if (bytes.length < minimum || bytes.length > maximum) {
    throw refusal("invalid-token-text",
      name + " must be " + String(minimum) + " to " + String(maximum) + " UTF-8 bytes (Metaplex limit)");
  }
  return bytes;
}

interface CheckedCurve {
  supply: bigint;
  totalBaseSell: bigint;
  totalQuoteFundRaising: bigint;
}

function checkedCurve(curve: unknown): CheckedCurve {
  if (!isObject(curve)) throw refusal("invalid-request", "curve must be an object");
  const supply = u64("curve.supply", curve.supply);
  const totalBaseSell = u64("curve.totalBaseSell", curve.totalBaseSell);
  const totalQuoteFundRaising = u64("curve.totalQuoteFundRaising", curve.totalQuoteFundRaising);
  if (supply === 0n || totalBaseSell === 0n || totalQuoteFundRaising === 0n) {
    throw refusal("invalid-curve", "supply, totalBaseSell and totalQuoteFundRaising must be above 0");
  }
  if (totalBaseSell >= supply) {
    throw refusal("invalid-curve", "totalBaseSell must be below supply: graduation needs base tokens for the CPMM pool");
  }
  return { supply, totalBaseSell, totalQuoteFundRaising };
}

interface GlobalConfigRead {
  quoteMint: PublicKey;
}

function globalConfigRead(address: PublicKey, data: unknown): GlobalConfigRead {
  if (!(data instanceof Uint8Array)) throw refusal("invalid-global-config", "globalConfigData must be the account bytes");
  try {
    decodeLaunchLabGlobalConfigFees(data);
  } catch (error) {
    throw refusal("invalid-global-config", error instanceof Error ? error.message : "not a LaunchLab GlobalConfig");
  }
  const curveType = data[GLOBAL_CURVE_TYPE_OFFSET];
  if (curveType !== CURVE_CONSTANT) {
    throw refusal("unqualified-curve-type",
      "GlobalConfig curve_type " + String(curveType) + ": only 0 (constant product) is qualified for launches");
  }
  const quoteMint = new PublicKey(data.subarray(GLOBAL_QUOTE_MINT_OFFSET, GLOBAL_QUOTE_MINT_OFFSET + 32));
  if (quoteMint.toBase58() !== NATIVE_SOL_MINT) {
    throw refusal("unqualified-quote-mint", "GlobalConfig quote_mint is not wrapped SOL");
  }
  const derived = findProgramAddress([
    LAUNCHLAB_GLOBAL_CONFIG_SEED.prefix,
    quoteMint.toBytes(),
    data.subarray(GLOBAL_CURVE_TYPE_OFFSET, GLOBAL_CURVE_TYPE_OFFSET + 1),
    // The stored little-endian index with its two bytes swapped: the big-endian seed.
    Uint8Array.of(data[GLOBAL_INDEX_OFFSET + 1], data[GLOBAL_INDEX_OFFSET]),
  ], PROGRAM);
  if (!derived.address.equals(address)) {
    throw refusal("global-config-mismatch",
      "the globalConfig address is not the LaunchLab PDA of its own quote mint, curve type and index");
  }
  return { quoteMint };
}

function checkPlatformConfig(address: PublicKey, data: unknown, plan: unknown): void {
  if (!isObject(plan)) throw refusal("invalid-request", "plan must be an object");
  const planned = addressOf("plan.platformConfig", plan.platformConfig);
  const plannedFeeRate = u64("plan.platformFeeRate", plan.platformFeeRate);
  const plannedCreatorFeeRate = u64("plan.creatorFeeRate", plan.creatorFeeRate);
  if (plannedFeeRate !== 0n || plannedCreatorFeeRate !== 0n) {
    throw refusal("fee-not-zero", "the zero-fee profile needs a plan with platform and creator fee rates of 0");
  }
  if (!planned.equals(address)) throw refusal("platform-config-not-planned", "platformConfig is not the plan's PlatformConfig");

  if (!(data instanceof Uint8Array)) {
    throw refusal("invalid-platform-config", "platformConfigData must be the account bytes");
  }
  let fees;
  try {
    fees = decodeLaunchLabPlatformConfigFees(data);
  } catch (error) {
    throw refusal("invalid-platform-config", error instanceof Error ? error.message : "not a LaunchLab PlatformConfig");
  }
  if (fees.feeRate !== plannedFeeRate || fees.creatorFeeRate !== plannedCreatorFeeRate) {
    throw refusal("fee-mismatch", "PlatformConfig fee_rate " + String(fees.feeRate) + " and creator_fee_rate "
      + String(fees.creatorFeeRate) + " differ from the plan's " + String(plannedFeeRate) + " and "
      + String(plannedCreatorFeeRate));
  }
  if (fees.platformScale !== 0n || fees.creatorScale !== 0n || fees.burnScale !== LAUNCHLAB_FULL_BURN_SCALE
    || fees.platformVestingScale !== 0n || fees.platformCpCreator !== DEFAULT_KEY) {
    throw refusal("platform-take-not-zero", "the zero-fee profile needs platform_scale 0, creator_scale 0, burn_scale "
      + "1000000, platform_vesting_scale 0 and an unset platform_cp_creator");
  }
  const restrictGlobal = data[PLATFORM_RESTRICT_GLOBAL_CONFIG_OFFSET];
  const restrictCurve = data[PLATFORM_RESTRICT_CURVE_PARAM_OFFSET];
  if (restrictGlobal !== 0 || restrictCurve !== 0) {
    throw refusal("platform-restricted", "PlatformConfig restrict_global_config " + String(restrictGlobal)
      + " and restrict_curve_param " + String(restrictCurve) + ": only 0 and 0 need no remaining accounts");
  }
}

/** A cited trade seed list. The launch knows no pool data yet, so it passes only the addresses that list names. */
function derive(entry: LaunchLabTradeSeed, inputs: Readonly<Partial<Record<LaunchLabSeedAddress, PublicKey>>>): ProgramAddress {
  const list: (string | Uint8Array)[] = [entry.prefix];
  for (const name of entry.addresses) {
    const value = inputs[name];
    if (value === undefined) throw new Error("launch seed input " + name + " is missing");
    list.push(value.toBytes());
  }
  return findProgramAddress(list, PROGRAM);
}

function putU64(out: Uint8Array, offset: number, value: bigint): number {
  let rest = value;
  for (let i = 0; i < 8; i += 1) {
    out[offset + i] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return offset + 8;
}

function putText(out: Uint8Array, offset: number, bytes: Uint8Array): number {
  new DataView(out.buffer, out.byteOffset, out.byteLength).setUint32(offset, bytes.length, true);
  out.set(bytes, offset + 4);
  return offset + 4 + bytes.length;
}

function argumentBytes(name: Uint8Array, symbol: Uint8Array, uri: Uint8Array, curve: CheckedCurve): Uint8Array {
  // discriminator 8; MintParams: u8 + three (u32 length + bytes); CurveParams: u8 tag + 3 u64 + u8;
  // VestingParams: 3 u64; AmmCreatorFeeOn: u8.
  const length = 8 + 1 + 12 + name.length + symbol.length + uri.length + 1 + 24 + 1 + 24 + 1;
  const out = new Uint8Array(length);
  out.set(INITIALIZE_V2, 0);
  let at = 8;
  out[at] = LAUNCHLAB_BASE_MINT_DECIMALS;
  at = putText(out, at + 1, name);
  at = putText(out, at, symbol);
  at = putText(out, at, uri);
  out[at] = CURVE_CONSTANT;
  at = putU64(out, at + 1, curve.supply);
  at = putU64(out, at, curve.totalBaseSell);
  at = putU64(out, at, curve.totalQuoteFundRaising);
  out[at] = MIGRATE_TO_CPMM;
  // VestingParams total_locked_amount, cliff_period and unlock_period: all 0, so no creator lock.
  at = putU64(out, at + 1, 0n);
  at = putU64(out, at, 0n);
  at = putU64(out, at, 0n);
  out[at] = AMM_FEE_ON_QUOTE_TOKEN;
  return out;
}

/**
 * Throws signer-set-mismatch unless the instruction's signers are exactly {creator, mint}: two distinct keys, the
 * creator signing as payer (account 0) and the mint as base_mint (account 6). Spec S4, checked before any signing.
 * It also binds the launch to that signer: the program must be LAUNCHLAB_DEVNET_PROGRAM_ID and the unsigned IDL
 * creator role (account 1), which holds the pool's creator rights, must be the same creator.
 *
 * It checks who signs, not what they sign. The other 15 addresses (both vaults included), every writable flag and all
 * argument bytes pass unchecked. checkConfirmedLaunchLabLaunch covers those.
 */
export function checkLaunchLabLaunchSigners(instruction: LaunchLabLaunchInstruction, creator: string, mint: string): void {
  const code = "signer-set-mismatch";
  if (!isObject(instruction) || !Array.isArray(instruction.accounts)) throw refusal(code, "not a LaunchLab launch instruction");
  if (instruction.programId !== LAUNCHLAB_DEVNET_PROGRAM_ID) {
    throw refusal(code, "the instruction must call the devnet LaunchLab program");
  }
  const accounts = instruction.accounts;
  if (accounts.length !== LAUNCHLAB_LAUNCH_ACCOUNT_ROLES.length) {
    throw refusal(code, "a launch instruction has exactly 18 accounts");
  }
  if (typeof creator !== "string" || typeof mint !== "string" || creator === mint) {
    throw refusal(code, "creator and mint must be two different addresses");
  }
  const signers: string[] = [];
  for (const meta of accounts) {
    if (!isObject(meta) || typeof meta.pubkey !== "string" || typeof meta.isSigner !== "boolean") {
      throw refusal(code, "malformed account meta");
    }
    if (meta.isSigner && !signers.includes(meta.pubkey)) signers.push(meta.pubkey);
  }
  if (signers.length !== 2 || !signers.includes(creator) || !signers.includes(mint)) {
    throw refusal(code, "the signers must be exactly the creator and the fresh mint");
  }
  if (accounts[0].pubkey !== creator || !accounts[0].isSigner) throw refusal(code, "the creator must sign as payer");
  if (accounts[1].pubkey !== creator || accounts[1].isSigner) {
    throw refusal(code, "the unsigned creator role must be the signing creator");
  }
  if (accounts[6].pubkey !== mint || !accounts[6].isSigner) throw refusal(code, "the fresh mint must sign as base_mint");
}

/**
 * initialize_v2: create the fresh mint, mint the whole supply into the curve's base vault and open a constant-product
 * curve that graduates to CPMM. The creator pays every rent and signs with the mint keypair.
 */
export function buildLaunchLabInitializeV2(request: LaunchLabLaunchIxRequest): LaunchLabLaunchInstruction {
  if (!isObject(request)) throw refusal("invalid-request", "the request must be an object");
  if (request.programId !== LAUNCHLAB_DEVNET_PROGRAM_ID) {
    throw refusal("wrong-program", "only the devnet LaunchLab program " + LAUNCHLAB_DEVNET_PROGRAM_ID + " is accepted");
  }
  const creator = addressOf("creator", request.creator);
  const mint = addressOf("mint", request.mint);
  const globalConfig = addressOf("globalConfig", request.globalConfig);
  const platformConfig = addressOf("platformConfig", request.platformConfig);

  if (!isObject(request.token)) throw refusal("invalid-request", "token must be an object");
  const name = tokenText("token.name", request.token.name, 1, MAX_METADATA_NAME_LENGTH);
  const symbol = tokenText("token.symbol", request.token.symbol, 1, MAX_METADATA_SYMBOL_LENGTH);
  const uri = tokenText("token.uri", request.token.uri, 1, MAX_METADATA_URI_LENGTH);
  const curve = checkedCurve(request.curve);

  const { quoteMint } = globalConfigRead(globalConfig, request.globalConfigData);
  checkPlatformConfig(platformConfig, request.platformConfigData, request.plan);

  const pool = derive(LAUNCHLAB_TRADE_SEEDS.pool_state, { base_mint: mint, quote_mint: quoteMint }).address;
  const inputs = { base_mint: mint, quote_mint: quoteMint, pool_state: pool };

  const byRole: Readonly<Record<LaunchLabLaunchRoleName, PublicKey>> = {
    payer: creator,
    creator,
    global_config: globalConfig,
    platform_config: platformConfig,
    authority: derive(LAUNCHLAB_TRADE_SEEDS.authority, inputs).address,
    pool_state: pool,
    base_mint: mint,
    quote_mint: quoteMint,
    base_vault: derive(LAUNCHLAB_TRADE_SEEDS.base_vault, inputs).address,
    quote_vault: derive(LAUNCHLAB_TRADE_SEEDS.quote_vault, inputs).address,
    metadata_account: findMetadataAddress(mint).address,
    base_token_program: SPL_TOKEN_PROGRAM,
    quote_token_program: SPL_TOKEN_PROGRAM,
    metadata_program: TOKEN_METADATA_PROGRAM,
    system_program: SYSTEM_PROGRAM,
    rent_program: RENT_SYSVAR,
    event_authority: derive(LAUNCHLAB_TRADE_SEEDS.event_authority, inputs).address,
    program: PROGRAM,
  };
  const roles = LAUNCHLAB_LAUNCH_ACCOUNT_ROLES;
  const accounts = roles.map(row => ({ pubkey: byRole[row.role].toBase58(), isSigner: row.signer, isWritable: row.writable }));
  for (let i = 0; i < accounts.length; i += 1) {
    for (let j = i + 1; j < accounts.length; j += 1) {
      const pair = roles[i].role + "/" + roles[j].role;
      const allowed = pair === "payer/creator" || pair === "base_token_program/quote_token_program";
      if (!allowed && accounts[i].pubkey === accounts[j].pubkey) {
        throw refusal("duplicate-account", roles[i].role + " and " + roles[j].role + " are the same account");
      }
    }
  }

  // Frozen so no later edit can swap a role or a signer flag. The data bytes stay a Uint8Array, which cannot be frozen.
  const instruction: LaunchLabLaunchInstruction = Object.freeze({
    programId: LAUNCHLAB_DEVNET_PROGRAM_ID,
    accounts: Object.freeze(accounts.map(meta => Object.freeze(meta))),
    data: argumentBytes(name, symbol, uri, curve),
  });
  checkLaunchLabLaunchSigners(instruction, creator.toBase58(), mint.toBase58());
  return instruction;
}

/**
 * Throws launch-mismatch unless the instruction is exactly the launch that the creator confirmed. "Confirmed" means the
 * request a person agreed to. It says nothing about a transaction on chain: passing does not mean that anything was
 * sent, landed or finalized.
 *
 * The launch is rebuilt from that request. The instruction has to match it in full: the program, all 18 accounts in
 * order, both flags of each account, and every argument byte. A request the builder refuses keeps the builder's own code. So
 * with config bytes read again just before signing, a platform that has started to charge is refused as fee-mismatch.
 *
 * Only plain data matches. An extra or hidden field, a getter, a proxy or a subclass (Buffer too) is refused, because a
 * message compiler could read something else from it later. No code of the compared instruction runs.
 *
 * Returns the rebuilt instruction. Compile that one: the caller's object can still change after this check.
 */
export function checkConfirmedLaunchLabLaunch(
  instruction: LaunchLabLaunchInstruction, confirmed: LaunchLabLaunchIxRequest,
): LaunchLabLaunchInstruction {
  // Copied first, so each field is read once and the config arrays give their real bytes. One launch is rebuilt.
  const expected = buildLaunchLabInitializeV2(
    plainCopy(confirmed, "invalid-request", "the confirmed launch must be plain data"));
  // A copy leaves out hidden fields and has the real type of every object. So a Map, or an array-like object with a
  // borrowed prototype, differs there. The first comparison has already refused every getter and proxy.
  const different = firstDifference(instruction, expected, "instruction")
    ?? firstDifference(plainCopy(instruction, "launch-mismatch", "the instruction is not plain data"), expected, "instruction");
  if (different !== undefined) {
    throw refusal("launch-mismatch", "the instruction is not the confirmed launch: " + different + " differs");
  }
  return expected;
}

function plainCopy<T>(value: T, code: LaunchLabLaunchIxErrorCode, message: string): T {
  try {
    return structuredClone(value);
  } catch {
    throw refusal(code, message);
  }
}

/**
 * The first place where `actual` is not the same plain data as `expected`: prototype, own keys and values, all the way
 * down. The path has expected keys only, never the caller's text. Undefined when nothing differs.
 */
function firstDifference(actual: unknown, expected: unknown, path: string): string | undefined {
  if (!isObject(expected)) return actual === expected ? undefined : path;
  if (!isObject(actual) || isProxy(actual) || Object.getPrototypeOf(actual) !== Object.getPrototypeOf(expected)) return path;
  const keys = Reflect.ownKeys(expected);
  if (Reflect.ownKeys(actual).length !== keys.length) return path;
  for (const key of keys) {
    const at = path + "." + String(key);
    const field = Object.getOwnPropertyDescriptor(actual, key);
    // hasOwn, not "in". A getter's descriptor has no own value, but it could inherit a planted one.
    if (field === undefined || !Object.hasOwn(field, "value")) return at;
    const different = firstDifference(field.value, Reflect.get(expected, key), at);
    if (different !== undefined) return different;
  }
  return undefined;
}
