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
  for (const target of ["", "https://example.invalid", "http://127.1",
    "http://127.0.0.1:65536", "http://127.0.0.1:0", "http://127.0.0.1\n", "http://127.0.0.1:8080/health",
    "http://127.0.0.1/?q=synthetic", "http://127.0.0.1/#synthetic",
    "http://synthetic@127.0.0.1:8080", "file:///tmp", "http://127.0.0.1.example.invalid", null]) {
    assert.throws(() => validateBaseUrl(target), /loopback origin/);
  }
});

test("synthetic probe accepts the localhost name but never asks a resolver for its address", async () => {
  assert.equal(validateBaseUrl("http://localhost"), "http://127.0.0.1");
  assert.equal(validateBaseUrl("http://localhost:8080/"), "http://127.0.0.1:8080");
  assert.equal(validateBaseUrl("https://localhost:8443"), "https://127.0.0.1:8443");
  const hosts = [];
  await runSyntheticCheck({
    baseUrl: "http://localhost:8090", now: clock(), wallNow: wallClock,
    fetchImpl: async url => { hosts.push(url.host); return sample(health); },
  });
  assert.deepEqual(hosts, ["127.0.0.1:8090", "127.0.0.1:8090", "127.0.0.1:8090"]);
});

test("synthetic probe target refusals make no request and carry only the fixed message", async () => {
  const user = ["synthetic-user", "synthetic-word"].join(":") + "@";
  const targets = [];
  for (const host of ["127.0.0.1", "[::1]", "localhost"]) {
    targets.push(
      "http://" + user + host, "http://synthetic-user@" + host + ":8080", "http://@" + host, "http://:@" + host,
      "http://" + host + "@example.invalid", "http://" + host + ":8080@example.invalid",
      "http://" + host + "\\@example.invalid", "http://" + host + ".example.invalid", "http://" + host + ".",
      "http://" + host + "?q=1", "http://" + host + "/?q=1", "http://" + host + "#x", "http://" + host + "/#x",
      "http://" + host + "/health", "http://" + host + "//", "http://" + host + "/..", "http://" + host + "/%2e",
      "http://" + host + ":", "http://" + host + ":0", "http://" + host + ":08080", "http://" + host + ":65536",
      "http://" + host + ":+80", "http://" + host + ":80:80", "http://" + host + ":8080\u0660",
      " http://" + host, "http://" + host + "\t", "http://" + host + "\n", "http://" + host + "\u00a0",
      "http://" + host + "\nhttp://" + host, "ht\ttp://" + host, "http://\t" + host,
      "ftp://" + host, "ws://" + host, "file://" + host, "http:" + host, "http:/" + host, "//" + host, host,
      "HTTP://" + host, "http:\\\\" + host,
    );
  }
  targets.push(
    "http://LOCALHOST", "http://localhost.localdomain", "http://sub.localhost", "http://xlocalhost",
    "http://127.0.0.2", "http://127.0.0.1.", "http://0.0.0.0", "http://[::]", "http://[::2]", "http://::1",
    "http://[::ffff:127.0.0.1]", "http://[0:0:0:0:0:0:0:1]", "http://[::1%25lo]", "http://2130706433",
    "http://0x7f.0.0.1", "http://0177.0.0.1", "http://127.0.0.01", "http://\uff11\uff12\uff17.0.0.1", "http://%31%32%37.0.0.1",
    "http://", "data:,x", undefined, 0, true, {}, ["http://127.0.0.1"], new URL("http://127.0.0.1"),
    Object("http://127.0.0.1"), { toString: () => "http://127.0.0.1" },
  );
  let calls = 0;
  for (const target of targets) {
    const refused = error => {
      assert.equal(error.message, "Synthetic check requires a literal HTTP(S) loopback origin", String(target));
      assert.equal(error.cause, undefined);
      return true;
    };
    assert.throws(() => validateBaseUrl(target), refused);
    // An undefined option means the documented default, not a refused target.
    if (target !== undefined)
      await assert.rejects(runSyntheticCheck({ baseUrl: target, fetchImpl: async () => { ++calls; } }), refused);
  }
  assert.equal(calls, 0);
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

/** Run one check whose three attempts all use the same transport. */
const outcomes = async fetchImpl => {
  const report = await runSyntheticCheck({ fetchImpl, now: clock(), wallNow: wallClock });
  return report.probes.map(probe => probe.outcome);
};
const every = outcome => [outcome, outcome, outcome];
const json = { "content-type": "application/json" };
/** A valid sentinel body for whichever route is asked for. */
const valid = url => ({ "/health": health, "/trades": trades, "/tokens/search": search })[url.pathname];

test("synthetic probe fails every redirect and every status other than 200 without a second request", async () => {
  const seen = [];
  for (const status of [201, 202, 204, 206, 300, 301, 302, 303, 304, 307, 308, 400, 401, 404, 429, 500, 503]) {
    const empty = [204, 304].includes(status);
    let cancelled = 0;
    assert.deepEqual(await outcomes(async url => {
      seen.push(url.href);
      const body = empty ? null : new ReadableStream({ cancel() { ++cancelled; } });
      return new Response(body, { status, headers: { ...json, location: "http://example.invalid/private" } });
    }), every("http-error"), String(status));
    assert.equal(cancelled, empty ? 0 : 3, "an unread body is discarded");
  }
  assert.equal(seen.length, 17 * 3);
  assert.ok(seen.every(href => href.startsWith(DEFAULT_BASE_URL + "/")));

  // A valid 200 body does not count when the transport reached it by a redirect.
  const reached = extra => async url => Object.defineProperties(sample(valid(url)),
    Object.fromEntries(Object.entries(extra(url)).map(([key, value]) => [key, { value }])));
  assert.deepEqual(await outcomes(reached(url => ({ url: url.href }))), every("ok"));
  assert.deepEqual(await outcomes(reached(url => ({ url: url.href, redirected: true }))), every("http-error"));
  assert.deepEqual(await outcomes(reached(() => ({ url: "http://example.invalid/health" }))), every("http-error"));
  assert.deepEqual(await outcomes(reached(() => ({ url: DEFAULT_BASE_URL + "/other" }))), every("http-error"));
  // Manual redirect mode reports an opaque response with status 0.
  assert.deepEqual(await outcomes(reached(() => ({ status: 0, type: "opaqueredirect" }))), every("http-error"));
});

test("synthetic probe accepts a body of exactly the byte cap, not one byte more", async () => {
  const cap = 64 * 1024;
  const sized = (size, headers = {}) => async url =>
    new Response(JSON.stringify(valid(url)).padEnd(size), { headers: { ...json, ...headers } });
  assert.deepEqual(await outcomes(sized(cap)), every("ok"));
  assert.deepEqual(await outcomes(sized(cap, { "content-length": String(cap) })), every("ok"));
  assert.deepEqual(await outcomes(sized(cap + 1)), every("invalid-body"));
  // The declared length is only an early refusal; the counted bytes decide.
  assert.deepEqual(await outcomes(sized(cap + 1, { "content-length": "2" })), every("invalid-body"));
  for (const declared of [String(cap + 1), "9".repeat(400), "-1", "1e3", "0x10", "2, 2", "synthetic"])
    assert.deepEqual(await outcomes(sized(0, { "content-length": declared })), every("invalid-body"), declared);
});

test("synthetic probe bounds a body of endless empty chunks and refuses chunks that are not bytes", async () => {
  let pulls = 0;
  let cancelled = 0;
  assert.deepEqual(await outcomes(async () => new Response(new ReadableStream({
    pull(controller) {
      // Stop far above the cap: an unbounded reader then fails here instead of hanging.
      if (++pulls > 5_000) controller.close();
      else controller.enqueue(new Uint8Array(0));
    },
    cancel() { ++cancelled; },
  }), { headers: json })), every("invalid-body"));
  assert.equal(cancelled, 3);
  assert.ok(pulls <= 3 * 1_030, String(pulls));
  for (const chunk of ["{}", 1, null, { byteLength: 1 }])
    assert.deepEqual(await outcomes(async () => ({
      status: 200, headers: new Headers(json),
      body: new ReadableStream({ start(controller) { controller.enqueue(chunk); controller.close(); } }),
    })), every("invalid-body"));
});

test("synthetic probe times out at three seconds when its transport ignores the abort", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const late = [];
  let cancelled = 0;
  const report = await runSyntheticCheck({
    now: clock(), wallNow: wallClock,
    fetchImpl: (url, { signal }) => {
      setImmediate(() => {
        t.mock.timers.tick(2_999);
        assert.equal(signal.aborted, false);
        t.mock.timers.tick(1);
        assert.equal(signal.aborted, true);
      });
      return new Promise((resolve, reject) => late.push({ resolve, reject }));
    },
  });
  assert.deepEqual(report.probes.map(probe => probe.outcome), every("timeout"));
  // Late answers are discarded unread, and a late failure is not an unhandled rejection.
  const body = () => new ReadableStream({ cancel() { ++cancelled; } });
  late[0].resolve(new Response(body(), { headers: json }));
  late[1].reject(new Error("private late diagnostic"));
  late[2].resolve(undefined);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cancelled, 1);
});

test("synthetic probe times out and cancels a body that stalls after its headers", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let cancelled = 0;
  assert.deepEqual(await outcomes(async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('{"status":"ok"')); },
    pull() { setImmediate(() => t.mock.timers.tick(3_000)); return new Promise(() => {}); },
    cancel() { ++cancelled; },
  }, { highWaterMark: 0 }), { headers: json })), every("timeout"));
  assert.equal(cancelled, 3);
});

test("synthetic probe reports an aborted transport as a timeout and clears finished deadlines", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.deepEqual(await outcomes((url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(new Error("private abort diagnostic")));
    setImmediate(() => t.mock.timers.tick(3_000));
  })), every("timeout"));
  const signals = [];
  assert.deepEqual(await outcomes(async (url, { signal }) => { signals.push(signal); return sample(valid(url)); }), every("ok"));
  t.mock.timers.tick(60_000);
  assert.deepEqual(signals.map(signal => signal.aborted), [false, false, false]);
});

test("synthetic probe output never contains a body, a target or an error from any failure path", async () => {
  const secret = "private-marker";
  const target = "http://127.0.0.1:18080";
  const fail = () => { throw new Error(secret + " " + target); };
  const badStream = extra => new ReadableStream({ cancel: fail, ...extra });
  const transports = {
    "synchronous throw": [fail, "transport-error"],
    "rejection with text": [async () => { throw secret; }, "transport-error"],
    "no response": [async () => undefined, "transport-error"],
    "throwing getter": [async () => ({ get status() { return fail(); } }), "transport-error"],
    "failed cancel": [async () => new Response(badStream(), { status: 500, statusText: secret }), "http-error"],
    "cancel that throws": [async () => ({ status: 500, body: { cancel: fail } }), "http-error"],
    "body error": [async () => new Response(badStream({ pull: fail }), { headers: json }), "invalid-body"],
    "text body": [async () => new Response(secret, { headers: json }), "invalid-body"],
    "wrong type": [async () => new Response(secret, { headers: { "content-type": secret } }), "invalid-body"],
    "extra fields": [async url => sample({ ...valid(url), note: secret, url: target }), "ok"],
  };
  for (const [name, [fetchImpl, expected]] of Object.entries(transports)) {
    const report = await runSyntheticCheck({ baseUrl: target, fetchImpl, now: clock(), wallNow: wallClock });
    assert.deepEqual(report.probes.map(probe => probe.outcome), every(expected), name);
    for (const text of [JSON.stringify(report), syntheticExposition(report)])
      assert.doesNotMatch(text, /private-marker|127\.0\.0\.1|18080|https?:/, name);
  }
});

const goodReport = () => ({
  synthetic: true,
  probes: paths.map(route => ({ synthetic: true, route, outcome: "ok", elapsedSeconds: 0.25, observedAtSeconds: 1_700_000_000 })),
});

test("synthetic exposition is a closed grammar of the four gauges with finite numbers", () => {
  const report = goodReport();
  report.probes[1] = { ...report.probes[1], outcome: "timeout", elapsedSeconds: 1e-7, body: "private-marker", url: DEFAULT_BASE_URL };
  report.probes[2] = { ...report.probes[2], elapsedSeconds: Number.MAX_VALUE, observedAtSeconds: null };
  report.error = new Error("private-marker");
  const lines = syntheticExposition(report).split("\n");
  assert.equal(lines.pop(), "");
  const samples = [];
  let family;
  for (const line of lines) {
    const help = /^# HELP (\w+) [\w ().;-]+$/.exec(line);
    const type = /^# TYPE (\w+) gauge$/.exec(line);
    const row = /^(\w+)\{route="([^"\\]+)",synthetic="true"\} (\S+)$/.exec(line);
    if (help) family = help[1];
    else if (type) assert.equal(type[1], family);
    else {
      assert.ok(row, line);
      assert.equal(row[1], family);
      assert.ok(paths.includes(row[2]) && Number.isFinite(Number(row[3])), line);
      samples.push([row[1], row[2], Number(row[3])]);
    }
  }
  const [success, duration, observed, timestamp] = SYNTHETIC_METRICS;
  assert.deepEqual(samples, [
    [success, "/health", 1], [success, "/trades", 0], [success, "/tokens/search", 1],
    [duration, "/health", 0.25], [duration, "/trades", 1e-7], [duration, "/tokens/search", Number.MAX_VALUE],
    [observed, "/health", 1], [observed, "/trades", 1], [observed, "/tokens/search", 1],
    [timestamp, "/health", 1_700_000_000], [timestamp, "/trades", 1_700_000_000],
  ]);
});

test("synthetic exposition refuses malformed reports with one fixed error", () => {
  const refused = (report, label) => assert.throws(() => syntheticExposition(report), error => {
    assert.equal(error.message, "Invalid synthetic probe report", label);
    assert.equal(error.cause, undefined);
    return true;
  }, label);
  const fail = () => { throw new Error("private-marker"); };
  for (const report of [undefined, null, 0, "private-marker", [], {}, { synthetic: true }, { synthetic: true, probes: {} },
    { synthetic: true, probes: [] }, { synthetic: true, probes: new Array(3) }, { synthetic: true, probes: [null, null, null] },
    { ...goodReport(), synthetic: "true" }, { ...goodReport(), probes: goodReport().probes.slice(1) },
    { ...goodReport(), probes: [...goodReport().probes, goodReport().probes[0]] },
    { ...goodReport(), probes: goodReport().probes.reverse() },
    { synthetic: true, get probes() { return fail(); } }]) refused(report, "report shape");
  const fields = {
    synthetic: [false, 1, "true", undefined],
    route: ["/other", '/health"} 1', undefined],
    outcome: ["private-marker", "OK", undefined, null],
    elapsedSeconds: [NaN, Infinity, -1, "1", 1n, undefined, "private-marker", { valueOf: () => 1 }],
    observedAtSeconds: [NaN, Infinity, 0, -1, 8_640_000_000_001, "1", 1n, undefined],
  };
  for (const [field, values] of Object.entries(fields)) {
    for (const value of values) {
      const report = goodReport();
      report.probes[2][field] = value;
      refused(report, field);
    }
    const report = goodReport();
    Object.defineProperty(report.probes[2], field, { get: fail });
    refused(report, field + " accessor");
  }
});

test("synthetic exposition prints only values it checked, even from changing accessors", () => {
  for (const [field, good] of Object.entries(goodReport().probes[0])) {
    const report = goodReport();
    let reads = 0;
    Object.defineProperty(report.probes[0], field, { get: () => ++reads === 1 ? good : "private-marker" });
    assert.equal(syntheticExposition(report), syntheticExposition(goodReport()), field);
    assert.equal(reads, 1, field);
  }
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
