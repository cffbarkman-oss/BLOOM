import assert from "node:assert/strict";
import { test } from "node:test";
import { dedupe, eventId, orderEvents } from "@bark/stream";
import { prepareReplay } from "../src/coverage.js";
import { summarizeProjectionCoverage } from "../src/coverage-diagnostics.js";
import type { FixtureEvent, FixturePayload } from "../src/source.js";
import { fixture, time } from "./fixtures/replay.synthetic.js";

// Synthetic, offline inputs only. No keys, no network, no real chain data.
type HolderPayload = Extract<FixturePayload, {type: "holders"}>;
const rows = (...amounts: string[]) => amounts.map((amount, n) => ({address: "token-account-" + n, amount}));
const holders = (signature: string, slot: number, payload: Omit<HolderPayload, "type" | "snapshotReference">,
  overrides: Partial<Omit<FixtureEvent, "payload">> = {}): FixtureEvent =>
  fixture(signature, slot, {type: "holders", snapshotReference: "snapshot-" + signature, ...payload}, overrides);
const stage = (signature: string, slot: number, overrides: Partial<Omit<FixtureEvent, "payload">> = {}) =>
  fixture(signature, slot, {type: "stage", stage: "published"}, overrides);

test("empty replay is unknown coverage with null bounds", () => {
  assert.deepEqual(summarizeProjectionCoverage([]), {
    coverage: "unknown", inputEvents: 0, replayedEvents: 0, duplicatesDropped: 0,
    slotBounds: null, observedAt: null, gapCount: 0, missingSlots: 0, streams: [], holders: [],
    holderTally: {
      snapshots: 0,
      snapshot: {observed: 0, unknown: 0, unavailable: 0},
      totalSupply: {observed: 0, unknown: 0, unavailable: 0},
      coverageFraction: {observed: 0, unknown: 0, unavailable: 0},
      freshness: {fresh: 0, stale: 0, unknown: 0},
    },
    holderCoverage: "unknown", asOf: null, limitSeconds: null,
  });
});

test("invalid input and options fail closed even when empty", () => {
  assert.throws(() => summarizeProjectionCoverage({} as unknown as FixtureEvent[]), /fixture event array/);
  assert.throws(() => summarizeProjectionCoverage([{...stage("bad", 1), payload: null} as unknown as FixtureEvent]),
    /fixture payload/i);
  assert.throws(() => summarizeProjectionCoverage([], {asOf: "2026-01-01"}), /reference time/);
  assert.throws(() => summarizeProjectionCoverage([], {limitSeconds: -1}), /freshness limit/);
  assert.throws(() => summarizeProjectionCoverage([], {limitSeconds: Number.NaN}), /freshness limit/);
});

test("mixed holder states stay observed, unknown and unavailable", () => {
  const summary = summarizeProjectionCoverage([
    holders("full", 10, {accounts: rows("30", "20"), totalSupply: "200"}),
    holders("no-supply", 11, {accounts: rows("5")}),
    holders("zero-supply", 12, {accounts: rows("0"), totalSupply: "0"}),
    holders("over-supply", 13, {accounts: rows("9"), totalSupply: "8"}),
    holders("duplicate-row", 14, {accounts: [{address: "same", amount: "1"}, {address: "same", amount: "2"}]}),
  ]);
  assert.deepEqual(summary.holders.map(h => [h.snapshot.status, h.totalSupply, h.coverageFraction]), [
    ["observed", "observed", "observed"],
    ["observed", "unknown", "unknown"],
    ["observed", "observed", "unavailable"],
    ["observed", "observed", "unavailable"],
    ["unavailable", "unavailable", "unavailable"],
  ]);
  assert.deepEqual(summary.holders.map(h => h.fraction), [{numerator: 50n, denominator: 200n}, null, null, null, null]);
  assert.deepEqual(summary.holderTally.snapshot, {observed: 4, unknown: 0, unavailable: 1});
  assert.deepEqual(summary.holderTally.totalSupply, {observed: 3, unknown: 1, unavailable: 1});
  assert.deepEqual(summary.holderTally.coverageFraction, {observed: 1, unknown: 1, unavailable: 3});
  assert.equal(summary.holderCoverage, "truncated");
});

test("missing holder values stay null, never zero", () => {
  const summary = summarizeProjectionCoverage([
    holders("empty-rows", 20, {accounts: []}),
    holders("capped", 21, {accounts: rows(...Array.from({length: 21}, () => "1"))}),
  ]);
  const [empty, capped] = summary.holders;
  // An observed empty top-20 list really sums to zero; its fraction is still unknown.
  assert.equal(empty!.observedSupply, 0n);
  assert.equal(empty!.coveredAccounts, 0);
  assert.equal(empty!.fraction, null);
  assert.equal(empty!.totalSupply, "unknown");
  assert.equal(capped!.snapshot.status, "unavailable");
  assert.equal(capped!.observedSupply, null);
  assert.equal(capped!.coveredAccounts, null);
  assert.match(capped!.reason!, /^Holder snapshot rejected: .*account cap/);
  assert.equal(empty!.reason, null);
});

test("holder supply sums stay exact beyond 2^53", () => {
  const [holder] = summarizeProjectionCoverage([
    holders("big", 30, {accounts: rows("9007199254740993", "1"), totalSupply: "18014398509481990"}),
  ]).holders;
  assert.equal(holder!.observedSupply, 9_007_199_254_740_994n);
  assert.deepEqual(holder!.fraction, {numerator: 9_007_199_254_740_994n, denominator: 18_014_398_509_481_990n});
  assert.equal(holder!.coveredAccounts, 2);
});

test("holder ages report why freshness is unknown", () => {
  // Default fixture observation time is blockTime(slot) + 10 seconds.
  const events = [holders("old", 40, {accounts: rows("1")}), holders("new", 100, {accounts: rows("1")})];
  const observedAt = (slot: number) => time(1_800_000_000 + slot + 10);
  const asOf = observedAt(70);
  const limited = summarizeProjectionCoverage(events, {asOf, limitSeconds: 20});
  assert.deepEqual(limited.holders.map(h => [h.age.ageSeconds, h.age.freshness, h.ageReason]), [
    [30, "stale", "measured"],
    [null, "unknown", "observation-after-reference"],
  ]);
  assert.deepEqual(limited.holderTally.freshness, {fresh: 0, stale: 1, unknown: 1});
  assert.equal(limited.asOf, asOf);
  assert.equal(limited.limitSeconds, 20);
  const atLimit = summarizeProjectionCoverage(events, {asOf, limitSeconds: 30});
  assert.deepEqual(atLimit.holderTally.freshness, {fresh: 1, stale: 0, unknown: 1});
  const unlimited = summarizeProjectionCoverage(events, {asOf});
  assert.deepEqual(unlimited.holders.map(h => [h.age.ageSeconds, h.ageReason]),
    [[30, "no-freshness-limit"], [null, "observation-after-reference"]]);
  const noClock = summarizeProjectionCoverage(events, {limitSeconds: 20});
  assert.deepEqual(noClock.holders.map(h => [h.age.ageSeconds, h.age.freshness, h.ageReason]),
    [[null, "unknown", "no-reference-time"], [null, "unknown", "no-reference-time"]]);
});

test("rejected snapshot has no age even with a clock", () => {
  const summary = summarizeProjectionCoverage([
    holders("bad-amount", 50, {accounts: [{address: "a", amount: "-1"}]}),
  ], {asOf: time(1_900_000_000), limitSeconds: 1});
  assert.deepEqual(summary.holders.map(h => [h.age.ageSeconds, h.age.freshness, h.ageReason]),
    [[null, "unknown", "snapshot-unavailable"]]);
  assert.equal(summary.holderCoverage, "unavailable");
  assert.equal(summary.coverage, "partial");
});

test("summary is identical for any input order", () => {
  const events = [
    stage("a", 5), stage("b", 6), holders("c", 9, {accounts: rows("2"), totalSupply: "4"}),
    stage("d", 20, {commitment: "finalized"}), stage("e", 9, {index: 1}),
  ];
  const baseline = summarizeProjectionCoverage(events, {asOf: time(1_900_000_000), limitSeconds: 10});
  for (const order of [[4, 3, 2, 1, 0], [2, 0, 4, 1, 3], [1, 4, 0, 3, 2]]) {
    assert.deepEqual(summarizeProjectionCoverage(order.map(n => events[n]!),
      {asOf: time(1_900_000_000), limitSeconds: 10}), baseline);
  }
  assert.deepEqual(baseline.streams.map(s => [s.commitment, s.window, s.eventCount]),
    [["confirmed", {from: 5, to: 9}, 4], ["finalized", {from: 20, to: 20}, 1]]);
});

test("backwards timestamps in slot order are counted", () => {
  const summary = summarizeProjectionCoverage([
    stage("s1", 1, {blockTime: 1_000, observedAt: time(1_500)}),
    stage("s2", 2, {blockTime: 900, observedAt: time(1_400)}),
    stage("s3", 3, {blockTime: 1_100, observedAt: time(1_050)}),
    stage("s4", 4, {blockTime: 1_200, observedAt: time(1_100)}),
  ]);
  const [stream] = summary.streams;
  assert.equal(stream!.observedAtRegressions, 2);
  assert.equal(stream!.blockTimeRegressions, 1);
  assert.equal(stream!.observedBeforeBlock, 2);
  assert.deepEqual(stream!.blockTime, {min: 900, max: 1_200});
  assert.deepEqual(stream!.observedAt, {earliest: time(1_050), latest: time(1_500)});
  assert.deepEqual(summary.observedAt, {earliest: time(1_050), latest: time(1_500)});
});

test("negative timestamps: pre-epoch kept, bad block data refused", () => {
  assert.throws(() => summarizeProjectionCoverage([stage("neg-block", 1, {blockTime: -5})]), /blockTime/);
  assert.throws(() => summarizeProjectionCoverage([stage("zero-block", 1, {blockTime: 0})]), /blockTime/);
  assert.throws(() => summarizeProjectionCoverage([stage("neg-slot", -1)]), /slot/);
  const summary = summarizeProjectionCoverage([
    stage("pre-epoch", 1, {blockTime: 5, observedAt: time(-4)}),
    stage("far-future", 2, {blockTime: 6, observedAt: "+010000-01-01T00:00:00.000Z"}),
    stage("ordinary", 3, {blockTime: 7, observedAt: time(8)}),
  ]);
  const [stream] = summary.streams;
  assert.deepEqual(stream!.blockTime, {min: 5, max: 7});
  // "+010000" sorts before "1970" as text; the bound must follow time, not text.
  assert.deepEqual(summary.observedAt, {earliest: time(-4), latest: "+010000-01-01T00:00:00.000Z"});
  assert.equal(stream!.observedAtRegressions, 1);
  assert.equal(stream!.observedBeforeBlock, 1);
});

test("duplicates drop per stream but commitments never merge", () => {
  const confirmed = holders("dup", 60, {accounts: rows("3"), totalSupply: "6"});
  const finalized = {...confirmed, commitment: "finalized" as const, observedAt: time(1_800_000_100)};
  const summary = summarizeProjectionCoverage([confirmed, confirmed, finalized, finalized, finalized]);
  assert.equal(summary.inputEvents, 5);
  assert.equal(summary.replayedEvents, 2);
  assert.equal(summary.duplicatesDropped, 3);
  assert.deepEqual(summary.streams.map(s => [s.commitment, s.eventCount]), [["confirmed", 1], ["finalized", 1]]);
  assert.deepEqual(summary.holders.map(h => [h.eventId, h.commitment]), [[confirmed.id, "confirmed"], [confirmed.id, "finalized"]]);
  assert.equal(summary.holderTally.snapshots, 2);
});

test("gap totals and slot bounds match prepareReplay", () => {
  const events = [
    stage("g1", 5), stage("g2", 6), stage("g3", 9), stage("g3b", 9), stage("g4", 20),
    stage("l1", 100, {chain: "solana-devnet"}), stage("l2", 103, {chain: "solana-devnet"}),
  ];
  const summary = summarizeProjectionCoverage(events);
  const prepared = prepareReplay(events);
  assert.deepEqual(summary.streams.map(s => [s.chain, s.window, s.distinctSlots, s.gapCount, s.missingSlots]), [
    ["solana-devnet", {from: 100, to: 103}, 2, 1, 2],
    ["solana-localnet", {from: 5, to: 20}, 4, 2, 12],
  ]);
  assert.deepEqual(summary.streams.map(s => s.missingSlots), prepared.streamCoverage.map(s => s.missingSlots));
  assert.deepEqual(summary.streams.map(s => s.window), prepared.streamCoverage.map(s => s.window));
  assert.equal(summary.missingSlots, 14);
  assert.equal(summary.gapCount, 3);
  assert.deepEqual(summary.slotBounds, {from: 5, to: 103});
  assert.equal(summary.holderCoverage, "unknown");
});

test("observed holder diagnostic pins evidence metadata", () => {
  const event = holders("pinned", 70, {accounts: [{address: "acct", amount: "4", owner: "owner-a"}], totalSupply: "8"});
  const [holder] = summarizeProjectionCoverage([event]).holders;
  assert.equal(holder!.snapshot.status, "observed");
  if (holder!.snapshot.status !== "observed") return;
  assert.equal(holder!.snapshot.coverage, "truncated");
  assert.deepEqual(holder!.snapshot.evidence, {id: event.id, source: "pumpfun", observedAt: event.observedAt});
  assert.deepEqual(holder!.snapshot.value.accounts, [{address: "acct", amount: 4n, owner: "owner-a"}]);
  assert.deepEqual([holder!.slot, holder!.observedAt, holder!.snapshotReference, holder!.chain],
    [70, event.observedAt, "snapshot-pinned", "solana-localnet"]);
});

test("summary leaves its input untouched and is repeatable", () => {
  const events = [holders("keep", 80, {accounts: rows("1", "2"), totalSupply: "3"}), stage("keep-2", 82)];
  const copy = structuredClone(events);
  const first = summarizeProjectionCoverage(events, {asOf: time(1_900_000_000)});
  assert.deepEqual(events, copy);
  assert.deepEqual(summarizeProjectionCoverage(events, {asOf: time(1_900_000_000)}), first);
  // The reported fraction is a detached copy; editing it leaves the evidence untouched.
  const [holder] = first.holders;
  (holder!.fraction as {numerator: bigint}).numerator = 0n;
  assert.equal(holder!.snapshot.status, "observed");
  if (holder!.snapshot.status !== "observed") return;
  assert.deepEqual(holder!.snapshot.value.coverageFraction.status === "observed" &&
    holder!.snapshot.value.coverageFraction.value, {numerator: 3n, denominator: 3n});
});

/** Reference: the earlier prepareReplay, which sorted by id before each orderEvents call. */
function idPresortedReplay(input: readonly FixtureEvent[]): FixtureEvent[] {
  const byId = (a: FixtureEvent, b: FixtureEvent) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  const keyOf = (event: FixtureEvent) => JSON.stringify([event.chain, event.commitment]);
  const partitions = [...new Set(input.map(keyOf))].sort();
  return orderEvents(partitions.flatMap(key =>
    orderEvents((dedupe(input.filter(event => keyOf(event) === key)) as FixtureEvent[]).sort(byId))).sort(byId));
}
const label = (event: FixtureEvent) => [event.chain.replace("solana-", ""), event.commitment, event.id].join(" ");

test("replay order keeps every tie-break without an id pre-sort", () => {
  const scopes = (["solana-localnet", "solana-devnet"] as const).flatMap(chain =>
    (["finalized", "confirmed"] as const).map(commitment => ({chain, commitment})));
  // Within slot 7: known positions, then signature, then numeric ordinal (2 before 10, unlike id text).
  const events = scopes.flatMap(scope => [
    stage("tie", 7, {...scope, index: 10}), stage("tie", 7, {...scope, index: 2}),
    stage("tie", 7, {...scope, index: 2, source: "bark"}),
    stage("a-unplaced", 7, scope), stage("z-placed", 7, {...scope, transactionIndex: 0}),
    stage("b-placed", 7, {...scope, transactionIndex: 3}), stage("late", 9, scope),
  ]);
  const ids = ["z-placed:pumpfun:launch:0", "b-placed:pumpfun:launch:0", "a-unplaced:pumpfun:launch:0",
    "tie:bark:launch:2", "tie:pumpfun:launch:2", "tie:pumpfun:launch:10", "late:pumpfun:launch:0"];
  // One id seen in several partitions stays in partition key order, whatever the delivery order was.
  const expected = ids.flatMap(id => ["devnet confirmed", "devnet finalized", "localnet confirmed", "localnet finalized"]
    .map(scope => scope + " " + id));
  // Every stride is coprime with 28, so each delivery is a full permutation.
  for (const stride of [1, 3, 5, 9, 11, 13, 27]) {
    const delivered = events.map((_, n) => events[(n * stride + stride) % events.length]!);
    assert.equal(new Set(delivered).size, events.length);
    const replay = prepareReplay(delivered);
    assert.deepEqual(replay.events.map(label), expected);
    assert.deepEqual(replay.events, idPresortedReplay(delivered));
    assert.deepEqual(replay.streamCoverage.map(s => [s.chain, s.commitment, s.window, s.missingSlots]), [
      ["solana-devnet", "confirmed", {from: 7, to: 9}, 1], ["solana-devnet", "finalized", {from: 7, to: 9}, 1],
      ["solana-localnet", "confirmed", {from: 7, to: 9}, 1], ["solana-localnet", "finalized", {from: 7, to: 9}, 1],
    ]);
  }
});

test("replay order matches the pre-sorted reference on mixed retries", () => {
  // Small deterministic generator: few signatures, slots and positions, so ties and retries are common.
  let state = 0x1618;
  const next = (bound: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return (state >>> 16) % bound;
  };
  let retries = 0;
  for (let round = 0; round < 60; round++) {
    const input = Array.from({length: 40}, () => {
      const position = next(4);
      const event = stage("s" + next(6), 1 + next(4), {
        index: next(12), source: next(2) === 0 ? "pumpfun" : "bark",
        chain: next(2) === 0 ? "solana-localnet" : "solana-devnet",
        commitment: next(2) === 0 ? "confirmed" : "finalized",
        ...(position === 0 ? {} : {transactionIndex: position - 1}),
      });
      // dedupe upgrades a legacy id, which must then sort as its qualified occurrence.
      return next(3) === 0 ? {...event, id: eventId(event.signature, event.index)} : event;
    });
    const delivered = [...input];
    const replay = prepareReplay(input);
    assert.deepEqual(replay.events, idPresortedReplay(input));
    assert.ok(input.every((event, n) => event === delivered[n]), "the caller's array keeps its delivery order");
    retries += input.length - replay.events.length;
  }
  assert.ok(retries > 0, "the generator must produce retries");
});

test("each partition is sorted once and merged once", () => {
  const events = [stage("w1", 3), stage("w2", 2), stage("w3", 1),
    stage("w1", 3, {commitment: "finalized"}), stage("w2", 2, {commitment: "finalized"})];
  // node:test cannot mock an array method, so count the event sorts by hand and restore.
  const nativeSort = Array.prototype.sort;
  let eventSorts = 0;
  let replay: ReturnType<typeof prepareReplay>;
  Array.prototype.sort = function (this: unknown[], order?: (a: unknown, b: unknown) => number) {
    if (this.some(item => typeof item === "object" && item !== null && "signature" in item)) eventSorts++;
    return nativeSort.call(this, order);
  };
  try {
    replay = prepareReplay(events);
  } finally {
    Array.prototype.sort = nativeSort;
  }
  assert.equal(replay.events.length, 5);
  assert.equal(replay.streamCoverage.length, 2);
  assert.ok(eventSorts > 0, "the counter must see the event sorts");
  assert.ok(eventSorts <= 3, "expected at most one sort per partition and one merge, saw " + eventSorts);
});

test("a partition larger than the argument limit replays in order", () => {
  // Spreading this many events into one push call overflows the default V8 stack.
  const size = 150_000;
  const slotOf = (rank: number) => 10 + Math.floor(rank / 4);
  const name = (rank: number) => "bulk-" + String(rank).padStart(6, "0");
  // 7919 is prime and does not divide the size, so the stride delivers each rank once, far from slot order.
  const input = Array.from({length: size}, (_, n) => (n * 7_919) % size).map(rank => stage(name(rank), slotOf(rank)));
  input.push(stage("tail", slotOf(size), {commitment: "finalized"}), stage("head", 1, {commitment: "finalized"}));
  const {events, streamCoverage} = prepareReplay(input);
  assert.equal(events.length, size + 2);
  assert.deepEqual([events[0]!.signature, events[size + 1]!.signature], ["head", "tail"]);
  // Count mismatches instead of diffing two very large arrays.
  let misplaced = 0;
  for (let rank = 0; rank < size; rank++) if (events[rank + 1]!.signature !== name(rank)) misplaced++;
  assert.equal(misplaced, 0);
  assert.deepEqual(streamCoverage.map(s => [s.commitment, s.window, s.gaps.length, s.missingSlots]), [
    ["confirmed", {from: 10, to: slotOf(size - 1)}, 0, 0],
    ["finalized", {from: 1, to: slotOf(size)}, 1, slotOf(size) - 2],
  ]);
});
