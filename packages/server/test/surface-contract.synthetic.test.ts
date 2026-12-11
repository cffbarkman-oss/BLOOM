import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
  const dir = mkdtempSync(join(tmpdir(), "bark-read-unavailable-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"));
  store.tradeHistoryPage = () => { throw new Error("synthetic store read unavailable"); };
  const h = fixture(t, {
    store,
    sink: record => { records.push(record); },
  });
  const response = h.get("/trades");
  assert.equal(records[0]?.requestId, errorEnvelope(response, 500, "internal", "request failed"));
  assert.equal(records[0]?.route, "/trades");
  assert.equal(h.get("/health").status, 200);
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

test("AUD-017/063 trades cursor traverses distinct full legacy occurrences sharing their display ID", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-replay-cursor-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "events.synthetic.jsonl");
  const shared = {
    synthetic: true, id: "synthetic-shared:0", signature: "synthetic-shared", index: 0,
    kind: "trade", source: "pumpfun", slot: 3, transactionIndex: 1, blockTime: 1700000000,
    payload: { price: 1, baseSize: "2", quoteSize: "2" },
  };
  const other = { ...shared, source: "pumpswap" };
  const older = { ...shared, id: "synthetic-older:0", signature: "synthetic-older", slot: 2 };
  writeFileSync(path, [shared, other, older].map(row => JSON.stringify(row)).join("\n") + "\n");
  const h = fixture(t, { store: new FileEventStore(path) });
  const found = [];
  let cursor: string | undefined = undefined;
  for (const expected of ["synthetic-shared:pumpswap:trade:0", "synthetic-shared:pumpfun:trade:0", undefined]) {
    const response = h.get("/trades?limit=1" + (cursor === undefined ? "" : "&cursor=" + cursor));
    assert.equal(response.status, 200);
    const page = response.body as { items: typeof shared[]; nextCursor?: string };
    assert.equal(page.items.length, 1);
    found.push([page.items[0]?.id, page.items[0]?.source]);
    cursor = page.nextCursor;
    assert.equal(cursor, expected === undefined ? undefined : encodeCursor(expected, "/trades"));
  }
  assert.deepEqual(found, [["synthetic-shared:0", "pumpswap"], ["synthetic-shared:0", "pumpfun"], ["synthetic-older:0", "pumpfun"]]);
  const oldCursor = encodeCursor("synthetic-shared:0", "/trades");
  const restart = h.get("/trades?limit=1&cursor=" + oldCursor);
  assert.deepEqual((restart.body as { items: typeof shared[] }).items.map(row => row.source), ["pumpswap"]);
});

test("health and candle reports distinguish incomplete history and uncertain observed ordering", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-replay-health-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "events.synthetic.jsonl");
  const store = new FileEventStore(file);
  store.recordDecodeFailures([{ source: "pumpfun", signature: "synthetic-quarantined", slot: 1, reason: "decode-error", attempts: 3 }]);
  store.append([{
    id: "synthetic-observed:pumpfun:trade:0", signature: "synthetic-observed", source: "pumpfun",
    kind: "trade", slot: 2, index: 0, blockTime: 1700000000, mint: "synthetic-mint",
    payload: { baseSize: 2n, quoteSize: 2n, price: 1 },
  }]);
  const h = fixture(t, { store: new FileEventStore(file) });
  const health = h.get("/health");
  assert.equal(health.status, 200);
  const body = health.body as { status: string; history: { status: string; quarantined: number; unknownIntervals: unknown[]; orderingUncertain: boolean } };
  assert.equal(body.status, "degraded");
  assert.equal(body.history.status, "unknown");
  assert.equal(body.history.quarantined, 1);
  assert.deepEqual(body.history.unknownIntervals, [{ from: 1, to: 1, status: "unknown" }]);
  assert.equal(body.history.orderingUncertain, true);
  assert.ok(!JSON.stringify(body).includes("synthetic-quarantined"), "raw diagnostic identity remains private");
  const chart = h.get("/tokens/synthetic-mint/candles");
  assert.equal(chart.status, 200);
  assert.equal((chart.body as { orderingUncertain: boolean }).orderingUncertain, true);
});

function observedTrade(slot: number, blockTime: number) {
  const signature = "synthetic-health-" + slot;
  return {
    synthetic: true as const, id: signature + ":pumpfun:trade:0", signature,
    source: "pumpfun" as const, kind: "trade" as const, slot, index: 0, blockTime,
    mint: "synthetic-mint", payload: { baseSize: 1n, quoteSize: 1n, price: 1 },
  };
}

test("AUD-169: running read server observes ordinary appends and writer reopen", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-health-freshness-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "events.synthetic.jsonl");
  const reader = new FileEventStore(file);
  const h = fixture(t, { store: reader });
  const writer = new FileEventStore(file);
  assert.equal((h.get("/health").body as { events: number }).events, 0);
  writer.append([observedTrade(1, 100)]);
  const first = h.get("/trades");
  assert.equal(first.status, 200);
  assert.equal((first.body as { items: unknown[] }).items.length, 1);
  assert.equal((h.get("/health").body as { events: number }).events, 1);

  // No overlapping writes; a restart opens the persisted writer history.
  const reopenedWriter = new FileEventStore(file);
  reopenedWriter.append([observedTrade(2, 200)]);
  const health = h.get("/health");
  assert.equal(health.status, 200);
  assert.equal((health.body as { events: number }).events, 2);
  assert.equal((health.body as { lastEventAt: number }).lastEventAt, 200);
  assert.equal((h.get("/trades").body as { items: unknown[] }).items.length, 2);
});

test("AUD-169: loss of an observed event file is not silently reported as current", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-health-unavailable-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "events.synthetic.jsonl");
  new FileEventStore(file).append([observedTrade(1, 100)]);
  const h = fixture(t, { store: new FileEventStore(file) });
  assert.equal((h.get("/health").body as { status: string }).status, "ok");
  rmSync(file);
  const response = h.get("/health");
  assert.equal(response.status, 200);
  const body = response.body as {
    status: string; events: unknown; history: unknown; lastEventAt: unknown;
    lastAppendedAt: unknown; newestEventTime: unknown; components: { store: { state: string } };
  };
  assert.equal(body.status, "unknown");
  assert.equal(body.components.store.state, "stale-unknown");
  assert.equal(body.events, null);
  assert.equal(body.history, null);
  assert.equal(body.lastEventAt, null);
  assert.equal(body.lastAppendedAt, null);
  assert.equal(body.newestEventTime, null);
});

test("AUD-175: historical backfill preserves newest event time across append and reopen", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-health-recency-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "events.synthetic.jsonl");
  const store = new FileEventStore(file);
  const h = fixture(t, { store });
  function assertRecency(server: typeof h, events: number, appended: number, newest: number) {
    const response = server.get("/health");
    assert.equal(response.status, 200);
    const body = response.body as {
      events: number; lastEventAt: number; lastAppendedAt: number; newestEventTime: number;
    };
    assert.equal(body.events, events);
    assert.equal(body.lastEventAt, newest, "legacy field reflects newest event time");
    assert.equal(body.lastAppendedAt, appended);
    assert.equal(body.newestEventTime, newest);
  }
  store.append([observedTrade(2, 200)]);
  assertRecency(h, 1, 200, 200);
  store.append([observedTrade(1, 100)]);
  assertRecency(h, 2, 100, 200);
  assertRecency(fixture(t, { store: new FileEventStore(file) }), 2, 100, 200);
});
