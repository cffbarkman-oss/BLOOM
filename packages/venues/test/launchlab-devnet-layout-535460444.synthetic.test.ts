import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { encodeBase58, findMetadataAddress, findProgramAddress, PublicKey } from "@bark/solana";
import type { RpcAccountInfo } from "@bark/solana";
import { launchLabFeeVaultAddresses, readLaunchLabClaimBalance } from "../src/launchlab-claim-read.js";
import type { LaunchLabClaimReadRequest, LaunchLabFeeVaultKind } from "../src/launchlab-claim-read.js";
import { LaunchLabGraduationError, observeLaunchLabGraduation, RAYDIUM_DEVNET_PROGRAM_IDS } from "../src/launchlab-graduation-observe.js";
import type { LaunchLabGraduationReads } from "../src/launchlab-graduation-observe.js";
import {
  buildLaunchLabInitializeV2,
  LAUNCHLAB_BASE_MINT_DECIMALS,
  LAUNCHLAB_LAUNCH_ACCOUNT_ROLES,
  LaunchLabLaunchIxError,
} from "../src/launchlab-launch-ix.js";
import type { LaunchLabLaunchIxErrorCode, LaunchLabLaunchIxRequest } from "../src/launchlab-launch-ix.js";
import { decodeLaunchLabPlatformConfig } from "../src/launchlab-platform-profile.js";
import {
  buildLaunchLabBuyExactIn,
  buildLaunchLabSellExactIn,
  LAUNCHLAB_DEVNET_PROGRAM_ID,
  LAUNCHLAB_REVIEWED_DEPLOYMENT,
  LAUNCHLAB_TRADE_ACCOUNT_ROLES,
  LaunchLabTradeIxError,
} from "../src/launchlab-trade-ix.js";
import type { LaunchLabTradeIxErrorCode, LaunchLabTradeIxRequest } from "../src/launchlab-trade-ix.js";
import { decodeRaydiumLaunchPool, LaunchLabDecodeError } from "../src/raydium-launchlab.js";
import { decodeLaunchLabMigration } from "../src/raydium-migration-events.js";
import { decodeLaunchLabGlobalConfigFees, decodeLaunchLabPlatformConfigFees, VenueFeeConfigError } from "../src/venue-fee-configs.js";

// Two kinds of input, none fetched here:
// - RECORDED: launchlab-devnet-layout-535460444.json. Its layout is a cut of the official 2026-12-21-2 IDL. Its
//   instructions and accounts are finalized devnet reads from after the program deployed at slot 535460444.
// - SYNTHETIC: copies of those bytes with one part changed, and read ports in memory.
// The review and its limits are in docs/frontier/devnet-launchlab-layout-review.md.

const root = process.cwd();
const readText = (path: string): string => readFileSync(join(root, path), "utf8");

type IdlType = string | { defined: { name: string } } | { array: [IdlType, number] };
interface IdlField { name: string; type: IdlType }
interface IdlSeed { kind: "const" | "account"; value?: number[]; path?: string }
interface IdlAccount {
  name: string; writable?: boolean; signer?: boolean; address?: string;
  pda?: { seeds: IdlSeed[]; program?: { kind: string; value?: number[]; path?: string } };
}
interface IdlInstruction { name: string; discriminator: number[]; accounts: IdlAccount[]; args: IdlField[] }
interface IdlTypeDef {
  name: string;
  type: { kind: "struct"; fields: IdlField[] } | { kind: "enum"; variants: { name: string; fields?: IdlField[] }[] };
}
interface RecordedInstruction {
  name: string; transaction: string; slot: number; succeeded: boolean; dataHex: string;
  accounts: { role: string; address: string; signer: boolean; writable: boolean }[];
}
interface RecordedAccount {
  id: string; address: string; absent?: true; owner: string; lamports: number; size: number; dataSha256: string; dataHex: string;
}
interface Fixture {
  recorded: boolean; synthetic: boolean; cluster: string; genesisHash: string; commitment: string; evidence: string;
  deployment: {
    programId: string; programDataAddress: string; programDataSlot: number; executableSha256: string;
    upgradeAuthority: string; readAtSlot: number;
  };
  source: { commit: string; path: string; release: string; sha256: string; licence: string; notice: string };
  idlSha256: Record<string, string>;
  devnetPrograms: { cpswap_program: string; lock_program: string };
  observed: { fromSlot: number; succeeded: Record<string, number> };
  layout: { address: string; instructions: IdlInstruction[]; accounts: { name: string; discriminator: number[] }[]; types: IdlTypeDef[] };
  /** Accounts after the IDL's named ones. Order from the official docs, flags from every recorded success. */
  remainingAccounts: Record<string, { role: string; signer: boolean; writable: boolean }[]>;
  recordedInstructions: RecordedInstruction[];
  accountRead: { slot: number };
  recordedAccounts: RecordedAccount[];
}

const FIXTURE_PATH = "packages/venues/test/fixtures/launchlab-devnet-layout-535460444.json";
const fixture = JSON.parse(readText(FIXTURE_PATH)) as Fixture;
const WSOL = "So11111111111111111111111111111111111111112";
const SPL_TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const PROGRAM = new PublicKey(LAUNCHLAB_DEVNET_PROGRAM_ID);
const LIFECYCLE = ["initialize_v2", "buy_exact_in", "sell_exact_in", "migrate_to_cpswap", "claim_creator_fee",
  "claim_platform_fee_from_vault"] as const;

function only<T>(rows: readonly T[], what: string): T {
  assert.equal(rows.length, 1, "exactly one " + what);
  return rows[0];
}
const layoutOf = (name: string): IdlInstruction => only(fixture.layout.instructions.filter(row => row.name === name), name);
const recordedOf = (name: string): RecordedInstruction => only(fixture.recordedInstructions.filter(row => row.name === name), name);
const typeDef = (name: string): IdlTypeDef => only(fixture.layout.types.filter(row => row.name === name), "type " + name);
const accountOf = (id: string): RecordedAccount => only(fixture.recordedAccounts.filter(row => row.id === id), id);
const bytesOf = (row: { dataHex: string }): Uint8Array => Uint8Array.from(Buffer.from(row.dataHex, "hex"));
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");
const sha256 = (bytes: Uint8Array | string): string => createHash("sha256").update(bytes).digest("hex");
const synthetic = (fill: number): string => new PublicKey(new Uint8Array(32).fill(fill)).toBase58();
const roleIn = (row: RecordedInstruction, role: string): string => only(row.accounts.filter(item => item.role === role), role).address;

function withBytes(bytes: Uint8Array, offset: number, patch: Uint8Array | readonly number[]): Uint8Array {
  const out = Uint8Array.from(bytes);
  out.set(patch, offset);
  return out;
}

/** Borsh, both ways, driven only by the fixture's types. It shares no code with the modules under test. */
class Reader {
  at = 0;
  constructor(private readonly bytes: Uint8Array) {}
  take(length: number): Uint8Array {
    if (this.at + length > this.bytes.length) throw new RangeError("read past the end");
    this.at += length;
    return this.bytes.subarray(this.at - length, this.at);
  }
  read(type: IdlType): unknown {
    if (type === "u8") return this.take(1)[0];
    if (type === "u16") return Buffer.from(this.take(2)).readUInt16LE(0);
    if (type === "u64") return Buffer.from(this.take(8)).readBigUInt64LE(0);
    if (type === "pubkey") return encodeBase58(this.take(32));
    if (type === "string") {
      const length = Buffer.from(this.take(4)).readUInt32LE(0);
      return new TextDecoder("utf-8", { fatal: true }).decode(this.take(length));
    }
    if (typeof type === "object" && "array" in type) return Array.from({ length: type.array[1] }, () => this.read(type.array[0]));
    if (typeof type === "object") {
      const def = typeDef(type.defined.name).type;
      if (def.kind === "struct") return this.fields(def.fields);
      const tag = this.take(1)[0];
      if (tag >= def.variants.length) throw new RangeError("unknown enum variant");
      return { variant: def.variants[tag].name, ...this.fields(def.variants[tag].fields ?? []) };
    }
    throw new Error("unexpected type " + type);
  }
  fields(rows: readonly IdlField[]): Record<string, unknown> {
    return Object.fromEntries(rows.map(row => [row.name, this.read(row.type)]));
  }
}

function encode(type: IdlType, value: unknown): Buffer {
  if (type === "u8") return Buffer.from([value as number]);
  if (type === "u16" || type === "u64") {
    const out = Buffer.alloc(type === "u16" ? 2 : 8);
    if (type === "u16") out.writeUInt16LE(value as number);
    else out.writeBigUInt64LE(value as bigint);
    return out;
  }
  if (type === "pubkey") return Buffer.from(new PublicKey(value as string).toBytes());
  if (type === "string") {
    const text = Buffer.from(value as string, "utf8");
    const length = Buffer.alloc(4);
    length.writeUInt32LE(text.length);
    return Buffer.concat([length, text]);
  }
  if (typeof type === "object" && "array" in type) return Buffer.concat((value as unknown[]).map(item => encode(type.array[0], item)));
  if (typeof type === "object") {
    const def = typeDef(type.defined.name).type;
    const row = value as Record<string, unknown>;
    if (def.kind === "struct") return encodeFields(def.fields, row);
    const tag = def.variants.findIndex(variant => variant.name === row.variant);
    assert.ok(tag >= 0, "known enum variant");
    return Buffer.concat([Buffer.from([tag]), encodeFields(def.variants[tag].fields ?? [], row)]);
  }
  throw new Error("unexpected type " + type);
}
const encodeFields = (rows: readonly IdlField[], value: Record<string, unknown>): Buffer =>
  Buffer.concat(rows.map(row => encode(row.type, value[row.name])));

/** Decodes a whole value: the discriminator must match and every byte must be used. */
function decodeExactly(discriminator: readonly number[], rows: readonly IdlField[], bytes: Uint8Array): Record<string, unknown> {
  const reader = new Reader(bytes);
  if (hex(reader.take(8)) !== hex(Uint8Array.from(discriminator))) throw new RangeError("another discriminator");
  const value = reader.fields(rows);
  if (reader.at !== bytes.length) throw new RangeError("bytes left over");
  return value;
}

function structFields(name: string): IdlField[] {
  const def = typeDef(name).type;
  return def.kind === "struct" ? def.fields : assert.fail(name + " is not a struct");
}
const accountDiscriminator = (name: string): number[] => only(fixture.layout.accounts.filter(row => row.name === name), name).discriminator;
const decodeAccount = (name: string, bytes: Uint8Array): Record<string, unknown> =>
  decodeExactly(accountDiscriminator(name), structFields(name), bytes);

/** The layout's own seeds, with recorded addresses. The IDL names mainnet CPMM and LP-Lock; devnet has its own ids. */
const MAINNET_CPMM = only(layoutOf("migrate_to_cpswap").accounts.filter(row => row.name === "cpswap_program"), "cpswap_program").address;
const MAINNET_LOCK = only(layoutOf("migrate_to_cpswap").accounts.filter(row => row.name === "lock_program"), "lock_program").address;
const onDevnet = (address: string): string => address === MAINNET_CPMM ? fixture.devnetPrograms.cpswap_program
  : address === MAINNET_LOCK ? fixture.devnetPrograms.lock_program : address;

function derived(account: IdlAccount, address: (role: string) => string): string {
  const pda = account.pda ?? assert.fail(account.name + " has no seeds");
  const program = pda.program === undefined ? LAUNCHLAB_DEVNET_PROGRAM_ID
    : pda.program.value === undefined ? address(pda.program.path ?? "") : onDevnet(encodeBase58(Uint8Array.from(pda.program.value)));
  const seeds = pda.seeds.map(seed => seed.kind === "const" ? Uint8Array.from(seed.value ?? []) : new PublicKey(address(seed.path ?? "")).toBytes());
  return findProgramAddress(seeds, new PublicKey(program)).address.toBase58();
}

const launch = recordedOf("initialize_v2");
const buy = recordedOf("buy_exact_in");
const sell = recordedOf("sell_exact_in");
const migration = recordedOf("migrate_to_cpswap");
const tradePool = accountOf("trade_pool");
const indexZero = accountOf("global_config_index_0");
const indexOne = accountOf("global_config_index_1");
const zeroPlatform = accountOf("platform_config_zero_fee");

const launchArgs = decodeExactly(layoutOf("initialize_v2").discriminator, layoutOf("initialize_v2").args, bytesOf(launch)) as {
  base_mint_param: { decimals: number; name: string; symbol: string; uri: string };
  curve_param: { variant: string; data: { supply: bigint; total_base_sell: bigint; total_quote_fund_raising: bigint; migrate_type: number } };
  vesting_param: Record<string, bigint>; amm_fee_on: { variant: string };
};

function launchRequest(overrides: Partial<LaunchLabLaunchIxRequest> = {}): LaunchLabLaunchIxRequest {
  const { name, symbol, uri } = launchArgs.base_mint_param;
  const curve = launchArgs.curve_param.data;
  return {
    programId: LAUNCHLAB_DEVNET_PROGRAM_ID,
    creator: roleIn(launch, "creator"),
    mint: roleIn(launch, "base_mint"),
    globalConfig: indexZero.address,
    globalConfigData: bytesOf(indexZero),
    platformConfig: zeroPlatform.address,
    platformConfigData: bytesOf(zeroPlatform),
    token: { name, symbol, uri },
    curve: { supply: curve.supply, totalBaseSell: curve.total_base_sell, totalQuoteFundRaising: curve.total_quote_fund_raising },
    plan: { platformConfig: zeroPlatform.address, platformFeeRate: 0n, creatorFeeRate: 0n },
    ...overrides,
  };
}

function tradeRequest(row: RecordedInstruction, overrides: Partial<LaunchLabTradeIxRequest> = {}): LaunchLabTradeIxRequest {
  const args = decodeExactly(layoutOf(row.name).discriminator, layoutOf(row.name).args, bytesOf(row)) as Record<string, bigint>;
  return {
    programId: LAUNCHLAB_DEVNET_PROGRAM_ID,
    payer: roleIn(row, "payer"),
    pool: tradePool.address,
    poolData: bytesOf(tradePool),
    userBaseToken: roleIn(row, "user_base_token"),
    userQuoteToken: roleIn(row, "user_quote_token"),
    amountIn: args.amount_in,
    minimumAmountOut: args.minimum_amount_out,
    shareFeeRate: args.share_fee_rate,
    ...overrides,
  };
}

function refusedLaunch(code: LaunchLabLaunchIxErrorCode, overrides: Partial<LaunchLabLaunchIxRequest>): void {
  assert.throws(() => buildLaunchLabInitializeV2(launchRequest(overrides)),
    (error: unknown) => error instanceof LaunchLabLaunchIxError && error.code === code, code);
}
function refusedTrade(code: LaunchLabTradeIxErrorCode, overrides: Partial<LaunchLabTradeIxRequest>): void {
  for (const [build, row] of [[buildLaunchLabBuyExactIn, buy], [buildLaunchLabSellExactIn, sell]] as const) {
    assert.throws(() => build(tradeRequest(row, overrides)),
      (error: unknown) => error instanceof LaunchLabTradeIxError && error.code === code, code);
  }
}

describe("reviewed devnet LaunchLab layout", () => {
  test("fixture and exported record name one deployment and one IDL", () => {
    assert.deepEqual([fixture.recorded, fixture.synthetic, fixture.cluster, fixture.commitment], [true, false, "devnet", "finalized"]);
    assert.equal(fixture.genesisHash, "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG");
    assert.deepEqual(LAUNCHLAB_REVIEWED_DEPLOYMENT, {
      programId: fixture.deployment.programId,
      programDataAddress: fixture.deployment.programDataAddress,
      programDataSlot: fixture.deployment.programDataSlot,
      executableSha256: fixture.deployment.executableSha256,
      idlRelease: fixture.source.release,
      idlSha256: fixture.source.sha256,
      idlDocsCommit: fixture.source.commit,
    });
    assert.ok(Object.isFrozen(LAUNCHLAB_REVIEWED_DEPLOYMENT));
    assert.equal(fixture.deployment.programDataSlot, 535_460_444);
    assert.equal(fixture.deployment.executableSha256, "254eca2ed3932f828810c6782f4ce78c24863da7ca26a125b305cf08725d0924");
    assert.equal(fixture.idlSha256[fixture.source.release], fixture.source.sha256);
    assert.deepEqual([fixture.source.licence, fixture.source.notice], ["MIT", "packages/venues/idl/LICENSE.raydium-docs-v1"]);
    // Every recorded instruction and account read is later than the deployment.
    for (const row of fixture.recordedInstructions) assert.ok(row.slot > fixture.deployment.programDataSlot, row.name);
    assert.ok(fixture.accountRead.slot > fixture.deployment.programDataSlot);
    assert.ok(fixture.observed.fromSlot > fixture.deployment.programDataSlot);
    for (const row of fixture.recordedAccounts.filter(item => item.absent === undefined)) {
      assert.equal(sha256(bytesOf(row)), row.dataSha256, row.id);
      assert.equal(bytesOf(row).length, row.size, row.id);
    }
  });

  test("discriminators are Anchor's and account sizes follow the types", () => {
    assert.deepEqual(fixture.layout.instructions.map(row => row.name), [...LIFECYCLE]);
    for (const row of fixture.layout.instructions) {
      assert.equal(hex(Uint8Array.from(row.discriminator)), sha256("global:" + row.name).slice(0, 16), row.name);
    }
    for (const row of fixture.layout.accounts) {
      assert.equal(hex(Uint8Array.from(row.discriminator)), sha256("account:" + row.name).slice(0, 16), row.name);
    }
    for (const [name, id, size] of [["PoolState", "trade_pool", 429], ["GlobalConfig", "global_config_index_0", 371],
      ["PlatformConfig", "platform_config_zero_fee", 944]] as const) {
      const bytes = bytesOf(accountOf(id));
      assert.equal(bytes.length, size, name);
      const value = decodeAccount(name, bytes);
      assert.equal(hex(Buffer.concat([Buffer.from(accountDiscriminator(name)), encodeFields(structFields(name), value)])), hex(bytes), name);
    }
    assert.equal(fixture.layout.instructions.some(row => row.name === "migrate_fee_vault"), false);
    assert.equal(readText(FIXTURE_PATH).includes('"docs"'), false, "no documentation prose is kept");
  });

  test("the pinned 2026-09-09 excerpts are unchanged in the deployed release", () => {
    const launchExcerpt = JSON.parse(readText("packages/venues/idl/raydium-launchlab-initialize.json")) as Fixture["layout"];
    assert.equal(launchExcerpt.address, fixture.layout.address);
    assert.deepEqual(only(launchExcerpt.instructions, "excerpt instruction"), layoutOf("initialize_v2"));
    assert.equal(launchExcerpt.types.length, 9);
    for (const row of launchExcerpt.types) assert.deepEqual(row, typeDef(row.name), row.name);
    for (const row of launchExcerpt.accounts) assert.deepEqual(row.discriminator, accountDiscriminator(row.name), row.name);

    // The migration excerpt keeps names and fixed addresses only.
    const migrationExcerpt = JSON.parse(readText("packages/venues/idl/raydium-launchlab-migration.json")) as Fixture["layout"];
    const reviewed = layoutOf("migrate_to_cpswap");
    const kept = only(migrationExcerpt.instructions, "excerpt instruction");
    assert.deepEqual([kept.name, kept.discriminator, kept.args], [reviewed.name, reviewed.discriminator, reviewed.args]);
    assert.deepEqual(kept.accounts, reviewed.accounts.map(row => row.address === undefined ? { name: row.name } : { name: row.name, address: row.address }));

    // NOTICE records the review next to both excerpts and leaves their source unchanged.
    const notice = JSON.parse(readText("packages/venues/idl/NOTICE")) as { artifacts: {
      path: string; version: string; deploymentReview?: Record<string, unknown> }[] };
    for (const path of ["raydium-launchlab-initialize.json", "raydium-launchlab-migration.json"]) {
      const row = only(notice.artifacts.filter(item => item.path === path), path);
      assert.equal(row.version, "2026-09-09");
      assert.deepEqual([row.deploymentReview?.programDataSlot, row.deploymentReview?.executableSha256, row.deploymentReview?.idlRelease,
        row.deploymentReview?.idlSha256], [fixture.deployment.programDataSlot, fixture.deployment.executableSha256,
        fixture.source.release, fixture.source.sha256], path);
    }
  });
});

describe("lifecycle instructions", () => {
  test("recorded instructions decode and encode back to the same bytes", () => {
    for (const name of LIFECYCLE) {
      const { discriminator, args } = layoutOf(name);
      const row = recordedOf(name);
      const bytes = bytesOf(row);
      const value = decodeExactly(discriminator, args, bytes);
      assert.equal(hex(Buffer.concat([Buffer.from(discriminator), encodeFields(args, value)])), row.dataHex, name);
      assert.equal(row.succeeded, true, name);
      // One byte short, one byte long, and another instruction's discriminator.
      assert.throws(() => decodeExactly(discriminator, args, bytes.subarray(0, bytes.length - 1)), RangeError, name);
      assert.throws(() => decodeExactly(discriminator, args, Buffer.concat([bytes, Buffer.alloc(1)])), RangeError, name);
      assert.throws(() => decodeExactly(discriminator, args, withBytes(bytes, 0, [bytes[0] ^ 1])), RangeError, name);
    }
    assert.deepEqual([launchArgs.curve_param.variant, launchArgs.curve_param.data.migrate_type, launchArgs.amm_fee_on.variant],
      ["Constant", 1, "QuoteToken"]);
    assert.equal(launchArgs.base_mint_param.decimals, LAUNCHLAB_BASE_MINT_DECIMALS);
  });

  test("recorded accounts hold the layout's order, signers, writable flags, fixed ids and seeds", () => {
    const counts: Record<string, number> = { initialize_v2: 18, buy_exact_in: 18, sell_exact_in: 18, migrate_to_cpswap: 38,
      claim_creator_fee: 8, claim_platform_fee_from_vault: 9 };
    for (const name of LIFECYCLE) {
      const { accounts } = layoutOf(name);
      const row = recordedOf(name);
      assert.equal(row.accounts.length, counts[name], name);
      for (const [index, account] of accounts.entries()) {
        const seen = row.accounts[index];
        const where = name + "." + account.name;
        assert.equal(seen.role, account.name, where);
        // A message merges flags over all its instructions, so it may grant more than one instruction needs.
        if (account.signer === true) assert.equal(seen.signer, true, where + " signs");
        if (account.writable === true) assert.equal(seen.writable, true, where + " is writable");
        if (account.address !== undefined) assert.equal(seen.address, onDevnet(account.address), where);
        if (account.pda !== undefined) assert.equal(seen.address, derived(account, role => roleIn(row, role)), where);
      }
      const remaining = Object.hasOwn(fixture.remainingAccounts, name) ? fixture.remainingAccounts[name] : [];
      assert.deepEqual(row.accounts.slice(accounts.length).map(seen => seen.role), remaining.map(item => item.role), name);
      const required = [...accounts, ...remaining].map(item => item.signer === true);
      assert.deepEqual(row.accounts.map(seen => seen.signer), required, name + " has exactly the reviewed signers");
      for (const [index, item] of remaining.entries()) assert.ok(row.accounts[accounts.length + index].writable || !item.writable, item.role);
    }
    assert.deepEqual(LIFECYCLE.map(name => recordedOf(name).accounts.filter(seen => seen.signer).map(seen => seen.role)),
      [["payer", "base_mint"], ["payer"], ["payer"], ["payer", "platform_nft_mint"], ["creator"], ["platform_fee_wallet"]]);
  });

  test("the migration's ten remaining accounts follow the documented seeds", () => {
    const at = (role: string): string => roleIn(migration, role);
    const cpmm = new PublicKey(at("cpswap_program"));
    const seeded = (seeds: (string | Uint8Array)[], program: PublicKey): string => findProgramAddress(seeds, program).address.toBase58();
    const bytes = (role: string): Uint8Array => new PublicKey(at(role)).toBytes();
    assert.equal(at("cpswap_permission"), seeded(["permission", bytes("authority")], cpmm));
    // CPMM sorts its two mints by their bytes.
    const [mint0, mint1] = [bytes("base_mint"), bytes("quote_mint")].sort((a, b) => Buffer.compare(a, b));
    assert.equal(at("support_mint_0"), seeded(["support_mint", mint0], cpmm));
    assert.equal(at("support_mint_1"), seeded(["support_mint", mint1], cpmm));
    assert.equal(at("launch_creator"), decodeRaydiumLaunchPool(bytesOf(accountOf("migrated_pool"))).creator);
    assert.equal(at("platform_nft_metadata"), findMetadataAddress(at("platform_nft_mint")).address.toBase58());
    const holder = seeded([bytes("platform_nft_owner"), new PublicKey(SPL_TOKEN).toBytes(), bytes("platform_nft_mint")],
      new PublicKey(at("associated_token_program")));
    assert.equal(at("platform_nft_token_account"), holder);
  });

  test("the builders reproduce the recorded launch, buy and sell", () => {
    const built = buildLaunchLabInitializeV2(launchRequest());
    assert.equal(hex(built.data), launch.dataHex);
    assert.deepEqual(LAUNCHLAB_LAUNCH_ACCOUNT_ROLES, layoutOf("initialize_v2").accounts.map(row =>
      ({ role: row.name, signer: row.signer === true, writable: row.writable === true })));
    for (const [index, seen] of launch.accounts.entries()) {
      // Bark's profile pays from the creator and names a zero-fee platform. Every other address is the recorded one.
      if (seen.role === "payer") assert.equal(built.accounts[index].pubkey, roleIn(launch, "creator"));
      else if (seen.role === "platform_config") assert.equal(built.accounts[index].pubkey, zeroPlatform.address);
      else assert.equal(built.accounts[index].pubkey, seen.address, seen.role);
    }
    assert.equal(roleIn(launch, "metadata_account"), findMetadataAddress(roleIn(launch, "base_mint")).address.toBase58());

    for (const [build, row] of [[buildLaunchLabBuyExactIn, buy], [buildLaunchLabSellExactIn, sell]] as const) {
      const ix = build(tradeRequest(row));
      assert.equal(ix.programId, fixture.deployment.programId);
      assert.equal(hex(ix.data), row.dataHex, row.name);
      assert.deepEqual(ix.accounts.map(meta => meta.pubkey), row.accounts.map(seen => seen.address), row.name);
      assert.deepEqual(LAUNCHLAB_TRADE_ACCOUNT_ROLES.slice(0, 15), layoutOf(row.name).accounts.map(account =>
        ({ role: account.name, signer: account.signer === true, writable: account.writable === true })), row.name);
      assert.deepEqual(LAUNCHLAB_TRADE_ACCOUNT_ROLES.slice(15), fixture.remainingAccounts[row.name], row.name);
      for (const [index, role] of LAUNCHLAB_TRADE_ACCOUNT_ROLES.entries()) {
        assert.deepEqual([ix.accounts[index].isSigner, ix.accounts[index].isWritable], [role.signer, role.writable], role.role);
        assert.ok(row.accounts[index].signer || !role.signer, role.role);
        assert.ok(row.accounts[index].writable || !role.writable, role.role);
      }
    }
  });

  test("claims and trades name the current fee vaults, never legacy ones", () => {
    const cases: [RecordedInstruction, LaunchLabFeeVaultKind, string, string, string][] = [
      [recordedOf("claim_creator_fee"), "creator", "creator", "creator_fee_vault", "fee_vault_authority"],
      [recordedOf("claim_platform_fee_from_vault"), "platform", "platform_config", "platform_fee_vault", "fee_vault_authority"],
    ];
    for (const [row, kind, owner, vault, authority] of cases) {
      const addresses = launchLabFeeVaultAddresses({ programId: LAUNCHLAB_DEVNET_PROGRAM_ID, kind, owner: roleIn(row, owner), quoteMint: roleIn(row, "quote_mint") });
      assert.equal(roleIn(row, vault), addresses.current, row.name);
      assert.notEqual(roleIn(row, vault), addresses.legacy, row.name);
      assert.equal(roleIn(row, authority), addresses.authority, row.name);
    }
    const pool = decodeRaydiumLaunchPool(bytesOf(tradePool));
    for (const row of [buy, sell]) {
      for (const [kind, owner] of [["creator", pool.creator], ["platform", roleIn(row, "platform_config")]] as const) {
        const addresses = launchLabFeeVaultAddresses({ programId: LAUNCHLAB_DEVNET_PROGRAM_ID, kind, owner, quoteMint: WSOL });
        assert.equal(roleIn(row, kind + "_fee_vault"), addresses.current, row.name + " " + kind);
        assert.equal(accountOf(kind + "_fee_vault").address, addresses.current);
        assert.equal(accountOf(kind + "_fee_vault_legacy").address, addresses.legacy);
      }
    }
  });

  test("the builders refuse changed, truncated or foreign inputs", () => {
    refusedLaunch("wrong-program", { programId: fixture.layout.address });
    refusedLaunch("invalid-global-config", { globalConfigData: bytesOf(indexZero).subarray(0, 370) });
    refusedLaunch("invalid-global-config", { globalConfigData: bytesOf(zeroPlatform) });
    refusedLaunch("invalid-platform-config", { platformConfigData: bytesOf(zeroPlatform).subarray(0, 943) });
    refusedLaunch("invalid-platform-config", { platformConfigData: bytesOf(tradePool) });
    // The deployed program answers InvalidInput when a name, symbol or uri is empty.
    for (const field of ["name", "symbol", "uri"] as const) {
      refusedLaunch("invalid-token-text", { token: { ...launchRequest().token, [field]: "" } });
    }
    assert.equal(buildLaunchLabInitializeV2(launchRequest({ token: { name: "a", symbol: "b", uri: "c" } })).accounts.length, 18);

    refusedTrade("wrong-program", { programId: fixture.layout.address });
    refusedTrade("invalid-pool", { poolData: bytesOf(tradePool).subarray(0, 428) });
    refusedTrade("invalid-pool", { poolData: withBytes(bytesOf(tradePool), 0, [0]) });
    refusedTrade("invalid-pool", { poolData: bytesOf(indexZero) });
    refusedTrade("pool-mismatch", { pool: accountOf("launch_pool").address });
    // PoolState offsets: base_vault 269, status 17.
    refusedTrade("vault-mismatch", { poolData: withBytes(bytesOf(tradePool), 269, new PublicKey(synthetic(4)).toBytes()) });
    refusedTrade("curve-closed", { pool: accountOf("migrated_pool").address, poolData: bytesOf(accountOf("migrated_pool")) });
  });

  test("a GlobalConfig address uses the index in big-endian order", () => {
    const stored = decodeAccount("GlobalConfig", bytesOf(indexOne));
    assert.deepEqual([stored.curve_type, stored.index, stored.quote_mint], [0, 1, WSOL]);
    const address = (index: readonly number[]): string =>
      findProgramAddress(["global_config", new PublicKey(WSOL).toBytes(), Uint8Array.of(0), Uint8Array.from(index)], PROGRAM).address.toBase58();
    assert.equal(address([0, 1]), indexOne.address);
    assert.notEqual(address([1, 0]), indexOne.address);

    const ix = buildLaunchLabInitializeV2(launchRequest({ globalConfig: indexOne.address, globalConfigData: bytesOf(indexOne) }));
    assert.equal(ix.accounts[2].pubkey, indexOne.address);
    // The little-endian address, and either config's bytes at the other's address, are refused.
    refusedLaunch("global-config-mismatch", { globalConfig: address([1, 0]), globalConfigData: bytesOf(indexOne) });
    refusedLaunch("global-config-mismatch", { globalConfig: indexOne.address });
    refusedLaunch("global-config-mismatch", { globalConfigData: bytesOf(indexOne) });
    // Index 256 is stored as 0001. Its seed 0100 must not pass for index 1.
    refusedLaunch("global-config-mismatch", { globalConfig: indexOne.address, globalConfigData: withBytes(bytesOf(indexOne), 17, [0, 1]) });
  });
});

describe("account decoders", () => {
  test("pool, config and platform decoders agree with the reviewed layout", () => {
    for (const id of ["trade_pool", "launch_pool", "migrated_pool"]) {
      const row = accountOf(id);
      assert.equal(row.owner, LAUNCHLAB_DEVNET_PROGRAM_ID, id);
      const expected = decodeAccount("PoolState", bytesOf(row));
      assert.deepEqual(decodeRaydiumLaunchPool(bytesOf(row)), {
        status: expected.status, baseDecimals: expected.base_decimals, quoteDecimals: expected.quote_decimals, supply: expected.supply,
        virtualBase: expected.virtual_base, virtualQuote: expected.virtual_quote, realBase: expected.real_base, realQuote: expected.real_quote,
        totalQuoteFundRaising: expected.total_quote_fund_raising, baseMint: expected.base_mint, quoteMint: expected.quote_mint,
        baseVault: expected.base_vault, quoteVault: expected.quote_vault, creator: expected.creator,
      }, id);
    }
    // The recorded launch arguments are what the pool stores.
    const launched = decodeAccount("PoolState", bytesOf(accountOf("launch_pool")));
    const curve = launchArgs.curve_param.data;
    assert.equal(accountOf("launch_pool").address, roleIn(launch, "pool_state"));
    assert.deepEqual([launched.supply, launched.total_base_sell, launched.total_quote_fund_raising, launched.base_decimals, launched.migrate_type],
      [curve.supply, curve.total_base_sell, curve.total_quote_fund_raising, launchArgs.base_mint_param.decimals, curve.migrate_type]);
    for (const role of ["creator", "global_config", "platform_config", "base_mint", "quote_mint", "base_vault", "quote_vault"]) {
      assert.equal(launched[role], roleIn(launch, role), role);
    }

    for (const row of [indexZero, indexOne]) {
      const expected = decodeAccount("GlobalConfig", bytesOf(row));
      assert.deepEqual(decodeLaunchLabGlobalConfigFees(bytesOf(row)), {
        migrateFee: expected.migrate_fee, tradeFeeRate: expected.trade_fee_rate, maxShareFeeRate: expected.max_share_fee_rate,
      }, row.id);
    }

    const expected = decodeAccount("PlatformConfig", bytesOf(zeroPlatform));
    const fees = decodeLaunchLabPlatformConfigFees(bytesOf(zeroPlatform));
    assert.deepEqual([fees.feeRate, fees.creatorFeeRate, fees.platformScale, fees.creatorScale, fees.burnScale, fees.platformVestingScale, fees.platformCpCreator],
      [expected.fee_rate, expected.creator_fee_rate, expected.platform_scale, expected.creator_scale, expected.burn_scale,
        expected.platform_vesting_scale, expected.platform_cp_creator]);
    assert.deepEqual([fees.feeRate, fees.creatorFeeRate, fees.burnScale], [0n, 0n, 1_000_000n]);
    const reading = decodeLaunchLabPlatformConfig({ address: zeroPlatform.address, owner: zeroPlatform.owner, data: bytesOf(zeroPlatform), slot: fixture.accountRead.slot });
    assert.ok(reading.state === "observed");
    assert.deepEqual([reading.padding, reading.config.feeRate, reading.config.creatorFeeRate, reading.config.cpswapConfig, reading.config.platformFeeWallet],
      ["zero", expected.fee_rate, expected.creator_fee_rate, expected.cpswap_config, expected.platform_fee_wallet]);
  });

  test("truncated, extended, mismatched and wrong-owner accounts are refused", () => {
    const pool = bytesOf(tradePool);
    const config = bytesOf(indexZero);
    const platform = bytesOf(zeroPlatform);
    const broken = (bytes: Uint8Array, foreign: Uint8Array): Uint8Array[] => [
      bytes.subarray(0, bytes.length - 1), Buffer.concat([bytes, Buffer.alloc(1)]), new Uint8Array(0),
      withBytes(bytes, 0, [bytes[0] ^ 1]), withBytes(bytes, 0, foreign.subarray(0, 8)), foreign,
    ];
    for (const bytes of broken(pool, config)) assert.throws(() => decodeRaydiumLaunchPool(bytes), LaunchLabDecodeError);
    for (const bytes of broken(config, platform)) assert.throws(() => decodeLaunchLabGlobalConfigFees(bytes), VenueFeeConfigError);
    for (const bytes of broken(platform, pool)) assert.throws(() => decodeLaunchLabPlatformConfigFees(bytes), VenueFeeConfigError);

    const read = (owner: string, data: Uint8Array): string => {
      const reading = decodeLaunchLabPlatformConfig({ address: zeroPlatform.address, owner, data, slot: 1 });
      return reading.state === "unknown" ? reading.reason : reading.state;
    };
    assert.equal(read(LAUNCHLAB_DEVNET_PROGRAM_ID, platform), "observed");
    for (const owner of [fixture.layout.address, SPL_TOKEN, RAYDIUM_DEVNET_PROGRAM_IDS.cpmm]) assert.equal(read(owner, platform), "wrong-owner");
    assert.deepEqual(broken(platform, pool).map(bytes => read(LAUNCHLAB_DEVNET_PROGRAM_ID, bytes)),
      ["wrong-size", "wrong-size", "wrong-size", "wrong-discriminator", "wrong-discriminator", "wrong-size"]);
  });

  test("a claim read counts only the current vault as claimable", async () => {
    const infoOf = (row: RecordedAccount, overrides: Partial<RpcAccountInfo> = {}): RpcAccountInfo => ({
      data: [Buffer.from(bytesOf(row)).toString("base64"), "base64"], executable: false, lamports: row.lamports, owner: row.owner,
      rentEpoch: 2 ** 64, space: row.size, ...overrides });
    const portOf = (answers: Record<string, RpcAccountInfo>) => ({
      getAccountInfo: (address: string): Promise<RpcAccountInfo | null> => Promise.resolve(Object.hasOwn(answers, address) ? answers[address] : null) });
    const request = (kind: LaunchLabFeeVaultKind): LaunchLabClaimReadRequest => ({ programId: LAUNCHLAB_DEVNET_PROGRAM_ID, kind,
      owner: kind === "creator" ? decodeRaydiumLaunchPool(bytesOf(tradePool)).creator : roleIn(buy, "platform_config"), quoteMint: WSOL });

    for (const [kind, balance] of [["creator", 0n], ["platform", 108_589_982_814n]] as const) {
      const vault = accountOf(kind + "_fee_vault");
      const legacy = accountOf(kind + "_fee_vault_legacy");
      assert.equal(legacy.absent, true, "the legacy vault was closed");
      assert.deepEqual(await readLaunchLabClaimBalance(portOf({ [vault.address]: infoOf(vault) }), request(kind)), {
        state: "observed", amount: balance, claimable: balance,
        vaults: [{ derivation: "current", address: vault.address, state: "observed", amount: balance },
          { derivation: "legacy", address: legacy.address, state: "absent" }],
      });
      // The same bytes at the legacy address are a balance that no claim on the deployed program can move.
      const stranded = await readLaunchLabClaimBalance(portOf({ [legacy.address]: infoOf(vault) }), request(kind));
      assert.ok(stranded.state === "observed");
      assert.deepEqual([stranded.amount, stranded.claimable], [balance, 0n]);
      // A wrong owner, a cut vault and the other kind's vault give no amount.
      const other = accountOf(kind === "creator" ? "platform_fee_vault" : "creator_fee_vault");
      const short = [Buffer.from(bytesOf(vault).subarray(0, 164)).toString("base64"), "base64"] as RpcAccountInfo["data"];
      for (const [bad, reason] of [[infoOf(vault, { owner: LAUNCHLAB_DEVNET_PROGRAM_ID }), "wrong-owner"],
        [infoOf(vault, { owner: TOKEN_2022 }), "unqualified-token-program"], [infoOf(vault, { data: short, space: 164 }), "bad-data-length"],
        [infoOf(other), "wrong-authority"]] as const) {
        const result = await readLaunchLabClaimBalance(portOf({ [vault.address]: bad }), request(kind));
        assert.ok(result.state === "unknown", reason);
        assert.equal(result.reason, reason);
        assert.equal("amount" in result || "claimable" in result, false);
      }
    }
  });

  test("the recorded migration is observed, and a changed one is not", () => {
    const curve = accountOf("migrated_pool");
    const accounts = migration.accounts.map(row => row.address);
    const reads = (edit: { accounts?: string[]; data?: Uint8Array; programId?: string } = {}, owner = curve.owner): LaunchLabGraduationReads => ({
      curve: { address: curve.address, owner, slot: fixture.accountRead.slot, data: bytesOf(curve) },
      migration: {
        signature: migration.transaction, slot: migration.slot, commitment: "finalized", succeeded: true, signers: [accounts[0]],
        instructions: [{ programId: edit.programId ?? LAUNCHLAB_DEVNET_PROGRAM_ID, slot: migration.slot, signature: migration.transaction,
          data: edit.data ?? bytesOf(migration), accounts: edit.accounts ?? accounts }],
      },
    });
    const observed = observeLaunchLabGraduation(reads()).migration;
    assert.ok(observed.state === "observed");
    const role = (name: string): string => roleIn(migration, name);
    assert.deepEqual([observed.payer, observed.poolId, observed.lpMint, observed.ammConfig, observed.platformConfig, observed.globalConfig, observed.slot],
      [role("payer"), role("cpswap_pool"), role("cpswap_lp_mint"), role("cpswap_config"), role("platform_config"), role("global_config"), migration.slot]);
    // The curve account names the mints, vaults and configs that the migration passed.
    const pool = decodeAccount("PoolState", bytesOf(curve));
    assert.deepEqual([curve.address, pool.status], [role("pool_state"), 2]);
    for (const name of ["base_mint", "quote_mint", "platform_config", "global_config", "base_vault", "quote_vault"]) assert.equal(pool[name], role(name), name);
    assert.deepEqual([roleIn(migration, "cpswap_program"), roleIn(migration, "lock_program")],
      [RAYDIUM_DEVNET_PROGRAM_IDS.cpmm, RAYDIUM_DEVNET_PROGRAM_IDS.lpLock]);

    const stateOf = (edit: Parameters<typeof reads>[0]): string => {
      try {
        return observeLaunchLabGraduation(reads(edit)).migration.state;
      } catch (error) {
        assert.ok(error instanceof LaunchLabGraduationError, String(error));
        return error.code;
      }
    };
    assert.equal(stateOf({ accounts: accounts.slice(0, 27) }), "unknown", "27 accounts");
    assert.equal(stateOf({ data: withBytes(bytesOf(migration), 0, [0]) }), "unknown", "another discriminator");
    assert.equal(stateOf({ data: Buffer.concat([bytesOf(migration), Buffer.alloc(1)]) }), "unknown", "an argument tail");
    assert.equal(stateOf({ programId: RAYDIUM_DEVNET_PROGRAM_IDS.cpmm }), "unknown", "another program");
    const swapped = [...accounts];
    [swapped[4], swapped[13]] = [swapped[13], swapped[4]];
    assert.equal(stateOf({ accounts: swapped }), "unknown", "CPMM and LP-Lock in each other's place");
    assert.throws(() => observeLaunchLabGraduation(reads({}, SPL_TOKEN)), LaunchLabGraduationError);
    // The mainnet-pinned decoder does not take a devnet instruction by itself.
    assert.equal(decodeLaunchLabMigration(reads().migration?.instructions[0] ?? assert.fail("one instruction")).status, "unsupported");
  });
});

describe("draft rehearsal plan", () => {
  const PLAN_PATH = "docs/frontier/devnet-plan.launchlab.draft.json";
  const PREVIOUS_DIGEST = "b95847b50cb754acc5f84f1c6ff60204a03d3d6ff0c312f73579af83e0ab2d35";
  const PREVIOUS_PIN = { programDataSlot: 529_464_268, executableSha256: "7c2d65a95f4ba5a0f92a137a3bd6adbe4d6a658916351d2563f7320178ee1b05" };
  interface PlanProgram { id: string; owner: string; programDataSlot: number | null; executableSha256: string }
  const planText = readText(PLAN_PATH);
  const plan = JSON.parse(planText) as { programs: PlanProgram[] };
  const guide = readText("docs/frontier/devnet-plan.md");
  const digestRow = (label: string): string => {
    const row = only(guide.split("\n").filter(line => line.startsWith("| " + label + " |")), label);
    return only([...row.matchAll(/`([0-9a-f]{64})`/g)].map(match => match[1]), "digest in " + label);
  };

  test("its LaunchLab pin is the reviewed deployment, and the documented digest is of these exact bytes", () => {
    const row = only(plan.programs.filter(item => item.id === LAUNCHLAB_REVIEWED_DEPLOYMENT.programId), "LaunchLab row");
    assert.deepEqual(row, { id: fixture.deployment.programId, owner: "BPFLoaderUpgradeab1e11111111111111111111111",
      programDataSlot: fixture.deployment.programDataSlot, executableSha256: fixture.deployment.executableSha256 });
    assert.equal(digestRow("SHA-256 of its exact bytes"), sha256(readFileSync(join(root, PLAN_PATH))));
    assert.equal(digestRow("Previous draft SHA-256"), PREVIOUS_DIGEST);
  });

  test("only the LaunchLab pin differs from the previous draft", () => {
    // Put the two old values back: the bytes must then be the previous draft, so no limit, step or other pin moved.
    const swap = (text: string, from: string, to: string): string => {
      assert.equal(text.split(from).length, 2, "one place holds " + from);
      return text.replace(from, to);
    };
    const restored = swap(swap(planText, String(fixture.deployment.programDataSlot), String(PREVIOUS_PIN.programDataSlot)),
      fixture.deployment.executableSha256, PREVIOUS_PIN.executableSha256);
    assert.equal(sha256(restored), PREVIOUS_DIGEST);
  });

  test("the draft stays unapproved", () => {
    const script = readText("scripts/frontier/devnet-e2e-rehearsal.mjs");
    const approval = only(script.split("\n").filter(line => /^export const APPROVED_PLAN_SHA256\b/.test(line)), "approval line");
    assert.match(approval, /^export const APPROVED_PLAN_SHA256 = null;/);
    assert.ok(guide.includes("Status: **draft, not approved.**"));
    assert.equal(guide.includes(LAUNCHLAB_REVIEWED_DEPLOYMENT.executableSha256.slice(0, 8)), true, "the guide names the new hash");
    const review = readText(fixture.evidence);
    for (const value of [String(fixture.deployment.programDataSlot), fixture.deployment.executableSha256, fixture.source.sha256,
      sha256(readFileSync(join(root, PLAN_PATH))), PREVIOUS_DIGEST, PREVIOUS_PIN.executableSha256]) {
      assert.ok(review.includes(value), "the review records " + value);
    }
  });
});
