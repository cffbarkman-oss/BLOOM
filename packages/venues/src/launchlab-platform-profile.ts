import { encodeBase58, findProgramAddress, PublicKey } from "@bark/solana";
import { LAUNCHLAB_DEVNET_PROGRAM_ID } from "./launchlab-trade-ix.js";
import { VENUE_FEE_ACCOUNTS } from "./venue-fee-configs.js";

/**
 * Read-only check of a LaunchLab PlatformConfig.
 * It compares the account with Bark's zero-fee profile.
 * Queue item: devnet-16-launchlab-platform-profile, plan-03 rank 4.
 *
 * Spec: docs/bark/backend/LAUNCH-VENUE-ZERO-FEE-PROFILE.md.
 * Its section 4.5 asks two checks of every launch and quote.
 * First, Bark's PlatformConfig must hold the values of 4.1 to 4.3.
 * Second, the SDK's default platform is refused.
 * A mismatch refuses the launch and marks the venue unavailable.
 *
 * The check has two pure steps.
 * decodeLaunchLabPlatformConfig turns one fetched account into a reading.
 * It never throws for account bytes.
 * Bad bytes give an unknown reading instead.
 * checkPlatformProfile then compares that reading with Bark's profile.
 * Each of the 19 spec fields gets match, mismatch or unknown.
 * The venue is available only if all 19 match.
 * Any refusal also makes it unavailable.
 * The check also returns Bark's fee, NFT and vesting wallets.
 * Devnet step D9 takes that list as barkFeeAccounts.
 * See packages/solana/src/receipt-replay.ts.
 *
 * The spec fixes eleven of the 19 values.
 * These are every fee rate, LP scale and vesting scale.
 * Three authorities stay at the default key.
 * Both restrict flags stay 0.
 * Bark's profile gives the other eight values.
 * Those are four Bark keys, cpswap_config, name, web and img.
 * The fixed values quote the spec's Value column.
 * This module checks them and never writes one.
 * A profile cannot override them.
 * A profile with any other key is refused.
 *
 * platform_admin is not stored in the account.
 * The PlatformConfig address is a PDA of the LaunchLab program.
 * Its seeds are "platform_config" and the admin key.
 * So the admin field matches only at that PDA.
 * The PDA uses Bark's admin key.
 * Both IDL platform instructions list these seeds.
 * The test replays the rule on a recorded devnet transaction.
 *
 * Four read refusals leave every field unknown.
 * not-read: no account was given, or the read failed.
 * wrong-owner: LAUNCHLAB_DEVNET_PROGRAM_ID does not own it.
 * wrong-size: it is not 944 bytes long.
 * wrong-discriminator: its first 8 bytes name another type.
 * Size and discriminator come from VENUE_FEE_ACCOUNTS.
 * That table is in venue-fee-configs.ts, reused here.
 *
 * Three more refusals sit on top of the field results.
 * sdk-default-platform: the address is the SDK's LAUNCHPAD_PLATFORM.
 * nonzero-padding: a padding byte is set (proposal, see below).
 * field-mismatch: at least one field misses its required value.
 *
 * Layout source: the PlatformConfig type of the pinned LaunchLab IDL.
 * That is public/idl/launchlab/2026-09-09/raydium_launchpad.json.
 * It sits at raydium-docs-v1 commit LAUNCHLAB_DOCS_COMMIT.
 * packages/venues/idl/README.md pins it with its SHA-256.
 * The repository is MIT.
 * Facts are cited, not copied.
 * No SDK code is used: the SDK is GPL-3.0.
 * The 2026-12-07 and 2026-12-21-2 IDLs have the same PlatformConfig layout.
 * The offsets also match decodeLaunchLabPlatformConfigFees.
 * That decoder follows the deployed devnet IDL.
 * The test compares both decoders.
 * Offsets count the 8 discriminator bytes.
 *
 * Two stored fields are not in the spec's lists.
 * epoch (bytes 8 to 15) records the last change.
 * It is not checked.
 * padding (bytes 866 to 943) must be all zero.
 * Otherwise the check refuses.
 * The IDL says the program leaves padding zeroed.
 * Both recorded devnet platforms agree.
 *
 * Text fields: name, web and img hold their bytes.
 * Zero bytes pad them to 64, 256 and 256.
 * A recorded devnet create_platform_config transaction shows that layout.
 * They are compared byte for byte.
 * Results show them as lowercase hex, trailing zeros dropped.
 * So account text is never echoed as text.
 *
 * Two proposals cover spec questions that are still open.
 * Bark's platform text is a product choice.
 * The spec leaves it open, so the profile gives it.
 * It must be printable ASCII, so no encoder is needed.
 * No hidden or look-alike character can pass either.
 * Refusing nonzero padding follows section 8.
 * There, a venue change pauses the venue.
 * A future field in those bytes could be a fee lever.
 * This decoder could not see it.
 *
 * Devnet only: every owner but LAUNCHLAB_DEVNET_PROGRAM_ID is refused.
 * So a mainnet account cannot pass.
 * The section 4 lists are unverified against the mainnet IDL.
 * Spec section 9 says so.
 * Read-only: nothing here reads the network or builds an instruction.
 * Nothing here signs or sends.
 * No fee value is created, set or changed.
 * Creating Bark's PlatformConfig is a transaction.
 * That stays with Charlie (C1), under the devnet rehearsal plan.
 * Same-model AI review is not an audit.
 */

/** The spec section that lists a field. */
export type LaunchLabPlatformSection = "4.1" | "4.2" | "4.3";

/** The spec's names of the fields in sections 4.1 to 4.3. */
export type LaunchLabPlatformProfileField =
  | "platform_admin" | "platform_fee_wallet" | "platform_nft_wallet" | "cpswap_config"
  | "transfer_fee_extension_authority" | "platform_vesting_wallet"
  | "migrate_nft_info.platform_scale" | "migrate_nft_info.creator_scale" | "migrate_nft_info.burn_scale"
  | "fee_rate" | "name" | "web" | "img" | "creator_fee_rate" | "platform_vesting_scale"
  | "platform_cp_creator" | "restrict_global_config" | "restrict_curve_param" | "curve_rule_manager";

/**
 * Bark's own PlatformConfig values, which the spec leaves to Bark.
 * The PlatformConfig address is not an input.
 * It is derived from platformAdmin.
 */
export interface BarkPlatformProfile {
  /** Bark's platform_admin key (section 4.1). */
  readonly platformAdmin: string;
  /** Bark's platform_fee_wallet (section 4.1). */
  readonly platformFeeWallet: string;
  /** Bark's platform_nft_wallet (section 4.1). */
  readonly platformNftWallet: string;
  /** Bark's platform_vesting_wallet (section 4.1). */
  readonly platformVestingWallet: string;
  /** The CPMM AmmConfig that migrated pools use. Section 4.1 names index 0. */
  readonly cpswapConfig: string;
  /** Bark's platform name: printable ASCII, at most 64 bytes (proposal). */
  readonly name: string;
  /** Bark's website text: printable ASCII, at most 256 bytes (proposal). */
  readonly web: string;
  /** Bark's image link: printable ASCII, at most 256 bytes (proposal). */
  readonly img: string;
}

/** Every stored field the spec lists, decoded. Addresses are base58 text. */
export interface LaunchLabPlatformConfig {
  readonly platformFeeWallet: string;
  readonly platformNftWallet: string;
  /** u64 over 1,000,000. */
  readonly platformScale: bigint;
  /** u64 over 1,000,000. */
  readonly creatorScale: bigint;
  /** u64 over 1,000,000. */
  readonly burnScale: bigint;
  /** u64 over 1,000,000: the platform's fee on curve trades. */
  readonly feeRate: bigint;
  /** The 64 stored bytes, a copy. */
  readonly name: Uint8Array;
  /** The 256 stored bytes, a copy. */
  readonly web: Uint8Array;
  /** The 256 stored bytes, a copy. */
  readonly img: Uint8Array;
  readonly cpswapConfig: string;
  /** u64 over 1,000,000: the creator's fee on curve trades. */
  readonly creatorFeeRate: bigint;
  /** IDL name transfer_fee_extension_auth. */
  readonly transferFeeExtensionAuth: string;
  readonly platformVestingWallet: string;
  /** u64 over 1,000,000. */
  readonly platformVestingScale: bigint;
  readonly platformCpCreator: string;
  /** u8. */
  readonly restrictGlobalConfig: number;
  /** u8. */
  readonly restrictCurveParam: number;
  readonly curveRuleManager: string;
}

export type LaunchLabPlatformFieldKind = "admin" | "address" | "u64" | "u8" | "text";

/** One row of the field table. Decoding and checking both read this table. */
export interface LaunchLabPlatformFieldSpec {
  readonly field: LaunchLabPlatformProfileField;
  readonly section: LaunchLabPlatformSection;
  readonly kind: LaunchLabPlatformFieldKind;
  /** Byte offset in the account, discriminator included. Null for platform_admin. */
  readonly offset: number | null;
  /** Byte length. 0 for platform_admin. */
  readonly size: number;
  /** The decoded property. Null for platform_admin. */
  readonly property: keyof LaunchLabPlatformConfig | null;
  /** The profile key giving the required value. Null when the spec fixes it. */
  readonly profileKey: keyof BarkPlatformProfile | null;
  /** The value the spec fixes. Null when the profile gives it. */
  readonly fixed: bigint | number | string | null;
}

/** One fetched account: a getAccountInfo answer for `address`. */
export interface LaunchLabPlatformAccount {
  /** The address that was read. */
  readonly address: string;
  /** The program that owns the account. */
  readonly owner: string;
  /** The account data, already decoded from base64. */
  readonly data: Uint8Array;
  /** The context slot of the read. */
  readonly slot: number;
}

/** Why a reading holds no trusted fields. */
export type LaunchLabPlatformReadRefusal = "not-read" | "wrong-owner" | "wrong-size" | "wrong-discriminator";

/** What decodeLaunchLabPlatformConfig found. */
export type LaunchLabPlatformReading =
  | {
    readonly state: "observed";
    readonly address: string;
    readonly slot: number;
    readonly config: LaunchLabPlatformConfig;
    /** "set" when a padding byte is not zero. */
    readonly padding: "zero" | "set";
  }
  | {
    readonly state: "unknown";
    /** Null when nothing was read. */
    readonly address: string | null;
    /** Null when nothing was read. */
    readonly slot: number | null;
    readonly reason: LaunchLabPlatformReadRefusal;
  };

export type LaunchLabPlatformVerdict = "match" | "mismatch" | "unknown";

/** The verdict on one spec field. */
export interface LaunchLabPlatformFieldResult {
  readonly field: LaunchLabPlatformProfileField;
  readonly section: LaunchLabPlatformSection;
  readonly verdict: LaunchLabPlatformVerdict;
  /** The required value as text. Numbers are decimal, keys base58, text fields hex. */
  readonly required: string;
  /** The value read, in the same form. Null when unknown, never "0". */
  readonly observed: string | null;
}

export type LaunchLabPlatformProfileRefusal =
  | LaunchLabPlatformReadRefusal
  | "sdk-default-platform"
  | "nonzero-padding"
  | "field-mismatch";

/** The whole answer for one PlatformConfig read. */
export interface LaunchLabPlatformProfileCheck {
  /** Available only when every field matches and nothing is refused. */
  readonly venue: "available" | "unavailable";
  /** The address read, or null when nothing was read. */
  readonly address: string | null;
  /** The context slot of the read. Null when nothing was read. */
  readonly slot: number | null;
  /** One result per spec field, in LAUNCHLAB_PLATFORM_PROFILE_FIELDS order. */
  readonly fields: readonly LaunchLabPlatformFieldResult[];
  /** Why the venue is unavailable, in a fixed order. Empty when available. */
  readonly refusals: readonly LaunchLabPlatformProfileRefusal[];
  /**
   * Bark's fee, NFT and vesting wallets, in that order.
   * Each wallet is listed once.
   * They come from the profile, not from the account.
   * Devnet step D9 passes this list to replayReceipts as barkFeeAccounts.
   */
  readonly barkFeeAccounts: readonly string[];
}

export type LaunchLabPlatformProfileErrorCode =
  /** decodeLaunchLabPlatformConfig got something that is not an account. */
  | "invalid-account"
  /** checkPlatformProfile got a reading that decodeLaunchLabPlatformConfig cannot have made. */
  | "invalid-reading"
  /** The profile is malformed, names the default key, or carries an extra key. */
  | "invalid-profile";

/** Thrown for a malformed argument, never for account bytes. Messages never echo a refused value. */
export class LaunchLabPlatformProfileError extends Error {
  constructor(public readonly code: LaunchLabPlatformProfileErrorCode, message: string) {
    super(message);
    this.name = "LaunchLabPlatformProfileError";
  }
}

/**
 * The SDK's default platform, LAUNCHPAD_PLATFORM, on both clusters.
 * Both addresses are quoted from the spec line that refuses them.
 * That is spec section 4.5, line 189 (18 Dec 2026).
 * The test reads that line and compares.
 */
export const LAUNCHLAB_SDK_DEFAULT_PLATFORMS: readonly {
  readonly cluster: "mainnet" | "devnet";
  readonly address: string;
}[] = Object.freeze([
  Object.freeze({ cluster: "mainnet", address: "4Bu96XjU84XjPDSpveTVf6LYGCkfW5FK7SNkREWcEfV4" } as const),
  Object.freeze({ cluster: "devnet", address: "2Jx4KTDrVSdWNazuGpcA8n3ZLTRGGBDxAWhuKe2Xcj2a" } as const),
]);

/** The constant first seed of the PlatformConfig PDA. The second seed is the admin key. */
const SEED_PREFIX = "platform_config";
/** The default key: 32 zero bytes. */
const DEFAULT_KEY = encodeBase58(new Uint8Array(32));
const PROGRAM = new PublicKey(LAUNCHLAB_DEVNET_PROGRAM_ID);
/** Raydium CPMM devnet program ID (spec §4.1, recorded fixture cpmm-amm-config-0). */
const CPMM_DEVNET_PROGRAM = new PublicKey("DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb");
/** Spec §4.1 requires CPMM AmmConfig index 0, derived independently of caller input. */
const CPMM_DEVNET_AMM_CONFIG_0 = findProgramAddress(["amm_config", new Uint8Array([0, 0])], CPMM_DEVNET_PROGRAM).address.toBase58();
const ACCOUNT = VENUE_FEE_ACCOUNTS["launchlab-platform-config"];
/** IDL padding: the last 78 bytes, after curve_rule_manager. */
const PADDING_OFFSET = 866;
const U64_MAX = 0xffff_ffff_ffff_ffffn;

function spec(
  field: LaunchLabPlatformProfileField, section: LaunchLabPlatformSection, kind: LaunchLabPlatformFieldKind,
  offset: number | null, size: number, property: keyof LaunchLabPlatformConfig | null,
  profileKey: keyof BarkPlatformProfile | null, fixed: bigint | number | string | null,
): LaunchLabPlatformFieldSpec {
  return Object.freeze({ field, section, kind, offset, size, property, profileKey, fixed });
}

/**
 * The 19 fields of spec sections 4.1 to 4.3.
 * They follow the spec's row order.
 * Each fixed value quotes the spec's Value column.
 * The test reads the spec tables and compares.
 */
export const LAUNCHLAB_PLATFORM_PROFILE_FIELDS: readonly LaunchLabPlatformFieldSpec[] = Object.freeze([
  // Section 4.1: the accounts of create_platform_config.
  spec("platform_admin", "4.1", "admin", null, 0, null, "platformAdmin", null),
  spec("platform_fee_wallet", "4.1", "address", 16, 32, "platformFeeWallet", "platformFeeWallet", null),
  spec("platform_nft_wallet", "4.1", "address", 48, 32, "platformNftWallet", "platformNftWallet", null),
  spec("cpswap_config", "4.1", "address", 688, 32, "cpswapConfig", "cpswapConfig", null),
  spec("transfer_fee_extension_authority", "4.1", "address", 728, 32, "transferFeeExtensionAuth", null, DEFAULT_KEY),
  spec("platform_vesting_wallet", "4.1", "address", 760, 32, "platformVestingWallet", "platformVestingWallet", null),
  // Section 4.2: PlatformParams. Rates and scales are over 1,000,000.
  spec("migrate_nft_info.platform_scale", "4.2", "u64", 80, 8, "platformScale", null, 0n),
  spec("migrate_nft_info.creator_scale", "4.2", "u64", 88, 8, "creatorScale", null, 0n),
  spec("migrate_nft_info.burn_scale", "4.2", "u64", 96, 8, "burnScale", null, 1_000_000n),
  spec("fee_rate", "4.2", "u64", 104, 8, "feeRate", null, 0n),
  spec("name", "4.2", "text", 112, 64, "name", "name", null),
  spec("web", "4.2", "text", 176, 256, "web", "web", null),
  spec("img", "4.2", "text", 432, 256, "img", "img", null),
  spec("creator_fee_rate", "4.2", "u64", 720, 8, "creatorFeeRate", null, 0n),
  spec("platform_vesting_scale", "4.2", "u64", 792, 8, "platformVestingScale", null, 0n),
  // Section 4.3: fields only update_platform_config sets.
  spec("platform_cp_creator", "4.3", "address", 800, 32, "platformCpCreator", null, DEFAULT_KEY),
  spec("restrict_global_config", "4.3", "u8", 832, 1, "restrictGlobalConfig", null, 0),
  spec("restrict_curve_param", "4.3", "u8", 833, 1, "restrictCurveParam", null, 0),
  spec("curve_rule_manager", "4.3", "address", 834, 32, "curveRuleManager", null, DEFAULT_KEY),
]);

const PROFILE_KEYS: readonly string[] = Object.freeze([
  "platformAdmin", "platformFeeWallet", "platformNftWallet", "platformVestingWallet", "cpswapConfig", "name", "web", "img",
]);
const READ_REFUSALS: readonly string[] = Object.freeze(["not-read", "wrong-owner", "wrong-size", "wrong-discriminator"]);
const NOT_READ: LaunchLabPlatformReading = Object.freeze({ state: "unknown", address: null, slot: null, reason: "not-read" });

function refusal(code: LaunchLabPlatformProfileErrorCode, message: string): LaunchLabPlatformProfileError {
  return new LaunchLabPlatformProfileError(code, message);
}

function isAddressText(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 32 || value.length > 44) return false;
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

function isSlot(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function hex(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += byte.toString(16).padStart(2, "0");
  return text;
}

/**
 * Reads one fetched PlatformConfig account.
 * - null or undefined: unknown, not-read.
 * - another owner, size or discriminator: unknown, with that reason.
 * - otherwise: observed, with every field of LAUNCHLAB_PLATFORM_PROFILE_FIELDS decoded.
 * Throws LaunchLabPlatformProfileError only when `account` is not an account object.
 */
export function decodeLaunchLabPlatformConfig(account: LaunchLabPlatformAccount | null | undefined): LaunchLabPlatformReading {
  if (account === null || account === undefined) return NOT_READ;
  if (typeof account !== "object") throw refusal("invalid-account", "the account must be an object, null or undefined");
  const { address, owner, data, slot } = account;
  if (!isAddressText(address)) throw refusal("invalid-account", "account.address must be a base58 address");
  if (typeof owner !== "string") throw refusal("invalid-account", "account.owner must be a string");
  if (!(data instanceof Uint8Array)) throw refusal("invalid-account", "account.data must be a Uint8Array");
  if (!isSlot(slot)) throw refusal("invalid-account", "account.slot must be a non-negative safe integer");
  const unknown = (reason: LaunchLabPlatformReadRefusal): LaunchLabPlatformReading =>
    Object.freeze({ state: "unknown", address, slot, reason });
  // The owner comes first: a discriminator names an account type, not a program.
  if (owner !== LAUNCHLAB_DEVNET_PROGRAM_ID) return unknown("wrong-owner");
  if (data.length !== ACCOUNT.size) return unknown("wrong-size");
  if (hex(data.subarray(0, 8)) !== ACCOUNT.discriminator) return unknown("wrong-discriminator");
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const config: Record<string, bigint | number | string | Uint8Array> = {};
  for (const row of LAUNCHLAB_PLATFORM_PROFILE_FIELDS) {
    if (row.offset === null || row.property === null) continue;
    config[row.property] = fieldValue(view, data, row.kind, row.offset, row.size);
  }
  const padding = data.subarray(PADDING_OFFSET).every(byte => byte === 0) ? "zero" : "set";
  return Object.freeze({
    state: "observed", address, slot, config: Object.freeze(config) as unknown as LaunchLabPlatformConfig, padding,
  });
}

function fieldValue(view: DataView, data: Uint8Array, kind: LaunchLabPlatformFieldKind, offset: number,
  size: number): bigint | number | string | Uint8Array {
  if (kind === "address") return encodeBase58(data.subarray(offset, offset + 32));
  if (kind === "u64") return view.getBigUint64(offset, true);
  if (kind === "u8") return view.getUint8(offset);
  // Text is copied, so a caller cannot change the account.
  return Uint8Array.from(data.subarray(offset, offset + size));
}

interface CheckedProfile {
  readonly values: BarkPlatformProfile;
  /** Bark's PlatformConfig: the PDA of its admin key. */
  readonly platformConfig: string;
  /** name, web and img as the account stores them. */
  readonly stored: Readonly<Record<"name" | "web" | "img", Uint8Array>>;
  readonly barkFeeAccounts: readonly string[];
}

function textBytes(value: unknown, size: number, key: string): Uint8Array {
  if (typeof value !== "string") throw refusal("invalid-profile", key + " must be a string");
  if (value.length > size) throw refusal("invalid-profile", key + " must fit in " + String(size) + " bytes");
  const bytes = new Uint8Array(size);
  for (let at = 0; at < value.length; at += 1) {
    const unit = value.charCodeAt(at);
    if (unit < 0x20 || unit > 0x7e) throw refusal("invalid-profile", key + " must be printable ASCII (proposal)");
    bytes[at] = unit;
  }
  return bytes;
}

function checkedProfile(expected: unknown): CheckedProfile {
  if (expected === null || typeof expected !== "object" || Array.isArray(expected)) {
    throw refusal("invalid-profile", "the profile must be an object");
  }
  for (const key of Object.keys(expected)) {
    // A profile cannot carry a fee value or another fixed field.
    if (!PROFILE_KEYS.includes(key)) throw refusal("invalid-profile", "the profile has a key the check does not take");
  }
  const raw: Record<string, unknown> = Object.create(null);
  for (const key of PROFILE_KEYS) {
    const desc = Object.getOwnPropertyDescriptor(expected, key);
    if (desc === undefined) throw refusal("invalid-profile", "the profile lacks " + key);
    if (!("value" in desc) || desc.get !== undefined || desc.set !== undefined) {
      throw refusal("invalid-profile", key + " must be an own data property");
    }
    raw[key] = desc.value;
  }
  for (const key of ["platformAdmin", "platformFeeWallet", "platformNftWallet", "platformVestingWallet", "cpswapConfig"] as const) {
    if (!isAddressText(raw[key])) throw refusal("invalid-profile", key + " must be a base58 address");
    if (raw[key] === DEFAULT_KEY) throw refusal("invalid-profile", key + " must be a Bark key, not the default key");
  }
  if (raw.cpswapConfig !== CPMM_DEVNET_AMM_CONFIG_0) {
    throw refusal("invalid-profile", "cpswapConfig must be devnet CPMM AmmConfig index 0");
  }
  const values: BarkPlatformProfile = Object.freeze({
    platformAdmin: raw.platformAdmin as string,
    platformFeeWallet: raw.platformFeeWallet as string,
    platformNftWallet: raw.platformNftWallet as string,
    platformVestingWallet: raw.platformVestingWallet as string,
    cpswapConfig: CPMM_DEVNET_AMM_CONFIG_0,
    name: raw.name as string,
    web: raw.web as string,
    img: raw.img as string,
  });
  const stored = Object.freeze({
    name: textBytes(values.name, 64, "name"),
    web: textBytes(values.web, 256, "web"),
    img: textBytes(values.img, 256, "img"),
  });
  const admin = new PublicKey(values.platformAdmin).toBytes();
  const platformConfig = findProgramAddress([SEED_PREFIX, admin], PROGRAM).address.toBase58();
  const wallets = [values.platformFeeWallet, values.platformNftWallet, values.platformVestingWallet];
  // Each wallet once: replayReceipts refuses a repeated address.
  const barkFeeAccounts = Object.freeze(wallets.filter((wallet, at) => wallets.indexOf(wallet) === at));
  return { values, platformConfig, stored, barkFeeAccounts };
}

function isFieldValue(row: LaunchLabPlatformFieldSpec, value: unknown): boolean {
  if (row.kind === "address") return isAddressText(value);
  if (row.kind === "u64") return typeof value === "bigint" && value >= 0n && value <= U64_MAX;
  if (row.kind === "u8") return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 255;
  return value instanceof Uint8Array && value.length === row.size;
}

function checkedReading(decoded: unknown): LaunchLabPlatformReading {
  const invalid = (what: string) => refusal("invalid-reading", what + ": pass what decodeLaunchLabPlatformConfig returned");
  if (decoded === null || typeof decoded !== "object") throw invalid("the reading is not an object");
  const reading = decoded as Record<string, unknown>;
  if (reading.state === "unknown") {
    if (typeof reading.reason !== "string" || !READ_REFUSALS.includes(reading.reason)) throw invalid("unknown reason");
    if (reading.address !== null && !isAddressText(reading.address)) throw invalid("bad address");
    if (reading.slot !== null && !isSlot(reading.slot)) throw invalid("bad slot");
    return decoded as LaunchLabPlatformReading;
  }
  if (reading.state !== "observed") throw invalid("unknown state");
  if (!isAddressText(reading.address)) throw invalid("bad address");
  if (!isSlot(reading.slot)) throw invalid("bad slot");
  if (reading.padding !== "zero" && reading.padding !== "set") throw invalid("bad padding");
  const config = reading.config;
  if (config === null || typeof config !== "object") throw invalid("no config");
  for (const row of LAUNCHLAB_PLATFORM_PROFILE_FIELDS) {
    if (row.property === null) continue;
    if (!isFieldValue(row, (config as Record<string, unknown>)[row.property])) throw invalid("bad " + row.field);
  }
  return decoded as LaunchLabPlatformReading;
}

type FieldValue = bigint | number | string | Uint8Array;

function requiredValue(row: LaunchLabPlatformFieldSpec, profile: CheckedProfile): FieldValue {
  if (row.kind === "admin") return profile.platformConfig;
  if (row.field === "cpswap_config") return CPMM_DEVNET_AMM_CONFIG_0;
  if (row.kind === "text") return profile.stored[row.field as "name" | "web" | "img"];
  if (row.profileKey !== null) return profile.values[row.profileKey];
  return row.fixed as bigint | number | string;
}

function sameValue(kind: LaunchLabPlatformFieldKind, observed: FieldValue, required: FieldValue): boolean {
  if (kind !== "text") return observed === required;
  const left = observed as Uint8Array;
  const right = required as Uint8Array;
  return left.length === right.length && left.every((byte, at) => byte === right[at]);
}

function rendered(kind: LaunchLabPlatformFieldKind, value: FieldValue): string {
  if (kind !== "text") return String(value);
  const bytes = value as Uint8Array;
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end -= 1;
  return hex(bytes.subarray(0, end));
}

function fieldResult(row: LaunchLabPlatformFieldSpec, reading: LaunchLabPlatformReading,
  profile: CheckedProfile): LaunchLabPlatformFieldResult {
  const required = requiredValue(row, profile);
  const head = { field: row.field, section: row.section, required: rendered(row.kind, required) };
  if (reading.state === "unknown") return Object.freeze({ ...head, verdict: "unknown", observed: null });
  const observed: FieldValue = row.property === null ? reading.address : reading.config[row.property];
  const verdict = sameValue(row.kind, observed, required) ? "match" : "mismatch";
  return Object.freeze({ ...head, verdict, observed: rendered(row.kind, observed) });
}

/**
 * Checks one reading against Bark's profile.
 * Returns field results, refusals, the venue state and Bark's wallets.
 * Never throws for what the account held.
 * Throws LaunchLabPlatformProfileError for a malformed profile.
 * It also throws for a reading the decoder cannot make.
 */
export function checkPlatformProfile(decoded: LaunchLabPlatformReading, expected: BarkPlatformProfile): LaunchLabPlatformProfileCheck {
  const profile = checkedProfile(expected);
  const reading = checkedReading(decoded);
  const refusals: LaunchLabPlatformProfileRefusal[] = [];
  if (reading.state === "unknown") refusals.push(reading.reason);
  if (reading.address !== null && LAUNCHLAB_SDK_DEFAULT_PLATFORMS.some(entry => entry.address === reading.address)) {
    refusals.push("sdk-default-platform");
  }
  if (reading.state === "observed" && reading.padding === "set") refusals.push("nonzero-padding");
  const fields = LAUNCHLAB_PLATFORM_PROFILE_FIELDS.map(row => fieldResult(row, reading, profile));
  if (fields.some(result => result.verdict === "mismatch")) refusals.push("field-mismatch");
  const available = refusals.length === 0 && fields.every(result => result.verdict === "match");
  return Object.freeze({
    venue: available ? "available" : "unavailable",
    address: reading.address,
    slot: reading.slot,
    fields: Object.freeze(fields),
    refusals: Object.freeze(refusals),
    barkFeeAccounts: profile.barkFeeAccounts,
  });
}
