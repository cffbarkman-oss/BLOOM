import test from "node:test";
import assert from "node:assert/strict";
import { NotificationEngine, NOTIFICATION_CHANNELS, type NotificationEvent, type WalletActivityAccess } from "../src/index.js";

const config = { synthetic: true, retentionSeconds: 600, dedupeWindowSeconds: 0, maxEntries: 100 } as const;
const now = 1000;
const event: NotificationEvent = {
  synthetic: true, kind: "wallet-activity", eventId: "wallet-fixture:1", subjectId: "fixture-record", observedAt: now,
  recipientIds: ["user-a", "user-b", "user-c"],
};

test("wallet notices require the host flag and in-app opt-in", () => {
  const absent = new NotificationEngine(config);
  absent.setPreference("user-a", { category: "wallet-activity", channel: "in-app", enabled: true });
  absent.ingest(event, now);
  assert.deepEqual(absent.listInbox("user-a", now), []);

  const store = new NotificationEngine(config, { synthetic: true, enabled: true, allows: () => true });
  store.ingest(event, now);
  store.setPreference("user-a", { category: "wallet-activity", channel: "in-app", enabled: true });
  store.ingest(event, now + 1);
  // The earlier opted-out event cannot be made into a new notice by replay.
  assert.deepEqual(store.listInbox("user-a", now + 1), []);
  store.ingest({ ...event, eventId: "wallet-fixture:2", observedAt: now + 1 }, now + 1);
  assert.equal(store.listInbox("user-a", now + 1).length, 1);
});

test("wallet notices are current-member scoped and in-app only", () => {
  const store = new NotificationEngine(config, { synthetic: true, enabled: true,
    allows: (user, subject, at, id) => user === "user-a" && subject === event.subjectId && at === now && id === event.eventId });
  for (const channel of NOTIFICATION_CHANNELS) for (const user of event.recipientIds) {
    store.setPreference(user, { category: "wallet-activity", channel, enabled: true });
  }
  store.ingest(event, now);
  const [item] = store.listInbox("user-a", now);
  assert.deepEqual(item, {
    synthetic: true, id: item.id, category: "wallet-activity", title: "Wallet activity", body: "Wallet activity observed.",
    href: "/v1/wallet-tracking", createdAt: now, acknowledgedAt: null,
  });
  assert.deepEqual(store.listOutbox(now), []);
  for (const user of ["user-b", "user-c"]) {
    assert.deepEqual(store.listInbox(user, now), []);
    assert.equal(store.ackInbox(user, item.id, now), undefined);
  }
});

test("wallet deletion removes visible and deferred notices", () => {
  let current = true;
  const store = new NotificationEngine(config, { synthetic: true, enabled: true, allows: () => current });
  store.setPreference("user-a", { category: "wallet-activity", channel: "in-app", enabled: true });
  store.ingest(event, now);
  const visible = store.listInbox("user-a", now)[0];
  store.setPreference("user-a", { category: "wallet-activity", channel: "in-app", enabled: true,
    quietHours: { timeZone: "UTC", start: "00:00", end: "00:20" } });
  const deferred = { ...event, eventId: "wallet-fixture:2", observedAt: now + 1 };
  store.ingest(deferred, now + 1);
  current = false;
  assert.equal(store.ackInbox("user-a", visible.id, now + 2), undefined);
  assert.deepEqual(store.listInbox("user-a", now + 2), []);
  // Even renewed access cannot revive a previously removed row.
  current = true;
  store.ingest(event, now + 3);
  store.ingest(deferred, now + 3);
  assert.deepEqual(store.listInbox("user-a", 1200), []);
});

test("invalid or throwing wallet access fails closed", () => {
  for (const access of [
    { synthetic: false, enabled: true, allows: () => true },
    { synthetic: true, enabled: false, allows: () => true },
    { synthetic: true, enabled: true, allows: () => "true" },
    { synthetic: true, enabled: true, allows: () => { throw new Error("private detail"); } },
  ]) {
    const store = new NotificationEngine(config, access as WalletActivityAccess);
    store.setPreference("user-a", { category: "wallet-activity", channel: "in-app", enabled: true });
    store.ingest(event, now);
    assert.deepEqual(store.listInbox("user-a", now), []);
  }
});
