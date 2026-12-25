// Synthetic and offline: scripted transports, and one local HTTP server on 127.0.0.1.
// A request that runs out of time must be reported exactly like one whose connection broke.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { getEventListeners } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createRpcFetcher, getTransaction, RpcError, type FetchLike, type RpcFetcher } from "../src/fetcher.js";

const url = "https://rpc.example.invalid";
const TIMEOUT = 1_000;

type Failure = "reset" | "no-headers" | "no-body" | "deaf-no-headers" | "deaf-no-body";
type Row = { signature: string; slot: number };
interface Request { method: string; target: string; encoding: string | undefined }

const HANGS: readonly Failure[] = ["no-headers", "no-body", "deaf-no-headers", "deaf-no-body"];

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

function answer(rows: readonly Row[], window: readonly Row[], { method, target, encoding }: Request): unknown {
  if (method === "getSignaturesForAddress") {
    return [...window].reverse().map((row) => ({ ...row, blockTime: 100, err: null }));
  }
  if (method === "getBlock") {
    return { signatures: ["other", ...rows.filter((row) => row.slot === Number(target)).map((row) => row.signature)] };
  }
  if (encoding === "base64") return { transaction: [Buffer.from([0x81, 1, 0, 16]).toString("base64"), "base64"] };
  return {
    slot: rows.find((row) => row.signature === target)!.slot, blockTime: 100,
    transaction: { message: { accountKeys: ["A"] } }, meta: { err: null },
  };
}

/** A node whose requests fail as `fail` says. A "deaf" transport also ignores the abort. */
function node(respond: (request: Request) => unknown, fail: (request: Request) => Failure | undefined) {
  const hung: AbortSignal[] = [];
  const fetchImpl: FetchLike = async (_url, init) => {
    const { method, params } = JSON.parse(init.body) as { method: string; params: [string | number, { encoding?: string }] };
    const request = { method, target: String(params[0]), encoding: params[1].encoding };
    const failure = fail(request);
    if (failure === "reset") throw new TypeError("synthetic connection reset");
    const text = JSON.stringify({ jsonrpc: "2.0", id: 1, result: respond(request) });
    if (failure === undefined) return { ok: true, status: 200, text: async () => text };
    const signal = init.signal;
    assert.ok(signal, "a request with a deadline can be aborted");
    hung.push(signal);
    const never = () => new Promise<never>((_, reject) => {
      if (!failure.startsWith("deaf")) signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    return failure.endsWith("no-headers") ? never() : { ok: true, status: 200, text: never };
  };
  return { fetchImpl, hung };
}

const turn = () => new Promise<void>((resolve) => { setImmediate(resolve); });

/** Everything a caller can see of one poll. */
async function observe(fetcher: RpcFetcher, signal: AbortSignal, tick: () => void) {
  let seen: unknown;
  void fetcher.fetchBatch(signal).then((batch) => {
    seen = { delivered: batch.map((transaction) => ({ ...transaction })), gaps: batch.historyGaps };
  }, (error: unknown) => {
    assert.ok(error instanceof RpcError);
    seen = { message: error.message, error: error.toJSON(), gaps: error.historyGaps };
  });
  for (let waits = 0; seen === undefined; waits += 1) {
    assert.ok(waits < 200, "a poll ends once its deadlines have passed");
    await turn();
    if (seen === undefined) tick();
  }
  return { seen, status: fetcher.status(), count: fetcher.seen() };
}

test("a timed-out request is indistinguishable from a reset connection, over random histories", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const totals = { hung: 0, delivered: 0, rejected: 0, gaps: 0 };
  for (let seed = 1; seed <= 40; seed += 1) {
    const next = random(seed);
    const rows: Row[] = [];
    let window: Row[] = [];
    // One plan for both nodes: whether the nth request of a kind for a target fails, and how it hangs.
    const plan = new Map<string, Failure | undefined>();
    const planned = (counts: Map<string, number>, request: Request) => {
      const name = [request.method, request.encoding, request.target].join(":");
      const nth = (counts.get(name) ?? 0) + 1;
      counts.set(name, nth);
      const key = name + ":" + nth;
      if (!plan.has(key)) plan.set(key, next() < 0.2 ? HANGS[Math.floor(next() * HANGS.length)] : undefined);
      return plan.get(key);
    };
    const [resetCounts, hangCounts] = [new Map<string, number>(), new Map<string, number>()];
    const respond = (request: Request) => answer(rows, window, request);
    const resets = node(respond, (request) => planned(resetCounts, request) && "reset");
    const hangs = node(respond, (request) => planned(hangCounts, request));
    // The shared metadata deadline is far away, so a stalled block read ends by its own deadline.
    const options = { url, address: "ADDR", metadataTimeoutMs: 1_000 * TIMEOUT, versionSampleEvery: 2,
      maxUnresolved: 1 + Math.floor(next() * 12) };
    const reference = createRpcFetcher({ ...options, fetchImpl: resets.fetchImpl });
    const timed = createRpcFetcher({ ...options, fetchImpl: hangs.fetchImpl, requestTimeoutMs: TIMEOUT });
    const caller = new AbortController();
    for (let poll = 0; poll < 6; poll += 1) {
      for (let added = Math.floor(next() * 5); added > 0; added -= 1) {
        rows.push({ signature: "s" + rows.length, slot: 10 + rows.length - Math.floor(next() * 2) });
      }
      window = rows.slice(-8);
      const expected = await observe(reference, caller.signal, () => assert.fail("a reset never waits"));
      const actual = await observe(timed, caller.signal, () => t.mock.timers.tick(TIMEOUT));
      assert.deepEqual(actual, expected, "seed " + seed + ", poll " + poll);
      const seen = actual.seen as { delivered?: unknown[]; gaps?: unknown[] };
      totals.delivered += seen.delivered?.length ?? 0;
      totals.rejected += seen.delivered === undefined ? 1 : 0;
      totals.gaps += seen.gaps?.length ?? 0;
      assert.ok(hangs.hung.every((signal) => signal.aborted), "a stalled request releases its connection");
      assert.equal(getEventListeners(caller.signal, "abort").length, 0, "nothing stays on the caller's signal");
    }
    totals.hung += hangs.hung.length;
  }
  // The generator really reached each outcome.
  for (const [name, total] of Object.entries(totals)) assert.ok(total > 30, name + ": " + total);
});

test("cancelling a stalled request keeps the caller's reason and spends no attempt", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const method of ["getSignaturesForAddress", "getTransaction"]) {
    for (const failure of ["no-headers", "no-body"] as const) {
      const rows = [{ signature: "a", slot: 10 }, { signature: "b", slot: 11 }];
      let stalled = true;
      const { fetchImpl, hung } = node((request) => answer(rows, rows, request),
        (request) => stalled && request.method === method ? failure : undefined);
      const fetcher = createRpcFetcher({ url, address: "ADDR", fetchImpl, requestTimeoutMs: TIMEOUT });
      const caller = new AbortController();
      const poll = fetcher.fetchBatch(caller.signal);
      while (hung.length === 0) await turn();
      const reason = new Error("synthetic shutdown");
      caller.abort(reason);
      await assert.rejects(poll, (error: unknown) => error === reason);
      assert.ok(hung.every((signal) => signal.aborted));
      assert.deepEqual(fetcher.status(), { unresolved: 0, expired: 0, unknownIntervals: [], unknownExtent: true });
      stalled = false;
      const batch = await fetcher.fetchBatch();
      assert.deepEqual(batch.map((transaction) => transaction.signature), ["a", "b"]);
      assert.equal(batch.historyGaps, undefined);
    }
  }
});

test("a body that trickles forever over real HTTP fails the poll and closes the connection", { timeout: 30_000 }, async () => {
  let closed!: () => void;
  const released = new Promise<void>((resolve) => { closed = resolve; });
  const trickle = (response: ServerResponse) => {
    response.writeHead(200, { "content-type": "application/json" });
    const timer = setInterval(() => response.write(" "), 5);
    response.on("close", () => { clearInterval(timer); closed(); });
  };
  const server = createServer((_request, response) => trickle(response));
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  try {
    const fetcher = createRpcFetcher({
      url: "http://127.0.0.1:" + (server.address() as AddressInfo).port, address: "ADDR",
      fetchImpl: (target, init) => fetch(target, init), requestTimeoutMs: 200,
    });
    await assert.rejects(fetcher.fetchBatch(), (error: unknown) =>
      error instanceof RpcError && error.message.startsWith("transport failure"));
    await released;
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("a stalled body is let go even when a major GC ran during the stall", () => {
  const fetcherModule = new URL("../src/fetcher.js", import.meta.url).href;
  // Node's fetch loses its abort signal to such a GC. Each case prints how the poll ended, and only
  // once the server has seen the connection close. A connection that stays open prints "open".
  const program = `
    import { createServer } from "node:http";
    import { setTimeout as sleep } from "node:timers/promises";
    const { createRpcFetcher } = await import(process.argv[1]);
    for (const end of ["deadline", "cancel"]) for (const kind of ["half", "trickle"]) {
      let closed;
      const released = new Promise((resolve) => { closed = resolve; });
      const server = createServer((request, response) => {
        response.writeHead(200, { "content-type": "application/json" });
        response.write('{"jsonrpc":');
        const timer = kind === "trickle" ? setInterval(() => response.write(" "), 5) : undefined;
        response.on("close", () => { clearInterval(timer); closed(); });
      });
      await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
      let answered;
      const headers = new Promise((resolve) => { answered = resolve; });
      const fetcher = createRpcFetcher({
        url: "http://127.0.0.1:" + server.address().port, address: "ADDR",
        requestTimeoutMs: end === "deadline" ? 1000 : 60000,
        fetchImpl: async (url, init) => { const response = await fetch(url, init); answered(); return response; },
      });
      const caller = new AbortController();
      const poll = fetcher.fetchBatch(caller.signal).then(() => "batch", (error) => error.message.split(" (")[0]);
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
    "deadline half transport failure", "deadline trickle transport failure",
    "cancel half synthetic shutdown", "cancel trickle synthetic shutdown",
  ]);
});

test("a body read under a deadline is the text the transport's own text() gives", async () => {
  const outcome = (bytes: Uint8Array | null, cuts: readonly number[], broken: boolean, requestTimeoutMs?: number) => {
    const body = bytes && new ReadableStream<Uint8Array>({
      start(controller) {
        let from = 0;
        for (const to of [...cuts, bytes.length]) { controller.enqueue(bytes.slice(from, to)); from = to; }
        if (broken) controller.error(new TypeError("synthetic reset"));
        else controller.close();
      },
    });
    return getTransaction({ url, signature: "a", requestTimeoutMs, fetchImpl: async () => new Response(body) })
      .then((value) => ({ value }), (error: unknown) => {
        assert.ok(error instanceof RpcError);
        return { message: error.message, error: error.toJSON() };
      });
  };
  const envelope = (log: string) => Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {
    slot: 1, blockTime: null, transaction: { message: { accountKeys: ["A"] } }, meta: { err: null, logMessages: [log] },
  } }));
  const text = envelope("å € 🐕 \ufeff");
  const invalid = envelope("@@@@");
  invalid.set([0xf0, 0x9f, 0xc3, 0xff], invalid.indexOf("@@@@"));
  const bodies = [text, invalid, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), text]),
    Buffer.concat([text, Buffer.from([0xf0, 0x9f])]), text.subarray(0, 60), Buffer.alloc(0), null];
  const next = random(7);
  let read = 0;
  for (const bytes of bodies) {
    for (let round = 0; round < 60; round += 1) {
      const size = bytes?.length ?? 0;
      const cuts = Array.from({ length: Math.floor(next() * 12) }, () => Math.floor(next() * (size + 1))).sort((a, b) => a - b);
      const broken = next() < 0.1;
      const actual = await outcome(bytes, cuts, broken, 60_000);
      assert.deepEqual(actual, await outcome(bytes, cuts, broken));
      if ("value" in actual) read += 1;
    }
  }
  assert.ok(read > 100, "most whole bodies were read: " + read);
});

test("the shipped fetcher script gives a provider that never answers 15 seconds", () => {
  const script = new URL("../../../../scripts/fetcher-rpc.mjs", import.meta.url).href;
  // Record the delay and let it pass at once.
  const program = `
    const later = globalThis.setTimeout;
    const delays = [];
    globalThis.setTimeout = (callback, ms) => { delays.push(ms); return later(callback, 0); };
    globalThis.fetch = () => new Promise(() => {});
    const { fetchBatch } = await import(process.argv[1]);
    const error = await fetchBatch(new AbortController().signal).then(() => null, (reason) => reason);
    console.log(JSON.stringify({ delays, name: error?.name, detail: error?.toJSON() }));
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "--eval", program, script], {
    env: { BARK_RPC_URL: "http://localhost:8899", BARK_ADDRESS: "11111111111111111111111111111111" },
    encoding: "utf8", timeout: 20_000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout),
    { delays: [15_000], name: "RpcError", detail: { code: 0, status: null, host: "localhost:8899" } });
});

test("requestTimeoutMs refuses delays a timer cannot hold", () => {
  const { fetchImpl } = node(() => [], () => undefined);
  for (const requestTimeoutMs of [0, -1, 1.5, Number.NaN, Infinity, 2_147_483_648]) {
    assert.throws(() => createRpcFetcher({ url, address: "ADDR", fetchImpl, requestTimeoutMs }),
      { name: "RangeError", message: "requestTimeoutMs must be a positive integer timer delay" });
  }
  for (const requestTimeoutMs of [undefined, 1, 2_147_483_647]) {
    createRpcFetcher({ url, address: "ADDR", fetchImpl, requestTimeoutMs });
  }
});
