import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import { InMemoryBucketStore } from "@bark/api";
import { FileEventStore } from "@bark/runner";
import { createRateLimiter } from "../src/rate-limit.js";
import { createServer, type ServerOptions } from "../src/server.js";

const securityHeaders = (headers: Record<string, string>) => {
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(headers["referrer-policy"], "no-referrer");
  assert.equal(headers["cross-origin-resource-policy"], "same-origin");
  assert.ok(headers["permissions-policy"]);
  assert.match(headers["content-security-policy"] ?? "", /frame-ancestors 'none'/);
};
function harness(t: TestContext, options: Partial<ServerOptions> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "bark-http-hardening-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const server = createServer({ store: new FileEventStore(join(dir, "events.synthetic.jsonl")),
    now: () => 1000, logger: { log() {} }, ...options });
  return {
    synthetic: true, server,
    request(method: string, url: string, headers: Record<string, string> = {}, stream = Readable.from([]), remoteAddress?: string) {
      const req = Object.assign(stream, { synthetic: true, method, url, headers },
        remoteAddress === undefined ? {} : { socket: { remoteAddress } });
      return new Promise<{ status: number; headers: Record<string, string>; payload: string }>(resolve => {
        let status = 0, responseHeaders: Record<string, string> = {};
        const res = Object.assign(new EventEmitter(), {
          headersSent: false, writableEnded: false, destroyed: false,
          writeHead(code: number, values: Record<string, string>) {
            assert.equal(res.writableEnded, false, "no additional headers after completion");
            status = code; responseHeaders = values; res.headersSent = true;
          },
          end(payload = "") {
            assert.equal(res.writableEnded, false, "no additional response after completion");
            res.writableEnded = true;
            res.emit("finish"); res.emit("close");
            resolve({ status, headers: responseHeaders, payload });
          },
          destroy() { res.destroyed = true; res.emit("close"); resolve({ status, headers: responseHeaders, payload: "" }); },
        });
        server.emit("request", req, res);
      });
    },
  };
}

test("S116 common security headers on public, denied and missing responses", async t => {
  const h = harness(t);
  for (const [path, status] of [["/health", 200], ["/orders/synthetic", 401], ["/missing", 404]] as const) {
    const response = await h.request("GET", path);
    assert.equal(response.status, status);
    securityHeaders(response.headers);
    assert.equal(response.headers["strict-transport-security"], undefined);
  }
});

test("S116 declared body byte limit applies before legacy dispatch", async t => {
  const h = harness(t);
  const result = await h.request("GET", "/health", { "content-length": String(64 * 1024 + 1) });
  assert.equal(result.status, 413);
  assert.equal(result.headers.connection, "close");
  securityHeaders(result.headers);
});

test("S116 server explicitly bounds header, request and idle time", t => {
  const { server } = harness(t);
  assert.equal(server.headersTimeout, 10_000);
  assert.equal(server.requestTimeout, 30_000);
  assert.equal(server.timeout, 10_000);
  assert.equal(server.keepAliveTimeout, 5_000);
});

test("S116 exact CORS origin and secure termination configuration apply to errors and preflights", async t => {
  const origin = "https://synthetic.example";
  const h = harness(t, { httpSecurity: { tlsTerminated: true,
    cors: { allowedOrigins: [origin], credentials: true } } });
  const allowed = await h.request("GET", "/health", { origin });
  securityHeaders(allowed.headers);
  assert.equal(allowed.headers["strict-transport-security"], "max-age=31536000");
  assert.equal(allowed.headers["access-control-allow-origin"], origin);
  assert.equal(allowed.headers["access-control-allow-credentials"], "true");
  const deniedOrigin = await h.request("GET", "/missing", { origin: "https://other.example" });
  securityHeaders(deniedOrigin.headers);
  assert.equal(deniedOrigin.headers["access-control-allow-origin"], undefined);
  assert.equal(deniedOrigin.headers["access-control-allow-credentials"], undefined);
  assert.equal(deniedOrigin.headers["strict-transport-security"], "max-age=31536000");
  const preflight = await h.request("OPTIONS", "/orders/synthetic", {
    origin, "access-control-request-method": "GET", "access-control-request-headers": "Authorization",
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.payload, "");
  assert.equal(preflight.headers["access-control-allow-methods"], "GET");
  assert.equal(preflight.headers["access-control-allow-headers"], "authorization");
  assert.equal(preflight.headers.vary, "Origin, Access-Control-Request-Method, Access-Control-Request-Headers");
  assert.equal(preflight.headers["cache-control"], "no-store");
  assert.equal(preflight.headers["access-control-max-age"], "600");
  securityHeaders(preflight.headers);
  // A successful preflight never authorizes the actual request.
  assert.equal((await h.request("GET", "/orders/synthetic", { origin })).status, 401);
  for (const [method, requestOrigin, status] of [["POST", origin, 405], ["GET", "https://other.example", 403]] as const) {
    const denied = await h.request("OPTIONS", "/orders/synthetic", { origin: requestOrigin, "access-control-request-method": method });
    assert.equal(denied.status, status);
    assert.equal(denied.headers["access-control-allow-methods"], undefined);
    assert.equal(denied.headers["access-control-max-age"], undefined);
    assert.equal(denied.headers["cache-control"], "no-store");
    securityHeaders(denied.headers);
  }
  const missing = await h.request("OPTIONS", "/missing", { origin, "access-control-request-method": "GET" });
  assert.equal(missing.status, 404);
  assert.equal(missing.headers["access-control-max-age"], undefined);
  const ambiguous = Object.assign(Readable.from([]), { headersDistinct: { origin: [origin, origin] } });
  const duplicate = await h.request("GET", "/health", { origin }, ambiguous);
  assert.equal(duplicate.headers["access-control-allow-origin"], undefined);
  const invalidHeaders = await h.request("OPTIONS", "/health", { origin, "access-control-request-method": "GET",
    "access-control-request-headers": "x-unconfigured" });
  assert.equal(invalidHeaders.status, 403);
  assert.equal(invalidHeaders.headers["access-control-allow-headers"], undefined);
  assert.equal(invalidHeaders.headers["access-control-max-age"], undefined);
});

test("S116 loopback default ignores forwarded TLS and grants no CORS access", async t => {
  const h = harness(t);
  const result = await h.request("GET", "/health", { origin: "https://synthetic.example", "x-forwarded-proto": "https" });
  assert.equal(result.headers["strict-transport-security"], undefined);
  assert.equal(result.headers["access-control-allow-origin"], undefined);
  assert.equal(result.headers["access-control-allow-credentials"], undefined);
});

test("S116 configuration may tighten but never remove transport bounds", t => {
  const { server } = harness(t, { httpLimits: { headerBytes: 2048, headersTimeoutMs: 100,
    requestTimeoutMs: 200, idleTimeoutMs: 50, keepAliveTimeoutMs: 50 } });
  const configured = server as unknown as { maxHeaderSize: number; connectionsCheckingInterval: number };
  assert.equal(configured.maxHeaderSize, 2048);
  assert.equal(configured.connectionsCheckingInterval, 100);
  assert.equal(server.maxHeadersCount, 0);
  assert.equal(server.headersTimeout, 100);
  assert.equal(server.requestTimeout, 200);
  assert.equal(server.timeout, 50);
  assert.equal(server.keepAliveTimeout, 50);
  for (const httpLimits of [{ bodyBytes: 0 }, { headerBytes: 99999 }, { requestTimeoutMs: Infinity }, { headersTimeoutMs: 10000, requestTimeoutMs: 10 }]) {
    assert.throws(() => harness(t, { httpLimits }), /Invalid HTTP/);
  }
});

test("S116 unexpected framed read body and unsupported Expect are denied without dispatch", async t => {
  const h = harness(t);
  const body = await h.request("GET", "/health", { "content-length": "2" }, Readable.from(["{}"]));
  assert.equal(body.status, 400);
  assert.equal(body.headers.connection, "close");
  const expectation = await h.request("GET", "/health", { expect: "100-continue" });
  assert.equal(expectation.status, 417);
  assert.equal(expectation.headers.connection, "close");
  securityHeaders(expectation.headers);
});

const ORIGIN = "https://synthetic.example";
const PEER_A = "192.0.2.10";
const PEER_B = "198.51.100.20";
const preflightHeaders = { origin: ORIGIN, "access-control-request-method": "GET" };
type Harness = ReturnType<typeof harness>;
const preflightFrom = (h: Harness, peer?: string, headers: Record<string, string> = preflightHeaders) =>
  h.request("OPTIONS", "/health", headers, Readable.from([]), peer);

test("S116 junk from one peer leaves other peers' preflights admitted", async t => {
  let clock = 1000;
  const h = harness(t, { now: () => clock, httpSecurity: { cors: { allowedOrigins: [ORIGIN] } } });
  // Wrong methods, unknown paths and OPTIONS that are not preflights keep the shared,
  // process-wide unmatched budget: 120 admitted, then 429 for every peer.
  const junk: Array<[string, string, Record<string, string>]> = [
    ["POST", "/health", {}], ["GET", "/missing", {}], ["OPTIONS", "/health", { origin: ORIGIN }],
    ["OPTIONS", "/health", { "access-control-request-method": "GET" }], ["OPTIONS", "/missing", {}],
  ];
  const statuses: number[] = [];
  for (let i = 0; i < 125; i++) {
    const [method, path, headers] = junk[i % junk.length]!;
    statuses.push((await h.request(method, path, headers, Readable.from([]), PEER_A)).status);
  }
  assert.deepEqual(statuses.slice(0, 120).filter(status => status === 429), []);
  assert.deepEqual(statuses.slice(120), [429, 429, 429, 429, 429]);
  assert.equal((await h.request("POST", "/health", {}, Readable.from([]), PEER_B)).status, 429);
  // An ambiguous Origin is not a preflight; it stays on the exhausted unmatched budget.
  const duplicateOrigin = Object.assign(Readable.from([]), { headersDistinct: { origin: [ORIGIN, ORIGIN] } });
  assert.equal((await h.request("OPTIONS", "/health", preflightHeaders, duplicateOrigin, PEER_A)).status, 429);

  const peerB = await preflightFrom(h, PEER_B);
  assert.equal(peerB.status, 204);
  assert.equal(peerB.headers["access-control-max-age"], "600");
  assert.equal(peerB.headers["RateLimit-Limit"], "120");
  assert.equal(peerB.headers["RateLimit-Remaining"], "119");
  // The junk sender's own preflight window is untouched as well.
  const peerA = await preflightFrom(h, PEER_A);
  assert.equal(peerA.status, 204);
  assert.equal(peerA.headers["RateLimit-Remaining"], "119");
  for (let i = 0; i < 119; i++) assert.equal((await preflightFrom(h, PEER_A)).status, 204);
  const limited = await preflightFrom(h, PEER_A);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers["RateLimit-Remaining"], "0");
  assert.ok(Number(limited.headers["Retry-After"]) > 0);
  assert.equal(limited.headers["access-control-allow-methods"], undefined);
  assert.equal(limited.headers["access-control-max-age"], undefined);
  securityHeaders(limited.headers);
  const stillAdmitted = await preflightFrom(h, PEER_B);
  assert.equal(stillAdmitted.status, 204);
  assert.equal(stillAdmitted.headers["RateLimit-Remaining"], "118");
  // Requests without a transport address share one window of their own.
  assert.equal((await preflightFrom(h)).headers["RateLimit-Remaining"], "119");
  assert.equal((await h.request("GET", "/health", {}, Readable.from([]), PEER_A)).status, 200);
  clock += 60;
  assert.equal((await preflightFrom(h, PEER_A)).status, 204);
  assert.equal((await h.request("POST", "/health", {}, Readable.from([]), PEER_A)).status, 405);
});

test("S116 preflight-shaped transport rejects stay 413/417 on the preflight window", async t => {
  const h = harness(t, { httpSecurity: { cors: { allowedOrigins: [ORIGIN] } } });
  for (let i = 0; i < 120; i++) await h.request("GET", "/missing", {}, Readable.from([]), PEER_A);
  assert.equal((await h.request("GET", "/missing", {}, Readable.from([]), PEER_A)).status, 429);
  const oversized = await preflightFrom(h, PEER_A, { ...preflightHeaders, "content-length": String(64 * 1024 + 1) });
  assert.equal(oversized.status, 413);
  assert.equal(oversized.headers.connection, "close");
  assert.equal(oversized.headers["RateLimit-Remaining"], "119");
  const expectation = await preflightFrom(h, PEER_A, { ...preflightHeaders, expect: "100-continue" });
  assert.equal(expectation.status, 417);
  assert.equal(expectation.headers["RateLimit-Remaining"], "118");
  assert.equal(expectation.headers["access-control-max-age"], undefined);
  securityHeaders(expectation.headers);
});

test("S116 preflights still spend the anonymous process-wide ceiling, refusals excepted", async t => {
  // A second limiter on the same bucket store spends the shared ceiling quickly; the
  // server under test then meets that ceiling through its own preflight path.
  const store = new InMemoryBucketStore();
  const h = harness(t, { httpSecurity: { cors: { allowedOrigins: [ORIGIN] } }, rateLimits: { store } });
  const other = createRateLimiter(1000, { store });
  const fromPeer = (n: number) => ({ socket: { remoteAddress: "203.0.113." + n } }) as unknown as IncomingMessage;
  // Peer 0's 30 refused preflights must not spend the shared 6,000 per minute.
  const peer0 = Array.from({ length: 150 }, () => other.consumePreflight(1000, fromPeer(0)).allowed);
  assert.deepEqual([peer0.filter(Boolean).length, peer0.slice(120).some(Boolean)], [120, false]);
  let admitted = 120;
  for (let n = 1; n < 50; n++) {
    for (let i = 0; i < (n === 49 ? 119 : 120); i++) admitted += other.consumePreflight(1000, fromPeer(n)).allowed ? 1 : 0;
  }
  assert.equal(admitted, 5_999);
  const last = await preflightFrom(h, PEER_A);
  assert.equal(last.status, 204);
  const overCeiling = await preflightFrom(h, PEER_B);
  assert.equal(overCeiling.status, 429);
  assert.equal(overCeiling.headers["access-control-max-age"], undefined);
  assert.equal((await h.request("GET", "/health")).status, 429);
});

test("S116 default preflight peers group IPv6 by /64 and mapped IPv4 by address", () => {
  const limiter = createRateLimiter(1000);
  const from = (remoteAddress: string) => ({ socket: { remoteAddress } }) as unknown as IncomingMessage;
  const remaining = (address: string) => limiter.consumePreflight(1000, from(address)).remaining;
  // Rotating inside one /64 (any spelling, zone ids too) stays one window.
  assert.deepEqual(["2001:db8:1:2::1", "2001:db8:1:2:ffff:ffff:ffff:ffff", "2001:0DB8:0001:0002:0:0:0:9",
    "2001:db8:1:2::a%eth0"].map(remaining), [119, 118, 117, 116]);
  // A neighbouring /64 is another peer.
  assert.equal(remaining("2001:db8:1:3::1"), 119);
  // An IPv4-mapped address is its IPv4 peer, in either spelling.
  assert.deepEqual(["192.0.2.77", "::ffff:192.0.2.77", "::ffff:c000:24d"].map(remaining), [119, 118, 117]);
  assert.equal(remaining("192.0.2.78"), 119);
  for (let i = 0; i < 116; i++) limiter.consumePreflight(1000, from("2001:db8:1:2::" + i.toString(16)));
  assert.equal(limiter.consumePreflight(1000, from("2001:db8:1:2:abcd::1")).allowed, false);
  assert.equal(limiter.consumePreflight(1000, from("2001:db8:1:3::2")).allowed, true);
});

test("S116 host IP hash and ipRoutes override tune the preflight window", async t => {
  const digest = (label: string) => createHash("sha256").update(label).digest("hex");
  // PEER_A and PEER_C are one host-defined peer; unknown addresses have no identity.
  const groups: Record<string, string> = { [PEER_A]: "group-1", "192.0.2.30": "group-1", [PEER_B]: "group-2" };
  const records: unknown[] = [];
  const h = harness(t, {
    httpSecurity: { cors: { allowedOrigins: [ORIGIN] } },
    rateLimits: {
      ipHash: address => { const group = groups[address]; if (!group) throw new Error("unmapped"); return digest(group); },
      ipRoutes: { "<preflight>": { max: 2, windowSeconds: 60 } },
      abuse: { "auth-failure": { threshold: 1, windowSeconds: 60, action: "flag-for-review" } },
      recordAbuse: record => { records.push(record); },
    },
  });
  for (const expected of [204, 204, 429]) assert.equal((await preflightFrom(h, PEER_A)).status, expected);
  assert.equal((await preflightFrom(h, "192.0.2.30")).status, 429);
  const other = await preflightFrom(h, PEER_B);
  assert.equal(other.status, 204);
  assert.equal(other.headers["RateLimit-Limit"], "2");
  // A host hash failure never falls back to the raw address: one shared window.
  for (const expected of [204, 204]) assert.equal((await preflightFrom(h, "192.0.2.40")).status, expected);
  assert.equal((await preflightFrom(h, "192.0.2.50")).status, 429);
  // A refused preflight is still observed with the host digest, now under its own route key.
  const refused = await preflightFrom(h, PEER_B, { origin: "https://other.example", "access-control-request-method": "GET" });
  assert.equal(refused.status, 403);
  assert.deepEqual(records.map(record => {
    const { route, subject } = record as { route: string; subject: unknown };
    return { route, subject };
  }), [{ route: "<preflight>", subject: { kind: "ip-hash", id: digest("group-2") } }]);

  for (const [rateLimits, message] of [
    [{ ipRoutes: { "<preflight>": { max: 2, windowSeconds: 60 } } }, /IP hash provider required/],
    [{ ipHash: digest, ipRoutes: { "<preflight>": { max: 0, windowSeconds: 60 } } }, /Invalid rate policy/],
    [{ ipHash: digest, ipRoutes: { "<preflights>": { max: 2, windowSeconds: 60 } } }, /Invalid IP route policy/],
  ] as const) assert.throws(() => harness(t, { rateLimits }), message);
});

test("S116 parser-level error events yield only fixed public headers and diagnostic text", t => {
  const { server } = harness(t, { httpSecurity: { tlsTerminated: true } });
  for (const [code, status] of [["HPE_HEADER_OVERFLOW", 431], ["ERR_HTTP_REQUEST_TIMEOUT", 408], ["OTHER", 400]] as const) {
    let reply = "";
    const socket = { destroyed: false, writable: true, end(text: string) { reply = text; }, destroy() { assert.fail("expected a safe terminal response"); } };
    server.emit("clientError", Object.assign(new Error("synthetic internal diagnostic"), { code }), socket);
    const [head, body] = reply.split("\r\n\r\n");
    assert.match(head!, new RegExp("^HTTP/1.1 " + status + " "));
    const fields = Object.fromEntries(head!.split("\r\n").slice(1).map(line => line.split(": ", 2)));
    securityHeaders(fields);
    assert.equal(fields.connection, "close");
    assert.equal(fields["strict-transport-security"], "max-age=31536000");
    assert.equal(fields["access-control-allow-origin"], undefined);
    assert.equal(fields["content-length"], String(Buffer.byteLength(body!)));
    assert.equal(JSON.parse(body!).error.requestId, fields["x-request-id"]);
    assert.ok(!reply.includes("synthetic internal diagnostic"));
  }
});

test("S116 absolute response deadline ignores late asynchronous port completion", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const noRecord = () => null;
  const { InMemoryIdempotencyStore } = await import("../src/routes/launchpad/idempotency.js");
  const h = harness(t, {
    httpLimits: { headersTimeoutMs: 20, requestTimeoutMs: 50 },
    launchpad: {
      identity: { authenticate: () => ({
        principalId: "synthetic-principal", account: { mode: "paper", id: "synthetic-account" },
        beneficiaryId: "synthetic-beneficiary", scopes: ["launchpad:read"],
      }) },
      ports: {
        createDraft: noRecord, readDraft: noRecord, readQuote: noRecord, readLifecycle: noRecord,
        readClaimStatus: noRecord, listReceipts: noRecord,
        async listDiscovery() { entered(); await gate; return null; },
      },
      idempotency: new InMemoryIdempotencyStore(),
    },
  });
  const pending = h.request("GET", "/launchpad/discovery?mode=paper&commitment=finalized");
  await started;
  t.mock.timers.tick(50);
  const response = await pending;
  assert.equal(response.status, 408);
  assert.equal(response.headers.connection, "close");
  assert.equal(JSON.parse(response.payload).error.message, "request timed out");
  securityHeaders(response.headers);
  release();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal((await h.request("GET", "/health")).status, 200);
});

test("S116 shared body reader honors a tighter per-server cap and prevents late body dispatch", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const noRecord = () => null;
  let calls = 0;
  const { InMemoryIdempotencyStore } = await import("../src/routes/launchpad/idempotency.js");
  const h = harness(t, {
    httpLimits: { bodyBytes: 8, headersTimeoutMs: 20, requestTimeoutMs: 50 },
    launchpad: {
      identity: { authenticate: () => ({
        principalId: "synthetic-principal", account: { mode: "paper", id: "synthetic-account" },
        beneficiaryId: "synthetic-beneficiary", scopes: ["launchpad:read"],
      }) },
      ports: {
        createDraft: noRecord, readDraft: noRecord, readQuote: noRecord, readLifecycle: noRecord,
        readClaimStatus: noRecord, listReceipts: noRecord, listDiscovery() { calls++; return null; },
      },
      idempotency: new InMemoryIdempotencyStore(),
    },
  });
  const path = "/launchpad/discovery?mode=paper&commitment=finalized";
  const oversized = await h.request("GET", path, {}, Readable.from([Buffer.from("12345"), Buffer.from("6789")]));
  assert.equal(oversized.status, 413);
  assert.equal(oversized.headers.connection, "close");
  securityHeaders(oversized.headers);
  assert.equal(calls, 0);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const stream = Readable.from((async function* () { await gate; })());
  const pending = h.request("GET", path, {}, stream);
  t.mock.timers.tick(50);
  assert.equal((await pending).status, 408);
  release();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(calls, 0);
  assert.equal((await h.request("GET", path)).status, 404);
  assert.equal(calls, 1);
});

test("S116 localhost parser enforces the configured header byte bound", async t => {
  const { server } = harness(t, { httpLimits: { headerBytes: 1024 } });
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = "http://127.0.0.1:" + address.port + "/health";
  const response = await fetch(url, { headers: { "x-synthetic-label": "a".repeat(1024) } });
  assert.equal(response.status, 431);
  const body = await response.json() as { error: { code: string; requestId: string; message: string } };
  assert.equal(body.error.code, "bad_request");
  assert.equal(body.error.message, "request headers too large");
  assert.equal(body.error.requestId, response.headers.get("x-request-id"));
  assert.equal(response.headers.get("connection"), "close");
  const fields: Record<string, string> = {};
  response.headers.forEach((value, name) => { fields[name] = value; });
  securityHeaders(fields);
  assert.equal((await fetch(url)).status, 200);
});
