import test from "node:test";
import assert from "node:assert/strict";
import { MarketAlertService, type MarketAlertRuleInput, type MarketAlertObservation } from "@bark/alerts";
import { NotificationEngine } from "../src/index.js";

const config = { synthetic: true, retentionSeconds: 600, dedupeWindowSeconds: 0, maxEntries: 100 } as const;
const now = 1000;
test("S118 market notification without bound observation source stays unavailable", () => {
  const notifications = new NotificationEngine(config);
  notifications.setPreference("user-a", { category: "market-alert", channel: "in-app", enabled: true });
  notifications.ingest({ synthetic: true, kind: "market-alert", eventId: "synthetic-occurrence",
    subjectId: "synthetic-rule", observedAt: now, recipientIds: ["user-a"] }, now);
  assert.deepEqual(notifications.listInbox("user-a", now), []);
});


const asset = { chain: "synthetic-chain", address: "synthetic-token" };
const rule: MarketAlertRuleInput = { asset, metric: "price", intervalSeconds: 60,
  unit: "quote:synthetic-quote-per-base-unit", sourceId: "market-candles-finalized",
  cooldownSeconds: 0, condition: { kind: "above", threshold: "10" } };
const observation = (closedAt: number, numerator: string): MarketAlertObservation => ({
  synthetic: true, asset, metric: "price", unit: rule.unit, sourceId: rule.sourceId, intervalSeconds: 60, closedAt,
  value: { numerator, denominator: "1" },
  sourceHref: `/v1/market/synthetic-token/candles?chain=synthetic-chain&interval=1m&commitment=finalized&from=${closedAt - 60}&to=${closedAt}`,
});
function fixture() {
  const source = new MarketAlertService({ synthetic: true });
  const list = source.create("user-a", { assets: [asset], rules: [rule] });
  source.ingest(observation(60, "9"), 60);
  const [fire] = source.ingest(observation(120, "11"), 120);
  assert.ok(fire);
  return { source, list, fire };
}

test("S118 actual firing uses only canonical owner, observed copy, and source link", () => {
  const { source, fire } = fixture();
  const notifications = new NotificationEngine(config, undefined, source);
  for (const user of ["user-a", "user-b"]) {
    for (const channel of ["in-app", "email", "push", "webhook"] as const) {
      notifications.setPreference(user, { category: "market-alert", channel, enabled: true });
    }
  }
  const candidate = { synthetic: true as const, kind: "market-alert" as const, eventId: fire.eventId,
    subjectId: fire.ruleId, observedAt: 120, recipientIds: ["user-b", "user-a", "user-a"],
    body: "untrusted narration", href: "https://untrusted.invalid" };
  notifications.ingest(candidate, 120);
  notifications.ingestMarketAlert(fire, 120);
  const rows = notifications.listInbox("user-a", 120);
  assert.equal(rows.length, 1);
  const row = rows[0]!;
  assert.deepEqual(row, { synthetic: true, id: row.id, category: "market-alert", title: "Observed market alert",
    body: fire.message, href: fire.sourceHref, createdAt: 120, acknowledgedAt: null });
  assert.match(row.body, /observed/i);
  assert.doesNotMatch(row.body, /\b(?:buy|sell)\b/i);
  assert.deepEqual(notifications.listInbox("user-b", 120), []);
  assert.equal(notifications.ackInbox("user-b", row.id, 120), undefined);
  const outbox = notifications.listOutbox(120);
  assert.deepEqual(outbox.map(item => item.channel).sort(), ["email", "push"]);
  assert(outbox.every(item => item.synthetic && item.state === "disabled" && item.userId === fire.ownerId && item.href === row.href));
  assert.deepEqual(notifications.marketWebhookOccurrence(fire.ownerId, fire.ruleId, fire.observedAt, fire.eventId, 120), fire);
  assert.equal(notifications.marketWebhookOccurrence("user-b", fire.ruleId, fire.observedAt, fire.eventId, 120), null);
});

test("S118 quiet hours delay local notices, permanently suppress quiet webhook intake, and dedupe replay", () => {
  const { source, fire } = fixture();
  const notifications = new NotificationEngine(config, undefined, source);
  const preference = { category: "market-alert", enabled: true,
    quietHours: { timeZone: "UTC", start: "00:00", end: "00:03" } } as const;
  for (const channel of ["in-app", "email", "webhook"] as const) notifications.setPreference("user-a", { ...preference, channel });
  notifications.ingestMarketAlert(fire, 120);
  assert.deepEqual(notifications.listInbox("user-a", 179), []);
  assert.equal(notifications.listOutbox(179)[0]?.notBefore, 180);
  assert.equal(notifications.marketWebhookOccurrence(fire.ownerId, fire.ruleId, fire.observedAt, fire.eventId, 179), null);
  notifications.ingestMarketAlert(fire, 180);
  assert.equal(notifications.listInbox("user-a", 180).length, 1);
  assert.equal(notifications.marketWebhookOccurrence(fire.ownerId, fire.ruleId, fire.observedAt, fire.eventId, 180), null);
});

test("S118 privacy tombstone withdraws visible and deferred notices and webhook permission", () => {
  const { source, list, fire } = fixture();
  const notifications = new NotificationEngine(config, undefined, source);
  for (const channel of ["in-app", "email", "webhook"] as const) {
    notifications.setPreference("user-a", { enabled: true, category: "market-alert", channel });
  }
  notifications.ingestMarketAlert(fire, 120);
  const id = notifications.listInbox("user-a", 120)[0]!.id;
  notifications.setPreference("user-a", { category: "market-alert", channel: "in-app", enabled: true,
    quietHours: { timeZone: "UTC", start: "00:03", end: "00:05" } });
  source.ingest(observation(180, "9"), 180);
  const [deferred] = source.ingest(observation(240, "12"), 240);
  assert.ok(deferred);
  notifications.ingestMarketAlert(deferred, 240);
  assert.equal(notifications.listInbox("user-a", 240).length, 1);
  assert.ok(notifications.marketWebhookOccurrence(fire.ownerId, fire.ruleId, fire.observedAt, fire.eventId, 240));
  const privacy = source.privacyPort();
  privacy.tombstone("user-a");
  assert.equal(notifications.ackInbox("user-a", id, 241), undefined);
  assert.deepEqual(notifications.listInbox("user-a", 241), []);
  assert.deepEqual(notifications.listOutbox(241), []);
  assert.equal(notifications.marketWebhookOccurrence(fire.ownerId, fire.ruleId, fire.observedAt, fire.eventId, 241), null);
  privacy.purge("user-a");
  assert.equal(source.get("user-a", list.id), null);
  notifications.ingestMarketAlert(fire, 300);
  notifications.ingestMarketAlert(deferred, 300);
  assert.deepEqual(notifications.listInbox("user-a", 300), []);
});

test("S118 non-test profiles refuse new market intake and hide retained notices", () => {
  const { source, fire } = fixture();
  const notifications = new NotificationEngine(config, undefined, source);
  for (const channel of ["in-app", "email", "webhook"] as const) {
    notifications.setPreference("user-a", { enabled: true, category: "market-alert", channel });
  }
  notifications.ingestMarketAlert(fire, 120);
  const id = notifications.listInbox("user-a", 120)[0]!.id;
  const previous = process.env.BARK_FRONTIER_PROFILE;
  try {
    for (const profile of ["production", "devnet", "localnet", "unknown"]) {
      process.env.BARK_FRONTIER_PROFILE = profile;
      assert.throws(() => notifications.ingestMarketAlert(fire, 120), /Q05/);
      for (const enabled of [true, false])
        assert.throws(() => notifications.setPreference("user-a", { category: "market-alert", channel: "in-app", enabled }), /Q05/);
      assert.throws(() => notifications.marketAlertOccurrence(fire.ownerId, fire.ruleId, fire.observedAt, fire.eventId), /Q05/);
      assert.deepEqual(notifications.listInbox("user-a", 120), []);
      assert.deepEqual(notifications.listOutbox(120), []);
      assert.equal(notifications.ackInbox("user-a", id, 120), undefined);
    }
  } finally {
    if (previous === undefined) delete process.env.BARK_FRONTIER_PROFILE;
    else process.env.BARK_FRONTIER_PROFILE = previous;
  }
  assert.equal(notifications.listInbox("user-a", 120).length, 1);
});

test("market notification uses recipient-local copy of only the current qualified firing", () => {
  const { source, fire } = fixture();
  const notifications = new NotificationEngine(config, undefined, source, () => "sv-SE");
  for (const channel of ["in-app", "email", "webhook"] as const) {
    notifications.setPreference("user-a", { category: "market-alert", channel, enabled: true });
  }
  // Caller narration cannot become the retained notification body.
  notifications.ingestMarketAlert({ ...fire, message: "untrusted narration" }, 120);
  assert.deepEqual(notifications.listInbox("user-a", 120), []);
  notifications.ingestMarketAlert(fire, 120);
  const [row] = notifications.listInbox("user-a", 120);
  assert.ok(row);
  assert.equal(row.title, "Observerad marknadsvarning");
  const body = source.localizeFire(fire, "sv");
  assert.ok(body);
  assert.notEqual(body, fire.message);
  assert.equal(row.body, body);
  assert.equal(row.href, fire.sourceHref);
  assert.deepEqual(notifications.listOutbox(120).map(item => [item.channel, item.body, item.state]), [["email", body, "disabled"]]);
  // Localization is not a mutation of the canonical S117 receipt.
  assert.deepEqual(notifications.marketWebhookOccurrence(fire.ownerId, fire.ruleId, fire.observedAt, fire.eventId, 120), fire);
  source.privacyPort().tombstone("user-a");
  assert.deepEqual(notifications.listInbox("user-a", 121), []);
  assert.deepEqual(notifications.listOutbox(121), []);
  assert.equal(notifications.marketWebhookOccurrence(fire.ownerId, fire.ruleId, fire.observedAt, fire.eventId, 121), null);
});
