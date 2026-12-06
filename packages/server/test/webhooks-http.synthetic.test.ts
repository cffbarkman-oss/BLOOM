import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import type { ApiError, WebhookCreatedDto, WebhookDeliveryLogsDto, WebhookSubscriptionDto, WebhookSubscriptionListDto } from "@bark/api";
import { KeyStore, hashKey, type Scope } from "@bark/auth";
import { FileEventStore } from "@bark/runner";
import { WebhookService } from "@bark/webhooks";
import { createServer, type WebhookOptions, type WebhookPrincipalBinding } from "../src/index.js";

const now = 1_800_000_000;
const base = "/v1/webhooks/subscriptions";
const fixture = {
  synthetic: true, owner: "synthetic-webhook-owner", other: "synthetic-webhook-other",
  url: "https://receiver.example.invalid/hook", missing: "00000000-0000-4000-8000-000000000000",
} as const;
const actors = ["writer", "reader", "other", "unbound", "trade", "admin"] as const;
type Actor = typeof actors[number];
const credential = (actor: Actor) => "bk_synthetic-webhook-http-fixture-" + actor;

interface Reply<T> { status: number; headers: Record<string, string>; body: T }
/** In-memory HTTP listener: no network, no chain and no external receiver. */
function call<T = unknown>(server: Server, method: "GET" | "POST", path: string, actor?: Actor,
  body?: string, extra?: Record<string, string[]>): Promise<Reply<T>> {
  const headersDistinct: Record<string, string[]> = {
    ...(actor === undefined ? {} : { authorization: ["Bearer " + credential(actor)] }), ...extra,
  };
  const headers = Object.fromEntries(Object.entries(headersDistinct).map(([key, value]) => [key, value.join(", ")]));
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(body)]), {
    synthetic: true, method, url: path, headers, headersDistinct,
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
  let attempts = 0;
  const backend = new WebhookService({ synthetic: true, allows: () => true, transport: async () => {
    attempts++;
    return 204;
  } });
  const keys = new KeyStore(actors.map(actor => ({
    id: actor, hash: hashKey(credential(actor)), prefix: "synthetic", label: "synthetic HTTP fixture",
    scopes: [actor === "trade" ? "trade" : actor === "admin" ? "admin" : "read"] satisfies Scope[],
    createdAt: now, expiresAt: null,
  })));
  const bind = (id: string): WebhookPrincipalBinding | null => {
    if (id === "unbound") return null;
    return { ownerId: id === "other" ? fixture.other : fixture.owner, canWrite: id !== "reader" };
  };
  const options = { synthetic: true, backend, bind } satisfies WebhookOptions;
  const dir = mkdtempSync(join(tmpdir(), "bark-webhooks-http-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FileEventStore(join(dir, "events.synthetic.jsonl"));
  const create = (webhooks?: WebhookOptions) => createServer({ store, keys, now: () => now, logger: { log() {} },
    ...(webhooks === undefined ? {} : { webhooks }) });
  return { synthetic: true, backend, options, create, attempts: () => attempts };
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
const input = JSON.stringify({ url: fixture.url, scopes: ["alert.fired"] });

test("webhook HTTP management is default off and needs separate owner and write grants", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  assertError(await call(h.create(), "GET", base, "reader"), 501, "not_implemented");
  assertError(await call(h.create({ ...h.options, synthetic: false as unknown as true }), "POST", base + "/create", "writer", input), 501, "not_implemented");
  assertError(await call(server, "GET", base), 401, "unauthorized");
  assertError(await call(server, "GET", base, "reader", undefined, { authorization: ["Bearer " + credential("reader"), "Bearer " + credential("writer")] }), 401, "unauthorized");
  for (const actor of ["trade", "admin", "unbound"] as const) {
    assertError(await call(server, "GET", base, actor), 403, "unauthorized");
    assertError(await call(server, "POST", base + "/create", actor, input), 403, "unauthorized");
  }
  assertError(await call(server, "POST", base + "/create", "reader", input), 403, "unauthorized");
  assert.deepEqual((await call(server, "GET", base, "reader")).body, { synthetic: true, items: [] });
  assert.equal(h.attempts(), 0);
});

test("webhook HTTP CRUD isolates owners and reveals a signing secret only on create", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  const created = await call<WebhookCreatedDto>(server, "POST", base + "/create", "writer", input);
  assert.equal(created.status, 200);
  assert.equal(created.headers["cache-control"], "no-store");
  assert.equal(created.headers["referrer-policy"], "no-referrer");
  assert.equal(created.body.synthetic, true);
  assert.match(created.body.secret, /^[A-Za-z0-9_-]{43}$/);
  const row = created.body.subscription;
  assert.deepEqual(Object.keys(row).sort(), ["id", "scopes", "synthetic", "url"]);
  assert.equal(row.synthetic, true);
  const item = base + "/" + row.id;
  const list = await call<WebhookSubscriptionListDto>(server, "GET", base, "reader");
  assert.deepEqual(list.body.items, [row]);
  assert.deepEqual((await call(server, "GET", base, "other")).body, { synthetic: true, items: [] });
  for (const suffix of ["", "/deliveries"])
    assertError(await call(server, "GET", item + suffix, "other"), 404, "not_found");
  assertError(await call(server, "POST", item + "/update", "other", input), 404, "not_found");
  assertError(await call(server, "POST", item + "/delete", "other"), 404, "not_found");
  assertError(await call(server, "POST", item + "/delete", "reader"), 403, "unauthorized");
  assertError(await call(server, "POST", item + "/update", "reader", input), 403, "unauthorized");
  assert.deepEqual((await call(server, "GET", item, "reader")).body, row);
  const newInput = { url: "https://receiver.example.invalid/new", scopes: ["project.observed"] };
  const changed = await call<WebhookSubscriptionDto>(server, "POST", item + "/update", "writer", JSON.stringify(newInput));
  assert.equal(changed.status, 200);
  assert.deepEqual(changed.body, { ...row, ...newInput });
  const logs = await call<WebhookDeliveryLogsDto>(server, "GET", item + "/deliveries", "reader");
  assert.deepEqual(logs.body, { synthetic: true, items: [] });
  for (const reply of [list, changed, logs]) assert.ok(!JSON.stringify(reply.body).includes(created.body.secret));
  assert.deepEqual((await call(server, "POST", item + "/delete", "writer")).body, { synthetic: true, deleted: true, id: row.id });
  assertError(await call(server, "POST", item + "/delete", "writer"), 404, "not_found");
  assertError(await call(server, "GET", item + "/deliveries", "reader"), 404, "not_found");
  assert.deepEqual(h.backend.list(fixture.owner), []);
  assert.equal(h.attempts(), 0, "management requests never dispatch");
});

test("webhook HTTP logs include only bounded attempt metadata, never body or receiver content", async t => {
  const h = setup(t);
  const created = h.backend.create(fixture.owner, { url: fixture.url, scopes: ["alert.fired"] });
  const id = created.subscription.id;
  assert.equal(h.backend.enqueue({ synthetic: true, id: "synthetic-event",
    kind: "alert.fired", subjectId: "synthetic-hidden-subject", observedAt: now, recipientIds: [fixture.owner] }, now), 1);
  assert.equal(await h.backend.runDue(now), 1);
  const server = h.create(h.options);
  const response = await call<WebhookDeliveryLogsDto>(server, "GET", base + "/" + id + "/deliveries", "reader");
  assert.equal(response.status, 200);
  assert.equal(response.body.items.length, 1);
  const log = response.body.items[0]!;
  assert.deepEqual(Object.keys(log).sort(), ["at", "attempt", "deliveryId", "eventId", "kind", "outcome", "status", "synthetic"]);
  assert.equal(log.synthetic, true);
  assert.equal(log.status, 204);
  assert.equal(log.outcome, "delivered");
  assert.equal(log.eventId, "synthetic-event");
  const wire = JSON.stringify(response.body);
  for (const hidden of [fixture.owner, fixture.url, created.secret, "synthetic-hidden-subject"])
    assert.ok(!wire.includes(hidden));
  assertError(await call(server, "GET", base + "/" + id + "/deliveries", "other"), 404, "not_found");
});

test("webhook HTTP rejects undeclared metadata, mixed scopes and duplicate properties before mutation", async t => {
  const h = setup(t);
  const server = h.create(h.options);
  for (const body of [
    undefined, "null", "[]", "{}",
    JSON.stringify({ url: fixture.url, scopes: [] }),
    JSON.stringify({ url: fixture.url, scopes: ["alert.fired", "alert.fired"] }),
    JSON.stringify({ url: fixture.url, scopes: ["alert.fired", "order.executed"] }),
    JSON.stringify({ url: fixture.url, scopes: ["alert.fired"], ownerId: fixture.other }),
    JSON.stringify({ url: fixture.url, scopes: ["alert.fired"], synthetic: true }),
    JSON.stringify({ url: fixture.url, scopes: ["alert.fired"], payload: {} }),
    JSON.stringify({ url: "http://receiver.example.invalid/hook", scopes: ["alert.fired"] }),
    '{"url":"' + fixture.url + '","url":"' + fixture.url + '","scopes":["alert.fired"]}',
  ]) assertError(await call(server, "POST", base + "/create", "writer", body), 400, "bad_request");
  assertError(await call(server, "POST", base + "/create?mode=test", "writer", input), 400, "bad_request");
  assertError(await call(server, "POST", base + "/create", "writer", input, { "idempotency-key": ["synthetic-retry"] }), 400, "bad_request");
  assertError(await call(server, "GET", base, "reader", "{}"), 400, "bad_request");
  assertError(await call(server, "GET", base + "/not-a-uuid", "reader"), 400, "bad_request");
  assertError(await call(server, "GET", base + "/" + fixture.missing + "%0A", "reader"), 400, "bad_request");
  assertError(await call(server, "GET", base + "/" + fixture.missing, "reader"), 404, "not_found");
  assert.deepEqual(h.backend.list(fixture.owner), []);
  assert.equal(h.attempts(), 0);
});

test("webhook HTTP rechecks the current host grant after reading a body", async t => {
  const h = setup(t);
  let binds = 0;
  const server = h.create({ ...h.options, bind: () => ++binds === 1 ? { ownerId: fixture.owner, canWrite: true } : null });
  assertError(await call(server, "POST", base + "/create", "writer", input), 403, "unauthorized");
  assert.deepEqual(h.backend.list(fixture.owner), []);
  assert.equal(h.attempts(), 0);
});

test("webhook HTTP non-test profiles refuse an already configured backend", async t => {
  const h = setup(t);
  const row = h.backend.create(fixture.owner, { url: fixture.url, scopes: ["alert.fired"] }).subscription;
  const server = h.create(h.options);
  const previous = process.env.BARK_FRONTIER_PROFILE;
  t.after(() => { if (previous === undefined) delete process.env.BARK_FRONTIER_PROFILE; else process.env.BARK_FRONTIER_PROFILE = previous; });
  for (const profile of ["paper", "localnet", "devnet", "production", "unknown"]) {
    process.env.BARK_FRONTIER_PROFILE = profile;
    assertError(await call(server, "POST", base + "/create", "writer", input), 501, "compliance-pending");
    assertError(await call(server, "GET", base + "/" + row.id, "reader"), 501, "compliance-pending");
    assertError(await call(server, "GET", base + "/" + row.id + "/deliveries", "reader"), 501, "compliance-pending");
  }
  process.env.BARK_FRONTIER_PROFILE = "test";
  assert.deepEqual(h.backend.list(fixture.owner), [row]);
  assert.equal(h.attempts(), 0);
});
