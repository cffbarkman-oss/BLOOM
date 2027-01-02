import assert from "node:assert/strict";
import test from "node:test";
import { createProgramRegistry, FixtureReplaySource, type FixtureEvent, type FixturePayload } from "@bark/projection";
import { encodeBase58 } from "@bark/solana";
import type { PortfolioCandleSource } from "../src/portfolio-candles.js";
import { WalletTrackingInputError, WalletTrackingStore } from "../src/store.js";
import type { TrackedWallet } from "../src/types.js";
import {
  summarizeWalletTrackingSnapshot, type WalletTrackingCandleOptions, type WalletTrackingSnapshot,
  type WalletTrackingSnapshotOptions,
} from "../src/tracking-snapshot.js";

// Offline synthetic checks only: no keys, no signing, no network, no real funds.

const wallet = (value: number) => encodeBase58(new Uint8Array(32).fill(value));
const ADDRESS = wallet(7);
const OTHER = wallet(8);
const MINT = wallet(9);
const MINT_B = wallet(10);
const UNTRACKED = wallet(13);
const QUOTE = wallet(19);
const PUMP = [...createProgramRegistry().values()].find(program => program.venue === "pumpfun")!.programId;
// Divisible by 60, so one-minute buckets start exactly at the epoch.
const epoch = 1_800_000_000;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

const EMPTY: WalletTrackingSnapshot = {
  synthetic: true, chain: "solana-localnet", order: "slot-descending", blockTimes: "non-increasing",
  coverage: "unknown", window: null, gaps: [], gapsTruncated: false, attributionCoverage: "unknown",
  freshness: { level: "unknown", reasons: ["coverage-unknown", "no-observed-trade", "clock-missing"],
    asOf: null, maxAgeSeconds: null, newestTradeAt: null, ageSeconds: null },
  conflicts: [], conflictsTruncated: false,
  items: [], sides: { buy: 0, sell: 0, unknown: 0 }, notices: { allowed: [], withheld: 0 },
};

function trade(trader: string, side?: "buy" | "sell"): FixturePayload {
  return { type: "trade", baseSize: 17n, quoteSize: 23n, trader, ...(side === undefined ? {} : { side }) };
}
function fixture(slot: number, payload: FixturePayload, overrides: Partial<Omit<FixtureEvent, "payload">> = {}): FixtureEvent {
  const kind: FixtureEvent["kind"] = payload.type === "trade" ? "trade" : "launch";
  const base = {
    synthetic: true as const, signature: "synthetic-snapshot-" + slot, kind, source: "pumpfun" as const, slot, index: 0,
    blockTime: epoch + slot, observedAt: iso(epoch + slot + 1), commitment: "finalized" as const,
    chain: "solana-localnet", projectId: "project-synthetic", mint: MINT, programId: PUMP, ...overrides,
  };
  return { ...base, id: `${base.signature}:${base.source}:${base.kind}:${base.index}`, payload };
}
function track(store: WalletTrackingStore, user: string, address: string, key: string): TrackedWallet {
  const record = store.add(user, { address, label: "Watch" }, epoch, key);
  assert.ok(record);
  return record;
}
function refreshed(...events: FixtureEvent[]): FixtureReplaySource {
  return new FixtureReplaySource(events);
}
function snapshot(store: WalletTrackingStore, user: string, events: readonly FixtureEvent[],
  options?: WalletTrackingSnapshotOptions): WalletTrackingSnapshot {
  return summarizeWalletTrackingSnapshot(store, user, new FixtureReplaySource(events), options);
}
function badRequest(error: unknown): boolean {
  return error instanceof WalletTrackingInputError && error.code === "bad_request";
}
function noticeFor(trackingId: string, activityId: string, observedAt: number, user = "alice") {
  return { synthetic: true as const, kind: "wallet-activity" as const, eventId: `wallet-activity:${trackingId}:${activityId}`,
    subjectId: trackingId, observedAt, recipientIds: [user] };
}

interface CandleRow {
  readonly time: number;
  readonly status: string;
  readonly finality: string;
  readonly orderingUncertain: boolean;
  readonly priceStatus: string;
  readonly quoteMint: string | null;
  readonly priceRatios: { readonly close: { readonly numerator: string; readonly denominator: string } | null };
}
function observed(time: number, numerator: string, denominator: string): CandleRow {
  return { time, status: "observed", finality: "finalized", orderingUncertain: false, priceStatus: "observed",
    quoteMint: QUOTE, priceRatios: { close: { numerator, denominator } } };
}
/** Candle port that answers from a table keyed by mint and bucket start.
 * It keeps a copy of every request as it arrived. */
function candlePort(table: Readonly<Record<string, CandleRow>>) {
  const calls: unknown[] = [];
  const source: PortfolioCandleSource = {
    candles(asset, request) {
      calls.push({ asset: { ...asset }, request: { ...request } });
      const row = table[asset.address + "@" + request.from];
      return { synthetic: true, candles: row === undefined ? [] : [row],
        stats: { asset: { chain: asset.chain, address: asset.address }, to: request.to } };
    },
  };
  return { source, calls };
}
function candleOptions(source: PortfolioCandleSource, overrides: Partial<WalletTrackingCandleOptions> = {}): WalletTrackingCandleOptions {
  return { source, interval: "1m", watermark: epoch + 600,
    markets: [{ mint: MINT, decimals: 6, quoteMint: QUOTE, quoteDecimals: 9 }], ...overrides };
}
/** Count every store read the snapshot could make. */
function countReads(store: WalletTrackingStore): { readonly count: () => number } {
  let reads = 0;
  const list = store.list.bind(store);
  const owned = store.owned.bind(store);
  const activity = store.activity.bind(store);
  const alertEligible = store.alertEligible.bind(store);
  store.list = (...args) => { reads += 1; return list(...args); };
  store.owned = (...args) => { reads += 1; return owned(...args); };
  store.activity = (...args) => { reads += 1; return activity(...args); };
  store.alertEligible = (...args) => { reads += 1; return alertEligible(...args); };
  return { count: () => reads };
}

test("an empty list pins one deterministic snapshot with unknown coverage", () => {
  const store = new WalletTrackingStore({ enabled: true });
  const { source, calls } = candlePort({});
  const first = snapshot(store, "alice", [], { candles: candleOptions(source) });
  assert.deepEqual(first, EMPTY);
  assert.deepEqual(snapshot(store, "alice", []), EMPTY);
  assert.equal(calls.length, 0, "no candle read without a listed trade");
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first.items) && Object.isFrozen(first.notices));
});

test("a tracked wallet with no own trade is partial, not inactive", () => {
  const store = new WalletTrackingStore({ enabled: true });
  track(store, "alice", ADDRESS, "own");
  const events = [fixture(2, trade(UNTRACKED, "buy")), fixture(5, trade(OTHER, "sell"))];
  store.refresh(refreshed(...events));
  // The unobserved slots between the two source events stay an explicit unknown gap.
  assert.deepEqual(snapshot(store, "alice", events), { ...EMPTY, coverage: "partial", window: { from: 2, to: 5 },
    gaps: [{ from: 3, to: 4, status: "unknown" }],
    freshness: { ...EMPTY.freshness, level: "partial", reasons: ["slot-gaps", "no-observed-trade", "clock-missing"] } });
});

test("items follow the feed's slot order whatever the source order", () => {
  const store = new WalletTrackingStore({ enabled: true });
  const own = track(store, "alice", ADDRESS, "own");
  const other = track(store, "alice", OTHER, "other");
  const events = [
    fixture(1, { type: "launch", creatorAddress: ADDRESS }),
    fixture(2, trade(ADDRESS, "buy")),
    fixture(3, trade(OTHER, "sell")),
    fixture(4, trade(ADDRESS)),
    fixture(5, trade(UNTRACKED, "buy")),
    fixture(6, trade(OTHER, "buy")),
  ];
  store.refresh(refreshed(...events));
  const forward = snapshot(store, "alice", events);
  assert.deepEqual(forward.items.map(item => [item.activity.provenance.slot, item.activity.trackingId, item.activity.side]), [
    [6, other.id, "buy"], [4, own.id, "unknown"], [3, other.id, "sell"], [2, own.id, "buy"],
  ]);
  assert.deepEqual(forward.items.map(item => item.activity.blockTime), [epoch + 6, epoch + 4, epoch + 3, epoch + 2]);
  assert.equal(forward.blockTimes, "non-increasing");
  assert.deepEqual(forward.sides, { buy: 2, sell: 1, unknown: 1 });
  assert.deepEqual(forward.window, { from: 1, to: 6 });
  for (const item of forward.items) assert.deepEqual(item.close, { status: "not-requested" });
  store.refresh(refreshed(...[...events].reverse()));
  assert.deepEqual(snapshot(store, "alice", [...events].reverse()), forward);
});

test("block times that disagree with slot order are flagged", () => {
  const store = new WalletTrackingStore({ enabled: true });
  track(store, "alice", ADDRESS, "own");
  // Slot 4 carries an earlier block time than slot 3.
  const skewed = [
    fixture(3, trade(ADDRESS, "buy"), { blockTime: epoch + 10, observedAt: iso(epoch + 11) }),
    fixture(4, trade(ADDRESS, "sell"), { blockTime: epoch + 5, observedAt: iso(epoch + 6) }),
  ];
  store.refresh(refreshed(...skewed));
  const page = snapshot(store, "alice", skewed);
  assert.deepEqual(page.items.map(item => [item.activity.provenance.slot, item.activity.blockTime]),
    [[4, epoch + 5], [3, epoch + 10]]);
  assert.equal(page.blockTimes, "out-of-order");
  // Equal block times in two slots still read as non-increasing.
  const level = [fixture(7, trade(ADDRESS, "buy"), { blockTime: epoch + 20, observedAt: iso(epoch + 21) }),
    fixture(8, trade(ADDRESS, "buy"), { blockTime: epoch + 20, observedAt: iso(epoch + 21) })];
  store.refresh(refreshed(...level));
  assert.equal(snapshot(store, "alice", level).blockTimes, "non-increasing");
});

test("a notice is offered only for activity first seen after tracking", () => {
  const store = new WalletTrackingStore({ enabled: true });
  const history = fixture(2, trade(ADDRESS, "buy"));
  store.refresh(refreshed(history));
  const own = track(store, "alice", ADDRESS, "own");
  const fresh = fixture(3, trade(ADDRESS, "sell"));
  store.refresh(refreshed(history, fresh));
  const page = snapshot(store, "alice", [history, fresh]);
  const [newer, older] = page.items;
  assert.equal(newer?.activity.provenance.slot, 3);
  assert.deepEqual(newer?.notice, noticeFor(own.id, newer!.activity.id, epoch + 3));
  assert.equal(older?.activity.provenance.slot, 2);
  assert.equal(older?.notice, null, "prior history never becomes a new notice");
});

test("held notices are rechecked and rebuilt from the store", () => {
  const store = new WalletTrackingStore({ enabled: true });
  const own = track(store, "alice", ADDRESS, "own");
  const events = [fixture(2, trade(ADDRESS, "buy")), fixture(3, trade(ADDRESS, "sell"))];
  store.refresh(refreshed(...events));
  const listed = snapshot(store, "alice", events).items;
  const newer = noticeFor(own.id, listed[0]!.activity.id, epoch + 3);
  const older = noticeFor(own.id, listed[1]!.activity.id, epoch + 2);
  const throwing = { get synthetic(): never { throw new Error("synthetic getter failure"); } };
  const trap = new Proxy({}, { get() { throw new Error("synthetic trap failure"); } });
  const refused = [
    { ...newer, observedAt: epoch + 4 },
    { ...newer, kind: "orders" },
    { ...newer, synthetic: false },
    { ...newer, recipientIds: ["bob"] },
    { ...newer, recipientIds: "alice" },
    { ...newer, subjectId: "f".repeat(64) },
    { ...newer, eventId: newer.eventId.toUpperCase() },
    { ...newer, eventId: `wallet-activity:${own.id}:${"c".repeat(64)}` },
    null, 42, "notice", throwing, trap,
  ];
  // A caller copy may add recipients and fields; neither is echoed.
  const widened = { ...older, recipientIds: ["bob", "alice"], body: "copied" };
  const page = snapshot(store, "alice", events, { notices: [older, ...refused, widened, newer, newer] as never });
  assert.deepEqual(page.notices, { allowed: [newer, older], withheld: refused.length });
  assert.deepEqual(page.notices.allowed[1]!.recipientIds, ["alice"]);
  assert.equal(Object.hasOwn(page.notices.allowed[1]!, "body"), false);
});

test("another user's private wallet stays out of the snapshot", () => {
  const store = new WalletTrackingStore({ enabled: true });
  const alice = track(store, "alice", ADDRESS, "alice-own");
  const bob = track(store, "bob", OTHER, "bob-own");
  const events = [fixture(2, trade(ADDRESS, "buy")), fixture(3, trade(OTHER, "sell")), fixture(4, trade(ADDRESS, "sell"))];
  store.refresh(refreshed(...events));
  const own = snapshot(store, "alice", events);
  assert.deepEqual(own.items.map(item => [item.activity.address, item.activity.trackingId]),
    [[ADDRESS, alice.id], [ADDRESS, alice.id]]);
  const aliceNotices = own.items.map(item => item.notice!);
  assert.equal(aliceNotices.length, 2);
  // Bob presents Alice's notices, addressed to himself as well.
  const forged = aliceNotices.map(notice => ({ ...notice, recipientIds: ["bob"] }));
  const theirs = snapshot(store, "bob", events, { notices: [...aliceNotices, ...forged] });
  assert.deepEqual(theirs.items.map(item => [item.activity.address, item.activity.trackingId]), [[OTHER, bob.id]]);
  assert.deepEqual(theirs.notices, { allowed: [], withheld: 4 });
  // A user with no list sees the empty pin, plus the refusal count of the candidates.
  assert.deepEqual(snapshot(store, "carol", events, { notices: aliceNotices }),
    { ...EMPTY, notices: { allowed: [], withheld: 2 } });
});

test("a retired generation loses its notices, even when tracked again", () => {
  const store = new WalletTrackingStore({ enabled: true });
  const first = track(store, "alice", ADDRESS, "first");
  const events = [fixture(2, trade(ADDRESS, "buy"))];
  store.refresh(refreshed(...events));
  const held = snapshot(store, "alice", events).items[0]!.notice!;
  assert.deepEqual(snapshot(store, "alice", events, { notices: [held] }).notices, { allowed: [held], withheld: 0 });
  assert.equal(store.remove("alice", first.id), true);
  assert.deepEqual(snapshot(store, "alice", events, { notices: [held] }).notices, { allowed: [], withheld: 1 });
  const again = track(store, "alice", ADDRESS, "again");
  assert.notEqual(again.id, first.id);
  const page = snapshot(store, "alice", events, { notices: [held] });
  assert.deepEqual(page.notices, { allowed: [], withheld: 1 });
  assert.deepEqual(page.items.map(item => [item.activity.trackingId, item.notice]), [[again.id, null]]);
});

test("candle closes are exact and each bucket is read once", () => {
  const store = new WalletTrackingStore({ enabled: true });
  track(store, "alice", ADDRESS, "own");
  const events = [fixture(2, trade(ADDRESS, "buy")), fixture(59, trade(ADDRESS, "sell")), fixture(60, trade(ADDRESS, "buy"))];
  store.refresh(refreshed(...events));
  // Above 2^53, so a float anywhere would lose the last digit.
  const { source, calls } = candlePort({
    [MINT + "@" + epoch]: observed(epoch, "9007199254740993", "3"),
    [MINT + "@" + (epoch + 60)]: observed(epoch + 60, "5", "7"),
  });
  const page = snapshot(store, "alice", events, { candles: candleOptions(source) });
  const price = (closedAt: number, numerator: bigint, denominator: bigint) => ({ status: "priced", interval: "1m", closedAt,
    price: { synthetic: true, chain: "solana-localnet", mint: MINT, quoteMint: QUOTE, quoteDecimals: 9,
      source: "market-candles-finalized:1m", observedAt: closedAt, candleClosed: true, decimals: 6, numerator, denominator } });
  assert.deepEqual(page.items.map(item => [item.activity.provenance.slot, item.close]), [
    [60, price(epoch + 120, 5_000_000n, 7n)],
    [59, price(epoch + 60, 9007199254740993_000_000n, 3n)],
    [2, price(epoch + 60, 9007199254740993_000_000n, 3n)],
  ]);
  assert.equal(page.items[1]!.close, page.items[2]!.close, "one bucket, one shared reading");
  assert.ok(Object.isFrozen(page.items[1]!.close));
  assert.deepEqual(calls, [
    { asset: { chain: "solana-localnet", address: MINT }, request: { interval: "1m", commitment: "finalized", from: epoch + 60, to: epoch + 120 } },
    { asset: { chain: "solana-localnet", address: MINT }, request: { interval: "1m", commitment: "finalized", from: epoch, to: epoch + 60 } },
  ]);
});

test("the candle port sees only mint and bucket, never private activity", () => {
  const store = new WalletTrackingStore({ enabled: true });
  const alice = track(store, "alice", ADDRESS, "alice-own");
  track(store, "bob", OTHER, "bob-own");
  const events = [fixture(2, trade(ADDRESS, "buy")), fixture(3, trade(OTHER, "sell"), { mint: MINT_B, projectId: "project-synthetic-b" })];
  store.refresh(refreshed(...events));
  const { source, calls } = candlePort({});
  const markets = [{ mint: MINT, decimals: 6, quoteMint: QUOTE, quoteDecimals: 9 },
    { mint: MINT_B, decimals: 6, quoteMint: QUOTE, quoteDecimals: 9 }];
  const page = snapshot(store, "alice", events, { candles: candleOptions(source, { markets }) });
  assert.deepEqual(page.items.map(item => [item.activity.trackingId, item.close]),
    [[alice.id, { status: "unavailable", interval: "1m", closedAt: epoch + 60 }]]);
  // Only Alice's own listed trade reached the port: no wallet, user or generation, and not Bob's mint.
  assert.deepEqual(calls, [
    { asset: { chain: "solana-localnet", address: MINT }, request: { interval: "1m", commitment: "finalized", from: epoch, to: epoch + 60 } },
  ]);
  snapshot(store, "carol", events, { candles: candleOptions(source, { markets }) });
  assert.equal(calls.length, 1, "a user with no list causes no candle read");
});

test("missing or unattested candle timestamps pin explicit states", () => {
  const store = new WalletTrackingStore({ enabled: true });
  track(store, "alice", ADDRESS, "own");
  const unbound = fixture(8, trade(ADDRESS, "buy"));
  const events = [
    fixture(2, trade(ADDRESS, "buy")),
    fixture(3, trade(ADDRESS, "buy"), { mint: MINT_B, projectId: "project-synthetic-b" }),
    fixture(4, trade(ADDRESS, "buy")),
    fixture(5, trade(ADDRESS, "buy")),
    fixture(6, trade(ADDRESS, "buy")),
    fixture(7, trade(ADDRESS, "buy")),
    unbound,
  ];
  store.refresh(refreshed(...events));
  const { source, calls } = candlePort({
    // Slot 2: the only candle returned starts one second early.
    [MINT + "@" + (epoch + 2)]: observed(epoch + 1, "1", "1"),
    // Slot 4: a closed bucket with no trade in it.
    [MINT + "@" + (epoch + 4)]: { ...observed(epoch + 4, "1", "1"), status: "no-observations", priceStatus: "unavailable",
      priceRatios: { close: null } },
    // Slot 6: a finalized trade quoted in another denomination.
    [MINT + "@" + (epoch + 6)]: { ...observed(epoch + 6, "2", "1"), quoteMint: wallet(21) },
  });
  // The feed source lacks slot 8, so its mint stays unbound. Slot 7 closes after the watermark.
  const page = snapshot(store, "alice", events.filter(event => event !== unbound),
    { candles: candleOptions(source, { interval: "1s", watermark: epoch + 7 }) });
  const unknownPrice = (closedAt: number) => ({ status: "unpriced", interval: "1s", closedAt,
    price: { synthetic: true, chain: "solana-localnet", mint: MINT, quoteMint: QUOTE, quoteDecimals: 9,
      source: "market-candles-finalized:1s", observedAt: closedAt, candleClosed: true, decimals: 6,
      numerator: "unknown", denominator: "unknown" } });
  assert.deepEqual(page.items.map(item => [item.activity.provenance.slot, item.activity.mint, item.close]), [
    [8, "unknown", { status: "mint-unknown" }],
    [7, MINT, { status: "open", interval: "1s", closedAt: epoch + 8 }],
    [6, MINT, unknownPrice(epoch + 7)],
    [5, MINT, { status: "unavailable", interval: "1s", closedAt: epoch + 6 }],
    [4, MINT, unknownPrice(epoch + 5)],
    [3, MINT_B, { status: "market-unconfigured" }],
    [2, MINT, { status: "unavailable", interval: "1s", closedAt: epoch + 3 }],
  ]);
  assert.deepEqual(calls.map(call => (call as { request: { from: number } }).request.from),
    [epoch + 6, epoch + 5, epoch + 4, epoch + 2]);
  // Unknown token precision never yields a price, even from a clean, observed candle.
  const blind = candlePort({ [MINT + "@" + (epoch + 6)]: observed(epoch + 6, "2", "1") });
  const unknownDecimals = snapshot(store, "alice", events, { limit: 3, candles: candleOptions(blind.source,
    { interval: "1s", watermark: epoch + 7, markets: [{ mint: MINT, decimals: "unknown", quoteMint: QUOTE, quoteDecimals: 9 }] }) });
  assert.deepEqual(unknownDecimals.items[2]!.close, { ...unknownPrice(epoch + 7),
    price: { ...unknownPrice(epoch + 7).price, decimals: "unknown" } });
});

test("pages carry the feed cursor and summarize their own items", () => {
  const store = new WalletTrackingStore({ enabled: true });
  track(store, "alice", ADDRESS, "own");
  const events = [fixture(2, trade(ADDRESS, "buy")), fixture(3, trade(ADDRESS, "sell")), fixture(4, trade(ADDRESS))];
  store.refresh(refreshed(...events));
  const first = snapshot(store, "alice", events, { limit: 2 });
  assert.deepEqual(first.items.map(item => item.activity.provenance.slot), [4, 3]);
  assert.deepEqual(first.sides, { buy: 0, sell: 1, unknown: 1 });
  assert.equal(typeof first.nextCursor, "string");
  const second = snapshot(store, "alice", events, { limit: 2, cursor: first.nextCursor! });
  assert.deepEqual(second.items.map(item => item.activity.provenance.slot), [2]);
  assert.deepEqual(second.sides, { buy: 1, sell: 0, unknown: 0 });
  assert.equal(Object.hasOwn(second, "nextCursor"), false);
  assert.throws(() => snapshot(store, "bob", events, { cursor: first.nextCursor! }),
    (error: unknown) => error instanceof WalletTrackingInputError && error.code === "invalid_cursor");
});

test("bad options are refused before any store read", () => {
  const store = new WalletTrackingStore({ enabled: true });
  track(store, "alice", ADDRESS, "own");
  const events = [fixture(2, trade(ADDRESS, "buy"))];
  store.refresh(refreshed(...events));
  const reads = countReads(store);
  const { source, calls } = candlePort({});
  const market = { mint: MINT, decimals: 6, quoteMint: QUOTE, quoteDecimals: 9 };
  const inherited = Object.create({ limit: 1 }) as WalletTrackingSnapshotOptions;
  const refused: unknown[] = [
    null, [], "all", inherited, { address: ADDRESS }, { userId: "bob" }, { [Symbol("limit")]: 1 },
    { notices: "all" }, { notices: { length: 1 } }, { notices: new Array(1001).fill(null) },
    { candles: null }, { candles: { ...candleOptions(source), extra: true } },
    { candles: candleOptions({} as PortfolioCandleSource) },
    { candles: candleOptions(source, { interval: "2m" as never }) },
    { candles: candleOptions(source, { watermark: -1 }) },
    { candles: candleOptions(source, { watermark: epoch + 0.5 }) },
    { candles: candleOptions(source, { watermark: "1800000600" as never }) },
    { candles: candleOptions(source, { markets: {} as never }) },
    { candles: candleOptions(source, { markets: new Array(1001).fill(market) }) },
    { candles: candleOptions(source, { markets: [market, { ...market, decimals: 9 }] }) },
    { candles: candleOptions(source, { markets: [{ ...market, quoteMint: MINT }] }) },
    { candles: candleOptions(source, { markets: [{ ...market, decimals: 256 }] }) },
    { candles: candleOptions(source, { markets: [{ ...market, decimals: 1.5 }] }) },
    { candles: candleOptions(source, { markets: [{ ...market, quoteDecimals: "9" as never }] }) },
    { candles: candleOptions(source, { markets: [{ ...market, mint: "not-a-mint" }] }) },
    { candles: candleOptions(source, { markets: [{ ...market, label: "x" } as never] }) },
  ];
  for (const options of refused) {
    assert.throws(() => snapshot(store, "alice", events, options as WalletTrackingSnapshotOptions), badRequest, String(options));
  }
  assert.equal(reads.count(), 0);
  assert.equal(calls.length, 0);
  // A valid request on the same store still goes through all three reads.
  assert.equal(snapshot(store, "alice", events, { notices: [], candles: candleOptions(source) }).items.length, 1);
  assert.ok(reads.count() >= 3);
});

test("store, principal and adapter failures are not hidden", () => {
  const events = [fixture(2, trade(ADDRESS, "buy"))];
  const disabled = new WalletTrackingStore({ enabled: false });
  assert.throws(() => snapshot(disabled, "alice", events),
    (error: unknown) => error instanceof WalletTrackingInputError && error.code === "not_implemented");
  assert.throws(() => snapshot({ enabled: true, chain: "solana-localnet" } as unknown as WalletTrackingStore, "alice", events),
    TypeError);
  const store = new WalletTrackingStore({ enabled: true });
  track(store, "alice", ADDRESS, "own");
  store.refresh(refreshed(...events));
  assert.throws(() => snapshot(store, "", events), WalletTrackingInputError);
  assert.throws(() => summarizeWalletTrackingSnapshot(store, "alice", { synthetic: false, read: () => events } as never),
    /Expected synthetic wallet tracking source/);
  const failing: PortfolioCandleSource = { candles() { throw new RangeError("synthetic candle port failure"); } };
  assert.throws(() => snapshot(store, "alice", events, { candles: candleOptions(failing) }), /synthetic candle port failure/);
});
