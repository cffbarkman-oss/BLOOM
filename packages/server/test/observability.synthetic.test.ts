import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import fc from "fast-check";
import { ROUTES } from "@bark/api";
import { KeyStore, hashKey, type Scope } from "@bark/auth";
import { FileEventStore, startScheduler } from "@bark/runner";
import { createLogger, createObservabilityMetrics, currentRequestId, withRequestId, type LogLevel } from "@bark/telemetry";
import { createServer, type ServerOptions } from "../src/server.js";
import { InMemoryIdempotencyStore } from "../src/routes/launchpad/idempotency.js";
import { createMetrics, formatRecord, type RequestRecord } from "../src/metrics.js";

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
    assert.equal(indexer.status().lastError, "internal", "terminal failure status omits the exception text");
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

/** Runtime-generated lexical stand-ins only. No valid mnemonic, signing key or provider access. */
function syntheticSecretCorpus(n: number) {
  const suffix = n.toString(16);
  const key = ["bk", "synthetic-fixture", suffix].join("_");
  const token = "synthetic-bearer-" + suffix;
  const pathPart = "synthetic-hook-path-" + suffix;
  const queryPart = "synthetic-hook-query-" + suffix;
  const rpcKey = "synthetic-rpc-fixture-" + suffix;
  const webhook = "https://example.invalid/webhook/" + pathPart + "?hook=" + queryPart;
  const rpc = "https://rpc.example.invalid/?api-key=" + rpcKey;
  // Invented words and repeated base58 zero symbols, not derived credentials.
  const word = "demowordzz" + String.fromCharCode(97 + n % 26);
  const words = Array<string>(12 + n % 13).fill(word).join(" ");
  const shortKeyShape = "1".repeat(32 + n % 13);
  const longKeyShape = "1".repeat(64 + n % 25);
  const inputs = [key, "Bearer " + token, webhook, rpc, words, shortKeyShape, longKeyShape];
  return {
    synthetic: true,
    inputs,
    sensitive: [...inputs, token, pathPart, queryPart, rpcKey, "/webhook/" + pathPart,
      "hook=" + queryPart, "api-key=" + rpcKey, word],
  };
}

function assertRedacted(output: string, sensitive: readonly string[]) {
  for (const value of sensitive) {
    assert.equal(output.includes(value), false, "diagnostic output must not include the synthetic sensitive value");
  }
}

const diagnosticEvents = [
  ["server", "request.start"], ["server", "request.end"],
  ["projection", "pipeline.start"], ["indexer", "pipeline.stage"],
  ["runner", "pipeline.quarantine"], ["projection", "pipeline.checkpoint"],
  ["projection", "pipeline.end"], ["scheduler", "pipeline.failure"],
  ["event-store", "store.write_failed"], ["label-store", "store.poisoned"],
  ["pipeline-store", "store.recovered"], ["telemetry", "store.read_failed"],
] as const;
const diagnosticLevels = ["debug", "info", "warn", "error"] as const;

function syntheticLogFields(input: string): Record<string, unknown> {
  const error = new Error(input, { cause: { synthetic: true, diagnostic: input } });
  error.stack = input;
  const fields = Object.fromEntries([
    "method", "route", "stage", "venue", "store", "operation", "outcome", "errorCode",
    "durationMs", "status", "count", "checkpointCount", "malformedRows", "conflicts", "rejectedRows",
    "apiKey", "authorization", "webhookUrl", "rpcUrl", "seedPhrase", "privateKey", "walletAddress",
    "requestId", "message", "email", "body", "address", "unrecognizedField",
  ].map(key => [key, input]));
  return {
    ...fields, synthetic: true,
    details: { ...fields, metadata: error, [input]: input },
    context: { synthetic: true, counts: { count: input, [input]: input } },
    fields: { synthetic: true, url: input },
    metadata: error,
    [input]: input,
  };
}

test("generated sensitive shapes are absent from every structured log event and both metric collectors", () => {
  fc.assert(fc.property(fc.nat(), n => {
    const corpus = syntheticSecretCorpus(n);
    const registry = createObservabilityMetrics();
    const legacy = createMetrics(8);
    for (const input of corpus.inputs) {
      const fields = syntheticLogFields(input);
      const sinkLines: string[] = [];
      // All known events, levels, and components pass through the one Logger.log entrypoint.
      for (const [component, event] of diagnosticEvents) {
        const logger = createLogger(component, { salt: "synthetic-salt-for-local-fixtures".repeat(2),
          now: () => 0, sink: line => sinkLines.push(line) });
        for (const level of diagnosticLevels) {
          withRequestId(input, () => logger.log(level, event, fields));
          const line = sinkLines.at(-1)!;
          assertRedacted(line, corpus.sensitive);
          const record = JSON.parse(line);
          assert.equal(record.event, event);
          assert.equal(record.level, level);
          assert.equal(record.component, component);
          assert.equal(record.fields.synthetic, true);
          assert.equal(record.fields.route, "<unmatched>");
          assert.equal(record.fields.errorCode, "[REDACTED]");
          assert.match(record.requestId, /^req-[0-9a-f]{24}$/);
        }
      }
      // Also try each open input position in the envelope, not just its structured fields.
      const logger = createLogger(input, { salt: "", sink: line => sinkLines.push(line),
        now: () => { throw new Error(input); } });
      withRequestId(input, () => logger.log(input as LogLevel, input, fields));
      assert.equal(sinkLines.length, diagnosticEvents.length * diagnosticLevels.length + 1);
      const line = sinkLines.at(-1)!;
      assertRedacted(line, corpus.sensitive);
      const record = JSON.parse(line);
      assert.equal(record.event, "[REDACTED]");
      assert.equal(record.level, "[REDACTED]");
      assert.equal(record.component, "[REDACTED]");
      assert.equal(record.time, null);

      registry.request(input, 404, 1);
      registry.pipeline(input, 1, input);
      registry.store(input, input);
      const requestRecord = { requestId: input, method: input, route: input,
        status: 404, durationMs: 1, at: NOW * 1_000 };
      legacy.record(requestRecord);
      assertRedacted(formatRecord(requestRecord), corpus.sensitive);
      assertRedacted(formatRecord({
        ...requestRecord, status: input, durationMs: input, at: input,
      } as unknown as RequestRecord), corpus.sensitive);
    }
    const count = corpus.inputs.length;
    const exposition = registry.exposition();
    assertRedacted(exposition, corpus.sensitive);
    assert.ok(exposition.includes('bark_http_requests_total{route="<unmatched>",status_class="4xx"} ' + count + "\n"));
    assert.ok(exposition.includes('bark_pipeline_events_total{stage="unknown",venue="unknown"} ' + count + "\n"));
    assert.ok(exposition.includes('bark_store_events_total{store="unknown",event="unknown"} ' + count + "\n"));
    assert.deepEqual(Object.keys(legacy.snapshot().byRoute), ["<unmatched>"]);
    assert.equal(legacy.snapshot().total, count);
    assertRedacted(JSON.stringify(legacy.snapshot()), corpus.sensitive);
  }), { seed: 560001, numRuns: 48 });
});

test("the built-in stderr log sink redacts the generated corpus before writing any line", () => {
  const corpora = fc.sample(fc.nat(), { seed: 560002, numRuns: 16 }).map(syntheticSecretCorpus);
  const child = spawnSync(process.execPath, ["--input-type=module", "-e",
    `import { readFileSync } from "node:fs";
     import { createLogger, withRequestId } from "@bark/telemetry";
     const fixtures = JSON.parse(readFileSync(0, "utf8"));
     const logger = createLogger("server", { salt: "", now: () => 0 });
     for (const fixture of fixtures) {
       for (const input of fixture.inputs) {
         withRequestId(input, () => logger.log("error", "request.end", {
           synthetic: true, route: input, errorCode: input, metadata: new Error(input),
           body: input, authorization: input, url: input, [input]: input,
         }));
       }
     }`],
    { input: JSON.stringify(corpora), encoding: "utf8", timeout: 5_000 });
  assert.equal(child.error, undefined);
  assert.equal(child.status, 0);
  assert.equal(child.stdout, "");
  for (const corpus of corpora) assertRedacted(child.stderr, corpus.sensitive);
  const lines = child.stderr.trimEnd().split("\n");
  assert.equal(lines.length, corpora.reduce((n, corpus) => n + corpus.inputs.length, 0));
  assert.ok(lines.every(line => JSON.parse(line).fields.synthetic === true));
});

test("generated secret-bearing diagnostics do not escape through HTTP failures, health or scheduler errors", async t => {
  await fc.assert(fc.asyncProperty(fc.nat(), async n => {
    const corpus = syntheticSecretCorpus(n);
    const text = corpus.inputs.join("\n");
    const error = Object.assign(new Error(text, { cause: { synthetic: true, diagnostic: text } }), { code: text });
    const h = harness(t, {
      indexer: { status: () => ({ running: true, runs: 1, failures: 1, consecutiveFailures: 1,
        lastRunAt: NOW * 1_000, lastSuccessAt: NOW * 1_000, nextDelayMs: 500,
        lastError: text, lastBatch: null }) },
    });
    h.store.tradeHistoryPage = () => { throw error; };
    const headers = { authorization: corpus.inputs[1]!, "x-request-id": corpus.inputs[0]! };
    // All URLs are local request fixtures; never issue a network request or use the bearer value.
    const notFound = await h.request(corpus.inputs[2]!, headers);
    assert.equal(notFound.status, 404);
    assert.equal(JSON.parse(notFound.payload).error.code, "not_found");
    const tradeFailure = await h.request("/trades?fixture=" + encodeURIComponent(text), headers);
    assert.equal(tradeFailure.status, 500);
    assert.deepEqual(JSON.parse(tradeFailure.payload).error, {
      code: "internal", message: "request failed", requestId: tradeFailure.headers["x-request-id"],
    });
    const unhealthy = await h.request("/health");
    assert.equal(unhealthy.status, 200);
    assert.equal(JSON.parse(unhealthy.payload).indexer.lastError, "internal");

    let notify!: (diagnostic: unknown) => void;
    const notice = new Promise<unknown>(resolve => { notify = resolve; });
    const scheduler = startScheduler({
      store: h.store, intervalMs: 1, source: "pumpfun", fetchBatch: async () => { throw error; },
      decode: () => [], sleep: () => new Promise(() => {}), onError: notify,
      logger: createLogger("scheduler", { sink: line => h.lines.push(line) }), metrics: h.observability,
    });
    try {
      const diagnostic = await notice;
      assert.ok(diagnostic instanceof Error);
      assert.equal(diagnostic.message, "indexer operation failed");
      assert.equal((diagnostic as NodeJS.ErrnoException).code, "internal");
      assert.equal(diagnostic.stack, undefined);
      assert.equal(diagnostic.cause, undefined);
      assert.equal(scheduler.status().lastError, "internal");
      const output = [notFound.payload, tradeFailure.payload, unhealthy.payload, String(diagnostic),
        JSON.stringify(diagnostic), scheduler.status().lastError, h.lines.join("\n"),
        h.observability.exposition()].join("\n");
      assertRedacted(output, corpus.sensitive);
      assert.deepEqual(h.records().filter(record => record.event === "request.end").map(record => record.fields.route),
        ["<unmatched>", "/trades", "/health"]);
      assert.ok(h.records().some(record => record.event === "pipeline.failure"));
    } finally { await scheduler.stop(); }
  }), { seed: 560003, numRuns: 32 });
});

test("AUD-028 both route metric collectors bound 10,000 generated distinct paths to templates only", () => {
  const registry = createObservabilityMetrics();
  const legacy = createMetrics(8);
  const random = fc.sample(fc.nat(), { seed: 560004, numRuns: 10_000 });
  const paths = random.map((value, i) => "/tokens/" + value.toString(36) + "-" + i + "/candles?fixture=" + value);
  assert.equal(new Set(paths).size, 10_000);
  for (const path of paths) {
    registry.request(path, 404, 2);
    legacy.record({ route: path, requestId: "req-1", method: "GET", status: 404, durationMs: 2, at: NOW * 1_000 });
  }
  const rawExposition = registry.exposition();
  assert.ok(rawExposition.includes('bark_http_requests_total{route="<unmatched>",status_class="4xx"} 10000\n'));
  assert.ok(rawExposition.includes('bark_http_request_duration_seconds_count{route="<unmatched>"} 10000\n'));
  const series = (exposition: string) => exposition.split("\n").filter(line => line.startsWith("bark_"));
  assert.equal(series(rawExposition).length, 15, "one status counter plus fourteen histogram series");
  assert.deepEqual(Object.keys(legacy.snapshot().byRoute), ["<unmatched>"]);
  assert.equal(legacy.snapshot().total, 10_000);
  assert.equal(legacy.snapshot().byRoute["<unmatched>"]?.latency.count, 8);

  const templates = [...new Set(ROUTES.map(route => route.path))];
  for (const route of templates) {
    registry.request(route, 200, 5);
    legacy.record({ route, requestId: "req-1", method: "GET", status: 200, durationMs: 5, at: NOW * 1_000 });
  }
  const expected = [...templates, "<unmatched>"].sort();
  const exposition = registry.exposition();
  const actualLabels = [...new Set([...exposition.matchAll(/route="([^"]+)"/g)].map(m => m[1]!))].sort();
  assert.deepEqual(actualLabels, expected);
  assert.deepEqual(Object.keys(legacy.snapshot().byRoute).sort(), expected);
  assert.equal(series(exposition).length, 15 * expected.length);
  assert.equal(legacy.snapshot().total, 10_000 + templates.length);
});

test("S115 admin scrape emits bounded observed ingest lag and view recency gauges", async t => {
  // The fixture is fully local; neither poll time nor event time stands in for a remote chain tip.
  let now = NOW;
  const h = harness(t, {
    now: () => now,
    indexer: { status: () => ({
      running: true, runs: 1, failures: 0, consecutiveFailures: 0,
      lastRunAt: NOW * 1_000 - 4000, lastSuccessAt: NOW * 1_000 - 4000,
      freshnessWindowMs: 30_000, nextDelayMs: 1000, lastError: null, lastBatch: null,
    }) },
    pipeline: { status: () => ({ state: "ok", lagSlots: 17, lastCheckpointAt: NOW * 1_000 - 9000 }) },
  }, "1");
  const health = h.store.healthObservation();
  h.store.healthObservation = () => ({
    ...health, events: 1, newestEventTime: NOW - 31, lastAppendedAt: NOW - 100,
  });
  const scrape = async () => {
    const response = await h.request("/metrics", authorization("admin"));
    assert.equal(response.status, 200);
    return response.payload;
  };
  const first = await scrape();
  assert.match(first, /^# TYPE bark_ingest_lag_slots gauge$/m);
  assert.match(first, /^# TYPE bark_view_freshness_age_seconds gauge$/m);
  assert.match(first, /^bark_ingest_lag_slots 17$/m);
  assert.match(first, /^bark_view_freshness_age_seconds\{view="journal-events"\} 31$/m);
  assert.match(first, /^bark_view_freshness_age_seconds\{view="indexer-cycle"\} 4$/m);
  assert.match(first, /^bark_view_freshness_age_seconds\{view="projection-checkpoint"\} 9$/m);
  now += 10;
  const second = await scrape();
  assert.match(second, /^bark_view_freshness_age_seconds\{view="journal-events"\} 41$/m);
  assert.match(second, /^bark_view_freshness_age_seconds\{view="indexer-cycle"\} 14$/m);
  assert.match(second, /^bark_view_freshness_age_seconds\{view="projection-checkpoint"\} 19$/m);
});

test("S115 gauge scrapes omit unavailable, unhealthy and future-dated evidence rather than cache a value", async t => {
  let unavailable = false;
  const h = harness(t, {
    indexer: { status: () => ({
      running: !unavailable, runs: 1, failures: 0, consecutiveFailures: 0,
      lastRunAt: NOW * 1_000, lastSuccessAt: NOW * 1_000,
      freshnessWindowMs: 30_000, nextDelayMs: 1000, lastError: null, lastBatch: null,
    }) },
    pipeline: { status: () => unavailable
      ? { state: "degraded", lagSlots: 0, lastCheckpointAt: NOW * 1_000 + 4000 }
      : { state: "ok", lagSlots: 0, lastCheckpointAt: NOW * 1_000 } },
  }, "1");
  const health = h.store.healthObservation();
  h.store.healthObservation = () => unavailable
    ? { ...health, events: 1, newestEventTime: NOW + 5, lastAppendedAt: NOW + 5 }
    : { ...health, events: 1, newestEventTime: NOW, lastAppendedAt: NOW };
  const first = (await h.request("/metrics", authorization("admin"))).payload;
  assert.match(first, /^bark_ingest_lag_slots 0$/m, "observed zero lag is a valid sample");
  assert.equal(first.split("\n").filter(line => line.startsWith("bark_view_freshness_age_seconds{")).length, 3);
  unavailable = true;
  const second = (await h.request("/metrics", authorization("admin"))).payload;
  assert.doesNotMatch(second, /^bark_ingest_lag_slots\b/m);
  assert.doesNotMatch(second, /^bark_view_freshness_age_seconds\b/m);
  const empty = harness(t, {}, "1");
  const emptyPayload = (await empty.request("/metrics", authorization("admin"))).payload;
  assert.doesNotMatch(emptyPayload, /^bark_(ingest_lag_slots|view_freshness_age_seconds)\b/m);
});
