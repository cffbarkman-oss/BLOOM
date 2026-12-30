// Synthetic and offline: every transport, clock and timer below is injected, and every URL is made up.
// The gate must hold under the things a live feed does to it: bursts, retries, failovers, cancelled reads
// and restarts. Each test counts what reached the transport, because that is what a provider bills.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import {
  HELIUS_RPC_TERMS,
  RpcBudgetError,
  createRpcBudgetGate,
  estimateRpcBudget,
  readRpcPlan,
  type RpcBudgetGate,
  type RpcBudgetGateOptions,
  type RpcBudgetRefusal,
  type RpcMethodTerms,
  type RpcProviderTerms,
} from "../src/index.js";

const PRIMARY = "https://devnet.primary.example/?api-key=synthetic-one";
const BACKUP = "https://devnet.backup.example/?api-key=synthetic-two";
const PAID = "https://devnet.primary.example/?api-key=synthetic-paid";

interface Init { body: string; signal?: AbortSignal }

const rpc = (method: string): string => JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] });

/** Terms with a free and a paid plan. `scan` costs three credits and has a second limit. */
function terms(monthlyCredits: number, all: number, scan = all): RpcProviderTerms {
  return {
    provider: "Example",
    checkedOn: "2026-12-30",
    sources: ["synthetic"],
    plans: {
      Tiny: { usdPerMonth: 0, monthlyCredits, requestsPerSecond: { all, scan } },
      Big: { usdPerMonth: 49, monthlyCredits: 1_000_000, requestsPerSecond: { all: 1_000, scan: 1_000 } },
    },
    methods: {
      read: { weight: { kind: "fixed", credits: 1 }, rateLimits: ["all"] },
      scan: { weight: { kind: "fixed", credits: 3 }, rateLimits: ["all", "scan"] },
      paidOnly: { weight: { kind: "fixed", credits: 1 }, rateLimits: ["all"], availableOn: ["Big"] },
    },
  };
}

/** A clock moved by hand, with timers that fire when it passes them. */
function manualTime() {
  let time = 5_000;
  let timers: { at: number; run: () => void }[] = [];
  const flush = () => new Promise<void>((resolve) => { setImmediate(resolve); });
  return {
    now: () => time,
    set: (value: number) => { time = value; },
    timers: {
      set(run: () => void, ms: number) {
        const timer = { at: time + ms, run };
        timers.push(timer);
        return timer;
      },
      clear(timer: unknown) { timers = timers.filter((entry) => entry !== timer); },
    },
    waiting: () => timers.length,
    flush,
    async advance(ms: number) {
      const end = time + ms;
      for (;;) {
        const next = timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)[0];
        if (next === undefined) break;
        timers = timers.filter((timer) => timer !== next);
        time = next.at;
        next.run();
        await flush();
      }
      time = end;
      await flush();
    },
  };
}

function gateFor(given: RpcProviderTerms, options: Partial<RpcBudgetGateOptions> = {}): RpcBudgetGate {
  return createRpcBudgetGate({ terms: given, plan: "Tiny", creditsUsed: 0, now: () => 0, ...options });
}

/** Checks that a refusal carries exactly these fields and no part of a URL. */
function isRefusal(code: RpcBudgetRefusal, limit: string | null = null, retryAfterMs: number | null = null) {
  return (error: unknown): true => {
    assert.ok(error instanceof RpcBudgetError, "expected a budget refusal, got " + String(error));
    assert.deepEqual([error.code, error.limit, error.retryAfterMs], [code, limit, retryAfterMs]);
    assert.equal(error.name, "RpcBudgetError");
    assert.doesNotMatch(JSON.stringify(error) + error.message + String(error.stack), /https?:|api-key|synthetic-/);
    return true;
  };
}

describe("RPC budget gate: credits", () => {
  test("concurrent requests never pass the credit limit", async () => {
    const gate = gateFor(terms(10, 1_000));
    const sent: string[] = [];
    const finish: (() => void)[] = [];
    const send = gate.guard((url: string, _init: Init) => {
      sent.push(url);
      return new Promise<string>((resolve) => { finish.push(() => resolve("ok")); });
    }, { endpoints: [PRIMARY] });

    // All fifty start before the first one is answered.
    const outcomes = Promise.allSettled(Array.from({ length: 50 }, () => send(PRIMARY, { body: rpc("read") })));
    await new Promise<void>((resolve) => { setImmediate(resolve); });
    assert.equal(sent.length, 10);
    for (const done of finish) done();
    const settled = await outcomes;
    assert.equal(settled.filter((outcome) => outcome.status === "fulfilled").length, 10);
    for (const outcome of settled) {
      if (outcome.status === "rejected") isRefusal("credits-exhausted", "monthly-credits")(outcome.reason);
    }
    assert.deepEqual(gate.usage().credits, { limit: 10, used: 10, reserved: 0, remaining: 0 });
    assert.equal(gate.usage().attempts, 10);
  });

  test("every retry of a failing read counts, and the budget ends the retries", async () => {
    const gate = gateFor(terms(3, 1_000));
    let sent = 0;
    const send = gate.guard(async (_url: string, _init: Init): Promise<string> => {
      sent += 1;
      throw new Error("connection reset");
    }, { endpoints: [PRIMARY] });

    const failures: unknown[] = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await send(PRIMARY, { body: rpc("read") }).catch((error: unknown) => failures.push(error));
    }
    assert.equal(sent, 3, "the fourth and fifth try never reach the transport");
    assert.deepEqual(failures.slice(0, 3).map((error) => (error as Error).message), Array(3).fill("connection reset"));
    failures.slice(3).forEach(isRefusal("credits-exhausted", "monthly-credits"));
    assert.deepEqual(gate.usage().credits, { limit: 3, used: 3, reserved: 0, remaining: 0 });
  });

  test("a transport that throws before it returns a promise still counts", async () => {
    const gate = gateFor(terms(1, 10));
    const send = gate.guard((_url: string, _init: Init): Promise<string> => { throw new Error("socket refused"); },
      { endpoints: [PRIMARY] });
    await assert.rejects(send(PRIMARY, { body: rpc("read") }), /socket refused/);
    await assert.rejects(send(PRIMARY, { body: rpc("read") }), isRefusal("credits-exhausted", "monthly-credits"));
  });

  test("the last credits go to a request that fits them exactly", () => {
    const gate = gateFor(terms(4, 10));
    gate.reserve("scan").commit();
    assert.throws(() => gate.reserve("scan"), isRefusal("credits-exhausted", "monthly-credits"));
    gate.reserve("read").commit();
    assert.throws(() => gate.reserve("read"), isRefusal("credits-exhausted", "monthly-credits"));
    assert.equal(gate.usage().credits.used, 4);
  });

  test("a restart goes on from the stored usage", () => {
    const first = gateFor(terms(5, 10));
    first.reserve("scan").commit();
    const second = gateFor(terms(5, 10), { creditsUsed: first.usage().credits.used });
    assert.equal(second.usage().credits.remaining, 2);
    assert.throws(() => second.reserve("scan"), isRefusal("credits-exhausted", "monthly-credits"));
    // Usage above the limit is a real state after the limit was lowered. It refuses; it does not go negative.
    const over = gateFor(terms(5, 10), { creditsUsed: 5, creditLimit: 2 });
    assert.throws(() => over.reserve("read"), isRefusal("credits-exhausted", "monthly-credits"));
    assert.equal(over.usage().credits.remaining, 0);
  });

  test("credits stay exact next to the largest safe integer", () => {
    const huge = terms(Number.MAX_SAFE_INTEGER, 10);
    const gate = gateFor({ ...huge, methods: {
      ...huge.methods,
      vast: { weight: { kind: "fixed", credits: Number.MAX_SAFE_INTEGER }, rateLimits: [] },
    } }, { creditsUsed: Number.MAX_SAFE_INTEGER - 1 });
    assert.throws(() => gate.reserve("vast"), isRefusal("credits-exhausted", "monthly-credits"));
    gate.reserve("read").commit();
    assert.equal(gate.usage().credits.used, Number.MAX_SAFE_INTEGER);
    assert.throws(() => gate.reserve("read"), isRefusal("credits-exhausted", "monthly-credits"));
  });

  test("the gate counts what the estimate predicts for the same calls", () => {
    const calls = { getSignaturesForAddress: 3, getTransaction: 4, getProgramAccounts: 2, getAsset: 1 };
    const report = estimateRpcBudget(HELIUS_RPC_TERMS, "Free", {
      name: "synthetic feed round",
      lines: Object.entries(calls).map(([method, count]) => ({ method, callsPerMonth: count, peakCallsPerSecond: count })),
    });
    const gate = createRpcBudgetGate({ terms: HELIUS_RPC_TERMS, plan: "Free", creditsUsed: 0, now: () => 0 });
    for (const [method, count] of Object.entries(calls)) {
      for (let call = 0; call < count; call += 1) gate.reserve(method).commit();
    }
    const usage = gate.usage();
    assert.equal(usage.credits.used, 37);
    assert.deepEqual([usage.credits.used, ...usage.requestsPerSecond.map((rate) => rate.used)],
      report.limits.map((limit) => limit.usage));
    assert.deepEqual([usage.credits.limit, ...usage.requestsPerSecond.map((rate) => rate.limit)],
      report.limits.map((limit) => limit.limit));
  });
});

describe("RPC budget gate: reservations", () => {
  test("a reservation that never became a request is given back", () => {
    const gate = gateFor(terms(3, 1));
    const held = gate.reserve("scan");
    assert.equal(held.credits, 3);
    assert.deepEqual(gate.usage().credits, { limit: 3, used: 0, reserved: 3, remaining: 0 });
    assert.throws(() => gate.reserve("read"), isRefusal("credits-exhausted", "monthly-credits"));
    held.release();
    held.release();
    assert.deepEqual(gate.usage().credits, { limit: 3, used: 0, reserved: 0, remaining: 3 }, "a second release frees nothing more");
    assert.deepEqual(gate.usage().requestsPerSecond.map((rate) => [rate.used, rate.reserved]), [[0, 0], [0, 0]]);
    assert.equal(gate.usage().attempts, 0);
    gate.reserve("scan").commit();
  });

  test("a request that was sent stays counted after its cleanup", () => {
    const gate = gateFor(terms(3, 5));
    const held = gate.reserve("read");
    held.commit();
    held.release();
    assert.deepEqual(gate.usage().credits, { limit: 3, used: 1, reserved: 0, remaining: 2 });
  });

  test("one reservation cannot cover a retry", () => {
    const gate = gateFor(terms(3, 5));
    const sent = gate.reserve("read");
    sent.commit();
    assert.throws(() => sent.commit(), /each attempt needs its own/);
    const dropped = gate.reserve("read");
    dropped.release();
    assert.throws(() => dropped.commit(), /each attempt needs its own/);
    assert.equal(gate.usage().credits.used, 1);
  });

  test("a refusal by one limit leaves no hold on the others", () => {
    const gate = gateFor(terms(100, 5, 1));
    gate.reserve("scan").commit();
    const before = gate.usage();
    assert.throws(() => gate.reserve("scan"), isRefusal("rate-limited", "scan", 1_000));
    assert.deepEqual(gate.usage(), before);
    gate.reserve("read").commit();
  });
});

describe("RPC budget gate: per-second limits", () => {
  test("a burst over the change of a clock second is still one burst", () => {
    const time = manualTime();
    const gate = gateFor(terms(100, 2), { now: time.now });
    time.set(5_900);
    gate.reserve("read").commit();
    time.set(5_950);
    gate.reserve("read").commit();
    time.set(6_010);
    assert.throws(() => gate.reserve("read"), isRefusal("rate-limited", "all", 890));
    time.set(6_899);
    assert.throws(() => gate.reserve("read"), isRefusal("rate-limited", "all", 1));
    time.set(6_900);
    gate.reserve("read").commit();
    assert.throws(() => gate.reserve("read"), isRefusal("rate-limited", "all", 50));
  });

  test("with two limits full, the refusal names the later one", async () => {
    const time = manualTime();
    const gate = gateFor(terms(100, 2, 1), { now: time.now });
    gate.reserve("read").commit();
    time.set(5_400);
    gate.reserve("scan").commit();
    time.set(5_500);
    assert.throws(() => gate.reserve("scan"), isRefusal("rate-limited", "scan", 900));
    time.set(6_000);
    gate.reserve("read").commit();
    // Two places under `all` are free at 7,000, and the one under `scan` at 6,400 already.
    const send = gate.guard(async (_url: string, _init: Init) => {}, { endpoints: [PRIMARY] });
    await assert.rejects(send(PRIMARY, { body: "[" + rpc("scan") + "," + rpc("read") + "]" }), isRefusal("rate-limited", "all", 1_000));
  });

  test("a held request keeps its place and counts from when it is sent", () => {
    const time = manualTime();
    const gate = gateFor(terms(100, 1), { now: time.now });
    const held = gate.reserve("read");
    time.set(9_000);
    assert.throws(() => gate.reserve("read"), isRefusal("rate-limited", "all", 1_000));
    held.commit();
    time.set(9_999);
    assert.throws(() => gate.reserve("read"), isRefusal("rate-limited", "all", 1));
    time.set(10_000);
    gate.reserve("read").release();
  });

  test("a clock that steps back frees nothing", () => {
    const time = manualTime();
    const gate = gateFor(terms(100, 1), { now: time.now });
    gate.reserve("read").commit();
    time.set(1_000);
    assert.throws(() => gate.reserve("read"), isRefusal("rate-limited", "all", 1_000));
    time.set(6_000);
    gate.reserve("read").commit();
  });

  test("without a usable time nothing is sent", () => {
    let reading: unknown = Number.NaN;
    const gate = gateFor(terms(100, 5), { now: () => reading as number });
    for (reading of [Number.NaN, Number.POSITIVE_INFINITY, "5000", undefined, 5_000n]) {
      assert.throws(() => gate.reserve("read"), isRefusal("clock-invalid"));
    }
    reading = 5_000;
    const held = gate.reserve("read");
    reading = Number.NaN;
    assert.throws(() => held.commit(), isRefusal("clock-invalid"));
    assert.deepEqual(gate.usage().credits, { limit: 100, used: 0, reserved: 0, remaining: 100 });
    assert.equal(gate.usage().attempts, 0);
  });

  test("a limit of zero refuses for good, and a broken one rounds down", () => {
    assert.throws(() => gateFor(terms(100, 0)).reserve("read"), isRefusal("rate-limited", "all"));
    const gate = gateFor(terms(100, 1.5));
    gate.reserve("read").commit();
    assert.throws(() => gate.reserve("read"), isRefusal("rate-limited", "all", 1_000));
  });

  test("any mix of holds, sends and releases matches a plain count", () => {
    const CREDITS = 14;
    const LIMITS = { all: 4, scan: 2 };
    const step = fc.oneof(
      { weight: 4, arbitrary: fc.record({ kind: fc.constant("reserve" as const), scan: fc.boolean() }) },
      { weight: 3, arbitrary: fc.record({ kind: fc.constantFrom("commit" as const, "release" as const), pick: fc.nat(9) }) },
      { weight: 2, arbitrary: fc.record({ kind: fc.constant("wait" as const), ms: fc.integer({ min: 1, max: 700 }) }) },
    );
    let accepted = 0;
    const refused = { "credits-exhausted": 0, "rate-limited": 0 };
    fc.assert(fc.property(fc.array(step, { minLength: 20, maxLength: 120 }), (steps) => {
      let time = 0;
      const gate = gateFor(terms(CREDITS, LIMITS.all, LIMITS.scan), { now: () => time });
      const open: { scan: boolean; hold: ReturnType<RpcBudgetGate["reserve"]> }[] = [];
      const sent: { scan: boolean; at: number }[] = [];
      const cost = (list: { scan: boolean }[]) => list.reduce((sum, entry) => sum + (entry.scan ? 3 : 1), 0);
      for (const action of steps) {
        if (action.kind === "wait") {
          time += action.ms;
        } else if (action.kind === "reserve") {
          const busy = [...open, ...sent.filter((entry) => time - entry.at < 1_000)];
          const affordable = cost(open) + cost(sent) + (action.scan ? 3 : 1) <= CREDITS;
          const roomy = busy.length < LIMITS.all && (!action.scan || busy.filter((entry) => entry.scan).length < LIMITS.scan);
          try {
            open.push({ scan: action.scan, hold: gate.reserve(action.scan ? "scan" : "read") });
            assert.ok(affordable && roomy, "accepted a request that does not fit");
            accepted += 1;
          } catch (error) {
            if (!(error instanceof RpcBudgetError)) throw error;
            assert.equal(error.code, affordable ? "rate-limited" : "credits-exhausted");
            assert.ok(!affordable || !roomy, "refused a request that fits");
            refused[error.code as keyof typeof refused] += 1;
          }
        } else if (open.length > 0) {
          const [entry] = open.splice(action.pick % open.length, 1);
          entry!.hold[action.kind]();
          if (action.kind === "commit") sent.push({ scan: entry!.scan, at: time });
        }
        const { credits, attempts } = gate.usage();
        assert.deepEqual([credits.used, credits.reserved, attempts], [cost(sent), cost(open), sent.length]);
      }
      // The promise itself, checked on the finished log: no second holds more than its limit allows.
      for (const { at: end } of sent) {
        const second = sent.filter((entry) => entry.at <= end && end - entry.at < 1_000);
        assert.ok(second.length <= LIMITS.all && second.filter((entry) => entry.scan).length <= LIMITS.scan);
      }
      assert.ok(cost(sent) <= CREDITS);
    }), { numRuns: 300, seed: 20261230 });
    for (const count of [accepted, refused["credits-exhausted"], refused["rate-limited"]]) {
      assert.ok(count > 100, "the run must reach every outcome often, got " + count);
    }
  });
});

describe("RPC budget gate: plan and endpoints", () => {
  /** A reader as the feeds have it: each endpoint in turn, several rounds, first answer wins. */
  async function readWithFailover(send: (url: string, init: Init) => Promise<string>, endpoints: string[], rounds: number) {
    const errors: unknown[] = [];
    for (let round = 0; round < rounds; round += 1) {
      for (const endpoint of endpoints) {
        try { return { answer: await send(endpoint, { body: rpc("read") }), errors }; } catch (error) { errors.push(error); }
      }
    }
    return { answer: null, errors };
  }

  test("retries and failovers of parallel reads share one budget", async () => {
    const gate = gateFor(terms(7, 1_000));
    const sent: string[] = [];
    const send = gate.guard(async (url: string, _init: Init): Promise<string> => {
      sent.push(url);
      throw new Error("HTTP failure");
    }, { endpoints: [PRIMARY, BACKUP] });
    // Without the gate: 4 reads x 3 rounds x 2 endpoints = 24 requests.
    const reads = await Promise.all(Array.from({ length: 4 }, () => readWithFailover(send, [PRIMARY, BACKUP], 3)));
    assert.ok(reads.every((read) => read.answer === null && read.errors.length === 6));
    assert.equal(sent.length, 7);
    assert.deepEqual([...new Set(sent)].sort(), [BACKUP, PRIMARY]);
    assert.equal(gate.usage().credits.used, 7);
  });

  test("a failover to an endpoint outside the plan sends nothing", async () => {
    const gate = gateFor(terms(100, 1_000));
    const sent: string[] = [];
    const send = gate.guard(async (url: string, _init: Init): Promise<string> => {
      sent.push(url);
      throw new Error("HTTP failure");
    }, { endpoints: [PRIMARY] });
    // The same host with another key is another account, which can be on a paid plan.
    const { answer, errors } = await readWithFailover(send, [PRIMARY, PAID, BACKUP, "not a url"], 1);
    assert.equal(answer, null);
    assert.deepEqual(sent, [PRIMARY]);
    errors.slice(1).forEach(isRefusal("endpoint-not-covered"));
    assert.equal(errors.length, 4);
    assert.equal(gate.usage().attempts, 1);
  });

  test("a feed that normalises its URL is still covered", async () => {
    const gate = gateFor(terms(1, 1));
    const send = gate.guard(async (url: string, _init: Init) => url, { endpoints: ["http://127.0.0.1:8899"] });
    assert.equal(await send("http://127.0.0.1:8899/", { body: rpc("read") }), "http://127.0.0.1:8899/");
  });

  test("a method only a paid plan has is refused, not upgraded", () => {
    const gate = gateFor(terms(100, 10));
    assert.throws(() => gate.reserve("paidOnly"), isRefusal("method-not-on-plan"));
    const free = createRpcBudgetGate({ terms: HELIUS_RPC_TERMS, plan: "Free", creditsUsed: 0 });
    assert.throws(() => free.reserve("getTransfersByAddress"), isRefusal("method-not-on-plan"));
    assert.equal(free.usage().plan, "Free");
  });

  test("a paid plan needs its price accepted", () => {
    const paid = { terms: HELIUS_RPC_TERMS, plan: "Developer", creditsUsed: 0 };
    assert.throws(() => createRpcBudgetGate(paid), /Helius plan Developer costs more per month/);
    assert.throws(() => createRpcBudgetGate({ ...paid, maxUsdPerMonth: 48.99 }), /costs more per month/);
    assert.equal(createRpcBudgetGate({ ...paid, maxUsdPerMonth: 49 }).usage().credits.limit, 10_000_000);
  });

  test("limits can be lowered below the plan, never raised above it", () => {
    const gate = gateFor(terms(100, 10, 5), { creditLimit: 4, requestsPerSecond: { all: 2 } });
    assert.deepEqual([gate.usage().credits.limit, ...gate.usage().requestsPerSecond.map((rate) => rate.limit)], [4, 2, 5]);
    gate.reserve("read").commit();
    gate.reserve("read").commit();
    assert.throws(() => gate.reserve("read"), isRefusal("rate-limited", "all", 1_000));
    assert.throws(() => gateFor(terms(100, 10), { creditLimit: 101 }), /creditLimit is above what Example plan Tiny includes/);
    assert.throws(() => gateFor(terms(100, 10), { requestsPerSecond: { all: 10.5 } }), /all is above the limit/);
    assert.throws(() => gateFor(terms(100, 10), { requestsPerSecond: { rpc: 1 } }), /no per-second limit "rpc"/);
  });

  test("editing the terms later does not widen a running budget", () => {
    const shared = terms(2, 1);
    const gate = gateFor(shared);
    Object.assign(shared.plans.Tiny!, { monthlyCredits: 1_000 });
    Object.assign(shared.plans.Tiny!.requestsPerSecond, { all: 1_000 });
    Object.assign(shared.methods.read!.weight, { credits: 0 });
    Object.assign(shared.methods.paidOnly!, { availableOn: ["Tiny"] });
    gate.reserve("read").commit();
    assert.deepEqual(gate.usage().credits, { limit: 2, used: 1, reserved: 0, remaining: 1 });
    assert.throws(() => gate.reserve("read"), isRefusal("rate-limited", "all", 1_000));
    assert.throws(() => gate.reserve("paidOnly"), isRefusal("method-not-on-plan"));
  });

  test("a method that the terms do not bound is refused", () => {
    const base = terms(100, 10);
    const odd: Record<string, RpcMethodTerms> = {
      metered: { weight: { kind: "minimum", credits: 1, note: "by result" }, rateLimits: ["all"] },
      unpriced: { weight: { kind: "unknown", note: "not published" }, rateLimits: ["all"] },
      fractional: { weight: { kind: "fixed", credits: 0.1 }, rateLimits: ["all"] },
      unlimited: { weight: { kind: "fixed", credits: 1 }, rateLimits: null },
      elsewhere: { weight: { kind: "fixed", credits: 1 }, rateLimits: ["all", "not-in-plan"] },
    };
    const gate = gateFor({ ...base, methods: { ...base.methods, ...odd } });
    for (const method of [...Object.keys(odd), "unheardOf", "constructor", "__proto__", "", " read"]) {
      assert.throws(() => gate.reserve(method), isRefusal("method-unbounded"), method);
    }
    for (const method of [["read"], null, undefined, 1]) {
      assert.throws(() => gate.reserve(method as unknown as string), isRefusal("method-unbounded"));
    }
    assert.equal(gate.usage().credits.reserved, 0);
  });
});

describe("RPC budget gate: guarded transport", () => {
  test("the request, the reply and the rejection pass through untouched", async () => {
    const gate = gateFor(terms(5, 5));
    const seen: unknown[] = [];
    const reply = { ok: true };
    const send = gate.guard(async (url: string, init: Init & { redirect: "error" }) => {
      seen.push(url, init);
      return reply;
    }, { endpoints: [PRIMARY] });
    const init = { body: rpc("read"), redirect: "error" as const };
    assert.equal(await send(PRIMARY, init), reply);
    assert.equal(seen[0], PRIMARY);
    assert.equal(seen[1], init);
  });

  test("a batch counts each call and is sent whole or not at all", async () => {
    const gate = gateFor(terms(100, 3, 1));
    let sent = 0;
    const send = gate.guard(async (_url: string, _init: Init) => { sent += 1; }, { endpoints: [PRIMARY] });
    const batch = (...methods: string[]) => ({ body: "[" + methods.map(rpc).join(",") + "]" });
    await assert.rejects(send(PRIMARY, batch("read", "read", "read", "read")), isRefusal("rate-limited", "all"));
    await assert.rejects(send(PRIMARY, batch("scan", "scan")), isRefusal("rate-limited", "scan"));
    await assert.rejects(send(PRIMARY, batch("read", "unheardOf")), isRefusal("method-unbounded"));
    assert.equal(gate.usage().attempts, 0);
    await send(PRIMARY, batch("read", "scan"));
    assert.equal(sent, 1);
    assert.equal(gate.usage().attempts, 2);
    assert.equal(gate.usage().credits.used, 4);
    assert.deepEqual(gate.usage().requestsPerSecond.map((rate) => rate.used), [2, 1]);
  });

  test("a body that cannot be priced is not sent", async () => {
    const gate = gateFor(terms(100, 10));
    const send = gate.guard(async (_url: string, _init: Init): Promise<void> => { assert.fail("must not be sent"); },
      { endpoints: [PRIMARY] });
    const bodies: unknown[] = ["", "{", "null", "7", "[]", "{}", '{"method":1}', '[{"method":"read"},null]', '[["read"]]', undefined, new Uint8Array(3)];
    for (const body of bodies) {
      await assert.rejects(send(PRIMARY, { body: body as string }), isRefusal("request-unreadable"));
    }
    assert.equal(gate.usage().attempts, 0);
  });

  test("a full second makes requests wait when waiting is allowed", async () => {
    const time = manualTime();
    const gate = gateFor(terms(100, 2), { now: time.now });
    const sentAt: number[] = [];
    const send = gate.guard(async (_url: string, _init: Init) => { sentAt.push(time.now()); },
      { endpoints: [PRIMARY], maxWaitMs: 2_000, timers: time.timers });
    const outcomes = Promise.allSettled(Array.from({ length: 8 }, () => send(PRIMARY, { body: rpc("read") })));
    await time.flush();
    assert.deepEqual(sentAt, [5_000, 5_000]);
    await time.advance(3_000);
    assert.deepEqual(sentAt, [5_000, 5_000, 6_000, 6_000, 7_000, 7_000], "two each second, and none after the longest wait");
    const settled = await outcomes;
    const late = settled.filter((outcome) => outcome.status === "rejected");
    assert.equal(late.length, 2);
    late.forEach((outcome) => isRefusal("rate-limited", "all", 1_000)(outcome.reason));
    assert.equal(time.waiting(), 0);
  });

  test("a wait that would be too long, or cannot help, is refused at once", async () => {
    const time = manualTime();
    const gate = gateFor(terms(2, 1), { now: time.now });
    const send = gate.guard(async (_url: string, _init: Init) => {},
      { endpoints: [PRIMARY], maxWaitMs: 999, timers: time.timers });
    await send(PRIMARY, { body: rpc("read") });
    await assert.rejects(send(PRIMARY, { body: rpc("read") }), isRefusal("rate-limited", "all", 1_000));
    time.set(6_000);
    await send(PRIMARY, { body: rpc("read") });
    await assert.rejects(send(PRIMARY, { body: rpc("read") }), isRefusal("credits-exhausted", "monthly-credits"));
    assert.equal(time.waiting(), 0);
  });

  test("a stopped clock cannot keep a request waiting for ever", async () => {
    let waits = 0;
    const gate = gateFor(terms(100, 1));
    const send = gate.guard(async (_url: string, _init: Init) => {}, {
      endpoints: [PRIMARY],
      maxWaitMs: 5_000,
      timers: { set: (run) => { waits += 1; run(); }, clear() {} },
    });
    await send(PRIMARY, { body: rpc("read") });
    await assert.rejects(send(PRIMARY, { body: rpc("read") }), isRefusal("rate-limited", "all", 1_000));
    assert.equal(waits, 5);
  });

  test("a cancelled read is neither sent nor counted", async () => {
    const time = manualTime();
    const gate = gateFor(terms(100, 1), { now: time.now });
    let sent = 0;
    const send = gate.guard(async (_url: string, _init: Init) => { sent += 1; },
      { endpoints: [PRIMARY], maxWaitMs: 1_000, timers: time.timers });
    const cancelled = new Error("reader closed");
    await assert.rejects(send(PRIMARY, { body: rpc("read"), signal: AbortSignal.abort(cancelled) }), cancelled);
    await send(PRIMARY, { body: rpc("read") });
    const controller = new AbortController();
    const waiting = assert.rejects(send(PRIMARY, { body: rpc("read"), signal: controller.signal }), cancelled);
    await time.flush();
    assert.equal(time.waiting(), 1);
    controller.abort(cancelled);
    await waiting;
    assert.equal(time.waiting(), 0, "the timer is gone too");
    await time.advance(2_000);
    assert.equal(sent, 1);
    assert.equal(gate.usage().attempts, 1);
  });

  test("a body changed during the wait is priced again", async () => {
    const time = manualTime();
    const gate = gateFor(terms(100, 1), { now: time.now });
    const sent: string[] = [];
    const send = gate.guard(async (_url: string, init: Init) => { sent.push(init.body); },
      { endpoints: [PRIMARY], maxWaitMs: 1_000, timers: time.timers });
    await send(PRIMARY, { body: rpc("read") });
    const reused: Init = { body: rpc("read") };
    const later = send(PRIMARY, reused);
    await time.flush();
    reused.body = rpc("scan");
    await time.advance(1_000);
    await later;
    assert.deepEqual(sent, [rpc("read"), rpc("scan")]);
    assert.equal(gate.usage().credits.used, 4);
  });
});

describe("RPC budget gate: configuration", () => {
  const build = (options: object) => () =>
    createRpcBudgetGate({ terms: terms(100, 10), plan: "Tiny", creditsUsed: 0, ...options } as RpcBudgetGateOptions);

  test("a budget that is not a number builds no gate", () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1, 0.5, "5", null, 2 ** 53]) {
      assert.throws(build({ creditsUsed: bad }), /creditsUsed must be a non-negative safe integer/);
      assert.throws(build({ creditLimit: bad }), /creditLimit must be a non-negative safe integer/);
    }
    assert.throws(build({ creditsUsed: undefined }), /creditsUsed must be/, "a forgotten value is not zero");
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1, "5", null, undefined]) {
      assert.throws(build({ requestsPerSecond: { all: bad } }), /requestsPerSecond all must be a finite non-negative number/);
    }
    for (const bad of [Number.NaN, -1, "49", null]) assert.throws(build({ maxUsdPerMonth: bad }), /maxUsdPerMonth must be/);
  });

  test("terms that cannot be enforced build no gate", () => {
    assert.throws(build({ plan: "Huge" }), /unknown Example plan: Huge/);
    assert.throws(build({ terms: null }), /must be a plain object/);
    assert.throws(build({ terms: terms(Number.NaN, 1) }), /monthly credits must be finite/);
    assert.throws(build({ terms: terms(10.5, 1) }), /creditLimit must be a non-negative safe integer/);
    const unpriced = terms(10, 1);
    Object.assign(unpriced.plans.Tiny!, { usdPerMonth: undefined });
    assert.throws(build({ terms: unpriced }), /Example plan Tiny price must be a number/);
    assert.throws(() => readRpcPlan(unpriced, "Tiny"), /price must be a number/);
  });

  test("a misspelt or malformed option is an error, not a default", () => {
    assert.throws(build({ creditlimit: 5 }), /no option "creditlimit"/);
    assert.throws(build({ requestsPerSecond: [5] }), /requestsPerSecond must be an object/);
    assert.throws(build({ now: 5 }), /now must be a function/);
    assert.throws(() => createRpcBudgetGate(null as unknown as RpcBudgetGateOptions), /must be an object/);
  });

  test("a guard without named endpoints or a transport is refused", () => {
    const gate = build({})();
    const send = async (_url: string, _init: Init) => {};
    const guard = (transport: unknown, options: unknown) => () => gate.guard(transport as typeof send, options as { endpoints: string[] });
    assert.throws(guard(null, { endpoints: [PRIMARY] }), /send must be a function/);
    assert.throws(guard(send, undefined), /guard options must be an object/);
    for (const endpoints of [undefined, [], PRIMARY]) assert.throws(guard(send, { endpoints }), /nonempty array/);
    for (const bad of ["api-key=synthetic-one", 7, undefined]) {
      assert.throws(guard(send, { endpoints: [PRIMARY, bad] }), (error: unknown) =>
        error instanceof TypeError && error.message === "endpoint 1 must be a URL");
    }
    for (const maxWaitMs of [-1, Number.NaN, null]) {
      assert.throws(guard(send, { endpoints: [PRIMARY], maxWaitMs }), /maxWaitMs must be/);
    }
    assert.throws(guard(send, { endpoints: [PRIMARY], timers: {} }), /timers must have set and clear/);
  });
});
