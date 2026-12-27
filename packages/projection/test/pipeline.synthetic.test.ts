import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { EventEnvelope } from "@bark/stream";
import {
  createProgramRegistry, discover, emptyPipelineState, parseProgramRegistry, readPipeline, reportPipelineCoverage, runPipeline,
  validatePipelineState, type Commitment, type CoverageSlotRange, type DiscoveryRow, type EventSource, type FixtureEvent,
  type PipelineRecord, type PipelineState, type PipelineStore, type PipelineResult, type PipelineWindow, type Projection,
} from "../src/index.js";
import { fixture, PUMP, PUMP_SWAP, DBC_PROGRAM, DAMM_PROGRAM, pumpCurve } from "./fixtures/replay.synthetic.js";

// Offline generated fixture using the same existing decoders as the projection inputs.
const file = fileURLToPath(new URL("../../test/fixtures/pipeline-replay.synthetic.json", import.meta.url));
const data = JSON.parse(readFileSync(file, "utf8")) as { synthetic: true; events: FixtureEvent[] };
assert.equal(data.synthetic, true);
for (const event of data.events) {
  if (event.payload.type === "trade") {
    Object.assign(event.payload, {baseSize: BigInt(event.payload.baseSize), quoteSize: BigInt(event.payload.quoteSize)});
  }
}
const source = (events: readonly EventEnvelope[] = data.events): EventSource<EventEnvelope, true> =>
  ({synthetic: true, read: () => structuredClone(events)});
const range = {sourceId: "fixtures", from: 100, to: 207};

class MemoryStore implements PipelineStore {
  state = emptyPipelineState();
  calls = 0;
  failOn: number | null = null;
  load(): PipelineState { return structuredClone(this.state); }
  save(state: PipelineState): void {
    this.calls++;
    validatePipelineState(state);
    if (this.calls === this.failOn) throw new Error("simulated interrupted persistence");
    this.state = structuredClone(state);
  }
}
const checkpoint = (result: PipelineResult, programId: string, sourceId = "fixtures") =>
  result.checkpoints.find(cp => cp.programId === programId && cp.sourceId === sourceId)?.lastFinalizedSlot;
const coverage = (result: PipelineResult, projectId = "project-pump") => {
  const value = result.coverage.get(projectId);
  assert.equal(value?.state, "observed");
  assert.equal(value.coverage.total, null);
  assert.equal(value.confidence, null);
  return value.value;
};

test("pipeline replays both curve→pool synthetic routes with bigint facts and explicit unknown lifecycle finality", () => {
  const store = new MemoryStore();
  const registry = createProgramRegistry();
  const result = runPipeline(source(), store, registry, range);
  assert.equal(result.synthetic, true);
  assert.equal(result.records.length, 19);
  assert.equal(result.lifecycleFinality, null);
  const pump = result.projection.projects.get("project-pump")!.finalized;
  const meteora = result.projection.projects.get("project-meteora")!.finalized;
  assert.equal(pump.curveState.status, "observed");
  assert.equal(pump.poolState.status, "observed");
  assert.equal(pump.poolState.value.venue, "pumpswap");
  assert.equal(pump.curveState.value.venue, "pumpfun");
  if (pump.curveState.value.venue === "pumpfun") assert.equal(pump.curveState.value.virtualTokenReserves, 9_007_199_254_740_993n);
  assert.equal(pump.tradeHistory.status, "observed");
  assert.equal(pump.tradeHistory.value.at(-1)?.value.baseSize, 9_007_199_254_740_993n);
  assert.equal(meteora.curveState.status, "observed");
  assert.equal(meteora.poolState.status, "observed");
  assert.equal(meteora.curveState.value.venue, "meteora-dbc");
  assert.equal(meteora.poolState.value.venue, "meteora-damm-v2");
  assert.deepEqual(result.discovery.finalized.map(row => row.id), ["project-meteora", "project-pump"]);
  assert.deepEqual(result.discovery.finalized.map(row => row.interpretation.group), ["graduated", "graduated"]);
  assert.equal(checkpoint(result, PUMP), 110);
  assert.equal(checkpoint(result, PUMP_SWAP), 108);
  assert.equal(checkpoint(result, DBC_PROGRAM), 203);
  assert.equal(checkpoint(result, DAMM_PROGRAM), 207);
  assert.equal(checkpoint(result, "unknown-synthetic-program"), 111);
  assert.deepEqual(readPipeline(store, registry), result);
});

test("pipeline coverage counts quarantines, unknown programs and truncated snapshots; gaps remain unknown", () => {
  const result = runPipeline(source(), new MemoryStore(), createProgramRegistry(), range);
  const pump = coverage(result);
  const meteora = coverage(result, "project-meteora");
  assert.deepEqual(pump.decoderFailures, {"account-decode-failed": 1});
  assert.equal(pump.truncatedHolderSnapshots, 1);
  assert.equal(pump.unknownPrograms, 1);
  assert.equal(result.unknownPrograms["unknown-synthetic-program"], 1);
  assert.ok(pump.examinedSlotRanges.some(x => x.from === 100 && x.to === 207 && x.commitment === "finalized"));
  assert.ok(pump.observedSlotRanges.some(x => x.from === 100 && x.to === 111 && x.commitment === "finalized"));
  assert.ok(pump.gaps.some(x => x.from === 112 && x.to === 207 && x.status === "unknown"));
  assert.ok(meteora.gaps.some(x => x.from === 100 && x.to === 199 && x.status === "unknown"));
  assert.ok(meteora.gaps.some(x => x.from === 204 && x.to === 204 && x.status === "unknown"));
  const bad = result.records.find(row => row.status === "quarantined")!;
  assert.equal(bad.status, "quarantined");
  assert.equal(bad.reason, "account-decode-failed");
  assert.equal(bad.event.slot, 104);
  assert.ok(result.records.some(row => row.event.slot === 110 && row.status === "decoded"));
});

test("AUD-002 pipeline crash after decoding but before durable event append never creates a checkpoint", () => {
  const store = new MemoryStore();
  const registry = createProgramRegistry();
  store.failOn = 1;
  assert.throws(() => runPipeline(source(), store, registry, range), /interrupted persistence/);
  assert.deepEqual(store.state, emptyPipelineState());
  store.failOn = null;
  assert.equal(runPipeline(source(), store, registry, range).records.length, 19);
});

test("AUD-002 pipeline crash after durable events before checkpoint is replayable and idempotent", () => {
  const store = new MemoryStore();
  const registry = createProgramRegistry();
  store.failOn = 2;
  assert.throws(() => runPipeline(source(), store, registry, range), /interrupted persistence/);
  assert.equal(store.state.records.length, 19);
  assert.deepEqual(store.state.checkpoints, []);
  const restarted = new MemoryStore();
  restarted.state = store.load();
  const resumed = runPipeline(source([...data.events].reverse()), restarted, registry, range);
  const noCrash = runPipeline(source(), new MemoryStore(), registry, range);
  assert.deepEqual(resumed, noCrash);
  assert.deepEqual(runPipeline(source([...data.events, ...data.events]), restarted, registry, range), resumed);
  assert.equal(restarted.state.records.length, 19);
});

test("pipeline retains independent commitment tracks and never advances a confirmed-only checkpoint", () => {
  const finalized = fixture("both", 100, pumpCurve(), {commitment: "finalized"});
  const confirmed = {...finalized, commitment: "confirmed"} as const;
  const later = fixture("later-confirmed", 201, {type: "stage", stage: "migrating"});
  const sameSlotConfirmed = fixture("same-slot-confirmed", 100, {type: "stage", stage: "published"});
  const result = runPipeline(source([later, confirmed, finalized, confirmed, sameSlotConfirmed]), new MemoryStore(), createProgramRegistry(), range);
  assert.equal(result.records.length, 4);
  assert.equal(checkpoint(result, PUMP), 100);
  const project = result.projection.projects.get(finalized.projectId)!;
  assert.equal(project.confirmed.curveState.status, "observed");
  assert.equal(project.finalized.curveState.status, "observed");
  assert.equal(project.confirmed.stage.status, "observed");
  assert.equal(project.finalized.stage.status, "unknown");
  const confirmedOnly = runPipeline(source([confirmed, later]), new MemoryStore(), createProgramRegistry(), range);
  assert.deepEqual(confirmedOnly.checkpoints, []);
});

test("resume records later-delivered older identities and does not cross unexamined scan intervals", () => {
  const registry = createProgramRegistry();
  const store = new MemoryStore();
  const observations = [
    fixture("early", 100, pumpCurve(), {commitment: "finalized"}),
    fixture("late", 110, {type: "stage", stage: "published"}, {commitment: "finalized"}),
    fixture("bridge", 105, {type: "stage", stage: "curve-trading"}, {commitment: "finalized"}),
  ];
  const run = (from: number, to: number, rows = observations) => runPipeline(source(rows), store, registry, {...range, from, to});
  assert.equal(checkpoint(run(100, 102), PUMP), 100);
  const disjoint = run(108, 110);
  assert.equal(disjoint.records.length, 2);
  assert.equal(checkpoint(disjoint, PUMP), 100);
  assert.ok(coverage(disjoint).gaps.some(gap => gap.from === 103 && gap.to === 107 && gap.reason === "unexamined-input-range"));
  const bridge = run(103, 107);
  assert.equal(bridge.records.length, 3);
  assert.equal(checkpoint(bridge, PUMP), 110);
  const arrivedLate = fixture("arrived-late", 101, {type: "trade", baseSize: 7n, quoteSize: 4n}, {commitment: "finalized"});
  assert.equal(run(100, 110, [...observations, arrivedLate]).records.length, 4);
  assert.equal(checkpoint(readPipeline(store, registry), PUMP), 110);
});

test("pipeline normalizes delivery order and legacy duplicate event IDs while keeping separate source checkpoints", () => {
  const registry = createProgramRegistry();
  const events = [...data.events].reverse();
  const one = events[0]!;
  const candidate = {...one, id: `${one.signature}:${one.index}`};
  const store = new MemoryStore();
  const result = runPipeline(source([candidate, ...events, one]), store, registry, range);
  assert.equal(result.records.length, 19);
  assert.equal(result.records.find(row => row.event.signature === one.signature)?.event.id, one.id);
  const reordered = runPipeline(source(), new MemoryStore(), registry, range);
  assert.deepEqual(result, reordered);
  const independent = runPipeline(source(), store, registry, {...range, sourceId: "other-fixtures"});
  assert.equal(independent.records.length, 38);
  assert.equal(checkpoint(independent, PUMP, "other-fixtures"), 110);
  assert.deepEqual(independent.projection, reordered.projection);
});

test("unknown and disabled programs never invoke decoders, while known deterministic payload failures are quarantined", () => {
  const registry = parseProgramRegistry([...createProgramRegistry().values()].map(row => ({...row, enabled: row.programId !== PUMP_SWAP})));
  const broken = fixture("valid-outer-missing-payload", 100, pumpCurve(), {commitment: "finalized"});
  const unknown = {...broken, programId: "other-unknown", signature: "unknown", id: "unknown:pumpfun:launch:0", payload: null};
  const disabled = {...broken, programId: PUMP_SWAP, source: "pumpswap" as const, signature: "disabled", id: "disabled:pumpswap:launch:0", payload: null};
  const later = fixture("next", 101, pumpCurve(), {commitment: "finalized"});
  const rows = [{...broken, payload: null}, unknown, disabled, later];
  const result = runPipeline(source(rows), new MemoryStore(), registry, range);
  assert.equal(result.records.filter(row => row.status === "quarantined").length, 1);
  assert.equal(coverage(result).decoderFailures["invalid-fixture-payload"], 1);
  assert.equal(result.unknownPrograms["other-unknown"], 1);
  assert.equal(result.disabledPrograms[PUMP_SWAP], 1);
  assert.equal(result.projection.projects.get(later.projectId)?.finalized.curveState.status, "observed");
});

test("contradictory finalized duplicates fail closed without moving an existing checkpoint", () => {
  const registry = createProgramRegistry();
  const store = new MemoryStore();
  const trade = fixture("same-trade", 100, {type: "trade", baseSize: 12n, quoteSize: 7n}, {commitment: "finalized"});
  runPipeline(source([trade]), store, registry, range);
  const before = store.load();
  for (const conflicting of [
    {...trade, slot: 101},
    {...trade, payload: {type: "trade", baseSize: 13n, quoteSize: 7n}},
    {...trade, programId: PUMP_SWAP},
  ]) {
    assert.throws(() => runPipeline(source([conflicting]), store, registry, range), /Conflicting finalized/);
    assert.throws(() => runPipeline(source([conflicting]), store, registry, {...range, sourceId: "other-fixtures"}), /Conflicting finalized/);
    assert.deepEqual(store.load(), before);
  }
});

test("configured registry validates decoder/program identity and changes require a separate data directory", () => {
  const registry = createProgramRegistry();
  const entries = [...registry.values()];
  const store = new MemoryStore();
  const configFile = fileURLToPath(new URL("../../../../config/programs.json", import.meta.url));
  assert.deepEqual(parseProgramRegistry(JSON.parse(readFileSync(configFile, "utf8"))), registry);
  for (const invalid of [null, {}, [entries[0], entries[0]], [{...entries[0], decoder: "pumpswap"}], [{...entries[0], enabled: 1}], [{...entries[0], programId: "unknown"}]]) {
    assert.throws(() => parseProgramRegistry(invalid));
  }
  runPipeline(source(), store, registry, range);
  const changed = parseProgramRegistry(entries.map(row => ({...row, enabled: row.programId !== PUMP})));
  const before = store.load();
  assert.throws(() => runPipeline(source(), store, changed, range), /registry differs/);
  assert.throws(() => readPipeline(store, changed), /registry differs/);
  assert.deepEqual(store.load(), before);
});

test("pipeline rejects outer identity and checkpoint corruption instead of losing unassignable observations", () => {
  const registry = createProgramRegistry();
  const store = new MemoryStore();
  const valid = fixture("valid", 100, pumpCurve(), {commitment: "finalized"});
  assert.throws(() => runPipeline(source([{...valid, slot: -1}]), store, registry, range));
  assert.deepEqual(store.load(), emptyPipelineState());
  runPipeline(source([valid]), store, registry, range);
  const state = store.load();
  for (const bad of [
    {...state, records: []},
    {...state, windows: []},
    {...state, checkpoints: [{...state.checkpoints[0]!, lastFinalizedSlot: 207}]},
    {...state, records: [...state.records, ...state.records]},
    {...state, checkpoints: [...state.checkpoints, ...state.checkpoints]},
  ]) assert.throws(() => validatePipelineState(bad));
});

test("RPC source cannot be relabelled as fixture data by pipeline admission", () => {
  let read = false;
  const raw = {synthetic: false, read: () => { read = true; return []; }};
  assert.throws(() => runPipeline(raw as unknown as EventSource<EventEnvelope, true>, new MemoryStore(), createProgramRegistry(), range), /Only synthetic/);
  assert.equal(read, false);
});

// CLAUDE-money-ledger-011: renamed so the todo does not read as coverage. Today the pipeline
// reports lifecycleFinality null, which the curve-to-pool replay test above asserts.
test.todo("TODO(frontier: F4): no direct test yet: lifecycle finality from reconciled F4 effects in the projection (R3-G4-003)");

// w16-03: the slot index, the page split and the sealed snapshots must change no result. Each test
// below compares with a plain reference, or counts the work that the old code repeated.
const examined = (from: number, to: number, sourceId = "fixtures"): PipelineWindow =>
  ({sourceId, from, to, scope: "synthetic-fixture-snapshot"});
const decoded = (event: FixtureEvent, sourceId = "fixtures"): PipelineRecord => ({sourceId, event, status: "decoded"});
const stage = (signature: string, slot: number, overrides: Partial<Omit<FixtureEvent, "payload">> = {}) =>
  fixture(signature, slot, {type: "stage", stage: "published"}, overrides);
const stateOf = (records: readonly PipelineRecord[], windows: readonly PipelineWindow[]): PipelineState =>
  ({version: 1, programs: [...createProgramRegistry().values()], records, windows, checkpoints: []});

function groupRows(rows: readonly PipelineRecord[], keyOf: (row: PipelineRecord) => string): Map<string, PipelineRecord[]> {
  const groups = new Map<string, PipelineRecord[]>();
  for (const row of rows) groups.set(keyOf(row), [...groups.get(keyOf(row)) ?? [], row]);
  return groups;
}

/** The earlier way to read every row: follow the public cursor over the whole projection. */
function cursorWalk(projection: Projection, commitment: Commitment): DiscoveryRow[] {
  const rows: DiscoveryRow[] = [];
  let cursor: string | undefined;
  do {
    const page = discover(projection, {commitment, sort: "projectId", limit: 200, cursor});
    rows.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== undefined);
  return rows;
}
const manyProjects = (count: number) => Array.from({length: count}, (_, i) => {
  const id = String(count - i).padStart(4, "0"); // Delivered in descending ID order.
  return stage("page-" + id, 100 + i % 100, {projectId: "project-" + id, mint: "mint-" + id,
    commitment: i % 2 === 0 ? "confirmed" : "finalized"});
});

test("discovery rows equal a full cursor walk on both sides of every page boundary", () => {
  for (const count of [0, 1, 199, 200, 201, 400, 401]) {
    const result = runPipeline(source(manyProjects(count)), new MemoryStore(), createProgramRegistry(), range);
    assert.equal(result.projection.projects.size, count);
    const ids = Array.from({length: count}, (_, i) => "project-" + String(i + 1).padStart(4, "0"));
    for (const commitment of ["confirmed", "finalized"] as const) {
      const rows = result.discovery[commitment];
      assert.deepEqual(rows.map(row => row.id), ids, `${count} ${commitment}`);
      assert.deepEqual(rows, cursorWalk(result.projection, commitment), `${count} ${commitment}`);
      // Commitment tracks stay apart: only the delivered half of the projects has a stage here.
      assert.equal(rows.filter(row => row.facts.stage.status === "observed").length,
        commitment === "confirmed" ? Math.ceil(count / 2) : Math.floor(count / 2));
    }
  }
});

test("discovery sorts each project row once per commitment, however many pages there are", () => {
  const store = new MemoryStore();
  const registry = createProgramRegistry();
  runPipeline(source(manyProjects(401)), store, registry, range);
  // node:test cannot mock an array method, so replace the sort by hand and always restore it.
  const original = Array.prototype.sort;
  let sortedRows = 0;
  let result: PipelineResult;
  Array.prototype.sort = function (this: unknown[], compare?: (a: never, b: never) => number) {
    if ((this[0] as DiscoveryRow | undefined)?.sortKeys !== undefined) sortedRows += this.length;
    return original.call(this, compare as never);
  } as typeof original;
  try { result = readPipeline(store, registry); } finally { Array.prototype.sort = original; }
  assert.equal(result.discovery.finalized.length, 401);
  assert.equal(sortedRows, 2 * 401);
});

test("a record counts as examined only inside a window of its own source, both ends included", () => {
  // Unsorted on purpose. Windows of different sources may touch or overlap.
  const windows = [examined(30, 40), examined(15, 31, "other"), examined(22, 22), examined(10, 20), examined(0, 3, "other")];
  const accepted = new Map<string, number[]>();
  for (const sourceId of ["fixtures", "other", "absent"]) {
    const slots: number[] = [];
    for (let at = 0; at <= 45; at++) {
      const state = stateOf([decoded({...stage("probe", 100), slot: at}, sourceId)], windows);
      const inside = windows.some(w => w.sourceId === sourceId && at >= w.from && at <= w.to);
      if (inside) { validatePipelineState(state); slots.push(at); }
      else assert.throws(() => validatePipelineState(state), /unexamined pipeline record/, `${sourceId} ${at}`);
    }
    accepted.set(sourceId, slots);
  }
  assert.deepEqual([...accepted].map(([id, slots]) => [id, slots.length]), [["fixtures", 23], ["other", 21], ["absent", 0]]);
  const last = Number.MAX_SAFE_INTEGER;
  validatePipelineState(stateOf([decoded({...stage("probe", 100), slot: last})], [examined(last, last), examined(0, 5)]));
  assert.throws(() => validatePipelineState(stateOf([decoded({...stage("probe", 100), slot: last - 1})], [examined(last, last)])), /unexamined/);
  for (const noncanonical of [[examined(21, 30), examined(10, 20)], [examined(10, 20), examined(15, 40)], [examined(5, 9), examined(5, 8)]]) {
    assert.throws(() => validatePipelineState(stateOf([], noncanonical)), /Noncanonical/);
    validatePipelineState(stateOf([], [noncanonical[0]!, {...noncanonical[1]!, sourceId: "other"}]));
  }
});

test("coverage equals a slot-by-slot reference for overlapping, repeated and unsorted windows", () => {
  let seed = 16_03;
  const random = (limit: number) => (seed = seed * 48_271 % 2_147_483_647) % limit;
  const seen = {unexamined: 0, unobserved: 0, overlapping: 0, withoutWindow: 0};
  for (let round = 0; round < 60; round++) {
    const windows = Array.from({length: random(7)}, () => {
      const from = 100 + random(40);
      return examined(from, from + random(12), random(3) === 0 ? "other" : "fixtures");
    });
    const records = Array.from({length: 1 + random(24)}, (_, i) => decoded(stage(`r${round}-${i}`, 100 + random(52), {
      projectId: "project-" + random(3), chain: random(4) === 0 ? "solana-devnet" : "solana-localnet",
      commitment: random(2) === 0 ? "confirmed" : "finalized"}), random(3) === 0 ? "other" : "fixtures"));
    const actual = reportPipelineCoverage(records, windows);
    const projects = groupRows(records, row => row.event.projectId);
    assert.deepEqual([...actual.keys()], [...projects.keys()]);
    for (const [projectId, rows] of projects) {
      const examinedSlotRanges: CoverageSlotRange[] = [], observedSlotRanges: CoverageSlotRange[] = [];
      const gaps: (CoverageSlotRange & {status: "unknown"; reason: string})[] = [];
      for (const part of groupRows(rows, row => [row.sourceId, row.event.chain, row.event.commitment].join("|")).values()) {
        const {sourceId, event: {chain, commitment}} = part[0]!;
        const scope = {sourceId, chain, commitment};
        const slots = new Set(part.map(row => row.event.slot));
        const extent = {from: Math.min(...slots), to: Math.max(...slots)};
        observedSlotRanges.push({...scope, ...extent});
        const own = windows.filter(w => w.sourceId === sourceId).sort((a, b) => a.from - b.from);
        if (own.length === 0) seen.withoutWindow++;
        let previousTo: number | undefined;
        for (const {from, to} of own.length ? own : [extent]) {
          if (previousTo !== undefined && from > previousTo + 1) {
            gaps.push({...scope, from: previousTo + 1, to: from - 1, status: "unknown", reason: "unexamined-input-range"});
            seen.unexamined++;
          }
          if (previousTo !== undefined && from <= previousTo) seen.overlapping++;
          previousTo = to;
          examinedSlotRanges.push({...scope, from, to});
          for (let at = from, start: number | undefined; at <= to + 1; at++) {
            if (at <= to && !slots.has(at)) start ??= at;
            else if (start !== undefined) {
              gaps.push({...scope, from: start, to: at - 1, status: "unknown", reason: "no-observation"});
              seen.unobserved++;
              start = undefined;
            }
          }
        }
      }
      const fact = actual.get(projectId);
      assert.equal(fact?.state, "observed");
      assert.deepEqual(fact.value.examinedSlotRanges, examinedSlotRanges);
      assert.deepEqual(fact.value.observedSlotRanges, observedSlotRanges);
      assert.deepEqual(fact.value.gaps, gaps);
    }
  }
  assert.ok(Object.values(seen).every(count => count >= 20), JSON.stringify(seen));
});

test("window and event lookups read each slot bound a bounded number of times", () => {
  const size = 400;
  const reads = {window: 0, source: 0, event: 0};
  const windows = Array.from({length: size}, (_, i) => {
    const window = examined(1_000 + i * 10, 1_005 + i * 10);
    return Object.defineProperties({...window}, {
      from: {enumerable: true, get: () => { reads.window++; return window.from; }},
      sourceId: {enumerable: true, get: () => { reads.source++; return window.sourceId; }},
    }) as PipelineWindow;
  });
  const records = Array.from({length: size}, (_, i) => {
    const event = stage("read-" + i, 1_000 + i * 10 + i % 6, {projectId: "project-" + i % 20});
    return decoded(Object.defineProperty({...event}, "slot",
      {enumerable: true, get: () => { reads.event++; return event.slot; }}) as FixtureEvent);
  });
  validatePipelineState(stateOf(records, windows));
  assert.ok(reads.window >= size && reads.window < 20 * size, `window reads: ${reads.window}`);
  reads.source = 0;
  assert.equal(reportPipelineCoverage(records, windows).size, 20);
  assert.ok(reads.source >= size && reads.source < 4 * size, `source reads: ${reads.source}`);
  reads.event = 0;
  reportPipelineCoverage(records.map(row => ({...row, event: Object.defineProperty(row.event, "projectId", {value: "one"})}) as PipelineRecord), windows);
  assert.ok(reads.event >= size && reads.event < 60 * size, `event reads: ${reads.event}`);
});

test("a run checks each decoded record once per distinct state", t => {
  const count = 40;
  // Observation times apart from every block time, so only the metadata check formats them.
  const observedAt = (i: number) => new Date(1_900_000_000_000 + i * 1_000).toISOString();
  const events = Array.from({length: count}, (_, i) => stage("once-" + i, 100 + i, {commitment: "finalized", observedAt: observedAt(i)}));
  const store = new MemoryStore();
  const registry = createProgramRegistry();
  const result = runPipeline(source(events), store, registry, range);
  const format = Date.prototype.toISOString;
  let checks = 0;
  t.mock.method(Date.prototype, "toISOString", function (this: Date) {
    if (this.getTime() >= 1_900_000_000_000) checks++;
    return format.call(this);
  });
  const state = store.load();
  validatePipelineState(state);
  assert.equal(checks, count);
  checks = 0;
  assert.deepEqual(runPipeline(source([]), store, registry, range), result);
  // The loaded copy, the merged state and the copy read back, plus one decode pass per read model
  // (before the first save and after the second). Neither save in this store checks again.
  assert.equal(checks, 5 * count);
});

test("every record needs valid metadata, and a decoded one also needs a valid payload", () => {
  const good = stage("payload", 100);
  const noPayload = {...good, payload: null} as unknown as FixtureEvent;
  const noTime = {...good, observedAt: "2027-01-15"};
  const quarantined = (event: FixtureEvent): PipelineRecord =>
    ({sourceId: "fixtures", event, status: "quarantined", reason: "invalid-fixture-payload"});
  const check = (row: PipelineRecord) => validatePipelineState(stateOf([row], [examined(100, 100)]));
  check(decoded(good));
  check(quarantined(noPayload));
  assert.throws(() => check(decoded(noPayload)), /Missing fixture payload/);
  for (const row of [decoded(noTime), quarantined(noTime)]) assert.throws(() => check(row), /observation metadata/);
  // The event is still judged before its program, so the refusal reason is unchanged.
  assert.throws(() => check(decoded({...noPayload, programId: "other-program"})), /Missing fixture payload/);
  assert.throws(() => check(decoded({...good, programId: "other-program"})), /without enabled program/);
});

test("only a deeply frozen snapshot skips a repeat check; later corruption is still refused", () => {
  const saved: PipelineState[] = [];
  const store = new MemoryStore();
  const keep: PipelineStore = {load: () => store.load(), save: state => { saved.push(state); store.save(state); }};
  runPipeline(source(), keep, createProgramRegistry(), range);
  assert.equal(saved.length, 2);
  for (const snapshot of saved) {
    const pending: unknown[] = [snapshot];
    let objects = 0;
    while (pending.length) {
      const item = pending.pop();
      if (typeof item !== "object" || item === null) continue;
      objects++;
      assert.ok(Object.isFrozen(item));
      pending.push(...Object.values(item));
    }
    assert.ok(objects > 3 * snapshot.records.length);
    assert.throws(() => Object.assign(snapshot.records[0]!.event, {slot: 1}), TypeError);
    validatePipelineState(snapshot);
    // A copy is a new state, whether it shares the frozen records or not.
    assert.throws(() => validatePipelineState({...snapshot, windows: []}), /unexamined/);
    assert.throws(() => validatePipelineState({...snapshot, records: [...snapshot.records, snapshot.records[0]!]}), /Duplicate/);
  }
  // A caller's own state is checked every time, including one that is frozen but was never sealed.
  const mutable = store.load();
  validatePipelineState(mutable);
  Object.assign(mutable.records[0]!.event, {slot: 99});
  assert.throws(() => validatePipelineState(mutable), /unexamined/);
  assert.throws(() => validatePipelineState(Object.freeze(mutable)), /unexamined/);
  assert.throws(() => validatePipelineState(Object.freeze({...store.load(), checkpoints: [{...store.load().checkpoints[0]!, lastFinalizedSlot: 199}]})), /Checkpoint lacks/);
});

test("a store cannot change the records between the event save and the checkpoint save", () => {
  const good = stage("kept", 100, {commitment: "finalized"});
  const forge = (state: PipelineState) => (state.records as PipelineRecord[]).push(state.records[0]!);
  // A Map cannot be frozen, so its snapshot stays open and the second full check has to refuse it.
  const open = {...stage("open-payload", 101, {commitment: "finalized"}), payload: new Map([["k", 1n]])};
  for (const [events, refusal] of [[[good], TypeError], [[good, open], /Duplicate/]] as const) {
    let saves = 0;
    const store: PipelineStore = {load: emptyPipelineState, save: state => { saves++; forge(state); }};
    assert.throws(() => runPipeline(source(events as readonly EventEnvelope[]), store, createProgramRegistry(), range), refusal);
    assert.equal(saves, 1);
  }
  // Without interference the open payload is quarantined, saved and replayed like any other.
  const store = new MemoryStore();
  const cyclic: Record<string, unknown> = {type: "unknown"};
  cyclic.self = cyclic;
  const odd = [good, open, {...stage("cyclic-payload", 102, {commitment: "finalized"}), payload: cyclic}];
  const result = runPipeline(source(odd), store, createProgramRegistry(), range);
  assert.deepEqual(result.records.map(row => row.status), ["decoded", "quarantined", "quarantined"]);
  assert.deepEqual(result.records.map(row => row.event.payload), odd.map(row => row.payload));
  assert.equal(checkpoint(result, PUMP), 102);
  assert.deepEqual(runPipeline(source(odd), store, createProgramRegistry(), range), result);
});

test("checkpoints advance only through the examined window of their own source", () => {
  const registry = createProgramRegistry();
  const store = new MemoryStore();
  const at = (slot: number) => stage("slot-" + slot, slot, {commitment: "finalized"});
  const run = (sourceId: string, from: number, to: number, ...slots: number[]) =>
    runPipeline(source(slots.map(at)), store, registry, {sourceId, from, to});
  run("split", 100, 102, 100, 102);
  // The first source continues past a hole while the second examined the whole interval.
  const result = (run("split", 108, 110, 108, 110), run("whole", 100, 110, 100, 102, 108, 110));
  assert.equal(result.records.length, 8);
  assert.equal(checkpoint(result, PUMP, "split"), 102);
  assert.equal(checkpoint(result, PUMP, "whole"), 110);
  assert.equal(checkpoint(run("split", 103, 107), PUMP, "split"), 110);
});
