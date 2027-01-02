import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { findMetadataAddress, findProgramAddress, PublicKey } from "@bark/solana";
import * as launchModule from "../src/launchlab-launch-ix.js";
import {
  buildLaunchLabInitializeV2,
  checkLaunchLabLaunchSigners,
  LAUNCHLAB_BASE_MINT_DECIMALS,
  LAUNCHLAB_FULL_BURN_SCALE,
  LAUNCHLAB_GLOBAL_CONFIG_SEED,
  LAUNCHLAB_LAUNCH_ACCOUNT_ROLES,
  LAUNCHLAB_LAUNCH_IDL_RELEASE,
  LaunchLabLaunchIxError,
} from "../src/launchlab-launch-ix.js";
import type {
  LaunchLabLaunchInstruction,
  LaunchLabLaunchIxErrorCode,
  LaunchLabLaunchIxRequest,
} from "../src/launchlab-launch-ix.js";
import { LAUNCHLAB_DEVNET_PROGRAM_ID, LAUNCHLAB_DOCS_COMMIT } from "../src/launchlab-trade-ix.js";
import { RAYDIUM_LAUNCHLAB_PROGRAM_ID } from "../src/raydium-launchlab.js";

// Three kinds of input, none fetched:
// - EXCERPT: packages/venues/idl/raydium-launchlab-initialize.json, the layout every check below decodes with.
// - RECORDED: finalized devnet GlobalConfig and PlatformConfig bytes (venue-fee-configs.devnet.json), the
//   recorded launch uQWk7SAg...vpTu5Ebf (packages/solana/test/receipt-replay.synthetic.test.ts) and the recorded
//   devnet LaunchLab pools in packages/frontier-solana.
// - SYNTHETIC: the token text and curve amounts, and config bytes mutated from the recorded ones.

const root = process.cwd();
const readText = (path: string): string => readFileSync(join(root, path), "utf8");
const readJson = (path: string): unknown => JSON.parse(readText(path));

const U64_MAX = 0xffff_ffff_ffff_ffffn;
const WSOL = "So11111111111111111111111111111111111111112";
const SPL_TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const FULL_IDL_SHA256 = "94f2405a89d172ef6cf632682076455dba927f9c103ed32178d0b237c643b3bb";
const OFFICIAL_IDL_PATH = "/blob/" + LAUNCHLAB_DOCS_COMMIT + "/public/idl/launchlab/2026-09-09/raydium_launchpad.json";

type IdlType = string | { defined: { name: string } } | { array: [IdlType, number] } | { option: IdlType };
interface IdlField { name: string; type: IdlType }
interface IdlTypeDef {
  name: string;
  type: { kind: "struct"; fields: IdlField[] } | { kind: "enum"; variants: { name: string; fields?: IdlField[] }[] };
}
interface IdlSeed { kind: "const" | "account" | "arg"; value?: number[]; path?: string }
interface IdlAccount { name: string; writable?: boolean; signer?: boolean; address?: string; pda?: { seeds: IdlSeed[] } }
interface Excerpt {
  address: string;
  metadata: { name: string; version: string; spec: string };
  release: string;
  instructions: { name: string; discriminator: number[]; accounts: IdlAccount[]; args: IdlField[] }[];
  accounts: { name: string; discriminator: number[] }[];
  types: IdlTypeDef[];
}

const EXCERPT_PATH = "packages/venues/idl/raydium-launchlab-initialize.json";
const excerpt = readJson(EXCERPT_PATH) as Excerpt;
const initializeV2 = excerpt.instructions[0];
const typeDef = (name: string): IdlTypeDef => {
  const found = excerpt.types.filter(row => row.name === name);
  assert.equal(found.length, 1, "one excerpt type " + name);
  return found[0];
};

/** Fixed byte size of a field type, for the two config account layouts. */
function sizeOf(type: IdlType): number {
  if (type === "u8") return 1;
  if (type === "u16") return 2;
  if (type === "u64") return 8;
  if (type === "pubkey") return 32;
  if (typeof type === "object" && "array" in type) return sizeOf(type.array[0]) * type.array[1];
  throw new Error("no fixed size for " + JSON.stringify(type));
}

/** Absolute offset of a config account field, from the excerpt layout, discriminator included. */
function offsetOf(account: "GlobalConfig" | "PlatformConfig", field: string): number {
  const def = typeDef(account).type;
  assert.equal(def.kind, "struct");
  let at = 8;
  for (const row of def.kind === "struct" ? def.fields : []) {
    if (row.name === field) return at;
    at += sizeOf(row.type);
  }
  throw new Error(account + " has no field " + field);
}

function accountSize(account: "GlobalConfig" | "PlatformConfig"): number {
  const def = typeDef(account).type;
  return 8 + (def.kind === "struct" ? def.fields.reduce((sum, row) => sum + sizeOf(row.type), 0) : 0);
}

/** An independent Borsh reader driven only by the excerpt's types. */
class Reader {
  at = 0;
  constructor(private readonly bytes: Uint8Array) {}
  take(length: number): Uint8Array {
    assert.ok(this.at + length <= this.bytes.length, "read past the end");
    const out = this.bytes.subarray(this.at, this.at + length);
    this.at += length;
    return out;
  }
  read(type: IdlType): unknown {
    if (type === "u8") return this.take(1)[0];
    if (type === "u64") return Buffer.from(this.take(8)).readBigUInt64LE(0);
    if (type === "string") {
      const length = Buffer.from(this.take(4)).readUInt32LE(0);
      return new TextDecoder("utf-8", { fatal: true }).decode(this.take(length));
    }
    if (typeof type === "object" && "defined" in type) {
      const def = typeDef(type.defined.name).type;
      if (def.kind === "struct") return Object.fromEntries(def.fields.map(field => [field.name, this.read(field.type)]));
      const tag = this.take(1)[0];
      assert.ok(tag < def.variants.length, "known enum variant");
      const variant = def.variants[tag];
      return { variant: variant.name, ...Object.fromEntries((variant.fields ?? []).map(field => [field.name, this.read(field.type)])) };
    }
    throw new Error("unexpected argument type " + JSON.stringify(type));
  }
}

function decodeArguments(data: Uint8Array): Record<string, unknown> {
  const reader = new Reader(data);
  assert.deepEqual([...reader.take(8)], initializeV2.discriminator);
  const args = Object.fromEntries(initializeV2.args.map(arg => [arg.name, reader.read(arg.type)]));
  assert.equal(reader.at, data.length, "the excerpt's arguments consume every byte");
  return args;
}

// Recorded devnet config accounts, read once by queue item venue-fee-live-read.
interface FeeFixtureAccount { id: string; kind: string; address: string; programId: string; dataHex: string }
const feeFixture = readJson("packages/venues/test/fixtures/venue-fee-configs.devnet.json") as {
  recorded: boolean; synthetic: boolean; cluster: string; accounts: FeeFixtureAccount[];
};
function fixtureAccount(id: string): FeeFixtureAccount {
  const found = feeFixture.accounts.filter(row => row.id === id);
  assert.equal(found.length, 1, id);
  return found[0];
}
const GLOBAL = fixtureAccount("launchlab-global-config-wsol");
const ZERO_PLATFORM = fixtureAccount("launchlab-platform-config-zero");
const DEFAULT_PLATFORM = fixtureAccount("launchlab-platform-config-raydium-default");
const bytesOf = (account: FeeFixtureAccount): Uint8Array => Uint8Array.from(Buffer.from(account.dataHex, "hex"));

// The recorded devnet launch: two signers, payer then mint (message keys 0 and 1).
const RECORDED_LAUNCH = {
  short: "uQWk7SAg...vpTu5Ebf",
  slot: "534188678",
  payer: "iYgzM397Y9i26KdcEKj15YWWncD2tSZ5H2eQJBiosJz",
  mint: "CJT8zEfaWswgjubDQzQ9CiSG2iNSuyvgbzjTrEd7jkwH",
  pool: "51GYWBkBGVqiYsFA4Eoefdra1n9Ug7VHc5RFQxEUutcD",
  baseVault: "HThrpGeA4tGDUbLoyE7Arp7ddEpfJMhZwVFHnGdrpYmH",
  quoteVault: "AUavPUsr59tECnH6h3mvZdTu3CkmhzoAPCm9HxJ9KjA1",
  metadata: "7BjLHAuHCe2HJWBajRhExS5V2PNg9L33ABUdvH7bTErY",
  eventAuthority: "4uAB7seenFJKPUXqYewAdfra2u6baBgjiXU8x1SC7Ycz",
} as const;
const CREATOR = RECORDED_LAUNCH.payer;
const MINT = RECORDED_LAUNCH.mint;
const synthetic = (fill: number): string => new PublicKey(new Uint8Array(32).fill(fill)).toBase58();

const TOKEN = { name: "Bark Rehearsal Ruff", symbol: "RUFF", uri: "ruff-metadata" };
const CURVE = { supply: 1_000_000_000_000_000n, totalBaseSell: 793_100_000_000_000n, totalQuoteFundRaising: 500_000_000n };

function request(overrides: Partial<LaunchLabLaunchIxRequest> = {}): LaunchLabLaunchIxRequest {
  return {
    programId: LAUNCHLAB_DEVNET_PROGRAM_ID,
    creator: CREATOR,
    mint: MINT,
    globalConfig: GLOBAL.address,
    globalConfigData: bytesOf(GLOBAL),
    platformConfig: ZERO_PLATFORM.address,
    platformConfigData: bytesOf(ZERO_PLATFORM),
    token: { ...TOKEN },
    curve: { ...CURVE },
    plan: { platformConfig: ZERO_PLATFORM.address, platformFeeRate: 0n, creatorFeeRate: 0n },
    ...overrides,
  };
}

function refused(code: LaunchLabLaunchIxErrorCode, run: () => unknown): LaunchLabLaunchIxError {
  let caught: unknown;
  try {
    run();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof LaunchLabLaunchIxError, "expected a LaunchLabLaunchIxError " + code + ", got " + String(caught));
  assert.equal(caught.code, code);
  return caught;
}

function withU64(bytes: Uint8Array, offset: number, value: bigint): Uint8Array {
  const out = Uint8Array.from(bytes);
  new DataView(out.buffer).setBigUint64(offset, value, true);
  return out;
}

function withBytes(bytes: Uint8Array, offset: number, patch: Uint8Array | number[]): Uint8Array {
  const out = Uint8Array.from(bytes);
  out.set(patch, offset);
  return out;
}

const at = (role: string): number => LAUNCHLAB_LAUNCH_ACCOUNT_ROLES.map(row => row.role as string).indexOf(role);

describe("LaunchLab initialize_v2 excerpt", () => {
  test("is a layout-only cut of the pinned official release", () => {
    assert.equal(excerpt.address, RAYDIUM_LAUNCHLAB_PROGRAM_ID);
    assert.deepEqual(excerpt.metadata, { name: "raydium_launchpad", version: "0.2.0", spec: "0.1.0" });
    assert.equal(excerpt.release, LAUNCHLAB_LAUNCH_IDL_RELEASE);
    assert.deepEqual(excerpt.instructions.map(row => row.name), ["initialize_v2"]);
    assert.deepEqual(initializeV2.discriminator, [67, 153, 175, 39, 218, 16, 38, 32]);
    assert.deepEqual(initializeV2.args.map(row => row.name), ["base_mint_param", "curve_param", "vesting_param", "amm_fee_on"]);
    assert.deepEqual(excerpt.accounts.map(row => row.name), ["GlobalConfig", "PlatformConfig"]);
    // Anchor account discriminators: the first 8 bytes of sha256("account:<Name>").
    for (const row of excerpt.accounts) {
      assert.deepEqual(row.discriminator, [...createHash("sha256").update("account:" + row.name).digest().subarray(0, 8)]);
    }
    assert.deepEqual(excerpt.types.map(row => row.name).sort(), ["AmmCreatorFeeOn", "ConstantCurve", "CurveParams",
      "FixedCurve", "GlobalConfig", "LinearCurve", "MintParams", "PlatformConfig", "VestingParams"]);
    assert.equal(readText(EXCERPT_PATH).includes("\"docs\""), false, "no documentation prose is retained");
    // The two config layouts have the sizes that the shared fee decoders check.
    assert.equal(accountSize("GlobalConfig"), 371);
    assert.equal(accountSize("PlatformConfig"), 944);
  });

  test("README, NOTICE and the migration excerpt agree on its source", () => {
    const readme = readText("packages/venues/idl/README.md");
    assert.ok(readme.includes("commit `" + LAUNCHLAB_DOCS_COMMIT + "`"));
    const row = readme.split("\n").filter(line => line.startsWith("| `raydium-launchlab-initialize.json` |"));
    assert.equal(row.length, 1, "one README provenance row");
    assert.ok(row[0].includes(FULL_IDL_SHA256) && row[0].includes("LaunchLab 2026-09-09"));

    const notice = readJson("packages/venues/idl/NOTICE") as { artifacts: { path: string; source: string; version: string; licence: string }[] };
    const entry = notice.artifacts.filter(item => item.path === "raydium-launchlab-initialize.json");
    assert.equal(entry.length, 1);
    assert.deepEqual([entry[0].version, entry[0].licence], ["2026-09-09", "MIT"]);
    assert.ok(entry[0].source.endsWith(OFFICIAL_IDL_PATH), "the official 2026-09-09 IDL at the pinned commit");
    const migration = notice.artifacts.filter(item => item.path === "raydium-launchlab-migration.json");
    assert.equal(migration.length, 1);
    assert.equal(migration[0].source, entry[0].source, "both LaunchLab excerpts come from one official file");
  });
});

describe("buildLaunchLabInitializeV2", () => {
  test("data bytes decode with the excerpt to exactly the inputs", () => {
    const token = { name: "Ruff ünïcode 🐕", symbol: "RÜFF", uri: "ruff/ü" };
    const ix = buildLaunchLabInitializeV2(request({ token }));
    assert.deepEqual(decodeArguments(ix.data), {
      base_mint_param: { decimals: LAUNCHLAB_BASE_MINT_DECIMALS, ...token },
      curve_param: {
        variant: "Constant",
        data: { supply: CURVE.supply, total_base_sell: CURVE.totalBaseSell, total_quote_fund_raising: CURVE.totalQuoteFundRaising, migrate_type: 1 },
      },
      vesting_param: { total_locked_amount: 0n, cliff_period: 0n, unlock_period: 0n },
      amm_fee_on: { variant: "QuoteToken" },
    });
    // Byte for byte: discriminator, decimals, three length-prefixed texts, tag, three u64, migrate_type, 3 x u64 0, tag.
    const text = (value: string): Buffer => {
      const bytes = Buffer.from(value, "utf8");
      const length = Buffer.alloc(4);
      length.writeUInt32LE(bytes.length);
      return Buffer.concat([length, bytes]);
    };
    const u64le = (value: bigint): Buffer => {
      const out = Buffer.alloc(8);
      out.writeBigUInt64LE(value);
      return out;
    };
    const expected = Buffer.concat([Buffer.from("4399af27da102620", "hex"), Buffer.from([6]), text(token.name), text(token.symbol),
      text(token.uri), Buffer.from([0]), u64le(CURVE.supply), u64le(CURVE.totalBaseSell), u64le(CURVE.totalQuoteFundRaising),
      Buffer.from([1]), Buffer.alloc(24), Buffer.from([0])]);
    assert.equal(Buffer.from(ix.data).toString("hex"), expected.toString("hex"));
  });

  test("u64 extremes and the Metaplex byte limits encode exactly", () => {
    const token = { name: "x".repeat(30) + "é", symbol: "s".repeat(10), uri: "u".repeat(200) };
    const curve = { supply: U64_MAX, totalBaseSell: U64_MAX - 1n, totalQuoteFundRaising: U64_MAX };
    const args = decodeArguments(buildLaunchLabInitializeV2(request({ token, curve })).data);
    assert.equal(Buffer.byteLength(token.name), 32);
    assert.deepEqual(args.base_mint_param, { decimals: 6, ...token });
    assert.deepEqual(args.curve_param, {
      variant: "Constant", data: { supply: U64_MAX, total_base_sell: U64_MAX - 1n, total_quote_fund_raising: U64_MAX, migrate_type: 1 },
    });
    const smallest = decodeArguments(buildLaunchLabInitializeV2(request({
      token: { name: "a", symbol: "b", uri: "c" }, curve: { supply: 2n, totalBaseSell: 1n, totalQuoteFundRaising: 1n },
    })).data);
    assert.deepEqual(smallest.curve_param, {
      variant: "Constant", data: { supply: 2n, total_base_sell: 1n, total_quote_fund_raising: 1n, migrate_type: 1 },
    });
  });

  test("accounts follow the excerpt: names, flags, fixed addresses and seeds", () => {
    const ix = buildLaunchLabInitializeV2(request());
    assert.equal(ix.programId, LAUNCHLAB_DEVNET_PROGRAM_ID);
    assert.equal(ix.accounts.length, initializeV2.accounts.length);
    assert.equal(initializeV2.accounts.length, 18);
    const byName = Object.fromEntries(LAUNCHLAB_LAUNCH_ACCOUNT_ROLES.map((row, index) => [row.role, ix.accounts[index].pubkey]));
    const program = new PublicKey(LAUNCHLAB_DEVNET_PROGRAM_ID);
    for (const [index, account] of initializeV2.accounts.entries()) {
      const row = LAUNCHLAB_LAUNCH_ACCOUNT_ROLES[index];
      assert.equal(row.role, account.name, "position " + index);
      assert.equal(row.signer, account.signer === true, account.name);
      assert.equal(row.writable, account.writable === true, account.name);
      assert.equal(ix.accounts[index].isSigner, row.signer, account.name);
      assert.equal(ix.accounts[index].isWritable, row.writable, account.name);
      if (account.address !== undefined) assert.equal(ix.accounts[index].pubkey, account.address, account.name);
      if (account.pda !== undefined) {
        const seeds = account.pda.seeds.map(seed => {
          if (seed.kind === "const") return Uint8Array.from(seed.value ?? []);
          assert.equal(seed.kind, "account", account.name);
          return new PublicKey(byName[seed.path ?? ""]).toBytes();
        });
        assert.equal(ix.accounts[index].pubkey, findProgramAddress(seeds, program).address.toBase58(), account.name);
      }
    }
    // The four accounts the excerpt leaves open come from instructions.mdx (InitializeV2 accounts table).
    assert.equal(byName.quote_token_program, SPL_TOKEN, "wrapped SOL is an SPL Token mint");
    assert.equal(byName.event_authority, findProgramAddress(["__event_authority"], program).address.toBase58());
    assert.equal(byName.program, LAUNCHLAB_DEVNET_PROGRAM_ID);
    assert.equal(byName.metadata_account, findMetadataAddress(MINT).address.toBase58());
    assert.equal(byName.quote_mint, WSOL);
    assert.deepEqual([byName.payer, byName.creator, byName.base_mint], [CREATOR, CREATOR, MINT]);
    assert.deepEqual([byName.global_config, byName.platform_config], [GLOBAL.address, ZERO_PLATFORM.address]);
  });

  test("rebuilds every derived address of the recorded devnet launch", () => {
    const source = readText("packages/solana/test/receipt-replay.synthetic.test.ts");
    for (const value of [...Object.values(RECORDED_LAUNCH), "signers: 2"]) assert.ok(source.includes(value), value);
    const ix = buildLaunchLabInitializeV2(request());
    const built = (role: string): string => ix.accounts[at(role)].pubkey;
    assert.equal(built("pool_state"), RECORDED_LAUNCH.pool);
    assert.equal(built("base_vault"), RECORDED_LAUNCH.baseVault);
    assert.equal(built("quote_vault"), RECORDED_LAUNCH.quoteVault);
    assert.equal(built("metadata_account"), RECORDED_LAUNCH.metadata);
    assert.equal(built("event_authority"), RECORDED_LAUNCH.eventAuthority);
    // That launch needed two signatures, payer and mint: the same set as this builder.
    assert.deepEqual(ix.accounts.filter(meta => meta.isSigner).map(meta => meta.pubkey), [RECORDED_LAUNCH.payer, RECORDED_LAUNCH.mint]);
  });

  test("the global config address is its own cited PDA", () => {
    assert.deepEqual(LAUNCHLAB_GLOBAL_CONFIG_SEED.sources, ["public/idl/launchlab/2026-09-09/raydium_launchpad.json#create_config.accounts[1].pda"]);
    const data = bytesOf(GLOBAL);
    const index = offsetOf("GlobalConfig", "index");
    // The index is stored little-endian and seeded big-endian. Index 0 cannot tell the two apart;
    // launchlab-devnet-layout-535460444.synthetic.test.ts checks the recorded index 1 config.
    const seeds = [LAUNCHLAB_GLOBAL_CONFIG_SEED.prefix, data.subarray(offsetOf("GlobalConfig", "quote_mint"), offsetOf("GlobalConfig", "quote_mint") + 32),
      data.subarray(offsetOf("GlobalConfig", "curve_type"), offsetOf("GlobalConfig", "curve_type") + 1),
      Uint8Array.of(data[index + 1], data[index])];
    assert.equal(findProgramAddress(seeds, new PublicKey(LAUNCHLAB_DEVNET_PROGRAM_ID)).address.toBase58(), GLOBAL.address);
  });

  test("base mint decimals match every recorded devnet LaunchLab pool", () => {
    const capture = readJson("packages/frontier-solana/test/fixtures/recorded/devnet/launchlab-account-bytes.recorded.json") as {
      cluster: string; transactions: { accounts: { kind: string; dataHex: string }[] }[];
    };
    assert.equal(capture.cluster, "devnet");
    const pools = capture.transactions.flatMap(tx => tx.accounts.filter(account => account.kind === "pool_state"));
    assert.equal(pools.length, 3);
    // PoolState: discriminator 8, epoch 8, auth_bump 1, status 1, then base_decimals.
    for (const pool of pools) assert.equal(Buffer.from(pool.dataHex, "hex")[18], LAUNCHLAB_BASE_MINT_DECIMALS);
  });
});

describe("signer set", () => {
  test("is exactly the creator as payer and the fresh mint", () => {
    const ix = buildLaunchLabInitializeV2(request());
    const signerRoles = LAUNCHLAB_LAUNCH_ACCOUNT_ROLES.filter(row => row.signer).map(row => row.role);
    assert.deepEqual(signerRoles, ["payer", "base_mint"]);
    assert.deepEqual(ix.accounts.filter(meta => meta.isSigner).map(meta => meta.pubkey), [CREATOR, MINT]);
    // The IDL's creator role does not sign; the payer role carries the creator's signature.
    assert.deepEqual(ix.accounts[at("creator")], { pubkey: CREATOR, isSigner: false, isWritable: false });
    assert.doesNotThrow(() => checkLaunchLabLaunchSigners(ix, CREATOR, MINT));
    const other = buildLaunchLabInitializeV2(request({ creator: synthetic(7), mint: synthetic(8) }));
    assert.deepEqual(other.accounts.filter(meta => meta.isSigner).map(meta => meta.pubkey), [synthetic(7), synthetic(8)]);
    // The built instruction, its account list and each meta are frozen.
    assert.ok(Object.isFrozen(ix) && Object.isFrozen(ix.accounts));
    assert.ok(ix.accounts.every(meta => Object.isFrozen(meta)));
  });

  test("the check refuses any other signer set", () => {
    const ix = buildLaunchLabInitializeV2(request());
    const tampered = (edit: (accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[]) => void): LaunchLabLaunchInstruction => {
      const accounts = ix.accounts.map(meta => ({ ...meta }));
      edit(accounts);
      return { ...ix, accounts };
    };
    const extra = tampered(accounts => { accounts[at("quote_mint")].isSigner = true; });
    refused("signer-set-mismatch", () => checkLaunchLabLaunchSigners(extra, CREATOR, MINT));
    const mintUnsigned = tampered(accounts => { accounts[at("base_mint")].isSigner = false; });
    refused("signer-set-mismatch", () => checkLaunchLabLaunchSigners(mintUnsigned, CREATOR, MINT));
    const creatorUnsigned = tampered(accounts => { accounts[at("payer")].isSigner = false; });
    refused("signer-set-mismatch", () => checkLaunchLabLaunchSigners(creatorUnsigned, CREATOR, MINT));
    const swapped = tampered(accounts => {
      const mint = accounts[at("base_mint")];
      accounts[at("base_mint")] = accounts[at("quote_mint")];
      accounts[at("quote_mint")] = mint;
    });
    refused("signer-set-mismatch", () => checkLaunchLabLaunchSigners(swapped, CREATOR, MINT));
    // The unsigned IDL creator role holds the pool's creator rights; it must be the signing creator.
    const creatorRoleSwapped = tampered(accounts => { accounts[at("creator")].pubkey = synthetic(9); });
    refused("signer-set-mismatch", () => checkLaunchLabLaunchSigners(creatorRoleSwapped, CREATOR, MINT));
    const creatorRoleSigns = tampered(accounts => { accounts[at("creator")].isSigner = true; });
    refused("signer-set-mismatch", () => checkLaunchLabLaunchSigners(creatorRoleSigns, CREATOR, MINT));
    const otherProgram = { ...ix, programId: synthetic(9) };
    refused("signer-set-mismatch", () => checkLaunchLabLaunchSigners(otherProgram, CREATOR, MINT));
    const short = { ...ix, accounts: ix.accounts.slice(0, 17) };
    refused("signer-set-mismatch", () => checkLaunchLabLaunchSigners(short, CREATOR, MINT));
    refused("signer-set-mismatch", () => checkLaunchLabLaunchSigners(ix, synthetic(9), MINT));
    refused("signer-set-mismatch", () => checkLaunchLabLaunchSigners(ix, CREATOR, synthetic(9)));
    refused("signer-set-mismatch", () => checkLaunchLabLaunchSigners(ix, CREATOR, CREATOR));
    refused("signer-set-mismatch", () => checkLaunchLabLaunchSigners(null as unknown as LaunchLabLaunchInstruction, CREATOR, MINT));
  });

  test("the builder refuses a mint that is not a distinct key", () => {
    refused("duplicate-account", () => buildLaunchLabInitializeV2(request({ mint: CREATOR })));
    refused("duplicate-account", () => buildLaunchLabInitializeV2(request({ mint: WSOL })));
    refused("duplicate-account", () => buildLaunchLabInitializeV2(request({ mint: GLOBAL.address })));
    refused("duplicate-account", () => buildLaunchLabInitializeV2(request({ creator: ZERO_PLATFORM.address })));
  });
});

describe("platform fees are read, never set", () => {
  const offset = (field: string): number => offsetOf("PlatformConfig", field);

  test("refuses a platform config whose fees differ from the plan", () => {
    // Raydium's default devnet platform, recorded: fee_rate 2500 and creator_fee_rate 2500.
    const plan = { platformConfig: DEFAULT_PLATFORM.address, platformFeeRate: 0n, creatorFeeRate: 0n };
    const error = refused("fee-mismatch", () => buildLaunchLabInitializeV2(request({
      platformConfig: DEFAULT_PLATFORM.address, platformConfigData: bytesOf(DEFAULT_PLATFORM), plan,
    })));
    assert.match(error.message, /fee_rate 2500 and creator_fee_rate 2500 differ from the plan's 0 and 0/);
    // One unit off on either rate, at the excerpt's offsets, is a mismatch too.
    const zero = bytesOf(ZERO_PLATFORM);
    for (const field of ["fee_rate", "creator_fee_rate"]) {
      refused("fee-mismatch", () => buildLaunchLabInitializeV2(request({ platformConfigData: withU64(zero, offset(field), 1n) })));
      refused("fee-mismatch", () => buildLaunchLabInitializeV2(request({ platformConfigData: withU64(zero, offset(field), U64_MAX) })));
    }
  });

  test("a non-zero planned fee is refused even when it matches", () => {
    const plan = { platformConfig: DEFAULT_PLATFORM.address, platformFeeRate: 2500n, creatorFeeRate: 2500n };
    refused("fee-not-zero", () => buildLaunchLabInitializeV2(request({
      platformConfig: DEFAULT_PLATFORM.address, platformConfigData: bytesOf(DEFAULT_PLATFORM), plan,
    })));
    refused("fee-not-zero", () => buildLaunchLabInitializeV2(request({ plan: { ...request().plan, creatorFeeRate: 1n } })));
    refused("fee-not-zero", () => buildLaunchLabInitializeV2(request({ plan: { ...request().plan, platformFeeRate: 1n } })));
    refused("invalid-amount", () => buildLaunchLabInitializeV2(request({ plan: { ...request().plan, platformFeeRate: 0 as unknown as bigint } })));
    refused("invalid-amount", () => buildLaunchLabInitializeV2(request({ plan: { ...request().plan, creatorFeeRate: -1n } })));
  });

  test("only the plan's platform config is used", () => {
    const zero = request();
    refused("platform-config-not-planned", () => buildLaunchLabInitializeV2(request({
      platformConfig: DEFAULT_PLATFORM.address, platformConfigData: bytesOf(ZERO_PLATFORM),
    })));
    refused("platform-config-not-planned", () => buildLaunchLabInitializeV2(request({ plan: { ...zero.plan, platformConfig: DEFAULT_PLATFORM.address } })));
    refused("invalid-address", () => buildLaunchLabInitializeV2(request({ plan: { ...zero.plan, platformConfig: "not-an-address" } })));
    refused("invalid-request", () => buildLaunchLabInitializeV2(request({ plan: null as unknown as LaunchLabLaunchIxRequest["plan"] })));
  });

  test("a platform that takes LP, tokens or the CPMM creator role is refused", () => {
    const zero = bytesOf(ZERO_PLATFORM);
    assert.equal(new DataView(zero.buffer).getBigUint64(offset("burn_scale"), true), LAUNCHLAB_FULL_BURN_SCALE);
    // The recorded zero-fee platform leaves platform_cp_creator unset: 32 zero bytes.
    assert.ok(zero.subarray(offset("platform_cp_creator"), offset("platform_cp_creator") + 32).every(byte => byte === 0));
    const takes: Uint8Array[] = [
      withU64(withU64(zero, offset("platform_scale"), 1n), offset("burn_scale"), 999_999n),
      withU64(withU64(zero, offset("creator_scale"), 1n), offset("burn_scale"), 999_999n),
      withU64(zero, offset("burn_scale"), 999_999n),
      withU64(zero, offset("platform_vesting_scale"), 1n),
      withBytes(zero, offset("platform_cp_creator"), new PublicKey(CREATOR).toBytes()),
    ];
    for (const data of takes) refused("platform-take-not-zero", () => buildLaunchLabInitializeV2(request({ platformConfigData: data })));
  });

  test("a platform with launch restrictions is refused", () => {
    const zero = bytesOf(ZERO_PLATFORM);
    for (const field of ["restrict_global_config", "restrict_curve_param"]) {
      for (const value of [1, 2, 255]) {
        refused("platform-restricted", () => buildLaunchLabInitializeV2(request({ platformConfigData: withBytes(zero, offset(field), [value]) })));
      }
    }
  });

  test("bytes that are not a PlatformConfig are refused", () => {
    const zero = bytesOf(ZERO_PLATFORM);
    refused("invalid-platform-config", () => buildLaunchLabInitializeV2(request({ platformConfigData: zero.subarray(0, 943) })));
    refused("invalid-platform-config", () => buildLaunchLabInitializeV2(request({ platformConfigData: withBytes(zero, 0, [0]) })));
    refused("invalid-platform-config", () => buildLaunchLabInitializeV2(request({ platformConfigData: bytesOf(GLOBAL) })));
    refused("invalid-platform-config", () => buildLaunchLabInitializeV2(request({ platformConfigData: [...zero] as unknown as Uint8Array })));
  });
});

describe("global config", () => {
  const offset = (field: string): number => offsetOf("GlobalConfig", field);

  test("only the constant-product wrapped-SOL config is qualified", () => {
    const data = bytesOf(GLOBAL);
    for (const curveType of [1, 2, 3]) {
      refused("unqualified-curve-type", () => buildLaunchLabInitializeV2(request({ globalConfigData: withBytes(data, offset("curve_type"), [curveType]) })));
    }
    const usdc = withBytes(data, offset("quote_mint"), new PublicKey(synthetic(5)).toBytes());
    refused("unqualified-quote-mint", () => buildLaunchLabInitializeV2(request({ globalConfigData: usdc })));
  });

  test("bytes and address must be one account", () => {
    const data = bytesOf(GLOBAL);
    refused("global-config-mismatch", () => buildLaunchLabInitializeV2(request({ globalConfigData: withBytes(data, offset("index"), [1, 0]) })));
    refused("global-config-mismatch", () => buildLaunchLabInitializeV2(request({ globalConfig: synthetic(4) })));
    refused("invalid-global-config", () => buildLaunchLabInitializeV2(request({ globalConfigData: data.subarray(0, 370) })));
    refused("invalid-global-config", () => buildLaunchLabInitializeV2(request({ globalConfigData: withBytes(data, 7, [0]) })));
    refused("invalid-global-config", () => buildLaunchLabInitializeV2(request({ globalConfigData: bytesOf(ZERO_PLATFORM) })));
    refused("invalid-global-config", () => buildLaunchLabInitializeV2(request({ globalConfigData: undefined as unknown as Uint8Array })));
  });
});

describe("request validation", () => {
  test("only the devnet program id is accepted", () => {
    refused("wrong-program", () => buildLaunchLabInitializeV2(request({ programId: RAYDIUM_LAUNCHLAB_PROGRAM_ID })));
    refused("wrong-program", () => buildLaunchLabInitializeV2(request({ programId: synthetic(3) })));
    refused("invalid-request", () => buildLaunchLabInitializeV2(null as unknown as LaunchLabLaunchIxRequest));
  });

  test("addresses must be 32-byte base58 strings", () => {
    for (const field of ["creator", "mint", "globalConfig", "platformConfig"] as const) {
      for (const value of ["abc", new PublicKey(MINT) as unknown as string, undefined as unknown as string]) {
        const overrides: Partial<LaunchLabLaunchIxRequest> = {};
        overrides[field] = value;
        refused("invalid-address", () => buildLaunchLabInitializeV2(request(overrides)));
      }
    }
  });

  test("curve amounts are u64 bigints with room to graduate", () => {
    const curve = (edit: Partial<LaunchLabLaunchIxRequest["curve"]>): LaunchLabLaunchIxRequest => request({ curve: { ...CURVE, ...edit } });
    refused("invalid-amount", () => buildLaunchLabInitializeV2(curve({ supply: U64_MAX + 1n })));
    refused("invalid-amount", () => buildLaunchLabInitializeV2(curve({ totalBaseSell: -1n })));
    refused("invalid-amount", () => buildLaunchLabInitializeV2(curve({ totalQuoteFundRaising: 5 as unknown as bigint })));
    refused("invalid-curve", () => buildLaunchLabInitializeV2(curve({ supply: 0n, totalBaseSell: 0n })));
    refused("invalid-curve", () => buildLaunchLabInitializeV2(curve({ totalBaseSell: 0n })));
    refused("invalid-curve", () => buildLaunchLabInitializeV2(curve({ totalQuoteFundRaising: 0n })));
    refused("invalid-curve", () => buildLaunchLabInitializeV2(curve({ totalBaseSell: CURVE.supply })));
    refused("invalid-curve", () => buildLaunchLabInitializeV2(curve({ totalBaseSell: CURVE.supply + 1n })));
    assert.doesNotThrow(() => buildLaunchLabInitializeV2(curve({ totalBaseSell: CURVE.supply - 1n })));
    refused("invalid-request", () => buildLaunchLabInitializeV2(request({ curve: null as unknown as LaunchLabLaunchIxRequest["curve"] })));
  });

  test("token text that cannot be stored or could mislead is refused", () => {
    const token = (edit: Partial<LaunchLabLaunchIxRequest["token"]>): LaunchLabLaunchIxRequest => request({ token: { ...TOKEN, ...edit } });
    const bad: Partial<LaunchLabLaunchIxRequest["token"]>[] = [
      { name: "" }, { symbol: "" }, { uri: "" }, { name: "x".repeat(31) + "é" }, { symbol: "s".repeat(11) }, { uri: "u".repeat(201) },
      { name: "Ruff\u0000" }, { name: "Ruff\nNews" }, { symbol: "R\u007f" }, { name: "Ruff\u0085" }, { name: "\u202eFFUR" },
      { symbol: "\u2066R\u2069" }, { name: "Ruff\ud800" }, { uri: "ruff/\udc00" }, { uri: "ruff/\t" },
      { name: 7 as unknown as string },
    ];
    for (const edit of bad) refused("invalid-token-text", () => buildLaunchLabInitializeV2(token(edit)));
    refused("invalid-request", () => buildLaunchLabInitializeV2(request({ token: null as unknown as LaunchLabLaunchIxRequest["token"] })));
    assert.doesNotThrow(() => buildLaunchLabInitializeV2(token({ name: "Ruff 🐕", uri: "r" })));
  });

  test("messages never echo the caller's text or addresses", () => {
    const marker = "Zq9MarkerZq9";
    const long = refused("invalid-token-text", () => buildLaunchLabInitializeV2(request({ token: { ...TOKEN, name: marker.repeat(3) } })));
    assert.equal(long.message.includes(marker), false);
    const address = refused("invalid-address", () => buildLaunchLabInitializeV2(request({ creator: marker })));
    assert.equal(address.message.includes(marker), false);
    const planned = refused("platform-config-not-planned", () => buildLaunchLabInitializeV2(request({
      plan: { ...request().plan, platformConfig: DEFAULT_PLATFORM.address },
    })));
    assert.equal(planned.message.includes(DEFAULT_PLATFORM.address) || planned.message.includes(ZERO_PLATFORM.address), false);
  });
});

describe("module surface", () => {
  test("exports only the builder, its two checks and their constants", () => {
    assert.deepEqual(Object.keys(launchModule).sort(), [
      "LAUNCHLAB_BASE_MINT_DECIMALS", "LAUNCHLAB_FULL_BURN_SCALE", "LAUNCHLAB_GLOBAL_CONFIG_SEED",
      "LAUNCHLAB_LAUNCH_ACCOUNT_ROLES", "LAUNCHLAB_LAUNCH_IDL_RELEASE", "LaunchLabLaunchIxError",
      "buildLaunchLabInitializeV2", "checkConfirmedLaunchLabLaunch", "checkLaunchLabLaunchSigners",
    ]);
    assert.ok(Object.isFrozen(LAUNCHLAB_LAUNCH_ACCOUNT_ROLES) && LAUNCHLAB_LAUNCH_ACCOUNT_ROLES.every(row => Object.isFrozen(row)));
    assert.ok(Object.isFrozen(LAUNCHLAB_GLOBAL_CONFIG_SEED) && Object.isFrozen(LAUNCHLAB_GLOBAL_CONFIG_SEED.sources));
  });

  test("builds are pure: same input, same output, inputs untouched", () => {
    const input = request();
    const globalBefore = Buffer.from(input.globalConfigData).toString("hex");
    const platformBefore = Buffer.from(input.platformConfigData).toString("hex");
    const first = buildLaunchLabInitializeV2(input);
    const second = buildLaunchLabInitializeV2(input);
    assert.deepEqual(first, second);
    assert.notEqual(first.data, second.data);
    assert.equal(Buffer.from(input.globalConfigData).toString("hex"), globalBefore);
    assert.equal(Buffer.from(input.platformConfigData).toString("hex"), platformBefore);
    assert.deepEqual(input.token, TOKEN);
    assert.deepEqual(input.curve, CURVE);
  });

  test("recorded inputs are devnet reads, not synthetic", () => {
    assert.deepEqual([feeFixture.recorded, feeFixture.synthetic, feeFixture.cluster], [true, false, "devnet"]);
    for (const account of [GLOBAL, ZERO_PLATFORM, DEFAULT_PLATFORM]) assert.equal(account.programId, LAUNCHLAB_DEVNET_PROGRAM_ID);
  });
});
