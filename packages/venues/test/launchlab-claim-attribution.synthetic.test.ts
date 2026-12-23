import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { PublicKey } from "@bark/solana";
import type { RpcAccountInfo } from "@bark/solana";
import { attributeVaultDelta } from "../src/launchlab-claim-attribution.js";
import type {
  LaunchLabAttributionReasonCode,
  LaunchLabFeeEventInput,
  LaunchLabVaultAttribution,
  LaunchLabVaultDeltaInput,
} from "../src/launchlab-claim-attribution.js";
import { launchLabFeeVaultAddresses, readLaunchLabClaimBalance } from "../src/launchlab-claim-read.js";
import type { LaunchLabClaimRead, LaunchLabClaimReadRequest } from "../src/launchlab-claim-read.js";
import { LAUNCHLAB_DEVNET_PROGRAM_ID, LAUNCHLAB_TRADE_ACCOUNT_ROLES } from "../src/launchlab-trade-ix.js";
import { RAYDIUM_LAUNCHLAB_PROGRAM_ID } from "../src/raydium-launchlab.js";

// Two kinds of input:
// - RECORDED: three finalized devnet LaunchLab trades and their pools, in packages/frontier-solana (read, never fetched).
// - SYNTHETIC: token accounts behind a fake port, events written at IDL offsets, made-up addresses.

const U64_MAX = 0xffff_ffff_ffff_ffffn;

interface RecordedTrade {
  transactionSha256: string;
  tradeEventHex: string;
  instructionAccounts: { position: number; address: string }[];
  accounts: { kind: string; dataHex: string }[];
}

const capture = JSON.parse(readFileSync(join(process.cwd(),
  "packages/frontier-solana/test/fixtures/recorded/devnet/launchlab-account-bytes.recorded.json"), "utf8")) as {
  recorded: boolean;
  synthetic: boolean;
  cluster: string;
  transactions: RecordedTrade[];
};

function tradeOf(shaPrefix: string): RecordedTrade {
  const found = capture.transactions.filter(tx => tx.transactionSha256.startsWith(shaPrefix));
  assert.equal(found.length, 1);
  return found[0];
}

// RECORDED. A buy and a sell on pool A, then a buy inside the launch of pool B.
const BUY_A = tradeOf("sha256:a7947ada");
const SELL_A = tradeOf("sha256:f676208b");
const LAUNCH_BUY_B = tradeOf("sha256:40cad4d4");
// Their creator fees, as launchlab-trade-event.synthetic.test.ts pins them. The first test reads them again.
const BUY_FEE = 25_000n;
const SELL_FEE = 49_119n;
const LAUNCH_FEE = 250_000n;

const eventOf = (trade: RecordedTrade): Buffer => Buffer.from(trade.tradeEventHex, "hex");
const roleAt = (name: string): number => LAUNCHLAB_TRADE_ACCOUNT_ROLES.map(row => row.role as string).indexOf(name);

function addressAt(trade: RecordedTrade, position: number): string {
  const found = trade.instructionAccounts.filter(row => row.position === position);
  assert.equal(found.length, 1);
  return found[0].address;
}

interface RecordedPool {
  pool: string;
  creator: string;
  platform: string;
  quoteMint: string;
}

/** PoolState fields at their IDL offsets, as launchlab-claim-read.synthetic.test.ts reads them. */
function poolOf(trade: RecordedTrade): RecordedPool {
  const state = Buffer.from(trade.accounts.filter(account => account.kind === "pool_state")[0].dataHex, "hex");
  assert.equal(state.length, 429);
  const at = (offset: number): string => new PublicKey(state.subarray(offset, offset + 32)).toBase58();
  return { pool: addressAt(trade, roleAt("pool_state")), creator: at(333), platform: at(173), quoteMint: at(237) };
}

const POOL_A = poolOf(BUY_A);
const POOL_B = poolOf(LAUNCH_BUY_B);
// SYNTHETIC. A made-up second launch of pool A's creator. A made-up quote mint, not wrapped SOL.
const POOL_C = new PublicKey(new Uint8Array(32).fill(9)).toBase58();
const OTHER_MINT = new PublicKey(new Uint8Array(32).fill(7)).toBase58();

const SPL_TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const WSOL = "So11111111111111111111111111111111111111112";
// The rent reserve of a 165-byte token account, in lamports.
const RENT = 2_039_280n;

function creatorVault(pool: RecordedPool, quoteMint = pool.quoteMint): LaunchLabClaimReadRequest {
  return { programId: LAUNCHLAB_DEVNET_PROGRAM_ID, kind: "creator", owner: pool.creator, quoteMint };
}

const VAULT_A = creatorVault(POOL_A);

/** SYNTHETIC. An SPL token account at the offsets launchlab-claim-read.ts names. State 1 is initialized, 2 frozen. */
function tokenAccount(mint: string, authority: string, amount: bigint, state = 1): RpcAccountInfo {
  const data = Buffer.alloc(165);
  data.set(new PublicKey(mint).toBytes(), 0);
  data.set(new PublicKey(authority).toBytes(), 32);
  data.writeBigUInt64LE(amount, 64);
  data[108] = state;
  const native = mint === WSOL;
  if (native) {
    data.writeUInt32LE(1, 109);
    data.writeBigUInt64LE(RENT, 113);
  }
  return { data: [data.toString("base64"), "base64"], executable: false, lamports: Number(native ? amount + RENT : RENT),
    owner: SPL_TOKEN, rentEpoch: 0, space: 165 };
}

/** A real claim read of `request` through a fake port. null: no account at that address. */
async function readOf(request: LaunchLabClaimReadRequest, current: bigint | null, legacy: bigint | null,
  state = 1): Promise<LaunchLabClaimRead> {
  const addresses = launchLabFeeVaultAddresses(request);
  const answers: Record<string, RpcAccountInfo> = {};
  if (current !== null) answers[addresses.current] = tokenAccount(request.quoteMint, addresses.authority, current, state);
  if (legacy !== null) answers[addresses.legacy] = tokenAccount(request.quoteMint, addresses.authority, legacy, state);
  const port = { getAccountInfo: (address: string) => Promise.resolve(Object.hasOwn(answers, address) ? answers[address] : null) };
  return readLaunchLabClaimBalance(port, request);
}

const DISCRIMINATOR = createHash("sha256").update("event:TradeEvent").digest().subarray(0, 8);

/** SYNTHETIC. A balanced exact-in buy on `pool`, written at the IDL offsets. Fees are quote base units. */
function syntheticBuy(pool: string, creatorFee: bigint, protocolFee = 2_500n): Buffer {
  const amountIn = 1_000_000n + protocolFee + creatorFee;
  const bytes = Buffer.alloc(147);
  bytes.set(DISCRIMINATOR, 0);
  bytes.set(new PublicKey(pool).toBytes(), 8);
  const fields = [793_100_000_000_000n, 1_073_025_605_596_382n, 30_000_852_951n,
    // Real base and quote, before and after. The quote side keeps amount in minus fees.
    0n, 0n, 35_000_000n, 1_000_000n,
    // Then amount in, amount out, and the protocol, platform, creator and share fees.
    amountIn, 35_000_000n, protocolFee, 0n, creatorFee, 0n];
  fields.forEach((value, field) => bytes.writeBigUInt64LE(value, 40 + 8 * field));
  bytes[144] = 0;
  bytes[145] = 0;
  bytes[146] = 1;
  return bytes;
}

const event = (id: string, data: Uint8Array | null | undefined): LaunchLabFeeEventInput => ({ id, data });
const RECORDED_A = (): LaunchLabFeeEventInput[] => [event("a7947ada:0", eventOf(BUY_A)), event("f676208b:0", eventOf(SELL_A))];

const printable = (value: unknown): string =>
  JSON.stringify(value, (_, item: unknown) => typeof item === "bigint" ? String(item) + "n" : item);

type Attributed = Extract<LaunchLabVaultAttribution, { disposition: "attributed" }>;

function attributed(result: LaunchLabVaultAttribution): Attributed {
  assert.equal(result.disposition, "attributed", printable(result));
  assert.deepEqual(result.reasons, []);
  return result as Attributed;
}

function unattributedAs(result: LaunchLabVaultAttribution, code: LaunchLabAttributionReasonCode, delta: bigint,
  eventTotal: bigint, message: RegExp): void {
  assert.equal(result.disposition, "unattributed", printable(result));
  assert.equal(result.reasons.length, 1);
  const [reason] = result.reasons;
  assert.deepEqual([reason.code, reason.disposition, reason.input], [code, "unattributed", "window"]);
  assert.match(reason.message, message);
  assert.equal(result.delta, delta);
  assert.equal((result as { eventTotal?: unknown }).eventTotal, eventTotal);
  assert.equal("pools" in result, false, "nothing is attributed, not even a part");
}

function unknownAs(result: LaunchLabVaultAttribution, expected: [LaunchLabAttributionReasonCode, string][],
  delta: bigint | null): void {
  assert.equal(result.disposition, "unknown", printable(result));
  assert.deepEqual(result.reasons.map(reason => [reason.code, reason.input]), expected, printable(result));
  for (const reason of result.reasons) {
    assert.equal(reason.disposition, "unknown");
    assert.ok(reason.message.length > 0);
  }
  assert.equal(result.delta, delta);
  assert.equal("pools" in result, false, "an unknown window attributes nothing");
  assert.equal("eventTotal" in result, false, "an unknown window gives no partial sum");
}

describe("LaunchLab creator fee vault attribution (read only)", () => {
  describe("recorded fixtures", () => {
    test("pool A's recorded trades paid into the creator vault the claim read derives", () => {
      assert.equal(capture.recorded, true);
      assert.equal(capture.synthetic, false);
      assert.equal(capture.cluster, "devnet");
      assert.deepEqual(poolOf(SELL_A), POOL_A);
      const vaultOf = roleAt("creator_fee_vault");
      assert.equal(vaultOf, 17);
      for (const trade of [BUY_A, SELL_A]) assert.equal(addressAt(trade, vaultOf), launchLabFeeVaultAddresses(VAULT_A).current);
      // The launch buy paid its legacy vault, which the fee vault transition accepted.
      assert.equal(addressAt(LAUNCH_BUY_B, vaultOf), launchLabFeeVaultAddresses(creatorVault(POOL_B)).legacy);
      assert.notEqual(POOL_B.creator, POOL_A.creator, "so pool B pays another vault");
      // creator_fee is the u64 at offset 128, read here apart from the decoder.
      assert.deepEqual([BUY_A, SELL_A, LAUNCH_BUY_B].map(trade => eventOf(trade).readBigUInt64LE(128)), [BUY_FEE, SELL_FEE, LAUNCH_FEE]);
    });
  });

  describe("exact match", () => {
    test("the recorded buy and sell on pool A explain the vault growth exactly", async () => {
      const result = attributed(attributeVaultDelta({
        vault: VAULT_A,
        vaultBefore: await readOf(VAULT_A, 1_000_000n, null),
        vaultAfter: await readOf(VAULT_A, 1_074_119n, null),
        events: RECORDED_A(),
      }));
      assert.equal(result.delta, BUY_FEE + SELL_FEE);
      assert.deepEqual(result.pools, [{
        pool: POOL_A.pool,
        creatorFee: 74_119n,
        trades: [{ id: "a7947ada:0", creatorFee: BUY_FEE }, { id: "f676208b:0", creatorFee: SELL_FEE }],
      }]);
      assert.deepEqual(result.vault, { owner: POOL_A.creator, quoteMint: POOL_A.quoteMint, ...launchLabFeeVaultAddresses(VAULT_A) });
    });

    test("two pools of one creator each get their own fees, never an equal split", async () => {
      const result = attributed(attributeVaultDelta({
        vault: VAULT_A,
        vaultBefore: await readOf(VAULT_A, 0n, null),
        vaultAfter: await readOf(VAULT_A, 75_119n, null),
        events: [event("a7947ada:0", eventOf(BUY_A)), event("c:0", syntheticBuy(POOL_C, 1_000n)), event("f676208b:0", eventOf(SELL_A))],
      }));
      assert.deepEqual(result.pools.map(pool => [pool.pool, pool.creatorFee, pool.trades.map(trade => trade.id)]), [
        [POOL_A.pool, 74_119n, ["a7947ada:0", "f676208b:0"]],
        [POOL_C, 1_000n, ["c:0"]],
      ]);
      assert.notEqual(result.pools[0].creatorFee, result.delta / 2n);
    });

    test("current and legacy vaults are summed, since a trade may pay into either", async () => {
      const vault = creatorVault(POOL_B);
      const launch = [event("40cad4d4:0", eventOf(LAUNCH_BUY_B))];
      // The recorded launch buy paid the legacy vault.
      const legacyPaid = attributed(attributeVaultDelta({
        vault, vaultBefore: await readOf(vault, 0n, 5_000n), vaultAfter: await readOf(vault, 0n, 255_000n), events: launch,
      }));
      assert.deepEqual(legacyPaid.pools.map(pool => [pool.pool, pool.creatorFee]), [[POOL_B.pool, LAUNCH_FEE]]);
      // A MigrateFeeVault in the window moves the legacy balance, then closes the legacy vault.
      const migrated = attributed(attributeVaultDelta({
        vault, vaultBefore: await readOf(vault, null, 5_000n), vaultAfter: await readOf(vault, 255_000n, null), events: launch,
      }));
      assert.equal(migrated.delta, LAUNCH_FEE);
    });

    test("exact past 2^53, up to the u64 limit", async () => {
      const vault = creatorVault(POOL_A, OTHER_MINT);
      const fee = U64_MAX - 1_002_500n;
      assert.equal(Number(fee), Number(fee - 1n), "a Number cannot tell these apart");
      const window = async (after: bigint): Promise<LaunchLabVaultDeltaInput> => ({
        vault, vaultBefore: await readOf(vault, 1_002_500n, null), vaultAfter: await readOf(vault, after, null),
        events: [event("max:0", syntheticBuy(POOL_A.pool, fee))],
      });
      const exact = attributed(attributeVaultDelta(await window(U64_MAX)));
      assert.equal(exact.pools[0].creatorFee, fee);
      unattributedAs(attributeVaultDelta(await window(U64_MAX - 1n)), "fee-not-in-vault", fee - 1n, fee, /: 1 never reached it$/);
      // Two such trades pay more than any vault can hold.
      const twice = { ...(await window(U64_MAX)), events: [event("max:0", syntheticBuy(POOL_A.pool, fee)),
        event("max:1", syntheticBuy(POOL_C, fee))] };
      unattributedAs(attributeVaultDelta(twice), "fee-not-in-vault", fee, 2n * fee, /never reached it$/);
    });
  });

  describe("unattributed: trusted evidence that disagrees", () => {
    test("extra unexplained delta: a stray transfer into the vault stays unattributed", async () => {
      const result = attributeVaultDelta({
        vault: VAULT_A, vaultBefore: await readOf(VAULT_A, 1_000_000n, null), vaultAfter: await readOf(VAULT_A, 1_074_120n, null),
        events: RECORDED_A(),
      });
      unattributedAs(result, "unexplained-delta", 74_120n, 74_119n, /grew by 74120, its events pay 74119: 1 has no event$/);
      assert.deepEqual((result as { vault?: unknown }).vault, { owner: POOL_A.creator, quoteMint: POOL_A.quoteMint,
        ...launchLabFeeVaultAddresses(VAULT_A) });
    });

    test("missing event: a trade absent from the list leaves its own fee unexplained", async () => {
      const result = attributeVaultDelta({
        vault: VAULT_A, vaultBefore: await readOf(VAULT_A, 0n, null), vaultAfter: await readOf(VAULT_A, 74_119n, null),
        events: [event("a7947ada:0", eventOf(BUY_A))],
      });
      unattributedAs(result, "unexplained-delta", 74_119n, BUY_FEE, /: 49119 has no event$/);
    });

    test("an event of another creator's pool never reached this vault", async () => {
      const result = attributeVaultDelta({
        vault: VAULT_A, vaultBefore: await readOf(VAULT_A, 0n, null), vaultAfter: await readOf(VAULT_A, 74_119n, null),
        events: [...RECORDED_A(), event("40cad4d4:0", eventOf(LAUNCH_BUY_B))],
      });
      unattributedAs(result, "fee-not-in-vault", 74_119n, 324_119n, /: 250000 never reached it$/);
    });

    test("a claim inside the window: the vault fell", async () => {
      const result = attributeVaultDelta({
        vault: VAULT_A, vaultBefore: await readOf(VAULT_A, 74_119n, null), vaultAfter: await readOf(VAULT_A, 0n, null),
        events: RECORDED_A(),
      });
      unattributedAs(result, "vault-decreased", -74_119n, 74_119n, /^the vault fell by 74119: /);
    });

    test("one trade listed twice, under two ids, is unknown", async () => {
      const result = attributeVaultDelta({
        vault: VAULT_A, vaultBefore: await readOf(VAULT_A, 0n, null), vaultAfter: await readOf(VAULT_A, BUY_FEE, null),
        events: [event("a7947ada:0", eventOf(BUY_A)), event("a7947ada:1", eventOf(BUY_A))],
      });
      unknownAs(result, [["duplicate-event", "events[1]"]], BUY_FEE);
      assert.equal(result.reasons[0].message, "events[1] holds the same bytes as events[0]");
    });

    test("a retried trade never takes the fee of a missing trade of equal size", async () => {
      // SYNTHETIC. The vault got 5000 from pool A and another 5000 from pool C. Pool C's event is missing.
      // Pool A's event comes twice, as two copies under two schemes of id. So the sums agree at 10000.
      const result = attributeVaultDelta({
        vault: VAULT_A, vaultBefore: await readOf(VAULT_A, 0n, null), vaultAfter: await readOf(VAULT_A, 10_000n, null),
        events: [event("sigX:0", syntheticBuy(POOL_A.pool, 5_000n)), event("sigX-retry:0", syntheticBuy(POOL_A.pool, 5_000n))],
      });
      unknownAs(result, [["duplicate-event", "events[1]"]], 10_000n);
      // Two trades of one pool, equal fees and other bytes: still two trades.
      const twoTrades = attributed(attributeVaultDelta({
        vault: VAULT_A, vaultBefore: await readOf(VAULT_A, 0n, null), vaultAfter: await readOf(VAULT_A, 10_000n, null),
        events: [event("sigX:0", syntheticBuy(POOL_A.pool, 5_000n)), event("sigY:0", syntheticBuy(POOL_A.pool, 5_000n, 2_501n))],
      }));
      assert.deepEqual(twoTrades.pools.map(pool => [pool.pool, pool.creatorFee, pool.trades.length]), [[POOL_A.pool, 10_000n, 2]]);
    });

    test("one unit either way is never attributed", async () => {
      const pools = [POOL_A.pool, POOL_C, POOL_B.pool];
      for (const fees of [[0n], [1n], [BUY_FEE, SELL_FEE], [7n, 0n, 11n], [LAUNCH_FEE, 1n, 1n]]) {
        const total = fees.reduce((sum, fee) => sum + fee, 0n);
        const window = async (after: bigint) => attributeVaultDelta({
          vault: VAULT_A, vaultBefore: await readOf(VAULT_A, 3_000n, null), vaultAfter: await readOf(VAULT_A, after, null),
          events: fees.map((fee, at) => event("w:" + at, syntheticBuy(pools[at], fee))),
        });
        const exact = attributed(await window(3_000n + total));
        assert.equal(exact.pools.reduce((sum, pool) => sum + pool.creatorFee, 0n), total, printable(fees));
        unattributedAs(await window(3_001n + total), "unexplained-delta", total + 1n, total, /: 1 has no event$/);
        if (total === 0n) {
          unattributedAs(await window(2_999n), "vault-decreased", -1n, 0n, /fell by 1: /);
        } else {
          unattributedAs(await window(2_999n + total), "fee-not-in-vault", total - 1n, total, /: 1 never reached it$/);
        }
      }
    });
  });

  describe("zero-fee profile (F1, rehearsal step D10)", () => {
    test("zero creator fees on a still vault give an observed 0 for each pool", async () => {
      // Raydium's protocol fee is still charged. Bark's platform leg and the creator leg are 0.
      const events = [event("z:0", syntheticBuy(POOL_A.pool, 0n)), event("z:1", syntheticBuy(POOL_C, 0n))];
      for (const held of [0n, 5_238_749n]) {
        const result = attributed(attributeVaultDelta({
          vault: VAULT_A, vaultBefore: await readOf(VAULT_A, null, held), vaultAfter: await readOf(VAULT_A, null, held), events,
        }));
        assert.equal(result.delta, 0n);
        assert.deepEqual(result.pools.map(pool => [pool.pool, pool.creatorFee]), [[POOL_A.pool, 0n], [POOL_C, 0n]]);
        for (const pool of result.pools) assert.equal(typeof pool.creatorFee, "bigint", "an observed 0, not a missing value");
      }
    });

    test("an empty window on a still vault is an observed 0 with no pools", async () => {
      const result = attributed(attributeVaultDelta({
        vault: VAULT_A, vaultBefore: await readOf(VAULT_A, 0n, null), vaultAfter: await readOf(VAULT_A, 0n, null), events: [],
      }));
      assert.equal(result.delta, 0n);
      assert.deepEqual(result.pools, []);
    });

    test("a vault that does not exist yet is unknown, not 0", async () => {
      const vaultBefore = await readOf(VAULT_A, null, null);
      assert.deepEqual([vaultBefore.state, (vaultBefore as { reason?: unknown }).reason], ["unavailable", "no-fee-vault"]);
      unknownAs(attributeVaultDelta({
        vault: VAULT_A, vaultBefore, vaultAfter: await readOf(VAULT_A, 0n, null), events: [event("z:0", syntheticBuy(POOL_A.pool, 0n))],
      }), [["read-not-observed", "vaultBefore"]], null);
    });

    test("unknown or unavailable reads never become 0", async () => {
      const still = await readOf(VAULT_A, 0n, null);
      const frozen = await readOf(VAULT_A, 0n, null, 2);
      assert.deepEqual([frozen.state, (frozen as { reason?: unknown }).reason], ["unknown", "frozen"]);
      const failed = await readLaunchLabClaimBalance({ getAccountInfo: () => Promise.reject(new Error("offline")) }, VAULT_A);
      assert.deepEqual([failed.state, (failed as { reason?: unknown }).reason], ["unavailable", "read-failed"]);
      const events = [event("z:0", syntheticBuy(POOL_A.pool, 0n))];
      for (const bad of [frozen, failed]) {
        unknownAs(attributeVaultDelta({ vault: VAULT_A, vaultBefore: bad, vaultAfter: still, events }), [["read-not-observed", "vaultBefore"]], null);
        unknownAs(attributeVaultDelta({ vault: VAULT_A, vaultBefore: still, vaultAfter: bad, events }), [["read-not-observed", "vaultAfter"]], null);
      }
    });
  });

  describe("untrusted evidence makes the window unknown", () => {
    test("an event that does not decode is unknown, even when the rest would match", async () => {
      const sell = eventOf(SELL_A);
      const edited = (offset: number, value: number): Buffer => {
        const copy = Buffer.from(sell);
        copy[offset] = value;
        return copy;
      };
      const quoteAfterUp = Buffer.from(sell);
      quoteAfterUp.writeBigUInt64LE(quoteAfterUp.readBigUInt64LE(88) + 1n, 88);
      const cases: [unknown, LaunchLabAttributionReasonCode][] = [
        [null, "missing-event"],
        [undefined, "missing-event"],
        [[...sell], "missing-event"],
        [sell.subarray(0, 146), "short-event"],
        [Buffer.concat([sell, Buffer.alloc(1)]), "long-event"],
        [edited(0, sell[0] ^ 1), "not-trade-event"],
        // The creator fee is untouched, so the sum would still match.
        [quoteAfterUp, "unbalanced-event"],
        [edited(144, 2), "unknown-direction"],
        [edited(145, 3), "unknown-pool-status"],
        [edited(146, 2), "invalid-exact-in"],
      ];
      const vaultBefore = await readOf(VAULT_A, 0n, null);
      const vaultAfter = await readOf(VAULT_A, 74_119n, null);
      attributed(attributeVaultDelta({ vault: VAULT_A, vaultBefore, vaultAfter, events: RECORDED_A() }));
      for (const [data, code] of cases) {
        const events = [event("a7947ada:0", eventOf(BUY_A)), { id: "f676208b:0", data } as LaunchLabFeeEventInput];
        unknownAs(attributeVaultDelta({ vault: VAULT_A, vaultBefore, vaultAfter, events }), [[code, "events[1]"]], 74_119n);
      }
    });

    test("each entry needs a unique, non-empty string id", async () => {
      const vaultBefore = await readOf(VAULT_A, 0n, null);
      const vaultAfter = await readOf(VAULT_A, BUY_FEE, null);
      const buy = eventOf(BUY_A);
      const run = (events: unknown[]) =>
        attributeVaultDelta({ vault: VAULT_A, vaultBefore, vaultAfter, events } as unknown as LaunchLabVaultDeltaInput);
      unknownAs(run([null]), [["invalid-event-entry", "events[0]"]], BUY_FEE);
      unknownAs(run(["a7947ada:0"]), [["invalid-event-entry", "events[0]"]], BUY_FEE);
      unknownAs(run([{ data: buy }]), [["invalid-event-entry", "events[0]"]], BUY_FEE);
      unknownAs(run([{ id: 7, data: buy }]), [["invalid-event-entry", "events[0]"]], BUY_FEE);
      unknownAs(run([{ id: "", data: buy }]), [["invalid-event-entry", "events[0]"]], BUY_FEE);
      const repeated = run([event("same", buy), event("same", syntheticBuy(POOL_C, 0n))]);
      unknownAs(repeated, [["duplicate-event-id", "events[1]"]], BUY_FEE);
      assert.match(repeated.reasons[0].message, /repeats the id of events\[0\]$/);
      // Ids are plain keys: names the Object prototype holds are not taken as seen.
      for (const id of ["__proto__", "constructor", "hasOwnProperty", "toString"]) {
        const result = attributed(run([event(id, buy)]));
        assert.deepEqual(result.pools[0].trades, [{ id, creatorFee: BUY_FEE }]);
      }
    });

    test("events must be an array", async () => {
      const vaultBefore = await readOf(VAULT_A, 0n, null);
      for (const events of [null, undefined, {}, "events", new Uint8Array(0), { length: 0 }]) {
        unknownAs(attributeVaultDelta({ vault: VAULT_A, vaultBefore, vaultAfter: vaultBefore, events } as unknown as LaunchLabVaultDeltaInput),
          [["invalid-events", "events"]], 0n);
      }
    });

    test("the vault must be a devnet creator fee vault", async () => {
      const vaultBefore = await readOf(VAULT_A, 0n, null);
      const run = (vault: unknown) => attributeVaultDelta({ vault, vaultBefore, vaultAfter: vaultBefore, events: [] } as unknown as LaunchLabVaultDeltaInput);
      const platform = run({ ...VAULT_A, kind: "platform" });
      unknownAs(platform, [["not-creator-vault", "vault"]], null);
      for (const vault of [null, "vault", { ...VAULT_A, programId: RAYDIUM_LAUNCHLAB_PROGRAM_ID }, { ...VAULT_A, kind: "beneficiary" },
        { ...VAULT_A, owner: "not an address" }, { ...VAULT_A, quoteMint: 7 }]) {
        unknownAs(run(vault), [["invalid-vault", "vault"]], null);
      }
      const mainnet = run({ ...VAULT_A, programId: RAYDIUM_LAUNCHLAB_PROGRAM_ID });
      assert.match(mainnet.reasons[0].message, /only the devnet LaunchLab program/);
    });

    test("reads of another vault are refused", async () => {
      const good = await readOf(VAULT_A, 0n, null);
      const others: [string, LaunchLabClaimRead][] = [
        ["another creator", await readOf(creatorVault(POOL_B), 0n, null)],
        ["the platform vault", await readOf({ ...VAULT_A, kind: "platform", owner: POOL_A.platform }, 0n, null)],
        ["another quote mint", await readOf(creatorVault(POOL_A, OTHER_MINT), 0n, null)],
      ];
      for (const [label, other] of others) {
        assert.equal(other.state, "observed", label);
        unknownAs(attributeVaultDelta({ vault: VAULT_A, vaultBefore: other, vaultAfter: good, events: [] }), [["wrong-vault", "vaultBefore"]], null);
        unknownAs(attributeVaultDelta({ vault: VAULT_A, vaultBefore: good, vaultAfter: other, events: [] }), [["wrong-vault", "vaultAfter"]], null);
      }
    });

    test("a read that contradicts itself is refused", async () => {
      const good = await readOf(VAULT_A, 1_000_000n, null);
      assert.equal(good.state, "observed");
      const [current, legacy] = good.vaults;
      const bad: unknown[] = [
        null,
        "observed",
        { ...good, state: undefined },
        { ...good, state: "Observed" },
        { ...good, amount: 999_999n },
        { ...good, amount: 1_000_000 },
        { ...good, amount: -1n },
        { ...good, amount: U64_MAX + 1n },
        { ...good, vaults: undefined },
        { ...good, vaults: [current] },
        { ...good, vaults: [legacy, current] },
        { ...good, vaults: [{ ...current, state: "unknown", reason: "frozen" }, legacy] },
        { ...good, vaults: [{ ...current, amount: 1_000_000 }, legacy] },
        { ...good, vaults: [current, { ...legacy, address: 7 }] },
        { ...good, amount: 0n, vaults: [{ ...current, state: "absent" }, legacy] },
        { ...good, vaults: [current, legacy, current] },
        { ...good, vaults: { 0: current, 1: legacy, length: 2 } },
        // Each vault fits in a u64, but their sum does not.
        { ...good, amount: U64_MAX + 1n, vaults: [{ ...current, amount: U64_MAX }, { ...legacy, state: "observed", amount: 1n }] },
      ];
      for (const vaultBefore of bad) {
        unknownAs(attributeVaultDelta({ vault: VAULT_A, vaultBefore, vaultAfter: good, events: [] } as LaunchLabVaultDeltaInput),
          [["malformed-read", "vaultBefore"]], null);
      }
    });

    test("unknown and unattributed reasons never mix", async () => {
      const vaultBefore = await readOf(VAULT_A, 0n, null);
      // The vault grew by 1 more than the events pay, and one event is missing its bytes.
      const result = attributeVaultDelta({
        vault: VAULT_A, vaultBefore, vaultAfter: await readOf(VAULT_A, 74_120n, null),
        events: [event("a7947ada:0", eventOf(BUY_A)), event("f676208b:0", eventOf(SELL_A)), event("gone:0", null)],
      });
      unknownAs(result, [["missing-event", "events[2]"]], 74_120n);
      // Every problem is listed, in input order.
      const unavailable = await readOf(VAULT_A, null, null);
      unknownAs(attributeVaultDelta({ vault: { ...VAULT_A, kind: "platform" }, vaultBefore: unavailable, vaultAfter: vaultBefore,
        events: [null, event("x", null)] } as unknown as LaunchLabVaultDeltaInput),
        [["not-creator-vault", "vault"], ["read-not-observed", "vaultBefore"], ["invalid-event-entry", "events[0]"],
          ["missing-event", "events[1]"]], null);
    });

    test("the input must be an object", () => {
      for (const input of [null, undefined, 7, "input"]) {
        unknownAs(attributeVaultDelta(input as unknown as LaunchLabVaultDeltaInput), [["invalid-input", "input"]], null);
      }
    });
  });

  describe("evidence only", () => {
    test("each input field is read once", async () => {
      const counts: Record<string, number> = {};
      const counted = <T>(name: string, values: T[]): PropertyDescriptor => ({
        enumerable: true,
        // A second read would see the next value.
        get: () => values[Math.min((counts[name] = (counts[name] ?? 0) + 1) - 1, values.length - 1)],
      });
      const before = await readOf(VAULT_A, 0n, null);
      const after = await readOf(VAULT_A, 74_119n, null);
      const flippingBefore = Object.defineProperties({ ...before }, { amount: counted("before.amount", [0n, 74_119n]) });
      const flippingKind = Object.defineProperties({ ...VAULT_A }, { kind: counted("vault.kind", ["creator", "platform"]) });
      const flippingEvent = Object.defineProperties({}, {
        id: counted("event.id", ["f676208b:0", "a7947ada:0"]),
        data: counted("event.data", [eventOf(SELL_A), eventOf(LAUNCH_BUY_B)]),
      });
      const input = Object.defineProperties({}, {
        vault: counted("vault", [flippingKind, null]),
        vaultBefore: counted("vaultBefore", [flippingBefore, null]),
        vaultAfter: counted("vaultAfter", [after, null]),
        events: counted("events", [[event("a7947ada:0", eventOf(BUY_A)), flippingEvent], null]),
      }) as LaunchLabVaultDeltaInput;
      const result = attributed(attributeVaultDelta(input));
      assert.equal(result.delta, 74_119n);
      assert.deepEqual(counts, {
        "vault": 1, "vaultBefore": 1, "vaultAfter": 1, "events": 1,
        "vault.kind": 1, "before.amount": 1, "event.id": 1, "event.data": 1,
      });
    });

    test("the result holds evidence only and leaves its inputs unchanged", async () => {
      const buy = eventOf(BUY_A);
      const vaultBefore = await readOf(VAULT_A, 0n, null);
      const vaultAfter = await readOf(VAULT_A, BUY_FEE, null);
      const input = { vault: VAULT_A, vaultBefore, vaultAfter, events: [event("a7947ada:0", buy)] };
      const snapshot = printable(input);
      const results = [
        attributeVaultDelta(input),
        attributeVaultDelta({ ...input, vaultAfter: vaultBefore }),
        attributeVaultDelta({ ...input, events: [event("a7947ada:0", null)] }),
      ];
      assert.deepEqual(results.map(result => [result.disposition, Object.keys(result).sort()]), [
        ["attributed", ["delta", "disposition", "pools", "reasons", "vault"]],
        ["unattributed", ["delta", "disposition", "eventTotal", "reasons", "vault"]],
        ["unknown", ["delta", "disposition", "reasons"]],
      ]);
      // No result names an entitlement, a payout or a claim.
      const keys = (value: unknown): string[] => value !== null && typeof value === "object"
        ? Object.entries(value).flatMap(([key, item]) => [key, ...keys(item)]) : [];
      for (const result of results) assert.equal(keys(result).filter(key => /entitle|payout|claim/i.test(key)).length, 0);
      assert.equal(printable(input), snapshot);
      assert.ok(buy.equals(eventOf(BUY_A)));
    });
  });
});
