/**
 * The multi-market feed: one ordered stream, markets that come and go, restarts, failures, bounds and stopping.
 *
 * Synthetic only. A fake chain answers the injected ports, signatures are made up at run time, and the timers
 * are virtual: a test fires them in order, so nothing sleeps. No network, no keys and no chain data.
 *
 * Every test runs under the same two checks. The sink refuses a batch that breaks the order or repeats an event.
 * Each checkpoint store refuses a write that passes a trade which is neither committed nor reported as a gap.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { compareEvents } from "@bark/stream";
import {
  FileCheckpointStore,
  createEventMerge,
  decodeCheckpoint,
  startLiveDevnetFeed,
  startMultiMarketFeed,
  type CheckpointStore,
  type DecodedTrade,
  type LiveDevnetLimits,
  type LiveDevnetNotification,
  type LiveDevnetSignature,
  type MergeBatch,
  type MultiMarket,
  type MultiMarketBatch,
  type MultiMarketEndpoint,
  type MultiMarketFailure,
  type MultiMarketFeed,
  type MultiMarketFeedOptions,
  type MultiMarketLimits,
  type RpcTransaction,
} from "../src/index.js";

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
/** Made-up 32 byte addresses, one per market. */
const [A, B, C, D] = ["A", "B", "C", "D"].map((letter) => letter.repeat(43)) as [string, string, string, string];

/** A made-up signature for a number: 88 base58 characters. */
function sig(n: number): string {
  const digits = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let text = "";
  for (let rest = n; rest > 0; rest = Math.floor(rest / 58)) text = digits[rest % 58]! + text;
  return "2".repeat(80) + text.padStart(8, "1");
}

/** Transaction `n` in `slot`, with a single trade in each of its markets. */
interface Row {
  readonly n: number;
  readonly slot: number;
  readonly at: readonly string[];
  readonly err: unknown;
}

const row = (n: number, slot: number, ...at: readonly string[]): Row => ({ n, slot, at, err: null });

function transactionOf({ n, slot, at, err }: Row): RpcTransaction {
  return {
    signature: sig(n), slot, blockTime: 1_700_000_000 + slot,
    transaction: { message: { accountKeys: [...at] } },
    meta: { err, logMessages: at.map((market) => "trade " + n + " " + market) },
  };
}

function decode(tx: RpcTransaction): DecodedTrade[] {
  return (tx.meta?.logMessages ?? []).flatMap((line) => {
    const [, n, mint] = /^trade (\d+) (\w+)$/u.exec(line) ?? [];
    return n === undefined ? [] : [{ mint: mint!, price: 2, baseSize: BigInt(n), quoteSize: 2n * BigInt(n) }];
  });
}

/** Virtual timers. `fire` runs the next one that is due and moves the clock to it. */
function virtualTimers() {
  const active = new Map<number, { readonly at: number; readonly run: () => void }>();
  let id = 0;
  let now = 0;
  return {
    active,
    now: () => now,
    /** Moves the clock when no timer is due before that. */
    moveTo: (time: number) => void (now = Math.max(now, time)),
    timers: {
      set(run: () => void, ms: number): number {
        active.set((id += 1), { at: now + ms, run });
        return id;
      },
      clear: (timer: unknown) => void active.delete(timer as number),
    },
    fire(): boolean {
      let next: [number, { readonly at: number; readonly run: () => void }] | undefined;
      for (const entry of active) if (next === undefined || entry[1].at < next[1].at) next = entry;
      if (next === undefined) return false;
      active.delete(next[0]);
      now = next[1].at;
      next[1].run();
      return true;
    },
  };
}

type Clock = ReturnType<typeof virtualTimers>;

/** Lets every promise settle that needs no timer. */
const settle = () => new Promise<void>((resolve) => void setImmediate(resolve));

/** Fires timers one by one until the condition holds. */
async function until(clock: Clock, condition: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 20_000; i += 1) {
    await settle();
    if (condition()) return;
    if (!clock.fire()) break;
  }
  assert.fail("never happened: " + what);
}

/** Lets `ms` go by and fires every timer that is due on the way. */
async function pass(clock: Clock, ms: number): Promise<void> {
  const end = clock.now() + ms;
  for (await settle(); [...clock.active.values()].some((timer) => timer.at <= end); await settle()) clock.fire();
  clock.moveTo(end);
}

/** A node on top of a chain. To make the node misbehave, a test changes `chain` or `tip` or one of the reads. */
function nodeOn(chain: Row[], id = "node-a") {
  const calls: string[] = [];
  const open: { readonly address: string; readonly onLogs: (n: LiveDevnetNotification) => void; readonly onClose: () => void }[] = [];
  const node = {
    chain, calls, genesis: DEVNET,
    /** The newest finalized slot. */
    tip: 1_000,
    /** How many slots the listings of one market lag the tip. */
    lag: (_: string): number => 0,
    list(address: string, limit: number, before?: string): LiveDevnetSignature[] {
      const rows = node.chain.filter((entry) => entry.at.includes(address) && entry.slot <= node.tip - node.lag(address)).reverse();
      const start = before === undefined ? 0 : rows.findIndex((entry) => sig(entry.n) === before) + 1;
      return rows.slice(start, start + limit).map(({ n, slot, err }) => ({ signature: sig(n), slot, err }));
    },
    read: async (signature: string): Promise<RpcTransaction | null> => {
      const found = node.chain.find(({ n }) => sig(n) === signature);
      return found === undefined ? null : transactionOf(found);
    },
    slot: async (): Promise<number> => node.tip,
    subscribe: async (_: string): Promise<void> => {},
    announce(...rows: readonly Row[]) {
      for (const { n, slot, at } of rows) for (const sub of [...open]) if (at.includes(sub.address)) sub.onLogs({ signature: sig(n), slot });
    },
    /** New finalized transactions: the tip moves with them. Quiet ones are not announced. */
    addQuiet(...rows: readonly Row[]) {
      node.chain.push(...rows);
      node.chain.sort((a, b) => a.slot - b.slot);
      node.tip = Math.max(node.tip, ...rows.map((entry) => entry.slot));
    },
    add(...rows: readonly Row[]) {
      node.addQuiet(...rows);
      node.announce(...rows);
    },
    /** The remote end drops every connection, or those of one market. */
    drop(address?: string) {
      for (const sub of [...open]) {
        if (address !== undefined && sub.address !== address) continue;
        open.splice(open.indexOf(sub), 1);
        sub.onClose();
      }
    },
    open: () => open.map((sub) => sub.address).sort(),
    count: (call: string) => calls.filter((other) => other === call).length,
    endpoint: null as unknown as MultiMarketEndpoint,
  };
  node.endpoint = {
    id,
    rpc: {
      getGenesisHash: async () => (calls.push("genesis"), node.genesis),
      getSignaturesForAddress: async ({ address, limit, before }) => (calls.push("list " + address[0]), node.list(address, limit, before)),
      getTransaction: (signature) => (calls.push("read"), node.read(signature)),
      getSlot: () => (calls.push("slot"), node.slot()),
    },
    subscriptions: {
      async subscribeLogs({ address }, handlers) {
        await node.subscribe(address);
        const sub = { address, ...handlers };
        open.push(sub);
        return { close: () => void (open.includes(sub) && open.splice(open.indexOf(sub), 1)) };
      },
    },
  };
  return node;
}

type Node = ReturnType<typeof nodeOn>;

/** What the host has stored, over all runs. It checks what the feed promises about every batch. */
function hostSink() {
  const batches: MultiMarketBatch[] = [];
  /** Every committed trade as "number market", and every transaction that a gap named. */
  const stored = new Set<string>();
  const reported = new Set<string>();
  let ids = new Set<string>();
  let frontier = -1;
  return {
    batches, stored, reported,
    /** A new run may deliver again what the run before could not finish. */
    restart() {
      ids = new Set();
      frontier = -1;
    },
    commit(batch: MultiMarketBatch): void {
      const { events, late, through, markets } = batch;
      assert.deepEqual(events, [...events].sort(compareEvents), "a batch is not in replay order");
      for (const event of events) {
        assert.ok(!ids.has(event.id), "an event came twice");
        ids.add(event.id);
        if (!late) assert.ok(event.slot > frontier, "an event missed its place without a mark");
        stored.add(String((event.payload as { baseSize: bigint }).baseSize) + " " + event.mint);
      }
      assert.ok((through ?? -1) >= frontier, "the frontier went back");
      frontier = through ?? -1;
      for (const { gaps } of markets) for (const { holes } of gaps) for (const { signature } of holes) reported.add(signature);
      batches.push(batch);
    },
    /** The delivered transaction numbers, batch after batch. */
    sold: () => batches.flatMap((batch) => numbersOf(batch)),
    gaps: () => batches.flatMap((batch) => batch.markets.flatMap(({ gaps }) => gaps)),
  };
}

type Sink = ReturnType<typeof hostSink>;

const numbersOf = (batch: MultiMarketBatch) => batch.events.map((event) => Number((event.payload as { baseSize: bigint }).baseSize));
/** The batches that hold events. */
const trades = (sink: Sink) => sink.batches.filter((batch) => batch.events.length > 0);

/** A store that refuses a checkpoint which passes a trade that the sink does not have. */
function guardedStore(address: string, chain: () => readonly Row[], sink: Sink, store: CheckpointStore = memoryStore()) {
  const guarded = {
    writes: 0,
    slot: async () => {
      const text = await store.read();
      return text === null ? null : decodeCheckpoint(text).slot;
    },
    read: () => store.read(),
    write(text: string) {
      const { slot, slotSignatures } = decodeCheckpoint(text);
      for (const entry of chain()) {
        if (entry.err !== null || !entry.at.includes(address) || entry.slot > slot) continue;
        if (entry.slot === slot && !slotSignatures.includes(sig(entry.n))) continue;
        const known = entry.at.every((market) => sink.stored.has(entry.n + " " + market)) || sink.reported.has(sig(entry.n));
        assert.ok(known, "the checkpoint of " + address[0] + " passed trade " + entry.n + " before its commit");
      }
      guarded.writes += 1;
      return store.write(text);
    },
  };
  return guarded satisfies CheckpointStore;
}

function memoryStore(text: string | null = null): CheckpointStore & { text: string | null } {
  const store = { text, read: () => store.text, write: (next: string) => void (store.text = next) };
  return store;
}

type Stores = Record<string, ReturnType<typeof guardedStore>>;

type Given = Omit<Partial<MultiMarketFeedOptions>, "limits" | "marketLimits" | "markets"> & {
  readonly markets?: readonly string[];
  readonly limits?: Partial<MultiMarketLimits>;
  readonly marketLimits?: Partial<LiveDevnetLimits>;
  readonly sink?: Sink;
  readonly stores?: Stores;
};

function start(nodes: readonly Node[], { markets = [A, B], sink = hostSink(), stores = {}, ...given }: Given = {}) {
  const clock = virtualTimers();
  const failures: MultiMarketFailure[] = [];
  const market = (address: string): MultiMarket => ({
    address, source: "pumpfun", checkpoint: (stores[address] ??= guardedStore(address, () => nodes[0]!.chain, sink)),
  });
  sink.restart();
  const feed = startMultiMarketFeed({
    cluster: "devnet", endpoints: nodes.map((node) => node.endpoint), indexers: { pumpfun: { decode } },
    markets: markets.map(market), commit: sink.commit, onFailure: (failure) => void failures.push(failure), timers: clock.timers, ...given,
  });
  return {
    clock, sink, stores, failures, feed, market,
    codes: () => failures.map((failure) => failure.code),
    place: (address: string) => feed.status().markets.find((other) => other.address === address)?.place,
    isLive: () => feed.status().markets.every((other) => other.feed.phase === "live"),
  };
}

/** Stops the feed and checks what every stop promises. */
async function stopCleanly(feed: MultiMarketFeed, clock: Clock, ...nodes: readonly Node[]): Promise<void> {
  const stopped = feed.stop();
  assert.equal(clock.active.size, 0, "stop left a timer");
  assert.deepEqual(nodes.flatMap((node) => node.open()), [], "stop left a subscription open");
  const last = await stopped;
  assert.deepEqual([last.phase, last.bufferedEvents], ["stopped", 0]);
  await settle();
  assert.equal(clock.active.size, 0, "a timer was set after the stop");
  assert.deepEqual(nodes.flatMap((node) => node.open()), [], "a subscription was opened after the stop");
}

const never = () => new Promise<never>(() => {});
const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe("many markets come out as one ordered stream", () => {
  test("two backfills are merged by slot, and each market keeps its own checkpoint", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B), row(3, 30, A), row(4, 40, B), row(5, 50, A), row(6, 60, B)]);
    const { clock, sink, stores, feed, failures } = start([node]);
    await until(clock, () => sink.sold().length === 6, "all trades");
    // Trade 6 had to wait: so far market A was only known to be complete up to slot 50.
    assert.deepEqual(trades(sink).map((batch) => [numbersOf(batch), batch.through, batch.late, batch.behind]), [
      [[1, 2, 3, 4, 5], 50, false, []], [[6], 60, false, []],
    ]);
    assert.deepEqual(sink.batches[0]!.markets.map(({ address, source, endpoint, slots, stats }) => [address, source, endpoint, slots, stats.indexed]), [
      [A, "pumpfun", "node-a", { from: 10, to: 50 }, 3], [B, "pumpfun", "node-a", { from: 20, to: 60 }, 3],
    ]);
    await until(clock, isStored(stores, { [A]: 50, [B]: 60 }), "both checkpoints");
    const { counts, phase, bufferedEvents, markets } = feed.status();
    assert.deepEqual([phase, bufferedEvents, markets.map((market) => market.place)], ["running", 0, ["in-order", "in-order"]]);
    assert.deepEqual(counts, { batches: 2, events: 6, late: 0, repeated: 0, gaps: 0, failures: 0 });
    assert.deepEqual(failures, []);
    await stopCleanly(feed, clock, node);
  });

  test("a live trade waits until the quiet markets have proved to have nothing older", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B), row(3, 30, C)]);
    const { clock, sink, feed, isLive } = start([node], { markets: [A, B, C] });
    await until(clock, () => sink.sold().length === 3 && isLive(), "the backfill");
    const before = clock.now();
    // Market A lost its announcement, so only a listing can show the older trade.
    node.addQuiet(row(4, 2_005, A));
    node.add(row(5, 2_010, B));
    await pass(clock, 3_000);
    assert.deepEqual([sink.sold().length, feed.status().bufferedEvents], [3, 1], "nothing had shown yet that the trade is the oldest");
    node.tip = 2_018;
    await until(clock, () => sink.sold().length === 5, "both trades");
    assert.deepEqual([sink.sold(), sink.batches.some((batch) => batch.late)], [[1, 2, 3, 4, 5], false]);
    assert.ok(clock.now() - before < 10_000, "it did not wait for an idle round");
    await stopCleanly(feed, clock, node);
  });

  test("many quiet markets prove themselves at the same time, not one after the other", async () => {
    const markets = numbers(1, 40).map((n) => sig(n).slice(-43));
    const node = nodeOn(markets.map((address, i) => row(i + 1, 10 * (i + 1), address)));
    const { clock, sink, feed, isLive } = start([node], { markets, limits: { maxConcurrentReads: 256 } });
    await until(clock, () => sink.sold().length === 40 && isLive(), "the backfill");
    assert.ok(clock.now() < 10_000, "the backfill took " + clock.now() + " ms");
    const [before, lists] = [clock.now(), node.calls.filter((call) => call.startsWith("list")).length];
    node.add(...markets.map((address, i) => row(100 + i, 2_000 + i, address)));
    node.tip = 2_100;
    await until(clock, () => sink.sold().length === 80, "the live trades");
    assert.ok(clock.now() - before < 10_000, "the live trades took " + (clock.now() - before) + " ms");
    assert.deepEqual([sink.sold(), feed.status().counts.late], [[...numbers(1, 40), ...numbers(100, 139)], 0]);
    assert.ok(node.calls.filter((call) => call.startsWith("list")).length - lists <= 3 * markets.length);
    await stopCleanly(feed, clock, node);
  });

  describe("a market whose own batch waits can still prove how far it is", () => {
    /** Only a listing next to a batch asks for a whole page at once. A round starts with a short one. */
    const isPeek = (limit: number, before?: string) => limit === 1_000 && before === undefined;

    /** Market C is silent after its first trade, and the batches of A and B wait for it and for each other. */
    async function waiting(limits: Partial<MultiMarketLimits> = {}) {
      const node = nodeOn([row(1, 10, A), row(2, 20, B), row(3, 30, C)]);
      const run = start([node], { markets: [A, B, C], limits });
      await until(run.clock, () => run.sink.sold().length === 3 && run.isLive(), "the backfill");
      await pass(run.clock, 2_000);
      return { node, ...run };
    }

    test("an announced trade that the listing lacks still holds back the other markets", async () => {
      const { node, clock, sink, feed } = await waiting();
      const hidden = row(5, 2_004, A);
      node.add(row(4, 2_000, A), row(6, 2_010, B));
      node.announce(hidden);
      node.tip = 2_100;
      await pass(clock, 6_000);
      assert.deepEqual([sink.sold(), feed.status().bufferedEvents], [[1, 2, 3, 4], 1]);
      node.addQuiet(hidden);
      await until(clock, () => sink.sold().length === 6, "the rest");
      assert.deepEqual([sink.sold(), feed.status().counts.late], [[1, 2, 3, 4, 5, 6], 0]);
      await stopCleanly(feed, clock, node);
    });

    test("trades that came after the batch hold the others back, and are not asked for again", async () => {
      const { node, clock, sink, feed } = await waiting();
      const { list } = node;
      // Market C cannot be listed for a while, so nothing leaves.
      node.list = (address, ...query) => {
        if (address === C) throw new Error("rate limit");
        return list(address, ...query);
      };
      node.add(row(4, 2_000, A), row(6, 2_010, B));
      await pass(clock, 1_500);
      node.addQuiet(row(5, 2_004, A));
      node.tip = 2_100;
      await pass(clock, 3_000);
      const before = node.count("list A");
      await pass(clock, 8_000);
      assert.deepEqual([sink.sold(), feed.status().bufferedEvents, node.count("list A")], [[1, 2, 3], 2, before]);
      node.list = list;
      await until(clock, () => sink.sold().length === 6, "the rest");
      assert.deepEqual([sink.sold(), feed.status().counts.late], [[1, 2, 3, 4, 5, 6], 0]);
      await stopCleanly(feed, clock, node);
    });

    test("a market that has more to read is not taken for a stuck one", async () => {
      const node = nodeOn([row(1, 10, A), row(2, 20, B), row(3, 30, A), row(4, 40, B), row(5, 50, A)]);
      node.subscribe = (address) => (address === C ? never() : Promise.resolve());
      const { clock, sink, feed } = start([node], {
        markets: [A, B, C], limits: { maxStallMs: 5_000 }, marketLimits: { maxBatch: 1, requestTimeoutMs: 1_000_000 },
      });
      await until(clock, () => sink.sold().length === 5, "the trades of the healthy markets");
      assert.deepEqual([sink.sold(), sink.batches.filter((batch) => batch.late), clock.now() < 15_000], [[1, 2, 3, 4, 5], [], true]);
      assert.ok(sink.batches.every((batch) => batch.behind.length === 1 && batch.behind[0] === C));
      await stopCleanly(feed, clock, node);
    });

    test("a listing that fails, or that lacks the batch, proves nothing and is repeated", async () => {
      const { node, clock, sink, feed, failures } = await waiting();
      const { list } = node;
      const through = () => feed.status().markets[0]!.through;
      let answer: "failed" | "old" | "good" = "good";
      let isBack = false;
      node.list = (address, ...query) => {
        if (address === C && !isBack) throw new Error("rate limit");
        if (address === A && answer === "failed") throw new Error("rate limit");
        return address === A && answer === "old" ? list(address, ...query).filter((entry) => entry.slot < 2_000) : list(address, ...query);
      };
      node.add(row(4, 2_000, A), row(5, 2_010, B));
      await pass(clock, 1_500);
      node.tip = 2_100;
      for (answer of ["failed", "old"] as const) {
        const before = node.count("list A");
        await pass(clock, 4_000);
        assert.deepEqual([through(), node.count("list A") - before], [2_000, 4], "once in each round interval");
      }
      assert.ok(failures.some((failure) => failure.market === A && failure.code === "read-failed"));
      answer = "good";
      await pass(clock, 1_500);
      assert.deepEqual([through(), sink.sold().length], [2_092, 3]);
      isBack = true;
      await until(clock, () => sink.sold().length === 5, "the rest");
      assert.deepEqual([sink.sold(), feed.status().counts.late], [[1, 2, 3, 4, 5], 0]);
      await stopCleanly(feed, clock, node);
    });

    test("a market that was removed next to such a listing does not act for its successor", async () => {
      const { node, clock, sink, feed, market, place } = await waiting({ maxStallMs: 5_000 });
      const { list } = node;
      let isShut = false;
      node.list = (address, limit, before) => {
        if (address === C || (isShut && address === A && isPeek(limit, before))) throw new Error("rate limit");
        return list(address, limit, before);
      };
      node.add(row(4, 2_000, A), row(5, 2_010, B));
      node.tip = 2_100;
      await until(clock, () => feed.status().markets.at(0)!.through === 2_092, "the proof of market A");
      await feed.remove(A);
      feed.add(market(A));
      // The new market A needs a few attempts. Meanwhile the old one would be allowed to list again.
      isShut = true;
      await pass(clock, 2_500);
      isShut = false;
      // Market C is stuck and is set aside in the end. The new market A is healthy.
      await pass(clock, 15_000);
      assert.deepEqual([sink.sold().length, place(A), place(B), place(C)], [5, "in-order", "in-order", "behind"]);
      await stopCleanly(feed, clock, node);
    });

    test("what it proves is void after a removal", async () => {
      const { node, clock, sink, feed, market, place, codes } = await waiting();
      const { rpc } = node.endpoint;
      let release = () => {};
      const gate = new Promise<void>((resolve) => void (release = resolve));
      const listed = rpc.getSignaturesForAddress;
      let peeks = 0;
      Object.assign(rpc, {
        getSignaturesForAddress: async (query: Parameters<typeof listed>[0], signal: AbortSignal) => {
          const reply = await listed(query, signal);
          if (query.address === A && isPeek(query.limit, query.before) && (peeks += 1) === 1) await gate;
          return reply;
        },
      });
      node.add(row(4, 2_000, A), row(5, 2_010, B));
      node.tip = 2_100;
      await until(clock, () => peeks === 1, "the listing next to the batch");
      const gone = feed.remove(A);
      release();
      await gone;
      assert.deepEqual(codes(), [], "a removal is not a failure");
      node.addQuiet(row(6, 2_005, A));
      feed.add(market(A));
      assert.equal(place(A), "behind");
      await until(clock, () => sink.sold().length === 6, "all trades");
      assert.deepEqual([...sink.sold()].sort((x, y) => x - y), [1, 2, 3, 4, 5, 6]);
      await stopCleanly(feed, clock, node);
    });
  });

  test("a quiet stream asks the nodes for nothing extra", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B)]);
    const { clock, sink, feed, isLive } = start([node]);
    await until(clock, () => sink.sold().length === 2 && isLive(), "the backfill");
    await pass(clock, 5_000);
    const before = node.calls.length;
    await pass(clock, 24_000);
    assert.equal(node.calls.length, before);
    await stopCleanly(feed, clock, node);
  });

  test("a transaction in two markets is delivered once, and both checkpoints pass it", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, A, B), row(3, 30, B)]);
    const { clock, sink, stores, feed } = start([node]);
    await until(clock, () => sink.sold().length === 4, "the backfill");
    // Transaction 2 holds a trade in each market. Both feeds decode both trades.
    assert.deepEqual(sink.batches[0]!.events.map((event) => [event.signature, event.index, event.mint]), [[sig(1), 0, A], [sig(2), 0, A], [sig(2), 1, B]]);
    await until(clock, isStored(stores, { [A]: 20, [B]: 30 }), "both checkpoints");
    assert.equal(feed.status().counts.repeated, 2);
    await stopCleanly(feed, clock, node);
  });

  test("a slot larger than a batch spans several, and the frontier stays below it until the last", async () => {
    const node = nodeOn([row(1, 9, B), row(2, 10, A), row(3, 10, A), row(4, 10, A), row(5, 10, A), row(6, 10, A), row(7, 11, B)]);
    const { clock, sink, feed } = start([node], { marketLimits: { maxBatch: 2 } });
    await until(clock, () => sink.sold().length === 7, "all trades");
    assert.deepEqual(trades(sink).map((batch) => [numbersOf(batch), batch.through, batch.late]), [
      [[1, 2, 3], 9, false], [[4, 5], 9, false], [[6], 10, false], [[7], 11, false],
    ]);
    await stopCleanly(feed, clock, node);
  });

  test("a batch ends with a whole slot when it can", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, A), row(3, 20, A), row(4, 20, A), row(5, 30, A)]);
    const { clock, sink, feed } = start([node], { markets: [A], marketLimits: { maxBatch: 3 } });
    await until(clock, () => sink.sold().length === 5, "all trades");
    assert.deepEqual(trades(sink).map((batch) => [numbersOf(batch), batch.through]), [[[1], 10], [[2, 3, 4], 20], [[5], 30]]);
    await stopCleanly(feed, clock, node);
  });

  for (const [settleSlots, order, late] of [[8, [1, 2, 3, 4, 5], 0], [0, [1, 2, 5, 3, 4], 2]] as const) {
    test("nodes a few slots apart make " + late + " late trades with " + settleSlots + " slots to settle", async () => {
      const node = nodeOn([row(1, 10, A), row(2, 20, B)]);
      const { clock, sink, feed, isLive } = start([node], { limits: { settleSlots } });
      await until(clock, () => sink.sold().length === 2 && isLive(), "the backfill");
      // The node that lists market B is five slots behind the one that names the newest slot.
      node.lag = (address) => (address === B ? 5 : 0);
      node.addQuiet(row(4, 2_008, B));
      node.add(row(5, 2_010, A));
      await pass(clock, 3_000);
      // Trade 3 makes market B list by itself. That listing lacks trade 4 without a sign.
      node.add(row(3, 2_003, B));
      await pass(clock, 3_000);
      for (let i = 0; i < 20; i += 1) {
        node.tip += 1;
        await pass(clock, 1_000);
      }
      await until(clock, () => sink.sold().length === 5, "all trades");
      assert.deepEqual([sink.sold(), feed.status().counts.late], [order, late]);
      await stopCleanly(feed, clock, node);
    });
  }

  test("an announced but unlisted trade holds the later ones back", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B)]);
    const { clock, sink, feed, isLive } = start([node]);
    await until(clock, () => sink.sold().length === 2 && isLive(), "the backfill");
    // Both lie in one slot, so even that slot is not complete yet.
    const hidden = row(3, 2_005, B);
    node.add(row(4, 2_005, A));
    node.announce(hidden);
    node.tip = 3_000;
    const before = node.calls.length;
    await pass(clock, 8_000);
    assert.deepEqual([sink.sold(), feed.status().bufferedEvents], [[1, 2], 1]);
    assert.ok(node.calls.length - before < 40, "it asks again at a steady pace and not in a tight loop");
    node.addQuiet(hidden);
    await until(clock, () => sink.sold().length === 4, "both trades");
    assert.deepEqual([sink.sold(), sink.gaps(), feed.status().counts.late], [[1, 2, 3, 4], [], 0]);
    await stopCleanly(feed, clock, node);
  });

  test("an announced trade in the last slot of a batch keeps that slot open", async () => {
    const node = nodeOn([row(1, 10, A)]);
    const { clock, sink, feed, isLive } = start([node], { markets: [A] });
    await until(clock, () => sink.sold().length === 1 && isLive(), "the backfill");
    const hidden = row(2, 2_000, A);
    node.announce(hidden);
    node.add(row(3, 2_000, A));
    await until(clock, () => sink.sold().length === 2, "the listed one");
    assert.deepEqual([sink.batches.at(-1)!.through, sink.batches.at(-1)!.markets[0]!.splitsSlot], [1_999, true]);
    node.add(hidden);
    await until(clock, () => sink.sold().length === 3, "the other one");
    assert.deepEqual([sink.batches.at(-1)!.late, sink.batches.at(-1)!.through], [false, 2_000]);
    await stopCleanly(feed, clock, node);
  });
});

/** Whether the stores hold these checkpoint slots. It polls, because a write follows its commit. */
function isStored(stores: Stores, wanted: Readonly<Record<string, number>>): () => boolean {
  const seen = new Map<string, number | null>();
  return () => {
    for (const address of Object.keys(wanted)) void stores[address]!.slot().then((slot) => seen.set(address, slot));
    return Object.entries(wanted).every(([address, slot]) => seen.get(address) === slot);
  };
}

describe("markets come and go while the feed runs", () => {
  test("a market that joins later catches up and does not hold up the others", async () => {
    const node = nodeOn([row(1, 10, C), row(2, 20, A), row(3, 30, C), row(4, 40, B)]);
    const { clock, sink, feed, market, place, isLive } = start([node]);
    await until(clock, () => sink.sold().length === 2 && isLive(), "the first two markets");
    const { read } = node;
    let release = () => {};
    const gate = new Promise<void>((resolve) => void (release = resolve));
    node.read = async (signature) => (signature === sig(1) && (await gate), read(signature));
    feed.add(market(C));
    await settle();
    node.add(row(5, 2_000, A));
    node.tip = 2_100;
    await until(clock, () => sink.sold().length === 3, "a trade next to the backfill");
    assert.deepEqual([place(C), sink.batches.at(-1)!.behind, sink.batches.at(-1)!.through], ["behind", [C], 2_000]);

    release();
    await until(clock, () => sink.sold().length === 5 && place(C) === "in-order", "the backfill of the new market");
    assert.deepEqual(trades(sink).at(-1)!.late, true, "its trades missed their place");
    node.addQuiet(row(6, 3_000, C));
    node.add(row(7, 3_001, A));
    node.tip = 3_100;
    await until(clock, () => sink.sold().length === 7, "the trades after that");
    assert.deepEqual([sink.sold().slice(-2), sink.batches.at(-1)!.behind, sink.batches.at(-1)!.late], [[6, 7], [], false]);
    await stopCleanly(feed, clock, node);
  });

  test("a market joins the order even next to one that trades in every slot", async () => {
    const node = nodeOn([row(1, 900, A)]);
    const { clock, sink, feed, market, place } = start([node], { markets: [A] });
    await until(clock, () => sink.sold().length === 1, "the first trade");
    feed.add(market(B));
    let n = 1;
    for (let i = 0; i < 40; i += 1) {
      n += 1;
      node.add(row(n, 2_000 + n, A));
      await pass(clock, 400);
    }
    assert.equal(place(B), "in-order");
    node.addQuiet(row(900, 2_100, B));
    node.add(row(901, 2_101, A));
    node.tip = 2_200;
    await until(clock, () => sink.sold().includes(901), "the last trade");
    assert.deepEqual(sink.sold().slice(-2), [900, 901]);
    await stopCleanly(feed, clock, node);
  });

  test("nobody is stuck once the trade that waited is gone", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B)]);
    const { clock, sink, feed, place, isLive } = start([node], { limits: { maxStallMs: 5_000 }, marketLimits: { maxFailures: 1_000 } });
    await until(clock, () => sink.sold().length === 2 && isLive(), "the backfill");
    const { list } = node;
    node.list = (address, ...query) => {
      if (address === A) throw new Error("rate limit");
      return list(address, ...query);
    };
    node.add(row(3, 2_000, B));
    await pass(clock, 3_000);
    assert.equal(feed.status().bufferedEvents, 1);
    await feed.remove(B);
    await pass(clock, 10_000);
    assert.equal(place(A), "in-order");
    await stopCleanly(feed, clock, node);
  });

  test("a removed market is let go at once, and starting it again loses and repeats nothing", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B), row(3, 30, B), row(4, 40, B)]);
    // Market C never answers, so what lies after its last proof has to wait.
    node.subscribe = (address) => (address === C ? never() : Promise.resolve());
    const { clock, sink, stores, feed, market } = start([node], { markets: [A, B, C] });
    await settle();
    assert.deepEqual([feed.status().bufferedEvents, sink.batches.length], [4, 0]);
    const gone = await feed.remove(B);
    assert.deepEqual([gone.place, gone.address, gone.feed.phase, gone.feed.counts.failures], ["ended", B, "stopped", 0]);
    assert.deepEqual([node.open(), feed.status().bufferedEvents, await stores[B]!.slot()], [[A], 1, null]);
    await feed.remove(C);
    await until(clock, () => sink.sold().length === 1, "the trade that is left");

    feed.add(market(B));
    await until(clock, () => sink.sold().length === 4, "the trades of the market that came back");
    assert.deepEqual([sink.sold(), sink.gaps()], [[1, 2, 3, 4], []]);
    await stopCleanly(feed, clock, node);
  });

  test("a removal waits for a commit with its events, checkpoint included", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B), row(3, 30, A)]);
    const sink = hostSink();
    let finish = () => {};
    const { clock, stores, feed } = start([node], {
      sink, markets: [A, B],
      commit: async (batch) => {
        await new Promise<void>((resolve) => void (finish = resolve));
        sink.commit(batch);
      },
    });
    await settle();
    let isGone = false;
    const gone = feed.remove(B).then(() => void (isGone = true));
    assert.equal(feed.remove(B), feed.remove(B), "a second removal is the same one");
    await settle();
    assert.deepEqual([isGone, node.open(), feed.status().markets.length], [false, [A], 2]);
    finish();
    await gone;
    assert.deepEqual([sink.sold(), await stores[B]!.slot(), feed.status().markets.length], [[1, 2], 20, 1]);
    finish();
    await until(clock, () => (finish(), sink.sold().length === 3), "the rest of the other market");
    await stopCleanly(feed, clock, node);
  });

  test("a batch that has left in part is read again after a removal, but not delivered again", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B), row(3, 30, A)]);
    const sink = hostSink();
    const { clock, stores, feed, market } = start([node], { sink });
    await settle();
    // Market B proves slot 20 only, so trade 3 still waits. Trade 1 has left in the same batch of market A.
    assert.deepEqual([sink.sold(), feed.status().bufferedEvents, await stores[A]!.slot()], [[1, 2], 1, null]);
    await feed.remove(A);
    assert.equal(await stores[A]!.slot(), null);
    feed.add(market(A));
    await until(clock, () => sink.sold().length === 3, "the last trade");
    assert.deepEqual([sink.sold(), feed.status().counts.repeated], [[1, 2, 3], 1]);
    await stopCleanly(feed, clock, node);
  });

  test("the feed can start without any market", async () => {
    const node = nodeOn([row(1, 10, A)]);
    const { clock, sink, feed, market } = start([node], { markets: [] });
    await pass(clock, 60_000);
    assert.deepEqual([node.calls, feed.status().through], [[], null]);
    feed.add(market(A));
    await until(clock, () => sink.sold().length === 1, "the trade");
    await assert.rejects(feed.remove(D), /not watched/u);
    await stopCleanly(feed, clock, node);
  });
});

describe("a restart goes on from the checkpoints", () => {
  test("file checkpoints survive the process, even one that was written by a single feed", async () => {
    const chain = [row(1, 10, A), row(2, 20, B), row(3, 30, A), row(4, 40, B)];
    const folder = mkdtempSync(join(tmpdir(), "multi-market-"));
    after(() => rmSync(folder, { recursive: true, force: true }));
    const node = nodeOn(chain);
    const sink = hostSink();
    const files = () => Object.fromEntries([A, B].map((address) => [
      address, guardedStore(address, () => node.chain, sink, new FileCheckpointStore(join(folder, address[0] + ".json"))),
    ]));

    // First the single feed of an earlier version, for one market.
    const clock = virtualTimers();
    const single = startLiveDevnetFeed({
      cluster: "devnet", address: A, endpoints: [node.endpoint], indexer: { source: "pumpfun", decode }, timers: clock.timers,
      checkpoint: files()[A]!, commit: ({ events }) => void events.forEach(({ slot }) => sink.stored.add((slot === 10 ? 1 : 3) + " " + A)),
    });
    await until(clock, () => single.status().phase === "live", "the single feed");
    await single.stop();

    const first = start([node], { sink, stores: files() });
    await until(first.clock, () => sink.sold().length === 2 && first.isLive(), "market B");
    assert.deepEqual([sink.sold(), sink.batches.map((batch) => batch.late)], [[2, 4], [true, false]], "the stream had reached slot 30 before");
    node.add(row(5, 2_000, A));
    node.tip = 2_100;
    await until(first.clock, () => sink.sold().length === 3, "a live trade");
    await stopCleanly(first.feed, first.clock, node);

    node.addQuiet(row(6, 3_000, B), row(7, 3_010, A), row(8, 3_020, B));
    const second = start([node], { sink, stores: files() });
    await until(second.clock, () => sink.sold().length === 6, "the trades of the time in between");
    assert.deepEqual([sink.sold(), sink.gaps(), second.feed.status().counts.late], [[2, 4, 5, 6, 7, 8], [], 0]);
    await stopCleanly(second.feed, second.clock, node);
  });

  test("a crash between the commit and the checkpoints loses nothing", async () => {
    const chain = [row(1, 10, A), row(2, 20, B), row(3, 30, A), row(4, 40, B), row(5, 50, A)];
    const node = nodeOn(chain);
    const sink = hostSink();
    const texts = { [A]: memoryStore(), [B]: memoryStore() };
    const stores = Object.fromEntries([A, B].map((address) => [address, guardedStore(address, () => chain, sink, texts[address]!)]));
    let atCrash: (string | null)[] | null = null;
    const first = start([node], {
      sink, stores, marketLimits: { maxBatch: 1 },
      commit: (batch) => {
        sink.commit(batch);
        // The host has stored trade 3. This is what the disk holds at that moment.
        if (numbersOf(batch).includes(3)) atCrash ??= [texts[A]!.text, texts[B]!.text];
      },
    });
    await until(first.clock, () => atCrash !== null, "the crash");
    await first.feed.stop();
    [texts[A]!.text, texts[B]!.text] = atCrash!;
    const before = sink.batches.length;
    const second = start([node], { sink, stores });
    await until(second.clock, () => sink.stored.size === 5, "the rest");
    const again = sink.batches.slice(before).flatMap(numbersOf);
    assert.ok(again.includes(3) && !again.includes(1), "only what the checkpoint did not cover is read again");
    await stopCleanly(second.feed, second.clock, node);
  });
});

describe("a failure costs time, not trades", () => {
  test("a failed commit is repeated, and no market reconnects for it", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B), row(3, 30, A)]);
    const sink = hostSink();
    let failures = 3;
    const { clock, stores, feed, codes } = start([node], {
      sink,
      commit: (batch) => {
        if (failures > 0) {
          failures -= 1;
          throw new Error("disk full");
        }
        assert.deepEqual([stores[A]!.writes, stores[B]!.writes].filter((writes) => writes > 1), []);
        sink.commit(batch);
      },
    });
    await until(clock, () => sink.sold().length === 3, "the commits");
    assert.deepEqual([sink.sold(), codes()], [[1, 2, 3], ["commit-failed", "commit-failed", "commit-failed"]]);
    assert.deepEqual(feed.status().markets.map((market) => [market.feed.counts.sessions, market.feed.counts.failures]), [[1, 0], [1, 0]]);
    await stopCleanly(feed, clock, node);
  });

  test("a checkpoint that cannot be written is written later, and its events are not delivered twice", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B), row(3, 30, A)]);
    const sink = hostSink();
    const text = memoryStore();
    let failures = 2;
    const stores = { [A]: guardedStore(A, () => node.chain, sink, {
      read: () => text.read(),
      write: (next) => {
        if ((failures -= 1) >= 0) throw new Error("disk full");
        text.write(next);
      },
    }) };
    const { clock, feed, failures: seen } = start([node], { sink, stores });
    await until(clock, isStored(stores, { [A]: 30 }), "the checkpoint");
    assert.deepEqual(seen.map((failure) => [failure.market, failure.code]), Array(2).fill([A, "checkpoint-failed"]));
    assert.deepEqual([sink.sold(), feed.status().counts], [[1, 2, 3], { batches: 2, events: 3, late: 0, repeated: 0, gaps: 0, failures: 2 }]);
    await stopCleanly(feed, clock, node);
  });

  test("a commit that always fails ends the feed and moves no checkpoint at all", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B)]);
    const { clock, stores, feed, failures } = start([node], {
      marketLimits: { maxFailures: 4 }, commit: () => Promise.reject(new Error("disk gone")),
    });
    await until(clock, () => feed.status().phase === "failed", "the end");
    const last = await feed.done;
    assert.deepEqual([last.phase, last.lastFailure, last.counts.failures, last.counts.events], ["failed", "commit-failed", 4, 0]);
    assert.deepEqual(failures.map(({ market, code, cause }) => [market, code, (cause as Error).message]), Array(4).fill([null, "commit-failed", "disk gone"]));
    assert.deepEqual([await stores[A]!.slot(), await stores[B]!.slot(), node.open(), clock.active.size], [null, null, [], 0]);
    assert.throws(() => feed.add({ address: C, source: "pumpfun", checkpoint: memoryStore() }), /has ended/u);
  });

  test("a stuck market holds the stream only for a bounded time, is named, and comes back", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B)]);
    const { clock, sink, feed, place, isLive } = start([node], { limits: { maxStallMs: 9_000 }, marketLimits: { maxFailures: 1_000 } });
    await until(clock, () => sink.sold().length === 2 && isLive(), "the backfill");
    const { list } = node;
    node.list = (address, ...query) => {
      if (address === B) throw new Error("rate limit");
      return list(address, ...query);
    };
    node.addQuiet(row(3, 2_000, B));
    node.add(row(4, 2_010, A));
    node.tip = 2_100;
    await pass(clock, 8_000);
    assert.deepEqual([sink.sold(), place(B), feed.status().bufferedEvents], [[1, 2], "in-order", 1]);
    await until(clock, () => sink.sold().length === 3, "the trade of the healthy market");
    assert.deepEqual([sink.batches.at(-1)!.behind, sink.batches.at(-1)!.late, place(B)], [[B], false, "behind"]);
    // The next trade does not wait for the stuck market again.
    const before = clock.now();
    node.add(row(5, 2_020, A));
    await until(clock, () => sink.sold().length === 4, "the next trade");
    assert.ok(clock.now() - before < 3_000);

    node.list = list;
    await until(clock, () => sink.sold().length === 5 && place(B) === "in-order", "the recovery");
    assert.deepEqual([sink.sold(), sink.batches.at(-1)!.late, sink.gaps()], [[1, 2, 4, 5, 3], true, []]);
    await stopCleanly(feed, clock, node);
  });

  test("a quiet market next to a busy one is never taken for stuck", async () => {
    const node = nodeOn([row(1, 900, A), row(2, 901, B)]);
    const { clock, sink, feed, isLive } = start([node], { limits: { maxStallMs: 5_000 } });
    await until(clock, () => sink.sold().length === 2 && isLive(), "the backfill");
    // A trade in every slot for 40 seconds, so something waits for market B.
    for (let n = 3; n <= 102; n += 1) {
      node.add(row(n, 2_000 + n, A));
      await pass(clock, 400);
    }
    node.tip += 10;
    await until(clock, () => sink.sold().length === 102, "all trades");
    assert.deepEqual([sink.sold(), sink.batches.filter((batch) => batch.late || batch.behind.length > 0)], [numbers(1, 102), []]);
    await stopCleanly(feed, clock, node);
  });

  test("several stuck markets cost the time of one", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B), row(3, 30, C), row(4, 40, D)]);
    const { clock, sink, feed, isLive } = start([node], { markets: [A, B, C, D], limits: { maxStallMs: 9_000 }, marketLimits: { maxFailures: 1_000 } });
    await until(clock, () => sink.sold().length === 4 && isLive(), "the backfill");
    // Each is a little further than the one before when all three break down.
    node.add(row(5, 2_000, A), row(6, 2_010, B), row(7, 2_020, C));
    const { list } = node;
    await pass(clock, 2_500);
    node.list = (address, ...query) => {
      if (address !== D) throw new Error("rate limit");
      return list(address, ...query);
    };
    node.add(row(8, 2_030, D));
    node.tip = 2_100;
    const before = clock.now();
    await until(clock, () => sink.sold().includes(8), "the trade of the healthy market");
    assert.ok(clock.now() - before < 13_000, "it took " + (clock.now() - before) + " ms");
    assert.deepEqual([sink.sold(), [...sink.batches.at(-1)!.behind]], [numbers(1, 8), [A, B, C]]);
    await stopCleanly(feed, clock, node);
  });

  test("a slow market that makes progress is waited for, however long its backfill takes", async () => {
    const node = nodeOn([...numbers(1, 30).map((n) => row(n, 10 * n, A)), row(31, 500, B)]);
    const clock = virtualTimers();
    const { read } = node;
    node.read = async (signature) => {
      await new Promise<void>((resolve) => void clock.timers.set(resolve, 1_000));
      return read(signature);
    };
    const { sink, feed } = start([node], { timers: clock.timers, limits: { maxStallMs: 4_000 }, marketLimits: { maxBatch: 1 } });
    await until(clock, () => sink.sold().length === 31, "all trades");
    assert.ok(clock.now() >= 30_000);
    assert.deepEqual([sink.sold(), sink.batches.filter((batch) => batch.late || batch.behind.length > 0)], [numbers(1, 31), []]);
    await feed.stop();
  });

  describe("a backfill that is longer than a listing page and than the longest wait", () => {
    const limits = { maxStallMs: 6_000 };
    const marketLimits = { pageSize: 20, initialTransactions: 20, maxPages: 100, maxBatch: 5, maxFailures: 1_000 };

    /** All markets have a checkpoint, and then trades come while the feed is down. Reading a transaction takes `readMs`. */
    async function restarted(markets: readonly string[], backlog: readonly Row[], readMs: number) {
      const node = nodeOn(markets.map((address, i) => row(i + 1, i + 1, address)));
      const [sink, stores] = [hostSink(), {} as Stores];
      const first = start([node], { markets, sink, stores });
      await until(first.clock, () => markets.every((address) => stores[address]!.writes > 0), "the first checkpoints");
      await stopCleanly(first.feed, first.clock, node);
      node.addQuiet(...[...backlog].sort((a, b) => a.slot - b.slot));
      node.tip = 10_000;
      const clock = virtualTimers();
      const { read } = node;
      node.read = async (signature) => {
        await new Promise<void>((resolve) => void clock.timers.set(resolve, readMs));
        return read(signature);
      };
      return { ...start([node], { markets, sink, stores, limits, marketLimits, timers: clock.timers }), node, clock };
    }

    for (const [what, markets, backlog] of [
      ["next to a market that waits", [A, B], [...numbers(1, 60).map((n) => row(10 + n, 100 + n, A)), row(80, 200, B)]],
      // Market A holds each batch for a long time, because market B has many more trades in the same slots.
      ["next to a denser one", [A, B, C], [
        ...numbers(1, 40).map((n) => row(100 + n, 90 + 10 * n, A)),
        ...numbers(1, 150).map((n) => row(200 + n, 100 + Math.floor(n / 4), B)),
        row(400, 5_000, C),
      ]],
    ] as const) {
      test("it keeps its place in the order " + what, async () => {
        const { clock, sink, feed, node, codes } = await restarted(markets, backlog, 1_000);
        const total = markets.length + backlog.length;
        await until(clock, () => sink.sold().length === total, "all trades");
        assert.ok(clock.now() > 3 * limits.maxStallMs, "the backfill was too short to show anything");
        assert.deepEqual([sink.batches.filter((batch) => batch.late || batch.behind.length > 0), codes()], [[], []]);
        await stopCleanly(feed, clock, node);
      });
    }

    test("a market that gets stuck after a batch has left is still set aside in time", async () => {
      const backlog = [...numbers(1, 40).map((n) => row(10 + n, 100 + n, A)), row(60, 105, C), row(70, 400, B)];
      const { clock, sink, feed, node, place } = await restarted([A, B, C], backlog, 10);
      const { read } = node;
      let isHeld = true;
      node.read = async (signature) => {
        if (signature === sig(16)) throw new Error("rate limit");
        // Market C answers late. Until then the first batch of market A waits, and a listing shows that more follows.
        if (signature === sig(60)) while (isHeld) await new Promise<void>((resolve) => void clock.timers.set(resolve, 500));
        return read(signature);
      };
      await pass(clock, 4_000);
      assert.deepEqual([sink.sold().includes(11), place(A)], [false, "in-order"]);
      isHeld = false;
      await until(clock, () => sink.sold().includes(15), "the first batch of market A");
      const before = clock.now();
      await until(clock, () => sink.sold().includes(70), "the trade that waits for market A");
      assert.ok(clock.now() - before <= limits.maxStallMs, "it took " + (clock.now() - before) + " ms");
      assert.deepEqual(sink.batches.at(-1)!.behind, [A]);
      await stopCleanly(feed, clock, node);
    });
  });

  for (const [what, isShown] of [["is empty", () => false], ["ends before the checkpoint", (entry: LiveDevnetSignature) => entry.slot < 1_900]] as const) {
    test("a listing that " + what + " never makes its market complete", async () => {
      const node = nodeOn([row(1, 1_890, B), row(2, 1_895, A), row(3, 1_900, B)]);
      node.tip = 1_900;
      const { clock, sink, feed, place, isLive } = start([node], { limits: { maxStallMs: 9_000 } });
      await until(clock, () => sink.sold().length === 3 && isLive(), "the backfill");
      const { list } = node;
      const failing: typeof list = (address, ...query) => list(address, ...query).filter((entry) => address === A || isShown(entry));
      const through = () => feed.status().markets[1]!.through;
      node.list = failing;
      // This trade of market B is not announced. The node has fallen behind the checkpoint of that market.
      node.addQuiet(row(4, 2_000, B));
      node.add(row(5, 2_010, A));
      node.tip = 2_100;
      const before = node.count("list B");
      await pass(clock, 6_000);
      assert.deepEqual([sink.sold(), through(), feed.status().bufferedEvents], [[1, 2, 3], 1_900, 1]);
      assert.ok(node.count("list B") - before <= 7, "it lists again once in each round interval");
      node.list = list;
      await until(clock, () => sink.sold().length === 5, "both trades");
      assert.deepEqual([sink.sold(), feed.status().counts.late], [[1, 2, 3, 4, 5], 0]);

      // This time the node stays behind for too long.
      await pass(clock, 5_000);
      node.list = failing;
      node.addQuiet(row(6, 3_000, B));
      node.add(row(7, 3_010, A));
      node.tip = 3_100;
      await until(clock, () => sink.sold().length === 6, "the trade of the healthy market");
      assert.deepEqual([sink.sold().at(-1), sink.batches.at(-1)!.behind, place(B), through()! < 3_000], [7, [B], "behind", true]);
      node.list = list;
      await until(clock, () => sink.sold().length === 7 && place(B) === "in-order", "the recovery");
      assert.deepEqual([sink.sold().at(-1), sink.batches.at(-1)!.late, sink.gaps()], [6, true, []]);
      await stopCleanly(feed, clock, node);
    });
  }

  test("a market whose checkpoint is damaged fails alone and never counts as complete", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B), row(3, 30, A)]);
    const sink = hostSink();
    const damaged = memoryStore("{}");
    const stores = { [B]: guardedStore(B, () => node.chain, sink, damaged) };
    const { clock, feed, failures, place, market } = start([node], { sink, stores });
    await until(clock, () => sink.sold().length === 2, "the healthy market");
    assert.deepEqual([place(A), place(B), sink.batches.every((batch) => batch.behind.includes(B))], ["in-order", "failed", true]);
    assert.deepEqual(failures.map((failure) => [failure.market, failure.code]), [[B, "checkpoint-refused"]]);
    assert.ok(clock.now() < 10_000, "nobody waits for a feed that has given up");
    assert.equal(damaged.text, "{}", "a damaged checkpoint is never replaced");

    // The operator repairs the store.
    assert.equal((await feed.remove(B)).place, "failed");
    damaged.text = null;
    feed.add(market(B));
    await until(clock, () => sink.sold().length === 3 && place(B) === "in-order", "the repaired market");
    assert.deepEqual([sink.sold(), sink.batches.at(-1)!.late], [[1, 3, 2], true]);
    await stopCleanly(feed, clock, node);
  });

  test("a gap is told before the frontier passes it, even while part of its batch still waits", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, A), row(3, 30, B), row(4, 40, A)]);
    const { read } = node;
    node.read = async (signature) => (signature === sig(2) ? null : read(signature));
    const { clock, sink, stores, feed } = start([node], { marketLimits: { maxAttempts: 2 } });
    await until(clock, () => sink.sold().length === 2, "the first batch");
    assert.deepEqual([sink.sold(), sink.batches[0]!.through, await stores[A]!.slot()], [[1, 3], 30, null]);
    assert.deepEqual(sink.gaps().map(({ reason, holes }) => [reason, holes]), [["transaction-unavailable", [{ signature: sig(2), slot: 20 }]]]);
    await until(clock, () => sink.sold().length === 3, "the rest");
    assert.equal(sink.gaps().length, 1, "it is told once");
    await stopCleanly(feed, clock, node);
  });

  for (const [what, slot] of [
    ["fails", () => Promise.reject(new Error("no such method"))],
    ["is no slot", async () => 2_100.5],
    ["is no number", async () => "2100" as unknown as number],
    ["never comes", never],
  ] as const) {
    test("when the newest slot " + what + ", the quiet market is named until it is back", async () => {
      const node = nodeOn([row(1, 10, A), row(2, 20, B), row(3, 30, A)]);
      const { slot: good } = node;
      node.slot = slot;
      const { clock, sink, feed, failures, place } = start([node], { marketLimits: { requestTimeoutMs: 900 } });
      await until(clock, () => sink.sold().length === 3, "the last trade");
      assert.deepEqual([sink.sold(), sink.batches.at(-1)!.behind, sink.batches.at(-1)!.late], [[1, 2, 3], [B], false]);
      assert.ok(failures.length >= 2 && failures.every((failure) => failure.market === null && failure.code === "read-failed" && failure.endpoint === "node-a"));
      assert.ok(failures.length < 12, "it does not ask without a pause");
      node.slot = good;
      await until(clock, () => place(B) === "in-order", "the market is back");
      await stopCleanly(feed, clock, node);
    });
  }

  test("each market changes endpoints on its own, and the slot of the old one proves nothing there", async () => {
    const chain = [row(1, 10, A), row(2, 20, B)];
    const [a, b] = [nodeOn(chain, "a"), nodeOn(chain, "b")];
    const { clock, sink, feed, isLive } = start([a, b]);
    await until(clock, () => sink.sold().length === 2 && isLive(), "the backfill");
    a.tip = 9_000;
    a.drop(B);
    await until(clock, () => b.open().includes(B) && isLive(), "the second endpoint");
    // The second node is behind. Its market must not claim the slots that only the first node has seen.
    b.tip = 1_500;
    a.chain.push(row(3, 2_000, B), row(4, 2_010, A));
    a.announce(row(4, 2_010, A));
    await pass(clock, 6_000);
    assert.deepEqual([sink.sold(), feed.status().bufferedEvents], [[1, 2], 1]);
    b.tip = 2_100;
    await until(clock, () => sink.sold().length === 4, "both trades");
    assert.deepEqual([sink.sold(), feed.status().counts.late], [[1, 2, 3, 4], 0]);
    assert.ok(b.count("slot") > 0);
    await stopCleanly(feed, clock, a, b);
  });

  test("an endpoint on mainnet is neither listed nor read, and gets no subscription", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B)]);
    node.genesis = MAINNET;
    const { clock, sink, feed, place } = start([node]);
    await until(clock, () => place(A) === "failed" && place(B) === "failed", "the refusals");
    assert.deepEqual([node.calls, node.open(), sink.batches, clock.active.size], [["genesis", "genesis"], [], [], 0]);
    await stopCleanly(feed, clock, node);
  });
});

describe("the feed stays within its bounds", () => {
  test("all markets share the reads, and waiting for a turn is never a timeout", async () => {
    const markets = [A, B, C, D];
    // A has few trades and D has none. So A waits for D, and D for the newest slot, while B and C still read.
    const node = nodeOn(markets.flatMap((address, i) => numbers(1, [4, 22, 22, 0][i]!).map((n) => row(100 * i + n, 10 * n + i, address))).sort((x, y) => x.slot - y.slot));
    let running = 0;
    let most = 0;
    const clock = virtualTimers();
    /** Every read takes 100 ms of virtual time. */
    const slowly = async <T>(result: () => T | Promise<T>): Promise<T> => {
      running += 1;
      most = Math.max(most, running);
      await new Promise<void>((resolve) => void clock.timers.set(resolve, 100));
      running -= 1;
      return result();
    };
    const { rpc } = node.endpoint;
    node.endpoint = {
      ...node.endpoint,
      rpc: {
        getGenesisHash: (signal) => slowly(() => rpc.getGenesisHash(signal)),
        getSignaturesForAddress: (query, signal) => slowly(() => rpc.getSignaturesForAddress(query, signal)),
        getTransaction: (signature, signal) => slowly(() => rpc.getTransaction(signature, signal)),
        getSlot: (signal) => slowly(() => rpc.getSlot(signal)),
      },
    };
    // 48 transactions through three turns take 1,600 ms. One read may take 150.
    const { sink, feed, codes } = start([node], {
      markets, timers: clock.timers, limits: { maxConcurrentReads: 3 }, marketLimits: { requestTimeoutMs: 150 },
    });
    await until(clock, () => sink.sold().length === 48, "all trades");
    assert.deepEqual([most, codes()], [3, []]);
    assert.ok(node.count("slot") > 0);
    assert.deepEqual(sink.sold(), node.chain.map((entry) => entry.n));
    await feed.stop();
  });

  test("a market that is removed while it waits for a turn leaves that turn to others", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B), row(3, 30, A)]);
    const { getGenesisHash } = node.endpoint.rpc;
    let answer = () => {};
    const answered = new Promise<void>((resolve) => void (answer = resolve));
    node.endpoint = { ...node.endpoint, rpc: { ...node.endpoint.rpc, getGenesisHash: (signal) => answered.then(() => getGenesisHash(signal)) } };
    const { clock, sink, feed } = start([node], { markets: [A, B, C], limits: { maxConcurrentReads: 1 } });
    await settle();
    await feed.remove(B);
    answer();
    await until(clock, () => sink.sold().length === 2, "the trades of the market that stayed");
    assert.deepEqual([sink.sold(), node.open(), clock.now() < 10_000], [[1, 3], [A, C], true]);
    await stopCleanly(feed, clock, node);
  });

  test("a stuck market cannot make the others pile up events", async () => {
    const markets = [A, B, C, D];
    // Each transaction trades 64 times in its market: the most that Solana can run.
    const node = nodeOn(numbers(1, 60).map((n) => row(n, 10 * n, markets[n % 3]!)));
    const { read } = node;
    node.read = async (signature) => {
      const transaction = (await read(signature))!;
      return { ...transaction, meta: { err: null, logMessages: Array<string>(64).fill(transaction.meta!.logMessages![0]!) } };
    };
    node.subscribe = (address) => (address === D ? never() : Promise.resolve());
    const { clock, sink, feed } = start([node], { markets, limits: { maxMarkets: 4, maxBufferedEvents: 4 * 64 * 5, maxStallMs: 2_000_000 }, marketLimits: { requestTimeoutMs: 1_000_000 } });
    let most = 0;
    for (let i = 0; i < 60; i += 1) {
      await pass(clock, 1_000);
      most = Math.max(most, feed.status().bufferedEvents);
    }
    assert.deepEqual([most, sink.batches.length], [3 * 5 * 64, 0], "five transactions of each healthy market wait");
    assert.equal(node.count("read"), 15, "nothing more is read meanwhile");
    await feed.remove(D);
    await until(clock, () => sink.sold().length === 60 * 64, "all trades");
    await stopCleanly(feed, clock, node);
  });

  test("a transaction with more trades than Solana can ever run is a gap", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, A), row(3, 30, A)]);
    const many = (tx: RpcTransaction) => (tx.slot === 20 ? Array<DecodedTrade>(65).fill(decode(tx)[0]!) : decode(tx));
    for (const wrapped of [many, (tx: RpcTransaction) => ({ trades: many(tx) })]) {
      const seen: string[] = [];
      const { clock, sink, feed } = start([node], {
        markets: [A], indexers: { pumpfun: { decode: wrapped, onDecodeFailure: (_, error) => void seen.push((error as Error).message) } },
      });
      await until(clock, () => sink.sold().length === 2, "the others");
      assert.deepEqual([sink.sold(), sink.gaps().map((gap) => gap.reason), seen], [[1, 3], ["decode-failed"], ["more than 64 trades in one transaction"]]);
      await stopCleanly(feed, clock, node);
    }
  });

  test("a full feed refuses another market until one has left", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B), row(3, 30, C)]);
    const { clock, sink, feed, market, isLive } = start([node], { limits: { maxMarkets: 2 } });
    assert.throws(() => feed.add(market(C)), /already watches 2 markets/u);
    await until(clock, () => sink.sold().length === 2 && isLive(), "the first two");
    await feed.remove(A);
    feed.add(market(C));
    await until(clock, () => sink.sold().length === 3, "the third");
    assert.deepEqual(node.open(), [B, C]);
    await stopCleanly(feed, clock, node);
  });
});

describe("stopping releases everything", () => {
  const phases: readonly (readonly [string, (node: Node) => void])[] = [
    ["the cluster checks", (node) => void (node.endpoint = { ...node.endpoint, rpc: { ...node.endpoint.rpc, getGenesisHash: never } })],
    ["the subscriptions", (node) => void (node.subscribe = never)],
    ["the reads", (node) => void (node.read = never)],
    ["the wait before a reconnect", (node) => void (node.subscribe = () => Promise.reject(new Error("refused")))],
    ["the question for the newest slot", (node) => void (node.slot = never)],
    ["the wait for a quiet market", () => {}],
  ];
  for (const [what, breakIt] of phases) {
    test("during " + what, async () => {
      const node = nodeOn([row(1, 10, A), row(2, 20, B), ...numbers(3, 40).map((n) => row(n, 10 * n, n % 2 === 0 ? A : C))]);
      breakIt(node);
      // Two turns only, so some reads are still in the line.
      const { clock, feed, codes, stores } = start([node], { markets: [A, B, C], limits: { maxConcurrentReads: 2 } });
      await settle();
      assert.ok(clock.active.size > 0, "the feed should be waiting for something");
      const before = codes().length;
      const writes = Object.values(stores).map((store) => store.writes);
      await stopCleanly(feed, clock, node);
      assert.deepEqual([codes().length, Object.values(stores).map((store) => store.writes)], [before, writes], "a stop is not a failure");
      assert.ok(feed.status().markets.every((market) => market.place === "ended" && market.through === null));
      assert.equal(await feed.stop(), await feed.done, "a second stop changes nothing");
    });
  }

  test("a subscription that opens after the stop is closed right away", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B)]);
    let connect = () => {};
    const connected = new Promise<void>((resolve) => void (connect = resolve));
    node.subscribe = () => connected;
    let closed = 0;
    const { subscriptions } = node.endpoint;
    node.endpoint = {
      ...node.endpoint,
      subscriptions: {
        async subscribeLogs(...given) {
          const sub = await subscriptions.subscribeLogs(...given);
          return { close: () => ((closed += 1), sub.close()) };
        },
      },
    };
    const { clock, feed, codes } = start([node]);
    await settle();
    await stopCleanly(feed, clock, node);
    connect();
    await settle();
    assert.deepEqual([closed, node.open(), node.count("list A"), codes()], [2, [], 0, []]);
  });

  test("a stop waits for the running commit and writes the checkpoints that it completes", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B), row(3, 30, A)]);
    const sink = hostSink();
    let finish = () => {};
    const { clock, stores, feed } = start([node], {
      sink,
      commit: async (batch) => {
        await new Promise<void>((resolve) => void (finish = resolve));
        sink.commit(batch);
      },
    });
    await settle();
    let isStopped = false;
    const stopped = feed.stop().then(() => void (isStopped = true));
    assert.deepEqual([clock.active.size, node.open(), feed.status().phase], [0, [], "stopping"]);
    await settle();
    assert.equal(isStopped, false);
    finish();
    await stopped;
    // The batch of market B has left. That of market A has not: trade 3 was still waiting.
    assert.deepEqual([sink.sold(), await stores[A]!.slot(), await stores[B]!.slot()], [[1, 2], null, 20]);
    const again = start([node], { sink, stores });
    await until(again.clock, () => sink.stored.size === 3, "the rest");
    await stopCleanly(again.feed, again.clock, node);
  });

  test("a stop between two attempts of a commit starts no other", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B)]);
    let attempts = 0;
    const { clock, stores, feed, codes } = start([node], { commit: () => ((attempts += 1), Promise.reject(new Error("disk full"))) });
    await until(clock, () => codes().length === 2, "two failures");
    await stopCleanly(feed, clock, node);
    assert.deepEqual([attempts, stores[A]!.writes, stores[B]!.writes, codes().length], [2, 0, 0, 2]);
  });

  test("with the default timers it leaves none in the process", async () => {
    const timeouts = () => process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;
    const before = timeouts();
    const node = nodeOn([row(1, 10, A), row(2, 20, B)]);
    const { sink, feed } = start([node], { timers: undefined });
    while (sink.sold().length < 1) await settle();
    assert.ok(timeouts() > before);
    await feed.stop();
    assert.deepEqual([timeouts(), node.open()], [before, []]);
  });

  test("an observer that throws or stops the feed does no harm", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, B)]);
    let feed: MultiMarketFeed | undefined;
    const run = start([node], {
      commit: () => Promise.reject(new Error("disk full")),
      onFailure: () => {
        void feed!.stop();
        throw new Error("observer");
      },
    });
    feed = run.feed;
    await until(run.clock, () => run.feed.status().phase === "stopped", "the stop");
    assert.deepEqual([run.feed.status().counts.failures, node.open(), run.clock.active.size], [1, [], 0]);
  });
});

describe("a single feed can be asked to look again", () => {
  test("peek lists next to a batch that waits and changes nothing, and refresh starts a round", async () => {
    const node = nodeOn([row(1, 10, A), row(2, 20, A)]);
    const clock = virtualTimers();
    const seen: number[] = [];
    let finish = () => {};
    const feed = startLiveDevnetFeed({
      cluster: "devnet", address: A, endpoints: [node.endpoint], indexer: { source: "pumpfun", decode }, checkpoint: memoryStore(), timers: clock.timers,
      commit: async ({ events }) => {
        seen.push(...events.map((event) => event.slot));
        await new Promise<void>((resolve) => void (finish = resolve));
      },
    });
    assert.equal(await feed.peek(), undefined, "there is no batch yet");
    await settle();
    assert.deepEqual([await feed.peek(), seen], [null, [10, 20]]);
    node.addQuiet(row(3, 2_000, A), row(4, 2_010, A));
    assert.deepEqual([await feed.peek(), seen], [2_000, [10, 20]]);
    finish();
    await settle();
    const before = node.count("list A");
    assert.deepEqual([await feed.peek(), node.count("list A")], [undefined, before], "the batch has left");
    // Nothing had announced the new trades.
    feed.refresh();
    await pass(clock, 1_000);
    assert.deepEqual(seen, [10, 20, 2_000, 2_010]);
    const peeked = feed.peek();
    const stopped = feed.stop();
    assert.equal(await peeked, undefined);
    finish();
    assert.deepEqual([(await stopped).phase, feed.status().counts.failures, clock.active.size], ["stopped", 0, 0]);
  });
});

describe("the options are checked before anything starts", () => {
  const node = nodeOn([]);
  const market: MultiMarket = { address: A, source: "pumpfun", checkpoint: memoryStore() };
  const good: MultiMarketFeedOptions = {
    cluster: "devnet", endpoints: [node.endpoint], indexers: { pumpfun: { decode } }, markets: [market], commit: () => {},
    timers: virtualTimers().timers,
  };
  const { getSlot: _, ...lacking } = node.endpoint.rpc;
  const other = { address: B, source: "pumpfun", checkpoint: memoryStore() } as const;
  const bad: readonly (readonly [string, object, RegExp])[] = [
    ["mainnet", { cluster: "mainnet" }, /cluster must be devnet or localnet/u],
    ["mainnet without any market", { cluster: "mainnet", markets: [] }, /cluster must be devnet or localnet/u],
    ["a localnet pinned to mainnet", { cluster: "localnet", localGenesis: MAINNET }, /public cluster/u],
    ["no endpoint", { endpoints: [], markets: [] }, /nonempty/u],
    ["an endpoint without getSlot", { endpoints: [{ ...node.endpoint, rpc: lacking }] }, /getSlot/u],
    ["no commit", { commit: undefined }, /commit/u],
    ["an observer that is no function", { onFailure: 1 }, /onFailure/u],
    ["timers without clear", { timers: { set() {} } }, /timers/u],
    ["no indexers", { indexers: undefined }, /indexers/u],
    ["a source without a decoder", { markets: [{ ...market, source: "bags" }] }, /no decoder/u],
    ["a source that every object has", { markets: [{ ...market, source: "toString" }] }, /no decoder/u],
    ["an address that is not base58", { markets: [{ ...market, address: "0".repeat(43) }] }, /address/u],
    ["no store", { markets: [{ ...market, checkpoint: {} }] }, /store/u],
    ["a bad market after a good one", { markets: [market, { ...other, address: "short" }] }, /address/u],
    ["one address twice", { markets: [market, { ...other, address: A }] }, /already watched/u],
    ["one store twice", { markets: [market, { ...other, checkpoint: market.checkpoint }] }, /checkpoint store/u],
    ["limits that are a list", { limits: [] }, /limits/u],
    ["market limits that are a list", { marketLimits: [] }, /marketLimits/u],
    ["no market at all", { limits: { maxMarkets: 0 } }, /maxMarkets must be an integer from 1/u],
    ["reads without a bound", { limits: { maxConcurrentReads: Infinity } }, /maxConcurrentReads/u],
    ["a negative settle time", { limits: { settleSlots: -1 } }, /settleSlots must be an integer from 0/u],
    ["a buffer without room for each market", { limits: { maxMarkets: 10, maxBufferedEvents: 639 } }, /64 for each/u],
    ["a page above the limit of the RPC method", { marketLimits: { pageSize: 1_001 } }, /pageSize/u],
  ];
  for (const [what, change, message] of bad) {
    test("refuses " + what, async () => {
      assert.throws(() => startMultiMarketFeed({ ...good, ...change } as MultiMarketFeedOptions), (error: Error) => {
        assert.ok(error instanceof TypeError || error instanceof RangeError);
        assert.match(error.message, message);
        return true;
      });
      await settle();
      assert.deepEqual([node.calls, node.open()], [[], []]);
    });
  }
});

describe("the event merge", () => {
  const batch = (from: number, to: number, ...slots: readonly number[]): MergeBatch => ({
    events: slots.map((slot) => ({
      id: sig(slot) + ":pumpfun:trade:0", kind: "trade", source: "pumpfun", slot, index: 0, blockTime: 1, signature: sig(slot), payload: null,
    })),
    slots: { from, to }, splitsSlot: false, gaps: [],
  });
  const slotsOf = (step: { readonly events: readonly { readonly slot: number }[] } | null) => step?.events.map((event) => event.slot);

  test("a step changes nothing until it is settled", () => {
    const merge = createEventMerge({ maxDelivered: 10 });
    merge.follow(A);
    merge.hold(A, batch(5, 7, 5, 7));
    assert.deepEqual([slotsOf(merge.next()), slotsOf(merge.next()), merge.held(), merge.frontier()], [[5, 7], [5, 7], 2, -1]);
    assert.deepEqual([merge.settle(), merge.held(), merge.frontier(), merge.next(), merge.settle()], [[A], 0, 7, null, []]);
  });

  test("it holds one batch per market and none for a stranger", () => {
    const merge = createEventMerge({ maxDelivered: 10 });
    merge.follow(A);
    merge.hold(A, batch(5, 5, 5));
    assert.throws(() => merge.hold(A, batch(6, 6, 6)), /no room/u);
    assert.throws(() => merge.hold(B, batch(6, 6, 6)), /no room/u);
    assert.deepEqual([merge.cover(B, 9), merge.place(B)], [false, null]);
  });

  test("a repeat that is older than the memory is delivered again and marked", () => {
    const merge = createEventMerge({ maxDelivered: 2 });
    merge.follow(A);
    merge.hold(A, batch(1, 3, 1, 2, 3));
    merge.next();
    merge.settle();
    merge.follow(B);
    merge.hold(B, batch(1, 3, 1, 2, 3));
    const step = merge.next()!;
    assert.deepEqual([slotsOf(step), step.late, step.repeats], [[1], true, 2]);
  });

  test("a gap before the first trade of its batch is told before the frontier passes it", () => {
    const merge = createEventMerge({ maxDelivered: 10 });
    merge.follow(A);
    merge.follow(B);
    merge.hold(A, { ...batch(20, 30, 20, 30), gaps: [{ range: { from: 12, to: 12 } }] });
    merge.cover(B, 11);
    assert.equal(merge.next(), null);
    merge.cover(B, 15);
    const step = merge.next()!;
    assert.deepEqual([step.events, step.told.map((part) => part.market), step.through, merge.settle(), merge.held()], [[], [A], 15, [], 2]);
  });

  test("a batch without a checkpoint range stays until its last trade has left", () => {
    const merge = createEventMerge({ maxDelivered: 10 });
    merge.follow(A);
    merge.follow(B);
    merge.setAside(A);
    merge.hold(A, { ...batch(5, 9, 5, 9), slots: null });
    merge.cover(B, 5);
    assert.deepEqual([slotsOf(merge.next()), merge.settle(), merge.held(), merge.next()], [[5], [], 1, null]);
    merge.cover(B, 9);
    assert.deepEqual([slotsOf(merge.next()), merge.settle(), merge.held()], [[9], [A], 0]);
  });

  test("a market that catches up joins with the batch that reaches the frontier", () => {
    const merge = createEventMerge({ maxDelivered: 10 });
    merge.follow(A);
    merge.hold(A, batch(10, 10, 10));
    merge.next();
    merge.settle();
    merge.follow(B);
    merge.hold(B, batch(20, 20, 20));
    merge.hold(A, batch(30, 30, 30));
    const step = merge.next()!;
    // It is not known yet whether market B has a trade between slot 20 and 30.
    assert.deepEqual([slotsOf(step), step.through, step.behind], [[20], 20, []]);
  });

  test("a market that joins below the frontier is named until it gets there, and proof cannot shrink", () => {
    const merge = createEventMerge({ maxDelivered: 10 });
    merge.follow(A);
    merge.hold(A, batch(90, 90, 90));
    merge.next();
    merge.settle();
    merge.follow(B);
    assert.deepEqual([merge.cover(B, 50), merge.cover(B, 40), merge.cover(B, 50)], [true, false, false]);
    assert.deepEqual(merge.place(B), { waitedFor: true, through: 50, reach: 50 });
    merge.hold(B, batch(60, 60, 60));
    const step = merge.next()!;
    assert.deepEqual([slotsOf(step), step.late, step.through, step.behind], [[60], true, 90, [B]]);
  });

  test("a batch without trades still waits for its place, so that a restart knows how far the stream was", () => {
    const merge = createEventMerge({ maxDelivered: 10 });
    merge.follow(A);
    merge.follow(B);
    merge.hold(A, batch(10, 90, 10));
    merge.cover(B, 50);
    assert.deepEqual([slotsOf(merge.next()), merge.settle(), merge.next()], [[10], [], null]);
    assert.deepEqual([merge.waiting(), merge.place(B)], [[90, 90], { waitedFor: true, through: 50, reach: 50 }]);
    merge.cover(B, 90);
    const step = merge.next()!;
    assert.deepEqual([step.events, step.told, merge.settle(), merge.frontier()], [[], [], [A], 90]);
  });
});

/**
 * Many random histories with faults that healthy nodes recover from. The oracle is the chain itself: every trade
 * of every market, once per run. It shares no code with the feed. The sink and the stores check order and checkpoints.
 * In every second history all markets stay, none is set aside, and no listing lags further than `settleSlots` allows.
 * There the faults may cost time, but never the order.
 */
describe("random faults lose nothing and repeat nothing", () => {
  function random(seed: number): () => number {
    let state = seed;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
  }

  test("over sixty seeds with outages, lags, failed commits, removals and restarts", async () => {
    const totals = { failures: 0, late: 0, repeated: 0, removals: 0, restarts: 0, shared: 0, waits: 0 };
    for (let seed = 1; seed <= 60; seed += 1) {
      const next = random(seed);
      const chance = (p: number) => next() < p;
      const allStay = seed % 2 === 0;
      const markets = [A, B, C, D].slice(0, 2 + Math.floor(next() * 3));
      const chain = markets.map((address, i) => row(i + 1, 100 + i, address));
      const nodes = [nodeOn(chain, "a"), nodeOn(chain, "b")];
      let faults = true;
      let hasCheckpoints = false;
      for (const node of nodes) {
        // Below all later slots: a finalized slot gets no more trades.
        node.tip = 110;
        const { read, list } = node;
        const flaky = (p: number) => {
          if (faults && chance(p)) throw new Error("fault");
        };
        node.read = async (signature) => (flaky(0.05), faults && chance(0.05) ? null : read(signature));
        // A node without its history answers with an empty listing. Only a checkpoint can tell.
        node.list = (...query) => (flaky(0.05), hasCheckpoints && faults && chance(0.05) ? [] : list(...query));
        node.subscribe = async () => flaky(0.1);
        node.slot = async () => (flaky(0.1), node.tip);
      }
      const sink = hostSink();
      const stores: Stores = {};
      const begin = (watched: readonly string[]) => start(nodes, {
        sink, stores, markets: watched,
        limits: { settleSlots: 4, maxStallMs: allStay ? 3_000_000 : chance(0.5) ? 3_000 : 30_000 },
        marketLimits: {
          maxAttempts: 8, maxFailures: 500, maxBatch: 1 + Math.floor(next() * 4), maxUnlistedRounds: 500,
          // Pages this short leave a backlog, and even a single batch, deeper than one of them.
          pageSize: 3, initialTransactions: 3, maxPages: 1_000,
        },
        commit: (batch) => {
          if (faults && chance(0.1)) throw new Error("commit");
          sink.commit(batch);
        },
      });
      let run = begin(markets);
      const tally = (): void => {
        const { counts } = run.feed.status();
        for (const name of ["failures", "late", "repeated"] as const) totals[name] += counts[name];
      };
      // Without a checkpoint a removal is a new start, so the first ones have to exist.
      const isReady = () => markets.every((address) => (stores[address]?.writes ?? 0) > 0);
      await until(run.clock, isReady, "the first checkpoints of seed " + seed);
      hasCheckpoints = true;

      let slot = 110;
      const away = new Set<string>();
      for (let step = 0; step < 40; step += 1) {
        slot += 1 + Math.floor(next() * 4);
        const at = markets.filter(() => chance(0.4));
        if (at.length > 1) totals.shared += 1;
        const entry: Row = { n: 100 + step, slot, at, err: chance(0.1) ? { InstructionError: [0, "Custom"] } : null };
        chain.push(entry);
        for (const node of nodes) {
          // A node can lag behind the chain, and one market's listing behind the node.
          node.tip = chance(0.2) ? Math.max(node.tip, slot - 3) : Math.max(node.tip, slot);
          const behind = chance(0.3) ? Math.floor(next() * (allStay ? 5 : 8)) : 0;
          node.lag = (address) => (address === markets[step % markets.length] ? behind : 0);
          if (entry.err === null && chance(0.7)) node.announce(entry);
          if (chance(0.05)) node.drop(markets[Math.floor(next() * markets.length)]);
        }
        if (chance(0.6)) await pass(run.clock, 1 + Math.floor(next() * 4_000));
        if (run.feed.status().bufferedEvents > 0) totals.waits += 1;
        if (!allStay && chance(0.15)) {
          const address = markets[Math.floor(next() * markets.length)]!;
          if (away.delete(address)) run.feed.add(run.market(address));
          else {
            totals.removals += 1;
            away.add(address);
            await run.feed.remove(address);
          }
        }
        if (!allStay && chance(0.1)) {
          totals.restarts += 1;
          tally();
          // A connection that the port has just opened has to reach the feed first.
          await settle();
          await stopCleanly(run.feed, run.clock, ...nodes);
          run = begin(markets);
          away.clear();
        }
      }
      faults = false;
      for (const address of away) run.feed.add(run.market(address));
      for (const node of nodes) {
        node.tip = slot + 100;
        node.lag = () => 0;
      }
      const expected = chain.filter((entry) => entry.err === null).flatMap((entry) => entry.at.map((address) => entry.n + " " + address)).sort();
      await until(run.clock, () => sink.stored.size === expected.length, "all trades of seed " + seed);
      await pass(run.clock, 60_000);
      assert.deepEqual([...sink.stored].sort(), expected, "seed " + seed + " lost or invented a trade");
      assert.deepEqual(sink.gaps(), [], "seed " + seed + " reported a gap that is none");
      assert.ok(run.feed.status().markets.every((market) => market.place === "in-order"), "seed " + seed + " left a market behind");
      assert.equal(run.feed.status().bufferedEvents, 0);
      if (allStay) assert.equal(run.feed.status().counts.late, 0, "seed " + seed + " broke the order");
      tally();
      await stopCleanly(run.feed, run.clock, ...nodes);
    }
    // The histories were worth something only if the faults happened.
    const { failures, late, repeated, removals, restarts, shared, waits } = totals;
    assert.ok(failures > 300 && late > 100 && repeated > 300 && removals > 100 && restarts > 50 && shared > 500 && waits > 100, JSON.stringify(totals));
  });
});
