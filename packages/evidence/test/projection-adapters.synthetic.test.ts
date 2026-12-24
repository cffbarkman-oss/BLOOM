import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  developerHistory, evidence, EXCLUSION_CLASSES, historyMaximum, holderDistribution,
  isComplete, observationContext, observationTime, projectionEvidence,
  type Context, type Evidence, type ExclusionClass, type HistoryProjection,
  type HistoryTrack, type HolderDistributionSnapshot, type HistoryScope,
  type IntelCommitment, type ProjectionObservation, type RecordedLifecycle,
} from "../src/index.js";

const params = (seed: number) => ({seed, numRuns: 200});
const seconds = fc.nat({max: 1_000_000});
const offset = fc.nat({max: 30});
const amount = fc.bigInt({min: 0n, max: (1n << 80n) - 1n});
const state = fc.constantFrom("unknown" as const, "unavailable" as const, "observed" as const);
const commitment = fc.constantFrom("confirmed" as const, "finalized" as const);
const chain = fc.constantFrom("synthetic-localnet", "synthetic-devnet");
const creator = "synthetic-creator";
const otherCreator = "synthetic-other-creator";
const iso = (at: number) => new Date(at * 1_000).toISOString();
const source = "synthetic-projection-source";
const defaultCommitment = "finalized" as const;

function valueOf<T>(entry: Evidence<T>): T {
  assert.equal(entry.state, "observed");
  return entry.value;
}
function observation<T>(value: T, at = 10, selectedCommitment: IntelCommitment = defaultCommitment): ProjectionObservation<T> {
  return {status: "observed", source, observedAt: iso(at), commitment: selectedCommitment, value};
}
function missing<T>(status: "unknown" | "unavailable", selectedCommitment: IntelCommitment = defaultCommitment): ProjectionObservation<T> {
  return {status, source: null, observedAt: null, commitment: selectedCommitment};
}
function track(mint: string, launchCreator: string, launchChain: string, at: number, selectedCommitment: IntelCommitment,
  graduated: boolean, activity: "unknown" | "unavailable" | "observed"): HistoryTrack {
  return {
    tokenId: observation({chain: launchChain, address: mint}, at + 1, selectedCommitment),
    launch: observation({creatorAddress: launchCreator, createdAt: at}, at + 2, selectedCommitment),
    stage: observation(graduated ? "graduated" : "curve-trading", at + 3, selectedCommitment),
    lastObservedActivity: activity === "observed" ? observation(iso(at + 4), at + 5, selectedCommitment)
      : missing(activity, selectedCommitment),
  };
}
const rowArb = fc.record({
  chain, createdAt: offset, currentCreator: fc.boolean(), graduated: fc.boolean(), activity: state,
  lifecycleState: fc.constantFrom("abandoned" as const, "failed" as const, "draft" as const),
  lifecycleBound: fc.boolean(),
});

test("observation time preserves exact epoch seconds and rejects invalid projection timestamps", () => {
  fc.assert(fc.property(
    fc.nat({max: 2_000_000_000_000}),
    fc.integer({min: -1_000_000_000, max: -1}),
    (ms, beforeEpoch) => {
      assert.equal(observationTime(new Date(ms).toISOString()), ms / 1_000);
      assert.equal(observationTime(new Date(beforeEpoch).toISOString()), null);
    }), params(511120));
  assert.equal(observationTime(null), null);
  for (const noncanonical of [
    "2024-02-30T09:00:00.000Z", // An invalid civil timestamp must not normalize into March.
    "2024-01-01", "2024-01-01T10:00:00", "2024-01-01T24:00:00.000Z",
    "not-a-time", "2024-01-01T00:00:00.000Z\n",
  ]) assert.equal(observationTime(noncanonical), null);
});

test("projection observation selection preserves source provenance, explicit missing states and nullable selection", () => {
  fc.assert(fc.property(seconds, amount, state, fc.boolean(), offset, (at, units, status, omit, n) => {
    const counts = {examined: n, total: n + 1};
    const input = status === "observed"
      ? observation({synthetic: true, units}, at) : missing<{synthetic: true; units: bigint}>(status);
    assert.deepEqual(observationContext(input, counts), {
      source: status === "observed" ? source : null,
      observedAt: status === "observed" ? at : null, coverage: counts, confidence: null,
    });
    let selected = 0;
    const entry = projectionEvidence("projection.launch", input, value => {
      selected++;
      return omit ? null : value.units;
    }, counts);
    assert.equal(selected, status === "observed" ? 1 : 0);
    assert.equal(entry.state, status !== "observed" ? status : omit ? "unknown" : "observed");
    assert.equal(entry.value, status === "observed" && !omit ? units : null);
    assert.equal(entry.observedAt, status === "observed" ? at : null);
    assert.equal(entry.source, status === "observed" ? source : null);
    assert.deepEqual(entry.coverage, counts);
    assert.deepEqual(observationContext(input).coverage, {examined: null, total: null});
  }), params(511121));
});

test("history maximum validates the complete supported private synthetic window", () => {
  fc.assert(fc.property(fc.integer({min: 1, max: 200}), fc.oneof(
    fc.integer({min: -10_000, max: 0}), fc.integer({min: 201, max: 10_000}), offset.map(n => n + 0.5),
  ), (valid, invalid) => {
    assert.equal(historyMaximum(valid), valid);
    assert.throws(() => historyMaximum(invalid), RangeError);
  }), params(511122));
  assert.equal(historyMaximum(), 3);
  for (const n of [NaN, Infinity, -Infinity]) assert.throws(() => historyMaximum(n), RangeError);
});

test("projection developer history selects latest distinct prior launches within the specified chain and commitment", () => {
  fc.assert(fc.property(fc.array(rowArb, {maxLength: 16}), commitment, chain, offset,
    fc.integer({min: 1, max: 10}), (rows, selectedCommitment, selectedChain, before, maximum) => {
      const opposite = selectedCommitment === "confirmed" ? "finalized" : "confirmed";
      const projects: Map<string, HistoryProjection["projects"] extends ReadonlyMap<string, infer P> ? P : never> = new Map();
      const lifecycle: Map<string, RecordedLifecycle> = new Map();
      const available = rows.map((row, i) => ({...row, id: "synthetic-project-" + i, mint: "synthetic-mint-" + i}));
      for (const row of available) {
        const selected = track(row.mint, row.currentCreator ? creator : otherCreator, row.chain, row.createdAt,
          selectedCommitment, row.graduated, row.activity);
        const unselected = track(row.mint + "-other", creator, selectedChain, 0, opposite, true, "observed");
        projects.set(row.id, {id: row.id, [selectedCommitment]: selected, [opposite]: unselected} as {
          id: string; confirmed: HistoryTrack; finalized: HistoryTrack;
        });
        const ctx: Context = {source: "synthetic-lifecycle", observedAt: row.createdAt + 7,
          coverage: {examined: 1, total: 1}, confidence: null};
        lifecycle.set(row.id, {projectId: row.id, chain: row.chain, commitment: row.lifecycleBound ? selectedCommitment : opposite,
          state: evidence("fact", "synthetic-lifecycle", {state: "observed", value: row.lifecycleState}, ctx)});
      }
      const projection: HistoryProjection = {synthetic: true, projects};
      const scope: HistoryScope = {chain: selectedChain, commitment: selectedCommitment, before,
        maximum, currentMint: "synthetic-mint-0"};
      const result = developerHistory(projection, creator, scope, lifecycle);
      const expected = available.filter(row => row.currentCreator && row.chain === selectedChain
        && row.mint !== scope.currentMint && row.createdAt < before)
        .sort((a, b) => b.createdAt - a.createdAt || (a.mint < b.mint ? -1 : 1)).slice(0, maximum);
      assert.equal(result.state, expected.length ? "observed" : "unknown");
      assert.equal(result.source, "synthetic-projection");
      assert.equal(result.observedAt, null, "no artificial aggregate timestamp");
      assert.deepEqual(result.coverage, {examined: expected.length, total: null});
      if (expected.length) {
        const values = valueOf(result);
        assert.deepEqual(values.map(row => row.projectId), expected.map(row => row.id));
        for (const [index, row] of expected.entries()) {
          const actual = values[index]!;
          assert.equal(valueOf(actual.launch).createdAt, row.createdAt);
          assert.equal(actual.launch.observedAt, row.createdAt + 2);
          assert.equal(actual.graduated.state, row.graduated ? "observed" : "unknown");
          assert.equal(actual.graduated.value, row.graduated ? true : null);
          assert.equal(actual.graduated.observedAt, row.createdAt + 3);
          assert.equal(actual.abandoned.state, row.lifecycleBound ? "observed" : "unknown");
          assert.equal(actual.abandoned.value, row.lifecycleBound ? row.lifecycleState === "abandoned" : null);
          assert.equal(actual.abandoned.observedAt, row.lifecycleBound ? row.createdAt + 7 : null);
          assert.equal(actual.lastObservedActivity.state, row.activity);
          assert.equal(actual.lastObservedActivity.value, row.activity === "observed" ? row.createdAt + 4 : null);
        }
      }
      assert.deepEqual(developerHistory({synthetic: true, projects: new Map([...projects].reverse())}, creator, scope, lifecycle), result);
    }), params(511123));
});

test("projection history refuses duplicate launch identities and invalid creation times; unmatched records remain unknown", () => {
  fc.assert(fc.property(offset, commitment, chain, (at, selectedCommitment, selectedChain) => {
    const t = track("synthetic-mint", creator, selectedChain, at, selectedCommitment, false, "unknown");
    const project = {id: "synthetic-project-one", confirmed: t, finalized: t};
    const scope: HistoryScope = {chain: selectedChain, commitment: selectedCommitment, before: at + 1};
    const projection: HistoryProjection = {synthetic: true, projects: new Map([[project.id, project]])};
    const duplicate = {...project, id: "synthetic-project-two"};
    assert.equal(developerHistory({synthetic: true, projects: new Map([[project.id, project], [duplicate.id, duplicate]])},
      creator, scope).state, "unavailable");
    const invalid = {...t, launch: observation({creatorAddress: creator, createdAt: -at - 1}, at, selectedCommitment)};
    assert.equal(developerHistory({synthetic: true, projects: new Map([[project.id, {...project, [selectedCommitment]: invalid}]])},
      creator, scope).state, "unavailable");
    assert.equal(developerHistory(projection, otherCreator, scope).state, "unknown");
    assert.equal(developerHistory(projection, creator, {...scope, before: at}).state, "unknown");
    assert.throws(() => developerHistory(projection, creator, {...scope, before: -at - 1}), /scope/);
  }), params(511124));
  const empty = {synthetic: false, projects: new Map()} as unknown as HistoryProjection;
  assert.throws(() => developerHistory(empty, creator, {chain: "synthetic-localnet", commitment: "finalized", before: 0}), /scope/);
});

test("developer history preserves missing lifecycle and suppresses unqualified forecasts", () => {
  const selectedChain = "synthetic-localnet";
  const t = track("synthetic-mint", creator, selectedChain, 1, defaultCommitment, true, "observed");
  const project = {id: "synthetic-project", confirmed: t, finalized: t};
  const projection: HistoryProjection = {synthetic: true, projects: new Map([[project.id, project]])};
  const scope = {chain: selectedChain, commitment: defaultCommitment, before: 2};
  const ctx: Context = {source: "synthetic-lifecycle", observedAt: 10, coverage: {examined: 1, total: 1}, confidence: null};
  for (const status of ["unknown", "unavailable"] as const) {
    const missingState = evidence<"abandoned">("fact", "synthetic-lifecycle", {state: status}, ctx);
    const record = {projectId: project.id, chain: selectedChain, commitment: defaultCommitment, state: missingState};
    const row = valueOf(developerHistory(projection, creator, scope, new Map([[project.id, record]])))[0]!;
    assert.equal(row.abandoned.state, status);
    assert.equal(row.abandoned.value, null);
  }
  const prediction: RecordedLifecycle["state"] = {...ctx, kind: "prediction", state: "observed", value: "abandoned",
    modelCard: null, method: "synthetic-prediction", horizonSeconds: 100, calibrationReference: "unestablished"};
  const record = {projectId: project.id, chain: selectedChain, commitment: defaultCommitment, state: prediction};
  const denied = valueOf(developerHistory(projection, creator, scope, new Map([[project.id, record]])))[0]!.abandoned;
  assert.equal(denied.state, "unavailable");
  assert.equal(denied.value, null);
});

const accountArb = fc.record({
  units: amount, ownerResolved: fc.boolean(),
  classification: fc.option(fc.constantFrom(...EXCLUSION_CLASSES), {nil: null}),
});
function distributionInput(units: readonly bigint[], total: ProjectionObservation<bigint>, truncated = false):
  HolderDistributionSnapshot {
  return {snapshotReference: "synthetic-snapshot", truncated, coveredAccounts: units.length,
    accounts: units.map((n, i) => ({address: "synthetic-account-" + i, amount: n})),
    observedSupply: units.reduce((sum, n) => sum + n, 0n), totalSupply: total};
}

test("holder distribution conserves exact reported supply and independent exclusion observations", () => {
  fc.assert(fc.property(fc.array(accountArb, {maxLength: 12}), amount, state, fc.boolean(), fc.boolean(),
    (rows, extra, denominatorStatus, truncated, knownCount) => {
      const sum = rows.reduce((total, row) => total + row.units, 0n);
      const supply = sum + extra;
      const totalSupply = denominatorStatus === "observed" ? observation(supply, 9) : missing<bigint>(denominatorStatus);
      const snapshot = distributionInput(rows.map(row => row.units), totalSupply, truncated);
      const accounts = snapshot.accounts.map((row, index) => rows[index]!.ownerResolved ? {...row, owner: "synthetic-owner-" + index} : row);
      const context: Context = {source: "synthetic-classifier", observedAt: 8,
        coverage: {examined: 1, total: 1}, confidence: null};
      const exclusions = new Map<string, Evidence<ExclusionClass>>();
      for (const [i, row] of rows.entries()) {
        if (row.classification !== null) exclusions.set(accounts[i]!.address,
          evidence("fact", "projection.holderExclusion", {state: "observed", value: row.classification}, context));
      }
      const entry = holderDistribution(observation({...snapshot, accounts}), {
        exclusions, totalAccounts: knownCount ? rows.length : null,
      }, 12);
      const result = valueOf(entry);
      assert.equal(result.population, "token-accounts");
      assert.equal(result.truncated, truncated);
      assert.equal(entry.observedAt, 10);
      assert.equal(entry.source, source);
      assert.deepEqual(entry.coverage, {examined: rows.length, total: knownCount && !truncated ? rows.length : null});
      assert.equal(isComplete(entry.coverage), knownCount && !truncated && rows.length > 0);
      assert.equal(entry.freshness.ageSeconds, 2);
      assert.equal(result.observedSupply, sum);
      assert.equal(result.totalSupply.state, denominatorStatus);
      assert.equal(result.totalSupply.observedAt, denominatorStatus === "observed" ? 9 : null);
      const share = (n: bigint) => denominatorStatus === "observed" && supply > 0n ? {numerator: n, denominator: supply} : null;
      assert.deepEqual(result.observedShare, share(sum));
      const expectedGroups = EXCLUSION_CLASSES.map(classification => {
        const group = rows.filter(row => row.classification === classification);
        const total = group.reduce((s, row) => s + row.units, 0n);
        return {classification, examined: group.length, amount: total, share: share(total)};
      });
      assert.deepEqual(result.exclusions, expectedGroups);
      const remaining = rows.filter(row => row.classification === null).reduce((s, row) => s + row.units, 0n);
      assert.equal(result.remainingObservedAmount, remaining);
      assert.equal(result.remainingObservedAmount + result.exclusions.reduce((s, row) => s + row.amount, 0n), sum);
      assert.deepEqual(result.remainingObservedShare, share(remaining));
      const sorted = [...accounts].sort((a, b) => a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : a.address < b.address ? -1 : 1);
      assert.deepEqual(result.accounts.map(row => row.address), sorted.map(row => row.address));
      for (const account of result.accounts) {
        const i = accounts.findIndex(row => row.address === account.address);
        assert.equal(account.amount, accounts[i]!.amount);
        assert.equal(account.owner, accounts[i]!.owner ?? null);
        assert.deepEqual(account.share, share(account.amount));
        assert.equal(account.exclusion.value, rows[i]!.classification);
        assert.equal(account.exclusion.observedAt, rows[i]!.classification === null ? null : 8);
      }
      assert.deepEqual(holderDistribution(observation({...snapshot, accounts: [...accounts].reverse()}),
        {exclusions, totalAccounts: knownCount ? rows.length : null}, 12), entry);
    }), params(511125));
});

test("holder distribution rejects contradictions in the full observed set before interpreting classifications (AUD-131)", () => {
  fc.assert(fc.property(amount, amount, (a, b) => {
    const units = [a + 1n, b + 1n];
    const total = units[0]! + units[1]!;
    const snapshot = distributionInput(units, observation(total));
    const ctx: Context = {source, observedAt: 10, confidence: null, coverage: {examined: 2, total: 2}};
    const exclusions = new Map(snapshot.accounts.map(row => [row.address,
      evidence<ExclusionClass>("fact", "projection.holderExclusion", {state: "observed", value: "curve"}, ctx)]));
    assert.equal(valueOf(holderDistribution(observation(snapshot), {exclusions})).remainingObservedAmount, 0n);
    assert.throws(() => holderDistribution(observation({...snapshot, totalSupply: observation(total - 1n)}), {exclusions}), /totals/);
    assert.throws(() => holderDistribution(observation({...snapshot, observedSupply: total + 1n}), {exclusions}), /totals/);
    assert.throws(() => holderDistribution(observation({...snapshot, totalSupply: observation(-1n)})), /denominator/);
    assert.throws(() => holderDistribution(observation({...snapshot, coveredAccounts: 1})), /coverage/);
    assert.throws(() => holderDistribution(observation(snapshot), {totalAccounts: 1}), /coverage|total/);
    assert.throws(() => holderDistribution(observation({...snapshot, totalSupply: observation(total, 10, "confirmed")})), /commitment/);
    assert.throws(() => holderDistribution(observation({...snapshot, accounts: [snapshot.accounts[0]!, snapshot.accounts[0]!]})), /account/);
    const row = snapshot.accounts[0]!;
    for (const invalid of [{...row, address: " "}, {...row, owner: " "}, {...row, amount: -1n}]) {
      assert.throws(() => holderDistribution(observation({...snapshot, accounts: [invalid, snapshot.accounts[1]!]})), /account/);
    }
  }), params(511126));
});

test("holder distribution preserves incomplete coverage, zero denominator and absent snapshot states", () => {
  fc.assert(fc.property(offset, amount, (unseen, units) => {
    const snapshot = distributionInput([units], observation(units), false);
    const result = holderDistribution(observation(snapshot), {totalAccounts: 2 + unseen});
    assert.equal(valueOf(result).truncated, true);
    assert.deepEqual(result.coverage, {examined: 1, total: 2 + unseen});
    assert.equal(isComplete(result.coverage), false);
    for (const status of ["unknown", "unavailable"] as const) {
      const entry = holderDistribution(missing<HolderDistributionSnapshot>(status));
      assert.equal(entry.state, status);
      assert.equal(entry.value, null);
      assert.deepEqual(entry.coverage, {examined: null, total: null});
      assert.equal(entry.freshness.ageSeconds, null);
    }
  }), params(511127));
  const zero = valueOf(holderDistribution(observation(distributionInput([], observation(0n)))));
  assert.equal(valueOf(zero.totalSupply), 0n);
  assert.equal(zero.observedShare, null);
  assert.equal(zero.remainingObservedShare, null);
});

test("holder classifications retain only recognized observations and never reinterpret a forecast as a classification", () => {
  const snapshot = distributionInput([1n], observation(1n));
  const address = snapshot.accounts[0]!.address;
  const ctx: Context = {source, observedAt: 10, confidence: null, coverage: {examined: 1, total: 1}};
  for (const status of ["unknown", "unavailable"] as const) {
    const excluded = evidence<ExclusionClass>("fact", "projection.holderExclusion", {state: status}, ctx);
    const row = valueOf(holderDistribution(observation(snapshot), {exclusions: new Map([[address, excluded]])})).accounts[0]!;
    assert.equal(row.exclusion.state, status);
    assert.equal(row.exclusion.value, null);
  }
  const prediction: Evidence<ExclusionClass> = {...ctx, kind: "prediction", method: "synthetic-prediction", modelCard: null,
    state: "observed", value: "pool", horizonSeconds: 100, calibrationReference: "unestablished"};
  const result = valueOf(holderDistribution(observation(snapshot), {exclusions: new Map([[address, prediction]])}));
  assert.equal(result.accounts[0]!.exclusion.state, "unavailable");
  assert.equal(result.remainingObservedAmount, 1n);
  const invalid = evidence("fact", "projection.holderExclusion", {state: "observed", value: "unrecognized" as ExclusionClass}, ctx);
  assert.throws(() => holderDistribution(observation(snapshot), {exclusions: new Map([[address, invalid]])}), /exclusion class/);
});
