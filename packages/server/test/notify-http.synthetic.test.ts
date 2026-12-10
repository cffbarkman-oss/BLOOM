import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import type { Server } from "node:http";
import type { ApiError, NotificationAcknowledgement, NotificationInboxPage } from "@bark/api";
import { KeyStore, hashKey, type Scope } from "@bark/auth";
import { NotificationEngine, type NotificationCategory } from "@bark/notify";
import { FileEventStore } from "@bark/runner";
import { createServer } from "../src/server.js";
import type { NotificationOptions, NotificationPrincipalBinding } from "../src/routes/notify/http.js";

const now = 1_800_000_000;
const path = "/notifications/inbox";
const actorA = "synthetic-notify-user-a";
const actorB = "synthetic-notify-user-b";
const credentials = ["writer", "reader", "other", "trade", "admin", "unbound"] as const;
type Actor = typeof credentials[number];
const credential = (actor: Actor) => "bk_synthetic-notify-http-fixture-" + actor;
const credentialId = (actor: Actor) => "synthetic-notify-credential-" + actor;

interface Reply<T> { status: number; headers: Record<string, string>; body: T }

/** Exercise the actual server listener, with in-memory streams and no sockets. */
function call<T = unknown>(server: Server, method: "GET" | "POST", url: string, actor?: Actor,
  body?: string, extra?: Record<string, string[]>): Promise<Reply<T>> {
  const headersDistinct: Record<string, string[]> = {
    ...(actor === undefined ? {} : { authorization: ["Bearer " + credential(actor)] }), ...extra,
  };
  const headers = Object.fromEntries(Object.entries(headersDistinct).map(([name, values]) => [name, values.join(", ")]));
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(body)]), {
    method, url, headers, headersDistinct, synthetic: true,
  });
  return new Promise((resolve, reject) => {
    let status = 0;
    let responseHeaders: Record<string, string> = {};
    const res = Object.assign(new EventEmitter(), {
      headersSent: false,
      writeHead(code: number, values: Record<string, string>) {
        status = code;
        responseHeaders = values;
        res.headersSent = true;
      },
      end(payload: string) {
        res.emit("finish");
        res.emit("close");
        resolve({ status, headers: responseHeaders, body: JSON.parse(payload) as T });
      },
      destroy() { reject(new Error("synthetic response closed")); },
    });
    server.emit("request", req, res);
  });
}

function setup(t: TestContext) {
  let time = now;
  const backend = new NotificationEngine({ synthetic: true, retentionSeconds: 300, dedupeWindowSeconds: 30, maxEntries: 100 });
  for (const [userId, category] of [[actorA, "claims"], [actorA, "launch"], [actorB, "support"]] as const) {
    backend.setPreference(userId, { category, channel: "in-app", enabled: true });
  }
  const ingest = (userId: string, kind: NotificationCategory, subjectId: string) => backend.ingest({
    synthetic: true, eventId: "synthetic-event-" + subjectId, kind, subjectId, recipientIds: [userId], observedAt: time,
  }, time);
  ingest(actorA, "claims", "synthetic-claim-project");
  ingest(actorA, "launch", "synthetic-launch-project");
  ingest(actorB, "support", "synthetic-other-case");
  const actorAItems = backend.listInbox(actorA, now);
  const actorBItems = backend.listInbox(actorB, now);
  assert.equal(actorAItems.length, 2);
  assert.equal(actorBItems.length, 1);
  const keys = new KeyStore(credentials.map(actor => ({
    id: credentialId(actor), hash: hashKey(credential(actor)), prefix: "synthetic",
    scopes: [actor === "trade" ? "trade" : actor === "admin" ? "admin" : "read"] satisfies Scope[],
    label: "synthetic in-process fixture", createdAt: now, expiresAt: null,
  })));
  const binding = (id: string): NotificationPrincipalBinding | null => {
    if (id === credentialId("writer")) return { userId: actorA, canWrite: true };
    if (id === credentialId("reader")) return { userId: actorA, canWrite: false };
    if (id === credentialId("other")) return { userId: actorB, canWrite: true };
    if (id === credentialId("trade") || id === credentialId("admin")) return { userId: actorA, canWrite: true };
    return null;
  };
  const options: NotificationOptions = { synthetic: true, backend, bind: binding };
  const dir = mkdtempSync(join(tmpdir(), "bark-notify-http-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"));
  const create = (notifications: NotificationOptions | undefined) => createServer({
    store, now: () => time, keys, logger: { log() {} }, ...(notifications === undefined ? {} : { notifications }),
  });
  return { synthetic: true, backend, options, create, actorAItems, actorBItems, advance: (seconds: number) => { time += seconds; } };
}

function assertError(reply: Reply<unknown>, status: number, code: ApiError["error"]["code"]) {
  assert.equal(reply.status, status);
  assert.equal(reply.headers["cache-control"], "no-store");
  assert.equal(reply.headers["WWW-Authenticate"], status === 401 ? "Bearer" : undefined);
  const error = (reply.body as ApiError).error;
  assert.equal(error.code, code);
  assert.equal(error.requestId, reply.headers["x-request-id"]);
  assert.deepEqual(Object.keys(error).sort(), ["code", "message", "requestId"]);
}

function read(server: Server, actor: Actor, suffix = "") {
  return call<NotificationInboxPage>(server, "GET", path + suffix, actor);
}
function ack(server: Server, actor: Actor, id: string) {
  return call<NotificationAcknowledgement>(server, "POST", path + "/" + id + "/ack", actor);
}

test("notification inbox requires exact read scope, trusted bound user and explicit synthetic service", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  for (const actor of ["trade", "admin", "unbound"] as const) {
    assertError(await read(server, actor), 403, "unauthorized");
    assertError(await ack(server, actor, h.actorAItems[0]!.id), 403, "unauthorized");
  }
  assertError(await call(server, "GET", path), 401, "unauthorized");
  assertError(await call(server, "GET", path, "reader", undefined, {
    authorization: ["Bearer " + credential("reader"), "Bearer " + credential("writer")],
  }), 401, "unauthorized");
  assertError(await read(h.create(undefined), "reader"), 501, "not_implemented");
  assertError(await ack(h.create(undefined), "writer", h.actorAItems[0]!.id), 501, "not_implemented");
  assert.equal((await read(server, "reader")).status, 200);
  const denied = h.create({ ...h.options, synthetic: false as unknown as true });
  assertError(await read(denied, "reader"), 501, "not_implemented");
  assertError(await ack(server, "reader", h.actorAItems[0]!.id), 403, "unauthorized");
});

test("inbox pagination is user-scoped and wire output excludes delivery/recipient metadata", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const first = await read(server, "reader", "?limit=1");
  assert.equal(first.status, 200);
  assert.equal(first.headers["cache-control"], "no-store");
  assert.equal(first.body.synthetic, true);
  assert.equal(first.body.items.length, 1);
  assert.ok(first.body.nextCursor);
  const continuation = "?limit=1&cursor=" + encodeURIComponent(first.body.nextCursor);
  const second = await read(server, "writer", continuation);
  assert.equal(second.status, 200, "same-user key rotation preserves pagination");
  assert.equal(second.body.items.length, 1);
  assert.equal(second.body.nextCursor, undefined);
  const items = [...first.body.items, ...second.body.items];
  assert.deepEqual(items.map(item => item.id), h.actorAItems.map(item => item.id));
  assertError(await read(server, "other", continuation), 400, "invalid_cursor");
  assert.deepEqual((await read(server, "other")).body.items.map(item => item.id), h.actorBItems.map(item => item.id));
  for (const item of items) {
    assert.deepEqual(Object.keys(item).sort(), ["acknowledgedAt", "body", "category", "createdAt", "href", "id", "synthetic", "title"]);
    assert.equal(item.synthetic, true);
  }
  const claim = items.find(item => item.category === "claims")!;
  assert.match(claim.body.toLowerCase(), /status changed/);
  assert.equal(claim.href, "/v1/views/r1/claims/synthetic-claim-project");
  assert.ok(!JSON.stringify(first.body).includes(actorA));
  assert.ok(!JSON.stringify(first.body).includes(actorB));
});

test("acknowledgement is idempotent by own notification; missing, other-user and expired items are unavailable", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const id = h.actorAItems[0]!.id;
  const otherId = h.actorBItems[0]!.id;
  assertError(await ack(server, "writer", otherId), 404, "not_found");
  assertError(await ack(server, "writer", "f".repeat(64)), 404, "not_found");
  assertError(await ack(server, "other", id), 404, "not_found");
  const first = await ack(server, "writer", id);
  assert.deepEqual(first.body, { synthetic: true, acknowledged: true, id, acknowledgedAt: now });
  assert.equal(first.headers["cache-control"], "no-store");
  h.advance(1);
  const replay = await ack(server, "writer", id);
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.body, first.body);
  assert.equal((await read(server, "reader")).body.items.find(item => item.id === id)?.acknowledgedAt, now);
  assert.equal((await read(server, "other")).body.items[0]?.acknowledgedAt, null);
  h.advance(300);
  assert.deepEqual((await read(server, "reader")).body.items, []);
  assertError(await ack(server, "writer", id), 404, "not_found");
});

test("invalid inbox request shapes and unexpected acknowledgement metadata do not change any item", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const id = h.actorAItems[0]!.id;
  for (const suffix of ["?limit=0", "?limit=201", "?limit=1&limit=2", "?userId=synthetic-other", "?q=synthetic"]) {
    assertError(await read(server, "reader", suffix), 400, "bad_request");
  }
  assertError(await read(server, "reader", "?cursor=example&cursor=other"), 400, "invalid_cursor");
  assertError(await read(server, "reader", "?cursor=not-a-cursor"), 400, "invalid_cursor");
  assertError(await call(server, "POST", path + "/" + id + "/ack", "writer", JSON.stringify({ userId: actorB })), 400, "bad_request");
  assertError(await call(server, "POST", path + "/" + id + "/ack", "writer", undefined,
    { "idempotency-key": ["synthetic-notify-key"] }), 400, "bad_request");
  assertError(await call(server, "POST", path + "/" + id + "/ack?timestamp=1", "writer"), 400, "bad_request");
  assertError(await ack(server, "writer", "not-an-id"), 400, "bad_request");
  assert.equal(h.backend.listInbox(actorA, now).find(item => item.id === id)?.acknowledgedAt, null);
});

test("notification access rechecks host binding and write grant", async t => {
  const h = setup(t);
  const id = h.actorAItems[0]!.id;
  for (const second of [null, { userId: actorB, canWrite: true }, { userId: actorA, canWrite: false }]) {
    let calls = 0;
    const server = h.create({ ...h.options, bind: () => calls++ === 0 ? { userId: actorA, canWrite: true } : second });
    assertError(await ack(server, "writer", id), 403, "unauthorized");
    assert.equal(calls, 2);
  }
  let calls = 0;
  const server = h.create({ ...h.options, bind: () => calls++ === 0 ? { userId: actorA, canWrite: true } : null });
  assertError(await read(server, "reader"), 403, "unauthorized");
  const unavailable = h.create({ ...h.options, bind() { throw new Error("synthetic private binding detail"); } });
  const response = await read(unavailable, "reader");
  assertError(response, 500, "internal");
  assert.ok(!JSON.stringify(response.body).includes("synthetic private binding detail"));
  assert.equal(h.backend.listInbox(actorA, now).find(item => item.id === id)?.acknowledgedAt, null);
});

// TODO(frontier: F14): Q05 policy-approved live inbox audience/retention; no real-purpose capability.
test.todo("qualified privacy, identity and retention approval for real-purpose notification inbox");

test("notification HTTP compliance withholds stale launch and social items before paging and acknowledgement", async t => {
  const priorProfile = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => { if (priorProfile === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = priorProfile; });
  process.env.BARK_FRONTIER_PROFILE = "test";
  const h = setup(t), server = h.create(h.options);
  h.backend.setPreference(actorA, { category: "social", channel: "in-app", enabled: true });
  h.backend.ingest({ synthetic: true, eventId: "synthetic-social-event", kind: "social", subjectId: "synthetic-social-profile",
    recipientIds: [actorA], observedAt: now }, now);
  const cached = h.backend.listInbox(actorA, now);
  const restricted = cached.filter(item => item.category === "launch" || item.category === "social");
  const claim = cached.find(item => item.category === "claims")!;
  assert.equal(restricted.length, 2);
  for (const profile of ["devnet", "localnet", "production", "unknown"]) {
    process.env.BARK_FRONTIER_PROFILE = profile;
    const filtered = await read(server, "reader", "?limit=1");
    assert.equal(filtered.status, 200);
    assert.deepEqual(filtered.body.items.map(item => item.id), [claim.id]);
    assert.equal(filtered.body.nextCursor, undefined);
    for (const item of restricted) assertError(await ack(server, "writer", item.id), 404, "not_found");
    assert.equal((await ack(server, "writer", claim.id)).status, 200);
    assert.equal((await read(server, "other")).body.items[0]?.category, "support");

    // Transport-owned current filtering is independent of a stale list from
    // the configured synthetic engine. A restricted ack cannot reach mutation.
    const currentList = h.backend.listInbox.bind(h.backend);
    const currentAck = h.backend.ackInbox.bind(h.backend);
    h.backend.listInbox = (userId, at) => userId === actorA ? cached : currentList(userId, at);
    h.backend.ackInbox = () => assert.fail("restricted acknowledgement reached backend");
    try {
      const result = await read(server, "reader", "?limit=1");
      assert.equal(result.status, 200);
      assert.deepEqual(result.body.items.map(item => item.id), [claim.id]);
      assert.equal(result.body.nextCursor, undefined);
      for (const item of restricted) assertError(await ack(server, "writer", item.id), 404, "not_found");
    } finally {
      h.backend.listInbox = currentList;
      h.backend.ackInbox = currentAck;
    }
    h.advance(60);
  }
});
