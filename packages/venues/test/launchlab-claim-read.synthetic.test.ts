import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { findAssociatedTokenAddress, PublicKey } from "@bark/solana";
import type { RpcAccountInfo } from "@bark/solana";
import {
  LAUNCHLAB_FEE_VAULT_SEEDS,
  launchLabFeeVaultAddresses,
  LaunchLabClaimReadError,
  readLaunchLabClaimBalance,
} from "../src/launchlab-claim-read.js";
import type {
  LaunchLabClaimRead,
  LaunchLabClaimReadErrorCode,
  LaunchLabClaimReadPort,
  LaunchLabClaimReadRequest,
  LaunchLabFeeVaultKind,
  LaunchLabVaultRead,
} from "../src/launchlab-claim-read.js";
import {
  buildLaunchLabBuyExactIn,
  LAUNCHLAB_DEVNET_PROGRAM_ID,
  LAUNCHLAB_DOCS_COMMIT,
  LAUNCHLAB_TRADE_ACCOUNT_ROLES,
  LAUNCHLAB_TRADE_SEEDS,
} from "../src/launchlab-trade-ix.js";
import { RAYDIUM_LAUNCHLAB_PROGRAM_ID } from "../src/raydium-launchlab.js";

// Two kinds of input:
// - RECORDED: the eight fee vaults below, read once from devnet.
// - RECORDED: the pool bytes, from recordedDir on disk.
// - SYNTHETIC: ports, mutated vault bytes and one made-up mint.

// RECORDED. One getMultipleAccounts read (base64) of all eight vaults.
// So all come from one bank: finalized slot 534399145.
// Read from the public devnet RPC after checking its genesis hash.
// Read on 2026-12-18 at 11:02:46 UTC.
// Each row keeps the whole account data and the lamports. All eight are SPL Token accounts of 165 bytes.
const RECORDED = {
  cluster: "devnet",
  genesisHash: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
  commitment: "finalized",
  slot: 534399145,
  vaults: [
    { pool: "buy", kind: "creator", derivation: "current", address: "GEzyjxQFFsjkE1u8P5JTZUpmWNQMQZSiFwYKsEFHVkjz", lamports: 754475,
      dataHex: "069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f000000000019161e80b35724b4445279370089073e4d9d623be3453936b4a765dfbc3ee0e06000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001010000002b830b00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000" },
    { pool: "buy", kind: "creator", derivation: "legacy", address: "GKwXxr5pTiE3DTxJgijevBvLCYMRp57TDwr9cCVVi2uE", lamports: 1488440,
      dataHex: "069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f000000000019161e80b35724b4445279370089073e4d9d623be3453936b4a765dfbc3ee0e060000000000000000000000000000000000000000000000000000000000000000000000000000000000000000010100000038b61600000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000" },
    { pool: "buy", kind: "platform", derivation: "current", address: "2sXcd1g8aCexHaGrTNQLvcqeSdfNfMjJqBiPJ1rU5KVh", lamports: 67878183,
      dataHex: "069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f000000000017b6a14604c2f1079c8c11e3bfdd80644ef3480c9e60a39d6a5aa3abd9af28d44fc3900040000000000000000000000000000000000000000000000000000000000000000000000000000000001010000002b830b00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000" },
    { pool: "buy", kind: "platform", derivation: "legacy", address: "83XurUfQhTAWFSqHVQBNDYSgUnHP3RGTuNHbVXp44Wxi", lamports: 9104496653,
      dataHex: "069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f000000000017b6a14604c2f1079c8c11e3bfdd80644ef3480c9e60a39d6a5aa3abd9af28d44d5e1941e02000000000000000000000000000000000000000000000000000000000000000000000000000000010100000038b61600000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000" },
    { pool: "launch", kind: "creator", derivation: "current", address: "GGMb942mdQgx48XCUTQUsXpkVBTUF9LCwvDt7y7vUPRZ", lamports: 754475,
      dataHex: "069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f000000000019161e80b35724b4445279370089073e4d9d623be3453936b4a765dfbc3ee0e06000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001010000002b830b00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000" },
    { pool: "launch", kind: "creator", derivation: "legacy", address: "5ych6xSpZBcqiqTxcgnBmLJ6kRubsCyJoA8zy6n7nGrB", lamports: 6727189,
      dataHex: "069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f000000000019161e80b35724b4445279370089073e4d9d623be3453936b4a765dfbc3ee0e06ddef4f0000000000000000000000000000000000000000000000000000000000000000000000000000000000010100000038b61600000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000" },
    { pool: "launch", kind: "platform", derivation: "current", address: "AzuWNRVzQPtmeVPHCuKpFXn7HtdDsrCVvbino71Mcv7V", lamports: 35256570,
      dataHex: "069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f000000000017b6a14604c2f1079c8c11e3bfdd80644ef3480c9e60a39d6a5aa3abd9af28d44cf750e020000000000000000000000000000000000000000000000000000000000000000000000000000000001010000002b830b00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000" },
    { pool: "launch", kind: "platform", derivation: "legacy", address: "C9KxgZFeFiB7ZwV6p4uoh4NeRprn1REVKeQk3qWpXFpT", lamports: 108395823918,
      dataHex: "069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f000000000017b6a14604c2f1079c8c11e3bfdd80644ef3480c9e60a39d6a5aa3abd9af28d443ee5c53c190000000000000000000000000000000000000000000000000000000000000000000000000000000101000000f01d1f00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000" },
  ],
} as const;

type PoolName = "buy" | "launch";
type RecordedVault = (typeof RECORDED.vaults)[number];

const recordedDir = join(process.cwd(), "packages/frontier-solana/test/fixtures/recorded/devnet");
const readRecorded = (name: string): unknown => JSON.parse(readFileSync(join(recordedDir, name), "utf8"));

interface ByteCapture {
  transactionSha256: string;
  accounts: { kind: string; dataHex: string }[];
  instructionAccounts: { position: number; address: string }[];
  feeVaultDerivation: string[];
  amountIn: string;
  minimumAmountOut: string;
  shareFeeRate: string;
}

const bytesCapture = readRecorded("launchlab-account-bytes.recorded.json") as { cluster: string; transactions: ByteCapture[] };
const buyLocator = readRecorded("raydium-buy-exact-in.json") as { transactionSha256: string };
// The launch buy, as in launchlab-trade-ix.synthetic.test.ts.
const LAUNCH_BUY_SHA256 = "sha256:40cad4d4fe6d3e07b77ed251c127678196526694254c12a5e4c33047dd20af04";

interface RecordedPool {
  capture: ByteCapture;
  pool: Buffer;
  creator: string;
  platform: string;
  quoteMint: string;
}

/** PoolState fields at their IDL offsets, read here without the modules under test. */
function poolOf(name: PoolName): RecordedPool {
  const sha = name === "buy" ? buyLocator.transactionSha256 : LAUNCH_BUY_SHA256;
  const found = bytesCapture.transactions.filter(tx => tx.transactionSha256 === sha);
  assert.equal(found.length, 1);
  const pool = Buffer.from(found[0].accounts.filter(account => account.kind === "pool_state")[0].dataHex, "hex");
  assert.equal(pool.length, 429);
  const at = (offset: number): string => new PublicKey(pool.subarray(offset, offset + 32)).toBase58();
  return { capture: found[0], pool, creator: at(333), platform: at(173), quoteMint: at(237) };
}

function addressAt(capture: ByteCapture, position: number): string {
  const found = capture.instructionAccounts.filter(row => row.position === position);
  assert.equal(found.length, 1);
  return found[0].address;
}

const SPL_TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const SYSTEM = "11111111111111111111111111111111";
const WSOL = "So11111111111111111111111111111111111111112";
const U64_MAX = 0xffff_ffff_ffff_ffffn;
// A made-up quote mint that is not wrapped SOL. Nothing reads it from any network.
const OTHER_MINT = new PublicKey(new Uint8Array(32).fill(7)).toBase58();

function requestOf(pool: RecordedPool, kind: LaunchLabFeeVaultKind, quoteMint = pool.quoteMint): LaunchLabClaimReadRequest {
  return { programId: LAUNCHLAB_DEVNET_PROGRAM_ID, kind, owner: kind === "creator" ? pool.creator : pool.platform, quoteMint };
}

function rowOf(pool: PoolName, kind: LaunchLabFeeVaultKind, derivation: "current" | "legacy"): RecordedVault {
  const found = RECORDED.vaults.filter(row => row.pool === pool && row.kind === kind && row.derivation === derivation);
  assert.equal(found.length, 1);
  return found[0];
}

const vaultBytes = (row: RecordedVault): Buffer => Buffer.from(row.dataHex, "hex");

function accountOf(data: Uint8Array, lamports: number, overrides: Partial<RpcAccountInfo> = {}): RpcAccountInfo {
  // rentEpoch is u64::MAX on chain, so 2^64 as a JSON number. Nothing here reads it.
  return { data: [Buffer.from(data).toString("base64"), "base64"], executable: false, lamports, owner: SPL_TOKEN,
    rentEpoch: 2 ** 64, space: data.length, ...overrides };
}

const recordedAccount = (row: RecordedVault): RpcAccountInfo => accountOf(vaultBytes(row), row.lamports);

interface FakePort extends LaunchLabClaimReadPort {
  readonly calls: string[];
}

/** Serves fixed answers by address and null for any other address. Records each read in order. */
function portOf(answers: Readonly<Record<string, unknown>>): FakePort {
  const calls: string[] = [];
  return {
    calls,
    getAccountInfo(address: string): Promise<RpcAccountInfo | null> {
      calls.push(address);
      return Promise.resolve((Object.hasOwn(answers, address) ? answers[address] : null) as RpcAccountInfo | null);
    },
  };
}

/** The chain as recorded: all eight vaults at their own addresses. */
function recordedPort(): FakePort {
  return portOf(Object.fromEntries(RECORDED.vaults.map(row => [row.address, recordedAccount(row)])));
}

/** Serves one request's two vaults with the given answers. */
function vaultPort(request: LaunchLabClaimReadRequest, current: unknown, legacy: unknown): FakePort {
  const addresses = launchLabFeeVaultAddresses(request);
  return portOf({ [addresses.current]: current, [addresses.legacy]: legacy });
}

/** A copy of `data` with `bytes` written at `offset`. */
function written(data: Uint8Array, offset: number, bytes: Uint8Array): Buffer {
  const copy = Buffer.from(data);
  copy.set(bytes, offset);
  return copy;
}

function u64Bytes(value: bigint): Buffer {
  const out = Buffer.alloc(8);
  out.writeBigUInt64LE(value);
  return out;
}

/** A vault of OTHER_MINT holding `amount`. Not native, so no rent reserve. */
function nonNative(data: Uint8Array, amount: bigint): Buffer {
  const copy = written(written(data, 0, new PublicKey(OTHER_MINT).toBytes()), 64, u64Bytes(amount));
  copy.fill(0, 109, 121);
  return copy;
}

/** The expected vault readings, current then legacy, for one request. */
function readings(request: LaunchLabClaimReadRequest, current: object, legacy: object): LaunchLabVaultRead[] {
  const addresses = launchLabFeeVaultAddresses(request);
  return [
    { derivation: "current", address: addresses.current, ...current } as LaunchLabVaultRead,
    { derivation: "legacy", address: addresses.legacy, ...legacy } as LaunchLabVaultRead,
  ];
}

const printable = (value: unknown): string => JSON.stringify(value, (_, item: unknown) => typeof item === "bigint" ? String(item) : item);

/** An unknown or unavailable answer with this reason, and no amount at the top. */
function notObserved(result: LaunchLabClaimRead, state: "unknown" | "unavailable", reason: string): void {
  assert.equal(result.state, state, printable(result));
  assert.equal((result as { reason?: unknown }).reason, reason, printable(result));
  assert.equal("amount" in result || "claimable" in result, false, "a balance that is not observed carries no amount");
}

async function amountOf(pending: Promise<LaunchLabClaimRead>): Promise<bigint> {
  const result = await pending;
  assert.equal(result.state, "observed", printable(result));
  return result.state === "observed" ? result.amount : -1n;
}

const programBytes = new PublicKey(LAUNCHLAB_DEVNET_PROGRAM_ID).toBytes();

/**
 * The bump at which these seeds give the address, or undefined.
 * The hash is written out here, apart from shared code.
 * So a wrong seed cannot pass through both.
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

/** A buy on the recorded pool, as the trade builder test makes it. The payer is made up, and the accounts are its own. */
function buyOn(pool: RecordedPool) {
  const payer = new PublicKey(new Uint8Array(32).fill(1));
  const baseMint = new PublicKey(pool.pool.subarray(205, 237));
  return buildLaunchLabBuyExactIn({
    programId: LAUNCHLAB_DEVNET_PROGRAM_ID,
    payer: payer.toBase58(),
    pool: addressAt(pool.capture, 4),
    poolData: pool.pool,
    userBaseToken: findAssociatedTokenAddress(payer, baseMint).address.toBase58(),
    userQuoteToken: findAssociatedTokenAddress(payer, new PublicKey(pool.quoteMint)).address.toBase58(),
    amountIn: BigInt(pool.capture.amountIn),
    minimumAmountOut: BigInt(pool.capture.minimumAmountOut),
    shareFeeRate: BigInt(pool.capture.shareFeeRate),
  });
}

const roleAt = (name: string): number => LAUNCHLAB_TRADE_ACCOUNT_ROLES.map(row => row.role as string).indexOf(name);

describe("LaunchLab fee vault claim balances (devnet, read only)", () => {
  test("derives the recorded vaults, current ones as the trade builder does", () => {
    assert.equal(bytesCapture.cluster, "devnet");
    assert.deepEqual([RECORDED.cluster, RECORDED.commitment, RECORDED.vaults.length], ["devnet", "finalized", 8]);
    for (const name of ["buy", "launch"] as const) {
      const pool = poolOf(name);
      assert.equal(pool.quoteMint, WSOL);
      const ix = buyOn(pool);
      for (const kind of ["creator", "platform"] as const) {
        const addresses = launchLabFeeVaultAddresses(requestOf(pool, kind));
        assert.equal(rowOf(name, kind, "current").address, addresses.current);
        assert.equal(rowOf(name, kind, "legacy").address, addresses.legacy);
        // The trade builder pays this fee into the current vault.
        assert.equal(ix.accounts[roleAt(kind + "_fee_vault")].pubkey, addresses.current);

        // The same addresses from the documented seeds, hashed here.
        const owner = new PublicKey(requestOf(pool, kind).owner).toBytes();
        const quote = new PublicKey(pool.quoteMint).toBytes();
        assert.notEqual(bumpFor(addresses.current, kind + "_fee_vault_seed", owner, quote), undefined, "current");
        assert.notEqual(bumpFor(addresses.legacy, owner, quote), undefined, "legacy");
        assert.notEqual(bumpFor(addresses.authority, kind + "_fee_vault_auth_seed"), undefined, "authority");
        assert.equal(bumpFor(addresses.current, owner, quote), undefined, "the current vault is not the legacy one");

        // On chain both are token accounts of the quote mint. That authority owns their tokens.
        for (const derivation of ["current", "legacy"] as const) {
          const data = vaultBytes(rowOf(name, kind, derivation));
          assert.equal(new PublicKey(data.subarray(0, 32)).toBase58(), pool.quoteMint);
          assert.equal(new PublicKey(data.subarray(32, 64)).toBase58(), addresses.authority);
        }
      }
      // The recorded trades passed these vaults: the current ones in the buy, the legacy ones in the launch buy.
      const derivation = name === "buy" ? "current" : "legacy";
      assert.deepEqual(pool.capture.feeVaultDerivation, name === "buy" ? ["prefixed", "prefixed"] : ["legacy", "legacy"]);
      assert.equal(addressAt(pool.capture, 16), launchLabFeeVaultAddresses(requestOf(pool, "platform"))[derivation]);
      assert.equal(addressAt(pool.capture, 17), launchLabFeeVaultAddresses(requestOf(pool, "creator"))[derivation]);
    }
  });

  test("observed 0: both recorded vaults of one creator are empty", async () => {
    const request = requestOf(poolOf("buy"), "creator");
    const port = recordedPort();
    assert.deepEqual(await readLaunchLabClaimBalance(port, request), {
      state: "observed",
      amount: 0n,
      claimable: 0n,
      vaults: readings(request, { state: "observed", amount: 0n }, { state: "observed", amount: 0n }),
    });
    const addresses = launchLabFeeVaultAddresses(request);
    assert.deepEqual(port.calls, [addresses.legacy, addresses.current], "two reads, the legacy vault first");
  });

  test("observed above 0: platform fees at both addresses add up", async () => {
    const cases = [
      ["buy", 67_123_708n, 9_103_008_213n],
      ["launch", 34_502_095n, 108_393_784_638n],
    ] as const;
    for (const [name, current, legacy] of cases) {
      const request = requestOf(poolOf(name), "platform");
      assert.deepEqual(await readLaunchLabClaimBalance(recordedPort(), request), {
        state: "observed",
        amount: current + legacy,
        // The deployed program claims from the current vault only.
        claimable: current,
        vaults: readings(request, { state: "observed", amount: current }, { state: "observed", amount: legacy }),
      });
    }
  });

  test("an empty current vault is not the balance; legacy counts, but no claim reaches it", async () => {
    // Recorded on devnet: this creator holds 0 at the current address. Its fees sit at the legacy one.
    const request = requestOf(poolOf("launch"), "creator");
    const current = rowOf("launch", "creator", "current");
    const legacy = rowOf("launch", "creator", "legacy");
    assert.deepEqual([vaultBytes(current).readBigUInt64LE(64), vaultBytes(legacy).readBigUInt64LE(64)], [0n, 5_238_749n]);
    assert.deepEqual(await readLaunchLabClaimBalance(recordedPort(), request), {
      state: "observed",
      amount: 5_238_749n,
      claimable: 0n,
      vaults: readings(request, { state: "observed", amount: 0n }, { state: "observed", amount: 5_238_749n }),
    });
    // After MigrateFeeVault the current vault holds the balance and the legacy one is closed.
    const moved = accountOf(written(vaultBytes(current), 64, u64Bytes(5_238_749n)), current.lamports + 5_238_749);
    assert.deepEqual(await readLaunchLabClaimBalance(vaultPort(request, moved, null), request), {
      state: "observed",
      amount: 5_238_749n,
      claimable: 5_238_749n,
      vaults: readings(request, { state: "observed", amount: 5_238_749n }, { state: "absent" }),
    });
  });

  test("a missing account is unavailable, never 0", async () => {
    const pool = poolOf("buy");
    for (const kind of ["creator", "platform"] as const) {
      const request = requestOf(pool, kind);
      const result = await readLaunchLabClaimBalance(portOf({}), request);
      notObserved(result, "unavailable", "no-fee-vault");
      assert.deepEqual(result.vaults, readings(request, { state: "absent" }, { state: "absent" }));
    }
    // A made-up owner or another mint names no existing vault. That is not an empty balance.
    const nobody = new PublicKey(new Uint8Array(32).fill(9)).toBase58();
    for (const request of [{ ...requestOf(pool, "creator"), owner: nobody }, requestOf(pool, "creator", OTHER_MINT)]) {
      notObserved(await readLaunchLabClaimBalance(recordedPort(), request), "unavailable", "no-fee-vault");
    }
    // The legacy seeds name no kind. A mixed kind or owner then reaches the wrong legacy vault.
    // Its authority differs, so the read stops and counts nothing.
    const mixed: LaunchLabClaimReadRequest[] = [
      { ...requestOf(pool, "creator"), kind: "platform" },
      { ...requestOf(pool, "platform"), kind: "creator" },
      { ...requestOf(pool, "creator"), owner: poolOf("launch").platform },
    ];
    for (const request of mixed) {
      const result = await readLaunchLabClaimBalance(recordedPort(), request);
      notObserved(result, "unknown", "wrong-authority");
      assert.deepEqual(result.vaults.map(vault => vault.state), ["absent", "unknown"]);
    }

    // One checked vault proves the inputs right. So an empty address beside it holds nothing.
    const request = requestOf(pool, "platform");
    const current = recordedAccount(rowOf("buy", "platform", "current"));
    const legacy = recordedAccount(rowOf("buy", "platform", "legacy"));
    assert.deepEqual(await readLaunchLabClaimBalance(vaultPort(request, current, null), request), {
      state: "observed",
      amount: 67_123_708n,
      claimable: 67_123_708n,
      vaults: readings(request, { state: "observed", amount: 67_123_708n }, { state: "absent" }),
    });
    assert.deepEqual(await readLaunchLabClaimBalance(vaultPort(request, null, legacy), request), {
      state: "observed",
      amount: 9_103_008_213n,
      claimable: 0n,
      vaults: readings(request, { state: "absent" }, { state: "observed", amount: 9_103_008_213n }),
    });
  });

  test("an account the SPL Token program does not own is unknown", async () => {
    const request = requestOf(poolOf("launch"), "creator");
    const good = recordedAccount(rowOf("launch", "creator", "legacy"));
    const cases: [Partial<RpcAccountInfo>, string][] = [
      [{ owner: SYSTEM }, "wrong-owner"],
      [{ owner: LAUNCHLAB_DEVNET_PROGRAM_ID }, "wrong-owner"],
      [{ owner: RAYDIUM_LAUNCHLAB_PROGRAM_ID }, "wrong-owner"],
      [{ owner: SPL_TOKEN.toLowerCase() }, "wrong-owner"],
      [{ owner: "" }, "wrong-owner"],
      [{ executable: true }, "wrong-owner"],
      [{ owner: TOKEN_2022 }, "unqualified-token-program"],
    ];
    for (const [overrides, reason] of cases) {
      // At either address, a bad vault stops the read. A good vault beside it changes nothing.
      for (const where of ["current", "legacy"] as const) {
        const bad = { ...good, ...overrides };
        const port = where === "current" ? vaultPort(request, bad, good) : vaultPort(request, good, bad);
        const result = await readLaunchLabClaimBalance(port, request);
        notObserved(result, "unknown", reason);
        assert.deepEqual(result.vaults.map(vault => vault.state), where === "current" ? ["unknown", "observed"] : ["observed", "unknown"]);
      }
    }
  });

  test("data that is not 165 bytes is unknown", async () => {
    const request = requestOf(poolOf("launch"), "creator");
    const row = rowOf("launch", "creator", "legacy");
    const data = vaultBytes(row);
    // 170 bytes: the base account plus a Token-2022 style tail.
    const longer = Buffer.concat([data, Uint8Array.of(2, 0, 0, 0, 0)]);
    const cases: RpcAccountInfo[] = [
      accountOf(data.subarray(0, 164), row.lamports),
      accountOf(Buffer.concat([data, Uint8Array.of(0)]), row.lamports),
      accountOf(new Uint8Array(0), row.lamports),
      accountOf(longer, row.lamports),
      accountOf(data, row.lamports, { space: 166 }),
      accountOf(data, row.lamports, { space: 0 }),
      accountOf(data.subarray(0, 164), row.lamports, { space: 165 }),
      // Longer data whose size field says 165, or is left out. The data length alone must stop it.
      accountOf(longer, row.lamports, { space: 165 }),
      accountOf(longer, row.lamports, { space: undefined }),
      accountOf(Buffer.concat([data, Uint8Array.of(0)]), row.lamports, { space: undefined }),
    ];
    for (const account of cases) {
      notObserved(await readLaunchLabClaimBalance(vaultPort(request, null, account), request), "unknown", "bad-data-length");
    }
    // A node may leave the size out. The data length alone then decides.
    const { space: _unused, ...sizeLeftOut } = accountOf(data, row.lamports);
    assert.equal(await amountOf(readLaunchLabClaimBalance(vaultPort(request, null, sizeLeftOut), request)), 5_238_749n);
  });

  test("a vault of another mint or authority is unknown", async () => {
    const pool = poolOf("buy");
    const creator = requestOf(pool, "creator");
    const platform = requestOf(pool, "platform");
    const creatorRow = rowOf("buy", "creator", "current");
    const creatorVault = recordedAccount(creatorRow);
    const platformVault = recordedAccount(rowOf("buy", "platform", "current"));
    // Platform vault bytes at a creator address, and the reverse. The two authorities differ.
    notObserved(await readLaunchLabClaimBalance(vaultPort(creator, platformVault, null), creator), "unknown", "wrong-authority");
    notObserved(await readLaunchLabClaimBalance(vaultPort(platform, null, creatorVault), platform), "unknown", "wrong-authority");
    // The pool vaults' authority owns no fee vault, and neither does any other key.
    const poolAuthority = new PublicKey(buyOn(pool).accounts[roleAt("authority")].pubkey).toBytes();
    for (const owner of [poolAuthority, new Uint8Array(32).fill(9)]) {
      const account = accountOf(written(vaultBytes(creatorRow), 32, owner), creatorRow.lamports);
      notObserved(await readLaunchLabClaimBalance(vaultPort(creator, account, null), creator), "unknown", "wrong-authority");
    }
    // Another mint: one flipped bit in the vault. Or a request for another quote mint.
    const flipped = written(vaultBytes(creatorRow), 5, Uint8Array.of(vaultBytes(creatorRow)[5] ^ 1));
    notObserved(await readLaunchLabClaimBalance(vaultPort(creator, accountOf(flipped, creatorRow.lamports), null), creator),
      "unknown", "wrong-mint");
    const other = requestOf(pool, "creator", OTHER_MINT);
    notObserved(await readLaunchLabClaimBalance(vaultPort(other, creatorVault, null), other), "unknown", "wrong-mint");
  });

  test("state byte and COption tags follow the token program", async () => {
    const request = requestOf(poolOf("launch"), "creator");
    const row = rowOf("launch", "creator", "legacy");
    const data = vaultBytes(row);
    const read = (bytes: Uint8Array): Promise<LaunchLabClaimRead> =>
      readLaunchLabClaimBalance(vaultPort(request, null, accountOf(bytes, row.lamports)), request);
    // AccountState: 0 uninitialized, 1 initialized, 2 frozen. Nothing above 2 unpacks.
    notObserved(await read(written(data, 108, Uint8Array.of(0))), "unknown", "not-token-account");
    notObserved(await read(written(data, 108, Uint8Array.of(2))), "unknown", "frozen");
    for (const status of [3, 4, 255]) notObserved(await read(written(data, 108, Uint8Array.of(status))), "unknown", "not-token-account");
    // A COption tag is a u32 that is 0 or 1; anything else fails to unpack.
    for (const offset of [72, 109, 129]) {
      for (const tag of [[2, 0, 0, 0], [1, 1, 0, 0], [0, 0, 0, 1], [255, 255, 255, 255]]) {
        notObserved(await read(written(data, offset, Uint8Array.from(tag))), "unknown", "not-token-account");
      }
    }
    // A set delegate or close authority leaves the account valid. The amount is still the balance.
    for (const offset of [72, 129]) assert.equal(await amountOf(read(written(data, offset, Uint8Array.of(1, 0, 0, 0)))), 5_238_749n);
    // Wrapped SOL is always native, and no other mint ever is.
    notObserved(await read(written(data, 109, Uint8Array.of(0, 0, 0, 0))), "unknown", "not-token-account");
    const other = requestOf(poolOf("launch"), "creator", OTHER_MINT);
    const plain = nonNative(data, 42n);
    assert.equal(await amountOf(readLaunchLabClaimBalance(vaultPort(other, accountOf(plain, 2_039_280), null), other)), 42n);
    const flagged = accountOf(written(plain, 109, Uint8Array.of(1, 0, 0, 0)), 2_039_280);
    notObserved(await readLaunchLabClaimBalance(vaultPort(other, flagged, null), other), "unknown", "not-token-account");
  });

  test("an amount the account cannot hold is oversized, never a balance", async () => {
    const request = requestOf(poolOf("launch"), "creator");
    const row = rowOf("launch", "creator", "legacy");
    const data = vaultBytes(row);
    // Recorded: lamports are exactly the amount plus the rent reserve.
    assert.equal(data.readBigUInt64LE(64) + data.readBigUInt64LE(113), BigInt(row.lamports));
    const read = (bytes: Uint8Array, lamports: number = row.lamports): Promise<LaunchLabClaimRead> =>
      readLaunchLabClaimBalance(vaultPort(request, null, accountOf(bytes, lamports)), request);
    // One unit past what the lamports cover, from each side, and the largest u64.
    notObserved(await read(written(data, 64, u64Bytes(5_238_750n))), "unknown", "oversized-amount");
    notObserved(await read(written(data, 113, u64Bytes(1_488_441n))), "unknown", "oversized-amount");
    notObserved(await read(data, row.lamports - 1), "unknown", "oversized-amount");
    notObserved(await read(written(data, 64, u64Bytes(U64_MAX))), "unknown", "oversized-amount");
    notObserved(await read(written(data, 113, u64Bytes(U64_MAX))), "unknown", "oversized-amount");
    // Exactly covered passes. Unsynced extra lamports are not part of the token amount.
    assert.equal(await amountOf(read(data)), 5_238_749n);
    assert.equal(await amountOf(read(data, row.lamports + 1_000_000)), 5_238_749n);
    assert.equal(await amountOf(read(written(data, 64, u64Bytes(0n)), 1_488_440)), 0n);

    // Not native: no lamport bound. Only the u64 range bounds each vault and the sum.
    const other = requestOf(poolOf("launch"), "creator", OTHER_MINT);
    const holding = (amount: bigint): RpcAccountInfo => accountOf(nonNative(data, amount), 2_039_280);
    assert.equal(await amountOf(readLaunchLabClaimBalance(vaultPort(other, holding(U64_MAX), null), other)), U64_MAX);
    assert.equal(await amountOf(readLaunchLabClaimBalance(vaultPort(other, holding(U64_MAX - 1n), holding(1n)), other)), U64_MAX);
    const over = await readLaunchLabClaimBalance(vaultPort(other, holding(2n ** 63n), holding(2n ** 63n)), other);
    notObserved(over, "unknown", "oversized-amount");
    assert.deepEqual(over.vaults, readings(other, { state: "observed", amount: 2n ** 63n }, { state: "observed", amount: 2n ** 63n }));
  });

  test("malformed, negative or unparsable answers are unavailable", async () => {
    const request = requestOf(poolOf("launch"), "creator");
    const row = rowOf("launch", "creator", "legacy");
    const good = recordedAccount(row);
    const text = good.data[0];
    const answers: unknown[] = [
      undefined, 0, "account", true, [], [good],
      { ...good, data: undefined },
      { ...good, data: text },
      { ...good, data: [text] },
      { ...good, data: [text, "base64", "extra"] },
      { ...good, data: [vaultBytes(row).toString("hex"), "hex"] },
      { ...good, data: [text, "base58"] },
      { ...good, data: [text, "base64+zstd"] },
      { ...good, data: [text + "!", "base64"] },
      { ...good, data: [text.slice(0, -1), "base64"] },
      { ...good, data: [" " + text, "base64"] },
      { ...good, data: [text.slice(0, 100) + "\n" + text.slice(100), "base64"] },
      // jsonParsed, with a negative amount string. Not a base64 account, so none of its numbers are read.
      { ...good, data: { program: "spl-token", parsed: { info: { tokenAmount: { amount: "-5", decimals: 9 } } } } },
      { ...good, owner: undefined },
      { ...good, owner: 7 },
      { ...good, executable: "false" },
      { ...good, executable: undefined },
      { ...good, lamports: -1 },
      { ...good, lamports: 1.5 },
      { ...good, lamports: 2 ** 53 },
      { ...good, lamports: "6727189" },
      { ...good, lamports: Number.NaN },
      { ...good, lamports: 6_727_189n },
      { ...good, space: -1 },
      { ...good, space: 165.5 },
      { ...good, space: "165" },
      { ...good, space: null },
    ];
    for (const answer of answers) {
      for (const where of ["current", "legacy"] as const) {
        const port = where === "current" ? vaultPort(request, answer, good) : vaultPort(request, good, answer);
        notObserved(await readLaunchLabClaimBalance(port, request), "unavailable", "malformed-response");
      }
    }
  });

  test("a failed read is unavailable, even next to an empty vault", async () => {
    const request = requestOf(poolOf("buy"), "creator");
    const addresses = launchLabFeeVaultAddresses(request);
    const empty = recordedAccount(rowOf("buy", "creator", "current"));
    const detail = "read failed at rpc.invalid/private-path-7";
    for (const mode of ["throw", "reject"] as const) {
      for (const failAt of [addresses.legacy, addresses.current]) {
        const calls: string[] = [];
        const port: LaunchLabClaimReadPort = {
          getAccountInfo(address: string): Promise<RpcAccountInfo | null> {
            calls.push(address);
            if (address !== failAt) return Promise.resolve(empty);
            if (mode === "throw") throw new Error(detail);
            return Promise.reject(new Error(detail));
          },
        };
        const result = await readLaunchLabClaimBalance(port, request);
        // The other vault reads 0; the unread one may hold fees.
        notObserved(result, "unavailable", "read-failed");
        assert.deepEqual(calls, [addresses.legacy, addresses.current], "both reads are still made");
        assert.deepEqual(result.vaults.map(vault => vault.state), failAt === addresses.current ? ["unavailable", "observed"] : ["observed", "unavailable"]);
        assert.equal(printable(result).includes("private-path"), false, "the error text is dropped");
      }
    }
  });

  test("unknown outranks unavailable, then the current vault comes first", async () => {
    const request = requestOf(poolOf("launch"), "creator");
    const good = recordedAccount(rowOf("launch", "creator", "legacy"));
    const cases: [unknown, unknown, string, string][] = [
      [{ ...good, owner: SYSTEM }, undefined, "unknown", "wrong-owner"],
      [undefined, { ...good, owner: SYSTEM }, "unknown", "wrong-owner"],
      [{ ...good, owner: SYSTEM }, { ...good, owner: TOKEN_2022 }, "unknown", "wrong-owner"],
      [{ ...good, owner: TOKEN_2022 }, { ...good, owner: SYSTEM }, "unknown", "unqualified-token-program"],
      [undefined, null, "unavailable", "malformed-response"],
    ];
    for (const [current, legacy, state, reason] of cases) {
      notObserved(await readLaunchLabClaimBalance(vaultPort(request, current, legacy), request), state as "unknown", reason);
    }
  });

  test("legacy first: a migration between the reads never drops a balance", async () => {
    // MigrateFeeVault moves the legacy balance into the current vault and closes the legacy one, all at once.
    const request = requestOf(poolOf("launch"), "creator");
    const addresses = launchLabFeeVaultAddresses(request);
    const current = rowOf("launch", "creator", "current");
    const before: Record<string, RpcAccountInfo | null> = {
      [addresses.current]: recordedAccount(current),
      [addresses.legacy]: recordedAccount(rowOf("launch", "creator", "legacy")),
    };
    const after: Record<string, RpcAccountInfo | null> = {
      [addresses.current]: accountOf(written(vaultBytes(current), 64, u64Bytes(5_238_749n)), current.lamports + 5_238_749),
      [addresses.legacy]: null,
    };
    const totals: bigint[] = [];
    // The migration lands before read number `step`: 0 before both reads, 1 between them, 2 after both.
    for (const step of [0, 1, 2]) {
      let reads = 0;
      const port: LaunchLabClaimReadPort = {
        getAccountInfo(address: string): Promise<RpcAccountInfo | null> {
          const chain = reads >= step ? after : before;
          reads += 1;
          return Promise.resolve(chain[address]);
        },
      };
      totals.push(await amountOf(readLaunchLabClaimBalance(port, request)));
    }
    // Between the reads the moved balance counts twice. A current-first read would have seen 0 there.
    assert.deepEqual(totals, [5_238_749n, 10_477_498n, 5_238_749n]);
  });

  test("refuses a bad port or request before any read", async () => {
    const pool = poolOf("buy");
    const good = requestOf(pool, "creator");
    const port = recordedPort();
    const rejects = async (target: unknown, request: unknown, code: LaunchLabClaimReadErrorCode): Promise<void> => {
      await assert.rejects(readLaunchLabClaimBalance(target as LaunchLabClaimReadPort, request as LaunchLabClaimReadRequest),
        (error: unknown) => {
          assert.ok(error instanceof LaunchLabClaimReadError, String(error));
          assert.equal(error.name, "LaunchLabClaimReadError");
          assert.equal(error.code, code, error.message);
          return true;
        });
    };
    const refuses = async (request: unknown, code: LaunchLabClaimReadErrorCode): Promise<void> => {
      await rejects(port, request, code);
      // The address helper refuses the same request at once.
      assert.throws(() => launchLabFeeVaultAddresses(request as LaunchLabClaimReadRequest),
        (error: unknown) => error instanceof LaunchLabClaimReadError && error.code === code);
    };
    const programs: unknown[] = [RAYDIUM_LAUNCHLAB_PROGRAM_ID, SYSTEM, SPL_TOKEN, " " + LAUNCHLAB_DEVNET_PROGRAM_ID,
      LAUNCHLAB_DEVNET_PROGRAM_ID.toLowerCase(), "", undefined, null, 7, new PublicKey(LAUNCHLAB_DEVNET_PROGRAM_ID)];
    for (const programId of programs) await refuses({ ...good, programId }, "wrong-program");
    for (const kind of ["Creator", "beneficiary", "", undefined, null, 1]) await refuses({ ...good, kind }, "invalid-kind");
    for (const field of ["owner", "quoteMint"] as const) {
      const values: unknown[] = ["0OIl", "1".repeat(31), "1".repeat(33), "", " " + good[field], new PublicKey(good[field]), 7, undefined];
      for (const value of values) await refuses({ ...good, [field]: value }, "invalid-address");
    }
    for (const request of [null, undefined, "request", 7]) await refuses(request, "invalid-request");
    for (const target of [null, undefined, {}, { getAccountInfo: "yes" }, "port"]) await rejects(target, good, "invalid-request");
    // The program check comes first and the message never repeats the refused value.
    await refuses({ ...good, programId: RAYDIUM_LAUNCHLAB_PROGRAM_ID, kind: "x", owner: 7 }, "wrong-program");
    await assert.rejects(readLaunchLabClaimBalance(port, { ...good, owner: "0OIl" }), (error: Error) => !error.message.includes("0OIl"));
    assert.deepEqual(port.calls, [], "nothing was read");
  });

  test("every seed is cited; current seeds are the trade builder's", () => {
    const readme = readFileSync(join(process.cwd(), "packages/venues/idl/README.md"), "utf8");
    assert.ok(readme.includes("commit `" + LAUNCHLAB_DOCS_COMMIT + "`"), "the sources are at the pinned docs commit");
    const cited = ["products/launchlab/instructions.mdx", "reference/changelog/2026-12-07-launchlab-fee-vault-migration.mdx"];
    assert.deepEqual(Object.keys(LAUNCHLAB_FEE_VAULT_SEEDS), ["creator", "platform"]);
    for (const kind of ["creator", "platform"] as const) {
      const entry = LAUNCHLAB_FEE_VAULT_SEEDS[kind];
      assert.equal(entry.current, kind === "creator" ? LAUNCHLAB_TRADE_SEEDS.creator_fee_vault : LAUNCHLAB_TRADE_SEEDS.platform_fee_vault);
      assert.equal(entry.legacy.addresses, entry.current.addresses, "the legacy seeds are the current ones without the prefix");
      assert.deepEqual(entry.current.addresses, [kind === "creator" ? "creator" : "platform_config", "quote_mint"]);
      assert.equal(entry.current.prefix, kind + "_fee_vault_seed");
      assert.equal(entry.authority.prefix, kind + "_fee_vault_auth_seed");
      for (const sources of [entry.legacy.sources, entry.authority.sources]) {
        assert.equal(sources.length, 3);
        for (const source of sources) {
          const [file, place] = source.split("#");
          assert.ok(cited.includes(file), source);
          assert.ok(place !== undefined && place.length > 0, source);
        }
      }
      assert.ok(Object.isFrozen(entry) && Object.isFrozen(entry.legacy) && Object.isFrozen(entry.authority));
      assert.ok(Object.isFrozen(entry.legacy.sources) && Object.isFrozen(entry.authority.sources));
    }
    assert.ok(Object.isFrozen(LAUNCHLAB_FEE_VAULT_SEEDS));
    assert.throws(() => { (LAUNCHLAB_FEE_VAULT_SEEDS.creator.authority as { prefix: string }).prefix = "x"; }, TypeError);
  });

  test("each byte of a recorded vault is judged as the token program would", async () => {
    // Oracle: the SPL token account rules per field. Written here from the layout, not taken from the module.
    const request = requestOf(poolOf("launch"), "creator");
    const row = rowOf("launch", "creator", "legacy");
    const base = vaultBytes(row);
    const current = recordedAccount(rowOf("launch", "creator", "current"));
    const addresses = launchLabFeeVaultAddresses(request);
    const verdict = (data: Buffer): string | bigint => {
      const status = data[108];
      const tags = [72, 109, 129].map(offset => data.readUInt32LE(offset));
      if ((status !== 1 && status !== 2) || tags.some(tag => tag > 1)) return "not-token-account";
      if (!data.subarray(0, 32).equals(base.subarray(0, 32))) return "wrong-mint";
      if (!data.subarray(32, 64).equals(base.subarray(32, 64))) return "wrong-authority";
      if (tags[1] !== 1) return "not-token-account";
      if (status === 2) return "frozen";
      const amount = data.readBigUInt64LE(64);
      return amount + data.readBigUInt64LE(113) > BigInt(row.lamports) ? "oversized-amount" : amount;
    };
    let observed = 0;
    let refused = 0;
    for (let offset = 0; offset < 165; offset += 1) {
      for (const mask of [0x01, 0x03, 0x80, 0xff]) {
        const data = written(base, offset, Uint8Array.of(base[offset] ^ mask));
        const want = verdict(data);
        const port = portOf({ [addresses.current]: current, [addresses.legacy]: accountOf(data, row.lamports) });
        const result = await readLaunchLabClaimBalance(port, request);
        if (typeof want === "bigint") {
          observed += 1;
          assert.equal(await amountOf(Promise.resolve(result)), want, "offset " + offset + " mask " + mask);
        } else {
          refused += 1;
          notObserved(result, "unknown", want);
        }
      }
    }
    // Both verdicts occur many times, so the sweep is not vacuous.
    assert.ok(observed > 200 && refused > 250, observed + " observed, " + refused + " refused");
  });

  test("reads are pure: fresh results, untouched inputs", async () => {
    const request = Object.freeze(requestOf(poolOf("buy"), "platform"));
    const answers = Object.fromEntries(RECORDED.vaults.map(row => [row.address, recordedAccount(row)]));
    const before = printable(answers);
    const first = await readLaunchLabClaimBalance(portOf(answers), request);
    const second = await readLaunchLabClaimBalance(portOf(answers), request);
    assert.deepEqual(first, second);
    assert.notEqual(first, second);
    assert.notEqual(first.vaults, second.vaults);
    assert.equal(printable(answers), before, "the port's accounts are not modified");
    assert.deepEqual(launchLabFeeVaultAddresses(request), launchLabFeeVaultAddresses({ ...request }));
  });
});
