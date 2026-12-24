import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { inspect } from "node:util";
import fc from "fast-check";
import { createEndpointBreaker, type EndpointBreaker, type EndpointVerdict } from "../src/endpoint-breaker.js";
import {
  createHedgedLanes,
  type HedgedLanesOptions,
  type HedgedRead,
  type HedgedReadMethod,
  type LaneRead,
} from "../src/hedged-lanes.js";
import { readRpc, type FailoverTimers, type FetchLike } from "../src/index.js";

// Synthetic and offline: lanes are local functions and time is driven by hand.
const HEDGE = 200;
const ATTEMPT = 1_500;
const TOTAL = 5_000;
const KEYED_URL = "https://rpc.test/v1/SYNTH-PATH-TOKEN";
const CANCELLED = { name: "Error", message: "hedged read cancelled by the caller" };

/** What a fake lane does. It never reacts to an abort, so its answer or error still comes late. */
type Reply = "hang" | { after: number; value: unknown } | { after: number; error: unknown };

/** Let every settled promise run its handlers. */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function manualClock() {
  let now = 0;
  let nextId = 1;
  const due: Array<{ id: number; at: number; callback: () => void }> = [];
  const after = (delayMs: number, callback: () => void): number => {
    const id = nextId;
    nextId += 1;
    due.push({ id, at: now + delayMs, callback });
    return id;
  };
  /** Timers the reader holds, kept apart from the timers of the fake lanes. */
  const held: number[] = [];
  let strayClears = 0;
  const release = (handle: unknown): boolean => {
    const at = held.indexOf(handle as number);
    if (at >= 0) held.splice(at, 1);
    return at >= 0;
  };
  const timers: FailoverTimers = {
    set(callback, delayMs) {
      const id = after(delayMs, () => { release(id); callback(); });
      held.push(id);
      return id;
    },
    clear(handle) {
      if (release(handle)) due.splice(due.findIndex((entry) => entry.id === handle), 1);
      else strayClears += 1;
    },
  };
  /** Fire the next timer. Timers due at the same moment fire in the order they were set. */
  const step = async (): Promise<boolean> => {
    due.sort((left, right) => left.at - right.at || left.id - right.id);
    const first = due.shift();
    if (first === undefined) return false;
    now = first.at;
    first.callback();
    await flush();
    return true;
  };
  return {
    now: () => now,
    after,
    timers,
    /** Reader timers still running. */
    held: () => held.length,
    /** Clears of a timer that had already fired or been cleared. */
    strayClears: () => strayClears,
    /** Fire timers until the promise settles. Time stops at that moment. */
    async finish<T>(promise: Promise<T>): Promise<{ value: T; tookMs: number }> {
      const from = now;
      let settled = false;
      const mark = () => { settled = true; };
      promise.then(mark, mark);
      await flush();
      while (!settled) assert.ok(await step(), "the read is stuck");
      return { value: await promise, tookMs: now - from };
    },
    /** Fire everything left, such as late answers. */
    async drain(): Promise<void> {
      while (await step()) { /* keep going */ }
    },
  };
}
type Clock = ReturnType<typeof manualClock>;

interface Call { lane: number; at: number; method: string; params: readonly unknown[]; signal: AbortSignal }

/** One fake lane per reply, with a log of every call and of every lane that saw an abort. */
function fakeLanes(clock: Clock, replies: readonly Reply[]) {
  const calls: Call[] = [];
  const aborted: number[] = [];
  const lanes = replies.map((reply, lane): LaneRead => (method, params, signal) => {
    calls.push({ lane, at: clock.now(), method, params, signal });
    signal.addEventListener("abort", () => { aborted.push(lane); });
    return new Promise((resolve, reject) => {
      if (reply === "hang") return;
      clock.after(reply.after, () => { if ("error" in reply) reject(reply.error); else resolve(reply.value); });
    });
  });
  return { lanes, calls, aborted, started: () => calls.map(({ lane, at }) => [lane, at]) };
}

function setup(replies: readonly Reply[], options: Partial<HedgedLanesOptions> = {}) {
  const clock = manualClock();
  const fake = fakeLanes(clock, replies);
  const reader = createHedgedLanes({
    lanes: fake.lanes, hedgeDelayMs: HEDGE, attemptMs: ATTEMPT, totalMs: TOTAL, timers: clock.timers, ...options,
  });
  return { clock, reader, ...fake };
}

/** An order that logs every claim and every report, around a real or a fake one. */
function watched(inner: EndpointBreaker) {
  const claims: number[] = [];
  const reports: Array<[lane: number, verdict: EndpointVerdict]> = [];
  const order: EndpointBreaker = {
    claim(untried) {
      const { endpoint, report } = inner.claim(untried);
      claims.push(endpoint);
      return { endpoint, report(verdict) { reports.push([endpoint, verdict]); report(verdict); } };
    },
  };
  return { order, claims, reports };
}

/** After a read: no timer is left, none was cleared twice, and nothing late changes the outcome. */
async function assertQuiet(clock: Clock, outcome?: HedgedRead): Promise<void> {
  assert.equal(clock.held(), 0, "a reader timer is left");
  const before = structuredClone(outcome);
  await clock.drain();
  assert.deepEqual(outcome, before);
  assert.equal(clock.held(), 0, "a late reply started a timer");
  assert.equal(clock.strayClears(), 0, "a dead timer was cleared");
}

describe("hedged lanes timing", () => {
  test("two hung lanes cost two hedge delays and not two timeouts", async () => {
    const { clock, reader, started, aborted } = setup(["hang", "hang", { after: 30, value: "blockhash" }]);
    const { value, tookMs } = await clock.finish(reader.read("getLatestBlockhash", []));
    assert.deepEqual(value, { status: "observed", value: "blockhash", lane: 2, launched: 3, hedges: 2, failures: [] });
    assert.equal(tookMs, 2 * HEDGE + 30);
    assert.deepEqual(started(), [[0, 0], [1, HEDGE], [2, 2 * HEDGE]]);
    assert.deepEqual(aborted, [0, 1]);
    await assertQuiet(clock, value);
  });

  test("three hung lanes end when the last one times out", async () => {
    const { clock, reader, aborted } = setup(["hang", "hang", "hang"]);
    const { value, tookMs } = await clock.finish(reader.read("getSlot", []));
    assert.deepEqual(value, {
      status: "unavailable",
      reason: "every-lane-failed",
      launched: 3,
      hedges: 2,
      failures: [{ lane: 0, kind: "timeout" }, { lane: 1, kind: "timeout" }, { lane: 2, kind: "timeout" }],
    });
    assert.equal(tookMs, 1_900);
    assert.deepEqual(aborted, [0, 1, 2]);
    await assertQuiet(clock, value);
  });

  test("a fast first answer starts no other lane", async () => {
    const { clock, reader, started, aborted } = setup([{ after: HEDGE - 1, value: 7 }, "hang"]);
    const { value } = await clock.finish(reader.read("getSlot", []));
    assert.deepEqual(value, { status: "observed", value: 7, lane: 0, launched: 1, hedges: 0, failures: [] });
    assert.deepEqual(started(), [[0, 0]]);
    assert.deepEqual(aborted, []);
    await assertQuiet(clock, value);
  });

  test("a fast failure starts the next lane at once and restarts the hedge delay", async () => {
    const { clock, reader, started } = setup([{ after: 5, error: new Error("down") }, "hang", { after: 10, value: 7 }]);
    const { value, tookMs } = await clock.finish(reader.read("getSlot", []));
    assert.deepEqual(started(), [[0, 0], [1, 5], [2, 5 + HEDGE]]);
    assert.equal(tookMs, 15 + HEDGE);
    assert.deepEqual(value, {
      status: "observed", value: 7, lane: 2, launched: 3, hedges: 1, failures: [{ lane: 0, kind: "failed" }],
    });
    await assertQuiet(clock, value);
  });

  test("a lane that throws at once fails like one that rejects", async () => {
    const clock = manualClock();
    const throwing: LaneRead = () => { throw new Error("not configured"); };
    const { lanes } = fakeLanes(clock, [{ after: 1, value: 7 }]);
    const reader = createHedgedLanes({
      lanes: [throwing, throwing, lanes[0]!], hedgeDelayMs: HEDGE, attemptMs: ATTEMPT, totalMs: TOTAL, timers: clock.timers,
    });
    const { value, tookMs } = await clock.finish(reader.read("getSlot", []));
    assert.equal(tookMs, 1);
    assert.deepEqual(value, {
      status: "observed", value: 7, lane: 2, launched: 3, hedges: 0,
      failures: [{ lane: 0, kind: "failed" }, { lane: 1, kind: "failed" }],
    });
    await assertQuiet(clock, value);
  });

  test("a hedged first lane can still win and aborts the hedge", async () => {
    const { clock, reader, aborted } = setup([{ after: 300, value: "slow" }, { after: 300, value: "hedge" }]);
    const { value } = await clock.finish(reader.read("getBlock", [5]));
    assert.deepEqual(value, { status: "observed", value: "slow", lane: 0, launched: 2, hedges: 1, failures: [] });
    assert.deepEqual(aborted, [1]);
    await assertQuiet(clock, value);
  });

  test("eight hung lanes all start one hedge delay apart", async () => {
    const { clock, reader, started } = setup(new Array<Reply>(8).fill("hang"));
    const { value, tookMs } = await clock.finish(reader.read("getSlot", []));
    assert.deepEqual(started(), [0, 1, 2, 3, 4, 5, 6, 7].map((lane) => [lane, lane * HEDGE]));
    assert.equal(tookMs, 7 * HEDGE + ATTEMPT);
    assert.equal(value.launched, 8);
    assert.equal(value.hedges, 7);
    await assertQuiet(clock, value);
  });

  test("late answers and late errors change nothing", async () => {
    const { clock, reader } = setup([
      { after: 2_000, value: "late answer" }, { after: 2_000, error: new Error("late error") }, { after: 1, value: "won" },
    ]);
    const { value } = await clock.finish(reader.read("getSlot", []));
    assert.equal(value.status === "observed" && value.value, "won");
    assert.ok(clock.now() < 2_000);
    // Both late replies arrive here. An unhandled rejection would fail this test.
    await assertQuiet(clock, value);
    assert.ok(clock.now() >= 2_000 + HEDGE);
  });

  test("the global timers are the default", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { reader, calls } = setup(["hang", "hang"], { timers: undefined });
    const pending = reader.read("getSlot", []);
    await flush();
    t.mock.timers.tick(HEDGE);
    await flush();
    assert.deepEqual(calls.map(({ lane }) => lane), [0, 1]);
    t.mock.timers.tick(ATTEMPT);
    const outcome = await pending;
    assert.equal(outcome.status === "unavailable" && outcome.reason, "every-lane-failed");
  });
});

describe("hedged lanes total deadline", () => {
  test("ends the read although no lane reacts to its abort", async () => {
    const { clock, reader, aborted } = setup(["hang", "hang", "hang"], { totalMs: 1_600 });
    const { value, tookMs } = await clock.finish(reader.read("getSlot", []));
    assert.equal(tookMs, 1_600);
    assert.deepEqual(value, {
      status: "unavailable", reason: "total-deadline", launched: 3, hedges: 2, failures: [{ lane: 0, kind: "timeout" }],
    });
    assert.deepEqual(aborted, [0, 1, 2]);
    await assertQuiet(clock, value);
  });

  test("a tie with an attempt timeout starts no further lane", async () => {
    const { order, reports } = watched(createEndpointBreaker(3, { now: () => 0 }));
    const { clock, reader, started } = setup(["hang", "hang", { after: 1, value: 7 }], {
      hedgeDelayMs: 60, attemptMs: 100, totalMs: 100, order,
    });
    const { value, tookMs } = await clock.finish(reader.read("getSlot", []));
    assert.equal(tookMs, 100);
    assert.deepEqual(value, { status: "unavailable", reason: "total-deadline", launched: 2, hedges: 1, failures: [] });
    await assertQuiet(clock, value);
    assert.deepEqual(started(), [[0, 0], [1, 60]]);
    assert.deepEqual(reports, [[0, "abandoned"], [1, "abandoned"]]);
  });
});

describe("hedged lanes accept", () => {
  const known = (value: unknown) => value !== null;

  test("a refused null moves on to the next lane at once", async () => {
    const { clock, reader, started } = setup([{ after: 5, value: null }, { after: 5, value: { slot: 9 } }]);
    const { value, tookMs } = await clock.finish(reader.read("getTransaction", ["Sig1"], { accept: known }));
    assert.deepEqual(value, {
      status: "observed", value: { slot: 9 }, lane: 1, launched: 2, hedges: 0, failures: [{ lane: 0, kind: "refused" }],
    });
    assert.equal(tookMs, 10);
    assert.deepEqual(started(), [[0, 0], [1, 5]]);
    await assertQuiet(clock, value);
  });

  test("refusals by every lane are unavailable and never null", async () => {
    const { clock, reader } = setup([{ after: 5, value: null }, { after: 5, value: null }]);
    const { value } = await clock.finish(reader.read("getTransaction", ["Sig1"], { accept: known }));
    assert.deepEqual(value, {
      status: "unavailable", reason: "every-lane-failed", launched: 2, hedges: 0,
      failures: [{ lane: 0, kind: "refused" }, { lane: 1, kind: "refused" }],
    });
    await assertQuiet(clock, value);
  });

  test("without accept a null answer is observed as it is", async () => {
    const { clock, reader } = setup([{ after: 5, value: null }, "hang"]);
    const { value } = await clock.finish(reader.read("getTransaction", ["Sig1"]));
    assert.deepEqual(value, { status: "observed", value: null, lane: 0, launched: 1, hedges: 0, failures: [] });
  });

  test("a throw and any result other than true refuse the answer", async () => {
    const verdicts: Array<() => unknown> = [
      () => { throw new Error(KEYED_URL); }, () => undefined, () => 1, () => "yes", () => Promise.resolve(true),
    ];
    for (const verdict of verdicts) {
      const { clock, reader } = setup([{ after: 1, value: "first" }, { after: 1, value: "second" }]);
      const accept = ((_value: unknown, lane: number) => (lane === 1 ? true : verdict())) as (value: unknown) => boolean;
      const { value } = await clock.finish(reader.read("getSlot", [], { accept }));
      assert.deepEqual(value, {
        status: "observed", value: "second", lane: 1, launched: 2, hedges: 0, failures: [{ lane: 0, kind: "refused" }],
      });
      await assertQuiet(clock, value);
    }
  });

  test("a late answer never reaches accept and a late error never reaches blame", async () => {
    const seen: unknown[] = [];
    const { clock, reader } = setup([
      { after: 900, value: "late" }, { after: 900, error: new Error("late") }, { after: 1, value: "won" },
    ], { blame: (error) => { seen.push(error); return "failed"; } });
    const accept = (value: unknown) => { seen.push(value); return true; };
    const { value } = await clock.finish(reader.read("getSlot", [], { accept }));
    await assertQuiet(clock, value);
    assert.ok(clock.now() >= 900 + HEDGE);
    assert.deepEqual(seen, ["won"]);
  });
});

describe("hedged lanes budget", () => {
  /** Lane 0 is slower than the hedge delay, so every read wants exactly one timed hedge. */
  const slow: readonly Reply[] = [{ after: HEDGE + 50, value: 1 }, "hang"];

  async function hedgedReads(reads: number, hedgeBudget: HedgedLanesOptions["hedgeBudget"]): Promise<number[]> {
    const { clock, reader } = setup(slow, { hedgeBudget });
    const hedged: number[] = [];
    for (let at = 0; at < reads; at += 1) {
      const { value } = await clock.finish(reader.read("getSlot", []));
      assert.equal(value.status, "observed");
      if (value.hedges > 0) hedged.push(at);
      await assertQuiet(clock, value);
    }
    return hedged;
  }

  test("one tenth per read allows a hedge every ten slow reads", async () => {
    const hedged = await hedgedReads(100, { perRead: 0.1, burst: 1 });
    assert.ok(hedged.length <= 11);
    // Exactly every tenth read: summing 0.1 as a double would drift to every eleventh.
    assert.deepEqual(hedged, [0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
    // The same reads without a budget are hedged every time.
    assert.equal((await hedgedReads(100, undefined)).length, 100);
  });

  test("the burst is spent first and quiet reads never bank more than it", async () => {
    assert.deepEqual(await hedgedReads(12, { perRead: 0.25, burst: 3 }), [0, 1, 2, 4, 8]);
    const clock = manualClock();
    let delay = 1;
    const lane: LaneRead = () => new Promise((resolve) => { clock.after(delay, () => resolve(1)); });
    const reader = createHedgedLanes({
      lanes: [lane, lane], hedgeDelayMs: HEDGE, attemptMs: ATTEMPT, totalMs: TOTAL, timers: clock.timers,
      hedgeBudget: { perRead: 0.5, burst: 2 },
    });
    for (let at = 0; at < 50; at += 1) await clock.finish(reader.read("getSlot", []));
    delay = HEDGE + 1;
    const pending = Array.from({ length: 10 }, () => reader.read("getSlot", []));
    const { value: outcomes } = await clock.finish(Promise.all(pending));
    assert.equal(outcomes.reduce((sum, { hedges }) => sum + hedges, 0), 2);
  });

  test("a failure starts the next lane although the budget is empty", async () => {
    const { clock, reader } = setup([{ after: 300, error: new Error("down") }, { after: 300, error: new Error("down") }, {
      after: 1, value: 7,
    }], { hedgeBudget: { perRead: 0.001, burst: 1 } });
    const first = await clock.finish(reader.read("getSlot", []));
    assert.equal(first.value.hedges, 1);
    await clock.drain();
    for (let at = 0; at < 5; at += 1) {
      const { value, tookMs } = await clock.finish(reader.read("getSlot", []));
      assert.deepEqual(value, {
        status: "observed", value: 7, lane: 2, launched: 3, hedges: 0,
        failures: [{ lane: 0, kind: "failed" }, { lane: 1, kind: "failed" }],
      });
      assert.equal(tookMs, 601);
    }
  });

  test("a waiting read hedges later once other reads refill the budget", async () => {
    const { clock, reader, started } = setup(["hang", "hang"], { hedgeBudget: { perRead: 0.5, burst: 1 } });
    // At 200 ms the first read spends the only hedge and the second is turned down.
    const first = reader.read("getSlot", ["first"]);
    const second = reader.read("getSlot", ["second"]);
    clock.after(HEDGE + 10, () => { void reader.read("getSlot", ["third"]); });
    clock.after(HEDGE + 20, () => { void reader.read("getSlot", ["fourth"]); });
    const { value: [one, two] } = await clock.finish(Promise.all([first, second]));
    assert.equal(one.hedges, 1);
    assert.equal(two.hedges, 1);
    assert.deepEqual(started().filter(([lane]) => lane === 1).slice(0, 2), [[1, HEDGE], [1, 2 * HEDGE]]);
    await clock.drain();
    assert.equal(clock.held(), 0);
  });
});

describe("hedged lanes request", () => {
  const admitted: readonly HedgedReadMethod[] = [
    "getAccountInfo", "getMultipleAccounts", "getLatestBlockhash", "getSlot", "getBlockHeight", "getEpochInfo",
    "getSignatureStatuses", "getSignaturesForAddress", "getTransaction", "getBlock", "getFeeForMessage",
    "getRecentPrioritizationFees", "getTokenSupply", "getTokenAccountBalance", "isBlockhashValid", "getGenesisHash",
  ];

  test("the sixteen admitted reads reach the lane unchanged", async () => {
    for (const method of admitted) {
      const { clock, reader, calls } = setup([{ after: 1, value: method }]);
      const { value } = await clock.finish(reader.read(method, ["Acct1", { commitment: "confirmed" }]));
      assert.equal(value.status === "observed" && value.value, method);
      assert.deepEqual(calls.map((call) => [call.method, call.params]), [[method, ["Acct1", { commitment: "confirmed" }]]]);
    }
  });

  test("no other method reaches a lane", async () => {
    const refused: unknown[] = [
      "sendTransaction", "simulateTransaction", "requestAirdrop", "getProgramAccounts", "sendBundle",
      "getslot", " getSlot", "getSlot ", "", "constructor", "__proto__", "toString", "includes", "0",
      undefined, null, 0, ["getSlot"], new String("getSlot"), { toString: () => "getSlot" },
    ];
    const { clock, reader, calls } = setup([{ after: 1, value: 7 }, { after: 1, value: 7 }]);
    for (const method of refused) {
      await assert.rejects(reader.read(method as HedgedReadMethod, []), { name: "Error", message: "RPC method not allowed" });
    }
    await clock.drain();
    assert.deepEqual(calls, []);
    assert.equal(clock.held(), 0);
  });

  test("malformed arguments reject before a lane or a timer starts", async () => {
    const { clock, reader, calls } = setup([{ after: 1, value: 7 }]);
    for (const params of [undefined, null, "Acct1", { length: 0 }]) {
      await assert.rejects(reader.read("getSlot", params as unknown as unknown[]), { message: "Expected RPC parameter array" });
    }
    await assert.rejects(reader.read("getSlot", [], { accept: true as never }), { name: "TypeError", message: "accept must be a function" });
    await assert.rejects(reader.read("getSlot", [], { signal: {} as AbortSignal }), TypeError);
    await clock.drain();
    assert.deepEqual(calls, []);
    assert.equal(clock.held(), 0);
  });

  test("a hedge asks what the first lane was asked", async () => {
    const clock = manualClock();
    const seen: unknown[][] = [];
    const greedy: LaneRead = (_method, params) => {
      seen.push([...params]);
      (params as unknown[]).length = 0;
      return new Promise(() => undefined);
    };
    const reader = createHedgedLanes({
      lanes: [greedy, greedy, greedy], hedgeDelayMs: HEDGE, attemptMs: ATTEMPT, totalMs: TOTAL, timers: clock.timers,
    });
    const params = ["Acct1", "Acct2"];
    const pending = reader.read("getMultipleAccounts", params);
    params[0] = "changed";
    await clock.finish(pending);
    assert.deepEqual(seen, [["Acct1", "Acct2"], ["Acct1", "Acct2"], ["Acct1", "Acct2"]]);
  });

  test("lanes over readRpc fail over on a provider error", async () => {
    const fetchImpl: FetchLike = async (url, init) => {
      const { id } = JSON.parse(init.body) as { id: number };
      const body = url.endsWith("/bad") ? { error: { code: -32005, message: KEYED_URL } } : { result: 42 };
      return { ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id, ...body }) };
    };
    const lanes = ["https://rpc-a.test/bad", "https://rpc-b.test/good"].map((url): LaneRead =>
      (method, params, signal) => readRpc({ url, fetchImpl, signal }, method, [...params]));
    const clock = manualClock();
    const reader = createHedgedLanes({ lanes, hedgeDelayMs: HEDGE, attemptMs: ATTEMPT, totalMs: TOTAL, timers: clock.timers });
    const { value } = await clock.finish(reader.read("getSlot", []));
    assert.deepEqual(value, {
      status: "observed", value: 42, lane: 1, launched: 2, hedges: 0, failures: [{ lane: 0, kind: "failed" }],
    });
    await assertQuiet(clock, value);
  });
});

describe("hedged lanes cancellation and privacy", () => {
  test("a caller abort rejects with a fixed message and aborts every running lane", async () => {
    const { order, claims, reports } = watched(createEndpointBreaker(3, { now: () => 0 }));
    const { clock, reader, aborted, calls } = setup(["hang", "hang", "hang"], { order });
    const controller = new AbortController();
    clock.after(HEDGE + 1, () => controller.abort(new Error(KEYED_URL)));
    const pending = reader.read("getSlot", [], { signal: controller.signal });
    const error: unknown = await clock.finish(pending).then(() => assert.fail("the read must reject"), (thrown: unknown) => thrown);
    assert.ok(error instanceof Error);
    assert.deepEqual({ name: error.name, message: error.message }, CANCELLED);
    assert.equal(error.cause, undefined);
    assert.doesNotMatch(inspect(error, { showHidden: true }), /SYNTH/u);
    assert.deepEqual(aborted, [0, 1]);
    // The lanes learn that they were cut short, and not why.
    for (const { signal } of calls) assert.doesNotMatch(inspect(signal.reason), /SYNTH/u);
    assert.deepEqual(claims, [0, 1]);
    assert.deepEqual(reports, [[0, "abandoned"], [1, "abandoned"]]);
    await assertQuiet(clock);
  });

  test("an abort before the read or right after its call reaches no lane", async () => {
    const { clock, reader, calls } = setup([{ after: 1, value: 7 }]);
    await assert.rejects(reader.read("getSlot", [], { signal: AbortSignal.abort(KEYED_URL) }), CANCELLED);
    const controller = new AbortController();
    const pending = reader.read("getSlot", [], { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, CANCELLED);
    await assertQuiet(clock);
    assert.deepEqual(calls, []);
  });

  test("a finished read stops listening to the caller", async () => {
    const { clock, reader, aborted } = setup([{ after: HEDGE + 1, value: 7 }, "hang"]);
    const controller = new AbortController();
    const { signal } = controller;
    let listeners = 0;
    const add = signal.addEventListener.bind(signal) as (...args: unknown[]) => void;
    const remove = signal.removeEventListener.bind(signal) as (...args: unknown[]) => void;
    signal.addEventListener = ((...args: unknown[]) => { listeners += 1; add(...args); }) as typeof signal.addEventListener;
    signal.removeEventListener = ((...args: unknown[]) => { listeners -= 1; remove(...args); }) as typeof signal.removeEventListener;
    const pending = reader.read("getSlot", [], { signal });
    assert.equal(listeners, 1);
    const { value } = await clock.finish(pending);
    assert.equal(listeners, 0);
    controller.abort();
    assert.deepEqual(aborted, [1]);
    await assertQuiet(clock, value);
  });

  test("accept may cancel the read it is judging", async () => {
    const { clock, reader, started } = setup([{ after: 1, value: 7 }, { after: 1, value: 8 }]);
    for (const answer of [true, false]) {
      const controller = new AbortController();
      const accept = () => { controller.abort(); return answer; };
      await assert.rejects(clock.finish(reader.read("getSlot", [], { accept, signal: controller.signal })), CANCELLED);
      await assertQuiet(clock);
    }
    assert.deepEqual(started().map(([lane]) => lane), [0, 0]);
  });

  test("a lane that aborts the caller on its own abort starts no further lane", async () => {
    const clock = manualClock();
    const controller = new AbortController();
    const calls: number[] = [];
    const linked = (lane: number): LaneRead => (_method, _params, signal) => {
      calls.push(lane);
      signal.addEventListener("abort", () => controller.abort());
      return new Promise(() => undefined);
    };
    const reader = createHedgedLanes({
      lanes: [linked(0), linked(1), linked(2)], hedgeDelayMs: 60, attemptMs: 100, totalMs: 500, timers: clock.timers,
    });
    await assert.rejects(clock.finish(reader.read("getSlot", [], { signal: controller.signal })), CANCELLED);
    await assertQuiet(clock);
    assert.deepEqual(calls, [0, 1]);
  });

  test("a keyed URL in an error never reaches the outcome", async () => {
    const leaky = Object.assign(new Error("fetch failed for " + KEYED_URL), { url: KEYED_URL, cause: new Error(KEYED_URL) });
    const { clock, reader } = setup([{ after: 1, error: leaky }, { after: 1, error: KEYED_URL }, { after: 1, value: KEYED_URL }], {
      blame: () => { throw leaky; },
    });
    const { value } = await clock.finish(reader.read("getSlot", [], { accept: () => { throw leaky; } }));
    assert.deepEqual(value, {
      status: "unavailable", reason: "every-lane-failed", launched: 3, hedges: 0,
      failures: [{ lane: 0, kind: "failed" }, { lane: 1, kind: "failed" }, { lane: 2, kind: "refused" }],
    });
    assert.doesNotMatch(inspect(value, { depth: null, showHidden: true }), /SYNTH|https?:/u);
    await assertQuiet(clock, value);
  });
});

describe("hedged lanes order", () => {
  test("a real breaker moves a dead lane back and every claim is reported once", async () => {
    const clock = manualClock();
    const fake = fakeLanes(clock, [{ after: 1, error: new Error("down") }, { after: 1, value: 7 }, "hang"]);
    const { order, claims, reports } = watched(createEndpointBreaker(3, { now: clock.now, failureThreshold: 1, cooldownMs: 1_000 }));
    const reader = createHedgedLanes({
      lanes: fake.lanes, hedgeDelayMs: HEDGE, attemptMs: ATTEMPT, totalMs: TOTAL, timers: clock.timers, order,
    });
    const first = await clock.finish(reader.read("getSlot", []));
    assert.equal(first.tookMs, 2);
    const second = await clock.finish(reader.read("getSlot", []));
    assert.equal(second.tookMs, 1);
    assert.deepEqual(second.value, { status: "observed", value: 7, lane: 1, launched: 1, hedges: 0, failures: [] });
    assert.deepEqual(claims, [0, 1, 1]);
    assert.deepEqual(reports, [[0, "failed"], [1, "answered"], [1, "answered"]]);
    await assertQuiet(clock, second.value);
  });

  test("a trial cut short is reported and never stranded", async () => {
    const clock = manualClock();
    const fake = fakeLanes(clock, ["hang", { after: 1, value: 7 }]);
    const { order, claims, reports } = watched(createEndpointBreaker(2, { now: clock.now, failureThreshold: 1, cooldownMs: 1_000 }));
    const reader = createHedgedLanes({
      lanes: fake.lanes, hedgeDelayMs: 50, attemptMs: 100, totalMs: 100_000, timers: clock.timers, order,
      hedgeBudget: { perRead: 0.000001, burst: 1 },
    });
    // The first hedge spends the budget, so in the second read lane 0 runs into its timeout.
    await clock.finish(reader.read("getSlot", []));
    await clock.finish(reader.read("getSlot", []));
    assert.deepEqual(reports, [[1, "answered"], [0, "abandoned"], [0, "failed"], [1, "answered"]]);
    clock.after(1_000, () => undefined);
    await clock.drain();
    // The cooldown is over. Lane 0 gets one trial, and a caller cancels it.
    const controller = new AbortController();
    clock.after(10, () => controller.abort());
    await assert.rejects(clock.finish(reader.read("getSlot", [], { signal: controller.signal })), CANCELLED);
    assert.deepEqual(claims, [0, 1, 0, 1, 0]);
    assert.deepEqual(reports.at(-1), [0, "abandoned"]);
    // The unanswered trial started a new cooldown, so lane 1 leads until then.
    await clock.finish(reader.read("getSlot", []));
    clock.after(1_000, () => undefined);
    await clock.drain();
    await clock.finish(reader.read("getSlot", []));
    assert.deepEqual(claims.slice(5), [1, 0, 1]);
    assert.equal(reports.length, claims.length);
  });

  test("verdicts tell a refusal and a caller error from a failure", async () => {
    const mine = new Error("bad request");
    const { order, reports } = watched(createEndpointBreaker(4, { now: () => 0 }));
    const { clock, reader } = setup([
      { after: 1, error: mine }, { after: 1, error: new Error("down") }, { after: 1, value: null }, { after: 1, value: 7 },
    ], { order, blame: (error) => (error === mine ? "inconclusive" : "failed") });
    await clock.finish(reader.read("getSlot", [], { accept: (value) => value !== null }));
    assert.deepEqual(reports, [[0, "inconclusive"], [1, "failed"], [2, "inconclusive"], [3, "answered"]]);
  });

  test("a blame that throws or returns anything else counts as failed", async () => {
    const blames: Array<() => unknown> = [() => { throw new Error("broken"); }, () => undefined, () => "answered", () => true];
    for (const blame of blames) {
      const { order, reports } = watched(createEndpointBreaker(1, { now: () => 0 }));
      const { clock, reader } = setup([{ after: 1, error: new Error("down") }], { order, blame: blame as () => "failed" });
      await clock.finish(reader.read("getSlot", []));
      assert.deepEqual(reports, [[0, "failed"]]);
    }
  });

  test("a breaker built for fewer lanes still lets every lane run", async () => {
    const { order, claims } = watched(createEndpointBreaker(1, { now: () => 0 }));
    const { clock, reader } = setup([{ after: 1, error: new Error("down") }, { after: 1, value: 7 }], { order });
    const { value } = await clock.finish(reader.read("getSlot", []));
    assert.equal(value.status === "observed" && value.lane, 1);
    assert.deepEqual(claims, [0]);
  });

  test("a broken order falls back to the configured one", async () => {
    const reports: string[] = [];
    const report = (verdict: string) => { reports.push(verdict); };
    const broken: Array<(untried: number[]) => unknown> = [
      () => { throw new Error("broken"); },
      () => undefined,
      () => null,
      () => ({ endpoint: 9, report }),
      () => ({ endpoint: "0", report }),
      () => ({ endpoint: 0, report }),
      () => ({ endpoint: 0.5, report }),
      (untried) => ({ endpoint: untried.splice(0).at(-1), report: () => { throw new Error("broken"); } }),
    ];
    const lanesUsed: number[][] = [];
    for (const claim of broken) {
      const { clock, reader, calls } = setup([
        { after: 1, error: new Error("down") }, { after: 1, error: new Error("down") }, { after: 1, error: new Error("down") },
      ], { order: { claim } as unknown as EndpointBreaker });
      const { value } = await clock.finish(reader.read("getSlot", []));
      assert.equal(value.status === "unavailable" && value.reason, "every-lane-failed");
      await assertQuiet(clock, value);
      lanesUsed.push(calls.map(({ lane }) => lane));
    }
    assert.deepEqual(lanesUsed, [...new Array<number[]>(7).fill([0, 1, 2]), [2, 1, 0]]);
    // Every claim for a lane that is not on offer is closed at once. Lane 0 was really tried once.
    assert.deepEqual(reports, [
      ...new Array<string>(6).fill("inconclusive"), "failed", ...new Array<string>(5).fill("inconclusive"),
    ]);
  });
});

describe("hedged lanes options", () => {
  const lane: LaneRead = () => Promise.resolve(1);
  const good = { lanes: [lane, lane], hedgeDelayMs: 1, attemptMs: 2, totalMs: 2 };
  const refuse = (change: object, type: typeof TypeError | typeof RangeError, message: string): void => {
    assert.throws(() => createHedgedLanes({ ...good, ...change } as HedgedLanesOptions), (error: unknown) =>
      error instanceof type && error.message === message, inspect(change));
  };

  test("accepts the smallest and the largest valid values", () => {
    assert.doesNotThrow(() => createHedgedLanes(good));
    assert.doesNotThrow(() => createHedgedLanes({
      lanes: new Array<LaneRead>(8).fill(lane), hedgeDelayMs: 2_147_483_646, attemptMs: 2_147_483_647, totalMs: 2_147_483_647,
      hedgeBudget: { perRead: 7, burst: 7 }, order: createEndpointBreaker(8, { now: () => 0 }), blame: () => "failed",
    }));
    assert.doesNotThrow(() => createHedgedLanes({ ...good, hedgeBudget: { perRead: 0.000001, burst: 1_000_000 } }));
  });

  test("refuses options, lanes and ports of the wrong shape", () => {
    for (const options of [undefined, null, 0, "options"]) {
      assert.throws(() => createHedgedLanes(options as unknown as HedgedLanesOptions), { name: "TypeError", message: "options must be an object" });
    }
    for (const lanes of [undefined, null, lane, "lanes"]) refuse({ lanes }, TypeError, "lanes must be an array");
    for (const lanes of [[], new Array<LaneRead>(9).fill(lane)]) refuse({ lanes }, RangeError, "lanes must hold 1 to 8 reads");
    for (const second of [undefined, null, KEYED_URL, {}]) refuse({ lanes: [lane, second] }, TypeError, "lane 1 must be a function");
    refuse({ lanes: new Array<LaneRead>(2) }, TypeError, "lane 0 must be a function");
    for (const order of [null, 0, {}, { claim: 1 }]) refuse({ order }, TypeError, "order must provide a claim function");
    for (const blame of [null, "failed"]) refuse({ blame }, TypeError, "blame must be a function");
    for (const timers of [null, 0, {}, { set: () => 1 }, { clear: () => 1 }]) {
      refuse({ timers }, TypeError, "timers must provide set and clear functions");
    }
  });

  test("refuses delays that are not timer delays or do not nest", () => {
    for (const name of ["hedgeDelayMs", "attemptMs", "totalMs"]) {
      for (const value of [undefined, null, 0, -1, 1.5, Number.NaN, Infinity, 2_147_483_648, "5", 5n]) {
        refuse({ [name]: value }, RangeError, name + " must be a positive integer timer delay");
      }
    }
    for (const hedgeDelayMs of [2, 3]) refuse({ hedgeDelayMs }, RangeError, "hedgeDelayMs must be less than attemptMs");
    refuse({ attemptMs: 3 }, RangeError, "attemptMs must be at most totalMs");
  });

  test("refuses a budget that is empty, unbounded or not a number", () => {
    for (const hedgeBudget of [null, 0.1, "0.1"]) refuse({ hedgeBudget }, TypeError, "hedgeBudget must be an object");
    for (const burst of [undefined, 0, -1, 1.5, Number.NaN, Infinity, 1_000_001, "1"]) {
      refuse({ hedgeBudget: { perRead: 0.1, burst } }, RangeError, "hedgeBudget.burst must be an integer from 1 to 1000000");
    }
    for (const perRead of [undefined, 0, -0.1, 0.0000001, 1.1, Number.NaN, Infinity, "0.1"]) {
      refuse({ hedgeBudget: { perRead, burst: 1 } }, RangeError, "hedgeBudget.perRead must be above 0 and at most burst");
    }
  });
});

/** One lane in the model. Each `after` has its own fraction, so two replies never tie. */
interface Modelled { kind: "answer" | "refuse" | "error" | "hang"; after: number }
interface Delays { hedge: number; attempt: number; total: number; abortAt: number }

/**
 * What the rules say a read must do, worked out as a plain list of moments: no promise, no timer
 * and no shared code with the reader. At a tie the earlier entry of `moments` comes first.
 */
function expectedRead(lanes: readonly Modelled[], { hedge, attempt, total, abortAt }: Delays, lastFirst: boolean) {
  const untried = lanes.map((_lane, at) => at);
  let active: Array<{ lane: number; from: number }> = [];
  const failures: Array<{ lane: number; kind: string }> = [];
  const verdicts: Record<number, EndpointVerdict> = {};
  let launched = 0;
  let hedges = 0;
  let hedgeAt = Infinity;
  const start = (at: number): void => {
    active.push({ lane: (lastFirst ? untried.pop() : untried.shift())!, from: at });
    launched += 1;
    hedgeAt = untried.length > 0 ? at + hedge : Infinity;
  };
  const cut = (): void => { for (const { lane } of active) verdicts[lane] = "abandoned"; };
  start(0);
  for (;;) {
    const moments = [
      { at: abortAt, what: "abort", lane: -1 },
      { at: total, what: "total", lane: -1 },
      ...active.map(({ lane, from }) => ({ at: from + attempt, what: "timeout", lane })),
      ...active.map(({ lane, from }) => ({ at: from + lanes[lane]!.after, what: lanes[lane]!.kind, lane })),
      { at: hedgeAt, what: "hedge", lane: -1 },
    ].filter(({ what }) => what !== "hang");
    const { at, what, lane } = moments.reduce((best, next) => (next.at < best.at ? next : best));
    if (what === "hedge") {
      hedges += 1;
      start(at);
      continue;
    }
    active = active.filter((entry) => entry.lane !== lane);
    if (what === "abort" || what === "total") {
      cut();
      return { at, verdicts, outcome: what === "abort" ? null : { status: "unavailable", reason: "total-deadline", launched, hedges, failures } };
    }
    if (what === "answer") {
      verdicts[lane] = "answered";
      cut();
      return { at, verdicts, outcome: { status: "observed", value: "answer", lane, launched, hedges, failures } };
    }
    verdicts[lane] = what === "refuse" ? "inconclusive" : "failed";
    failures.push({ lane, kind: what === "refuse" ? "refused" : what === "error" ? "failed" : "timeout" });
    if (untried.length > 0) start(at);
    else if (active.length === 0) {
      return { at, verdicts, outcome: { status: "unavailable", reason: "every-lane-failed", launched, hedges, failures } };
    }
  }
}

describe("hedged lanes against a model", () => {
  test("300 seeded reads end once, on time and without leftover timers", async () => {
    const plan = fc.record({
      lanes: fc.array(fc.record({
        kind: fc.constantFrom("answer" as const, "refuse" as const, "error" as const, "hang" as const, "hang" as const),
        after: fc.integer({ min: 0, max: 160 }),
      }), { minLength: 1, maxLength: 8 }),
      hedge: fc.integer({ min: 5, max: 60 }),
      attemptExtra: fc.integer({ min: 1, max: 80 }),
      totalExtra: fc.integer({ min: 0, max: 300 }),
      abortAt: fc.option(fc.integer({ min: 0, max: 300 }), { nil: undefined, freq: 4 }),
      lastFirst: fc.boolean(),
    });
    const seen: Record<string, number> = { cancelled: 0, observed: 0, "every-lane-failed": 0, "total-deadline": 0 };
    let hedged = 0;
    await fc.assert(fc.asyncProperty(plan, async ({ lanes, hedge, attemptExtra, totalExtra, abortAt, lastFirst }) => {
      const attempt = hedge + attemptExtra;
      const total = attempt + totalExtra;
      // Distinct binary fractions are exact in a double and keep replies and the abort from tying.
      const modelled = lanes.map(({ kind, after }, at) => ({ kind, after: after + 2 ** -(at + 1) }));
      const delays = { hedge, attempt, total, abortAt: abortAt === undefined ? Infinity : abortAt + 2 ** -10 };
      const expected = expectedRead(modelled, delays, lastFirst);

      const clock = manualClock();
      const fake = fakeLanes(clock, modelled.map(({ kind, after }): Reply => {
        if (kind === "hang") return "hang";
        return kind === "error" ? { after, error: new Error(KEYED_URL) } : { after, value: kind };
      }));
      const { order, claims, reports } = watched({
        claim: (untried) => ({ endpoint: untried.at(lastFirst ? -1 : 0)!, report: () => undefined }),
      });
      const reader = createHedgedLanes({
        lanes: fake.lanes, hedgeDelayMs: hedge, attemptMs: attempt, totalMs: total, timers: clock.timers, order,
      });
      const controller = new AbortController();
      if (abortAt !== undefined) clock.after(delays.abortAt, () => controller.abort());
      const pending = reader.read("getSlot", [], { signal: controller.signal, accept: (value) => value === "answer" });
      const ended = pending.then(
        (outcome) => outcome,
        (error: unknown) => { assert.equal((error as Error).message, CANCELLED.message); return null; },
      );
      const { value, tookMs } = await clock.finish(ended);
      assert.deepEqual(value, expected.outcome as HedgedRead | null);
      assert.equal(tookMs, expected.at);
      await assertQuiet(clock, value ?? undefined);
      // Each lane was asked at most once, and each claim reported exactly once.
      assert.deepEqual(fake.calls.map(({ lane }) => lane), claims);
      assert.equal(reports.length, claims.length);
      assert.deepEqual(Object.fromEntries(reports), expected.verdicts);
      const cutShort = reports.filter(([lane, verdict]) => verdict === "abandoned"
        || value?.failures.some((failure) => failure.lane === lane && failure.kind === "timeout"));
      if (value !== null) assert.deepEqual([...fake.aborted].sort(), cutShort.map(([lane]) => lane).sort());

      const kind = value === null ? "cancelled" : value.status === "observed" ? "observed" : value.reason;
      seen[kind] = (seen[kind] ?? 0) + 1;
      if (value !== null && value.hedges > 0) hedged += 1;
    }), { seed: 20261224, numRuns: 300 });
    // Every way a read can end must have come up often.
    for (const [kind, count] of Object.entries(seen)) assert.ok(count >= 20, kind + " ended only " + count + " runs");
    assert.ok(hedged >= 100, "only " + hedged + " runs were hedged");
  });
});
