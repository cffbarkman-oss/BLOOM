/**
 * Invariants for health, request metrics, method resolution, stored errors and shutdown.
 * Sibling suites cover the main paths. This file pins projection, gating and reuse.
 *
 * Synthetic and offline: every store, adapter and server here is an in-memory fake.
 * Nothing listens, connects, sleeps or reads the machine it runs on.
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { test } from "node:test";
import { ROUTES } from "@bark/api";
import { translate } from "@bark/i18n";
import type { FileEventStore } from "@bark/runner";
import { routeLabel } from "@bark/telemetry";
import { healthMetricsSnapshot, healthSnapshot } from "../src/health.js";
import { resolveHttpMethod } from "../src/http-methods.js";
import { localizeStoredError } from "../src/localized-error.js";
import { createMetrics, formatRecord, UNMATCHED_ROUTE, type RequestRecord } from "../src/metrics.js";
import { closeGracefully } from "../src/shutdown.js";

type HealthInput = Parameters<typeof healthSnapshot>[0];
type Fields = Record<string, unknown>;

const NOW = 1_700_000_100; // server clock in whole seconds
const NOW_MS = NOW * 1_000;
const MARKER = "synthetic-diagnostic-marker";

/** A clean history row set, so each case states only what it changes. */
function history(overrides: Fields = {}): Fields {
  return {
    status: "unknown", finality: "unverified", unknownIntervals: [], unknownExtent: false,
    malformedRows: 0, conflicts: 0, quarantined: 0, orderingUncertain: false, ...overrides,
  };
}

function observation(overrides: Fields = {}): Fields {
  return {
    state: "ok", events: 3, lastAppendedAt: NOW_MS - 30_000, newestEventTime: NOW - 60,
    history: history(), ...overrides,
  };
}

const store = (overrides: Fields = {}): HealthInput["store"] =>
  ({ healthObservation: () => observation(overrides) }) as unknown as FileEventStore;
const failingStore: HealthInput["store"] = {
  healthObservation: () => { throw new Error(MARKER); },
} as unknown as FileEventStore;

function schedulerStatus(overrides: Fields = {}): Fields {
  return {
    running: true, runs: 3, failures: 0, consecutiveFailures: 0, lastRunAt: NOW_MS - 10_000,
    lastSuccessAt: NOW_MS - 10_000, nextDelayMs: 1_000, freshnessWindowMs: 30_000, lastError: null,
    lastBatch: null, ...overrides,
  };
}

const indexer = (overrides: Fields = {}): HealthInput["indexer"] =>
  ({ status: () => schedulerStatus(overrides) }) as unknown as HealthInput["indexer"];
const pipeline = (value: Fields = {}): HealthInput["pipeline"] =>
  ({ status: () => ({ state: "ok", lagSlots: 4, lastCheckpointAt: NOW_MS - 5_000, ...value }) }) as unknown as
    HealthInput["pipeline"];

function healthy(overrides: Partial<HealthInput> = {}): HealthInput {
  return { store: store(), indexer: indexer(), pipeline: pipeline(), now: NOW, ...overrides };
}

/** Walks every reachable value, so a leaked Error object cannot hide behind stringification. */
function assertNoDiagnostics(value: unknown, label: string): void {
  assert.equal(value instanceof Error, false, label + " holds an Error object");
  if (typeof value === "string") assert.equal(value.includes(MARKER), false, label + " holds diagnostic text");
  if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) assertNoDiagnostics(child, label + "." + key);
  }
}

test("a health snapshot projects public fields only, never adapter extras", () => {
  const noisy = () => ({ error: new Error(MARKER), diagnostics: MARKER, path: "/srv/" + MARKER });
  const gap = { from: 4, to: 9, status: "unknown", ...noisy() };
  const lastBatch = {
    seen: 2, indexed: 2, failed: 0, unclassified: 0, unclassifiedReasons: {}, deduped: 0,
    stored: 2, duplicates: 0, unverifiedMint: 0, versions: { "0": 2 }, ...noisy(),
  };
  const snapshot = healthSnapshot(healthy({
    store: store({ history: history({ ...noisy(), unknownIntervals: [gap] }), ...noisy() }),
    indexer: indexer({ lastBatch, history: history({ ...noisy(), unknownIntervals: [gap] }), ...noisy() }),
    pipeline: pipeline(noisy()),
  }));
  assertNoDiagnostics(snapshot, "snapshot");
  assert.deepEqual(Object.keys(snapshot).sort(), ["components", "events", "history", "indexer", "lastAppendedAt",
    "lastEventAt", "newestEventTime", "status"]);
  assert.deepEqual(snapshot.history, history({ unknownIntervals: [{ from: 4, to: 9, status: "unknown" }] }));
  assert.deepEqual(Object.keys(snapshot.indexer!).sort(), ["consecutiveFailures", "freshnessWindowMs", "lagSeconds",
    "lastBatch", "lastError", "lastSuccessAt", "pendingTransactions", "running", "runs"]);
  assert.deepEqual(Object.keys(snapshot.indexer!.lastBatch!).sort(), ["deduped", "duplicates", "failed", "indexed",
    "seen", "stored", "unclassified", "unclassifiedReasons", "unverifiedMint", "versions"]);
  assert.deepEqual(snapshot.components, {
    store: { state: "ok" }, indexer: { state: "ok" },
    pipeline: { state: "ok", lagSlots: 4, lastCheckpointAgeSeconds: 5 },
  });
});

test("a health snapshot stays detached when either side mutates later", () => {
  const rows = [{ from: 1, to: 2, status: "unknown" }];
  const reasons: Record<string, number> = { "no-logs": 1 };
  const versions: Record<string, number> = { legacy: 1 };
  const source = observation({ history: history({ unknownIntervals: rows }) });
  const lastBatch = {
    seen: 1, indexed: 1, failed: 0, unclassified: 0, unclassifiedReasons: reasons, deduped: 0,
    stored: 1, duplicates: 0, unverifiedMint: 0, versions,
  };
  const input = healthy({
    store: { healthObservation: () => source } as unknown as FileEventStore,
    indexer: indexer({ lastBatch }),
  });
  const first = healthSnapshot(input);
  const frozenCopy = structuredClone(first);

  rows[0]!.to = 99;
  rows.push({ from: 5, to: 6, status: "unknown" });
  reasons["no-logs"] = 50;
  versions.legacy = 50;
  assert.deepEqual(first, frozenCopy, "adapter mutations must not rewrite an issued snapshot");

  const second = healthSnapshot(input);
  second.history!.unknownIntervals.push({ from: 7, to: 8, status: "unknown" });
  second.history!.unknownIntervals[0]!.from = 0;
  second.indexer!.lastBatch!.unclassifiedReasons!["no-logs"] = -1;
  second.components.store.state = "degraded";
  assert.deepEqual(rows, [{ from: 1, to: 99, status: "unknown" }, { from: 5, to: 6, status: "unknown" }]);
  assert.deepEqual(reasons, { "no-logs": 50 });
  assert.equal(healthSnapshot(input).components.store.state, "ok");
});

test("unreadable or unattested history never turns into a clean reading", () => {
  const rejected: [string, Fields][] = [
    ["status observed", history({ status: "observed" })],
    ["finality claimed", history({ finality: "finalized" })],
    ["unknownExtent as text", history({ unknownExtent: "no" })],
    ["ordering flag missing", history({ orderingUncertain: undefined })],
    ["negative malformed count", history({ malformedRows: -1 })],
    ["fractional conflicts", history({ conflicts: 0.5 })],
    ["quarantine missing", history({ quarantined: undefined })],
    ["intervals not an array", history({ unknownIntervals: {} })],
    ["inverted interval", history({ unknownIntervals: [{ from: 3, to: 2, status: "unknown" }] })],
    ["observed interval", history({ unknownIntervals: [{ from: 1, to: 2, status: "observed" }] })],
  ];
  for (const [label, value] of rejected) {
    const snapshot = healthSnapshot(healthy({ store: store({ history: value }) }));
    assert.equal(snapshot.history, null, label);
    assert.equal(snapshot.components.store.state, "unknown", label);
    assert.equal(snapshot.status, "unknown", label);
  }
  // Counts survive an unreadable history, but a null entry throws and voids the whole store read.
  assert.equal(healthSnapshot(healthy({ store: store({ history: null }) })).events, 3);
  const hole = healthSnapshot(healthy({ store: store({ history: history({ unknownIntervals: [null] }) }) }));
  assert.equal(hole.components.store.state, "degraded");
  assert.equal(hole.events, null);
  assert.equal(hole.status, "degraded");
  const indexerHole = healthSnapshot(healthy({ indexer: indexer({ history: history({ unknownIntervals: [null] }) }) }));
  assert.equal(indexerHole.components.indexer.state, "failed");
  assert.equal(indexerHole.indexer, null);
  // Kept as is, for a follow-up. A degraded store without history reads unknown.
  const downgraded = healthSnapshot(healthy({ store: store({ state: "degraded", history: null }) }));
  assert.equal(downgraded.components.store.state, "unknown");
  assert.equal(downgraded.status, "unknown");
});

test("store counters and times that are not clean numbers read null", () => {
  for (const events of [-1, 1.5, Number.NaN, Infinity, 2 ** 53, "3", null, undefined]) {
    assert.equal(healthSnapshot(healthy({ store: store({ events }) })).events, null, String(events));
  }
  for (const time of [-1, Number.NaN, Infinity, "900", null, undefined]) {
    const snapshot = healthSnapshot(healthy({ store: store({ lastAppendedAt: time, newestEventTime: time }) }));
    assert.equal(snapshot.lastAppendedAt, null, String(time));
    assert.equal(snapshot.newestEventTime, null, String(time));
    assert.equal(snapshot.lastEventAt, null, String(time));
  }
  const zero = healthSnapshot(healthy({ store: store({ events: 0, lastAppendedAt: 0, newestEventTime: 1.5 }) }));
  assert.equal(zero.events, 0, "an observed zero stays a zero");
  assert.equal(zero.lastAppendedAt, 0);
  assert.equal(zero.lastEventAt, 1.5, "event times may be fractional, unlike counts");
});

test("success stamps use whole-second clocks without hiding future times", () => {
  const read = (lastSuccessAt: unknown) =>
    healthSnapshot(healthy({ indexer: indexer({ lastSuccessAt }), pipeline: null }));
  const sameSecond = read(NOW_MS + 999);
  assert.equal(sameSecond.indexer!.lagSeconds, 0);
  assert.equal(sameSecond.indexer!.lastSuccessAt, NOW_MS + 999);
  assert.equal(sameSecond.components.indexer.state, "ok");
  for (const stamp of [NOW_MS + 1_000, NOW_MS + 0.5, -1, "1700000100000"]) {
    const snapshot = read(stamp);
    assert.equal(snapshot.indexer!.lagSeconds, null, String(stamp));
    assert.equal(snapshot.indexer!.lastSuccessAt, null, String(stamp));
    assert.equal(snapshot.components.indexer.state, "unknown", String(stamp));
  }
  for (const now of [Number.NaN, Infinity]) {
    const snapshot = healthSnapshot(healthy({ now }));
    assert.equal(snapshot.indexer!.lagSeconds, null, String(now));
    assert.equal(snapshot.components.pipeline.lastCheckpointAgeSeconds, null, String(now));
    assert.equal(snapshot.status, "unknown", String(now));
  }
});

test("an adapter that omits or garbles a field never reads ok", () => {
  const stateOf = (overrides: Fields) =>
    healthSnapshot(healthy({ indexer: indexer(overrides), pipeline: null })).components.indexer.state;
  assert.equal(stateOf({}), "ok");
  for (const overrides of [
    { running: "true" }, { running: undefined }, { runs: undefined }, { runs: -1 },
    { consecutiveFailures: -1 }, { consecutiveFailures: undefined }, { lastError: undefined },
  ]) {
    assert.equal(stateOf(overrides), "unknown", Object.keys(overrides)[0] + " = " + String(Object.values(overrides)[0]));
  }
  for (const lastError of ["", MARKER, 0, false, new Error(MARKER)]) {
    const snapshot = healthSnapshot(healthy({ indexer: indexer({ lastError }), pipeline: null }));
    assert.equal(snapshot.components.indexer.state, "failed", String(lastError));
    assert.equal(snapshot.indexer!.lastError, "internal", String(lastError));
  }
  assert.equal(stateOf({ loopFailed: true }), "failed", "a terminal loop failure outranks running");
  assert.equal(stateOf({ loopFailed: "yes" }), "ok", "only an exact true marks a failed loop");
  assert.equal(stateOf({ running: false, lastError: MARKER }), "stopped");
});

test("batch categories fold unknown names and void overflowing maps", () => {
  const read = (lastBatch: Fields) => healthSnapshot(healthy({
    indexer: indexer({ lastBatch: {
      seen: 1, indexed: 1, failed: 0, unclassified: 0, unclassifiedReasons: {}, deduped: 0, stored: 1,
      duplicates: 0, unverifiedMint: 0, versions: {}, ...lastBatch,
    } }),
  })).indexer!.lastBatch!;
  const folded = read({
    unclassifiedReasons: { "decode-error": 1, alpha: 2, beta: 3 }, versions: { "1": 4, "2": 5 },
  });
  assert.deepEqual(folded.unclassifiedReasons, { "decode-error": 1, other: 5 });
  assert.deepEqual(folded.versions, { "1": 4, other: 5 });

  const top = Number.MAX_SAFE_INTEGER;
  assert.deepEqual(read({ unclassifiedReasons: { alpha: top } }).unclassifiedReasons, { other: top });
  for (const [label, bad] of [
    ["overflowing other", { alpha: top, beta: 1 }], ["negative", { "no-logs": -1 }],
    ["fraction", { "no-logs": 0.5 }], ["text", { "no-logs": "1" }], ["array", [1]], ["null", null], ["number", 3],
  ] as const) {
    const batch = read({ unclassifiedReasons: bad, seen: -1, stored: 7 });
    assert.equal(batch.unclassifiedReasons, null, label);
    assert.deepEqual(batch.versions, {}, label + " does not void the other map");
    assert.equal(batch.seen, null, label);
    assert.equal(batch.stored, 7, label);
  }
});

test("indexer history takes the slot while store gaps still degrade", () => {
  const gappy = history({ unknownExtent: true });
  const clean = history();
  // The shown history looks clean while the verdict is degraded. Noted for a follow-up.
  const hidden = healthSnapshot(healthy({ store: store({ history: gappy }), indexer: indexer({ history: clean }) }));
  assert.deepEqual(hidden.history, clean);
  assert.equal(hidden.status, "degraded");
  assert.equal(hidden.components.store.state, "ok");
  const fallback = healthSnapshot(healthy({ store: store({ history: gappy }) }));
  assert.deepEqual(fallback.history, gappy);
  assert.equal(fallback.status, "degraded");

  const stale = healthSnapshot(healthy({
    store: store({ state: "stale-unknown" }), indexer: indexer({ history: history({ conflicts: 1 }) }),
  }));
  assert.equal(stale.history, null, "a stale store cannot lend the journal any history");
  assert.equal(stale.events, null);
  assert.equal(stale.components.store.state, "stale-unknown");
  assert.equal(stale.status, "degraded", "an indexer gap outranks an unobserved store");
});

test("every health metric follows its own component gate", () => {
  const stores = [
    { state: "ok", make: () => store(), journal: 60 },
    { state: "degraded", make: () => store({ state: "degraded" }), journal: null },
    { state: "unknown", make: () => store({ state: "mystery" }), journal: null },
    { state: "stale-unknown", make: () => store({ state: "stale-unknown" }), journal: null },
    { state: "degraded", make: () => failingStore, journal: null },
  ];
  const indexers = [
    { state: "ok", make: () => indexer(), cycle: 10 },
    { state: "stale", make: () => indexer({ lastSuccessAt: NOW_MS - 90_000 }), cycle: 90 },
    { state: "stopped", make: () => indexer({ running: false }), cycle: null },
    { state: "failed", make: () => indexer({ consecutiveFailures: 1 }), cycle: null },
    { state: "starting", make: () => indexer({ runs: 0, lastSuccessAt: null }), cycle: null },
    { state: "unknown", make: () => indexer({ running: undefined }), cycle: null },
    { state: "unknown", make: () => null, cycle: null },
  ];
  const pipelines = [
    { state: "ok", make: () => pipeline(), lag: 4, checkpoint: 5 },
    { state: "degraded", make: () => pipeline({ state: "degraded" }), lag: null, checkpoint: null },
    { state: "unknown", make: () => pipeline({ state: "syncing" }), lag: null, checkpoint: null },
    { state: "unknown", make: () => null, lag: null, checkpoint: null },
  ];
  let cases = 0;
  for (const s of stores) for (const i of indexers) for (const p of pipelines) {
    const input: HealthInput = { store: s.make(), indexer: i.make(), pipeline: p.make(), now: NOW };
    const label = [s.state, i.state, p.state].join("/");
    const { components } = healthSnapshot(input);
    assert.deepEqual([components.store.state, components.indexer.state, components.pipeline.state],
      [s.state, i.state, p.state], label);
    assert.deepEqual(healthMetricsSnapshot(input), {
      ingestLagSlots: p.lag,
      viewAgeSeconds: { "journal-events": s.journal, "indexer-cycle": i.cycle, "projection-checkpoint": p.checkpoint },
    }, label);
    cases += 1;
  }
  assert.equal(cases, 140);
});

test("journal age needs a counted event and a non-future stamp", () => {
  const age = (overrides: Fields) =>
    healthMetricsSnapshot(healthy({ store: store(overrides) })).viewAgeSeconds["journal-events"];
  assert.equal(age({ events: 1, newestEventTime: NOW }), 0);
  assert.equal(age({ events: 1, newestEventTime: NOW - 7 }), 7);
  assert.equal(age({ events: 1, newestEventTime: NOW + 1 }), null);
  assert.equal(age({ events: 0, newestEventTime: NOW - 7 }), null);
  assert.equal(age({ events: null, newestEventTime: NOW - 7 }), null);
  assert.equal(age({ events: 1, newestEventTime: null }), null);
  for (const now of [Number.NaN, Infinity]) {
    assert.equal(healthMetricsSnapshot(healthy({ now })).viewAgeSeconds["journal-events"], null, String(now));
  }
});

test("one snapshot reads each probe once, and metrics sample afresh", () => {
  const reads = { store: 0, indexer: 0, pipeline: 0 };
  const input = healthy({
    store: { healthObservation: () => { reads.store += 1; return observation(); } } as unknown as FileEventStore,
    indexer: { status: () => { reads.indexer += 1; return schedulerStatus(); } } as unknown as HealthInput["indexer"],
    pipeline: { status: () => { reads.pipeline += 1; return { state: "ok", lagSlots: reads.pipeline,
      lastCheckpointAt: null }; } } as unknown as HealthInput["pipeline"],
  });
  healthSnapshot(input);
  assert.deepEqual(reads, { store: 1, indexer: 1, pipeline: 1 });
  assert.equal(healthMetricsSnapshot(input).ingestLagSlots, 2, "a cached first sample would repeat 1");
  assert.equal(healthMetricsSnapshot(input).ingestLagSlots, 3);
  assert.deepEqual(reads, { store: 3, indexer: 3, pipeline: 3 });
});

function record(overrides: Fields = {}): RequestRecord {
  return {
    requestId: "req-1", method: "GET", route: "/health", status: 200, durationMs: 5,
    at: 1_700_000_000_000, ...overrides,
  } as unknown as RequestRecord;
}

test("near-miss and hostile route names share one unmatched bucket", () => {
  const metrics = createMetrics();
  const hostile: unknown[] = ["/health/", "//health", "/Health", "/health?x=1", "/tokens/abc", "/tokens/:mint/",
    "__proto__", "constructor", "toString", "hasOwnProperty", "", "<unmatched>", undefined, null, 42, {}];
  for (const route of hostile) {
    assert.equal(routeLabel(route), UNMATCHED_ROUTE, String(route));
    metrics.record(record({ route, status: 404 }));
  }
  const snapshot = metrics.snapshot();
  assert.equal(UNMATCHED_ROUTE, "<unmatched>");
  assert.deepEqual(Object.keys(snapshot.byRoute), [UNMATCHED_ROUTE]);
  assert.equal(Object.getPrototypeOf(snapshot.byRoute), Object.prototype);
  assert.equal(snapshot.byRoute[UNMATCHED_ROUTE]!.count, hostile.length);
  assert.equal(snapshot.errors, hostile.length);
});

test("errors start at 400 and each route keeps its own ring", () => {
  const metrics = createMetrics(2);
  for (const status of [100, 200, 302, 399, 400, 401, 500, 599]) metrics.record(record({ status, durationMs: status }));
  metrics.record(record({ route: "/trades", durationMs: 1 }));
  const snapshot = metrics.snapshot();
  assert.equal(snapshot.total, 9);
  assert.equal(snapshot.errors, 4);
  assert.equal(snapshot.byRoute["/health"]!.count, 8, "counts keep growing past the sample ring");
  assert.equal(snapshot.byRoute["/health"]!.errors, 4);
  assert.deepEqual(snapshot.byRoute["/health"]!.latency, {
    count: 2, min: 500, p50: 500, p90: 599, p99: 599, max: 599,
  });
  assert.equal(snapshot.byRoute["/trades"]!.latency.count, 1);
  // Kept as is, for a follow-up. A non-numeric status counts as success.
  const unnumbered = createMetrics();
  unnumbered.record(record({ status: Number.NaN }));
  assert.equal(unnumbered.snapshot().errors, 0);
});

test("metric snapshots are order independent and detached from the collector", () => {
  const rows = [record({ durationMs: 1 }), record({ durationMs: 9, status: 500 }),
    record({ route: "/trades", durationMs: 4 }), record({ route: "/nowhere", status: 404 })];
  const forward = createMetrics();
  const backward = createMetrics();
  rows.forEach(row => forward.record(row));
  [...rows].reverse().forEach(row => backward.record(row));
  const first = forward.snapshot();
  assert.deepEqual(first, backward.snapshot());

  const expected = structuredClone(first);
  first.total = 0;
  first.byRoute["/health"]!.count = 0;
  first.byRoute["/health"]!.latency.max = 0;
  delete first.byRoute["/trades"];
  assert.deepEqual(forward.snapshot(), expected);
});

test("unusable ring sizes or durations make a snapshot throw", () => {
  // Current behaviour, noted for a follow-up. The server only records finite elapsed times.
  const empty = createMetrics(0);
  empty.record(record());
  assert.throws(() => empty.snapshot(), /^Error: cannot summarize no values$/);
  for (const durationMs of [Number.NaN, Infinity]) {
    const poisoned = createMetrics();
    poisoned.record(record({ route: "/trades" }));
    poisoned.record(record({ durationMs }));
    assert.throws(() => poisoned.snapshot(), /^Error: samples must be finite$/, String(durationMs));
  }
});

test("a record renders as one exact line with only safe values", () => {
  const id = "req-0123456789abcdef01234567";
  assert.equal(formatRecord(record({ requestId: id, method: "POST", route: "/tokens/:mint", status: 201,
    durationMs: 7.5, at: 1_700_000_000_000 })),
  "req=" + id + " method=POST route=/tokens/:mint status=201 ms=8 at=1700000000000");
  const field = (name: string, overrides: Fields) =>
    new RegExp("(?:^| )" + name + "=([^ ]*)").exec(formatRecord(record(overrides)))?.[1];

  assert.equal(field("req", { requestId: "req-12345678" }), "req-12345678");
  for (const requestId of ["req-", "req-123456789", id.slice(0, -1), id + "0", "req-" + id.slice(4).toUpperCase(), "req-1\n",
    "xreq-1", 1, null, { toString: () => "req-1" }]) {
    assert.equal(field("req", { requestId }), "<unknown>", String(requestId));
  }
  assert.equal(field("method", { method: "GET" }), "GET");
  for (const method of ["get", "PUT", "HEAD", "OPTIONS", "POST ", "", "GET\n", undefined]) {
    assert.equal(field("method", { method }), "<other>", String(method));
  }
  assert.equal(field("status", { status: 100 }), "100");
  assert.equal(field("status", { status: 599 }), "599");
  for (const status of [99, 600, 200.5, -200, Number.NaN, "200"]) {
    assert.equal(field("status", { status }), "<unknown>", String(status));
  }
  for (const [durationMs, shown] of [[0, "0"], [2.4, "2"], [2.5, "3"], [-1, "<unknown>"],
    [Number.NaN, "<unknown>"], [Infinity, "<unknown>"], ["5", "<unknown>"]]) {
    assert.equal(field("ms", { durationMs }), shown, String(durationMs));
  }
  for (const [at, shown] of [[0, "0"], [1.5, "1.5"], [-1, "<unknown>"], [Number.NaN, "<unknown>"], ["1", "<unknown>"]]) {
    assert.equal(field("at", { at }), shown, String(at));
  }
});

test("injected text never adds a line or field to a record", () => {
  const forged = "req-1 status=200\r\nreq=req-2";
  const line = formatRecord(record({ requestId: forged, method: forged, route: forged,
    status: forged, durationMs: forged, at: forged }));
  assert.equal(line, "req=<unknown> method=<other> route=<unmatched> status=<unknown> ms=<unknown> at=<unknown>");
});

test("static and parameter routes that collide resolve per method", () => {
  // Both templates carry equal literal weight. So both methods stay allowed.
  for (const verb of ["update", "review", "publish", "delete"]) {
    const pathname = "/v1/help-content/editor/" + verb;
    const read = resolveHttpMethod("GET", pathname);
    assert.equal(read.match!.route.path, "/v1/help-content/editor/:slug", verb);
    assert.deepEqual(read.match!.params, { slug: verb });
    assert.deepEqual(read.allow, ["GET", "POST"], verb);
    const write = resolveHttpMethod("POST", pathname);
    assert.equal(write.match!.route.path, "/v1/help-content/:slug/" + verb, verb);
    assert.deepEqual(write.match!.params, { slug: "editor" });
    assert.deepEqual(write.allow, ["GET", "POST"], verb);
    for (const method of [undefined, "PUT", "get", "Post", "GET ", "POST\u0000", "\uff27\uff25\uff34"]) {
      assert.deepEqual(resolveHttpMethod(method, pathname), { match: null, allow: ["GET", "POST"] }, String(method));
    }
  }
});

test("every route keeps exactly its own method under slash variants", () => {
  for (const route of ROUTES) {
    const plain = route.path.replace(/:[A-Za-z][A-Za-z0-9]*/g, "synthetic-id");
    // The matcher drops empty segments. That is current behaviour, so doubled or trailing slashes match.
    for (const pathname of [plain + "/", "/" + plain, plain.replaceAll("/", "//")]) {
      const label = route.method + " " + pathname;
      const resolution = resolveHttpMethod(route.method, pathname);
      assert.equal(resolution.match?.route, route, label);
      assert.ok(resolution.allow.includes(route.method), label);
      const other = route.method === "GET" ? "POST" : "GET";
      if (!resolution.allow.includes(other)) assert.equal(resolveHttpMethod(other, pathname).match, null, label);
    }
  }
  // Query and fragment text are not stripped here, so the server must pass a parsed pathname.
  for (const pathname of ["/health?x=1", "/health#a", "/HEALTH", "/%68ealth"]) {
    assert.deepEqual(resolveHttpMethod("GET", pathname), { match: null, allow: [] }, pathname);
  }
});

const CANONICAL = "record not found";
const stored = () => ({
  mode: "paper", trace: "synthetic-trace",
  error: { code: "not_found", message: CANONICAL, requestId: "req-7", extra: [1, 2] },
});

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

test("only the exact canonical public error is rewritten, on a copy", () => {
  const body = deepFreeze(stored());
  const result = localizeStoredError(body, "not_found", CANONICAL, "posten hittades inte");
  assert.deepEqual(result, {
    mode: "paper", trace: "synthetic-trace",
    error: { code: "not_found", message: "posten hittades inte", requestId: "req-7", extra: [1, 2] },
  });
  assert.notEqual(result, body);
  assert.notEqual((result as { error: unknown }).error, body.error);
  assert.deepEqual(body, stored(), "the stored receipt keeps canonical English");
  assert.equal(localizeStoredError(result, "not_found", CANONICAL, "posten hittades inte"), result,
    "a second pass has nothing canonical left to rewrite");
});

test("anything else comes back as the very same value", () => {
  const unchanged: [string, unknown][] = [
    ["undefined", undefined], ["null", null], ["string", CANONICAL], ["number", 404], ["boolean", true],
    ["empty object", {}], ["array", []], ["null error", { error: null }], ["text error", { error: CANONICAL }],
    ["empty error", { error: {} }], ["no code", { error: { message: CANONICAL } }],
    ["no message", { error: { code: "not_found" } }],
    ["other code", { error: { code: "bad_request", message: CANONICAL } }],
    ["unregistered code", { error: { code: "synthetic-unknown-code", message: CANONICAL } }],
    ["trailing space", { error: { code: "not_found", message: CANONICAL + " " } }],
    ["different case", { error: { code: "not_found", message: "Record not found" } }],
    ["private prose", { error: { code: "not_found", message: "row 9 missing for " + MARKER } }],
    ["nested elsewhere", { data: { error: { code: "not_found", message: CANONICAL } } }],
  ];
  for (const [label, body] of unchanged) {
    assert.equal(localizeStoredError(body, "not_found", CANONICAL, "posten hittades inte"), body, label);
  }
  const same = stored();
  assert.equal(localizeStoredError(same, "not_found", CANONICAL, CANONICAL), same, "nothing to translate");
});

test("catalogue locales replay the same stored receipt independently", () => {
  const canonical = translate("error.record-not-found", {}, "en");
  const receipt = deepFreeze({ mode: "paper", error: { code: "not_found", message: canonical, requestId: "req-9" } });
  const read = (locale: "en" | "sv") => localizeStoredError(receipt, "not_found", canonical,
    translate("error.record-not-found", {}, locale)) as { error: { message: string } };
  assert.equal(read("en"), receipt);
  const swedish = read("sv");
  assert.equal(swedish.error.message, "posten hittades inte");
  assert.equal(receipt.error.message, canonical);
  assert.equal(read("en"), receipt, "an earlier Swedish replay leaves English replays untouched");
  // An unsupported locale fails in the catalogue, before any stored receipt is touched.
  assert.throws(() => translate("error.record-not-found", {}, "fr" as "en"), RangeError);
});

/** Manual clock. Sleepers wake only when the test moves time, and each request is recorded. */
function manualClock() {
  let now = 0;
  const slept: number[] = [];
  let sleepers: { at: number; wake: () => void }[] = [];
  return {
    slept,
    now: () => now,
    sleep: (ms: number) => new Promise<void>((wake) => { slept.push(ms); sleepers.push({ at: now + ms, wake }); }),
    async advanceTo(at: number): Promise<void> {
      now = at;
      const due = sleepers.filter((sleeper) => sleeper.at <= now);
      sleepers = sleepers.filter((sleeper) => sleeper.at > now);
      for (const sleeper of due) sleeper.wake();
      await new Promise<void>((resolve) => setImmediate(resolve));
    },
  };
}

/** Behaves like a Node server that is already closed: close() reports the error to its callback. */
function closedServer(calls: string[], busy = 0) {
  return {
    close: (callback: (error?: Error) => void) => {
      calls.push("close");
      queueMicrotask(() => callback(Object.assign(new Error("Server is not running."), { code: "ERR_SERVER_NOT_RUNNING" })));
    },
    closeIdleConnections: () => { calls.push("idle"); },
    closeAllConnections: () => { calls.push("force"); },
    ...(busy > 0 ? { inFlight: () => busy } : {}),
  } as unknown as Server;
}

test("an already closed server shuts down cleanly, every time", async () => {
  const calls: string[] = [];
  const server = closedServer(calls);
  const clock = manualClock();
  const stops: number[] = [];
  const indexer = { stop: async () => { stops.push(clock.now()); } };
  for (let round = 1; round <= 3; round += 1) {
    const result = await closeGracefully(server, { timeoutMs: 100, indexer, now: clock.now, sleep: clock.sleep });
    assert.deepEqual(result, { drained: true, waitedMs: 0, stoppedIndexer: true, indexerStatus: "stopped" });
    assert.equal(stops.length, round);
    assert.deepEqual(Object.getOwnPropertySymbols(server), [], "no shutdown marker is left behind");
  }
  assert.deepEqual(calls, ["close", "idle", "close", "idle", "close", "idle"]);
});

test("a closed server with a stuck request ends at its deadline", async () => {
  const calls: string[] = [];
  const server = closedServer(calls, 1);
  const clock = manualClock();
  const pending = closeGracefully(server, { timeoutMs: 25, now: clock.now, sleep: clock.sleep });
  const joined = closeGracefully(server, { timeoutMs: 25, now: clock.now, sleep: clock.sleep });
  for (const at of [10, 20, 25]) await clock.advanceTo(at);
  const [first, second] = await Promise.all([pending, joined]);
  assert.deepEqual(first, { drained: false, waitedMs: 25, stoppedIndexer: false, indexerStatus: "absent" });
  assert.deepEqual(second, first);
  assert.deepEqual(calls, ["close", "idle", "force"], "one force-close covers both callers");
  // The deadline timer asks for the whole budget. Drain polls never overshoot it.
  assert.equal(clock.slept[0], 25);
  assert.deepEqual([...new Set(clock.slept.slice(1))], [10, 5]);
});

test("the default budget is five seconds and waits round to milliseconds", async () => {
  const clock = manualClock();
  const calls: string[] = [];
  const server = closedServer(calls, 1);
  const pending = closeGracefully(server, { now: clock.now, sleep: clock.sleep });
  assert.equal(clock.slept[0], 5_000);
  await clock.advanceTo(4_999);
  let settled = false;
  void pending.then(() => { settled = true; });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  await clock.advanceTo(5_000.6);
  assert.deepEqual(await pending, { drained: false, waitedMs: 5_001, stoppedIndexer: false, indexerStatus: "absent" });
});
