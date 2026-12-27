import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createFailoverReader, type FailoverReaderOptions, type FailoverTimers, type FetchLike } from "../src/index.js";

// Synthetic, offline: every endpoint is a reserved .test host and every reply is made up here.
const A = "https://rpc-a.test/private-path";
const B = "https://rpc-b.test/";

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Hand-driven time: nothing runs until a test advances the clock past a timer. */
function manualClock() {
  let now = 0;
  let nextId = 1;
  const due: Array<{ id: number; at: number; callback: () => void }> = [];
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
    pending: () => due.length,
    async advance(ms: number) {
      const end = now + ms;
      await settle();
      for (;;) {
        due.sort((left, right) => left.at - right.at || left.id - right.id);
        const first = due[0];
        if (first === undefined || first.at > end) break;
        due.shift();
        now = first.at;
        first.callback();
        await settle();
      }
      now = end;
      await settle();
    },
  };
}

type Reply = "hang" | { result: unknown; delay?: number };

/**
 * Fake endpoints by URL. A delayed reply waits on `timers`; a reply without a delay resolves at
 * once. A hanging endpoint ignores abort, so only the reader's own timeout can end it.
 */
function fakeEndpoints(replies: Record<string, Reply>, timers?: FailoverTimers) {
  const calls: string[] = [];
  const fetchImpl: FetchLike = (url, init) => {
    calls.push(url);
    const reply = replies[url];
    assert.ok(reply !== undefined, "unexpected endpoint");
    if (reply === "hang") return new Promise(() => undefined);
    const { id } = JSON.parse(init.body) as { id: number };
    const answer = { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id, result: reply.result }) };
    const { delay } = reply;
    if (delay === undefined) return Promise.resolve(answer);
    const port = timers;
    assert.ok(port !== undefined, "a delayed reply needs a timer port");
    return new Promise((resolve, reject) => {
      const timer = port.set(() => resolve(answer), delay);
      init.signal?.addEventListener("abort", () => {
        port.clear(timer);
        reject(new Error("aborted"));
      }, { once: true });
    });
  };
  return { fetchImpl, calls };
}

const unusedFetch: FetchLike = () => Promise.reject(new Error("no request is expected"));

/** Asserts one configuration error: this exact class and this fixed message. */
function assertRefused(options: unknown, kind: typeof TypeError | typeof RangeError, message: string) {
  assert.throws(() => createFailoverReader(options as FailoverReaderOptions), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error.constructor, kind);
    assert.equal(error.message, message);
    return true;
  });
}

describe("RPC failover reader configuration", () => {
  test("refuses a hedge delay not shorter than the attempt timeout", () => {
    const refusedPairs: Array<{ timeoutMs?: number; hedgeDelayMs: number }> = [
      { timeoutMs: 50, hedgeDelayMs: 50 },
      { timeoutMs: 50, hedgeDelayMs: 51 },
      { timeoutMs: 1, hedgeDelayMs: 1 },
      // The default timeout is 5000 ms.
      { hedgeDelayMs: 5_000 },
      { hedgeDelayMs: 2_147_483_647 },
    ];
    for (const pair of refusedPairs) {
      assertRefused({ endpoints: [A, B], fetchImpl: unusedFetch, ...pair }, RangeError, "hedgeDelayMs must be less than timeoutMs");
      // A lone endpoint never hedges, yet the setting is still refused.
      assertRefused({ endpoints: [A], fetchImpl: unusedFetch, ...pair }, RangeError, "hedgeDelayMs must be less than timeoutMs");
    }
    // Each delay is still checked on its own first, with the earlier messages.
    assertRefused({ endpoints: [A, B], fetchImpl: unusedFetch, timeoutMs: 0, hedgeDelayMs: 1 }, RangeError,
      "timeoutMs must be a positive integer timer delay");
    assertRefused({ endpoints: [A, B], fetchImpl: unusedFetch, timeoutMs: 50, hedgeDelayMs: 0.5 }, RangeError,
      "hedgeDelayMs must be a positive integer timer delay");
    // The smallest accepted gaps.
    assert.doesNotThrow(() => createFailoverReader({ endpoints: [A, B], fetchImpl: unusedFetch, timeoutMs: 2, hedgeDelayMs: 1 }));
    assert.doesNotThrow(() => createFailoverReader({ endpoints: [A, B], fetchImpl: unusedFetch, hedgeDelayMs: 4_999 }));
  });

  test("a hedge one millisecond under the timeout fires before that timeout", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints({ [A]: "hang", [B]: { result: 42, delay: 0 } }, clock.timers);
    const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, timeoutMs: 50, hedgeDelayMs: 49, timers: clock.timers });
    const pending = reader.read("getSlot", []);
    await clock.advance(48);
    assert.deepEqual(calls, [A]);
    await clock.advance(1);
    assert.deepEqual(calls, [A, B]);
    const outcome = await pending;
    assert.equal(outcome.status, "observed");
    assert.equal(outcome.status === "observed" && outcome.value, 42);
    assert.equal(outcome.hedged, true);
    // The answer came from the hedge, not from a failover after a timeout.
    assert.deepEqual(outcome.failures, []);
    assert.deepEqual(outcome.observations, [{ endpoint: 1, host: "rpc-b.test", slot: 42 }]);
    assert.equal(clock.pending(), 0);
  });

  test("refuses a missing or non-callable fetchImpl at construction", () => {
    // Without this check, each read sent nothing and called every endpoint a transport failure.
    assertRefused({ endpoints: [A] }, TypeError, "fetchImpl must be a function");
    for (const fetchImpl of [undefined, null, 0, "fetch", true, {}, [], { fetch: unusedFetch }]) {
      assertRefused({ endpoints: [A], fetchImpl }, TypeError, "fetchImpl must be a function");
    }
  });

  test("refuses a supplied timer port without callable set and clear", () => {
    const set = () => 1;
    const clear = () => undefined;
    const ports: unknown[] = [
      null, 0, "timers", true,
      {}, Object.create(null), [],
      { set }, { clear },
      { set, clear: "clear" }, { set: 1, clear },
      { set: undefined, clear },
    ];
    for (const timers of ports) {
      assertRefused({ endpoints: [A], fetchImpl: unusedFetch, timers }, TypeError, "timers must provide set and clear functions");
    }
    assert.doesNotThrow(() => createFailoverReader({ endpoints: [A], fetchImpl: unusedFetch, timers: { set, clear } }));
  });

  test("refuses null, primitive and array options with a TypeError", () => {
    for (const options of [null, undefined, 0, "options", true, [], () => undefined]) {
      assertRefused(options, TypeError, "options must be an object");
    }
  });

  test("reads each timer method once and calls it with the port as this", async () => {
    const clock = manualClock();
    const reads = { set: 0, clear: 0 };
    class CountingPort {
      sets = 0;
      clears = 0;
      get set() {
        reads.set += 1;
        return function (this: CountingPort, callback: () => void, delayMs: number): unknown {
          this.sets += 1;
          return clock.timers.set(callback, delayMs);
        };
      }
      get clear() {
        reads.clear += 1;
        return function (this: CountingPort, handle: unknown): void {
          this.clears += 1;
          clock.timers.clear(handle);
        };
      }
    }
    const port = new CountingPort();
    const { fetchImpl } = fakeEndpoints({ [A]: { result: 7, delay: 3 } }, clock.timers);
    const reader = createFailoverReader({ endpoints: [A], fetchImpl, timers: port });
    assert.deepEqual(reads, { set: 1, clear: 1 });
    // Swapping the methods after construction cannot reach the reader.
    Object.defineProperty(port, "set", { value: undefined });
    Object.defineProperty(port, "clear", { value: undefined });
    const pending = reader.read("getSlot", []);
    await clock.advance(5);
    const outcome = await pending;
    assert.equal(outcome.status === "observed" && outcome.value, 7);
    assert.deepEqual(reads, { set: 1, clear: 1 });
    // Exactly one attempt timer is set, and it is cleared at least once.
    assert.equal(port.sets, 1);
    assert.ok(port.clears >= 1);
    assert.equal(clock.pending(), 0);
  });

  test("an omitted or undefined timer port and hedge keep the global timers and 5000 ms timeout", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const configs: Array<(fetchImpl: FetchLike) => FailoverReaderOptions> = [
      (fetchImpl) => ({ endpoints: [A, B], fetchImpl }),
      (fetchImpl) => ({ endpoints: [A, B], fetchImpl, timers: undefined, hedgeDelayMs: undefined }),
    ];
    for (const config of configs) {
      const { fetchImpl, calls } = fakeEndpoints({ [A]: "hang", [B]: { result: 9 } });
      const reader = createFailoverReader(config(fetchImpl));
      let settled = false;
      const pending = reader.read("getSlot", []);
      void pending.then(() => { settled = true; });
      await settle();
      t.mock.timers.tick(4_999);
      await settle();
      assert.equal(settled, false);
      assert.deepEqual(calls, [A]);
      t.mock.timers.tick(1);
      await settle();
      const outcome = await pending;
      assert.deepEqual(calls, [A, B]);
      assert.equal(outcome.status === "observed" && outcome.value, 9);
      assert.equal(outcome.hedged, false);
      assert.deepEqual(outcome.failures, [{ endpoint: 0, host: "rpc-a.test", kind: "timeout", code: 0, status: null }]);
    }
  });
});
