import assert from "node:assert/strict";
import { test } from "node:test";
import { createMetrics, formatRecord, type RequestRecord } from "../src/metrics.js";

function record(overrides: Partial<RequestRecord> = {}): RequestRecord {
  return {
    requestId: "req-1",
    method: "GET",
    route: "/health",
    status: 200,
    durationMs: 5,
    at: 1_700_000_000_000,
    ...overrides,
  };
}

test("metrics count requests and errors per route", () => {
  const metrics = createMetrics();
  metrics.record(record());
  metrics.record(record({ durationMs: 15 }));
  metrics.record(record({ status: 500 }));
  metrics.record(record({ route: "/trades", status: 404 }));

  const snapshot = metrics.snapshot();
  assert.equal(snapshot.total, 4);
  assert.equal(snapshot.errors, 2);
  assert.equal(snapshot.byRoute["/health"]?.count, 3);
  assert.equal(snapshot.byRoute["/health"]?.errors, 1);
  assert.equal(snapshot.byRoute["/trades"]?.count, 1);
});

test("metrics retain only registered route labels and one unmatched bucket", () => {
  const metrics = createMetrics(2);
  metrics.record(record());
  metrics.record(record({ route: "/tokens/:mint", status: 404 }));
  for (const route of ["/heath", "/trade", "/launch"]) {
    metrics.record(record({ route, status: 404 }));
  }

  const snapshot = metrics.snapshot();
  assert.deepEqual(Object.keys(snapshot.byRoute).sort(), ["/health", "/tokens/:mint", "<unmatched>"]);
  assert.equal(snapshot.total, 5);
  assert.equal(snapshot.errors, 4);
  assert.equal(snapshot.byRoute["<unmatched>"]?.count, 3);
  assert.equal(snapshot.byRoute["<unmatched>"]?.errors, 3);
  assert.equal(snapshot.byRoute["<unmatched>"]?.latency.count, 2);
});

test("percentiles come from the telemetry summary", () => {
  const metrics = createMetrics();
  for (const ms of [1, 2, 3, 4, 100]) metrics.record(record({ durationMs: ms }));
  const latency = metrics.snapshot().byRoute["/health"]?.latency;
  assert.equal(latency?.count, 5);
  assert.equal(latency?.p50, 3);
  assert.equal(latency?.p99, 100);
  assert.equal(latency?.max, 100);
});

test("the duration ring is bounded, so a long-running server does not leak", () => {
  const metrics = createMetrics(3);
  for (const ms of [1, 2, 3, 4, 5]) metrics.record(record({ durationMs: ms }));
  const latency = metrics.snapshot().byRoute["/health"]?.latency;
  assert.equal(latency?.count, 3);
  assert.equal(latency?.max, 5);
  assert.equal(latency?.min, 3);
});

test("the log line carries every field a grep would need", () => {
  const line = formatRecord(record({ method: "POST", route: "/orders", status: 401, durationMs: 7.6 }));
  assert.match(line, /method=POST/);
  assert.match(line, /route=\/orders/);
  assert.match(line, /status=401/);
  assert.match(line, /ms=8/);
  assert.match(line, /req=req-1/);
});
