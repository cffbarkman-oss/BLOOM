import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FileBucketStore, LIMIT_POLICY_V1, matchRoute, rateLimitHeaders, type Method } from "@bark/api";
import { FileEventStore } from "@bark/runner";
import { createRateLimiter, keySubject, principalSubject, type AbuseSignalRecord } from "../src/rate-limit.js";
import { createServer } from "../src/server.js";

const at = 1000;
const peerA = "192.0.2.1";
const peerB = "192.0.2.2";
const digestA = "a".repeat(64);
const digestB = "b".repeat(64);
function request(peer?: string): IncomingMessage {
  return { socket: { remoteAddress: peer }, headers: { "x-forwarded-for": peerB } } as unknown as IncomingMessage;
}
function route(method: Method, path: string) {
  const match = matchRoute(method, path);
  assert.ok(match);
  return match;
}

test("shared ceiling preserves its configured refill and retry delay", () => {
  const limiter = createRateLimiter(at);
  const max = LIMIT_POLICY_V1.global.max;
  for (let i = 0; i < max; i++) assert.equal(limiter.consumeGlobal(at).allowed, true);
  const denied = limiter.consumeGlobal(at + 5);
  assert.equal(denied.allowed, false);
  assert.equal(denied.remaining, 0);
  assert.equal(rateLimitHeaders(denied)["Retry-After"], "55");
  assert.equal(limiter.consumeGlobal(at - 1).allowed, false);
  const next = limiter.consumeGlobal(at + 60);
  assert.equal(next.allowed, true);
  assert.equal(next.remaining, max - 1);
  assert.equal(next.resetAt, at + 120);
});

test("route template, principal, credential and explicit IP budgets stay distinct", () => {
  const r1 = route("GET", "/social/profiles/synthetic-one");
  const r2 = route("GET", "/social/profiles/synthetic-two");
  const limiter = createRateLimiter(at, {
    ipRoutes: { "GET /social/profiles/:principalId": { max: 2, windowSeconds: 60 } },
    ipHash: address => address === peerA ? digestA : address === peerB ? digestB : null,
  });
  const principal = principalSubject("synthetic-caller");
  const key = keySubject("synthetic-caller");
  assert.equal(limiter.consumeRoute(r1, principal, at, request(peerA)).remaining, r1.route.rateLimit.max - 1);
  assert.equal(limiter.consumeRoute(r2, principal, at, request(peerA)).remaining, r1.route.rateLimit.max - 2);
  const denied = limiter.consumeRoute(r1, key, at + 1, request(peerA));
  assert.equal(denied.allowed, false);
  assert.equal(denied.limit, 2);
  assert.equal(denied.retryAfterSeconds, 59);
  // Different IP doesn't get a fresh principal or key bucket.
  assert.equal(limiter.consumeRoute(r2, key, at + 1, request(peerB)).remaining, r1.route.rateLimit.max - 2);
  assert.equal(limiter.consumeRoute(r2, principal, at + 1, request(peerB)).remaining, r1.route.rateLimit.max - 3);
  assert.throws(() => limiter.consumeRoute(r2, principal, at + 1, request()), /identity unavailable/);
  assert.throws(() => createRateLimiter(at, { ipRoutes: { "GET /health": { max: 1, windowSeconds: 60 } } }), /provider required/);
  assert.throws(() => createRateLimiter(at, { ipRoutes: { "GET /unknown": { max: 1, windowSeconds: 60 } }, ipHash: () => digestA }), /route policy/);
});

test("file-backed route quotas survive a limiter restart", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-quota-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "buckets.synthetic.json");
  const first = createRateLimiter(at, { store: new FileBucketStore(path) });
  const match = route("GET", "/v1/search");
  assert.equal(first.consumeGlobal(at).remaining, LIMIT_POLICY_V1.global.max - 1);
  assert.equal(first.consumeRoute(match, principalSubject("synthetic-caller"), at).remaining, 59);
  const reopened = createRateLimiter(at + 1, { store: new FileBucketStore(path) });
  assert.equal(reopened.consumeGlobal(at + 1).remaining, LIMIT_POLICY_V1.global.max - 2);
  const current = reopened.consumeRoute(match, principalSubject("synthetic-caller"), at + 1);
  assert.equal(current.remaining, 58);
  assert.equal(current.resetAt, at + 60);
});

test("abuse records require configured thresholds and never modify admission", () => {
  const records: AbuseSignalRecord[] = [];
  const limiter = createRateLimiter(at, {
    abuse: {
      "auth-failure": { threshold: 2, windowSeconds: 30, action: "flag-for-review" },
      "message-request-spam": { threshold: 2, windowSeconds: 30, action: "throttle" },
      "report-flooding": { threshold: 3, windowSeconds: 30, action: "flag-for-review" },
    },
    ipHash: address => address === peerA ? digestA : digestB,
    recordAbuse: record => records.push(record),
  });
  const principal = principalSubject("synthetic-caller");
  const complete = (method: Method, path: string, status: number, subject: ReturnType<typeof principalSubject> | null, when = at, address = peerA) => {
    const req = request(address);
    assert.equal(limiter.consumeRoute(route(method, path), subject, when, req).allowed, true);
    limiter.completed(req, status, when);
    limiter.completed(req, status, when); // completion is observed once
  };
  complete("GET", "/social/relations", 401, null);
  complete("GET", "/v1/search", 403, null, at, peerB);
  assert.equal(records.length, 0);
  complete("GET", "/notifications/inbox", 403, null);
  assert.deepEqual(records[0], {
    policyVersion: 1, kind: "auth-failure", action: "flag-for-review", subject: { kind: "ip-hash", id: digestA },
    route: "GET /notifications/inbox", observedAt: at, threshold: 2, windowSeconds: 30,
  });
  complete("GET", "/social/relations", 401, null);
  assert.equal(records.length, 1);
  complete("POST", "/social/dm/requests/send", 200, principal);
  complete("POST", "/social/dm/requests/send", 400, principal);
  assert.equal(records.length, 1);
  complete("POST", "/social/dm/requests/send", 200, principal);
  assert.equal(records[1]?.kind, "message-request-spam");
  assert.equal(records[1]?.action, "throttle");
  complete("POST", "/social/dm/requests/send", 200, principal);
  assert.equal(records.length, 2);
  for (const path of ["/social/rooms/reports/send", "/social/dm/reports/send", "/v1/moderation/reports"]) {
    complete("POST", path, 200, principal);
  }
  assert.equal(records[2]?.kind, "report-flooding");
  assert.deepEqual(records[2]?.subject, principal);
  complete("GET", "/v1/search", 401, null, at + 30);
  complete("GET", "/v1/search", 401, null, at + 30);
  assert.equal(records[3]?.kind, "auth-failure");
  assert.ok(records.every(record => Object.isFrozen(record) && Object.isFrozen(record.subject)));
  assert.ok(!JSON.stringify(records).includes(peerA));
});

test("unknown identity and unconfigured signal policy do not create abuse records", () => {
  const records: AbuseSignalRecord[] = [];
  const sink = (record: AbuseSignalRecord) => records.push(record);
  const match = route("GET", "/v1/search");
  const disabled = createRateLimiter(at, { recordAbuse: sink });
  const unknown = createRateLimiter(at, {
    abuse: { "auth-failure": { threshold: 1, windowSeconds: 60, action: "flag-for-review" } },
    recordAbuse: sink,
  });
  for (const limiter of [disabled, unknown]) {
    const req = request(peerA);
    assert.ok(limiter.consumeRoute(match, null, at, req).allowed);
    limiter.completed(req, 401, at);
  }
  assert.equal(records.length, 0);
  assert.throws(() => createRateLimiter(at, {
    abuse: { "auth-failure": { threshold: 0, windowSeconds: 60, action: "flag-for-review" } }, recordAbuse: sink,
  }), /rate policy/);
  assert.throws(() => createRateLimiter(at, {
    abuse: { "auth-failure": { threshold: 1, windowSeconds: 60, action: "flag-for-review" } },
  }), /sink required/);
});

test("completed HTTP denials emit private signals with no listener or network", async t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-rate-record-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const records: AbuseSignalRecord[] = [];
  const server = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")),
    now: () => at,
    rateLimits: {
      abuse: { "auth-failure": { threshold: 2, windowSeconds: 60, action: "throttle" } },
      ipHash: () => digestA,
      recordAbuse: async record => { records.push(record); throw new Error("observer unavailable"); },
    },
  });
  async function get(path: string) {
    const req = Object.assign(request(peerA), { method: "GET", url: path, headersDistinct: {} });
    return new Promise<{ status: number; headers: Record<string, string>; body: unknown }>(resolve => {
      let status = 0;
      let headers: Record<string, string> = {};
      const res = Object.assign(new EventEmitter(), {
        writeHead(code: number, values: Record<string, string>) { status = code; headers = values; },
        end(payload: string) { res.emit("finish"); res.emit("close"); resolve({ status, headers, body: JSON.parse(payload) }); },
      });
      server.emit("request", req, res);
    });
  }
  assert.equal((await get("/v1/search?private=synthetic")).status, 401);
  const second = await get("/notifications/inbox");
  assert.equal(second.status, 401);
  assert.equal(records.length, 1);
  assert.equal(records[0]?.route, "GET /notifications/inbox");
  assert.equal(records[0]?.subject.id, digestA);
  assert.ok(!JSON.stringify(second).includes(digestA));
  assert.equal((await get("/v1/search")).status, 401);
  assert.equal(records.length, 1);
});
