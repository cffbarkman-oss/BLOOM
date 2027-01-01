/**
 * The live clock: which seconds it claims, when it claims nothing, and that no claimed second gets another trade.
 *
 * Synthetic only. The first part gives the clock a made-up feed status. The second one runs the real
 * multi-market feed. Its chain is fake, and its timers are virtual. No network, no keys, no chain data, and nothing sleeps.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { SlotRange } from "@bark/stream";
import {
  createLiveClock,
  startMultiMarketFeed,
  type DecodedTrade,
  type LiveClock,
  type LiveClockClaim,
  type LiveClockOptions,
  type LiveDevnetNotification,
  type MultiMarket,
  type MultiMarketBatch,
  type MultiMarketFailure,
  type MultiMarketFeedOptions,
  type MultiMarketStatus,
  type RpcTransaction,
} from "../src/index.js";

/** Made-up 32 byte addresses, one per market. */
const [A, B, C] = ["A", "B", "C"].map((letter) => letter.repeat(43)) as [string, string, string];
/** Unix seconds. Every block time below lies before this. */
const NOW = 1_800_000_000;
const T0 = 1_700_000_000;

/** Lets every promise settle that needs no timer. */
const settle = () => new Promise<void>((resolve) => void setImmediate(resolve));
const never = () => new Promise<never>(() => {});

/** Virtual timers. `fire` runs the next one that is due and moves the time to it. */
function virtualTimers() {
  const active = new Map<number, { readonly at: number; readonly run: () => void }>();
  let id = 0;
  let now = 0;
  const clock = {
    active,
    now: () => now,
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
    /** Fires timers one by one until the condition holds. */
    async until(condition: () => boolean, what: string): Promise<void> {
      for (let i = 0; i < 20_000; i += 1) {
        await settle();
        if (condition()) return;
        if (!clock.fire()) break;
      }
      assert.fail("never happened: " + what);
    },
    /** Lets `ms` go by and fires every timer that is due on the way. */
    async pass(ms: number): Promise<void> {
      const end = now + ms;
      for (await settle(); [...active.values()].some((timer) => timer.at <= end); await settle()) clock.fire();
      now = Math.max(now, end);
    },
  };
  return clock;
}

describe("a claim follows from the confirmed slots and their block times", () => {
  type Reply = number | null | (() => unknown);

  /** A clock on a made-up status. Slot 100 is at second 1000 and slot 200 at second 1080, both counted from T0. */
  function clockOn(given: Partial<LiveClockOptions> = {}) {
    const confirmed: Record<string, SlotRange | null> = { [A]: { from: 100, to: 200 } };
    const endpoint: Record<string, string> = {};
    const times: Record<number, Reply> = { 100: T0 + 1_000, 200: T0 + 1_080 };
    const asked: number[] = [];
    const failures: MultiMarketFailure[] = [];
    const virtual = virtualTimers();
    const status = () => ({
      markets: Object.entries(confirmed).map(([address, slots]) => ({ address, confirmed: slots, feed: { endpoint: endpoint[address] ?? "node-a" } })),
    }) as unknown as MultiMarketStatus;
    const getBlockTime = async (slot: number): Promise<number | null> => {
      asked.push(slot);
      const reply = times[slot];
      return (typeof reply === "function" ? reply() : reply) as number | null;
    };
    const clock = createLiveClock({
      feed: { status }, markets: [A], endpoints: [{ id: "node-a", rpc: { getBlockTime } }],
      onFailure: (failure) => void failures.push(failure), timers: virtual.timers, nowSeconds: () => NOW, ...given,
    });
    /** The claim in seconds from T0, or null. */
    const claim = async (): Promise<readonly [number, number] | null> => {
      const answer = await clock.read();
      return answer === null ? null : [answer.fromSeconds - T0, answer.throughSeconds - T0];
    };
    return { clock, claim, confirmed, endpoint, times, asked, failures, virtual };
  }

  test("the slot's own second is never claimed, because the next slot can share it", async () => {
    const { claim, confirmed, times } = clockOn();
    assert.deepEqual(await claim(), [1_001, 1_079]);
    // Slots 201 and 202 are in the same second as slot 200, and a trade in one of them would still come.
    times[202] = T0 + 1_080;
    confirmed[A] = { from: 100, to: 202 };
    assert.deepEqual(await claim(), [1_001, 1_079]);
    times[203] = T0 + 1_081;
    confirmed[A] = { from: 100, to: 203 };
    assert.deepEqual(await claim(), [1_001, 1_080]);
  });

  test("the second of the first confirmed slot is not claimed: a trade below it can be missing", async () => {
    const { claim, times } = clockOn();
    times[100] = T0 + 1_078;
    assert.deepEqual(await claim(), [1_079, 1_079]);
    const short = clockOn();
    short.times[100] = T0 + 1_079;
    assert.equal(await short.claim(), null, "no whole second lies between the two");
  });

  test("a first slot without a block time only makes the first claim later", async () => {
    for (const reply of [null, () => Promise.reject(new Error("slot was skipped"))]) {
      const { claim, confirmed, times, asked } = clockOn();
      times[100] = reply;
      assert.equal(await claim(), null);
      confirmed[A] = { from: 100, to: 210 };
      times[210] = T0 + 1_084;
      assert.deepEqual(await claim(), [1_081, 1_083]);
      assert.deepEqual(asked, [100, 200, 210]);
    }
  });

  describe("skipped slot, failed read or non-integer time gives null", () => {
    const replies: readonly (readonly [what: string, reply: Reply, isFailure: boolean])[] = [
      ["a skipped slot", null, false],
      ["a refused read", () => Promise.reject(new Error("rate limit")), true],
      ["a port that throws", () => { throw new Error("closed"); }, true],
      ["no answer in time", never, true],
      ["an empty reply", () => undefined, true],
      ["half a second", T0 + 1_100.5, true],
      ["a number that is none", Number.NaN, true],
      ["an endless number", Number.POSITIVE_INFINITY, true],
      ["a text", () => String(T0 + 1_100), true],
      ["a bigint", () => BigInt(T0 + 1_100), true],
      ["a time below zero", -1, true],
      ["a time that is over a minute ahead", NOW + 61, true],
      ["a time in milliseconds", (T0 + 1_100) * 1_000, true],
    ];
    for (const [what, reply, isFailure] of replies) {
      test(what, async () => {
        const { claim, confirmed, times, failures, virtual } = clockOn();
        assert.deepEqual(await claim(), [1_001, 1_079]);
        confirmed[A] = { from: 100, to: 210 };
        times[210] = reply;
        const answer = claim();
        await settle();
        if (reply === never) assert.equal(virtual.fire(), true, "nothing limits the wait");
        assert.equal(await answer, null);
        assert.equal(virtual.active.size, 0);
        assert.deepEqual(failures.map(({ market, code, endpoint }) => [market, code, endpoint]), isFailure ? [[null, "read-failed", "node-a"]] : []);
        // The bad reply was not kept, and it has not moved the clock.
        times[210] = T0 + 1_090;
        assert.deepEqual(await claim(), [1_001, 1_089]);
      });
    }

    test("a time up to a minute ahead of the wall clock is still good", async () => {
      const { claim, times } = clockOn();
      times[200] = NOW + 60;
      assert.deepEqual(await claim(), [1_001, NOW + 59 - T0]);
    });

    test("without a usable wall clock nothing is claimed", async () => {
      const { claim, failures } = clockOn({ nowSeconds: () => Number.NaN });
      assert.deepEqual([await claim(), failures.length], [null, 2]);
    });
  });

  test("a lower slot time does not move the clock back", async () => {
    const { claim, confirmed, times } = clockOn();
    const seen: unknown[] = [];
    for (const [to, seconds] of [[200, 1_080], [210, 1_050], [220, 1_079], [230, 1_080], [240, 1_090]] as const) {
      confirmed[A] = { from: 100, to };
      times[to] = T0 + seconds;
      seen.push(await claim());
    }
    assert.deepEqual(seen, [[1_001, 1_079], null, null, [1_001, 1_079], [1_001, 1_089]]);
  });

  test("a market that starts again further back gives null until it has caught up", async () => {
    const { claim, confirmed, times } = clockOn();
    assert.deepEqual(await claim(), [1_001, 1_079]);
    Object.assign(times, { 150: T0 + 1_040, 151: T0 + 1_041, 180: T0 + 1_060, 230: T0 + 1_100 });
    confirmed[A] = null;
    assert.equal(await claim(), null);
    confirmed[A] = { from: 151, to: 180 };
    assert.equal(await claim(), null, "the last claim is higher");
    confirmed[A] = { from: 151, to: 230 };
    assert.deepEqual(await claim(), [1_042, 1_099]);
  });

  test("after a gap the claim starts above it, so the seconds of the gap are never claimed", async () => {
    const { claim, confirmed, times } = clockOn();
    assert.deepEqual(await claim(), [1_001, 1_079]);
    // Slots 205 to 220 are lost. They ran from second 1082 to 1088, and slot 221 is in that last one too.
    Object.assign(times, { 221: T0 + 1_088, 230: T0 + 1_092 });
    confirmed[A] = { from: 221, to: 230 };
    assert.deepEqual(await claim(), [1_089, 1_091]);
  });

  test("a clock for several markets claims only what is proven for each of them", async () => {
    const { claim, confirmed, times, asked } = clockOn({ markets: [A, B, C] });
    Object.assign(confirmed, { [B]: { from: 120, to: 190 }, [C]: { from: 90, to: 300 } });
    Object.assign(times, { 120: T0 + 1_016, 190: T0 + 1_072 });
    assert.deepEqual(await claim(), [1_017, 1_071]);
    assert.deepEqual(asked, [120, 190], "one question for each end");
    confirmed[B] = null;
    assert.equal(await claim(), null);
    confirmed[B] = { from: 250, to: 260 };
    assert.equal(await claim(), null, "no slot is confirmed for all of them");
    delete confirmed[B];
    assert.equal(await claim(), null, "this market is not in the feed");
    assert.deepEqual(asked, [120, 190], "without proof nothing is asked");
  });

  for (const [what, change] of [
    ["is confirmed no longer", (confirmed) => void (confirmed[A] = null)],
    ["has left the feed", (confirmed) => void delete confirmed[A]],
    ["has a gap in these slots", (confirmed) => void (confirmed[A] = { from: 151, to: 300 })],
    ["is confirmed less far", (confirmed) => void (confirmed[A] = { from: 100, to: 199 })],
  ] as readonly (readonly [string, (confirmed: Record<string, SlotRange | null>) => void])[]) {
    test("a market that " + what + " once the time has come gives null", async () => {
      const { claim, confirmed, times } = clockOn();
      let answer = (_: number): void => {};
      times[200] = () => new Promise<number>((resolve) => void (answer = resolve));
      const reading = claim();
      await settle();
      change(confirmed);
      answer(T0 + 1_080);
      assert.equal(await reading, null);
    });
  }

  test("calls that overlap share one answer, so a slow node never has more than two reads open", async () => {
    const { clock, confirmed, times, asked } = clockOn();
    let answer = (_: number): void => {};
    times[200] = () => new Promise<number>((resolve) => void (answer = resolve));
    const readings = [clock.read()];
    for (let to = 210; to < 300; to += 10) {
      await settle();
      confirmed[A] = { from: 100, to };
      times[to] = T0 + to * 10;
      readings.push(clock.read());
    }
    assert.deepEqual(asked, [100, 200]);
    answer(T0 + 1_080);
    for (const claim of await Promise.all(readings)) assert.deepEqual(claim, { fromSeconds: T0 + 1_001, throughSeconds: T0 + 1_079 });
    // The next call goes by the newest status.
    assert.deepEqual([await clock.read(), asked], [{ fromSeconds: T0 + 1_001, throughSeconds: T0 + 2_899 }, [100, 200, 290]]);
  });

  test("an unchanged status costs no read, a new slot costs one", async () => {
    const { claim, confirmed, times, asked } = clockOn();
    for (let i = 0; i < 5; i += 1) assert.deepEqual(await claim(), [1_001, 1_079]);
    assert.deepEqual(asked, [100, 200]);
    times[210] = T0 + 1_084;
    confirmed[A] = { from: 100, to: 210 };
    assert.deepEqual([await claim(), asked], [[1_001, 1_083], [100, 200, 210]]);
  });

  test("the time comes from the endpoint that the feed uses for the market", async () => {
    const asked: string[] = [];
    const node = (id: string) => ({ id, rpc: { getBlockTime: async (slot: number) => (asked.push(id), T0 + slot) } });
    const { claim, endpoint, confirmed, failures } = clockOn({ endpoints: [node("node-a"), node("node-b")] });
    endpoint[A] = "node-b";
    assert.deepEqual([await claim(), asked], [[101, 199], ["node-b", "node-b"]]);
    // The clock was not told of this one, so nobody has verified it.
    endpoint[A] = "node-c";
    confirmed[A] = { from: 100, to: 210 };
    assert.deepEqual([await claim(), asked.length, failures.map((failure) => failure.endpoint)], [null, 2, ["node-c"]]);
  });

  test("an abort ends the reads at once, with no timer left", async () => {
    const stop = new AbortController();
    const { claim, confirmed, times, asked, failures, virtual } = clockOn({ signal: stop.signal });
    assert.deepEqual(await claim(), [1_001, 1_079]);
    confirmed[A] = { from: 100, to: 210 };
    times[210] = never;
    const reading = claim();
    await settle();
    assert.equal(virtual.active.size, 1);
    stop.abort();
    assert.deepEqual([await reading, virtual.active.size, failures], [null, 0, []]);
    // Not even what it knows is told after that.
    confirmed[A] = { from: 100, to: 200 };
    assert.deepEqual([await claim(), asked], [null, [100, 200, 210]]);
  });

  test("the ports are read once, so a later change of the options brings in no other node", async () => {
    let reads = 0;
    const rpc = { offset: T0, get getBlockTime() {
      reads += 1;
      return async function (this: { readonly offset: number }, slot: number) { return this.offset + slot; };
    } };
    const endpoints = [{ id: "node-a", rpc }];
    const markets = [A];
    const { claim, confirmed } = clockOn({ endpoints, markets });
    endpoints[0] = { id: "node-a", rpc: { offset: 0, getBlockTime: async () => T0 + 9_999 } as unknown as typeof rpc };
    markets[0] = B;
    assert.deepEqual(await claim(), [101, 199]);
    confirmed[A] = { from: 100, to: 210 };
    assert.deepEqual([await claim(), reads], [[101, 209], 1]);
  });

  test("an observer that throws or rejects does no harm", async () => {
    for (const onFailure of [() => { throw new Error("log full"); }, () => Promise.reject(new Error("log full")) as unknown as void]) {
      const { claim, times } = clockOn({ onFailure });
      times[200] = 1.5;
      assert.equal(await claim(), null);
      times[200] = T0 + 1_080;
      assert.deepEqual(await claim(), [1_001, 1_079]);
    }
  });

  test("bad options are refused at once, and a claim is frozen", async () => {
    const good = { feed: { status: () => ({ markets: [] }) as unknown as MultiMarketStatus }, markets: [A], endpoints: [] };
    const refused: readonly (readonly [object, RegExp])[] = [
      [{ feed: undefined }, /feed must have a status/u], [{ feed: {} }, /feed must have a status/u],
      [{ markets: [] }, /at least one address/u], [{ markets: A }, /at least one address/u],
      [{ endpoints: undefined }, /endpoints must be a list/u], [{ endpoints: [{ id: "a", rpc: {} }] }, /every endpoint needs getBlockTime/u],
      [{ endpoints: [{ id: "a" }] }, /every endpoint needs getBlockTime/u],
      ...[0, 1.5, 2 ** 31, Number.NaN, "5"].map((requestTimeoutMs) => [{ requestTimeoutMs }, /requestTimeoutMs must be/u] as const),
    ];
    for (const [change, why] of refused) assert.throws(() => createLiveClock({ ...good, ...change } as LiveClockOptions), why);
    assert.equal(await createLiveClock(good).read(), null);
    assert.ok(Object.isFrozen(await clockOn().clock.read()));
  });
});

/** Transaction `n` in `slot`, with a single trade in each of its markets. */
interface Row {
  readonly n: number;
  readonly slot: number;
  readonly at: readonly string[];
}

/** A made-up signature for a number: 88 base58 characters. */
function sig(n: number): string {
  const digits = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let text = "";
  for (let rest = n; rest > 0; rest = Math.floor(rest / 58)) text = digits[rest % 58]! + text;
  return "2".repeat(80) + text.padStart(8, "1");
}

function decode(tx: RpcTransaction): DecodedTrade[] {
  return (tx.meta?.logMessages ?? []).map((line) => {
    const [n, mint] = line.split(" ") as [string, string];
    return { mint, price: 2, baseSize: BigInt(n), quoteSize: 2n * BigInt(n) };
  });
}

/** One node on a fake chain. Tests replace its reads to make it misbehave. */
function fakeNode(chain: Row[], secondOf: (slot: number) => number) {
  const open: { readonly address: string; readonly onLogs: (n: LiveDevnetNotification) => void; readonly onClose: () => void }[] = [];
  const node = {
    chain, tip: 1_000,
    /** How many slots the listings are behind the newest slot. */
    lag: (): number => 0,
    list: async (address: string): Promise<readonly Row[]> => chain.filter((row) => row.at.includes(address) && row.slot <= node.tip - node.lag()).reverse(),
    read: async (row: Row): Promise<Row | null> => row,
    blockTime: async (slot: number): Promise<number | null> => secondOf(slot),
    announce(...rows: readonly Row[]) {
      for (const { n, slot, at } of rows) for (const sub of [...open]) if (at.includes(sub.address)) sub.onLogs({ signature: sig(n), slot });
    },
    /** A new finalized transaction. */
    add(row: Row) {
      chain.push(row);
      node.tip = Math.max(node.tip, row.slot);
      node.announce(row);
    },
    drop() {
      for (const sub of open.splice(0)) sub.onClose();
    },
  };
  const endpoint = {
    id: "node-a",
    rpc: {
      getGenesisHash: async () => "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
      getSlot: async () => node.tip,
      async getSignaturesForAddress({ address, limit, before }: { readonly address: string; readonly limit: number; readonly before?: string }) {
        const rows = await node.list(address);
        const from = before === undefined ? 0 : rows.findIndex((row) => sig(row.n) === before) + 1;
        return rows.slice(from, from + limit).map(({ n, slot }) => ({ signature: sig(n), slot, err: null }));
      },
      async getTransaction(signature: string): Promise<RpcTransaction | null> {
        const row = chain.find(({ n }) => sig(n) === signature);
        const found = row === undefined ? null : await node.read(row);
        return found === null ? null : {
          signature, slot: found.slot, blockTime: secondOf(found.slot), transaction: { message: { accountKeys: [...found.at] } },
          meta: { err: null, logMessages: found.at.map((market) => found.n + " " + market) },
        };
      },
      getBlockTime: (slot: number) => node.blockTime(slot),
    },
    subscriptions: {
      async subscribeLogs({ address }: { readonly address: string }, handlers: { readonly onLogs: (n: LiveDevnetNotification) => void; readonly onClose: () => void }) {
        const sub = { address, ...handlers };
        open.push(sub);
        return { close: () => void (open.includes(sub) && open.splice(open.indexOf(sub), 1)) };
      },
    },
  };
  return { ...{ endpoint }, node };
}

/** The real feed on a fake node, with what the host has committed. */
function startFeed(
  { node, endpoint }: ReturnType<typeof fakeNode>, markets: readonly string[],
  { onEvent = () => {}, ...given }: Partial<Omit<MultiMarketFeedOptions, "markets">> & { readonly onEvent?: (market: string, seconds: number, wasReported: boolean) => void } = {},
) {
  const virtual = virtualTimers();
  /** Every committed trade as "number market", and every transaction that a gap has named. */
  const stored = new Set<string>();
  const reported = new Set<string>();
  const commit = (batch: MultiMarketBatch): void => {
    for (const { mint, signature, blockTime, payload } of batch.events) {
      onEvent(mint!, blockTime, reported.has(signature));
      stored.add((payload as { baseSize: bigint }).baseSize + " " + mint);
    }
    for (const { gaps } of batch.markets) for (const { holes } of gaps) for (const { signature } of holes) reported.add(signature);
  };
  const market = (address: string): MultiMarket => {
    let text: string | null = null;
    return { address, source: "pumpfun", checkpoint: { read: () => text, write: (next) => void (text = next) } };
  };
  const feed = startMultiMarketFeed({
    cluster: "devnet", endpoints: [endpoint], indexers: { pumpfun: { decode } }, confirmQuietMarkets: true,
    commit, timers: virtual.timers, ...given, markets: markets.map(market), limits: { settleSlots: 0, ...given.limits },
  });
  const clockFor = (...watched: readonly string[]) => createLiveClock({ feed, markets: watched, endpoints: [endpoint], timers: virtual.timers, nowSeconds: () => NOW });
  const place = (address: string) => feed.status().markets.find((other) => other.address === address)?.place;
  return { feed, virtual, stored, reported, commit, clockFor, place };
}

describe("the clock on a running feed", () => {
  /** Two or three slots per second. */
  const secondOf = (slot: number) => T0 + Math.floor((slot * 2) / 5);
  const row = (n: number, slot: number, ...at: readonly string[]): Row => ({ n, slot, at });
  /** From the end of one round of a quiet market to the start of the next, at the default limits. */
  const QUIET_ROUND_MS = 30_250;
  /** The end of a claim that slot `to` proves. */
  const through = (to: number) => secondOf(to) - 1;

  /** Two markets that are confirmed up to slot 1100. */
  async function confirmedFeed(given: Parameters<typeof startFeed>[2] = {}) {
    const fake = fakeNode([row(1, 900, A, B), row(2, 1_000, A, B)], secondOf);
    fake.node.tip = 1_100;
    const run = startFeed(fake, [A, B], given);
    const clocks = { a: run.clockFor(A), b: run.clockFor(B), both: run.clockFor(A, B) };
    const read = async (): Promise<readonly (number | undefined)[]> =>
      (await Promise.all([clocks.a.read(), clocks.b.read(), clocks.both.read()])).map((claim) => claim?.throughSeconds);
    await run.virtual.until(() => run.feed.status().markets.every((market) => market.confirmed?.to === 1_100), "the confirmation");
    assert.deepEqual(await clocks.a.read(), { fromSeconds: secondOf(900) + 1, throughSeconds: through(1_100) });
    assert.deepEqual(await read(), [through(1_100), through(1_100), through(1_100)]);
    return { node: fake.node, ...run, clocks, read };
  }

  test("a quiet market moves the clock with the chain, and claims nothing without confirmQuietMarkets", async () => {
    const { node, feed, virtual, read } = await confirmedFeed();
    for (const tip of [1_200, 1_300, 1_400]) {
      node.tip = tip;
      await virtual.pass(QUIET_ROUND_MS);
      assert.deepEqual(await read(), [through(tip), through(tip), through(tip)]);
    }
    await feed.stop();

    const off = startFeed(fakeNode([row(1, 1_000, A)], secondOf), [A], { confirmQuietMarkets: false });
    const clock = off.clockFor(A);
    await off.virtual.pass(3 * QUIET_ROUND_MS);
    assert.deepEqual([off.place(A), await clock.read()], ["in-order", null]);
    await off.feed.stop();
  });

  test("a buffered event holds the claim back until it is committed", async () => {
    const { node, feed, virtual, stored, read } = await confirmedFeed({ limits: { maxStallMs: 3_600_000 }, marketLimits: { maxUnlistedRounds: 5_000 } });
    // Market B announces a trade that no listing shows yet. So the newer trade of market A has to wait for its turn.
    node.announce(row(3, 1_150, B));
    node.add(row(4, 1_160, A));
    node.tip = 1_300;
    await virtual.until(() => feed.status().bufferedEvents === 1, "the wait");
    for (let i = 0; i < 60; i += 1) {
      await virtual.pass(1_000);
      assert.deepEqual([await read(), feed.status().bufferedEvents], [[through(1_100), through(1_100), through(1_100)], 1]);
    }
    node.chain.splice(-1, 0, row(3, 1_150, B));
    await virtual.until(() => stored.has("4 " + A), "the commit");
    await virtual.pass(2 * QUIET_ROUND_MS);
    assert.deepEqual(await read(), [through(1_300), through(1_300), through(1_300)]);
    await feed.stop();
  });

  describe("a behind, failed or ended market gives null", () => {
    test("behind: the others go on, and it claims again once it has caught up", async () => {
      const { node, feed, virtual, place, read } = await confirmedFeed({ limits: { maxStallMs: 3_000 }, marketLimits: { maxUnlistedRounds: 5_000 } });
      node.announce(row(3, 1_150, B));
      node.add(row(4, 1_160, A));
      node.tip = 1_300;
      await virtual.until(() => place(B) === "behind", "the name");
      await virtual.pass(QUIET_ROUND_MS + 5_000);
      assert.deepEqual([place(B), await read()], ["behind", [through(1_300), undefined, undefined]]);
      node.chain.splice(-1, 0, row(3, 1_150, B));
      await virtual.until(() => place(B) === "in-order", "the recovery");
      await virtual.pass(2 * QUIET_ROUND_MS);
      assert.deepEqual(await read(), [through(1_300), through(1_300), through(1_300)]);
      await feed.stop();
    });

    test("failed: its last claim is not told again", async () => {
      const { node, feed, virtual, place, read } = await confirmedFeed({ marketLimits: { maxFailures: 1 } });
      const { list } = node;
      node.list = (address) => (address === B ? Promise.reject(new Error("gone")) : list(address));
      node.tip = 1_300;
      await virtual.until(() => place(B) === "failed", "the end of market B");
      await virtual.pass(QUIET_ROUND_MS);
      assert.deepEqual(await read(), [through(1_300), undefined, undefined]);
      await feed.stop();
    });

    test("ended: removed from the feed, or the feed has stopped", async () => {
      const { feed, read } = await confirmedFeed();
      await feed.remove(B);
      assert.deepEqual(await read(), [through(1_100), undefined, undefined]);
      const stopped = feed.stop();
      assert.deepEqual(await read(), [undefined, undefined, undefined], "it is stopping");
      await stopped;
      assert.deepEqual(await read(), [undefined, undefined, undefined]);
    });
  });

  /**
   * Random histories of three markets, half of them in each order. The host is the judge: once a second is claimed, no
   * trade of that market may arrive at or before it. A trade that a gap had named before is the only exception, and
   * even that one never lies between the two ends of a claim. Many slots are skipped. Reads fail or are slow, and listings lag.
   * Commits fail, connections drop, and transactions or their announcements go missing.
   */
  test("24 seeds and 3 markets: no trade arrives at or before a claimed second", async () => {
    const totals = { claims: 0, moved: 0, refused: 0, gaps: 0, reported: 0, skipped: 0, failedCommits: 0 };
    for (let seed = 1; seed <= 24; seed += 1) {
      let word = seed * 0x9e3779b1;
      const next = (): number => {
        word = (word + 0x6d2b79f5) | 0;
        let mixed = Math.imul(word ^ (word >>> 15), 1 | word);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
      };
      const chance = (p: number) => next() < p;
      const pick = (from: number, to: number) => from + Math.floor(next() * (to - from + 1));
      const markets = [A, B, C];
      const settleSlots = pick(0, 4);
      const idleMs = pick(1_000, 4_000);

      // Block times stand still for a few slots, or go on by a second, or jump.
      const seconds: number[] = [T0];
      while (seconds.length < 1_000) seconds.push(seconds.at(-1)! + (chance(0.02) ? 5 : chance(0.4) ? 1 : 0));
      const isSkipped = seconds.map(() => chance(0.1));
      const chain = markets.map((address, i) => row(i + 1, 100 + i, address));
      const fake = fakeNode(chain, (slot) => seconds[slot]!);
      const { node } = fake;
      let faults = true;
      const flaky = (p: number) => {
        if (faults && chance(p)) throw new Error("fault");
      };
      const { list } = node;
      node.tip = 110;
      node.lag = () => (chance(0.4) ? pick(0, settleSlots) : 0);
      node.list = async (address) => (flaky(0.03), list(address));
      node.read = async (found) => (flaky(0.03), faults && chance(0.3) ? null : found);

      const claimed = new Map<string, LiveClockClaim[]>(markets.map((address) => [address, []]));
      const run = startFeed(fake, markets, {
        order: seed % 2 === 0 ? "slots" : "markets", limits: { settleSlots, maxStallMs: 20_000 },
        marketLimits: { idleMs, maxAttempts: 2, maxFailures: 5_000, maxBatch: pick(1, 4), requestTimeoutMs: 5_000, backoffMaxMs: 2_000 },
        commit: (batch) => {
          if (faults && chance(0.2)) {
            totals.failedCommits += 1;
            throw new Error("disk full");
          }
          run.commit(batch);
        },
        onEvent: (market, at, wasReported) => {
          const claims = claimed.get(market)!;
          const what = "seed " + seed + ": a trade of " + market[0] + " arrived at " + (at - T0);
          assert.ok(claims.every((claim) => at < claim.fromSeconds || at > claim.throughSeconds), what + ", inside a claim");
          if (!wasReported) assert.ok(at > (claims.at(-1)?.throughSeconds ?? 0), what + ", at or before a claimed second");
          else totals.reported += 1;
        },
      });
      node.blockTime = async (slot) => {
        const delay = pick(0, 3) * 200;
        if (delay > 0) await new Promise<void>((resolve) => void run.virtual.timers.set(resolve, delay));
        flaky(0.1);
        if (isSkipped[slot] === true) totals.skipped += 1;
        return isSkipped[slot] === true ? null : seconds[slot]!;
      };

      const clocks: readonly (readonly [readonly string[], LiveClock])[] = [...markets.map((address) => [address]), markets]
        .map((watched) => [watched, run.clockFor(...watched)]);
      const ends = clocks.map(() => -1);
      const running = clocks.map(() => 0);
      const wrong: unknown[] = [];
      /** Asks the clocks, at times while they still wait for an earlier answer. */
      const look = (): void => clocks.forEach(([watched, clock], at) => {
        if (running[at]! >= 2 || (faults && chance(0.2))) return;
        running[at]! += 1;
        void clock.read().then((claim) => {
          if (claim === null) return void (totals.refused += 1);
          const { fromSeconds, throughSeconds } = claim;
          totals.claims += 1;
          assert.ok(fromSeconds <= throughSeconds && throughSeconds >= ends[at]!, "seed " + seed + ": the clock went back");
          assert.ok(throughSeconds < seconds[node.tip - settleSlots]!, "seed " + seed + ": the newest second is not over");
          for (const { n, slot, at: traded } of chain) {
            const isInside = seconds[slot]! >= fromSeconds && seconds[slot]! <= throughSeconds;
            for (const address of isInside ? watched.filter((other) => traded.includes(other)) : []) {
              assert.ok(run.stored.has(n + " " + address), "seed " + seed + ": trade " + n + " is in a claimed second, but not committed");
            }
          }
          if (throughSeconds > ends[at]!) totals.moved += 1;
          ends[at] = throughSeconds;
          for (const address of watched) claimed.get(address)!.push(claim);
        }).catch((error: unknown) => void wrong.push(error)).finally(() => void (running[at]! -= 1));
      });

      let slot = 110;
      for (let step = 0; step < 60; step += 1) {
        slot += pick(1, 5);
        const entry = row(100 + step, slot, ...markets.filter(() => chance(0.3)));
        if (entry.at.length > 0) isSkipped[slot] = false;
        chain.push(entry);
        node.tip = slot;
        if (chance(0.7)) node.announce(entry);
        if (chance(0.03)) node.drop();
        const sliceMs = pick(20, 400);
        for (let slice = 0; slice < 10; slice += 1) {
          look();
          await run.virtual.pass(sliceMs);
        }
        assert.deepEqual(wrong, []);
      }
      // Once the faults are over, every clock reaches the end of the chain.
      faults = false;
      for (const [i, address] of markets.entries()) chain.push(row(900 + i, slot + 10 + i, address));
      node.tip = slot + 60;
      isSkipped[node.tip - settleSlots] = false;
      const last = seconds[node.tip - settleSlots]! - 1;
      await run.virtual.until(() => (look(), ends.every((end) => end === last)), "the last claim of seed " + seed + " at " + (last - T0) + ", got " + ends.map((end) => end - T0));
      assert.deepEqual(wrong, []);
      assert.equal(run.feed.status().phase, "running");
      totals.gaps += run.reported.size;
      await run.feed.stop();
    }
    // The histories were worth something only if the faults happened and the clocks moved in between.
    const { claims, moved, refused, gaps, skipped, failedCommits } = totals;
    assert.ok(claims > 5_000 && moved > 500 && refused > 5_000 && gaps > 20 && skipped > 100 && failedCommits > 100, JSON.stringify(totals));
  });
});
