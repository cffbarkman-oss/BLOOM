import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { encodeBase58, findProgramAddress, PublicKey, SYSTEM_PROGRAM } from "@bark/solana";
import { buildLaunchLabCreatePlatformConfig as build } from "../src/launchlab-platform-ix.js";
import type { LaunchLabPlatformInstruction, LaunchLabPlatformIxRequest } from "../src/launchlab-platform-ix.js";
import { checkPlatformProfile, decodeLaunchLabPlatformConfig } from "../src/launchlab-platform-profile.js";
import { LAUNCHLAB_DEVNET_PROGRAM_ID as DEVNET } from "../src/launchlab-trade-ix.js";
import { RAYDIUM_LAUNCHLAB_PROGRAM_ID as MAINNET } from "../src/raydium-launchlab.js";

// RECORDED devnet create_platform_config, finalized slot 525358998, 3Wd9Y6Ss...6n53gyMk.
// Public devnet getTransaction, instruction data decoded from base58 on 2027-01-02.
// Only the instruction data and PDA are reference values here.
// This third-party platform used a different transfer-fee authority.
const RECORDED = Buffer.from([
  "b05ac4affd71dc14",
  "0000000000000000", "0000000000000000", "40420f0000000000", "0000000000000000",
  "03000000", "706f64",
  "12000000", "68747470733a2f2f757365706f642e66756e",
  "20000000", "68747470733a2f2f757365706f642e66", "756e2f6272616e642f706f642e706e67",
  "0000000000000000", "0000000000000000",
].join(""), "hex");
const RECORDED_ADMIN = "AqfSuLH5XNow6sbqW2Tf329tpSE3Eb3is2pTUo7WHe9";
const RECORDED_PDA = "2F2r4o19QBhho2CDrQQkPPDra2SNLykmEvz8cAQgALfr";
const CPMM_CONFIG_0 = "5MxLgy9oPdTC3YgkiePHqr3EoCRD9uLVYRQS2ANAs7wy";
const DEFAULT = SYSTEM_PROGRAM.toBase58();

// SYNTHETIC wallet and metadata for all other cases.
const wallet = (byte: number) => encodeBase58(new Uint8Array(32).fill(byte));
const REQUEST: LaunchLabPlatformIxRequest = Object.freeze({
  programId: DEVNET, platformAdmin: wallet(1), name: "Bark", web: "site", img: "image",
});

function platformAddress(admin: string): string {
  const seeds = ["platform_config", new PublicKey(admin).toBytes()];
  return findProgramAddress(seeds, new PublicKey(DEVNET)).address.toBase58();
}

test("instruction data matches all 121 recorded devnet bytes", () => {
  const ix = build({
    programId: DEVNET, platformAdmin: RECORDED_ADMIN, name: "pod",
    web: RECORDED.toString("utf8", 51, 69), img: RECORDED.toString("utf8", 73, 105),
  });
  assert.equal(RECORDED.length, 121);
  assert.deepEqual(Buffer.from(ix.data), RECORDED);
  assert.equal(ix.accounts[3].pubkey, RECORDED_PDA);
  assert.equal(ix.accounts[6].pubkey, DEFAULT);
});

test("the unsigned instruction requires only its PDA's admin", () => {
  for (const admin of [wallet(1), wallet(3), RECORDED_ADMIN]) {
    const ix = build({ ...REQUEST, platformAdmin: admin });
    assert.deepEqual(Reflect.ownKeys(ix).sort(), ["accounts", "data", "programId"]);
    assert.equal(ix.programId, DEVNET);
    const readOnly = (pubkey: string) => ({ pubkey, isSigner: false, isWritable: false });
    assert.deepEqual(ix.accounts, [
      { pubkey: admin, isSigner: true, isWritable: true },
      readOnly(admin), readOnly(admin),
      { pubkey: platformAddress(admin), isSigner: false, isWritable: true },
      readOnly(CPMM_CONFIG_0), readOnly(DEFAULT), readOnly(DEFAULT), readOnly(admin),
    ]);
  }
});

// Independent Borsh reader. Project the actual arguments and metas into
// a SYNTHETIC 944-byte account for the existing profile decoder.
function checkBuilt(ix: LaunchLabPlatformInstruction, request: LaunchLabPlatformIxRequest): void {
  const bytes = Buffer.from(ix.data);
  const discriminator = (label: string) => createHash("sha256").update(label).digest().subarray(0, 8);
  assert.deepEqual(bytes.subarray(0, 8), discriminator("global:create_platform_config"));
  const account = Buffer.alloc(944);
  account.set(discriminator("account:PlatformConfig"));
  for (const [index, offset] of [[1, 16], [2, 48], [4, 688], [6, 728], [7, 760]]) {
    account.set(new PublicKey(ix.accounts[index].pubkey).toBytes(), offset);
  }
  // Migration shares and platform fee occupy four consecutive u64s.
  account.set(bytes.subarray(8, 40), 80);
  let at = 40;
  for (const [offset, text] of [[112, request.name], [176, request.web], [432, request.img]] as const) {
    const size = bytes.readUInt32LE(at);
    at += 4;
    const raw = bytes.subarray(at, at + size);
    assert.deepEqual(raw, Buffer.from(text, "utf8"));
    account.set(raw, offset);
    at += size;
  }
  assert.equal(bytes.length, at + 16);
  account.writeBigUInt64LE(bytes.readBigUInt64LE(at), 720);
  account.writeBigUInt64LE(bytes.readBigUInt64LE(at + 8), 792);
  const reading = decodeLaunchLabPlatformConfig({
    address: ix.accounts[3].pubkey, owner: ix.programId, slot: 1, data: account,
  });
  const { platformAdmin, name, web, img } = request;
  const result = checkPlatformProfile(reading, {
    platformAdmin, platformFeeWallet: platformAdmin, platformNftWallet: platformAdmin,
    platformVestingWallet: platformAdmin, cpswapConfig: CPMM_CONFIG_0, name, web, img,
  });
  assert.deepEqual(result.refusals, []);
  assert.equal(result.venue, "available");
  assert.deepEqual(result.fields.map(row => row.verdict), Array(19).fill("match"));
  assert.deepEqual(result.barkFeeAccounts, [platformAdmin]);
}

test("all built fields pass checkPlatformProfile including full and empty text", () => {
  for (const request of [
    REQUEST,
    { ...REQUEST, name: "", web: "", img: "" },
    { ...REQUEST, name: " ".repeat(63) + "~", web: "w".repeat(256), img: "i".repeat(256) },
  ]) checkBuilt(build(request), request);
});

function refused(value: unknown, code: string): void {
  assert.throws(() => build(value as LaunchLabPlatformIxRequest), { name: "LaunchLabPlatformIxError", code });
}

test("refuses caller fees, shares, authorities and account overrides", () => {
  for (const field of [
    "feeRate", "fee_rate", "creatorFeeRate", "creator_fee_rate", "platformCpCreator", "platform_cp_creator",
    "platformScale", "creatorScale", "burnScale", "migrateNftInfo", "platformVestingScale", "transferFeeExtensionAuth",
    "platformFeeWallet", "platformNftWallet", "platformVestingWallet", "platformConfig", "cpswapConfig", "signature",
  ]) {
    for (const value of [0n, 1n, REQUEST.platformAdmin, undefined]) {
      refused({ ...REQUEST, [field]: value }, "invalid-request");
    }
  }
  refused(Object.defineProperty({ ...REQUEST }, "feeRate", { value: 1n }), "invalid-request");
  refused({ ...REQUEST, [Symbol("creatorFeeRate")]: 1n }, "invalid-request");
  refused(Object.assign(Object.create({ platformCpCreator: wallet(3) }), REQUEST), "invalid-request");
});

test("rejects mainnet and unknown programs", () => {
  for (const programId of [MAINNET, DEFAULT, wallet(3), "", DEVNET + " ", new String(DEVNET), null]) {
    refused({ ...REQUEST, programId }, "wrong-program");
  }
});

test("rejects oversized or nonprintable text without coercion or truncation", () => {
  for (const [field, size] of [["name", 64], ["web", 256], ["img", 256]] as const) {
    for (const value of ["A".repeat(size + 1), "é".repeat(size), "é", "a\0", "\n", "\x7f", "\ud800", null, 0,
      { length: 1, toString: () => "x" }]) {
      refused({ ...REQUEST, [field]: value }, "invalid-text");
    }
  }
});

test("requires a nondefault wallet address as admin", () => {
  for (const platformAdmin of [DEFAULT, DEVNET, MAINNET, RECORDED_PDA, "", "0".repeat(44), "1".repeat(33),
    wallet(1) + " ", new PublicKey(wallet(1)), null]) {
    refused({ ...REQUEST, platformAdmin }, "invalid-admin");
  }
});

test("rejects missing fields, accessors and proxies without invoking caller code", () => {
  const unexpected = () => { throw new Error("caller code ran"); };
  for (const field of Object.keys(REQUEST)) {
    const missing: Record<string, unknown> = { ...REQUEST };
    delete missing[field];
    refused(missing, "invalid-request");
    refused(Object.defineProperty({ ...REQUEST }, field, { get: unexpected }), "invalid-request");
  }
  refused(new Proxy(REQUEST, { get: unexpected, getPrototypeOf: unexpected, ownKeys: unexpected }), "invalid-request");
  for (const value of [null, undefined, [], 1, { ...REQUEST, [Symbol.iterator]: unexpected }]) {
    refused(value, "invalid-request");
  }
  assert.deepEqual(build(Object.assign(Object.create(null), REQUEST)), build(REQUEST));
});

test("account roles stay frozen and each build owns its bytes", () => {
  const input = { ...REQUEST };
  const first = build(input);
  const second = build(input);
  input.platformAdmin = wallet(3);
  input.name = "Changed";
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first.accounts) && first.accounts.every(Object.isFrozen));
  first.data.fill(255);
  checkBuilt(second, REQUEST);
  assert.deepEqual(build(REQUEST), second);
});
