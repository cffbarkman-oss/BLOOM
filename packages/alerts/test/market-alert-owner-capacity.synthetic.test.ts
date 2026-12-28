import assert from "node:assert/strict";
import test from "node:test";
import { PrivacyRequests } from "@bark/compliance";
import { MarketAlertInputError, MarketAlertService, type MarketAlertRuleInput, type MarketWatchlistInput } from "../src/market-alerts.js";

const storeId = "market-alert-watchlists";
const asset = { chain: "synthetic-chain", address: "synthetic-token" };
const rule: MarketAlertRuleInput = { asset, metric: "price", intervalSeconds: 60, unit: "quote:synthetic-quote-per-base-unit",
  sourceId: "market-candles-finalized", cooldownSeconds: 0, condition: { kind: "above", threshold: "10" } };
const empty: MarketWatchlistInput = { assets: [], rules: [] };
const watched: MarketWatchlistInput = { assets: [asset], rules: [rule] };
const full = { name: "MarketAlertInputError", message: "synthetic market alert capacity limit reached" };
const refused = { name: "MarketAlertInputError", message: "invalid synthetic market alert input" };
const setup = (maxOwners: number) => {
  const service = new MarketAlertService({ synthetic: true, maxOwners });
  return { service, privacy: service.privacyPort() };
};

test("ten deletion cycles at two owners never block a new owner", () => {
  const { service, privacy } = setup(2);
  const kept = service.create("owner-live", watched);
  const deleted: string[] = [];
  for (let cycle = 0; cycle < 10; cycle++) {
    const subject = `owner-${cycle}`;
    const list = service.create(subject, watched);
    assert.equal(service.get(subject, list.id), list);
    assert.throws(() => service.create("owner-extra", empty), full, `cycle ${cycle} holds two live owners`);
    privacy.tombstone(subject);
    privacy.purge(subject);
    deleted.push(subject);
    for (const gone of deleted) {
      assert.throws(() => service.create(gone, empty), refused, `${gone} stays refused after cycle ${cycle}`);
      assert.deepEqual(service.list(gone), []);
      assert.deepEqual(privacy.exportRows(gone), []);
    }
  }
  assert.equal(deleted.length, 10);
  assert.deepEqual(service.list("owner-live"), [kept]);
  // The bound itself is unchanged: exactly one place is free.
  service.create("owner-last", empty);
  assert.throws(() => service.create("owner-extra", empty), full);
});

test("a deleted owner with lists keeps its place until the purge", () => {
  const { service, privacy } = setup(2);
  service.create("owner-a", empty);
  service.create("owner-b", watched);
  privacy.tombstone("owner-b");
  assert.throws(() => service.create("owner-c", empty), full);
  privacy.tombstone("owner-b");
  assert.throws(() => service.create("owner-c", empty), full, "a repeated tombstone frees nothing");
  privacy.purge("owner-b");
  const list = service.create("owner-c", empty);
  assert.deepEqual(service.list("owner-c"), [list]);
  // A retried deletion of the first owner cannot free the place now in use.
  privacy.tombstone("owner-b");
  privacy.purge("owner-b");
  assert.throws(() => service.create("owner-d", empty), full);
  assert.deepEqual(service.list("owner-c"), [list]);
});

test("a full service completes an unknown user's deletion as purged", () => {
  const { service } = setup(1);
  const kept = service.create("owner-live", watched);
  const requests = new PrivacyRequests({ synthetic: true,
    adapters: [service.privacyPort(() => ({ triggerAt: 0n, hold: false }))],
    retention: { [`retention.${storeId}.seconds`]: 60n } });
  const deletion = requests.create("owner-unknown", "delete", 100n);
  const result = requests.run(deletion.id, 100n);
  const outcome = result?.stores.find(store => store.storeId === storeId);
  assert.equal(outcome?.status, "purged");
  // One finished store never stands in for the stores with no adapter here.
  assert.equal(result?.status, "review-required");
  assert.deepEqual(service.list("owner-live"), [kept]);
  // Refused as deleted while full, and still refused once a place is free.
  assert.throws(() => service.create("owner-unknown", empty), refused);
  assert.equal(service.delete("owner-live", kept.id), true);
  assert.throws(() => service.create("owner-unknown", empty), refused);
  assert.throws(() => service.create("owner-unknown", watched), refused);
  assert.deepEqual(service.list("owner-unknown"), []);
  service.create("owner-new", empty);
});

test("more unknown deletions than the largest owner bound use no places", () => {
  const { service, privacy } = setup(3);
  service.create("owner-0", empty);
  for (let i = 0; i < 1001; i++) {
    privacy.tombstone(`unknown-${i}`);
    privacy.purge(`unknown-${i}`);
  }
  service.create("owner-1", empty);
  service.create("owner-2", empty);
  assert.throws(() => service.create("owner-3", empty), full);
  for (const i of [0, 1, 500, 1000]) assert.throws(() => service.create(`unknown-${i}`, empty), refused);
});

test("an existing owner can add lists at the bound, and an emptied owner frees its place", () => {
  const { service, privacy } = setup(1);
  const first = service.create("owner-a", empty);
  const second = service.create("owner-a", empty);
  assert.throws(() => service.create("owner-b", empty), full);
  assert.equal(service.delete("owner-a", first.id), true);
  assert.throws(() => service.create("owner-b", empty), full, "one list still holds the place");
  assert.equal(service.delete("owner-a", second.id), true);
  service.create("owner-b", empty);
  // The emptied owner holds nothing now, so its deletion is an unknown user's.
  privacy.tombstone("owner-a");
  privacy.purge("owner-a");
  assert.throws(() => service.create("owner-a", empty), refused);
  assert.equal(service.list("owner-b").length, 1);
});

test("a purge also returns the deleted owner's share of the total rule limit", () => {
  const { service, privacy } = setup(6);
  const heavy: MarketWatchlistInput = { assets: [asset], rules: Array.from({ length: 50 }, () => rule) };
  for (let i = 0; i < 100; i++) service.create(`owner-${i % 5}`, heavy);
  assert.throws(() => service.create("owner-new", watched), full);
  privacy.tombstone("owner-0");
  assert.throws(() => service.create("owner-new", watched), full);
  privacy.purge("owner-0");
  for (let i = 0; i < 20; i++) service.create("owner-new", heavy);
  assert.throws(() => service.create("owner-other", watched), full);
});

test("a full service still refuses malformed subjects and a purge without a tombstone", () => {
  const { service, privacy } = setup(1);
  const kept = service.create("owner-live", watched);
  for (const subject of ["", " owner-live", "owner-live\n", "owner/live", "o".repeat(201), null, undefined, 7]) {
    assert.throws(() => privacy.tombstone(subject as string), refused);
    assert.throws(() => privacy.purge(subject as string), refused);
  }
  assert.throws(() => privacy.purge("owner-live"), refused);
  assert.throws(() => privacy.purge("owner-unknown"), refused);
  assert.throws(() => service.create("owner-new", empty), MarketAlertInputError);
  assert.equal(service.get("owner-live", kept.id), kept);
  assert.equal(service.hasRule("owner-live", kept.rules[0]!.id), true);
});
