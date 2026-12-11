import assert from "node:assert/strict";
import test from "node:test";
import { MarketAlertService, type MarketAlertObservation, type MarketAlertRuleInput } from "@bark/alerts";
import { NotificationEngine } from "@bark/notify";
import { WebhookService, WebhookInputError, verifyWebhookSignature, type WebhookRequest } from "../src/index.js";

const asset = { chain: "synthetic-chain", address: "synthetic-token" };
const rule: MarketAlertRuleInput = { asset, metric: "price", intervalSeconds: 60,
  unit: "quote:synthetic-quote-per-base-unit", sourceId: "market-candles-finalized",
  cooldownSeconds: 0, condition: { kind: "above", threshold: "10" } };
const observation = (closedAt: number, numerator: string): MarketAlertObservation => ({
  synthetic: true, asset, metric: "price", intervalSeconds: 60, closedAt, sourceId: rule.sourceId,
  unit: rule.unit, value: { numerator, denominator: "1" },
  sourceHref: `/v1/market/synthetic-token/candles?chain=synthetic-chain&interval=1m&commitment=finalized&from=${closedAt - 60}&to=${closedAt}`,
});
const input = { url: "https://synthetic-receiver.invalid/events", scopes: ["alert.fired"] as const };
function fixture() {
  const source = new MarketAlertService({ synthetic: true });
  const list = source.create("user-a", { assets: [asset], rules: [rule] });
  const notifications = new NotificationEngine({ synthetic: true, retentionSeconds: 600,
    dedupeWindowSeconds: 0, maxEntries: 100 }, undefined, source);
  source.ingest(observation(60, "9"), 60);
  const [fire] = source.ingest(observation(120, "11"), 120);
  assert.ok(fire);
  return { notifications, source, fire, list };
}

test("S118 market webhook signs canonical observed source copy and isolates owner, replay, and rule namespace", async () => {
  const { notifications, source, fire, list } = fixture();
  notifications.setPreference("user-a", { category: "market-alert", channel: "webhook", enabled: true });
  notifications.ingestMarketAlert(fire, 120);
  const requests: WebhookRequest[] = [];
  const service = new WebhookService({ synthetic: true, allows: () => true, marketAlerts: notifications, baseDelaySeconds: 2,
    random: () => 0, transport: async request => { requests.push(request); return requests.length === 1 ? 503 : 204; } });
  const owned = service.create("user-a", input);
  const other = service.create("user-b", input);
  assert.equal(service.enqueueMarketAlert({ ...fire, sourceHref: "https://untrusted.invalid" }, 120), 0);
  assert.equal(service.enqueueMarketAlert({ ...fire, ownerId: "user-b" }, 120), 0);
  assert.throws(() => service.enqueue({ synthetic: true, id: fire.eventId, kind: "alert.fired", observedAt: fire.observedAt,
    subjectId: fire.ruleId, recipientIds: ["user-a"] }, 120), WebhookInputError);
  assert.equal(service.enqueueMarketAlert(fire, 120), 1);
  assert.equal(service.enqueueMarketAlert(fire, 120), 0);
  assert.equal(await service.runDue(120), 1);
  assert.equal(await service.runDue(121), 1);
  assert.equal(await service.runDue(122), 0);
  assert.deepEqual(service.logs("user-b", other.subscription.id), []);
  const [attempt] = requests;
  assert.ok(attempt);
  const body = JSON.parse(attempt.body);
  assert.deepEqual(body, { synthetic: true, deliveryId: attempt.headers["idempotency-key"], eventId: fire.eventId,
    kind: "alert.fired", subjectId: fire.ruleId, observedAt: fire.observedAt, message: fire.message, sourceHref: fire.sourceHref });
  assert.match(body.message, /observed/i);
  assert.doesNotMatch(body.message, /\b(?:buy|sell)\b/i);
  assert(requests.every(request => request.body === attempt.body));
  for (const request of requests) assert.equal(verifyWebhookSignature(owned.secret, request.body, request.headers["x-bark-timestamp"],
    request.headers["x-bark-signature"], Number(request.headers["x-bark-timestamp"])), true);
  assert.equal(source.delete("user-a", list.id), true);
  assert.deepEqual(service.logs("user-a", owned.subscription.id), []);
});

test("S118 webhook opt-out and quiet intake cannot be replayed into delivery", () => {
  for (const preference of [undefined, { category: "market-alert", enabled: true, channel: "webhook",
    quietHours: { timeZone: "UTC", start: "00:00", end: "00:03" } } as const]) {
    const { notifications, fire } = fixture();
    const service = new WebhookService({ synthetic: true, allows: () => true, marketAlerts: notifications });
    service.create("user-a", input);
    if (preference) notifications.setPreference("user-a", preference);
    notifications.ingestMarketAlert(fire, 120);
    assert.equal(service.enqueueMarketAlert(fire, 120), 0);
    notifications.setPreference("user-a", { category: "market-alert", enabled: true, channel: "webhook" });
    notifications.ingestMarketAlert(fire, 180);
    assert.equal(service.enqueueMarketAlert(fire, 180), 0);
  }
});

test("S118 webhook retry checks quiet hours, current watchlist, consent, and host access", async () => {
  for (const revoke of ["quiet", "delete", "consent", "host"] as const) {
    const { notifications, source, fire, list } = fixture();
    let allowed = true;
    notifications.setPreference("user-a", { category: "market-alert", enabled: true, channel: "webhook",
      quietHours: { timeZone: "UTC", start: "00:03", end: "00:04" } });
    notifications.ingestMarketAlert(fire, 120);
    let calls = 0;
    const service = new WebhookService({ synthetic: true, allows: () => allowed, marketAlerts: notifications,
      baseDelaySeconds: revoke === "quiet" ? 120 : 2, random: () => 0,
      transport: async () => { calls++; return 503; } });
    const subscription = service.create("user-a", input).subscription;
    assert.equal(service.enqueueMarketAlert(fire, 120), 1);
    assert.equal(await service.runDue(120), 1);
    if (revoke === "delete") source.delete("user-a", list.id);
    if (revoke === "consent") notifications.setPreference("user-a", { category: "market-alert", enabled: false, channel: "webhook" });
    if (revoke === "host") allowed = false;
    assert.equal(await service.runDue(revoke === "quiet" ? 180 : 121), 0);
    assert.equal(await service.runDue(241), 0);
    assert.equal(calls, 1);
    assert.deepEqual(service.logs("user-a", subscription.id)?.map(log => log.outcome),
      revoke === "delete" ? [] : ["retry", "cancelled"]);
  }
});

test("S118 webhook service without the notification binding or outside the test profile cannot publish", async () => {
  const { notifications, fire } = fixture();
  notifications.setPreference("user-a", { category: "market-alert", enabled: true, channel: "webhook" });
  notifications.ingestMarketAlert(fire, 120);
  const absent = new WebhookService({ synthetic: true, allows: () => true });
  absent.create("user-a", input);
  assert.equal(absent.enqueueMarketAlert(fire, 120), 0);
  let calls = 0;
  const configured = new WebhookService({ synthetic: true, allows: () => true, marketAlerts: notifications,
    transport: async () => { calls++; return 204; } });
  configured.create("user-a", input);
  assert.equal(configured.enqueueMarketAlert(fire, 120), 1);
  const previous = process.env.BARK_FRONTIER_PROFILE;
  try {
    process.env.BARK_FRONTIER_PROFILE = "production";
    assert.throws(() => configured.enqueueMarketAlert(fire, 120), /Q05/);
    await assert.rejects(configured.runDue(120), /Q05/);
    assert.equal(calls, 0);
  } finally {
    if (previous === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = previous;
  }
});
