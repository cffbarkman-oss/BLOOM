/**
 * The trade count: a trade counts once, whatever the live devnet feed or a gap replay repeats.
 *
 * Synthetic only. A fake chain answers the read ports of the real feed, and the timers are virtual, so nothing sleeps.
 * A "crash" is a write that throws, before or after it has landed. A "restart" is a new counter and a new feed on the same files.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { planBackfill, type SlotRange } from "@bark/stream";
import {
  CheckpointError,
  CheckpointLimitError,
  FileCheckpointStore,
  FileTradeCountStore,
  createTradeCounter,
  decodeTradeCount,
  encodeCheckpoint,
  encodeTradeCount,
  indexTransactions,
  startLiveDevnetFeed,
  type CheckpointStore,
  type DecodeOutcome,
  type IndexResult,
  type LiveDevnetBatch,
  type LiveDevnetGap,
  type LiveDevnetLimits,
  type RpcTransaction,
  type TradeCount,
  type TradeCountReport,
  type TradeCounter,
} from "../src/index.js";

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const ADDRESS = "P".repeat(43);

const directory = mkdtempSync(join(tmpdir(), "bark-trade-count-synthetic-"));
after(() => rmSync(directory, { recursive: true, force: true }));
let files = 0;
const freshFile = () => join(directory, "store-" + (files += 1) + ".json");

/** A made-up signature for a number: 88 base58 characters. */
const sig = (n: number) => "2".repeat(80) + [...String(n)].map((digit) => "ABCDEFGHJK"[Number(digit)]).join("").padStart(8, "1");

/** One transaction with as many trades as `trades` says. The log line names them. */
interface Row { readonly n: number; readonly slot: number; readonly trades?: number; readonly logs?: null }

const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
/** Transactions `from` to `to`, one per slot. The slot is ten times the number. */
const rowsOf = (from: number, to: number): Row[] => numbers(from, to).map((n) => ({ n, slot: n * 10 }));

const transactionOf = ({ n, slot, trades = 1, logs }: Row): RpcTransaction => ({
  signature: sig(n), slot, blockTime: 1_700_000_000 + slot,
  transaction: { message: { accountKeys: ["mint-a"] } }, meta: { err: null, logMessages: logs === null ? null : ["trades " + trades] },
});

const decode = (tx: RpcTransaction): DecodeOutcome => ({
  trades: Array.from({ length: Number(/^trades (\d+)$/u.exec(tx.meta?.logMessages?.[0] ?? "")?.[1]) }, (_, i) => ({ mint: "mint-a", price: 2, baseSize: BigInt(i + 1), quoteSize: 2n })),
});

const indexed = (rows: readonly Row[], change: (tx: RpcTransaction) => RpcTransaction = (tx) => tx): IndexResult =>
  indexTransactions(rows.map(transactionOf).map(change), { source: "pumpfun", network: "devnet", decode, onDecodeFailure: () => {} });

const gapAt = (from: number, to = from): LiveDevnetGap => ({ reason: "backfill-limit", range: { from, to }, holes: [] });

/** What a replay hands over: the transactions, and what the indexer made of them. */
const replayed = (rows: readonly Row[], change: (tx: RpcTransaction) => RpcTransaction = (tx) => tx): [RpcTransaction[], IndexResult] =>
  [rows.map(transactionOf).map(change), indexed(rows, change)];

/** A batch as the live feed hands it over. Without `slots`, it passes all slots of its transactions. */
function batchOf(rows: readonly Row[], given: Partial<LiveDevnetBatch> = {}): LiveDevnetBatch {
  const slots = rows.map((row) => row.slot).sort((a, b) => a - b);
  return { ...indexed(rows), endpoint: "node-a", late: false, slots: { from: slots[0]!, to: slots.at(-1)! }, splitsSlot: false, gaps: [], ...given };
}
const lateBatch = (rows: readonly Row[], gaps: readonly LiveDevnetGap[] = []) => batchOf(rows, { late: true, slots: null, gaps });

function memoryStore(text: string | null = null) {
  const store = { text, writes: 0, read: (): string | null => store.text, write: (next: string): void => void ((store.text = next), (store.writes += 1)) };
  return store;
}
const counterOn = (store: CheckpointStore, maxEntries?: number): TradeCounter =>
  createTradeCounter({ store, network: "devnet", address: ADDRESS, ...(maxEntries === undefined ? {} : { maxEntries }) });

/** What a host does with open gaps: it reads each range again and hands over all that the chain has there. */
async function replayGaps(counter: TradeCounter, chain: readonly Row[], maxSlotsPerBatch = 50): Promise<{ counted: number; repeated: number }> {
  const sum = { counted: 0, repeated: 0 };
  for (const { from, to } of planBackfill([...(await counter.report()).openGaps], { maxSlotsPerBatch })) {
    const step = await counter.replay({ from, to }, ...replayed(chain.filter((row) => row.slot >= from && row.slot <= to)));
    sum.counted += step.counted.length;
    sum.repeated += step.repeated.length;
  }
  return sum;
}

const brief = ({ status, trades, fromSlot, throughSlot, openGaps, partial }: TradeCountReport) =>
  [status, trades, fromSlot, throughSlot, openGaps.map(({ from, to }) => from + "-" + to).join(), partial];

const settle = () => new Promise<void>((resolve) => void setImmediate(resolve));

/** The real feed on a fake chain. `until` fires the virtual timers in order until the condition holds. */
function startFeed(chain: readonly Row[], checkpoint: CheckpointStore, commit: (batch: LiveDevnetBatch) => Promise<unknown>, limits: Partial<LiveDevnetLimits> = {}) {
  const active = new Map<number, { readonly at: number; readonly run: () => void }>();
  let id = 0;
  let now = 0;
  const list = (limit: number, before?: string) => {
    const rows = [...chain].reverse();
    const start = before === undefined ? 0 : rows.findIndex((row) => sig(row.n) === before) + 1;
    return rows.slice(start, start + limit).map(({ n, slot }) => ({ signature: sig(n), slot, err: null }));
  };
  const feed = startLiveDevnetFeed({
    cluster: "devnet", address: ADDRESS, checkpoint, indexer: { source: "pumpfun", decode }, limits,
    commit: async (batch) => void (await commit(batch)),
    endpoints: [{
      id: "node-a",
      rpc: {
        getGenesisHash: async () => DEVNET,
        getSignaturesForAddress: async ({ limit, before }) => list(limit, before),
        getTransaction: async (signature) => transactionOf(chain.find((row) => sig(row.n) === signature)!),
      },
      subscriptions: { subscribeLogs: async () => ({ close() {} }) },
    }],
    timers: { set: (run, ms) => (active.set(id += 1, { at: now + ms, run }), id), clear: (timer) => void active.delete(timer as number) },
  });
  return {
    feed,
    async until(condition: () => boolean, what: string): Promise<void> {
      for (let i = 0; i < 3_000; i += 1) {
        await settle();
        if (condition()) return;
        const [next] = [...active].sort(([a, x], [b, y]) => x.at - y.at || a - b);
        if (next === undefined) break;
        active.delete(next[0]);
        now = next[1].at;
        next[1].run();
      }
      assert.fail("never happened: " + what);
    },
  };
}

/** One process: it runs until the feed is live, then it stops. Returns every trade event that reached the host. */
async function runToLive(chain: readonly Row[], checkpoint: CheckpointStore, counter: TradeCounter, limits: Partial<LiveDevnetLimits> = {}): Promise<number> {
  let delivered = 0;
  const { feed, until } = startFeed(chain, checkpoint, async (batch) => {
    delivered += batch.events.length;
    await counter.count(batch);
  }, limits);
  await until(() => feed.status().phase === "live", "a live feed");
  await feed.stop();
  return delivered;
}

describe("the live feed and the trade count", () => {
  test("a trade seen once is counted once, also after a restart", async () => {
    const [checkpointFile, countFile] = [freshFile(), freshFile()];
    const chain: Row[] = [...rowsOf(1, 3), { n: 4, slot: 40, trades: 3 }];
    assert.equal(await runToLive(chain, new FileCheckpointStore(checkpointFile), counterOn(new FileTradeCountStore(countFile))), 6);
    assert.deepEqual(brief(await counterOn(new FileTradeCountStore(countFile)).report()), ["no-open-gap", 6, 10, 40, "", false]);
    // The second process gets only what is new. It goes on from the stored number.
    chain.push({ n: 5, slot: 40 }, { n: 6, slot: 60 });
    assert.equal(await runToLive(chain, new FileCheckpointStore(checkpointFile), counterOn(new FileTradeCountStore(countFile))), 2);
    assert.deepEqual(brief(await counterOn(new FileTradeCountStore(countFile)).report()), ["no-open-gap", 8, 10, 60, "", false]);
    assert.deepEqual(readdirSync(directory).filter((name) => name.endsWith(".tmp")), [], "no temp file is left behind");
  });

  test("replaying across a gap does not count the same trade again", async () => {
    const [checkpointFile, countFile] = [freshFile(), freshFile()];
    const chain = rowsOf(1, 3);
    const limits = { pageSize: 5, initialTransactions: 5, maxPages: 1 };
    await runToLive(chain, new FileCheckpointStore(checkpointFile), counterOn(new FileTradeCountStore(countFile)), limits);
    // Down for 17 transactions, and one round lists only five. Two missing ones share a slot with a delivered one.
    chain.push({ n: 50, slot: 30 }, ...rowsOf(4, 14), { n: 15, slot: 160 }, ...rowsOf(16, 20));
    const counter = counterOn(new FileTradeCountStore(countFile));
    assert.equal(await runToLive(chain, new FileCheckpointStore(checkpointFile), counter, limits), 5);
    assert.deepEqual(brief(await counter.report()), ["incomplete", 8, 10, 200, "30-160", false]);

    // The replay reads whole slots: 13 trades are missing. Those of transactions 3 and 16 come a second time.
    const restarted = counterOn(new FileTradeCountStore(countFile));
    assert.deepEqual(await replayGaps(restarted, chain), { counted: 13, repeated: 2 });
    assert.deepEqual(brief(await restarted.report()), ["no-open-gap", chain.length, 10, 200, "", false]);
    // The same replay once more, by a third process: nothing is new.
    const again = await counterOn(new FileTradeCountStore(countFile)).replay({ from: 30, to: 160 }, ...replayed(chain.filter(({ slot }) => slot >= 30 && slot <= 160)));
    assert.deepEqual([again.counted.length, again.repeated.length, again.undecided.length], [0, 15, 0]);
    assert.deepEqual(brief(again.report), ["no-open-gap", 21, 10, 200, "", false]);
  });

  test("a crash at any point of a commit still counts every trade once", async () => {
    const chain = rowsOf(1, 4);
    const crash = () => { throw new Error("synthetic crash"); };
    for (const point of ["before the count", "after the count", "before the checkpoint", "after the checkpoint"]) {
      const [checkpoint, count] = [memoryStore(), memoryStore()];
      const broken = point.endsWith("count") ? count : checkpoint;
      const failing: CheckpointStore = { read: broken.read, write: (text) => (point.startsWith("after") && broken.write(text), crash()) };
      const { feed, until } = startFeed(chain, broken === checkpoint ? failing : checkpoint, counterOn(broken === count ? failing : count).count);
      await until(() => feed.status().counts.failures > 0, "the crash " + point);
      await feed.stop();
      const landed = point === "before the count" ? null : 4;
      assert.equal((await counterOn(count).report()).trades, landed, point);

      const delivered = await runToLive([...chain, { n: 5, slot: 50 }], checkpoint, counterOn(count));
      assert.equal(delivered, point === "after the checkpoint" ? 1 : 5, point);
      assert.deepEqual(brief(await counterOn(count).report()), ["no-open-gap", 5, 10, 50, "", false], point);
    }
  });

  test("a failed write is in doubt, so the same counter reads the record again", async () => {
    for (const lands of [false, true]) {
      const store = memoryStore();
      const { write } = store;
      const counter = counterOn(store);
      await counter.count(batchOf(rowsOf(1, 2)));
      store.write = (text) => { if (lands) write(text); throw new Error("synthetic disk error"); };
      await assert.rejects(counter.count(batchOf(rowsOf(3, 4))), /synthetic disk error/u);
      store.write = write;
      assert.equal((await counter.report()).trades, lands ? 4 : 2);
      const { counted, repeated, report } = await counter.count(batchOf(rowsOf(3, 4)));
      assert.deepEqual([counted.length, repeated.length, report.trades], lands ? [0, 2, 4] : [2, 0, 4]);
    }
  });
});

describe("the label of the trade count", () => {
  test("an unresolved gap stays incomplete, through later batches and a restart", async () => {
    const store = memoryStore();
    const counter = counterOn(store);
    const chain = rowsOf(1, 30);
    await counter.count(batchOf(rowsOf(1, 2)));
    await counter.count(batchOf(rowsOf(10, 12), { gaps: [gapAt(20, 100)] }));
    assert.deepEqual(brief((await counter.count(batchOf(rowsOf(13, 30)))).report), ["incomplete", 23, 10, 300, "20-100", false]);
    assert.deepEqual(brief(await counterOn(store).report()), ["incomplete", 23, 10, 300, "20-100", false]);

    // Part of the gap is read: the rest stays open, on both sides.
    const middle = await counter.replay({ from: 41, to: 69 }, ...replayed(rowsOf(5, 6)));
    assert.deepEqual(brief(middle.report), ["incomplete", 25, 10, 300, "20-40,70-100", false]);
    // A replay without any trade is a result too: it closes what it covers.
    assert.deepEqual(brief((await counter.replay({ from: 21, to: 29 }, ...replayed([]))).report), ["incomplete", 25, 10, 300, "20-20,30-40,70-100", false]);
    assert.deepEqual(await replayGaps(counter, chain), { counted: 5, repeated: 2 });
    assert.deepEqual(brief(await counter.report()), ["no-open-gap", 30, 10, 300, "", false]);
  });

  test("a replay that lacks evidence counts its trades and leaves the gap open", async () => {
    const damage: [string, (tx: RpcTransaction) => RpcTransaction][] = [
      ["no metadata", (tx) => ({ ...tx, meta: null })],
      ["no block time", (tx) => ({ ...tx, blockTime: null })],
      ["no block time field", (tx) => ({ ...tx, blockTime: undefined as unknown as null, meta: { err: null, logMessages: ["trades 0"] } })],
      ["null for the logs", (tx) => ({ ...tx, meta: { err: null, logMessages: null } })],
      ["no logs field", (tx) => ({ ...tx, meta: { err: null } })],
      ["no error field, which reads as a reverted one", (tx) => ({ ...tx, meta: { logMessages: ["trades 1"] } as unknown as RpcTransaction["meta"] })],
      ["cut-off logs", (tx) => ({ ...tx, meta: { err: null, logMessages: ["trades 1", "Log truncated"] } })],
      ["a decoder that throws", (tx) => ({ ...tx, get meta(): never { throw new Error("synthetic"); } })],
    ];
    for (const [what, change] of damage) {
      const counter = counterOn(memoryStore());
      await counter.count(batchOf(rowsOf(1, 1), { gaps: [gapAt(20, 40)] }));
      const rows = rowsOf(2, 4);
      const result = what.startsWith("a decoder")
        ? indexTransactions(rows.map(transactionOf), { source: "pumpfun", onDecodeFailure: () => {}, decode: (tx) => { if (tx.slot === 30) throw new Error("synthetic"); return decode(tx); } })
        : indexed(rows, (tx) => (tx.slot === 30 ? change(tx) : tx));
      const partial = await counter.replay({ from: 20, to: 40 }, what.startsWith("a decoder") ? rows.map(transactionOf) : replayed(rows, change)[0], result);
      assert.deepEqual(brief(partial.report), ["incomplete", 1 + result.events.length, 10, 10, "20-40", false], what);
      assert.ok(result.events.length >= 2, what);
      const whole = await counter.replay({ from: 20, to: 40 }, ...replayed(rows));
      assert.deepEqual(brief(whole.report), ["no-open-gap", 4, 10, 10, "", false], what);
    }
  });

  test("a node that still lacks the logs cannot close the gap that the feed opened for them", async () => {
    const [checkpoint, store] = [memoryStore(), memoryStore()];
    const chain: Row[] = [{ n: 1, slot: 10 }, { n: 2, slot: 20, logs: null }, { n: 3, slot: 30 }];
    await runToLive(chain, checkpoint, counterOn(store));
    const open = ["incomplete", 2, 10, 30, "20-20", false];
    assert.deepEqual(brief(await counterOn(store).report()), open);
    // The decoder says nothing about it. The indexed result alone looks like a quiet market.
    assert.deepEqual(indexed([chain[1]!]).stats.unclassifiedReasons, { unreported: 1 });
    assert.deepEqual(await replayGaps(counterOn(store), chain), { counted: 0, repeated: 0 });
    assert.deepEqual(brief(await counterOn(store).report()), open);
    // Later the node has the logs, and the trade counts.
    assert.deepEqual(await replayGaps(counterOn(store), rowsOf(1, 3)), { counted: 1, repeated: 0 });
    assert.deepEqual(brief(await counterOn(store).report()), ["no-open-gap", 3, 10, 30, "", false]);
  });

  test("a reverted transaction needs no logs and no block time, so its gap closes", async () => {
    const counter = counterOn(memoryStore());
    await counter.count(batchOf(rowsOf(1, 1), { gaps: [gapAt(20, 40)] }));
    const reverted = (tx: RpcTransaction): RpcTransaction => (tx.slot === 30 ? { ...tx, blockTime: null, meta: { err: { InstructionError: [0, "Custom"] }, logMessages: null } } : tx);
    const { report } = await counter.replay({ from: 20, to: 40 }, ...replayed(rowsOf(2, 4), reverted));
    assert.deepEqual(brief(report), ["no-open-gap", 3, 10, 10, "", false]);
  });

  test("nothing counted yet is unknown, never zero, and a passed slot alone is needed for more", async () => {
    const store = memoryStore();
    const counter = counterOn(store);
    assert.deepEqual(brief(await counter.report()), ["unknown", null, null, null, "", null]);
    assert.equal(store.writes, 0);
    // A late trade alone passes no slot.
    assert.deepEqual(brief((await counter.count(lateBatch(rowsOf(1, 1)))).report), ["incomplete", 1, 10, null, "", false]);
    // The feed says that slot 20 goes on, so not even one whole slot of that batch is passed.
    const first = await counterOn(memoryStore()).count(batchOf([{ n: 2, slot: 20 }], { splitsSlot: true }));
    assert.deepEqual(brief(first.report), ["incomplete", 1, 20, null, "", false]);
    const split = await counter.count(batchOf(rowsOf(2, 4), { splitsSlot: true }));
    assert.deepEqual(brief(split.report), ["no-open-gap", 4, 10, 39, "", false]);
    const rest = await counter.count(batchOf([{ n: 5, slot: 40 }]));
    assert.deepEqual(brief(rest.report), ["no-open-gap", 5, 10, 40, "", false]);
    // An empty market is a count of zero only once the feed has passed a slot.
    assert.deepEqual(brief((await counterOn(memoryStore()).count(batchOf([], { slots: { from: 0, to: 9 } }))).report), ["no-open-gap", 0, 0, 9, "", false]);
  });

  test("a batch with cut-off evidence, or without that field, is never complete again", async () => {
    const cut = { transactions: 1, truncatedLogs: 1, unreadable: 0, unpriceable: 0 };
    for (const incomplete of [cut, { ...cut, transactions: undefined as unknown as number }]) {
      const store = memoryStore();
      const counter = counterOn(store);
      await counter.count(batchOf(rowsOf(1, 1), { incomplete }));
      await counter.count(batchOf(rowsOf(2, 3)));
      assert.deepEqual(brief(await counterOn(store).report()), ["incomplete", 3, 10, 30, "", true]);
    }
  });

  test("a repeated or older batch moves nothing back", async () => {
    const counter = counterOn(memoryStore());
    await counter.count(batchOf(rowsOf(1, 5)));
    const { report, repeated } = await counter.count(batchOf(rowsOf(1, 2)));
    assert.deepEqual([...brief(report), repeated.length], ["no-open-gap", 5, 10, 50, "", false, 2]);
    // After a crash the feed reports a gap again that a replay has closed. It is open again until it is read again.
    await counter.count(batchOf(rowsOf(8, 8), { gaps: [gapAt(60, 70)] }));
    await counter.replay({ from: 60, to: 70 }, ...replayed(rowsOf(6, 7)));
    assert.deepEqual(brief((await counter.count(batchOf(rowsOf(8, 8), { gaps: [gapAt(60, 70)] }))).report), ["incomplete", 8, 10, 80, "60-70", false]);
    assert.deepEqual(await replayGaps(counter, rowsOf(1, 8)), { counted: 0, repeated: 2 });
    assert.deepEqual(brief(await counter.report()), ["no-open-gap", 8, 10, 80, "", false]);
  });

  test("a replay and a live batch at one time both count", async () => {
    const store = memoryStore();
    const slow: CheckpointStore = { read: async () => (await settle(), store.read()), write: async (text) => (await settle(), store.write(text)) };
    const counter = counterOn(slow);
    void counter.count(batchOf(rowsOf(1, 3), { gaps: [gapAt(11, 19)] }));
    const steps = await Promise.all([counter.replay({ from: 11, to: 19 }, ...replayed([{ n: 9, slot: 15 }])), counter.report(), counter.count(batchOf(rowsOf(4, 6)))]);
    assert.deepEqual(brief(steps[1]), ["no-open-gap", 4, 10, 30, "", false]);
    assert.deepEqual(brief(steps[2].report), ["no-open-gap", 7, 10, 60, "", false]);
    assert.equal(decodeTradeCount(store.text).trades, 7);
  });
});

describe("the bounded memory of the trade count", () => {
  test("a trade below the given-up ids is undecided: not counted, and the count says so for good", async () => {
    const store = memoryStore();
    const counter = counterOn(store, 3);
    await counter.count(batchOf(rowsOf(1, 3)));
    await counter.count(batchOf(rowsOf(4, 6)));
    // The ids of slots 10 to 30 are gone. Transaction 2 is a repeat and 25 is new. Nothing can tell them apart.
    const step = await counter.count(lateBatch([{ n: 2, slot: 20 }, { n: 25, slot: 25 }, { n: 6, slot: 60 }]));
    assert.deepEqual([step.counted.length, step.undecided.map(({ slot }) => slot), step.repeated.length], [0, [20, 25], 1]);
    assert.deepEqual(brief(step.report), ["incomplete", 6, 10, 60, "", true]);
    assert.deepEqual(brief((await counterOn(store, 3).count(batchOf(rowsOf(7, 8)))).report), ["incomplete", 8, 10, 80, "", true]);
    // From the floor on, an unknown trade is still provably new.
    assert.equal((await counter.count(lateBatch([{ n: 99, slot: 75 }]))).counted.length, 1);
  });

  test("ids inside an open gap are kept until a replay, however late it comes", async () => {
    const store = memoryStore();
    const counter = counterOn(store, 6);
    await counter.count(batchOf(rowsOf(1, 2)));
    await counter.count(batchOf([{ n: 5, slot: 50 }, { n: 6, slot: 60 }], { gaps: [gapAt(20, 50)] }));
    for (const n of numbers(7, 40)) await counter.count(batchOf(rowsOf(n, n)));
    assert.equal(decodeTradeCount(store.text).counted.length + 1, 6, "the bound holds");
    assert.deepEqual(await replayGaps(counterOn(store, 6), rowsOf(1, 40)), { counted: 2, repeated: 2 });
    assert.deepEqual(brief(await counterOn(store, 6).report()), ["no-open-gap", 40, 10, 400, "", false]);
    // A crash right after the replay repeats it. Its ids are the newest, so they are still known.
    const again = await counterOn(store, 6).replay({ from: 20, to: 50 }, ...replayed(rowsOf(2, 5)));
    assert.deepEqual([again.repeated.length, again.undecided.length, again.report.status], [4, 0, "no-open-gap"]);
  });

  test("the id seen longest ago goes first, so a repeated trade stays known", async () => {
    const counter = counterOn(memoryStore(), 3);
    await counter.count(batchOf(rowsOf(1, 3)));
    assert.equal((await counter.count(lateBatch(rowsOf(1, 1)))).repeated.length, 1);
    await counter.count(batchOf(rowsOf(4, 4)));
    // Transaction 1 was counted first but seen last. Transaction 2 had to go.
    const step = await counter.count(lateBatch(rowsOf(1, 2)));
    assert.deepEqual([step.repeated.map(({ slot }) => slot), step.undecided.map(({ slot }) => slot)], [[10], [20]]);
  });

  test("a gap below the given-up ids opens only where a replay is exact", async () => {
    const counter = counterOn(memoryStore(), 3);
    await counter.count(batchOf(rowsOf(1, 3)));
    // This gives up the ids of slots 10 and 20, so the floor is slot 21.
    await counter.count(batchOf(rowsOf(4, 5)));
    const { report } = await counter.count(lateBatch([], [gapAt(5, 25)]));
    assert.deepEqual(brief(report), ["incomplete", 5, 5, 50, "21-25", true]);
    const step = await counter.replay({ from: 5, to: 25 }, ...replayed([{ n: 2, slot: 20 }, { n: 22, slot: 22 }]));
    assert.deepEqual([step.counted.map(({ slot }) => slot), step.undecided.map(({ slot }) => slot)], [[22], [20]]);
    assert.deepEqual(brief(step.report), ["incomplete", 6, 5, 50, "", true]);
  });

  test("a record that cannot fit is refused before anything is written", async () => {
    const store = memoryStore();
    const counter = counterOn(store, 3);
    await counter.count(batchOf(rowsOf(1, 2)));
    const { text } = store;
    await assert.rejects(counter.count(batchOf(rowsOf(3, 6))), RangeError);
    await assert.rejects(counter.count(batchOf(rowsOf(3, 4), { gaps: [gapAt(10, 12), gapAt(20, 22)] })), RangeError);
    assert.deepEqual([store.text, store.writes], [text, 1]);
    // With more room the same batch counts, and the record goes on from where it was.
    assert.equal((await counterOn(store, 6).count(batchOf(rowsOf(3, 6)))).report.trades, 6);
  });
});

describe("what the trade count refuses", () => {
  /** A counter with trades 1 to 3 and a gap. `refuses` checks that a call changes nothing in its store. */
  async function prepared() {
    const store = memoryStore();
    const counter = counterOn(store);
    await counter.count(batchOf(rowsOf(1, 3), { gaps: [gapAt(20, 25)] }));
    const { text } = store;
    return {
      counter,
      async refuses(call: () => Promise<unknown>, error: RegExp | (new (...args: never[]) => Error), what: string) {
        await assert.rejects(call(), error, what);
        assert.deepEqual([store.text, store.writes], [text, 1], what + " wrote to the store");
        assert.deepEqual(brief(await counter.report()), ["incomplete", 3, 10, 30, "20-25", false], what);
      },
    };
  }

  test("a delivery that contradicts itself or the record is refused whole", async () => {
    const { counter, refuses } = await prepared();
    const event = indexed(rowsOf(4, 4)).events[0]!;
    const withEvents = (...events: unknown[]) => batchOf(rowsOf(4, 4), { events: events as LiveDevnetBatch["events"] });
    const holed = Object.setPrototypeOf(new Array(1), Object.assign([], { 0: event })) as unknown[];
    const cases: [string, () => Promise<unknown>, RegExp][] = [
      ["a counted trade at another slot", () => counter.count(batchOf([{ n: 9, slot: 90 }, { n: 2, slot: 40 }])), /one trade is at slot 20 and at slot 40/u],
      ["one trade twice in a batch, at two slots", () => counter.count(withEvents(event, { ...event, slot: 41 })), /at slot 40 and at slot 41/u],
      ["an id that is not its own", () => counter.count(withEvents(event, { ...event, id: "other" })), /id-mismatch/u],
      ["a slot as text", () => counter.count(withEvents({ ...event, slot: "40" })), /negative-slot/u],
      ["no signature", () => counter.count(withEvents({ ...event, signature: undefined })), /no signature/u],
      ["null for an event", () => counter.count(withEvents(event, null)), /no signature/u],
      ["a hole that its prototype fills", () => counter.count(batchOf(rowsOf(4, 4), { events: holed as LiveDevnetBatch["events"] })), /no signature/u],
      ["events that are no list", () => counter.count(batchOf(rowsOf(4, 4), { events: new Set([event]) as unknown as LiveDevnetBatch["events"] })), /needs a list/u],
      ["gaps that are no list", () => counter.count(batchOf(rowsOf(4, 4), { gaps: undefined as unknown as LiveDevnetGap[] })), /needs a list/u],
      ["a gap that runs backwards", () => counter.count(batchOf(rowsOf(4, 4), { gaps: [gapAt(9, 8)] })), /lower to a higher slot/u],
      ["slots that are not integers", () => counter.count(batchOf(rowsOf(4, 4), { slots: { from: 1, to: 1.5 } })), /safe integers/u],
      ["a replay with a trade outside its range", () => counter.replay({ from: 20, to: 24 }, ...replayed([{ n: 8, slot: 25 }])), /slot 25 is outside the replay/u],
      ["a replay below the first slot", () => counter.replay({ from: 9, to: 25 }, ...replayed([])), /starts below the count/u],
      ["a replay of a negative slot", () => counter.replay({ from: -1, to: 25 }, ...replayed([])), /negative/u],
      ["a replay without its transactions", () => counter.replay({ from: 20, to: 25 }, [], indexed(rowsOf(2, 2))), /read 0 transactions, but its result is of 1/u],
      ["a replay with a result alone", () => counter.replay({ from: 20, to: 25 }, indexed([]) as unknown as RpcTransaction[], indexed([])), /needs a list/u],
      ["a replay without its evidence", () => counter.replay({ from: 20, to: 25 }, [], { ...indexed([]), incomplete: undefined as unknown as IndexResult["incomplete"] }), /undefined/u],
    ];
    for (const [what, call, error] of cases) await refuses(call, error, what);
    // A replay before anything was counted covers slots that nobody watched.
    await assert.rejects(counterOn(memoryStore()).replay({ from: 0, to: 9 }, ...replayed([])), /starts below the count/u);
  });

  test("only trades count, and the old form of an id is the same trade", async () => {
    const counter = counterOn(memoryStore());
    const [event] = indexed(rowsOf(1, 1)).events;
    const fee = { ...event!, kind: "fee-claim" as const, id: event!.id.replace(":trade:", ":fee-claim:") };
    const first = await counter.count(batchOf(rowsOf(1, 1), { events: [{ ...event!, id: sig(1) + ":0" }, fee] }));
    assert.deepEqual([first.counted.length, first.report.trades], [1, 1]);
    const second = await counter.count(batchOf(rowsOf(1, 1)));
    assert.deepEqual([second.counted.length, second.repeated.length, second.report.trades], [0, 1, 1]);
  });

  test("each field of a delivery is read once and before the call returns", async () => {
    const counter = counterOn(memoryStore());
    const reads: string[] = [];
    const spy = <T extends object>(value: T, name: string): T => new Proxy(value, {
      get(target, key, receiver) {
        if (typeof key === "string") reads.push(name + "." + key);
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    const plain = batchOf(rowsOf(1, 1), { gaps: [gapAt(5, 6)] });
    const events = plain.events.map((event) => spy(event, "event"));
    const gaps = plain.gaps.map((gap) => spy({ ...gap, range: spy({ ...gap.range }, "range") }, "gap"));
    const call = counter.count(spy({ ...plain, events, gaps, slots: spy({ ...plain.slots! }, "slots") }, "batch"));
    const before = [...reads].sort();
    assert.equal(new Set(before).size, before.length, "a field was read twice: " + before.join());
    assert.ok(["batch.events", "event.slot", "gap.range", "range.from", "slots.to"].every((field) => before.includes(field)));
    // The host reuses its lists at once.
    events.length = 0;
    gaps.length = 0;
    const step = await call;
    assert.deepEqual(brief(step.report), ["incomplete", 1, 5, 10, "5-6", false]);
    assert.deepEqual([...reads].sort(), before);
  });

  test("the count of another feed, and options that no feed has, are refused", async () => {
    const store = memoryStore();
    await counterOn(store).count(batchOf(rowsOf(1, 1)));
    const { text } = store;
    for (const other of [{ network: "localnet" as const, address: ADDRESS }, { network: "devnet" as const, address: "Q".repeat(43) }]) {
      const counter = createTradeCounter({ store, ...other });
      await assert.rejects(counter.report(), /another address or network/u);
      await assert.rejects(counter.count(batchOf(rowsOf(2, 2))), CheckpointError);
    }
    assert.equal(store.text, text);
    assert.throws(() => createTradeCounter({ store, network: "mainnet" as "devnet", address: ADDRESS }), CheckpointError);
    assert.throws(() => createTradeCounter({ store, network: "devnet", address: "" }), CheckpointError);
    for (const maxEntries of [0, -1, 1.5, Number.NaN]) assert.throws(() => counterOn(store, maxEntries), RangeError);
  });
});

describe("the stored text of the trade count", () => {
  const sealed = (fields: object) => {
    const text = JSON.stringify(fields);
    return text.slice(0, -1) + ",\"sha256\":\"" + createHash("sha256").update(text).digest("hex") + "\"}";
  };
  const sound: TradeCount = {
    version: 1, network: "devnet", address: ADDRESS, trades: 5, fromSlot: 10, throughSlot: 50, partial: false,
    gaps: [{ from: 20, to: 30 }], floorSlot: 40, counted: [{ id: "b", slot: 40 }, { id: "a", slot: 50 }],
  };

  test("it reads back exactly, and any flipped character is refused", () => {
    const text = encodeTradeCount(sound);
    assert.equal(text, sealed(sound));
    assert.deepEqual(decodeTradeCount(text), sound);
    for (let at = 0; at < text.length; at += 1) {
      const flipped = text.slice(0, at) + String.fromCharCode(text.charCodeAt(at) ^ 1) + text.slice(at + 1);
      assert.throws(() => decodeTradeCount(flipped), CheckpointError, "character " + at);
    }
    for (const bad of ["", "null", "[]", "7", text.slice(0, -1), text + " ", undefined, null]) assert.throws(() => decodeTradeCount(bad), CheckpointError);
  });

  test("a wrong field is refused, also under a matching checksum", () => {
    const { fromSlot: _, ...withoutFrom } = sound;
    const wrong: [string, object][] = [
      ["no first slot", withoutFrom], ["an extra field", { ...sound, extra: 1 }], ["mainnet", { ...sound, network: "mainnet" }],
      ["fewer trades than ids", { ...sound, trades: 1 }], ["half a trade", { ...sound, trades: 5.5 }], ["a negative slot", { ...sound, floorSlot: -1 }],
      ["partial as text", { ...sound, partial: "no" }], ["one id twice", { ...sound, counted: [{ id: "a", slot: 1 }, { id: "a", slot: 2 }] }],
      ["an id without a slot", { ...sound, counted: [{ id: "a" }] }], ["an empty id", { ...sound, counted: [{ id: "", slot: 1 }] }],
      ["gaps out of order", { ...sound, gaps: [{ from: 9, to: 9 }, { from: 1, to: 2 }] }], ["a gap that runs backwards", { ...sound, gaps: [{ from: 9, to: 1 }] }],
    ];
    for (const [what, fields] of wrong) {
      assert.throws(() => decodeTradeCount(sealed(fields)), (error) => error instanceof CheckpointError && error.code === "corrupt", what);
    }
    assert.throws(() => decodeTradeCount(sealed({ ...sound, version: 2 })), (error) => error instanceof CheckpointError && error.code === "unsupported-version");
  });

  test("the file store holds only a trade count, and damage never reads as a fresh start", async () => {
    const path = freshFile();
    const checkpoint = encodeCheckpoint({ version: 1, slot: 7, signature: "s-a", slotSignatures: ["s-a"] });
    const store = new FileTradeCountStore(path);
    assert.throws(() => store.write(checkpoint), CheckpointError);
    assert.equal(store.read(), null, "a refused write creates nothing");
    await counterOn(store).count(batchOf(rowsOf(1, 2)));
    assert.throws(() => new FileCheckpointStore(path).read(), CheckpointError, "a checkpoint store refuses the trade count");
    const text = readFileSync(path, "utf8");
    writeFileSync(path, text.slice(0, 40));
    await assert.rejects(counterOn(store).report(), CheckpointError);
    await assert.rejects(counterOn(store).count(batchOf(rowsOf(3, 3))), CheckpointError);
    assert.equal(readFileSync(path, "utf8"), text.slice(0, 40), "the damaged file stays as it is");
    // The size bound holds on the way in and on the way out: 643 characters for a bound of one.
    const small = new FileTradeCountStore(path, { maxSlotSignatures: 1 });
    const long = encodeTradeCount({ ...sound, address: "a", counted: [{ id: "x".repeat(400), slot: 1 }] });
    const tooLong = (error: unknown) => error instanceof CheckpointLimitError && error.code === "file-over-limit" && error.limit === 643;
    assert.throws(() => small.write(long), tooLong);
    store.write(long);
    assert.throws(() => small.read(), tooLong);
  });
});

describe("the trade count against a plain model", () => {
  /** A small seeded generator (mulberry32), so a failure names a seed that repeats it. */
  function random(seed: number) {
    let state = seed;
    return (below: number) => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) % below;
    };
  }

  const inside = (slot: number, ranges: readonly SlotRange[]) => ranges.some(({ from, to }) => slot >= from && slot <= to);
  const idsOf = (rows: readonly Row[]) => rows.flatMap(({ n, trades = 1 }) => numbers(1, trades).map((i) => n + "/" + i));

  test("random batches, gaps, crashes, late trades and replays never count twice, and a missing trade shows", async () => {
    const seen = { exact: 0, partial: 0, replays: 0, crashes: 0, late: 0, refused: 0 };
    for (let seed = 1; seed <= 200; seed += 1) {
      const next = random(seed);
      const isAmple = seed % 2 === 0;
      const store = memoryStore();
      let maxEntries = isAmple ? 1_000 : 12;
      let counter = counterOn(store, maxEntries);
      const chain: Row[] = numbers(1, 40).map((n) => ({ n, slot: 100 + Math.floor(n / 2) * 2, trades: 1 + next(2) }));
      /** The model keeps every id and open slot, without any bound. */
      const delivered = new Set<string>();
      let open: number[] = [];
      let through: number | null = null;
      /** Transactions that a listing lacked without a word. They turn up late. */
      const hidden: Row[] = [];

      /** Runs one call as a host does: when the record cannot fit, nothing was written. It then goes on with more room. */
      const run = async (call: () => Promise<{ readonly report: TradeCountReport; readonly counted: readonly unknown[] }>) => {
        for (;;) {
          const { text } = store;
          try {
            const step = await call();
            const { status, trades, throughSlot, openGaps, partial } = step.report;
            const at = "seed " + seed + ", slot " + through;
            assert.equal(throughSlot, through, at);
            if (partial) assert.deepEqual([status, trades! <= delivered.size], ["incomplete", true], at);
            else {
              const slots = numbers(100, 141).filter((slot) => inside(slot, openGaps));
              assert.deepEqual([status, trades, slots], [open.length > 0 ? "incomplete" : "no-open-gap", delivered.size, open], at);
            }
            return step;
          } catch (error) {
            if (!(error instanceof RangeError)) throw error;
            assert.equal(store.text, text, "a refused delivery was written");
            assert.equal(isAmple, false);
            seen.refused += 1;
            counter = counterOn(store, (maxEntries += 4));
          }
        }
      };

      for (let at = 0; at < chain.length;) {
        // The feed passes the next few transactions. It reports the first ones as a gap, or it misses one silently.
        const end = Math.min(chain.length, at + 2 + next(5));
        const passed = chain.slice(at, end);
        const [first, last] = [passed[0]!.slot, passed.at(-1)!.slot];
        const lost = next(3) === 0 ? 1 + next(passed.length - 1) : 0;
        const gaps = lost > 0 ? [gapAt(first, passed[lost]!.slot)] : [];
        const kept = passed.slice(lost);
        if (lost === 0 && next(4) === 0) hidden.push(...kept.splice(next(kept.length), 1));
        const splitsSlot = chain[end]?.slot === last;
        for (const id of idsOf(kept)) delivered.add(id);
        for (const { range } of gaps) open = [...new Set([...open, ...numbers(range.from, range.to)])].sort((a, b) => a - b);
        const whole = splitsSlot ? last - 1 : last;
        if (whole >= 100) through = whole;
        const batch = batchOf(kept, { gaps, splitsSlot, slots: { from: first, to: last } });
        let { report } = await run(() => counter.count(batch));
        at = end;

        if (next(3) === 0) {
          // A crash before the checkpoint write: a new process gets the same batch once more.
          seen.crashes += 1;
          counter = counterOn(store, maxEntries);
          const again = await run(() => counter.count(batch));
          assert.equal(again.counted.length, 0, "seed " + seed + ": a repeated batch counted");
          report = again.report;
        }
        if (hidden.length > 0 && next(4) === 0) {
          seen.late += 1;
          const rows = hidden.splice(0);
          for (const id of idsOf(rows)) delivered.add(id);
          ({ report } = await run(() => counter.count(lateBatch(rows))));
          assert.equal((await run(() => counter.count(lateBatch(rows)))).counted.length, 0, "seed " + seed + ": a late trade counted twice");
        }
        const target = report.openGaps[next(Math.max(1, report.openGaps.length))];
        if (target !== undefined && next(2) === 0) {
          seen.replays += 1;
          const range = { from: target.from, to: target.from + next(target.to - target.from + 1) };
          const found = chain.filter(({ slot }) => slot >= range.from && slot <= range.to);
          for (const id of idsOf(found)) delivered.add(id);
          open = open.filter((slot) => slot < range.from || slot > range.to);
          await run(() => counter.replay(range, ...replayed(found)));
          assert.equal((await run(() => counter.replay(range, ...replayed(found)))).counted.length, 0, "seed " + seed + ": a repeated replay counted");
        }
      }
      const { partial } = await counter.report();
      if (isAmple) assert.equal(partial, false, "seed " + seed + ": with enough memory nothing is undecided");
      seen[partial ? "partial" : "exact"] += 1;
    }
    // Every kind of trouble really happened.
    assert.ok(seen.exact >= 100 && Math.min(seen.partial, seen.replays, seen.crashes, seen.late, seen.refused) >= 20, JSON.stringify(seen));
  });
});
