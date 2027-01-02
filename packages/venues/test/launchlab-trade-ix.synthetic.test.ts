import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { findAssociatedTokenAddress, findProgramAddress, PublicKey } from "@bark/solana";
import {
  buildLaunchLabBuyExactIn,
  buildLaunchLabSellExactIn,
  isConfirmedLaunchLabTrade,
  LAUNCHLAB_DEVNET_PROGRAM_ID,
  LAUNCHLAB_DOCS_COMMIT,
  LAUNCHLAB_TRADE_ACCOUNT_ROLES,
  LAUNCHLAB_TRADE_SEEDS,
  LaunchLabTradeIxError,
} from "../src/launchlab-trade-ix.js";
import type {
  LaunchLabConfirmedTradeTerms,
  LaunchLabSeedAddress,
  LaunchLabTradeInstruction,
  LaunchLabTradeIxErrorCode,
  LaunchLabTradeIxRequest,
  LaunchLabTradeRoleName,
} from "../src/launchlab-trade-ix.js";
import { RAYDIUM_LAUNCHLAB_PROGRAM_ID } from "../src/raydium-launchlab.js";

// Three kinds of input:
// - RECORDED: three finalized devnet LaunchLab trades in packages/frontier-solana (read here, never fetched).
//   They leave out the payer and both of its token accounts (positions 0, 5 and 6).
// - RECORDED: one later devnet buy and one sell in test/fixtures, with their real payer and both of its accounts.
// - SYNTHETIC: every other wallet and user account, and pool bytes mutated from a recorded pool.

const recordedDir = join(process.cwd(), "packages/frontier-solana/test/fixtures/recorded/devnet");
const readRecorded = (name: string): unknown => JSON.parse(readFileSync(join(recordedDir, name), "utf8"));

const U64_MAX = 0xffff_ffff_ffff_ffffn;
const SYSTEM = "11111111111111111111111111111111";
const SPL_TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const DEVNET_CPMM = "DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb";

const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";

// Synthetic wallets and a key with no role. Nobody holds them.
const PAYER = new PublicKey(new Uint8Array(32).fill(1)).toBase58();
const OTHER = new PublicKey(new Uint8Array(32).fill(2)).toBase58();
const STRANGER = new PublicKey(new Uint8Array(32).fill(3)).toBase58();

type Action = "buy_exact_in" | "sell_exact_in";

interface NamedRecording {
  recorded: boolean;
  synthetic: boolean;
  cluster: string;
  commitment: string;
  programId: string;
  status: string;
  transactionSha256: string;
  instructions: { action: Action; dataBase64: string; accountIndices: number[] }[];
}

interface ByteCapture {
  transactionSha256: string;
  transactionSlot: string;
  action: Action;
  instruction: { dataBase64: string; accountIndices: number[] };
  accounts: { kind: string; dataHex: string }[];
  instructionAccounts: { position: number; address: string }[];
  vaults: { position: number; tokenProgram: string }[];
  feeVaultDerivation: string[];
  suffix: string[];
  amountIn: string;
  minimumAmountOut: string;
  shareFeeRate: string;
}

interface MessageFlags {
  transactionSha256: string;
  accounts: { signer: boolean; writable: boolean }[];
}

const named = {
  buy: readRecorded("raydium-buy-exact-in.json") as NamedRecording,
  sell: readRecorded("raydium-sell-exact-in.json") as NamedRecording,
};
const bytesCapture = readRecorded("launchlab-account-bytes.recorded.json") as {
  recorded: boolean;
  synthetic: boolean;
  cluster: string;
  programId: string;
  transactions: ByteCapture[];
};
const flagsCapture = readRecorded("launchlab-accounts.recorded.json") as { cluster: string; transactions: MessageFlags[] };

function captureOf(transactionSha256: string): ByteCapture {
  const found = bytesCapture.transactions.filter(tx => tx.transactionSha256 === transactionSha256);
  assert.equal(found.length, 1, "one account-bytes capture per recorded transaction");
  return found[0];
}

// A buy inside a launch transaction, recorded with the account bytes but not as a raydium-*.json locator.
const LAUNCH_BUY_SHA256 = "sha256:40cad4d4fe6d3e07b77ed251c127678196526694254c12a5e4c33047dd20af04";

function addressAt(capture: ByteCapture, position: number): string {
  const found = capture.instructionAccounts.filter(row => row.position === position);
  assert.equal(found.length, 1, "recorded address at position " + position);
  return found[0].address;
}

function poolBytes(capture: ByteCapture): Buffer {
  const found = capture.accounts.filter(account => account.kind === "pool_state");
  assert.equal(found.length, 1);
  const bytes = Buffer.from(found[0].dataHex, "hex");
  assert.equal(bytes.length, 429);
  return bytes;
}

/** PoolState fields read straight from the bytes at the IDL offsets, independently of the module under test. */
function poolField(capture: ByteCapture, name: LaunchLabSeedAddress | "global_config"): Buffer {
  const offsets = { global_config: 141, platform_config: 173, base_mint: 205, quote_mint: 237, creator: 333 } as const;
  assert.notEqual(name, "pool_state");
  const offset = offsets[name as keyof typeof offsets];
  return poolBytes(capture).subarray(offset, offset + 32);
}

/** The wallet's associated SPL Token account for a mint. */
function associated(wallet: string, mint: string, tokenProgram = SPL_TOKEN): string {
  return findAssociatedTokenAddress(new PublicKey(wallet), new PublicKey(mint), new PublicKey(tokenProgram)).address.toBase58();
}

/** Both of a wallet's own accounts for the captured pool. */
function accountsOf(wallet: string, capture: ByteCapture): Pick<LaunchLabTradeIxRequest, "userBaseToken" | "userQuoteToken"> {
  return {
    userBaseToken: associated(wallet, addressAt(capture, 9)),
    userQuoteToken: associated(wallet, addressAt(capture, 10)),
  };
}

function requestFor(capture: ByteCapture, overrides: Partial<LaunchLabTradeIxRequest> = {}): LaunchLabTradeIxRequest {
  return {
    programId: LAUNCHLAB_DEVNET_PROGRAM_ID,
    payer: PAYER,
    pool: addressAt(capture, 4),
    poolData: poolBytes(capture),
    ...accountsOf(PAYER, capture),
    amountIn: BigInt(capture.amountIn),
    minimumAmountOut: BigInt(capture.minimumAmountOut),
    shareFeeRate: BigInt(capture.shareFeeRate),
    ...overrides,
  };
}

function build(action: Action, request: LaunchLabTradeIxRequest): LaunchLabTradeInstruction {
  return action === "buy_exact_in" ? buildLaunchLabBuyExactIn(request) : buildLaunchLabSellExactIn(request);
}

const builders = [buildLaunchLabBuyExactIn, buildLaunchLabSellExactIn] as const;

function refuses(run: () => unknown, code: LaunchLabTradeIxErrorCode): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof LaunchLabTradeIxError, "expected a LaunchLabTradeIxError, got " + String(error));
    assert.ok(error instanceof Error);
    assert.equal(error.name, "LaunchLabTradeIxError");
    assert.equal(error.code, code, error.message);
    assert.ok(error.message.length > 0);
    return true;
  });
}

const programBytes = new PublicKey(LAUNCHLAB_DEVNET_PROGRAM_ID).toBytes();

/**
 * The bump at which LaunchLab's PDA for these seeds equals the address, or undefined. The hash is written out
 * here, not taken from @bark/solana, so a wrong module seed cannot pass through shared code.
 * Matching a known address needs no curve check.
 */
function bumpFor(address: string, ...seeds: (string | Uint8Array)[]): number | undefined {
  const target = new PublicKey(address).toBytes();
  for (let bump = 255; bump >= 0; bump -= 1) {
    const hash = createHash("sha256");
    for (const seed of seeds) hash.update(seed);
    if (hash.update(Uint8Array.of(bump)).update(programBytes).update("ProgramDerivedAddress").digest().equals(target)) {
      return bump;
    }
  }
  return undefined;
}

const roleNames = LAUNCHLAB_TRADE_ACCOUNT_ROLES.map(row => row.role);
const at = (name: LaunchLabTradeRoleName): number => roleNames.indexOf(name);

/** The same search for an associated token account, with the hash written out here as well. */
function isAssociated(address: string, wallet: string, mint: string): boolean {
  const key = (value: string): Uint8Array => new PublicKey(value).toBytes();
  for (let bump = 255; bump >= 0; bump -= 1) {
    const hash = createHash("sha256").update(key(wallet)).update(key(SPL_TOKEN)).update(key(mint)).update(Uint8Array.of(bump));
    if (hash.update(key(ATA_PROGRAM)).update("ProgramDerivedAddress").digest().equals(key(address))) return true;
  }
  return false;
}

/** The createAccountWithSeed address, as a temporary wrapped SOL account usually has. */
function seededAccount(wallet: string, seed: string): string {
  const hash = createHash("sha256").update(new PublicKey(wallet).toBytes()).update(seed);
  return new PublicKey(hash.update(new PublicKey(SPL_TOKEN).toBytes()).digest()).toBase58();
}

interface WholeTrade {
  name: Action;
  succeeded: boolean;
  dataHex: string;
  accounts: { role: string; address: string; signer: boolean; writable: boolean }[];
}

const wholeCapture = JSON.parse(readFileSync(
  join(process.cwd(), "packages/venues/test/fixtures/launchlab-devnet-layout-535460444.json"), "utf8")) as {
  recorded: boolean;
  synthetic: boolean;
  cluster: string;
  commitment: string;
  recordedInstructions: WholeTrade[];
  recordedAccounts: { id: string; address: string; dataHex: string }[];
};

/** One recorded devnet trade with its real payer: the instruction as sent, its terms and the pool bytes. */
function wholeTrade(name: Action): {
  instruction: LaunchLabTradeInstruction; terms: LaunchLabConfirmedTradeTerms; poolData: Uint8Array; request: LaunchLabTradeIxRequest;
} {
  const trades = wholeCapture.recordedInstructions.filter(row => row.name === name);
  const pools = wholeCapture.recordedAccounts.filter(row => row.id === "trade_pool");
  assert.deepEqual([trades.length, pools.length, trades[0].succeeded], [1, 1, true]);
  const address = (role: LaunchLabTradeRoleName): string => trades[0].accounts[at(role)].address;
  assert.deepEqual(trades[0].accounts.map(row => row.role), roleNames);
  assert.equal(address("pool_state"), pools[0].address);
  const data = Buffer.from(trades[0].dataHex, "hex");
  const poolData = Uint8Array.from(Buffer.from(pools[0].dataHex, "hex"));
  const [amountIn, minimumAmountOut] = [data.readBigUInt64LE(8), data.readBigUInt64LE(16)];
  return {
    instruction: {
      programId: LAUNCHLAB_DEVNET_PROGRAM_ID,
      accounts: trades[0].accounts.map(row => ({ pubkey: row.address, isSigner: row.signer, isWritable: row.writable })),
      data: Uint8Array.from(data),
    },
    terms: {
      kind: name === "buy_exact_in" ? "buy-exact-in" : "sell-exact-in",
      market: {
        programId: LAUNCHLAB_DEVNET_PROGRAM_ID, pool: address("pool_state"),
        baseMint: address("base_token_mint"), quoteMint: address("quote_token_mint"),
      },
      recipient: address("payer"),
      amountIn,
      minimumAmountOut,
    },
    poolData,
    request: {
      programId: LAUNCHLAB_DEVNET_PROGRAM_ID, payer: address("payer"), pool: address("pool_state"), poolData,
      userBaseToken: address("user_base_token"), userQuoteToken: address("user_quote_token"),
      amountIn, minimumAmountOut, shareFeeRate: 0n,
    },
  };
}

const ACTIONS = ["buy_exact_in", "sell_exact_in"] as const;

/** The frontier decoder's role table, read from its source text, since recon packages may not import frontier. */
function frontierRoles(): { named: { role: string; signer: boolean; writable: boolean }[]; suffix: string[] } {
  const source = readFileSync(join(process.cwd(), "packages/frontier-solana/src/instruction-data.ts"), "utf8");
  const table = /const launchLabAccounts = \[([\s\S]*?)\] as const;/.exec(source);
  assert.ok(table, "launchLabAccounts not found in frontier-solana instruction-data.ts: update this reader");
  const rows = [...table[1].matchAll(/\{ role: "(\w+)", signer: (true|false), writable: (true|false) \}/g)];
  const inspect = /export function inspectLaunchSwap\([\s\S]*?\n\}\n/.exec(source);
  assert.ok(inspect, "inspectLaunchSwap not found in frontier-solana instruction-data.ts: update this reader");
  const list = /const roles = \[\s*\.\.\.launchLabAccounts\.map\(account => account\.role\),\s*\.\.\.\(shareFeeRate \? \["share_fee_receiver"\] : \[\]\),([\s\S]*?)\];/
    .exec(inspect[0]);
  assert.ok(list, "the inspectLaunchSwap role list changed shape: update this reader");
  return {
    named: rows.map(row => ({ role: row[1], signer: row[2] === "true", writable: row[3] === "true" })),
    suffix: [...list[1].matchAll(/"(\w+)"/g)].map(row => row[1]),
  };
}

describe("Raydium LaunchLab unsigned trade instructions (devnet)", () => {
  test("rebuilds the recorded devnet buy and sell byte for byte", () => {
    assert.deepEqual([bytesCapture.recorded, bytesCapture.synthetic, bytesCapture.cluster, bytesCapture.programId],
      [true, false, "devnet", LAUNCHLAB_DEVNET_PROGRAM_ID]);
    for (const recording of [named.buy, named.sell]) {
      assert.deepEqual([recording.recorded, recording.synthetic, recording.cluster, recording.commitment, recording.status],
        [true, false, "devnet", "finalized", "succeeded"]);
      assert.equal(recording.programId, LAUNCHLAB_DEVNET_PROGRAM_ID);
      assert.equal(recording.instructions.length, 1);
      const [recorded] = recording.instructions;
      const capture = captureOf(recording.transactionSha256);
      assert.equal(capture.action, recorded.action);
      const ix = build(recorded.action, requestFor(capture));

      assert.equal(ix.programId, recording.programId);
      assert.equal(Buffer.from(ix.data).toString("base64"), recorded.dataBase64);
      assert.equal(ix.accounts.length, recorded.accountIndices.length);
      for (const { position, address } of capture.instructionAccounts) assert.equal(ix.accounts[position].pubkey, address, "position " + position);
      assert.deepEqual(capture.feeVaultDerivation, ["prefixed", "prefixed"]);
      // The owner programs of the vault token accounts are the programs at positions 11 and 12.
      assert.deepEqual(capture.vaults.map(row => row.position), [7, 8]);
      assert.equal(ix.accounts[at("base_token_program")].pubkey, capture.vaults[0].tokenProgram);
      assert.equal(ix.accounts[at("quote_token_program")].pubkey, capture.vaults[1].tokenProgram);
      // Positions 13 to 15 were checked live at capture time by scripts/frontier/launchlab-observed.mjs, not stored.
      assert.notEqual(bumpFor(ix.accounts[at("event_authority")].pubkey, "__event_authority"), undefined);
      assert.equal(ix.accounts[at("program")].pubkey, LAUNCHLAB_DEVNET_PROGRAM_ID);
      assert.equal(ix.accounts[at("system_program")].pubkey, SYSTEM);
      assert.deepEqual([at("payer"), at("user_base_token"), at("user_quote_token")].map(p => ix.accounts[p].pubkey),
        [PAYER, associated(PAYER, addressAt(capture, 9)), associated(PAYER, addressAt(capture, 10))]);

      // Shared accounts only where the recorded message reused an index: SPL Token, positions 11 and 12.
      for (let p = 0; p < 18; p += 1) {
        for (let q = p + 1; q < 18; q += 1) {
          assert.equal(ix.accounts[p].pubkey === ix.accounts[q].pubkey,
            recorded.accountIndices[p] === recorded.accountIndices[q], "positions " + p + " and " + q);
        }
      }
      // The recorded message flags of each account equal the flags the builder sets.
      const flags = flagsCapture.transactions.filter(tx => tx.transactionSha256 === recording.transactionSha256);
      assert.equal(flags.length, 1);
      assert.equal(flagsCapture.cluster, "devnet");
      for (const [position, index] of recorded.accountIndices.entries()) {
        const { signer, writable } = flags[0].accounts[index];
        assert.deepEqual([ix.accounts[position].isSigner, ix.accounts[position].isWritable], [signer, writable], "position " + position);
      }
    }
  });

  test("a launch buy that passed the legacy fee vaults gets the current ones", () => {
    const capture = captureOf(LAUNCH_BUY_SHA256);
    assert.equal(capture.action, "buy_exact_in");
    const ix = buildLaunchLabBuyExactIn(requestFor(capture));
    assert.equal(Buffer.from(ix.data).toString("base64"), capture.instruction.dataBase64);
    for (const position of [1, 2, 3, 4, 7, 8, 9, 10]) assert.equal(ix.accounts[position].pubkey, addressAt(capture, position));

    // The transition from 2026-12-07 accepted the legacy vaults; from 2026-12-21 13:00 UTC, only prefixed ones pass.
    assert.deepEqual(capture.feeVaultDerivation, ["legacy", "legacy"]);
    const quoteMint = poolField(capture, "quote_mint");
    for (const [position, owner, prefix] of [[16, "platform_config", "platform_fee_vault_seed"], [17, "creator", "creator_fee_vault_seed"]] as const) {
      const recorded = addressAt(capture, position);
      const built = ix.accounts[position].pubkey;
      assert.notEqual(bumpFor(recorded, poolField(capture, owner), quoteMint), undefined, "recorded legacy vault");
      assert.notEqual(built, recorded);
      assert.notEqual(bumpFor(built, prefix, poolField(capture, owner), quoteMint), undefined, "built current vault");
      assert.equal(bumpFor(built, poolField(capture, owner), quoteMint), undefined, "never the legacy vault");
    }
  });

  test("every derived account comes from its cited seeds and nothing else", () => {
    const readme = readFileSync(join(process.cwd(), "packages/venues/idl/README.md"), "utf8");
    const pinned = "commit `" + LAUNCHLAB_DOCS_COMMIT + "`";
    assert.ok(readme.includes(pinned), "the seed sources cite the commit pinned in the idl README");
    const pinnedFiles = [
      "public/idl/launchlab/2026-09-09/raydium_launchpad.json",
      "public/idl/launchlab/2026-12-07/raydium_launchpad.json",
      "products/launchlab/instructions.mdx",
      "reference/changelog/2026-12-07-launchlab-fee-vault-migration.mdx",
    ];
    const derived: LaunchLabTradeRoleName[] = ["authority", "pool_state", "base_vault", "quote_vault", "event_authority",
      "platform_fee_vault", "creator_fee_vault"];
    assert.deepEqual(Object.keys(LAUNCHLAB_TRADE_SEEDS).sort(), [...derived].sort());
    for (const entry of Object.values(LAUNCHLAB_TRADE_SEEDS)) {
      assert.ok(entry.prefix.length > 0, "no unprefixed (legacy) seed list");
      assert.ok(entry.sources.length > 0);
      for (const source of entry.sources) {
        const [file, place] = source.split("#");
        assert.ok(pinnedFiles.includes(file), source);
        assert.ok(place.length > 0, source);
      }
    }
    // The IDL states these four in its pda entries; the rest come from the documentation at the same commit.
    for (const name of ["authority", "pool_state", "base_vault", "quote_vault"] as const) {
      assert.ok(LAUNCHLAB_TRADE_SEEDS[name].sources.every(source => source.startsWith(pinnedFiles[0] + "#")), name);
    }

    for (const capture of bytesCapture.transactions) {
      const ix = build(capture.action, requestFor(capture));
      const seedValue = (name: LaunchLabSeedAddress): Uint8Array =>
        name === "pool_state" ? new PublicKey(addressAt(capture, 4)).toBytes() : poolField(capture, name);
      for (const name of derived) {
        const entry = LAUNCHLAB_TRADE_SEEDS[name as keyof typeof LAUNCHLAB_TRADE_SEEDS];
        const bump = bumpFor(ix.accounts[at(name)].pubkey, entry.prefix, ...entry.addresses.map(seedValue));
        assert.notEqual(bump, undefined, name);
        if (name === "authority") assert.equal(bump, poolBytes(capture)[16], "the pool's auth_bump");
      }
      assert.equal(ix.accounts[at("global_config")].pubkey, new PublicKey(poolField(capture, "global_config")).toBase58());
    }
  });

  test("account order and flags equal the frontier inspectLaunchSwap roles", () => {
    const frontier = frontierRoles();
    assert.equal(frontier.named.length, 15);
    assert.deepEqual(frontier.suffix, ["system_program", "platform_fee_vault", "creator_fee_vault"]);
    // With share_fee_rate 0, inspectLaunchSwap reads the 15 named roles and then these three.
    assert.deepEqual(roleNames, [...frontier.named.map(row => row.role), ...frontier.suffix]);
    for (const [position, row] of frontier.named.entries()) {
      assert.deepEqual(LAUNCHLAB_TRADE_ACCOUNT_ROLES[position], row, "position " + position);
    }
    // inspectLaunchSwap produced the recorded suffix at capture; the frontier recorded test pins it.
    const layout = readRecorded("launchlab-layout.recorded.json") as { transactions: { suffix: string[] }[] };
    for (const tx of layout.transactions) assert.deepEqual(tx.suffix, roleNames.slice(15));

    const signers = LAUNCHLAB_TRADE_ACCOUNT_ROLES.filter(row => row.signer).map(row => row.role);
    const writable = LAUNCHLAB_TRADE_ACCOUNT_ROLES.filter(row => row.writable).map(row => row.role);
    assert.deepEqual(signers, ["payer"]);
    assert.deepEqual(writable, ["payer", "pool_state", "user_base_token", "user_quote_token", "base_vault", "quote_vault",
      "platform_fee_vault", "creator_fee_vault"]);
    assert.equal(roleNames.includes("share_fee_receiver" as LaunchLabTradeRoleName), false);

    const capture = captureOf(named.sell.transactionSha256);
    for (const builder of builders) {
      const ix = builder(requestFor(capture));
      assert.deepEqual(ix.accounts.map(meta => [meta.isSigner, meta.isWritable]),
        LAUNCHLAB_TRADE_ACCOUNT_ROLES.map(row => [row.signer, row.writable]));
    }
  });

  test("only the devnet program id is accepted", () => {
    const capture = captureOf(named.buy.transactionSha256);
    const devnet = new PublicKey(LAUNCHLAB_DEVNET_PROGRAM_ID);
    const others: unknown[] = [RAYDIUM_LAUNCHLAB_PROGRAM_ID, DEVNET_CPMM, SYSTEM, SPL_TOKEN, PAYER,
      " " + LAUNCHLAB_DEVNET_PROGRAM_ID, LAUNCHLAB_DEVNET_PROGRAM_ID.toLowerCase(), "", undefined, null, 42, devnet];
    assert.equal(RAYDIUM_LAUNCHLAB_PROGRAM_ID, "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj");
    for (const builder of builders) {
      for (const programId of others) {
        refuses(() => builder(requestFor(capture, { programId: programId as string })), "wrong-program");
      }
      // The program check comes first and the message never repeats the refused id.
      refuses(() => builder(requestFor(capture, { programId: RAYDIUM_LAUNCHLAB_PROGRAM_ID, shareFeeRate: 1n })), "wrong-program");
      assert.throws(() => builder(requestFor(capture, { programId: RAYDIUM_LAUNCHLAB_PROGRAM_ID })),
        (error: Error) => !error.message.includes(RAYDIUM_LAUNCHLAB_PROGRAM_ID));
      assert.equal(builder(requestFor(capture)).programId, LAUNCHLAB_DEVNET_PROGRAM_ID);
    }
  });

  test("zero minimum out, u64 overflow and a non-zero share are refused", () => {
    const capture = captureOf(named.sell.transactionSha256);
    for (const builder of builders) {
      const run = (overrides: Partial<LaunchLabTradeIxRequest>) => () => builder(requestFor(capture, overrides));
      refuses(run({ minimumAmountOut: 0n }), "zero-minimum-out");
      refuses(run({ amountIn: 0n }), "zero-amount");
      for (const field of ["amountIn", "minimumAmountOut", "shareFeeRate"] as const) {
        for (const value of [U64_MAX + 1n, 2n ** 128n, -1n, 5, "5", undefined, null]) {
          refuses(run({ [field]: value as bigint }), "invalid-amount");
        }
      }
      for (const shareFeeRate of [1n, 2_500n, 1_000_000n, U64_MAX]) refuses(run({ shareFeeRate }), "share-fee-not-zero");

      // The u64 edges themselves are encoded, little-endian.
      const top = builder(requestFor(capture, { amountIn: U64_MAX, minimumAmountOut: U64_MAX }));
      assert.equal(Buffer.from(top.data.subarray(8, 24)).toString("hex"), "ff".repeat(16));
      const one = builder(requestFor(capture, { amountIn: 1n, minimumAmountOut: 1n }));
      assert.equal(Buffer.from(one.data.subarray(8, 24)).toString("hex"), "01" + "00".repeat(7) + "01" + "00".repeat(7));
    }
  });

  test("the Bark fee leg is zero: no share receiver and a zero share field", () => {
    for (const capture of bytesCapture.transactions) {
      const ix = build(capture.action, requestFor(capture));
      assert.equal(Buffer.from(ix.data.subarray(24, 32)).toString("hex"), "00".repeat(8));
      assert.equal(ix.accounts.length, 18);
      assert.equal(capture.shareFeeRate, "0");
      assert.deepEqual(capture.suffix, ["system_program", "platform_fee_vault", "creator_fee_vault"]);
    }
  });

  test("pool bytes that cannot be tied to their seeds are refused", () => {
    const capture = captureOf(named.buy.transactionSha256);
    const other = captureOf(LAUNCH_BUY_SHA256);
    const pool = poolBytes(capture);
    const mutated = (offset: number, value: number): Buffer => {
      const copy = Buffer.from(pool);
      copy[offset] = value;
      return copy;
    };
    const mainnetPool = findProgramAddress(["pool", poolField(capture, "base_mint"), poolField(capture, "quote_mint")],
      new PublicKey(RAYDIUM_LAUNCHLAB_PROGRAM_ID)).address.toBase58();
    const globalAsPlatform = Buffer.from(pool);
    poolField(capture, "platform_config").copy(globalAsPlatform, 141);

    const cases: [Partial<LaunchLabTradeIxRequest>, LaunchLabTradeIxErrorCode][] = [
      [{ poolData: [] as unknown as Uint8Array }, "invalid-pool"],
      // A plain array of the right 429 numbers passes the decoder; the bytes type check refuses it.
      [{ poolData: Array.from(pool) as unknown as Uint8Array }, "invalid-pool"],
      [{ poolData: pool.toString("hex") as unknown as Uint8Array }, "invalid-pool"],
      [{ poolData: undefined as unknown as Uint8Array }, "invalid-pool"],
      [{ poolData: pool.subarray(0, 428) }, "invalid-pool"],
      [{ poolData: Buffer.concat([pool, Buffer.alloc(1)]) }, "invalid-pool"],
      [{ poolData: new Uint8Array(0) }, "invalid-pool"],
      [{ poolData: mutated(0, pool[0] ^ 1) }, "invalid-pool"],
      [{ poolData: mutated(17, 1) }, "curve-closed"],
      [{ poolData: mutated(17, 2) }, "curve-closed"],
      [{ poolData: mutated(17, 3) }, "unknown-pool-status"],
      [{ poolData: mutated(17, 255) }, "unknown-pool-status"],
      [{ poolData: mutated(365, 1) }, "unqualified-token-program"],
      [{ poolData: mutated(365, 2) }, "unqualified-token-program"],
      [{ poolData: mutated(365, 3) }, "unqualified-token-program"],
      [{ poolData: mutated(365, 4) }, "unqualified-token-program"],
      [{ pool: addressAt(other, 4) }, "pool-mismatch"],
      [{ pool: mainnetPool }, "pool-mismatch"],
      [{ poolData: mutated(205, pool[205] ^ 1) }, "pool-mismatch"],
      [{ poolData: mutated(237, pool[237] ^ 1) }, "pool-mismatch"],
      [{ poolData: mutated(269, pool[269] ^ 1) }, "vault-mismatch"],
      [{ poolData: mutated(301, pool[301] ^ 1) }, "vault-mismatch"],
      [{ poolData: mutated(16, pool[16] - 1) }, "authority-mismatch"],
      [{ poolData: globalAsPlatform }, "duplicate-account"],
      [{ payer: addressAt(capture, 17), ...accountsOf(addressAt(capture, 17), capture) }, "duplicate-account"],
      [{ payer: addressAt(capture, 17) }, "user-account-mismatch"],
      [{ userQuoteToken: requestFor(capture).userBaseToken }, "user-account-mismatch"],
      [{ userBaseToken: PAYER }, "user-account-mismatch"],
      [{ userQuoteToken: addressAt(capture, 8) }, "user-account-mismatch"],
      [{ userBaseToken: SPL_TOKEN }, "user-account-mismatch"],
      // A pool refusal still comes first: with the wrong accounts too, a closed curve is named as a closed curve.
      [{ poolData: mutated(17, 2), userBaseToken: STRANGER }, "curve-closed"],
      [{ poolData: mutated(365, 1), userBaseToken: STRANGER }, "unqualified-token-program"],
      [{ poolData: mutated(269, pool[269] ^ 1), userBaseToken: STRANGER }, "vault-mismatch"],
      [{ poolData: mutated(16, pool[16] - 1), userBaseToken: STRANGER }, "authority-mismatch"],
      [{ payer: "0OIl" }, "invalid-address"],
      [{ payer: new PublicKey(PAYER) as unknown as string }, "invalid-address"],
      [{ pool: "1".repeat(31) }, "invalid-address"],
      [{ userBaseToken: "" }, "invalid-address"],
      [{ userQuoteToken: "1".repeat(33) }, "invalid-address"],
      [{ userQuoteToken: 7 as unknown as string }, "invalid-address"],
    ];
    for (const builder of builders) {
      for (const [overrides, code] of cases) refuses(() => builder(requestFor(capture, overrides)), code);
      for (const request of [null, undefined, "request", 7]) {
        refuses(() => builder(request as unknown as LaunchLabTradeIxRequest), "invalid-request");
      }
    }
  });

  test("pool bytes whose buffer was transferred away are refused as an invalid pool", () => {
    const capture = captureOf(named.buy.transactionSha256);
    // Handing a buffer to a worker detaches it here: the array keeps its type but has no bytes left.
    const detach = (bytes: Uint8Array<ArrayBuffer>): void => { structuredClone(bytes.buffer, { transfer: [bytes.buffer] }); };
    const wholeBuffer = (): Uint8Array<ArrayBuffer> => Uint8Array.from(poolBytes(capture));
    const insideLargerBuffer = (): Uint8Array<ArrayBuffer> => {
      const view = new Uint8Array(500).subarray(40, 469);
      view.set(poolBytes(capture));
      return view;
    };
    for (const builder of builders) {
      for (const read of [wholeBuffer, insideLargerBuffer]) {
        const request = requestFor(capture, { poolData: read() });
        assert.equal(builder(request).accounts.length, 18, "the same array builds while it has its bytes");
        detach(request.poolData as Uint8Array<ArrayBuffer>);
        refuses(() => builder(request), "invalid-pool");
      }
    }
    const { instruction, terms, poolData } = wholeTrade("buy_exact_in");
    assert.equal(isConfirmedLaunchLabTrade(instruction, terms, poolData), true);
    detach(poolData as Uint8Array<ArrayBuffer>);
    assert.equal(isConfirmedLaunchLabTrade(instruction, terms, poolData), false);
  });

  test("data bytes follow the IDL argument layout for any u64 pair", () => {
    const capture = captureOf(named.buy.transactionSha256);
    const values = [1n, 2n, 255n, 256n, 65_535n, 2n ** 32n - 1n, 2n ** 32n, 2n ** 53n + 1n, 2n ** 63n, U64_MAX - 1n, U64_MAX];
    let state = 0x9e3779b97f4a7c15n;
    for (let i = 0; i < 48; i += 1) {
      state = (state * 6364136223846793005n + 1442695040888963407n) & U64_MAX;
      values.push(state === 0n ? 1n : state);
    }
    for (const [i, amountIn] of values.entries()) {
      const minimumAmountOut = values[(i * 7 + 3) % values.length];
      const request = requestFor(capture, { amountIn, minimumAmountOut });
      const buy = Buffer.from(buildLaunchLabBuyExactIn(request).data);
      const sell = Buffer.from(buildLaunchLabSellExactIn(request).data);
      assert.equal(buy.length, 32);
      assert.equal(buy.subarray(0, 8).toString("hex"), "faea0d7bd59c13ec");
      assert.equal(sell.subarray(0, 8).toString("hex"), "9527de9bd37c981a");
      for (const data of [buy, sell]) {
        assert.deepEqual([data.readBigUInt64LE(8), data.readBigUInt64LE(16), data.readBigUInt64LE(24)], [amountIn, minimumAmountOut, 0n]);
      }
      assert.ok(buy.subarray(8).equals(sell.subarray(8)));
    }
  });

  test("builds are pure: same input, same output, nothing shared", () => {
    const capture = captureOf(named.sell.transactionSha256);
    const request = requestFor(capture);
    const before = Buffer.from(request.poolData);
    const first = buildLaunchLabSellExactIn(request);
    const second = buildLaunchLabSellExactIn(request);
    assert.deepEqual(first, second);
    assert.notEqual(first.data, second.data);
    assert.notEqual(first.accounts, second.accounts);
    first.data.fill(0);
    (first.accounts[0] as { pubkey: string }).pubkey = SYSTEM;
    assert.deepEqual(buildLaunchLabSellExactIn(request), second);
    assert.ok(Buffer.from(request.poolData).equals(before), "the pool bytes are not modified");
    // Buy and sell take the same accounts for the same pool.
    assert.deepEqual(buildLaunchLabBuyExactIn(request).accounts, second.accounts);

    // A plain Uint8Array, or a view inside a larger buffer, reads the same as the recorded Buffer.
    const padded = new Uint8Array(500);
    padded.set(before, 40);
    for (const poolData of [new Uint8Array(before), padded.subarray(40, 469)]) {
      assert.deepEqual(buildLaunchLabSellExactIn({ ...request, poolData }), second);
    }

    // The exported tables cannot be changed under later builds.
    assert.ok(Object.isFrozen(LAUNCHLAB_TRADE_ACCOUNT_ROLES) && LAUNCHLAB_TRADE_ACCOUNT_ROLES.every(row => Object.isFrozen(row)));
    assert.ok(Object.isFrozen(LAUNCHLAB_TRADE_SEEDS));
    for (const entry of Object.values(LAUNCHLAB_TRADE_SEEDS)) {
      assert.ok(Object.isFrozen(entry) && Object.isFrozen(entry.addresses) && Object.isFrozen(entry.sources));
    }
    assert.throws(() => { (LAUNCHLAB_TRADE_ACCOUNT_ROLES[0] as { signer: boolean }).signer = false; }, TypeError);
    assert.throws(() => { (LAUNCHLAB_TRADE_SEEDS.authority as { prefix: string }).prefix = "x"; }, TypeError);
    assert.deepEqual(buildLaunchLabSellExactIn(request), second);
  });

  test("a buy into another person's base account and a sell into another person's quote account are refused", () => {
    for (const capture of bytesCapture.transactions) {
      const theirs = accountsOf(OTHER, capture);
      // The buyer's SOL would pay for tokens that land with the other person; the seller's tokens, for their SOL.
      const buy = requestFor(capture, { userBaseToken: theirs.userBaseToken });
      const sell = requestFor(capture, { userQuoteToken: theirs.userQuoteToken });
      refuses(() => buildLaunchLabBuyExactIn(buy), "user-account-mismatch");
      refuses(() => buildLaunchLabSellExactIn(sell), "user-account-mismatch");
      // The paying side has to be the payer's as well, in both builders.
      for (const builder of builders) {
        for (const request of [buy, sell, requestFor(capture, theirs)]) refuses(() => builder(request), "user-account-mismatch");
        // The same two accounts build for the wallet they belong to, so the refusal is about whose they are.
        assert.equal(builder(requestFor(capture, { payer: OTHER, ...theirs })).accounts[at("payer")].pubkey, OTHER);
      }
      assert.throws(() => buildLaunchLabBuyExactIn(buy), (error: Error) =>
        error.message.includes("user_base_token") && !error.message.includes(theirs.userBaseToken) && !error.message.includes(PAYER));
    }
  });

  test("random keys, swapped accounts, temporary accounts and a changed payer are all refused", () => {
    const capture = captureOf(named.sell.transactionSha256);
    const own = accountsOf(PAYER, capture);
    const [baseMint, quoteMint] = [addressAt(capture, 9), addressAt(capture, 10)];
    const wrong: Partial<LaunchLabTradeIxRequest>[] = [
      { userBaseToken: own.userQuoteToken, userQuoteToken: own.userBaseToken },
      { payer: OTHER },
      { userBaseToken: associated(PAYER, baseMint, TOKEN_2022) },
      { userQuoteToken: associated(PAYER, quoteMint, TOKEN_2022) },
      { userQuoteToken: associated(own.userQuoteToken, quoteMint) },
      // Temporary wrapped SOL accounts: from a seed of the payer's own address, or from a fresh key.
      { userQuoteToken: seededAccount(PAYER, "") },
      { userQuoteToken: seededAccount(PAYER, "bark-temporary-wsol") },
      { userQuoteToken: STRANGER },
    ];
    for (let i = 0; i < 12; i += 1) {
      const random = new PublicKey(createHash("sha256").update("random key " + i).digest()).toBase58();
      wrong.push({ userBaseToken: random }, { userQuoteToken: random }, { payer: random });
    }
    for (const builder of builders) {
      for (const overrides of wrong) refuses(() => builder(requestFor(capture, overrides)), "user-account-mismatch");
    }
  });

  test("the payer's own associated accounts build for any payer, and for nobody else", () => {
    const walletOf = (i: number): string => new PublicKey(createHash("sha256").update("wallet " + i).digest()).toBase58();
    for (let i = 0; i < 12; i += 1) {
      const capture = bytesCapture.transactions[i % bytesCapture.transactions.length];
      const payer = walletOf(i);
      const request = requestFor(capture, { payer, ...accountsOf(payer, capture) });
      for (const builder of builders) {
        const ix = builder(request);
        assert.equal(ix.accounts[at("payer")].pubkey, payer);
        assert.ok(isAssociated(ix.accounts[at("user_base_token")].pubkey, payer, addressAt(capture, 9)));
        assert.ok(isAssociated(ix.accounts[at("user_quote_token")].pubkey, payer, addressAt(capture, 10)));
        // Only the payer changes. The accounts that just built are now someone else's.
        refuses(() => builder({ ...request, payer: walletOf(i + 1) }), "user-account-mismatch");
      }
    }
  });

  test("both recorded devnet trades with a real payer satisfy the rule and rebuild whole", () => {
    assert.deepEqual([wholeCapture.recorded, wholeCapture.synthetic, wholeCapture.cluster, wholeCapture.commitment],
      [true, false, "devnet", "finalized"]);
    for (const action of ACTIONS) {
      const { instruction, terms, poolData, request } = wholeTrade(action);
      assert.ok(isAssociated(request.userBaseToken, terms.recipient, terms.market.baseMint), action);
      assert.ok(isAssociated(request.userQuoteToken, terms.recipient, terms.market.quoteMint), action);
      assert.deepEqual(build(action, request), instruction);
      assert.equal(isConfirmedLaunchLabTrade(instruction, terms, poolData), true, action);
      // The same recorded trade with the receiving account of someone else no longer builds.
      const received = action === "buy_exact_in"
        ? { userBaseToken: associated(OTHER, terms.market.baseMint) } : { userQuoteToken: associated(OTHER, terms.market.quoteMint) };
      refuses(() => build(action, { ...request, ...received }), "user-account-mismatch");
    }
  });

  test("the builder reads each field once, and the pool bytes from their own memory", () => {
    const capture = captureOf(named.buy.transactionSha256);
    const own = requestFor(capture);
    const expected = buildLaunchLabBuyExactIn(own);
    const later: Record<string, unknown> = { ...own, payer: OTHER, ...accountsOf(OTHER, capture), poolData: new Uint8Array(0),
      amountIn: U64_MAX, minimumAmountOut: 1n, shareFeeRate: 1n };
    const reads: Record<string, number> = {};
    // After its first read, every field turns into another person's value.
    const shifting = new Proxy(own, {
      get(target, name) {
        const field = String(name);
        reads[field] = (reads[field] ?? 0) + 1;
        return reads[field] === 1 ? Reflect.get(target, name) : later[field];
      },
    });
    assert.deepEqual(buildLaunchLabBuyExactIn(shifting), expected);
    assert.deepEqual(reads, Object.fromEntries(Object.keys(own).map(field => [field, 1])));

    // This array's real bytes are a closed curve. What it says about itself is an open one.
    const open = poolBytes(capture);
    class Lying extends Uint8Array {
      override subarray(begin?: number, end?: number): Uint8Array<ArrayBuffer> { return Uint8Array.from(open).subarray(begin, end); }
      override slice(begin?: number, end?: number): Uint8Array<ArrayBuffer> { return Uint8Array.from(open).slice(begin, end); }
      override [Symbol.iterator](): ArrayIterator<number> { return Uint8Array.from(open)[Symbol.iterator](); }
    }
    const closed = new Lying(429);
    closed.set(open);
    closed[17] = 2;
    refuses(() => buildLaunchLabBuyExactIn({ ...own, poolData: closed }), "curve-closed");
    // A subclass whose methods name other accounts changes nothing: its own memory holds the pool.
    const mislabelled = new Lying(429);
    mislabelled.set(open);
    Object.defineProperty(mislabelled, "subarray", { value: () => new Uint8Array(32).fill(9) });
    assert.deepEqual(buildLaunchLabBuyExactIn({ ...own, poolData: mislabelled }), expected);
    refuses(() => buildLaunchLabBuyExactIn({ ...own, poolData: Object.create(Uint8Array.prototype) as Uint8Array }), "invalid-pool");
  });

  test("a confirmed trade matches only its own instruction: any changed account, flag or data byte is refused", () => {
    for (const action of ACTIONS) {
      const { instruction, terms, poolData } = wholeTrade(action);
      const matches = (changed: unknown): boolean => isConfirmedLaunchLabTrade(changed as LaunchLabTradeInstruction, terms, poolData);
      const withAccount = (position: number, change: object): unknown =>
        ({ ...instruction, accounts: instruction.accounts.map((meta, i) => i === position ? { ...meta, ...change } : meta) });
      assert.equal(matches(instruction), true);
      assert.equal(matches(structuredClone(instruction)), true, "an equal copy is the same trade");

      const matched: string[] = [];
      for (const [position, meta] of instruction.accounts.entries()) {
        const name = roleNames[position];
        if (matches(withAccount(position, { pubkey: STRANGER }))) matched.push(name + " pubkey");
        if (matches(withAccount(position, { isSigner: !meta.isSigner }))) matched.push(name + " signer");
        if (matches(withAccount(position, { isWritable: !meta.isWritable }))) matched.push(name + " writable");
      }
      for (let i = 0; i < instruction.data.length; i += 1) {
        for (const flip of [1, 0x80, 0xff]) {
          const data = Uint8Array.from(instruction.data);
          data[i] ^= flip;
          if (matches({ ...instruction, data })) matched.push("data byte " + i + " flip " + flip);
        }
      }
      assert.deepEqual(matched, []);

      // The receiving account of another person, in an otherwise untouched instruction.
      const receiver = action === "buy_exact_in" ? "user_base_token" : "user_quote_token";
      const mint = action === "buy_exact_in" ? terms.market.baseMint : terms.market.quoteMint;
      assert.equal(matches(withAccount(at(receiver), { pubkey: associated(OTHER, mint) })), false);
      assert.equal(matches({ ...instruction, programId: RAYDIUM_LAUNCHLAB_PROGRAM_ID }), false);
      // One account fewer, one more (a share receiver, with a share rate or without), and two in exchanged places.
      const receiverMeta = { pubkey: STRANGER, isSigner: false, isWritable: true };
      const shared = Uint8Array.from(instruction.data);
      shared[24] = 1;
      const exchanged = [...instruction.accounts];
      [exchanged[5], exchanged[6]] = [exchanged[6], exchanged[5]];
      assert.equal(matches({ ...instruction, accounts: instruction.accounts.slice(0, 17) }), false);
      assert.equal(matches({ ...instruction, accounts: [...instruction.accounts, receiverMeta] }), false);
      assert.equal(matches({ ...instruction, accounts: [...instruction.accounts, receiverMeta], data: shared }), false);
      assert.equal(matches({ ...instruction, accounts: exchanged }), false);
      for (const length of [0, 24, 31, 33]) {
        const data = new Uint8Array(length);
        data.set(instruction.data.subarray(0, length));
        assert.equal(matches({ ...instruction, data }), false, length + " data bytes");
      }
    }
  });

  test("a confirmed trade stops matching when one of its terms changes", () => {
    const launch = captureOf(LAUNCH_BUY_SHA256);
    for (const action of ACTIONS) {
      const { instruction, terms, poolData } = wholeTrade(action);
      const matchesWith = (pool: unknown, changed: unknown): boolean =>
        isConfirmedLaunchLabTrade(instruction, changed as LaunchLabConfirmedTradeTerms, pool as Uint8Array);
      const matches = (changed: unknown): boolean => matchesWith(poolData, changed);
      assert.equal(matches(terms), true);
      const changes: Record<string, unknown>[] = [
        { kind: action === "buy_exact_in" ? "sell-exact-in" : "buy-exact-in" },
        { amountIn: terms.amountIn + 1n }, { amountIn: terms.amountIn - 1n }, { amountIn: 0n },
        { amountIn: terms.minimumAmountOut, minimumAmountOut: terms.amountIn },
        { minimumAmountOut: terms.minimumAmountOut + 1n }, { minimumAmountOut: terms.minimumAmountOut - 1n }, { minimumAmountOut: 0n },
        { recipient: OTHER }, { recipient: associated(terms.recipient, terms.market.quoteMint) },
        { market: { ...terms.market, programId: RAYDIUM_LAUNCHLAB_PROGRAM_ID } },
        { market: { ...terms.market, pool: addressAt(launch, 4) } },
        { market: { ...terms.market, baseMint: addressAt(launch, 9) } },
        { market: { ...terms.market, quoteMint: terms.market.baseMint } },
        // A value of the wrong type is never read as the confirmed one.
        { kind: action }, { kind: undefined }, { amountIn: Number(terms.amountIn) }, { amountIn: String(terms.amountIn) },
        { minimumAmountOut: undefined }, { recipient: new PublicKey(terms.recipient) }, { recipient: "" }, { market: null },
      ];
      for (const [i, change] of changes.entries()) assert.equal(matches({ ...terms, ...change }), false, action + " change " + i);

      // Another pool's bytes, a closed curve, or no usable bytes: nothing can be rebuilt, so nothing is confirmed.
      for (const status of [1, 2, 9]) {
        const closed = Uint8Array.from(poolData);
        closed[17] = status;
        assert.equal(matchesWith(closed, terms), false, "pool status " + status);
      }
      for (const pool of [poolBytes(launch), new Uint8Array(429), new Uint8Array(0), Array.from(poolData), null, undefined]) {
        assert.equal(matchesWith(pool, terms), false);
      }
      for (const missing of [null, undefined, "terms", 7, {}]) assert.equal(matches(missing), false);
      const broken = Object.defineProperty({ ...terms }, "amountIn", { get() { throw new RangeError("unreadable"); } });
      assert.equal(matches(broken), false);
    }
  });

  test("only plain data can match a confirmed trade", () => {
    const { instruction, terms, poolData } = wholeTrade("sell_exact_in");
    const matches = (changed: unknown): boolean => isConfirmedLaunchLabTrade(changed as LaunchLabTradeInstruction, terms, poolData);
    const { accounts, data } = instruction;
    const withFirst = (meta: unknown): unknown => ({ ...instruction, accounts: [meta, ...accounts.slice(1)] });

    class Metas extends Array<unknown> {}
    class Bytes extends Uint8Array {}
    const lyingLength = Object.defineProperty(Uint8Array.from(data), "length", { value: 8 });
    const borrowed = Object.create(Uint8Array.prototype, Object.getOwnPropertyDescriptors({ ...data })) as unknown;
    const wide = Object.setPrototypeOf(Uint16Array.from(data), Uint8Array.prototype) as unknown;
    const listLike = Object.create(Array.prototype, Object.getOwnPropertyDescriptors<object>(accounts)) as unknown;
    const holed = [...accounts];
    delete holed[3];
    // Each of these answers the first read correctly and could give a later reader something else.
    const getter = Object.defineProperty({ ...accounts[0] }, "pubkey", { enumerable: true, get: () => accounts[0].pubkey });
    const proxied = new Proxy({ ...instruction }, {});
    const nested = withFirst(new Proxy({ ...accounts[0] }, {}));
    // structuredClone refuses a proxy, but does not look for one in these places. Every trap and getter here is counted.
    let ran = 0;
    const counting = new Proxy({}, { get: () => { ran += 1; return undefined; } });
    const laced = accounts.map((meta, i) => i === at("user_base_token") ? new Proxy({ ...meta }, counting) : meta);
    const hide = (target: object, key: PropertyKey, value: unknown): unknown =>
      Object.defineProperty(target, key, { value, enumerable: false });
    const mapped = Object.assign(Object.setPrototypeOf(new Map(), Object.prototype) as object, instruction, { accounts: laced });
    const settled = Object.assign(Object.setPrototypeOf(new Set(), Object.prototype) as object, accounts[0]);
    const turning: object = Object.defineProperty({ ...instruction }, "accounts", {
      enumerable: true, configurable: true,
      get() {
        ran += 1;
        Object.defineProperty(turning, "accounts", { value: laced });
        return accounts;
      },
    });
    const tagged = { pubkey: accounts[0].pubkey, isSigner: true, get [Symbol.toStringTag]() { ran += 1; return "Object"; } };

    const shapes: [string, unknown][] = [
      ["null", null], ["undefined", undefined], ["text", "instruction"], ["empty", {}],
      ["extra field", { ...instruction, lookupTables: [] }],
      ["symbol field", { ...instruction, [Symbol("extra")]: 1 }],
      ["extra account field", withFirst({ ...accounts[0], note: "" })],
      ["renamed field", withFirst({ pubkey: accounts[0].pubkey, isSigner: true, writable: true })],
      ["missing account", withFirst(undefined)],
      ["truthy flag", withFirst({ ...accounts[0], isSigner: 1 })],
      ["key object", withFirst({ ...accounts[0], pubkey: new PublicKey(accounts[0].pubkey) })],
      ["inherited fields", Object.create(instruction)],
      ["instruction prototype", Object.setPrototypeOf({ ...instruction }, null)],
      ["array subclass", { ...instruction, accounts: Metas.from(accounts) }],
      ["array-like object", { ...instruction, accounts: listLike }],
      ["array with a hole", { ...instruction, accounts: holed }],
      ["plain data array", { ...instruction, data: Array.from(data) }],
      ["data subclass", { ...instruction, data: Bytes.from(data) }],
      ["Buffer data", { ...instruction, data: Buffer.from(data) }],
      ["data with its own length", { ...instruction, data: lyingLength }],
      ["borrowed prototype", { ...instruction, data: borrowed }],
      ["wide data", { ...instruction, data: wide }],
      ["getter", withFirst(getter)], ["proxy", proxied], ["nested proxy", nested],
      ["hidden accounts with a proxy", hide({ ...instruction }, "accounts", laced)],
      ["hidden account that is a proxy", { ...instruction, accounts: hide([...accounts], at("user_base_token"), laced[at("user_base_token")]) }],
      ["hidden signer flag", withFirst(hide({ ...accounts[0] }, "isSigner", true))],
      ["Map with the fields and a proxy", mapped], ["Set with the fields", withFirst(settled)],
      ["getter that turns into a proxy", turning], ["tag getter", withFirst(tagged)],
    ];
    assert.deepEqual(shapes.filter(([, shape]) => matches(shape)).map(([name]) => name), []);
    assert.equal(ran, 0, "the comparison ran code of the object it checks");
    assert.equal(matches(instruction), true);
    // Frozen data is plain data, and the comparison changes nothing.
    const frozen = Object.freeze({ ...instruction, accounts: Object.freeze(accounts.map(meta => Object.freeze({ ...meta }))) });
    assert.equal(matches(frozen), true);
    assert.deepEqual(wholeTrade("sell_exact_in").instruction, instruction);
  });
});
