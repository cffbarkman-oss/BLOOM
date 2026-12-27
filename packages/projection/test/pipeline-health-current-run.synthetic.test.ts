import assert from "node:assert/strict";
import { test } from "node:test";
import { createLogger, createObservabilityMetrics } from "@bark/telemetry";
import {
  createProgramRegistry, emptyPipelineState, PipelineObserver, ProjectionPipelineFeed, runPipeline,
  type FixtureEvent, type PipelineOptions, type PipelineState, type PipelineStore,
} from "../src/index.js";
import { fixture, key, PUMP_SWAP, pumpCurve } from "./fixtures/replay.synthetic.js";

// Pipeline health is judged by the window of the run that just completed. One old quarantined
// record must not keep it degraded. A window that still holds one must never read as ok.

const SOURCE = "health-source";
const OTHER = "health-other-source";
const CLOCK = 1_800_000_000_000;

const registry = new Map(createProgramRegistry());
registry.set(PUMP_SWAP, {...registry.get(PUMP_SWAP)!, enabled: false});

class MemoryStore implements PipelineStore {
  private state = emptyPipelineState();
  failing = false;
  load(): PipelineState { return structuredClone(this.state); }
  save(state: PipelineState): void {
    if (this.failing) throw new Error("synthetic disk failure");
    this.state = structuredClone(state);
  }
}

const quietObserver = (now: () => number = () => CLOCK) => new PipelineObserver({
  logger: createLogger("projection", {sink: () => undefined}), metrics: createObservabilityMetrics(), now,
});

const good = (slot: number): FixtureEvent =>
  fixture(`health-good-${slot}`, slot, pumpCurve(), {commitment: "finalized"});
/** An enabled program with a payload its decoder refuses: the pipeline quarantines it. */
const quarantined = (slot: number) =>
  ({...fixture(`health-quarantined-${slot}`, slot, pumpCurve(), {commitment: "finalized"}), payload: {broken: true}});
const unknownProgram = (slot: number) =>
  ({...fixture(`health-unknown-${slot}`, slot, pumpCurve(), {commitment: "finalized"}), programId: key(45)});
const disabledProgram = (slot: number) =>
  fixture(`health-disabled-${slot}`, slot, pumpCurve(), {commitment: "finalized", programId: PUMP_SWAP, source: "pumpswap"});

const notDecoded = [
  ["quarantined", quarantined], ["unknown-program", unknownProgram], ["disabled-program", disabledProgram],
] as const;

/** One store and one shared observer. Each run reads the given rows for one source window. */
function pipeline(observer = quietObserver()) {
  const store = new MemoryStore();
  const run = (rows: readonly unknown[], from: number, to: number, more: Partial<PipelineOptions> = {}) =>
    runPipeline({synthetic: true, read: () => rows as readonly FixtureEvent[]}, store, registry,
      {sourceId: SOURCE, from, to, telemetry: observer, ...more});
  const state = () => observer.status().state;
  return {store, observer, run, state};
}

for (const [status, bad] of notDecoded) {
  test(`${status}: its own window is degraded, a later clean window is ok, a second pass degrades again`, () => {
    const {store, run, state} = pipeline();
    assert.equal(state(), "unknown");

    const first = run([good(100), bad(101)], 100, 110);
    assert.deepEqual(first.records.map(row => row.status).sort(), ["decoded", status].sort());
    assert.equal(state(), "degraded");

    const clean = run([good(121)], 120, 130);
    assert.equal(state(), "ok");
    // The bad record is not hidden: it stays in the read model behind the ok state.
    assert.equal(clean.records.filter(row => row.status === status).length, 1);

    const again = run([good(100), bad(101)], 100, 110);
    assert.deepEqual(again.records, clean.records, "the second pass adds no record");
    assert.equal(state(), "degraded");

    // The durable record decides, even when the source stops returning it.
    run([good(121)], 120, 130);
    assert.equal(state(), "ok");
    run([], 100, 110);
    assert.equal(state(), "degraded");
    assert.equal(store.load().records.length, 3);
  });

  test(`${status}: a stored record counts exactly for the windows that contain its slot`, () => {
    const {run, state} = pipeline();
    run([good(100), good(101), bad(102), good(103), good(104)], 100, 104);
    let windows = 0;
    for (let from = 100; from <= 104; from++) {
      for (let to = from; to <= 104; to++) {
        run([], from, to);
        // A slot list, so the expectation does not repeat the comparison under test.
        const slots = Array.from({length: to - from + 1}, (_, offset) => from + offset);
        assert.equal(state(), slots.includes(102) ? "degraded" : "ok", `window ${from} to ${to}`);
        windows++;
      }
    }
    assert.equal(windows, 15);
  });
}

test("records at the window's first and last slot count, their outside neighbours do not", () => {
  for (const [slot, expected] of [[99, "ok"], [100, "degraded"], [110, "degraded"], [111, "ok"]] as const) {
    const {run, state} = pipeline();
    // Store the record through its own single-slot window first.
    run([quarantined(slot)], slot, slot);
    assert.equal(state(), "degraded", `slot ${slot} in its own window`);
    run([good(105)], 100, 110);
    assert.equal(state(), expected, `slot ${slot} against 100 to 110`);
  }
});

test("a window that merges with a bad neighbour in storage is still judged on its own slots", () => {
  const {store, run, state} = pipeline();
  run([quarantined(110)], 100, 110);
  run([good(111)], 111, 120);
  // Storage joins adjacent windows into one. Health must not follow the joined window.
  assert.deepEqual(store.load().windows.map(({from, to}) => [from, to]), [[100, 120]]);
  assert.equal(state(), "ok");
  run([], 100, 120);
  assert.equal(state(), "degraded");
});

test("a bad record from another source has no effect, even at the same slot", () => {
  const {run, state} = pipeline();
  run([quarantined(105)], 100, 110, {sourceId: OTHER});
  assert.equal(state(), "degraded");
  const result = run([good(105)], 100, 110);
  assert.equal(state(), "ok");
  assert.deepEqual(result.records.map(row => [row.sourceId, row.status]).sort(),
    [[OTHER, "quarantined"], [SOURCE, "decoded"]]);
  // The same window, judged for the other source, is still degraded.
  run([], 100, 110, {sourceId: OTHER});
  assert.equal(state(), "degraded");
});

test("a failed run is degraded whatever its window holds, and only a completed run clears it", () => {
  const {store, run, state} = pipeline();
  run([good(105)], 100, 110);
  assert.equal(state(), "ok");

  // The write fails after a clean read, so no quarantined record explains the state.
  store.failing = true;
  assert.throws(() => run([good(125)], 120, 130), /synthetic disk failure/);
  assert.equal(state(), "degraded");
  store.failing = false;
  run([good(125)], 120, 130);
  assert.equal(state(), "ok");

  // A row with no readable slot stops the run before anything is written.
  assert.throws(() => run([null], 120, 130), {message: "Expected synthetic event with explicit project identity and observation metadata"});
  assert.equal(state(), "degraded");
  assert.equal(store.load().records.length, 2);
  run([], 120, 130);
  assert.equal(state(), "ok");
});

test("a restarted observer judges the window's stored records, not its memory", () => {
  const before = pipeline();
  before.run([quarantined(105)], 100, 110);
  const observer = quietObserver();
  const run = (from: number, to: number) => runPipeline({synthetic: true, read: () => []}, before.store, registry,
    {sourceId: SOURCE, from, to, telemetry: observer});
  run(111, 120);
  assert.equal(observer.status().state, "ok");
  run(100, 110);
  assert.equal(observer.status().state, "degraded");
});

test("lag and checkpoint time do not depend on which window decides the state", () => {
  let now = 10_000;
  const {observer, run} = pipeline(quietObserver(() => now));
  const tip = {chain: good(100).chain, slot: 140};
  run([good(100), quarantined(101)], 100, 110, {observedTip: tip});
  assert.deepEqual(observer.status(), {state: "degraded", lagSlots: 39, lastCheckpointAt: 10_000});
  now = 20_000;
  // A disjoint window cannot move the checkpoint, so its time and distance stay.
  run([good(121)], 120, 130, {observedTip: tip});
  assert.deepEqual(observer.status(), {state: "ok", lagSlots: 39, lastCheckpointAt: 10_000});
  // Closing the gap advances it to the newest finalized record.
  run([], 111, 119, {observedTip: tip});
  assert.deepEqual(observer.status(), {state: "ok", lagSlots: 19, lastCheckpointAt: 20_000});
});

test("an ok state leaves the quarantined record in the coverage report", () => {
  const {run, state} = pipeline();
  run([good(100), quarantined(101)], 100, 110);
  const clean = run([good(121)], 120, 130);
  assert.equal(state(), "ok");
  assert.deepEqual([...clean.coverage.values()].map(row => row.value?.decoderFailures), [{"invalid-fixture-payload": 1}]);
});

test("the feed reports the same window state to its host", () => {
  const observer = quietObserver();
  const feed = new ProjectionPipelineFeed(new MemoryStore(), registry, observer);
  const run = (rows: readonly unknown[], from: number, to: number) =>
    feed.run({synthetic: true, read: () => rows as readonly FixtureEvent[]}, {sourceId: SOURCE, from, to});
  run([quarantined(105)], 100, 110);
  assert.equal(feed.status().state, "degraded");
  run([good(125)], 120, 130);
  assert.equal(feed.status().state, "ok");
  // Publishing the stored snapshot again is not a run, so it changes nothing.
  feed.replay();
  assert.equal(feed.status().state, "ok");
});
