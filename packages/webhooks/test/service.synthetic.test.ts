import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { test, type TestContext } from "node:test";
import { WebhookService, WebhookInputError, type WebhookServiceOptions } from "../src/service.js";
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

test("a service-issued secret signs a body that verifies", () => {
  const { secret } = new WebhookService({ synthetic: true }).create("alice", input);
  const body = JSON.stringify({ synthetic: true, deliveryId: "event-one" });
  const signature = signWebhook(secret, body, 100);
  assert.equal(signature, "v1=" + createHmac("sha256", secret).update("100." + body).digest("hex"));
  assert.equal(verifyWebhookSignature(secret, body, "100", signature, 400), true);
});

test("worker retries with bounded jitter, stable idempotency and fresh signatures until dead-letter", async t => {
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
  assert.equal(JSON.stringify(logs).includes(secret), false); await attemptTimeChecks(t); // server-api-012, defined at the end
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
  service.update("alice", subscription.id, { ...input, url: "https://receiver.example/moved" });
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

test("capacity fails closed without dropping dedupe history or partly fanning out", async t => {
  const service = new WebhookService({ synthetic: true, maxSubscriptions: 2, maxDeliveries: 1, allows: () => true,
    transport: async () => 200 });
  const { subscription } = service.create("alice", input);
  service.create("alice", input);
  assert.throws(() => service.create("alice", input), WebhookInputError);
  assert.throws(() => service.enqueue(event, 10), WebhookInputError);
  assert.equal(await service.runDue(10), 0);
  assert.deepEqual(service.logs("alice", subscription.id), []); await capacityChecks(t); // server-api-011/-012, at the end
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
    for (const read of ["list", "usage"] as const) assert.throws(() => service[read]("alice"), { code: "compliance-pending" });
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
  assert.equal(calls, 0); // The refused update makes the port throw: no answer, so the delivery waits unsent.
  assert.deepEqual(service.logs("alice", subscriptionId)?.map(row => [row.outcome, row.attempt]), [["retry", 0]]);
});

test.todo("TODO(frontier: F14) Q05/Q08 approved outbound disclosure, durable retry and replay, retention and revocation");

// Regression subtests for CLAUDE-server-api-011/-012, run from the two existing tests above that call them. They sit
// below the frontier TODO marker so the registered TODO and process.env line numbers above stay unchanged.
async function capacityChecks(t: TestContext): Promise<void> {
  await t.test("1,500 finished deliveries do not block enqueue; finished history is bounded", async () => {
    let sent = 0;
    const service = new WebhookService({ synthetic: true, allows: () => true, transport: async () => { sent++; return 204; } });
    const { subscription } = service.create("alice", input);
    // Before the fix, delivery 1,001 threw WebhookInputError: finished rows counted against maxDeliveries (1,000).
    for (let index = 0; index < 1500; index++) {
      const now = 10 + index;
      assert.equal(service.enqueue({ ...event, id: `observation-${index}`, observedAt: now }, now), 1);
      assert.equal(await service.runDue(now), 1);
    }
    assert.equal(sent, 1500);
    const logs = service.logs("alice", subscription.id)!;
    assert.equal(logs.length, 100);
    assert.deepEqual([logs[0].at, logs[99].at], [1410, 1509]);
    assert.ok(logs.every(row => row.outcome === "delivered"));
    // A retained finished delivery still deduplicates; an evicted one may be queued again under the same identity.
    assert.equal(service.enqueue({ ...event, id: "observation-1499", observedAt: 1509 }, 1510), 0);
    assert.equal(service.enqueue({ ...event, id: "observation-0", observedAt: 10 }, 1510), 1);
    // Finished deliveries are evicted one day after their last attempt.
    assert.equal(await service.runDue(1510), 1);
    assert.equal(service.logs("alice", subscription.id)!.length, 100);
    assert.equal(await service.runDue(1510 + 86_399), 0);
    assert.equal(service.logs("alice", subscription.id)!.length, 1);
    assert.equal(await service.runDue(1510 + 86_400), 0);
    assert.deepEqual(service.logs("alice", subscription.id), []);
  });
  await t.test("only pending deliveries use capacity", async () => {
    let status = 503;
    const service = new WebhookService({ synthetic: true, maxDeliveries: 1, maxAttempts: 2, baseDelaySeconds: 2,
      random: () => 0, allows: () => true, transport: async () => status });
    service.create("alice", input);
    assert.equal(service.enqueue(event, 10), 1);
    assert.equal(await service.runDue(10), 1);
    // A retrying delivery is still pending, so it holds the only slot.
    assert.throws(() => service.enqueue({ ...event, id: "observation-two" }, 10), WebhookInputError);
    status = 204;
    assert.equal(await service.runDue(11), 1);
    assert.equal(service.enqueue({ ...event, id: "observation-two" }, 11), 1);
  });
  await t.test("one owner's due backlog does not block another owner in the same tick", async () => {
    const order: string[] = [];
    const service = new WebhookService({ synthetic: true, allows: () => true,
      transport: async request => { order.push(new URL(request.url).pathname); return 204; } });
    service.create("alice", { ...input, url: "https://receiver.example/alice" });
    service.create("bob", { ...input, url: "https://receiver.example/bob" });
    for (let index = 0; index < 15; index++) service.enqueue({ ...event, id: `alice-${index}` }, 10);
    service.enqueue({ ...event, id: "bob-one", recipientIds: ["bob"] }, 10);
    // Default: at most ten sends per owner per tick, so bob is reached although alice's rows come first.
    assert.equal(await service.runDue(10), 11);
    assert.deepEqual(order.filter(path => path === "/bob"), ["/bob"]);
    assert.equal(await service.runDue(11), 5);
    // A tighter per-tick option with a small batch still reaches bob.
    const tight = new WebhookService({ synthetic: true, allows: () => true, maxBatch: 4, transport: async () => 204 });
    const alice = tight.create("alice", input).subscription, bob = tight.create("bob", input).subscription;
    for (let index = 0; index < 6; index++) tight.enqueue({ ...event, id: `alice-${index}` }, 10);
    tight.enqueue({ ...event, id: "bob-one", recipientIds: ["bob"] }, 10);
    assert.equal(await tight.runDue(10, { maxPerOwner: 3 }), 4);
    assert.equal(tight.logs("alice", alice.id)!.length, 3);
    assert.equal(tight.logs("bob", bob.id)!.length, 1);
    await assert.rejects(tight.runDue(11, { maxPerOwner: 0 }), WebhookInputError);
    assert.equal(await tight.runDue(11, { maxPerOwner: 3 }), 3);
  });
}

async function attemptTimeChecks(t: TestContext): Promise<void> {
  await t.test("each attempt is signed at its own time and retries are due from it", async () => {
    let time = 10;
    const requests: WebhookRequest[] = [];
    const service = new WebhookService({ synthetic: true, allows: () => true, baseDelaySeconds: 4, random: () => 0.5,
      transport: async request => { requests.push(request); if (requests.length === 1) time += 40; return 503; } });
    const one = service.create("alice", { ...input, url: "https://receiver.example/one" });
    const two = service.create("bob", { ...input, url: "https://receiver.example/two" });
    service.enqueue({ ...event, recipientIds: ["alice", "bob"] }, 10);
    // The first send takes 40 seconds, so the second one in the same tick is sent at 50.
    assert.equal(await service.runDue(10, { clock: () => time }), 2);
    assert.deepEqual(requests.map(row => row.headers["x-bark-timestamp"]), ["10", "50"]);
    assert.equal(verifyWebhookSignature(one.secret, requests[0].body, "10", requests[0].headers["x-bark-signature"], 10), true);
    assert.equal(verifyWebhookSignature(two.secret, requests[1].body, "50", requests[1].headers["x-bark-signature"], 50), true);
    // Retry delay is 3 seconds (floor half plus midpoint), from each attempt's own time: due 13 and 53.
    assert.deepEqual(service.logs("bob", two.subscription.id)!.map(row => [row.at, row.outcome]), [[50, "retry"]]);
    assert.equal(await service.runDue(52), 1);
    assert.equal(requests.at(-1)!.url, "https://receiver.example/one");
    assert.equal(requests.at(-1)!.headers["x-bark-timestamp"], "52");
    // A backwards or throwing clock stops the tick before sending.
    await assert.rejects(service.runDue(53, { clock: () => 40 }), WebhookInputError);
    await assert.rejects(service.runDue(53, { clock: () => { throw new Error("clock"); } }), WebhookInputError);
    assert.equal(requests.length, 3);
    assert.equal(await service.runDue(53), 1);
    assert.equal(requests.at(-1)!.url, "https://receiver.example/two");
  });
  await t.test("a reentrant clock cannot update, delete or add behind the subscription it is about to send to", async () => {
    const urls: string[] = [];
    let action: "update" | "delete" | "create" | "enqueue" | undefined;
    const service = new WebhookService({ synthetic: true, allows: () => true,
      transport: async request => { urls.push(request.url); return 204; } });
    const { subscription } = service.create("alice", { ...input, url: "https://receiver.example/old" });
    service.enqueue(event, 10);
    const clock = (): number => {
      if (action === "update") service.update("alice", subscription.id, { ...input, url: "https://receiver.example/new" });
      if (action === "delete") service.delete("alice", subscription.id);
      if (action === "create") service.create("alice", input);
      if (action === "enqueue") service.enqueue({ ...event, id: "observation-reentrant" }, 10);
      return 10;
    };
    for (const which of ["update", "delete", "create", "enqueue"] as const) {
      action = which;
      // Before the fix, update/delete succeeded inside the clock and the request still went to the old URL.
      await assert.rejects(service.runDue(10, { clock }), WebhookInputError);
      assert.deepEqual(urls, []);
      assert.equal(service.get("alice", subscription.id)?.url, "https://receiver.example/old");
      assert.equal(service.list("alice").length, 1);
    }
    action = undefined;
    assert.equal(await service.runDue(10, { clock }), 1);
    assert.deepEqual(urls, ["https://receiver.example/old"]);
    assert.deepEqual(service.logs("alice", subscription.id)!.map(row => row.outcome), ["delivered"]);
  });
}

// Permission checks without an answer (b69-l4-d04). "Could not check" is no refusal: the delivery stays pending.
// These two imports sit here and not at the top, so that the registered line numbers above stay unchanged.
import { MarketAlertService } from "@bark/alerts";
import { NotificationEngine } from "@bark/notify";
type Answer = "allow" | "refuse" | "throw" | { readonly value: unknown };
/** A service with a scripted permission port and endpoint. `port.answer` and `port.status` script them, and `port.asked`
 * lists every check.
 * With base delay 2 and no jitter, the waits after unanswered checks one to four are 1, 2, 4 and 8 seconds. */
function checked(options: Partial<WebhookServiceOptions> = {}) {
  const port: { answer: Answer | ((ownerId: string) => Answer); asked: string[]; status: number } = { answer: "allow", asked: [], status: 204 };
  const requests: WebhookRequest[] = [];
  const service = new WebhookService({ synthetic: true, baseDelaySeconds: 2, random: () => 0,
    allows: ownerId => {
      port.asked.push(ownerId);
      const answer = typeof port.answer === "function" ? port.answer(ownerId) : port.answer;
      if (answer === "throw") throw new Error("private check diagnostic");
      return typeof answer === "object" ? answer.value as boolean : answer === "allow";
    },
    transport: async request => { requests.push(request); return port.status; }, ...options });
  const lines = (ownerId: string, id: string) => service.logs(ownerId, id)!.map(row => [row.at, row.attempt, row.outcome, row.status]);
  return { service, port, requests, lines };
}

test("a check that throws once keeps the delivery pending, then it is sent once under the same delivery ID", async () => {
  const { service, port, requests, lines } = checked({ maxDeliveries: 1 });
  const { subscription } = service.create("alice", input);
  assert.equal(service.enqueue(event, 10), 1);
  port.answer = "throw";
  assert.equal(await service.runDue(10), 0);
  assert.equal(requests.length, 0);
  assert.deepEqual(lines("alice", subscription.id), [[10, 0, "retry", undefined]]);
  const [waiting] = service.logs("alice", subscription.id)!;
  assert.equal(Object.hasOwn(waiting!, "status"), false);
  assert.equal(JSON.stringify(waiting).includes("private check diagnostic"), false);
  // Still pending: it is a duplicate for the same event, and it holds the only place in the queue.
  port.answer = "allow";
  assert.equal(service.enqueue(event, 10), 0);
  assert.throws(() => service.enqueue({ ...event, id: "observation-two" }, 10), WebhookInputError);
  // Before its new due time it is neither checked nor sent.
  port.asked.length = 0;
  assert.equal(await service.runDue(10), 0);
  assert.deepEqual(port.asked, []);
  assert.equal(await service.runDue(11), 1);
  assert.equal(requests.length, 1);
  assert.equal(requests[0]!.headers["idempotency-key"], waiting!.deliveryId);
  assert.equal(JSON.parse(requests[0]!.body).deliveryId, waiting!.deliveryId);
  assert.deepEqual(lines("alice", subscription.id), [[10, 0, "retry", undefined], [11, 1, "delivered", 204]]);
  assert.deepEqual(new Set(service.logs("alice", subscription.id)!.map(row => row.deliveryId)), new Set([waiting!.deliveryId]));
  // Delivered is final and frees the place in the queue.
  assert.equal(await service.runDue(1000), 0);
  assert.equal(service.enqueue({ ...event, id: "observation-two" }, 1000), 1);
});

test("a delivery is cancelled unsent after five checks in a row without an answer", async () => {
  // A throw and an answer other than true or false are the same: nobody said yes, and nobody said no.
  const unanswered: Answer[] = ["throw", ...[undefined, null, 0, 1, "true", {}, Promise.resolve(true)].map(value => ({ value }))];
  for (const answer of unanswered) {
    // The limit is separate from maxAttempts, which counts sends.
    const { service, port, requests, lines } = checked({ maxAttempts: 1 });
    const { subscription } = service.create("alice", input);
    assert.equal(service.enqueue(event, 10), 1);
    Object.assign(port, { answer, asked: [] });
    for (let now = 10; now <= 60; now++) assert.equal(await service.runDue(now), 0);
    assert.deepEqual(lines("alice", subscription.id), [[10, 0, "retry", undefined], [11, 0, "retry", undefined],
      [13, 0, "retry", undefined], [17, 0, "retry", undefined], [25, 0, "cancelled", undefined]]);
    assert.equal(port.asked.length, 5);
    // Cancelled is final, so a later positive answer neither sends it nor queues the event again.
    port.answer = "allow";
    assert.equal(service.enqueue(event, 61), 0);
    assert.equal(await service.runDue(61), 0);
    assert.equal(requests.length, 0);
  }
});

test("a positive answer restarts the count of unanswered checks, not the count of sends", async () => {
  const { service, port, requests, lines } = checked({ maxAttempts: 2 });
  const { subscription } = service.create("alice", input);
  service.enqueue(event, 10);
  port.answer = "throw";
  for (const now of [10, 11, 13, 17]) assert.equal(await service.runDue(now), 0);
  Object.assign(port, { answer: "allow", status: 503 });
  assert.equal(await service.runDue(25), 1);
  port.answer = "throw";
  for (const now of [26, 27, 29, 33]) assert.equal(await service.runDue(now), 0);
  port.answer = "allow";
  assert.equal(await service.runDue(41), 1);
  assert.equal(requests.length, 2);
  // Each unanswered check repeats the number of sends so far. Only the second failed send is the dead-letter.
  assert.deepEqual(lines("alice", subscription.id).map(([, attempt, outcome, status]) => [attempt, outcome, status]), [
    ...Array(4).fill([0, "retry", undefined]), [1, "retry", 503], ...Array(4).fill([1, "retry", undefined]), [2, "dead-letter", 503]]);
});

test("a refusal cancels at once, even after an unanswered check", async () => {
  for (const first of ["refuse", "throw"] as const) {
    const { service, port, requests, lines } = checked();
    const { subscription } = service.create("alice", input);
    service.enqueue(event, 10);
    Object.assign(port, { answer: first, asked: [] });
    assert.equal(await service.runDue(10), 0);
    port.answer = "refuse";
    assert.equal(await service.runDue(11), 0);
    const refusedAt = first === "refuse" ? 10 : 11;
    assert.deepEqual(lines("alice", subscription.id), [
      ...(first === "throw" ? [[10, 0, "retry", undefined]] : []), [refusedAt, 0, "cancelled", undefined]]);
    assert.equal(port.asked.length, first === "refuse" ? 1 : 2);
    port.answer = "allow";
    assert.equal(await service.runDue(1000), 0);
    assert.equal(requests.length, 0);
  }
});

test("with 100 failing checks of one owner, another owner's delivery still goes out in that tick", async () => {
  const { service, port, requests, lines } = checked();
  const alice = service.create("alice", input).subscription;
  const bob = service.create("bob", input).subscription;
  for (let index = 0; index < 100; index++) assert.equal(service.enqueue({ ...event, id: `alice-${index}` }, 10), 1);
  assert.equal(service.enqueue({ ...event, id: "bob-one", recipientIds: ["bob"] }, 10), 1);
  Object.assign(port, { answer: (ownerId: string): Answer => ownerId === "alice" ? "throw" : "allow", asked: [] });
  assert.equal(await service.runDue(10), 1);
  assert.deepEqual(requests.map(request => JSON.parse(request.body).eventId), ["bob-one"]);
  assert.deepEqual(lines("bob", bob.id), [[10, 1, "delivered", 204]]);
  // Alice used her ten places on failing checks. The other 90 were not asked about, so nothing is recorded for them.
  assert.deepEqual(port.asked, [...Array(10).fill("alice"), "bob"]);
  assert.deepEqual(lines("alice", alice.id), Array(10).fill([10, 0, "retry", undefined]));
  // Nothing was lost. Each of the 100 is sent exactly once after the check answers again.
  port.answer = "allow";
  for (let now = 11; now <= 20; now++) assert.equal(await service.runDue(now), 10);
  assert.equal(await service.runDue(1000), 0);
  assert.equal(new Set(requests.map(request => request.headers["idempotency-key"])).size, 101);
  assert.equal(requests.length, 101);
});

test("a check that throws while queueing queues nothing, and the same event can be queued later", async () => {
  const { service, port, requests, lines } = checked();
  const alice = service.create("alice", input).subscription;
  service.create("bob", { ...input, url: "https://receiver.example/bob" });
  const shared = { ...event, recipientIds: ["alice", "bob"] };
  port.answer = "throw";
  assert.equal(service.enqueue(shared, 10), 0);
  // Only bob's check answers now, so only bob's copy is queued.
  port.answer = ownerId => ownerId === "alice" ? "throw" : "allow";
  assert.equal(service.enqueue(shared, 10), 1);
  port.answer = "allow";
  assert.equal(await service.runDue(10), 1);
  assert.deepEqual(requests.map(request => request.url), ["https://receiver.example/bob"]);
  assert.deepEqual(service.logs("alice", alice.id), []);
  // Nothing was recorded for alice, so the same event is no duplicate for her. Bob has his copy already.
  assert.equal(service.enqueue(shared, 11), 1);
  port.answer = "throw";
  assert.equal(await service.runDue(11), 0);
  port.answer = "allow";
  assert.equal(await service.runDue(12), 1);
  assert.equal(requests.length, 2);
  assert.equal(requests[1]!.url, input.url);
  assert.deepEqual(lines("alice", alice.id), [[11, 0, "retry", undefined], [12, 1, "delivered", 204]]);
});

test("an update or deletion while a delivery waits for another check still withdraws it", async () => {
  for (const change of ["update", "delete"] as const) {
    const { service, port, requests, lines } = checked();
    const { subscription } = service.create("alice", input);
    service.enqueue(event, 10);
    port.answer = "throw";
    assert.equal(await service.runDue(10), 0);
    port.answer = "allow";
    if (change === "update") service.update("alice", subscription.id, { ...input, url: "https://receiver.example/new" });
    else assert.equal(service.delete("alice", subscription.id), true);
    assert.equal(await service.runDue(11), 0);
    assert.equal(requests.length, 0);
    if (change === "update") assert.deepEqual(lines("alice", subscription.id), [[10, 0, "retry", undefined], [11, 0, "cancelled", undefined]]);
    else assert.equal(service.logs("alice", subscription.id), null);
  }
});

test("a market alert waits when its own check fails, and a definite refusal of that check stands", async t => {
  const asset = { chain: "synthetic-chain", address: "synthetic-token" };
  const rule = { asset, metric: "price", intervalSeconds: 60, unit: "quote:synthetic-quote-per-base-unit",
    sourceId: "market-candles-finalized", cooldownSeconds: 0, condition: { kind: "above", threshold: "10" } } as const;
  const source = new MarketAlertService({ synthetic: true });
  source.create("alice", { assets: [asset], rules: [rule] });
  const notifications = new NotificationEngine({ synthetic: true, retentionSeconds: 600, dedupeWindowSeconds: 0, maxEntries: 100 },
    undefined, source);
  // Quiet hours cover 180 to 239 seconds.
  notifications.setPreference("alice", { category: "market-alert", enabled: true, channel: "webhook",
    quietHours: { timeZone: "UTC", start: "00:03", end: "00:04" } });
  const fires = ([[60, "9"], [120, "11"]] as const).flatMap(([closedAt, numerator]) => source.ingest({ synthetic: true, asset,
    metric: "price", intervalSeconds: 60, closedAt, sourceId: rule.sourceId, unit: rule.unit, value: { numerator, denominator: "1" },
    sourceHref: `/v1/market/synthetic-token/candles?chain=synthetic-chain&interval=1m&commitment=finalized&from=${closedAt - 60}&to=${closedAt}`,
  }, closedAt));
  assert.equal(fires.length, 1);
  notifications.ingestMarketAlert(fires[0]!, 120);
  const build = () => {
    const parts = checked({ marketAlerts: notifications });
    const { subscription } = parts.service.create("alice", { ...input, scopes: ["alert.fired"] });
    assert.equal(parts.service.enqueueMarketAlert(fires[0]!, 120), 1);
    return { ...parts, id: subscription.id };
  };
  const failing = build(), quiet = build();
  // The host allows it, but the notification engine cannot answer.
  const engine = t.mock.method(notifications, "marketWebhookOccurrence", () => { throw new Error("synthetic"); });
  assert.equal(await failing.service.runDue(120), 0);
  assert.equal(engine.mock.callCount(), 1);
  engine.mock.restore();
  assert.equal(await failing.service.runDue(121), 1);
  assert.deepEqual(failing.lines("alice", failing.id), [[120, 0, "retry", undefined], [121, 1, "delivered", 204]]);
  // In quiet hours the engine refuses. The failing host check must not turn that refusal into a later send.
  quiet.port.answer = "throw";
  assert.equal(await quiet.service.runDue(180), 0);
  quiet.port.answer = "allow";
  assert.equal(await quiet.service.runDue(240), 0);
  assert.equal(quiet.requests.length, 0);
  assert.deepEqual(quiet.lines("alice", quiet.id), [[180, 0, "cancelled", undefined]]);
});
