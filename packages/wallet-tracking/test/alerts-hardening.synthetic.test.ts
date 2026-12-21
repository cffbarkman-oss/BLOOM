import assert from "node:assert/strict";
import test from "node:test";
import { createVenueRegistry, type FixtureEvent } from "@bark/projection";
import { encodeBase58 } from "@bark/solana";
import { WalletTrackingStore, walletActivityNotificationAccess, walletActivityNotificationEvent } from "../src/index.js";

// Offline synthetic hardening checks for the wallet-activity notification
// adapters. A null, primitive or malformed store fails closed. So does a bad
// observedAt. Neither may throw.

const trackingId = "a".repeat(64);
const activityId = "b".repeat(64);
const eventId = `wallet-activity:${trackingId}:${activityId}`;
const asStore = (value: unknown) => value as WalletTrackingStore;

/** Duck-typed store that answers every lookup and records each call. */
function countingStore(blockTime: number) {
  const lookups: string[][] = [];
  const store = asStore({
    enabled: true,
    alertEligible(userId: string, tracked: string, activity: string) {
      lookups.push([userId, tracked, activity]);
      return { synthetic: true, id: activity, blockTime };
    },
  });
  return { store, lookups };
}

/** Both adapters must refuse the store without throwing or consulting it. */
function assertRefused(tracking: unknown, lookups: readonly unknown[] = []) {
  assert.equal(walletActivityNotificationEvent(asStore(tracking), "user-a", trackingId, activityId), null);
  assert.equal(walletActivityNotificationAccess(asStore(tracking)), undefined);
  assert.equal(lookups.length, 0);
}

test("null and undefined stores fail closed in both adapters", () => {
  assertRefused(null);
  assertRefused(undefined);
});

test("primitive and function stores count as disabled", () => {
  const lookups: unknown[] = [];
  const alertEligible = (...args: unknown[]) => { lookups.push(args); return { synthetic: true, id: activityId, blockTime: 1 }; };
  for (const tracking of [0, 1, true, "enabled", Symbol("store"), 1n]) assertRefused(tracking, lookups);
  // A callable with the right fields is not a store.
  assertRefused(Object.assign(() => undefined, { enabled: true, alertEligible }), lookups);
});

test("malformed store objects never reach alertEligible", () => {
  const lookups: unknown[] = [];
  const alertEligible = (...args: unknown[]) => { lookups.push(args); return { synthetic: true, id: activityId, blockTime: 1 }; };
  const bare = Object.create(null) as { enabled?: boolean };
  bare.enabled = true;
  for (const tracking of [
    {}, [], bare,
    { enabled: "true", alertEligible }, { enabled: 1, alertEligible }, { enabled: false, alertEligible },
    { enabled: true }, { enabled: true, alertEligible: "lookup" }, { enabled: true, alertEligible: null },
  ]) assertRefused(tracking, lookups);
});

test("throwing accessors and revoked proxies fail closed", () => {
  const revocable = Proxy.revocable({ enabled: true, alertEligible: () => null }, {});
  revocable.revoke();
  for (const tracking of [
    { get enabled(): boolean { throw new TypeError("synthetic flag read failure"); }, alertEligible: () => null },
    { enabled: true, get alertEligible(): never { throw new Error("synthetic method read failure"); } },
    new Proxy({}, { get() { throw new Error("synthetic trap failure"); } }),
    revocable.proxy,
  ]) assertRefused(tracking);
});

test("a store whose lookup throws yields no event", () => {
  const tracking = asStore({ enabled: true, alertEligible: () => { throw new TypeError("synthetic lookup failure"); } });
  assert.equal(walletActivityNotificationEvent(tracking, "user-a", trackingId, activityId), null);
  const access = walletActivityNotificationAccess(tracking);
  assert.ok(access);
  assert.equal(access.allows("user-a", trackingId, 1010, eventId), false);
});

test("allows refuses an invalid observedAt before any store lookup", () => {
  const { store, lookups } = countingStore(1010);
  const access = walletActivityNotificationAccess(store);
  assert.ok(access);
  const invalid: unknown[] = [
    Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, -1010, 1010.5, 2 ** 53,
    Number.MAX_VALUE, Number.MIN_VALUE, "1010", 1010n, null, undefined, { valueOf: () => 1010 }, [1010],
  ];
  for (const observedAt of invalid) {
    assert.equal(access.allows("user-a", trackingId, observedAt as number, eventId), false, String(observedAt));
  }
  assert.equal(lookups.length, 0);
  // A well-formed time still goes to the store, and only an exact match passes.
  assert.equal(access.allows("user-a", trackingId, 1010, eventId), true);
  assert.equal(access.allows("user-a", trackingId, 1011, eventId), false);
  assert.deepEqual(lookups, [["user-a", trackingId, activityId], ["user-a", trackingId, activityId]]);
});

test("observedAt boundaries zero and max safe integer pass", () => {
  for (const blockTime of [0, Number.MAX_SAFE_INTEGER]) {
    const { store, lookups } = countingStore(blockTime);
    const access = walletActivityNotificationAccess(store);
    assert.ok(access);
    assert.equal(access.allows("user-a", trackingId, blockTime, eventId), true);
    assert.deepEqual(walletActivityNotificationEvent(store, "user-a", trackingId, activityId), {
      synthetic: true, kind: "wallet-activity", eventId, subjectId: trackingId, observedAt: blockTime, recipientIds: ["user-a"],
    });
    assert.equal(lookups.length, 2);
  }
});

test("allows rechecks the feature flag on every call", () => {
  let flag: unknown = true;
  const lookups: unknown[] = [];
  const tracking = asStore({
    get enabled() { return flag; },
    alertEligible: (...args: unknown[]) => { lookups.push(args); return { synthetic: true, id: activityId, blockTime: 1010 }; },
  });
  const access = walletActivityNotificationAccess(tracking);
  assert.ok(access);
  assert.equal(access.allows("user-a", trackingId, 1010, eventId), true);
  for (const next of [false, "true", 1, null]) {
    flag = next;
    assert.equal(access.allows("user-a", trackingId, 1010, eventId), false);
    assert.equal(walletActivityNotificationEvent(tracking, "user-a", trackingId, activityId), null);
  }
  assert.equal(lookups.length, 1);
});

test("real store binding refuses malformed observation times", () => {
  const address = encodeBase58(new Uint8Array(32).fill(7));
  const programId = [...createVenueRegistry().values()].find(venue => venue.name === "pump.fun")!.programId;
  const trade: FixtureEvent = {
    synthetic: true, chain: "solana-localnet", projectId: "fixture-project", mint: encodeBase58(new Uint8Array(32).fill(8)),
    programId, commitment: "finalized", observedAt: new Date(1011 * 1000).toISOString(),
    id: "fixture-sig:pumpfun:trade:0", signature: "fixture-sig", source: "pumpfun", index: 0, kind: "trade", slot: 1,
    blockTime: 1010, payload: { type: "trade", baseSize: 1n, quoteSize: 1n, trader: address },
  };
  const tracking = new WalletTrackingStore({ enabled: true });
  const tracked = tracking.add("user-a", { address, label: "fixture-label" }, 1000, "request-a")!;
  tracking.refresh({ synthetic: true, read: () => [trade] });
  const activity = tracking.activity("user-a", tracked.id)!.items[0];
  const realEventId = `wallet-activity:${tracked.id}:${activity.id}`;
  const access = walletActivityNotificationAccess(tracking);
  assert.ok(access);
  assert.equal(access.allows("user-a", tracked.id, 1010, realEventId), true);
  for (const observedAt of [1010.5, -1010, Number.NaN, Number.POSITIVE_INFINITY, "1010" as unknown as number]) {
    assert.equal(access.allows("user-a", tracked.id, observedAt, realEventId), false);
  }
  assert.equal(walletActivityNotificationAccess(new WalletTrackingStore({ enabled: false })), undefined);
});
