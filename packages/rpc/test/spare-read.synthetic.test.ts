// Synthetic and offline: scripted transports on a virtual clock, and local HTTP on 127.0.0.1.
// A spare copy may make a stalled read end sooner. It must not replace a better answer, and a provider
// that is slow or refuses requests must not get any.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { getEventListeners } from "node:events";
import { test, type TestContext } from "node:test";
import { createRpcFetcher, RpcError, type FetchLike, type RpcFetcher } from "../src/fetcher.js";
import { createSpareReads } from "../src/spare-read.js";

const url = "https://rpc.example.invalid";
const SPARE_AFTER = 25_000;
/** When the scripted transport gives up on a silent request, like Node's fetch. */
const GIVE_UP = 300_000;

type Row = { signature: string; slot: number };
/** What a request gets. The poor answers are those of a node that is behind or lacks part of the data. */
const POOR = ["null", "no-meta", "no-logs", "empty-logs", "cut-logs", "no-inner", "no-time", "short-list", "old-list"] as const;
type Fate = { after: number; how: "answer" | "429" | "limit" | "reset" | "hang" | typeof POOR[number] };
interface Request { method: string; target: string; encoding: string | undefined; spare: boolean; nth: number; limit: number | undefined }

/** Small seeded generator (mulberry32), so a failing case can be replayed from its seed. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Timers and performance.now() that move only while a run waits, from one timer to the next. */
function virtualClock(t: TestContext) {
  let now = 0;
  let id = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  t.mock.method(performance, "now", () => now);
  t.mock.method(globalThis, "setTimeout", ((run: () => void, ms = 0) => {
    id += 1;
    timers.set(id, { at: now + ms, run });
    return id;
  }) as unknown as typeof setTimeout);
  t.mock.method(globalThis, "clearTimeout", ((timer: number) => { timers.delete(timer); }) as unknown as typeof clearTimeout);
  const turn = () => new Promise<void>((resolve) => { setImmediate(resolve); });
  const step = () => {
    let first: [number, { at: number; run: () => void }] | undefined;
    for (const entry of timers) if (first === undefined || entry[1].at < first[1].at) first = entry;
    assert.ok(first, "a run that waits has a timer");
    timers.delete(first[0]);
    now = first[1].at;
    first[1].run();
  };
  return {
    now: () => now,
    timers: () => timers.size,
    turn,
    /** What a promise settles to, moving the clock as far as it needs. */
    async settle<T>(work: Promise<T>): Promise<{ value: T } | { error: unknown }> {
      let seen: { value: T } | { error: unknown } | undefined;
      work.then((value) => { seen = { value }; }, (error: unknown) => { seen = { error }; });
      for (let steps = 0; ; steps += 1) {
        await turn();
        if (seen !== undefined) return seen;
        assert.ok(steps < 10_000, "a run ends");
        step();
      }
    },
    async pass(ms: number) {
      const end = now + ms;
      for (;;) {
        await turn();
        if (![...timers.values()].some((timer) => timer.at <= end)) break;
        step();
      }
      now = end;
    },
  };
}
type Clock = ReturnType<typeof virtualClock>;

/** A node whose answers arrive when `fate` says. A request for something already under way is a spare. */
function node(clock: Clock, window: () => readonly Row[], fate: (request: Request) => Fate) {
  const open = new Map<string, number>();
  const counts = new Map<string, number>();
  const log: Array<Request & { at: number; closed: boolean }> = [];
  const totals = { most: 0 };
  const respond = ({ method, target, encoding, limit }: Request, how: Fate["how"]): unknown => {
    if (method === "getSignaturesForAddress") {
      const rows = how === "short-list" ? window().slice(-1) : how === "old-list" ? window().map((row) => ({ ...row, slot: 1 })) : window();
      return [...rows.slice(-limit!)].reverse().map((row) => ({ ...row, blockTime: 100, err: null }));
    }
    if (method === "getBlock") return { signatures: ["other", ...window().filter((row) => row.slot === Number(target)).map((row) => row.signature)] };
    if (encoding === "base64") return { transaction: [Buffer.from([0x81, 1, 0, 16]).toString("base64"), "base64"] };
    if (how === "null") return null;
    return {
      slot: Number(target.split("@")[1]), blockTime: how === "no-time" ? null : 100, transaction: { message: { accountKeys: ["A"] } },
      meta: how === "no-meta" ? null : {
        err: null, innerInstructions: how === "no-inner" ? null : [],
        logMessages: how === "no-logs" ? null : how === "empty-logs" ? [] : how === "cut-logs" ? ["log", "Log truncated"] : ["log"],
      },
    };
  };
  const fetchImpl: FetchLike = async (_url, init) => {
    const { method, params } = JSON.parse(init.body) as { method: string; params: [string | number, { encoding?: string; limit?: number }] };
    const target = String(params[0]);
    const encoding = params[1].encoding;
    const key = [method, encoding, target, params[1].limit].join(":");
    const spare = (open.get(key) ?? 0) > 0;
    const count = key + ":" + spare;
    counts.set(count, (counts.get(count) ?? 0) + 1);
    const request = { method, target, encoding, spare, nth: counts.get(count)!, limit: params[1].limit, at: clock.now(), closed: false };
    log.push(request);
    open.set(key, (open.get(key) ?? 0) + 1);
    totals.most = Math.max(totals.most, [...open.values()].reduce((sum, value) => sum + value, 0));
    const { after, how } = fate(request);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abort!: () => void;
    try {
      await new Promise<void>((resolve, reject) => {
        abort = () => { request.closed = true; reject(init.signal!.reason); };
        init.signal?.addEventListener("abort", abort, { once: true });
        timer = setTimeout(() => how === "hang" || how === "reset" ? reject(new TypeError("synthetic " + how)) : resolve(),
          how === "hang" ? GIVE_UP : after);
      });
    } finally {
      clearTimeout(timer);
      init.signal?.removeEventListener("abort", abort);
      open.set(key, open.get(key)! - 1);
    }
    if (how === "429") return { ok: false, status: 429, text: async () => "slow down" };
    const text = JSON.stringify({ jsonrpc: "2.0", id: 1, ...(how === "limit" ? { error: { code: 429, message: "slow down" } } : { result: respond(request, how) }) });
    return { ok: true, status: 200, text: async () => text };
  };
  return { fetchImpl, log, totals };
}

/** Everything a caller can see of one poll, and how long it took. */
async function observe(clock: Clock, fetcher: RpcFetcher, signal?: AbortSignal) {
  const from = clock.now();
  const seen = await clock.settle(fetcher.fetchBatch(signal));
  const outcome = "value" in seen
    ? { delivered: seen.value.map((transaction) => ({ ...transaction })), gaps: seen.value.historyGaps }
    : seen.error instanceof RpcError
      ? { message: seen.error.message, error: seen.error.toJSON(), gaps: seen.error.historyGaps }
      : assert.fail(String(seen.error));
  return { outcome, status: fetcher.status(), count: fetcher.seen(), ms: clock.now() - from };
}

const rowsFrom = (first: number, count: number): Row[] =>
  Array.from({ length: count }, (_, index) => ({ signature: "s" + (first + index) + "@" + (10 + first + index), slot: 10 + first + index }));
const HANG: Fate = { after: 0, how: "hang" };
const FAST: Fate = { after: 100, how: "answer" };

/** A provider that has answered ten new transactions quickly, and then two more rows to read. */
async function warmed(clock: Clock, fate: (request: Request) => Fate, count = 2, options: { spareAfterMs?: number } = { spareAfterMs: SPARE_AFTER }) {
  let window = rowsFrom(0, 10);
  let warm = false;
  const provider = node(clock, () => window, (request) => warm ? fate(request) : FAST);
  const fetcher = createRpcFetcher({ url, address: "ADDR", fetchImpl: provider.fetchImpl, ...options });
  assert.equal((await observe(clock, fetcher)).outcome.delivered?.length, 10);
  provider.log.length = 0;
  warm = true;
  window = [...window, ...rowsFrom(10, count)].slice(-10);
  return { ...provider, fetcher };
}
const isRead = (request: Request) => request.encoding === "json";
const isMain = (request: Request) => isRead(request) || request.method === "getSignaturesForAddress";

test("spares that fail, stay silent or bring a poorer answer change no result, over random histories", async (t) => {
  const clock = virtualClock(t);
  const totals = { delivered: 0, rejected: 0, expired: 0, spares: 0, unknown: 0 };
  const poor = new Set<string>();
  for (let seed = 1; seed <= 100; seed += 1) {
    const next = random(seed);
    let window: Row[] = [];
    let made = 0;
    let trouble = false;
    const plan = new Map<string, Fate>();
    const planned = (request: Request): Fate => {
      const key = [request.method, request.encoding, request.target, request.nth].join(":");
      if (!plan.has(key)) {
        const roll = trouble && isMain(request) ? next() : 1;
        plan.set(key, roll < 0.2 ? HANG : { after: roll < 0.5 ? Math.floor(next() * 100_000) : 100,
          how: roll < 0.25 ? "reset" : roll < 0.3 ? "429" : roll < 0.35 && isRead(request) ? "null" : "answer" });
      }
      return plan.get(key)!;
    };
    const useless = (request: Request): Fate => {
      totals.spares += 1;
      const kinds = isRead(request) ? POOR.slice(0, 7) : POOR.slice(7);
      const how = (["hang", "reset", "429", ...kinds, ...kinds] as const)[Math.floor(next() * (3 + 2 * kinds.length))]!;
      poor.add(how);
      return { after: Math.floor(next() * 20_000), how };
    };
    // The optional block reads share one clock budget: keep it out of the comparison.
    const options = { url, address: "ADDR", versionSampleEvery: 3, maxUnresolved: 4 + Math.floor(next() * 9), metadataTimeoutMs: 2_147_483_647 };
    const plain = node(clock, () => window, (request) => request.spare ? assert.fail("no spares here") : planned(request));
    const spared = node(clock, () => window, (request) => request.spare ? useless(request) : planned(request));
    const reference = createRpcFetcher({ ...options, fetchImpl: plain.fetchImpl });
    const subject = createRpcFetcher({ ...options, fetchImpl: spared.fetchImpl, spareAfterMs: SPARE_AFTER });
    const caller = new AbortController();
    for (let poll = 0; poll < 14; poll += 1) {
      const added = rowsFrom(made, 1 + Math.floor(next() * 5));
      made += added.length;
      window = [...window, ...added].slice(-8);
      trouble = poll % 5 >= 3;
      const { ms: _expectedMs, ...expected } = await observe(clock, reference, caller.signal);
      const { ms: _actualMs, ...actual } = await observe(clock, subject, caller.signal);
      // This node shows eight rows at most, so a long list after a spare may not reach back.
      const actualNamed = actual.outcome.gaps?.filter((entry) => entry.slot !== null);
      const expectedNamed = expected.outcome.gaps?.filter((entry) => entry.slot !== null);
      totals.unknown += (actual.outcome.gaps?.length ?? 0) - (actualNamed?.length ?? 0);
      actual.outcome.gaps = actualNamed?.length ? actualNamed : undefined;
      expected.outcome.gaps = expectedNamed?.length ? expectedNamed : undefined;
      assert.deepEqual(actual, expected, "seed " + seed + ", poll " + poll);
      totals.delivered += expected.outcome.delivered?.length ?? 0;
      totals.rejected += "message" in expected.outcome ? 1 : 0;
      await clock.pass(SPARE_AFTER);
      assert.equal(getEventListeners(caller.signal, "abort").length, 0, "nothing stays on the caller's signal");
      assert.equal(clock.timers(), 0, "no timer outlives a poll and the long list after it");
    }
    totals.expired += reference.status().expired;
    assert.ok(spared.totals.most <= 6, "at most one spare beside the five reads: " + spared.totals.most);
  }
  // The generator really reached each outcome.
  for (const [name, total] of Object.entries(totals)) assert.ok(total > 10, name + ": " + total);
  assert.deepEqual([...poor].sort(), [...POOR, "hang", "reset", "429"].sort());
});

test("after an outage of a provider without request limits, nothing is lost or later than without spares", async (t) => {
  const clock = virtualClock(t);
  const totals = { late: 0, expired: 0, saved: 0 };
  for (let seed = 1; seed <= 120; seed += 1) {
    const next = random(1_000 + seed);
    // Requests sent during an outage never get an answer. All others take that target's own time.
    const length = Math.floor(next() * (next() < 0.5 ? 100_000 : 1_400_000));
    const lists = next() < 0.5;
    const count = next() < 0.3 ? 1 : 1 + Math.floor(next() * 10);
    const times = new Map(rowsFrom(10, count).map((row) => [row.signature, Math.floor(next() * (next() < 0.3 ? 60_000 : 500))]));
    const run = async (options?: { spareAfterMs?: number }) => {
      let start = Infinity;
      const { fetcher } = await warmed(clock, ({ method, target }) => {
        const down = clock.now() < start + length && (lists || method !== "getSignaturesForAddress");
        return down ? HANG : { after: times.get(target) ?? 100, how: "answer" };
      }, count, options);
      start = clock.now();
      const deliveredAt = new Map<string, number>();
      for (let poll = 0; poll < 14; poll += 1) {
        const { outcome } = await observe(clock, fetcher);
        for (const { signature } of outcome.delivered ?? []) deliveredAt.set(signature, clock.now() - start);
        await clock.pass(3_000);
      }
      return { deliveredAt, expired: fetcher.status().expired };
    };
    const plain = await run({});
    const spared = await run();
    for (const [signature, at] of plain.deliveredAt) {
      const sparedAt = spared.deliveredAt.get(signature);
      assert.ok(sparedAt !== undefined, "seed " + seed + " delivers " + signature);
      assert.ok(sparedAt <= at, "seed " + seed + ", " + signature + ": " + sparedAt + " after " + at);
      totals.saved += at - sparedAt > 200_000 ? 1 : 0;
    }
    assert.ok(spared.expired <= plain.expired, "seed " + seed + " expires no more");
    totals.expired += plain.expired;
    totals.late += [...plain.deliveredAt.values()].filter((at) => at > SPARE_AFTER).length;
  }
  for (const [name, total] of Object.entries(totals)) assert.ok(total > 2, name + ": " + total);
});

test("a spare ends a stalled read in the same poll, without a failure or a gap", async (t) => {
  const clock = virtualClock(t);
  for (const main of [isRead, (request: Request) => request.method === "getSignaturesForAddress"]) {
    let stalled = 0;
    const { fetcher, log } = await warmed(clock, (request) => main(request) && !request.spare && (stalled += 1) === 1 ? HANG : FAST);
    const { outcome, status, ms } = await observe(clock, fetcher);
    assert.equal(outcome.delivered?.length, 2);
    assert.equal(outcome.gaps, undefined);
    assert.equal(status.unresolved + status.expired, 0);
    assert.ok(ms >= SPARE_AFTER && ms < SPARE_AFTER + 2_000, String(ms));
    assert.equal(log.filter((request) => request.spare).length, 1);
    assert.ok(log.find(main)!.closed, "the stalled connection is closed");
  }
});

test("a provider that is slow or refuses requests gets no spare until it was fast ten times in a row", async (t) => {
  const clock = virtualClock(t);
  const stalls = [10, 11, 12, 13, 14, 15].map((row) => "s" + row + "@" + (10 + row));
  for (const [name, first] of [
    ["slow", { after: 6_000, how: "answer" }], ["reset", { after: 100, how: "reset" }],
    ["429", { after: 100, how: "429" }], ["slow 429", { after: 16_000, how: "429" }],
  ] as const) {
    let lists = 0;
    // The list shows the trouble. The reads after it are slow.
    const { fetcher, log } = await warmed(clock, (request) => request.method === "getSignaturesForAddress"
      ? (lists += 1) === 1 ? first : FAST : stalls.includes(request.target) ? { after: 60_000, how: "answer" } : FAST, 6);
    await observe(clock, fetcher);
    const { outcome } = await observe(clock, fetcher);
    assert.ok(first.how === "answer" || outcome.delivered?.length === 6, name);
    assert.equal(log.filter((request) => request.spare).length, 0, name);
  }
  // A cold start knows nothing about the provider.
  const { fetchImpl, log } = node(clock, () => rowsFrom(0, 10), (request) => isRead(request) ? { after: 60_000, how: "answer" } : FAST);
  const { outcome } = await observe(clock, createRpcFetcher({ url, address: "ADDR", fetchImpl, spareAfterMs: SPARE_AFTER }));
  assert.equal(outcome.delivered?.length, 10);
  assert.equal(log.filter((request) => request.spare).length, 0);
});

test("a 429 for an optional read stops spares too", async (t) => {
  const clock = virtualClock(t);
  for (const [status, spares] of [["answer", 1], ["429", 0], ["limit", 0]] as const) {
    let lists = 0;
    const { fetcher, log } = await warmed(clock, ({ method }) => method === "getBlock" ? { after: 100, how: status }
      : method === "getSignaturesForAddress" && (lists += 1) === 2 ? { after: 60_000, how: "answer" } : FAST);
    await observe(clock, fetcher);
    await observe(clock, fetcher);
    assert.equal(log.filter((request) => request.spare).length, spares, status);
  }
});

test("a spare without a full answer is the last one for a while", async (t) => {
  const clock = virtualClock(t);
  for (const how of ["no-meta", "null", "reset", "429"] as const) {
    const { fetcher, log } = await warmed(clock, (request) => !isRead(request) ? FAST : request.spare ? { after: 100, how } : HANG, 1);
    await observe(clock, fetcher);
    assert.equal(log.filter((request) => request.spare).length, 1, how);
  }
});

test("all reads of a provider share one spare at a time", async (t) => {
  const clock = virtualClock(t);
  const open: number[] = [];
  const { fetcher, log } = await warmed(clock, (request) => {
    if (request.spare) open.push(log.filter((other) => other.spare && !other.closed).length);
    return isRead(request) && !request.target.startsWith("s10@") ? HANG : FAST;
  }, 10);
  await observe(clock, fetcher);
  assert.ok(open.length > 1);
  assert.ok(open.every((spares) => spares === 1), String(open));
});

test("a provider that turns slow gets one spare, and the window leaves room for it", async (t) => {
  const clock = virtualClock(t);
  const { fetcher, log, totals } = await warmed(clock, (request) => isRead(request) ? { after: 32_000, how: "answer" } : FAST, 10);
  totals.most = 0;
  const { outcome } = await observe(clock, fetcher);
  assert.equal(outcome.delivered?.length, 10);
  const spares = log.filter((request) => request.spare);
  assert.equal(spares.length, 1);
  // The provider may still work on the closed spare for the 32 s it needs.
  const busy = (at: number) => log.filter((request) => isRead(request) && request.at <= at && at < request.at + 32_000).length;
  assert.ok(log.every((request) => busy(request.at) <= 5));
});

/** A served indexer: one more trade per second, a poll every 3 s, and a page of ten rows. */
async function served(clock: Clock, fate: (request: Request) => Fate, { from = 0, signal, ...options }: { from?: number; signal?: AbortSignal; remember?: number } = {}, perSecond = 1) {
  const provider = node(clock, () => rowsFrom(0, 10 + Math.floor(perSecond * (clock.now() - from) / 1_000)), fate);
  const fetcher = createRpcFetcher({ url, address: "ADDR", limit: 10, fetchImpl: provider.fetchImpl, spareAfterMs: SPARE_AFTER, ...options });
  const ids: number[] = [];
  const gaps: string[] = [];
  const poll = async () => {
    const { outcome, status } = await observe(clock, fetcher, signal);
    const batch = (outcome.delivered ?? []).map(({ signature }) => Number(signature.slice(1).split("@")[0]));
    ids.push(...batch);
    gaps.push(...(outcome.gaps ?? []).map((entry) => "signature" in entry ? entry.signature : entry.slot === null ? "unknown" : "overrun"));
    await clock.pass(3_000);
    return { batch, status };
  };
  return { ...provider, fetcher, poll, ids, gaps, lists: () => provider.log.filter((request) => request.method === "getSignaturesForAddress") };
}
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => from + index);
const sorted = (ids: readonly number[]) => [...ids].sort((a, b) => a - b);

test("from a healthy provider the option changes no request", async (t) => {
  const clock = virtualClock(t);
  const requests = async (options: { spareAfterMs?: number }) => {
    const from = clock.now();
    const next = random(3);
    let made = 10;
    const { fetchImpl, log } = node(clock, () => rowsFrom(0, made), () => ({ after: Math.floor(next() * 4_000), how: "answer" }));
    const fetcher = createRpcFetcher({ url, address: "ADDR", limit: 10, versionSampleEvery: 10, fetchImpl, ...options });
    for (let poll = 0; poll < 60; poll += 1) {
      await observe(clock, fetcher);
      made += Math.floor(next() * 14);
    }
    return log.map(({ at, ...request }) => ({ ...request, at: at - from }));
  };
  const plain = await requests({ spareAfterMs: undefined });
  assert.ok(plain.length > 500);
  assert.deepEqual(await requests({ spareAfterMs: SPARE_AFTER }), plain);
});

const isLookBack = (request: Request) => request.limit === 1_000;
/** One read stalls after eight polls, and gets a spare. */
function oneStall(clock: Clock, main: (request: Request) => boolean, lookBack: Fate = FAST) {
  const state = { stallAt: Infinity };
  return { state, fate(request: Request) {
    if (isLookBack(request)) return lookBack;
    if (clock.now() < state.stallAt || request.spare || !main(request)) return FAST;
    state.stallAt = Infinity;
    return HANG;
  } };
}
const isList = (request: Request) => request.method === "getSignaturesForAddress" && !isLookBack(request);

test("after a spare one long list finds every row in between, beside the normal polls", async (t) => {
  const clock = virtualClock(t);
  for (const main of [isRead, isList]) {
    const { state, fate } = oneStall(clock, main);
    const { poll, ids, gaps, log, lists } = await served(clock, fate);
    for (let i = 0; i < 8; i += 1) await poll();
    for (let stalls = 1; stalls <= 2; stalls += 1) {
      state.stallAt = clock.now();
      const polls = [];
      for (let i = 0; i < 20; i += 1) polls.push(await poll());
      assert.equal(log.filter((request) => request.spare).length, stalls);
      assert.equal(log.filter(isLookBack).length, stalls);
      // A page and at most five older rows. None of those is called unavailable while it waits.
      assert.ok(polls.every(({ batch }) => batch.length <= 15));
      assert.ok(polls.some(({ status }) => status.unresolved > 0));
      assert.equal(polls.at(-1)!.status.unresolved, 0);
    }
    assert.equal(lists().filter((request) => isList(request) && !request.spare).length, 48, "one normal list in every poll");
    assert.deepEqual(gaps.filter((g) => g !== "overrun"), ["unknown"]);
    assert.deepEqual(sorted(ids), range(Math.min(...ids), Math.max(...ids) + 1), "every row once");
  }
});

test("a long list that fails or falls short changes no poll, is not repeated, and leaves an unknown gap", async (t) => {
  const clock = virtualClock(t);
  const run = async (lookBack: Fate, signal?: AbortSignal) => {
    const { state, fate } = oneStall(clock, isRead, lookBack);
    const from = clock.now();
    const { poll, ids, gaps, log } = await served(clock, fate, { from, signal });
    for (let i = 0; i < 8; i += 1) await poll();
    state.stallAt = clock.now();
    for (let i = 0; i < 30; i += 1) await poll();
    const [asked, ...more] = log.filter(isLookBack);
    assert.deepEqual(more, []);
    return { ids: sorted(ids), gaps, closed: asked!.closed,
      requests: log.filter((request) => !isLookBack(request)).map(({ at, ...request }) => ({ ...request, at: at - from })) };
  };
  const failed = await run({ after: 100, how: "reset" });
  assert.deepEqual(failed.gaps.filter((g) => g !== "overrun"), ["unknown", "unknown"]);
  const missing = range(failed.ids[0]!, failed.ids.at(-1)!).filter((id) => !failed.ids.includes(id));
  assert.ok(missing.length > 5 && missing.length < 40, "what the spare made late is missing: " + missing.length);
  for (const [how, after] of [["429", 100], ["limit", 100], ["reset", 20_000], ["old-list", 100], ["short-list", 100]] as const) {
    assert.deepEqual(await run({ after, how }), failed, how);
  }
  for (const signal of [undefined, new AbortController().signal]) {
    assert.deepEqual(await run(HANG, signal), { ...failed, closed: true }, "a silent one is closed");
  }
  // Slow is not a failure: the rows come when it is there.
  const slow = await run({ after: 20_000, how: "answer" });
  assert.deepEqual(slow.gaps.filter((g) => g !== "overrun"), ["unknown"]);
  assert.deepEqual(slow.ids, range(slow.ids[0]!, slow.ids.at(-1)! + 1));
});

test("a long list that blocks a provider with one slot is the last one, and each later spare leaves a gap", async (t) => {
  const clock = virtualClock(t);
  let stallAt = Infinity;
  let freeAt = 0;
  const { poll, log, gaps, ids } = await served(clock, (request) => {
    // One request at a time, and a closed one is still worked off.
    const stalls = isRead(request) && clock.now() >= stallAt;
    if (stalls) stallAt = Infinity;
    freeAt = Math.max(freeAt, clock.now()) + (stalls || isLookBack(request) ? 40_000 : 100);
    return { after: freeAt - clock.now(), how: "answer" };
  });
  for (let i = 0; i < 8; i += 1) await poll();
  for (let stalls = 1; stalls <= 2; stalls += 1) {
    stallAt = clock.now();
    for (let i = 0; i < 40; i += 1) await poll();
    assert.equal(log.filter(isLookBack).length, 1);
    // The first stall and the long list each make a read quiet, and then only the second stall does.
    assert.equal(log.filter((request) => request.spare).length, stalls + 1);
    assert.deepEqual(gaps.filter((g) => g !== "overrun"), Array(stalls + 2).fill("unknown"));
    assert.deepEqual(ids.slice(-30), range(ids.at(-1)! - 29, ids.at(-1)! + 1), "normal polls miss nothing again");
  }
});

test("the long list waits until the provider was fast ten times in a row", async (t) => {
  const clock = virtualClock(t);
  const { state, fate } = oneStall(clock, isList);
  let slow = false;
  const { poll, log } = await served(clock, (request) => slow && isList(request) ? { after: 6_000, how: "answer" } : fate(request), {}, 0.2);
  for (let i = 0; i < 12; i += 1) await poll();
  state.stallAt = clock.now();
  await poll();
  slow = true;
  for (let i = 0; i < 8; i += 1) await poll();
  assert.equal(log.some(isLookBack), false);
  slow = false;
  for (let i = 0; i < 12; i += 1) await poll();
  assert.equal(log.filter(isLookBack).length, 1);
});

test("rows that wait are not read again after a normal poll has delivered or given them up", async (t) => {
  const clock = virtualClock(t);
  const { state, fate } = oneStall(clock, isRead);
  let broken = -1;
  const { poll, ids, gaps, fetcher } = await served(clock, (request) => {
    // The newest row of the long list was in no normal list before.
    if (isLookBack(request)) broken = 9 + Math.floor((2 * clock.now()) / 1_000);
    return request.target.startsWith("s" + broken + "@") ? { after: 100, how: "null" } : fate(request);
  }, { remember: 40 }, 2);
  for (let i = 0; i < 8; i += 1) await poll();
  state.stallAt = clock.now();
  for (let i = 0; i < 40; i += 1) await poll();
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(range(Math.min(...ids), Math.max(...ids) + 1).filter((id) => !ids.includes(id)), [broken]);
  assert.equal(gaps.filter((g) => g !== "unknown" && g !== "overrun").length, 3, "two failed reads and the one that gives up");
  assert.equal(fetcher.status().expired, 1);
});

test("more rows than the long list can hold are an unknown gap, and only so many wait", async (t) => {
  const clock = virtualClock(t);
  const { state, fate } = oneStall(clock, isRead);
  let slow = false;
  const { poll, gaps } = await served(clock, (request) => slow ? { after: 6_000, how: "answer" } : fate(request), {}, 50);
  for (let i = 0; i < 8; i += 1) await poll();
  state.stallAt = clock.now();
  for (let i = 0; i < 5; i += 1) await poll();
  assert.deepEqual(gaps.filter((g) => g !== "overrun"), ["unknown", "unknown"]);
  state.stallAt = clock.now();
  const polls = [await poll()];
  slow = true;
  for (let i = 0; i < 2; i += 1) polls.push(await poll());
  slow = false;
  for (let i = 0; i < 3; i += 1) polls.push(await poll());
  assert.deepEqual(gaps.filter((g) => g !== "overrun"), ["unknown", "unknown", "unknown"]);
  assert.ok(polls.every(({ status }) => status.unresolved > 900 && status.unresolved <= 1_000));
  assert.deepEqual(polls.map(({ batch }) => batch.length), [15, 15, 10, 10, 15, 15], "no waiting row while the provider is slow");
});

test("cancelling the caller closes the long list", async (t) => {
  const clock = virtualClock(t);
  const { state, fate } = oneStall(clock, isRead, HANG);
  const { fetcher, log } = await served(clock, fate);
  const caller = new AbortController();
  for (let i = 0; i < 12 && !log.some(isLookBack); i += 1) {
    if (i === 8) state.stallAt = clock.now();
    await clock.settle(fetcher.fetchBatch(caller.signal));
    await clock.turn();
    if (!log.some(isLookBack)) await clock.pass(3_000);
  }
  assert.equal(log.find(isLookBack)!.closed, false);
  caller.abort();
  await clock.turn();
  assert.equal(log.find(isLookBack)!.closed, true);
  assert.equal(clock.timers(), 0);
});

test("during a long outage spares become rarer, and the read fails when its transport gives up", async (t) => {
  const clock = virtualClock(t);
  const { fetcher, log } = await warmed(clock, (request) => isRead(request) ? HANG : FAST, 1);
  const { outcome, ms } = await observe(clock, fetcher);
  const reads = log.filter(isRead);
  assert.deepEqual(reads.map((read) => read.at - reads[0]!.at), [0, 25_000, 75_000, 150_000]);
  assert.equal(ms, 100 + GIVE_UP);
  assert.deepEqual(outcome.gaps, [{ signature: "s10@20", slot: 20, reason: "fetch-unavailable", attempts: 1 }]);
});

test("a slow body that keeps moving gets no spare; a trickle does", async (t) => {
  const clock = virtualClock(t);
  for (const [chunk, spares] of [[1_024, 0], [10, 1]] as const) {
    let lists = 0;
    const padded = JSON.stringify({ jsonrpc: "2.0", id: 1, result: [] }).padEnd(8 * chunk);
    const fetchImpl: FetchLike = async () => {
      lists += 1;
      let sent = 0;
      const pull = async (controller: ReadableStreamDefaultController<Uint8Array>) => {
        await new Promise<void>((resolve) => { setTimeout(resolve, 14_000); });
        controller.enqueue(Buffer.from(padded.slice(sent, sent += chunk)));
        if (sent >= padded.length) controller.close();
      };
      return new Response(lists === 11 ? new ReadableStream<Uint8Array>({ pull }, { highWaterMark: 0 }) : padded);
    };
    const fetcher = createRpcFetcher({ url, address: "ADDR", fetchImpl, spareAfterMs: SPARE_AFTER });
    for (let poll = 0; poll < 11; poll += 1) assert.deepEqual((await observe(clock, fetcher)).outcome, { delivered: [], gaps: undefined });
    assert.equal(lists - 11, spares, "chunks of " + chunk);
    await clock.pass(100_000);
  }
});

test("a spare is dropped when the read itself moves again", async (t) => {
  const clock = virtualClock(t);
  const spares = createSpareReads(SPARE_AFTER);
  for (let i = 0; i < 10; i += 1) await spares.read(undefined, async () => "fast", () => true);
  const open: AbortSignal[] = [];
  const work = spares.read(undefined, (signal, onBytes) => {
    open.push(signal!);
    return open.length === 1 ? new Promise<string>((resolve) => {
      setTimeout(() => onBytes!(1_024), 30_000);
      setTimeout(() => resolve("original"), 45_000);
    }) : new Promise<string>((resolve) => { setTimeout(() => resolve("spare"), 10_000); });
  }, () => true);
  await clock.pass(29_000);
  assert.equal(spares.extra(), 1);
  await clock.pass(2_000);
  assert.deepEqual(open.map((signal) => signal.aborted), [false, true]);
  assert.deepEqual(await clock.settle(work), { value: "original" });
});

test("cancelling a stalled read keeps the caller's reason, stops its spare and spends no attempt", async (t) => {
  const clock = virtualClock(t);
  for (const method of ["getSignaturesForAddress", "getTransaction"]) {
    for (const wait of [5_000, 20_000, 40_000]) {
      let stalled = true;
      const { fetcher, log } = await warmed(clock, (request) => stalled && request.method === method ? HANG : FAST);
      const before = fetcher.status();
      const caller = new AbortController();
      const poll = fetcher.fetchBatch(caller.signal);
      const reason = new Error("synthetic shutdown");
      const rejected = assert.rejects(poll, (error: unknown) => error === reason);
      await clock.pass(wait);
      caller.abort(reason);
      await rejected;
      assert.equal(clock.timers(), 0);
      assert.equal(log.filter((request) => request.spare).length, wait > SPARE_AFTER ? 1 : 0);
      assert.ok(log.filter((request) => request.method === method).every((request) => request.closed));
      assert.deepEqual(fetcher.status(), before);
      stalled = false;
      const { outcome } = await observe(clock, fetcher);
      assert.ok(outcome.delivered?.length === 2 && outcome.gaps === undefined);
    }
  }
});

test("a cancelled read lets go of the spare even when its transport ignores the abort", async (t) => {
  const clock = virtualClock(t);
  const spares = createSpareReads(SPARE_AFTER);
  for (let i = 0; i < 10; i += 1) await spares.read(undefined, async () => "fast", () => true);
  const caller = new AbortController();
  let deaf = 0;
  void spares.read(caller.signal, () => { deaf += 1; return new Promise<never>(() => {}); }, () => true);
  await clock.pass(SPARE_AFTER);
  assert.equal(deaf, 2);
  caller.abort();
  assert.equal(clock.timers(), 0);
  let sent = 0;
  const other = spares.read(undefined, () => { sent += 1; return sent === 1 ? new Promise<string>(() => {}) : Promise.resolve("spare"); }, () => true);
  assert.deepEqual(await clock.settle(other), { value: "spare" });
  assert.equal(deaf, 2);
});

test("a stalled body is let go even when a major GC ran during the stall", () => {
  const fetcherModule = new URL("../src/fetcher.js", import.meta.url).href;
  // Node's fetch loses its abort signal to such a GC. Each case prints how the poll ended, and only
  // once the server has seen the stalled connection close. One that stays open prints "open".
  const program = `
    import { createServer } from "node:http";
    import { setTimeout as sleep } from "node:timers/promises";
    const { createRpcFetcher } = await import(process.argv[1]);
    for (const end of ["spare", "cancel"]) for (const kind of ["half", "trickle"]) {
      let closed;
      const released = new Promise((resolve) => { closed = resolve; });
      let requests = 0;
      const server = createServer((request, response) => {
        response.writeHead(200, { "content-type": "application/json" });
        requests += 1;
        if (requests !== 11) { response.end('{"jsonrpc":"2.0","id":1,"result":[]}'); return; }
        response.write('{"jsonrpc":');
        const timer = kind === "trickle" ? setInterval(() => response.write(" "), 5) : undefined;
        response.on("close", () => { clearInterval(timer); closed(); });
      });
      await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
      let answered = () => {};
      const fetcher = createRpcFetcher({
        url: "http://127.0.0.1:" + server.address().port, address: "ADDR",
        spareAfterMs: end === "spare" ? 1000 : 60000,
        fetchImpl: async (url, init) => { const response = await fetch(url, init); answered(); return response; },
      });
      for (let i = 0; i < 10; i += 1) await fetcher.fetchBatch();
      const headers = new Promise((resolve) => { answered = resolve; });
      const caller = new AbortController();
      const poll = fetcher.fetchBatch(caller.signal).then((batch) => "batch of " + batch.length, (error) => error.message);
      await headers;
      for (let i = 0; i < 4; i += 1) { await sleep(50); globalThis.gc(); }
      if (end === "cancel") caller.abort(new Error("synthetic shutdown"));
      const ended = Promise.all([poll, released]).then(([outcome]) => outcome);
      console.log(end, kind, await Promise.race([ended, sleep(5000, "open")]));
      server.closeAllConnections();
      server.close();
    }
    process.exit(0);
  `;
  const result = spawnSync(process.execPath, ["--expose-gc", "--input-type=module", "--eval", program, fetcherModule],
    { encoding: "utf8", timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split("\n"), [
    "spare half batch of 0", "spare trickle batch of 0",
    "cancel half synthetic shutdown", "cancel trickle synthetic shutdown",
  ]);
});

test("a body read as a stream is the text the transport's own text() gives", async () => {
  const outcome = async (bytes: Uint8Array | null, cuts: readonly number[], broken: boolean, spareAfterMs?: number) => {
    const body = bytes && new ReadableStream<Uint8Array>({
      start(controller) {
        let from = 0;
        for (const to of [...cuts, bytes.length]) { controller.enqueue(bytes.slice(from, to)); from = to; }
        if (broken) controller.error(new TypeError("synthetic reset"));
        else controller.close();
      },
    });
    const fetcher = createRpcFetcher({ url, address: "ADDR", spareAfterMs, fetchImpl: async () => new Response(body), debug: true });
    return fetcher.fetchBatch().then(() => assert.fail("no such list"), (error: unknown) => {
      assert.ok(error instanceof RpcError);
      return { message: error.message, error: error.toJSON(), detail: error.debugDetail() instanceof Error ? String(error.debugDetail()) : error.debugDetail() };
    });
  };
  // Not a list, so the parsed body comes back as the detail of the error.
  const envelope = (log: string) => Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { log } }));
  const text = envelope("å € 🐕 \ufeff");
  const invalid = envelope("@@@@");
  invalid.set([0xf0, 0x9f, 0xc3, 0xff], invalid.indexOf("@@@@"));
  const bodies = [text, invalid, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), text]),
    Buffer.concat([text, Buffer.from([0xf0, 0x9f])]), text.subarray(0, 40), Buffer.alloc(0), null];
  const next = random(7);
  const kinds = new Set<string>();
  for (const bytes of bodies) {
    for (let round = 0; round < 40; round += 1) {
      const size = bytes?.length ?? 0;
      const cuts = Array.from({ length: Math.floor(next() * 12) }, () => Math.floor(next() * (size + 1))).sort((a, b) => a - b);
      const broken = next() < 0.1;
      const actual = await outcome(bytes, cuts, broken, SPARE_AFTER);
      assert.deepEqual(actual, await outcome(bytes, cuts, broken));
      kinds.add(actual.message.split(" (")[0]!);
    }
  }
  assert.deepEqual([...kinds].sort(), ["invalid response", "non-JSON response", "transport failure"]);
});

test("the shipped fetcher script sends a spare after 25 seconds", () => {
  const script = new URL("../../../../scripts/fetcher-rpc.mjs", import.meta.url).href;
  const program = `
    const delays = [];
    performance.now = () => 0;
    globalThis.setTimeout = (callback, ms) => { delays.push(ms); };
    let requests = 0;
    globalThis.fetch = () => { requests += 1; return new Promise(() => {}); };
    const { fetchBatch } = await import(process.argv[1]);
    void fetchBatch(new AbortController().signal);
    await new Promise((resolve) => { setImmediate(resolve); });
    console.log(JSON.stringify({ delays, requests }));
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "--eval", program, script], {
    env: { BARK_RPC_URL: "http://localhost:8899", BARK_ADDRESS: "11111111111111111111111111111111" },
    encoding: "utf8", timeout: 20_000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { delays: [25_000], requests: 1 });
});

test("spareAfterMs refuses delays a timer cannot hold", () => {
  const fetchImpl: FetchLike = () => assert.fail("no request");
  for (const spareAfterMs of [0, -1, 1.5, Number.NaN, Infinity, 2_147_483_648]) {
    assert.throws(() => createRpcFetcher({ url, address: "ADDR", fetchImpl, spareAfterMs }),
      { name: "RangeError", message: "spareAfterMs must be a positive integer timer delay" });
  }
  for (const spareAfterMs of [undefined, 1, 2_147_483_647]) {
    createRpcFetcher({ url, address: "ADDR", fetchImpl, spareAfterMs });
  }
});


test("empty-to-active spare recovery retains all initial signatures instead of discarding earlier ones", async (t) => {
  const clock = virtualClock(t);
  let available = 0;
  let stallNext = false;
  const fetchImpl: FetchLike = async (_url, init) => {
    const { method, params } = JSON.parse(init.body) as { method: string; params: [string, { limit?: number }] };
    if (method === "getSignaturesForAddress") {
      const limit = params[1]?.limit ?? 10;
      if (stallNext && limit < 1_000) {
        stallNext = false;
        available = 25;
        await new Promise((r) => setTimeout(r, 28_000));
      }
      const count = Math.min(available, limit);
      const result = Array.from({ length: count }, (_, i) => ({ signature: "s" + (available - i), slot: available - i, blockTime: 1, err: null }));
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result }) };
    }
    const id = Number(String(params[0]).slice(1));
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result: { slot: id, blockTime: 1, transaction: { message: { accountKeys: ["A"] } }, meta: { err: null } } }) };
  };
  const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "ADDR", fetchImpl, limit: 10, spareAfterMs: 25_000 });
  for (let i = 0; i < 10; i += 1) await observe(clock, fetcher);
  available = 10;
  stallNext = true;
  const delivered = new Set<string>();
  for (let i = 0; i < 20; i += 1) {
    const { outcome } = await observe(clock, fetcher);
    for (const row of outcome.delivered ?? []) delivered.add(row.signature);
    await clock.pass(1_000);
  }
  assert.equal(delivered.size, 25, "all 25 signatures from empty-to-active transition must be recovered");
});

test("cancelling a shared signal across multiple stalled reads never starts additional spares", async (t) => {
  const clock = virtualClock(t);
  const spares = createSpareReads(25_000);
  // Prime fast answers
  for (let i = 0; i < 10; i += 1) {
    await spares.read(undefined, async () => "ok", () => true);
  }
  let started = 0;
  const ac = new AbortController();
  const reads = Array.from({ length: 5 }, () =>
    spares.read(ac.signal, (sig) => {
      started += 1;
      return new Promise<string>((_res, rej) => {
        sig?.addEventListener("abort", () => rej(new Error("aborted")), { once: true });
      });
    }, () => true)
  );
  await clock.pass(25_000);
  assert.equal(started, 6, "5 originals + 1 spare");
  ac.abort();
  await Promise.allSettled(reads);
  assert.equal(started, 6, "aborting shared signal must not start any additional spares");
});

test("HTTP 429 headers suppress spares immediately even while the response body stalls", async (t) => {
  const clock = virtualClock(t);
  let listCalls = 0;
  let slowRefusal = false;
  const fetchImpl: FetchLike = async () => {
    listCalls += 1;
    if (slowRefusal) {
      slowRefusal = false;
      return {
        ok: false, status: 429,
        text: async () => {
          await new Promise((r) => setTimeout(r, 30_000));
          return "rate limited";
        },
      };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, result: [] }) };
  };
  const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "ADDR", fetchImpl, limit: 10, spareAfterMs: 25_000 });
  for (let i = 0; i < 10; i += 1) await observe(clock, fetcher);
  const before = listCalls;
  slowRefusal = true;
  const { outcome } = await observe(clock, fetcher);
  assert.ok(outcome.error !== undefined, "refused request must fail without a spare winning");
  assert.equal(listCalls - before, 1, "no spare sent after 429 headers");
});


test("recovery gap detection works regardless of response ordering", async (t) => {
  for (const recoveryDelayMs of [0, 300]) {
    const clock = virtualClock(t);
    let newest = 0;
    let stallOnce = false;
    let inRecovery = false;
    const makeRow = (slot: number) => ({ signature: "s" + slot, slot, err: null, blockTime: 1_700_000_000 + slot });
    const fetchImpl: FetchLike = async (_url, init) => {
      const body = JSON.parse(String(init.body));
      if (body.method === "getTransaction") {
        const sig = String(body.params[0]);
        const slot = Number(sig.slice(1));
        return {
          ok: true, status: 200,
          text: async () => JSON.stringify({
            jsonrpc: "2.0", id: body.id,
            result: { slot, blockTime: 1_700_000_000 + slot, transaction: { message: { accountKeys: [] } }, meta: { err: null, logMessages: null } },
          }),
        };
      }
      const limit = body.params[1]?.limit ?? 10;
      if (limit >= 1_000) {
        inRecovery = true;
        const recEnd = 79;
        const rows = Array.from({ length: Math.min(limit, recEnd) }, (_, i) => makeRow(recEnd - i));
        if (recoveryDelayMs > 0) await new Promise((r) => setTimeout(r, recoveryDelayMs));
        return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
      }
      if (stallOnce) {
        stallOnce = false;
        await new Promise((r) => setTimeout(r, 30_000));
      }
      const rows = Array.from({ length: Math.min(limit, newest) }, (_, i) => makeRow(newest - i));
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
    };
    const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "ADDR", fetchImpl, limit: 10, spareAfterMs: 25_000 });
    // Prime fast answers with slots 1..50
    for (let i = 1; i <= 10; i += 1) {
      newest = i * 5;
      await observe(clock, fetcher);
    }
    // Trigger a spare on list read
    stallOnce = true;
    newest = 60;
    await observe(clock, fetcher);
    // Advance to slot 99 so slots 80..89 are skipped between recovery (<=79) and ordinary page (90..99)
    newest = 99;
    let unknownGaps = 0;
    for (let i = 0; i < 4; i += 1) {
      const { outcome } = await observe(clock, fetcher);
      if (outcome.gaps) {
        unknownGaps += outcome.gaps.filter((g) => !("signature" in g) && g.slot === null).length;
      }
      await clock.pass(1_000);
    }
    assert.ok(inRecovery, "recovery must have fired for delay=" + recoveryDelayMs);
    assert.ok(unknownGaps >= 2, "missing slots 80..89 must produce recovery unknown loss gap beyond overrun for delay=" + recoveryDelayMs);
  }
});

test("delayed recovery with small cache avoids duplicate deliveries", async (t) => {
  const clock = virtualClock(t);
  let newest = 0;
  let stallOnce = false;
  const makeRow = (slot: number) => ({ signature: "d" + slot, slot, err: null, blockTime: 1_700_000_000 + slot });
  let recoveryCalls = 0;
  let ordinaryDuringRecovery = 0;
  let recoveryInFlight = false;
  const fetchImpl: FetchLike = async (_url, init) => {
    const body = JSON.parse(String(init.body));
    if (body.method === "getTransaction") {
      const sig = String(body.params[0]);
      const slot = Number(sig.slice(1));
      return {
        ok: true, status: 200,
        text: async () => JSON.stringify({
          jsonrpc: "2.0", id: body.id,
          result: { slot, blockTime: 1_700_000_000 + slot, transaction: { message: { accountKeys: [] } }, meta: { err: null, logMessages: null } },
        }),
      };
    }
    if (body.method !== "getSignaturesForAddress") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: null }) };
    }
    const limit = body.params[1]?.limit ?? 10;
    if (limit === 1_000) {
      recoveryCalls += 1;
      recoveryInFlight = true;
      const snap = newest;
      await new Promise((r) => setTimeout(r, 5_000));
      recoveryInFlight = false;
      const rows = Array.from({ length: Math.min(limit, snap) }, (_, i) => makeRow(snap - i));
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
    }
    if (recoveryInFlight) ordinaryDuringRecovery += 1;
    if (stallOnce) {
      stallOnce = false;
      await new Promise((r) => setTimeout(r, 30_000));
    }
    const rows = Array.from({ length: Math.min(limit, newest) }, (_, i) => makeRow(newest - i));
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
  };
  const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "ADDR", fetchImpl, limit: 10, remember: 40, spareAfterMs: 25_000 });
  const counts = new Map<string, number>();
  const record = (batch: readonly { signature: string }[] | undefined) => {
    for (const tx of batch ?? []) counts.set(tx.signature, (counts.get(tx.signature) ?? 0) + 1);
  };
  for (let i = 1; i <= 10; i += 1) {
    newest = i * 4;
    record((await observe(clock, fetcher)).outcome.delivered);
  }
  stallOnce = true;
  newest = 45;
  record((await observe(clock, fetcher)).outcome.delivered);
  // 4 intervening 10-row pages while recovery is delayed 5s
  for (let p = 1; p <= 6; p += 1) {
    newest = 45 + p * 10;
    record((await observe(clock, fetcher)).outcome.delivered);
    await clock.pass(1_500);
  }
  assert.ok(recoveryCalls >= 1, "recovery long list must have run");
  assert.ok(ordinaryDuringRecovery >= 1, "recovery must overlap ordinary polls");
  const dups = [...counts.entries()].filter(([, n]) => n > 1);
  assert.deepEqual(dups, [], "delayed recovery must not duplicate already-delivered signatures");
});

test("B1/B3/B4/B5: recovery respects older continuity, loss-row cap, oversized bounds, and abort/status invariants", async (t) => {
  const clock = virtualClock(t);
  // B4: oversized 12-row reply to 11-row request must not break subsequent 11-row spares
  let mode: "normal" | "oversized" | "stall-next" = "normal";
  let newest = 20;
  let spareCalls = 0;
  const makeRow = (slot: number) => ({ signature: "b" + slot, slot, err: null, blockTime: 1_700_000_000 + slot });
  const fetchImpl: FetchLike = async (_url, init) => {
    const body = JSON.parse(String(init.body));
    if (body.method === "getTransaction") {
      const slot = Number(String(body.params[0]).slice(1));
      return {
        ok: true, status: 200,
        text: async () => JSON.stringify({
          jsonrpc: "2.0", id: body.id,
          result: { slot, blockTime: 1_700_000_000 + slot, transaction: { message: { accountKeys: [] } }, meta: { err: null, logMessages: null } },
        }),
      };
    }
    if (body.method !== "getSignaturesForAddress") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: null }) };
    }
    const limit = body.params[1]?.limit ?? 10;
    if (limit === 1_000) {
      const rows = Array.from({ length: Math.min(limit, newest) }, (_, i) => makeRow(newest - i));
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
    }
    if (mode === "oversized") {
      mode = "normal";
      const rows = Array.from({ length: limit + 2 }, (_, i) => makeRow(newest - i));
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
    }
    if (mode === "stall-next") {
      mode = "normal";
      spareCalls += 1;
      await new Promise((r) => setTimeout(r, 300_000));
    }
    const rows = Array.from({ length: Math.min(limit, newest) }, (_, i) => makeRow(newest - i));
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
  };
  const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "ADDR", fetchImpl, limit: 10, spareAfterMs: 25_000 });
  for (let i = 0; i < 10; i += 1) {
    newest += 1;
    await observe(clock, fetcher);
  }
  newest += 1;
  mode = "oversized";
  await observe(clock, fetcher);
  newest += 1;
  mode = "stall-next";
  const stalled = await observe(clock, fetcher);
  assert.equal(spareCalls, 1);
  assert.ok(stalled.ms < 60_000, "oversized reply must not block 11-row spare: took " + stalled.ms + "ms");

  // B5: already-aborted queued poll must not mutate status/unknownIntervals
  const beforeStatus = fetcher.status();
  const ac = new AbortController();
  ac.abort(new Error("already aborted"));
  await assert.rejects(() => fetcher.fetchBatch(ac.signal));
  assert.deepEqual(fetcher.status(), beforeStatus);
});

test("B1: queued recovery signatures overlapping an ordinary page boundary do not emit false loss", async (t) => {
  const clock = virtualClock(t);
  let newest = 20;
  let stallOnce = false;
  let recEnd = 26;
  let recDone = false;
  const makeRow = (slot: number) => ({ signature: "o" + slot, slot, err: null, blockTime: 1_700_000_000 + slot });
  const fetchImpl: FetchLike = async (_url, init) => {
    const body = JSON.parse(String(init.body));
    if (body.method === "getTransaction") {
      const slot = Number(String(body.params[0]).slice(1));
      return {
        ok: true, status: 200,
        text: async () => JSON.stringify({
          jsonrpc: "2.0", id: body.id,
          result: { slot, blockTime: 1_700_000_000 + slot, transaction: { message: { accountKeys: [] } }, meta: { err: null, logMessages: null } },
        }),
      };
    }
    if (body.method !== "getSignaturesForAddress") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: null }) };
    }
    const limit = body.params[1]?.limit ?? 10;
    if (limit === 1_000) {
      recDone = true;
      const rows = Array.from({ length: recEnd }, (_, i) => makeRow(recEnd - i));
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
    }
    if (stallOnce) {
      stallOnce = false;
      await new Promise((r) => setTimeout(r, 30_000));
    }
    const rows = Array.from({ length: Math.min(limit, newest) }, (_, i) => makeRow(newest - i));
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
  };
  const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "ADDR", fetchImpl, limit: 10, spareAfterMs: 25_000 });
  for (let i = 1; i <= 10; i += 1) {
    newest = i * 2;
    await observe(clock, fetcher);
  }
  stallOnce = true;
  newest = 20;
  await observe(clock, fetcher);
  // Warm 10 fast reads so recovery runs and queues 21..26
  for (let i = 0; i < 12; i += 1) {
    await observe(clock, fetcher);
    if (recDone) break;
  }
  assert.ok(recDone, "recovery must have completed");
  // Now ordinary page covers 26..36 (11 rows, slot 26 at index 10 is already in older)
  newest = 36;
  const after = await observe(clock, fetcher);
  const slot26Loss = (after.outcome.gaps ?? []).filter((g) => !("signature" in g) && g.slot === 26);
  assert.deepEqual(slot26Loss, [], "slot 26 queued in older must not emit false fetch-expired loss");
});

test("B2: episodeDelivered retains recent deliveries beyond 2000 rows without duplicating on recovery", async (t) => {
  const clock = virtualClock(t);
  let newest = 0;
  let stallOnce = false;
  let slowMode = false;
  let recRan = false;
  const makeRow = (slot: number) => ({ signature: "e" + slot, slot, err: null, blockTime: 1_700_000_000 + slot });
  const fetchImpl: FetchLike = async (_url, init) => {
    const body = JSON.parse(String(init.body));
    if (body.method === "getTransaction") {
      const slot = Number(String(body.params[0]).slice(1));
      if (slowMode) await new Promise((r) => setTimeout(r, 6_000));
      return {
        ok: true, status: 200,
        text: async () => JSON.stringify({
          jsonrpc: "2.0", id: body.id,
          result: { slot, blockTime: 1_700_000_000 + slot, transaction: { message: { accountKeys: [] } }, meta: { err: null, logMessages: null } },
        }),
      };
    }
    if (body.method !== "getSignaturesForAddress") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: null }) };
    }
    const limit = body.params[1]?.limit ?? 10;
    if (limit === 1_000) {
      recRan = true;
      const rows = Array.from({ length: Math.min(limit, newest) }, (_, i) => makeRow(newest - i));
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
    }
    if (stallOnce) {
      stallOnce = false;
      await new Promise((r) => setTimeout(r, 30_000));
    }
    const rows = Array.from({ length: Math.min(limit, newest) }, (_, i) => makeRow(newest - i));
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
  };
  const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "ADDR", fetchImpl, limit: 10, remember: 40, spareAfterMs: 25_000 });
  const counts = new Map<string, number>();
  const record = (batch: readonly { signature: string }[] | undefined) => {
    for (const tx of batch ?? []) counts.set(tx.signature, (counts.get(tx.signature) ?? 0) + 1);
  };
  for (let i = 1; i <= 10; i += 1) { newest = i; record((await observe(clock, fetcher)).outcome.delivered); }
  stallOnce = true;
  newest = 15;
  record((await observe(clock, fetcher)).outcome.delivered);
  slowMode = true;
  // Deliver >2,020 signatures while provider stays slow so recovery waits
  for (let p = 0; p < 226; p += 1) {
    newest += 9;
    record((await observe(clock, fetcher)).outcome.delivered);
  }
  slowMode = false;
  for (let p = 0; p < 15; p += 1) {
    newest += 1;
    record((await observe(clock, fetcher)).outcome.delivered);
  }
  assert.ok(recRan, "recovery must have run after slow period");
  const dups = [...counts.entries()].filter(([, n]) => n > 1);
  assert.deepEqual(dups, [], "recent deliveries beyond 2000 must not duplicate on recovery");
});

test("B5: cancelling a poll mid-flight does not advance recovery boundary listedTo", async (t) => {
  const clock = virtualClock(t);
  let newest = 0;
  let stallOnce = false;
  let cancelOnTx11: AbortController | undefined;
  const makeRow = (slot: number) => ({ signature: "c" + slot, slot, err: null, blockTime: 1_700_000_000 + slot });
  const fetchImpl: FetchLike = async (_url, init) => {
    const body = JSON.parse(String(init.body));
    if (body.method === "getTransaction") {
      const slot = Number(String(body.params[0]).slice(1));
      if (slot === 11 && cancelOnTx11 !== undefined) {
        const ac = cancelOnTx11;
        cancelOnTx11 = undefined;
        ac.abort(new Error("mid-poll cancel"));
      }
      return {
        ok: true, status: 200,
        text: async () => JSON.stringify({
          jsonrpc: "2.0", id: body.id,
          result: { slot, blockTime: 1_700_000_000 + slot, transaction: { message: { accountKeys: [] } }, meta: { err: null, logMessages: null } },
        }),
      };
    }
    if (body.method !== "getSignaturesForAddress") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: null }) };
    }
    const limit = body.params[1]?.limit ?? 10;
    if (limit === 1_000) {
      const rows = Array.from({ length: Math.min(limit, newest) }, (_, i) => makeRow(newest - i));
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
    }
    if (stallOnce) {
      stallOnce = false;
      await new Promise((r) => setTimeout(r, 30_000));
    }
    const rows = Array.from({ length: Math.min(limit, newest) }, (_, i) => makeRow(newest - i));
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
  };
  const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "ADDR", fetchImpl, limit: 10, spareAfterMs: 25_000 });
  const delivered = new Set<string>();
  const add = (batch: readonly { signature: string }[] | undefined) => {
    for (const tx of batch ?? []) delivered.add(tx.signature);
  };
  for (let i = 1; i <= 10; i += 1) { newest = i; add((await observe(clock, fetcher)).outcome.delivered); }
  // Poll listing up to 20 gets cancelled during tx 11
  newest = 20;
  cancelOnTx11 = new AbortController();
  await assert.rejects(() => fetcher.fetchBatch(cancelOnTx11!.signal));
  // Next poll jumps to 30 with a spare; recovery must still reach back to slot 10 and recover 11..19
  stallOnce = true;
  newest = 30;
  add((await observe(clock, fetcher)).outcome.delivered);
  for (let i = 0; i < 20; i += 1) {
    add((await observe(clock, fetcher)).outcome.delivered);
  }
  for (let slot = 1; slot <= 30; slot += 1) {
    assert.ok(delivered.has("c" + slot), "slot " + slot + " must be recovered after mid-poll cancel");
  }
});

test("B5: cancelled poll newestSlot does not contaminate subsequent lagging poll recovery boundary", async (t) => {
  const clock = virtualClock(t);
  let newest = 0;
  let stallOnce = false;
  let cancelOnTx11: AbortController | undefined;
  const makeRow = (slot: number) => ({ signature: "l" + slot, slot, err: null, blockTime: 1_700_000_000 + slot });
  const fetchImpl: FetchLike = async (_url, init) => {
    const body = JSON.parse(String(init.body));
    if (body.method === "getTransaction") {
      const slot = Number(String(body.params[0]).slice(1));
      if (slot === 11 && cancelOnTx11 !== undefined) {
        const ac = cancelOnTx11;
        cancelOnTx11 = undefined;
        ac.abort(new Error("mid-poll cancel"));
      }
      return {
        ok: true, status: 200,
        text: async () => JSON.stringify({
          jsonrpc: "2.0", id: body.id,
          result: { slot, blockTime: 1_700_000_000 + slot, transaction: { message: { accountKeys: [] } }, meta: { err: null, logMessages: null } },
        }),
      };
    }
    if (body.method !== "getSignaturesForAddress") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: null }) };
    }
    const limit = body.params[1]?.limit ?? 10;
    if (limit === 1_000) {
      const rows = Array.from({ length: Math.min(limit, newest) }, (_, i) => makeRow(newest - i));
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
    }
    if (stallOnce) {
      stallOnce = false;
      await new Promise((r) => setTimeout(r, 30_000));
    }
    const rows = Array.from({ length: Math.min(limit, newest) }, (_, i) => makeRow(newest - i));
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
  };
  const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "ADDR", fetchImpl, limit: 10, spareAfterMs: 25_000 });
  const delivered = new Set<string>();
  const add = (batch: readonly { signature: string }[] | undefined) => {
    for (const tx of batch ?? []) delivered.add(tx.signature);
  };
  for (let i = 1; i <= 10; i += 1) { newest = i; add((await observe(clock, fetcher)).outcome.delivered); }
  // Cancel listing through slot 20 during tx 11
  newest = 20;
  cancelOnTx11 = new AbortController();
  await assert.rejects(() => fetcher.fetchBatch(cancelOnTx11!.signal));
  // Lagging provider lists only through slot 12
  newest = 12;
  add((await observe(clock, fetcher)).outcome.delivered);
  // Trigger spare listing through slot 30; recovery must still cover 13..19
  stallOnce = true;
  newest = 30;
  add((await observe(clock, fetcher)).outcome.delivered);
  for (let i = 0; i < 20; i += 1) {
    add((await observe(clock, fetcher)).outcome.delivered);
  }
  for (let slot = 1; slot <= 30; slot += 1) {
    assert.ok(delivered.has("l" + slot), "slot " + slot + " must be recovered after lagging poll");
  }
});

test("B5: delayed initial recovery does not commit cancelled poll newestSlot into listedTo", async (t) => {
  const clock = virtualClock(t);
  let newest = 0;
  let stallOnce = false;
  let delayFirstRecovery = true;
  let cancelOnTx11: AbortController | undefined;
  const makeRow = (slot: number) => ({ signature: "d" + slot, slot, err: null, blockTime: 1_700_000_000 + slot });
  const fetchImpl: FetchLike = async (_url, init) => {
    const body = JSON.parse(String(init.body));
    if (body.method === "getTransaction") {
      const slot = Number(String(body.params[0]).slice(1));
      if (slot === 11 && cancelOnTx11 !== undefined) {
        const ac = cancelOnTx11;
        cancelOnTx11 = undefined;
        ac.abort(new Error("mid-poll cancel"));
      }
      return {
        ok: true, status: 200,
        text: async () => JSON.stringify({
          jsonrpc: "2.0", id: body.id,
          result: { slot, blockTime: 1_700_000_000 + slot, transaction: { message: { accountKeys: [] } }, meta: { err: null, logMessages: null } },
        }),
      };
    }
    if (body.method !== "getSignaturesForAddress") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: null }) };
    }
    const limit = body.params[1]?.limit ?? 10;
    if (limit === 1_000) {
      const snapshotNewest = newest;
      if (delayFirstRecovery) {
        delayFirstRecovery = false;
        await new Promise((r) => setTimeout(r, 5_000));
      }
      const rows = Array.from({ length: Math.min(limit, snapshotNewest) }, (_, i) => makeRow(snapshotNewest - i));
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
    }
    if (stallOnce) {
      stallOnce = false;
      await new Promise((r) => setTimeout(r, 30_000));
    }
    const rows = Array.from({ length: Math.min(limit, newest) }, (_, i) => makeRow(newest - i));
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
  };
  const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "ADDR", fetchImpl, limit: 10, spareAfterMs: 25_000 });
  const delivered = new Set<string>();
  const add = (batch: readonly { signature: string }[] | undefined) => {
    for (const tx of batch ?? []) delivered.add(tx.signature);
  };
  // 1. Warm with 10 empty polls so listedTo stays undefined
  for (let i = 0; i < 10; i += 1) {
    add((await observe(clock, fetcher)).outcome.delivered);
  }
  // 2. Trigger spare through slot 10 (recovery delayed 5s)
  stallOnce = true;
  newest = 10;
  add((await observe(clock, fetcher)).outcome.delivered);
  // 3. Cancel next poll through slot 20 during tx 11 while delayed recovery is in flight
  newest = 20;
  cancelOnTx11 = new AbortController();
  await assert.rejects(() => fetcher.fetchBatch(cancelOnTx11!.signal));
  // 4. Advance virtual clock so delayed recovery settles after newestSlot=20
  await clock.pass(6_000);
  await clock.turn();
  // 5. Successful lagging poll through slot 12
  newest = 12;
  add((await observe(clock, fetcher)).outcome.delivered);
  // 6. Next spare through slot 30 must still recover slots 13..19
  stallOnce = true;
  newest = 30;
  add((await observe(clock, fetcher)).outcome.delivered);
  for (let i = 0; i < 20; i += 1) {
    add((await observe(clock, fetcher)).outcome.delivered);
  }
  for (let slot = 1; slot <= 30; slot += 1) {
    assert.ok(delivered.has("d" + slot), "slot " + slot + " must be recovered after delayed initial recovery");
  }
});


for (const delayedRecovery of [false, true]) {
  test("B5: cancelled poll does not create false fetch-expired loss gap (delayedRecovery=" + delayedRecovery + ")", async (t) => {
    const clock = virtualClock(t);
    let newest = 0;
    let stallOnce = false;
    let delayFirstRecovery = delayedRecovery;
    let cancelOnTx12: AbortController | undefined;
    const makeRow = (slot: number) => ({ signature: "g" + slot, slot, err: null, blockTime: 1_700_000_000 + slot });
    const fetchImpl: FetchLike = async (_url, init) => {
      const body = JSON.parse(String(init.body));
      if (body.method === "getTransaction") {
        const slot = Number(String(body.params[0]).slice(1));
        if (slot === 12 && cancelOnTx12 !== undefined) {
          const ac = cancelOnTx12;
          cancelOnTx12 = undefined;
          ac.abort(new Error("mid-poll cancel"));
        }
        return {
          ok: true, status: 200,
          text: async () => JSON.stringify({
            jsonrpc: "2.0", id: body.id,
            result: { slot, blockTime: 1_700_000_000 + slot, transaction: { message: { accountKeys: [] } }, meta: { err: null, logMessages: null } },
          }),
        };
      }
      if (body.method !== "getSignaturesForAddress") {
        return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: null }) };
      }
      const limit = body.params[1]?.limit ?? 10;
      if (limit === 1_000) {
        const snapshotNewest = newest;
        if (delayFirstRecovery) {
          delayFirstRecovery = false;
          await new Promise((r) => setTimeout(r, 5_000));
        }
        const rows = Array.from({ length: Math.min(limit, snapshotNewest) }, (_, i) => makeRow(snapshotNewest - i));
        return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
      }
      if (stallOnce) {
        stallOnce = false;
        await new Promise((r) => setTimeout(r, 30_000));
      }
      const rows = Array.from({ length: Math.min(limit, newest) }, (_, i) => makeRow(newest - i));
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
    };
    const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "ADDR", fetchImpl, limit: 10, spareAfterMs: 25_000 });
    const delivered = new Set<string>();
    const allLost: unknown[] = [];
    const record = (outcome: { delivered?: readonly { signature: string }[]; gaps?: readonly unknown[] }) => {
      for (const tx of outcome.delivered ?? []) delivered.add(tx.signature);
      for (const gap of outcome.gaps ?? []) allLost.push(gap);
    };
    // 1. Warm with 10 empty polls, then trigger spare recovery through slot 10
    for (let i = 0; i < 10; i += 1) record((await observe(clock, fetcher)).outcome);
    stallOnce = true;
    newest = 10;
    record((await observe(clock, fetcher)).outcome);
    // 2. Cancel next poll through slot 21 during tx 12
    newest = 21;
    cancelOnTx12 = new AbortController();
    await assert.rejects(() => fetcher.fetchBatch(cancelOnTx12!.signal));
    if (delayedRecovery) {
      await clock.pass(6_000);
      await clock.turn();
    }
    // 3. Complete successful polls through slots 12 and 21
    newest = 12;
    record((await observe(clock, fetcher)).outcome);
    newest = 21;
    record((await observe(clock, fetcher)).outcome);
    for (let i = 0; i < 5; i += 1) record((await observe(clock, fetcher)).outcome);
    for (let slot = 1; slot <= 21; slot += 1) {
      assert.ok(delivered.has("g" + slot), "slot " + slot + " must be delivered");
    }
    assert.deepEqual(allLost, [], "cancelled poll must not emit false fetch-expired loss gap");
  });
}

test("B3: retained rejected transaction poll still commits recovery page continuity without false gap", async (t) => {
  const clock = virtualClock(t);
  let newest = 0;
  let stallOnce = false;
  let failTxOnce = false;
  const makeRow = (slot: number) => ({ signature: "r" + slot, slot, err: null, blockTime: 1_700_000_000 + slot });
  const fetchImpl: FetchLike = async (_url, init) => {
    const body = JSON.parse(String(init.body));
    if (body.method === "getTransaction") {
      const slot = Number(String(body.params[0]).slice(1));
      if (failTxOnce) {
        failTxOnce = false;
        throw new Error("transient tx failure");
      }
      return {
        ok: true, status: 200,
        text: async () => JSON.stringify({
          jsonrpc: "2.0", id: body.id,
          result: { slot, blockTime: 1_700_000_000 + slot, transaction: { message: { accountKeys: [] } }, meta: { err: null, logMessages: null } },
        }),
      };
    }
    if (body.method !== "getSignaturesForAddress") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: null }) };
    }
    const limit = body.params[1]?.limit ?? 10;
    if (limit === 1_000) {
      const rows = Array.from({ length: Math.min(limit, newest) }, (_, i) => makeRow(newest - i));
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
    }
    if (stallOnce) {
      stallOnce = false;
      await new Promise((r) => setTimeout(r, 30_000));
    }
    const rows = Array.from({ length: Math.min(limit, newest) }, (_, i) => makeRow(newest - i));
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: rows }) };
  };
  const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "ADDR", fetchImpl, limit: 10, spareAfterMs: 25_000 });
  const delivered = new Set<string>();
  const allGaps: unknown[] = [];
  const record = (outcome: { delivered?: readonly { signature: string }[]; gaps?: readonly unknown[] }) => {
    for (const tx of outcome.delivered ?? []) delivered.add(tx.signature);
    for (const gap of outcome.gaps ?? []) allGaps.push(gap);
  };
  for (let i = 0; i < 10; i += 1) record((await observe(clock, fetcher)).outcome);
  stallOnce = true;
  newest = 10;
  record((await observe(clock, fetcher)).outcome);
  // Rejected intermediate page through 20 (retained via retainPending + keepPage)
  newest = 20;
  failTxOnce = true;
  await assert.rejects(() => fetcher.fetchBatch());
  // Subsequent page advances to 30; continuity must hold with zero false loss gaps
  newest = 30;
  for (let i = 0; i < 10; i += 1) record((await observe(clock, fetcher)).outcome);
  for (let slot = 1; slot <= 30; slot += 1) {
    assert.ok(delivered.has("r" + slot), "slot " + slot + " must be delivered");
  }
  assert.deepEqual(allGaps, [], "retained rejected page must not emit false loss gap");
});

test("B4: empty address throughout warm-up, spare, and recovery emits no false loss gap", async (t) => {
  const clock = virtualClock(t);
  let stallOnce = false;
  const fetchImpl: FetchLike = async (_url, init) => {
    const body = JSON.parse(String(init.body));
    if (body.method !== "getSignaturesForAddress") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: null }) };
    }
    const limit = body.params[1]?.limit ?? 10;
    if (limit !== 1_000 && stallOnce) {
      stallOnce = false;
      await new Promise((r) => setTimeout(r, 30_000));
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: [] }) };
  };
  const fetcher = createRpcFetcher({ url: "https://rpc.invalid", address: "ADDR", fetchImpl, limit: 10, spareAfterMs: 25_000 });
  const allGaps: unknown[] = [];
  for (let i = 0; i < 10; i += 1) {
    allGaps.push(...((await observe(clock, fetcher)).outcome.gaps ?? []));
  }
  stallOnce = true;
  for (let i = 0; i < 15; i += 1) {
    allGaps.push(...((await observe(clock, fetcher)).outcome.gaps ?? []));
  }
  assert.deepEqual(allGaps, [], "empty address recovery must not emit false loss gap");
});
