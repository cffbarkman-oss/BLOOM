import test from "node:test";
import assert from "node:assert/strict";
import {
  DISCOVERY_SORTS, FixtureReplaySource, discover, projectEvents,
  type DiscoveryRow, type DiscoverySortKey, type FixtureEvent, type FixturePayload,
} from "../src/index.js";
import {
  DBC_PROGRAM, PUMP, PUMP_SWAP, blockTime, fixture, key, meteoraEvents, pumpEvents, time,
} from "./fixtures/replay.synthetic.js";

function replay(events: readonly FixtureEvent[]) {
  return projectEvents(new FixtureReplaySource(events));
}

function row(events: readonly FixtureEvent[], asOf?: string, holderFreshnessLimitSeconds?: number): DiscoveryRow {
  const page = discover(replay(events), { commitment: "confirmed", asOf, holderFreshnessLimitSeconds });
  assert.equal(page.items.length, 1);
  return page.items[0]!;
}

function holderEvent(accounts: Extract<FixturePayload, { type: "holders" }>["accounts"], totalSupply?: string) {
  return fixture("holder-snapshot", 109, {
    type: "holders", snapshotReference: "synthetic-top-20", accounts,
    ...(totalSupply === undefined ? {} : { totalSupply }),
  });
}

function holderRow(accounts: Extract<FixturePayload, { type: "holders" }>["accounts"], totalSupply?: string) {
  const observation = row([holderEvent(accounts, totalSupply)]).facts.holderSnapshot;
  assert.equal(observation.status, "observed");
  return observation;
}

test("discovery groups are stage interpretations, with unknown distinct from new", () => {
  const published = fixture("new-published", 301, { type: "stage", stage: "published" }, {
    projectId: "project-new", mint: key(51), chain: "solana-devnet",
  });
  const unclassified = fixture("unknown-trade", 302, { type: "trade", baseSize: 1n, quoteSize: 2n }, {
    projectId: "project-unknown", mint: key(52),
  });
  const projection = replay([...pumpEvents, ...meteoraEvents.slice(0, 4), published, unclassified]);
  const all = discover(projection, { commitment: "confirmed", sort: "projectId" }).items;
  assert.deepEqual(all.map(item => [item.id, item.interpretation.group]), [
    ["project-meteora", "near-graduation"], ["project-new", "new"],
    ["project-pump", "graduated"], ["project-unknown", "unknown"],
  ]);
  assert.equal(all[3]!.facts.stage.status, "unknown");
  assert.equal(all[3]!.interpretation.stage.status, "unknown");
  assert.equal(all[3]!.facts.lastObservedActivity.status, "observed");
  for (const item of all) assert.equal(item.risk.status, "unknown");

  const ids = (query: Omit<Parameters<typeof discover>[1], "commitment">) =>
    discover(projection, { ...query, commitment: "confirmed", sort: "projectId" }).items.map(item => item.id);
  assert.deepEqual(ids({ groups: ["graduated", "near-graduation"] }), ["project-meteora", "project-pump"]);
  assert.deepEqual(ids({ groups: ["unknown"] }), ["project-unknown"]);
  assert.deepEqual(ids({ groups: ["new"], chain: "solana-devnet" }), ["project-new"]);
  assert.deepEqual(ids({ groups: ["new"], chain: "solana-localnet" }), []);
  assert.deepEqual(ids({ programIds: [PUMP] }), ["project-pump"]);
  assert.deepEqual(ids({ programIds: [PUMP_SWAP] }), ["project-pump"]);
  assert.deepEqual(ids({ programIds: [PUMP_SWAP, DBC_PROGRAM] }), ["project-meteora", "project-pump"]);
  assert.deepEqual(ids({ groups: ["near-graduation"], programIds: [PUMP_SWAP] }), []);
  assert.deepEqual(ids({ groups: [] }), []);
});

test("discovery commitment selection never substitutes newer confirmed for finalized evidence", () => {
  const finalized = { ...pumpEvents[0]!, commitment: "finalized" as const };
  const projection = replay([...pumpEvents, ...meteoraEvents, finalized]);
  const confirmed = discover(projection, { commitment: "confirmed", groups: ["graduated"] }).items;
  assert.equal(confirmed.length, 2);
  const finalRows = discover(projection, { commitment: "finalized", sort: "projectId" }).items;
  assert.deepEqual(finalRows.map(item => [item.id, item.interpretation.group]), [
    ["project-meteora", "unknown"], ["project-pump", "new"],
  ]);
  const pump = finalRows[1]!;
  assert.equal(pump.commitment, "finalized");
  assert.equal(pump.facts.stage.status, "observed");
  assert.equal(pump.facts.stage.commitment, "finalized");
  assert.equal(pump.facts.migrationTime.status, "unknown");
  assert.equal(pump.sortKeys.migrationTime, null);
  assert.equal(finalRows[0]!.streamCoverage, null);
});

test("discovery sort descriptors, deterministic ties, unknown-last ordering and stable pagination", () => {
  assert.deepEqual(DISCOVERY_SORTS, [
    { key: "lastObservedActivity", direction: "desc" },
    { key: "migrationTime", direction: "desc" },
    { key: "stageObservedAt", direction: "desc" },
    { key: "projectId", direction: "asc" },
  ]);
  const events = [
    fixture("tie-b", 310, { type: "trade", baseSize: 1n, quoteSize: 2n }, { projectId: "b", mint: key(61) }),
    fixture("no-trade", 311, { type: "stage", stage: "curve-trading" }, { projectId: "a-no-trade", mint: key(62) }),
    fixture("tie-a", 310, { type: "trade", baseSize: 1n, quoteSize: 2n }, { projectId: "a", mint: key(63) }),
    fixture("recent", 312, { type: "trade", baseSize: 1n, quoteSize: 2n }, { projectId: "z", mint: key(64) }),
    ...pumpEvents, ...meteoraEvents,
  ];
  const projection = replay(events);
  const reversed = replay([...events].reverse());
  const expected: Record<DiscoverySortKey, string[]> = {
    lastObservedActivity: ["z", "a", "b", "project-meteora", "project-pump", "a-no-trade"],
    migrationTime: ["project-meteora", "project-pump", "a", "a-no-trade", "b", "z"],
    stageObservedAt: ["a-no-trade", "project-meteora", "project-pump", "a", "b", "z"],
    projectId: ["a", "a-no-trade", "b", "project-meteora", "project-pump", "z"],
  };
  for (const { key: sort } of DISCOVERY_SORTS) {
    const query = { commitment: "confirmed", sort } as const;
    const complete = discover(projection, query);
    assert.deepEqual(complete.items.map(item => item.id), expected[sort]);
    assert.deepEqual(discover(reversed, query), complete);
    const first = discover(projection, { ...query, limit: 2 });
    assert.ok(first.nextCursor);
    const second = discover(reversed, { ...query, limit: 2, cursor: first.nextCursor });
    assert.ok(second.nextCursor);
    const third = discover(projection, { ...query, limit: 2, cursor: second.nextCursor });
    assert.equal(third.nextCursor, undefined);
    assert.deepEqual([...first.items, ...second.items, ...third.items], complete.items);
    assert.deepEqual(discover(projection, { ...query, limit: 2, cursor: "invalid!" }), first);
  }
  const defaultOrder = discover(projection, { commitment: "confirmed" }).items;
  assert.equal(defaultOrder[0]!.sortKeys.lastObservedActivity, time(blockTime(312)));
  assert.equal(defaultOrder.at(-1)!.sortKeys.lastObservedActivity, null);
});

test("a top-20 holder snapshot is truncated with an exact base-unit coverage fraction", () => {
  const accounts = Array.from({ length: 20 }, (_, i) => ({ address: key(70 + i), amount: "9007199254740993" }));
  const observedSupply = 20n * 9007199254740993n;
  const supply = observedSupply * 3n;
  const event = holderEvent(accounts, supply.toString());
  const item = row([event]);
  const observation = item.facts.holderSnapshot;
  assert.equal(observation.status, "observed");
  assert.equal(observation.coverage, "truncated");
  assert.equal(observation.source, event.source);
  assert.equal(observation.observedAt, event.observedAt);
  assert.equal(observation.evidence.id, event.id);
  const fact = observation.value;
  assert.equal(fact.snapshotReference, "synthetic-top-20");
  assert.equal(fact.method, "getTokenLargestAccounts");
  assert.equal(fact.coverage, "truncated");
  assert.equal(fact.truncated, true);
  assert.equal(fact.coveredAccounts, 20);
  assert.equal(fact.observedSupply, observedSupply);
  assert.equal(fact.coverageFraction.status, "observed");
  assert.equal(fact.coverageFraction.coverage, "truncated");
  assert.deepEqual(fact.coverageFraction.value, { numerator: observedSupply, denominator: supply });
  assert.equal(fact.totalSupply.status, "observed");
  assert.equal(fact.totalSupply.value, supply);
  assert.equal(fact.accounts.length, 20);
  assert.equal(item.facts.holderSnapshotReference.status, "observed");
  assert.equal(item.facts.holderSnapshotReference.value, fact.snapshotReference);
  assert.equal(item.risk.status, "unknown");
});

test("fewer than twenty rows or all observed supply still do not establish complete holder distribution", () => {
  const short = holderRow([{ address: key(91), amount: "7" }, { address: key(92), amount: "3" }], "10");
  assert.equal(short.value.coveredAccounts, 2);
  assert.equal(short.value.truncated, true);
  assert.equal(short.coverage, "truncated");
  assert.equal(short.value.coverageFraction.status, "observed");
  assert.deepEqual(short.value.coverageFraction.value, { numerator: 10n, denominator: 10n });
  const empty = holderRow([], "10");
  assert.equal(empty.value.truncated, true);
  assert.equal(empty.value.coverageFraction.status, "observed");
  assert.deepEqual(empty.value.coverageFraction.value, { numerator: 0n, denominator: 10n });
});

test("holder coverage cannot be estimated from a missing, zero, or inconsistent denominator", () => {
  const accounts = [{ address: key(91), amount: "7" }];
  const missing = holderRow(accounts);
  assert.equal(missing.value.totalSupply.status, "unknown");
  assert.equal(missing.value.coverageFraction.status, "unknown");
  assert.equal(missing.value.truncated, true);
  for (const supplied of ["0", "6"]) {
    const invalid = holderRow(accounts, supplied);
    assert.equal(invalid.value.totalSupply.status, "observed");
    assert.equal(invalid.value.totalSupply.value, BigInt(supplied));
    assert.equal(invalid.value.coverageFraction.status, "unavailable");
    assert.equal(invalid.value.coverageFraction.coverage, "unknown");
    assert.equal(invalid.value.truncated, true);
  }
});

test("holder input refuses duplicate token accounts, over-cap responses and noncanonical amounts", () => {
  assert.throws(() => holderRow([{ address: key(91), amount: "7" }, { address: key(91), amount: "8" }]), /duplicate/);
  assert.throws(() => holderRow(Array.from({ length: 21 }, (_, i) => ({ address: key(100 + i), amount: "1" }))), /cap/);
  for (const amount of ["-1", "1.5", "01", "1e3"]) {
    assert.throws(() => holderRow([{ address: key(91), amount }]), /base units/);
    assert.throws(() => holderRow([], amount), /base units/);
  }
});

test("holder age is based on observation time; freshness is unknown absent caller policy", () => {
  const snapshot = holderEvent([{ address: key(91), amount: "7" }], "10");
  const asOf = time(blockTime(snapshot.slot) + 10 + 60);
  const noClock = row([snapshot]);
  assert.deepEqual(noClock.interpretation.holderAge, {
    ageSeconds: null, freshness: "unknown", asOf: null, limitSeconds: null,
  });
  const noLimit = row([snapshot], asOf);
  assert.deepEqual(noLimit.interpretation.holderAge, {
    ageSeconds: 60, freshness: "unknown", asOf, limitSeconds: null,
  });
  const stale = row([snapshot], asOf, 59);
  assert.deepEqual(stale.interpretation.holderAge, {
    ageSeconds: 60, freshness: "stale", asOf, limitSeconds: 59,
  });
  assert.equal(row([snapshot], asOf, 60).interpretation.holderAge.freshness, "fresh");
  assert.equal(row([snapshot], time(blockTime(snapshot.slot)), 60).interpretation.holderAge.freshness, "unknown");
  const noSnapshot = row(pumpEvents, asOf, 60);
  assert.equal(noSnapshot.interpretation.holderAge.ageSeconds, null);
  assert.equal(noSnapshot.interpretation.holderAge.freshness, "unknown");
  assert.equal(noSnapshot.risk.status, "unknown");
  assert.equal(stale.risk.status, "unknown");
});
