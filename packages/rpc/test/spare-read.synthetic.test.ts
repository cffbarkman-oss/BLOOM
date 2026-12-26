// Synthetic and offline: scripted transports on a virtual clock, and local HTTP on 127.0.0.1.
// A spare copy may only make a stalled read end sooner. The read itself must behave as without one.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { getEventListeners } from "node:events";
import { test, type TestContext } from "node:test";
import { createRpcFetcher, RpcError, type FetchLike, type RpcFetcher } from "../src/fetcher.js";
import { createSpareRead } from "../src/spare-read.js";

const url = "https://rpc.example.invalid";
const SPARE_AFTER = 15_000;
/** When the scripted transport gives up on a silent request, like Node's fetch. */
const GIVE_UP = 300_000;

type Row = { signature: string; slot: number };
type Fate = { after: number; how: "answer" | "null" | "reset" | "hang" };
interface Request { method: string; target: string; encoding: string | undefined; spare: boolean; nth: number }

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
  const respond = ({ method, target, encoding }: Request): unknown => {
    if (method === "getSignaturesForAddress") return [...window()].reverse().map((row) => ({ ...row, blockTime: 100, err: null }));
    if (method === "getBlock") return { signatures: ["other", ...window().filter((row) => row.slot === Number(target)).map((row) => row.signature)] };
    if (encoding === "base64") return { transaction: [Buffer.from([0x81, 1, 0, 16]).toString("base64"), "base64"] };
    return { slot: Number(target.split("@")[1]), blockTime: 100, transaction: { message: { accountKeys: ["A"] } }, meta: { err: null } };
  };
  const fetchImpl: FetchLike = async (_url, init) => {
    const { method, params } = JSON.parse(init.body) as { method: string; params: [string | number, { encoding?: string }] };
    const target = String(params[0]);
    const encoding = params[1].encoding;
    const key = [method, encoding, target].join(":");
    const spare = (open.get(key) ?? 0) > 0;
    const count = key + ":" + spare;
    counts.set(count, (counts.get(count) ?? 0) + 1);
    const request = { method, target, encoding, spare, nth: counts.get(count)!, at: clock.now(), closed: false };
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
        timer = setTimeout(() => how === "answer" || how === "null" ? resolve() : reject(new TypeError("synthetic " + how)),
          how === "hang" ? GIVE_UP : after);
      });
    } finally {
      clearTimeout(timer);
      init.signal?.removeEventListener("abort", abort);
      open.set(key, open.get(key)! - 1);
    }
    const text = JSON.stringify({ jsonrpc: "2.0", id: 1, result: how === "null" ? null : respond(request) });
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

test("while no spare answers, every poll is exactly the poll without spares, over random histories", async (t) => {
  const clock = virtualClock(t);
  const totals = { delivered: 0, rejected: 0, expired: 0, spares: 0, slow: 0 };
  for (let seed = 1; seed <= 60; seed += 1) {
    const next = random(seed);
    let window: Row[] = [];
    let made = 0;
    const plan = new Map<string, Fate>();
    const planned = (request: Request): Fate => {
      const key = [request.method, request.encoding, request.target, request.nth].join(":");
      if (!plan.has(key)) {
        const roll = next();
        plan.set(key, roll < 0.1 ? HANG : { after: Math.floor(next() * (next() < 0.3 ? 100_000 : 500)),
          how: roll < 0.2 ? "reset" : roll < 0.3 && request.encoding === "json" ? "null" : "answer" });
      }
      return plan.get(key)!;
    };
    // Every way a spare can be useless.
    const useless = (request: Request): Fate => {
      totals.spares += 1;
      const roll = next();
      return roll < 0.4 ? HANG : { after: Math.floor(next() * 20_000),
        how: roll < 0.7 || request.method === "getSignaturesForAddress" ? "reset" : "null" };
    };
    const options = { url, address: "ADDR", versionSampleEvery: 3, maxUnresolved: 1 + Math.floor(next() * 12) };
    const plain = node(clock, () => window, (request) => request.spare ? assert.fail("no spares here") : planned(request));
    const spared = node(clock, () => window, (request) => request.spare ? useless(request) : planned(request));
    const reference = createRpcFetcher({ ...options, fetchImpl: plain.fetchImpl });
    const subject = createRpcFetcher({ ...options, fetchImpl: spared.fetchImpl, spareAfterMs: SPARE_AFTER });
    const caller = new AbortController();
    for (let poll = 0; poll < 8; poll += 1) {
      const added = rowsFrom(made, Math.floor(next() * 5));
      made += added.length;
      window = [...window, ...added].slice(-8);
      const expected = await observe(clock, reference, caller.signal);
      const actual = await observe(clock, subject, caller.signal);
      assert.deepEqual(actual, expected, "seed " + seed + ", poll " + poll);
      totals.delivered += expected.outcome.delivered?.length ?? 0;
      totals.rejected += "message" in expected.outcome ? 1 : 0;
      totals.slow += expected.ms > SPARE_AFTER ? 1 : 0;
      assert.equal(getEventListeners(caller.signal, "abort").length, 0, "nothing stays on the caller's signal");
      assert.equal(clock.timers(), 0, "no timer outlives a poll");
    }
    totals.expired += reference.status().expired;
    assert.deepEqual(spared.log.filter((request) => !request.spare).map(({ at: _, ...request }) => request),
      plain.log.map(({ at: _, ...request }) => request), "the same reads are sent");
    assert.ok(spared.totals.most <= 6, "at most one spare beside the five reads: " + spared.totals.most);
  }
  // The generator really reached each outcome.
  for (const [name, total] of Object.entries(totals)) assert.ok(total > 30, name + ": " + total);
});

test("with a provider that comes back, spares deliver all that plain reads deliver, and never later", async (t) => {
  const clock = virtualClock(t);
  const totals = { late: 0, expired: 0, saved: 0 };
  for (let seed = 1; seed <= 120; seed += 1) {
    const next = random(1_000 + seed);
    const window = rowsFrom(0, next() < 0.3 ? 1 : 1 + Math.floor(next() * 10));
    // Requests sent during an outage never get an answer. All others take that target's own time.
    const from = next() < 0.5 ? 0 : Math.floor(next() * 5_000);
    const outage = { from, to: from + Math.floor(next() * (next() < 0.5 ? 60_000 : 1_400_000)), lists: next() < 0.5 };
    const times = new Map(window.map((row) => [row.signature, Math.floor(next() * (next() < 0.3 ? 60_000 : 500))]));
    const run = async (spareAfterMs?: number) => {
      const start = clock.now();
      const { fetchImpl } = node(clock, () => window, ({ method, target }) => {
        const at = clock.now() - start;
        const down = at >= outage.from && at < outage.to && (outage.lists || method !== "getSignaturesForAddress");
        return down ? HANG : { after: times.get(target) ?? 100, how: "answer" };
      });
      const fetcher = createRpcFetcher({ url, address: "ADDR", fetchImpl, spareAfterMs });
      const deliveredAt = new Map<string, number>();
      for (let poll = 0; poll < 14; poll += 1) {
        const { outcome } = await observe(clock, fetcher);
        for (const { signature } of outcome.delivered ?? []) deliveredAt.set(signature, clock.now() - start);
        await clock.pass(3_000);
      }
      return { deliveredAt, expired: fetcher.status().expired };
    };
    const plain = await run();
    const spared = await run(SPARE_AFTER);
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
  for (const method of ["getSignaturesForAddress", "getTransaction"]) {
    const { fetchImpl, log } = node(clock, () => rowsFrom(0, 2),
      (request) => request.method === method && request.encoding !== "base64" && !request.spare && request.nth === 1 ? HANG : FAST);
    const fetcher = createRpcFetcher({ url, address: "ADDR", fetchImpl, spareAfterMs: SPARE_AFTER });
    const { outcome, status, ms } = await observe(clock, fetcher);
    assert.equal(outcome.delivered?.length, 2);
    assert.equal(outcome.gaps, undefined);
    assert.equal(status.unresolved + status.expired, 0);
    assert.ok(ms >= SPARE_AFTER && ms < 2 * SPARE_AFTER + 2_000, String(ms));
    assert.ok(log.filter((request) => request.spare).length >= 1);
    assert.ok(log[method === "getTransaction" ? 1 : 0]!.closed, "the stalled connection is closed");
  }
});

test("a slow provider is learned: ten reads of 16 s get one spare, not ten", async (t) => {
  const clock = virtualClock(t);
  const slow = (request: Request): Fate => request.encoding === "json" ? { after: 16_000, how: "answer" } : FAST;
  const { fetchImpl, log } = node(clock, () => rowsFrom(0, 10), slow);
  const { outcome } = await observe(clock, createRpcFetcher({ url, address: "ADDR", fetchImpl, spareAfterMs: SPARE_AFTER }));
  assert.equal(outcome.delivered?.length, 10);
  assert.equal(log.filter((request) => request.spare).length, 1);
});

test("during a long outage spares become rarer, and the read fails when its transport gives up", async (t) => {
  const clock = virtualClock(t);
  const { fetchImpl, log } = node(clock, () => rowsFrom(0, 1), (request) => request.encoding === "json" ? HANG : FAST);
  const { outcome, ms } = await observe(clock, createRpcFetcher({ url, address: "ADDR", fetchImpl, spareAfterMs: SPARE_AFTER }));
  const reads = log.filter((request) => request.encoding === "json");
  assert.deepEqual(reads.map((read) => read.at - reads[0]!.at), [0, 15_000, 45_000, 90_000, 180_000]);
  assert.equal(ms, 100 + GIVE_UP);
  assert.deepEqual(outcome.gaps, [{ signature: "s0@10", slot: 10, reason: "fetch-unavailable", attempts: 1 }]);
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
      return new Response(lists === 1 ? new ReadableStream<Uint8Array>({ pull }, { highWaterMark: 0 }) : padded);
    };
    const { outcome } = await observe(clock, createRpcFetcher({ url, address: "ADDR", fetchImpl, spareAfterMs: SPARE_AFTER }));
    assert.deepEqual(outcome, { delivered: [], gaps: undefined });
    assert.equal(lists - 1, spares, "chunks of " + chunk);
    await clock.pass(100_000);
  }
});

test("cancelling a stalled read keeps the caller's reason, stops its spare and spends no attempt", async (t) => {
  const clock = virtualClock(t);
  for (const method of ["getSignaturesForAddress", "getTransaction"]) {
    for (const wait of [5_000, 20_000, 40_000]) {
      let stalled = true;
      const { fetchImpl, log } = node(clock, () => rowsFrom(0, 2), (request) => stalled && request.method === method ? HANG : FAST);
      const fetcher = createRpcFetcher({ url, address: "ADDR", fetchImpl, spareAfterMs: SPARE_AFTER });
      const caller = new AbortController();
      const poll = fetcher.fetchBatch(caller.signal);
      const reason = new Error("synthetic shutdown");
      const rejected = assert.rejects(poll, (error: unknown) => error === reason);
      await clock.pass(wait);
      caller.abort(reason);
      await rejected;
      assert.equal(clock.timers(), 0);
      assert.ok(log.filter((request) => request.method === method).every((request) => request.closed));
      assert.deepEqual(fetcher.status(), { unresolved: 0, expired: 0, unknownIntervals: [], unknownExtent: true });
      stalled = false;
      const { outcome } = await observe(clock, fetcher);
      assert.ok(outcome.delivered?.length === 2 && outcome.gaps === undefined);
    }
  }
});

test("a cancelled read lets go of the spare even when its transport ignores the abort", async (t) => {
  const clock = virtualClock(t);
  const read = createSpareRead(SPARE_AFTER);
  const caller = new AbortController();
  let deaf = 0;
  void read(caller.signal, () => { deaf += 1; return new Promise<never>(() => {}); });
  await clock.pass(SPARE_AFTER);
  assert.equal(deaf, 2);
  caller.abort();
  assert.equal(clock.timers(), 0);
  let sent = 0;
  const other = read(undefined, () => { sent += 1; return sent === 1 ? new Promise<string>(() => {}) : Promise.resolve("spare"); });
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
        if (requests > 1) { response.end('{"jsonrpc":"2.0","id":1,"result":[]}'); return; }
        response.write('{"jsonrpc":');
        const timer = kind === "trickle" ? setInterval(() => response.write(" "), 5) : undefined;
        response.on("close", () => { clearInterval(timer); closed(); });
      });
      await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
      let answered;
      const headers = new Promise((resolve) => { answered = resolve; });
      const fetcher = createRpcFetcher({
        url: "http://127.0.0.1:" + server.address().port, address: "ADDR",
        spareAfterMs: end === "spare" ? 1000 : 60000,
        fetchImpl: async (url, init) => { const response = await fetch(url, init); answered(); return response; },
      });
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

test("the shipped fetcher script sends a spare after 15 seconds", () => {
  const script = new URL("../../../../scripts/fetcher-rpc.mjs", import.meta.url).href;
  const program = `
    const delays = [];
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
  assert.deepEqual(JSON.parse(result.stdout), { delays: [15_000], requests: 1 });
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
