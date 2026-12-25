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

const DIRTY_COMMITMENT = "https://rpc.test/?api-key=synthetic-dirty";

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
      commitment: next(12) === 0 ? DIRTY_COMMITMENT : ["processed", "confirmed", "finalized"][next(3)]!,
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
    const slots = reads.filter((read) => !read.observations.some((r) => broken.has(r))).flatMap((read) =>
      read.commitment === commitment && read.status === "observed" && read.slot !== null ? [read.slot] : []);
    return slots.length === 0 ? [] : [{ commitment, slot: Math.max(...slots) }];
  });
  const flagged = reads.flatMap((read, index) => [
    ...(read.commitment === DIRTY_COMMITMENT ? [{ read: index, record: "commitment", at: 0 }] : []),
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
  const recovered = reads.filter((read) => read.status === "observed" && read.failures.some((r) => !broken.has(r))).length;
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
    assert.ok(!JSON.stringify(actual).includes("synthetic-dirty"), "leak in round " + round);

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

test("an observed read without an answer record is unverified, never healthy", () => {
  // The reader never emits this shape. A replayed or hand-built outcome can.
  const bare = buildRpcFailoverDiagnostics([made({})], { endpointCount: 2, elapsedMs: [4] });
  assert.equal(bare.health, "unverified");
  assert.equal(bare.summary.redactionClean, true, "nothing was flagged: the evidence is missing");
  assert.deepEqual(bare.endpoints.map((row) => row.health), ["unobserved", "unobserved"]);

  const answered = made({ observations: [observation(0)] });
  const health = (reads: FailoverRead[]) => buildRpcFailoverDiagnostics(reads, { endpointCount: 2 }).health;
  assert.equal(health([answered]), "healthy");
  // One bare read among answered ones is enough, and it outranks a plain failure.
  assert.equal(health([answered, made({}), answered]), "unverified");
  assert.equal(health([answered, made({ failures: [failure(1, "timeout")] })]), "unverified");
  // Reads that promise no answer need no record.
  assert.equal(health([answered, made({ status: "unavailable" })]), "degraded");
  assert.equal(health([made({ status: "unavailable" })]), "outage");
});

test("`recovered` counts clean failure records only, and a timing outlives a flagged record", () => {
  const dirty = { ...failure(1, "timeout"), host: "bad/host" };
  const build = (...reads: FailoverRead[]) =>
    buildRpcFailoverDiagnostics(reads, { endpointCount: 3, elapsedMs: reads.map((_, index) => index + 5) });
  const only = build(made({ observations: [observation(0)], failures: [dirty] }));
  assert.equal(only.recovered, 0);
  assert.deepEqual(only.errors, []);
  assert.equal(only.health, "unverified");

  const mixed = build(
    made({ observations: [observation(0)], failures: [dirty, failure(2, "timeout")] }),
    made({ observations: [observation(0)], failures: [failure(1, "timeout"), failure(2, "timeout")] }),
    made({ observations: [observation(0)] }),
    made({ status: "unavailable", failures: [failure(1, "timeout")] }),
  );
  assert.equal(mixed.recovered, 2);
  assert.deepEqual(mixed.errors, [{ kind: "timeout", count: 4 }]);
  // The caller timed the whole read, so the latency keeps it.
  assert.deepEqual(mixed.latency, { count: 3, minMs: 5, p50Ms: 6, p95Ms: 7, maxMs: 7 });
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

// The redaction contract. Every off-contract value below carries this marker, so one leak check
// covers them all.
const SECRET = "synthetic-secret";
const NO_KINDS = Object.fromEntries(KINDS.map((kind) => [kind, 0]));

/** The whole diagnostics of one observed read whose only answer record is flagged. */
const ONE_FLAGGED_ANSWER = {
  health: "unverified",
  recovered: 0,
  endpoints: [{ endpoint: 0, host: null, health: "unobserved", attempts: 0, answers: 0, failures: 0, errorRateBps: null }],
  ranking: [0],
  errors: [],
  latency: null,
  summary: {
    reads: 1, observed: 1, inconsistent: 0, unavailable: 0, hedged: 0, hedgeWins: 0,
    endpoints: [],
    failureKinds: NO_KINDS,
    highestSlots: [],
    flagged: [{ read: 0, record: "observation", at: 0 }],
    redactionClean: false,
  },
};

const answerFrom = (host: string | null) => made({ slot: 7, observations: [{ endpoint: 0, host, slot: 7 }] });
const isClean = (host: string) => summarizeFailoverObservations([answerFrom(host)]).redactionClean;

/** A flagged host leaves the fixed result above, so nothing of it can be in the output. */
function assertFlagged(host: string) {
  const label = JSON.stringify(host);
  assert.deepEqual(buildRpcFailoverDiagnostics([answerFrom(host)], { endpointCount: 1 }), ONE_FLAGGED_ANSWER, label);
}

function assertClean(host: string) {
  const { health, endpoints, summary } = buildRpcFailoverDiagnostics([answerFrom(host)], { endpointCount: 1 });
  assert.deepEqual([health, endpoints[0]!.host, summary.endpoints[0]!.host, summary.redactionClean], ["healthy", host, host, true], host);
  assert.deepEqual(summary.highestSlots, [{ commitment: "finalized", slot: 7 }]);
}

test("bare hosts pass and every other host text is flagged without a trace", () => {
  const label63 = "a".repeat(63);
  const name253 = [label63, label63, label63, "b".repeat(61)].join(".");
  const name254 = name253 + "b";
  for (const host of [
    "rpc-a.test", "localhost", "rpc_node", "a", "7.test", "xn--bcher-kva.test", "a--b.test", "rpc-a.test.", "0x7f.test",
    label63 + ".test", name253, name253 + ".", name253 + ".:65535",
    "0.0.0.0", "127.0.0.1", "255.255.255.255", "127.0.0.1:8899",
    "[::]", "[::1]", "[::1]:8899", "[2001:db8::1]", "[2001:db8:0:0:0:0:0:1]", "[1:2:3:4:5:6:7::]", "[::ffff:192.0.2.1]",
    "[2001:db8:1:2:3:4:255.255.255.255]:1",
  ]) assertClean(host);

  for (const host of [
    // Names: upper case, a bad label, or too long.
    "", ".", "..", "RPC-A.test", "rpc-a.tesT", ".rpc.test", "rpc..test", "rpc.test..", "-rpc.test", "rpc-.test", "rpc.test-",
    "a" + label63 + ".test", name254, name254 + ".", name254 + ":80",
    // Not IPv4: the URL parser never leaves these as they are.
    "256.0.0.1", "1.2.3", "1.2.3.4.5", "01.2.3.4", "1.2.3.4.", "2130706433", "0x7f000001", "rpc.test.1", "rpc.0x", "1.2.3.-4",
    // Ports.
    "rpc.test:", "rpc.test:0", "rpc.test:00", "rpc.test:080", "rpc.test:65536", "rpc.test:99999", "rpc.test:100000",
    "rpc.test:-1", "rpc.test:+1", "rpc.test:1e3", "rpc.test:0x50", "rpc.test:80:80", "rpc.test: 80", "rpc.test:80 ", "rpc.test:\u0663",
    "127.0.0.1:0", "[::1]:0", "[::1]:", "[::1]:65536", "[::1]:08", ":80",
    // IPv6: bad brackets, groups, zone or IPv4 tail.
    "[", "]", "[]", "[]:80", "::1", "[::1", "::1]", "[[::1]]", "[::1]]", "[::1]8899", "[::1].test", "a[::1]", "[:]", "[:::]", "[1]",
    "[1:2:3:4:5:6:7]", "[1:2:3:4:5:6:7:8:9]", "[1:2:3:4:5:6:7:8::]", "[1::2::3]", "[:1:2:3:4:5:6:7]", "[1:2:3:4:5:6:7:]",
    "[12345::]", "[g::1]", "[2001:DB8::1]", "[::1%eth0]", "[127.0.0.1]", "[::1.2.3]", "[::1.2.3.256]", "[::01.2.3.4]",
    "[1.2.3.4::]", "[1:2:3:4:5:6:7:1.2.3.4]",
    // URL parts, with and without a value worth stealing.
    "https://rpc.test", "//rpc.test", "rpc.test/", "rpc.test/" + SECRET, "rpc.test?" + SECRET, "rpc.test#" + SECRET,
    SECRET + "@rpc.test", "user:" + SECRET + "@rpc.test", "api-key=" + SECRET + ".rpc.test", "a&b.test", "a%2eb.test",
    "rpc.test:8899/" + SECRET, "[::1]:8899?" + SECRET, "[" + SECRET + "]",
  ]) assertFlagged(host);
});

test("one extra character is clean only where a host name can hold it", () => {
  // The first 592 code units, then separators, lookalikes and halves of a surrogate pair.
  const codes = [...Array.from({ length: 0x250 }, (_, code) => code), 0x2028, 0x2029, 0x212a, 0x3002, 0xfeff, 0xff0e, 0xff21, 0xd800, 0xdc00];
  for (const code of codes) {
    const extra = String.fromCharCode(code);
    const word = /^[a-z0-9_]$/u.test(extra);
    const cases: Array<[string, boolean]> = [
      [extra + "rpc.test", word],
      ["r" + extra + "pc.test", word || extra === "-" || extra === "."],
      ["rpc.test" + extra, word || extra === "."],
      ["rpc.test:80" + extra, /^[0-9]$/u.test(extra)],
      ["[::1" + extra + "]", /^[a-f0-9]$/u.test(extra)],
    ];
    for (const [host, clean] of cases) assert.equal(isClean(host), clean, "code unit " + code + " in " + JSON.stringify(host));
  }
});

test("exactly the ports from 1 to 65535 pass", () => {
  for (const port of [1, 9, 10, 99, 100, 999, 1000, 9999, 10000, 59999, 60000, 65499, 65529, 65530, 65535]) assert.equal(isClean("rpc.test:" + port), true, String(port));
  for (const port of [0, 65536, 65540, 65600, 66000, 70000, 99999]) assert.equal(isClean("rpc.test:" + port), false, String(port));
});

test("generated addresses and names agree with the URL parser that made the hosts", () => {
  const next = sequence(20_261_223);
  /** The host the parser returns for this text, or null when it refuses it. */
  const parsed = (host: string) => (URL.canParse("https://" + host) ? new URL("https://" + host).host : null);
  const tally = { ipv6: [0, 0], ipv4: [0, 0], name: [0, 0] };
  const group = () => (next(24) === 0 ? "12345" : next(24) === 0 ? "" : next(0x10000).toString(16));
  const octet = () => (next(16) === 0 ? "0" + next(256) : String(next(next(8) === 0 ? 400 : 256)));
  for (let round = 0; round < 6_000; round += 1) {
    const groups = Array.from({ length: 1 + next(9) }, group);
    if (next(3) === 0) groups[groups.length - 1] = [octet(), octet(), octet(), octet()].join(".");
    let ipv6 = groups[0]!;
    for (const part of groups.slice(1)) ipv6 += (next(6) === 0 ? "::" : ":") + part;
    if (next(8) === 0) ipv6 = "::" + ipv6;
    if (next(8) === 0) ipv6 += "::";
    // The parser shortens IPv6 addresses, so compare only its verdict.
    const accepted = parsed("[" + ipv6 + "]") !== null;
    assert.equal(isClean("[" + ipv6 + "]"), accepted, ipv6);
    tally.ipv6[accepted ? 1 : 0]! += 1;

    const ipv4 = Array.from({ length: next(6) === 0 ? 3 + next(3) : 4 }, octet).join(".");
    const kept = parsed(ipv4) === ipv4;
    assert.equal(isClean(ipv4), kept, ipv4);
    tally.ipv4[kept ? 1 : 0]! += 1;

    const alphabet = "abxyz0189_-.";
    const name = Array.from({ length: 1 + next(10) }, () => alphabet[next(alphabet.length)]).join("");
    // The parser also keeps empty labels and edge hyphens. A clean name must survive it.
    const clean = isClean(name);
    if (clean) assert.equal(parsed(name), name);
    tally.name[clean ? 1 : 0]! += 1;
  }
  for (const [shape, counts] of Object.entries(tally)) assert.ok(Math.min(...counts) > 500, shape + " " + counts.join("/"));
});

test("hosts the reader takes from odd endpoint URLs stay clean", async () => {
  const expected: Array<[string, string, boolean]> = [
    ["https://RPC-A.Test/v1/" + SECRET, "rpc-a.test", true],
    ["https://rpc-a.test:443/?api-key=" + SECRET, "rpc-a.test", true],
    ["http://rpc-a.test:443/", "rpc-a.test:443", true],
    ["http://rpc-a.test.:08899/", "rpc-a.test.:8899", true],
    ["http://b\u00fccher.test/", "xn--bcher-kva.test", true],
    ["http://2130706433:8899/", "127.0.0.1:8899", true],
    ["http://[2001:DB8:0:0:0:0:0:1]:8899/", "[2001:db8::1]:8899", true],
    ["http://[::ffff:192.0.2.1]/", "[::ffff:c000:201]", true],
    ["http://rpc_node:8899/", "rpc_node:8899", true],
    // The parser keeps these, but they are not bare hosts.
    ["http://rpc-a.test:0/", "rpc-a.test:0", false],
    ["http://key=" + SECRET + ".test/", "key=" + SECRET + ".test", false],
    ["http://key&" + SECRET + ".test/", "key&" + SECRET + ".test", false],
  ];
  for (const [url, host, clean] of expected) {
    const reader = createFailoverReader({
      endpoints: [url],
      timers: inertTimers,
      fetchImpl: async () => ({ ok: true, status: 200, text: async () => '{"jsonrpc":"2.0","id":1,"result":7}' }),
    });
    const outcome = await reader.read("getSlot", []);
    assert.equal(outcome.observations[0]!.host, host);
    if (clean) assertClean(host);
    else assertFlagged(host);
    assert.ok(!JSON.stringify(buildRpcFailoverDiagnostics([outcome], { endpointCount: 1 })).includes(SECRET), "leak from case " + host.length);
  }
});

test("a record with another own property or a wrong field type is flagged by position only", () => {
  const url = "https://rpc.test/?api-key=" + SECRET;
  const hide = (record: object, key: PropertyKey) => Object.defineProperty({ ...record }, key, { value: url, enumerable: false });
  const drop = (record: object, key: string) => Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
  const good = { observation: observation(0, 5), failure: { ...failure(0, "stale slot"), slot: 5 } };
  const wrong: Record<string, unknown[]> = {
    endpoint: ["0", -1, 0.5, Number.NaN, 2 ** 53, null, undefined, 0n, [0], url],
    host: [undefined, 7, true, [HOSTS[0]], { toString: () => HOSTS[0] }, new String(HOSTS[0]), url],
    slot: ["5", -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, undefined, 5n, new Number(5), url],
    kind: ["Timeout", "timeout ", "", "__proto__", "constructor", "hasOwnProperty", null, undefined, ["timeout"], url],
    code: ["0", 0.5, Number.NaN, 2 ** 53, null, undefined, 0n, url],
    status: ["200", 0.5, Number.POSITIVE_INFINITY, undefined, [200], url],
  };
  const broken: Array<["observation" | "failure", unknown]> = [];
  for (const [name, record] of Object.entries(good) as Array<["observation" | "failure", object]>) {
    for (const key of Object.keys(record)) {
      for (const value of wrong[key]!) broken.push([name, { ...record, [key]: value }]);
      // The slot of a failure is the one optional field.
      if (name !== "failure" || key !== "slot") broken.push([name, drop(record, key)]);
      // A field that is only inherited is a missing one.
      if (name !== "failure" || key !== "slot") broken.push([name, Object.assign(Object.create({ ...record }) as object, drop(record, key))]);
    }
    broken.push(
      [name, { ...record, url }], [name, { ...record, [Symbol(url)]: 1 }], [name, { ...record, [url]: 1 }],
      [name, hide(record, "url")], [name, hide(record, Symbol("url"))], [name, { ...record, toJSON: () => url }],
      [name, Object.defineProperty({ ...record }, "__proto__", { value: { url }, enumerable: true })],
      [name, null], [name, undefined], [name, url], [name, 5], [name, [0, url, 5]], [name, () => url],
    );
  }
  assert.equal(broken.length, 120, "wrong values, missing or inherited fields, extra properties, and no record at all");
  for (const [record, value] of broken) {
    const lists = record === "observation" ? { observations: [good.observation, value] } : { failures: [good.failure, value] };
    const outcome = made({ status: "unavailable", ...lists } as Parameters<typeof made>[0]);
    const diagnostics = buildRpcFailoverDiagnostics([outcome], { endpointCount: 1 });
    // The clean twin beside it is still counted.
    const [answers, failures] = record === "observation" ? [1, 0] : [0, 1];
    assert.deepEqual(diagnostics.summary, {
      reads: 1, observed: 0, inconsistent: 0, unavailable: 1, hedged: 0, hedgeWins: 0,
      endpoints: [{ endpoint: 0, host: HOSTS[0], attempts: 1, answers, failures }],
      failureKinds: { ...NO_KINDS, "stale slot": failures },
      highestSlots: [],
      flagged: [{ read: 0, record, at: 1 }],
      redactionClean: false,
    });
    assert.ok(!JSON.stringify(diagnostics).includes(SECRET));
  }
});

test("a commitment that is not a plain name is flagged, and its slot is not tracked", async () => {
  const other = made({ commitment: "confirmed", slot: 5, observations: [observation(0, 5)] });
  for (const commitment of ["processed", "confirmed", "finalized", "recent", "singleGossip", "root", "max"]) {
    const summary = summarizeFailoverObservations([made({ commitment, slot: 9, observations: [observation(0, 9)] })]);
    assert.deepEqual([summary.highestSlots, summary.flagged], [[{ commitment, slot: 9 }], []]);
  }
  for (const commitment of [
    "", " ", "finalized ", "finalized\n", "finalized\u0000", "https://rpc.test/" + SECRET, "finalized?" + SECRET, SECRET + "@rpc.test",
    "a=b", "a&b", "a%20b", "deadbeef0123", "rpc.test", "a".repeat(17), "\uff46inalized",
  ]) {
    const read = made({ commitment, slot: 9, observations: [observation(1, 9)], failures: [failure(0, "timeout")] });
    const diagnostics = buildRpcFailoverDiagnostics([other, read], { endpointCount: 2 });
    assert.deepEqual(diagnostics.summary.flagged, [{ read: 1, record: "commitment", at: 0 }], JSON.stringify(commitment));
    assert.deepEqual(diagnostics.summary.highestSlots, [{ commitment: "confirmed", slot: 5 }]);
    assert.equal(diagnostics.health, "unverified");
    // The commitment is no part of a record, so the clean records beside it still count.
    assert.deepEqual(diagnostics.endpoints.map((row) => row.attempts), [2, 1]);
    assert.equal(diagnostics.recovered, 1);
    assert.ok(!JSON.stringify(diagnostics).includes(SECRET));
  }

  // The reader copies the caller's text into the outcome, so a real read can carry this.
  const reader = createFailoverReader({
    endpoints: [A],
    timers: inertTimers,
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => '{"jsonrpc":"2.0","id":1,"result":7}' }),
  });
  const outcome = await reader.read("getSlot", [{ commitment: "https://rpc.test/?api-key=" + SECRET }]);
  const summary = summarizeFailoverObservations([outcome]);
  assert.deepEqual([summary.highestSlots, summary.flagged], [[], [{ read: 0, record: "commitment", at: 0 }]]);
  assert.ok(!JSON.stringify(summary).includes(SECRET));
});

test("values that throw, change or go missing while they are read leak nothing", () => {
  const boom = () => { throw new Error("https://rpc.test/?api-key=" + SECRET); };
  const revoked = () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    return proxy;
  };
  const good = observation(0, 5);
  const hostile: unknown[] = [
    { endpoint: 0, slot: 5, get host() { return boom(); } },
    { endpoint: 0, host: HOSTS[0], get slot() { return boom(); } },
    new Proxy({ ...good }, { ownKeys: boom }),
    new Proxy({ ...good }, { get: boom }),
    revoked(),
  ];
  const observations = [...hostile, good] as FailoverObservation[];
  // A hole in the list is a record that went missing.
  delete observations[1];
  const failures = [new Proxy(failure(1, "timeout"), { getOwnPropertyDescriptor: boom }), failure(1, "timeout")];
  const { summary, recovered } = buildRpcFailoverDiagnostics([made({ observations, failures, slot: 5 })], { endpointCount: 2 });
  assert.deepEqual(summary.flagged, [
    ...hostile.map((_, index) => ({ read: 0, record: "observation", at: index })), { read: 0, record: "failure", at: 0 },
  ]);
  assert.deepEqual(summary.endpoints.map((row) => [row.answers, row.failures]), [[1, 0], [0, 1]]);
  assert.deepEqual([summary.highestSlots, recovered], [[], 1]);

  const fine = made({ observations: [good] });
  const missing = [fine, fine, fine];
  delete missing[1];
  const refused: unknown[][] = [
    missing,
    [fine, { ...fine, get status() { return boom(); } }],
    [fine, Object.defineProperty({ ...fine }, "commitment", { get: boom })],
    [fine, { ...fine, observations: new Proxy([good], { get: boom }) }],
    [fine, revoked()],
  ];
  for (const reads of refused) {
    for (const run of [
      () => summarizeFailoverObservations(reads as FailoverRead[]),
      () => buildRpcFailoverDiagnostics(reads as FailoverRead[], { endpointCount: 1 }),
    ]) {
      assert.throws(run, (error: unknown) => {
        assert.ok(error instanceof TypeError && !("cause" in error));
        return error.message === "read 1 is not a failover read outcome";
      });
    }
  }

  // Each value is read once and used as checked, so a second answer never reaches the result.
  const flips = <T>(first: T) => {
    let reads = 0;
    return () => { reads += 1; return reads === 1 ? first : SECRET; };
  };
  const shifty = made({ observations: [good], slot: 5 });
  Object.defineProperty(shifty, "status", { get: flips("observed"), enumerable: true });
  Object.defineProperty(shifty, "commitment", { get: flips("finalized"), enumerable: true });
  Object.defineProperty(shifty, "slot", { get: flips(5), enumerable: true });
  const once = summarizeFailoverObservations([shifty]);
  assert.deepEqual(once, summarizeFailoverObservations([made({ observations: [good], slot: 5 })]));
  const elapsedMs = Object.defineProperty([0], 0, { get: flips(8) });
  assert.deepEqual(buildRpcFailoverDiagnostics([fine], { endpointCount: 1, elapsedMs }).latency,
    { count: 1, minMs: 8, p50Ms: 8, p95Ms: 8, maxMs: 8 });
});

test("clean hosts that disagree give null, and a flagged host has no say", () => {
  const seen = (...hosts: Array<string | null>) =>
    summarizeFailoverObservations(hosts.map((host) => made({ observations: [{ endpoint: 0, host, slot: null }] }))).endpoints;
  const row = (host: string | null, answers: number) => [{ endpoint: 0, host, attempts: answers, answers, failures: 0 }];
  assert.deepEqual(seen("a.test", "a.test"), row("a.test", 2));
  for (const pair of [["a.test", "b.test"], ["a.test", "a.test:80"], ["a.test:1", "a.test:2"], ["a.test", null], ["[::1]", "[::2]"]]) {
    assert.deepEqual(seen(...pair), row(null, 2));
    assert.deepEqual(seen(...[...pair].reverse()), row(null, 2));
    // Going back to the first host does not settle the dispute.
    assert.deepEqual(seen(...pair, pair[0]!), row(null, 3));
  }
  for (const dirty of ["b.test/" + SECRET, "A.test", "a.test:0", "[::1"]) {
    assert.deepEqual(seen(dirty, "a.test"), row("a.test", 1));
    assert.deepEqual(seen("a.test", dirty), row("a.test", 1));
    assert.deepEqual(seen(dirty), []);
  }

  // An answer and a failure at one position are compared too.
  const { endpoints } = buildRpcFailoverDiagnostics([
    made({ observations: [observation(0)] }),
    made({ status: "unavailable", failures: [failure(0, "timeout", 0, null, "moved.test")] }),
  ], { endpointCount: 1 });
  assert.deepEqual(endpoints, [
    { endpoint: 0, host: null, health: "degraded", attempts: 2, answers: 1, failures: 1, errorRateBps: 5_000 },
  ]);
});

test("a lower or malformed slot never replaces an accepted one", () => {
  const accepted = (slot: number, commitment = "finalized") => made({ slot, commitment, observations: [observation(0, slot)] });
  const highest = (reads: FailoverRead[]) => summarizeFailoverObservations(reads).highestSlots;
  const top = [{ commitment: "finalized", slot: 500 }];
  assert.deepEqual(highest([accepted(499), accepted(500), accepted(0)]), top);
  assert.deepEqual(highest([accepted(500), made({ observations: [observation(0)] })]), top);
  assert.deepEqual(highest([accepted(500), accepted(9_000, "processed"), accepted(7, "confirmed")]), [
    { commitment: "confirmed", slot: 7 }, ...top, { commitment: "processed", slot: 9_000 },
  ]);
  assert.deepEqual(highest([accepted(500), accepted(Number.MAX_SAFE_INTEGER)]), [{ commitment: "finalized", slot: Number.MAX_SAFE_INTEGER }]);

  const malformed: unknown[] = [-1, 500.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "900", 900n, undefined, [900], SECRET];
  for (const slot of malformed) {
    // In a record it is flagged. The read's own slot was copied from that record, so it goes too.
    const read = made({ slot: 900, observations: [{ endpoint: 0, host: HOSTS[0]!, slot: slot as number }] });
    for (const reads of [[accepted(500), read], [read, accepted(500)]]) {
      const summary = summarizeFailoverObservations(reads);
      assert.deepEqual(summary.highestSlots, top);
      assert.deepEqual(summary.flagged, [{ read: reads.indexOf(read), record: "observation", at: 0 }]);
      assert.equal(summary.endpoints[0]!.answers, 1);
    }
    // On an observed read it refuses the whole list.
    const outcome = { ...accepted(500), slot } as FailoverRead;
    assert.throws(() => highest([accepted(500), outcome]), (error: unknown) =>
      error instanceof TypeError && error.message === "read 1 is not a failover read outcome");
    // Other reads accepted no slot, so a stray one is ignored.
    for (const status of ["inconsistent", "unavailable"] as const) {
      assert.deepEqual(highest([accepted(500), { ...made({ status }), slot } as FailoverRead]), top);
    }
  }
  // In a cross-check the slot may come from the flagged answer.
  const crossed = made({ slot: 900, observations: [observation(0, 600), { ...observation(1, 900), host: "bad/host" }] });
  assert.deepEqual(highest([accepted(500), crossed]), top);
});
