// Synthetic shutdown drain checks: loopback 127.0.0.1:0 only, no network and no environment reads.
// Deadline tests drive an injected clock. Only the drain-success tests rely on real timers,
// with a deadline far above the few milliseconds the drain needs.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { Agent, request, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { FileEventStore } from "@bark/runner";
import { createServer } from "../src/server.js";
import { closeGracefully, type ShutdownResult } from "../src/shutdown.js";

/** Sleepers wake only when the test moves the clock, so no test waits on wall time. */
function manualClock() {
  let time = 0;
  let sleepers: { at: number; wake: () => void }[] = [];
  return {
    now: () => time,
    sleep: (ms: number) => new Promise<void>((wake) => { sleepers.push({ at: time + ms, wake }); }),
    async advanceTo(ms: number): Promise<void> {
      time = ms;
      const due = sleepers.filter((sleeper) => sleeper.at <= time);
      sleepers = sleepers.filter((sleeper) => sleeper.at > time);
      for (const sleeper of due) sleeper.wake();
      // Let the woken continuations run before the assertions.
      await new Promise<void>((resolve) => setImmediate(resolve));
    },
  };
}

/** Captures the result without awaiting it, so a test can assert that it is still pending. */
function track(shutdown: Promise<ShutdownResult>) {
  const seen: { result?: ShutdownResult } = {};
  const done = shutdown.then((result) => { seen.result = result; return result; });
  return { seen, done };
}

/**
 * Stand-in with Node's close semantics. close() calls back once no connection is open,
 * closeIdleConnections() closes connections with no request in flight, closeAllConnections()
 * closes all. inFlight() is the hook that createServer attaches. `sweeps` records the in-flight
 * count at every closeIdleConnections() call.
 */
function modelServer(calls: string[], inFlightAtStart = 0) {
  let busy = inFlightAtStart;
  let idle = 0;
  let onClose: (() => void) | undefined;
  const sweeps: number[] = [];
  const settle = () => {
    if (onClose === undefined || busy + idle > 0) return;
    const callback = onClose;
    onClose = undefined;
    queueMicrotask(callback);
  };
  const server = {
    close: (callback: () => void) => { calls.push("close"); onClose = callback; settle(); },
    closeIdleConnections: () => { calls.push("idle"); sweeps.push(busy); idle = 0; settle(); },
    closeAllConnections: () => { calls.push("force"); busy = 0; idle = 0; settle(); },
    inFlight: () => busy,
  };
  return {
    server: server as unknown as Server,
    sweeps,
    /** One response is written, so its keep-alive connection stays open and turns idle. */
    finishOne: () => { busy -= 1; idle += 1; },
  };
}

function realServer(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "bark-shutdown-drain-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return createServer({ store: new FileEventStore(join(root, "events.synthetic.jsonl")) });
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  return address.port;
}

function inFlightOf(server: Server): number {
  return (server as Server & { inFlight(): number }).inFlight();
}

interface Answer { status?: number; body?: string; declaredLength?: number; error?: string }

/**
 * Starts a GET whose chunked body the test ends later. The market route waits for the whole
 * body, so the request stays in flight inside the real handler until `finish()`. A body on that
 * GET is then refused with a complete 400 answer.
 */
function heldRequest(server: Server, port: number, agent: Agent) {
  const arrived = once(server, "request");
  const req = request({
    host: "127.0.0.1", port, method: "GET", path: "/market/discovery", agent,
    headers: { "transfer-encoding": "chunked" },
  });
  const answer = new Promise<Answer>((resolve) => {
    req.on("response", (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, body, declaredLength: Number(res.headers["content-length"]) }));
    });
    req.on("error", (error: NodeJS.ErrnoException) => resolve({ error: error.code ?? error.message }));
  });
  req.write("x");
  return { arrived, answer, finish: () => { req.end(); } };
}

function keepAliveAgent(t: TestContext): Agent {
  const agent = new Agent({ keepAlive: true });
  t.after(() => agent.destroy());
  return agent;
}

test("a slow request that ends during the drain gets its full answer and counts as drained", async (t) => {
  const server = realServer(t);
  const port = await listen(server);
  const held = heldRequest(server, port, keepAliveAgent(t));
  await held.arrived;
  assert.equal(inFlightOf(server), 1);

  // Stay below the server's 5 s keep-alive timeout. The drain itself must close the connection
  // the answer left idle, not keep-alive expiry or the deadline.
  const shutdown = closeGracefully(server, { timeoutMs: 4_000 });
  held.finish();
  const answer = await held.answer;
  assert.equal(answer.status, 400);
  assert.match(answer.body ?? "", /"code":"bad_request"/);
  assert.equal(Buffer.byteLength(answer.body ?? ""), answer.declaredLength, "the answer was not cut short");

  const result = await shutdown;
  assert.deepEqual({ ...result, waitedMs: 0 }, { drained: true, waitedMs: 0, stoppedIndexer: false, indexerStatus: "absent" });
  assert.equal(inFlightOf(server), 0);
  assert.equal(server.listening, false);
  await assert.rejects(fetch("http://127.0.0.1:" + port + "/health"));
});

test("a hung request keeps its connection until the deadline and is then forced closed", async (t) => {
  const server = realServer(t);
  const port = await listen(server);
  const held = heldRequest(server, port, keepAliveAgent(t));
  await held.arrived;

  const time = manualClock();
  const { seen, done } = track(closeGracefully(server, { timeoutMs: 1_000, now: time.now, sleep: time.sleep }));
  await time.advanceTo(999);
  assert.equal(seen.result, undefined);
  assert.equal(inFlightOf(server), 1, "the request is still being served one millisecond before the deadline");

  await time.advanceTo(1_000);
  assert.deepEqual(seen.result, { drained: false, waitedMs: 1_000, stoppedIndexer: false, indexerStatus: "absent" });
  const answer = await held.answer;
  assert.equal(answer.status, undefined);
  assert.equal(answer.error, "ECONNRESET");
  await done;
});

test("a zero timeout force-closes at once and gives the indexer an already aborted signal", async (t) => {
  const server = realServer(t);
  const port = await listen(server);
  const held = heldRequest(server, port, keepAliveAgent(t));
  await held.arrived;

  const time = manualClock();
  const abortedAtCall: boolean[] = [];
  const result = await closeGracefully(server, {
    timeoutMs: 0, now: time.now,
    indexer: { stop: async (deadline) => { abortedAtCall.push(deadline?.aborted === true); } },
  });
  assert.deepEqual(abortedAtCall, [true]);
  assert.deepEqual(result, { drained: false, waitedMs: 0, stoppedIndexer: false, indexerStatus: "timed-out" });
  assert.equal((await held.answer).error, "ECONNRESET");
  assert.equal(server.listening, false);
});

test("invalid timeouts are refused while the server keeps serving", async (t) => {
  const server = realServer(t);
  const port = await listen(server);
  const stops: string[] = [];
  const indexer = { stop: async () => { stops.push("stop"); } };
  for (const timeoutMs of [-1, 1.5, 2 ** 31, Number.NaN, "1000" as unknown as number]) {
    await assert.rejects(closeGracefully(server, { timeoutMs, indexer }), RangeError, String(timeoutMs));
  }
  assert.deepEqual(stops, []);
  assert.equal(server.listening, true);
  const health = await fetch("http://127.0.0.1:" + port + "/health", { headers: { connection: "close" } });
  assert.equal(health.status, 200);
  await health.arrayBuffer();
  assert.equal((await closeGracefully(server, { timeoutMs: 1_000, indexer })).drained, true);
  assert.deepEqual(stops, ["stop"]);
});

test("the largest timeout is accepted and leaves no timer behind", async (t) => {
  const server = realServer(t);
  await listen(server);
  const timers = () => process.getActiveResourcesInfo().filter((kind) => kind === "Timeout").length;
  const before = timers();
  const result = await closeGracefully(server, { timeoutMs: 2 ** 31 - 1 });
  assert.equal(result.drained, true);
  assert.equal(timers(), before);
});

for (const timeoutMs of [1, 2 ** 31 - 1]) {
  test(`timeout ${timeoutMs}: an idle server drains at once`, async () => {
    const calls: string[] = [];
    const { server } = modelServer(calls);
    const time = manualClock();
    const result = await closeGracefully(server, { timeoutMs, now: time.now, sleep: time.sleep });
    assert.deepEqual(result, { drained: true, waitedMs: 0, stoppedIndexer: false, indexerStatus: "absent" });
    assert.deepEqual(calls, ["close", "idle"]);
  });

  test(`timeout ${timeoutMs}: an indexer stopped 1 ms before the deadline counts as stopped`, async () => {
    const { server } = modelServer([]);
    const time = manualClock();
    let release!: () => void;
    const indexer = { stop: () => new Promise<void>((resolve) => { release = resolve; }) };
    const { seen, done } = track(closeGracefully(server, { timeoutMs, indexer, now: time.now, sleep: time.sleep }));
    await time.advanceTo(timeoutMs - 1);
    release();
    await done;
    assert.deepEqual(seen.result, { drained: true, waitedMs: timeoutMs - 1, stoppedIndexer: true, indexerStatus: "stopped" });
  });

  test(`timeout ${timeoutMs}: a hung indexer stop is cut off exactly at the deadline`, async () => {
    const { server } = modelServer([]);
    const time = manualClock();
    let signal: AbortSignal | undefined;
    const indexer = { stop: (deadline?: AbortSignal) => { signal = deadline; return new Promise<void>(() => {}); } };
    const { seen } = track(closeGracefully(server, { timeoutMs, indexer, now: time.now, sleep: time.sleep }));
    await time.advanceTo(timeoutMs - 1);
    assert.equal(signal?.aborted, false);
    assert.equal(seen.result, undefined);
    await time.advanceTo(timeoutMs);
    assert.equal(signal?.aborted, true);
    assert.deepEqual(seen.result, { drained: true, waitedMs: timeoutMs, stoppedIndexer: false, indexerStatus: "timed-out" });
  });

  test(`timeout ${timeoutMs}: a request in flight at the deadline is forced closed only then`, async () => {
    const calls: string[] = [];
    const { server } = modelServer(calls, 1);
    const time = manualClock();
    const { seen } = track(closeGracefully(server, { timeoutMs, now: time.now, sleep: time.sleep }));
    await time.advanceTo(timeoutMs - 1);
    assert.equal(seen.result, undefined);
    assert.equal(calls.includes("force"), false);
    await time.advanceTo(timeoutMs);
    assert.deepEqual(seen.result, { drained: false, waitedMs: timeoutMs, stoppedIndexer: false, indexerStatus: "absent" });
    assert.equal(calls.at(-1), "force");
  });
}

test("a request ending 1 ms before the largest deadline drains; one ending at the deadline does not", async () => {
  const deadline = 2 ** 31 - 1;
  for (const [endsAt, drained] of [[deadline - 1, true], [deadline, false]] as const) {
    const calls: string[] = [];
    const model = modelServer(calls, 1);
    const time = manualClock();
    const { seen } = track(closeGracefully(model.server, { timeoutMs: deadline, now: time.now, sleep: time.sleep }));
    model.finishOne();
    await time.advanceTo(endsAt);
    assert.deepEqual(seen.result, { drained, waitedMs: endsAt, stoppedIndexer: false, indexerStatus: "absent" }, String(endsAt));
    assert.equal(calls.includes("force"), !drained);
  }
});

test("idle connections are closed only after every response is fully written", async () => {
  const calls: string[] = [];
  const model = modelServer(calls, 2);
  const time = manualClock();
  const { seen } = track(closeGracefully(model.server, { timeoutMs: 1_000, now: time.now, sleep: time.sleep }));
  model.finishOne();
  await time.advanceTo(10);
  await time.advanceTo(20);
  assert.equal(seen.result, undefined, "one request is still in flight");
  model.finishOne();
  await time.advanceTo(30);
  assert.deepEqual(seen.result, { drained: true, waitedMs: 30, stoppedIndexer: false, indexerStatus: "absent" });
  // The first sweep is the one close() starts with; every later sweep waits for zero in flight.
  assert.deepEqual(model.sweeps, [2, 0]);
});

test("an indexer stop that rejects after the deadline stays timed out and is not left unhandled", async () => {
  const { server } = modelServer([]);
  const time = manualClock();
  let reject!: (error: Error) => void;
  const indexer = { stop: () => new Promise<void>((_, fail) => { reject = fail; }) };
  const { seen, done } = track(closeGracefully(server, { timeoutMs: 100, indexer, now: time.now, sleep: time.sleep }));
  await time.advanceTo(0); // flush the immediate HTTP close before the clock reaches the deadline
  await time.advanceTo(100);
  reject(new Error("fixture late failure"));
  await new Promise<void>((resolve) => setImmediate(resolve));
  await done;
  assert.deepEqual(seen.result, { drained: true, waitedMs: 100, stoppedIndexer: false, indexerStatus: "timed-out" });
});

test("an indexer stop rejecting before the deadline is reported as failed", async () => {
  const { server } = modelServer([]);
  const time = manualClock();
  const indexer = { stop: async () => { throw new Error("fixture failure"); } };
  const result = await closeGracefully(server, { timeoutMs: 100, indexer, now: time.now, sleep: time.sleep });
  assert.deepEqual(result, { drained: true, waitedMs: 0, stoppedIndexer: false, indexerStatus: "failed" });
});

test("a second call joins the running shutdown; a call after it ends starts afresh", async () => {
  const calls: string[] = [];
  const { server } = modelServer(calls);
  const time = manualClock();
  let release!: () => void;
  const first = { stop: () => { calls.push("stop-first"); return new Promise<void>((resolve) => { release = resolve; }); } };
  const second = { stop: async () => { calls.push("stop-second"); } };

  const a = track(closeGracefully(server, { timeoutMs: 100, indexer: first, now: time.now, sleep: time.sleep }));
  const b = track(closeGracefully(server, { timeoutMs: 5, indexer: second, now: time.now, sleep: time.sleep }));
  await assert.rejects(closeGracefully(server, { timeoutMs: -1 }), RangeError);
  await time.advanceTo(5);
  assert.equal(b.seen.result, undefined, "the joined call does not apply its own shorter deadline");
  await time.advanceTo(50);
  release();
  const [left, right] = await Promise.all([a.done, b.done]);
  assert.deepEqual(left, { drained: true, waitedMs: 50, stoppedIndexer: true, indexerStatus: "stopped" });
  assert.deepEqual(right, left);
  assert.deepEqual(calls, ["stop-first", "close", "idle"]);

  const again = await closeGracefully(server, { timeoutMs: 100, indexer: second, now: time.now, sleep: time.sleep });
  assert.deepEqual(again, { drained: true, waitedMs: 0, stoppedIndexer: true, indexerStatus: "stopped" });
  assert.deepEqual(calls, ["stop-first", "close", "idle", "stop-second", "close", "idle"]);
});

test("a shutdown that throws rejects its joined callers too and does not block a later call", async () => {
  const calls: string[] = [];
  const model = modelServer(calls, 1);
  const server = model.server as Server & { closeAllConnections(): void };
  const force = server.closeAllConnections;
  server.closeAllConnections = () => { throw new Error("fixture force failure"); };
  const time = manualClock();
  const first = closeGracefully(server, { timeoutMs: 10, now: time.now, sleep: time.sleep });
  const joined = closeGracefully(server, { timeoutMs: 10, now: time.now, sleep: time.sleep });
  const failures = Promise.all([
    assert.rejects(first, /fixture force failure/),
    assert.rejects(joined, /fixture force failure/),
  ]);
  await time.advanceTo(10);
  await failures;

  server.closeAllConnections = force;
  const later = track(closeGracefully(server, { timeoutMs: 10, now: time.now, sleep: time.sleep }));
  await time.advanceTo(20);
  assert.deepEqual(later.seen.result, { drained: false, waitedMs: 10, stoppedIndexer: false, indexerStatus: "absent" });
  assert.deepEqual(calls, ["close", "idle", "close", "idle", "force"]);
});
