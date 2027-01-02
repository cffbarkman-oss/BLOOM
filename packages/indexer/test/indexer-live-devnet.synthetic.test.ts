/**
 * The live devnet feed: cluster checks, backfill, live announcements, reconnects, gaps and stopping.
 *
 * Synthetic only. A fake chain answers the injected read ports, signatures are made up at run time, and
 * the timers are virtual: a test fires them in order, so nothing sleeps. One test uses the real timers and
 * shows that a stopped feed leaves none. No network, no keys and no chain data.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import {
  FileCheckpointStore,
  createSignatureWindow,
  indexTransactions,
  recordCheckpointHoles,
  recoverCheckpointHoles,
  resumeCursor,
  checkLiveDevnetOptions,
  startLiveDevnetFeed,
  startMultiMarketFeed,
  type CheckpointHole,
  type CheckpointStore,
  type DecodedTrade,
  type LiveDevnetBatch,
  type LiveDevnetEndpoint,
  type LiveDevnetFailure,
  type LiveDevnetFeed,
  type LiveDevnetFeedOptions,
  type LiveDevnetGap,
  type LiveDevnetLimits,
  type LiveDevnetNotification,
  type LiveDevnetSignature,
  type MultiMarketBatch,
  type RpcTransaction,
} from "../src/index.js";

const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const TESTNET = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
/** Made-up 32 byte values. */
const LOCAL = "L".repeat(43);
const PROGRAM = "P".repeat(43);

/** A made-up signature for a number: 88 base58 characters. */
function sig(n: number): string {
  const digits = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let text = "";
  for (let rest = n; rest > 0; rest = Math.floor(rest / 58)) text = digits[rest % 58]! + text;
  return "2".repeat(80) + text.padStart(8, "1");
}

interface ChainRow {
  readonly n: number;
  readonly slot: number;
  readonly err: unknown;
}

/** Transactions oldest first. A row is a trade, unless it reverted. */
function chainOf(...rows: readonly (readonly [n: number, slot: number, err?: unknown])[]): ChainRow[] {
  return rows.map(([n, slot, err = null]) => ({ n, slot, err }));
}

function transactionOf({ n, slot, err }: ChainRow): RpcTransaction {
  return {
    signature: sig(n), slot, blockTime: 1_700_000_000 + slot,
    transaction: { message: { accountKeys: ["mint-a"] } },
    meta: { err, logMessages: ["trade " + n] },
  };
}

function decode(tx: RpcTransaction): DecodedTrade[] {
  const n = Number(/^trade (\d+)$/u.exec(tx.meta?.logMessages?.[0] ?? "")?.[1]);
  return Number.isInteger(n) ? [{ mint: "mint-a", price: 2, baseSize: BigInt(n), quoteSize: BigInt(2 * n) }] : [];
}

/** Virtual timers. `fire` runs the next one that is due and moves the clock to it. */
function virtualTimers() {
  const active = new Map<number, { readonly at: number; readonly run: () => void }>();
  const waits: number[] = [];
  let id = 0;
  let now = 0;
  return {
    active,
    /** Every delay that was ever asked for, in order. */
    waits,
    now: () => now,
    timers: {
      set(run: () => void, ms: number): number {
        id += 1;
        active.set(id, { at: now + ms, run });
        waits.push(ms);
        return id;
      },
      clear: (timer: unknown) => void active.delete(timer as number),
    },
    fire(): boolean {
      const [next] = [...active].sort(([a, x], [b, y]) => x.at - y.at || a - b);
      if (next === undefined) return false;
      active.delete(next[0]);
      now = next[1].at;
      next[1].run();
      return true;
    },
  };
}

/** Lets every promise settle that needs no timer. */
const settle = () => new Promise<void>((resolve) => void setImmediate(resolve));

type Clock = ReturnType<typeof virtualTimers>;

/** Fires timers one by one until the condition holds. */
async function until(clock: Clock, condition: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 5_000; i += 1) {
    await settle();
    if (condition()) return;
    if (!clock.fire()) break;
  }
  assert.fail("never happened: " + what);
}

/** Fires every timer that is due within the next `ms`. */
async function pass(clock: Clock, ms: number): Promise<void> {
  const end = clock.now() + ms;
  for (await settle(); [...clock.active.values()].some((timer) => timer.at <= end); await settle()) clock.fire();
}

/** A node on top of a chain. A test changes `chain`, or replaces a read, to make the node misbehave. */
function nodeOn(chain: ChainRow[], id = "node-a", genesis: string = DEVNET) {
  const calls: string[] = [];
  const open: { onLogs: (n: LiveDevnetNotification) => void; onClose: () => void }[] = [];
  const node = {
    chain, calls, genesis, closes: 0,
    /** The newest slot that the listing shows. */
    listedTo: Number.MAX_SAFE_INTEGER,
    list(limit: number, before?: string): LiveDevnetSignature[] {
      const rows = node.chain.filter((row) => row.slot <= node.listedTo).reverse();
      const start = before === undefined ? 0 : rows.findIndex((row) => sig(row.n) === before) + 1;
      return rows.slice(start, start + limit).map(({ n, slot, err }) => ({ signature: sig(n), slot, err }));
    },
    read: async (signature: string): Promise<RpcTransaction | null> => {
      const row = node.chain.find(({ n }) => sig(n) === signature);
      return row === undefined ? null : transactionOf(row);
    },
    subscribe: async (): Promise<void> => {},
    /** Announces to every open subscription. */
    announce: (...rows: readonly ChainRow[]) => {
      for (const { n, slot } of rows) for (const handlers of [...open]) handlers.onLogs({ signature: sig(n), slot });
    },
    send: (raw: unknown) => {
      for (const handlers of [...open]) handlers.onLogs(raw as LiveDevnetNotification);
    },
    add(...rows: readonly ChainRow[]) {
      node.chain.push(...rows);
      node.announce(...rows);
    },
    /** The remote end drops the connection. */
    drop: () => {
      for (const handlers of open.splice(0)) handlers.onClose();
    },
    isOpen: () => open.length > 0,
    endpoint: null as unknown as LiveDevnetEndpoint,
  };
  node.endpoint = {
    id,
    rpc: {
      getGenesisHash: async () => (calls.push("genesis"), node.genesis),
      getSignaturesForAddress: async ({ address, limit, before }) => {
        calls.push("list " + limit);
        assert.equal(address, PROGRAM);
        return node.list(limit, before);
      },
      getTransaction: (signature) => (calls.push("read " + signature), node.read(signature)),
    },
    subscriptions: {
      async subscribeLogs(request, handlers) {
        calls.push("subscribe");
        assert.deepEqual(request, { address: PROGRAM, commitment: "finalized" });
        await node.subscribe();
        open.push(handlers);
        return {
          close() {
            node.closes += 1;
            if (open.includes(handlers)) open.splice(open.indexOf(handlers), 1);
          },
        };
      },
    },
  };
  return node;
}

type Node = ReturnType<typeof nodeOn>;

function memoryStore(text: string | null = null) {
  const store = { text, writes: 0, read: () => store.text, write: (next: string) => void ((store.text = next), (store.writes += 1)) };
  return store satisfies CheckpointStore;
}

/** What the host stored: every event in commit order, and every gap. A repeated event is kept, so it shows. */
function hostSink() {
  const batches: LiveDevnetBatch[] = [];
  return {
    batches,
    commit: (batch: LiveDevnetBatch) => void batches.push(batch),
    /** The transaction numbers that were delivered, from the trades themselves. */
    sold: () => batches.flatMap((batch) => batch.events.map((event) => Number((event.payload as { baseSize: bigint }).baseSize))),
    gaps: () => batches.flatMap((batch): readonly LiveDevnetGap[] => batch.gaps),
  };
}

function start(nodes: readonly Node[], given: Partial<LiveDevnetFeedOptions> & { limits?: Partial<LiveDevnetLimits> } = {}) {
  const clock = virtualTimers();
  const sink = hostSink();
  const store = memoryStore();
  const failures: LiveDevnetFailure[] = [];
  const feed = startLiveDevnetFeed({
    cluster: "devnet", address: PROGRAM, endpoints: nodes.map((node) => node.endpoint),
    indexer: { source: "pumpfun", decode }, checkpoint: store, commit: sink.commit,
    onFailure: (failure) => void failures.push(failure), timers: clock.timers, ...given,
  });
  return { clock, sink, store, failures, feed, codes: () => failures.map((failure) => failure.code) };
}

/** Stops the feed and checks what every stop promises. */
async function stopCleanly(feed: LiveDevnetFeed, clock: Clock, ...nodes: readonly Node[]): Promise<void> {
  const stopped = feed.stop();
  assert.equal(clock.active.size, 0, "stop left a timer");
  assert.ok(nodes.every((node) => !node.isOpen()), "stop left a subscription open");
  assert.equal((await stopped).phase, "stopped");
  await settle();
  assert.equal(clock.active.size, 0, "a timer was set after the stop");
}

/** The node goes on listing these transactions, but every read of one of them fails. */
function breakReads(node: Node, ...lost: readonly number[]): void {
  const { read } = node;
  const broken = new Set(lost.map(sig));
  node.read = (signature) => (broken.has(signature) ? Promise.reject(new Error("unsupported version")) : read(signature));
}

const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
/** Transactions `from` to `to`, one per slot. The slot is ten times the number. */
const rowsOf = (from: number, to: number) => numbers(from, to).map((n): ChainRow => ({ n, slot: n * 10, err: null }));
const hole = (n: number, slot = n * 10): CheckpointHole => ({ signature: sig(n), slot });
const storedAt = async (store: CheckpointStore) => {
  const cursor = await resumeCursor(store);
  return cursor.kind === "start" ? null : cursor.checkpoint;
};

describe("the live devnet feed delivers trades", () => {
  test("it backfills, then follows the announcements", async () => {
    const node = nodeOn(chainOf([1, 10], [2, 20, { InstructionError: [0, "Custom"] }], [3, 30]));
    const { clock, sink, store, feed, failures } = start([node]);
    await until(clock, () => feed.status().phase === "live", "the first round");
    // The cluster is checked before the subscription, which is open before the listing.
    assert.deepEqual(node.calls.slice(0, 3), ["genesis", "subscribe", "list 100"]);
    assert.deepEqual(sink.sold(), [1, 3]);
    assert.equal(node.calls.includes("read " + sig(2)), false, "a reverted transaction needs no read");

    node.add(...rowsOf(4, 5));
    await until(clock, () => sink.sold().length === 4, "the live trades");
    assert.deepEqual(sink.sold(), [1, 3, 4, 5]);
    const { stats, events, endpoint, late, venue } = sink.batches[0]!;
    assert.deepEqual([stats.seen, stats.failed, stats.indexed, endpoint, late, venue.state], [3, 1, 2, "node-a", false, "observed"]);
    assert.deepEqual(events[0], {
      id: sig(1) + ":pumpfun:trade:0", kind: "trade", source: "pumpfun", slot: 10, index: 0, blockTime: 1_700_000_010,
      signature: sig(1), mint: "mint-a", pool: undefined, payload: { price: 2, baseSize: 1n, quoteSize: 2n },
    });
    assert.deepEqual(await storedAt(store), { version: 1, slot: 50, signature: sig(5), slotSignatures: [sig(5)] });
    const { counts, ...status } = feed.status();
    assert.deepEqual(status, { phase: "live", endpoint: "node-a", refusedEndpoints: [], slot: 50, waiting: 0, lastFailure: null });
    assert.deepEqual(counts, {
      sessions: 1, announced: 2, repeated: 0, ignored: 0, overflowed: 0, live: 2, backfilled: 3, late: 0, events: 4, gaps: 0, failures: 0,
    });
    assert.deepEqual(failures, []);
    await stopCleanly(feed, clock, node);
    assert.equal(node.closes, 1);
  });

  test("announcements during a backfill wait, and the overlap is delivered once", async () => {
    const node = nodeOn(rowsOf(1, 3));
    const { read } = node;
    let release = () => {};
    const gate = new Promise<void>((resolve) => void (release = resolve));
    node.read = async (signature) => (await gate, read(signature));
    const { clock, sink, feed } = start([node]);
    await settle();
    assert.equal(feed.status().phase, "backfilling");
    // Two of these are already in the listing that the backfill works on. One comes twice.
    node.announce(...rowsOf(2, 3));
    node.add(...rowsOf(4, 5));
    node.announce(...rowsOf(5, 5));
    assert.deepEqual([feed.status().waiting, feed.status().counts.repeated, sink.batches.length], [4, 1, 0]);
    release();
    await until(clock, () => sink.sold().length >= 5, "the backfill and the live trades");
    await pass(clock, 5_000);
    assert.deepEqual(sink.sold(), [1, 2, 3, 4, 5]);
    // A node can announce a delivered transaction again.
    node.announce(...rowsOf(1, 5));
    await pass(clock, 5_000);
    assert.deepEqual([sink.sold().length, feed.status().waiting, feed.status().counts.repeated], [5, 0, 6]);
    assert.deepEqual([feed.status().counts.live, feed.status().counts.backfilled], [4, 1]);
    await stopCleanly(feed, clock, node);
  });

  test("a full waiting list drops announcements, but no trade", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { clock, sink, feed } = start([node], { limits: { maxWaiting: 2 } });
    await until(clock, () => feed.status().phase === "live", "the first round");
    node.add(...rowsOf(2, 9));
    assert.deepEqual([feed.status().waiting, feed.status().counts.overflowed], [2, 6]);
    await until(clock, () => sink.sold().length === 9, "all trades");
    assert.deepEqual([sink.sold(), sink.gaps()], [numbers(1, 9), []]);
    await stopCleanly(feed, clock, node);
  });

  test("reads and batches stay within their limits", async () => {
    const node = nodeOn(rowsOf(1, 23));
    const { read } = node;
    let running = 0;
    let most = 0;
    node.read = async (signature) => {
      running += 1;
      most = Math.max(most, running);
      await settle();
      running -= 1;
      return read(signature);
    };
    const { clock, sink, feed } = start([node], { limits: { maxConcurrentReads: 3, maxBatch: 5 } });
    // These reads need no timer, and a fired timer would be their time limit.
    for (let i = 0; i < 100 && sink.sold().length < 23; i += 1) await settle();
    assert.equal(most, 3);
    assert.deepEqual(sink.batches.map((batch) => batch.stats.seen), [5, 5, 5, 5, 3]);
    assert.deepEqual(sink.sold(), numbers(1, 23));
    await stopCleanly(feed, clock, node);
  });

  test("a fresh start begins at the first slot that its page holds in full", async () => {
    const node = nodeOn(chainOf([1, 10], [2, 20], [3, 20], [4, 30], [5, 40]));
    const { clock, sink, feed } = start([node], { limits: { initialTransactions: 3 } });
    await until(clock, () => feed.status().phase === "live", "the first round");
    node.add(...rowsOf(6, 6));
    await until(clock, () => sink.sold().includes(6), "the live trade");
    // Transaction 2 shares its slot with one row of the page. Neither of the two is half a slot now.
    assert.deepEqual([sink.sold(), sink.gaps(), feed.status().counts.late], [[4, 5, 6], [], 0]);
    await stopCleanly(feed, clock, node);
  });

  test("an address without any history delivers its first trade", async () => {
    const node = nodeOn([]);
    const { clock, sink, feed } = start([node]);
    await until(clock, () => feed.status().phase === "live", "the first round");
    node.add(...rowsOf(1, 1));
    await until(clock, () => sink.sold().length === 1, "the first trade");
    assert.deepEqual([sink.sold(), sink.gaps()], [[1], []]);
    await stopCleanly(feed, clock, node);
  });

  test("an unusable notification still starts a round", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { clock, sink, feed } = start([node]);
    await until(clock, () => feed.status().phase === "live", "the first round");
    for (const [i, raw] of [null, "text", { signature: "short", slot: 1 }, { signature: sig(9), slot: null }, { signature: sig(9), slot: -1 }].entries()) {
      node.chain.push(...rowsOf(i + 2, i + 2));
      node.send(raw);
      await until(clock, () => sink.sold().length === i + 2, "a round after notification " + i);
    }
    assert.deepEqual([feed.status().counts.ignored, feed.status().counts.announced, feed.status().counts.sessions], [5, 0, 1]);
    await stopCleanly(feed, clock, node);
  });
});

describe("the default pace is fast when an address is busy and gentle when it is quiet", () => {
  /** A feed on a node whose every read takes `ms` of virtual time. A listing shows what there was when it was asked for. */
  function startSlow(node: Node, ms: number, limits: Partial<LiveDevnetLimits> = {}) {
    const clock = virtualTimers();
    const sink = hostSink();
    const listedAt: number[] = [];
    const committedAt = new Map<number, number>();
    const reads = { running: 0, most: 0 };
    const late = async <T>(reply: Promise<T>): Promise<T> => {
      const value = await reply;
      if (ms > 0) await new Promise<void>((resolve) => void clock.timers.set(resolve, ms));
      return value;
    };
    const { rpc } = node.endpoint;
    node.endpoint = {
      ...node.endpoint,
      rpc: {
        getGenesisHash: (signal) => late(rpc.getGenesisHash(signal)),
        getSignaturesForAddress: (query, signal) => {
          // One listing can take several pages. Only the first has no `before`.
          if (query.before === undefined) listedAt.push(clock.now());
          return late(rpc.getSignaturesForAddress(query, signal));
        },
        getTransaction: async (signature, signal) => {
          reads.running += 1;
          reads.most = Math.max(reads.most, reads.running);
          return late(rpc.getTransaction(signature, signal)).finally(() => void (reads.running -= 1));
        },
      },
    };
    const run = start([node], {
      limits, timers: clock.timers,
      commit: (batch) => {
        const known = sink.sold().length;
        sink.commit(batch);
        for (const n of sink.sold().slice(known)) committedAt.set(n, clock.now());
      },
    });
    return { ...run, clock, sink, listedAt, committedAt, reads };
  }

  /** The feed is live and waits for news, so the next announcement starts a round at once. */
  async function quiet({ clock, feed }: Pick<ReturnType<typeof startSlow>, "clock" | "feed">): Promise<number> {
    await until(clock, () => feed.status().phase === "live", "the first round");
    await pass(clock, 5_000);
    return clock.now();
  }

  /** How long the second of two trades waits for its commit when it comes 10 ms after the first. */
  async function secondTradeDelay(limits: Partial<LiveDevnetLimits>): Promise<number> {
    const node = nodeOn(rowsOf(1, 3));
    const run = startSlow(node, 50, limits);
    const { clock, sink, feed, committedAt } = run;
    const from = await quiet(run);
    node.add(...rowsOf(4, 4));
    clock.timers.set(() => node.add(...rowsOf(5, 5)), 10);
    await until(clock, () => committedAt.has(5), "the second trade");
    // The first listing had been asked for before the second trade, so each trade took a round of its own.
    assert.deepEqual([sink.batches.map((batch) => batch.events.length), committedAt.get(4)! - from], [[3, 1, 1], 100]);
    await stopCleanly(feed, clock, node);
    return committedAt.get(5)! - (from + 10);
  }

  /** When a transaction that no listing shows is read directly, and how many listings have lacked it by then. */
  async function directRead(limits: Partial<LiveDevnetLimits>): Promise<{ readonly after: number; readonly listings: number }> {
    const node = nodeOn(rowsOf(1, 3));
    const run = startSlow(node, 0, limits);
    const { clock, sink, feed, listedAt } = run;
    const from = await quiet(run);
    const before = listedAt.length;
    node.listedTo = 30;
    node.add(...rowsOf(4, 4));
    await until(clock, () => node.calls.includes("read " + sig(4)), "the direct read");
    const found = { after: clock.now() - from, listings: listedAt.length - before };
    await settle();
    assert.deepEqual([sink.sold(), sink.gaps()], [[1, 2, 3, 4], [{ reason: "listing-behind", range: { from: 30, to: 40 }, holes: [] }]]);
    await pass(clock, 60_000);
    assert.equal(node.calls.filter((call) => call === "read " + sig(4)).length, 1);
    await stopCleanly(feed, clock, node);
    return found;
  }

  /** Every request of 70 seconds without a trade, and the times of the listings. */
  async function quietRequests(limits: Partial<LiveDevnetLimits>) {
    const node = nodeOn(rowsOf(1, 3));
    const { clock, feed, listedAt } = startSlow(node, 0, limits);
    await pass(clock, 70_000);
    assert.equal(feed.status().phase, "live");
    await stopCleanly(feed, clock, node);
    return { calls: node.calls, listedAt };
  }

  test("the second of two trades 10 ms apart is committed within 500 ms", async () => {
    // It waits for the reads of the first round, for the interval, and for its own listing and read.
    const delay = await secondTradeDelay({});
    assert.ok(delay <= 500, "it took " + delay + " ms");
    assert.equal(delay, 90 + 250 + 100);
  });

  test("70 quiet seconds cost the same requests as at an interval of 1,000 ms", async () => {
    const [usual, slow] = [await quietRequests({}), await quietRequests({ roundIntervalMs: 1_000 })];
    assert.deepEqual(usual.calls, slow.calls);
    assert.deepEqual(usual.calls.filter((call) => call.startsWith("list")), ["list 100", "list 25", "list 25"]);
    // The interval only comes on top of `idleMs`. A shorter one adds no listing in between.
    assert.deepEqual([usual.listedAt, slow.listedAt], [[0, 30_250, 60_500], [0, 31_000, 62_000]]);
  });

  for (const [what, limits, after, listings] of [
    ["at the default interval", {}, 29_750, 120],
    ["at 100 ms", { roundIntervalMs: 100 }, 29_900, 300],
    ["at 700 ms, which does not divide 30 seconds", { roundIntervalMs: 700 }, 29_400, 43],
    // From 1,000 ms on it takes 30 rounds, as before.
    ["at 1,000 ms", { roundIntervalMs: 1_000 }, 29_000, 30],
    ["at 2,000 ms", { roundIntervalMs: 2_000 }, 58_000, 30],
    ["with its own number of rounds", { maxUnlistedRounds: 5 }, 1_000, 5],
  ] as const) {
    test("an announced transaction that is never listed is read directly after " + after + " ms " + what, async () => {
      assert.deepEqual(await directRead(limits), { after, listings });
    });
  }

  test("a minute with 100 trades in each second leaves none waiting, at one listing per interval", async () => {
    const node = nodeOn(rowsOf(1, 3));
    const rows = new Map(node.chain.map((row) => [sig(row.n), row]));
    node.read = async (signature) => transactionOf(rows.get(signature)!);
    const run = startSlow(node, 50);
    const { clock, sink, feed, listedAt, committedAt, reads, codes } = run;
    const from = await quiet(run);
    const before = listedAt.length;
    const landedAt = new Map<number, number>();
    let most = 0;
    const land = (n: number): void => {
      // A slot takes 400 ms.
      const row: ChainRow = { n, slot: 1_000 + Math.floor(n / 40), err: null };
      rows.set(sig(n), row);
      landedAt.set(n, clock.now());
      node.add(row);
      most = Math.max(most, feed.status().waiting);
      if (n < 6_003) clock.timers.set(() => land(n + 1), 10);
    };
    land(4);
    await pass(clock, 60_000);
    assert.deepEqual([landedAt.size, landedAt.get(6_003)], [6_000, from + 59_990]);
    const rounds = listedAt.slice(before);
    assert.ok(rounds.every((at, i) => i === 0 || at - rounds[i - 1]! >= 250), "two listings within one interval");
    assert.ok(rounds.length > 60 && rounds.length <= 240, rounds.length + " listings");
    await pass(clock, 2_000);
    assert.equal(feed.status().waiting, 0);
    assert.deepEqual([sink.sold(), sink.gaps(), codes(), feed.status().counts.overflowed], [numbers(1, 6_003), [], [], 0]);
    // It keeps up all the time, not only in the end.
    const slowest = Math.max(...[...landedAt].map(([n, at]) => committedAt.get(n)! - at));
    assert.ok(most <= 200 && slowest <= 2_000, most + " waited, and one of them for " + slowest + " ms");
    assert.equal(reads.most, 8);
    await stopCleanly(feed, clock, node);
  });

  test("an explicit interval of 1,000 ms behaves as it did before", async () => {
    const given = { roundIntervalMs: 1_000 };
    const profile = async (limits: Partial<LiveDevnetLimits>) => ({
      delay: await secondTradeDelay(limits), direct: await directRead(limits), listedAt: (await quietRequests(limits)).listedAt,
    });
    const slow = await profile(given);
    assert.deepEqual(slow, { delay: 90 + 1_000 + 100, direct: { after: 29_000, listings: 30 }, listedAt: [0, 31_000, 62_000] });
    // It is not the default any more.
    const usual = await profile({});
    assert.ok(usual.delay < slow.delay && usual.direct.listings > slow.direct.listings);
  });

  test("only the number of unlisted rounds follows from another limit, and every default is pinned", () => {
    const limitsFor = (limits?: Partial<LiveDevnetLimits>) => checkLiveDevnetOptions({
      cluster: "devnet", address: PROGRAM, endpoints: [nodeOn([]).endpoint], indexer: { source: "pumpfun", decode },
      checkpoint: memoryStore(), commit: () => {}, limits,
    });
    const usual: LiveDevnetLimits = {
      requestTimeoutMs: 15_000, maxAttempts: 5, backoffBaseMs: 500, backoffMaxMs: 30_000, maxFailures: 20, roundIntervalMs: 250, idleMs: 30_000,
      maxUnlistedRounds: 120, initialTransactions: 100, pageSize: 1_000, maxPages: 10, maxBatch: 100, maxConcurrentReads: 8,
      maxWaiting: 10_000, maxSettled: 50_000,
    };
    assert.deepEqual(limitsFor(), usual);
    for (const [roundIntervalMs, maxUnlistedRounds] of [[1, 30_000], [999, 31], [1_000, 30], [2_147_483_647, 30]] as const) {
      assert.deepEqual(limitsFor({ roundIntervalMs }), { ...usual, roundIntervalMs, maxUnlistedRounds });
      assert.equal(limitsFor({ roundIntervalMs, maxUnlistedRounds: 7 }).maxUnlistedRounds, 7);
    }
    let reads = 0;
    const once = { get roundIntervalMs() { return (reads += 1) === 1 ? 500 : 1; } };
    assert.deepEqual([limitsFor(once), reads], [{ ...usual, roundIntervalMs: 500, maxUnlistedRounds: 60 }, 1]);
    assert.throws(() => limitsFor({ roundIntervalMs: 0 }), /^RangeError: roundIntervalMs must be/u);
    assert.throws(() => limitsFor({ maxUnlistedRounds: 100_001 }), /^RangeError: maxUnlistedRounds must be/u);
  });
});

describe("the feed reads devnet or a pinned localnet only", () => {
  for (const [name, genesis] of [["mainnet", MAINNET], ["testnet", TESTNET], ["an unknown cluster", LOCAL]] as const) {
    test("an endpoint on " + name + " gets no subscription and no read", async () => {
      const node = nodeOn(rowsOf(1, 1), "node-a", genesis);
      const { clock, sink, feed, codes } = start([node]);
      const last = await feed.done;
      assert.deepEqual([last.phase, last.lastFailure, last.refusedEndpoints], ["failed", "cluster-refused", ["node-a"]]);
      assert.deepEqual([node.calls, codes(), sink.batches, clock.active.size], [["genesis"], ["cluster-refused"], [], 0]);
    });
  }

  test("an unreadable genesis hash is retried and never trusted", async () => {
    const node = nodeOn(rowsOf(1, 1), "node-a", "not a hash");
    const { clock, sink, feed, codes } = start([node]);
    await until(clock, () => node.calls.length === 3, "three checks");
    assert.deepEqual(node.calls, ["genesis", "genesis", "genesis"]);
    node.genesis = DEVNET;
    await until(clock, () => sink.sold().length === 1, "the trade");
    assert.deepEqual(codes(), ["genesis-unavailable", "genesis-unavailable", "genesis-unavailable"]);
    await stopCleanly(feed, clock, node);
  });

  test("a refused endpoint is dropped and the next one is checked for itself", async () => {
    const chain = rowsOf(1, 2);
    const [main, dev] = [nodeOn(chain, "main", MAINNET), nodeOn(chain, "dev")];
    const { clock, sink, feed } = start([main, dev]);
    await until(clock, () => sink.sold().length === 2, "the trades");
    dev.drop();
    await until(clock, () => feed.status().counts.sessions === 2, "the reconnect");
    assert.deepEqual([main.calls, sink.batches[0]!.endpoint, feed.status().refusedEndpoints], [["genesis"], "dev", ["main"]]);
    await stopCleanly(feed, clock, main, dev);
  });

  test("every connection checks the cluster again, also on the same endpoint", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { clock, feed, sink } = start([node]);
    await until(clock, () => feed.status().phase === "live", "the first round");
    // The name now points to another cluster. A trade there must never be read.
    node.genesis = MAINNET;
    node.chain.push(...rowsOf(2, 2));
    const before = node.calls.length;
    node.drop();
    await until(clock, () => feed.status().phase === "failed", "the refusal");
    assert.deepEqual([node.calls.slice(before), sink.sold(), feed.status().lastFailure], [["genesis"], [1], "cluster-refused"]);
    assert.equal(clock.active.size, 0);
  });

  test("a change of endpoint checks the new one before its subscription", async () => {
    const chain = rowsOf(1, 1);
    const [a, b] = [nodeOn(chain, "a"), nodeOn(chain, "b")];
    const { clock, feed } = start([a, b]);
    await until(clock, () => feed.status().phase === "live", "the first round");
    a.drop();
    await until(clock, () => b.isOpen(), "the second endpoint");
    assert.deepEqual(b.calls.slice(0, 2), ["genesis", "subscribe"]);
    assert.equal(feed.status().endpoint, "b");
    await stopCleanly(feed, clock, a, b);
  });

  test("a localnet needs its own genesis hash", async () => {
    const node = nodeOn(rowsOf(1, 1), "node-a", LOCAL);
    const { clock, sink, feed } = start([node], { cluster: "localnet", localGenesis: LOCAL });
    await until(clock, () => sink.sold().length === 1, "the trade");
    await stopCleanly(feed, clock, node);
    const devnet = nodeOn(rowsOf(1, 1));
    assert.equal((await start([devnet], { cluster: "localnet", localGenesis: LOCAL }).feed.done).lastFailure, "cluster-refused");
  });

  test("the indexer runs under the verified cluster, whatever its options say", async () => {
    const node = nodeOn(rowsOf(1, 2));
    // On mainnet an unknown layout would pause the venue and hold its trades back.
    const indexer = {
      source: "pumpfun", network: "mainnet",
      decode: (tx: RpcTransaction) => ({ trades: decode(tx), extendedUnknown: { events: 1, accounts: 0 } }),
    } as const;
    const { clock, sink, feed } = start([node], { indexer });
    await until(clock, () => sink.batches.length === 1, "the batch");
    assert.deepEqual([sink.sold(), sink.batches[0]!.venue.state], [[1, 2], "observed"]);
    await stopCleanly(feed, clock, node);
  });

  test("the feed touches nothing on the port but the three reads", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const touched = new Set<string>();
    const rpc = new Proxy(node.endpoint.rpc, {
      get: (target, name, receiver) => (touched.add(String(name)), Reflect.get(target, name, receiver) as unknown),
    });
    const { clock, sink, feed } = start([], { endpoints: [{ ...node.endpoint, rpc }] });
    await until(clock, () => sink.sold().length === 1, "the trade");
    assert.deepEqual([...touched].sort(), ["getGenesisHash", "getSignaturesForAddress", "getTransaction"]);
    await stopCleanly(feed, clock, node);
  });
});

describe("the feed reconnects and resumes", () => {
  test("trades during an outage are delivered once, in order", async () => {
    const node = nodeOn(rowsOf(1, 2));
    const { clock, sink, feed, codes } = start([node]);
    await until(clock, () => feed.status().phase === "live", "the first round");
    node.drop();
    node.chain.push(...rowsOf(3, 6));
    await until(clock, () => sink.sold().length === 6, "the missed trades");
    node.add(...rowsOf(7, 7));
    await until(clock, () => sink.sold().length === 7, "the live trade");
    assert.deepEqual([sink.sold(), sink.gaps(), codes()], [numbers(1, 7), [], ["subscription-closed"]]);
    await stopCleanly(feed, clock, node);
  });

  test("a connection that drops in a backfill reconnects before another batch", async () => {
    const node = nodeOn(rowsOf(1, 6));
    const sink = hostSink();
    const { clock, feed } = start([node], {
      limits: { maxBatch: 2 },
      commit: (batch) => {
        sink.commit(batch);
        if (sink.batches.length === 1) node.drop();
      },
    });
    await until(clock, () => feed.status().phase === "waiting", "the end of the connection");
    assert.deepEqual(sink.sold(), [1, 2]);
    await until(clock, () => sink.sold().length === 6, "the rest");
    assert.deepEqual([sink.sold(), sink.gaps(), feed.status().counts.sessions], [numbers(1, 6), [], 2]);
    await stopCleanly(feed, clock, node);
  });

  test("a connection that has ended is not listened to any more", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { subscriptions } = node.endpoint;
    let late = (_: LiveDevnetNotification): void => assert.fail("not subscribed");
    node.endpoint = {
      ...node.endpoint,
      subscriptions: { subscribeLogs: (request, handlers, signal) => ((late = handlers.onLogs), subscriptions.subscribeLogs(request, handlers, signal)) },
    };
    const { clock, feed } = start([node]);
    await until(clock, () => feed.status().phase === "live", "the first round");
    node.drop();
    late({ signature: sig(7), slot: 70 });
    assert.deepEqual([feed.status().waiting, feed.status().counts.announced], [0, 0]);
    await stopCleanly(feed, clock, node);
    late({ signature: sig(8), slot: 80 });
    assert.deepEqual([feed.status().waiting, feed.status().counts.announced], [0, 0]);
  });

  test("the backoff doubles up to its limit, and the retries end", async () => {
    const node = nodeOn([]);
    node.subscribe = () => Promise.reject(new Error("refused"));
    const limits = { backoffBaseMs: 100, backoffMaxMs: 1_000, maxFailures: 7, requestTimeoutMs: 77 };
    const { clock, feed, codes } = start([node], { limits });
    await until(clock, () => feed.status().phase === "failed", "the end");
    assert.deepEqual(clock.waits.filter((ms) => ms !== 77), [100, 200, 400, 800, 1_000, 1_000]);
    assert.deepEqual(codes(), Array<string>(7).fill("subscribe-failed"));
    assert.deepEqual([clock.active.size, (await feed.done).lastFailure], [0, "subscribe-failed"]);
  });

  test("a connection that keeps dropping waits longer each time, but is not given up", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const limits = { backoffBaseMs: 100, backoffMaxMs: 1_600, maxFailures: 3, requestTimeoutMs: 77, roundIntervalMs: 55, idleMs: 66 };
    const { clock, sink, feed } = start([node], { limits });
    for (let i = 1; i <= 6; i += 1) {
      await until(clock, () => feed.status().counts.sessions === i && feed.status().phase === "live", "session " + i);
      node.chain.push(...rowsOf(i + 1, i + 1));
      node.drop();
      await settle();
    }
    const backoffs = () => clock.waits.filter((ms) => ![77, 55, 66].includes(ms));
    assert.deepEqual(backoffs(), [100, 200, 400, 800, 1_600, 1_600]);
    // A session that gets past its first round resets the backoff.
    await until(clock, () => clock.waits.filter((ms) => ms === 66).length >= 2, "two quiet rounds");
    node.drop();
    await settle();
    assert.equal(backoffs().at(-1), 100);
    assert.deepEqual([feed.status().phase, sink.sold()], ["waiting", numbers(1, 7)]);
    await stopCleanly(feed, clock, node);
  });

  test("a restarted feed continues after its checkpoint, also inside a slot", async () => {
    // Slot 20 holds five transactions, and the first run stops after three of them.
    const chain = chainOf([1, 10], [2, 20], [3, 20], [4, 20], [5, 20], [6, 20], [7, 30]);
    const folder = mkdtempSync(join(tmpdir(), "live-devnet-"));
    after(() => rmSync(folder, { recursive: true, force: true }));
    const checkpoint = new FileCheckpointStore(join(folder, "checkpoint.json"));
    const sink = hostSink();
    let first: LiveDevnetFeed | undefined;
    const run = start([nodeOn(chain)], {
      checkpoint, limits: { maxBatch: 2 },
      commit: (batch) => {
        sink.commit(batch);
        if (sink.batches.length === 2) void first!.stop();
      },
    });
    first = run.feed;
    assert.equal((await first.done).phase, "stopped");
    assert.deepEqual([sink.sold(), (await storedAt(checkpoint))!.slotSignatures.length], [[1, 2, 3, 4], 3]);

    // The second node is behind: it announces transactions that the first run delivered.
    const node = nodeOn(chain);
    const { clock, feed } = start([node], { checkpoint, commit: sink.commit });
    await until(clock, () => feed.status().phase === "live", "the resumed round");
    node.announce(...chain);
    node.add(...rowsOf(8, 8));
    await until(clock, () => sink.sold().includes(8), "the live trade");
    await pass(clock, 10_000);
    assert.deepEqual([sink.sold(), sink.gaps(), feed.status().waiting], [numbers(1, 8), [], 0]);
    await stopCleanly(feed, clock, node);
  });

  test("a failed commit is repeated, and the checkpoint waits for it", async () => {
    const node = nodeOn(rowsOf(1, 3));
    const sink = hostSink();
    let failures = 2;
    const { clock, store, feed, codes } = start([node], {
      commit: (batch) => {
        if (failures > 0) {
          failures -= 1;
          assert.equal(store.writes, 0);
          throw new Error("disk full");
        }
        sink.commit(batch);
      },
    });
    await until(clock, () => sink.sold().length === 3, "the commit");
    assert.deepEqual([sink.sold(), codes(), store.writes], [[1, 2, 3], ["commit-failed", "commit-failed"], 1]);
    await stopCleanly(feed, clock, node);
  });

  for (const lands of [false, true]) {
    test("a checkpoint write that " + (lands ? "lands but throws" : "fails") + " delivers no trade twice", async () => {
      const node = nodeOn(rowsOf(1, 3));
      const checkpoint = memoryStore();
      const { write } = checkpoint;
      let failures = 1;
      checkpoint.write = (text) => {
        if (failures > 0) {
          failures -= 1;
          if (lands) write(text);
          throw new Error("no sync");
        }
        write(text);
      };
      const { clock, sink, feed, codes } = start([node], { checkpoint });
      await until(clock, () => feed.status().phase === "waiting", "the failure");
      node.chain.push(...rowsOf(4, 4));
      await until(clock, () => sink.sold().includes(4), "the next trade");
      assert.deepEqual([sink.sold(), codes()], [[1, 2, 3, 4], ["checkpoint-failed"]]);
      assert.equal((await storedAt(checkpoint))!.slot, 40);
      await stopCleanly(feed, clock, node);
    });
  }

  test("a checkpoint is retried on its own when nothing new happens", async () => {
    const node = nodeOn(rowsOf(1, 2));
    const checkpoint = memoryStore();
    const { write } = checkpoint;
    let failures = 1;
    checkpoint.write = (text) => {
      failures -= 1;
      if (failures === 0) throw new Error("no sync");
      write(text);
    };
    const { clock, sink, feed } = start([node], { checkpoint });
    await until(clock, () => checkpoint.writes === 1, "the second write");
    assert.deepEqual([sink.batches.length, feed.status().slot, (await storedAt(checkpoint))!.slot], [1, 20, 20]);
    await stopCleanly(feed, clock, node);
  });

  test("a damaged or replaced checkpoint ends the feed and is never a fresh start", async () => {
    const damaged = start([nodeOn(rowsOf(1, 2))], { checkpoint: memoryStore("{}") });
    const last = await damaged.feed.done;
    assert.deepEqual([last.phase, last.lastFailure, last.counts.sessions], ["failed", "checkpoint-refused", 0]);

    const node = nodeOn(rowsOf(1, 2));
    const { clock, sink, store, feed } = start([node]);
    await until(clock, () => feed.status().phase === "live", "the first round");
    store.text = null;
    node.add(...rowsOf(3, 3));
    await until(clock, () => feed.status().phase === "failed", "the refusal");
    assert.deepEqual([sink.sold(), feed.status().lastFailure, store.text, clock.active.size, node.isOpen()], [[1, 2], "checkpoint-refused", null, 0, false]);
  });

  test("a subscription that went silent is replaced, and its trades are not lost", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { clock, sink, feed, codes } = start([node]);
    await until(clock, () => feed.status().phase === "live", "the first round");
    // Quiet and healthy: idle rounds find nothing, so the connection stays.
    await pass(clock, 200_000);
    assert.deepEqual([feed.status().counts.sessions, codes()], [1, []]);
    // Quiet and dead: the chain moves on, but no announcement comes.
    node.chain.push(...rowsOf(2, 3));
    await until(clock, () => feed.status().counts.sessions === 2, "the new connection");
    assert.deepEqual([sink.sold(), codes(), node.closes], [[1, 2, 3], ["subscription-silent"], 1]);
    await stopCleanly(feed, clock, node);
  });
});

describe("the feed reports what it cannot deliver", () => {
  test("a transaction that the node does not return is a gap, and the feed goes on", async () => {
    const node = nodeOn(rowsOf(1, 4));
    const { read } = node;
    const lost = new Set([sig(2), sig(3)]);
    node.read = async (signature) => (lost.has(signature) ? null : read(signature));
    const { clock, sink, store, feed } = start([node], { limits: { maxAttempts: 3 } });
    await until(clock, () => sink.sold().length === 2, "the other trades");
    assert.deepEqual(sink.sold(), [1, 4]);
    assert.deepEqual(sink.gaps(), [{ reason: "transaction-unavailable", range: { from: 20, to: 30 }, holes: [hole(2), hole(3)] }]);
    assert.equal(node.calls.filter((call) => call === "read " + sig(2)).length, 3);
    assert.equal((await storedAt(store))!.slot, 40);

    // The holes fit the package's own recovery, once the node has the transactions.
    let open: readonly CheckpointHole[] | null = null;
    const holes = { read: () => open, write: (next: readonly CheckpointHole[]) => void (open = next) };
    await recordCheckpointHoles(holes, sink.gaps().flatMap((gap) => gap.holes));
    const repaired: string[] = [];
    const recovery = await recoverCheckpointHoles(
      holes, ({ from, to }) => node.chain.filter((row) => row.slot >= from && row.slot <= to).map(transactionOf),
      (transactions) => void repaired.push(...transactions.map((tx) => tx.signature)),
    );
    assert.deepEqual([repaired, recovery.open], [[sig(2), sig(3)], []]);
    await stopCleanly(feed, clock, node);
  });

  test("a node that lags behind its own listing is asked again", async () => {
    const node = nodeOn(rowsOf(1, 2));
    const { read } = node;
    let nulls = 2;
    let bare = 1;
    node.read = async (signature) => {
      if (signature === sig(1) && nulls > 0) return (nulls -= 1), null;
      const transaction = (await read(signature))!;
      // The transaction is there, but its logs are not yet.
      if (signature === sig(2) && bare > 0) return (bare -= 1), { ...transaction, meta: { err: null, logMessages: null } };
      return transaction;
    };
    const { clock, sink, feed } = start([node]);
    await until(clock, () => sink.batches.length === 1, "the batch");
    assert.deepEqual([sink.sold(), sink.gaps()], [[1, 2], []]);
    await stopCleanly(feed, clock, node);
  });

  for (const [what, change] of [
    ["metadata", { meta: null }],
    ["block time", { blockTime: null }],
    ["logs", { meta: { err: null, logMessages: null } }],
  ] as const) {
    test("a transaction without its " + what + " is a gap", async () => {
      const node = nodeOn(rowsOf(1, 2));
      const { read } = node;
      node.read = async (signature) => ({ ...(await read(signature))!, ...(signature === sig(1) ? change : {}) });
      const { clock, sink, feed } = start([node], { limits: { maxAttempts: 2 } });
      await until(clock, () => sink.batches.length === 1, "the batch");
      assert.deepEqual(sink.sold(), [2]);
      assert.deepEqual(sink.gaps(), [{ reason: "transaction-incomplete", range: { from: 10, to: 10 }, holes: [hole(1)] }]);
      assert.equal(sink.batches[0]!.stats.unclassified, 1);
      await stopCleanly(feed, clock, node);
    });
  }

  test("a transaction that breaks the decoder is a gap", async () => {
    const node = nodeOn(rowsOf(1, 3));
    const seen: unknown[] = [];
    const { clock, sink, feed } = start([node], {
      indexer: {
        source: "pumpfun",
        decode: (tx) => {
          if (tx.slot === 20) throw new Error("bad layout");
          return decode(tx);
        },
        onDecodeFailure: (tx, error) => void seen.push(tx.signature, (error as Error).message),
      },
    });
    await until(clock, () => sink.batches.length === 1, "the batch");
    assert.deepEqual([sink.sold(), seen], [[1, 3], [sig(2), "bad layout"]]);
    assert.deepEqual(sink.gaps(), [{ reason: "decode-failed", range: { from: 20, to: 20 }, holes: [hole(2)] }]);
    assert.deepEqual(sink.batches[0]!.stats.unclassifiedReasons, { "decode-failed": 1 });
    await stopCleanly(feed, clock, node);
  });

  test("a backfill longer than its limit reports the slots it did not reach", async () => {
    const chain = rowsOf(1, 2);
    const checkpoint = memoryStore();
    const sink = hostSink();
    const early = start([nodeOn(chain)], { checkpoint, commit: sink.commit });
    await until(early.clock, () => early.feed.status().phase === "live", "the first run");
    await early.feed.stop();
    chain.push(...rowsOf(3, 60));
    const node = nodeOn(chain);
    const { clock, feed } = start([node], { checkpoint, commit: sink.commit, limits: { pageSize: 10, maxPages: 3, initialTransactions: 10 } });
    await until(clock, () => sink.sold().includes(60), "the backfill");
    assert.deepEqual(sink.sold(), [1, 2, ...numbers(31, 60)]);
    assert.deepEqual(sink.gaps(), [{ reason: "backfill-limit", range: { from: 20, to: 310 }, holes: [] }]);
    assert.equal(node.calls.filter((call) => call.startsWith("list")).length, 3);
    await stopCleanly(feed, clock, node);
  });

  test("a node whose history ends above the checkpoint is asked again, then reported", async () => {
    const chain = rowsOf(1, 2);
    const checkpoint = memoryStore();
    const early = start([nodeOn(chain)], { checkpoint });
    await until(early.clock, () => early.feed.status().phase === "live", "the first run");
    await early.feed.stop();

    // The first two listings are short. The third one reaches the checkpoint, so nothing is missing.
    const healed = nodeOn(rowsOf(1, 6));
    const { list } = healed;
    let short = 4;
    healed.list = (limit, before) => (short > 0 ? ((short -= 1), list(limit, before).filter((row) => row.slot >= 50)) : list(limit, before));
    const copy = memoryStore(checkpoint.text);
    const patient = start([healed], { checkpoint: copy });
    await until(patient.clock, () => patient.sink.sold().length === 4, "the full history");
    assert.deepEqual([patient.sink.sold(), patient.sink.gaps()], [[3, 4, 5, 6], []]);
    await stopCleanly(patient.feed, patient.clock, healed);

    const pruned = nodeOn(rowsOf(5, 6));
    const { clock, sink, feed } = start([pruned], { checkpoint });
    await until(clock, () => sink.sold().length === 2, "the rest");
    assert.deepEqual(sink.gaps(), [{ reason: "history-unavailable", range: { from: 20, to: 50 }, holes: [] }]);
    await stopCleanly(feed, clock, pruned);
  });

  test("an outage moves no checkpoint and makes no gap", async () => {
    const node = nodeOn(rowsOf(1, 2));
    const { clock, sink, store, feed, codes } = start([node], { limits: { maxAttempts: 2, maxFailures: 30 } });
    await until(clock, () => feed.status().phase === "live", "the first round");
    const { read } = node;
    node.read = () => Promise.reject(new Error("rate limit"));
    node.add(...rowsOf(3, 5));
    await until(clock, () => codes().length === 12, "twelve failures");
    assert.deepEqual([sink.sold(), sink.gaps(), (await storedAt(store))!.slot], [[1, 2], [], 20]);
    node.read = read;
    await until(clock, () => sink.sold().length === 5, "the trades after the outage");
    assert.deepEqual([sink.sold(), sink.gaps(), new Set(codes())], [numbers(1, 5), [], new Set(["read-failed"])]);
    await stopCleanly(feed, clock, node);
  });

  test("two unreadable transactions do not stop the feed", async () => {
    const node = nodeOn(rowsOf(1, 1));
    breakReads(node, 3, 4);
    const { clock, sink, feed, codes } = start([node], { limits: { maxAttempts: 3 } });
    await until(clock, () => feed.status().phase === "live", "the first round");
    node.add(...rowsOf(2, 6));
    await until(clock, () => sink.sold().includes(6), "the trades around them");
    assert.deepEqual(sink.sold(), [1, 2, 5, 6]);
    assert.deepEqual(sink.gaps(), [{ reason: "transaction-unavailable", range: { from: 30, to: 40 }, holes: [hole(3), hole(4)] }]);
    assert.ok(codes().length >= 2 && codes().every((code) => code === "read-failed"));
    await stopCleanly(feed, clock, node);
  });

  for (const [what, rows, broken] of [
    ["one unreadable transaction", 10, [4]],
    ["an unreadable first transaction", 10, [1]],
    ["five unreadable transactions in one batch", 59, [5, 6, 7, 30, 31]],
    ["more unreadable transactions than readable ones", 14, numbers(6, 14)],
  ] as const) {
    test("a fresh start gets past " + what, async () => {
      const node = nodeOn(rowsOf(1, rows));
      breakReads(node, ...broken);
      const { clock, sink, store, feed, codes } = start([node]);
      await until(clock, () => feed.status().phase === "live", "the first full round");
      const lost: readonly number[] = broken;
      assert.deepEqual(sink.sold(), numbers(1, rows).filter((n) => !lost.includes(n)));
      const range = { from: lost[0]! * 10, to: lost.at(-1)! * 10 };
      assert.deepEqual(sink.gaps(), [{ reason: "transaction-unavailable", range, holes: lost.map((n) => hole(n)) }]);
      assert.deepEqual([(await storedAt(store))!.slot, new Set(codes())], [rows * 10, new Set(["read-failed"])]);
      await stopCleanly(feed, clock, node);
    });
  }

  test("five unreadable transactions in a live batch do not end the feed either", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { clock, sink, feed } = start([node]);
    await until(clock, () => feed.status().phase === "live", "the first round");
    breakReads(node, 5, 6, 7, 30, 31);
    node.add(...rowsOf(2, 60));
    await until(clock, () => sink.sold().includes(60), "the trades around them");
    assert.deepEqual(sink.sold(), numbers(1, 60).filter((n) => ![5, 6, 7, 30, 31].includes(n)));
    assert.deepEqual(sink.gaps().flatMap((gap) => gap.holes), [5, 6, 7, 30, 31].map((n) => hole(n)));
    await stopCleanly(feed, clock, node);
  });

  test("the transaction at the checkpoint shows that the node can read, when nothing new can be read", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { clock, sink, feed, codes } = start([node], { limits: { maxAttempts: 2 } });
    await until(clock, () => feed.status().phase === "live", "the first round");
    breakReads(node, ...numbers(2, 17));
    node.add(...rowsOf(2, 17));
    await until(clock, () => sink.gaps().length === 1, "the report");
    assert.deepEqual(sink.gaps()[0]!.holes, numbers(2, 17).map((n) => hole(n)));
    // One failure each at most: every round had its proof.
    assert.ok(codes().length <= 16, codes().length + " failures");
    await stopCleanly(feed, clock, node);
  });

  test("an unreadable transaction at the checkpoint stops neither the feed nor a restart", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { clock, sink, store, feed } = start([node]);
    await until(clock, () => feed.status().phase === "live", "the first round");
    breakReads(node, 2, 3, 4);
    // Each one is given up in a commit of its own, so the checkpoint names it while the next one is read.
    for (const n of [2, 3]) {
      node.add(...rowsOf(n, n));
      await until(clock, () => sink.gaps().length === n - 1 && feed.status().phase === "live", "the report of " + n);
    }
    assert.equal((await storedAt(store))!.signature, sig(3));
    await stopCleanly(feed, clock, node);

    node.chain.push(...rowsOf(4, 4));
    const again = start([node], { checkpoint: store, commit: sink.commit });
    await until(again.clock, () => again.feed.status().phase === "live", "the resumed round");
    node.add(...rowsOf(5, 5));
    await until(again.clock, () => sink.sold().includes(5), "the live trade");
    assert.deepEqual([sink.sold(), sink.gaps().flatMap((gap) => gap.holes)], [[1, 5], [hole(2), hole(3), hole(4)]]);
    await stopCleanly(again.feed, again.clock, node);
  });

  test("a transaction that recovers one round after the outage is no gap", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { clock, sink, feed, codes } = start([node], { limits: { maxAttempts: 3 } });
    await until(clock, () => feed.status().phase === "live", "the first round");
    const { read } = node;
    node.read = () => Promise.reject(new Error("node is down"));
    node.add(...rowsOf(2, 3));
    await until(clock, () => codes().length === 8, "a long outage");
    // The node is back, and this one follows a round later. The failures of the outage do not count against it.
    node.read = (signature) => (signature === sig(2) && codes().length < 9 ? Promise.reject(new Error("still down")) : read(signature));
    await until(clock, () => sink.sold().length === 3, "the trades");
    assert.deepEqual([sink.sold(), sink.gaps(), codes().length], [[1, 2, 3], [], 9]);
    await stopCleanly(feed, clock, node);
  });

  test("a failed read asks for a bounded number of other transactions", async () => {
    const node = nodeOn(rowsOf(1, 90));
    node.read = () => Promise.reject(new Error("node is down"));
    const { clock, feed, codes } = start([node], { limits: { maxAttempts: 2, maxConcurrentReads: 1 } });
    const asked: string[][] = [];
    for (let round = 1; round <= 3; round += 1) {
      const before = node.calls.length;
      await until(clock, () => codes().length === round, "failure " + round);
      asked.push(node.calls.slice(before).filter((call) => call.startsWith("read ") && call !== "read " + sig(1)));
    }
    // Eight rows from all over the listing, and other ones in the next round.
    for (const calls of asked) assert.ok(calls.length > 0 && calls.length <= 8, calls.length + " probes");
    assert.equal(new Set(asked.flat()).size, asked.flat().length);
    await stopCleanly(feed, clock, node);
  });

  test("a transaction that its listing showed too late is delivered below the checkpoint", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { clock, sink, store, feed } = start([node]);
    await until(clock, () => feed.status().phase === "live", "the first round");
    node.add(...rowsOf(3, 3));
    await until(clock, () => sink.sold().includes(3), "the newer trade");
    node.chain.splice(1, 0, ...rowsOf(2, 2));
    node.add(...rowsOf(4, 4));
    await until(clock, () => sink.sold().includes(2), "the late trade");
    await pass(clock, 100_000);
    // The late one comes first: a stop in between would lose it, but not the newer one.
    assert.deepEqual([sink.sold(), sink.gaps(), feed.status().counts.late], [[1, 3, 2, 4], [], 1]);
    assert.deepEqual(sink.batches.map((batch) => batch.late), [false, false, true, false]);
    assert.equal((await storedAt(store))!.slot, 40);
    await stopCleanly(feed, clock, node);
  });

  test("a stop between a late trade and a new one loses neither", async () => {
    const node = nodeOn(chainOf([1, 10], [3, 30]));
    const sink = hostSink();
    let feed: LiveDevnetFeed | undefined;
    const run = start([node], {
      commit: (batch) => {
        sink.commit(batch);
        if (sink.batches.length === 2) void feed!.stop();
      },
    });
    feed = run.feed;
    await until(run.clock, () => run.feed.status().phase === "live", "the first round");
    node.chain.splice(1, 0, ...rowsOf(2, 2));
    node.add(...rowsOf(4, 4));
    await until(run.clock, () => run.feed.status().phase === "stopped", "the stop");
    const again = start([node], { checkpoint: run.store, commit: sink.commit });
    await until(again.clock, () => again.feed.status().phase === "live", "the resumed round");
    assert.deepEqual([sink.sold(), sink.gaps()], [[1, 3, 2, 4], []]);
    await stopCleanly(again.feed, again.clock, node);
  });

  const unlisted = (n: number, slot = n * 10): LiveDevnetGap => ({ reason: "transaction-unlisted", range: { from: slot, to: slot }, holes: [hole(n, slot)] });

  test("the commit that passes an announced trade reports it", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const sink = hostSink();
    let failures = 0;
    const { clock, store, feed } = start([node], {
      commit: (batch) => {
        if (failures > 0) {
          failures -= 1;
          throw new Error("disk full");
        }
        sink.commit(batch);
      },
    });
    await until(clock, () => feed.status().phase === "live", "the first round");
    // The listing shows 3 but lacks 2. The first commit fails, so nothing is reported yet.
    failures = 1;
    node.chain.push(...rowsOf(3, 3));
    node.announce(...rowsOf(2, 3));
    await until(clock, () => sink.sold().includes(3), "the newer trade");
    assert.deepEqual([sink.batches.at(-1)!.gaps, sink.batches.at(-1)!.late], [[unlisted(2)], false]);
    node.add(...rowsOf(4, 4));
    await until(clock, () => sink.sold().includes(4), "another commit");
    await pass(clock, 5_000);
    assert.deepEqual([sink.gaps(), feed.status().counts.gaps, feed.status().waiting], [[unlisted(2)], 1, 1]);
    await stopCleanly(feed, clock, node);

    // The listing is complete now, but trade 2 lies below the checkpoint. Only the report remembers it.
    node.chain.splice(1, 0, ...rowsOf(2, 2));
    const again = start([node], { checkpoint: store, commit: sink.commit });
    await until(again.clock, () => again.feed.status().phase === "live", "the resumed round");
    await pass(again.clock, 100_000);
    assert.deepEqual([sink.sold(), sink.gaps()], [[1, 3, 4], [unlisted(2)]]);
    await stopCleanly(again.feed, again.clock, node);
  });

  test("a trade that was reported as unlisted is still delivered when it turns up", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { clock, sink, feed } = start([node]);
    await until(clock, () => feed.status().phase === "live", "the first round");
    node.chain.push(...rowsOf(3, 3));
    node.announce(...rowsOf(2, 3));
    await until(clock, () => sink.gaps().length === 1, "the report");
    node.chain.splice(1, 0, ...rowsOf(2, 2));
    await until(clock, () => sink.sold().includes(2), "the late trade");
    assert.deepEqual([sink.sold(), sink.gaps(), feed.status().waiting], [[1, 3, 2], [unlisted(2)], 0]);
    await stopCleanly(feed, clock, node);
  });

  test("an announcement that arrives during the reads of a batch is reported too", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { clock, sink, feed } = start([node]);
    await until(clock, () => feed.status().phase === "live", "the first round");
    const { read } = node;
    let reading = false;
    let release = () => {};
    const gate = new Promise<void>((resolve) => void (release = resolve));
    node.read = async (signature) => ((reading = true), await gate, read(signature));
    node.add(...rowsOf(3, 3));
    await until(clock, () => reading, "the read");
    node.announce(...rowsOf(2, 2));
    release();
    await until(clock, () => sink.sold().includes(3), "the commit");
    assert.deepEqual(sink.batches.at(-1)!.gaps, [unlisted(2)]);
    await stopCleanly(feed, clock, node);
  });

  for (const maxUnlistedRounds of [1, 5]) {
    test("an announcement below the checkpoint is reported once, with a direct read in round " + maxUnlistedRounds, async () => {
      const node = nodeOn(chainOf([1, 10], [3, 30]));
      const { clock, sink, store, feed } = start([node], { limits: { maxUnlistedRounds } });
      await until(clock, () => feed.status().phase === "live", "the first round");
      node.announce(...rowsOf(2, 2));
      await until(clock, () => sink.batches.length === 2, "the report");
      // It does not wait for a new trade.
      const { events, late, gaps } = sink.batches[1]!;
      assert.deepEqual([events, late, gaps, (await storedAt(store))!.slot], [[], true, [unlisted(2)], 30]);
      // The direct read finds nothing either. That is the same gap, not a second one.
      await until(clock, () => feed.status().waiting === 0, "the direct read");
      await pass(clock, 100_000);
      assert.deepEqual([node.calls.filter((call) => call === "read " + sig(2)).length, sink.batches.length], [1, 2]);
      await stopCleanly(feed, clock, node);
    });
  }

  test("announcing a delivered trade again is no gap, even when the feed has forgotten it", async () => {
    const node = nodeOn(rowsOf(1, 60));
    const { clock, sink, feed } = start([node], { limits: { maxBatch: 5, maxSettled: 5, maxUnlistedRounds: 3 } });
    await until(clock, () => feed.status().phase === "live", "the first round");
    // The listing goes back about 25 rows, so it does not show this one either.
    node.announce(...rowsOf(1, 1));
    assert.equal(feed.status().waiting, 1);
    await until(clock, () => feed.status().waiting === 0, "the direct read");
    assert.deepEqual([sink.sold(), sink.gaps()], [numbers(1, 60), []]);
    await stopCleanly(feed, clock, node);
  });

  test("an announcement in the slot of the checkpoint is no gap until the checkpoint leaves that slot", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { clock, sink, store, feed } = start([node]);
    await until(clock, () => feed.status().phase === "live", "the first round");
    node.chain.push(...chainOf([3, 20]));
    node.announce(...chainOf([2, 20], [3, 20]));
    await until(clock, () => sink.sold().includes(3), "the trade next to it");
    await pass(clock, 5_000);
    assert.deepEqual([sink.gaps(), feed.status().waiting], [[], 1]);
    // The checkpoint names the signatures of its slot, so a restart still finds the other one.
    const copy = memoryStore(store.text);
    const healed = nodeOn(chainOf([1, 10], [2, 20], [3, 20]));
    const again = start([healed], { checkpoint: copy });
    await until(again.clock, () => again.feed.status().phase === "live", "the resumed round");
    assert.deepEqual([again.sink.sold(), again.sink.gaps()], [[2], []]);
    await stopCleanly(again.feed, again.clock, healed);

    node.add(...rowsOf(4, 4));
    await until(clock, () => sink.sold().includes(4), "the next slot");
    assert.deepEqual(sink.gaps(), [unlisted(2, 20)]);
    await stopCleanly(feed, clock, node);
  });

  test("an announcement from before this run started is no gap", async () => {
    const node = nodeOn(rowsOf(4, 6));
    const { clock, sink, feed } = start([node], { limits: { initialTransactions: 2 } });
    await until(clock, () => feed.status().phase === "live", "the first round");
    // The page began inside slot 50 at the latest, so the run starts at slot 60.
    node.announce(...rowsOf(3, 3));
    node.add(...rowsOf(7, 7));
    await until(clock, () => sink.sold().includes(7), "the live trade");
    await pass(clock, 5_000);
    assert.deepEqual([sink.sold(), sink.gaps()], [[6, 7], []]);
    await stopCleanly(feed, clock, node);
  });

  test("trades that only direct reads find do not count as gaps", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { clock, sink, feed } = start([node], { limits: { maxUnlistedRounds: 4 } });
    await until(clock, () => feed.status().phase === "live", "the first round");
    node.listedTo = 10;
    node.add(...rowsOf(2, 3));
    await until(clock, () => sink.sold().length === 3, "the direct reads");
    assert.deepEqual([sink.sold(), sink.gaps()], [[1, 2, 3], [{ reason: "listing-behind", range: { from: 10, to: 30 }, holes: [] }]]);
    await stopCleanly(feed, clock, node);
  });

  test("a direct read that moves the checkpoint reports the announcements it passes", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { clock, sink, feed } = start([node], { limits: { maxUnlistedRounds: 4 } });
    await until(clock, () => feed.status().phase === "live", "the first round");
    node.listedTo = 10;
    node.add(...rowsOf(3, 3));
    // Three of the four rounds.
    await pass(clock, 600);
    node.announce(...rowsOf(2, 2));
    await until(clock, () => sink.sold().includes(3), "the direct read");
    assert.deepEqual(sink.gaps(), [{ reason: "listing-behind", range: { from: 10, to: 30 }, holes: [] }, unlisted(2)]);
    await stopCleanly(feed, clock, node);
  });

  test("an announced transaction waits for a listing that is behind", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { clock, sink, feed } = start([node]);
    await until(clock, () => feed.status().phase === "live", "the first round");
    node.listedTo = 10;
    node.add(...rowsOf(2, 2));
    await pass(clock, 13_000);
    assert.deepEqual([sink.sold(), feed.status().waiting], [[1], 1]);
    node.listedTo = Number.MAX_SAFE_INTEGER;
    await until(clock, () => sink.sold().length === 2, "the trade");
    assert.deepEqual([sink.gaps(), feed.status().counts.sessions], [[], 1]);
    await stopCleanly(feed, clock, node);
  });

  test("when the listing never catches up, the trade is delivered and the slots before it are reported", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { clock, sink, store, feed } = start([node], { limits: { maxUnlistedRounds: 4 } });
    await until(clock, () => feed.status().phase === "live", "the first round");
    node.listedTo = 10;
    node.chain.push(...rowsOf(2, 2));
    node.add(...rowsOf(3, 3));
    await until(clock, () => sink.sold().length === 2, "the direct read");
    assert.deepEqual([sink.sold(), (await storedAt(store))!.slot], [[1, 3], 30]);
    assert.deepEqual(sink.gaps(), [{ reason: "listing-behind", range: { from: 10, to: 30 }, holes: [] }]);
    // The listing recovers and shows the transaction that nobody had announced.
    node.listedTo = Number.MAX_SAFE_INTEGER;
    node.add(...rowsOf(4, 4));
    await until(clock, () => sink.sold().length === 4, "the rest");
    assert.deepEqual(sink.sold(), [1, 3, 2, 4]);
    await stopCleanly(feed, clock, node);
  });

  test("an invented announcement is reported once and holds nothing up", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { read } = node;
    node.read = (signature) => (signature === sig(98) ? Promise.reject(new Error("invalid signature")) : read(signature));
    const { clock, sink, store, feed, codes } = start([node], { limits: { maxUnlistedRounds: 3 } });
    await until(clock, () => feed.status().phase === "live", "the first round");
    node.announce({ n: 98, slot: 5_000, err: null }, { n: 99, slot: 6_000, err: null });
    node.add(...rowsOf(2, 2));
    await until(clock, () => sink.gaps().length > 0, "the report");
    assert.deepEqual(sink.gaps(), [{ reason: "transaction-unavailable", range: { from: 5_000, to: 6_000 }, holes: [hole(98, 5_000), hole(99, 6_000)] }]);
    assert.deepEqual([sink.sold(), (await storedAt(store))!.slot, codes(), feed.status().waiting], [[1, 2], 20, [], 0]);
    // It was real after all: the listing shows it, so it is delivered.
    node.read = read;
    node.add({ n: 99, slot: 6_000, err: null });
    await until(clock, () => sink.sold().includes(99), "the transaction");
    assert.equal(sink.gaps().length, 1);
    await stopCleanly(feed, clock, node);
  });
});

describe("a node that is behind the checkpoint is never live", () => {
  /** Two ways to be behind. The checkpoint of these tests lies at slot 30. */
  const falls: readonly (readonly [string, (node: Node) => void])[] = [
    ["lags", (node) => void (node.listedTo = 10)],
    ["lists nothing", (node) => void (node.list = () => [])],
  ];

  /** The checkpoint store that an earlier run over these transactions leaves. */
  async function checkpointAfter(chain: readonly ChainRow[]) {
    const node = nodeOn([...chain]);
    const { clock, store, feed } = start([node]);
    await until(clock, () => feed.status().phase === "live", "the earlier run");
    await stopCleanly(feed, clock, node);
    store.writes = 0;
    return store;
  }

  /** Fires timers until the condition holds. Returns each endpoint with its phases, in the order the status showed them. */
  async function follow({ clock, feed }: Pick<ReturnType<typeof start>, "clock" | "feed">, condition: () => boolean, what: string): Promise<string[]> {
    const seen: string[] = [];
    for (let i = 0; i < 20_000; i += 1) {
      await settle();
      const { endpoint, phase } = feed.status();
      if (seen.at(-1) !== endpoint + " " + phase) seen.push(endpoint + " " + phase);
      if (condition()) return seen;
      if (!clock.fire()) break;
    }
    return assert.fail("never happened: " + what);
  }

  for (const [what, fall] of falls) {
    test("a first endpoint that " + what + " is replaced, and every trade comes once from the next one", async () => {
      const chain = rowsOf(1, 3);
      const checkpoint = await checkpointAfter(chain);
      const [a, b] = [nodeOn(chain, "a"), nodeOn(chain, "b")];
      fall(a);
      const run = start([a, b], { checkpoint });
      const { clock, sink, feed, failures } = run;
      await until(clock, () => a.calls.filter((call) => call.startsWith("list")).length === 2, "the second listing");
      // These trades happen while the feed still uses the old node. That node announces one of them.
      chain.push(...rowsOf(4, 5));
      a.announce(...rowsOf(5, 5));
      const phases = await follow(run, () => feed.status().phase === "live", "a live feed");
      assert.deepEqual(phases, ["a behind", "a waiting", "b live"]);
      b.add(...rowsOf(6, 6));
      await until(clock, () => sink.sold().length === 3, "the live trade");
      await pass(clock, 200_000);
      assert.deepEqual([sink.sold(), sink.gaps()], [[4, 5, 6], []]);
      assert.deepEqual(failures.map(({ code, endpoint }) => [code, endpoint]), [["endpoint-behind", "a"]]);
      assert.match((failures[0]!.cause as Error).message, /in 5 rounds$/u);
      assert.deepEqual([feed.status().phase, feed.status().endpoint, feed.status().counts.sessions, (await storedAt(checkpoint))!.slot], ["live", "b", 2, 60]);
      await stopCleanly(feed, clock, a, b);
    });

    test("a live endpoint that suddenly " + what + " is replaced as well", async () => {
      const chain = rowsOf(1, 3);
      const [a, b] = [nodeOn(chain, "a"), nodeOn(chain, "b")];
      const run = start([a, b]);
      const { clock, sink, feed, codes } = run;
      await until(clock, () => feed.status().phase === "live", "the first round");
      fall(a);
      chain.push(...rowsOf(4, 5));
      const phases = await follow(run, () => feed.status().endpoint === "b" && feed.status().phase === "live", "the next endpoint");
      assert.deepEqual(phases, ["a live", "a behind", "a waiting", "b live"]);
      assert.deepEqual([sink.sold(), sink.gaps(), codes()], [[1, 2, 3, 4, 5], [], ["endpoint-behind"]]);
      await stopCleanly(feed, clock, a, b);
    });

    test("one endpoint that " + what + " for an hour is never live and moves nothing", async () => {
      const node = nodeOn(rowsOf(1, 3));
      const checkpoint = await checkpointAfter(node.chain);
      const { text } = checkpoint;
      const { list } = node;
      fall(node);
      const run = start([node], { checkpoint, limits: { maxFailures: 2 } });
      const { clock, sink, feed, codes } = run;
      const phases: string[] = [];
      for (let minute = 1; minute <= 60; minute += 1) {
        phases.push(...await follow(run, () => clock.now() >= minute * 60_000, "minute " + minute));
        // Its subscription still works, so the trades are announced. The listing never shows them.
        node.add(...rowsOf(minute + 3, minute + 3));
      }
      assert.ok(phases.includes("node-a behind") && phases.every((phase) => !phase.endsWith("live")), phases.join());
      assert.deepEqual([checkpoint.text, checkpoint.writes, sink.batches, feed.status().slot], [text, 0, [], 30]);
      // The wait between two connections grows to 30 seconds.
      assert.ok(codes().length > 60 && codes().length < 100, codes().length + " failures");
      assert.deepEqual(new Set(codes()), new Set(["endpoint-behind"]));

      Object.assign(node, { list, listedTo: Number.MAX_SAFE_INTEGER });
      await until(clock, () => feed.status().phase === "live", "the recovery");
      assert.deepEqual([sink.sold(), sink.gaps(), (await storedAt(checkpoint))!.slot], [numbers(4, 63), [], 630]);
      await stopCleanly(feed, clock, node);
    });
  }

  test("a node that catches up within the limit is first behind, then live, in one session", async () => {
    const node = nodeOn(rowsOf(1, 3));
    const checkpoint = await checkpointAfter(node.chain);
    const limits = { maxAttempts: 4, backoffBaseMs: 100, roundIntervalMs: 55, idleMs: 66, requestTimeoutMs: 77 };
    const run = start([node], { checkpoint, limits });
    const { clock, sink, feed, codes } = run;
    const lists = () => node.calls.filter((call) => call.startsWith("list")).length;
    // Three rounds behind, one that is not, and three again: that is never four in a row.
    for (const n of [4, 5]) {
      node.listedTo = 10;
      const [listed, waited] = [lists(), clock.waits.length];
      node.chain.push(...rowsOf(n, n));
      await until(clock, () => feed.status().phase === "behind", "an old listing");
      const phases = await follow(run, () => lists() === listed + 3, "the third old listing");
      node.listedTo = Number.MAX_SAFE_INTEGER;
      phases.push(...await follow(run, () => feed.status().phase === "live", "the recovery"));
      assert.deepEqual(new Set(phases), new Set(["node-a behind", "node-a live"]));
      assert.deepEqual([phases[0], phases.at(-1)], ["node-a behind", "node-a live"]);
      // Every wait is longer than the last, and none is shorter than the time between two rounds.
      const waits = clock.waits.slice(waited).filter((ms) => ms !== 77 && ms !== 66);
      assert.deepEqual(waits.slice(waits.indexOf(100) - 1, -1), [55, 100, 55, 200, 55, 400]);
    }
    assert.deepEqual([sink.sold(), sink.gaps(), codes(), feed.status().counts.sessions], [[4, 5], [], [], 1]);
    await stopCleanly(feed, clock, node);
  });

  test("announcements do not use up the attempts of a node that is behind", async () => {
    const node = nodeOn(rowsOf(1, 3));
    const checkpoint = await checkpointAfter(node.chain);
    node.listedTo = 10;
    const { clock, feed, codes } = start([node], { checkpoint });
    const listedAt: number[] = [];
    const { list } = node;
    node.list = (...query) => (listedAt.push(clock.now()), list(...query));
    await settle();
    for (let n = 4; n < 100 && codes().length === 0; n += 1) {
      node.add(...rowsOf(n, n));
      feed.refresh();
      assert.ok(clock.fire());
      await settle();
    }
    assert.deepEqual([listedAt, codes()], [[0, 750, 2_000, 4_250, 8_500], ["endpoint-behind"]]);
    await stopCleanly(feed, clock, node);
  });

  test("a quiet healthy node stays live for an hour, but only while it lists the checkpoint", async () => {
    const node = nodeOn(rowsOf(1, 3));
    const run = start([node], { checkpoint: await checkpointAfter(node.chain) });
    const { clock, sink, feed, codes } = run;
    assert.deepEqual(await follow(run, () => clock.now() >= 3_600_000, "an hour"), ["node-a live"]);
    assert.deepEqual([feed.status().counts.sessions, codes(), sink.batches], [1, [], []]);
    node.listedTo = 20;
    assert.deepEqual(await follow(run, () => feed.status().phase !== "live", "the old listing"), ["node-a live", "node-a behind"]);
    await stopCleanly(feed, clock, node);
  });

  for (const [what, older] of [["ends above the checkpoint", []], ["has a hole at the checkpoint", rowsOf(1, 1)]] as const) {
    test("a node whose history " + what + " reports a gap and stays live", async () => {
      const checkpoint = await checkpointAfter(rowsOf(1, 2));
      const node = nodeOn([...older, ...rowsOf(5, 6)]);
      const run = start([node], { checkpoint });
      const { clock, sink, feed, codes } = run;
      const { read } = node;
      const readIn: string[] = [];
      node.read = (signature) => (readIn.push(feed.status().phase), read(signature));
      assert.deepEqual(await follow(run, () => feed.status().phase === "live", "the rest"), ["node-a backfilling", "node-a live"]);
      assert.deepEqual(readIn, ["backfilling", "backfilling"]);
      const gap: LiveDevnetGap = { reason: "history-unavailable", range: { from: 20, to: 50 }, holes: [] };
      assert.deepEqual([sink.sold(), sink.gaps(), node.calls.filter((call) => call.startsWith("list 25")).length], [[5, 6], [gap], 5]);
      await pass(clock, 200_000);
      assert.deepEqual([feed.status().phase, sink.gaps().length, codes()], ["live", 1, []]);
      node.chain = [...older];
      assert.deepEqual(await follow(run, () => feed.status().phase !== "live", "the old listing"), ["node-a live", "node-a behind"]);
      await stopCleanly(feed, clock, node);
    });
  }

  test("a direct read that moves the checkpoint past the listing leaves its node behind", async () => {
    const chain = rowsOf(1, 1);
    const [a, b] = [nodeOn(chain, "a"), nodeOn(chain, "b")];
    const run = start([a, b], { limits: { maxUnlistedRounds: 3 } });
    const { clock, sink, feed, codes } = run;
    await until(clock, () => feed.status().phase === "live", "the first round");
    a.listedTo = 10;
    chain.push(...rowsOf(2, 2));
    a.add(...rowsOf(3, 3));
    await until(clock, () => sink.sold().includes(3), "the direct read");
    assert.deepEqual([feed.status().slot, feed.status().phase], [30, "behind"]);
    // From now on a round on this node says nothing about an announcement, so there is no other direct read.
    a.add(...rowsOf(4, 4));
    const phases = await follow(run, () => feed.status().phase === "live", "the next endpoint");
    assert.deepEqual([phases, codes()], [["a behind", "a waiting", "b live"], ["endpoint-behind"]]);
    assert.deepEqual([sink.sold(), sink.gaps()], [[1, 3, 2, 4], [{ reason: "listing-behind", range: { from: 10, to: 30 }, holes: [] }]]);
    await stopCleanly(feed, clock, a, b);
  });

  test("the phase follows the listing, not the end of its round", async () => {
    const node = nodeOn(chainOf([1, 10], [3, 30]));
    const { clock, sink, feed } = start([node]);
    await until(clock, () => feed.status().phase === "live", "the first round");
    const { read } = node;
    let release = (): void => {};
    let reading = false;
    node.read = async (signature) => {
      reading = true;
      await new Promise<void>((resolve) => void (release = resolve));
      return read(signature);
    };
    const finish = async () => {
      reading = false;
      release();
      await settle();
    };
    // The old listing shows a trade that turned up late. Reading that takes a while.
    node.chain.splice(1, 0, ...rowsOf(2, 2));
    node.listedTo = 20;
    await until(clock, () => reading, "the late trade");
    assert.deepEqual([feed.status().phase, sink.sold()], ["behind", [1, 3]]);
    await finish();
    assert.deepEqual([feed.status().phase, sink.sold()], ["behind", [1, 3, 2]]);
    // The node has caught up, but the feed has not.
    node.listedTo = Number.MAX_SAFE_INTEGER;
    node.chain.push(...rowsOf(4, 4));
    await until(clock, () => reading, "the new trade");
    assert.deepEqual([feed.status().phase, sink.sold()], ["backfilling", [1, 3, 2]]);
    await finish();
    assert.deepEqual([feed.status().phase, sink.sold(), sink.gaps()], ["live", [1, 3, 2, 4], []]);
    await stopCleanly(feed, clock, node);
  });

  test("a stop during the wait for a node that is behind leaves no timer and no failure", async () => {
    const node = nodeOn(rowsOf(1, 3));
    const checkpoint = await checkpointAfter(node.chain);
    node.listedTo = 10;
    for (const wait of [1, 2]) {
      const { clock, feed, codes } = start([node], { checkpoint });
      await until(clock, () => clock.waits.filter((ms) => ms !== 15_000).length === wait, "wait " + wait);
      assert.equal(feed.status().phase, "behind");
      await stopCleanly(feed, clock, node);
      assert.deepEqual(codes(), []);
    }
  });

  test("a stop in the last round on a node that is behind is no failure either", async () => {
    const node = nodeOn(chainOf([1, 10], [3, 30]));
    const sink = hostSink();
    let feed: LiveDevnetFeed | undefined;
    const run = start([node], {
      limits: { maxAttempts: 1 },
      commit: (batch) => {
        sink.commit(batch);
        if (batch.late) void feed!.stop();
      },
    });
    feed = run.feed;
    await until(run.clock, () => run.feed.status().phase === "live", "the first round");
    node.chain.splice(1, 0, ...rowsOf(2, 2));
    node.listedTo = 20;
    await until(run.clock, () => run.feed.status().phase === "stopped", "the stop");
    assert.deepEqual([sink.sold(), run.codes(), run.clock.active.size], [[1, 3, 2], [], 0]);
  });

  test("a group is told that an old listing proves nothing, and the phase agrees by then", async () => {
    const node = nodeOn(rowsOf(1, 3));
    const checkpoint = await checkpointAfter(node.chain);
    const heard: unknown[] = [];
    node.listedTo = 10;
    const { clock, feed } = start([node], {
      checkpoint,
      group: {
        enterRead: async () => () => {},
        startRound: (endpoint, slot) => (open) => void heard.push([endpoint, slot, open, feed.status().phase]),
      },
    });
    await until(clock, () => heard.length === 2, "two rounds behind");
    node.listedTo = Number.MAX_SAFE_INTEGER;
    await until(clock, () => feed.status().phase === "live", "the recovery");
    const old = ["node-a", 30, undefined, "behind"];
    assert.deepEqual(heard, [old, old, ["node-a", 30, null, "backfilling"]]);
    await stopCleanly(feed, clock, node);
  });

  test("a multi-market feed moves such a market to the next endpoint, and no trade is late", async () => {
    const chain = rowsOf(1, 3);
    const checkpoint = await checkpointAfter(chain);
    const [a, b] = [nodeOn(chain, "a"), nodeOn(chain, "b")];
    a.listedTo = 10;
    const clock = virtualTimers();
    const batches: MultiMarketBatch[] = [];
    const codes: string[] = [];
    const feed = startMultiMarketFeed({
      cluster: "devnet", indexers: { pumpfun: { decode } }, timers: clock.timers,
      endpoints: [a, b].map(({ endpoint }) => ({ ...endpoint, rpc: { ...endpoint.rpc, getSlot: async () => 1_000 } })),
      markets: [{ address: PROGRAM, source: "pumpfun", checkpoint }],
      commit: (batch) => void batches.push(batch), onFailure: ({ code, endpoint }) => void codes.push(endpoint + " " + code),
    });
    const market = () => feed.status().markets[0]!;
    await until(clock, () => market().feed.phase === "behind", "the old listing");
    chain.push(...rowsOf(4, 5));
    await until(clock, () => market().feed.phase === "live", "the next endpoint");
    assert.deepEqual([market().feed.endpoint, market().place, codes], ["b", "in-order", ["a endpoint-behind"]]);
    assert.deepEqual(batches.map(({ events, late, behind }) => [events.map((event) => event.signature), late, behind]), [[[sig(4), sig(5)], false, []]]);
    await feed.stop();
    assert.deepEqual([clock.active.size, a.isOpen(), b.isOpen()], [0, false, false]);
  });
});

describe("the feed refuses replies that contradict themselves", () => {
  const row = (n: number, slot = n * 10): LiveDevnetSignature => ({ signature: sig(n), slot, err: null });
  const pages: readonly (readonly [string, (limit: number, before?: string) => unknown])[] = [
    ["no list", () => ({ rows: [] })],
    ["more rows than it was asked for", (limit) => numbers(1, limit + 1).map((n) => row(500 - n))],
    ["rows that are not newest first", () => [row(3), row(4)]],
    ["one signature at two slots", () => [row(4), row(4, 30)]],
    ["a hole in the list", () => [row(4), , row(3)]],
    ["a signature that is not base58", () => [{ ...row(4), signature: "0".repeat(88) }]],
    ["a negative slot", () => [row(4, -1)]],
    ["a row without its result", () => [{ signature: sig(4), slot: 40 }]],
  ];
  for (const [what, page] of pages) {
    test("a listing with " + what, async () => {
      const node = nodeOn(rowsOf(1, 1));
      const { list } = node;
      node.list = page as typeof node.list;
      const { clock, sink, feed, failures } = start([node]);
      await until(clock, () => failures.length === 1, "the refusal");
      assert.deepEqual([failures[0]!.code, failures[0]!.endpoint, sink.batches], ["read-invalid", "node-a", []]);
      node.list = list;
      await until(clock, () => sink.sold().length === 1, "the recovery");
      await stopCleanly(feed, clock, node);
    });
  }

  test("a listing that ignores its page cursor cannot loop or hide a gap", async () => {
    const chain = rowsOf(1, 1);
    const checkpoint = memoryStore();
    const early = start([nodeOn(chain)], { checkpoint });
    await until(early.clock, () => early.feed.status().phase === "live", "the first run");
    await early.feed.stop();
    const node = nodeOn([...chain, ...rowsOf(2, 200)]);
    const { list } = node;
    node.list = (limit) => list(Math.min(limit, 25));
    const { clock, sink, feed, codes } = start([node], { checkpoint });
    await until(clock, () => codes().length === 1, "the refusal");
    assert.deepEqual([codes(), sink.batches], [["read-invalid"], []]);
    await stopCleanly(feed, clock, node);
  });

  for (const [what, change] of [
    ["another signature", { signature: sig(7) }],
    ["another slot", { slot: 11 }],
    ["a block time that is text", { blockTime: "soon" }],
    ["metadata without a result", { meta: { logMessages: [] } }],
  ] as const) {
    test("a transaction with " + what, async () => {
      const node = nodeOn(rowsOf(1, 1));
      const { read } = node;
      node.read = async (signature) => ({ ...(await read(signature))!, ...change }) as RpcTransaction;
      const { clock, sink, feed, failures } = start([node], { limits: { maxAttempts: 2 } });
      await until(clock, () => failures.length === 1, "the refusal");
      assert.deepEqual([failures[0]!.code, sink.batches], ["read-invalid", []]);
      node.read = read;
      await until(clock, () => sink.sold().length === 1, "the recovery");
      await stopCleanly(feed, clock, node);
    });
  }

  test("a subscription without a close function is refused", async () => {
    const node = nodeOn([]);
    const endpoint = { ...node.endpoint, subscriptions: { subscribeLogs: async () => ({}) as { close(): void } } };
    const { clock, feed, codes } = start([], { endpoints: [endpoint] });
    await until(clock, () => codes().length === 1, "the refusal");
    assert.deepEqual([codes(), feed.status().counts.sessions], [["subscribe-failed"], 0]);
    await stopCleanly(feed, clock);
  });
});

describe("stopping the feed", () => {
  const never = () => new Promise<never>(() => {});
  const phases: readonly (readonly [string, (node: Node) => void])[] = [
    ["the cluster check", (node) => void (node.endpoint = { ...node.endpoint, rpc: { ...node.endpoint.rpc, getGenesisHash: never } })],
    ["the subscription", (node) => void (node.subscribe = never)],
    ["a listing", (node) => void (node.endpoint = { ...node.endpoint, rpc: { ...node.endpoint.rpc, getSignaturesForAddress: never } })],
    ["the reads", (node) => void (node.read = never)],
    ["the wait before another read", (node) => void (node.read = async () => null)],
    ["the wait before a reconnect", (node) => void (node.subscribe = () => Promise.reject(new Error("refused")))],
    ["the live wait", () => {}],
  ];
  for (const [what, breakIt] of phases) {
    test("during " + what + " leaves no timer, no subscription and no failure", async () => {
      const node = nodeOn(rowsOf(1, 9));
      breakIt(node);
      const { clock, feed, codes } = start([node]);
      await settle();
      assert.ok(clock.active.size > 0, "the feed should be waiting for something");
      const before = codes().length;
      await stopCleanly(feed, clock, node);
      assert.equal(codes().length, before, "a stop is not a failure");
      assert.equal(await feed.stop(), await feed.done, "a second stop changes nothing");
    });
  }

  for (const how of ["the stop", "the time limit"] as const) {
    test("a subscription that is granted after " + how + " is closed at once", async () => {
      const node = nodeOn(rowsOf(1, 1));
      let grant = () => {};
      node.subscribe = () => new Promise<void>((resolve) => void (grant = resolve));
      const { clock, sink, feed, codes } = start([node]);
      await settle();
      if (how === "the stop") await stopCleanly(feed, clock);
      else await until(clock, () => codes().length === 1, "the time limit");
      grant();
      await settle();
      assert.deepEqual([node.closes, node.isOpen(), sink.batches], [1, false, []]);
      if (how === "the time limit") assert.deepEqual(codes(), ["subscribe-failed"]);
      await stopCleanly(feed, clock, node);
    });
  }

  test("a read that ignores its signal is cut off by the time limit", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const aborted: boolean[] = [];
    const { rpc } = node.endpoint;
    let hang = true;
    node.endpoint = {
      ...node.endpoint,
      rpc: {
        ...rpc,
        getSignaturesForAddress: (query, signal) => {
          signal.addEventListener("abort", () => void aborted.push(true));
          return hang ? never() : rpc.getSignaturesForAddress(query, signal);
        },
      },
    };
    const { clock, sink, feed, failures } = start([node], { limits: { requestTimeoutMs: 900 } });
    await until(clock, () => failures.length === 1, "the time limit");
    assert.deepEqual([failures[0]!.code, (failures[0]!.cause as Error).message, clock.now(), aborted], ["read-failed", "no answer within 900 ms", 900, [true]]);
    hang = false;
    await until(clock, () => sink.sold().length === 1, "the recovery");
    // An answered call is not aborted afterwards: a port may tie its connection to that signal.
    assert.equal(aborted.length, 1);
    await stopCleanly(feed, clock, node);
  });

  test("it waits for a running commit and its checkpoint", async () => {
    const node = nodeOn(rowsOf(1, 6));
    let finish = () => {};
    const committed: number[] = [];
    const { clock, store, feed } = start([node], {
      limits: { maxBatch: 2 },
      commit: async (batch) => {
        await new Promise<void>((resolve) => void (finish = resolve));
        committed.push(batch.events.length);
      },
    });
    await settle();
    let stopped = false;
    const done = feed.stop().then(() => void (stopped = true));
    assert.deepEqual([clock.active.size, node.isOpen()], [0, false]);
    await settle();
    assert.deepEqual([stopped, committed], [false, []]);
    finish();
    await done;
    await settle();
    // Only the running batch finished. The other four transactions wait for the next start.
    assert.deepEqual([committed, (await storedAt(store))!.slot, store.writes], [[2], 20, 1]);
  });

  test("no commit starts once the feed has stopped", async () => {
    const text = memoryStore();
    let finish = () => {};
    let reads = 0;
    const checkpoint: CheckpointStore = {
      read: async () => {
        reads += 1;
        if (reads === 2) await new Promise<void>((resolve) => void (finish = resolve));
        return text.read();
      },
      write: text.write,
    };
    const { clock, sink, feed, codes } = start([nodeOn(rowsOf(1, 2))], { checkpoint });
    await settle();
    assert.equal(reads, 2);
    const done = feed.stop();
    finish();
    assert.equal((await done).phase, "stopped");
    assert.deepEqual([sink.batches, text.writes, codes(), clock.active.size], [[], 0, [], 0]);
  });

  test("with the default timers it leaves none in the process", async () => {
    const timeouts = () => process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;
    const before = timeouts();
    const node = nodeOn(rowsOf(1, 3));
    const { sink, feed } = start([node], { timers: undefined });
    while (sink.sold().length < 3) await settle();
    await settle();
    assert.equal(timeouts(), before + 1, "the live wait uses one timer");
    assert.equal((await feed.stop()).phase, "stopped");
    assert.deepEqual([timeouts(), node.isOpen()], [before, false]);
  });

  test("an observer or a close that throws changes nothing", async () => {
    const node = nodeOn(rowsOf(1, 1));
    const { subscriptions } = node.endpoint;
    node.endpoint = {
      ...node.endpoint,
      subscriptions: {
        subscribeLogs: async (...given) => {
          const opened = await subscriptions.subscribeLogs(...given);
          return { close: async () => (await opened.close(), Promise.reject(new Error("already closed"))) };
        },
      },
    };
    const { clock, sink, feed } = start([node], {
      onFailure: () => {
        throw new Error("observer");
      },
    });
    await until(clock, () => feed.status().phase === "live", "the first round");
    node.drop();
    node.chain.push(...rowsOf(2, 2));
    await until(clock, () => sink.sold().length === 2, "the trade after the reconnect");
    assert.equal(feed.status().counts.failures, 1);
    await stopCleanly(feed, clock, node);
  });
});

describe("the options are checked before anything starts", () => {
  const node = nodeOn([]);
  const good: LiveDevnetFeedOptions = {
    cluster: "devnet", address: PROGRAM, endpoints: [node.endpoint], indexer: { source: "pumpfun", decode },
    checkpoint: memoryStore(), commit: () => {},
  };
  const { rpc, subscriptions } = node.endpoint;
  const bad: readonly (readonly [string, object, RegExp])[] = [
    ["mainnet", { cluster: "mainnet" }, /cluster must be devnet or localnet/u],
    ["no cluster", { cluster: undefined }, /cluster must be devnet or localnet/u],
    ["a localnet without a pin", { cluster: "localnet" }, /needs localGenesis/u],
    ["a localnet pinned to mainnet", { cluster: "localnet", localGenesis: MAINNET }, /public cluster/u],
    ["a localnet pinned to devnet", { cluster: "localnet", localGenesis: DEVNET }, /public cluster/u],
    ["a localnet pinned to testnet", { cluster: "localnet", localGenesis: TESTNET }, /public cluster/u],
    ["a pin on devnet", { localGenesis: LOCAL }, /only for localnet/u],
    ["an address that is not base58", { address: "0".repeat(43) }, /address/u],
    ["no endpoint", { endpoints: [] }, /nonempty/u],
    ["a URL as an endpoint id", { endpoints: [{ ...node.endpoint, id: "https://node.example" }] }, /not a URL/u],
    ["one id twice", { endpoints: [node.endpoint, node.endpoint] }, /repeats an id/u],
    ["an endpoint without a read", { endpoints: [{ id: "a", subscriptions, rpc: { ...rpc, getTransaction: undefined } }] }, /lacks a read/u],
    ["an endpoint without a subscription", { endpoints: [{ id: "a", rpc }] }, /lacks a read or subscribeLogs/u],
    ["no decoder", { indexer: { source: "pumpfun" } }, /decoder/u],
    ["no store", { checkpoint: {} }, /store/u],
    ["no commit", { commit: null }, /commit/u],
    ["an observer that is no function", { onFailure: 1 }, /onFailure/u],
    ["timers without clear", { timers: { set() {} } }, /timers/u],
    ["limits that are a list", { limits: [] }, /limits/u],
    ["a limit of zero", { limits: { maxWaiting: 0 } }, /maxWaiting must be an integer from 1/u],
    ["a fraction", { limits: { maxBatch: 1.5 } }, /maxBatch/u],
    ["no end to the retries", { limits: { maxFailures: Infinity } }, /maxFailures/u],
    ["a delay beyond a timer", { limits: { idleMs: 2 ** 31 } }, /idleMs/u],
    ["a page above the limit of the RPC method", { limits: { pageSize: 1_001 } }, /pageSize/u],
    ["a backoff that shrinks", { limits: { backoffBaseMs: 2, backoffMaxMs: 1 } }, /backoffMaxMs/u],
    ["a first page above the page size", { limits: { pageSize: 50 } }, /initialTransactions/u],
  ];
  for (const [what, change, message] of bad) {
    test("refuses " + what, () => {
      assert.throws(() => startLiveDevnetFeed({ ...good, ...change } as LiveDevnetFeedOptions), (error: Error) => {
        assert.ok(error instanceof TypeError || error instanceof RangeError);
        assert.match(error.message, message);
        return true;
      });
      assert.deepEqual(node.calls, []);
    });
  }
});

describe("the parts in indexer.ts", () => {
  test("a decoder that throws still throws without the hook", () => {
    const broken = () => {
      throw new Error("bad layout");
    };
    const transactions = chainOf([1, 10]).map(transactionOf);
    assert.throws(() => indexTransactions(transactions, { source: "pumpfun", decode: broken }), /bad layout/u);
    const { events, stats } = indexTransactions(transactions, { source: "pumpfun", decode: broken, onDecodeFailure: () => {} });
    assert.deepEqual([events, stats.unclassified, stats.unclassifiedReasons], [[], 1, { "decode-failed": 1 }]);
  });

  test("the signature window forgets the oldest and says from where on it is sure", () => {
    const window = createSignatureWindow({ maxWaiting: 2, maxSettled: 2 });
    assert.deepEqual([window.announce("a", 1), window.announce("a", 1), window.announce("b", 2), window.announce("c", 3)], ["waiting", "repeated", "waiting", "dropped"]);
    assert.deepEqual(window.unlisted([{ signature: "a" }]), [{ signature: "b", slot: 2, misses: 1 }]);
    assert.deepEqual(window.unlisted([]).map((entry) => entry.misses), [1, 2]);
    // From slot 1 to below slot 2, then to below slot 3, then without the one that a listing shows.
    const unreported = (from: number, below: number, listed: string[] = []) => window.unreported(listed.map((signature) => ({ signature })), from, below).map((entry) => entry.signature);
    assert.deepEqual([unreported(1, 2), unreported(1, 3), unreported(2, 3), unreported(1, 3, ["a"])], [["a"], ["a", "b"], ["b"], ["b"]]);
    window.report("a");
    window.report("never announced");
    assert.deepEqual([unreported(1, 3), window.isReported("a"), window.isReported("b"), window.isReported("never announced"), window.waiting()], [["b"], true, false, false, 2]);
    assert.deepEqual([window.strike("a"), window.strike("a"), window.settle("a", 1), window.strike("a")], [1, 2, true, 1]);
    window.dismiss("b");
    assert.deepEqual([window.waiting(), window.settle("b", 2), window.floorSlot(), window.announce("a", 1)], [0, false, 0, "repeated"]);
    assert.equal(window.settle("c", 3), false);
    assert.deepEqual([window.floorSlot(), window.isSettled("a"), window.isSettled("b"), window.isSettled("c")], [2, false, true, true]);
  });
});

/**
 * Many random histories with faults that a healthy node recovers from. The oracle is the chain itself:
 * every successful transaction, once. It shares no code with the feed.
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

  test("over eighty seeds with drops, lags, failed reads, failed writes, restarts and overflows", async () => {
    const totals = { failures: 0, sessions: 0, live: 0, backfilled: 0, repeated: 0, restarts: 0 };
    for (let seed = 1; seed <= 80; seed += 1) {
      const next = random(seed);
      const chance = (p: number) => next() < p;
      const chain = chainOf([1, 100]);
      const nodes = [nodeOn(chain, "a"), nodeOn(chain, "b")];
      let faults = true;
      for (const node of nodes) {
        const { read, list } = node;
        node.read = async (signature) => {
          if (faults && chance(0.05)) throw new Error("read");
          return faults && chance(0.1) ? null : read(signature);
        };
        node.list = (limit, before) => {
          if (faults && chance(0.05)) throw new Error("list");
          return list(limit, before);
        };
        node.subscribe = async () => {
          if (faults && chance(0.2)) throw new Error("subscribe");
        };
      }
      const checkpoint = memoryStore();
      const { write } = checkpoint;
      checkpoint.write = (text) => {
        if (faults && chance(0.1)) throw new Error("write");
        write(text);
      };
      const sink = hostSink();
      const limits = { maxAttempts: 8, maxFailures: 200, maxBatch: 1 + Math.floor(next() * 5), maxWaiting: 3, initialTransactions: 5, pageSize: 5, maxPages: 200, maxUnlistedRounds: 200 };
      const begin = () => start(nodes, {
        checkpoint, limits,
        commit: (batch) => {
          if (faults && chance(0.1)) throw new Error("commit");
          sink.commit(batch);
        },
      });
      /** Whether the stored checkpoint covers the newest trade that was delivered. */
      const isCovered = (): boolean => {
        const newest = sink.batches.filter((batch) => !batch.late).flatMap((batch) => batch.events).at(-1);
        const { slot, slotSignatures } = JSON.parse(checkpoint.text!) as { slot: number; slotSignatures: string[] };
        return newest === undefined || slot > newest.slot || (slot === newest.slot && slotSignatures.includes(newest.signature!));
      };
      let run = begin();
      const tally = (): void => {
        const { counts } = run.feed.status();
        for (const name of ["failures", "sessions", "live", "backfilled", "repeated"] as const) totals[name] += counts[name];
      };
      // Without a checkpoint a restart is a new start, so the first one has to exist.
      await until(run.clock, () => checkpoint.writes > 0, "a checkpoint for seed " + seed);

      let slot = 100;
      let n = 1;
      for (let step = 0; step < 40; step += 1) {
        slot += chance(0.4) ? 0 : 1 + Math.floor(next() * 3);
        n += 1;
        const row: ChainRow = { n, slot, err: chance(0.2) ? { InstructionError: [0, "Custom"] } : null };
        chain.push(row);
        for (const node of nodes) {
          // A listing can lag behind. It shows whole slots.
          node.listedTo = chance(0.3) ? slot - 2 : Number.MAX_SAFE_INTEGER;
          if (chance(0.7)) node.announce(row);
          if (chance(0.2)) node.announce(row, chain[Math.floor(next() * chain.length)]!);
          if (chance(0.05)) node.drop();
        }
        if (chance(0.5)) await pass(run.clock, 1 + Math.floor(next() * 3_000));
        if (chance(0.05)) {
          tally();
          totals.restarts += 1;
          // A stop between a commit and its failed checkpoint write repeats that batch: the contract asks for
          // an idempotent sink there. So the writes succeed first, and every repeat is the feed's own mistake.
          faults = false;
          for (const node of nodes) node.listedTo = Number.MAX_SAFE_INTEGER;
          await until(run.clock, isCovered, "the checkpoint of seed " + seed);
          await stopCleanly(run.feed, run.clock, ...nodes);
          run = begin();
          faults = true;
        }
      }
      faults = false;
      for (const node of nodes) node.listedTo = Number.MAX_SAFE_INTEGER;
      const expected = chain.filter((row) => row.err === null).map((row) => row.n);
      await until(run.clock, () => new Set(sink.sold()).size === expected.length && run.feed.status().waiting === 0, "all trades of seed " + seed);
      await pass(run.clock, 60_000);
      assert.deepEqual([...new Set(sink.sold())].sort((a, b) => a - b), expected, "seed " + seed + " lost or invented a trade");
      assert.deepEqual(sink.gaps(), [], "seed " + seed + " reported a gap that is none");
      const slots = sink.batches.filter((batch) => !batch.late).flatMap((batch) => batch.events.map((event) => event.slot));
      assert.deepEqual(slots, [...slots].sort((a, b) => a - b), "seed " + seed + " left the slot order");
      assert.equal(sink.sold().length, expected.length, "seed " + seed + " delivered a trade twice");
      tally();
      await stopCleanly(run.feed, run.clock, ...nodes);
    }
    // The histories were worth something only if the faults happened.
    assert.ok(totals.failures > 200 && totals.restarts > 50 && totals.live > 200 && totals.backfilled > 200 && totals.repeated > 100, JSON.stringify(totals));
  });

  test("over fifty seeds with a listing that lacks announced trades, each one is delivered or reported", async () => {
    const totals = { hidden: 0, reported: 0, late: 0, restarts: 0 };
    for (let seed = 1; seed <= 50; seed += 1) {
      const next = random(seed);
      const chance = (p: number) => next() < p;
      const all = chainOf([1, 100]);
      const node = nodeOn([...all]);
      /** Announced, and missing from the listing for now. Some stay away until the feed reads them directly. */
      let hidden = new Set<number>();
      const everHidden = new Set<number>();
      const reveal = (which: (n: number) => boolean) => {
        hidden = new Set([...hidden].filter((n) => !which(n)));
        node.chain = all.filter((row) => !hidden.has(row.n));
      };
      node.read = async (signature) => transactionOf(all.find((row) => sig(row.n) === signature)!);
      const checkpoint = memoryStore();
      const sink = hostSink();
      const limits = { maxBatch: 1 + Math.floor(next() * 4), maxUnlistedRounds: 3 + Math.floor(next() * 20) };
      const begin = async () => {
        const run = start([node], { checkpoint, limits, commit: sink.commit });
        await until(run.clock, () => run.feed.status().phase === "live", "a live feed for seed " + seed);
        return run;
      };
      const finish = async () => {
        totals.late += run.feed.status().counts.late;
        await stopCleanly(run.feed, run.clock, node);
        // The listing is complete again, so a restart finds all that lies after the checkpoint.
        reveal(() => true);
      };
      let run = await begin();
      let slot = 100;
      for (let n = 2; n <= 40; n += 1) {
        slot += Math.floor(next() * 3);
        const row: ChainRow = { n, slot, err: null };
        all.push(row);
        if (chance(0.25)) {
          hidden.add(n);
          everHidden.add(n);
        }
        reveal(() => chance(0.1));
        node.announce(row);
        if (chance(0.5)) await pass(run.clock, Math.floor(next() * 3_000));
        if (chance(0.08)) {
          totals.restarts += 1;
          await finish();
          run = await begin();
        }
      }
      await finish();
      run = await begin();
      await finish();
      const holes = sink.gaps().flatMap((gap) => gap.holes);
      const known = new Set([...sink.sold().map(sig), ...holes.map((entry) => entry.signature)]);
      assert.deepEqual(all.filter((row) => !known.has(sig(row.n))), [], "seed " + seed + " lost a trade without a report");
      assert.equal(new Set(sink.sold()).size, sink.sold().length, "seed " + seed + " delivered a trade twice");
      assert.equal(new Set(holes.map((entry) => entry.signature)).size, holes.length, "seed " + seed + " reported a trade twice");
      const claims = new Map(all.filter((row) => everHidden.has(row.n)).map((row) => [sig(row.n), row.slot]));
      assert.ok(holes.every((entry) => claims.get(entry.signature) === entry.slot), "seed " + seed + " reported a trade that was listed");
      totals.hidden += everHidden.size;
      totals.reported += holes.length;
    }
    assert.ok(totals.hidden > 200 && totals.reported > 100 && totals.late > 50 && totals.restarts > 50, JSON.stringify(totals));
  });

  test("over sixty seeds with nodes that fall behind, a live feed has just seen its checkpoint", async () => {
    const totals = { live: 0, behind: 0, failovers: 0, recoveries: 0, restarts: 0 };
    for (let seed = 1; seed <= 60; seed += 1) {
      const next = random(seed);
      const chance = (p: number) => next() < p;
      const chain = chainOf([1, 100]);
      const nodes = [nodeOn(chain, "a"), nodeOn(chain, "b")];
      const empty = new Set<Node>();
      /** All rows of the last listing of each endpoint, over all its pages. */
      const shown = new Map<string, LiveDevnetSignature[]>();
      for (const node of nodes) {
        const { list, endpoint: { id } } = node;
        node.list = (limit, before) => {
          const rows = empty.has(node) ? [] : list(limit, before);
          shown.set(id, before === undefined ? rows : [...shown.get(id)!, ...rows]);
          return rows;
        };
      }
      const checkpoint = memoryStore();
      const { write } = checkpoint;
      const position = () => JSON.parse(checkpoint.text!) as { slot: number; signature: string };
      checkpoint.write = (text) => {
        const before = checkpoint.text === null ? 0 : position().slot;
        write(text);
        assert.ok(position().slot >= before, "seed " + seed + " moved the checkpoint back");
      };
      const sink = hostSink();
      // So many rounds take 200 seconds. No listing here is that late, so no direct read happens.
      const limits = { maxAttempts: 4, maxBatch: 1 + Math.floor(next() * 5), initialTransactions: 5, pageSize: 5, maxPages: 200, maxUnlistedRounds: 800, maxFailures: 3 };
      const begin = () => start(nodes, { checkpoint, limits, commit: sink.commit });
      let run = begin();
      let last = "";
      /** The oracle reads the listing and the stored checkpoint itself. */
      const check = (): void => {
        const { phase, endpoint } = run.feed.status();
        if (phase === "live" || phase === "behind") {
          const { slot, signature } = position();
          const isCurrent = shown.get(endpoint!)!.some((row) => row.signature === signature || row.slot > slot);
          assert.equal(phase, isCurrent ? "live" : "behind", "seed " + seed + " at " + run.clock.now());
          totals[phase] += 1;
          if (last === "behind" && phase === "live") totals.recoveries += 1;
        }
        last = phase;
      };
      const step = async (ms: number) => {
        const end = run.clock.now() + ms;
        for (await settle(); check(), [...run.clock.active.values()].some((timer) => timer.at <= end); await settle()) run.clock.fire();
      };
      const tally = () => void (totals.failovers += run.codes().filter((code) => code === "endpoint-behind").length);
      await until(run.clock, () => checkpoint.writes > 0, "a checkpoint for seed " + seed);

      let slot = 100;
      for (let n = 2; n <= 40; n += 1) {
        slot += chance(0.4) ? 0 : 1 + Math.floor(next() * 3);
        const row: ChainRow = { n, slot, err: null };
        chain.push(row);
        for (const node of nodes) {
          if (chance(0.3)) {
            empty.delete(node);
            node.listedTo = chance(0.5) ? Number.MAX_SAFE_INTEGER : slot - Math.floor(next() * 20);
            if (chance(0.2)) empty.add(node);
          }
          if (chance(0.6)) node.announce(row);
          if (chance(0.05)) node.drop();
        }
        await step(1 + Math.floor(next() * 9_000));
        if (chance(0.05)) {
          tally();
          totals.restarts += 1;
          await stopCleanly(run.feed, run.clock, ...nodes);
          run = begin();
        }
      }
      empty.clear();
      for (const node of nodes) node.listedTo = Number.MAX_SAFE_INTEGER;
      await step(120_000);
      assert.equal(run.feed.status().phase, "live", "seed " + seed + " did not come back");
      assert.deepEqual([[...sink.sold()].sort((a, b) => a - b), sink.gaps()], [numbers(1, 40), []], "seed " + seed + " lost or repeated a trade");
      const slots = sink.batches.filter((batch) => !batch.late).flatMap((batch) => batch.events.map((event) => event.slot));
      assert.deepEqual(slots, [...slots].sort((a, b) => a - b), "seed " + seed + " left the slot order");
      tally();
      await stopCleanly(run.feed, run.clock, ...nodes);
    }
    assert.ok(totals.live > 500 && totals.behind > 500 && totals.failovers > 60 && totals.recoveries > 60 && totals.restarts > 50, JSON.stringify(totals));
  });
});
