import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { encodeCursor, MAX_CURSOR_LENGTH, type ApiError } from "@bark/api";
import { FileEventStore } from "@bark/runner";
import { createServer, type ServerOptions } from "../src/server.js";
import { createMetrics, type RequestRecord, UNMATCHED_ROUTE } from "../src/metrics.js";

/** In-memory legacy request fixture; no listener, socket, provider or external dependencies. */
function fixture(t: TestContext, options: Partial<ServerOptions> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "bark-surface-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const server = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")),
    now: () => 1_700_000_000,
    ...options,
  });
  return {
    synthetic: true,
    get(path: string | (() => string)) {
      let status = 0;
      let body: unknown;
      let headers: Record<string, string> = {};
      const response = Object.assign(new EventEmitter(), {
        headersSent: false,
        writeHead(code: number, values: Record<string, string>) {
          status = code;
          headers = values;
          response.headersSent = true;
        },
        end(payload: string) {
          body = JSON.parse(payload);
          response.emit("finish");
          response.emit("close");
        },
        destroy() {
          response.emit("close");
        },
      });
      server.emit("request", { method: "GET", get url() {
        return typeof path === "string" ? path : path();
      }, headers: {} }, response);
      return { status, headers, body };
    },
  };
}

function errorEnvelope(response: ReturnType<ReturnType<typeof fixture>["get"]>, status: number, code: string, message: string) {
  assert.equal(response.status, status);
  const body = response.body as ApiError;
  assert.deepEqual(Object.keys(body), ["error"]);
  assert.deepEqual(Object.keys(body.error).sort(), ["code", "message", "requestId"]);
  assert.equal(body.error.code, code);
  assert.equal(body.error.message, message);
  assert.ok(body.error.requestId.length > 0);
  assert.equal(response.headers["cache-control"], "no-store");
  return body.error.requestId;
}

test("a target is read once, and telemetry reuses the matched route template", t => {
  const records: RequestRecord[] = [];
  const h = fixture(t, { sink: record => { records.push(record); } });
  let reads = 0;
  const response = h.get(() => {
    reads++;
    return "/tokens/" + encodeURIComponent("synthetic token") + "/candles";
  });
  assert.equal(response.status, 200);
  assert.equal(reads, 1);
  assert.equal(records.length, 1);
  assert.equal(records[0]?.route, "/tokens/:mint/candles");
});

test("request-target acquisition failure is a typed bad request and leaves the server usable", t => {
  const records: RequestRecord[] = [];
  const h = fixture(t, { sink: record => { records.push(record); } });
  // Simulate a local input acquisition failure without sending malformed traffic.
  const response = h.get(() => { throw new Error("synthetic target unavailable"); });
  const id = errorEnvelope(response, 400, "bad_request", "invalid request");
  assert.equal(records[0]?.route, UNMATCHED_ROUTE);
  assert.equal(records[0]?.requestId, id);
  assert.equal(records[0]?.status, 400);
  assert.equal(h.get("/health").status, 200);
});

test("ordinary legacy read failure uses the shared public error envelope and request ID", t => {
  const records: RequestRecord[] = [];
  const h = fixture(t, {
    indexer: { status() { throw new Error("synthetic indexer read unavailable"); } },
    sink: record => { records.push(record); },
  });
  const response = h.get("/health");
  assert.equal(records[0]?.requestId, errorEnvelope(response, 500, "internal", "request failed"));
  assert.equal(records[0]?.route, "/health");
  assert.equal(h.get("/trades").status, 200);
});

test("metric and sink observer failures are isolated from responses and one another", async t => {
  const collector = createMetrics();
  let metricCalls = 0;
  let sinkCalls = 0;
  const h = fixture(t, {
    metrics: {
      record(record) {
        metricCalls++;
        if (metricCalls === 1) throw new Error("synthetic metrics unavailable");
        collector.record(record);
      },
      snapshot: () => collector.snapshot(),
    },
    sink() {
      sinkCalls++;
      if (sinkCalls === 1) throw new Error("synthetic sink unavailable");
      return Promise.reject(new Error("synthetic asynchronous sink unavailable"));
    },
  });
  assert.equal(h.get("/health").status, 200);
  assert.equal(h.get("/health").status, 200);
  await Promise.resolve();
  assert.equal(metricCalls, 2);
  assert.equal(sinkCalls, 2);
  assert.equal(collector.snapshot().total, 1, "a sink failure cannot discard a successful metric");
});

test("trades accepts a same-route stale cursor and rejects unrelated or invalid cursor representations", t => {
  const h = fixture(t);
  const stale = encodeCursor("synthetic-removed-item", "/trades");
  const other = encodeCursor("synthetic-discovery-item", "/launchpad/discovery");
  const valid = h.get("/trades?cursor=" + stale);
  assert.equal(valid.status, 200);
  assert.deepEqual(valid.body, { items: [] });
  for (const cursor of [other, "", "a".repeat(MAX_CURSOR_LENGTH + 1)]) {
    errorEnvelope(h.get("/trades?cursor=" + encodeURIComponent(cursor)), 400, "invalid_cursor", "invalid cursor");
  }
});
