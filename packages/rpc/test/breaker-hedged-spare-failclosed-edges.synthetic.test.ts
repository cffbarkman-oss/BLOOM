// Synthetic and offline: local functions as transports, and one virtual clock for every timer.
// The endpoint breaker, the hedged lanes and the spare reads each save a slow
// read by sending more requests. These tests pin what keeps that from hurting
// a provider or hiding a failure.
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { describe, test, type TestContext } from "node:test";
import { inspect } from "node:util";
import fc from "fast-check";
import {
  createEndpointBreaker,
  type EndpointBreaker,
  type EndpointBreakerOptions,
  type EndpointClaim,
  type EndpointVerdict,
} from "../src/endpoint-breaker.js";
import {
  createHedgedLanes,
  type HedgeBudget,
  type HedgedLanesOptions,
  type HedgedRead,
  type HedgedReadMethod,
  type LaneRead,
} from "../src/hedged-lanes.js";
import type { FailoverTimers } from "../src/index.js";
import { createSpareReads, type SpareReads } from "../src/spare-read.js";

const MAX_TIMER_MS = 2_147_483_647;

/** Time that moves only when a test says so. Timers due at the same moment fire in the order they were set. */
function virtualClock() {
  let now = 0;
  let lastId = 0;
  const due = new Map<number, { at: number; run: () => void }>();
  /** Every delay that was asked for, as a real timer would have got it. */
  const delays: number[] = [];
  const timers: FailoverTimers = {
    set(run, ms) {
      lastId += 1;
      delays.push(ms);
      due.set(lastId, { at: now + ms, run });
      return lastId;
    },
    clear(handle) { due.delete(handle as number); },
  };
  return {
    now: () => now,
    timers,
    delays,
    pending: () => due.size,
    /** Move to this moment. Settled promises run their handlers in between. */
    async to(at: number): Promise<void> {
      for (let steps = 0; ; steps += 1) {
        assert.ok(steps < 10_000, "timers keep firing and no time passes");
        await new Promise<void>((resolve) => { setImmediate(resolve); });
        let next: [number, { at: number; run: () => void }] | undefined;
        for (const entry of due) if (entry[1].at <= at && (next === undefined || entry[1].at < next[1].at)) next = entry;
        if (next === undefined) break;
        due.delete(next[0]);
        now = next[1].at;
        next[1].run();
      }
      now = at;
    },
  };
}
type Clock = ReturnType<typeof virtualClock>;

/** The same clock behind the globals, where spare reads look. */
function globalClock(t: TestContext): Clock {
  const clock = virtualClock();
  t.mock.method(performance, "now", clock.now);
  t.mock.method(globalThis, "setTimeout", clock.timers.set as unknown as typeof setTimeout);
  t.mock.method(globalThis, "clearTimeout", clock.timers.clear as unknown as typeof clearTimeout);
  return clock;
}

/** How a promise ended and when, without waiting for it. Empty while it runs. */
function follow<T>(clock: Clock, work: Promise<T>): { value?: T; error?: unknown; at?: number } {
  const seen: { value?: T; error?: unknown; at?: number } = {};
  work.then(
    (value) => { Object.assign(seen, { value, at: clock.now() }); },
    (error: unknown) => { Object.assign(seen, { error, at: clock.now() }); },
  );
  return seen;
}

const COOLDOWN = 1_000;
/** Typed as a verdict, as an untyped caller could send it. */
const UNKNOWN = "recovered" as EndpointVerdict;

/** A breaker over `count` endpoints on a clock that is set by hand. */
function breakerOf(count: number, failureThreshold = 1) {
  const clock = { at: 0 };
  const breaker = createEndpointBreaker(count, { now: () => clock.at, failureThreshold, cooldownMs: COOLDOWN });
  return { clock, breaker };
}

/** What two reads that start together try first. "00" is closed, "01" has a trial left, "11" is open. */
const startTwo = (breaker: EndpointBreaker): string =>
  [breaker.claim([0, 1]), breaker.claim([0, 1])].map(({ endpoint }) => endpoint).join("");

describe("endpoint breaker edges", () => {
  test("a count without endpoints never yields a claim", () => {
    // The module has no check of its own for the count. What it must not do is name an endpoint.
    for (const count of [0, -1, Number.NaN, -Infinity, Infinity, 2 ** 32, undefined, null, "two", {}]) {
      assert.throws(() => createEndpointBreaker(count as number, { now: () => 0 }).claim([0]), RangeError, inspect(count));
    }
    for (const outside of [2, 1.5, -1, Number.NaN]) {
      assert.throws(() => createEndpointBreaker(2.5, { now: () => 0 }).claim([outside]), RangeError, String(outside));
    }
  });

  test("options that are no exact positive integer are refused by name", () => {
    const now = () => 0;
    for (const options of [undefined, "options", () => now]) {
      assert.throws(() => createEndpointBreaker(1, options as unknown as EndpointBreakerOptions),
        { name: "TypeError", message: "breaker must be an object" });
    }
    for (const name of ["failureThreshold", "cooldownMs"]) {
      for (const value of [0, 2 ** 53, 3n, true, [3], new Number(3)]) {
        assert.throws(() => createEndpointBreaker(1, { now, [name]: value } as EndpointBreakerOptions),
          { name: "RangeError", message: "breaker." + name + " must be a positive integer" }, inspect(value));
      }
      for (const value of [1, Number.MAX_SAFE_INTEGER, undefined]) {
        assert.equal(createEndpointBreaker(1, { now, [name]: value }).claim([0]).endpoint, 0);
      }
    }
  });

  test("options are read once, so a later change moves no limit", () => {
    const clock = { at: 0 };
    const reads: string[] = [];
    const values: Record<string, unknown> = { now: () => clock.at, failureThreshold: 2, cooldownMs: COOLDOWN };
    const options = new Proxy({} as EndpointBreakerOptions, {
      get(_target, name) { reads.push(String(name)); return values[String(name)]; },
    });
    const breaker = createEndpointBreaker(2, options);
    Object.assign(values, { now: () => Number.NaN, failureThreshold: 1, cooldownMs: 1 });
    breaker.claim([0]).report("failed");
    assert.equal(startTwo(breaker), "00");
    breaker.claim([0]).report("failed");
    clock.at = COOLDOWN - 1;
    assert.equal(startTwo(breaker), "11");
    clock.at = COOLDOWN;
    assert.equal(startTwo(breaker), "01");
    assert.deepEqual(reads.sort(), ["cooldownMs", "failureThreshold", "now"]);
  });

  test("every verdict in every state moves the circuit as documented and no further", () => {
    type Scene = { peeks: number[]; play(breaker: EndpointBreaker, clock: { at: number }, verdict: EndpointVerdict): void };
    const fail = (breaker: EndpointBreaker) => breaker.claim([0]).report("failed");
    const scenes: Record<string, Scene> = {
      "closed, one failure short": { peeks: [400], play(breaker, clock, verdict) {
        fail(breaker);
        clock.at = 400;
        breaker.claim([0]).report(verdict);
      } },
      "the same and then a failure": { peeks: [500, 1_499, 1_500], play(breaker, clock, verdict) {
        fail(breaker);
        clock.at = 400;
        breaker.claim([0]).report(verdict);
        clock.at = 500;
        fail(breaker);
      } },
      "a trial from 1000 to 1400": { peeks: [1_400, 2_399, 2_400], play(breaker, clock, verdict) {
        fail(breaker);
        fail(breaker);
        clock.at = 1_000;
        const trial = breaker.claim([0, 1]);
        assert.equal(trial.endpoint, 0);
        clock.at = 1_400;
        trial.report(verdict);
      } },
      "a last resort from 600 to 700": { peeks: [700, 999, 1_000, 1_699, 1_700], play(breaker, clock, verdict) {
        fail(breaker);
        fail(breaker);
        clock.at = 600;
        const last = breaker.claim([0]);
        clock.at = 700;
        last.report(verdict);
      } },
    };
    const expected: Record<string, Record<string, string>> = {
      "closed, one failure short":
        { answered: "00", failed: "11", inconclusive: "00", abandoned: "00", [UNKNOWN]: "00" },
      "the same and then a failure":
        { answered: "00 00 00", failed: "11 11 01", inconclusive: "11 11 01", abandoned: "11 11 01", [UNKNOWN]: "11 11 01" },
      "a trial from 1000 to 1400":
        { answered: "00 00 00", failed: "11 11 01", inconclusive: "01 01 01", abandoned: "11 11 01", [UNKNOWN]: "01 01 01" },
      "a last resort from 600 to 700": {
        answered: "00 00 00 00 00", failed: "11 11 11 11 01",
        inconclusive: "11 11 01 01 01", abandoned: "11 11 01 01 01", [UNKNOWN]: "11 11 01 01 01",
      },
    };
    for (const [name, { peeks, play }] of Object.entries(scenes)) {
      for (const [verdict, seen] of Object.entries(expected[name]!)) {
        // Looking takes a trial, so each look gets a breaker of its own.
        const looks = peeks.map((at) => {
          const { clock, breaker } = breakerOf(2, 2);
          play(breaker, clock, verdict as EndpointVerdict);
          clock.at = at;
          return startTwo(breaker);
        });
        assert.equal(looks.join(" "), seen, name + ", " + verdict);
      }
    }
  });

  test("exactly one of 200 reads probes after each cooldown", () => {
    const { clock, breaker } = breakerOf(2);
    breaker.claim([0, 1]).report("failed");
    const storm = (): EndpointClaim[] => Array.from({ length: 200 }, () => breaker.claim([0, 1]));
    const probes = (claims: readonly EndpointClaim[]) => claims.filter(({ endpoint }) => endpoint === 0);
    let openedAt = 0;
    for (const verdict of ["failed", "abandoned", "failed", "abandoned"] as const) {
      clock.at = openedAt + COOLDOWN - 1;
      assert.equal(probes(storm()).length, 0);
      clock.at = openedAt + COOLDOWN;
      const claims = storm();
      assert.equal(probes(claims).length, 1);
      // However long the probe takes, it stays the only one.
      clock.at += 5 * COOLDOWN;
      assert.equal(probes(storm()).length, 0);
      for (const { endpoint, report } of claims) if (endpoint === 1) report("answered");
      assert.equal(probes(storm()).length, 0);
      probes(claims)[0]!.report(verdict);
      openedAt = clock.at;
      assert.equal(probes(storm()).length, 0);
    }
    // A probe without a result hands the one slot on, to one read.
    clock.at = openedAt + COOLDOWN;
    probes(storm())[0]!.report("inconclusive");
    const next = probes(storm());
    assert.equal(next.length, 1);
    next[0]!.report("answered");
    assert.equal(probes(storm()).length, 200);
  });

  test("with every endpoint open each gets one probe and no read is refused", () => {
    const { clock, breaker } = breakerOf(3);
    for (const endpoint of [0, 1, 2]) breaker.claim([endpoint]).report("failed");
    clock.at = COOLDOWN;
    const all = Object.freeze([0, 1, 2]);
    const claims = Array.from({ length: 50 }, () => breaker.claim(all));
    // Three trials. The breaker is an order and no gate, so the others take the first in the list.
    assert.deepEqual(claims.map(({ endpoint }) => endpoint), [0, 1, 2, ...new Array<number>(47).fill(0)]);
    // A last resort that learns nothing ends no trial.
    for (const { report } of claims.slice(3)) report("inconclusive");
    assert.equal(breaker.claim(all).endpoint, 0);
    claims[1]!.report("inconclusive");
    assert.deepEqual([breaker.claim(all).endpoint, breaker.claim(all).endpoint], [1, 0]);
  });

  test("an ended trial can neither free nor close a later one", () => {
    const { clock, breaker } = breakerOf(2);
    breaker.claim([0]).report("failed");
    clock.at = COOLDOWN;
    const first = breaker.claim([0, 1]);
    first.report("inconclusive");
    const second = breaker.claim([0, 1]);
    assert.deepEqual([first.endpoint, second.endpoint], [0, 0]);
    for (const verdict of ["inconclusive", "answered", "failed"] as const) first.report(verdict);
    assert.equal(startTwo(breaker), "11");
    // The circuit closes and opens again while the second trial is still out.
    breaker.claim([0]).report("answered");
    breaker.claim([0]).report("failed");
    clock.at = 2 * COOLDOWN;
    const third = breaker.claim([0, 1]);
    assert.equal(third.endpoint, 0);
    second.report("answered");
    assert.equal(startTwo(breaker), "11");
    third.report("answered");
    assert.equal(startTwo(breaker), "00");
  });

  test("overlapping reads in random order get the endpoint the contract names", () => {
    /** The contract in its own words. `era` grows whenever a circuit opens or closes. That ends all older claims. */
    type Model = { state: "closed" | "open"; since: number; misses: number; probing: boolean; era: number };
    const step = fc.oneof(
      { weight: 5, arbitrary: fc.record({ kind: fc.constant("claim" as const), untried: fc.shuffledSubarray([0, 1, 2], { minLength: 1 }) }) },
      { weight: 5, arbitrary: fc.record({ kind: fc.constant("report" as const), pick: fc.nat(99),
        verdict: fc.constantFrom<EndpointVerdict>("answered", "failed", "failed", "inconclusive", "abandoned") }) },
      { weight: 3, arbitrary: fc.record({ kind: fc.constant("wait" as const), ms: fc.constantFrom(1, 400, 999, 1_000) }) },
    );
    const seen = { trials: 0, lastResorts: 0, stale: 0 };
    fc.assert(fc.property(fc.integer({ min: 1, max: 3 }), fc.array(step, { minLength: 60, maxLength: 60 }), (threshold, steps) => {
      const { clock, breaker } = breakerOf(3, threshold);
      const models = [0, 1, 2].map((): Model => ({ state: "closed", since: 0, misses: 0, probing: false, era: 0 }));
      const open: Array<{ claim: EndpointClaim; probe: boolean; era: number }> = [];
      for (const entry of steps) {
        if (entry.kind === "wait") {
          clock.at += entry.ms;
        } else if (entry.kind === "claim") {
          const ready = entry.untried.filter((endpoint) => {
            const { state, since, probing } = models[endpoint]!;
            return state === "closed" || (clock.at >= since + COOLDOWN && !probing);
          });
          const wanted = ready[0] ?? entry.untried[0]!;
          const claim = breaker.claim(entry.untried);
          assert.equal(claim.endpoint, wanted);
          const model = models[wanted]!;
          const probe = ready.length > 0 && model.state === "open";
          if (probe) { model.probing = true; seen.trials += 1; }
          if (ready.length === 0) seen.lastResorts += 1;
          open.push({ claim, probe, era: model.era });
        } else if (open.length > 0) {
          const [{ claim, probe, era }] = open.splice(entry.pick % open.length, 1) as [typeof open[number]];
          claim.report(entry.verdict);
          const model = models[claim.endpoint]!;
          if (era !== model.era) { seen.stale += 1; continue; }
          if (probe) model.probing = false;
          const turn = (state: Model["state"]) =>
            Object.assign(model, { state, since: clock.at, misses: 0, probing: false, era: model.era + 1 });
          if (entry.verdict === "answered") {
            if (model.state === "open") turn("closed"); else model.misses = 0;
          } else if (entry.verdict === "failed") {
            if (model.state === "open") model.since = clock.at;
            else if ((model.misses += 1) === threshold) turn("open");
          } else if (entry.verdict === "abandoned" && probe) {
            model.since = clock.at;
          }
        }
      }
    }), { seed: 20270102, numRuns: 400 });
    for (const [name, count] of Object.entries(seen)) assert.ok(count > 200, name + " came up only " + count + " times");
  });
});

const HEDGE = 200;
const ATTEMPT = 500;
const TOTAL = 5_000;
type Reply = "hang" | { after: number; value: unknown } | { after: number; error: Error };

/** Lanes that answer as told and ignore an abort, with a log of what reached them. */
function lanesOf(clock: Clock, replies: readonly Reply[]) {
  const calls: Array<{ lane: number; at: number; params: readonly unknown[]; signal: AbortSignal }> = [];
  const lanes = replies.map((_reply, lane): LaneRead => (_method, params, signal) => {
    calls.push({ lane, at: clock.now(), params, signal });
    return new Promise((resolve, reject) => {
      const reply = replies[lane]!;
      if (reply === "hang") return;
      clock.timers.set(() => { if ("error" in reply) reject(reply.error); else resolve(reply.value); }, reply.after);
    });
  });
  return { calls, lanes, started: () => calls.map(({ lane, at }) => [lane, at]) };
}

const readerOf = (clock: Clock, lanes: readonly LaneRead[], options: Partial<HedgedLanesOptions> = {}) =>
  createHedgedLanes({ lanes, hedgeDelayMs: HEDGE, attemptMs: ATTEMPT, totalMs: TOTAL, timers: clock.timers, ...options });

/** An order that logs claims and reports around a real breaker. */
function watched(inner: EndpointBreaker) {
  const log: Array<[lane: number, verdict: EndpointVerdict | "claimed"]> = [];
  const order: EndpointBreaker = { claim(untried) {
    const { endpoint, report } = inner.claim(untried);
    log.push([endpoint, "claimed"]);
    return { endpoint, report(verdict) { log.push([endpoint, verdict]); report(verdict); } };
  } };
  return { order, log, reports: () => log.filter(([, verdict]) => verdict !== "claimed") };
}

describe("hedged lanes edges", () => {
  test("a refused read claims no lane, sets no timer and earns no hedge", async () => {
    const clock = virtualClock();
    // Slower than the hedge delay, so each read wants a hedge. Two reads earn one hedge.
    const { calls, lanes } = lanesOf(clock, [{ after: HEDGE + 50, value: 1 }, "hang"]);
    const { order, log } = watched(createEndpointBreaker(2, { now: clock.now }));
    const reader = readerOf(clock, lanes, { order, hedgeBudget: { perRead: 0.5, burst: 1 } });
    const hedges = async (): Promise<number | undefined> => {
      const read = follow(clock, reader.read("getSlot", []));
      await clock.to(clock.now() + HEDGE + 50);
      assert.equal(read.value?.status, "observed");
      return read.value?.hedges;
    };
    assert.equal(await hedges(), 1);
    await clock.to(1_000);
    const before = { calls: calls.length, log: log.length };
    const idle = new AbortController();
    const refused: Array<[method: string, params: unknown, options: object]> = [
      ["sendTransaction", ["AA=="], {}], ["simulateTransaction", ["AA=="], {}], ["requestAirdrop", ["Acct1", 1], {}],
      ["sendBundle", [[]], {}], ["getProgramAccounts", ["Prog1"], {}], ["getSlot", "Acct1", {}],
      ["getSlot", [], { accept: 1 }], ["getSlot", [], { signal: AbortSignal.abort() }],
    ];
    for (const [method, params, options] of refused) {
      const read = reader.read(method as HedgedReadMethod, params as unknown[], { signal: idle.signal, ...options });
      await assert.rejects(read, Error, method);
    }
    assert.deepEqual({ calls: calls.length, log: log.length }, before);
    assert.equal(clock.pending(), 0);
    assert.equal(getEventListeners(idle.signal, "abort").length, 0);
    // Each read earns half a hedge. The refused ones earned nothing.
    assert.deepEqual([await hedges(), await hedges(), await hedges()], [0, 1, 0]);
  });

  test("overlapping reads hedge exactly as often as the budget allows", async () => {
    const total = 6 * HEDGE - 50;
    const plan = fc.record({
      lanes: fc.integer({ min: 2, max: 5 }),
      burst: fc.integer({ min: 1, max: 4 }),
      share: fc.integer({ min: 1, max: 1_000_000 }),
      starts: fc.array(fc.integer({ min: 0, max: 2_000 }), { minLength: 1, maxLength: 12 }),
    });
    const seen = { granted: 0, denied: 0 };
    await fc.assert(fc.asyncProperty(plan, async ({ lanes: count, burst, share, starts }) => {
      // Each read starts at its own binary fraction of a millisecond, so no two moments tie.
      const reads = starts.map((start, at) => start + at / 1_024).map((from) => ({ from, sent: [from] }));
      const moments = reads.flatMap((read) => [
        { at: read.from, read, asks: false },
        ...[1, 2, 3, 4, 5].map((nth) => ({ at: read.from + nth * HEDGE, read, asks: true })),
      ]).sort((left, right) => left.at - right.at);
      // In millionths of a hedge, as the budget is documented.
      let left = burst * 1_000_000;
      for (const { at, read, asks } of moments) {
        if (!asks) {
          left = Math.min(burst * 1_000_000, left + share);
        } else if (read.sent.length < count) {
          if (left >= 1_000_000) { left -= 1_000_000; read.sent.push(at); seen.granted += 1; } else seen.denied += 1;
        }
      }

      const clock = virtualClock();
      const { calls, lanes } = lanesOf(clock, new Array<Reply>(count).fill("hang"));
      const reader = readerOf(clock, lanes, { attemptMs: total, totalMs: total, hedgeBudget: { perRead: share / 1_000_000, burst } });
      const ended: Array<ReturnType<typeof follow<HedgedRead>>> = [];
      reads.forEach(({ from }, at) => {
        clock.timers.set(() => { ended[at] = follow(clock, reader.read("getSlot", [at])); }, from);
      });
      await clock.to(4_000);
      reads.forEach(({ from, sent }, at) => {
        assert.deepEqual(calls.filter(({ params }) => params[0] === at).map((call) => call.at), sent);
        assert.deepEqual(ended[at], { at: from + total, value: {
          status: "unavailable", reason: "total-deadline", launched: sent.length, hedges: sent.length - 1, failures: [],
        } });
      });
      const hedges = calls.length - reads.length;
      assert.ok(hedges * 1_000_000 <= burst * 1_000_000 + reads.length * share, hedges + " hedges");
      assert.equal(clock.pending(), 0);
    }), { seed: 20270102, numRuns: 150 });
    assert.ok(seen.granted > 300 && seen.denied > 300, JSON.stringify(seen));
  });

  test("a lane started after a failure leaves the budget alone", async () => {
    const clock = virtualClock();
    const down: Reply = { after: 5, error: new Error("down") };
    const { lanes, started } = lanesOf(clock, [down, down, "hang", { after: 1, value: "hedge" }]);
    const reader = readerOf(clock, lanes, { hedgeBudget: { perRead: 0.000001, burst: 1 } });
    const read = follow(clock, reader.read("getSlot", []));
    await clock.to(TOTAL);
    assert.deepEqual(started(), [[0, 0], [1, 5], [2, 10], [3, 10 + HEDGE]]);
    assert.deepEqual(read, { at: 11 + HEDGE, value: {
      status: "observed", value: "hedge", lane: 3, launched: 4, hedges: 1, failures: [{ lane: 0, kind: "failed" }, { lane: 1, kind: "failed" }],
    } });
  });

  test("when the caller sees the answer every loser has been told to stop", async () => {
    const clock = virtualClock();
    const { calls, lanes, started } = lanesOf(clock, [
      { after: 5, error: new Error("down") }, "hang", "hang", { after: 150, value: "won" }, "hang", "hang",
    ]);
    const reader = readerOf(clock, lanes);
    const caller = new AbortController();
    const stops: number[] = [];
    let atAnswer: boolean[] | undefined;
    const read = reader.read("getLatestBlockhash", [], { signal: caller.signal }).then((outcome) => {
      atAnswer = calls.map(({ signal }) => signal.aborted);
      return outcome;
    });
    const ended = follow(clock, read);
    await clock.to(504);
    for (const { lane, signal } of calls) signal.addEventListener("abort", () => { stops.push(lane); });
    assert.deepEqual(stops, []);
    await clock.to(TOTAL);
    assert.deepEqual(started(), [[0, 0], [1, 5], [2, 205], [3, 405], [4, 505]]);
    assert.deepEqual(ended, { at: 555, value: {
      status: "observed", value: "won", lane: 3, launched: 5, hedges: 2, failures: [{ lane: 0, kind: "failed" }, { lane: 1, kind: "timeout" }],
    } });
    // Lane 0 had failed by itself and lane 3 won. The sixth lane was never asked.
    assert.deepEqual(atAnswer, [false, true, true, false, true]);
    assert.deepEqual(stops, [1, 2]);
    for (const { signal } of calls) if (signal.aborted) assert.equal((signal.reason as Error).name, "AbortError");
    assert.deepEqual([clock.pending(), getEventListeners(caller.signal, "abort").length], [0, 0]);
  });

  test("a total failure names every lane with its own kind, also when every circuit is open", async () => {
    const clock = virtualClock();
    const { lanes, started } = lanesOf(clock, ["hang", { after: 10, error: new Error("down") }, { after: 10, value: null }]);
    const throwing: LaneRead = () => { throw new Error("not configured"); };
    const { order, reports } = watched(createEndpointBreaker(4, { now: clock.now, failureThreshold: 1, cooldownMs: 60_000 }));
    const reader = readerOf(clock, [...lanes, throwing], { order });
    const accept = (value: unknown) => value !== null;
    const first = follow(clock, reader.read("getTransaction", ["Sig1"], { accept }));
    await clock.to(1_000);
    // In the order they happened. Lane 0 was asked first and timed out last.
    assert.deepEqual(first, { at: ATTEMPT, value: {
      status: "unavailable", reason: "every-lane-failed", launched: 4, hedges: 1,
      failures: [{ lane: 1, kind: "failed" }, { lane: 2, kind: "refused" }, { lane: 3, kind: "failed" }, { lane: 0, kind: "timeout" }],
    } });
    assert.deepEqual(reports(), [[1, "failed"], [2, "inconclusive"], [3, "failed"], [0, "failed"]]);
    // Three circuits are open now. Lane 2 leads. The open ones are still asked and still named.
    const second = follow(clock, reader.read("getTransaction", ["Sig1"], { accept }));
    await clock.to(2_000);
    assert.deepEqual(started().slice(3), [[2, 1_000], [0, 1_010], [1, 1_210]]);
    assert.deepEqual(second, { at: 1_010 + ATTEMPT, value: {
      status: "unavailable", reason: "every-lane-failed", launched: 4, hedges: 1,
      failures: [{ lane: 2, kind: "refused" }, { lane: 1, kind: "failed" }, { lane: 3, kind: "failed" }, { lane: 0, kind: "timeout" }],
    } });
    assert.equal(reports().length, 8);
  });

  test("timers that fire twice or too late start no lane and spend no hedge", async () => {
    const run = async (sloppy: boolean) => {
      const clock = virtualClock();
      const replies: Reply[] = [{ after: 50, value: "fast" }, "hang", "hang"];
      const { lanes, started } = lanesOf(clock, replies);
      const timers: FailoverTimers = !sloppy ? clock.timers : {
        set: (callback, ms) => clock.timers.set(() => { callback(); callback(); }, ms),
        clear: () => undefined,
      };
      const reader = readerOf(clock, lanes, { timers, hedgeBudget: { perRead: 0.000001, burst: 2 } });
      const fast = follow(clock, reader.read("getSlot", []));
      // Its hedge, attempt and total timers are all due by now.
      await clock.to(10_000);
      replies[0] = { after: 450, value: "slow" };
      const slow = follow(clock, reader.read("getSlot", []));
      await clock.to(20_000);
      replies[0] = { after: 450, value: "last" };
      const last = follow(clock, reader.read("getSlot", []));
      await clock.to(30_000);
      return { fast, slow, last, started: started() };
    };
    const exact = await run(false);
    assert.deepEqual(exact.started, [[0, 0], [0, 10_000], [1, 10_200], [2, 10_400], [0, 20_000]]);
    assert.deepEqual([exact.fast.value?.hedges, exact.slow.value?.hedges, exact.last.value?.hedges], [0, 2, 0]);
    assert.deepEqual(await run(true), exact);
  });

  test("lanes and budget are copied, so later changes reach no read", async () => {
    const clock = virtualClock();
    const { lanes, started } = lanesOf(clock, ["hang", { after: 1, value: "second" }]);
    const hedgeBudget: HedgeBudget = { perRead: 0.000001, burst: 1 };
    const reader = readerOf(clock, lanes, { hedgeBudget });
    lanes.splice(0, 2, () => assert.fail("a lane that was not configured"));
    Object.assign(hedgeBudget, { perRead: 1_000, burst: 1_000 });
    const reads = [follow(clock, reader.read("getSlot", [])), follow(clock, reader.read("getSlot", []))];
    await clock.to(TOTAL);
    // Only one of them gets a hedge. The other moves on after a timeout.
    assert.deepEqual(reads.map(({ at, value }) => [at, value?.hedges]), [[HEDGE + 1, 1], [ATTEMPT + 1, 0]]);
    assert.deepEqual(started(), [[0, 0], [0, 0], [1, HEDGE], [1, ATTEMPT]]);
  });
});

const QUIET = 1_000;
interface Copy { at: number; signal: AbortSignal; bytes(count: number): void; answer(value: string): void; fail(error: Error): void }

/** A transport whose copies the test moves by hand. It reports an abort like `fetch` does. */
function transport(clock: Clock) {
  const copies: Copy[] = [];
  const send = (signal?: AbortSignal, onBytes?: (count: number) => void): Promise<string> =>
    new Promise((answer, fail) => {
      copies.push({ at: clock.now(), signal: signal!, bytes: onBytes!, answer, fail });
      signal!.addEventListener("abort", () => fail(signal!.reason), { once: true });
    });
  return { copies, send, open: () => copies.filter(({ signal }) => !signal.aborted).length };
}

const always = (): boolean => true;
/** Answers that come at once. A spare needs ten of them in a row. */
async function answerFast(spares: SpareReads, count = 10): Promise<void> {
  for (let nth = 0; nth < count; nth += 1) assert.equal(await spares.read(undefined, async () => "fast", always), "fast");
}

/** Spare reads of a provider that has just been fast ten times, and one read of it that stalls. */
async function stalled(clock: Clock, quietMs = QUIET, signal?: AbortSignal) {
  const spares = createSpareReads(quietMs);
  await answerFast(spares);
  const wire = transport(clock);
  const from = clock.now();
  return { ...wire, spares, from, read: follow(clock, spares.read(signal, wire.send, always)) };
}

describe("spare reads edges", () => {
  test("the quiet window holds to the millisecond from the shortest to the longest timer", async (t) => {
    for (const quietMs of [1, QUIET, MAX_TIMER_MS]) {
      const clock = globalClock(t);
      const { copies, open, spares } = await stalled(clock, quietMs);
      await clock.to(quietMs - 1);
      assert.deepEqual([copies.length, spares.sent(), spares.extra(), spares.recovering()], [1, 0, 0, false]);
      await clock.to(quietMs);
      assert.deepEqual([copies.length, spares.sent(), spares.extra(), spares.recovering()], [2, 1, 1, true]);
      // The spare gets two periods. Then it is closed and makes way for the next one.
      await clock.to(3 * quietMs - 1);
      assert.deepEqual([copies.length, open()], [2, 2]);
      await clock.to(3 * quietMs);
      assert.deepEqual(copies.map(({ signal }) => signal.aborted), [false, true, false]);
      // That one gets as long as the read had taken when it was sent: three periods.
      await clock.to(6 * quietMs - 1);
      assert.deepEqual([copies.length, open()], [3, 2]);
      await clock.to(6 * quietMs);
      assert.deepEqual(copies.map(({ signal }) => signal.aborted), [false, true, true, false]);
      assert.ok(clock.delays.every((ms) => Number.isInteger(ms) && ms >= 1 && ms <= MAX_TIMER_MS), clock.delays.join());
    }
  });

  test("bytes count once they reach 1,024 and never carry over", async (t) => {
    const cases: Array<[name: string, chunks: Array<[at: number, bytes: number]>, spareAt: number]> = [
      ["silence", [], QUIET],
      ["empty chunks", [[500, 0], [900, 0]], QUIET],
      ["one short", [[600, 1_023]], QUIET],
      ["one chunk", [[600, 1_024]], 600 + QUIET],
      ["the last byte of two chunks", [[300, 1_023], [700, 1]], 700 + QUIET],
      ["no byte of a large chunk left over", [[600, 2_047], [700, 1_023]], 600 + QUIET],
      ["two full counts", [[600, 2_047], [700, 1_023], [800, 1]], 800 + QUIET],
      ["a fraction of a millisecond", [[600.25, 1_024]], 601 + QUIET],
    ];
    for (const [name, chunks, spareAt] of cases) {
      const clock = globalClock(t);
      const { copies } = await stalled(clock);
      for (const [at, bytes] of chunks) {
        await clock.to(at);
        copies[0]!.bytes(bytes);
      }
      await clock.to(3 * QUIET - 1);
      assert.deepEqual(copies.map(({ at }) => at), [0, spareAt], name);
    }
  });

  test("each copy counts its own bytes: its own keep a spare alive and the original's end it", async (t) => {
    const clock = globalClock(t);
    const { copies, spares, read } = await stalled(clock);
    await clock.to(600);
    copies[0]!.bytes(1_023);
    await clock.to(1_500);
    copies[1]!.bytes(1_023);
    await clock.to(1_600);
    copies[1]!.bytes(1);
    // Without that last byte the spare would have ended at 3,000.
    await clock.to(1_600 + 2 * QUIET - 1);
    assert.equal(copies[1]!.signal.aborted, false);
    copies[0]!.bytes(1);
    assert.deepEqual(copies.map(({ signal }) => signal.aborted), [false, true]);
    assert.equal(spares.sent(), 1);
    copies[0]!.answer("original");
    await clock.to(4_000);
    assert.deepEqual(read, { at: 1_600 + 2 * QUIET - 1, value: "original" });
    assert.equal(clock.pending(), 0);
  });

  test("an answer is fast when no pause in it was longer than a fifth of the window", async (t) => {
    const fifth = QUIET / 5;
    const cases: Array<[name: string, moved: number[], answered: number, fast: boolean]> = [
      ["a fifth", [], fifth, true],
      ["a millisecond more", [], fifth + 1, false],
      ["long and steady", [fifth, 2 * fifth, 3 * fifth], 4 * fifth, true],
      ["a pause at the start", [fifth + 1], fifth + 2, false],
      ["a pause at the end", [fifth], 2 * fifth + 1, false],
    ];
    for (const [name, moved, answered, fast] of cases) {
      const clock = globalClock(t);
      const spares = createSpareReads(QUIET);
      await answerFast(spares, 9);
      const { copies, send } = transport(clock);
      const tenth = follow(clock, spares.read(undefined, send, always));
      for (const at of moved) {
        await clock.to(at);
        copies[0]!.bytes(1_024);
      }
      await clock.to(answered);
      copies[0]!.answer("tenth");
      await clock.to(QUIET);
      assert.equal(tenth.value, "tenth", name);
      assert.equal(spares.recovering(), !fast, name);
      void spares.read(undefined, send, always);
      await clock.to(2 * QUIET);
      assert.equal(spares.sent(), fast ? 1 : 0, name);
    }
  });

  test("a refusal or a failure costs ten fast answers, a cancelled read none", async (t) => {
    const trouble: Array<[name: string, answers: number, cause: (spares: SpareReads, clock: Clock) => Promise<unknown>]> = [
      ["refused", 10, async (spares) => spares.refused()],
      ["failed", 10, (spares) => assert.rejects(spares.read(undefined, async () => { throw new Error("reset"); }, always), /^Error: reset$/)],
      ["cancelled", 0, async (spares, clock) => {
        const caller = new AbortController();
        const reason = new Error("caller");
        const read = assert.rejects(spares.read(caller.signal, transport(clock).send, always), (error) => error === reason);
        caller.abort(reason);
        await read;
      }],
      ["cancelled before it began", 0, async (spares) => {
        const reason = new Error("caller");
        await assert.rejects(spares.read(AbortSignal.abort(reason), () => assert.fail("no request"), always), (error) => error === reason);
      }],
    ];
    for (const [name, answers, cause] of trouble) {
      for (const answered of answers === 0 ? [0] : [answers - 1, answers]) {
        const clock = globalClock(t);
        const spares = createSpareReads(QUIET);
        await answerFast(spares);
        await cause(spares, clock);
        assert.equal(spares.recovering(), answers > 0, name);
        await answerFast(spares, answered);
        assert.equal(spares.recovering(), answered < answers, name);
        void spares.read(undefined, transport(clock).send, always);
        await clock.to(QUIET);
        assert.equal(spares.sent(), answered < answers ? 0 : 1, name + " and " + answered + " fast answers");
      }
    }
  });

  test("cancelling the caller closes both copies at once and lets go of everything", async (t) => {
    for (const at of [QUIET - 1, QUIET, 2_500]) {
      const clock = globalClock(t);
      const caller = new AbortController();
      const { copies, open, spares, read } = await stalled(clock, QUIET, caller.signal);
      await clock.to(at);
      const sent = at < QUIET ? 0 : 1;
      assert.deepEqual([copies.length, open()], [1 + sent, 1 + sent]);
      const reason = new Error("caller");
      caller.abort(reason);
      // No promise has run yet, but no copy is open, no timer is set and nothing listens.
      assert.deepEqual([open(), clock.pending(), getEventListeners(caller.signal, "abort").length], [0, 0, 0]);
      assert.equal(copies[0]!.signal.reason, reason);
      await clock.to(10 * QUIET);
      assert.deepEqual(read, { at, error: reason });
      assert.deepEqual([copies.length, spares.sent()], [1 + sent, sent]);
    }
  });

  test("a closed copy counts as work for as long as its read took, an ended one not at all", async (t) => {
    const ends: Array<[name: string, end: (copies: Copy[]) => void, until: number]> = [
      ["the original moves", ([original]) => original!.bytes(1_024), 3_000],
      ["the original answers", ([original]) => original!.answer("original"), 3_000],
      ["the spare answers", ([, spare]) => spare!.answer("spare"), 3_000],
      ["the spare fails", ([, spare]) => spare!.fail(new Error("reset")), 1_500],
    ];
    for (const [name, end, until] of ends) {
      const clock = globalClock(t);
      const { copies, spares } = await stalled(clock);
      await clock.to(1_500);
      assert.equal(spares.extra(), 1, name);
      end(copies);
      await clock.to(1_500);
      if (until > 1_500) {
        // Another spare would count by itself, so the original keeps moving.
        await clock.to(2_400);
        copies[0]!.bytes(1_024);
        await clock.to(until - 1);
        assert.equal(spares.extra(), 1, name);
      }
      await clock.to(until);
      assert.equal(spares.extra(), 0, name);
    }
  });

  test("a later and shorter read never shortens the time a closed copy counts", async (t) => {
    const clock = globalClock(t);
    const { copies, spares } = await stalled(clock);
    const long = copies[0]!;
    for (const at of [900, 1_800, 2_700, 3_600]) {
      await clock.to(at);
      long.bytes(1_024);
    }
    await clock.to(4_700);
    assert.deepEqual(copies.map(({ at }) => at), [0, 4_600]);
    long.bytes(1_024);
    const other = transport(clock);
    void spares.read(undefined, other.send, always);
    await clock.to(5_600);
    long.bytes(1_024);
    await clock.to(5_800);
    assert.deepEqual(other.copies.map(({ at }) => at), [4_700, 5_700]);
    other.copies[0]!.bytes(1_024);
    for (const at of [6_500, 7_400, 8_300, 9_200]) {
      await clock.to(at);
      long.bytes(1_024);
      other.copies[0]!.bytes(1_024);
    }
    // The second read alone would end it at 6,900. The first had taken 4,700 ms at 4,700.
    await clock.to(9_399);
    assert.deepEqual([spares.extra(), spares.sent()], [1, 2]);
    await clock.to(9_400);
    assert.equal(spares.extra(), 0);
  });

  test("a spare that is let go passes to the next waiting read, one at a time", async (t) => {
    const clock = globalClock(t);
    const spares = createSpareReads(QUIET);
    await answerFast(spares);
    const wires = [transport(clock), transport(clock), transport(clock)];
    for (const [nth, { send }] of wires.entries()) {
      await clock.to(nth * 10);
      void spares.read(undefined, send, always);
    }
    const open = () => wires.map((wire) => wire.open()).join("");
    await clock.to(1_100);
    assert.equal(open(), "211");
    wires[0]!.copies[0]!.bytes(1_024);
    assert.equal(open(), "121");
    await clock.to(1_200);
    wires[1]!.copies[0]!.bytes(1_024);
    assert.equal(open(), "112");
    await clock.to(1_300);
    wires[2]!.copies[0]!.bytes(1_024);
    assert.equal(open(), "111");
    assert.equal(spares.sent(), 3);
  });

  test("a poor spare never wins, and a closed copy is not heard again", async (t) => {
    for (const late of ["answer", "fail", "bytes"] as const) {
      const clock = globalClock(t);
      const spares = createSpareReads(QUIET);
      await answerFast(spares);
      const { copies, send } = transport(clock);
      // The same transport, except that it does not notice an abort.
      const deaf = (_signal?: AbortSignal, onBytes?: (count: number) => void) => send(new AbortController().signal, onBytes);
      const first = follow(clock, spares.read(undefined, deaf, always));
      await clock.to(QUIET + 100);
      copies[0]!.answer("original");
      await clock.to(QUIET + 100);
      assert.deepEqual(first, { at: QUIET + 100, value: "original" });
      await answerFast(spares, 9);
      if (late === "answer") copies[1]!.answer("late");
      else if (late === "fail") copies[1]!.fail(new Error("late"));
      else copies[1]!.bytes(1_024);
      await clock.to(QUIET + 200);
      assert.equal(spares.recovering(), true, late);
      await answerFast(spares, 1);
      assert.equal(spares.recovering(), false, late);

      const judged: string[] = [];
      const second = follow(clock, spares.read(undefined, send, (value) => { judged.push(value); return false; }));
      await clock.to(2 * QUIET + 300);
      copies[3]!.answer("poor");
      await clock.to(20 * QUIET);
      assert.deepEqual([judged, second, spares.sent(), copies.length], [["poor"], {}, 2, 4], late);
      copies[2]!.answer("full");
      await clock.to(20 * QUIET);
      assert.deepEqual([judged, second.value], [["poor"], "full"], late);
    }
  });
});

describe("breaker, hedged lanes and spare reads together", () => {
  test("one of 50 hedged reads probes the dead lane", async () => {
    const clock = virtualClock();
    const replies: Reply[] = [{ after: 1, error: new Error("down") }, { after: 5, value: "healthy" }];
    const { calls, lanes } = lanesOf(clock, replies);
    const order = createEndpointBreaker(2, { now: clock.now, failureThreshold: 1, cooldownMs: COOLDOWN });
    const reader = readerOf(clock, lanes, { order });
    /** Start 50 reads at once. Returns the requests per lane and the longest time. */
    const burst = async (at: number) => {
      await clock.to(at);
      const before = calls.length;
      const reads = Array.from({ length: 50 }, () => follow(clock, reader.read("getSlot", [])));
      await clock.to(at + HEDGE + 50);
      assert.ok(reads.every(({ value }) => value?.status === "observed"), "every read is answered");
      const lanesAsked = calls.slice(before).map(({ lane }) => lane);
      return [lanesAsked.filter((lane) => lane === 0).length, lanesAsked.filter((lane) => lane === 1).length,
        Math.max(...reads.map((read) => read.at! - at))];
    };
    await clock.to(0);
    void reader.read("getSlot", []);
    await clock.to(10);
    // The circuit opened at 1 ms. From now on the dead lane hangs until a hedge wins.
    replies[0] = "hang";
    assert.deepEqual(await burst(COOLDOWN), [0, 50, 5]);
    assert.deepEqual(await burst(1_251), [1, 50, HEDGE + 5]);
    const cutAt = 1_251 + HEDGE + 5;
    assert.deepEqual(await burst(cutAt + COOLDOWN - 251), [0, 50, 5]);
    // It recovers: one probe, and then it is first for everyone.
    replies[0] = { after: 2, value: "recovered" };
    assert.deepEqual(await burst(cutAt + COOLDOWN), [1, 49, 5]);
    assert.deepEqual(await burst(cutAt + 2 * COOLDOWN), [50, 0, 2]);
    await clock.to(TOTAL + 10_000);
    assert.equal(clock.pending(), 0);
  });

  test("a lane that loses closes its read and its spare, and the provider is not blamed", async (t) => {
    const quietMs = 100;
    const clock = globalClock(t);
    const spares = createSpareReads(quietMs);
    await answerFast(spares);
    const { copies, open, send } = transport(clock);
    const { lanes } = lanesOf(clock, [{ after: 5, value: "other" }]);
    const spared: LaneRead = (_method, _params, signal) => spares.read(signal, send, always);
    const { order, reports } = watched(createEndpointBreaker(2, { now: clock.now, failureThreshold: 1 }));
    // No timers are passed, so the lanes use the globals too.
    const reader = readerOf(clock, [spared, lanes[0]!], { order, timers: undefined });
    const first = follow(clock, reader.read("getSlot", []));
    await clock.to(HEDGE + 4);
    assert.deepEqual([copies.map(({ at }) => at), open()], [[0, quietMs], 2]);
    await clock.to(HEDGE + 5);
    assert.deepEqual(first, { at: HEDGE + 5, value: {
      status: "observed", value: "other", lane: 1, launched: 2, hedges: 1, failures: [],
    } });
    assert.deepEqual([open(), clock.pending()], [0, 0]);
    assert.deepEqual(reports(), [[1, "answered"], [0, "abandoned"]]);
    // The closed copies count as work until twice the time the read took.
    await clock.to(2 * (HEDGE + 5) - 1);
    assert.equal(spares.extra(), 1);
    await clock.to(2 * (HEDGE + 5));
    assert.equal(spares.extra(), 0);

    // Lane 0 still leads and may still send a spare, which wins this time before any hedge.
    await clock.to(1_000);
    const second = follow(clock, reader.read("getSlot", []));
    await clock.to(1_000 + quietMs);
    assert.equal(copies.length, 4);
    copies[3]!.answer("spare");
    await clock.to(2_000);
    assert.deepEqual(second, { at: 1_000 + quietMs, value: {
      status: "observed", value: "spare", lane: 0, launched: 1, hedges: 0, failures: [],
    } });
    assert.deepEqual([copies[2]!.signal.aborted, clock.pending(), reports().at(-1)], [true, 0, [0, "answered"]]);
  });
});
