import assert from "node:assert/strict";
import { test } from "node:test";
import { buildRpcFailoverDiagnostics, type RpcFailoverHealth } from "../src/failover-diagnostics.js";
import {
  createFailoverReader,
  RpcError,
  summarizeFailoverObservations,
  type FailoverFailure,
  type FailoverFailureKind,
  type FailoverObservation,
  type FailoverRead,
  type FailoverSummary,
  type FailoverTimers,
  type FetchLike,
} from "../src/index.js";

// Invariants across the failover reader, its summary and its diagnostics.
// Synthetic and offline: reserved .test hosts, replies made up here, time driven by hand.
// Tests marked PINNED record current behaviour that needs a later fix. They do not endorse it.

const A = "https://rpc-a.test/";
const B = "https://rpc-b.test/";
const C = "https://rpc-c.test/";
const HOSTS = ["rpc-a.test", "rpc-b.test", "rpc-c.test"];
const KINDS: readonly FailoverFailureKind[] = [
  "timeout", "transport failure", "HTTP failure", "non-JSON response", "invalid response", "RPC error", "stale slot",
];
const TIMEOUT = 30;

/** Time is driven by hand: no timer fires until a test moves the clock. */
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

/**
 * One scripted reply, sent `after` ms later (default 1). With `deaf` it ignores abort and arrives
 * even after the reader gave up. A `hang` reply never arrives.
 */
type Step = "hang" | ({ after?: number; deaf?: boolean } & (
  | { result: unknown }
  | { rpcError: number }
  | { http: number }
  | { text: string }
  | { refuse: true }
));

/** Fake endpoints by URL. Steps are used in order and the last one repeats. */
function scripted(clock: Clock, scripts: Record<string, Step[]>) {
  const calls: Array<{ url: string; sentAt: number; signal: AbortSignal | undefined }> = [];
  const fetchImpl: FetchLike = (url, init) => {
    const { id } = JSON.parse(init.body) as { id: number };
    calls.push({ url, sentAt: clock.now(), signal: init.signal });
    const list = scripts[url];
    assert.ok(list !== undefined && list.length > 0, "unexpected endpoint");
    const step = list.length > 1 ? list.shift()! : list[0]!;
    if (step === "hang") return new Promise(() => undefined);
    return new Promise((resolve, reject) => {
      const timer = clock.timers.set(() => {
        if ("refuse" in step) {
          reject(new Error("synthetic refusal"));
          return;
        }
        if ("http" in step) {
          resolve({ ok: false, status: step.http, text: async () => "synthetic body" });
          return;
        }
        const text = "text" in step ? step.text : JSON.stringify("rpcError" in step
          ? { jsonrpc: "2.0", id, error: { code: step.rpcError, message: "synthetic" } }
          : { jsonrpc: "2.0", id, result: step.result });
        resolve({ ok: true, status: 200, text: async () => text });
      }, step.after ?? 1);
      if (step.deaf !== true) {
        init.signal?.addEventListener("abort", () => {
          clock.timers.clear(timer);
          reject(new Error("aborted"));
        }, { once: true });
      }
    });
  };
  /** The endpoints asked since the previous call, in order. */
  let seenCalls = 0;
  const asked = () => {
    const urls = calls.slice(seenCalls).map((call) => call.url);
    seenCalls = calls.length;
    return urls;
  };
  return { fetchImpl, calls, asked };
}

/** Runs the clock for a pending read and returns its outcome. */
async function finish(clock: Clock, pending: Promise<FailoverRead>, ms = 200): Promise<FailoverRead> {
  await clock.advance(ms);
  return pending;
}

const at = (slot: number) => ({ context: { slot }, value: { lamports: 1 } });
const hostOf = (endpoint: number) => HOSTS[endpoint] ?? "rpc-" + endpoint + ".test";
const failure = (
  endpoint: number, kind: FailoverFailureKind, code = 0, status: number | null = null, host = hostOf(endpoint),
): FailoverFailure => ({ endpoint, host, kind, code, status });
const observation = (endpoint: number, slot: number | null = null): FailoverObservation =>
  ({ endpoint, host: hostOf(endpoint), slot });

/** For immediate replies, so that no real timer is ever armed. */
const inertTimers: FailoverTimers = { set: () => 0, clear: () => undefined };

/** A hand-made read outcome, for the aggregation rules. */
function made(parts: {
  status?: FailoverRead["status"];
  commitment?: string;
  hedged?: boolean;
  slot?: number | null;
  observations?: FailoverObservation[];
  failures?: FailoverFailure[];
}): FailoverRead {
  const base = {
    method: "getSlot" as const,
    commitment: parts.commitment ?? "finalized",
    observations: parts.observations ?? [],
    failures: parts.failures ?? [],
    hedged: parts.hedged ?? false,
  };
  const status = parts.status ?? "observed";
  return status === "observed" ? { ...base, status, value: null, slot: parts.slot ?? null } : { ...base, status };
}

test("there is no cooldown: a failing primary stays first and wins back at once", async () => {
  const clock = manualClock();
  const broken: Step[] = [{ refuse: true }, { http: 500 }, { rpcError: -32005 }, { text: "<html>" }, "hang"];
  const rounds = 4;
  const { fetchImpl, asked } = scripted(clock, {
    [A]: [...Array.from({ length: rounds }, () => broken).flat(), { result: null }],
    [B]: [{ result: null }],
    [C]: [{ result: null }],
  });
  const delays: number[] = [];
  const timers: FailoverTimers = {
    set: (callback, delayMs) => {
      delays.push(delayMs);
      return clock.timers.set(callback, delayMs);
    },
    clear: clock.timers.clear,
  };
  const endpoints = [A, B, C];
  const reader = createFailoverReader({ endpoints, fetchImpl, timeoutMs: TIMEOUT, timers });
  // The reader keeps its own copy of the list, so a later edit cannot reorder failover.
  endpoints.reverse();
  endpoints.push("https://rpc-d.test/");

  const reads: FailoverRead[] = [];
  for (let index = 0; index < rounds * broken.length; index += 1) {
    const outcome = await finish(clock, reader.read("getTransaction", ["synthetic"]));
    assert.equal(outcome.status, "observed", "read " + index);
    assert.deepEqual(asked(), [A, B], "read " + index);
    assert.deepEqual(outcome.observations, [{ endpoint: 1, host: HOSTS[1], slot: null }]);
    reads.push(outcome);
  }
  for (let index = 0; index < 3; index += 1) {
    const outcome = await finish(clock, reader.read("getTransaction", ["synthetic"]));
    assert.deepEqual(asked(), [A]);
    assert.deepEqual(outcome.failures, []);
    reads.push(outcome);
  }
  // The timeout never adapts: every attempt of every read gets the configured one.
  assert.equal(delays.length, rounds * broken.length * 2 + 3);
  assert.deepEqual([...new Set(delays)], [TIMEOUT]);
  assert.equal(clock.pending(), 0);

  const diagnostics = buildRpcFailoverDiagnostics(reads, { endpointCount: 3 });
  // 20 failures in 23 attempts, rounded up from 8695.65.
  assert.deepEqual(diagnostics.endpoints[0], {
    endpoint: 0, host: HOSTS[0], health: "degraded", attempts: 23, answers: 3, failures: 20, errorRateBps: 8_696,
  });
  assert.equal(diagnostics.endpoints[2]!.health, "unobserved");
  assert.deepEqual(diagnostics.ranking, [1, 0, 2]);
  assert.equal(diagnostics.recovered, 20);
  assert.deepEqual(
    ["transport failure", "HTTP failure", "RPC error", "non-JSON response", "timeout"].map((kind) =>
      diagnostics.summary.failureKinds[kind as FailoverFailureKind]),
    [4, 4, 4, 4, 4],
  );
});

test("the slot floor is the only memory kept: behind is refused, level recovers", async () => {
  const clock = manualClock();
  const { fetchImpl, asked } = scripted(clock, {
    [A]: [500, 499, 500, 502, 501, 502].map((slot) => ({ result: at(slot) })),
  });
  const reader = createFailoverReader({ endpoints: [A], fetchImpl, timers: clock.timers });
  const reads: FailoverRead[] = [];
  const floors: Array<number | null> = [];
  for (let index = 0; index < 6; index += 1) {
    reads.push(await finish(clock, reader.read("getAccountInfo", ["Acct1", { commitment: "confirmed" }])));
    floors.push(reader.lastSlot("confirmed"));
  }
  assert.deepEqual(reads.map((read) => read.status),
    ["observed", "unavailable", "observed", "observed", "unavailable", "observed"]);
  assert.deepEqual(floors, [500, 500, 500, 502, 502, 502]);
  assert.deepEqual(reads.flatMap((read) => read.failures), [
    { ...failure(0, "stale slot"), slot: 499 },
    { ...failure(0, "stale slot"), slot: 501 },
  ]);
  assert.equal(asked().length, 6);

  const diagnostics = buildRpcFailoverDiagnostics(reads, { endpointCount: 1 });
  assert.equal(diagnostics.health, "degraded");
  assert.equal(diagnostics.endpoints[0]!.errorRateBps, 3_334);
  assert.deepEqual(diagnostics.errors, [{ kind: "stale slot", count: 2 }]);
  assert.deepEqual(diagnostics.summary.highestSlots, [{ commitment: "confirmed", slot: 502 }]);
});

test("the floor is checked on arrival, so a slow read cannot land below a newer one", async () => {
  const clock = manualClock();
  // A answers its first request slowly with old data and its second fast.
  const { fetchImpl, calls } = scripted(clock, {
    [A]: [{ result: at(100), after: 10 }, { result: at(200), after: 2 }],
    [B]: [{ result: at(200) }],
  });
  const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, timers: clock.timers });
  const slow = reader.read("getAccountInfo", ["Acct1"]);
  const fast = reader.read("getAccountInfo", ["Acct1"]);
  await clock.advance(20);
  const [late, early] = await Promise.all([slow, fast]);

  assert.deepEqual(calls.map((call) => [call.url, call.sentAt]), [[A, 0], [A, 0], [B, 10]]);
  assert.equal(early.status === "observed" && early.slot, 200);
  assert.deepEqual(early.failures, []);
  // Slot 100 was requested before any floor existed, yet it is refused on arrival.
  assert.deepEqual(late.failures, [{ ...failure(0, "stale slot"), slot: 100 }]);
  assert.deepEqual(late.observations, [{ endpoint: 1, host: HOSTS[1], slot: 200 }]);
  assert.equal(late.status === "observed" && late.slot, 200);
  assert.equal(reader.lastSlot("finalized"), 200);
});

test("PINNED: the floor holds when a cross-check settles below it", async () => {
  const clock = manualClock();
  // A wraps its block in a context slot and B sends the same block bare. That takes a mixed pool.
  const { fetchImpl } = scripted(clock, {
    [A]: [{ result: { context: { slot: 100 }, value: "block" } }, { result: { context: { slot: 200 }, value: "next" }, after: 2 }],
    [B]: [{ result: "block", after: 20 }],
  });
  const reader = createFailoverReader({ endpoints: [A, B], fetchImpl, timers: clock.timers });
  const crossed = reader.read("getBlock", [100], { crossCheck: true });
  const newer = reader.read("getBlock", [200]);
  await clock.advance(30);
  const [settled, raised] = await Promise.all([crossed, newer]);

  assert.equal(raised.status === "observed" && raised.slot, 200);
  assert.deepEqual(settled.observations, [
    { endpoint: 0, host: HOSTS[0], slot: 100 },
    { endpoint: 1, host: HOSTS[1], slot: null },
  ]);
  // Slot 100 passed the check before the floor moved. A follow-up should refuse it at settle time.
  assert.equal(settled.status === "observed" && settled.slot, 100);
  assert.equal(reader.lastSlot("finalized"), 200, "an older answer never lowers the floor");
});

test("one dead read surfaces all seven failure kinds with exact code, status and slot", async () => {
  const clock = manualClock();
  const urls = KINDS.map((_, index) => "https://rpc-" + index + ".test/");
  const scripts: Step[][] = [
    [{ result: at(100) }, "hang"],
    [{ refuse: true }],
    [{ http: 503 }],
    [{ text: "<html>synthetic</html>" }],
    [{ text: '{"jsonrpc":"2.0","id":2,"result":null}' }],
    [{ rpcError: -32005 }],
    [{ result: at(99) }],
  ];
  const { fetchImpl, asked } = scripted(clock, Object.fromEntries(urls.map((url, index) => [url, scripts[index]!])));
  const reader = createFailoverReader({ endpoints: urls, fetchImpl, timeoutMs: TIMEOUT, timers: clock.timers });
  const params = ["Acct1", { commitment: "finalized" }];
  await finish(clock, reader.read("getAccountInfo", params));
  assert.equal(reader.lastSlot("finalized"), 100);
  asked();

  const dead = await finish(clock, reader.read("getAccountInfo", params));
  assert.deepEqual(asked(), urls);
  assert.equal(dead.status, "unavailable");
  assert.ok(!("value" in dead) && !("slot" in dead));
  assert.deepEqual(dead.observations, []);
  const host = (index: number) => "rpc-" + index + ".test";
  assert.deepEqual(dead.failures, [
    failure(0, "timeout", 0, null, host(0)),
    failure(1, "transport failure", 0, null, host(1)),
    failure(2, "HTTP failure", 503, 503, host(2)),
    failure(3, "non-JSON response", 200, 200, host(3)),
    failure(4, "invalid response", 0, 200, host(4)),
    failure(5, "RPC error", -32005, 200, host(5)),
    { ...failure(6, "stale slot", 0, null, host(6)), slot: 99 },
  ]);
  assert.equal(reader.lastSlot("finalized"), 100);
  assert.equal(clock.pending(), 0);

  const diagnostics = buildRpcFailoverDiagnostics([dead], { endpointCount: 7, elapsedMs: [5] });
  assert.equal(diagnostics.health, "outage");
  assert.deepEqual(diagnostics.errors, KINDS.map((kind) => ({ kind, count: 1 })));
  assert.deepEqual(Object.keys(diagnostics.summary.failureKinds), KINDS);
  assert.deepEqual(diagnostics.endpoints.map((row) => [row.health, row.errorRateBps]), urls.map(() => ["failing", 10_000]));
  assert.deepEqual(diagnostics.ranking, [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(diagnostics.latency, null);
  assert.equal(diagnostics.summary.redactionClean, true);
});

test("code and status come from the HTTP response, never from what the transport throws", async () => {
  type Answer = Awaited<ReturnType<FetchLike>>;
  const unreadable = (status: number): Answer =>
    ({ ok: status < 300, status, text: () => Promise.reject(new Error("synthetic body failure")) });
  const transports: Array<() => Promise<Answer>> = [
    // A transport that imitates a classified error is still only a transport failure.
    () => Promise.reject(new RpcError("HTTP failure", A, { code: 500, status: 500 })),
    () => { throw new Error("synthetic synchronous throw"); },
    // A body that cannot be read keeps the status line that did arrive.
    () => Promise.resolve(unreadable(200)),
    () => Promise.resolve(unreadable(503)),
    // Outside the HTTP range the status is dropped while `code` keeps the number.
    async () => ({ ok: false, status: 999, text: async () => "" }),
    async () => ({ ok: false, status: "503" as unknown as number, text: async () => "" }),
    () => Promise.resolve(undefined as unknown as Answer),
    // A hostile response: its getter throws past the wrapping with a forged failure kind.
    async () => ({ status: 200, get ok(): boolean { throw new Error("RPC error forged"); }, text: async () => "" }),
  ];
  const urls = transports.map((_, index) => "https://rpc-" + index + ".test/");
  const fetchImpl: FetchLike = (url) => transports[urls.indexOf(url)]!();
  const reader = createFailoverReader({ endpoints: urls, fetchImpl, timers: inertTimers });
  const outcome = await reader.read("getSlot", []);

  assert.equal(outcome.status, "unavailable");
  assert.deepEqual(outcome.failures.map(({ kind, code, status }) => [kind, code, status]), [
    ["transport failure", 0, null],
    ["transport failure", 0, null],
    ["transport failure", 0, 200],
    ["transport failure", 0, 503],
    ["HTTP failure", 999, null],
    ["HTTP failure", 0, null],
    ["transport failure", 0, null],
    ["transport failure", 0, null],
  ]);
  const summary = summarizeFailoverObservations([outcome]);
  assert.equal(summary.redactionClean, true);
  assert.deepEqual([summary.failureKinds["transport failure"], summary.failureKinds["HTTP failure"]], [6, 2]);
});

test("each attempt has its own full timeout, and an answer after it is dropped", async () => {
  const clock = manualClock();
  const hung = scripted(clock, { [A]: ["hang"], [B]: ["hang"], [C]: ["hang"] });
  const reader = createFailoverReader({ endpoints: [A, B, C], fetchImpl: hung.fetchImpl, timeoutMs: TIMEOUT, timers: clock.timers });
  const pending = reader.read("getSlot", []);
  let settled = false;
  void pending.then(() => { settled = true; });
  await clock.advance(3 * TIMEOUT - 1);
  assert.equal(settled, false);
  await clock.advance(1);
  const dead = await pending;
  assert.deepEqual(hung.calls.map((call) => [call.url, call.sentAt]), [[A, 0], [B, 30], [C, 60]]);
  assert.deepEqual(hung.calls.map((call) => call.signal?.aborted), [true, true, true]);
  assert.deepEqual(dead.failures, [failure(0, "timeout"), failure(1, "timeout"), failure(2, "timeout")]);
  assert.equal(clock.pending(), 0);

  // Here A ignores abort and sends slot 999 late, while B is still pending.
  const deaf = scripted(clock, { [A]: [{ result: at(999), after: 40, deaf: true }], [B]: [{ result: at(7), after: 20 }] });
  const second = createFailoverReader({ endpoints: [A, B], fetchImpl: deaf.fetchImpl, timeoutMs: TIMEOUT, timers: clock.timers });
  const outcome = await finish(clock, second.read("getAccountInfo", ["Acct1"]));
  assert.equal(outcome.status === "observed" && outcome.slot, 7);
  assert.deepEqual(outcome.observations, [{ endpoint: 1, host: HOSTS[1], slot: 7 }]);
  assert.deepEqual(outcome.failures, [failure(0, "timeout")]);
  assert.equal(second.lastSlot("finalized"), 7);
});

test("a hedge with no endpoint left is not recorded as sent", async () => {
  const clock = manualClock();
  for (const { endpoints, hedged, sent } of [
    { endpoints: [A, B], hedged: false, sent: [[A, 0], [B, 5]] },
    { endpoints: [A, B, C], hedged: true, sent: [[A, 0], [B, 5], [C, 20]] },
  ]) {
    const start = clock.now();
    const { fetchImpl, calls } = scripted(clock, {
      [A]: [{ refuse: true, after: 5 }],
      [B]: [{ result: 11, after: 45 }],
      [C]: ["hang"],
    });
    const reader = createFailoverReader({ endpoints, fetchImpl, hedgeDelayMs: 20, timers: clock.timers });
    const outcome = await finish(clock, reader.read("getSlot", []));
    assert.deepEqual(calls.map((call) => [call.url, call.sentAt - start]), sent);
    assert.equal(outcome.hedged, hedged);
    const summary = summarizeFailoverObservations([outcome]);
    assert.deepEqual([summary.hedged, summary.hedgeWins], [hedged ? 1 : 0, 0]);
    assert.equal(clock.pending(), 0);
  }
});

test("an unconfirmed cross-check is an outage although its one healthy endpoint ranks first", async () => {
  const clock = manualClock();
  const { fetchImpl } = scripted(clock, {
    [A]: [{ result: at(50) }],
    [B]: [{ refuse: true }, { result: at(50) }],
    [C]: [{ http: 500 }],
  });
  const reader = createFailoverReader({ endpoints: [A, B, C], fetchImpl, timers: clock.timers });
  const params = ["Acct1"];
  const unconfirmed = await finish(clock, reader.read("getAccountInfo", params, { crossCheck: true }));
  assert.equal(unconfirmed.status, "unavailable");
  assert.ok(!("value" in unconfirmed));
  assert.deepEqual(unconfirmed.observations, [{ endpoint: 0, host: HOSTS[0], slot: 50 }]);
  assert.equal(reader.lastSlot("finalized"), null, "an unconfirmed answer does not raise the floor");

  const down = buildRpcFailoverDiagnostics([unconfirmed], { endpointCount: 3, elapsedMs: [3] });
  assert.equal(down.health, "outage");
  assert.deepEqual(down.endpoints.map((row) => row.health), ["healthy", "failing", "failing"]);
  assert.deepEqual(down.ranking, [0, 1, 2]);
  assert.deepEqual([down.recovered, down.latency], [0, null]);

  // Diagnostics cover the reads they are given, with no recency weighting. The caller picks the window.
  const confirmed = await finish(clock, reader.read("getAccountInfo", params, { crossCheck: true }));
  assert.equal(confirmed.status, "observed");
  assert.equal(reader.lastSlot("finalized"), 50);
  const health = (reads: FailoverRead[]) => buildRpcFailoverDiagnostics(reads, { endpointCount: 3 }).health;
  assert.equal(health([unconfirmed, confirmed]), "degraded");
  assert.equal(health([confirmed, unconfirmed]), "degraded");
  assert.equal(health([confirmed]), "healthy");
});

test("an abort during failover rejects with a bare RpcError and leaves the reader usable", async () => {
  const clock = manualClock();
  const { fetchImpl, calls, asked } = scripted(clock, {
    [A]: [{ refuse: true }, { result: at(8) }],
    [B]: ["hang"],
    [C]: ["hang"],
  });
  const reader = createFailoverReader({ endpoints: [A, B, C], fetchImpl, timers: clock.timers });
  const controller = new AbortController();
  const refused = assert.rejects(reader.read("getAccountInfo", ["Acct1"], { signal: controller.signal }), (error: unknown) => {
    assert.ok(error instanceof RpcError);
    assert.equal(error.name, "RpcError");
    // The error reports only a cancellation. It names no endpoint and carries no reason.
    assert.equal(error.message, "transport failure (code=0, status=unknown, host=unknown)");
    assert.deepEqual(error.toJSON(), { code: 0, status: null, host: null });
    assert.equal(error.providerBody, null);
    assert.equal(error.debugDetail(), undefined);
    assert.ok(!("cause" in error));
    return true;
  });
  await clock.advance(5);
  assert.deepEqual(asked(), [A, B]);
  controller.abort(new Error("synthetic private reason"));
  await refused;
  await clock.advance(10_000);
  assert.deepEqual(asked(), [], "no endpoint is asked after the abort");
  assert.equal(calls[1]!.signal?.aborted, true);
  assert.equal(clock.pending(), 0);
  assert.equal(reader.lastSlot("finalized"), null);

  const next = await finish(clock, reader.read("getAccountInfo", ["Acct1"]));
  assert.deepEqual(asked(), [A]);
  assert.equal(next.status === "observed" && next.slot, 8);
});

test("summary counts ignore read metadata outside the record contract", () => {
  const base = [
    made({ slot: 9, commitment: "confirmed", observations: [observation(1, 9)], failures: [failure(0, "HTTP failure", 503, 503)] }),
    made({ status: "unavailable", failures: [failure(0, "timeout"), failure(1, "RPC error", -32005, 200)] }),
    made({ status: "inconsistent", hedged: true, observations: [observation(0, 4), observation(1, 5)] }),
  ];
  const noisy = base.map((read, index) => ({
    ...read,
    method: "getBlock" as const,
    requestId: "synthetic-" + index,
    endpointUrl: "https://rpc-a.test/SYNTH-PATH-TOKEN?api-key=synthetic",
    ...(read.status === "observed" ? { value: { large: ["payload"] } } : {}),
    // Numeric codes, statuses, answer slots and failure order change no count.
    observations: read.observations.map((record) => ({ ...record, slot: record.slot === null ? null : record.slot + 1_000 })),
    failures: read.failures.map((record) => ({ ...record, code: record.code + 1, status: 418 })).reverse(),
  }));
  const expected = summarizeFailoverObservations(base);
  assert.deepEqual(summarizeFailoverObservations(noisy), expected);
  assert.ok(!JSON.stringify(summarizeFailoverObservations(noisy)).includes("SYNTH-PATH-TOKEN"));
  assert.deepEqual(expected.endpoints, [
    { endpoint: 0, host: HOSTS[0], attempts: 3, answers: 1, failures: 2 },
    { endpoint: 1, host: HOSTS[1], attempts: 3, answers: 2, failures: 1 },
  ]);

  // The same kind of extra field on a record is a broken contract: flagged and not counted.
  const tagged = made({ observations: [{ ...observation(1), requestId: "synthetic" } as FailoverObservation] });
  const flagged = summarizeFailoverObservations([tagged]);
  assert.deepEqual(flagged.flagged, [{ read: 0, record: "observation", at: 0 }]);
  assert.deepEqual([flagged.reads, flagged.observed, flagged.endpoints.length], [1, 1, 0]);
});

/** A small deterministic generator, so every run sees the same histories. */
function sequence(seed: number) {
  let state = seed >>> 0;
  return (below: number) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return (state >>> 8) % below;
  };
}

/** A random history of reads, plus the set of records that it broke. */
function history(next: (below: number) => number) {
  const endpointCount = 1 + next(5);
  const broken = new Set<object>();
  const maybeBreak = <T extends object>(record: T): T => {
    if (next(8) !== 0) return record;
    const dirty = { ...record, url: "https://rpc.test/?api-key=synthetic-dirty" };
    broken.add(dirty);
    return dirty;
  };
  const reads: FailoverRead[] = [];
  const elapsedMs: Array<number | null> = [];
  const length = next(9);
  for (let index = 0; index < length; index += 1) {
    const free = Array.from({ length: endpointCount }, (_, position) => position);
    const take = () => free.splice(next(free.length), 1)[0]!;
    const drawn = (["observed", "inconsistent", "unavailable"] as const)[next(3)]!;
    const status = drawn === "inconsistent" && endpointCount < 2 ? "unavailable" : drawn;
    // A cross-check can accept two answers, and can end unavailable with just one.
    const crossed = endpointCount > 1 && next(5) === 0;
    const answers = status === "inconsistent" ? 2 : status === "observed" ? (crossed ? 2 : 1) : crossed ? 1 : 0;
    const observations = Array.from({ length: answers }, () => maybeBreak(observation(take(), next(100))));
    const failures: FailoverFailure[] = [];
    while (free.length > 0 && next(2) === 0) {
      const position = take();
      failures.push(maybeBreak(failure(position, KINDS[next(KINDS.length)]!)));
    }
    reads.push(made({
      status,
      commitment: ["processed", "confirmed", "finalized"][next(3)]!,
      hedged: next(2) === 0,
      slot: next(4) === 0 ? null : next(1_000),
      observations,
      failures,
    }));
    elapsedMs.push(next(4) === 0 ? null : next(500));
  }
  return { endpointCount, reads, elapsedMs, broken };
}

/** What the diagnostics of a history must be, stated independently in exact integers. */
function oracle({ endpointCount, reads, elapsedMs, broken }: ReturnType<typeof history>) {
  const rows = Array.from({ length: endpointCount }, (_, endpoint) => {
    const answers = reads.flatMap((read) => read.observations).filter((r) => r.endpoint === endpoint && !broken.has(r)).length;
    const failures = reads.flatMap((read) => read.failures).filter((r) => r.endpoint === endpoint && !broken.has(r)).length;
    const attempts = answers + failures;
    let errorRateBps: number | null = null;
    if (attempts > 0) {
      const ceiling = (BigInt(failures) * 10_000n + BigInt(attempts) - 1n) / BigInt(attempts);
      errorRateBps = Number(failures < attempts && ceiling > 9_999n ? 9_999n : ceiling);
    }
    const health = answers > 0 ? (failures > 0 ? "degraded" : "healthy") : failures > 0 ? "failing" : "unobserved";
    const host = attempts > 0 ? hostOf(endpoint) : null;
    return { endpoint, host, health, attempts, answers, failures, errorRateBps };
  });
  const order = ["healthy", "degraded", "unobserved", "failing"];
  const ranking = [...rows].sort((left, right) => {
    const byHealth = order.indexOf(left.health) - order.indexOf(right.health);
    if (byHealth !== 0) return byHealth;
    const cross = BigInt(left.failures) * BigInt(right.attempts) - BigInt(right.failures) * BigInt(left.attempts);
    if (cross !== 0n) return cross < 0n ? -1 : 1;
    return right.answers - left.answers || left.endpoint - right.endpoint;
  }).map((row) => row.endpoint);

  const failureKinds = Object.fromEntries(KINDS.map((kind) =>
    [kind, reads.flatMap((read) => read.failures).filter((r) => r.kind === kind && !broken.has(r)).length]));
  const highestSlots = ["confirmed", "finalized", "processed"].flatMap((commitment) => {
    const slots = reads.flatMap((read) =>
      read.commitment === commitment && read.status === "observed" && read.slot !== null ? [read.slot] : []);
    return slots.length === 0 ? [] : [{ commitment, slot: Math.max(...slots) }];
  });
  const flagged = reads.flatMap((read, index) => [
    ...read.observations.flatMap((r, position) => (broken.has(r) ? [{ read: index, record: "observation", at: position }] : [])),
    ...read.failures.flatMap((r, position) => (broken.has(r) ? [{ read: index, record: "failure", at: position }] : [])),
  ]);
  // A hedge win means more silent positions below the winner than broken records explain.
  const hedgeWins = reads.filter((read) => {
    const [winner, second] = read.observations;
    if (read.status !== "observed" || !read.hedged || second !== undefined) return false;
    if (winner === undefined || broken.has(winner)) return false;
    let silent = 0;
    for (let position = 0; position < winner.endpoint; position += 1) {
      if (!read.failures.some((r) => r.endpoint === position && !broken.has(r))) silent += 1;
    }
    return silent > read.failures.filter((r) => broken.has(r)).length;
  }).length;
  const count = (status: FailoverRead["status"]) => reads.filter((read) => read.status === status).length;
  const summary = {
    reads: reads.length,
    observed: count("observed"),
    inconsistent: count("inconsistent"),
    unavailable: count("unavailable"),
    hedged: reads.filter((read) => read.hedged).length,
    hedgeWins,
    endpoints: rows.filter((row) => row.attempts > 0)
      .map(({ endpoint, host, attempts, answers, failures }) => ({ endpoint, host, attempts, answers, failures })),
    failureKinds,
    highestSlots,
    flagged,
    redactionClean: flagged.length === 0,
  };

  const times = reads.flatMap((read, index) => (read.status === "observed" && elapsedMs[index] !== null ? [elapsedMs[index]!] : []))
    .sort((left, right) => left - right);
  const rank = (percent: number) => times[Math.ceil((percent * times.length) / 100) - 1]!;
  const latency = times.length === 0 ? null
    : { count: times.length, minMs: times[0]!, p50Ms: rank(50), p95Ms: rank(95), maxMs: times.at(-1)! };
  const errors = KINDS.map((kind) => ({ kind, count: failureKinds[kind]! }))
    .filter((entry) => entry.count > 0)
    .sort((left, right) => right.count - left.count || KINDS.indexOf(left.kind) - KINDS.indexOf(right.kind));

  let health: RpcFailoverHealth = "healthy";
  if (reads.length === 0) health = "no data";
  else if (summary.unavailable === reads.length) health = "outage";
  else if (flagged.length > 0) health = "unverified";
  else if (summary.observed < reads.length || errors.length > 0) health = "degraded";
  const recovered = reads.filter((read) => read.status === "observed" && read.failures.length > 0).length;
  return { health, recovered, endpoints: rows, ranking, errors, latency, summary };
}

/** What two summaries of adjacent windows must add up to. */
function merged(left: FailoverSummary, right: FailoverSummary): FailoverSummary {
  const endpoints = [...left.endpoints.map((row) => ({ ...row }))];
  for (const row of right.endpoints) {
    const same = endpoints.find((other) => other.endpoint === row.endpoint);
    if (same === undefined) {
      endpoints.push({ ...row });
      continue;
    }
    if (same.host !== row.host) same.host = null;
    same.attempts += row.attempts;
    same.answers += row.answers;
    same.failures += row.failures;
  }
  const slots = [...left.highestSlots, ...right.highestSlots];
  const commitments = [...new Set(slots.map((entry) => entry.commitment))].sort();
  return {
    reads: left.reads + right.reads,
    observed: left.observed + right.observed,
    inconsistent: left.inconsistent + right.inconsistent,
    unavailable: left.unavailable + right.unavailable,
    hedged: left.hedged + right.hedged,
    hedgeWins: left.hedgeWins + right.hedgeWins,
    endpoints: endpoints.sort((a, b) => a.endpoint - b.endpoint),
    failureKinds: Object.fromEntries(KINDS.map((kind) => [kind, left.failureKinds[kind] + right.failureKinds[kind]])) as
      FailoverSummary["failureKinds"],
    highestSlots: commitments.map((commitment) =>
      ({ commitment, slot: Math.max(...slots.filter((entry) => entry.commitment === commitment).map((entry) => entry.slot)) })),
    flagged: [...left.flagged, ...right.flagged.map((record) => ({ ...record, read: record.read + left.reads }))],
    redactionClean: left.redactionClean && right.redactionClean,
  };
}

test("diagnostics of generated histories match an exact oracle and add up across windows", () => {
  const next = sequence(20_261_222);
  const healths = new Set<RpcFailoverHealth>();
  let hedgeWins = 0;
  let flagged = 0;
  for (let round = 0; round < 600; round += 1) {
    const generated = history(next);
    const { endpointCount, reads, elapsedMs } = generated;
    const actual = buildRpcFailoverDiagnostics(reads, { endpointCount, elapsedMs });
    assert.deepEqual(actual, oracle(generated), "round " + round);

    const cut = next(reads.length + 1);
    assert.deepEqual(
      merged(summarizeFailoverObservations(reads.slice(0, cut)), summarizeFailoverObservations(reads.slice(cut))),
      actual.summary,
      "split in round " + round,
    );
    healths.add(actual.health);
    hedgeWins += actual.summary.hedgeWins;
    flagged += actual.summary.flagged.length;
  }
  // The histories reach every branch the comparison is meant to cover.
  assert.deepEqual([...healths].sort(), ["degraded", "healthy", "no data", "outage", "unverified"]);
  assert.ok(hedgeWins > 20 && flagged > 100, "hedge wins " + hedgeWins + ", flagged " + flagged);
});

test("health follows one fixed precedence over every combination of evidence", () => {
  const flags = [false, true];
  let checked = 0;
  for (const observed of flags) for (const unavailable of flags) for (const inconsistent of flags) {
    for (const failed of flags) for (const dirty of flags) {
      const statuses: FailoverRead["status"][] = [];
      if (observed) statuses.push("observed");
      if (inconsistent) statuses.push("inconsistent");
      if (unavailable) statuses.push("unavailable");
      if (statuses.length === 0 && (failed || dirty)) continue;
      const reads = statuses.map((status) => made({
        status,
        observations: status === "unavailable" ? [] : [observation(0)],
      }));
      if (failed) reads[0]!.failures.push(failure(1, "timeout"));
      if (dirty) reads[0]!.failures.push({ ...failure(2, "timeout"), host: "rpc-c.test/SYNTH-PATH" });

      let expected: RpcFailoverHealth = "healthy";
      if (statuses.length === 0) expected = "no data";
      else if (unavailable && !observed && !inconsistent) expected = "outage";
      else if (dirty) expected = "unverified";
      else if (unavailable || inconsistent || failed) expected = "degraded";
      const label = JSON.stringify({ observed, unavailable, inconsistent, failed, dirty });
      assert.equal(buildRpcFailoverDiagnostics(reads, { endpointCount: 3 }).health, expected, label);
      checked += 1;
    }
  }
  // All 28 non-empty status and record combinations, and the empty history.
  assert.equal(checked, 29);
});

test("PINNED: an observed read that carries no record at all reads as healthy", () => {
  // The reader never emits this shape. A replayed or hand-built outcome can. The module says
  // missing evidence never reads as healthy, so a follow-up should answer `unverified` here.
  const diagnostics = buildRpcFailoverDiagnostics([made({})], { endpointCount: 2 });
  assert.equal(diagnostics.health, "healthy");
  assert.deepEqual(diagnostics.endpoints.map((row) => row.health), ["unobserved", "unobserved"]);
});

test("PINNED: `recovered` still counts a read whose only failure record is off contract", () => {
  // Every other count leaves a flagged record out. `recovered` looks at the raw list.
  const read = made({ observations: [observation(0)], failures: [{ ...failure(1, "timeout"), host: "bad/host" }] });
  const diagnostics = buildRpcFailoverDiagnostics([read], { endpointCount: 2 });
  assert.equal(diagnostics.recovered, 1);
  assert.deepEqual(diagnostics.errors, []);
  assert.equal(diagnostics.health, "unverified");
});

test("PINNED: params that cannot be serialised read as an outage with no request sent", async () => {
  // A caller bug, such as a bigint slot, reads as all providers failing. It should reject instead.
  let requests = 0;
  const reader = createFailoverReader({
    endpoints: [A, B],
    timers: inertTimers,
    fetchImpl: () => {
      requests += 1;
      return Promise.reject(new Error("unreachable"));
    },
  });
  const outcome = await reader.read("getSlot", [{ minContextSlot: 5n }]);
  assert.equal(requests, 0);
  assert.equal(outcome.status, "unavailable");
  assert.deepEqual(outcome.failures, [failure(0, "transport failure"), failure(1, "transport failure")]);
  assert.equal(buildRpcFailoverDiagnostics([outcome], { endpointCount: 2 }).health, "outage");
});

test("PINNED: two spellings of one URL pass the repeat check and can cross-check", async () => {
  // Only identical strings are refused, so one provider can confirm its own answer.
  const asked: string[] = [];
  const reader = createFailoverReader({
    endpoints: ["https://rpc-a.test", "https://RPC-A.test:443/"],
    timers: inertTimers,
    fetchImpl: async (url) => {
      asked.push(new URL(url).href);
      return { ok: true, status: 200, text: async () => '{"jsonrpc":"2.0","id":1,"result":7}' };
    },
  });
  const outcome = await reader.read("getSlot", [], { crossCheck: true });
  assert.deepEqual(asked, [A, A]);
  assert.equal(outcome.status, "observed");
  assert.deepEqual(outcome.observations.map((record) => record.host), [HOSTS[0], HOSTS[0]]);
});
