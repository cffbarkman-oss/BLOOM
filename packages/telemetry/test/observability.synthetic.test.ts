import assert from "node:assert/strict";
import { test } from "node:test";
import { ROUTES } from "@bark/api";
import {
  createLogger, createObservabilityMetrics, currentRequestId, newRequestId, withRequestId,
  FRESHNESS_VIEWS, OBSERVABILITY_METRICS, renderOperationalHealthMetrics,
  type LogLevel,
} from "../src/index.js";

const SYNTHETIC = {
  synthetic: true,
  key: "sk_synthetic-not-a-real-credential",
  // Deliberately not a mnemonic or a key. Detector sees a word-shaped run.
  seed: Array(12).fill("fakeword").join(" "),
  auth: "Bearer bk_synthetic-not-a-real-key",
  uri: "https://fake-user:fake-password@example.invalid/private",
  webhook: "/webhook/synthetic-hook-path",
  wallet: "A".repeat(32),
  body: "synthetic private message content",
  dynamicKey: "synthetic-user-identifier",
};
const salt = "synthetic-test-only-salt-a".repeat(2);
const otherSalt = "synthetic-test-only-salt-b".repeat(2);

test("structured log retains fixed metadata and removes secret-bearing data before any sink", () => {
  const lines: string[] = [];
  const logger = createLogger("server", { sink: line => lines.push(line), salt, now: () => 0 });
  const requestId = newRequestId();
  withRequestId(requestId, () => logger.log("info", "request.end", {
    synthetic: SYNTHETIC.synthetic, route: "/tokens/:mint", method: "GET", status: 401,
    durationMs: 12, errorCode: "unauthorized", outcome: "finished",
    apiKey: SYNTHETIC.key, seedPhrase: SYNTHETIC.seed, authorization: SYNTHETIC.auth,
    url: SYNTHETIC.uri, webhookPath: SYNTHETIC.webhook, body: SYNTHETIC.body,
    walletAssociation: SYNTHETIC.wallet,
    [SYNTHETIC.dynamicKey]: SYNTHETIC.key,
    metadata: {
      private_key: SYNTHETIC.key, headers: { authorization: SYNTHETIC.auth },
      request_body: { text: SYNTHETIC.body }, path: SYNTHETIC.webhook,
      address: SYNTHETIC.wallet, note: SYNTHETIC.body,
    },
  }));
  assert.equal(lines.length, 1);
  const line = lines[0]!;
  for (const secret of Object.values(SYNTHETIC).filter((v): v is string => typeof v === "string")) {
    assert.ok(!line.includes(secret), "synthetic corpus must never appear in a sink");
  }
  const record = JSON.parse(line);
  assert.deepEqual({
    level: record.level, time: record.time, component: record.component,
    requestId: record.requestId, event: record.event,
  }, { level: "info", time: "1970-01-01T00:00:00.000Z", component: "server", requestId, event: "request.end" });
  assert.equal(record.fields.route, "/tokens/:mint");
  assert.equal(record.fields.method, "GET");
  assert.equal(record.fields.status, 401);
  assert.equal(record.fields.errorCode, "unauthorized");
  assert.equal(record.fields.durationMs, 12);
  assert.equal(record.fields.sensitive, "[REDACTED]");
  assert.match(record.fields.walletAssociation, /^wallet:[0-9a-f]{64}$/);
  assert.equal(record.fields.metadata.sensitive, "[REDACTED]");
  assert.equal(record.fields.metadata.omitted, 1);
});

test("every textual envelope and structured field is bounded and fails closed on synthetic secret input", () => {
  const lines: string[] = [];
  for (const secret of Object.values(SYNTHETIC).filter((v): v is string => typeof v === "string")) {
    const logger = createLogger(secret, { sink: line => lines.push(line), now: () => NaN, salt: "" });
    withRequestId(secret, () => logger.log(secret as LogLevel, secret, {
      method: secret, route: secret, stage: secret, venue: secret, store: secret,
      operation: secret, errorCode: secret, outcome: secret, status: secret,
      durationMs: secret, count: secret, requestId: secret, wallet: secret,
      details: { body: secret, [secret]: secret }, [secret]: secret,
    }));
    const line = lines.at(-1)!;
    assert.ok(!line.includes(secret));
    const record = JSON.parse(line);
    assert.equal(record.level, "[REDACTED]");
    assert.equal(record.component, "[REDACTED]");
    assert.equal(record.event, "[REDACTED]");
    assert.equal(record.time, null);
    assert.match(record.requestId, /^req-[0-9a-f]{24}$/);
    assert.equal(record.fields.route, "<unmatched>");
    assert.equal(record.fields.walletAssociation, "[REDACTED]");
  }
  assert.equal(lines.length, 8);
});

test("wallet pseudonym is deployment-scoped and omitted without a configured salt", () => {
  const log = (s: string) => {
    let line = "";
    createLogger("telemetry", { sink: value => { line = value; }, salt: s })
      .log("info", "request.start", { wallet: SYNTHETIC.wallet });
    assert.ok(!line.includes(SYNTHETIC.wallet));
    assert.ok(!line.includes(salt));
    return JSON.parse(line).fields.walletAssociation as string;
  };
  const a = log(salt);
  assert.match(a, /^wallet:[0-9a-f]{64}$/);
  assert.equal(a, log(salt));
  assert.notEqual(a, log(otherSalt));
  assert.equal(log(""), "[REDACTED]");
  assert.equal(log("too-short"), "[REDACTED]");
});

test("logger tolerates cycles, accessors, proxies, malformed data and throwing/rejecting sinks", async () => {
  let accessed = false;
  const hostile: Record<string, unknown> = {
    get metadata() { accessed = true; throw new Error(SYNTHETIC.body); },
    details: new Proxy({}, { ownKeys() { accessed = true; throw new Error(SYNTHETIC.body); } }),
    count: Number.POSITIVE_INFINITY,
  };
  hostile.context = hostile;
  let line = "";
  const logger = createLogger("server", { sink: value => { line = value; }, now: () => { throw new Error(SYNTHETIC.body); } });
  assert.doesNotThrow(() => logger.log("info", "request.start", hostile));
  assert.equal(accessed, false);
  assert.equal(JSON.parse(line).time, null);
  assert.equal(JSON.parse(line).fields.context, "[REDACTED]");
  assert.equal(JSON.parse(line).fields.count, "[REDACTED]");
  assert.ok(!line.includes(SYNTHETIC.body));
  for (const sink of [
    () => { throw new Error(SYNTHETIC.body); },
    () => Promise.reject(new Error(SYNTHETIC.body)),
  ]) assert.doesNotThrow(() => createLogger("server", { sink }).log("warn", "request.end", {}));
  await Promise.resolve();
});

test("request context propagates across async work and isolates concurrent requests", async () => {
  const lines: string[] = [];
  const logger = createLogger("projection", { sink: line => lines.push(line) });
  const ids = [newRequestId(), newRequestId()];
  assert.notEqual(ids[0], ids[1]);
  assert.equal(currentRequestId(), null);
  await Promise.all(ids.map(id => withRequestId(id, async () => {
    await Promise.resolve();
    assert.equal(currentRequestId(), id);
    logger.log("info", "pipeline.stage", { stage: "decoded", count: 2, venue: "pumpfun" });
  })));
  assert.deepEqual(lines.map(line => JSON.parse(line).requestId).sort(), [...ids].sort());
  assert.equal(currentRequestId(), null);
});

test("Prometheus counters and histogram are correctly cumulative with fixed units", () => {
  const registry = createObservabilityMetrics();
  registry.request("/health", 200, 5);
  registry.request("/health", 503, 600);
  registry.request("/health", 200, 100);
  registry.pipeline("decoded", 2, "pumpfun");
  registry.pipeline("decoded", 3, "pumpfun");
  registry.store("event", "poisoned");
  const exposition = registry.exposition();
  assert.match(exposition, /# TYPE bark_http_request_duration_seconds histogram/);
  assert.ok(exposition.includes('bark_http_requests_total{route="/health",status_class="2xx"} 2\n'));
  assert.ok(exposition.includes('bark_http_requests_total{route="/health",status_class="5xx"} 1\n'));
  assert.ok(exposition.includes('bark_http_request_duration_seconds_bucket{route="/health",le="0.005"} 1\n'));
  assert.ok(exposition.includes('bark_http_request_duration_seconds_bucket{route="/health",le="0.1"} 2\n'));
  assert.ok(exposition.includes('bark_http_request_duration_seconds_bucket{route="/health",le="+Inf"} 3\n'));
  assert.ok(exposition.includes('bark_http_request_duration_seconds_count{route="/health"} 3\n'));
  const sum = Number(exposition.match(/bark_http_request_duration_seconds_sum\{route="\/health"\} (.+)/)?.[1]);
  assert.ok(Math.abs(sum - 0.705) < 1e-10);
  assert.ok(exposition.includes('bark_pipeline_events_total{stage="decoded",venue="pumpfun"} 5\n'));
  assert.ok(exposition.includes('bark_store_events_total{store="event",event="poisoned"} 1\n'));
});

test("unbounded raw paths, venue names and user identifiers cannot create metric series", () => {
  const registry = createObservabilityMetrics();
  for (let i = 0; i < 5_000; i++) {
    const user = SYNTHETIC.wallet + "-" + i;
    registry.request("/tokens/" + user, 404, 1);
    registry.pipeline(user, 1, user);
    registry.store(user, user);
  }
  const exposition = registry.exposition();
  assert.ok(!exposition.includes(SYNTHETIC.wallet));
  assert.ok(exposition.includes('bark_http_requests_total{route="<unmatched>",status_class="4xx"} 5000\n'));
  assert.ok(exposition.includes('bark_pipeline_events_total{stage="unknown",venue="unknown"} 5000\n'));
  assert.ok(exposition.includes('bark_store_events_total{store="unknown",event="unknown"} 5000\n'));
  assert.equal(exposition.split("\n").filter(line => line.startsWith("bark_")).length, 17);
  for (const route of ROUTES) registry.request(route.path, 200, 10);
  const routeLabels = new Set([...registry.exposition().matchAll(/route="([^"]+)"/g)].map(m => m[1]));
  assert.equal(routeLabels.size, new Set(ROUTES.map(r => r.path)).size + 1);
});

test("wallet salt defaults to deployment environment without exposing its value", () => {
  const before = process.env.BARK_LOG_WALLET_SALT;
  try {
    process.env.BARK_LOG_WALLET_SALT = salt;
    let line = "";
    createLogger("telemetry", { sink: value => { line = value; } }).log("info", "request.start", { wallet: SYNTHETIC.wallet });
    assert.match(JSON.parse(line).fields.walletAssociation, /^wallet:[0-9a-f]{64}$/);
    assert.ok(!line.includes(salt));
  } finally {
    if (before === undefined) delete process.env.BARK_LOG_WALLET_SALT;
    else process.env.BARK_LOG_WALLET_SALT = before;
  }
});

test("S115 health metric registry emits only fixed view names and rejects invalid numeric samples", () => {
  const fixture = {
    synthetic: true as const, ingestLagSlots: Number.NaN,
    viewAgeSeconds: {
      "journal-events": 0, "indexer-cycle": -1, "projection-checkpoint": Number.POSITIVE_INFINITY,
      "synthetic-secret-view": 42,
    },
  };
  const text = renderOperationalHealthMetrics(fixture);
  assert.deepEqual(FRESHNESS_VIEWS, ["journal-events", "indexer-cycle", "projection-checkpoint"]);
  assert.match(text, /^# TYPE bark_ingest_lag_slots gauge$/m);
  assert.match(text, /^# TYPE bark_view_freshness_age_seconds gauge$/m);
  assert.deepEqual(text.split("\n").filter(line => line.startsWith("bark_")),
    [`${OBSERVABILITY_METRICS.viewAgeSeconds}{view="journal-events"} 0`]);
  assert.doesNotMatch(text, /synthetic-secret-view|NaN|Infinity/);
});
