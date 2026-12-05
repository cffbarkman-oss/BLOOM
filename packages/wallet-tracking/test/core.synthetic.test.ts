import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createProgramRegistry, FixtureReplaySource, type FixtureEvent, type FixturePayload } from "@bark/projection";
import { encodeBase58 } from "@bark/solana";
import { WalletTrackingInputError, WalletTrackingStore, isWalletAddress, parseWalletTrackingFlag,
  walletTrackingReleaseStatus, type TrackingChain } from "../src/index.js";

const wallet = (value: number) => encodeBase58(new Uint8Array(32).fill(value));
const ADDRESS = wallet(7);
const OTHER = wallet(8);
const MINT = wallet(9);
const programs = [...createProgramRegistry().values()];
const PUMP = programs.find(p => p.venue === "pumpfun")!.programId;
const SWAP = programs.find(p => p.venue === "pumpswap")!.programId;
const epoch = 1_800_000_000;
const iso = (value: number) => new Date(value * 1000).toISOString();
function fixture(slot: number, payload: FixturePayload,
  overrides: Partial<Omit<FixtureEvent, "payload">> = {}): FixtureEvent {
  const migration = payload.type === "migration";
  const kind: FixtureEvent["kind"] = migration ? "graduation" : payload.type === "trade" || payload.type === "pump-trade" ? "trade" :
    payload.type === "holders" ? "liquidity" : "launch";
  const base = {
    synthetic: true as const, signature: "synthetic-observation-" + slot, kind,
    source: migration ? "pumpswap" as const : "pumpfun" as const, slot, index: 0,
    blockTime: epoch + slot, observedAt: iso(epoch + slot + 1), commitment: "finalized" as const,
    chain: "solana-localnet", projectId: "project-synthetic", mint: MINT, programId: migration ? SWAP : PUMP,
    ...(migration ? { pool: wallet(11) } : {}), ...overrides,
  };
  return { ...base, id: overrides.id ?? `${base.signature}:${base.source}:${base.kind}:${base.index}`, payload };
}
function trade(trader?: string): FixturePayload {
  return { type: "trade", baseSize: 17n, quoteSize: 23n, ...(trader === undefined ? {} : { trader }) };
}
function enabled(options: { maxEntries?: number; chain?: TrackingChain } = {}): WalletTrackingStore {
  return new WalletTrackingStore({ enabled: true, ...options });
}
function add(store: WalletTrackingStore, user = "alice", address = ADDRESS, key = "create", label = "Watch") {
  const record = store.add(user, { address, label }, epoch, key);
  assert.ok(record);
  return record;
}
function refresh(store: WalletTrackingStore, events: readonly FixtureEvent[]): void {
  store.refresh(new FixtureReplaySource(events));
}
function trackingError(code: WalletTrackingInputError["code"]) {
  return (error: unknown) => error instanceof WalletTrackingInputError && error.code === code;
}

test("tracking is opt-in and rejects other flag values", () => {
  assert.equal(parseWalletTrackingFlag({}), false);
  assert.equal(parseWalletTrackingFlag({ BARK_WALLET_TRACKING: "0" }), false);
  assert.equal(parseWalletTrackingFlag({ BARK_WALLET_TRACKING: "1" }), true);
  for (const flag of ["", "true", "2", " 1"]) assert.throws(() => parseWalletTrackingFlag({ BARK_WALLET_TRACKING: flag }));
  const store = new WalletTrackingStore({ enabled: false });
  assert.throws(() => store.add("alice", { address: ADDRESS, label: "Watch" }, epoch, "retry"), trackingError("not_implemented"));
  assert.throws(() => store.list("alice"), trackingError("not_implemented"));
  assert.throws(() => store.activity("alice", "a".repeat(64)), trackingError("not_implemented"));
  assert.throws(() => store.remove("alice", "a".repeat(64)), trackingError("not_implemented"));
  assert.throws(() => refresh(store, []), trackingError("not_implemented"));
  assert.equal(store.alertEligible("alice", "a".repeat(64), "b".repeat(64)), null);
  assert.deepEqual(walletTrackingReleaseStatus(), { state: "unavailable", reason: "frontier-pending" });
});

test("addresses require canonical base58 and exactly 32 decoded bytes", () => {
  for (const valid of [ADDRESS, OTHER, wallet(0), wallet(255)]) assert.equal(isWalletAddress(valid), true);
  for (const invalid of [null, "", "1".repeat(31), "1".repeat(33), "z".repeat(44), "a".repeat(45),
    "1" + ADDRESS, ADDRESS + " ", "0".repeat(32), "O".repeat(32), "I".repeat(32), "l".repeat(32)]) {
    assert.equal(isWalletAddress(invalid), false);
    assert.throws(() => enabled().add("alice", { address: invalid as string, label: "Watch" }, epoch, "key"), trackingError("bad_request"));
  }
});

test("tracking metadata is private and conveys no ownership", () => {
  const store = enabled();
  const a = add(store);
  const b = add(store, "bob");
  assert.notEqual(a.id, b.id);
  assert.deepEqual(Object.keys(a).sort(), ["address", "createdAt", "id", "label", "synthetic", "visibility"]);
  assert.equal(a.visibility, "private");
  assert.deepEqual(store.list("alice").items, [a]);
  assert.deepEqual(store.list("bob").items, [b]);
  assert.equal(store.get("bob", a.id), null);
  assert.equal(store.activity("bob", a.id), null);
  assert.equal(store.remove("bob", a.id), false);
  assert.equal(store.get("alice", a.id), a);
  assert.throws(() => { (a as { label: string }).label = "Changed"; }, TypeError);
  for (const invalid of [
    { address: ADDRESS, label: "" }, { address: ADDRESS, label: " " }, { address: ADDRESS, label: "a".repeat(101) },
    { address: ADDRESS, label: "a\nb" }, { address: ADDRESS, label: "a\u202eb" },
    { address: ADDRESS, label: "Watch", visibility: "public" }, { address: ADDRESS, label: "Watch", owner: "alice" },
  ]) assert.throws(() => store.add("alice", invalid as Parameters<typeof store.add>[1], epoch, "bad"), trackingError("bad_request"));
});

test("retry key scopes to the current generation without restoring deleted records", () => {
  const store = enabled();
  const first = add(store);
  assert.equal(add(store).id, first.id);
  assert.throws(() => store.add("alice", { address: OTHER, label: "Watch" }, epoch, "create"), trackingError("conflict"));
  const updated = store.add("alice", { address: ADDRESS, label: "Updated" }, epoch + 1, "edit");
  assert.ok(updated);
  assert.equal(updated.id, first.id);
  assert.equal(updated.createdAt, first.createdAt);
  assert.equal(add(store).label, "Updated");
  assert.equal(store.remove("alice", first.id), true);
  assert.equal(store.remove("alice", first.id), false);
  assert.equal(store.add("alice", { address: ADDRESS, label: "Watch" }, epoch + 2, "create"), null);
  const replacement = store.add("alice", { address: ADDRESS, label: "Next" }, epoch + 3, "new-generation")!;
  assert.notEqual(replacement.id, first.id);
  assert.equal(store.add("alice", { address: ADDRESS, label: "Updated" }, epoch + 4, "edit"), null);
  assert.equal(store.remove("alice", first.id), false);
  assert.deepEqual(store.list("alice").items, [replacement]);
  assert.ok(add(store, "bob"));
});

test("capacity preserves retired retry identities rather than evicting them", () => {
  const store = enabled({ maxEntries: 2 });
  const first = add(store);
  assert.equal(store.remove("alice", first.id), true);
  assert.ok(add(store, "alice", OTHER, "other"));
  assert.throws(() => add(store, "alice", ADDRESS, "new"), trackingError("conflict"));
  assert.equal(store.add("alice", { address: ADDRESS, label: "Watch" }, epoch + 1, "create"), null);
});

test("finalized explicit launch, trade and migration evidence yields neutral activity", () => {
  const store = enabled();
  const tracked = add(store);
  const events = [
    fixture(1, { type: "launch", creatorAddress: ADDRESS }),
    fixture(3, trade(ADDRESS)),
    fixture(4, trade(OTHER)),
    fixture(6, { type: "migration", fromCurve: wallet(12), actorAddress: ADDRESS }),
  ];
  refresh(store, events);
  const feed = store.activity("alice", tracked.id)!;
  assert.deepEqual(feed.items.map(item => item.category), ["migration", "trade", "launch"]);
  assert.equal(feed.coverage, "partial");
  assert.equal(feed.attributionCoverage, "unknown");
  assert.equal(feed.gapsTruncated, false);
  assert.deepEqual(feed.gaps, [{ from: 2, to: 2, status: "unknown" }, { from: 5, to: 5, status: "unknown" }]);
  assert.deepEqual(feed.window, { from: 1, to: 6 });
  for (const [item, event] of feed.items.map((item, i) => [item, events[[3, 1, 0][i]]] as const)) {
    assert.equal(item.address, ADDRESS);
    assert.equal(item.blockTime, event.blockTime);
    assert.deepEqual(item.provenance, { eventId: event.id, source: event.source, programId: event.programId,
      chain: "solana-localnet", commitment: "finalized", slot: event.slot, observedAt: event.observedAt });
    assert.equal(item.coverage, "observed");
    assert.deepEqual(Object.keys(item).sort(), ["address", "blockTime", "category", "coverage", "id", "projectId", "provenance", "synthetic"]);
  }
  assert.throws(() => { (feed.items[0]!.provenance as { eventId: string }).eventId = "modified"; }, TypeError);
  (feed.window as { from: number }).from = 999;
  assert.equal(store.activity("alice", tracked.id)?.window?.from, 1);
});

test("missing attribution and other tracks are unknown, never inferred", () => {
  const store = enabled();
  const tracked = add(store);
  assert.deepEqual(store.activity("alice", tracked.id), {
    synthetic: true, items: [], coverage: "unknown", window: null, gaps: [], gapsTruncated: false, attributionCoverage: "unknown",
  });
  refresh(store, [
    fixture(1, trade(ADDRESS), { commitment: "confirmed" }),
    fixture(2, trade(), { pool: ADDRESS }),
    fixture(3, trade("not-a-wallet")),
    fixture(4, { type: "migration", fromCurve: ADDRESS }),
    fixture(5, { type: "holders", snapshotReference: "synthetic-holders", accounts: [{ address: ADDRESS, owner: ADDRESS, amount: "23" }] }),
    fixture(6, { type: "launch", creatorAddress: ADDRESS }, { programId: "unqualified-program" }),
    fixture(7, trade(ADDRESS), { source: "raydium" }),
    fixture(8, trade(ADDRESS), { chain: "solana-devnet" }),
  ]);
  const result = store.activity("alice", tracked.id)!;
  assert.deepEqual(result.items, []);
  assert.equal(result.coverage, "partial");
  assert.equal(result.attributionCoverage, "unknown");
  assert.deepEqual(result.window, { from: 2, to: 7 });
  const dev = enabled({ chain: "solana-devnet" });
  const devTrack = add(dev);
  refresh(dev, [fixture(1, trade(ADDRESS)), fixture(2, trade(ADDRESS), { chain: "solana-devnet" })]);
  assert.equal(dev.activity("alice", devTrack.id)?.items[0]?.provenance.chain, "solana-devnet");
});

test("raw synthetic Pump trade uses the explicit decoded participant", () => {
  const file = JSON.parse(readFileSync("packages/projection/test/fixtures/pipeline-replay.synthetic.json", "utf8")) as {
    synthetic: true; events: FixtureEvent[];
  };
  assert.equal(file.synthetic, true);
  const rawTrade = file.events.find(event => event.payload.type === "pump-trade")!;
  assert.equal(rawTrade.synthetic, true);
  const store = enabled();
  // The hand-built fixture uses zero-filled participant bytes; no public-key ownership claim.
  const tracked = add(store, "alice", wallet(0));
  refresh(store, [rawTrade]);
  const item = store.activity("alice", tracked.id)?.items[0];
  assert.equal(item?.address, wallet(0));
  assert.equal(item?.category, "trade");
  assert.equal(item?.provenance.eventId, rawTrade.id);
});

test("finalized retries deduplicate legacy IDs and retain earliest source timestamp", () => {
  const store = enabled();
  const tracked = add(store);
  const event = fixture(2, trade(ADDRESS));
  const retry = {...event, id: event.signature + ":" + event.index, observedAt: iso(epoch + 90)};
  refresh(store, [retry, event, event]);
  const first = store.activity("alice", tracked.id)!;
  assert.equal(first.items.length, 1);
  assert.equal(first.items[0]?.provenance.observedAt, event.observedAt);
  refresh(store, [retry]);
  assert.deepEqual(store.activity("alice", tracked.id), first);
  assert.throws(() => refresh(store, [event, { ...retry, payload: trade(OTHER) }]), /Conflicting finalized/);
  assert.throws(() => refresh(store, [{ ...event, payload: trade(OTHER) }]), /Conflicting wallet activity/);
  assert.deepEqual(store.activity("alice", tracked.id), first);
});

test("conflicting timestamp, project or slot in duplicate snapshot fails closed", () => {
  const event = fixture(3, trade(ADDRESS));
  for (const changes of [{ blockTime: epoch + 2 }, { projectId: "other-project" }, { slot: 4 }, { programId: SWAP }]) {
    const store = enabled(), tracked = add(store);
    assert.throws(() => refresh(store, [event, { ...event, ...changes }]), /Conflicting finalized/);
    assert.equal(store.activity("alice", tracked.id)?.coverage, "unknown");
  }
});

test("only detached synthetic projection inputs are admitted", () => {
  const store = enabled(), tracked = add(store);
  const source = { synthetic: false, read: () => [fixture(1, trade(ADDRESS))] };
  assert.throws(() => store.refresh(source as unknown as Parameters<typeof store.refresh>[0]));
  assert.throws(() => store.refresh({ synthetic: true, read: () => [{ ...fixture(1, trade(ADDRESS)), synthetic: false } as unknown as FixtureEvent] }));
  assert.equal(store.activity("alice", tracked.id)?.coverage, "unknown");
});

test("activity eligibility rejects old observations across deletion and replay", () => {
  const store = enabled();
  const first = add(store);
  const event = fixture(1, trade(ADDRESS));
  refresh(store, [event]);
  const observation = store.activity("alice", first.id)!.items[0]!;
  assert.equal(store.alertEligible("alice", first.id, observation.id), observation);
  assert.equal(store.alertEligible("bob", first.id, observation.id), null);
  const other = add(store, "bob");
  assert.equal(store.alertEligible("bob", other.id, observation.id), null);
  assert.ok(store.remove("alice", first.id));
  assert.equal(store.alertEligible("alice", first.id, observation.id), null);
  refresh(store, []);
  const second = add(store, "alice", ADDRESS, "replacement");
  refresh(store, [{ ...event, observedAt: iso(epoch + 100) }]);
  assert.equal(store.alertEligible("alice", second.id, observation.id), null);
  assert.equal(store.activity("alice", second.id)?.items[0]?.id, observation.id);
  const newer = fixture(2, trade(ADDRESS));
  refresh(store, [newer, event]);
  const next = store.activity("alice", second.id)!.items[0]!;
  assert.equal(store.alertEligible("alice", second.id, next.id), next);
  const wrongTime = fixture(3, trade(ADDRESS), { observedAt: iso(epoch - 1) });
  refresh(store, [newer, event, wrongTime]);
  assert.equal(store.alertEligible("alice", second.id, store.activity("alice", second.id)!.items[0]!.id), null);
});

test("unattributed occurrences cannot be replayed with a different actor", () => {
  const store = enabled(), tracked = add(store);
  const event = fixture(1, trade());
  refresh(store, [event]);
  refresh(store, []);
  assert.throws(() => refresh(store, [{ ...event, payload: trade(ADDRESS) }]), /Conflicting wallet activity/);
  assert.deepEqual(store.activity("alice", tracked.id)?.items, []);
});

test("tracking and activity cursors are scope-bound and stale generations fail closed", () => {
  const store = enabled(), a = add(store), b = add(store, "alice", OTHER, "other");
  const bob = add(store, "bob");
  const list = store.list("alice", { limit: 1 });
  assert.ok(list.nextCursor);
  assert.throws(() => store.list("bob", { cursor: list.nextCursor }), trackingError("invalid_cursor"));
  const listNext = store.list("alice", { limit: 1, cursor: list.nextCursor });
  assert.equal(listNext.items.length, 1);
  assert.notEqual(listNext.items[0]!.id, list.items[0]!.id);
  refresh(store, [fixture(1, trade(ADDRESS)), fixture(2, trade(ADDRESS)), fixture(3, trade(OTHER))]);
  const page = store.activity("alice", a.id, { limit: 1 })!;
  assert.ok(page.nextCursor);
  for (const [user, record] of [["alice", b], ["bob", bob]] as const)
    assert.throws(() => store.activity(user, record.id, { cursor: page.nextCursor }), trackingError("invalid_cursor"));
  refresh(store, [fixture(1, trade(ADDRESS)), fixture(2, trade(ADDRESS)), fixture(4, trade(ADDRESS))]);
  assert.equal(store.activity("alice", a.id, { cursor: page.nextCursor })?.items[0]?.provenance.slot, 1);
  assert.ok(store.remove("alice", a.id));
  const replacement = add(store, "alice", ADDRESS, "replacement");
  assert.throws(() => store.activity("alice", replacement.id, { cursor: page.nextCursor }), trackingError("invalid_cursor"));
  for (const limit of [0, 201, 0.1, NaN, Infinity])
    assert.throws(() => store.activity("alice", replacement.id, { limit }), trackingError("bad_request"));
});

test("large-wallet pagination retains stable occurrence positions", { timeout: 30_000 }, () => {
  const store = enabled(), record = add(store);
  const count = 12_501;
  const events = Array.from({ length: count }, (_, i) => fixture(i * 2 + 1, trade(ADDRESS)));
  refresh(store, [...events].reverse());
  let cursor: string | undefined;
  const seen = new Set<string>();
  let expected = events.at(-1)!.slot;
  do {
    const page = store.activity("alice", record.id, { limit: 200, cursor })!;
    assert.ok(page.items.length <= 200);
    assert.equal(page.gaps.length, 200);
    assert.equal(page.gapsTruncated, true);
    for (const item of page.items) {
      assert.equal(item.provenance.slot, expected);
      expected -= 2;
      assert.equal(seen.has(item.id), false);
      seen.add(item.id);
    }
    cursor = page.nextCursor;
  } while (cursor);
  assert.equal(seen.size, count);
  assert.equal(expected, -1);
});

test.todo("TODO(frontier: F14): approve Q05/Q14 tracking scope, retention and authorization");
