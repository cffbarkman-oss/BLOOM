import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { createLogger, createObservabilityMetrics, type ObservabilityMetrics } from "@bark/telemetry";
import {
  DISCOVERY_SORTS, FixtureReplaySource, PipelineObserver, createProgramRegistry, discover,
  emptyPipelineState, holderAge, holderFact, observePipeline, observed, projectEvents,
  runPipeline, unavailable, unknown,
  type DiscoveryQuery, type DiscoverySortKey, type FixtureEvent, type FixturePayload,
  type PipelineCheckpoint, type PipelineOptions, type PipelineResult, type PipelineState, type PipelineStore,
} from "../src/index.js";
// Not exported by the package index, so the test imports the module itself.
import { summarizeProjectionCoverage } from "../src/coverage-diagnostics.js";
import { PUMP, PUMP_SWAP, fixture, key, pumpCurve, time } from "./fixtures/replay.synthetic.js";

// Synthetic, offline inputs only. No keys, no network, no real chain data.

type HolderPayload = Extract<FixturePayload, {type: "holders"}>;
type Overrides = Partial<Omit<FixtureEvent, "payload">>;

const holdersPayload = (accounts: HolderPayload["accounts"], totalSupply?: string): HolderPayload => ({
  type: "holders", snapshotReference: "invariant-top-20", accounts,
  ...(totalSupply === undefined ? {} : {totalSupply}),
});
const holdersEvent = (signature: string, slot: number, payload: HolderPayload, overrides: Overrides = {}) =>
  fixture(signature, slot, payload, overrides);
const published = (signature: string, slot: number, overrides: Overrides = {}) =>
  fixture(signature, slot, {type: "stage", stage: "published"}, overrides);
const replay = (events: readonly FixtureEvent[]) => projectEvents(new FixtureReplaySource(events));

// ---------------------------------------------------------------------------
// discover
// ---------------------------------------------------------------------------

test("every declared sort key orders expanded and pre-epoch years by instant, unknown last", () => {
  // Year 10000 renders as "+010000-...", which sorts before "1970" as text.
  const eras = [
    {id: "era-a-old", blockTime: 5, seen: time(-4)},
    {id: "era-b-mid", blockTime: 1_800_000_000, seen: time(1_800_000_001)},
    {id: "era-c-far", blockTime: 253_402_300_800, seen: "+010000-01-01T00:00:00.000Z"},
  ];
  const events = eras.flatMap((era, n) => {
    const identity = {projectId: era.id, mint: key(120 + n), blockTime: era.blockTime, observedAt: era.seen};
    return [
      fixture("era-trade-" + n, 10 + n, {type: "trade", baseSize: 1n, quoteSize: 2n}, identity),
      fixture("era-migration-" + n, 20 + n, {type: "migration", fromCurve: "era-curve-" + n},
        {...identity, source: "pumpswap", programId: PUMP_SWAP, pool: "era-pool-" + n}),
    ];
  });
  // The smallest ID has no value for any time key, so sorting by ID would put it first.
  events.push(holdersEvent("era-none", 30, holdersPayload([]), {projectId: "era-0-none", mint: key(130)}));
  const projection = replay(events);
  const newestFirst = ["era-c-far", "era-b-mid", "era-a-old", "era-0-none"];
  const expected: Record<DiscoverySortKey, string[]> = {
    lastObservedActivity: newestFirst, migrationTime: newestFirst, stageObservedAt: newestFirst,
    projectId: ["era-0-none", "era-a-old", "era-b-mid", "era-c-far"],
  };
  assert.deepEqual(DISCOVERY_SORTS.map(sort => sort.key).sort(), Object.keys(expected).sort());
  for (const {key: sort} of DISCOVERY_SORTS) {
    const ids = discover(projection, {commitment: "confirmed", sort}).items.map(row => row.id);
    assert.deepEqual(ids, expected[sort], sort);
  }
});

test("equal and unknown sort values fall back to ascending project ID under every key", () => {
  // Slot order is the reverse of ID order, so keeping replay order on a tie would be visible.
  const tied = ["tie-c", "tie-b", "tie-a"].flatMap((id, n) => {
    const identity = {projectId: id, mint: key(140 + n), blockTime: 1_800_000_000, observedAt: time(1_800_000_001)};
    return [
      fixture("tie-trade-" + n, 10 + n, {type: "trade", baseSize: 1n, quoteSize: 2n}, identity),
      fixture("tie-migration-" + n, 20 + n, {type: "migration", fromCurve: "tie-curve-" + n},
        {...identity, source: "pumpswap", programId: PUMP_SWAP, pool: "tie-pool-" + n}),
    ];
  });
  const untimed = ["none-b", "none-a"].map((id, n) =>
    holdersEvent("tie-" + id, 30 + n, holdersPayload([]), {projectId: id, mint: key(143 + n)}));
  const projection = replay([...tied, ...untimed]);
  assert.deepEqual([...projection.projects.keys()], ["tie-c", "tie-b", "tie-a", "none-b", "none-a"]);
  for (const {key: sort} of DISCOVERY_SORTS) {
    const items = discover(projection, {commitment: "confirmed", sort}).items;
    // The tie is real: every timed row carries one instant and every untimed row carries none.
    if (sort !== "projectId") {
      assert.equal(new Set(items.slice(0, 3).map(row => row.sortKeys[sort])).size, 1, sort);
      assert.notEqual(items[0]!.sortKeys[sort], null, sort);
      assert.deepEqual(items.slice(3).map(row => row.sortKeys[sort]), [null, null], sort);
    }
    assert.deepEqual(items.map(row => row.id), sort === "projectId"
      ? ["none-a", "none-b", "tie-a", "tie-b", "tie-c"]
      : ["tie-a", "tie-b", "tie-c", "none-a", "none-b"], sort);
  }
});

test("discover filters before limiting and never mutates the projection or query", () => {
  // Curve accounts give each project a program ID, so the program filter has something to match.
  const curve = (signature: string, slot: number, overrides: Overrides) =>
    fixture(signature, slot, pumpCurve(), overrides);
  const projection = replay([
    curve("keep-z", 40, {projectId: "z-devnet", mint: key(131), chain: "solana-devnet"}),
    curve("keep-m", 41, {projectId: "m-localnet", mint: key(132)}),
    curve("keep-a", 42, {projectId: "a-localnet", mint: key(133)}),
    curve("keep-b", 43, {projectId: "b-devnet", mint: key(134), chain: "solana-devnet"}),
  ]);
  const insertionOrder = [...projection.projects.keys()];
  // Replay inserts by slot, so an in-place sort of the project map would be visible here.
  assert.deepEqual(insertionOrder, ["z-devnet", "m-localnet", "a-localnet", "b-devnet"]);
  const before = structuredClone(projection);
  const query: DiscoveryQuery = Object.freeze({
    commitment: "confirmed", sort: "projectId", limit: 1, chain: "solana-localnet",
    groups: Object.freeze(["unknown", "new"] as const), programIds: Object.freeze([PUMP]),
  });
  const queryBefore = structuredClone(query);
  // "a-localnet" passes and "b-devnet" is filtered out, so a limit applied first would differ.
  const first = discover(projection, query);
  const second = discover(projection, {...query, cursor: first.nextCursor});
  assert.deepEqual([first, second].map(page => page.items.map(row => row.id)), [["a-localnet"], ["m-localnet"]]);
  assert.equal(second.nextCursor, undefined);
  // Each row carries the coverage window of its own chain, never a neighbour's.
  const all = discover(projection, {commitment: "confirmed", sort: "projectId"}).items;
  assert.deepEqual(all.map(row => [row.id, row.streamCoverage?.chain, row.streamCoverage?.window]), [
    ["a-localnet", "solana-localnet", {from: 41, to: 42}],
    ["b-devnet", "solana-devnet", {from: 40, to: 43}],
    ["m-localnet", "solana-localnet", {from: 41, to: 42}],
    ["z-devnet", "solana-devnet", {from: 40, to: 43}],
  ]);
  // Empty values are real filters that match nothing, not "no filter".
  assert.deepEqual(discover(projection, {commitment: "confirmed", chain: ""}).items, []);
  assert.deepEqual(discover(projection, {commitment: "confirmed", programIds: []}).items, []);
  assert.deepEqual(projection, before);
  assert.deepEqual([...projection.projects.keys()], insertionOrder);
  assert.deepEqual(query, queryBefore);
});

// ---------------------------------------------------------------------------
// holderFact and holderAge
// ---------------------------------------------------------------------------

test("holderFact keeps account identity verbatim and detached from the input payload", () => {
  const accounts = [
    {address: " padded ", amount: "1", owner: "owner-b"},
    {address: "padded", amount: "3"},
    {address: "extra", amount: "2", owner: "owner-b", note: "not part of the fact"},
  ];
  const payload = holdersPayload(accounts, "6");
  const copy = structuredClone(payload);
  const event = holdersEvent("identity", 50, payload, {commitment: "finalized"});
  const fact = holderFact(event, payload);
  // Input order and exact addresses, with no invented owner key or extra input fields.
  assert.deepStrictEqual(fact.accounts, [
    {address: " padded ", amount: 1n, owner: "owner-b"},
    {address: "padded", amount: 3n},
    {address: "extra", amount: 2n, owner: "owner-b"},
  ]);
  assert.equal("owner" in fact.accounts[1]!, false);
  assert.deepEqual(payload, copy);
  accounts[0]!.amount = "999";
  accounts.pop();
  assert.equal(fact.accounts.length, 3);
  assert.equal(fact.accounts[0]!.amount, 1n);
  assert.equal(fact.observedSupply, 6n);
  // Supply evidence names the source event at its own commitment.
  assert.deepEqual(fact.totalSupply, observed(event, 6n));
  assert.equal(fact.totalSupply.commitment, "finalized");
  const missing = holderFact(event, holdersPayload([]));
  assert.deepEqual(missing.totalSupply, unknown("finalized"));
  assert.deepEqual(missing.coverageFraction, unknown("finalized"));
});

test("holderFact accepts exactly twenty rows and compares supply beyond float precision", () => {
  const rows = Array.from({length: 20}, (_, i) => ({address: "row-" + i, amount: i === 0 ? "1" : "0"}));
  const event = holdersEvent("cap", 51, holdersPayload(rows));
  assert.equal(holderFact(event, holdersPayload(rows)).coveredAccounts, 20);
  // The cap is checked before any row, so a bad twenty-first row still reports the cap.
  assert.throws(() => holderFact(event, holdersPayload([...rows, {address: "", amount: "x"}])), /account cap/);
  const observedSupply = 10n ** 30n;
  const one = [{address: "whale", amount: observedSupply.toString()}];
  const exact = holderFact(event, holdersPayload(one, observedSupply.toString()));
  assert.equal(exact.coverageFraction.status, "observed");
  // One base unit short: a Number comparison would call these two equal.
  const short = holderFact(event, holdersPayload(one, (observedSupply - 1n).toString()));
  assert.equal(short.coverageFraction.status, "unavailable");
  assert.equal(short.observedSupply, observedSupply);
});

test("holderAge is exact at every millisecond boundary and never negative", () => {
  const event = holdersEvent("age", 52, holdersPayload([]));
  const snapshot = observed(event, holderFact(event, holdersPayload([])), "truncated");
  const observedAt = Date.parse(event.observedAt);
  fc.assert(fc.property(
    fc.integer({min: -100_000, max: 100_000}), fc.integer({min: 0, max: 100_000}),
    (offset, limit) => {
      const asOf = new Date(observedAt + offset).toISOString();
      assert.deepStrictEqual(holderAge(snapshot, asOf, limit / 1000), {
        ageSeconds: offset < 0 ? null : offset / 1000, asOf, limitSeconds: limit / 1000,
        freshness: offset < 0 ? "unknown" : offset > limit ? "stale" : "fresh",
      });
    },
  ), {seed: 20261222, numRuns: 200, examples: [[0, 0], [1, 0], [-1, 0], [1000, 1000], [1001, 1000]]});
  // The smallest positive limit is still exceeded by one millisecond.
  const later = new Date(observedAt + 1).toISOString();
  assert.equal(holderAge(snapshot, later, Number.MIN_VALUE).freshness, "stale");
  // The widest representable span stays a finite age.
  const widest = holderAge(snapshot, new Date(8.64e15).toISOString());
  assert.equal(widest.ageSeconds, (8.64e15 - observedAt) / 1000);
  assert.ok(Number.isFinite(widest.ageSeconds));
});

test("holderAge reports a non-finite computed age as unknown", () => {
  const event = holdersEvent("bad-age", 54, holdersPayload([]));
  const snapshot = observed(event, holderFact(event, holdersPayload([])), "truncated");
  const asOf = time(1_900_000_000);
  // Valid reference time and limit: only the snapshot time is unusable, so the difference is NaN.
  for (const observedAt of ["", "not-a-time"]) {
    assert.deepStrictEqual(holderAge({...snapshot, observedAt}, asOf, 60),
      {ageSeconds: null, freshness: "unknown", asOf, limitSeconds: 60}, observedAt);
  }
});

test("holderAge gives no age without an observed snapshot yet validates options", () => {
  const event = holdersEvent("no-age", 53, holdersPayload([]));
  const asOf = time(1_900_000_000);
  const absent = [unavailable<never>(event, "rejected"), unknown<never>("confirmed")];
  for (const snapshot of absent) {
    assert.deepStrictEqual(holderAge(snapshot, asOf, 0),
      {ageSeconds: null, freshness: "unknown", asOf, limitSeconds: 0});
    for (const limit of [-Number.MIN_VALUE, Number.NaN, Infinity, "5" as unknown as number]) {
      assert.throws(() => holderAge(snapshot, asOf, limit), /freshness limit/);
    }
    for (const time of ["", "1900000000", "2026-01-01T00:00:00+00:00", 0 as unknown as string]) {
      assert.throws(() => holderAge(snapshot, time, 0), /reference time/);
    }
  }
});

// ---------------------------------------------------------------------------
// summarizeProjectionCoverage
// ---------------------------------------------------------------------------

test("legacy and qualified ids of one occurrence count once per chain", () => {
  const qualified = holdersEvent("same-occurrence", 60, holdersPayload([{address: "a", amount: "1"}], "2"));
  const legacy = {...qualified, id: "same-occurrence:0"};
  const devnet = {...qualified, chain: "solana-devnet" as const};
  const summary = summarizeProjectionCoverage([legacy, qualified, legacy, devnet, devnet]);
  assert.deepEqual([summary.inputEvents, summary.replayedEvents, summary.duplicatesDropped], [5, 2, 3]);
  assert.deepEqual(summary.streams.map(s => [s.chain, s.eventCount]), [["solana-devnet", 1], ["solana-localnet", 1]]);
  assert.deepEqual(summary.holders.map(h => [h.chain, h.eventId]),
    [["solana-devnet", qualified.id], ["solana-localnet", qualified.id]]);
  assert.equal(summary.holderTally.snapshots, 2);
});

test("conflicting repeats of one id count only the first occurrence", () => {
  const first = holdersEvent("conflict", 61, holdersPayload([{address: "a", amount: "1"}], "4"));
  const conflicting = holdersEvent("conflict", 61, holdersPayload([{address: "a", amount: "3"}]));
  // Current behaviour (first wins, as @bark/stream specifies): the input order decides which
  // payload is reported. The pipeline refuses this for finalized events; this summary does not.
  for (const [events, observedSupply, totalSupply] of [
    [[first, conflicting], 1n, "observed"], [[conflicting, first], 3n, "unknown"],
  ] as const) {
    const summary = summarizeProjectionCoverage(events);
    assert.deepEqual([summary.replayedEvents, summary.duplicatesDropped, summary.holderTally.snapshots], [1, 1, 1]);
    assert.equal(summary.holders[0]!.observedSupply, observedSupply);
    assert.equal(summary.holders[0]!.totalSupply, totalSupply);
  }
});

test("repeated events conserve every count across chains and commitments", () => {
  const kinds: readonly HolderPayload[] = [
    holdersPayload([{address: "a", amount: "1"}], "2"), holdersPayload([{address: "a", amount: "1"}]),
    holdersPayload([{address: "a", amount: "1"}], "0"), holdersPayload([{address: "a", amount: "bad"}]),
  ];
  const pick = fc.record({
    occurrence: fc.integer({min: 0, max: 11}), devnet: fc.boolean(), finalized: fc.boolean(),
  });
  fc.assert(fc.property(fc.array(pick, {maxLength: 40}), picks => {
    // Content depends only on the occurrence, so every repeat is a true retry.
    const events = picks.map(({occurrence, devnet, finalized}) => holdersEvent("conserve-" + occurrence,
      100 + occurrence * 3, kinds[occurrence % kinds.length]!,
      {chain: devnet ? "solana-devnet" : "solana-localnet", commitment: finalized ? "finalized" : "confirmed"}));
    const unique = new Map(events.map(e => [e.chain + "/" + e.commitment + "/" + e.id, e]));
    const count = (predicate: (kind: number) => boolean) => [...unique.values()]
      .filter(e => predicate(((e.slot - 100) / 3) % kinds.length)).length;
    const summary = summarizeProjectionCoverage(events);
    assert.equal(summary.replayedEvents, unique.size);
    assert.equal(summary.duplicatesDropped, events.length - unique.size);
    assert.equal(summary.streams.reduce((total, s) => total + s.eventCount, 0), unique.size);
    assert.equal(summary.holders.length, unique.size);
    const tally = summary.holderTally;
    assert.equal(tally.snapshots, unique.size);
    assert.deepEqual(tally.snapshot, {observed: count(k => k !== 3), unknown: 0, unavailable: count(k => k === 3)});
    assert.deepEqual(tally.totalSupply,
      {observed: count(k => k === 0 || k === 2), unknown: count(k => k === 1), unavailable: count(k => k === 3)});
    assert.deepEqual(tally.coverageFraction,
      {observed: count(k => k === 0), unknown: count(k => k === 1), unavailable: count(k => k >= 2)});
    assert.deepEqual(tally.freshness, {fresh: 0, stale: 0, unknown: unique.size});
  }), {seed: 20261222, numRuns: 100});
});

test("missing slot totals refuse to leave the safe integer domain", () => {
  const span = (chain: "solana-localnet" | "solana-devnet") => [
    published(chain + "-low", 1, {chain, blockTime: 1, observedAt: time(2)}),
    published(chain + "-high", 2, {chain, slot: Number.MAX_SAFE_INTEGER, blockTime: 2, observedAt: time(3)}),
  ];
  // One stream alone is still exact.
  assert.equal(summarizeProjectionCoverage(span("solana-localnet")).missingSlots, Number.MAX_SAFE_INTEGER - 2);
  assert.throws(() => summarizeProjectionCoverage([...span("solana-localnet"), ...span("solana-devnet")]),
    {name: "RangeError", message: /safe integer/});
});

// ---------------------------------------------------------------------------
// observePipeline and PipelineObserver
// ---------------------------------------------------------------------------

const quietLogger = () => createLogger("projection", {sink: () => undefined});

/** Cumulative pipeline counter for one stage and venue, or zero when never emitted. */
function counted(metrics: ObservabilityMetrics, stage: string, venue = "all"): number {
  const prefix = `bark_pipeline_events_total{stage="${stage}",venue="${venue}"} `;
  const line = metrics.exposition().split("\n").find(row => row.startsWith(prefix));
  return line === undefined ? 0 : Number(line.slice(prefix.length));
}

class MemoryStore implements PipelineStore {
  private state = emptyPipelineState();
  load(): PipelineState { return structuredClone(this.state); }
  save(state: PipelineState): void { this.state = structuredClone(state); }
}

const observerOptions: PipelineOptions = {sourceId: "invariant-source", from: 100, to: 110};
const checkpoint = (sourceId: string, chain: string, programId: string, lastFinalizedSlot: number): PipelineCheckpoint =>
  ({sourceId, chain, programId, lastFinalizedSlot});
const outcome = (checkpoints: readonly PipelineCheckpoint[]) =>
  ({records: [], checkpoints}) as unknown as PipelineResult;

test("observePipeline runs the action once and contains synchronous and asynchronous failures", async () => {
  let calls = 0;
  assert.equal(observePipeline(() => { calls += 1; }), undefined);
  assert.equal(calls, 1);
  assert.doesNotThrow(() => observePipeline(() => { throw new Error("synthetic sync failure"); }));
  observePipeline(async () => { calls += 1; throw new Error("synthetic async failure"); });
  observePipeline(() => Promise.reject(new Error("synthetic rejected promise")));
  // An unhandled rejection would surface on this turn and fail the test run.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2);
});

test("lag is the widest matching partition and unknown on any contradiction", () => {
  const observer = new PipelineObserver({logger: quietLogger(), metrics: createObservabilityMetrics()});
  const partitions = [
    checkpoint("invariant-source", "solana-localnet", "program-a", 100),
    checkpoint("invariant-source", "solana-localnet", "program-b", 90),
    // Neither another source nor another chain may move the reported lag.
    checkpoint("other-source", "solana-localnet", "program-a", 1),
    checkpoint("invariant-source", "solana-devnet", "program-a", 2),
    checkpoint("other-source", "solana-localnet", "program-c", 500),
  ];
  const lag = (slot: number, checkpoints = partitions, chain = "solana-localnet") => {
    observer.completed(outcome(checkpoints), {...observerOptions, observedTip: {chain, slot}});
    return observer.status().lagSlots;
  };
  assert.equal(lag(105), 15);
  // The widest partition wins wherever it sits in the list.
  assert.equal(lag(105, [...partitions].reverse()), 15);
  assert.equal(lag(100), 10);
  // One partition ahead of the tip makes the whole observation unknown, in either order.
  assert.equal(lag(95), null);
  assert.equal(lag(95, [...partitions].reverse()), null);
  // A tip equal to the checkpoint is a measured zero, distinct from unknown.
  assert.equal(lag(100, [partitions[0]!]), 0);
  assert.equal(lag(100, []), null);
  for (const slot of [-1, 100.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) assert.equal(lag(slot), null, String(slot));
  assert.equal(lag(1000, [checkpoint("invariant-source", "", "program-a", 1)], ""), null);
});

test("checkpoint time changes only on real advances and survives failure reports", () => {
  let now = 0;
  let reads = 0;
  const observer = new PipelineObserver({
    logger: quietLogger(), metrics: createObservabilityMetrics(), now: () => { reads += 1; return now; },
  });
  observer.checkpointed(1, 1);
  // Epoch zero is a real reading, distinct from the unknown null.
  assert.equal(observer.status().lastCheckpointAt, 0);
  now = 7;
  observer.checkpointed(0, 1);
  assert.deepEqual([observer.status().lastCheckpointAt, reads], [0, 1]);
  observer.completed(outcome([]), observerOptions);
  observer.failed();
  assert.deepStrictEqual(observer.status(), {state: "degraded", lagSlots: null, lastCheckpointAt: 0});
  observer.completed(outcome([]), observerOptions);
  assert.equal(observer.status().state, "ok");
  // An unusable clock reading after an advance clears the old time rather than keeping it around.
  for (const bad of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
    now = 7;
    observer.checkpointed(1, 1);
    assert.equal(observer.status().lastCheckpointAt, 7);
    now = bad;
    observer.checkpointed(1, 1);
    assert.equal(observer.status().lastCheckpointAt, null, String(bad));
  }
  // status() hands out a copy.
  (observer.status() as {state: string}).state = "tampered";
  assert.equal(observer.status().state, "ok");
});

test("replayed batches add no records and report each repeat as deduplicated", () => {
  const finalized = (signature: string, slot: number) =>
    fixture(signature, slot, pumpCurve(), {commitment: "finalized"});
  const a = finalized("batch-a", 101), b = finalized("batch-b", 102);
  const stranger = {...finalized("batch-stranger", 103), programId: key(45)};
  const outside = finalized("batch-outside", 111);
  const batch = [a, b, a, stranger, b, outside];
  const metrics = createObservabilityMetrics();
  const telemetry = new PipelineObserver({logger: quietLogger(), metrics, now: () => 1});
  const store = new MemoryStore();
  const run = () => runPipeline({synthetic: true, read: () => batch}, store, createProgramRegistry(),
    {...observerOptions, telemetry});
  const totals = () => ({
    source: counted(metrics, "source"), deduplicated: counted(metrics, "deduplicated"),
    persisted: counted(metrics, "persisted"), checkpointed: counted(metrics, "checkpointed"),
    decoded: counted(metrics, "decoded", "pumpfun"), unknownProgram: counted(metrics, "unknown-program", "unknown"),
    projected: counted(metrics, "projected"),
  });
  const first = run();
  assert.equal(first.records.length, 3);
  // "source" counts every input, including the one outside the window, which is never stored.
  assert.deepEqual(totals(),
    {source: 6, deduplicated: 2, persisted: 3, checkpointed: 2, decoded: 2, unknownProgram: 1, projected: 2});
  const second = run();
  assert.deepEqual(second.records, first.records);
  assert.deepEqual(second.checkpoints, first.checkpoints);
  // Current behaviour: "projected" counts all decoded records in the rebuilt read model. Its
  // cumulative counter therefore grows on each replay, unlike the other durable-work counters.
  assert.deepEqual(totals(),
    {source: 12, deduplicated: 7, persisted: 3, checkpointed: 2, decoded: 2, unknownProgram: 1, projected: 4});
});
