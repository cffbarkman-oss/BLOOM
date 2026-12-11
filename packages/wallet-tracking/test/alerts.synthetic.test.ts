import assert from "node:assert/strict";
import test from "node:test";
import { NotificationEngine, NOTIFICATION_CHANNELS } from "@bark/notify";
import { createVenueRegistry, type FixtureEvent } from "@bark/projection";
import { encodeBase58 } from "@bark/solana";
import { WalletTrackingStore, walletActivityNotificationAccess, walletActivityNotificationEvent } from "../src/index.js";

const config = { synthetic: true, retentionSeconds: 3600, dedupeWindowSeconds: 0, maxEntries: 100 } as const;
const address = encodeBase58(new Uint8Array(32).fill(7));
const programId = [...createVenueRegistry().values()].find(venue => venue.name === "pump.fun")!.programId;
const trade = (signature: string, blockTime: number, slot: number): FixtureEvent => ({
  synthetic: true, chain: "solana-localnet", projectId: "fixture-project", mint: encodeBase58(new Uint8Array(32).fill(8)),
  programId, commitment: "finalized", observedAt: new Date((blockTime + 1) * 1000).toISOString(),
  id: `${signature}:pumpfun:trade:0`, signature, source: "pumpfun", index: 0, kind: "trade", slot, blockTime,
  payload: { type: "trade", baseSize: 1n, quoteSize: 1n, trader: address },
});
const source = (...records: FixtureEvent[]) => ({ synthetic: true as const, read: () => records });

test("wallet adapter observes disabled feature flag", () => {
  const tracking = new WalletTrackingStore({ enabled: false });
  assert.equal(walletActivityNotificationAccess(tracking), undefined);
  assert.equal(walletActivityNotificationEvent(tracking, "user-a", "a".repeat(64), "b".repeat(64)), null);
});

test("current observation binds one private recipient", () => {
  const tracking = new WalletTrackingStore({ enabled: true });
  const a = tracking.add("user-a", { address, label: "fixture-label" }, 1000, "request-a")!;
  const b = tracking.add("user-b", { address, label: "fixture-label-b" }, 1000, "request-b")!;
  tracking.refresh(source(trade("fixture-sig", 1010, 1)));
  const activity = tracking.activity("user-a", a.id)!.items[0];
  const event = walletActivityNotificationEvent(tracking, "user-a", a.id, activity.id)!;
  assert.deepEqual(event, {
    synthetic: true, kind: "wallet-activity", eventId: `wallet-activity:${a.id}:${activity.id}`, subjectId: a.id,
    observedAt: 1010, recipientIds: ["user-a"],
  });
  assert.equal(walletActivityNotificationEvent(tracking, "user-b", a.id, activity.id), null);
  assert.equal(walletActivityNotificationEvent(tracking, "user-a", a.id, "a".repeat(64)), null);
  assert.equal(walletActivityNotificationEvent(tracking, "user-a", b.id, activity.id), null);
  const engine = new NotificationEngine(config, walletActivityNotificationAccess(tracking));
  for (const user of ["user-a", "user-b"]) for (const channel of NOTIFICATION_CHANNELS) {
    engine.setPreference(user, { category: "wallet-activity", channel, enabled: true });
  }
  engine.ingest({ ...event, observedAt: 1011 }, 1011);
  assert.deepEqual(engine.listInbox("user-a", 1011), []);
  engine.ingest({ ...event, recipientIds: ["user-a", "user-b"] }, 1011);
  const rows = engine.listInbox("user-a", 1011);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].href, "/v1/wallet-tracking");
  assert(!JSON.stringify(rows).includes(address));
  assert(!JSON.stringify(rows).includes(a.id));
  assert(!JSON.stringify(rows).includes(activity.id));
  assert(!JSON.stringify(rows).includes("fixture-label"));
  assert.deepEqual(engine.listInbox("user-b", 1011), []);
  assert.deepEqual(engine.listOutbox(1011), []);
  engine.ingest(event, 1012);
  assert.deepEqual(engine.listInbox("user-a", 1012), rows);
});

test("deleted-list replay cannot notify a new incarnation", () => {
  const tracking = new WalletTrackingStore({ enabled: true });
  const a = tracking.add("user-a", { address, label: "fixture-label" }, 1000, "request-a")!;
  const old = trade("old-occurrence", 1010, 1);
  tracking.refresh(source(old));
  const activityId = tracking.activity("user-a", a.id)!.items[0].id;
  const event = walletActivityNotificationEvent(tracking, "user-a", a.id, activityId)!;
  const engine = new NotificationEngine(config, walletActivityNotificationAccess(tracking));
  engine.setPreference("user-a", { category: "wallet-activity", channel: "in-app", enabled: true });
  engine.ingest(event, 1011);
  const oldInboxId = engine.listInbox("user-a", 1011)[0].id;
  tracking.remove("user-a", a.id);
  const again = tracking.add("user-a", { address, label: "fixture-new-label" }, 1020, "request-b")!;
  assert.notEqual(again.id, a.id);
  // Replay aliases and a later source observation time do not make the old
  // on-chain occurrence a new alert.
  tracking.refresh(source({ ...old, id: `${old.signature}:0`, observedAt: new Date(1025000).toISOString() }));
  assert.equal(walletActivityNotificationEvent(tracking, "user-a", a.id, activityId), null);
  assert.equal(walletActivityNotificationEvent(tracking, "user-a", again.id, activityId), null);
  engine.ingest(event, 1025);
  assert.equal(engine.ackInbox("user-a", oldInboxId, 1025), undefined);
  assert.deepEqual(engine.listInbox("user-a", 1025), []);
  tracking.refresh(source(old, trade("new-occurrence", 1030, 2)));
  const next = tracking.activity("user-a", again.id)!.items.find(item => item.id !== activityId)!;
  engine.ingest(walletActivityNotificationEvent(tracking, "user-a", again.id, next.id)!, 1031);
  assert.equal(engine.listInbox("user-a", 1031).length, 1);
  assert.notEqual(engine.listInbox("user-a", 1031)[0].id, oldInboxId);
});

test.todo("TODO(frontier: F14) Q05/Q14 real-purpose tracking notice consent and retention");
