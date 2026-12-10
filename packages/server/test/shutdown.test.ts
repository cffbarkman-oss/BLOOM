import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileEventStore, startScheduler } from "@bark/runner";
import { createServer } from "../src/server.js";
import { closeGracefully } from "../src/shutdown.js";

function store(): FileEventStore {
  return new FileEventStore(join(mkdtempSync(join(tmpdir(), "bark-shutdown-")), "e.jsonl"));
}

async function listen(server: ReturnType<typeof createServer>): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  return "http://127.0.0.1:" + address.port;
}

test("shutdown stops the indexer before draining", async () => {
  const calls: string[] = [];
  const server = createServer({ store: store() });
  const base = await listen(server);

  const result = await closeGracefully(server, {
    indexer: {
      stop: async () => {
        calls.push("stop");
      },
    },
    timeoutMs: 1_000,
  });

  assert.deepEqual(calls, ["stop"]);
  assert.equal(result.stoppedIndexer, true);
  assert.equal(result.drained, true);
  await assert.rejects(fetch(base + "/health"));
});

test("shutdown without an indexer reports that it stopped none", async () => {
  const server = createServer({ store: store() });
  await listen(server);
  const result = await closeGracefully(server, { timeoutMs: 1_000 });
  assert.equal(result.stoppedIndexer, false);
  assert.equal(result.drained, true);
});

test("in-flight count is zero at rest and the hook exists", async () => {
  const server = createServer({ store: store() });
  await listen(server);
  const inFlight = (server as unknown as { inFlight?: () => number }).inFlight;
  assert.equal(typeof inFlight, "function");
  assert.equal(inFlight!(), 0);
  await closeGracefully(server, { timeoutMs: 1_000 });
});

test("a drain that cannot finish reports not-drained instead of hanging", async () => {
  const server = createServer({ store: store() });
  await listen(server);
  // pretend a request is stuck: the deadline must still end the shutdown
  Object.defineProperty(server, "inFlight", { value: () => 1, enumerable: false });
  const startedAt = Date.now();
  const result = await closeGracefully(server, { timeoutMs: 50, sleep: async () => {} });
  assert.equal(result.drained, false);
  assert.ok(Date.now() - startedAt < 2_000, "returned promptly rather than waiting forever");
});

/** Drive promise timers without relying on wall-clock delays or busy polling. */
function clock() {
  let now = 0;
  const sleepers: { at: number; wake: () => void }[] = [];
  return {
    now: () => now,
    sleep: (ms: number) => new Promise<void>((wake) => sleepers.push({ at: now + ms, wake })),
    async advanceTo(ms: number): Promise<void> {
      now = ms;
      for (const sleeper of sleepers) {
        if (sleeper.at <= now) sleeper.wake();
      }
      // Let the resulting promise continuations finish before the assertions.
      await new Promise<void>((resolve) => setImmediate(resolve));
    },
  };
}

function stubServer(calls: string[], hung = false) {
  let finishClose: (() => void) | undefined;
  const server = {
    close: (callback: () => void) => {
      calls.push("close");
      finishClose = callback;
      if (!hung) callback();
    },
    closeIdleConnections: () => { calls.push("idle"); },
    closeAllConnections: () => { calls.push("force"); },
  } as unknown as ReturnType<typeof createServer>;
  return { server, finish: () => finishClose?.() };
}

test("shutdown bounds an unresolved indexer stop and stops accepting promptly", async () => {
  const time = clock();
  const calls: string[] = [];
  const { server } = stubServer(calls);
  let release!: () => void;
  let signal: AbortSignal | undefined;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const options = {
    timeoutMs: 10, now: time.now, sleep: time.sleep,
    indexer: { stop: (deadline?: AbortSignal) => { calls.push("stop"); signal = deadline; return pending; } },
  };
  let result: unknown;
  const shutdown = closeGracefully(server, options).then((value) => { result = value; });
  try {
    assert.deepEqual([...calls], ["stop", "close", "idle"]);
    await time.advanceTo(0); // flush the immediate HTTP close before the clock reaches the deadline
    await time.advanceTo(10);
    assert.deepEqual(calls, ["stop", "close", "idle"]);
    assert.deepEqual(result, { drained: true, waitedMs: 10, stoppedIndexer: false, indexerStatus: "timed-out" });
    assert.equal(signal?.aborted, true);
  } finally {
    release();
    await time.advanceTo(100);
    await shutdown;
  }
});

test("a slow indexer and a hung HTTP close share the same deadline", async () => {
  const time = clock();
  const calls: string[] = [];
  const { server, finish } = stubServer(calls, true);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const options = {
    timeoutMs: 10, now: time.now, sleep: time.sleep,
    indexer: { stop: () => { calls.push("stop"); return pending; } },
  };
  let result: unknown;
  const shutdown = closeGracefully(server, options).then((value) => { result = value; });
  try {
    await time.advanceTo(8);
    release();
    await time.advanceTo(8);
    await time.advanceTo(10);
    assert.deepEqual(result, { drained: false, waitedMs: 10, stoppedIndexer: true, indexerStatus: "stopped" });
    assert.deepEqual(calls, ["stop", "close", "idle", "force"]);
  } finally {
    release();
    await time.advanceTo(100);
    finish();
    await shutdown;
  }
});

test("indexer stop failure does not prevent HTTP shutdown", async () => {
  for (const stop of [
    () => { throw new Error("fixture failure"); },
    async () => { throw new Error("fixture failure"); },
  ]) {
    const calls: string[] = [];
    const { server } = stubServer(calls);
    const result = await closeGracefully(server, { indexer: { stop } });
    assert.equal(result.drained, true);
    assert.equal(result.stoppedIndexer, false);
    assert.equal("indexerStatus" in result && result.indexerStatus, "failed");
    assert.deepEqual(calls, ["close", "idle"]);
  }
});

test("AUD-015: stopping a real scheduler during failed append backoff is not a successful shutdown", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "bark-shutdown-synthetic-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "events.synthetic.jsonl");
  const events = new FileEventStore(file);
  mkdirSync(file); // append cannot succeed
  let backoff!: () => void;
  const sleeping = new Promise<void>((resolve) => { backoff = resolve; });
  const record = {
    synthetic: true,
    signature: "fixture-unpersisted",
    slot: 17,
    blockTime: 1_700_000_000,
    transaction: { message: { accountKeys: ["fixture-mint"] } },
    meta: { err: null },
  };
  const indexer = startScheduler({
    store: events,
    source: "pumpfun",
    intervalMs: 10,
    fetchBatch: async () => [record],
    decode: () => [{ mint: "fixture-mint", price: 1, baseSize: 1n, quoteSize: 1n }],
    sleep: () => { backoff(); return new Promise<void>(() => {}); },
  });
  await sleeping;
  assert.equal(indexer.status().runs, 0);
  assert.equal(indexer.status().failures, 1);
  const { server } = stubServer([]);
  const time = clock();
  const result = await closeGracefully(server, { indexer, timeoutMs: 100, now: time.now, sleep: time.sleep });
  assert.equal(result.drained, true);
  assert.equal(result.stoppedIndexer, false);
  assert.equal(result.indexerStatus, "failed");
  assert.equal(indexer.status().pendingTransactions, 1);
  assert.deepEqual(indexer.status().history?.unknownIntervals, [{ from: 17, to: 17, status: "unknown" }]);
});

test("invalid shutdown timeouts are rejected before shutdown begins", async () => {
  for (const timeoutMs of [NaN, Infinity, -1, 0.5, 2 ** 31]) {
    const calls: string[] = [];
    const { server } = stubServer(calls);
    await assert.rejects(closeGracefully(server, { timeoutMs, sleep: async () => {} }), RangeError);
    assert.deepEqual(calls, []);
  }
});
