import assert from "node:assert/strict";
import { test } from "node:test";
import type { IncomingMessage } from "node:http";
import {
  evaluateServerHealthAndLimits, type MethodProbe, type RequestExpiryHooks, type ServerHealthLimitsInput,
} from "../src/health-limits-matrix.js";
import { markRequestExpired, requestExpired, resolveHttpLimits } from "../src/http-limits.js";

// Synthetic and offline: no socket, no server start, no clock, no timer, no env.

type HealthInput = ServerHealthLimitsInput["health"];
type Observation = { state: string; lagSlots: number | null; lastCheckpointAt: number | null };

const NOW = 1_700_000_100; // server clock, whole seconds
const DEFAULT_LIMITS = {
  bodyBytes: 65_536, headerBytes: 16_384, headersTimeoutMs: 10_000,
  requestTimeoutMs: 30_000, idleTimeoutMs: 10_000, keepAliveTimeoutMs: 5_000,
};
const ALL_PASS = { ok: true, startsUnexpired: true, marks: true, idempotent: true, isolated: true };
const PIPELINE_OK: Observation = { state: "ok", lagSlots: 4, lastCheckpointAt: (NOW - 5) * 1_000 };
const PIPELINE_DEGRADED: Observation = { state: "degraded", lagSlots: null, lastCheckpointAt: null };
const PIPELINE_SYNCING: Observation = { state: "syncing", lagSlots: 9, lastCheckpointAt: (NOW - 5) * 1_000 };

/** Answers the given values in call order, repeating the last one. */
function inOrder<T>(values: readonly T[], calls = { n: 0 }): () => T {
  return () => {
    const value = values[Math.min(calls.n, values.length - 1)]!;
    calls.n += 1;
    return value;
  };
}

/** "throws" makes the read fail; "gap" is an ok store whose history has an unknown extent. */
function synthStore(states: string | readonly string[] = "ok", calls = { n: 0 }): HealthInput["store"] {
  const next = inOrder(typeof states === "string" ? [states] : states, calls);
  return {
    healthObservation() {
      const state = next();
      if (state === "throws") throw new Error("synthetic store failure");
      return {
        state: state === "gap" ? "ok" : state,
        events: 3, lastAppendedAt: (NOW - 30) * 1_000, newestEventTime: NOW - 60,
        history: {
          status: "unknown", finality: "unverified", unknownIntervals: [], unknownExtent: state === "gap",
          malformedRows: 0, conflicts: 0, quarantined: 0, orderingUncertain: false,
        },
      };
    },
  } as unknown as HealthInput["store"];
}

/** Each argument overrides one healthy scheduler status, answered in call order. */
function synthIndexer(...overrides: Record<string, unknown>[]): HealthInput["indexer"] {
  const next = inOrder(overrides.length > 0 ? overrides : [{}]);
  const base = {
    running: true, runs: 3, failures: 0, consecutiveFailures: 0, lastRunAt: (NOW - 10) * 1_000,
    lastSuccessAt: (NOW - 10) * 1_000, nextDelayMs: 1_000, freshnessWindowMs: 30_000, lastError: null,
    lastBatch: null,
  };
  return { status: () => ({ ...base, ...next() }) } as unknown as HealthInput["indexer"];
}

function pipelineSequence(observations: readonly Observation[], calls = { n: 0 }): HealthInput["pipeline"] {
  const next = inOrder(observations, calls);
  return { status: () => ({ ...next() }) } as unknown as HealthInput["pipeline"];
}

function healthy(overrides: Partial<HealthInput> = {}): HealthInput {
  return { store: synthStore(), indexer: synthIndexer(), pipeline: pipelineSequence([PIPELINE_OK]), now: NOW, ...overrides };
}

function limitsOf(httpLimits: unknown) {
  return evaluateServerHealthAndLimits({ health: healthy(), httpLimits }).limits;
}

function probe(method: unknown, pathname: unknown): MethodProbe {
  return { method, pathname };
}

test("a healthy synthetic server with default limits evaluates ok", () => {
  const report = evaluateServerHealthAndLimits({ health: healthy() });
  assert.equal(report.status, "ok");
  assert.deepEqual(report.reasons, []);
  assert.deepEqual(report.limits, { outcome: "accepted", limits: DEFAULT_LIMITS, tightened: [] });
  assert.deepEqual(report.expiry, ALL_PASS);
  assert.equal(report.health.status, "ok");
  assert.equal(report.health.stable, true);
  assert.equal(report.health.metricsConsistent, true);
  assert.deepEqual(report.health.metrics, {
    ingestLagSlots: 4,
    viewAgeSeconds: { "journal-events": 60, "indexer-cycle": 10, "projection-checkpoint": 5 },
  });
  assert.deepEqual(report.health.snapshot.components, {
    store: { state: "ok" }, indexer: { state: "ok" },
    pipeline: { state: "ok", lagSlots: 4, lastCheckpointAgeSeconds: 5 },
  });
  assert.deepEqual(report.methods, []);
});

test("tightened overrides are accepted and listed in canonical key order", () => {
  assert.deepEqual(limitsOf({ keepAliveTimeoutMs: 2_000, headerBytes: 16_384, bodyBytes: 1 }), {
    outcome: "accepted",
    limits: { ...DEFAULT_LIMITS, bodyBytes: 1, keepAliveTimeoutMs: 2_000 },
    tightened: ["bodyBytes", "keepAliveTimeoutMs"],
  });
  // Equal timeouts are ordered; a value equal to its default bound is accepted but is not tightened.
  assert.deepEqual(limitsOf({ headersTimeoutMs: 10_000, requestTimeoutMs: 10_000, bodyBytes: undefined }), {
    outcome: "accepted",
    limits: { ...DEFAULT_LIMITS, requestTimeoutMs: 10_000 },
    tightened: ["requestTimeoutMs"],
  });
});

test("every out-of-bounds override is named, not only the first one", () => {
  const raw = { bodyBytes: 0, headerBytes: 16_385, requestTimeoutMs: Number.NaN, idleTimeoutMs: 1.5, keepAliveTimeoutMs: "5000" };
  assert.throws(() => resolveHttpLimits(raw as never), /^Error: Invalid HTTP transport limit$/u);
  const report = evaluateServerHealthAndLimits({ health: healthy(), httpLimits: raw });
  assert.deepEqual(report.limits, {
    outcome: "refused", reasons: ["out-of-bounds"],
    outOfBounds: ["bodyBytes", "headerBytes", "requestTimeoutMs", "idleTimeoutMs", "keepAliveTimeoutMs"],
    unknownKeys: 0,
  });
  assert.equal(report.status, "refused");
  assert.deepEqual(report.reasons, ["limits-refused"]);
  for (const bad of [-1, 0, 65_537, Infinity, -Infinity, 2 ** 53, 0.5, null, true, "64", [64], {}]) {
    const label = "bodyBytes " + String(bad);
    assert.throws(() => resolveHttpLimits({ bodyBytes: bad } as never), Error, label);
    assert.deepEqual(limitsOf({ bodyBytes: bad }),
      { outcome: "refused", reasons: ["out-of-bounds"], outOfBounds: ["bodyBytes"], unknownKeys: 0 }, label);
  }
});

test("unknown keys and misordered timeouts are refused with exact reason codes", () => {
  assert.throws(() => resolveHttpLimits({ bodyByte: 1 } as never), /^Error: Invalid HTTP transport limit configuration$/u);
  const unknown = limitsOf({ bodyByte: 1 });
  assert.deepEqual(unknown, { outcome: "refused", reasons: ["unknown-key"], outOfBounds: [], unknownKeys: 1 });
  assert.deepEqual(Object.keys(unknown).sort(), ["outOfBounds", "outcome", "reasons", "unknownKeys"],
    "the unknown key's own text is not repeated");

  assert.throws(() => resolveHttpLimits({ requestTimeoutMs: 9_999 }), /^Error: Invalid HTTP timeout ordering$/u);
  assert.deepEqual(limitsOf({ requestTimeoutMs: 9_999 }),
    { outcome: "refused", reasons: ["timeout-ordering"], outOfBounds: [], unknownKeys: 0 });

  assert.deepEqual(limitsOf({ extra: 1, other: 2, bodyBytes: 0, headersTimeoutMs: 9_000, requestTimeoutMs: 8_000 }), {
    outcome: "refused", reasons: ["unknown-key", "out-of-bounds", "timeout-ordering"],
    outOfBounds: ["bodyBytes"], unknownKeys: 2,
  });
  // An invalid timeout cannot be ordered, so only its bound gets reported here.
  assert.deepEqual(limitsOf({ headersTimeoutMs: 20_000, requestTimeoutMs: 15_000 }),
    { outcome: "refused", reasons: ["out-of-bounds"], outOfBounds: ["headersTimeoutMs"], unknownKeys: 0 });
});

test("non-object or unreadable limit configurations fail closed", () => {
  for (const raw of [null, [], [1], 5, "bodyBytes", true, () => ({})]) {
    assert.throws(() => resolveHttpLimits(raw as never), Error, String(raw));
    assert.deepEqual(limitsOf(raw),
      { outcome: "refused", reasons: ["not-an-object"], outOfBounds: [], unknownKeys: 0 }, String(raw));
  }
  assert.equal(limitsOf(undefined).outcome, "accepted");

  const unreadable = { outcome: "refused", reasons: ["unreadable"], outOfBounds: [], unknownKeys: 0 };
  const throwingGetter = Object.defineProperty({}, "bodyBytes", {
    enumerable: true, get() { throw new Error("synthetic getter failure"); },
  });
  assert.deepEqual(limitsOf(throwingGetter), unreadable);
  const throwingKeys = new Proxy({}, { ownKeys() { throw new Error("synthetic ownKeys failure"); } });
  assert.deepEqual(limitsOf(throwingKeys), unreadable);

  // Inherited and non-enumerable known keys are read exactly as the resolver reads them.
  const inherited = Object.create({ bodyBytes: 0 }) as object;
  const hidden = Object.defineProperty({}, "bodyBytes", { value: 0, enumerable: false });
  for (const raw of [inherited, hidden]) {
    assert.throws(() => resolveHttpLimits(raw as never));
    assert.deepEqual(limitsOf(raw), { outcome: "refused", reasons: ["out-of-bounds"], outOfBounds: ["bodyBytes"], unknownKeys: 0 });
  }
});

test("a getter-backed override is read once, so diagnosis and resolver agree", () => {
  let reads = 0;
  const flipping = { get bodyBytes() { reads += 1; return reads === 1 ? 1_024 : 0; } };
  assert.deepEqual(limitsOf(flipping),
    { outcome: "accepted", limits: { ...DEFAULT_LIMITS, bodyBytes: 1_024 }, tightened: ["bodyBytes"] });
  assert.equal(reads, 1);
  // Handing the live object to the resolver would read it twice and see the second value.
  reads = 0;
  assert.throws(() => resolveHttpLimits(flipping), /^Error: Invalid HTTP transport limit$/u);
  assert.equal(reads, 2);
});

test("request expiry marking on the server registry is idempotent and isolated", () => {
  const outsider = {} as IncomingMessage;
  const report = evaluateServerHealthAndLimits({ health: healthy() });
  assert.deepEqual(report.expiry, ALL_PASS);
  assert.equal(requestExpired(outsider), false, "evaluation leaves an unrelated request unexpired");
  markRequestExpired(outsider);
  markRequestExpired(outsider);
  assert.equal(requestExpired(outsider), true);
  assert.deepEqual(evaluateServerHealthAndLimits({ health: healthy() }).expiry, ALL_PASS,
    "an expired outsider does not leak into a later evaluation");
});

test("a broken expiry registry is detected and refuses the server", () => {
  const toggled = new WeakSet<object>();
  let flag = false;
  const marked = new WeakSet<object>();
  const cases: [string, RequestExpiryHooks, Record<string, boolean>][] = [
    ["toggle", {
      mark: req => { if (toggled.has(req)) toggled.delete(req); else toggled.add(req); },
      expired: req => toggled.has(req),
    }, { ok: false, startsUnexpired: true, marks: true, idempotent: false, isolated: true }],
    ["one global flag", { mark: () => { flag = true; }, expired: () => flag },
      { ok: false, startsUnexpired: true, marks: true, idempotent: true, isolated: false }],
    ["always expired", { mark: () => undefined, expired: () => true },
      { ok: false, startsUnexpired: false, marks: true, idempotent: true, isolated: false }],
    ["mark does nothing", { mark: () => undefined, expired: () => false },
      { ok: false, startsUnexpired: true, marks: false, idempotent: false, isolated: true }],
    ["truthy numbers", { mark: req => { marked.add(req); }, expired: req => (marked.has(req) ? 1 : 0) as never },
      { ok: false, startsUnexpired: false, marks: false, idempotent: false, isolated: false }],
    ["throws", { mark: () => undefined, expired: () => { throw new Error("synthetic registry failure"); } },
      { ok: false, startsUnexpired: false, marks: false, idempotent: false, isolated: false }],
  ];
  for (const [label, hooks, expected] of cases) {
    const report = evaluateServerHealthAndLimits({ health: healthy() }, hooks);
    assert.deepEqual(report.expiry, expected, label);
    assert.equal(report.status, "refused", label);
    assert.deepEqual(report.reasons, ["expiry-broken"], label);
    assert.equal(report.health.status, "ok", label);
  }
});

test("method probes classify allowed, invalid-params, not-found and 405 rows", () => {
  const report = evaluateServerHealthAndLimits({
    health: healthy(),
    methodProbes: [
      probe("GET", "/health"),
      probe("GET", "/tokens/synthetic-mint"),
      probe("GET", "/tokens/search"),
      probe("GET", "/tokens/%"),
      probe("POST", "/health"),
      probe("GET", "/social/rooms/create"),
      probe("POST", "/social/rooms/create"),
      probe("GET", "/synthetic-absent-path"),
      probe("POST", "/synthetic-absent-path"),
    ],
  });
  assert.deepEqual(report.methods, [
    { outcome: "allowed", allow: ["GET"], route: "/health" },
    { outcome: "allowed", allow: ["GET"], route: "/tokens/:mint" },
    { outcome: "allowed", allow: ["GET"], route: "/tokens/search" },
    { outcome: "invalid-params", allow: ["GET"], route: "/tokens/:mint" },
    { outcome: "method-not-allowed", allow: ["GET"], route: null },
    { outcome: "method-not-allowed", allow: ["POST"], route: null },
    { outcome: "allowed", allow: ["POST"], route: "/social/rooms/create" },
    { outcome: "not-found", allow: [], route: null },
    { outcome: "not-found", allow: [], route: null },
  ]);
  assert.equal(report.status, "ok", "expected 404 and 405 answers are strictness, not a fault");
});

test("unsupported methods never match: no implicit HEAD or OPTIONS, and case is exact", () => {
  const methods = ["HEAD", "OPTIONS", "PUT", "DELETE", "PATCH", "CONNECT", "TRACE", "get", "Get", "post", "GETX", "BREW"];
  const report = evaluateServerHealthAndLimits({
    health: healthy(), methodProbes: methods.map(method => probe(method, "/health")),
  });
  assert.equal(report.methods.length, methods.length);
  report.methods.forEach((row, at) =>
    assert.deepEqual(row, { outcome: "method-not-allowed", allow: ["GET"], route: null }, methods[at]));
});

test("malformed methods and paths are classified and never echoed", () => {
  const badMethods: unknown[] = [undefined, null, 7, {}, "", "GE T", "GET\r\n", "GET\u0000", "G\u00c9T", "G(ET", "GET/", "\"GET\""];
  const badPaths: unknown[] = [42, null, undefined, "/health\n", "/he alth", "/health\u00a0", "/health\t", "\u2028/health"];
  const report = evaluateServerHealthAndLimits({
    health: healthy(),
    methodProbes: [
      ...badMethods.map(method => probe(method, "/health")),
      ...badPaths.map(pathname => probe("GET", pathname)),
      probe("GE T", "/he alth"),
    ],
  });
  const malformedMethod = { outcome: "malformed-method", allow: [], route: null };
  const malformedPath = { outcome: "malformed-path", allow: [], route: null };
  assert.deepEqual(report.methods, [
    ...badMethods.map(() => malformedMethod),
    ...badPaths.map(() => malformedPath),
    malformedMethod,
  ]);
  for (const row of report.methods) assert.deepEqual(Object.keys(row).sort(), ["allow", "outcome", "route"]);
});

test("a degraded component degrades the verdict and its metrics stay null", () => {
  const failing = { status() { throw new Error("synthetic pipeline failure"); } } as unknown as HealthInput["pipeline"];
  const report = evaluateServerHealthAndLimits({ health: healthy({ pipeline: failing }) });
  assert.equal(report.status, "degraded");
  assert.deepEqual(report.reasons, ["health-degraded"]);
  assert.equal(report.health.stable, true);
  assert.equal(report.health.metricsConsistent, true);
  assert.deepEqual(report.health.metrics, {
    ingestLagSlots: null,
    viewAgeSeconds: { "journal-events": 60, "indexer-cycle": 10, "projection-checkpoint": null },
  });

  // A stale indexer degrades health, yet its last good cycle still stays measurable.
  const stale = evaluateServerHealthAndLimits({ health: healthy({ indexer: synthIndexer({ lastSuccessAt: (NOW - 40) * 1_000 }) }) });
  assert.equal(stale.status, "degraded");
  assert.equal(stale.health.snapshot.components.indexer.state, "stale");
  assert.equal(stale.health.metrics.viewAgeSeconds["indexer-cycle"], 40);
  assert.equal(stale.health.metricsConsistent, true);
});

test("unobserved components evaluate unknown, never ok", () => {
  const cases: [string, HealthInput][] = [
    ["store unknown", healthy({ store: synthStore("unknown") })],
    ["store stale-unknown", healthy({ store: synthStore("stale-unknown") })],
    ["indexer starting", healthy({ indexer: synthIndexer({ runs: 0, lastSuccessAt: null }) })],
    ["pipeline state unrecognised", healthy({ pipeline: pipelineSequence([PIPELINE_SYNCING]) })],
  ];
  for (const [label, health] of cases) {
    const report = evaluateServerHealthAndLimits({ health });
    assert.equal(report.status, "unknown", label);
    assert.deepEqual(report.reasons, ["health-unknown"], label);
  }
  assert.equal(evaluateServerHealthAndLimits({ health: cases[0]![1] }).health.metrics.viewAgeSeconds["journal-events"], null);
  // A reader-only server, with no indexer and no pipeline, is a valid ok deployment.
  const reader = evaluateServerHealthAndLimits({ health: healthy({ indexer: null, pipeline: null }) });
  assert.equal(reader.status, "ok");
  assert.deepEqual(reader.health.metrics, {
    ingestLagSlots: null,
    viewAgeSeconds: { "journal-events": 60, "indexer-cycle": null, "projection-checkpoint": null },
  });
});

test("a component flapping between samples is unstable or inconsistent, never current", () => {
  const cases: [string, Observation[], string, string[], boolean, boolean][] = [
    ["degraded, ok, degraded", [PIPELINE_DEGRADED, PIPELINE_OK, PIPELINE_DEGRADED],
      "degraded", ["health-degraded", "metrics-inconsistent"], true, false],
    ["ok, ok, degraded", [PIPELINE_OK, PIPELINE_OK, PIPELINE_DEGRADED],
      "degraded", ["health-degraded", "health-unstable"], false, true],
    ["syncing, ok, syncing", [PIPELINE_SYNCING, PIPELINE_OK, PIPELINE_SYNCING],
      "unknown", ["health-unknown", "metrics-inconsistent"], true, false],
    ["ok, ok, syncing", [PIPELINE_OK, PIPELINE_OK, PIPELINE_SYNCING],
      "unknown", ["health-unknown", "health-unstable"], false, true],
  ];
  for (const [label, sequence, status, reasons, stable, consistent] of cases) {
    const calls = { n: 0 };
    const report = evaluateServerHealthAndLimits({ health: healthy({ pipeline: pipelineSequence(sequence, calls) }) });
    assert.equal(calls.n, 3, label + ": health, metrics, health");
    assert.equal(report.status, status, label);
    assert.deepEqual(report.reasons, reasons, label);
    assert.equal(report.health.stable, stable, label);
    assert.equal(report.health.metricsConsistent, consistent, label);
  }
});

test("a single leaked metric or changed component is caught", () => {
  const ingestOnly: Observation = { state: "ok", lagSlots: 4, lastCheckpointAt: null };
  const checkpointOnly: Observation = { state: "ok", lagSlots: null, lastCheckpointAt: (NOW - 5) * 1_000 };
  const failedIndexer = { consecutiveFailures: 1 };
  const leaks: [string, HealthInput, string][] = [
    ["ingest lag only", healthy({ pipeline: pipelineSequence([PIPELINE_DEGRADED, ingestOnly, PIPELINE_DEGRADED]) }), "degraded"],
    ["checkpoint age only", healthy({ pipeline: pipelineSequence([PIPELINE_DEGRADED, checkpointOnly, PIPELINE_DEGRADED]) }), "degraded"],
    ["indexer cycle only", healthy({ indexer: synthIndexer(failedIndexer, {}, failedIndexer) }), "degraded"],
    ["journal age only", healthy({ store: synthStore(["unknown", "ok", "unknown"]) }), "unknown"],
  ];
  for (const [label, health, status] of leaks) {
    const report = evaluateServerHealthAndLimits({ health });
    assert.equal(report.health.stable, true, label);
    assert.equal(report.health.metricsConsistent, false, label);
    assert.deepEqual(report.reasons, ["health-" + status, "metrics-inconsistent"], label);
  }

  // Both samples share an overall status, yet one observation changed.
  const steady = pipelineSequence([PIPELINE_DEGRADED]);
  const shifts: [string, HealthInput][] = [
    ["indexer ok then stale", healthy({ pipeline: steady, indexer: synthIndexer({}, {}, { lastSuccessAt: (NOW - 40) * 1_000 }) })],
    ["pipeline ok then degraded", healthy({ indexer: synthIndexer(failedIndexer), pipeline: pipelineSequence([PIPELINE_OK, PIPELINE_OK, PIPELINE_DEGRADED]) })],
    ["store ok then failing", healthy({ pipeline: steady, store: synthStore(["ok", "ok", "throws"]) })],
    ["history gap behind an ok store", healthy({ store: synthStore(["ok", "ok", "gap"]) })],
  ];
  for (const [label, health] of shifts) {
    const report = evaluateServerHealthAndLimits({ health });
    assert.equal(report.health.stable, false, label);
    assert.equal(report.health.metricsConsistent, true, label);
    assert.deepEqual(report.reasons, ["health-degraded", "health-unstable"], label);
    assert.equal(report.status, "degraded", label);
  }
});

test("identical synthetic inputs give a deep-equal report that is frozen", () => {
  const input = () => ({
    health: healthy(), httpLimits: { bodyBytes: 2_048 },
    methodProbes: [probe("GET", "/health"), probe("HEAD", "/health")],
  });
  const first = evaluateServerHealthAndLimits(input());
  const second = evaluateServerHealthAndLimits(input());
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  for (const part of [first, first.reasons, first.limits, first.expiry, first.health, first.methods, first.methods[0]!,
    first.methods[0]!.allow]) {
    assert.equal(Object.isFrozen(part), true);
  }
  assert.throws(() => { (first as { status: string }).status = "ok"; }, TypeError);
  assert.throws(() => { (first.methods as unknown as unknown[]).push(probe("GET", "/health")); }, TypeError);
});

test("malformed top-level input throws a TypeError before any sampling", () => {
  const calls = { n: 0 };
  const health = healthy({ store: synthStore("ok", calls) });
  const cases: [unknown, unknown, string][] = [
    [null, undefined, "evaluateServerHealthAndLimits: input must be an object"],
    ["health", undefined, "evaluateServerHealthAndLimits: input must be an object"],
    [{ health: null }, undefined, "evaluateServerHealthAndLimits: health options must be an object"],
    [{ health, methodProbes: "GET /health" }, undefined,
      "evaluateServerHealthAndLimits: method probes must be an array of objects"],
    [{ health, methodProbes: [probe("GET", "/health"), null] }, undefined,
      "evaluateServerHealthAndLimits: method probes must be an array of objects"],
    [{ health }, null, "evaluateServerHealthAndLimits: expiry hooks must provide mark and expired functions"],
    [{ health }, { mark: () => undefined }, "evaluateServerHealthAndLimits: expiry hooks must provide mark and expired functions"],
  ];
  for (const [input, hooks, message] of cases) {
    assert.throws(() => evaluateServerHealthAndLimits(input as never, hooks as never), (error: unknown) => {
      assert.equal(Object.getPrototypeOf(error), TypeError.prototype);
      assert.equal((error as Error).message, message);
      return true;
    });
  }
  assert.equal(calls.n, 0, "no health sample was taken");
});

test("refused limits and a broken registry outrank unhealthy components", () => {
  const failing = { status() { throw new Error("synthetic pipeline failure"); } } as unknown as HealthInput["pipeline"];
  const limitsFirst = evaluateServerHealthAndLimits({ health: healthy({ pipeline: failing }), httpLimits: { bodyBytes: 0 } });
  assert.equal(limitsFirst.status, "refused");
  assert.deepEqual(limitsFirst.reasons, ["limits-refused", "health-degraded"]);

  const broken: RequestExpiryHooks = { mark: () => undefined, expired: () => false };
  const expiryFirst = evaluateServerHealthAndLimits({ health: healthy({ store: synthStore("unknown") }) }, broken);
  assert.equal(expiryFirst.status, "refused");
  assert.deepEqual(expiryFirst.reasons, ["expiry-broken", "health-unknown"]);
});
