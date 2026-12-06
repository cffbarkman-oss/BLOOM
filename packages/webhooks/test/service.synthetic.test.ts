import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { test } from "node:test";
import { WebhookService, WebhookInputError } from "../src/service.js";
import { signWebhook, verifyWebhookSignature } from "../src/signatures.js";
import type { WebhookEvent } from "../src/types.js";
import type { WebhookRequest } from "../src/transport.js";

const input = { url: "https://receiver.example/events", scopes: ["project.observed"] as const };
const event: WebhookEvent = { synthetic: true, id: "observation-one", kind: "project.observed", subjectId: "project-one", observedAt: 10, recipientIds: ["alice"] };

test("subscription CRUD is owner-scoped and the secret is shown only at creation", () => {
  const service = new WebhookService({ synthetic: true });
  const { subscription, secret } = service.create("alice", input);
  assert.match(secret, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(service.create("alice", input).secret, secret);
  assert.deepEqual(service.get("alice", subscription.id), subscription);
  assert.deepEqual(Object.keys(subscription).sort(), ["id", "scopes", "synthetic", "url"]);
  assert.equal(JSON.stringify(service.list("alice")).includes(secret), false);
  assert.deepEqual(service.list("bob"), []);
  assert.equal(service.get("bob", subscription.id), null);
  assert.equal(service.logs("bob", subscription.id), null);
  assert.equal(service.update("bob", subscription.id, input), null);
  assert.equal(service.delete("bob", subscription.id), false);
  const changed = service.update("alice", subscription.id, { url: input.url, scopes: ["alert.fired"] });
  assert.deepEqual(changed?.scopes, ["alert.fired"]);
  assert.equal(service.delete("alice", subscription.id), true);
  assert.equal(service.get("alice", subscription.id), null);
  assert.equal(service.logs("alice", subscription.id), null);
});

test("CRUD rejects unsupported, repeated or empty scopes and invalid identity or destination", () => {
  const service = new WebhookService({ synthetic: true });
  const invalid = [
    { ...input, scopes: [] }, { ...input, scopes: ["project.observed", "project.observed"] },
    { ...input, scopes: ["order.executed"] }, { ...input, url: "http://receiver.example/events" },
  ];
  for (const value of invalid) assert.throws(() => service.create("alice", value as typeof input), WebhookInputError);
  assert.throws(() => service.create("", input), WebhookInputError);
  assert.deepEqual(service.list("alice"), []);
});

test("signature covers exact body and integer timestamp with a bounded replay window", () => {
  const { secret } = new WebhookService({ synthetic: true }).create("alice", input);
  const body = JSON.stringify({ synthetic: true, deliveryId: "event-one" });
  const signature = signWebhook(secret, body, 100);
  assert.equal(signature, "v1=" + createHmac("sha256", secret).update("100." + body).digest("hex"));
  assert.equal(verifyWebhookSignature(secret, body, "100", signature, 400), true);
  assert.equal(verifyWebhookSignature(secret, body, "100", signature, 401), false);
  assert.equal(verifyWebhookSignature(secret, body, "100", signature, 99), false);
  assert.equal(verifyWebhookSignature(secret, body + " ", "100", signature, 100), false);
  assert.equal(verifyWebhookSignature(secret, body, "101", signature, 101), false);
  assert.equal(verifyWebhookSignature(secret, body, "0100", signature, 100), false);
  assert.equal(verifyWebhookSignature(secret, body, "100", "v1=00", 100), false);
  assert.equal(verifyWebhookSignature(secret, body, "100\n", signature, 100), false);
  assert.equal(verifyWebhookSignature(secret, body, "100", signature + "\n", 100), false);
  assert.throws(() => signWebhook(secret + "\n", body, 100));
});

test("worker retries with bounded jitter, stable idempotency and fresh signatures until dead-letter", async () => {
  const requests: WebhookRequest[] = [];
  const service = new WebhookService({ synthetic: true, allows: () => true, maxAttempts: 3,
    baseDelaySeconds: 4, maxDelaySeconds: 20, random: () => 0.5,
    transport: async request => { requests.push(request); return 503; } });
  const { subscription, secret } = service.create("alice", input);
  assert.equal(service.enqueue(event, 10), 1);
  assert.equal(service.enqueue(event, 10), 0);
  assert.equal(await service.runDue(10), 1);
  assert.equal(await service.runDue(12), 0); // floor half + midpoint = 3 seconds
  assert.equal(await service.runDue(13), 1);
  assert.equal(await service.runDue(18), 0); // next retry is six seconds
  assert.equal(await service.runDue(19), 1);
  assert.equal(await service.runDue(100), 0);
  assert.equal(service.enqueue(event, 100), 0);
  const logs = service.logs("alice", subscription.id)!;
  assert.deepEqual(logs.map(row => [row.at, row.attempt, row.outcome, row.status]), [[10,1,"retry",503],[13,2,"retry",503],[19,3,"dead-letter",503]]);
  assert.ok(logs.every(row => row.synthetic === true));
  assert.ok(requests.every(row => row.body === requests[0].body));
  assert.ok(requests.every(row => row.headers["idempotency-key"] === requests[0].headers["idempotency-key"]));
  const decoded = JSON.parse(requests[0].body);
  assert.deepEqual(decoded, { synthetic: true, deliveryId: logs[0].deliveryId, eventId: event.id,
    kind: event.kind, subjectId: event.subjectId, observedAt: event.observedAt });
  for (const request of requests) assert.equal(verifyWebhookSignature(secret, request.body,
    request.headers["x-bark-timestamp"], request.headers["x-bark-signature"], Number(request.headers["x-bark-timestamp"])), true);
  assert.equal(new Set(requests.map(row => row.headers["x-bark-signature"])).size, 3);
  assert.equal(JSON.stringify(logs).includes(secret), false);
});

test("worker handles ambiguous failure and eventual success without duplicate sends", async () => {
  let calls = 0;
  const service = new WebhookService({ synthetic: true, allows: () => true, baseDelaySeconds: 2, random: () => 0,
    transport: async () => { if (++calls === 1) throw new Error("private diagnostic"); return 204; } });
  const { subscription } = service.create("alice", input);
  service.enqueue(event, 10);
  await service.runDue(10);
  await service.runDue(11);
  await service.runDue(12);
  assert.equal(service.enqueue(event, 12), 0);
  assert.equal(calls, 2);
  const logs = service.logs("alice", subscription.id)!;
  assert.equal(logs[0].outcome, "retry");
  assert.equal(logs[0].status, undefined);
  assert.equal(logs[1].outcome, "delivered");
  assert.equal(logs[1].status, 204);
  assert.equal(JSON.stringify(logs).includes("private diagnostic"), false);
});

test("source audience, scope, and current access all restrict queue and transport", async () => {
  let allowed = true, calls = 0;
  const service = new WebhookService({ synthetic: true, allows: () => allowed, transport: async () => { calls++; return 200; } });
  const { subscription } = service.create("alice", input);
  service.create("bob", input);
  service.create("alice", { ...input, scopes: ["alert.fired"] });
  assert.equal(service.enqueue(event, 10), 1);
  allowed = false;
  assert.equal(await service.runDue(10), 0);
  assert.equal(calls, 0);
  assert.equal(service.logs("alice", subscription.id)?.[0].outcome, "cancelled");
  assert.equal(service.enqueue({ ...event, id: "next-event" }, 11), 0);
  assert.equal(new WebhookService({ synthetic: true }).enqueue(event, 10), 0);
});

test("updates invalidate pending envelopes and the worker disallows parallel or in-flight mutation", async () => {
  let finish!: (code: number) => void;
  let calls = 0;
  const service = new WebhookService({ synthetic: true, allows: () => true, transport: () => {
    calls++; return new Promise<number>(resolve => { finish = resolve; });
  } });
  const { subscription } = service.create("alice", input);
  service.enqueue(event, 10);
  service.update("alice", subscription.id, { ...input });
  await service.runDue(10);
  assert.equal(calls, 0);
  service.enqueue({ ...event, id: "next-event" }, 10);
  const working = service.runDue(10);
  assert.equal(await service.runDue(10), 0);
  assert.throws(() => service.delete("alice", subscription.id), WebhookInputError);
  assert.throws(() => service.update("alice", subscription.id, input), WebhookInputError);
  finish(200);
  assert.equal(await working, 1);
  assert.equal(calls, 1);
  assert.equal(service.delete("alice", subscription.id), true);
});

test("capacity fails closed without dropping dedupe history or partly fanning out", async () => {
  const service = new WebhookService({ synthetic: true, maxSubscriptions: 2, maxDeliveries: 1, allows: () => true,
    transport: async () => 200 });
  const { subscription } = service.create("alice", input);
  service.create("alice", input);
  assert.throws(() => service.create("alice", input), WebhookInputError);
  assert.throws(() => service.enqueue(event, 10), WebhookInputError);
  assert.equal(await service.runDue(10), 0);
  assert.deepEqual(service.logs("alice", subscription.id), []);
});

test("invalid or unlabelled source events and conflicting occurrence identities fail closed", () => {
  const service = new WebhookService({ synthetic: true, allows: () => true });
  service.create("alice", input);
  for (const malformed of [{ ...event, synthetic: false }, { ...event, kind: "order.executed" },
    { ...event, observedAt: 11 }, { ...event, recipientIds: ["alice", ""] }])
    assert.throws(() => service.enqueue(malformed as WebhookEvent, 10), WebhookInputError);
  assert.equal(service.enqueue(event, 10), 1);
  assert.throws(() => service.enqueue({ ...event, subjectId: "different-project" }, 10), WebhookInputError);
});

test("non-test profiles deny subscriptions and delivery before effects", async () => {
  const prior = process.env.BARK_FRONTIER_PROFILE;
  let sent = 0, flipProfile = false;
  const service = new WebhookService({ synthetic: true, allows: () => {
    if (flipProfile) process.env.BARK_FRONTIER_PROFILE = "production";
    return true;
  }, transport: async () => ++sent });
  service.create("alice", input);
  service.enqueue(event, 10);
  process.env.BARK_FRONTIER_PROFILE = "production";
  try {
    assert.throws(() => service.list("alice"), { code: "compliance-pending" });
    assert.throws(() => service.create("alice", input), { code: "compliance-pending" });
    await assert.rejects(service.runDue(10), { code: "compliance-pending" });
    process.env.BARK_FRONTIER_PROFILE = "test";
    flipProfile = true;
    await assert.rejects(service.runDue(10), { code: "compliance-pending" });
    assert.equal(sent, 0);
  } finally {
    if (prior === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = prior;
  }
});


test("synthetic worker sends signed envelopes to a local receiver and retries the identical occurrence", async t => {
  const received: { body: string; timestamp: unknown; signature: unknown; idempotency: unknown }[] = [];
  const receiver = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      received.push({ body, timestamp: req.headers["x-bark-timestamp"], signature: req.headers["x-bark-signature"],
        idempotency: req.headers["idempotency-key"] });
      // Simulate an ambiguous first acknowledgement; receiver dedupe relies on
      // the same authenticated delivery identity at the next attempt.
      res.writeHead(received.length === 1 ? 503 : 204).end();
    });
  });
  await new Promise<void>((resolve, reject) => { receiver.once("error", reject); receiver.listen(0, "127.0.0.1", resolve); });
  t.after(() => { receiver.closeAllConnections(); receiver.close(); });
  const address = receiver.address();
  assert.ok(address && typeof address !== "string");
  const service = new WebhookService({ synthetic: true, syntheticLocal: true, allows: () => true,
    baseDelaySeconds: 2, random: () => 0 });
  const { subscription, secret } = service.create("alice", { ...input, url: `http://127.0.0.1:${address.port}/events` });
  service.enqueue(event, 10);
  assert.equal(await service.runDue(10), 1);
  assert.equal(await service.runDue(11), 1);
  assert.equal(received.length, 2);
  assert.equal(received[0].body, received[1].body);
  assert.equal(received[0].idempotency, received[1].idempotency);
  for (const row of received) {
    assert.equal(typeof row.timestamp, "string");
    assert.equal(typeof row.signature, "string");
    assert.equal(verifyWebhookSignature(secret, row.body, row.timestamp as string, row.signature as string, 11), true);
    assert.equal(JSON.parse(row.body).deliveryId, row.idempotency);
    assert.equal(JSON.parse(row.body).synthetic, true);
  }
  assert.deepEqual(service.logs("alice", subscription.id)?.map(row => row.outcome), ["retry", "delivered"]);
});

test("revoked permission during retry cancels the outstanding occurrence without transport", async () => {
  let allowed = true, calls = 0;
  const service = new WebhookService({ synthetic: true, allows: () => allowed, baseDelaySeconds: 2, random: () => 0,
    transport: async () => { calls++; return 503; } });
  const { subscription } = service.create("alice", input);
  service.enqueue(event, 10);
  await service.runDue(10);
  allowed = false;
  assert.equal(await service.runDue(11), 0);
  assert.equal(calls, 1);
  assert.deepEqual(service.logs("alice", subscription.id)?.map(row => row.outcome), ["retry", "cancelled"]);
});


test("a throwing or reentrant permission port cannot authorize a stale subscription", async () => {
  let subscriptionId = "";
  let reenter = false;
  let calls = 0;
  const service = new WebhookService({ synthetic: true, allows: () => {
    if (reenter) service.update("alice", subscriptionId, input);
    return true;
  }, transport: async () => { calls++; return 200; } });
  subscriptionId = service.create("alice", input).subscription.id;
  service.enqueue(event, 10);
  reenter = true;
  assert.equal(await service.runDue(10), 0);
  assert.equal(calls, 0);
  assert.equal(service.logs("alice", subscriptionId)?.[0].outcome, "cancelled");
});

test.todo("TODO(frontier: F14) Q05/Q08 approved outbound disclosure, durable retry and replay, retention and revocation");
