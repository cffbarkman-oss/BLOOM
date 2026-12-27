import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  createFailoverReader,
  RpcError,
  summarizeFailoverObservations,
  type FailoverFailure,
  type FailoverFailureKind,
  type FailoverObservation,
  type FailoverRead,
  type FailoverReadMethod,
  type FailoverTimers,
  type FetchLike,
} from "../src/index.js";

// Synthetic and offline: reserved .test hosts, replies made up here, time driven by hand.
// Each endpoint carries a fake path token or query value that must never reach an outcome.
const A = "https://rpc-a.test/v1/SYNTH-PATH-TOKEN-A/?api-key=synthetic-query-a&cluster=devnet";
const B = "https://rpc-b.test:8899/SYNTH-PATH-TOKEN-B";
const C = "https://rpc-c.test/?token=synthetic-query-c";
const HOSTS = ["rpc-a.test", "rpc-b.test:8899", "rpc-c.test"];
const LEAK_MARKERS = ["SYNTH-PATH-TOKEN", "synthetic-query", "api-key", "token=", "cluster=", "/v1", "?", "8899/", "https://"];

function assertNoLeak(value: unknown, extra: readonly string[] = []) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  for (const marker of [...LEAK_MARKERS, ...extra]) {
    assert.ok(!text.includes(marker), "leaked " + marker);
  }
}

/** Hand-driven time: timers fire only when a test advances the clock. */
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
    /** Runs the timers due within `ms` in time order; promise chains settle in between. */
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
type Clock = ReturnType<typeof manualClock>;

/** The reader's timer port; it records each set and clear with its clock time. */
function recordingPort(clock: Clock) {
  const sets: Array<{ handle: unknown; delayMs: number; at: number }> = [];
  const clears: Array<{ handle: unknown; at: number }> = [];
  const timers: FailoverTimers = {
    set(callback, delayMs) {
      const handle = clock.timers.set(callback, delayMs);
      sets.push({ handle, delayMs, at: clock.now() });
      return handle;
    },
    clear(handle) {
      clears.push({ handle, at: clock.now() });
      clock.timers.clear(handle);
    },
  };
  return { timers, sets, clears };
}

type Reply =
  | { result: unknown; at?: number }
  | { rpcError: { code: number; message: string }; at?: number }
  | { http: number; body: string; at?: number }
  | { raw: string; at?: number }
  | { throws: string; at?: number }
  | "hang";

/** One request a fake endpoint received. `cancelled`: aborted before its reply arrived. */
interface Call { url: string; method: string; sentAt: number; cancelled: boolean; aborted: () => boolean }

/**
 * Fake endpoints by URL. Reply lists are used in order, and the last reply repeats. A reply
 * arrives `at` ms after the request (default 1) unless aborted first. `hang` never arrives and
 * ignores abort; only the reader's timeout ends it.
 */
function fakeEndpoints(clock: Clock, replies: Record<string, Reply[]>) {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = (url, init) => {
    const body = JSON.parse(init.body) as { id: number; method: string };
    const call: Call = { url, method: body.method, sentAt: clock.now(), cancelled: false, aborted: () => init.signal?.aborted === true };
    calls.push(call);
    const list = replies[url];
    assert.ok(list !== undefined && list.length > 0, "unexpected endpoint");
    const reply = list.length > 1 ? list.shift()! : list[0]!;
    if (reply === "hang") return new Promise(() => undefined);
    return new Promise((resolve, reject) => {
      let answered = false;
      const timer = clock.timers.set(() => {
        answered = true;
        if ("throws" in reply) {
          reject(new Error(reply.throws));
          return;
        }
        if ("http" in reply) {
          resolve({ ok: false, status: reply.http, text: async () => reply.body });
          return;
        }
        const text = "raw" in reply ? reply.raw : JSON.stringify("rpcError" in reply
          ? { jsonrpc: "2.0", id: body.id, error: reply.rpcError }
          : { jsonrpc: "2.0", id: body.id, result: reply.result });
        resolve({ ok: true, status: 200, text: async () => text });
      }, reply.at ?? 1);
      init.signal?.addEventListener("abort", () => {
        if (answered) return;
        call.cancelled = true;
        clock.timers.clear(timer);
        reject(new Error("aborted"));
      }, { once: true });
    });
  };
  return { fetchImpl, calls };
}

const account = (slot: number, lamports: number | string) => ({ context: { slot }, value: { lamports, owner: "Owner1", data: ["", "base64"] } });
const CONFIRMED = ["Acct1", { commitment: "confirmed", encoding: "base64" }];
const READ_METHODS: readonly FailoverReadMethod[] = ["getAccountInfo", "getBlock", "getSignaturesForAddress", "getSlot", "getTransaction"];
const ALL_KINDS: readonly FailoverFailureKind[] = [
  "timeout", "transport failure", "HTTP failure", "non-JSON response", "invalid response", "RPC error", "stale slot",
];

/** Starts a read, advances the clock and returns the outcome. */
async function readAfter(clock: Clock, pending: Promise<FailoverRead>, ms = 10): Promise<FailoverRead> {
  await clock.advance(ms);
  return pending;
}

describe("write methods are refused before any endpoint is called", () => {
  test("refuses write and unlisted methods with no request and no timer", async () => {
    const clock = manualClock();
    const port = recordingPort(clock);
    const { fetchImpl, calls } = fakeEndpoints(clock, { [A]: [{ result: "synthetic-sig" }], [B]: [{ result: "synthetic-sig" }] });
    const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, hedgeDelayMs: 5, timers: port.timers });
    const refused = [
      "sendTransaction", "requestAirdrop", "simulateTransaction", "getBalance", "getProgramAccounts",
      "GETSLOT", "getSlot ", " getSlot", "", "__proto__", "constructor", "toString", "hasOwnProperty",
    ];
    for (const method of refused) {
      for (const options of [undefined, { crossCheck: true }]) {
        await assert.rejects(reader.read(method as FailoverReadMethod, [], options), (error: unknown) =>
          error instanceof Error && error.constructor === Error && error.message === "RPC method not allowed");
      }
    }
    await clock.advance(100);
    assert.equal(calls.length, 0);
    assert.equal(port.sets.length, 0);
    assert.equal(clock.pending(), 0);
    assert.equal(reader.lastSlot("finalized"), null);
  });

  test("refuses values that only look like a read method name", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints(clock, { [A]: [{ result: 1 }] });
    const reader = createFailoverReader({ endpoints: [A], fetchImpl, timers: clock.timers });
    const lookalikes: unknown[] = [new String("getSlot"), { toString: () => "getSlot" }, ["getSlot"], 0, null, undefined, Symbol("getSlot")];
    for (const method of lookalikes) {
      await assert.rejects(reader.read(method as FailoverReadMethod, []), /^Error: RPC method not allowed$/);
    }
    assert.equal(calls.length, 0);
  });

  test("checks the method before params, a cancelled signal or cross-check", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints(clock, { [A]: [{ result: 1 }] });
    const lone = createFailoverReader({ endpoints: [A], fetchImpl, timers: clock.timers });
    const cancelled = new AbortController();
    cancelled.abort(new Error("private reason"));
    const attempts: Array<Promise<FailoverRead>> = [
      lone.read("sendTransaction" as FailoverReadMethod, "not-an-array" as unknown as unknown[]),
      lone.read("sendTransaction" as FailoverReadMethod, [], { signal: cancelled.signal }),
      lone.read("sendTransaction" as FailoverReadMethod, [], { crossCheck: true }),
    ];
    for (const attempt of attempts) {
      await assert.rejects(attempt, (error: unknown) =>
        error instanceof Error && !(error instanceof RpcError) && !(error instanceof RangeError) && error.message === "RPC method not allowed");
    }
    assert.equal(calls.length, 0);
  });

  test("sends each allowed read method as exactly one request", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints(clock, { [A]: [{ result: account(7, 1) }, { result: null }, { result: [] }, { result: 7 }, { result: null }] });
    const reader = createFailoverReader({ endpoints: [A], fetchImpl, timers: clock.timers });
    for (const method of READ_METHODS) {
      const outcome = await readAfter(clock, reader.read(method, ["Acct1"]));
      assert.equal(outcome.status, "observed", method);
    }
    assert.deepEqual(calls.map((call) => call.method), READ_METHODS);
  });
});

describe("context slots never go backwards for a commitment", () => {
  test("refuses an older slot and fails over to an endpoint at the same slot", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints(clock, {
      [A]: [{ result: account(100, 5) }, { result: account(99, 4), at: 3 }],
      [B]: [{ result: account(100, 6), at: 2 }],
    });
    const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, timers: clock.timers });
    const first = await readAfter(clock, reader.read("getAccountInfo", CONFIRMED));
    assert.equal(first.status === "observed" && first.slot, 100);
    assert.equal(reader.lastSlot("confirmed"), 100);

    const second = await readAfter(clock, reader.read("getAccountInfo", CONFIRMED));
    assert.equal(second.status, "observed");
    assert.equal(second.status === "observed" && second.slot, 100);
    assert.deepEqual(second.status === "observed" && second.value, account(100, 6));
    assert.deepEqual(second.failures, [{ endpoint: 0, host: "rpc-a.test", kind: "stale slot", code: 0, status: null, slot: 99 }]);
    assert.deepEqual(second.observations, [{ endpoint: 1, host: HOSTS[1], slot: 100 }]);
    // The second read starts at 10; B is asked only once A's stale answer arrives at 13.
    assert.deepEqual(calls.map((call) => [call.url, call.sentAt]), [[A, 0], [A, 10], [B, 13]]);
    assert.equal(reader.lastSlot("confirmed"), 100);
  });

  test("keeps a separate floor per commitment, getSlot answers included", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints(clock, {
      [A]: [{ result: 500 }, { result: account(300, 1) }, { result: account(200, 1) }, { result: account(150, 1) }, { result: 299 }],
      [B]: [{ result: account(201, 1) }, { result: 301 }],
    });
    const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, timers: clock.timers });
    const processed = await readAfter(clock, reader.read("getSlot", [{ commitment: "processed" }]));
    assert.equal(processed.status === "observed" && processed.slot, 500);
    // A lower slot is fine under another commitment.
    const confirmed = await readAfter(clock, reader.read("getAccountInfo", CONFIRMED));
    assert.equal(confirmed.status === "observed" && confirmed.slot, 300);
    // No config object means the node default, finalized.
    const bare = await readAfter(clock, reader.read("getAccountInfo", ["Acct1"]));
    assert.equal(bare.commitment, "finalized");
    assert.equal(bare.status === "observed" && bare.slot, 200);
    // A config object without a commitment is finalized too, so 150 is stale there.
    const noCommitment = await readAfter(clock, reader.read("getAccountInfo", ["Acct1", { encoding: "base64" }]));
    assert.equal(noCommitment.status === "observed" && noCommitment.slot, 201);
    assert.deepEqual(noCommitment.failures.map((failure) => [failure.kind, failure.slot]), [["stale slot", 150]]);
    // A getSlot answer is itself a context slot: 299 is behind the confirmed floor of 300.
    const slotRead = await readAfter(clock, reader.read("getSlot", [{ commitment: "confirmed" }]));
    assert.equal(slotRead.status === "observed" && slotRead.value, 301);
    assert.deepEqual(slotRead.failures.map((failure) => [failure.kind, failure.slot]), [["stale slot", 299]]);
    assert.deepEqual(["processed", "confirmed", "finalized", "max"].map((name) => reader.lastSlot(name)), [500, 301, 201, null]);
    assert.equal(calls.length, 7);
  });

  test("returns no value and keeps the floor when all endpoints lag", async () => {
    const clock = manualClock();
    const { fetchImpl } = fakeEndpoints(clock, {
      [A]: [{ result: account(100, 1) }, { result: account(90, 1) }],
      [B]: [{ result: account(95, 1) }],
      [C]: [{ result: account(99, 1) }],
    });
    const reader = createFailoverReader({ endpoints: [A, B, C], fetchImpl, timers: clock.timers });
    await readAfter(clock, reader.read("getAccountInfo", CONFIRMED));
    const behind = await readAfter(clock, reader.read("getAccountInfo", CONFIRMED));
    assert.equal(behind.status, "unavailable");
    assert.ok(!("value" in behind) && !("slot" in behind));
    assert.deepEqual(behind.observations, []);
    assert.deepEqual(behind.failures.map((failure) => [failure.endpoint, failure.kind, failure.slot]),
      [[0, "stale slot", 90], [1, "stale slot", 95], [2, "stale slot", 99]]);
    assert.equal(reader.lastSlot("confirmed"), 100);
  });

  test("accepts a slotless answer without moving the floor", async () => {
    const clock = manualClock();
    const { fetchImpl } = fakeEndpoints(clock, {
      [A]: [{ result: account(100, 1) }, { result: { slot: 5, blockTime: null, meta: null, transaction: {} } }],
    });
    const reader = createFailoverReader({ endpoints: [A], fetchImpl, timers: clock.timers });
    await readAfter(clock, reader.read("getAccountInfo", ["Acct1", { commitment: "finalized" }]));
    // A transaction's own slot is not the context slot it was observed at.
    const tx = await readAfter(clock, reader.read("getTransaction", ["synthetic-signature", { commitment: "finalized" }]));
    assert.equal(tx.status, "observed");
    assert.equal(tx.status === "observed" && tx.slot, null);
    assert.equal(reader.lastSlot("finalized"), 100);
  });

  test("an out-of-range context slot is invalid and cannot raise the floor", async () => {
    const forged = ['{"context":{"slot":-1},"value":null}', '{"context":{"slot":1.5},"value":null}',
      '{"context":{"slot":9007199254740992},"value":null}', '{"context":{"slot":1e300},"value":null}',
      '{"context":{"slot":"101"},"value":null}', '{"context":{},"value":null}', '{"value":null}'];
    for (const result of forged) {
      const clock = manualClock();
      const { fetchImpl } = fakeEndpoints(clock, {
        [A]: [{ raw: '{"jsonrpc":"2.0","id":1,"result":' + result + "}" }],
        [B]: [{ result: account(101, 1) }],
      });
      const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, timers: clock.timers });
      const outcome = await readAfter(clock, reader.read("getAccountInfo", CONFIRMED));
      assert.equal(outcome.status === "observed" && outcome.slot, 101, result);
      assert.deepEqual(outcome.failures, [{ endpoint: 0, host: "rpc-a.test", kind: "invalid response", code: 0, status: null }], result);
      assert.equal(reader.lastSlot("confirmed"), 101, result);
    }
  });
});

describe("cross-checked reads", () => {
  test("a disagreement is inconsistent, picks no value, asks no third endpoint", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints(clock, {
      [A]: [{ result: account(50, 10), at: 2 }],
      [B]: [{ result: account(50, 11), at: 3 }],
      [C]: [{ result: account(50, 10) }],
    });
    const reader = createFailoverReader({ endpoints: [A, B, C], fetchImpl, timers: clock.timers });
    const outcome = await readAfter(clock, reader.read("getAccountInfo", CONFIRMED, { crossCheck: true }));
    assert.equal(outcome.status, "inconsistent");
    assert.ok(!("value" in outcome) && !("slot" in outcome));
    assert.deepEqual(outcome.observations, [{ endpoint: 0, host: HOSTS[0], slot: 50 }, { endpoint: 1, host: HOSTS[1], slot: 50 }]);
    assert.deepEqual(outcome.failures, []);
    assert.equal(outcome.hedged, false);
    assert.deepEqual(calls.map((call) => call.url), [A, B]);
    assert.equal(reader.lastSlot("confirmed"), null);
    assert.equal(clock.pending(), 0);
  });

  test("agreement ignores context and key order, not array order or types", async () => {
    const wrap = (slot: number, value: unknown, extra: Record<string, unknown> = {}) => ({ context: { slot, ...extra }, value });
    const cases: Array<[string, unknown, unknown, "observed" | "inconsistent"]> = [
      ["context and key order", wrap(60, { lamports: 1, owner: "O" }), wrap(61, { owner: "O", lamports: 1 }, { apiVersion: "x" }), "observed"],
      ["both null", wrap(60, null), wrap(60, null), "observed"],
      ["array order", wrap(60, [1, 2]), wrap(60, [2, 1]), "inconsistent"],
      ["number and string", wrap(60, { lamports: 1 }), wrap(60, { lamports: "1" }), "inconsistent"],
      ["null and missing field", wrap(60, { owner: null }), wrap(60, {}), "inconsistent"],
      ["null and empty object", wrap(60, null), wrap(60, {}), "inconsistent"],
    ];
    for (const [name, left, right, expected] of cases) {
      const clock = manualClock();
      const { fetchImpl } = fakeEndpoints(clock, { [A]: [{ result: left }], [B]: [{ result: right, at: 2 }] });
      const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, timers: clock.timers });
      const outcome = await readAfter(clock, reader.read("getAccountInfo", CONFIRMED, { crossCheck: true }));
      assert.equal(outcome.status, expected, name);
      if (outcome.status === "observed") {
        // The newer of two agreeing answers is kept.
        const newer = (right as { context: { slot: number } }).context.slot > 60 ? right : left;
        assert.deepEqual(outcome.value, newer, name);
        assert.equal(reader.lastSlot("confirmed"), outcome.slot, name);
      } else {
        assert.equal(reader.lastSlot("confirmed"), null, name);
      }
    }
  });

  test("a failed or stale answer is replaced, never compared", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints(clock, {
      [A]: [{ result: account(100, 1) }, { result: account(90, 999) }, { throws: "socket closed for " + A }],
      [B]: [{ result: account(100, 7) }, { result: account(102, 7) }],
      [C]: [{ result: account(101, 7), at: 3 }, { result: account(103, 8), at: 3 }],
    });
    const reader = createFailoverReader({ endpoints: [A, B, C], fetchImpl, timers: clock.timers });
    await readAfter(clock, reader.read("getAccountInfo", CONFIRMED));
    // A is stale with another value: it is a failure, so B and C decide.
    const agreed = await readAfter(clock, reader.read("getAccountInfo", CONFIRMED, { crossCheck: true }));
    assert.equal(agreed.status, "observed");
    assert.equal(agreed.status === "observed" && agreed.slot, 101);
    assert.deepEqual(agreed.failures.map((failure) => [failure.endpoint, failure.kind]), [[0, "stale slot"]]);
    // A fails outright; the third endpoint fills in and disagrees with B.
    const split = await readAfter(clock, reader.read("getAccountInfo", CONFIRMED, { crossCheck: true }));
    assert.equal(split.status, "inconsistent");
    assert.deepEqual(split.observations.map((observation) => observation.endpoint), [1, 2]);
    assert.deepEqual(split.failures.map((failure) => [failure.endpoint, failure.kind]), [[0, "transport failure"]]);
    assert.equal(reader.lastSlot("confirmed"), 101);
    assert.equal(calls.length, 7);
  });

  test("an inconsistent read leaves the floor where it was", async () => {
    const clock = manualClock();
    const { fetchImpl } = fakeEndpoints(clock, {
      [A]: [{ result: account(50, 1) }, { result: account(70, 1) }, { result: account(55, 1) }],
      [B]: [{ result: account(70, 2) }],
    });
    const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, timers: clock.timers });
    await readAfter(clock, reader.read("getAccountInfo", CONFIRMED));
    const split = await readAfter(clock, reader.read("getAccountInfo", CONFIRMED, { crossCheck: true }));
    assert.equal(split.status, "inconsistent");
    assert.equal(reader.lastSlot("confirmed"), 50);
    // Had the disputed slot 70 been accepted, slot 55 would now be stale.
    const later = await readAfter(clock, reader.read("getAccountInfo", CONFIRMED));
    assert.equal(later.status === "observed" && later.slot, 55);
    assert.deepEqual(later.failures, []);
  });
});

describe("endpoint credentials stay out of outcomes and errors", () => {
  test("no failure or observation carries a path, query or provider text", async () => {
    const clock = manualClock();
    const { fetchImpl } = fakeEndpoints(clock, {
      [A]: [
        { throws: "socket closed for " + A },
        { rpcError: { code: -32005, message: "node behind, see " + A } },
        { result: account(100, 1) },
        { result: account(90, 1) },
      ],
      [B]: [
        { http: 503, body: "upstream down at " + B },
        { raw: JSON.stringify({ jsonrpc: "2.0", id: 999, result: B }) },
        { result: account(100, 1) },
      ],
      [C]: [{ raw: "<html>" + C + "</html>" }, "hang"],
    });
    const reader = createFailoverReader({ endpoints: [A, B, C], fetchImpl, timeoutMs: 30, timers: clock.timers });
    const outcomes = [
      await readAfter(clock, reader.read("getAccountInfo", CONFIRMED)),
      await readAfter(clock, reader.read("getAccountInfo", CONFIRMED), 40),
      await readAfter(clock, reader.read("getAccountInfo", CONFIRMED)),
      await readAfter(clock, reader.read("getAccountInfo", CONFIRMED)),
    ];
    const failure = (endpoint: number, kind: FailoverFailureKind, code: number, status: number | null): FailoverFailure =>
      ({ endpoint, host: HOSTS[endpoint]!, kind, code, status });
    assert.deepEqual(outcomes.map((outcome) => outcome.failures), [
      [failure(0, "transport failure", 0, null), failure(1, "HTTP failure", 503, 503), failure(2, "non-JSON response", 200, 200)],
      [failure(0, "RPC error", -32005, 200), failure(1, "invalid response", 0, 200), failure(2, "timeout", 0, null)],
      [],
      [{ ...failure(0, "stale slot", 0, null), slot: 90 }],
    ]);
    assert.deepEqual(outcomes.map((outcome) => outcome.observations), [[], [], [{ endpoint: 0, host: HOSTS[0], slot: 100 }], [{ endpoint: 1, host: HOSTS[1], slot: 100 }]]);
    // Every kind showed up, so the leak check covers each one.
    assert.deepEqual([...new Set(outcomes.flatMap((outcome) => outcome.failures.map((item) => item.kind)))].sort(), [...ALL_KINDS].sort());
    assertNoLeak(outcomes, ["socket closed", "node behind", "upstream", "<html>"]);
    const summary = summarizeFailoverObservations(outcomes);
    assert.equal(summary.redactionClean, true);
    assert.deepEqual(summary.flagged, []);
    assert.deepEqual(ALL_KINDS.map((kind) => summary.failureKinds[kind]), [1, 1, 1, 1, 1, 1, 1]);
    assertNoLeak(summary);
  });

  test("caller-visible errors name no endpoint path, query or user", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints(clock, { [A]: ["hang"], [B]: ["hang"] });
    const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, hedgeDelayMs: 5, timers: clock.timers });
    const controller = new AbortController();
    const pending = reader.read("getSlot", [], { signal: controller.signal });
    const refused = assert.rejects(pending, (error: unknown) => {
      assert.ok(error instanceof RpcError);
      assertNoLeak(String(error), ["private reason"]);
      assertNoLeak(error.message);
      assertNoLeak(error);
      return true;
    });
    await clock.advance(10);
    assert.equal(calls.length, 2);
    controller.abort(new Error("private reason " + A));
    await refused;
    const configs: Array<{ endpoints: string[]; marker: string }> = [
      { endpoints: [A, A], marker: "repeats" },
      { endpoints: ["ftp://rpc-a.test/SYNTH-PATH-TOKEN-A?api-key=synthetic-query-a"], marker: "http or https" },
      { endpoints: ["https://synth-user@rpc-a.test/SYNTH-PATH-TOKEN-A?api-key=synthetic-query-a"], marker: "credentials" },
    ];
    for (const { endpoints, marker } of configs) {
      assert.throws(() => createFailoverReader({ endpoints, fetchImpl }), (error: unknown) => {
        assert.ok(error instanceof RangeError && error.message.includes(marker));
        assertNoLeak(error.message, ["synth-user", "rpc-a"]);
        return true;
      });
    }
  });

  test("the summary flags a host that carries a token-like label", async () => {
    const tokenHost = "https://api-key=synthetic-host-label.test/";
    const clock = manualClock();
    const { fetchImpl } = fakeEndpoints(clock, { [tokenHost]: [{ throws: "refused" }], [B]: [{ result: account(9, 1) }] });
    // The URL parser keeps "=" in a host name, so the reader accepts this endpoint as is.
    const reader = createFailoverReader({ endpoints: [tokenHost, B], fetchImpl, timers: clock.timers });
    const outcome = await readAfter(clock, reader.read("getAccountInfo", CONFIRMED));
    assert.equal(outcome.failures[0]?.host, "api-key=synthetic-host-label.test");
    const summary = summarizeFailoverObservations([outcome]);
    assert.equal(summary.redactionClean, false);
    assert.deepEqual(summary.flagged, [{ read: 0, record: "failure", at: 0 }]);
    assert.equal(summary.failureKinds["transport failure"], 0);
    assert.deepEqual(summary.endpoints, [{ endpoint: 1, host: HOSTS[1], attempts: 1, answers: 1, failures: 0 }]);
    assertNoLeak(summary, ["synthetic-host-label"]);
  });
});

describe("hedged reads", () => {
  test("fires the hedge exactly at the delay on a slow primary", async () => {
    const clock = manualClock();
    const port = recordingPort(clock);
    const { fetchImpl, calls } = fakeEndpoints(clock, { [A]: [{ result: account(20, 1), at: 80 }], [B]: [{ result: account(21, 1), at: 5 }] });
    const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, timeoutMs: 100, hedgeDelayMs: 20, timers: port.timers });
    const pending = reader.read("getAccountInfo", CONFIRMED);
    await clock.advance(19);
    assert.deepEqual(calls.map((call) => call.url), [A]);
    await clock.advance(1);
    assert.deepEqual(calls.map((call) => [call.url, call.sentAt]), [[A, 0], [B, 20]]);
    const outcome = await readAfter(clock, pending, 5);
    assert.equal(outcome.status === "observed" && outcome.slot, 21);
    assert.equal(outcome.hedged, true);
    assert.deepEqual(outcome.observations, [{ endpoint: 1, host: HOSTS[1], slot: 21 }]);
    assert.deepEqual(outcome.failures, []);
    // The slow primary is cancelled and no timer is left behind.
    assert.deepEqual(calls.map((call) => call.cancelled), [true, false]);
    assert.deepEqual(port.sets.map((set) => [set.delayMs, set.at]), [[100, 0], [20, 0], [100, 20]]);
    assert.equal(clock.pending(), 0);
    const summary = summarizeFailoverObservations([outcome]);
    assert.deepEqual([summary.hedged, summary.hedgeWins], [1, 1]);
    assert.deepEqual(summary.endpoints, [{ endpoint: 1, host: HOSTS[1], attempts: 1, answers: 1, failures: 0 }]);
  });

  test("a fast primary clears the hedge timer and sends no hedge", async () => {
    const clock = manualClock();
    const port = recordingPort(clock);
    const { fetchImpl, calls } = fakeEndpoints(clock, { [A]: [{ result: account(30, 1), at: 5 }], [B]: [{ result: account(30, 1) }] });
    const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, hedgeDelayMs: 20, timers: port.timers });
    const outcome = await readAfter(clock, reader.read("getAccountInfo", CONFIRMED), 5);
    assert.equal(outcome.status, "observed");
    assert.equal(outcome.hedged, false);
    const hedge = port.sets.find((set) => set.delayMs === 20);
    assert.ok(hedge !== undefined);
    assert.deepEqual(port.clears.filter((clear) => clear.handle === hedge.handle).map((clear) => clear.at), [5]);
    await clock.advance(1_000);
    assert.deepEqual(calls.map((call) => call.url), [A]);
    assert.equal(clock.pending(), 0);
    const summary = summarizeFailoverObservations([outcome]);
    assert.deepEqual([summary.hedged, summary.hedgeWins], [0, 0]);
  });

  test("a primary answering after the hedge cancels the hedge request", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints(clock, { [A]: [{ result: account(40, 1), at: 25 }], [B]: [{ result: account(41, 1), at: 50 }] });
    const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, hedgeDelayMs: 20, timers: clock.timers });
    const outcome = await readAfter(clock, reader.read("getAccountInfo", CONFIRMED), 30);
    assert.equal(outcome.status === "observed" && outcome.slot, 40);
    assert.equal(outcome.hedged, true);
    assert.deepEqual(calls.map((call) => [call.url, call.cancelled]), [[A, false], [B, true]]);
    assert.equal(clock.pending(), 0);
    const summary = summarizeFailoverObservations([outcome]);
    assert.deepEqual([summary.hedged, summary.hedgeWins], [1, 0]);
  });

  test("a failover before the delay is not the hedge", async () => {
    for (const [bAt, cAt, winner, wins] of [[60, 5, 2, 1], [17, 30, 1, 0]] as const) {
      const clock = manualClock();
      const { fetchImpl, calls } = fakeEndpoints(clock, {
        [A]: [{ throws: "socket closed for " + A, at: 5 }],
        [B]: [{ result: account(70, 1), at: bAt }],
        [C]: [{ result: account(71, 1), at: cAt }],
      });
      const reader = createFailoverReader({ endpoints: [A, B, C], fetchImpl, timeoutMs: 100, hedgeDelayMs: 20, timers: clock.timers });
      const outcome = await readAfter(clock, reader.read("getAccountInfo", CONFIRMED), 80);
      // A fails at 5, so B is a failover; the hedge at 20 goes to C.
      assert.deepEqual(calls.map((call) => [call.url, call.sentAt]), [[A, 0], [B, 5], [C, 20]]);
      assert.equal(outcome.hedged, true);
      assert.deepEqual(outcome.observations.map((observation) => observation.endpoint), [winner]);
      assert.deepEqual(outcome.failures.map((failure) => [failure.endpoint, failure.kind]), [[0, "transport failure"]]);
      assert.deepEqual(calls.map((call) => call.cancelled), winner === 2 ? [false, true, false] : [false, false, true]);
      // C overtaking B is a hedge win; B answering first is a plain failover.
      assert.equal(summarizeFailoverObservations([outcome]).hedgeWins, wins);
      assert.equal(clock.pending(), 0);
    }
  });

  test("never hedges one endpoint or a cross-checked read", async () => {
    const clock = manualClock();
    const port = recordingPort(clock);
    const { fetchImpl, calls } = fakeEndpoints(clock, {
      [A]: [{ result: account(80, 1), at: 50 }],
      [B]: [{ result: account(80, 1), at: 50 }],
      [C]: [{ result: account(80, 1) }],
    });
    const lone = createFailoverReader({ endpoints: [A], fetchImpl, hedgeDelayMs: 5, timers: port.timers });
    const single = await readAfter(clock, lone.read("getAccountInfo", CONFIRMED), 60);
    assert.equal(single.hedged, false);
    const checked = createFailoverReader({ endpoints: [A, B, C], fetchImpl, hedgeDelayMs: 5, timers: port.timers });
    const crossed = await readAfter(clock, checked.read("getAccountInfo", CONFIRMED, { crossCheck: true }), 60);
    assert.equal(crossed.status, "observed");
    assert.equal(crossed.hedged, false);
    // Only per-attempt timeouts were set: no 5 ms hedge timer.
    assert.deepEqual(port.sets.map((set) => set.delayMs), [5_000, 5_000, 5_000]);
    assert.deepEqual(calls.map((call) => call.url), [A, A, B]);
  });

  test("a hedged read whose requests both hang ends unavailable", async () => {
    const clock = manualClock();
    const { fetchImpl, calls } = fakeEndpoints(clock, { [A]: ["hang"], [B]: ["hang"] });
    const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, timeoutMs: 30, hedgeDelayMs: 10, timers: clock.timers });
    const pending = reader.read("getSlot", []);
    await clock.advance(39);
    assert.deepEqual(calls.map((call) => [call.url, call.sentAt]), [[A, 0], [B, 10]]);
    const outcome = await readAfter(clock, pending, 1);
    assert.equal(outcome.status, "unavailable");
    assert.equal(outcome.hedged, true);
    assert.deepEqual(outcome.failures.map((failure) => [failure.endpoint, failure.kind]), [[0, "timeout"], [1, "timeout"]]);
    assert.deepEqual(calls.map((call) => call.aborted()), [true, true]);
    assert.equal(clock.pending(), 0);
    const summary = summarizeFailoverObservations([outcome]);
    assert.deepEqual([summary.unavailable, summary.hedged, summary.hedgeWins, summary.failureKinds.timeout], [1, 1, 0, 2]);
  });
});

const observation = (endpoint: number, slot: number | null = null, host: string | null = HOSTS[endpoint] ?? null): FailoverObservation =>
  ({ endpoint, host, slot });
const failed = (endpoint: number, kind: FailoverFailureKind = "transport failure"): FailoverFailure =>
  ({ endpoint, host: HOSTS[endpoint] ?? null, kind, code: 0, status: null });

/** A hand-made read outcome; defaults to an unhedged observed read with no records. */
function made(parts: {
  status?: FailoverRead["status"];
  commitment?: string;
  hedged?: boolean;
  observations?: unknown[];
  failures?: unknown[];
  slot?: number | null;
}): FailoverRead {
  const base = {
    method: "getAccountInfo" as const,
    commitment: parts.commitment ?? "confirmed",
    observations: (parts.observations ?? []) as FailoverObservation[],
    failures: (parts.failures ?? []) as FailoverFailure[],
    hedged: parts.hedged ?? false,
  };
  const status = parts.status ?? "observed";
  return status === "observed" ? { ...base, status, value: null, slot: parts.slot ?? null } : { ...base, status };
}

describe("summarizeFailoverObservations", () => {
  test("an empty list gives zero counts and lists every failure kind", () => {
    assert.deepEqual(summarizeFailoverObservations([]), {
      reads: 0, observed: 0, inconsistent: 0, unavailable: 0, hedged: 0, hedgeWins: 0,
      endpoints: [],
      failureKinds: Object.fromEntries(ALL_KINDS.map((kind) => [kind, 0])),
      highestSlots: [],
      flagged: [],
      redactionClean: true,
    });
  });

  test("agrees with the reader on counts and newest slot per commitment", async () => {
    const clock = manualClock();
    const { fetchImpl } = fakeEndpoints(clock, {
      [A]: [
        { result: account(100, 1) }, { result: account(90, 1) }, { result: 300 },
        { throws: "socket closed" }, { result: account(106, 1) }, { result: null },
      ],
      [B]: [{ result: account(105, 1) }, { http: 429, body: "slow down" }, { result: account(106, 2) }],
      [C]: [{ result: account(80, 1) }],
    });
    const reader = createFailoverReader({ endpoints: [A, B, C], fetchImpl, timers: clock.timers });
    const outcomes = [
      await readAfter(clock, reader.read("getAccountInfo", CONFIRMED)),
      await readAfter(clock, reader.read("getAccountInfo", CONFIRMED)),
      await readAfter(clock, reader.read("getSlot", [{ commitment: "processed" }])),
      await readAfter(clock, reader.read("getAccountInfo", ["Acct1"])),
      await readAfter(clock, reader.read("getAccountInfo", CONFIRMED, { crossCheck: true })),
      await readAfter(clock, reader.read("getTransaction", ["synthetic-signature"])),
    ];
    assert.deepEqual(outcomes.map((outcome) => outcome.status), ["observed", "observed", "observed", "observed", "inconsistent", "observed"]);
    const summary = summarizeFailoverObservations(outcomes);
    assert.deepEqual([summary.reads, summary.observed, summary.inconsistent, summary.unavailable, summary.hedged], [6, 5, 1, 0, 0]);
    assert.deepEqual(summary.highestSlots, [
      { commitment: "confirmed", slot: 105 },
      { commitment: "finalized", slot: 80 },
      { commitment: "processed", slot: 300 },
    ]);
    for (const { commitment, slot } of summary.highestSlots) assert.equal(reader.lastSlot(commitment), slot);
    assert.deepEqual(summary.endpoints, [
      { endpoint: 0, host: HOSTS[0], attempts: 6, answers: 4, failures: 2 },
      { endpoint: 1, host: HOSTS[1], attempts: 3, answers: 2, failures: 1 },
      { endpoint: 2, host: HOSTS[2], attempts: 1, answers: 1, failures: 0 },
    ]);
    const records = outcomes.reduce((total, outcome) => total + outcome.observations.length + outcome.failures.length, 0);
    assert.equal(summary.endpoints.reduce((total, row) => total + row.attempts, 0), records);
    assert.deepEqual(ALL_KINDS.filter((kind) => summary.failureKinds[kind] > 0).map((kind) => [kind, summary.failureKinds[kind]]),
      [["transport failure", 1], ["HTTP failure", 1], ["stale slot", 1]]);
    assert.equal(summary.redactionClean, true);
  });

  test("a hedge win needs an answer that overtook a live attempt", () => {
    const leaky = { ...failed(1), url: A };
    const cases: Array<[string, FailoverRead, number]> = [
      ["hedge answered, primary in flight", made({ hedged: true, observations: [observation(1)] }), 1],
      ["failover answered after the primary failed", made({ hedged: true, observations: [observation(1)], failures: [failed(0)] }), 0],
      ["hedge overtook a live failover", made({ hedged: true, observations: [observation(2)], failures: [failed(0)] }), 1],
      ["every earlier attempt failed", made({ hedged: true, observations: [observation(2)], failures: [failed(1), failed(0)] }), 0],
      ["no hedge was sent", made({ observations: [observation(1)] }), 0],
      ["the primary answered", made({ hedged: true, observations: [observation(0)] }), 0],
      ["hedged but unavailable", made({ status: "unavailable", hedged: true, failures: [failed(0), failed(1)] }), 0],
      ["hedged but inconsistent", made({ status: "inconsistent", hedged: true, observations: [observation(0), observation(1)] }), 0],
      ["a flagged failure may fill the gap", made({ hedged: true, observations: [observation(2)], failures: [failed(0), leaky] }), 0],
      ["a flagged answer has no known position", made({ hedged: true, observations: [{ ...observation(1), url: A }] }), 0],
    ];
    for (const [name, read, wins] of cases) {
      assert.equal(summarizeFailoverObservations([read]).hedgeWins, wins, name);
    }
    const all = summarizeFailoverObservations(cases.map(([, read]) => read));
    assert.deepEqual([all.hedged, all.hedgeWins], [9, 2]);
  });

  test("flags off-contract records by position and leaves them uncounted", () => {
    const hidden = observation(0, 5);
    Object.defineProperty(hidden, "url", { value: A, enumerable: false });
    const keyed = { ...observation(0, 5), [Symbol("url")]: A };
    const observations: unknown[] = [
      observation(0, 5),
      { ...observation(0, 5), url: A },
      observation(0, 5, "rpc-a.test/v1"),
      observation(0, 5, "rpc-a.test?api-key=synthetic-query-a"),
      observation(0, 5, "synth-user@rpc-a.test"),
      observation(0, 5, "RPC-A.TEST"),
      observation(0, 5, "rpc-a.test#frag"),
      observation(0, -1),
      observation(-1),
      observation(1.5),
      { endpoint: "0", host: HOSTS[0], slot: 5 },
      { endpoint: 0, slot: 5 },
      hidden,
      keyed,
      null,
      [0, HOSTS[0], 5],
    ];
    const failures: unknown[] = [
      failed(1),
      { ...failed(1), kind: "socket closed for " + A },
      { ...failed(1), kind: "__proto__" },
      { ...failed(1), kind: "toString" },
      { ...failed(1), code: "503" },
      { ...failed(1), status: "503" },
      { ...failed(1), message: "provider text" },
      { ...failed(1), slot: "90" },
      { ...failed(1), host: "api-key=synthetic-query-a.rpc-b.test" },
      { ...failed(1), host: "rpc-b.test:8899/SYNTH-PATH-TOKEN-B" },
      { endpoint: 1, host: HOSTS[1], kind: "timeout", code: 0 },
      { ...failed(1, "stale slot"), slot: 90 },
    ];
    const summary = summarizeFailoverObservations([made({ status: "unavailable", observations, failures })]);
    assert.deepEqual(summary.flagged, [
      ...observations.map((_, at) => ({ read: 0, record: "observation" as const, at })).slice(1),
      ...failures.map((_, at) => ({ read: 0, record: "failure" as const, at })).slice(1, -1),
    ]);
    assert.equal(summary.redactionClean, false);
    assert.deepEqual(summary.endpoints, [
      { endpoint: 0, host: HOSTS[0], attempts: 1, answers: 1, failures: 0 },
      { endpoint: 1, host: HOSTS[1], attempts: 2, answers: 0, failures: 2 },
    ]);
    assert.deepEqual([summary.failureKinds["transport failure"], summary.failureKinds["stale slot"], summary.failureKinds.timeout], [1, 1, 0]);
    assertNoLeak(summary, ["synth-user", "RPC-A", "#frag", "socket closed", "provider text"]);
  });

  test("refuses input that is not a read outcome, naming only position", () => {
    for (const reads of [null, undefined, "reads", { length: 1, 0: made({}) }, 7]) {
      assert.throws(() => summarizeFailoverObservations(reads as unknown as FailoverRead[]), (error: unknown) =>
        error instanceof TypeError && error.message === "reads must be an array");
    }
    const good = made({});
    const bad: unknown[] = [
      null, 42, [], "observed",
      { ...good, status: "pending" },
      { ...good, status: undefined },
      { ...good, commitment: 5 },
      { ...good, hedged: "yes" },
      { ...good, observations: null },
      { ...good, failures: { length: 0 } },
      { ...good, slot: "100" },
      { ...good, slot: -1 },
      { ...good, slot: 1.5 },
      { ...good, slot: 2 ** 53 },
      { ...good, slot: undefined },
    ];
    for (const read of bad) {
      assert.throws(() => summarizeFailoverObservations([good, read as FailoverRead]), (error: unknown) =>
        error instanceof TypeError && error.message === "read 1 is not a failover read outcome");
    }
    assert.throws(() => summarizeFailoverObservations([{ ...good, commitment: A } as unknown as FailoverRead, { ...good, hedged: A } as unknown as FailoverRead]),
      (error: unknown) => {
        assert.ok(error instanceof TypeError);
        assertNoLeak(error.message);
        return error.message === "read 1 is not a failover read outcome";
      });
  });

  test("keeps the newest accepted slot per commitment, odd names included", () => {
    const reads = [
      made({ slot: 10 }), made({ slot: 12 }), made({ slot: 11 }),
      made({ commitment: "__proto__", slot: 5 }),
      made({ commitment: "constructor", slot: 7 }),
      made({ commitment: "toString", slot: null }),
      made({ commitment: "finalized", slot: 0 }),
      made({ commitment: "Zeta", slot: 3 }),
      made({ status: "inconsistent", observations: [observation(0, 99), observation(1, 99)] }),
      made({ status: "unavailable", commitment: "lost", failures: [{ ...failed(0, "stale slot"), slot: 98 }] }),
    ];
    assert.deepEqual(summarizeFailoverObservations(reads).highestSlots, [
      { commitment: "Zeta", slot: 3 },
      { commitment: "__proto__", slot: 5 },
      { commitment: "confirmed", slot: 12 },
      { commitment: "constructor", slot: 7 },
      { commitment: "finalized", slot: 0 },
    ]);
  });

  test("orders endpoints by number and nulls a disputed host", () => {
    const summary = summarizeFailoverObservations([
      made({ status: "unavailable", failures: [failed(2 ** 32 + 1), failed(2 ** 32), failed(10), failed(9)] }),
      made({ observations: [observation(0, 1)] }),
      made({ observations: [observation(0, 2)] }),
      made({ observations: [observation(2, 1, "rpc-c.test")] }),
      made({ observations: [observation(2, 1, "rpc-z.test")] }),
      made({ observations: [observation(3, 1, null)] }),
      made({ observations: [observation(3, 1, null)] }),
    ]);
    // Positions of 2^32 and up are not array indices; only the explicit sort orders them.
    assert.deepEqual(summary.endpoints, [
      { endpoint: 0, host: HOSTS[0], attempts: 2, answers: 2, failures: 0 },
      { endpoint: 2, host: null, attempts: 2, answers: 2, failures: 0 },
      { endpoint: 3, host: null, attempts: 2, answers: 2, failures: 0 },
      { endpoint: 9, host: null, attempts: 1, answers: 0, failures: 1 },
      { endpoint: 10, host: null, attempts: 1, answers: 0, failures: 1 },
      { endpoint: 2 ** 32, host: null, attempts: 1, answers: 0, failures: 1 },
      { endpoint: 2 ** 32 + 1, host: null, attempts: 1, answers: 0, failures: 1 },
    ]);
    assert.equal(summary.redactionClean, true);
  });

  test("leaves a frozen input untouched and returns fresh results", () => {
    const freeze = <T>(value: T): T => {
      if (typeof value === "object" && value !== null) {
        for (const key of Object.keys(value)) freeze((value as Record<string, unknown>)[key]);
        Object.freeze(value);
      }
      return value;
    };
    const reads = freeze([
      made({ hedged: true, observations: [observation(1, 40)], slot: 40 }),
      made({ status: "unavailable", failures: [failed(0, "timeout"), failed(1, "RPC error")] }),
    ]);
    const before = JSON.stringify(reads);
    const first = summarizeFailoverObservations(reads);
    const second = summarizeFailoverObservations(reads);
    assert.deepEqual(first, second);
    assert.notEqual(first.endpoints, second.endpoints);
    assert.notEqual(first.failureKinds, second.failureKinds);
    assert.equal(JSON.stringify(reads), before);
    assert.deepEqual([first.hedgeWins, first.failureKinds.timeout, first.failureKinds["RPC error"]], [1, 1, 1]);
    assert.deepEqual(first.highestSlots, [{ commitment: "confirmed", slot: 40 }]);
  });
});
