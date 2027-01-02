// w19-16: an incoming event that contradicts a known curve, pool, launch or mint identity is kept as a quarantined record.
// Before, it made the projector throw. That discarded the whole run for all projects, on each retry.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DAMM_V2_POOL_OFFSETS } from "@bark/bags";
import type { EventEnvelope } from "@bark/stream";
import { createObservabilityMetrics } from "@bark/telemetry";
import {
  createProgramRegistry, decodePipelineEvent, emptyPipelineState, FilePipelineStore, normalizePipelineRecords,
  parseProgramRegistry, PipelineObserver, prepareReplay, projectEvents, readPipeline, runPipeline, validatePipelineState,
  type FixtureEvent, type FixturePayload, type PipelineRecord, type PipelineResult, type PipelineState, type PipelineStore,
  type ProjectCoverage,
} from "../src/index.js";
import {
  DAMM_PROGRAM, DBC_PROGRAM, fixture, key, METEORA_CURVE, METEORA_MINT, METEORA_POOL, meteoraCurve, meteoraPool, PUMP_CURVE,
  PUMP_POOL, PUMP_SWAP, pumpCurve,
} from "./fixtures/replay.synthetic.js";

const registry = createProgramRegistry();
const range = {sourceId: "fixtures", from: 100, to: 199};
const conflictReason = "projection-conflict";

class MemoryStore implements PipelineStore {
  state = emptyPipelineState();
  calls = 0;
  failOn: number | null = null;
  load(): PipelineState { return structuredClone(this.state); }
  save(state: PipelineState): void {
    validatePipelineState(state);
    if (++this.calls === this.failOn) throw new Error("simulated interrupted persistence");
    this.state = structuredClone(state);
  }
}
/** No log lines: this file runs the pipeline many hundred times. */
const quiet = () => new PipelineObserver({logger: {log() { /* discarded */ }}, metrics: createObservabilityMetrics()});
const run = (store: PipelineStore, events: readonly EventEnvelope[], sourceId = "fixtures", programs = registry): PipelineResult =>
  runPipeline({synthetic: true, read: () => events}, store, programs, {...range, sourceId, telemetry: quiet()});

type Overrides = Partial<Omit<FixtureEvent, "payload">>;
const of = (project: string, overrides: Overrides = {}): Overrides =>
  ({projectId: "project-" + project, mint: "mint-" + project, commitment: "finalized", ...overrides});
const launch = (signature: string, slot: number, creatorAddress: string, overrides: Overrides) =>
  fixture(signature, slot, {type: "launch", creatorAddress}, overrides);
const stage = (signature: string, slot: number, overrides: Overrides) =>
  fixture(signature, slot, {type: "stage", stage: "published"}, overrides);
const trade = (signature: string, slot: number, overrides: Overrides) =>
  fixture(signature, slot, {type: "trade", baseSize: 9_007_199_254_740_993n, quoteSize: 7n}, overrides);
const curve = (signature: string, slot: number, address: string, overrides: Overrides) =>
  fixture(signature, slot, {...pumpCurve(), address} as FixturePayload, overrides);
const migration = (signature: string, slot: number, pool: string, overrides: Overrides) =>
  fixture(signature, slot, {type: "migration", fromCurve: PUMP_CURVE}, {source: "pumpswap", programId: PUMP_SWAP, pool, ...overrides});

const quarantined = (rows: readonly PipelineRecord[]) => rows.flatMap(row =>
  row.status === "quarantined" ? [[row.event.signature, row.reason]] : []);
const isolatedSignatures = (rows: readonly PipelineRecord[]) => quarantined(rows).map(([signature, reason]) => {
  assert.equal(reason, conflictReason);
  return signature;
});
function coverageOf(result: PipelineResult, projectId: string): ProjectCoverage {
  const fact = result.coverage.get(projectId);
  assert.equal(fact?.state, "observed");
  return fact.value;
}
const decodedEvents = (rows: readonly PipelineRecord[]) =>
  normalizePipelineRecords(rows).flatMap(row => row.status === "decoded" ? [row.event] : []);

/** The rule of the item, written plainly: every step is one projection over everything admitted so far. */
function sequentialRule(saved: readonly PipelineRecord[], incoming: readonly PipelineRecord[]): PipelineRecord[] {
  const projects = (rows: readonly PipelineRecord[]): boolean => {
    try { projectEvents({synthetic: true, read: () => decodedEvents(rows)}); return true; }
    catch (error) { assert.match(String(error), /^Error: Conflicting /); return false; }
  };
  if (projects([...saved, ...incoming])) return [...incoming];
  assert.ok(projects(saved));
  const decoded = incoming.filter(row => row.status === "decoded");
  const refused = new Set<PipelineRecord>();
  let kept = [...saved];
  for (const projectId of [...new Set(decoded.map(row => row.event.projectId))].sort()) {
    const own = decoded.filter(row => row.event.projectId === projectId);
    if (projects([...kept, ...own])) { kept = [...kept, ...own]; continue; }
    for (const event of prepareReplay(own.map(row => row.event)).events) {
      const row = own.find(({event: {id, chain, commitment}}) =>
        id === event.id && chain === event.chain && commitment === event.commitment)!;
      if (projects([...kept, row])) kept = [...kept, row];
      else refused.add(row);
    }
  }
  return incoming.map(row => refused.has(row)
    ? {sourceId: row.sourceId, event: row.event, status: "quarantined", reason: conflictReason} : row);
}

/** Counts the projector calls of one action. Each projector call clones its event array exactly once. */
function countProjections(action: () => void, failAt?: {readonly call: number; readonly error: Error}): number {
  const original = globalThis.structuredClone;
  let calls = 0;
  globalThis.structuredClone = ((value: unknown, options?: StructuredSerializeOptions) => {
    if (Array.isArray(value) && (value[0] as Partial<FixtureEvent> | undefined)?.payload !== undefined &&
        ++calls === failAt?.call) throw failAt.error;
    return original(value, options);
  }) as typeof original;
  try { action(); } finally { globalThis.structuredClone = original; }
  return calls;
}

test("a conflict in one project is isolated while another project is saved and projected in that run", () => {
  const store = new MemoryStore();
  const events = [
    launch("a-launch", 100, "creator-a", of("a")), curve("a-curve", 101, key(50), of("a")), trade("a-trade", 102, of("a")),
    curve("a-other-curve", 103, key(51), of("a")), trade("a-later-trade", 104, of("a")),
    launch("b-launch", 100, "creator-b", of("b")), curve("b-curve", 105, key(52), of("b")), trade("b-trade", 106, of("b")),
  ];
  const result = run(store, events);
  assert.equal(result.records.length, events.length);
  assert.deepEqual(quarantined(result.records), [["a-other-curve", conflictReason]]);
  // The raw event stays readable in its record; nothing is dropped, merged or rewritten.
  assert.deepEqual(result.records.find(row => row.status === "quarantined"),
    {sourceId: "fixtures", event: events[3], status: "quarantined", reason: conflictReason});

  const a = result.projection.projects.get("project-a")!.finalized;
  assert.equal(a.launch.status, "observed");
  assert.equal(a.launch.value.creatorAddress, "creator-a");
  assert.equal(a.curveId.status, "observed");
  assert.equal(a.curveId.value, key(50));
  assert.equal(a.curveId.evidence.id, events[1]!.id);
  assert.equal(a.tradeHistory.status, "observed");
  assert.deepEqual(a.tradeHistory.value.map(row => row.value.signature), ["a-trade", "a-later-trade"]);
  assert.ok(a.tradeHistory.value.every(row => row.value.baseSize === 9_007_199_254_740_993n));
  const b = result.projection.projects.get("project-b")!.finalized;
  assert.equal(b.curveId.status, "observed");
  assert.equal(b.curveId.value, key(52));
  assert.deepEqual(result.discovery.finalized.map(row => row.id), ["project-a", "project-b"]);

  assert.deepEqual(coverageOf(result, "project-a").decoderFailures, {[conflictReason]: 1});
  assert.deepEqual(coverageOf(result, "project-b").decoderFailures, {});
  assert.deepEqual(store.state.records, result.records);
  // Project B reads the same as in a run that never saw project A.
  const alone = run(new MemoryStore(), events.filter(event => event.projectId === "project-b"));
  assert.deepEqual(result.projection.projects.get("project-b"), alone.projection.projects.get("project-b"));
});

test("an identical second run and a reversed third run change nothing", () => {
  const store = new MemoryStore();
  const events = [curve("first", 101, key(50), of("a")), curve("second", 102, key(51), of("a")), trade("other", 103, of("b"))];
  const first = run(store, events);
  assert.deepEqual(isolatedSignatures(first.records), ["second"]);
  const saved = structuredClone(store.state);
  for (const again of [events, [...events].reverse(), [...events, ...events]]) {
    assert.deepEqual(run(store, again), first);
    assert.deepEqual(store.state, saved);
  }
});

test("each identity check of the projector isolates the later event and keeps the earlier", () => {
  const meteora = of("a", {mint: METEORA_MINT, source: "meteora", programId: DBC_PROGRAM});
  const damm: Overrides = {...meteora, programId: DAMM_PROGRAM, pool: METEORA_POOL};
  const pool = meteoraPool() as Extract<FixturePayload, {type: "account"}>;
  const otherPair = Buffer.from(pool.dataHex, "hex").fill(31, DAMM_V2_POOL_OFFSETS.token_b_mint, DAMM_V2_POOL_OFFSETS.token_b_mint + 32);
  const cases: readonly (readonly [string, RegExp, FixtureEvent, FixtureEvent])[] = [
    ["curve address", /^Conflicting curve\/pool identity in /, curve("one", 101, key(50), of("a")), curve("two", 102, key(51), of("a"))],
    ["curve program", /^Conflicting curve\/pool identity in /, fixture("one", 101, meteoraCurve(), meteora),
      curve("two", 102, METEORA_CURVE, of("a", {mint: METEORA_MINT}))],
    ["curve named by a migration", /^Conflicting curve\/pool identity in /, curve("one", 101, key(50), of("a")), migration("two", 102, PUMP_POOL, of("a"))],
    ["pool address", /^Conflicting pool identity in /, migration("one", 101, PUMP_POOL, of("a")), migration("two", 102, key(53), of("a"))],
    ["pool program", /^Conflicting curve\/pool identity in /, migration("one", 101, PUMP_POOL, of("a")),
      migration("two", 102, PUMP_POOL, of("a", {source: "meteora", programId: DAMM_PROGRAM}))],
    ["pool mint pair", /^Conflicting decoded pool mint pair in /, fixture("one", 101, pool, damm),
      fixture("two", 102, {...pool, dataHex: otherPair.toString("hex")}, damm)],
    ["launch creator", /^Conflicting launch observation$/, launch("one", 101, "creator-a", of("a")), launch("two", 101, "creator-b", of("a"))],
    ["launch time", /^Conflicting launch observation$/, launch("one", 101, "creator-a", of("a")), launch("two", 102, "creator-a", of("a"))],
    ["mint of a project", /^Conflicting stable project identity: /, stage("one", 101, of("a")), stage("two", 102, of("a", {mint: "mint-moved"}))],
    ["chain of a project", /^Conflicting stable project identity: /, stage("one", 101, of("a")), stage("two", 102, of("a", {chain: "solana-devnet"}))],
  ];
  for (const [name, message, one, two] of cases) {
    // The projector itself still refuses the pair with its pinned message.
    assert.throws(() => projectEvents({synthetic: true, read: () => [one, two]}), {name: "Error", message}, name);
    const bystander = trade("bystander", 103, of("b"));
    const result = run(new MemoryStore(), [two, bystander, one]);
    assert.deepEqual(isolatedSignatures(result.records), ["two"], name);
    assert.deepEqual(result.projection.projects, projectEvents({synthetic: true, read: () => [one, bystander]}).projects, name);
  }
});

test("of two projects that claim one mint the later project ID is isolated, whatever came first", () => {
  // The event of project B has the lower slot and is delivered first. Neither decides the order.
  const events = [stage("b-claims", 100, of("b", {mint: "mint-shared"})), trade("b-trades", 101, of("b", {mint: "mint-shared"})),
    stage("a-claims", 110, of("a", {mint: "mint-shared"})), stage("c-own", 111, of("c"))];
  for (const input of [events, [...events].reverse()]) {
    const result = run(new MemoryStore(), input);
    assert.deepEqual(isolatedSignatures(result.records), ["b-claims", "b-trades"]);
    assert.deepEqual([...result.projection.projects.keys()].sort(), ["project-a", "project-c"]);
    // Project B has no facts left, yet it stays visible with its two failures.
    assert.deepEqual(coverageOf(result, "project-b").decoderFailures, {[conflictReason]: 2});
    assert.deepEqual(result.discovery.finalized.map(row => row.id), ["project-a", "project-c"]);
  }
  // Same mint text on another chain is another token, not a second claim.
  const apart = [stage("one", 100, of("a", {mint: "mint-shared"})), stage("two", 101, of("b", {mint: "mint-shared", chain: "solana-devnet"}))];
  assert.deepEqual(quarantined(run(new MemoryStore(), apart).records), []);
});

test("a saved record wins over an incoming event with an earlier slot and a lower project ID", () => {
  const store = new MemoryStore();
  const before = run(store, [curve("saved-curve", 150, key(50), of("m")), stage("saved-claim", 151, of("n"))]);
  const savedRecords = structuredClone(store.state.records);
  const result = run(store, [curve("earlier-curve", 101, key(51), of("m")), stage("lower-id", 102, of("a", {mint: "mint-n"})),
    trade("fine", 103, of("m"))]);
  assert.deepEqual(isolatedSignatures(result.records), ["earlier-curve", "lower-id"]);
  for (const row of savedRecords) assert.ok(result.records.some(other => other.event.id === row.event.id && other.status === "decoded"));
  const track = result.projection.projects.get("project-m")!.finalized;
  assert.deepEqual(track.curveId, before.projection.projects.get("project-m")!.finalized.curveId);
  assert.equal(track.tradeHistory.status, "observed");
  // The same holds for a saved record of another source.
  const other = run(store, [curve("other-source", 100, key(52), of("m"))], "another-source");
  assert.deepEqual(isolatedSignatures(other.records.filter(row => row.sourceId === "another-source")), ["other-source"]);
});

test("one event seen at both commitments with two mints keeps the confirmed copy in every delivery order", () => {
  const confirmed = stage("both", 100, of("a", {commitment: "confirmed"}));
  const finalized = stage("both", 100, of("a", {mint: "mint-moved"}));
  for (const input of [[confirmed, finalized], [finalized, confirmed]]) {
    const result = run(new MemoryStore(), input);
    assert.deepEqual(result.records.map(row => [row.event.commitment, row.status]), [["confirmed", "decoded"], ["finalized", "quarantined"]]);
  }
});

test("random batches from three sources match the sequential rule however they are shuffled", () => {
  let seed = 19_16;
  const random = (limit: number) => (seed = seed * 48_271 % 2_147_483_647) % limit;
  const pick = <T>(items: readonly T[]): T => items[random(items.length)]!;
  const shuffled = <T>(items: readonly T[]): T[] => {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = random(i + 1);
      [copy[i], copy[j]] = [copy[j]!, copy[i]!];
    }
    return copy;
  };
  const batch = (sourceId: string) => Array.from({length: 4 + random(11)}, (_, i) => {
    const project = pick(["a", "b", "c", "d", "e"]);
    const commitment = pick(["confirmed", "confirmed", "finalized"] as const);
    // Confirmed events share their signature across the sources, with facts that may differ.
    const signature = (commitment === "confirmed" ? "shared-" : sourceId + "-") + i;
    const overrides = of(project, {commitment, ...(random(7) === 0 ? {mint: "mint-" + pick(["a", "b", "c"])} : {})});
    const slot = 100 + random(8);
    switch (random(6)) {
      case 0: return launch(signature, slot, "creator-" + random(2), {...overrides, blockTime: 1_800_000_000});
      case 1: return curve(signature, slot, pick([PUMP_CURVE, key(50)]), overrides);
      case 2: return migration(signature, slot, pick([PUMP_POOL, key(53)]), overrides);
      case 3: return stage(signature, slot, {...overrides, source: "raydium"}); // Quarantined by its decoder check.
      case 4: return trade(signature, slot, {...overrides, programId: "unknown-synthetic-program"});
      default: return trade(signature, slot, overrides);
    }
  });
  const seen = {conflictingRuns: 0, severalConflicts: 0, severalProjects: 0, partlyAdmitted: 0, onSavedRecords: 0};
  for (let round = 0; round < 25; round++) {
    let state = emptyPipelineState();
    for (const sourceId of shuffled(["first", "second", "third"])) {
      const events = batch(sourceId);
      const saved = state.records;
      const results = [events, shuffled(events), shuffled(events)].map(input => {
        const store = new MemoryStore();
        store.state = structuredClone(state);
        run(store, input, sourceId);
        return store.state;
      });
      const incoming = events.map(event => decodePipelineEvent(sourceId, event, registry));
      const expected = sequentialRule(saved, incoming);
      for (const actual of results) {
        assert.deepEqual(actual.records, normalizePipelineRecords([...saved, ...expected]), `round ${round} ${sourceId}`);
        assert.deepEqual(actual, results[0]);
      }
      state = results[0]!;
      const refused = expected.filter(row => row.status === "quarantined" && row.reason === conflictReason);
      const projects = new Set(refused.map(row => row.event.projectId));
      if (refused.length > 0) seen.conflictingRuns++;
      if (refused.length > 2) seen.severalConflicts++;
      if (projects.size > 1) seen.severalProjects++;
      if (expected.some(row => row.status === "decoded" && projects.has(row.event.projectId))) seen.partlyAdmitted++;
      if (refused.length > 0 && saved.length > 0) seen.onSavedRecords++;
    }
  }
  assert.ok(Object.values(seen).every(count => count >= 10), JSON.stringify(seen));
});

test("an incoming copy that hides a saved event lets no conflicting neighbour through", () => {
  // Replay keeps one copy of a confirmed event: that of the source sorting first, here "early".
  const confirmed: Overrides = {commitment: "confirmed"};
  const check = (saved: readonly FixtureEvent[], incoming: readonly FixtureEvent[], expected: readonly string[]) => {
    const store = new MemoryStore();
    run(store, saved, "late");
    const before = store.state.records;
    const rule = sequentialRule(before, incoming.map(event => decodePipelineEvent("early", event, registry)));
    const result = run(store, incoming, "early");
    assert.deepEqual(isolatedSignatures(result.records), expected);
    assert.deepEqual(result.records, normalizePipelineRecords([...before, ...rule]));
  };
  // Between projects: B contradicts the saved copy of "shared", which the copy of project D hides.
  check([stage("anchor", 100, of("a", confirmed)), stage("shared", 105, of("c", {...confirmed, mint: "mint-shared"}))],
    [stage("a-moves", 101, of("a", {...confirmed, mint: "mint-moved"})), stage("b-claims", 102, of("b", {...confirmed, mint: "mint-shared"})),
      stage("shared", 105, of("d", confirmed))], ["a-moves", "b-claims"]);
  // Between the events of one project: the same, with a curve that a stage event hides.
  check([launch("anchor", 100, "creator-a", of("a", confirmed)), curve("shared", 110, key(50), of("a", confirmed))],
    [launch("a-launch", 101, "creator-b", of("a", confirmed)), curve("a-curve", 105, key(51), of("a", confirmed)),
      stage("shared", 110, of("a", confirmed))], ["a-launch", "a-curve"]);
});

test("a run without conflicts adds one projection, and k conflicting projects cost about k log P", () => {
  const size = 128;
  const name = (i: number) => String(i).padStart(3, "0");
  const saved = Array.from({length: size}, (_, i) => launch("launch-" + i, 100, "creator", of(name(i))));
  const trades = saved.map((_, i) => trade("trade-" + i, 101, of(name(i))));
  const outside = 3; // The source snapshot, then one read model before the save and one after it.
  const isolationProjections = (events: readonly FixtureEvent[], expected: number) => {
    const store = new MemoryStore();
    run(store, saved);
    const total = countProjections(() => {
      assert.equal(isolatedSignatures(run(store, events).records).length, expected);
    });
    return total - outside;
  };
  assert.equal(isolationProjections(saved, 0), 0);
  assert.equal(isolationProjections(trades, 0), 1);
  for (const conflicting of [1, 4]) {
    const wrong = Array.from({length: conflicting}, (_, j) => {
      const i = Math.floor((j + 0.4) * size / conflicting);
      return launch("wrong-" + i, 102, "someone-else", of(name(i)));
    });
    const projections = isolationProjections([...trades, ...wrong], conflicting);
    // All incoming, the saved records, then at most two per level and two inside each bad project.
    const bound = 2 + 2 * conflicting * Math.log2(size) + 2 * conflicting;
    assert.ok(projections > 2 && projections <= bound, `${conflicting}: ${projections} > ${bound}`);
    assert.ok(projections < size, `${conflicting}: ${projections}`);
  }
});

test("a quarantined conflict backs its checkpoint after a reopen", (t: TestContext) => {
  const directory = mkdtempSync(join(tmpdir(), "bark-isolation-"));
  t.after(() => rmSync(directory, {recursive: true, force: true}));
  const events = [curve("first", 101, key(50), of("a")), trade("other", 103, of("b")), curve("last-slot", 120, key(51), of("a"))];
  const result = run(new FilePipelineStore(directory), events);
  assert.deepEqual(isolatedSignatures(result.records), ["last-slot"]);
  assert.deepEqual(result.checkpoints.map(row => row.lastFinalizedSlot), [120]);
  const reopened = new FilePipelineStore(directory);
  const state = reopened.load();
  validatePipelineState(state);
  assert.deepEqual(readPipeline(reopened, registry), result);
  // The checkpoint has no other support: without the quarantined record the state is refused.
  assert.throws(() => validatePipelineState({...state, records: state.records.filter(row => row.event.signature !== "last-slot")}),
    /Checkpoint lacks durable finalized event/);
  assert.throws(() => validatePipelineState({...state, records: state.records.map(row =>
    row.status === "quarantined" ? {...row, reason: "projection-conflicts"} : row)}), /Invalid decoder quarantine/);
  // Later runs build on it.
  const later = run(reopened, [trade("later", 125, of("a"))]);
  assert.deepEqual(later.checkpoints.map(row => row.lastFinalizedSlot), [125]);
  assert.deepEqual(isolatedSignatures(later.records), ["last-slot"]);
});

test("a crash at either save resumes to the same isolated result", () => {
  const events = [curve("first", 101, key(50), of("a")), curve("second", 102, key(51), of("a")), trade("other", 103, of("b"))];
  const expected = run(new MemoryStore(), events);
  for (const failOn of [1, 2]) {
    const store = new MemoryStore();
    store.failOn = failOn;
    assert.throws(() => run(store, events), /interrupted persistence/);
    assert.deepEqual(quarantined(store.state.records), failOn === 1 ? [] : [["second", conflictReason]]);
    assert.deepEqual(store.state.checkpoints, []);
    store.failOn = null;
    assert.deepEqual(run(store, [...events].reverse()), expected);
  }
});

test("saved records that conflict among themselves still fail the run, and nothing is saved", () => {
  const record = (event: FixtureEvent): PipelineRecord => ({sourceId: "fixtures", event, status: "decoded"});
  const inconsistent: PipelineState = {version: 1, programs: [...registry.values()], checkpoints: [],
    windows: [{sourceId: "fixtures", from: 100, to: 199, scope: "synthetic-fixture-snapshot"}],
    records: [record(curve("one", 101, key(50), of("a"))), record(curve("two", 102, key(51), of("a")))]};
  validatePipelineState(inconsistent); // The schema check alone does not see it.
  for (const events of [[], [trade("fine", 103, of("b"))], [curve("three", 104, key(52), of("a")), trade("fine", 103, of("b"))]]) {
    const store = new MemoryStore();
    store.state = structuredClone(inconsistent);
    // No search among the incoming events: the read model fails, or all of them and then the saved ones.
    const projections = countProjections(() => {
      assert.throws(() => run(store, events), /^Error: Conflicting curve\/pool identity in two:/);
    });
    assert.equal(projections, events.length === 0 ? 1 : 3);
    assert.equal(store.calls, 0);
    assert.deepEqual(store.state, inconsistent);
  }
});

test("any projection failure other than an identity conflict aborts the run and quarantines nothing", () => {
  const events = [curve("first", 101, key(50), of("a")), curve("second", 102, key(51), of("a")),
    trade("b-trade", 103, of("b")), trade("c-trade", 104, of("c"))];
  const saved = [stage("saved", 100, of("a"))];
  const prepared = () => {
    const store = new MemoryStore();
    run(store, saved);
    store.calls = 0;
    return store;
  };
  const total = countProjections(() => { run(prepared(), events); }) - countProjections(() => { prepared(); });
  // Call 1 is the source snapshot. The last call reads the saved state back.
  assert.ok(total >= 8, String(total));
  for (let call = 2; call < total; call++) {
    const store = prepared();
    const before = structuredClone(store.state);
    // This text mentions a conflict too, but not in the way the projector does.
    const error = new RangeError("Out of memory while reading Conflicting data");
    assert.throws(() => countProjections(() => { run(store, events); }, {call, error}), thrown => thrown === error, `call ${call}`);
    assert.equal(store.calls, 0, `call ${call}`);
    assert.deepEqual(store.state, before);
  }
});

test("contradictory finalized copies, bad envelopes and another registry still abort beside a conflict", () => {
  const conflict = [curve("first", 101, key(50), of("a")), curve("second", 102, key(51), of("a"))];
  const known = trade("known", 100, of("b"));
  const contradictory = {...known, slot: 101} as FixtureEvent;
  const without = parseProgramRegistry([...registry.values()].map(row => ({...row, enabled: row.programId !== PUMP_SWAP})));
  const attempts: readonly (readonly [RegExp, (store: PipelineStore) => unknown])[] = [
    [/Conflicting finalized event observation/, store => run(store, [...conflict, contradictory])],
    [/Conflicting finalized event observation/, store => run(store, [...conflict, contradictory], "another-source")],
    [/Expected synthetic event/, store => run(store, [...conflict, {...known, signature: ""}])],
    [/registry differs/, store => run(store, conflict, "fixtures", without)],
  ];
  for (const [message, attempt] of attempts) {
    const store = new MemoryStore();
    run(store, [known]);
    const before = structuredClone(store.state);
    store.calls = 0;
    assert.throws(() => attempt(store), message);
    assert.equal(store.calls, 0);
    assert.deepEqual(store.state, before);
  }
});

test("only decoded events are isolated: other outcomes keep their own status and reason", () => {
  const disabled = parseProgramRegistry([...registry.values()].map(row => ({...row, enabled: row.programId !== PUMP_SWAP})));
  const events: EventEnvelope[] = [
    curve("curve", 101, PUMP_CURVE, of("a")), curve("other-curve", 102, key(51), of("a")),
    // Each of these would conflict as well if projected.
    migration("disabled", 103, PUMP_POOL, of("a", {mint: "mint-moved"})),
    trade("unknown", 104, of("a", {mint: "mint-moved", programId: "unknown-synthetic-program"})),
    {...curve("undecodable", 105, key(52), of("a")), payload: {type: "account", accountKind: "curve", address: key(52), dataHex: "00"}},
  ];
  const result = run(new MemoryStore(), events, "fixtures", disabled);
  assert.deepEqual(result.records.map(row => [row.event.signature, row.status]), [["curve", "decoded"], ["other-curve", "quarantined"],
    ["disabled", "disabled-program"], ["unknown", "unknown-program"], ["undecodable", "quarantined"]]);
  assert.deepEqual(quarantined(result.records), [["other-curve", conflictReason], ["undecodable", "account-decode-failed"]]);
  assert.deepEqual(coverageOf(result, "project-a").decoderFailures, {[conflictReason]: 1, "account-decode-failed": 1});
});

test("stage metrics count an isolated event as quarantined", () => {
  const metrics = createObservabilityMetrics();
  const observer = new PipelineObserver({logger: {log() { /* discarded */ }}, metrics});
  const events = [curve("first", 101, key(50), of("a")), curve("second", 102, key(51), of("a")), trade("other", 103, of("b"))];
  const telemetry = {...range, telemetry: observer};
  runPipeline({synthetic: true, read: () => events}, new MemoryStore(), registry, telemetry);
  const exposition = metrics.exposition();
  for (const [name, venue, count] of [["decoded", "pumpfun", 2], ["quarantined", "pumpfun", 1], ["persisted", "all", 3], ["projected", "all", 2]]) {
    assert.ok(exposition.includes(`bark_pipeline_events_total{stage="${name}",venue="${venue}"} ${count}\n`), String(name));
  }
  assert.equal(observer.status().state, "degraded");
});
