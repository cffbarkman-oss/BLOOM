import assert from "node:assert/strict";
import test from "node:test";
import { createProgramRegistry, FixtureReplaySource, type EventSource, type FixtureEvent } from "@bark/projection";
import { encodeBase58 } from "@bark/solana";
import { walletTrackingReleaseStatus, WalletTrackingInputError, WalletTrackingStore } from "../src/index.js";
import {
  summarizeWalletTrackingFeedAudit, WALLET_FEED_FLAG_KINDS, WALLET_FEED_PROBLEM_KINDS,
  type WalletTrackingFeedAudit, type WalletTrackingFeedAuditInput,
} from "../src/feed-freshness-audit.js";
import type { WalletStatsFill } from "../src/wallet-stats.js";

// Synthetic, offline fixtures only: no network, no keys, no funds.
const wallet = (value: number) => encodeBase58(new Uint8Array(32).fill(value));
const A = wallet(7);
const B = wallet(8);
const C = wallet(13);
const MINT = wallet(9);
const QUOTE = wallet(12);
const PUMP = [...createProgramRegistry().values()].find(program => program.venue === "pumpfun")!.programId;
const epoch = 1_800_000_000;
const iso = (value: number) => new Date(value * 1000).toISOString();

type Side = "buy" | "sell";
/** One finalized trade; its block time follows the slot, and it is observed one second later. */
function trade(slot: number, trader: string, side: Side | undefined, overrides: Partial<Omit<FixtureEvent, "payload">> = {}): FixtureEvent {
  const blockTime = overrides.blockTime ?? epoch + slot;
  const base = {
    synthetic: true as const, signature: `synthetic-audit-${slot}`, kind: "trade" as const, source: "pumpfun" as const, slot, index: 0,
    blockTime, observedAt: iso(blockTime + 1), commitment: "finalized" as const, chain: "solana-localnet",
    projectId: "project-synthetic", mint: MINT, programId: PUMP, ...overrides,
  };
  return {
    ...base, id: `${base.signature}:${base.source}:${base.kind}:${base.index}`,
    payload: { type: "trade", baseSize: 17n, quoteSize: 23n, trader, ...(side === undefined ? {} : { side }) },
  };
}
/** The fill a host would record for the trade in the same slot. */
function fill(slot: number, address: string, side: Side, quoteUnits: bigint, overrides: Partial<WalletStatsFill> = {}): WalletStatsFill {
  return {
    synthetic: true, id: `fill-${slot}`, chain: "solana-localnet", address, mint: MINT, side, baseUnits: 10n, quoteUnits, quoteMint: QUOTE,
    blockTime: epoch + slot, slot, transactionIndex: 0, eventIndex: 0, ...overrides,
  };
}
/** An enabled store with these wallets on Alice's list, refreshed from the events. */
function storeOf(addresses: readonly string[], events?: readonly FixtureEvent[]): WalletTrackingStore {
  const store = new WalletTrackingStore({ enabled: true });
  for (const address of addresses) assert.ok(store.add("alice", { address, label: "Watch" }, epoch, "add-" + address));
  if (events !== undefined) store.refresh(new FixtureReplaySource(events));
  return store;
}

// Alice's two wallets trade in slots 1 to 4. A buys for 100 and sells for 130 two seconds later.
const events = [trade(1, A, "buy"), trade(2, B, "buy"), trade(3, A, "sell"), trade(4, B, "buy")];
const fills = [fill(1, A, "buy", 100n), fill(2, B, "buy", 50n), fill(3, A, "sell", 130n), fill(4, B, "buy", 60n)];
function audit(overrides: Partial<WalletTrackingFeedAuditInput> = {}, snapshot: readonly FixtureEvent[] = events): WalletTrackingFeedAudit {
  return summarizeWalletTrackingFeedAudit({
    tracking: overrides.tracking ?? storeOf([A, B], snapshot), userId: "alice", source: new FixtureReplaySource(snapshot),
    addresses: [A, B], fills, quoteMint: QUOTE, asOf: epoch + 10, maxAgeSeconds: 60, ...overrides,
  });
}
const problemsOf = (report: WalletTrackingFeedAudit) => report.wallets.map(row => row.problems);
const freshnessOf = (report: WalletTrackingFeedAudit) => report.wallets.map(row => row.freshness);
/** Every flag except the release gate, which is always raised and has its own test. */
const flagsOf = (report: WalletTrackingFeedAudit) => {
  assert.equal(report.flags.at(-1), "release-unavailable");
  return report.flags.slice(0, -1);
};
const refusal = (code: WalletTrackingInputError["code"], message?: RegExp) => (error: unknown) =>
  error instanceof WalletTrackingInputError && error.code === code && (message === undefined || message.test(error.message));
const loose = (value: unknown) => value as never;

test("an empty feed with nothing supplied is empty, never fresh", () => {
  assert.deepEqual(audit({ tracking: storeOf([]), addresses: [], fills: [] }, []), {
    synthetic: true, status: "empty", releasable: false,
    release: { state: "unavailable", reason: "frontier-pending" },
    flags: ["coverage-unknown", "release-unavailable"],
    chain: "solana-localnet", asOf: epoch + 10, maxAgeSeconds: 60,
    addresses: { supplied: 0, malformed: 0, distinct: 0, tracked: 0 },
    feed: {
      coverage: "unknown", window: null, gaps: [], gapsTruncated: false, attributionCoverage: "unknown",
      conflicts: [], conflictsTruncated: false, trades: 0, fresh: 0, stale: 0, future: 0, truncated: false, newestTradeAt: null, oldestTradeAt: null,
      order: "unknown", blockTimeContradictions: 0, unknownSides: 0, unboundTrades: 0,
    },
    wallets: [], unaudited: [], unmatchedFills: 0,
  });
});

test("a complete feed of two wallets is fresh, with exact figures for each", () => {
  const report = audit();
  assert.equal(report.status, "fresh");
  assert.deepEqual(flagsOf(report), []);
  assert.deepEqual(report.addresses, { supplied: 2, malformed: 0, distinct: 2, tracked: 2 });
  assert.deepEqual(report.feed, {
    coverage: "partial", window: { from: 1, to: 4 }, gaps: [], gapsTruncated: false, attributionCoverage: "unknown",
    conflicts: [], conflictsTruncated: false, trades: 4, fresh: 4, stale: 0, future: 0, truncated: false, newestTradeAt: epoch + 4, oldestTradeAt: epoch + 1,
    order: "chronological", blockTimeContradictions: 0, unknownSides: 0, unboundTrades: 0,
  });
  const [a, b] = report.wallets;
  const { stats: statsA, ...rowA } = a!;
  const { stats: statsB, ...rowB } = b!;
  const clean = { tracked: true, freshness: "fresh", trades: 2, problems: [] };
  assert.deepEqual(rowA, { position: 0, address: A, newestTradeAt: epoch + 3, ageSeconds: 7, ...clean });
  assert.deepEqual(rowB, { position: 1, address: B, newestTradeAt: epoch + 4, ageSeconds: 6, ...clean });
  // Each wallet's statistics come from its own fills only.
  assert.deepEqual([statsA?.address, statsA?.fills, statsA?.sells], [A, 2, 1]);
  assert.deepEqual([statsA?.realizedPnlQuoteUnits, statsA?.averageHoldSeconds], ["30", 2]);
  assert.deepEqual([statsB?.address, statsB?.fills, statsB?.sells], [B, 2, 0]);
  assert.deepEqual([statsB?.realizedPnlQuoteUnits, statsB?.averageHoldSeconds], ["unknown", "unknown"]);
  assert.deepEqual(statsB?.span, { first: epoch + 2, last: epoch + 4 });
});

test("the release gate holds even a feed without any other finding", () => {
  const report = audit();
  assert.deepEqual(report.release, walletTrackingReleaseStatus());
  assert.deepEqual(report.flags, ["release-unavailable"]);
  assert.equal(report.releasable, false);
});

test("a trade is fresh at exactly the age limit and stale one second later", () => {
  // The newest trades are A at +3 and B at +4.
  const both = audit({ asOf: epoch + 63 });
  assert.deepEqual([both.status, freshnessOf(both)], ["fresh", ["fresh", "fresh"]]);
  assert.equal(both.wallets[0]?.ageSeconds, 60);
  const one = audit({ asOf: epoch + 64 });
  assert.equal(one.status, "stale");
  assert.deepEqual(freshnessOf(one), ["stale", "fresh"]);
  assert.deepEqual(problemsOf(one), [["stale-feed"], []]);
  assert.deepEqual(flagsOf(one), ["stale-feed"]);
  // Counted per trade as well: only B's trade in slot 4 is still young enough.
  assert.deepEqual([one.feed.fresh, one.feed.stale, one.feed.future], [1, 3, 0]);
  const none = audit({ asOf: epoch + 4, maxAgeSeconds: 0 }, events.map(event => ({ ...event, observedAt: iso(event.blockTime) })));
  assert.deepEqual(freshnessOf(none), ["stale", "fresh"]);
});

test("malformed addresses are flagged by position and never echoed or repaired", () => {
  // A secret key pasted by mistake is valid base58 of the wrong length.
  const pasted = encodeBase58(new Uint8Array(64).fill(5));
  const short = encodeBase58(new Uint8Array(31).fill(5));
  const malformed: unknown[] = [pasted, short, ` ${A}`, `${A}\n`, A.slice(0, -1) + "0", "", null, 7, { address: A }, [A]];
  const report = audit({ addresses: loose([A, ...malformed, B]) });
  assert.equal(report.status, "flagged");
  assert.deepEqual(flagsOf(report), ["invalid-address"]);
  assert.deepEqual(report.addresses, { supplied: 12, malformed: 10, distinct: 2, tracked: 2 });
  assert.deepEqual(report.wallets.slice(1, -1), malformed.map((_, i) => ({
    position: i + 1, address: null, tracked: false, freshness: "unknown", trades: 0, newestTradeAt: null, ageSeconds: null, stats: null,
    problems: ["invalid-address"],
  })));
  // The well-formed neighbours are still audited in full.
  const neighbours = [report.wallets[0], report.wallets.at(-1)];
  assert.deepEqual(neighbours.map(row => [row?.address, row?.freshness, row?.problems]), [[A, "fresh", []], [B, "fresh", []]]);
  const text = JSON.stringify(report);
  for (const value of [pasted, short]) assert.equal(text.includes(value), false);
  const holed = audit({ addresses: Object.assign(new Array<string>(3), { 0: A, 2: B }) });
  assert.deepEqual([holed.status, holed.wallets[1]?.problems], ["flagged", ["invalid-address"]]);
});

test("one malformed address outranks every gap and stale finding", () => {
  const report = audit({ addresses: ["nope", A], asOf: epoch + 500 });
  assert.equal(report.status, "flagged");
  assert.deepEqual(flagsOf(report), ["invalid-address", "stale-feed", "unaudited-wallet", "unmatched-fill"]);
  assert.deepEqual(report.unaudited, [B]);
  assert.equal(report.unmatchedFills, 2);
});

test("a repeated address is flagged on each row and counted once", () => {
  const report = audit({ addresses: [A, B, A] });
  assert.equal(report.status, "flagged");
  assert.deepEqual(problemsOf(report), [["duplicate-address"], [], ["duplicate-address"]]);
  assert.deepEqual(report.addresses, { supplied: 3, malformed: 0, distinct: 2, tracked: 2 });
  assert.equal(report.feed.trades, 4);
  assert.deepEqual({ ...report.wallets[2], position: 0 }, report.wallets[0]);
});

test("another user's wallet stays unread, and so do its fills", () => {
  const snapshot = [...events, trade(5, C, "buy")];
  const tracking = storeOf([A, B], snapshot);
  assert.ok(tracking.add("bob", { address: C, label: "Private" }, epoch, "bob"));
  const report = audit({ tracking, addresses: [A, B, C], fills: [...fills, fill(5, C, "buy", 70n)] }, snapshot);
  const { stats, ...row } = report.wallets[2]!;
  assert.equal(stats, null);
  assert.deepEqual(row, {
    position: 2, address: C, tracked: false, freshness: "unknown", trades: 0, newestTradeAt: null, ageSeconds: null,
    problems: ["not-tracked"],
  });
  assert.deepEqual([report.addresses.distinct, report.addresses.tracked, report.unmatchedFills], [3, 2, 1]);
  assert.deepEqual(flagsOf(report), ["not-tracked", "unmatched-fill"]);
  assert.equal(report.status, "flagged");
  // Without the stray fill the missing wallet alone is a gap.
  assert.equal(audit({ tracking, addresses: [A, B, C] }, snapshot).status, "incomplete");
  const bob = audit({ tracking, userId: "bob", addresses: [C], fills: [fill(5, C, "buy", 70n)] }, snapshot);
  assert.deepEqual([bob.status, bob.feed.trades, freshnessOf(bob)], ["fresh", 1, ["fresh"]]);
});

test("a tracked wallet without a trade is unknown, neither fresh nor stale", () => {
  const report = audit({ tracking: storeOf([A, B, C], events), addresses: [A, B, C], asOf: epoch + 5 });
  assert.equal(report.status, "incomplete");
  assert.equal(report.wallets[2]?.freshness, "unknown");
  assert.deepEqual(problemsOf(report), [[], [], ["no-observed-trade"]]);
  assert.equal(report.wallets[2]?.stats?.coverage, "unknown");
  // A store that was never refreshed has no window, so the fills have nothing to agree with.
  const blind = audit({ tracking: storeOf([A, B]) });
  assert.deepEqual(flagsOf(blind), ["no-observed-trade", "feed-behind-fills", "coverage-unknown"]);
  assert.deepEqual([blind.status, blind.feed.coverage, blind.feed.order], ["incomplete", "unknown", "unknown"]);
});

test("the side that stops earlier is named as the one behind", () => {
  const report = audit({ fills: [...fills.slice(0, 2), fill(4, B, "buy", 60n), fill(6, B, "buy", 5n)] });
  // A sold in slot 3 without a recorded fill; B has a fill in slot 6 without a trade.
  assert.deepEqual(problemsOf(report), [["stats-behind-feed"], ["feed-behind-fills"]]);
  assert.equal(report.status, "incomplete");
  const none = audit({ fills: [] });
  assert.deepEqual(problemsOf(none), [["stats-behind-feed"], ["stats-behind-feed"]]);
  assert.deepEqual(none.wallets.map(row => row.stats?.coverage), ["unknown", "unknown"]);
});

test("evidence from after the audit clock is a contradiction, never fresh", () => {
  // B trades at +4; that trade is first observed at +5.
  const early = audit({ asOf: epoch + 3, fills: fills.slice(0, 3) }, events.map(event => ({ ...event, observedAt: iso(event.blockTime) })));
  assert.equal(early.status, "flagged");
  assert.deepEqual(freshnessOf(early), ["fresh", "future"]);
  assert.equal(early.wallets[1]?.ageSeconds, -1);
  assert.deepEqual([early.feed.fresh, early.feed.stale, early.feed.future], [3, 0, 1]);
  assert.deepEqual(problemsOf(early)[1], ["future-trade", "stats-behind-feed"]);
  const observed = audit({ asOf: epoch + 4 });
  assert.deepEqual([freshnessOf(observed), flagsOf(observed)], [["fresh", "future"], ["future-trade"]]);
  assert.equal(audit({ asOf: epoch + 5 }).status, "fresh");
  // An early observation stamp cannot excuse a block from after the clock.
  const backdated = audit({ asOf: epoch + 3 }, events.map(event => ({ ...event, observedAt: iso(epoch) })));
  assert.deepEqual(freshnessOf(backdated), ["fresh", "future"]);
  const filled = audit({ fills: [...fills, fill(11, A, "buy", 5n)] });
  assert.deepEqual(problemsOf(filled), [["future-fill", "feed-behind-fills"], []]);
  assert.equal(filled.status, "flagged");
  // A future trade of a wallet nobody named still flags the feed.
  assert.deepEqual(flagsOf(audit({ asOf: epoch + 4, addresses: [A], fills: [fills[0]!, fills[2]!] })), ["future-trade", "unaudited-wallet"]);
});

test("refused fills cost one wallet its statistics and leave the others", () => {
  const conflicting = audit({ fills: [...fills, fill(1, A, "buy", 999n)] });
  assert.deepEqual(conflicting.wallets.map(row => [row.stats?.fills ?? null, row.freshness, row.problems]),
    [[null, "fresh", ["fills-refused"]], [2, "fresh", []]]);
  assert.equal(conflicting.status, "flagged");
  const otherQuote = audit({ fills: [...fills.slice(0, 3), fill(4, B, "buy", 60n, { quoteMint: MINT })] });
  assert.deepEqual(problemsOf(otherQuote), [[], ["fills-refused"]]);
  // A fault that is not a refusal is passed on, not reported as bad data.
  const faulty = Object.defineProperty({ ...fills[0]! }, "mint", { enumerable: true, get() { throw new RangeError("synthetic fault"); } });
  assert.throws(() => audit({ fills: [faulty] }), /^RangeError: synthetic fault$/);
});

test("fills that name no audited wallet are counted, never dropped", () => {
  const stray: unknown[] = [null, 7, {}, { address: 7 }, fill(4, C, "buy", 1n), { ...fills[0]!, address: "__proto__" }];
  const report = audit({ fills: loose([...fills, ...stray]) });
  assert.equal(report.unmatchedFills, 6);
  assert.deepEqual(flagsOf(report), ["unmatched-fill"]);
  assert.equal(report.status, "flagged");
  assert.deepEqual(report.wallets.map(row => row.stats?.fills), [2, 2]);
});

test("order separates distinct slots, shared slots and contradicted block times", () => {
  const second = (slot: number, overrides: Partial<Omit<FixtureEvent, "payload">>) =>
    trade(slot, B, "buy", { signature: `synthetic-audit-${slot}-second`, ...overrides });
  const shared = audit({}, [...events.slice(0, 3), second(3, {}), events[3]!]);
  assert.deepEqual([shared.feed.order, shared.feed.blockTimeContradictions, shared.status], ["shared-slots", 0, "fresh"]);
  const split = audit({}, [...events.slice(0, 3), second(3, { blockTime: epoch + 4 }), events[3]!]);
  assert.deepEqual([split.feed.order, split.feed.blockTimeContradictions], ["contradicted", 1]);
  assert.deepEqual([split.status, flagsOf(split)], ["flagged", ["block-time-contradiction"]]);
  // Slot 4 claims an earlier block time than slot 3, so its trade is not the newest.
  const reversed = audit({ fills: fills.slice(0, 3) }, [...events.slice(0, 3), trade(4, B, "buy", { blockTime: epoch + 2 })]);
  assert.deepEqual([reversed.feed.order, reversed.feed.newestTradeAt, reversed.feed.oldestTradeAt], ["contradicted", epoch + 3, epoch + 1]);
  assert.equal(reversed.wallets[1]?.newestTradeAt, epoch + 2);
});

test("unobserved slots, mints and tracked wallets are gaps", () => {
  const sparse = audit({ fills: [fills[0]!, fills[2]!, fills[3]!] }, [events[0]!, events[2]!, events[3]!]);
  assert.deepEqual([sparse.status, flagsOf(sparse)], ["incomplete", ["slot-gaps"]]);
  assert.deepEqual(sparse.feed.gaps, [{ from: 2, to: 2, status: "unknown" }]);
  // The store saw the trades, but the supplied source is not the snapshot it saw them in.
  const unbound = audit({ source: new FixtureReplaySource([]) });
  assert.deepEqual([unbound.status, flagsOf(unbound)], ["incomplete", ["unbound-trade"]]);
  assert.deepEqual([unbound.feed.trades, unbound.feed.unboundTrades, unbound.feed.unknownSides], [4, 4, 4]);
  // An unrecorded side is counted, but it does not make the trade undated.
  const sideless = audit({}, [...events.slice(0, 3), trade(4, B, undefined)]);
  assert.deepEqual([sideless.status, sideless.feed.unknownSides, sideless.feed.unboundTrades], ["fresh", 1, 0]);
  const partial = audit({ addresses: [], fills: [] });
  assert.deepEqual([partial.status, flagsOf(partial)], ["incomplete", ["unaudited-wallet"]]);
  assert.deepEqual(partial.unaudited, [A, B].sort());
});

test("a long feed is read once, across pages, up to its limit", () => {
  const count = 401;
  const long = Array.from({ length: count }, (_, i) => trade(i + 1, i % 2 === 0 ? A : B, "buy"));
  const tracking = storeOf([A, B], long);
  let reads = 0;
  const source: EventSource = { synthetic: true, read: () => { reads++; return long; } };
  const lastFills = [fill(count, A, "buy", 1n), fill(count - 1, B, "buy", 1n)];
  const base = { tracking, source, asOf: epoch + count + 1, maxAgeSeconds: count, fills: lastFills };
  const whole = audit(base, long);
  assert.equal(reads, 1);
  assert.deepEqual([whole.status, whole.feed.trades, whole.feed.truncated], ["fresh", count, false]);
  assert.deepEqual(whole.wallets.map(row => row.trades), [201, 200]);
  assert.equal(whole.feed.oldestTradeAt, epoch + 1);
  assert.equal(audit({ ...base, maxTrades: count }, long).feed.truncated, false);
  const cut = audit({ ...base, maxTrades: count - 1 }, long);
  assert.deepEqual([cut.status, cut.feed.trades, flagsOf(cut)], ["incomplete", count - 1, ["feed-truncated"]]);
  // The newest trades are the ones kept.
  assert.deepEqual([cut.feed.newestTradeAt, cut.feed.oldestTradeAt], [epoch + count, epoch + 2]);
  const single = audit({ ...base, maxTrades: 1 }, long);
  assert.deepEqual(problemsOf(single), [[], ["no-observed-trade", "feed-behind-fills"]]);
});

test("a tracked list longer than one store page is compared in full", () => {
  // One store page lists 200 wallets, so the last ones are only seen on the second page.
  const many = Array.from({ length: 203 }, (_, i) => wallet(i));
  const report = audit({ tracking: storeOf(many, events), addresses: [...many.slice(0, 7), B, ...many.slice(10)] });
  assert.deepEqual(report.addresses, { supplied: 201, malformed: 0, distinct: 201, tracked: 201 });
  assert.deepEqual(report.unaudited, [A, MINT].sort());
  assert.equal(report.wallets.filter(row => row.problems.includes("not-tracked")).length, 0);
});

test("the same evidence gives the same report from any store and in any order", () => {
  const freeze = <T>(value: T): T => {
    if (typeof value === "object" && value !== null) Object.values(Object.freeze(value)).forEach(freeze);
    return value;
  };
  const mixed = [...fills, fill(4, C, "buy", 1n)];
  const report = audit({ fills: freeze([...mixed]), addresses: freeze([A]), tracking: storeOf([A, B, C], events) });
  // Tracking identifiers are random per store, so the report must not depend on them.
  const again = audit({ fills: [...mixed].reverse(), addresses: [A], tracking: storeOf([C, B, A], [...events].reverse()),
    source: new FixtureReplaySource([...events].reverse()) });
  assert.deepEqual(again, report);
  assert.deepEqual(report.unaudited, [B, C].sort());
});

test("bad requests are refused before the source is read", () => {
  let reads = 0;
  const source: EventSource = { synthetic: true, read: () => { reads++; return events; } };
  const bad: readonly [string, object, RegExp][] = [
    ["clock", { asOf: epoch + 0.5 }, /time/], ["negative clock", { asOf: -1 }, /time/],
    ["missing clock", { asOf: undefined }, /time/], ["late clock", { asOf: 253402041600 }, /time/],
    ["age", { maxAgeSeconds: Number.NaN }, /time/], ["infinite age", { maxAgeSeconds: Infinity }, /time/],
    ["zero limit", { maxTrades: 0 }, /limit/], ["large limit", { maxTrades: 10001 }, /limit/], ["text limit", { maxTrades: "5" }, /limit/],
    ["quote mint", { quoteMint: "nope" }, /quote mint/], ["addresses", { addresses: A }, /addresses/], ["fills", { fills: null }, /fills/],
    ["many addresses", { addresses: new Array(100001) }, /addresses/], ["many fills", { fills: new Array(100001) }, /fills/],
    ["unknown key", { maxTrade: 5 }, /input/], ["real source", { source: { synthetic: false, read: source.read } }, /source/],
    ["missing source", { source: null }, /source/],
  ];
  const tracking = storeOf([A, B], events);
  for (const [name, override, message] of bad) {
    assert.throws(() => audit({ tracking, source, ...override }), refusal("bad_request", message), name);
  }
  for (const input of [null, undefined, "alice", []]) {
    assert.throws(() => summarizeWalletTrackingFeedAudit(loose(input)), refusal("bad_request", /input/));
  }
  // The store itself refuses these, and the audit does not soften either refusal.
  const disabled = new WalletTrackingStore({ enabled: false });
  assert.throws(() => audit({ tracking: disabled, source }), refusal("not_implemented"));
  assert.throws(() => audit({ tracking, source, userId: "" }), refusal("bad_request"));
  assert.throws(() => audit({ tracking: loose({ enabled: true, chain: "solana-localnet" }), source }), TypeError);
  assert.equal(reads, 0);
  assert.throws(() => audit({ tracking, source: loose({ synthetic: true, read: () => null }) }), /synthetic projection events/);
});

test("a withheld trade is a finding about its wallet", () => {
  const [sold] = events;
  const conflicting = [...events, { ...sold!, payload: { ...sold!.payload, side: "sell" } }] as FixtureEvent[];
  const tracking = storeOf([A, B], conflicting);
  const report = audit({ tracking, source: new FixtureReplaySource(conflicting) });
  assert.equal(report.status, "flagged");
  assert.ok(report.flags.includes("conflicting-activity"));
  assert.deepEqual(report.wallets.map(row => row.problems.includes("conflicting-activity")), [true, false]);
  assert.deepEqual(report.feed.conflicts.map(conflict => [conflict.eventId, conflict.address]), [[sold!.id, A]]);
  assert.equal(report.feed.trades, 3);
  // The trade counts as withheld even when no supplied address names its wallet.
  const unnamed = audit({ tracking, source: new FixtureReplaySource(conflicting), addresses: [B], fills: [] });
  assert.ok(unnamed.flags.includes("conflicting-activity") && unnamed.flags.includes("unaudited-wallet"));
  assert.equal(unnamed.status, "flagged");
});

test("findings keep one kind each and one fixed order", () => {
  assert.deepEqual(Object.entries(WALLET_FEED_FLAG_KINDS), [
    ["invalid-address", "contradiction"], ["duplicate-address", "contradiction"], ["not-tracked", "gap"],
    ["conflicting-activity", "contradiction"], ["no-observed-trade", "gap"],
    ["future-trade", "contradiction"], ["stale-feed", "stale"], ["fills-refused", "contradiction"], ["future-fill", "contradiction"],
    ["feed-behind-fills", "gap"], ["stats-behind-feed", "gap"], ["unaudited-wallet", "gap"], ["unmatched-fill", "contradiction"],
    ["block-time-contradiction", "contradiction"], ["unbound-trade", "gap"], ["feed-truncated", "gap"], ["coverage-unknown", "gap"],
    ["slot-gaps", "gap"], ["release-unavailable", "release"],
  ]);
  assert.deepEqual(Object.keys(WALLET_FEED_PROBLEM_KINDS), Object.keys(WALLET_FEED_FLAG_KINDS).slice(0, 11));
  assert.ok(Object.isFrozen(WALLET_FEED_FLAG_KINDS) && Object.isFrozen(WALLET_FEED_PROBLEM_KINDS));
});
