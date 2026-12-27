import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { encodeBase58, findProgramAddress, PublicKey } from "@bark/solana";
import * as platformProfile from "../src/launchlab-platform-profile.js";
import {
  checkPlatformProfile,
  decodeLaunchLabPlatformConfig,
  LAUNCHLAB_PLATFORM_PROFILE_FIELDS,
  LAUNCHLAB_SDK_DEFAULT_PLATFORMS,
  LaunchLabPlatformProfileError,
} from "../src/launchlab-platform-profile.js";
import type {
  BarkPlatformProfile,
  LaunchLabPlatformAccount,
  LaunchLabPlatformFieldResult,
  LaunchLabPlatformProfileCheck,
  LaunchLabPlatformProfileErrorCode,
  LaunchLabPlatformProfileField,
  LaunchLabPlatformReading,
} from "../src/launchlab-platform-profile.js";
import { LAUNCHLAB_DEVNET_PROGRAM_ID } from "../src/launchlab-trade-ix.js";
import { RAYDIUM_LAUNCHLAB_PROGRAM_ID } from "../src/raydium-launchlab.js";
import { decodeLaunchLabPlatformConfigFees, VENUE_FEE_ACCOUNTS } from "../src/venue-fee-configs.js";

// This test uses two kinds of input.
// RECORDED: two devnet PlatformConfig accounts and one transaction.
// The accounts come from fixtures/venue-fee-configs.devnet.json.
// The transaction created the zero-fee one.
// SYNTHETIC: Bark's profile, and accounts built from IDL_FIELDS.
// Synthetic keys repeat one byte 32 times.
// The spec tables are read from the repository.
// So the field list and fixed values cannot drift.

// SYNTHETIC layout source: the pinned MIT IDL, in field order.
// Its PlatformConfig type gives each field's byte size.
// The IDL is public/idl/launchlab/2026-09-09/raydium_launchpad.json.
// It sits at raydium-docs-v1 commit 2d040c47.
// Offsets are running sums of these sizes.
// They do not reuse the module's offsets.
const IDL_FIELDS = [
  ["discriminator", 8], ["epoch", 8], ["platform_fee_wallet", 32], ["platform_nft_wallet", 32],
  ["platform_scale", 8], ["creator_scale", 8], ["burn_scale", 8], ["fee_rate", 8],
  ["name", 64], ["web", 256], ["img", 256], ["cpswap_config", 32], ["creator_fee_rate", 8],
  ["transfer_fee_extension_auth", 32], ["platform_vesting_wallet", 32], ["platform_vesting_scale", 8],
  ["platform_cp_creator", 32], ["restrict_global_config", 1], ["restrict_curve_param", 1],
  ["curve_rule_manager", 32], ["padding", 78],
] as const;
type IdlName = (typeof IDL_FIELDS)[number][0];

const IDL_OFFSET = {} as Record<IdlName, number>;
const IDL_SIZE = {} as Record<IdlName, number>;
let IDL_END = 0;
for (const [name, size] of IDL_FIELDS) {
  IDL_OFFSET[name] = IDL_END;
  IDL_SIZE[name] = size;
  IDL_END += size;
}

// The IDL field behind each spec field. platform_admin has none: it is the PDA seed.
const IDL_NAME: Record<LaunchLabPlatformProfileField, IdlName | null> = {
  platform_admin: null,
  platform_fee_wallet: "platform_fee_wallet",
  platform_nft_wallet: "platform_nft_wallet",
  cpswap_config: "cpswap_config",
  transfer_fee_extension_authority: "transfer_fee_extension_auth",
  platform_vesting_wallet: "platform_vesting_wallet",
  "migrate_nft_info.platform_scale": "platform_scale",
  "migrate_nft_info.creator_scale": "creator_scale",
  "migrate_nft_info.burn_scale": "burn_scale",
  fee_rate: "fee_rate",
  name: "name",
  web: "web",
  img: "img",
  creator_fee_rate: "creator_fee_rate",
  platform_vesting_scale: "platform_vesting_scale",
  platform_cp_creator: "platform_cp_creator",
  restrict_global_config: "restrict_global_config",
  restrict_curve_param: "restrict_curve_param",
  curve_rule_manager: "curve_rule_manager",
};

/** Anchor's account discriminator: the first 8 bytes of sha256("account:PlatformConfig"). */
const DISCRIMINATOR = createHash("sha256").update("account:PlatformConfig").digest().subarray(0, 8);
const SPEC_TEXT = readFileSync(new URL("../../../../docs/bark/backend/LAUNCH-VENUE-ZERO-FEE-PROFILE.md", import.meta.url), "utf8");

interface RecordedAccount {
  id: string;
  address: string;
  programId: string;
  slot: number;
  dataHex: string;
  storedSha256?: string;
  dataSha256: string;
}
const FIXTURE = JSON.parse(readFileSync(new URL("../../test/fixtures/venue-fee-configs.devnet.json", import.meta.url), "utf8")) as {
  cluster: string;
  accounts: RecordedAccount[];
};

function recorded(id: string): RecordedAccount {
  const found = FIXTURE.accounts.find(entry => entry.id === id);
  assert.ok(found, id);
  return found;
}

// RECORDED: two devnet platforms.
// 8xwHxbTG... is zero-fee.
// 2Jx4KTDr... is the SDK default.
// The fixture zeroes their text bytes, 112 to 687.
const RECORDED_ZERO = recorded("launchlab-platform-config-zero");
const RECORDED_SDK_DEFAULT = recorded("launchlab-platform-config-raydium-default");
const RECORDED_CPMM_CONFIG_0 = recorded("cpmm-amm-config-0");

// RECORDED: create_platform_config of RECORDED_ZERO.
// Devnet transaction 56jApnvp...vWtvY6j6 at finalized slot 530188643.
// Read with getTransaction from the public devnet RPC on 2026-12-18.
// Its first account, the only signer, is platform_admin: this key.
// It also passed this key as fee and NFT wallet.
// Its cpswap_config was CPMM AmmConfig index 0.
// Its transfer-fee authority and vesting wallet were the default key.
// Its name, web and img arguments are stored as raw bytes.
// Zero bytes fill the rest.
const RECORDED_ZERO_ADMIN = "GiCKS89UCR5dw92naM21wiLEwcHgreMCz6eSW6Xi8zHF";

const SLOT = 534_000_000;

function key(fill: number): string {
  return encodeBase58(new Uint8Array(32).fill(fill));
}
const DEFAULT_KEY = key(0);

/** The PlatformConfig PDA of an admin key (IDL create_platform_config). */
function platformAddress(admin: string): string {
  const program = new PublicKey(LAUNCHLAB_DEVNET_PROGRAM_ID);
  return findProgramAddress(["platform_config", new PublicKey(admin).toBytes()], program).address.toBase58();
}

// SYNTHETIC: Bark's profile.
const BARK: BarkPlatformProfile = Object.freeze({
  platformAdmin: key(1),
  platformFeeWallet: key(2),
  platformNftWallet: key(3),
  platformVestingWallet: key(4),
  cpswapConfig: RECORDED_CPMM_CONFIG_0.address,
  name: "Bark",
  web: "bark web text",
  img: "bark image text",
});
const BARK_PLATFORM = platformAddress(BARK.platformAdmin);

function hexBytes(hex: string): Uint8Array {
  return Uint8Array.from(Buffer.from(hex, "hex"));
}

function hexOf(text: string): string {
  return Buffer.from(text, "latin1").toString("hex");
}

function writeAddress(data: Uint8Array, name: IdlName, address: string): void {
  data.set(new PublicKey(address).toBytes(), IDL_OFFSET[name]);
}

function writeU64(data: Uint8Array, name: IdlName, value: bigint): void {
  new DataView(data.buffer, data.byteOffset, data.byteLength).setBigUint64(IDL_OFFSET[name], value, true);
}

function writeText(data: Uint8Array, name: IdlName, text: string): void {
  data.fill(0, IDL_OFFSET[name], IDL_OFFSET[name] + IDL_SIZE[name]);
  for (let at = 0; at < text.length; at += 1) data[IDL_OFFSET[name] + at] = text.charCodeAt(at);
}

/** SYNTHETIC: a PlatformConfig holding `profile` and the zero-fee values. */
function zeroProfileBytes(profile: BarkPlatformProfile = BARK): Uint8Array {
  const data = new Uint8Array(IDL_END);
  data.set(DISCRIMINATOR, 0);
  writeU64(data, "epoch", 1227n);
  writeAddress(data, "platform_fee_wallet", profile.platformFeeWallet);
  writeAddress(data, "platform_nft_wallet", profile.platformNftWallet);
  writeU64(data, "burn_scale", 1_000_000n);
  writeText(data, "name", profile.name);
  writeText(data, "web", profile.web);
  writeText(data, "img", profile.img);
  writeAddress(data, "cpswap_config", profile.cpswapConfig);
  writeAddress(data, "platform_vesting_wallet", profile.platformVestingWallet);
  // Every rate and scale but burn_scale stays 0.
  // Both restrict flags stay 0.
  // The three authorities stay the default key.
  return data;
}

function account(data: Uint8Array, address = BARK_PLATFORM, owner = LAUNCHLAB_DEVNET_PROGRAM_ID): LaunchLabPlatformAccount {
  return { address, owner, data, slot: SLOT };
}

function recordedAccount(entry: RecordedAccount): LaunchLabPlatformAccount {
  return { address: entry.address, owner: entry.programId, data: hexBytes(entry.dataHex), slot: entry.slot };
}

function check(data: Uint8Array, address = BARK_PLATFORM, profile = BARK): LaunchLabPlatformProfileCheck {
  return checkPlatformProfile(decodeLaunchLabPlatformConfig(account(data, address)), profile);
}

function result(outcome: LaunchLabPlatformProfileCheck, field: LaunchLabPlatformProfileField): LaunchLabPlatformFieldResult {
  const found = outcome.fields.find(entry => entry.field === field);
  assert.ok(found, field);
  return found;
}

function mismatching(outcome: LaunchLabPlatformProfileCheck): LaunchLabPlatformProfileField[] {
  return outcome.fields.filter(entry => entry.verdict === "mismatch").map(entry => entry.field);
}

function assertAllUnknown(outcome: LaunchLabPlatformProfileCheck, refusals: readonly string[], label: string): void {
  assert.equal(outcome.venue, "unavailable", label);
  assert.deepEqual(outcome.refusals, refusals, label);
  assert.equal(outcome.fields.length, 19, label);
  for (const entry of outcome.fields) {
    assert.equal(entry.verdict, "unknown", label + " " + entry.field);
    // Unknown is null, never "0".
    assert.equal(entry.observed, null, label + " " + entry.field);
    assert.equal(typeof entry.required, "string", label + " " + entry.field);
  }
}

function errorCode(code: LaunchLabPlatformProfileErrorCode): (error: unknown) => boolean {
  return error => error instanceof LaunchLabPlatformProfileError && error.code === code
    && error.name === "LaunchLabPlatformProfileError";
}

/** The data rows of one spec table, as cells. */
function specRows(section: "4.1" | "4.2" | "4.3"): string[][] {
  const lines = SPEC_TEXT.split("\n");
  const start = lines.findIndex(line => line.startsWith("### " + section + " "));
  assert.ok(start >= 0, "spec heading " + section);
  const rows: string[][] = [];
  for (let at = start + 1; at < lines.length && !lines[at].startsWith("#"); at += 1) {
    const line = lines[at];
    if (line.startsWith("| ") && !line.startsWith("| ---")) rows.push(line.slice(2, -2).split(" | "));
  }
  return rows.slice(1);
}

function backticked(cell: string): string[] {
  return [...cell.matchAll(/`([^`]+)`/g)].map(match => match[1]);
}

// Value cell starts for values that Bark's profile gives.
const PROFILE_VALUES = ["a Bark key", "CPMM `AmmConfig` idx 0", "Bark's platform name, site and image"];

function startsWithCell(value: string, start: string): boolean {
  return value.startsWith(start) && /^(?:[ ;(]|$)/.test(value.slice(start.length));
}

test("the field table lists the spec's fields in spec order", () => {
  const fromSpec = (["4.1", "4.2", "4.3"] as const).flatMap(section =>
    specRows(section).flatMap(row => backticked(row[0]).map(field => ({ field, section }))));
  assert.equal(fromSpec.length, 19);
  assert.deepEqual(LAUNCHLAB_PLATFORM_PROFILE_FIELDS.map(row => ({ field: row.field, section: row.section })), fromSpec);
});

test("fixed values quote the spec; the profile gives the rest", () => {
  let fixed = 0;
  for (const section of ["4.1", "4.2", "4.3"] as const) {
    for (const row of specRows(section)) {
      const value = row[1].replace(/\*\*/g, "");
      for (const field of backticked(row[0])) {
        const entry = LAUNCHLAB_PLATFORM_PROFILE_FIELDS.find(candidate => candidate.field === field);
        assert.ok(entry, field);
        if (PROFILE_VALUES.some(start => startsWithCell(value, start))) {
          assert.notEqual(entry.profileKey, null, field);
          assert.equal(entry.fixed, null, field);
          continue;
        }
        fixed += 1;
        assert.equal(entry.profileKey, null, field);
        if (/^default key(?: |$)/.test(value)) {
          assert.equal(entry.fixed, DEFAULT_KEY, field);
          continue;
        }
        const number = /^([0-9][0-9,]*)(?: |$)/.exec(value);
        assert.ok(number, "a spec value this test cannot read: " + field);
        assert.equal(String(entry.fixed), number[1].replace(/,/g, ""), field);
      }
    }
  }
  assert.equal(fixed, 11);
});

test("the refused SDK defaults are the two that spec line names", () => {
  const line = SPEC_TEXT.split("\n").find(text => text.includes("The SDK's `LAUNCHPAD_PLATFORM` is refused."));
  assert.ok(line, "spec section 4.5 sentence");
  const mainnet = /Mainnet `([1-9A-HJ-NP-Za-km-z]{32,44})`/.exec(line)?.[1];
  const devnet = /Devnet `([1-9A-HJ-NP-Za-km-z]{32,44})`/.exec(line)?.[1];
  assert.deepEqual(LAUNCHLAB_SDK_DEFAULT_PLATFORMS, [{ cluster: "mainnet", address: mainnet }, { cluster: "devnet", address: devnet }]);
  assert.equal(devnet, RECORDED_SDK_DEFAULT.address);
  assert.ok(Object.isFrozen(LAUNCHLAB_SDK_DEFAULT_PLATFORMS) && LAUNCHLAB_SDK_DEFAULT_PLATFORMS.every(Object.isFrozen));
});

test("the field table follows the pinned IDL and the shared spec", () => {
  for (const row of LAUNCHLAB_PLATFORM_PROFILE_FIELDS) {
    const name = IDL_NAME[row.field];
    if (name === null) {
      assert.equal(row.kind, "admin");
      assert.equal(row.offset, null);
      assert.equal(row.size, 0);
      continue;
    }
    assert.equal(row.offset, IDL_OFFSET[name], row.field);
    assert.equal(row.size, IDL_SIZE[name], row.field);
  }
  assert.equal(IDL_END, 944);
  assert.equal(VENUE_FEE_ACCOUNTS["launchlab-platform-config"].size, IDL_END);
  assert.equal(VENUE_FEE_ACCOUNTS["launchlab-platform-config"].discriminator, DISCRIMINATOR.toString("hex"));
  assert.ok(Object.isFrozen(LAUNCHLAB_PLATFORM_PROFILE_FIELDS) && LAUNCHLAB_PLATFORM_PROFILE_FIELDS.every(Object.isFrozen));
});

test("an account holding Bark's zero-fee profile passes all 19 fields", () => {
  const outcome = check(zeroProfileBytes());
  assert.equal(outcome.venue, "available");
  assert.deepEqual(outcome.refusals, []);
  assert.equal(outcome.address, BARK_PLATFORM);
  assert.equal(outcome.slot, SLOT);
  assert.equal(outcome.fields.length, 19);
  for (const entry of outcome.fields) {
    assert.equal(entry.verdict, "match", entry.field);
    assert.equal(entry.observed, entry.required, entry.field);
  }
  assert.equal(result(outcome, "platform_admin").required, BARK_PLATFORM);
  assert.equal(result(outcome, "fee_rate").required, "0");
  assert.equal(result(outcome, "creator_fee_rate").required, "0");
  assert.equal(result(outcome, "migrate_nft_info.burn_scale").required, "1000000");
  assert.equal(result(outcome, "platform_cp_creator").required, DEFAULT_KEY);
  assert.equal(result(outcome, "restrict_curve_param").required, "0");
  // Text renders as hex of the stored bytes, padding dropped.
  assert.equal(result(outcome, "name").required, hexOf("Bark"));
  assert.equal(result(outcome, "web").observed, hexOf(BARK.web));
  assert.deepEqual(outcome.barkFeeAccounts, [BARK.platformFeeWallet, BARK.platformNftWallet, BARK.platformVestingWallet]);
  assert.ok(Object.isFrozen(outcome) && Object.isFrozen(outcome.fields) && outcome.fields.every(Object.isFrozen));
  assert.ok(Object.isFrozen(outcome.refusals) && Object.isFrozen(outcome.barkFeeAccounts));
});

test("each spec field flipped in turn fails on that field only", () => {
  const other = key(9);
  const flips: Record<LaunchLabPlatformProfileField, { change: (data: Uint8Array) => void; observed: string; address?: string }> = {
    platform_admin: { change: () => undefined, observed: platformAddress(other), address: platformAddress(other) },
    platform_fee_wallet: { change: data => writeAddress(data, "platform_fee_wallet", other), observed: other },
    platform_nft_wallet: { change: data => writeAddress(data, "platform_nft_wallet", other), observed: other },
    cpswap_config: { change: data => writeAddress(data, "cpswap_config", other), observed: other },
    transfer_fee_extension_authority: { change: data => writeAddress(data, "transfer_fee_extension_auth", other), observed: other },
    platform_vesting_wallet: { change: data => writeAddress(data, "platform_vesting_wallet", other), observed: other },
    "migrate_nft_info.platform_scale": { change: data => writeU64(data, "platform_scale", 1n), observed: "1" },
    "migrate_nft_info.creator_scale": { change: data => writeU64(data, "creator_scale", 1n), observed: "1" },
    "migrate_nft_info.burn_scale": { change: data => writeU64(data, "burn_scale", 999_999n), observed: "999999" },
    fee_rate: { change: data => writeU64(data, "fee_rate", 1n), observed: "1" },
    name: { change: data => writeText(data, "name", "BarK"), observed: hexOf("BarK") },
    web: { change: data => writeText(data, "web", BARK.web + "!"), observed: hexOf(BARK.web + "!") },
    img: { change: data => writeText(data, "img", "bark image texT"), observed: hexOf("bark image texT") },
    creator_fee_rate: { change: data => writeU64(data, "creator_fee_rate", 1n), observed: "1" },
    platform_vesting_scale: { change: data => writeU64(data, "platform_vesting_scale", 1n), observed: "1" },
    platform_cp_creator: { change: data => writeAddress(data, "platform_cp_creator", other), observed: other },
    restrict_global_config: { change: data => { data[IDL_OFFSET.restrict_global_config] = 1; }, observed: "1" },
    restrict_curve_param: { change: data => { data[IDL_OFFSET.restrict_curve_param] = 1; }, observed: "1" },
    curve_rule_manager: { change: data => writeAddress(data, "curve_rule_manager", other), observed: other },
  };
  for (const row of LAUNCHLAB_PLATFORM_PROFILE_FIELDS) {
    const flip = flips[row.field];
    const data = zeroProfileBytes();
    flip.change(data);
    const outcome = check(data, flip.address);
    assert.deepEqual(mismatching(outcome), [row.field], row.field);
    assert.equal(result(outcome, row.field).observed, flip.observed, row.field);
    assert.deepEqual(outcome.refusals, ["field-mismatch"], row.field);
    assert.equal(outcome.venue, "unavailable", row.field);
    assert.ok(outcome.fields.every(entry => entry.field === row.field || entry.verdict === "match"), row.field);
  }
});

test("flipping any one account byte fails only that byte's owner", () => {
  const spec = {} as Record<IdlName, LaunchLabPlatformProfileField>;
  for (const row of LAUNCHLAB_PLATFORM_PROFILE_FIELDS) {
    const name = IDL_NAME[row.field];
    if (name !== null) spec[name] = row.field;
  }
  const base = zeroProfileBytes();
  const wrong: string[] = [];
  for (let at = 0; at < base.length; at += 1) {
    const data = base.slice();
    data[at] ^= 0x01;
    const outcome = check(data);
    const owner = IDL_FIELDS.find(([name, size]) => at >= IDL_OFFSET[name] && at < IDL_OFFSET[name] + size)![0];
    let expected: { refusals: string[]; mismatching: string[]; venue: string; unknown: boolean };
    if (owner === "discriminator") {
      expected = { refusals: ["wrong-discriminator"], mismatching: [], venue: "unavailable", unknown: true };
    } else if (owner === "epoch") {
      // epoch is outside the spec's lists and moves no fee.
      expected = { refusals: [], mismatching: [], venue: "available", unknown: false };
    } else if (owner === "padding") {
      expected = { refusals: ["nonzero-padding"], mismatching: [], venue: "unavailable", unknown: false };
    } else {
      expected = { refusals: ["field-mismatch"], mismatching: [spec[owner]], venue: "unavailable", unknown: false };
    }
    const actual = {
      refusals: [...outcome.refusals],
      mismatching: mismatching(outcome),
      venue: outcome.venue,
      unknown: outcome.fields.every(entry => entry.verdict === "unknown"),
    };
    if (JSON.stringify(actual) !== JSON.stringify(expected)) wrong.push("byte " + at + " (" + owner + "): " + JSON.stringify(actual));
  }
  assert.deepEqual(wrong, []);
});

test("the recorded devnet zero platform fails only on its vesting wallet", () => {
  const data = hexBytes(RECORDED_ZERO.dataHex);
  assert.equal(FIXTURE.cluster, "devnet");
  assert.equal(createHash("sha256").update(data).digest("hex"), RECORDED_ZERO.storedSha256);
  // The PDA rule holds on real data.
  // The recorded admin key derives the recorded address.
  assert.equal(platformAddress(RECORDED_ZERO_ADMIN), RECORDED_ZERO.address);
  const profile: BarkPlatformProfile = {
    platformAdmin: RECORDED_ZERO_ADMIN,
    platformFeeWallet: RECORDED_ZERO_ADMIN,
    platformNftWallet: RECORDED_ZERO_ADMIN,
    // The spec wants a Bark key here. This platform holds the default key.
    platformVestingWallet: BARK.platformVestingWallet,
    cpswapConfig: RECORDED_CPMM_CONFIG_0.address,
    // The fixture zeroes the text bytes, so empty text matches them.
    name: "",
    web: "",
    img: "",
  };
  const reading = decodeLaunchLabPlatformConfig(recordedAccount(RECORDED_ZERO));
  const outcome = checkPlatformProfile(reading, profile);
  assert.deepEqual(mismatching(outcome), ["platform_vesting_wallet"]);
  assert.equal(result(outcome, "platform_vesting_wallet").observed, DEFAULT_KEY);
  assert.equal(result(outcome, "platform_admin").verdict, "match");
  assert.equal(result(outcome, "fee_rate").observed, "0");
  assert.equal(result(outcome, "creator_fee_rate").observed, "0");
  assert.equal(result(outcome, "migrate_nft_info.burn_scale").observed, "1000000");
  assert.deepEqual(outcome.refusals, ["field-mismatch"]);
  assert.equal(outcome.venue, "unavailable");
  assert.equal(outcome.slot, RECORDED_ZERO.slot);
  // The fee and NFT wallets are one key, listed once.
  assert.deepEqual(outcome.barkFeeAccounts, [RECORDED_ZERO_ADMIN, BARK.platformVestingWallet]);
  // A profile cannot pass this platform by naming the default key.
  assert.throws(() => checkPlatformProfile(reading, { ...profile, platformVestingWallet: DEFAULT_KEY }), errorCode("invalid-profile"));
});

test("the SDK default platform is refused, even with zero-fee bytes", () => {
  const outcome = checkPlatformProfile(decodeLaunchLabPlatformConfig(recordedAccount(RECORDED_SDK_DEFAULT)), BARK);
  assert.equal(outcome.venue, "unavailable");
  assert.deepEqual(outcome.refusals, ["sdk-default-platform", "field-mismatch"]);
  // Its recorded fees: 0.25% platform and 0.25% creator, 10% creator LP and 90% burned.
  assert.equal(result(outcome, "fee_rate").observed, "2500");
  assert.equal(result(outcome, "creator_fee_rate").observed, "2500");
  assert.equal(result(outcome, "migrate_nft_info.creator_scale").observed, "100000");
  assert.equal(result(outcome, "migrate_nft_info.burn_scale").observed, "900000");
  assert.equal(result(outcome, "transfer_fee_extension_authority").verdict, "mismatch");
  assert.equal(result(outcome, "platform_admin").verdict, "mismatch");
  // Zero-fee bytes do not help: the address alone is refused.
  for (const entry of LAUNCHLAB_SDK_DEFAULT_PLATFORMS) {
    const copy = check(zeroProfileBytes(), entry.address);
    assert.equal(copy.venue, "unavailable", entry.cluster);
    assert.deepEqual(copy.refusals, ["sdk-default-platform", "field-mismatch"], entry.cluster);
    const unread = checkPlatformProfile(decodeLaunchLabPlatformConfig(account(new Uint8Array(0), entry.address)), BARK);
    assert.deepEqual(unread.refusals, ["wrong-size", "sdk-default-platform"], entry.cluster);
  }
  // Control: elsewhere, the same bytes get no SDK refusal.
  const thirdParty = check(zeroProfileBytes(), platformAddress(key(9)));
  assert.deepEqual(thirdParty.refusals, ["field-mismatch"]);
  assert.deepEqual(mismatching(thirdParty), ["platform_admin"]);
});

test("a truncated or extended account is refused with every field unknown", () => {
  const full = zeroProfileBytes();
  const extended = new Uint8Array(full.length + 1);
  extended.set(full);
  for (const data of [full.slice(0, 0), full.slice(0, 8), full.slice(0, 943), extended]) {
    const reading = decodeLaunchLabPlatformConfig(account(data));
    assert.deepEqual(reading, { state: "unknown", address: BARK_PLATFORM, slot: SLOT, reason: "wrong-size" });
    assertAllUnknown(checkPlatformProfile(reading, BARK), ["wrong-size"], "length " + data.length);
  }
  const recordedCut = recordedAccount(RECORDED_ZERO);
  const reading = decodeLaunchLabPlatformConfig({ ...recordedCut, data: recordedCut.data.slice(0, 943) });
  assert.equal(reading.state, "unknown");
  assert.equal(reading.state === "unknown" ? reading.reason : null, "wrong-size");
});

test("another owner, another discriminator, or no read gives every field unknown", () => {
  const owners = [RAYDIUM_LAUNCHLAB_PROGRAM_ID, DEFAULT_KEY, RECORDED_CPMM_CONFIG_0.programId];
  for (const owner of owners) {
    const reading = decodeLaunchLabPlatformConfig(account(zeroProfileBytes(), BARK_PLATFORM, owner));
    assert.deepEqual(reading, { state: "unknown", address: BARK_PLATFORM, slot: SLOT, reason: "wrong-owner" });
    assertAllUnknown(checkPlatformProfile(reading, BARK), ["wrong-owner"], owner);
  }
  const globalConfig = zeroProfileBytes();
  globalConfig.set(hexBytes(VENUE_FEE_ACCOUNTS["launchlab-global-config"].discriminator), 0);
  const blank = zeroProfileBytes();
  blank.fill(0, 0, 8);
  for (const data of [globalConfig, blank]) {
    const reading = decodeLaunchLabPlatformConfig(account(data));
    assert.deepEqual(reading, { state: "unknown", address: BARK_PLATFORM, slot: SLOT, reason: "wrong-discriminator" });
    assertAllUnknown(checkPlatformProfile(reading, BARK), ["wrong-discriminator"], "discriminator");
  }
  for (const nothing of [null, undefined]) {
    const reading = decodeLaunchLabPlatformConfig(nothing);
    assert.deepEqual(reading, { state: "unknown", address: null, slot: null, reason: "not-read" });
    const outcome = checkPlatformProfile(reading, BARK);
    assertAllUnknown(outcome, ["not-read"], String(nothing));
    assert.equal(outcome.address, null);
    assert.equal(outcome.slot, null);
  }
});

test("a set padding byte refuses the venue though every field matches", () => {
  for (const at of [IDL_OFFSET.padding, IDL_END - 1]) {
    const data = zeroProfileBytes();
    data[at] = 0x80;
    const outcome = check(data);
    assert.deepEqual(outcome.refusals, ["nonzero-padding"], String(at));
    assert.equal(outcome.venue, "unavailable", String(at));
    assert.ok(outcome.fields.every(entry => entry.verdict === "match"), String(at));
  }
});

test("replayReceipts accepts the D9 wallet list, each wallet named once", async () => {
  const shared: BarkPlatformProfile = { ...BARK, platformNftWallet: BARK.platformFeeWallet };
  const outcome = checkPlatformProfile(decodeLaunchLabPlatformConfig(account(zeroProfileBytes(shared))), shared);
  assert.equal(outcome.venue, "available");
  assert.deepEqual(outcome.barkFeeAccounts, [BARK.platformFeeWallet, BARK.platformVestingWallet]);
  const single: BarkPlatformProfile = { ...BARK, platformNftWallet: BARK.platformFeeWallet, platformVestingWallet: BARK.platformFeeWallet };
  const one = checkPlatformProfile(decodeLaunchLabPlatformConfig(account(zeroProfileBytes(single))), single);
  assert.deepEqual(one.barkFeeAccounts, [BARK.platformFeeWallet]);
  // From the profile, not the account: an unread platform gives the same list.
  assert.deepEqual(checkPlatformProfile(decodeLaunchLabPlatformConfig(null), shared).barkFeeAccounts, outcome.barkFeeAccounts);
  const { replayReceipts } = await import(new URL("../../../solana/dist/src/receipt-replay.js", import.meta.url).href) as {
    replayReceipts: (input: Record<string, unknown>) => Promise<{ disposition: string }>;
  };
  const input = {
    account: key(10),
    opening: { lamports: 5_000_000_000n, slot: 100 },
    closing: { lamports: 5_000_000_000n, slot: 100 },
    signatures: [],
    programs: [LAUNCHLAB_DEVNET_PROGRAM_ID],
    getTransaction: async () => null,
  };
  const replay = await replayReceipts({ ...input, barkFeeAccounts: outcome.barkFeeAccounts });
  assert.ok(["matched", "unmatched", "unknown"].includes(replay.disposition));
  // Control: the raw list names the shared key twice.
  // The replay refuses it.
  const raw = [shared.platformFeeWallet, shared.platformNftWallet, shared.platformVestingWallet];
  await assert.rejects(replayReceipts({ ...input, barkFeeAccounts: raw }), RangeError);
});

test("a malformed profile is refused before any comparison", () => {
  const reading = decodeLaunchLabPlatformConfig(account(zeroProfileBytes()));
  const { img: _img, ...withoutImg } = BARK;
  const cases: [string, unknown][] = [
    ["null", null],
    ["an array", []],
    ["a missing key", withoutImg],
    ["a fee value", { ...BARK, feeRate: 0n }],
    ["a padded address", { ...BARK, platformFeeWallet: "1" + BARK.platformFeeWallet }],
    ["a number for an address", { ...BARK, cpswapConfig: 5 }],
    ["non-ASCII name", { ...BARK, name: "Barké" }],
    ["a control character", { ...BARK, web: "bark\nweb" }],
    ["name over 64 bytes", { ...BARK, name: "n".repeat(65) }],
    ["web over 256 bytes", { ...BARK, web: "w".repeat(257) }],
    ["img over 256 bytes", { ...BARK, img: "i".repeat(257) }],
    ["img not a string", { ...BARK, img: 7 }],
  ];
  for (const field of ["platformAdmin", "platformFeeWallet", "platformNftWallet", "platformVestingWallet", "cpswapConfig"]) {
    cases.push(["default key as " + field, { ...BARK, [field]: DEFAULT_KEY }]);
  }
  for (const [label, profile] of cases) {
    assert.throws(() => checkPlatformProfile(reading, profile as BarkPlatformProfile), errorCode("invalid-profile"), label);
  }
  // A refusal never echoes the refused value.
  assert.throws(() => checkPlatformProfile(reading, { ...BARK, name: "echo-marker \u0001" }),
    (error: Error) => errorCode("invalid-profile")(error) && !error.message.includes("echo-marker"));
  // The byte limits are inclusive.
  const longest: BarkPlatformProfile = { ...BARK, name: "n".repeat(64), web: "w".repeat(256), img: "i".repeat(256) };
  assert.equal(check(zeroProfileBytes(longest), BARK_PLATFORM, longest).venue, "available");
});

test("arguments no account read can produce are refused", () => {
  const good = account(zeroProfileBytes());
  const accounts: [string, unknown][] = [
    ["a number", 7],
    ["a bad address", { ...good, address: "not an address" }],
    ["a numeric owner", { ...good, owner: 5 }],
    ["data as an array", { ...good, data: [...good.data] }],
    ["a negative slot", { ...good, slot: -1 }],
    ["a fractional slot", { ...good, slot: 1.5 }],
  ];
  for (const [label, value] of accounts) {
    assert.throws(() => decodeLaunchLabPlatformConfig(value as LaunchLabPlatformAccount), errorCode("invalid-account"), label);
  }
  const observed = decodeLaunchLabPlatformConfig(good);
  assert.equal(observed.state, "observed");
  if (observed.state !== "observed") return;
  const readings: [string, unknown][] = [
    ["null", null],
    ["another state", { ...observed, state: "stale" }],
    ["a number fee rate", { ...observed, config: { ...observed.config, feeRate: 0 } }],
    ["a fee rate past u64", { ...observed, config: { ...observed.config, feeRate: 1n << 64n } }],
    ["text as a string", { ...observed, config: { ...observed.config, name: "Bark" } }],
    ["short text bytes", { ...observed, config: { ...observed.config, web: new Uint8Array(255) } }],
    ["a missing field", { ...observed, config: { ...observed.config, curveRuleManager: undefined } }],
    ["a restrict flag of 256", { ...observed, config: { ...observed.config, restrictCurveParam: 256 } }],
    ["an unknown padding state", { ...observed, padding: "maybe" }],
    ["an unknown reason", { state: "unknown", address: null, slot: null, reason: "absent" }],
  ];
  for (const [label, value] of readings) {
    assert.throws(() => checkPlatformProfile(value as LaunchLabPlatformReading, BARK), errorCode("invalid-reading"), label);
  }
});

test("both decoders agree on the eight shared fee fields", () => {
  const accounts = [recordedAccount(RECORDED_ZERO), recordedAccount(RECORDED_SDK_DEFAULT)];
  // SYNTHETIC: 300 deterministic xorshift32 accounts with the PlatformConfig discriminator.
  let state = 0x9e3779b9;
  for (let count = 0; count < 300; count += 1) {
    const data = new Uint8Array(IDL_END);
    for (let at = 0; at < data.length; at += 1) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      data[at] = state & 0xff;
    }
    data.set(DISCRIMINATOR, 0);
    accounts.push(account(data));
  }
  for (const entry of accounts) {
    const reading = decodeLaunchLabPlatformConfig(entry);
    assert.equal(reading.state, "observed");
    if (reading.state !== "observed") continue;
    const theirs = decodeLaunchLabPlatformConfigFees(entry.data);
    const ours = reading.config;
    assert.deepEqual(
      [ours.feeRate, ours.creatorFeeRate, ours.platformScale, ours.creatorScale, ours.burnScale, ours.platformVestingScale,
        ours.platformCpCreator, ours.cpswapConfig],
      [theirs.feeRate, theirs.creatorFeeRate, theirs.platformScale, theirs.creatorScale, theirs.burnScale,
        theirs.platformVestingScale, theirs.platformCpCreator, theirs.cpswapConfig],
    );
  }
});

test("the module is read-only in its exports, inputs and outputs", () => {
  assert.deepEqual(Object.keys(platformProfile).sort(), [
    "LAUNCHLAB_PLATFORM_PROFILE_FIELDS",
    "LAUNCHLAB_SDK_DEFAULT_PLATFORMS",
    "LaunchLabPlatformProfileError",
    "checkPlatformProfile",
    "decodeLaunchLabPlatformConfig",
  ]);
  const data = zeroProfileBytes();
  const before = data.slice();
  const reading = decodeLaunchLabPlatformConfig(account(data));
  checkPlatformProfile(reading, BARK);
  assert.deepEqual(data, before);
  assert.ok(Object.isFrozen(reading));
  assert.equal(reading.state, "observed");
  if (reading.state !== "observed") return;
  assert.ok(Object.isFrozen(reading.config));
  // Text fields are copies: changing one changes neither the account nor a later check.
  reading.config.name[0] = 0x58;
  assert.equal(data[IDL_OFFSET.name], "B".charCodeAt(0));
  assert.equal(check(data).venue, "available");
});

test("B1: CPMM AmmConfig index 0 is enforced independently of caller profile input", () => {
  const cpmmProgram = new PublicKey("DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb");
  const idx0 = findProgramAddress(["amm_config", new Uint8Array([0, 0])], cpmmProgram).address.toBase58();
  const idx1 = findProgramAddress(["amm_config", new Uint8Array([0, 1])], cpmmProgram).address.toBase58();
  assert.equal(idx0, RECORDED_CPMM_CONFIG_0.address);
  assert.notEqual(idx1, idx0);

  // Account index 0 + Profile index 0 -> available.
  const okData = zeroProfileBytes();
  assert.equal(checkPlatformProfile(decodeLaunchLabPlatformConfig(account(okData)), BARK).venue, "available");

  // Account index 1 + Profile index 0 -> unavailable (field-mismatch on cpswap_config).
  const idx1Data = zeroProfileBytes();
  writeAddress(idx1Data, "cpswap_config", idx1);
  const mismatch = checkPlatformProfile(decodeLaunchLabPlatformConfig(account(idx1Data)), BARK);
  assert.equal(mismatch.venue, "unavailable");
  assert.ok(mismatch.refusals.includes("field-mismatch"));
  const cpswapRow = mismatch.fields.find(f => f.field === "cpswap_config");
  assert.equal(cpswapRow?.verdict, "mismatch");

  // Account index 1 + Profile index 1 -> refused even when both inputs agree.
  assert.throws(
    () => checkPlatformProfile(decodeLaunchLabPlatformConfig(account(idx1Data)), { ...BARK, cpswapConfig: idx1 }),
    (err: unknown) => err instanceof LaunchLabPlatformProfileError && err.code === "invalid-profile",
  );
});

test("B2: accessor-backed profile is refused and D9 detects a 1-lamport credit to a validated Bark wallet", async () => {
  // Getter-backed platformVestingWallet is rejected before comparison or wallet-list construction.
  let reads = 0;
  const getterProfile = { ...BARK };
  Object.defineProperty(getterProfile, "platformVestingWallet", {
    enumerable: true,
    configurable: true,
    get() {
      reads += 1;
      return reads === 1 ? BARK.platformVestingWallet : key(99);
    },
  });
  const reading = decodeLaunchLabPlatformConfig(account(zeroProfileBytes()));
  assert.throws(
    () => checkPlatformProfile(reading, getterProfile),
    (err: unknown) => err instanceof LaunchLabPlatformProfileError && err.code === "invalid-profile",
  );
  assert.equal(reads, 0);

  // End-to-end D9 nonzero-credit regression: 1-lamport credit to platformVestingWallet triggers unmatched (S11).
  const outcome = checkPlatformProfile(reading, BARK);
  assert.equal(outcome.venue, "available");
  const payer = key(10);
  const sig = encodeBase58(new Uint8Array(64).fill(7));
  const txReply = {
    slot: 150,
    blockTime: 1_766_000_000,
    version: "legacy",
    transaction: {
      signatures: [sig],
      message: {
        accountKeys: [payer, BARK.platformVestingWallet, LAUNCHLAB_DEVNET_PROGRAM_ID],
        header: { numRequiredSignatures: 1, numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 1 },
        recentBlockhash: key(11),
        instructions: [{ programIdIndex: 2, accounts: [0, 1], data: "" }],
      },
    },
    meta: {
      err: null,
      fee: 5_000,
      preBalances: [5_000_000_000, 0, 1],
      postBalances: [4_999_994_999, 1, 1],
      preTokenBalances: [],
      postTokenBalances: [],
      innerInstructions: [],
      logMessages: [
        `Program ${LAUNCHLAB_DEVNET_PROGRAM_ID} invoke [1]`,
        `Program ${LAUNCHLAB_DEVNET_PROGRAM_ID} success`,
      ],
    },
  };
  const { replayReceipts } = await import(new URL("../../../solana/dist/src/receipt-replay.js", import.meta.url).href) as {
    replayReceipts: (input: Record<string, unknown>) => Promise<{ disposition: string; rows: Array<{ disposition: string; barkFeeLeg: unknown[] }> }>;
  };
  const replay = await replayReceipts({
    account: payer,
    opening: { lamports: 5_000_000_000n, slot: 100 },
    closing: { lamports: 4_999_994_999n, slot: 200 },
    signatures: [sig],
    programs: [LAUNCHLAB_DEVNET_PROGRAM_ID],
    barkFeeAccounts: outcome.barkFeeAccounts,
    getTransaction: async () => txReply,
  });
  assert.equal(replay.disposition, "unmatched");
  assert.equal(replay.rows.length, 1);
  assert.equal(replay.rows[0]!.disposition, "unmatched");
  assert.ok(replay.rows[0]!.barkFeeLeg.length > 0);
});

test("B3: Buffer inputs (including nonzero byteOffset) cannot alias decoded text fields in either direction", () => {
  // Direction 1: valid Buffer with nonzero byteOffset -> decode -> mutate text to invalid -> original reading stays available.
  const backing1 = Buffer.alloc(1024, 0xaa);
  const slice1 = backing1.subarray(16, 16 + IDL_END);
  slice1.set(zeroProfileBytes());
  const reading1 = decodeLaunchLabPlatformConfig(account(slice1));
  assert.equal(checkPlatformProfile(reading1, BARK).venue, "available");
  slice1[IDL_OFFSET.name] = 0x58; // mutate original buffer
  assert.equal(checkPlatformProfile(reading1, BARK).venue, "available");
  assert.equal(checkPlatformProfile(decodeLaunchLabPlatformConfig(account(slice1)), BARK).venue, "unavailable");

  // Direction 2: invalid text + zero fee -> decode (unavailable) -> overwrite buffer with valid text + nonzero fee -> both unavailable.
  const backing2 = Buffer.alloc(1024, 0xbb);
  const slice2 = backing2.subarray(32, 32 + IDL_END);
  const badText = zeroProfileBytes();
  badText[IDL_OFFSET.name] = 0x58;
  slice2.set(badText);
  const reading2 = decodeLaunchLabPlatformConfig(account(slice2));
  assert.equal(checkPlatformProfile(reading2, BARK).venue, "unavailable");
  // Reuse same Buffer with valid text and nonzero fee_rate.
  const validTextBadFee = zeroProfileBytes();
  new DataView(validTextBadFee.buffer).setBigUint64(IDL_OFFSET.fee_rate, 1n, true);
  slice2.set(validTextBadFee);
  assert.equal(checkPlatformProfile(decodeLaunchLabPlatformConfig(account(slice2)), BARK).venue, "unavailable");
  // Rechecking original reading must STILL be unavailable (no old-fee + new-text splice).
  assert.equal(checkPlatformProfile(reading2, BARK).venue, "unavailable");
});

test("B3b: bidirectional nonzero-offset Buffer isolation holds for all three text fields (name, web, img)", () => {
  for (const field of ["name", "web", "img"] as const) {
    const backing = Buffer.alloc(1024, 0xcc);
    const slice = backing.subarray(24, 24 + IDL_END);
    slice.set(zeroProfileBytes());
    const reading = decodeLaunchLabPlatformConfig(account(slice));
    assert.equal(reading.state, "observed");
    if (reading.state !== "observed") continue;
    assert.equal(checkPlatformProfile(reading, BARK).venue, "available");

    // Direction A: mutate decoded text field -> original Buffer stays unchanged.
    const origByte = slice[IDL_OFFSET[field]]!;
    const mutatedByte = origByte ^ 0x1f;
    reading.config[field][0] = mutatedByte;
    assert.equal(slice[IDL_OFFSET[field]], origByte, field + ": mutating decoded field must not mutate Buffer");
    // Fresh decode from the untouched Buffer still passes.
    const fresh = decodeLaunchLabPlatformConfig(account(slice));
    assert.equal(checkPlatformProfile(fresh, BARK).venue, "available");

    // Direction B: mutate Buffer -> fresh reading stays available and its decoded byte stays origByte.
    slice[IDL_OFFSET[field]] = mutatedByte;
    assert.equal(fresh.state, "observed");
    if (fresh.state === "observed") {
      assert.equal(fresh.config[field][0], origByte, field + ": mutating Buffer must not mutate decoded field");
    }
    assert.equal(checkPlatformProfile(fresh, BARK).venue, "available");
    assert.equal(checkPlatformProfile(decodeLaunchLabPlatformConfig(account(slice)), BARK).venue, "unavailable");
  }
});
