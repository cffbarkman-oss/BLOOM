import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createEndpointBreaker, type EndpointBreakerOptions, type EndpointVerdict } from "../src/endpoint-breaker.js";
import {
  createFailoverReader,
  RpcError,
  type FailoverReader,
  type FailoverReaderOptions,
  type FailoverReadOptions,
  type FailoverTimers,
  type FetchLike,
} from "../src/index.js";

// Synthetic and offline: reserved .test hosts, replies made up here, time driven by hand.
// Each URL carries a fake path token that must never reach an outcome or an error.
const URLS = {
  A: "https://rpc-a.test/SYNTH-PATH-TOKEN-A",
  B: "https://rpc-b.test/SYNTH-PATH-TOKEN-B",
  C: "https://rpc-c.test/SYNTH-PATH-TOKEN-C",
} as const;
type Name = keyof typeof URLS;
const PARAMS = ["Acct1", { commitment: "confirmed", encoding: "base64" }];
const TIMEOUT = 50;
const COOLDOWN = 1_000;

/** `hang` never replies and ignores abort, so only the reader can end it. Others take `delay` ms (default 1). */
type Reply = "hang" | { delay?: number } & (
  | { slot: number; lamports?: number }
  | { http: number }
  | { rpcError: number }
  | { raw: string }
  | { throws: true }
);

/** Fake endpoints on a hand-driven clock. A test changes `replies` to break or heal an endpoint. */
function world(replies: Record<Name, Reply>) {
  let now = 0;
  let nextId = 1;
  let sent = "";
  const aborted: Name[] = [];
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
  const fetchImpl: FetchLike = (url, init) => {
    const name = (Object.keys(URLS) as Name[]).find((key) => URLS[key] === url);
    assert.ok(name !== undefined, "unexpected endpoint");
    sent += name;
    init.signal?.addEventListener("abort", () => { aborted.push(name); }, { once: true });
    const reply = replies[name];
    if (reply === "hang") return new Promise(() => undefined);
    const { id } = JSON.parse(init.body) as { id: number };
    return new Promise((resolve, reject) => {
      const timer = timers.set(() => {
        if ("throws" in reply) {
          reject(new Error("socket closed for " + url));
        } else if ("http" in reply) {
          resolve({ ok: false, status: reply.http, text: async () => "upstream" });
        } else {
          const body = "rpcError" in reply
            ? { error: { code: reply.rpcError, message: "synthetic" } }
            : "slot" in reply ? { result: { context: { slot: reply.slot }, value: { lamports: reply.lamports ?? 1 } } } : null;
          const text = "raw" in reply ? reply.raw : JSON.stringify({ jsonrpc: "2.0", id, ...body });
          resolve({ ok: true, status: 200, text: async () => text });
        }
      }, reply.delay ?? 1);
      init.signal?.addEventListener("abort", () => {
        timers.clear(timer);
        reject(new Error("aborted"));
      }, { once: true });
    });
  };
  return {
    replies,
    timers,
    fetchImpl,
    aborted,
    now: () => now,
    pending: () => due.length,
    /** Endpoints asked since the last call, in order, such as "AB". */
    takeSent() {
      const names = sent;
      sent = "";
      return names;
    },
    /** Let `ms` pass while no request is running. */
    idle(ms: number) {
      assert.equal(due.length, 0, "idle with a request running");
      now += ms;
    },
    /** Fire timers in time order until the promise settles; time stops at that moment. */
    async finish<T>(promise: Promise<T>): Promise<{ value: T; tookMs: number }> {
      const from = now;
      let settled = false;
      const mark = () => { settled = true; };
      promise.then(mark, mark);
      await flush();
      while (!settled) {
        due.sort((left, right) => left.at - right.at || left.id - right.id);
        const first = due.shift();
        assert.ok(first !== undefined, "the read is stuck");
        now = first.at;
        first.callback();
        await flush();
      }
      return { value: await promise, tookMs: now - from };
    },
  };
}
type World = ReturnType<typeof world>;

function readerFor(net: World, names: readonly Name[], options: Partial<FailoverReaderOptions> = {}): FailoverReader {
  return createFailoverReader({
    endpoints: names.map((name) => URLS[name]),
    fetchImpl: net.fetchImpl,
    timers: net.timers,
    timeoutMs: TIMEOUT,
    ...options,
  });
}

const breakerOf = (net: World, failureThreshold = 1): EndpointBreakerOptions =>
  ({ now: net.now, failureThreshold, cooldownMs: COOLDOWN });

/** One whole read: its outcome, how long it took and which endpoints it asked. */
async function readOnce(net: World, reader: FailoverReader, options?: FailoverReadOptions) {
  const { value: outcome, tookMs } = await net.finish(reader.read("getAccountInfo", PARAMS, options));
  return { outcome, tookMs, sent: net.takeSent() };
}

/** A reader over A, B and C whose first endpoint has just been opened by one failure. */
async function withOpenA(replies: Partial<Record<Name, Reply>> = {}, options: Partial<FailoverReaderOptions> = {}) {
  const net = world({ A: { http: 503 }, B: { slot: 5 }, C: { slot: 5 }, ...replies });
  const reader = readerFor(net, ["A", "B", "C"], { breaker: breakerOf(net), ...options });
  assert.equal((await readOnce(net, reader)).sent, "AB");
  return { net, reader };
}

describe("failover reader with an endpoint breaker", () => {
  test("a dead first endpoint stops costing every read its timeout", async () => {
    const net = world({ A: "hang", B: { slot: 5 }, C: { slot: 5 } });
    // Default threshold (3) and cooldown (30 s), with the default 5 s timeout.
    const reader = readerFor(net, ["A", "B", "C"], { timeoutMs: undefined, breaker: { now: net.now } });
    for (let read = 1; read <= 3; read += 1) {
      const slow = await readOnce(net, reader);
      assert.deepEqual([slow.sent, slow.tookMs], ["AB", 5_001]);
    }
    const fast = await readOnce(net, reader);
    assert.deepEqual([fast.sent, fast.tookMs], ["B", 1]);
    assert.equal(fast.outcome.status, "observed");
    assert.deepEqual(fast.outcome.failures, []);
    assert.deepEqual(fast.outcome.observations, [{ endpoint: 1, host: "rpc-b.test", slot: 5 }]);

    // The cooldown began 2 ms ago: 1 ms to end the slow read and 1 ms for the fast one.
    net.idle(30_000 - 3);
    assert.equal((await readOnce(net, reader)).sent, "B");
    assert.equal((await readOnce(net, reader)).sent, "AB");
  });

  test("without the option a dead first endpoint is still tried first", async () => {
    const net = world({ A: "hang", B: { slot: 5 }, C: { slot: 5 } });
    const reader = readerFor(net, ["A", "B", "C"]);
    for (let read = 1; read <= 5; read += 1) {
      const { sent, tookMs } = await readOnce(net, reader);
      assert.deepEqual([sent, tookMs], ["AB", TIMEOUT + 1]);
    }
  });

  test("a healthy breaker changes nothing about a read", async () => {
    const scenarios: Array<{ name: string; replies: Record<Name, Reply>; options?: Partial<FailoverReaderOptions>; read?: FailoverReadOptions; sent: string }> = [
      { name: "order", replies: { A: { throws: true }, B: { http: 503 }, C: { slot: 7 } }, sent: "ABC" },
      { name: "all down", replies: { A: "hang", B: { rpcError: -32005 }, C: { raw: "<html>" } }, sent: "ABC" },
      { name: "single hedge", replies: { A: "hang", B: { slot: 7, delay: 9 }, C: { slot: 7 } }, options: { hedgeDelayMs: 20 }, sent: "AB" },
      { name: "inconsistent", replies: { A: { slot: 7 }, B: { slot: 7, lamports: 2 }, C: { slot: 7 } }, read: { crossCheck: true }, sent: "AB" },
      { name: "agreement", replies: { A: { slot: 7 }, B: { http: 500 }, C: { slot: 8 } }, read: { crossCheck: true }, sent: "ABC" },
    ];
    for (const { name, replies, options, read, sent } of scenarios) {
      const plainNet = world({ ...replies });
      const plain = await readOnce(plainNet, readerFor(plainNet, ["A", "B", "C"], options), read);
      const net = world({ ...replies });
      const guarded = await readOnce(net, readerFor(net, ["A", "B", "C"], { ...options, breaker: breakerOf(net) }), read);
      assert.equal(plain.sent, sent, name);
      assert.deepEqual(guarded, plain, name);
      assert.equal(net.pending(), 0, name);
    }
  });

  test("the slot floor still refuses an old answer from the endpoint that took over", async () => {
    const { net, reader } = await withOpenA();
    net.replies.B = { slot: 4 };
    net.replies.C = { slot: 6 };
    const { outcome, sent } = await readOnce(net, reader);
    assert.equal(sent, "BC");
    assert.deepEqual(outcome.failures, [{ endpoint: 1, host: "rpc-b.test", kind: "stale slot", code: 0, status: null, slot: 4 }]);
    assert.equal(reader.lastSlot("confirmed"), 6);
  });

  test("an open endpoint is tried last and results keep configured positions", async () => {
    const { net, reader } = await withOpenA();
    net.replies.B = { throws: true };
    net.replies.C = { http: 500 };
    const { outcome, sent } = await readOnce(net, reader);
    assert.equal(sent, "BCA");
    assert.equal(outcome.status, "unavailable");
    assert.deepEqual(outcome.failures.map(({ endpoint, host, kind }) => [endpoint, host, kind]), [
      [1, "rpc-b.test", "transport failure"],
      [2, "rpc-c.test", "HTTP failure"],
      [0, "rpc-a.test", "HTTP failure"],
    ]);
  });

  test("when every endpoint is open all are tried in configured order", async () => {
    const net = world({ A: { http: 503 }, B: "hang", C: { throws: true } });
    const reader = readerFor(net, ["A", "B", "C"], { breaker: breakerOf(net) });
    for (let read = 1; read <= 3; read += 1) {
      const { outcome, sent } = await readOnce(net, reader);
      assert.equal(sent, "ABC");
      assert.equal(outcome.status, "unavailable");
      assert.deepEqual(outcome.failures.map((failure) => failure.endpoint), [0, 1, 2]);
    }
    // The last one recovers. Its answer closes it, so the next read goes straight there.
    net.replies.C = { slot: 9 };
    const recovered = await readOnce(net, reader);
    assert.equal(recovered.sent, "ABC");
    assert.equal(recovered.outcome.status, "observed");
    assert.deepEqual(recovered.outcome.observations, [{ endpoint: 2, host: "rpc-c.test", slot: 9 }]);
    assert.equal((await readOnce(net, reader)).sent, "C");
  });

  test("runs one trial at a time and closes on its answer", async () => {
    const { net, reader } = await withOpenA();
    net.replies.A = { slot: 5, delay: 10 };
    net.idle(COOLDOWN);
    const together = [1, 2, 3].map(() => reader.read("getAccountInfo", PARAMS));
    // The first read holds the trial. The other two start at B while it runs.
    assert.equal(net.takeSent(), "ABB");
    const trial = await net.finish(together[0]!);
    assert.deepEqual(trial.value.observations, [{ endpoint: 0, host: "rpc-a.test", slot: 5 }]);
    await net.finish(Promise.all(together));
    const after = [1, 2].map(() => reader.read("getAccountInfo", PARAMS));
    assert.equal(net.takeSent(), "AA");
    await net.finish(Promise.all(after));
  });

  test("a failed trial opens the endpoint for another cooldown", async () => {
    const { net, reader } = await withOpenA();
    net.idle(COOLDOWN);
    assert.equal((await readOnce(net, reader)).sent, "AB");
    // The trial failed 1 ms before that read ended, so its cooldown is 1 ms old.
    net.idle(COOLDOWN - 2);
    assert.equal((await readOnce(net, reader)).sent, "B");
    assert.equal((await readOnce(net, reader)).sent, "AB");
  });

  test("counts only failures of the endpoint itself", async () => {
    const cases: Array<{ reply: Reply; opens: boolean }> = [
      { reply: "hang", opens: true },
      { reply: { throws: true }, opens: true },
      { reply: { http: 401 }, opens: true },
      { reply: { http: 429 }, opens: true },
      { reply: { http: 503 }, opens: true },
      { reply: { rpcError: -32005 }, opens: true },
      { reply: { rpcError: -32602 }, opens: false },
      { reply: { rpcError: -32600 }, opens: false },
      { reply: { rpcError: -32603 }, opens: false },
      { reply: { http: 400 }, opens: false },
      { reply: { http: 413 }, opens: false },
      { reply: { http: 422 }, opens: false },
      { reply: { raw: "<html>" }, opens: false },
      { reply: { raw: "{}" }, opens: false },
      { reply: { slot: 4 }, opens: false },
    ];
    for (const { reply, opens } of cases) {
      const net = world({ A: { slot: 5 }, B: { slot: 5 }, C: { slot: 5 } });
      const reader = readerFor(net, ["A", "B"], { breaker: breakerOf(net, 2) });
      assert.equal((await readOnce(net, reader)).sent, "A");
      net.replies.A = reply;
      const sent: string[] = [];
      for (let read = 1; read <= 4; read += 1) sent.push((await readOnce(net, reader)).sent);
      assert.deepEqual(sent, opens ? ["AB", "AB", "B", "B"] : ["AB", "AB", "AB", "AB"], JSON.stringify(reply));
    }
  });

  test("a caller error in a trial leaves the endpoint half-open", async () => {
    const { net, reader } = await withOpenA();
    net.idle(COOLDOWN);
    net.replies.A = { rpcError: -32602 };
    assert.equal((await readOnce(net, reader)).sent, "AB");
    // The next read gets the trial at once. One failure is enough, so it was still half-open.
    net.replies.A = { http: 503 };
    assert.equal((await readOnce(net, reader)).sent, "AB");
    assert.equal((await readOnce(net, reader)).sent, "B");
  });

  test("parameters that cannot be encoded never count against an endpoint", async () => {
    const cyclic: Record<string, unknown> = { commitment: "confirmed" };
    cyclic.self = cyclic;
    const cases: Array<[string, unknown]> = [
      ["BigInt", { commitment: "confirmed", minContextSlot: 5n }],
      ["cyclic", cyclic],
      ["throwing toJSON", { commitment: "confirmed", toJSON() { throw new Error("private"); } }],
    ];
    for (const [name, config] of cases) {
      const { net, reader } = await withOpenA();
      const refused = async () => {
        const { value: outcome } = await net.finish(reader.read("getAccountInfo", ["Acct1", config]));
        assert.equal(net.takeSent(), "", name);
        assert.equal(outcome.status, "unavailable", name);
        assert.deepEqual(outcome.failures.map(({ kind }) => kind), Array(3).fill("transport failure"), name);
      };
      // A is open and still dead. The mistakes must not open B or C as well.
      for (let read = 1; read <= 3; read += 1) await refused();
      assert.equal((await readOnce(net, reader, { crossCheck: true })).sent, "BC", name);
      // A has recovered and its trial is due. A mistake must not use the trial up.
      net.replies.A = { slot: 5 };
      net.idle(COOLDOWN);
      await refused();
      assert.equal((await readOnce(net, reader)).sent, "A", name);
    }
  });

  test("a cross-check always has two endpoints and prefers the healthy ones", async () => {
    const { net, reader } = await withOpenA();
    const healthy = await readOnce(net, reader, { crossCheck: true });
    assert.equal(healthy.sent, "BC");
    assert.equal(healthy.outcome.status, "observed");

    const pair = world({ A: { http: 503 }, B: { slot: 5 }, C: { slot: 5 } });
    const two = readerFor(pair, ["A", "B"], { breaker: breakerOf(pair) });
    assert.equal((await readOnce(pair, two)).sent, "AB");
    pair.replies.A = { slot: 6 };
    const both = await readOnce(pair, two, { crossCheck: true });
    assert.equal(both.sent, "BA");
    assert.equal(both.outcome.status === "observed" && both.outcome.slot, 6);
    assert.deepEqual(both.outcome.observations.map((seen) => seen.endpoint), [1, 0]);
  });

  test("the hedge skips an open endpoint and is sent once", async () => {
    const net = world({ A: { slot: 5, delay: 40 }, B: { http: 503 }, C: { slot: 5, delay: 40 } });
    const reader = readerFor(net, ["A", "B", "C"], { hedgeDelayMs: 20, breaker: breakerOf(net) });
    // The first read opens B through its hedge, which then moves on to C.
    assert.equal((await readOnce(net, reader)).sent, "ABC");
    const { outcome, sent, tookMs } = await readOnce(net, reader);
    assert.deepEqual([sent, tookMs, outcome.hedged], ["AC", 40, true]);
    assert.equal(net.aborted.at(-1), "C");
    assert.equal(net.pending(), 0);
  });

  test("a trial that loses to the hedge waits for another cooldown", async () => {
    const { net, reader } = await withOpenA({}, { hedgeDelayMs: 20 });
    net.replies.A = "hang";
    net.idle(COOLDOWN);
    const lost = await readOnce(net, reader);
    assert.deepEqual([lost.sent, lost.outcome.hedged, lost.outcome.failures], ["AB", true, []]);
    assert.equal((await readOnce(net, reader)).sent, "B");
    net.idle(COOLDOWN);
    assert.equal((await readOnce(net, reader)).sent, "AB");
  });

  test("a caller that aborts every trial cannot keep a hung endpoint in front", async () => {
    const { net, reader } = await withOpenA();
    net.replies.A = "hang";
    for (let round = 1; round <= 2; round += 1) {
      net.idle(COOLDOWN);
      const controller = new AbortController();
      const trial = reader.read("getAccountInfo", PARAMS, { signal: controller.signal });
      assert.equal(net.takeSent(), "A");
      controller.abort(new Error("private reason"));
      await assert.rejects(trial, (error: unknown) => error instanceof RpcError && !String(error).includes("private"));
      assert.equal(net.pending(), 0);
      assert.equal((await readOnce(net, reader)).sent, "B");
    }
  });

  test("aborted reads never open a closed endpoint", async () => {
    const net = world({ A: "hang", B: { slot: 5 }, C: { slot: 5 } });
    const reader = readerFor(net, ["A", "B"], { breaker: breakerOf(net) });
    for (let read = 1; read <= 5; read += 1) {
      const controller = new AbortController();
      const cut = reader.read("getAccountInfo", PARAMS, { signal: controller.signal });
      controller.abort();
      await assert.rejects(cut, RpcError);
    }
    assert.equal(net.takeSent(), "AAAAA");
  });

  test("outcomes never carry an endpoint URL", async () => {
    const net = world({ A: { http: 503 }, B: { throws: true }, C: "hang" });
    const reader = readerFor(net, ["A", "B", "C"], { breaker: breakerOf(net) });
    for (let read = 1; read <= 2; read += 1) {
      const { outcome } = await readOnce(net, reader);
      assert.equal(outcome.failures.length, 3);
      assert.ok(!JSON.stringify(outcome).includes("SYNTH-PATH-TOKEN"));
    }
  });

  test("refuses a bad breaker option before any request", () => {
    const net = world({ A: { slot: 5 }, B: { slot: 5 }, C: { slot: 5 } });
    const now = () => 0;
    const bad: Array<[unknown, typeof TypeError | typeof RangeError, RegExp]> = [
      [null, TypeError, /^breaker must be an object$/],
      [true, TypeError, /^breaker must be an object$/],
      [{}, TypeError, /^breaker\.now must be a function$/],
      [{ now: 5 }, TypeError, /^breaker\.now must be a function$/],
      [{ now: () => Number.NaN }, TypeError, /^breaker\.now must return a finite number$/],
      [{ now: () => 5n }, TypeError, /^breaker\.now must return a finite number$/],
      [{ now: () => { throw new Error(URLS.A); } }, TypeError, /^breaker\.now must return a finite number$/],
      ...[0, -1, 1.5, Number.NaN, Infinity, "3", null].flatMap((value): Array<[unknown, typeof RangeError, RegExp]> => [
        [{ now, failureThreshold: value }, RangeError, /^breaker\.failureThreshold must be a positive integer$/],
        [{ now, cooldownMs: value }, RangeError, /^breaker\.cooldownMs must be a positive integer$/],
      ]),
    ];
    for (const [breaker, type, message] of bad) {
      assert.throws(() => readerFor(net, ["A", "B"], { breaker: breaker as EndpointBreakerOptions }), (error: unknown) =>
        error instanceof type && message.test(error.message));
    }
    assert.equal(net.takeSent(), "");
  });
});

/** A breaker over three endpoints on a settable clock. */
function breakerAt(start = 0, failureThreshold = 1) {
  const clock = { at: start as unknown };
  const breaker = createEndpointBreaker(3, { now: () => clock.at as number, failureThreshold, cooldownMs: COOLDOWN });
  const all = [0, 1, 2];
  return {
    clock,
    claim: (untried: readonly number[] = all) => breaker.claim(untried),
    /** Claim and report in one step. Returns the endpoint a new read would have tried first. */
    attempt(verdict: EndpointVerdict, untried: readonly number[] = all) {
      const claim = breaker.claim(untried);
      claim.report(verdict);
      return claim.endpoint;
    },
  };
}

describe("endpoint breaker", () => {
  test("only failures in a row open an endpoint", () => {
    const { attempt } = breakerAt(0, 3);
    const verdicts: EndpointVerdict[] = ["failed", "failed", "answered", "failed", "inconclusive", "failed", "abandoned"];
    for (const verdict of verdicts) assert.equal(attempt(verdict), 0);
    // An answer reset the count. The other two verdicts left it alone, so this is the third failure.
    assert.equal(attempt("failed"), 0);
    assert.equal(attempt("answered"), 1);
  });

  test("an answer while closed keeps later failures of running attempts", () => {
    const { claim, attempt } = breakerAt(0, 2);
    const running = [claim(), claim()];
    assert.equal(attempt("answered"), 0);
    for (const slow of running) slow.report("failed");
    assert.equal(attempt("answered"), 1);
  });

  test("the cooldown ends exactly when it says", () => {
    const { clock, attempt } = breakerAt(500);
    assert.equal(attempt("failed"), 0);
    clock.at = 500 + COOLDOWN - 0.001;
    assert.equal(attempt("answered"), 1);
    clock.at = 500 + COOLDOWN;
    assert.equal(attempt("answered"), 0);
  });

  test("late results from before a change are ignored", () => {
    const { clock, claim, attempt } = breakerAt();
    const [first, lateFailure, lateAnswer] = [claim(), claim(), claim()];
    first.report("failed");
    clock.at = 900;
    lateFailure.report("failed");
    lateAnswer.report("answered");
    // Still open. The late failure did not restart the cooldown.
    assert.equal(attempt("answered"), 1);
    clock.at = COOLDOWN;
    const trial = claim();
    const lastResort = claim([0]);
    trial.report("answered");
    lastResort.report("failed");
    assert.equal(attempt("answered"), 0);
  });

  test("a last resort restarts the cooldown on failure and closes on an answer", () => {
    const { clock, attempt } = breakerAt();
    assert.equal(attempt("failed"), 0);
    clock.at = 600;
    assert.equal(attempt("failed", [0]), 0);
    clock.at = COOLDOWN;
    assert.equal(attempt("answered"), 1);
    assert.equal(attempt("abandoned", [0]), 0);
    clock.at = 600 + COOLDOWN;
    assert.equal(attempt("failed"), 0);
    assert.equal(attempt("answered", [0]), 0);
    assert.equal(attempt("answered"), 0);
  });

  test("a last resort beside a running trial leaves it running", () => {
    const { clock, claim, attempt } = breakerAt();
    attempt("failed");
    clock.at = COOLDOWN;
    const trial = claim();
    assert.equal(trial.endpoint, 0);
    assert.equal(attempt("inconclusive", [0]), 0);
    assert.equal(attempt("answered"), 1);
    trial.report("inconclusive");
    assert.equal(attempt("answered"), 0);
  });

  test("only the first report of a claim counts", () => {
    const { claim, attempt } = breakerAt(0, 2);
    const once = claim();
    once.report("failed");
    once.report("failed");
    assert.equal(attempt("failed"), 0);
    assert.equal(attempt("answered"), 1);
  });

  test("a clock that breaks later neither throws nor strands an endpoint", () => {
    for (const broken of [Number.NaN, "late", undefined, 5n, -1e12]) {
      const { clock, attempt } = breakerAt(1_000);
      assert.equal(attempt("failed"), 0);
      clock.at = broken;
      assert.equal(attempt("answered"), 0, String(broken));
    }
    let fails = false;
    const throwing = createEndpointBreaker(2, { now: () => { if (fails) throw new Error("clock"); return 0; }, failureThreshold: 1 });
    throwing.claim([0, 1]).report("failed");
    assert.equal(throwing.claim([0, 1]).endpoint, 1);
    fails = true;
    assert.equal(throwing.claim([0, 1]).endpoint, 0);
  });

  test("calls now with the options object as this", () => {
    const options = { at: 7, failureThreshold: 1, now(this: { at: number }) { return this.at; } };
    const breaker = createEndpointBreaker(2, options);
    breaker.claim([0, 1]).report("failed");
    assert.equal(breaker.claim([0, 1]).endpoint, 1);
  });

  test("refuses a claim without a known endpoint", () => {
    const { claim } = breakerAt();
    for (const untried of [[], [3], [-1]]) assert.throws(() => claim(untried), RangeError);
  });

  test("overlapping reads each reach every endpoint once and leak no trial", () => {
    let seed = 20_261_223;
    const pick = (below: number) => {
      seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
      return (seed >>> 8) % below;
    };
    const verdicts: EndpointVerdict[] = ["answered", "failed", "inconclusive", "abandoned"];
    const { clock, claim } = breakerAt(0, 2);
    let at = 0;
    let finished = 0;
    let moved = 0;
    let open: Array<{ untried: number[]; tried: number[]; running: ReturnType<typeof claim> | null }> = [];
    for (let step = 0; step < 20_000; step += 1) {
      at += pick(COOLDOWN / 4);
      clock.at = at;
      if (open.length < 4) open.push({ untried: [0, 1, 2], tried: [], running: null });
      const read = open[pick(open.length)]!;
      read.running?.report(verdicts[pick(verdicts.length)]!);
      read.running = null;
      if (read.untried.length === 0) {
        assert.deepEqual([...read.tried].sort(), [0, 1, 2]);
        if (read.tried.join() !== "0,1,2") moved += 1;
        finished += 1;
        open = open.filter((entry) => entry !== read);
        continue;
      }
      read.running = claim(read.untried);
      read.tried.push(read.running.endpoint);
      read.untried = read.untried.filter((endpoint) => endpoint !== read.running!.endpoint);
    }
    assert.ok(finished > 4_000 && moved > 1_000, finished + " reads, " + moved + " reordered");
    for (const { running } of open) running?.report("abandoned");
    // Nothing is running and every cooldown is over, so each endpoint is preferred again.
    clock.at = at + COOLDOWN;
    assert.deepEqual([claim().endpoint, claim([1, 2]).endpoint, claim([2, 0]).endpoint], [0, 1, 2]);
  });
});
