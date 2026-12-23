import assert from "node:assert/strict";
import { test } from "node:test";
import { buildRpcFailoverDiagnostics } from "../src/failover-diagnostics.js";
import {
  createFailoverReader,
  summarizeFailoverObservations,
  type FailoverFailure,
  type FailoverFailureKind,
  type FailoverObservation,
  type FailoverRead,
  type FailoverTimers,
  type FetchLike,
} from "../src/index.js";

// Synthetic and offline: reserved .test hosts, replies made up here, time driven by hand.
// Each endpoint URL carries a fake path token or query value that must never reach a diagnostic.
const A = "https://rpc-a.test/v1/SYNTH-PATH-TOKEN-A/?api-key=synthetic-query-a";
const B = "https://rpc-b.test:8899/?token=synthetic-query-b";
const C = "https://rpc-c.test/SYNTH-PATH-TOKEN-C";
const HOST_A = "rpc-a.test";
const HOST_B = "rpc-b.test:8899";
const HOST_C = "rpc-c.test";
const LEAK_MARKERS = ["SYNTH-PATH-TOKEN", "synthetic-query", "api-key", "token=", "?", "/v1", "8899/", "https://"];

function assertNoLeak(value: unknown) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  for (const marker of LEAK_MARKERS) assert.ok(!text.includes(marker), "leaked " + marker);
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

type Reply =
  | { result: unknown; at: number }
  | { rpcError: { code: number; message: string }; at: number }
  | { http: number; body: string; at: number }
  | { raw: string; at: number }
  | { throws: string; at: number }
  | "hang";

/**
 * Fake endpoints by URL. Reply lists are used in order and the last reply repeats. A reply
 * arrives `at` ms after the request unless aborted first. `hang` never arrives and ignores abort.
 */
function fakeEndpoints(clock: Clock, replies: Record<string, Reply[]>) {
  const calls: string[] = [];
  const fetchImpl: FetchLike = (url, init) => {
    calls.push(url);
    const body = JSON.parse(init.body) as { id: number };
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
      }, reply.at);
      init.signal?.addEventListener("abort", () => {
        if (answered) return;
        clock.timers.clear(timer);
        reject(new Error("aborted"));
      }, { once: true });
    });
  };
  return { fetchImpl, calls };
}

/** Runs the clock until the read settles and returns it with the clock time it took. */
async function timedRead(clock: Clock, pending: Promise<FailoverRead>): Promise<{ read: FailoverRead; elapsedMs: number }> {
  const startedAt = clock.now();
  const settled = { at: -1 };
  const tracked = pending.then((read) => {
    settled.at = clock.now();
    return read;
  });
  await clock.advance(500);
  const read = await tracked;
  assert.ok(settled.at >= startedAt, "the read settled while the clock ran");
  return { read, elapsedMs: settled.at - startedAt };
}

const account = (slot: number, lamports: number) => ({ context: { slot }, value: { lamports, owner: "Owner1", data: ["", "base64"] } });
const CONFIRMED = ["Acct1", { commitment: "confirmed", encoding: "base64" }];

// Hand-made outcomes for the aggregation rules. Each endpoint position has its own bare host.
const hostOf = (endpoint: number) => "rpc-" + endpoint + ".test";
const seen = (endpoint: number): FailoverObservation => ({ endpoint, host: hostOf(endpoint), slot: null });
const failed = (endpoint: number, kind: FailoverFailureKind = "timeout"): FailoverFailure =>
  ({ endpoint, host: hostOf(endpoint), kind, code: 0, status: null });
const repeat = <T>(count: number, make: () => T): T[] => Array.from({ length: count }, make);

function made(parts: {
  status?: FailoverRead["status"];
  observations?: FailoverObservation[];
  failures?: FailoverFailure[];
}): FailoverRead {
  const base = {
    method: "getSlot" as const,
    commitment: "finalized",
    observations: parts.observations ?? [],
    failures: parts.failures ?? [],
    hedged: false,
  };
  const status = parts.status ?? "observed";
  return status === "observed" ? { ...base, status, value: null, slot: null } : { ...base, status };
}

test("primary failure falls back to the secondary and only the primary reads failing", async () => {
  const clock = manualClock();
  const { fetchImpl, calls } = fakeEndpoints(clock, {
    [A]: [{ http: 503, body: "unavailable at " + A, at: 2 }],
    [B]: [{ result: 7_000, at: 3 }],
  });
  const reader = createFailoverReader({ endpoints: [A, B, C], fetchImpl, timers: clock.timers, timeoutMs: 50 });
  const { read, elapsedMs } = await timedRead(clock, reader.read("getSlot", []));
  assert.deepEqual(calls, [A, B]);
  assert.equal(read.status, "observed");
  assert.equal(read.status === "observed" ? read.value : null, 7_000);
  assert.equal(elapsedMs, 5);

  const diagnostics = buildRpcFailoverDiagnostics([read], { endpointCount: 3, elapsedMs: [elapsedMs] });
  assert.deepEqual(diagnostics.endpoints, [
    { endpoint: 0, host: HOST_A, health: "failing", attempts: 1, answers: 0, failures: 1, errorRateBps: 10_000 },
    { endpoint: 1, host: HOST_B, health: "healthy", attempts: 1, answers: 1, failures: 0, errorRateBps: 0 },
    { endpoint: 2, host: null, health: "unobserved", attempts: 0, answers: 0, failures: 0, errorRateBps: null },
  ]);
  assert.deepEqual(diagnostics.ranking, [1, 2, 0]);
  assert.equal(diagnostics.health, "degraded");
  assert.equal(diagnostics.recovered, 1);
  assert.deepEqual(diagnostics.errors, [{ kind: "HTTP failure", count: 1 }]);
  assert.deepEqual(diagnostics.latency, { count: 1, minMs: 5, p50Ms: 5, p95Ms: 5, maxMs: 5 });
  assertNoLeak(diagnostics);
});

test("a third endpoint recovers the read, then the primary comes back on later reads", async () => {
  const clock = manualClock();
  const { fetchImpl, calls } = fakeEndpoints(clock, {
    [A]: ["hang", { result: account(101, 5), at: 4 }, { result: account(102, 5), at: 6 }],
    [B]: [{ rpcError: { code: -32005, message: "node behind, see " + B }, at: 2 }],
    [C]: [{ result: account(100, 5), at: 3 }],
  });
  const reader = createFailoverReader({ endpoints: [A, B, C], fetchImpl, timers: clock.timers, timeoutMs: 50 });
  const timed = [
    await timedRead(clock, reader.read("getAccountInfo", CONFIRMED)),
    await timedRead(clock, reader.read("getAccountInfo", CONFIRMED)),
    await timedRead(clock, reader.read("getAccountInfo", CONFIRMED)),
  ];
  assert.deepEqual(calls, [A, B, C, A, A]);
  assert.deepEqual(timed.map(({ read }) => read.status), ["observed", "observed", "observed"]);
  // Timeout at 50, the RPC error 2 ms later, the third endpoint's answer 3 ms after that.
  assert.deepEqual(timed.map(({ elapsedMs }) => elapsedMs), [55, 4, 6]);

  const reads = timed.map(({ read }) => read);
  const diagnostics = buildRpcFailoverDiagnostics(reads, { endpointCount: 3, elapsedMs: timed.map(({ elapsedMs }) => elapsedMs) });
  assert.deepEqual(diagnostics.endpoints, [
    { endpoint: 0, host: HOST_A, health: "degraded", attempts: 3, answers: 2, failures: 1, errorRateBps: 3_334 },
    { endpoint: 1, host: HOST_B, health: "failing", attempts: 1, answers: 0, failures: 1, errorRateBps: 10_000 },
    { endpoint: 2, host: HOST_C, health: "healthy", attempts: 1, answers: 1, failures: 0, errorRateBps: 0 },
  ]);
  assert.deepEqual(diagnostics.ranking, [2, 0, 1]);
  assert.equal(diagnostics.health, "degraded");
  assert.equal(diagnostics.recovered, 1);
  // Equal counts keep the summary's kind order: timeout before RPC error.
  assert.deepEqual(diagnostics.errors, [{ kind: "timeout", count: 1 }, { kind: "RPC error", count: 1 }]);
  assert.deepEqual(diagnostics.latency, { count: 3, minMs: 4, p50Ms: 6, p95Ms: 55, maxMs: 55 });
  assert.deepEqual(diagnostics.summary.highestSlots, [{ commitment: "confirmed", slot: 102 }]);
  assertNoLeak(diagnostics);
});

test("a stale answer from a lagging endpoint fails over and counts as stale slot", async () => {
  const clock = manualClock();
  const { fetchImpl, calls } = fakeEndpoints(clock, {
    [A]: [{ result: account(200, 1), at: 1 }, { result: account(150, 1), at: 1 }],
    [B]: [{ result: account(201, 1), at: 2 }],
  });
  const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, timers: clock.timers, timeoutMs: 50 });
  const first = await timedRead(clock, reader.read("getAccountInfo", CONFIRMED));
  const second = await timedRead(clock, reader.read("getAccountInfo", CONFIRMED));
  assert.deepEqual(calls, [A, A, B]);
  assert.equal(second.read.status === "observed" ? second.read.slot : null, 201);

  const diagnostics = buildRpcFailoverDiagnostics([first.read, second.read], { endpointCount: 2 });
  assert.deepEqual(diagnostics.endpoints.map(({ health, errorRateBps }) => [health, errorRateBps]), [["degraded", 5_000], ["healthy", 0]]);
  assert.deepEqual(diagnostics.ranking, [1, 0]);
  assert.deepEqual(diagnostics.errors, [{ kind: "stale slot", count: 1 }]);
  assert.equal(diagnostics.recovered, 1);
  assert.equal(diagnostics.health, "degraded");
  // Timings were not supplied, so latency is unknown rather than zero.
  assert.equal(diagnostics.latency, null);
});

test("a total outage reads as outage, with every endpoint failing and no answer latency", async () => {
  const clock = manualClock();
  const { fetchImpl, calls } = fakeEndpoints(clock, {
    [A]: ["hang"],
    [B]: [{ throws: "connect refused by " + B, at: 1 }],
    [C]: [{ raw: "<html>gateway error at " + C + "</html>", at: 1 }],
  });
  const reader = createFailoverReader({ endpoints: [A, B, C], fetchImpl, timers: clock.timers, timeoutMs: 50 });
  const params = ["Addr1", { limit: 10 }];
  const timed = [
    await timedRead(clock, reader.read("getSignaturesForAddress", params)),
    await timedRead(clock, reader.read("getSignaturesForAddress", params)),
  ];
  assert.deepEqual(calls, [A, B, C, A, B, C]);
  for (const { read, elapsedMs } of timed) {
    assert.equal(read.status, "unavailable");
    assert.ok(!("value" in read), "an unavailable read carries no value");
    assert.equal(elapsedMs, 52);
  }

  const diagnostics = buildRpcFailoverDiagnostics(timed.map(({ read }) => read), { endpointCount: 3, elapsedMs: [52, 52] });
  assert.equal(diagnostics.health, "outage");
  assert.deepEqual(diagnostics.endpoints.map(({ host, health, attempts, failures, errorRateBps }) => [host, health, attempts, failures, errorRateBps]), [
    [HOST_A, "failing", 2, 2, 10_000],
    [HOST_B, "failing", 2, 2, 10_000],
    [HOST_C, "failing", 2, 2, 10_000],
  ]);
  assert.deepEqual(diagnostics.ranking, [0, 1, 2]);
  assert.deepEqual(diagnostics.errors, [
    { kind: "timeout", count: 2 },
    { kind: "transport failure", count: 2 },
    { kind: "non-JSON response", count: 2 },
  ]);
  assert.equal(diagnostics.recovered, 0);
  // Time to an unavailable verdict is not an answer time.
  assert.equal(diagnostics.latency, null);
  assertNoLeak(diagnostics);
});

test("a cross-check disagreement is degraded although every endpoint answered", async () => {
  const clock = manualClock();
  const { fetchImpl } = fakeEndpoints(clock, {
    [A]: [{ result: account(300, 1), at: 1 }],
    [B]: [{ result: account(300, 2), at: 1 }],
  });
  const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, timers: clock.timers, timeoutMs: 50 });
  const { read, elapsedMs } = await timedRead(clock, reader.read("getAccountInfo", CONFIRMED, { crossCheck: true }));
  assert.equal(read.status, "inconsistent");

  const diagnostics = buildRpcFailoverDiagnostics([read], { endpointCount: 2, elapsedMs: [elapsedMs] });
  assert.deepEqual(diagnostics.endpoints.map(({ health }) => health), ["healthy", "healthy"]);
  assert.equal(diagnostics.health, "degraded");
  assert.deepEqual(diagnostics.errors, []);
  assert.equal(diagnostics.latency, null);
});

test("no query string or path token from an endpoint URL reaches the diagnostics", async () => {
  const clock = manualClock();
  const { fetchImpl } = fakeEndpoints(clock, {
    [A]: [{ rpcError: { code: -32603, message: "internal error at " + A }, at: 1 }],
    [B]: [{ http: 429, body: "rate limited for " + B, at: 1 }],
    [C]: [{ result: { slot: 9, meta: { err: null, note: "served by " + C } }, at: 1 }],
  });
  const reader = createFailoverReader({ endpoints: [A, B, C], fetchImpl, timers: clock.timers, timeoutMs: 50 });
  const params = ["synthetic-signature", { encoding: "json", maxSupportedTransactionVersion: 0 }];
  const reads = [
    (await timedRead(clock, reader.read("getTransaction", params))).read,
    (await timedRead(clock, reader.read("getTransaction", params))).read,
  ];
  assert.deepEqual(reads.map((read) => read.status), ["observed", "observed"]);

  const diagnostics = buildRpcFailoverDiagnostics(reads, { endpointCount: 3 });
  assert.equal(diagnostics.summary.redactionClean, true);
  assert.deepEqual(diagnostics.endpoints.map(({ host }) => host), [HOST_A, HOST_B, HOST_C]);
  assert.deepEqual(diagnostics.errors, [{ kind: "HTTP failure", count: 2 }, { kind: "RPC error", count: 2 }]);
  // The answer value is not part of the diagnostics, so its echoed URL is not either.
  assertNoLeak(diagnostics);
});

test("a record breaking the redaction contract is not counted and makes the health unverified", () => {
  const leakyHost = "rpc-0.test?api-key=synthetic-query-a";
  const reads = [
    made({ observations: [{ endpoint: 0, host: leakyHost, slot: null }] }),
    made({ observations: [seen(1)] }),
  ];
  const diagnostics = buildRpcFailoverDiagnostics(reads, { endpointCount: 2 });
  // Without the broken record, every read is observed with no failure: that reads healthy.
  assert.equal(diagnostics.health, "unverified");
  assert.deepEqual(diagnostics.endpoints.map(({ health, host }) => [health, host]), [["unobserved", null], ["healthy", hostOf(1)]]);
  assert.deepEqual(diagnostics.summary.flagged, [{ read: 0, record: "observation", at: 0 }]);
  assert.deepEqual(diagnostics.ranking, [1, 0]);
  assertNoLeak(diagnostics);

  const outage = buildRpcFailoverDiagnostics([
    made({ status: "unavailable", failures: [{ ...failed(0), host: leakyHost }, failed(1)] }),
  ], { endpointCount: 2 });
  assert.equal(outage.health, "outage", "a broken record never hides an outage");
  assert.deepEqual(outage.errors, [{ kind: "timeout", count: 1 }]);
  assertNoLeak(outage);
});

test("latency is the nearest rank over timed observed reads and skips every other read", () => {
  const reads: FailoverRead[] = [];
  const elapsedMs: Array<number | null> = [];
  // 21 answer times 1..21 in scrambled order (8 and 21 are coprime).
  for (let at = 0; at < 21; at += 1) {
    reads.push(made({ observations: [seen(0)] }));
    elapsedMs.push(((at * 8) % 21) + 1);
  }
  reads.push(made({ observations: [seen(0)] }), made({ observations: [seen(1)] }));
  elapsedMs.push(null, null);
  reads.push(made({ status: "unavailable", failures: [failed(0)] }), made({ status: "inconsistent", observations: [seen(0), seen(1)] }));
  elapsedMs.push(9_000, 8_000);

  const diagnostics = buildRpcFailoverDiagnostics(reads, { endpointCount: 2, elapsedMs });
  // p50 takes rank ceil(10.5) = 11; p95 takes rank ceil(19.95) = 20 (nearest rank).
  assert.deepEqual(diagnostics.latency, { count: 21, minMs: 1, p50Ms: 11, p95Ms: 20, maxMs: 21 });

  const single = buildRpcFailoverDiagnostics([made({ observations: [seen(0)] })], { endpointCount: 1, elapsedMs: [0] });
  assert.deepEqual(single.latency, { count: 1, minMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0 });
  const untimed = buildRpcFailoverDiagnostics([made({ observations: [seen(0)] })], { endpointCount: 1, elapsedMs: [null] });
  assert.equal(untimed.latency, null);
});

test("error rates round up and reach 0 or 10000 only for an exact rate", () => {
  const observations = [
    ...repeat(2, () => seen(0)), seen(1), seen(2), ...repeat(20_000, () => seen(3)), seen(4), ...repeat(4, () => seen(6)),
  ];
  const failures = [
    failed(0), ...repeat(2, () => failed(1)), failed(2), failed(3), ...repeat(20_000, () => failed(4)), ...repeat(3, () => failed(5)),
  ];
  const diagnostics = buildRpcFailoverDiagnostics([made({ status: "inconsistent", observations, failures })], { endpointCount: 8 });
  assert.deepEqual(diagnostics.endpoints.map(({ errorRateBps }) => errorRateBps), [3_334, 6_667, 5_000, 1, 9_999, 10_000, 0, null]);
  assert.deepEqual(diagnostics.endpoints.map(({ health }) => health), [
    "degraded", "degraded", "degraded", "degraded", "degraded", "failing", "healthy", "unobserved",
  ]);
});

test("the ranking is a total order: health, exact error rate, answers, then position", () => {
  // Per position: answers, then failures.
  const shape: Array<[number, number]> = [[0, 2], [2, 1], [4, 2], [1, 0], [3, 0], [0, 0], [3, 2], [1, 0], [4, 3]];
  const reads: FailoverRead[] = [];
  shape.forEach(([answers, failures], endpoint) => {
    for (let at = 0; at < answers; at += 1) reads.push(made({ observations: [seen(endpoint)] }));
    for (let at = 0; at < failures; at += 1) reads.push(made({ status: "unavailable", failures: [failed(endpoint)] }));
  });
  const diagnostics = buildRpcFailoverDiagnostics(reads, { endpointCount: shape.length });
  // Healthy 4, 3, 7; degraded 1/3 (2 before 1 on answers), 2/5, 3/7; unobserved 5; failing 0.
  assert.deepEqual(diagnostics.ranking, [4, 3, 7, 2, 1, 6, 8, 5, 0]);
  assert.deepEqual(diagnostics.endpoints.map(({ errorRateBps }) => errorRateBps), [10_000, 3_334, 3_334, 0, 0, null, 4_000, 0, 4_286]);

  assert.deepEqual(buildRpcFailoverDiagnostics(reads, { endpointCount: shape.length }), diagnostics);
  const reversed = [...reads].reverse();
  const rotated = [...reads.slice(7), ...reads.slice(0, 7)];
  for (const order of [reversed, rotated]) {
    assert.deepEqual(buildRpcFailoverDiagnostics(order, { endpointCount: shape.length }), diagnostics);
  }
});

test("no reads is no data with every endpoint unobserved, never healthy", () => {
  assert.deepEqual(buildRpcFailoverDiagnostics([], { endpointCount: 2 }), {
    health: "no data",
    recovered: 0,
    endpoints: [
      { endpoint: 0, host: null, health: "unobserved", attempts: 0, answers: 0, failures: 0, errorRateBps: null },
      { endpoint: 1, host: null, health: "unobserved", attempts: 0, answers: 0, failures: 0, errorRateBps: null },
    ],
    ranking: [0, 1],
    errors: [],
    latency: null,
    summary: summarizeFailoverObservations([]),
  });
  assert.equal(buildRpcFailoverDiagnostics([made({ observations: [seen(0)] })], { endpointCount: 2 }).health, "healthy");
});

test("bad input fails closed before any result, and no error message repeats a value", () => {
  const good = [made({ observations: [seen(0)] })];
  const refused = (run: () => unknown, kind: typeof TypeError | typeof RangeError, pattern: RegExp) =>
    assert.throws(run, (error: unknown) => {
      assert.ok(error instanceof kind);
      assert.match(error.message, pattern);
      assertNoLeak(error.message);
      return true;
    });

  for (const options of [undefined, null, [], "synthetic-query-z"]) {
    refused(() => buildRpcFailoverDiagnostics(good, options as never), TypeError, /^options must be an object$/u);
  }
  for (const endpointCount of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "2", 1_025, 2 ** 53]) {
    refused(() => buildRpcFailoverDiagnostics(good, { endpointCount } as never), RangeError, /^endpointCount must be/u);
  }
  assert.equal(buildRpcFailoverDiagnostics([], { endpointCount: 1_024 }).endpoints.length, 1_024);

  refused(() => buildRpcFailoverDiagnostics(good, { endpointCount: 1, elapsedMs: "5" } as never), TypeError, /^elapsedMs must be an array$/u);
  refused(() => buildRpcFailoverDiagnostics(good, { endpointCount: 1, elapsedMs: [] }), RangeError, /one entry per read/u);
  refused(() => buildRpcFailoverDiagnostics(good, { endpointCount: 1, elapsedMs: [1, 2] }), RangeError, /one entry per read/u);
  for (const bad of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, "synthetic-query-z", undefined]) {
    refused(() => buildRpcFailoverDiagnostics(good, { endpointCount: 1, elapsedMs: [bad] } as never), RangeError, /^elapsedMs 0 must be null or whole milliseconds$/u);
  }
  assert.equal(buildRpcFailoverDiagnostics(good, { endpointCount: 1, elapsedMs: [Number.MAX_SAFE_INTEGER] }).latency?.maxMs, Number.MAX_SAFE_INTEGER);

  refused(() => buildRpcFailoverDiagnostics("synthetic-query-z" as never, { endpointCount: 1 }), TypeError, /^reads must be an array$/u);
  refused(() => buildRpcFailoverDiagnostics([{ status: "synthetic-query-z" }] as never, { endpointCount: 1 }), TypeError, /^read 0 is not a failover read outcome$/u);
  refused(() => buildRpcFailoverDiagnostics([made({ observations: [seen(3)] })], { endpointCount: 3 }), RangeError, /^endpoint position 3 is not below endpointCount$/u);
});

test("the input stays untouched, and the result shares no array or object with it", () => {
  const reads = [
    made({ observations: [seen(1)], failures: [failed(0, "HTTP failure")] }),
    made({ status: "unavailable", failures: [failed(0), failed(1, "RPC error")] }),
    made({ status: "unavailable", failures: [failed(1, "RPC error")] }),
  ];
  for (const read of reads) {
    for (const record of [...read.observations, ...read.failures]) Object.freeze(record);
    Object.freeze(read.observations);
    Object.freeze(read.failures);
    Object.freeze(read);
  }
  const elapsedMs = Object.freeze([7, 3, null]);
  const first = buildRpcFailoverDiagnostics(Object.freeze(reads) as FailoverRead[], { endpointCount: 2, elapsedMs });
  const expected = structuredClone(first);
  first.ranking.reverse();
  first.endpoints.length = 0;
  first.errors.length = 0;
  assert.deepEqual(buildRpcFailoverDiagnostics(reads, { endpointCount: 2, elapsedMs }), expected);
  assert.deepEqual(expected.latency, { count: 1, minMs: 7, p50Ms: 7, p95Ms: 7, maxMs: 7 });
  // Most frequent first; equal counts keep the summary's kind order.
  assert.deepEqual(expected.errors, [{ kind: "RPC error", count: 2 }, { kind: "timeout", count: 1 }, { kind: "HTTP failure", count: 1 }]);
});
