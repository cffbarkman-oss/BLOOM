import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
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

test("holder facts keep zero rows, shared owners and bigint amounts exact across bounded snapshots", () => {
  const max = (1n << 64n) - 1n;
  const perAccountMax = max / 21n; // Keep the generated supply within u64 even with twenty rows and slack.
  fc.assert(fc.property(
    fc.array(fc.bigInt({ min: 0n, max: perAccountMax }), { maxLength: 20 }),
    fc.bigInt({ min: 0n, max: perAccountMax }),
    (amounts, unobservedSupply) => {
      const accounts = amounts.map((amount, i) => ({
        address: key(70 + i), amount: amount.toString(),
        ...(i % 3 === 0 ? {} : { owner: key(100) }),
      }));
      const sum = amounts.reduce((total, amount) => total + amount, 0n);
      const supply = sum + unobservedSupply;
      const fact = holderRow(accounts, supply.toString()).value;
      assert.equal(fact.coveredAccounts, amounts.length);
      assert.equal(fact.truncated, true);
      assert.deepEqual(fact.accounts, accounts.map((account, i) => ({ ...account, amount: amounts[i] })));
      assert.equal(fact.observedSupply, sum);
      assert.equal(fact.totalSupply.status, "observed");
      assert.equal(fact.totalSupply.value, supply);
      if (supply === 0n) {
        assert.equal(fact.coverageFraction.status, "unavailable");
        assert.equal(fact.coverageFraction.coverage, "unknown");
      } else {
        assert.equal(fact.coverageFraction.status, "observed");
        assert.equal(fact.coverageFraction.coverage, "truncated");
        assert.deepEqual(fact.coverageFraction.value, { numerator: sum, denominator: supply });
      }
      if (sum > 0n) {
        const inconsistent = holderRow(accounts, (sum - 1n).toString()).value;
        assert.equal(inconsistent.coverageFraction.status, "unavailable");
        assert.equal(inconsistent.coverageFraction.coverage, "unknown");
      }
    },
  ), { seed: 20261204, numRuns: 60, examples: [[[], 0n], [[0n, max / 2n, max / 2n], 1n]] });
});

test("holder amounts reject Number coercion and malformed strings; account rows require nonblank identities", () => {
  // Runtime inputs may not satisfy FixturePayload's compile-time field types.
  for (const malformed of [0, 1n, -1, Infinity, null, "", " ", "+1", "0x10", " 1", "1\n", "1 ", "1_000"]) {
    const amount = malformed as string;
    assert.throws(() => holderRow([{ address: key(91), amount }]), /base units/);
    assert.throws(() => holderRow([], amount), /base units/);
  }
  for (const malformed of ["", " ", null, 42]) {
    const identity = malformed as string;
    assert.throws(() => holderRow([{ address: identity, amount: "1" }]), /token account/);
    assert.throws(() => holderRow([{ address: key(91), owner: identity, amount: "1" }]), /token account/);
  }
  const sparse = new Array<Extract<FixturePayload, {type: "holders"}>["accounts"][number]>(2);
  sparse[0] = { address: key(91), amount: "1" };
  assert.throws(() => replay([holderEvent(sparse)]), Error);
});

test("holder freshness retains sub-second precision and treats future observations as unknown", () => {
  const snapshot = holderEvent([{ address: key(91), amount: "0" }], "1");
  const observedAtMs = Date.parse(snapshot.observedAt);
  for (const [offsetMs, limitSeconds, ageSeconds, freshness] of [
    [-1, 0, null, "unknown"], [0, 0, 0, "fresh"], [1, 0, 0.001, "stale"],
    [499, 0.5, 0.499, "fresh"], [500, 0.5, 0.5, "fresh"], [501, 0.5, 0.501, "stale"],
  ] as const) {
    const asOf = new Date(observedAtMs + offsetMs).toISOString();
    assert.deepEqual(row([snapshot], asOf, limitSeconds).interpretation.holderAge, {
      ageSeconds, freshness, asOf, limitSeconds,
    });
  }
});

test("holder age policy is validated even for an empty discovery snapshot", () => {
  for (const projection of [replay([holderEvent([])]), replay([])]) {
    for (const asOf of ["", "2026-12-04", "2026-12-04T00:00:00Z", "2026-02-30T00:00:00.000Z"]) {
      assert.throws(() => discover(projection, { commitment: "confirmed", asOf }), /reference time/);
    }
    for (const holderFreshnessLimitSeconds of [-1, NaN, Infinity, -Infinity]) {
      assert.throws(() => discover(projection, { commitment: "confirmed", holderFreshnessLimitSeconds }), /freshness limit/);
    }
  }
  assert.deepEqual(discover(replay([]), { commitment: "confirmed", asOf: time(0), holderFreshnessLimitSeconds: 0 }), {
    items: [], synthetic: true,
  });
});

test("stable discovery pages respect clamped limits and round-trip valid Unicode project IDs", () => {
  const projectIds = Array.from({ length: 205 }, (_, i) => i === 0 ? "é-project" : i === 1 ? "🌱-project" : `project-${i.toString().padStart(3, "0")}`);
  const events = projectIds.map((projectId, i) => fixture(`project-published-${i}`, 300,
    { type: "stage", stage: "published" }, { projectId, mint: key(i + 1) }));
  const projection = replay(events);
  const expected = [...projectIds].sort();
  const query = { commitment: "confirmed", groups: ["new"], sort: "stageObservedAt" } as const;
  const limits = [[undefined, 50], [NaN, 50], [Infinity, 50], [-1, 1], [0, 1], [3.7, 3], [200, 200], [1000, 200]] as const;
  for (const [limit, clamped] of limits) {
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let start = 0; start < expected.length; start += clamped) {
      const page = discover(projection, { ...query, limit, cursor });
      const ids = page.items.map(item => item.id);
      assert.deepEqual(ids, expected.slice(start, start + clamped));
      seen.push(...ids);
      cursor = page.nextCursor;
      assert.equal(cursor !== undefined, start + clamped < expected.length);
    }
    assert.deepEqual(seen, expected);
  }
});

test("fixture replay refuses malformed Unicode project IDs that cannot round-trip pagination cursors", () => {
  for (const projectId of ["\ud800", "project-\udc00"]) {
    const event = fixture("malformed-project-id", 300, { type: "stage", stage: "published" }, { projectId });
    assert.throws(() => replay([event]), /identity|project/i);
  }
});

test("discovery refuses unknown commitment and sort even with no projects", () => {
  for (const projection of [replay([]), replay(pumpEvents)]) {
    const commitment = "processed" as "confirmed";
    const sort = "price" as DiscoverySortKey;
    assert.throws(() => discover(projection, { commitment }), /commitment/);
    assert.throws(() => discover(projection, { commitment: "confirmed", sort }), /sort/);
  }
});
