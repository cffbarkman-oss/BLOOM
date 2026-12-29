import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { createProgramRegistry, FixtureReplaySource, type FixtureEvent, type FixturePayload } from "@bark/projection";
import { encodeBase58 } from "@bark/solana";
import { WalletTrackingInputError, WalletTrackingStore, type TrackedWallet } from "../src/index.js";
import { walletActivityFeed, type WalletActivityFeedPage } from "../src/activity-feed.js";

const wallet = (value: number) => encodeBase58(new Uint8Array(32).fill(value));
const ADDRESS = wallet(7);
const OTHER = wallet(8);
const MINT = wallet(9);
const UNTRACKED = wallet(13);
const programs = [...createProgramRegistry().values()];
const PUMP = programs.find(p => p.venue === "pumpfun")!.programId;
const SWAP = programs.find(p => p.venue === "pumpswap")!.programId;
const epoch = 1_800_000_000;
const iso = (value: number) => new Date(value * 1000).toISOString();
const itemKeys = ["address", "blockTime", "coverage", "id", "mint", "projectId", "provenance", "side", "synthetic", "trackingId"];

function fixture(slot: number, payload: FixturePayload,
  overrides: Partial<Omit<FixtureEvent, "payload">> = {}): FixtureEvent {
  const migration = payload.type === "migration";
  const kind: FixtureEvent["kind"] = migration ? "graduation" : payload.type === "trade" ? "trade" : "launch";
  const base = {
    synthetic: true as const, signature: "synthetic-feed-" + slot, kind,
    source: migration ? "pumpswap" as const : "pumpfun" as const, slot, index: 0,
    blockTime: epoch + slot, observedAt: iso(epoch + slot + 1), commitment: "finalized" as const,
    chain: "solana-localnet", projectId: "project-synthetic", mint: MINT, programId: migration ? SWAP : PUMP,
    ...(migration ? { pool: wallet(11) } : {}), ...overrides,
  };
  return { ...base, id: overrides.id ?? `${base.signature}:${base.source}:${base.kind}:${base.index}`, payload };
}
function trade(trader?: string, side?: "buy" | "sell"): FixturePayload {
  return { type: "trade", baseSize: 17n, quoteSize: 23n, ...(trader === undefined ? {} : { trader }),
    ...(side === undefined ? {} : { side }) };
}
function enabled(): WalletTrackingStore {
  return new WalletTrackingStore({ enabled: true });
}
function track(store: WalletTrackingStore, user: string, address: string, key: string, label = "Watch"): TrackedWallet {
  const record = store.add(user, { address, label }, epoch, key);
  assert.ok(record);
  return record;
}
function feed(store: WalletTrackingStore, user: string, events: readonly FixtureEvent[],
  options?: Parameters<typeof walletActivityFeed>[3]): WalletActivityFeedPage {
  return walletActivityFeed(store, user, new FixtureReplaySource(events), options);
}
function trackingError(code: WalletTrackingInputError["code"]) {
  return (error: unknown) => error instanceof WalletTrackingInputError && error.code === code;
}

describe("wallet activity feed", () => {
  test("tracked buys and sells become one neutral feed", () => {
    const store = enabled();
    const own = track(store, "alice", ADDRESS, "own");
    const other = track(store, "alice", OTHER, "other");
    const events = [
      fixture(1, { type: "launch", creatorAddress: ADDRESS }),
      fixture(2, trade(ADDRESS, "buy")),
      fixture(3, trade(OTHER, "sell")),
      fixture(4, trade(ADDRESS)),
      fixture(5, { type: "migration", fromCurve: wallet(12), actorAddress: ADDRESS }),
      fixture(6, trade(UNTRACKED, "buy")),
    ];
    store.refresh(new FixtureReplaySource(events));
    const page = feed(store, "alice", events);
    assert.deepEqual(page.items.map(item => [item.provenance.slot, item.trackingId, item.address, item.side]), [
      [4, own.id, ADDRESS, "unknown"], [3, other.id, OTHER, "sell"], [2, own.id, ADDRESS, "buy"],
    ]);
    assert.equal(page.coverage, "partial");
    assert.deepEqual(page.window, { from: 1, to: 6 });
    assert.deepEqual(page.gaps, []);
    assert.equal(page.gapsTruncated, false);
    assert.equal(page.attributionCoverage, "unknown");
    assert.equal(page.nextCursor, undefined);
    const stored = [...store.activity("alice", own.id)!.items, ...store.activity("alice", other.id)!.items];
    for (const item of page.items) {
      assert.deepEqual(Object.keys(item).sort(), itemKeys);
      assert.ok(Object.isFrozen(item));
      const activity = stored.find(entry => entry.id === item.id)!;
      assert.equal(activity.category, "trade");
      assert.deepEqual(item.provenance, activity.provenance);
      assert.equal(item.blockTime, activity.blockTime);
      assert.equal(item.projectId, "project-synthetic");
      assert.equal(item.mint, MINT);
      assert.equal(item.coverage, "observed");
      assert.equal(item.synthetic, true);
    }
    assert.throws(() => { (page.items[0] as { side: string }).side = "buy"; }, TypeError);
  });

  test("a decoded Pump trade takes its side from the venue log", () => {
    const file = JSON.parse(readFileSync("packages/projection/test/fixtures/pipeline-replay.synthetic.json", "utf8")) as {
      synthetic: true; events: FixtureEvent[];
    };
    const rawTrade = file.events.find(event => event.payload.type === "pump-trade")!;
    const store = enabled();
    // Zero-filled participant bytes in the hand-built fixture; no ownership claim.
    const tracked = track(store, "alice", wallet(0), "zero");
    store.refresh(new FixtureReplaySource([rawTrade]));
    const [item] = feed(store, "alice", [rawTrade]).items;
    assert.equal(item?.trackingId, tracked.id);
    assert.equal(item?.side, "buy");
    assert.equal(item?.mint, rawTrade.mint);
    assert.equal(item?.provenance.eventId, rawTrade.id);
  });

  test("each principal reads only its own private list", () => {
    const store = enabled();
    const alice = track(store, "alice", ADDRESS, "alice", "Alice private label");
    const bobShared = track(store, "bob", ADDRESS, "bob-shared", "Bob private label");
    const bobOther = track(store, "bob", OTHER, "bob-other", "Bob other label");
    const events = [fixture(1, trade(ADDRESS, "buy")), fixture(2, trade(OTHER, "sell"))];
    store.refresh(new FixtureReplaySource(events));
    const own = feed(store, "alice", events);
    assert.deepEqual(own.items.map(item => [item.trackingId, item.side]), [[alice.id, "buy"]]);
    const text = JSON.stringify(own);
    for (const hidden of [bobShared.id, bobOther.id, OTHER, "Bob private label", "Bob other label", "Alice private label"]) {
      assert.ok(!text.includes(hidden));
    }
    const bob = feed(store, "bob", events);
    assert.deepEqual(bob.items.map(item => [item.trackingId, item.side]), [[bobOther.id, "sell"], [bobShared.id, "buy"]]);
    assert.ok(!JSON.stringify(bob).includes(alice.id));
    assert.equal(bob.items.find(item => item.address === ADDRESS)?.id, own.items[0]?.id);
    assert.deepEqual(feed(store, "carol", events), {
      synthetic: true, coverage: "unknown", window: null, gaps: [], gapsTruncated: false, attributionCoverage: "unknown", items: [],
      freshness: { level: "unknown", reasons: ["coverage-unknown", "no-observed-trade", "clock-missing"],
        asOf: null, maxAgeSeconds: null, newestTradeAt: null, ageSeconds: null },
      conflicts: [], conflictsTruncated: false,
    });
  });

  test("privacy and request refusals fail closed", () => {
    const events = [fixture(1, trade(ADDRESS, "buy")), fixture(2, trade(ADDRESS, "sell"))];
    const disabled = new WalletTrackingStore({ enabled: false });
    assert.throws(() => feed(disabled, "alice", events), trackingError("not_implemented"));
    const store = enabled();
    track(store, "alice", ADDRESS, "alice");
    store.refresh(new FixtureReplaySource(events));
    for (const principal of ["", " alice", "a b", "x".repeat(201), null, 7]) {
      assert.throws(() => feed(store, principal as string, events), trackingError("bad_request"));
    }
    for (const selector of [{ address: ADDRESS }, { userId: "bob" }, { visibility: "public" }, { trackingId: "a".repeat(64) },
      [], new Date(0), { [Symbol("limit")]: 1 }]) {
      assert.throws(() => feed(store, "alice", events, selector as Parameters<typeof walletActivityFeed>[3]), trackingError("bad_request"));
    }
    for (const limit of [0, 201, 1.5, Number.NaN]) {
      assert.throws(() => feed(store, "alice", events, { limit }), trackingError("bad_request"));
    }
    const first = feed(store, "alice", events, { limit: 1 });
    assert.ok(first.nextCursor);
    track(store, "bob", ADDRESS, "bob");
    assert.throws(() => feed(store, "bob", events, { cursor: first.nextCursor }), trackingError("invalid_cursor"));
    for (const cursor of ["", "not-a-cursor", 7]) {
      assert.throws(() => feed(store, "alice", events, { cursor: cursor as string }), trackingError("invalid_cursor"));
    }
    assert.throws(() => walletActivityFeed(store, "alice", { synthetic: false, read: () => events } as never), /synthetic/);
    assert.throws(() => walletActivityFeed(store, "alice", { synthetic: true, read: () => null } as never), /synthetic/);
    assert.throws(() => walletActivityFeed({ enabled: true, list: () => ({ items: [] }) } as never, "alice",
      new FixtureReplaySource(events)), TypeError);
  });

  test("deleted generations leave the feed and invalidate their cursors", () => {
    const store = enabled();
    const removed = track(store, "alice", ADDRESS, "first");
    const kept = track(store, "alice", OTHER, "kept");
    const events = [fixture(1, trade(OTHER, "buy")), fixture(2, trade(ADDRESS, "sell"))];
    store.refresh(new FixtureReplaySource(events));
    const first = feed(store, "alice", events, { limit: 1 });
    assert.equal(first.items[0]?.trackingId, removed.id);
    assert.ok(store.remove("alice", removed.id));
    assert.throws(() => feed(store, "alice", events, { cursor: first.nextCursor }), trackingError("invalid_cursor"));
    assert.deepEqual(feed(store, "alice", events).items.map(item => item.trackingId), [kept.id]);
    assert.equal(store.add("alice", { address: ADDRESS, label: "Watch" }, epoch + 1, "first"), null);
    const again = track(store, "alice", ADDRESS, "second");
    const page = feed(store, "alice", events);
    assert.deepEqual(page.items.map(item => item.trackingId), [again.id, kept.id]);
    assert.ok(!JSON.stringify(page).includes(removed.id));
  });

  test("order and de-duplication do not depend on input order", () => {
    const sameSlot = (index: number, side: "buy" | "sell") =>
      fixture(5, trade(ADDRESS, side), { signature: "synthetic-feed-slot-5-" + index });
    const base = fixture(3, trade(OTHER, "sell"));
    const events = [
      fixture(1, trade(ADDRESS, "buy")), base, sameSlot(0, "buy"), sameSlot(1, "sell"), sameSlot(2, "buy"),
      // A legacy-identifier retry and an exact repeat of the same finalized occurrence.
      { ...base, id: base.signature + ":" + base.index, observedAt: iso(epoch + 90) },
      { ...base },
    ];
    const read = (order: readonly FixtureEvent[]) => {
      const store = enabled();
      track(store, "alice", ADDRESS, "own");
      track(store, "alice", OTHER, "other");
      store.refresh(new FixtureReplaySource(order));
      return { store, page: feed(store, "alice", order) };
    };
    const forward = read(events);
    const ids = forward.page.items.map(item => item.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual(forward.page.items.map(item => item.provenance.slot), [5, 5, 5, 3, 1]);
    const slotFive = forward.page.items.slice(0, 3).map(item => item.id);
    assert.deepEqual(slotFive, [...slotFive].sort());
    const occurrence = forward.page.items.find(item => item.provenance.slot === 3)!;
    assert.equal(occurrence.side, "sell");
    assert.equal(occurrence.provenance.eventId, base.id);
    assert.equal(occurrence.provenance.observedAt, base.observedAt);
    const reversed = read([...events].reverse());
    const stable = (page: WalletActivityFeedPage) => page.items.map(item => [item.id, item.side, item.provenance.eventId]);
    assert.deepEqual(stable(reversed.page), stable(forward.page));
    const second = feed(forward.store, "alice", [...events].reverse());
    assert.deepEqual(second, forward.page);
  });

  test("side evidence binds to the stored occurrence only", () => {
    const store = enabled();
    const own = track(store, "alice", ADDRESS, "own");
    const event = fixture(2, trade(ADDRESS, "buy"));
    store.refresh(new FixtureReplaySource([event]));
    const side = (events: readonly FixtureEvent[]) => {
      const [item] = feed(store, "alice", events).items;
      assert.equal(item?.provenance.eventId, event.id);
      return [item!.side, item!.mint];
    };
    assert.deepEqual(side([event]), ["buy", MINT]);
    assert.deepEqual(side([]), ["unknown", "unknown"]);
    assert.deepEqual(side([{ ...event, payload: trade(OTHER, "sell") }]), ["unknown", "unknown"]);
    assert.deepEqual(side([{ ...event, slot: 3 }]), ["unknown", "unknown"]);
    assert.deepEqual(side([{ ...event, chain: "solana-devnet" }]), ["unknown", "unknown"]);
    assert.deepEqual(side([event, { ...event, commitment: "confirmed", payload: trade(ADDRESS, "sell") }]), ["buy", MINT]);
    assert.deepEqual(side([{ ...event, commitment: "confirmed" }]), ["unknown", "unknown"]);
    // Copies that disagree lend no evidence in any order, and the trade is reported.
    // Two of these each match the first copy.
    const disputed = (events: readonly FixtureEvent[]) => {
      assert.deepEqual(side(events), ["unknown", "unknown"]);
      assert.deepEqual(feed(store, "alice", events).conflicts, [{ synthetic: true, eventId: event.id, kind: "trade",
        reason: "conflicting-copies", trackingId: own.id, address: ADDRESS }]);
    };
    const positioned = [event, { ...event, transactionIndex: 1 }, { ...event, transactionIndex: 2 }];
    for (const order of [positioned, [...positioned].reverse(), [positioned[1]!, positioned[0]!, positioned[2]!]]) {
      disputed(order);
    }
    const legacySell = { ...event, id: event.signature + ":" + event.index, payload: trade(ADDRESS, "sell") };
    disputed([event, legacySell]);
    disputed([legacySell, event]);
    // Once the store itself has read them, the trade is gone from the feed and named once.
    const contradiction = [event, { ...event, payload: trade(ADDRESS, "sell") }];
    store.refresh(new FixtureReplaySource(contradiction));
    const page = feed(store, "alice", contradiction);
    assert.deepEqual([page.items, page.conflicts.length], [[], 1]);
  });

  test("pages walk the merged feed once with stable cursors", () => {
    const store = enabled();
    track(store, "alice", ADDRESS, "own");
    track(store, "alice", OTHER, "other");
    const events = [1, 2, 3, 4, 5].map(slot => fixture(slot, trade(slot % 2 ? ADDRESS : OTHER, slot % 3 ? "buy" : "sell")));
    store.refresh(new FixtureReplaySource(events));
    const full = feed(store, "alice", events, { limit: 200 });
    assert.equal(full.items.length, 5);
    const walked: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = feed(store, "alice", events, { limit: 2, ...(cursor === undefined ? {} : { cursor }) });
      walked.push(...page.items.map(item => item.id));
      cursor = page.nextCursor;
      pages++;
    } while (cursor !== undefined);
    assert.equal(pages, 3);
    assert.deepEqual(walked, full.items.map(item => item.id));
    assert.equal(feed(store, "alice", events).items.length, 5);
  });
});
