import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileEventStore } from "@bark/runner";
import { createServer } from "@bark/server";
import { test } from "node:test";
import { ROUTES } from "@bark/api";
import {
  SYNTHETIC_PROBE_ROUTES, SYNTHETIC_METRICS, SYNTHETIC_MINT, DEFAULT_BASE_URL,
  validateBaseUrl, runSyntheticCheck, syntheticExposition,
} from "./synthetic-check.mjs";

const paths = ["/health", "/trades", "/tokens/search"];
const sample = (body, options = {}) => new Response(JSON.stringify({ synthetic: true, ...body }), {
  status: 200, headers: { "content-type": "application/json; charset=utf-8" }, ...options,
});
const health = { status: "ok", components: { synthetic: true, store: { synthetic: true, state: "ok" } } };
const trades = { items: [] };
const search = { query: SYNTHETIC_MINT, results: [], total: 0 };
const wallClock = () => 1_700_000_000_000;
const clock = () => {
  let tick = 0;
  return () => (tick += 100);
};

test("synthetic probe routes are registered public GET reads, with exact bounded sentinel requests", async () => {
  assert.deepEqual(SYNTHETIC_PROBE_ROUTES, paths);
  for (const path of paths) {
    const spec = ROUTES.find(route => route.path === path && route.method === "GET");
    assert.equal(spec?.auth, "none");
  }
  const calls = [];
  const results = await runSyntheticCheck({
    fetchImpl: async (url, opts) => {
      calls.push({ url: String(url), opts });
      return sample([health, trades, search][calls.length - 1]);
    },
    now: clock(), wallNow: wallClock,
  });
  assert.deepEqual(calls.map(call => call.url), [
    DEFAULT_BASE_URL + "/health",
    DEFAULT_BASE_URL + "/trades?mint=" + SYNTHETIC_MINT + "&limit=1",
    DEFAULT_BASE_URL + "/tokens/search?q=" + SYNTHETIC_MINT + "&limit=1",
  ]);
  for (const { opts } of calls) {
    assert.equal(opts.method, "GET");
    assert.equal(opts.redirect, "error");
    assert.equal(opts.credentials, "omit");
    assert.equal(opts.headers["x-bark-synthetic"], "true");
    assert.equal(opts.headers.authorization, undefined);
    assert.ok(opts.signal instanceof AbortSignal);
  }
  assert.deepEqual(results, {
    synthetic: true,
    probes: paths.map(route => ({ synthetic: true, route, outcome: "ok", elapsedSeconds: 0.1, observedAtSeconds: 1_700_000_000 })),
  });
});

test("synthetic probe can use explicit literal loopback origin only; credentials and ambiguous targets rejected", () => {
  assert.equal(validateBaseUrl("http://127.0.0.1:8090/"), "http://127.0.0.1:8090");
  assert.equal(validateBaseUrl("https://[::1]:8090"), "https://[::1]:8090");
  assert.equal(validateBaseUrl("http://127.0.0.1/"), "http://127.0.0.1");
  for (const target of ["", "https://example.invalid", "http://localhost:8080", "http://127.1",
    "http://127.0.0.1:65536", "http://127.0.0.1:0", "http://127.0.0.1\n", "http://127.0.0.1:8080/health",
    "http://127.0.0.1/?q=synthetic", "http://127.0.0.1/#synthetic",
    "http://synthetic@127.0.0.1:8080", "file:///tmp", "http://127.0.0.1.example.invalid", null]) {
    assert.throws(() => validateBaseUrl(target), /loopback origin/);
  }
});

test("synthetic closed result validation rejects HTTP errors, degraded health, malformed/stale/non-sentinel reads", async () => {
  for (const [expected, responses] of [
    [["health-not-ok", "http-error", "invalid-body"], [
      sample({ ...health, status: "unknown" }), sample(trades, { status: 503 }), sample({ ...search, query: "other" }),
    ]],
    [["health-not-ok", "invalid-body", "invalid-body"], [
      sample({ ...health, status: "degraded" }), sample({ ...trades, stale: true }), sample({ ...search, results: [{ synthetic: true, mint: "other" }] }),
    ]],
    [["invalid-body", "invalid-body", "invalid-body"], [
      sample({ status: "ok" }), sample({ items: [{ synthetic: false, mint: SYNTHETIC_MINT, kind: "trade" }] }),
      sample({ ...search, total: null }),
    ]],
  ]) {
    let call = 0;
    const report = await runSyntheticCheck({ fetchImpl: async () => responses[call++], now: clock(), wallNow: wallClock });
    assert.deepEqual(report.probes.map(probe => probe.outcome), expected);
    assert.ok(report.probes.every(probe => probe.synthetic === true));
  }
});

test("synthetic probe distinguishes transport failure from observed response failures and bounds response size", async () => {
  let call = 0;
  const long = new Response("x".repeat(64 * 1024 + 1), { headers: { "content-type": "application/json" } });
  const report = await runSyntheticCheck({
    fetchImpl: async () => {
      ++call;
      if (call === 1) throw new Error("private diagnostic must not escape");
      if (call === 2) return long;
      return new Response("<html>not JSON</html>", { headers: { "content-type": "text/html" } });
    },
    now: clock(), wallNow: wallClock,
  });
  assert.equal(call, 3);
  assert.deepEqual(report.probes.map(probe => probe.outcome), ["transport-error", "invalid-body", "invalid-body"]);
  assert.doesNotMatch(JSON.stringify(report), /private diagnostic|html|not escape/);
});

test("synthetic probe cancels a body once it exceeds the byte cap and never emits the body", async () => {
  let cancelled = false;
  const stream = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(32769)); },
    cancel() { cancelled = true; },
  });
  let call = 0;
  const report = await runSyntheticCheck({
    fetchImpl: async () => [
      new Response(stream, { headers: { "content-type": "application/json" } }),
      sample(trades), sample(search),
    ][call++],
    now: clock(), wallNow: wallClock,
  });
  assert.equal(report.probes[0].outcome, "invalid-body");
  assert.equal(cancelled, true);
});

test("synthetic probe emits only fixed synthetic route gauges; invalid elapsed clocks are absent, never zero", async () => {
  let call = 0;
  const readings = [10, 20, 10, 5, NaN, 50];
  const report = await runSyntheticCheck({
    fetchImpl: async () => [sample(health), sample(trades, { status: 503 }), sample(search)][call++],
    now: () => readings.shift(), wallNow: wallClock,
  });
  assert.deepEqual(report.probes.map(probe => probe.elapsedSeconds), [0.01, null, null]);
  const metrics = syntheticExposition(report);
  assert.deepEqual([...new Set(metrics.split("\n").filter(line => line && !line.startsWith("#")).map(line => line.split("{")[0]))].sort(),
    [...SYNTHETIC_METRICS].sort());
  assert.match(metrics, /bark_synthetic_probe_success\{route="\/health",synthetic="true"\} 1\n/);
  assert.match(metrics, /bark_synthetic_probe_success\{route="\/trades",synthetic="true"\} 0\n/);
  assert.match(metrics, /bark_synthetic_probe_observed_timestamp_seconds\{route="\/health",synthetic="true"\} 1700000000\n/);
  assert.match(metrics, /bark_synthetic_probe_duration_seconds\{route="\/health",synthetic="true"\} 0.01\n/);
  assert.doesNotMatch(metrics, /duration_seconds\{route="\/(trades|tokens\/search)"/);
  assert.ok(metrics.split("\n").filter(line => line && !line.startsWith("#")).every(line =>
    /\{route="\/(health|trades|tokens\/search)",synthetic="true"\}/.test(line)));
  const invalidWallTimes = [Infinity, -1, 1.5, 0, 8_640_000_000_000_001, NaN, undefined, "1700000000000"];
  for (const wallTime of invalidWallTimes) {
    let call = 0;
    const unknownTimestamp = await runSyntheticCheck({
      fetchImpl: async () => [sample(health), sample(trades), sample(search)][call++],
      now: clock(), wallNow: () => wallTime,
    });
    assert.ok(unknownTimestamp.probes.every(probe => probe.observedAtSeconds === null));
    assert.doesNotMatch(syntheticExposition(unknownTimestamp), /bark_synthetic_probe_observed_timestamp_seconds\{/);
  }
  assert.throws(() => syntheticExposition({ ...report, synthetic: false }));
  assert.throws(() => syntheticExposition({ ...report, probes: report.probes.map(probe => ({ ...probe, route: "private arbitrary route" })) }));
});

test("synthetic probe entrypoint refuses disabled or invalid configuration before any request", () => {
  for (const env of [
    { BARK_SYNTHETIC_CHECK: "0" },
    { BARK_SYNTHETIC_CHECK: "1", BARK_SYNTHETIC_BASE_URL: "https://example.invalid" },
  ]) {
    const result = spawnSync(process.execPath, ["scripts/synthetic-check.mjs"], { env, encoding: "utf8", timeout: 2000 });
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.doesNotMatch(result.stderr, /example.invalid|127.0.0.1/);
  }
});

test("synthetic probe exercises actual health, trades and search contracts in process without sockets", async t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-slo-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const logger = { log() {} };
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"), { logger });
  const server = createServer({ store, logger, now: () => 1_700_000_000 });
  // Substitute HTTP transport, not read-model handlers. This intentionally
  // does not assert synthetic labels in legacy DTOs that have no such field.
  const rawBodies = [];
  async function request(address, options) {
    let payload;
    let responseOptions;
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200, headersSent: false, headers: {},
      setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
      writeHead(statusCode, headers) {
        this.statusCode = statusCode;
        Object.assign(this.headers, headers);
        this.headersSent = true;
      },
      end(body) {
        this.emit("finish");
        this.emit("close");
        payload = body;
        responseOptions = { status: this.statusCode, headers: this.headers };
        rawBodies.push({ synthetic: true, body: JSON.parse(body) });
      },
      destroy() { this.emit("close"); },
    });
    server.emit("request", { method: options.method, url: address.pathname + address.search, headers: options.headers }, res);
    assert.ok(responseOptions);
    return new Response(payload, responseOptions);
  }
  assert.ok((await runSyntheticCheck({ fetchImpl: request, now: clock(), wallNow: wallClock })).probes.every(probe => probe.outcome === "ok"));
  assert.deepEqual(rawBodies[1].body.items, []);
  assert.deepEqual(rawBodies[2].body.results, []);
  const signature = "synthetic-slo-trade-observation";
  store.append([{
    synthetic: true, id: signature + ":bark:trade:0", signature, kind: "trade",
    mint: SYNTHETIC_MINT, source: "bark", slot: 1, transactionIndex: 0, index: 0,
    blockTime: 1_699_999_999,
    payload: { synthetic: true, baseSize: 1n, quoteSize: 1n, quoteMint: "synthetic-quote", quoteDecimals: 6, price: 1 },
  }]);
  const observed = await runSyntheticCheck({ fetchImpl: request, now: clock(), wallNow: wallClock });
  assert.deepEqual(observed.probes.map(probe => probe.outcome), ["ok", "ok", "invalid-body"],
    "unlabeled derived search DTO cannot be admitted as synthetic data");
  assert.equal(rawBodies[4].body.items[0].synthetic, true);
  assert.equal(rawBodies[4].body.items[0].mint, SYNTHETIC_MINT);
  assert.equal(rawBodies[5].body.results[0].mint, SYNTHETIC_MINT);
  assert.equal(rawBodies[5].body.results[0].synthetic, undefined);
});
