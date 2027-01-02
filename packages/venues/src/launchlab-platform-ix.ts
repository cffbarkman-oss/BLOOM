import { isProxy } from "node:util/types";
import { findProgramAddress, isOnCurve, PublicKey, SYSTEM_PROGRAM, utf8 } from "@bark/solana";
import { RAYDIUM_DEVNET_PROGRAM_IDS } from "./launchlab-graduation-observe.js";
import { LAUNCHLAB_PLATFORM_PROFILE_FIELDS, LAUNCHLAB_SDK_DEFAULT_PLATFORMS } from "./launchlab-platform-profile.js";
import type { LaunchLabPlatformConfig } from "./launchlab-platform-profile.js";
import { LAUNCHLAB_DEVNET_PROGRAM_ID, type LaunchLabAccountMeta } from "./launchlab-trade-ix.js";
import { RAYDIUM_LAUNCHLAB_PROGRAM_ID } from "./raydium-launchlab.js";

/**
 * Devnet create_platform_config, per LAUNCH-VENUE-ZERO-FEE-PROFILE.md §4.
 * Wire facts from Raydium's 2026-12-21-2 release, raydium-docs-v1 at 8d93a0cf.
 * See docs/frontier/devnet-launchlab-layout-review.md for the deployment pin.
 * No IDL or SDK code copied.
 */
export interface LaunchLabPlatformIxRequest {
  readonly programId: string;
  /** Charlie supplies the public wallet address of the sole required signer. */
  readonly platformAdmin: string;
  /** Printable ASCII, as required by checkPlatformProfile. */
  readonly name: string;
  readonly web: string;
  readonly img: string;
}

export interface LaunchLabPlatformInstruction {
  readonly programId: typeof LAUNCHLAB_DEVNET_PROGRAM_ID;
  readonly accounts: readonly LaunchLabAccountMeta[];
  /** Fresh Borsh bytes, mutable like other LaunchLab instructions. */
  readonly data: Uint8Array;
}

export type LaunchLabPlatformIxErrorCode =
  | "invalid-request" | "wrong-program" | "invalid-admin" | "invalid-text" | "invalid-profile";

export class LaunchLabPlatformIxError extends Error {
  constructor(public readonly code: LaunchLabPlatformIxErrorCode, message: string) {
    super(message);
    this.name = "LaunchLabPlatformIxError";
  }
}

const PROGRAM = new PublicKey(LAUNCHLAB_DEVNET_PROGRAM_ID);
const SYSTEM = SYSTEM_PROGRAM.toBase58();
const CPMM_CONFIG_0 = findProgramAddress(
  ["amm_config", new Uint8Array([0, 0])], new PublicKey(RAYDIUM_DEVNET_PROGRAM_IDS.cpmm),
).address.toBase58();
// First eight bytes of sha256("global:create_platform_config").
const CREATE_PLATFORM_CONFIG = [0xb0, 0x5a, 0xc4, 0xaf, 0xfd, 0x71, 0xdc, 0x14];

function invalidRequest(): never {
  throw new LaunchLabPlatformIxError("invalid-request", "expected only programId, platformAdmin, name, web and img");
}

// Exact own keys, including hidden and symbol keys. Never execute caller code.
function snapshot(input: unknown) {
  if (input === null || typeof input !== "object" || isProxy(input) || Array.isArray(input)) invalidRequest();
  const proto = Object.getPrototypeOf(input);
  if (proto !== null && proto !== Object.prototype) invalidRequest();
  if (Reflect.ownKeys(input).length !== 5) invalidRequest();
  const read = (key: keyof LaunchLabPlatformIxRequest): unknown => {
    const field = Object.getOwnPropertyDescriptor(input, key);
    if (!field || !Object.hasOwn(field, "value")) invalidRequest();
    return field.value;
  };
  return {
    programId: read("programId"), platformAdmin: read("platformAdmin"),
    name: read("name"), web: read("web"), img: read("img"),
  };
}

function adminKey(value: unknown): PublicKey {
  const invalid = () => new LaunchLabPlatformIxError("invalid-admin", "expected a nondefault admin wallet address");
  if (typeof value !== "string" || value.length < 32 || value.length > 44 ||
    value === SYSTEM || value === LAUNCHLAB_DEVNET_PROGRAM_ID || value === RAYDIUM_LAUNCHLAB_PROGRAM_ID) throw invalid();
  let admin: PublicKey;
  try {
    admin = new PublicKey(value);
  } catch {
    throw invalid();
  }
  if (admin.toBase58() !== value || !isOnCurve(admin.toBytes())) throw invalid();
  return admin;
}

function profileField(property: keyof LaunchLabPlatformConfig) {
  const row = LAUNCHLAB_PLATFORM_PROFILE_FIELDS.find(entry => entry.property === property);
  if (!row) throw new LaunchLabPlatformIxError("invalid-profile", "missing platform field");
  return row;
}

function textBytes(key: "name" | "web" | "img", value: unknown): Uint8Array {
  const { size } = profileField(key);
  if (typeof value !== "string" || value.length > size || /[^ -~]/u.test(value)) {
    throw new LaunchLabPlatformIxError("invalid-text", key + " must fit " + size + " printable ASCII bytes");
  }
  return utf8(value);
}

function platformParams(name: Uint8Array, web: Uint8Array, img: Uint8Array): Uint8Array {
  // Discriminator, six u64s and three u32-prefixed strings.
  const data = new Uint8Array(8 + 6 * 8 + 3 * 4 + name.length + web.length + img.length);
  const view = new DataView(data.buffer);
  data.set(CREATE_PLATFORM_CONFIG);
  let at = 8;
  function putRate(key: keyof LaunchLabPlatformConfig): void {
    const { fixed } = profileField(key);
    // A changed fee or split needs a separate review.
    if (fixed !== (key === "burnScale" ? 1_000_000n : 0n)) {
      throw new LaunchLabPlatformIxError("invalid-profile", "expected zero fees and full LP burn");
    }
    view.setBigUint64(at, fixed, true);
    at += 8;
  }
  putRate("platformScale");
  putRate("creatorScale");
  putRate("burnScale");
  putRate("feeRate");
  for (const bytes of [name, web, img]) {
    view.setUint32(at, bytes.length, true);
    data.set(bytes, at + 4);
    at += 4 + bytes.length;
  }
  putRate("creatorFeeRate");
  putRate("platformVestingScale");
  return data;
}

/**
 * The admin fills all three required zero-share wallet roles.
 * Only the admin meta requires a signature. No transaction or signature is created.
 * The CPMM creator is update-only and stays unset.
 */
export function buildLaunchLabCreatePlatformConfig(request: LaunchLabPlatformIxRequest): LaunchLabPlatformInstruction {
  const { programId, platformAdmin, name, web, img } = snapshot(request);
  if (programId !== LAUNCHLAB_DEVNET_PROGRAM_ID) {
    throw new LaunchLabPlatformIxError("wrong-program", "expected the devnet LaunchLab program");
  }
  const admin = adminKey(platformAdmin);
  const wallet = admin.toBase58();
  const pda = findProgramAddress(["platform_config", admin.toBytes()], PROGRAM).address.toBase58();
  if (LAUNCHLAB_SDK_DEFAULT_PLATFORMS.some(entry => entry.address === pda)) {
    throw new LaunchLabPlatformIxError("invalid-admin", "refused SDK default platform");
  }
  const authority = profileField("transferFeeExtensionAuth").fixed;
  if (authority !== SYSTEM) {
    throw new LaunchLabPlatformIxError("invalid-profile", "expected the default transfer-fee authority");
  }
  const meta = (pubkey: string, isSigner = false, isWritable = false): LaunchLabAccountMeta =>
    Object.freeze({ pubkey, isSigner, isWritable });
  return Object.freeze({
    programId,
    accounts: Object.freeze([
      meta(wallet, true, true), meta(wallet), meta(wallet), // admin, fee wallet, NFT wallet
      meta(pda, false, true), meta(CPMM_CONFIG_0), meta(SYSTEM),
      meta(authority), meta(wallet), // transfer-fee authority, vesting wallet
    ]),
    data: platformParams(textBytes("name", name), textBytes("web", web), textBytes("img", img)),
  });
}
