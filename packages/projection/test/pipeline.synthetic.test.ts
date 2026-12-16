import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { EventEnvelope } from "@bark/stream";
import {
  createProgramRegistry, emptyPipelineState, parseProgramRegistry, readPipeline, runPipeline,
  validatePipelineState, type EventSource, type FixtureEvent,
  type PipelineState, type PipelineStore, type PipelineResult,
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
