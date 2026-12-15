import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createFailoverReader, type FailoverTimers, RpcError, type FetchLike } from "../src/index.js";

/** Hand-driven time: nothing happens until a test advances the clock. */
function manualClock() {
  let now = 0;
  let nextId = 1;
  const due: Array<{ id: number; at: number; callback: () => void }> = [];
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  const timers: FailoverTimers = {
    set(callback, delayMs) {
      const id = nextId;
      nextId += 1;
      due.push({ id, at: now + delayMs, callback });
      return id;
    },
    clear(handle) {
      const at = due.findIndex((entry) => entry.id === handle);
      if (at >= 0) due.splice(at, 1);
    },
  };
  return {
    timers,
    now: () => now,
    pending: () => due.length,
    /** Run every timer due within `ms`, in time order, letting promise chains settle between. */
    async advance(ms: number) {
      const end = now + ms;
      await flush();
      for (;;) {
        due.sort((left, right) => left.at - right.at || left.id - right.id);
        const first = due[0];
        if (first === undefined || first.at > end) break;
        due.shift();
        now = first.at;
        first.callback();
        await flush();
      }
      now = end;
      await flush();
    },
  };
}

type Reply =
  | { result: unknown; delay?: number }
  | { resultJson: string; delay?: number }
  | { rpcError: { code: number; message: string }; delay?: number }
  | { httpStatus: number; delay?: number }
  | { throws: true; delay?: number }
  | { hang: true };

interface Call { url: string; method: string; aborted: () => boolean }

/** Fake endpoints by URL; each reply list is consumed in order, the last one repeats. */
function fakeEndpoints(clock: ReturnType<typeof manualClock>, replies: Record<string, Reply[]>) {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = (url, init) => {
    const body = JSON.parse(init.body) as { id: number; method: string };
    calls.push({ url, method: body.method, aborted: () => init.signal?.aborted === true });
    const list = replies[url];
    assert.ok(list !== undefined && list.length > 0, "unexpected endpoint");
    const reply = list.length > 1 ? list.shift()! : list[0]!;
    if ("hang" in reply) return new Promise(() => undefined);
    return new Promise((resolve, reject) => {
      const timer = clock.timers.set(() => {
        if ("throws" in reply) {
          reject(new Error("socket closed for https://rpc-a.test/private-path?api-key=synthetic-hidden"));
          return;
        }
        if ("httpStatus" in reply) {
          resolve({ ok: false, status: reply.httpStatus, text: async () => "upstream down" });
          return;
        }
        if ("resultJson" in reply) {
          const text = '{"jsonrpc":"2.0","id":' + body.id + ',"result":' + reply.resultJson + "}";
          resolve({ ok: true, status: 200, text: async () => text });
          return;
        }
        const envelope = "rpcError" in reply
          ? { jsonrpc: "2.0", id: body.id, error: reply.rpcError }
          : { jsonrpc: "2.0", id: body.id, result: reply.result };
        resolve({ ok: true, status: 200, text: async () => JSON.stringify(envelope) });
      }, reply.delay ?? 1);
      init.signal?.addEventListener("abort", () => {
        clock.timers.clear(timer);
        reject(new Error("aborted"));
      }, { once: true });
    });
  };
  return { fetchImpl, calls };
}

const A = "https://rpc-a.test/private-path";
const B = "https://rpc-b.test/";
const C = "https://rpc-c.test/";

const account = (slot: number, lamports: number) => ({ context: { slot }, value: { lamports, owner: "Owner1", data: ["", "base64"] } });
const ACCOUNT_PARAMS = ["Acct1", { commitment: "confirmed", encoding: "base64" }];

describe("RPC failover reader", () => {
  test("uses the first endpoint when it answers and sends nothing else", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints(clock, { [A]: [{ result: account(100, 5) }], [B]: [{ result: account(100, 5) }] });
    const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, timers: clock.timers });
    const pending = reader.read("getAccountInfo", ACCOUNT_PARAMS);
    await clock.advance(10);
    const outcome = await pending;
    assert.equal(outcome.status, "observed");
    assert.deepEqual(outcome.status === "observed" && outcome.value, account(100, 5));
    assert.equal(outcome.status === "observed" && outcome.slot, 100);
    assert.equal(outcome.commitment, "confirmed");
    assert.deepEqual(outcome.observations, [{ endpoint: 0, host: "rpc-a.test", slot: 100 }]);
    assert.deepEqual(calls.map((call) => call.url), [A]);
    assert.equal(reader.lastSlot("confirmed"), 100);
    assert.equal(reader.lastSlot("finalized"), null);
    assert.equal(clock.pending(), 0);
  });

  test("fails over on transport, HTTP and JSON-RPC errors and records only hosts", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints(clock, {
      [A]: [{ throws: true }],
      [B]: [{ httpStatus: 503 }],
      [C]: [{ result: account(7, 1) }],
    });
    const reader = createFailoverReader({ endpoints: [A, B, C], fetchImpl, timers: clock.timers });
    const pending = reader.read("getAccountInfo", ACCOUNT_PARAMS);
    await clock.advance(10);
    const outcome = await pending;
    assert.equal(outcome.status, "observed");
    assert.deepEqual(calls.map((call) => call.url), [A, B, C]);
    assert.deepEqual(outcome.failures, [
      { endpoint: 0, host: "rpc-a.test", kind: "transport failure", code: 0, status: null },
      { endpoint: 1, host: "rpc-b.test", kind: "HTTP failure", code: 503, status: 503 },
    ]);
    const text = JSON.stringify(outcome);
    assert.ok(!text.includes("private-path") && !text.includes("api-key") && !text.includes("upstream"));

    const rpc = fakeEndpoints(clock, {
      [A]: [{ rpcError: { code: -32005, message: "Node is behind" } }],
      [B]: [{ result: 42 }],
    });
    const second = createFailoverReader({ endpoints: [A, B], fetchImpl: rpc.fetchImpl, timers: clock.timers });
    const slotRead = second.read("getSlot", [{ commitment: "processed" }]);
    await clock.advance(10);
    const slotOutcome = await slotRead;
    assert.equal(slotOutcome.status === "observed" && slotOutcome.value, 42);
    assert.deepEqual(slotOutcome.failures, [{ endpoint: 0, host: "rpc-a.test", kind: "RPC error", code: -32005, status: 200 }]);
    assert.equal(second.lastSlot("processed"), 42);
  });

  test("times out an endpoint that never answers, even if it ignores abort", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints(clock, { [A]: [{ hang: true }], [B]: [{ result: account(9, 2) }] });
    const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, timeoutMs: 50, timers: clock.timers });
    const pending = reader.read("getAccountInfo", ACCOUNT_PARAMS);
    let settled = false;
    void pending.then(() => { settled = true; });
    await clock.advance(49);
    assert.equal(settled, false);
    assert.deepEqual(calls.map((call) => call.url), [A]);
    await clock.advance(10);
    const outcome = await pending;
    assert.equal(outcome.status, "observed");
    assert.deepEqual(outcome.failures, [{ endpoint: 0, host: "rpc-a.test", kind: "timeout", code: 0, status: null }]);
    assert.equal(calls[0]!.aborted(), true);
    assert.equal(clock.now(), 59);
  });

  test("hedges a slow read once after the delay and cancels the loser", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints(clock, {
      [A]: [{ result: account(20, 3), delay: 100 }],
      [B]: [{ result: account(21, 3), delay: 10 }],
      [C]: [{ result: account(22, 3), delay: 1 }],
    });
    const reader = createFailoverReader({ endpoints: [A, B, C], fetchImpl, hedgeDelayMs: 20, timers: clock.timers });
    const pending = reader.read("getAccountInfo", ACCOUNT_PARAMS);
    await clock.advance(19);
    assert.deepEqual(calls.map((call) => call.url), [A]);
    await clock.advance(11);
    assert.deepEqual(calls.map((call) => call.url), [A, B]);
    const outcome = await pending;
    assert.equal(outcome.status, "observed");
    assert.equal(outcome.hedged, true);
    assert.deepEqual(outcome.observations, [{ endpoint: 1, host: "rpc-b.test", slot: 21 }]);
    assert.deepEqual(calls.map((call) => call.url), [A, B]);
    assert.equal(calls[0]!.aborted(), true);
    assert.equal(clock.pending(), 0);

    const fast = fakeEndpoints(clock, { [A]: [{ result: account(30, 3), delay: 5 }], [B]: [{ result: account(30, 3) }] });
    const quick = createFailoverReader({ endpoints: [A, B], fetchImpl: fast.fetchImpl, hedgeDelayMs: 20, timers: clock.timers });
    const quickRead = quick.read("getAccountInfo", ACCOUNT_PARAMS);
    await clock.advance(50);
    assert.equal((await quickRead).hedged, false);
    assert.deepEqual(fast.calls.map((call) => call.url), [A]);
  });

  test("refuses a context slot older than the newest one seen for that commitment", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints(clock, {
      [A]: [{ result: account(100, 5) }, { result: account(90, 4) }, { result: account(80, 4) }, { result: account(80, 4) }],
      [B]: [{ result: account(101, 6) }, { result: account(95, 4) }],
    });
    const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, timers: clock.timers });
    const first = reader.read("getAccountInfo", ACCOUNT_PARAMS);
    await clock.advance(5);
    assert.equal((await first).status, "observed");

    const second = reader.read("getAccountInfo", ACCOUNT_PARAMS);
    await clock.advance(5);
    const fresh = await second;
    assert.equal(fresh.status === "observed" && fresh.slot, 101);
    assert.deepEqual(fresh.failures, [{ endpoint: 0, host: "rpc-a.test", kind: "stale slot", code: 0, status: null, slot: 90 }]);
    assert.equal(reader.lastSlot("confirmed"), 101);

    // Every endpoint is behind: nothing is used and the floor stays where it was.
    const third = reader.read("getAccountInfo", ACCOUNT_PARAMS);
    await clock.advance(5);
    const behind = await third;
    assert.equal(behind.status, "unavailable");
    assert.ok(!("value" in behind));
    assert.deepEqual(behind.failures.map((failure) => [failure.kind, failure.slot]), [["stale slot", 80], ["stale slot", 95]]);
    assert.equal(reader.lastSlot("confirmed"), 101);

    // Another commitment has its own floor.
    const finalized = reader.read("getAccountInfo", ["Acct1", { commitment: "finalized" }]);
    await clock.advance(5);
    const other = await finalized;
    assert.equal(other.status === "observed" && other.slot, 80);
    assert.equal(calls.length, 6);
  });

  test("reports a cross-endpoint disagreement as inconsistent and picks neither", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints(clock, {
      [A]: [{ result: account(50, 10), delay: 2 }],
      [B]: [{ result: account(50, 11), delay: 3 }],
    });
    const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, timers: clock.timers });
    const pending = reader.read("getAccountInfo", ACCOUNT_PARAMS, { crossCheck: true });
    await clock.advance(5);
    const outcome = await pending;
    assert.equal(outcome.status, "inconsistent");
    assert.ok(!("value" in outcome));
    assert.deepEqual(outcome.observations, [
      { endpoint: 0, host: "rpc-a.test", slot: 50 },
      { endpoint: 1, host: "rpc-b.test", slot: 50 },
    ]);
    assert.equal(reader.lastSlot("confirmed"), null);
    assert.equal(calls.length, 2);
  });

  test("accepts a cross-checked value two endpoints agree on, at the newest slot", async () => {
    const clock = manualClock();
    const { fetchImpl } = fakeEndpoints(clock, {
      [A]: [{ throws: true }],
      [B]: [{ result: account(60, 10) }],
      [C]: [{ result: { context: { slot: 62, apiVersion: "x" }, value: account(0, 10).value } }],
    });
    const reader = createFailoverReader({ endpoints: [A, B, C], fetchImpl, timers: clock.timers });
    const pending = reader.read("getAccountInfo", ACCOUNT_PARAMS, { crossCheck: true });
    await clock.advance(5);
    const outcome = await pending;
    assert.equal(outcome.status === "observed" && outcome.slot, 62);
    assert.equal(outcome.failures.length, 1);
    assert.equal(reader.lastSlot("confirmed"), 62);
  });

  test("cross-checks very deeply nested answers without overflowing the stack", async () => {
    const depth = 200_000;
    const nested = (leaf: string) => '{"context":{"slot":5},"value":' + "[".repeat(depth) + leaf + "]".repeat(depth) + "}";
    const clock = manualClock();
    const same = fakeEndpoints(clock, { [A]: [{ resultJson: nested("1") }], [B]: [{ resultJson: nested("1") }] });
    const reader = createFailoverReader({ endpoints: [A, B], fetchImpl: same.fetchImpl, timers: clock.timers });
    const agreed = reader.read("getAccountInfo", ACCOUNT_PARAMS, { crossCheck: true });
    await clock.advance(5);
    const outcome = await agreed;
    assert.equal(outcome.status === "observed" && outcome.slot, 5);

    const differ = fakeEndpoints(clock, { [A]: [{ resultJson: nested("1") }], [B]: [{ resultJson: nested("2") }] });
    const other = createFailoverReader({ endpoints: [A, B], fetchImpl: differ.fetchImpl, timers: clock.timers });
    const disagreed = other.read("getAccountInfo", ACCOUNT_PARAMS, { crossCheck: true });
    await clock.advance(5);
    assert.equal((await disagreed).status, "inconsistent");
    assert.equal(other.lastSlot("confirmed"), null);
  });

  test("an unexpected internal throw rejects the read rather than hang", async () => {
    const clock = manualClock();
    const { fetchImpl } = fakeEndpoints(clock, { [A]: [{ result: 7, delay: 9 }], [B]: [{ hang: true }] });
    let hedgeHandle: unknown;
    const timers: FailoverTimers = {
      set(callback, delayMs) {
        const handle = clock.timers.set(callback, delayMs);
        if (delayMs === 50) hedgeHandle = handle;
        return handle;
      },
      clear(handle) {
        if (handle === hedgeHandle) throw new Error("timer port failed for https://rpc-a.test/private-path");
        clock.timers.clear(handle);
      },
    };
    const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, hedgeDelayMs: 50, timers });
    const refused = assert.rejects(reader.read("getSlot", []), (error: unknown) =>
      error instanceof RpcError && !String(error).includes("private-path"));
    await clock.advance(10);
    await refused;
    assert.equal(reader.lastSlot("finalized"), null);
  });

  test("returns unavailable when every endpoint is down", async () => {
    const clock = manualClock();
    const { fetchImpl } = fakeEndpoints(clock, {
      [A]: [{ httpStatus: 429 }],
      [B]: [{ hang: true }],
      [C]: [{ result: { context: { slot: "late" }, value: null } }],
    });
    const reader = createFailoverReader({ endpoints: [A, B, C], fetchImpl, timeoutMs: 30, timers: clock.timers });
    const pending = reader.read("getAccountInfo", ACCOUNT_PARAMS);
    await clock.advance(40);
    const outcome = await pending;
    assert.equal(outcome.status, "unavailable");
    assert.deepEqual(outcome.failures.map((failure) => failure.kind), ["HTTP failure", "timeout", "invalid response"]);
    assert.deepEqual(outcome.observations, []);
    assert.equal(clock.pending(), 0);

    // A single answer cannot satisfy a cross-check.
    const lone = fakeEndpoints(clock, { [A]: [{ result: account(5, 1) }], [B]: [{ throws: true }] });
    const checked = createFailoverReader({ endpoints: [A, B], fetchImpl: lone.fetchImpl, timers: clock.timers });
    const crossRead = checked.read("getAccountInfo", ACCOUNT_PARAMS, { crossCheck: true });
    await clock.advance(5);
    const unconfirmed = await crossRead;
    assert.equal(unconfirmed.status, "unavailable");
    assert.equal(unconfirmed.observations.length, 1);
    assert.equal(checked.lastSlot("confirmed"), null);
  });

  test("refuses write methods and unsafe endpoint configuration before any request", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints(clock, { [A]: [{ result: "sig" }] });
    const reader = createFailoverReader({ endpoints: [A], fetchImpl, timers: clock.timers });
    for (const method of ["sendTransaction", "requestAirdrop", "simulateTransaction"]) {
      await assert.rejects(reader.read(method as "getSlot", []), /RPC method not allowed/);
    }
    await assert.rejects(reader.read("getAccountInfo", ACCOUNT_PARAMS, { crossCheck: true }), /at least two endpoints/);
    assert.equal(calls.length, 0);

    const secretUrl = "https://synthetic-user@rpc.test/";
    assert.throws(() => createFailoverReader({ endpoints: [secretUrl], fetchImpl }), (error: Error) =>
      /must not carry credentials/.test(error.message) && !error.message.includes("synthetic-user"));
    assert.throws(() => createFailoverReader({ endpoints: ["ftp://rpc.test/"], fetchImpl }), /http or https/);
    assert.throws(() => createFailoverReader({ endpoints: [], fetchImpl }), /at least one endpoint/);
    assert.throws(() => createFailoverReader({ endpoints: [A, A], fetchImpl }), /repeats/);
    assert.throws(() => createFailoverReader({ endpoints: [A], fetchImpl, timeoutMs: 0 }), /timeoutMs/);
    assert.throws(() => createFailoverReader({ endpoints: [A], fetchImpl, hedgeDelayMs: 1.5 }), /hedgeDelayMs/);
  });

  test("a caller abort cancels every attempt with a plain error", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints(clock, { [A]: [{ hang: true }], [B]: [{ hang: true }] });
    const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, hedgeDelayMs: 5, timers: clock.timers });
    const controller = new AbortController();
    const pending = reader.read("getSlot", [], { signal: controller.signal });
    await clock.advance(10);
    controller.abort(new Error("private reason"));
    await assert.rejects(pending, (error: unknown) => error instanceof RpcError && !String(error).includes("private"));
    assert.deepEqual(calls.map((call) => call.aborted()), [true, true]);
    assert.equal(clock.pending(), 0);
    await assert.rejects(reader.read("getSlot", [], { signal: controller.signal }), RpcError);
  });
});
