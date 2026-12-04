import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import { KeyStore, hashKey, type Scope } from "@bark/auth";
import { FileEventStore, startScheduler } from "@bark/runner";
import { createLogger, createObservabilityMetrics, currentRequestId } from "@bark/telemetry";
import { createServer, type ServerOptions } from "../src/server.js";
import { InMemoryIdempotencyStore } from "../src/routes/launchpad/idempotency.js";
import { formatRecord } from "../src/metrics.js";

const NOW = 1_700_000_000;
const fakeAddress = "A".repeat(32);
const marker = "synthetic-only-sensitive-text";
const credential = (scope: Scope) => "bk_synthetic-" + scope + "-fixture-not-real";
const keys = new KeyStore((["read", "trade", "admin"] as const).map(scope => ({
  id: "synthetic-" + scope, prefix: "bk_synthetic", label: "synthetic credential",
  hash: hashKey(credential(scope)), scopes: [scope], createdAt: 1, expiresAt: null,
})));

function authorization(scope: Scope) {
  return { authorization: "Bearer " + credential(scope) };
}

type RecordLine = { event: string; requestId: string; fields: Record<string, unknown> };

/** All new requests are synthetic EventEmitter/Readable fixtures, no listen() or network. */
function harness(t: TestContext, options: Partial<ServerOptions> = {}, env?: string) {
  const dir = mkdtempSync(join(tmpdir(), "bark-observability-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lines: string[] = [];
  const observability = createObservabilityMetrics();
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"));
  const prior = process.env.BARK_METRICS_ENABLED;
  if (env === undefined) delete process.env.BARK_METRICS_ENABLED;
  else process.env.BARK_METRICS_ENABLED = env;
  let server;
  try {
    server = createServer({ store, keys, now: () => NOW, observability,
      logger: createLogger("server", { sink: line => lines.push(line) }), ...options });
  } finally {
    if (prior === undefined) delete process.env.BARK_METRICS_ENABLED;
    else process.env.BARK_METRICS_ENABLED = prior;
  }
  return {
    synthetic: true,
    store, observability, lines,
    records: () => lines.map(line => JSON.parse(line) as RecordLine),
    request(url: string, headers: Record<string, string> = {}, options: { method?: string; body?: string; abort?: boolean } = {}) {
      return new Promise<{ status: number; headers: Record<string, string>; payload: string }>(resolve => {
        let status = 0;
        let responseHeaders: Record<string, string> = {};
        const req = Object.assign(Readable.from(options.body === undefined ? [] : [Buffer.from(options.body)]), {
          synthetic: true, method: options.method ?? "GET", url, headers,
        });
        const res = Object.assign(new EventEmitter(), {
          headersSent: false,
          writeHead(code: number, values: Record<string, string>) {
            status = code;
            responseHeaders = values;
            res.headersSent = true;
          },
          end(payload: string) {
            if (!options.abort) res.emit("finish");
            res.emit("close");
            resolve({ status, headers: responseHeaders, payload });
          },
          destroy() { res.emit("close"); resolve({ status, headers: responseHeaders, payload: "" }); },
        });
        server.emit("request", req, res);
      });
    },
  };
}

test("metrics are off without an exact environment opt-in, even for administrators", async t => {
  for (const env of [undefined, "0", "", "true"]) {
    const h = harness(t, {}, env);
    const response = await h.request("/metrics", authorization("admin"));
    assert.equal(response.status, 404);
    assert.equal(JSON.parse(response.payload).error.code, "not_found");
    assert.equal(response.headers["cache-control"], "no-store");
    assert.doesNotMatch(response.payload, /bark_http_requests_total/);
  }
});

test("Prometheus scrapes require an explicit admin grant, not read or trade authority", async t => {
  const h = harness(t, {}, "1");
  assert.equal((await h.request("/metrics")).status, 401);
  for (const scope of ["read", "trade"] as const) {
    const response = await h.request("/metrics", authorization(scope));
    assert.equal(response.status, 403);
    assert.equal(JSON.parse(response.payload).error.code, "unauthorized");
    assert.equal(response.headers["cache-control"], "no-store");
  }
  const response = await h.request("/metrics", authorization("admin"));
  assert.equal(response.status, 200);
  assert.equal(response.headers["content-type"], "text/plain; version=0.0.4; charset=utf-8");
  assert.equal(response.headers["cache-control"], "no-store");
  assert.match(response.payload, /bark_http_requests_total\{route="\/metrics",status_class="4xx"\} 3\n/);
  assert.match(response.payload, /bark_http_request_duration_seconds_count\{route="\/metrics"\} 3\n/);
});

test("request JSON logs and metric labels retain templates only, not addresses, bodies, credential URLs or header IDs", async t => {
  const h = harness(t, {}, "1");
  const wallet = await h.request("/tokens/" + fakeAddress + "/candles?query=" + marker, {
    authorization: "Bearer " + marker, "x-request-id": marker,
  });
  assert.equal(wallet.status, 200);
  const unknown = await h.request("http://synthetic:" + marker + "@localhost/webhook/" + marker, {
    "x-request-id": marker,
  }, { method: "POST", body: JSON.stringify({ synthetic: true, message: marker }) });
  assert.equal(unknown.status, 404);
  const logs = h.records();
  assert.deepEqual(logs.map(log => log.event), ["request.start", "request.end", "request.start", "request.end"]);
  assert.deepEqual(logs.map(log => log.fields.route), ["/tokens/:mint/candles", "/tokens/:mint/candles", "<unmatched>", "<unmatched>"]);
  assert.equal(logs[0]?.requestId, wallet.headers["x-request-id"]);
  assert.equal(logs[1]?.requestId, logs[0]?.requestId);
  assert.equal(logs[2]?.requestId, JSON.parse(unknown.payload).error.requestId);
  assert.equal(logs[3]?.requestId, unknown.headers["x-request-id"]);
  assert.notEqual(logs[0]?.requestId, logs[2]?.requestId);
  assert.equal(logs[3]?.fields.errorCode, "not_found");
  assert.equal(logs[3]?.fields.status, 404);
  assert.equal(logs[3]?.fields.outcome, "finished");
  const scrape = await h.request("/metrics", authorization("admin"));
  assert.match(scrape.payload, /route="\/tokens\/:mint\/candles",status_class="2xx"/);
  assert.match(scrape.payload, /route="<unmatched>",status_class="4xx"/);
  for (const sensitive of [fakeAddress, marker, credential("admin"), "/webhook/"]) {
    assert.ok(!h.lines.join("\n").includes(sensitive));
    assert.ok(!scrape.payload.includes(sensitive));
  }
});

test("async handlers retain distinct server-generated trace IDs across awaited ports", async t => {
  const seen: { before: string | null; after: string | null }[] = [];
  const noRecord = () => null;
  const h = harness(t, {
    launchpad: {
      identity: { authenticate: () => ({
        principalId: "synthetic-principal", account: { mode: "paper", id: "synthetic-account" },
        beneficiaryId: "synthetic-beneficiary", scopes: ["launchpad:read"],
      }) },
      ports: {
        createDraft: noRecord, readDraft: noRecord, readQuote: noRecord,
        readLifecycle: noRecord, readClaimStatus: noRecord, listReceipts: noRecord,
        async listDiscovery() {
          const before = currentRequestId();
          await new Promise<void>(resolve => setImmediate(resolve));
          seen.push({ before, after: currentRequestId() });
          return null;
        },
      },
      idempotency: new InMemoryIdempotencyStore(),
    },
  });
  const path = "/launchpad/discovery?mode=paper&commitment=finalized";
  const replies = await Promise.all([h.request(path, { "x-request-id": marker }), h.request(path, { "x-request-id": marker })]);
  assert.equal(seen.length, 2);
  const traceIds = new Set(replies.map(reply => reply.headers["x-request-id"]));
  assert.equal(traceIds.size, 2);
  for (const trace of seen) {
    assert.ok(traceIds.has(trace.before!));
    assert.equal(trace.before, trace.after);
  }
  for (const reply of replies) {
    assert.equal(reply.status, 404);
    const id = reply.headers["x-request-id"];
    assert.equal(JSON.parse(reply.payload).error.requestId, id);
    const logs = h.records().filter(record => record.requestId === id);
    assert.deepEqual(logs.map(record => record.event), ["request.start", "request.end"]);
    assert.equal(logs[1]?.fields.errorCode, "not_found");
  }
  assert.equal(currentRequestId(), null, "request context must not leak to the host");
  assert.ok(!h.lines.join("\n").includes(marker));
});

test("closed responses have exactly one end log and an unknown completed HTTP status metric", async t => {
  const h = harness(t);
  await h.request("/health", {}, { abort: true });
  const logs = h.records();
  assert.deepEqual(logs.map(log => log.event), ["request.start", "request.end"]);
  assert.equal(logs[1]?.fields.outcome, "aborted");
  assert.equal(logs[1]?.fields.errorCode, "aborted");
  assert.match(h.observability.exposition(), /bark_http_requests_total\{route="\/health",status_class="unknown"\} 1\n/);
});

test("all component health observations are independent, including throwing local probes", async t => {
  const h = harness(t, {
    indexer: { status() { throw new Error(marker); } },
    pipeline: { status: () => ({ state: "ok", lagSlots: 17, lastCheckpointAt: NOW * 1_000 - 7_000 }) },
  });
  h.store.historyStatus = () => { throw new Error(marker); };
  const response = await h.request("/health");
  assert.equal(response.status, 200);
  const body = JSON.parse(response.payload);
  assert.equal(body.status, "degraded");
  assert.equal(body.history, null);
  assert.equal(body.events, null);
  assert.equal(body.lastEventAt, null);
  assert.equal(body.indexer, null);
  assert.deepEqual(body.components, {
    store: { state: "degraded" }, indexer: { state: "failed" },
    pipeline: { state: "ok", lagSlots: 17, lastCheckpointAgeSeconds: 7 },
  });
  assert.ok(!response.payload.includes(marker));
  assert.ok(!h.lines.join("\n").includes(marker));
});

test("throwing and future-dated pipeline probes never fabricate zero lag or leak diagnostics", async t => {
  const failed = harness(t, { pipeline: { status() { throw new Error(marker); } } });
  const response = await failed.request("/health");
  const body = JSON.parse(response.payload);
  assert.equal(body.status, "degraded");
  assert.deepEqual(body.components.store, { state: "ok" });
  assert.deepEqual(body.components.pipeline, { state: "degraded", lagSlots: null, lastCheckpointAgeSeconds: null });
  assert.ok(!response.payload.includes(marker));
  const future = harness(t, {
    pipeline: { status: () => ({ state: "unknown", lagSlots: null, lastCheckpointAt: NOW * 1_000 + 2_000 }) },
  });
  const futureBody = JSON.parse((await future.request("/health")).payload);
  assert.equal(futureBody.status, "unknown");
  assert.deepEqual(futureBody.components.pipeline, { state: "unknown", lagSlots: null, lastCheckpointAgeSeconds: null });
});

test("AUD-170 stopped, starting, invalid-time and stale indexers never look ready", async t => {
  for (const fixture of [
    { running: false, runs: 1, lastSuccessAt: NOW * 1_000 - 900_000, state: "stopped", status: "degraded", lag: 900 },
    { running: true, runs: 0, lastSuccessAt: null, state: "starting", status: "unknown", lag: null },
    { running: true, runs: 1, lastSuccessAt: null, state: "unknown", status: "unknown", lag: null },
    { running: true, runs: 1, lastSuccessAt: Number.NaN, state: "unknown", status: "unknown", lag: null },
    { running: true, runs: 1, lastSuccessAt: NOW * 1_000 + 30_000, state: "unknown", status: "unknown", lag: null },
    { running: true, runs: 1, lastSuccessAt: NOW * 1_000 - 900_000, state: "stale", status: "degraded", lag: 900 },
    { running: true, runs: 1, lastSuccessAt: NOW * 1_000 - 30_000, state: "ok", status: "ok", lag: 30 },
    { running: true, runs: 1, lastSuccessAt: NOW * 1_000 - 30_001, state: "stale", status: "degraded", lag: 30 },
    { running: true, runs: 0, lastSuccessAt: NOW * 1_000, state: "unknown", status: "unknown", lag: 0 },
  ] as const) {
    const h = harness(t, { indexer: { status: () => ({
      running: fixture.running, lastSuccessAt: fixture.lastSuccessAt, runs: fixture.runs, failures: 0,
      consecutiveFailures: 0, lastRunAt: NOW * 1_000, nextDelayMs: 1_000,
      lastError: null, lastBatch: null, freshnessWindowMs: 30_000,
    }) } });
    const response = await h.request("/health");
    const body = JSON.parse(response.payload);
    assert.equal(body.status, fixture.status);
    assert.deepEqual(body.components.indexer, { state: fixture.state });
    assert.equal(body.indexer.lagSeconds, fixture.lag);
    assert.equal(body.indexer.lastSuccessAt, fixture.lag === null ? null : fixture.lastSuccessAt);
    assert.equal(body.indexer.freshnessWindowMs, 30_000);
  }
});

test("AUD-170 external adapters without a valid freshness policy report unknown even with recent success", async t => {
  for (const freshnessWindowMs of [undefined, 0, -1, 1.5, Number.NaN, Infinity]) {
    const h = harness(t, { indexer: { status: () => ({
      running: true, lastSuccessAt: NOW * 1_000, runs: 1, failures: 0,
      consecutiveFailures: 0, lastRunAt: NOW * 1_000, nextDelayMs: 1_000,
      lastError: null, lastBatch: null, ...(freshnessWindowMs === undefined ? {} : { freshnessWindowMs }),
    }) } });
    const body = JSON.parse((await h.request("/health")).payload);
    assert.equal(body.status, "unknown");
    assert.deepEqual(body.components.indexer, { state: "unknown" });
    assert.equal(body.indexer.freshnessWindowMs, null);
    assert.equal(body.indexer.lagSeconds, 0, "success age is still observed even when the policy is not");
  }
});

test("AUD-170 scheduler transitions from starting through success to stale and stopped", async t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-indexer-freshness-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"));
  let now = NOW;
  let finishFetch!: (batch: []) => void;
  const batch = new Promise<[]>(resolve => { finishFetch = resolve; });
  let enterSleep!: () => void;
  const sleeping = new Promise<void>(resolve => { enterSleep = resolve; });
  const indexer = startScheduler({
    store, source: "pumpfun", intervalMs: 1_000, now: () => now * 1_000,
    freshnessWindowMs: 5_000,
    fetchBatch: () => batch, decode: () => [],
    sleep: () => { enterSleep(); return new Promise<void>(() => {}); },
  });
  const h = harness(t, { store, indexer, now: () => now });
  const observe = async (state: string, status: string) => {
    const body = JSON.parse((await h.request("/health")).payload);
    assert.equal(body.status, status);
    assert.deepEqual(body.components.indexer, { state });
  };
  try {
    await observe("starting", "unknown");
    finishFetch([]);
    await sleeping;
    await observe("ok", "ok");
    now += 5;
    await observe("ok", "ok");
    now += 1;
    await observe("stale", "degraded");
  } finally {
    finishFetch([]);
    await indexer.stop();
  }
  await observe("stopped", "degraded");
});

test("AUD-170 distinguishes a terminal loop failure from an orderly stop", async t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-indexer-fault-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"));
  const indexer = startScheduler({
    store, source: "pumpfun", intervalMs: 1_000, now: () => NOW * 1_000,
    fetchBatch: async () => [], decode: () => [],
    sleep: async () => { throw new Error(marker); },
  });
  try {
    // The successful cycle completes, then the injected sleep terminates the loop.
    for (let i = 0; i < 100 && indexer.status().running; ++i) {
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    assert.equal(indexer.status().runs, 1);
    assert.equal(indexer.status().running, false);
    const h = harness(t, { store, indexer });
    const result = await h.request("/health");
    const body = JSON.parse(result.payload);
    assert.equal(body.status, "degraded");
    assert.deepEqual(body.components.indexer, { state: "failed" });
    assert.equal(body.indexer.lastError, "internal");
    assert.ok(!result.payload.includes(marker));
  } finally { await indexer.stop(); }
});

test("health never relays diagnostic text, even in custom decoder category keys", async t => {
  const h = harness(t, {
    indexer: { status: () => ({
      running: true, runs: 1, failures: 1, consecutiveFailures: 1, lastRunAt: NOW * 1_000,
      lastSuccessAt: NOW * 1_000, nextDelayMs: 500, lastError: marker,
      lastBatch: { seen: 4, indexed: 1, failed: 1, unclassified: 2,
        unclassifiedReasons: { "no-program-data": 1, [marker]: 1 }, deduped: 0, stored: 1,
        duplicates: 0, unverifiedMint: 0, versions: { "0": 2, [fakeAddress]: 2 } },
    }) },
  });
  const result = await h.request("/health");
  const body = JSON.parse(result.payload);
  assert.equal(body.status, "degraded");
  assert.equal(body.indexer.lastError, "internal");
  assert.deepEqual(body.components.indexer, { state: "failed" });
  assert.deepEqual(body.indexer.lastBatch.unclassifiedReasons, { "no-program-data": 1, other: 1 });
  assert.deepEqual(body.indexer.lastBatch.versions, { "0": 2, other: 2 });
  assert.ok(!result.payload.includes(marker));
  assert.ok(!result.payload.includes(fakeAddress));
});

test("throwing structured log and Prometheus observers do not interrupt HTTP or a separate legacy observer", async t => {
  let completed = 0;
  const observability = createObservabilityMetrics();
  observability.request = () => { throw new Error(marker); };
  const h = harness(t, {
    logger: { log() { throw new Error(marker); } }, observability,
    sink: () => { completed++; },
  });
  assert.equal((await h.request("/health")).status, 200);
  assert.equal(completed, 1);
});

test("legacy record formatting drops unbounded identifiers, methods and paths before output", () => {
  const line = formatRecord({ requestId: marker, method: marker, route: "/wallets/" + fakeAddress,
    status: 404, at: NOW * 1_000, durationMs: 2 });
  assert.match(line, /req=<unknown> method=<other> route=<unmatched>/);
  assert.ok(!line.includes(marker));
  assert.ok(!line.includes(fakeAddress));
});
