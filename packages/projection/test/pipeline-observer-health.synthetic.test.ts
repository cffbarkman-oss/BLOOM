import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createObservabilityMetrics, type PipelineHealth } from "@bark/telemetry";
import {
  buildPipelineReadModel, createProgramRegistry, emptyPipelineState, observePipeline, PipelineObserver,
  type ObservedPipelineTip, type PipelineCheckpoint, type PipelineOptions, type PipelineRecord, type PipelineResult,
} from "../src/index.js";
import { fixture, PUMP, pumpCurve } from "./fixtures/replay.synthetic.js";

// Direct calls on the observer, without a pipeline or a store in between. The run-level behaviour is in
// pipeline-health-current-run and observability. Every clock, logger and metric here is injected.

const SOURCE = "observer-source";
const OTHER_SOURCE = "observer-other-source";
const CHAIN = "solana-localnet";
const OTHER_CHAIN = "solana-devnet";
const CLOCK = 1_800_000_000_000;
const UNKNOWN: PipelineHealth = {state: "unknown", lagSlots: null, lastCheckpointAt: null};

const EMPTY = buildPipelineReadModel(emptyPipelineState(), createProgramRegistry());
const outcome = (records: readonly PipelineRecord[], checkpoints: readonly PipelineCheckpoint[] = []): PipelineResult =>
  ({...EMPTY, records, checkpoints});
const checkpoint = (lastFinalizedSlot: number, sourceId = SOURCE, chain = CHAIN, programId = PUMP): PipelineCheckpoint =>
  ({sourceId, chain, programId, lastFinalizedSlot});
const range = (from: number, to: number, observedTip?: ObservedPipelineTip): PipelineOptions =>
  ({sourceId: SOURCE, from, to, ...(observedTip === undefined ? {} : {observedTip})});
const tip = (slot: number, chain = CHAIN): ObservedPipelineTip => ({chain, slot});

const NOT_DECODED = ["quarantined", "unknown-program", "disabled-program"] as const;
function record(status: PipelineRecord["status"], slot: number, sourceId = SOURCE): PipelineRecord {
  const event = fixture(`observer-${status}-${slot}`, slot, pumpCurve(), {commitment: "finalized"});
  return status === "quarantined" ? {sourceId, event, status, reason: "invalid-fixture-payload"} : {sourceId, event, status};
}

/** An observer with a settable clock. Its log and metric calls are kept as plain rows. */
function harness() {
  const logged: unknown[][] = [];
  const measured: unknown[][] = [];
  const clock = {reads: 0, read: (): unknown => CLOCK};
  const observer = new PipelineObserver({
    logger: {log: (...entry) => { logged.push(entry); }},
    metrics: {...createObservabilityMetrics(), pipeline: (...entry) => { measured.push(entry); }},
    now: () => { clock.reads++; return clock.read() as number; },
  });
  return {observer, clock, logged, measured};
}

/** Collects unhandled rejections. They surface once the current event loop turn is over. */
function unhandledRejections(t: TestContext) {
  const reasons: unknown[] = [];
  const keep = (reason: unknown) => { reasons.push(reason); };
  process.on("unhandledRejection", keep);
  t.after(() => { process.off("unhandledRejection", keep); });
  return {reasons, turn: () => new Promise<void>(resolve => { setImmediate(resolve); })};
}

test("a new observer is unknown in all three fields and has read no clock and reported nothing", () => {
  const {observer, clock, logged, measured} = harness();
  assert.deepEqual(observer.status(), UNKNOWN);
  assert.deepEqual([clock.reads, logged, measured], [0, [], []]);
});

test("starting a run and counting its stages leaves health unknown, even with quarantined input", () => {
  const {observer, clock, logged, measured} = harness();
  observer.started();
  observer.stage("source", 3);
  observer.stage("quarantined", 2, "pumpfun");
  assert.deepEqual(observer.status(), UNKNOWN);
  assert.equal(clock.reads, 0);
  assert.deepEqual(measured, [["source", 3, undefined], ["quarantined", 2, "pumpfun"]]);
  assert.deepEqual(logged.map(([level, event]) => [level, event]),
    [["info", "pipeline.start"], ["info", "pipeline.stage"], ["warn", "pipeline.quarantine"]]);
});

test("status is a detached copy: editing it changes nothing and later runs do not change it", () => {
  const {observer} = harness();
  const tamper = {state: "degraded", lagSlots: 999, lastCheckpointAt: 1} as const;
  Object.assign(observer.status(), tamper);
  assert.deepEqual(observer.status(), UNKNOWN);

  observer.checkpointed(1, 1);
  observer.completed(outcome([], [checkpoint(100)]), range(100, 110, tip(107)));
  const expected: PipelineHealth = {state: "ok", lagSlots: 7, lastCheckpointAt: CLOCK};
  const edited = observer.status();
  assert.deepEqual(edited, expected);
  Object.assign(edited, tamper);
  assert.deepEqual(observer.status(), expected);

  const kept = observer.status();
  assert.notEqual(kept, observer.status(), "each call returns its own object");
  observer.completed(outcome([], [checkpoint(100)]), range(100, 110, tip(108)));
  assert.equal(observer.status().lagSlots, 8);
  observer.failed();
  assert.deepEqual(kept, expected);
});

test("an advance records the injected time exactly, even when that clock went backwards", () => {
  const {observer, clock, logged, measured} = harness();
  for (const at of [CLOCK, 0, Number.MAX_SAFE_INTEGER, 1]) {
    clock.read = () => at;
    observer.checkpointed(2, 5);
    // An advance alone says nothing about the state or the lag of the run.
    assert.deepEqual(observer.status(), {state: "unknown", lagSlots: null, lastCheckpointAt: at});
  }
  assert.deepEqual(measured, Array(4).fill(["checkpointed", 2]));
  assert.deepEqual(logged, Array(4).fill(["info", "pipeline.checkpoint", {stage: "checkpointed", count: 2, checkpointCount: 5}]));
});

test("a replay that advances no checkpoint keeps the old time, however many checkpoints exist", () => {
  const {observer, clock, measured} = harness();
  // The first replay after a restart finds stored checkpoints it never saw advance.
  observer.checkpointed(0, 3);
  assert.deepEqual(observer.status(), UNKNOWN);

  clock.read = () => 10_000;
  observer.checkpointed(1, 3);
  clock.read = () => 20_000;
  for (const advanced of [0, -1, Number.NaN]) {
    observer.checkpointed(advanced, 3);
    assert.equal(observer.status().lastCheckpointAt, 10_000, `advanced ${advanced}`);
  }
  // The replay is still reported, as an advance of zero.
  assert.deepEqual(measured.slice(0, 3), [["checkpointed", 0], ["checkpointed", 1], ["checkpointed", 0]]);
  observer.checkpointed(1, 3);
  assert.equal(observer.status().lastCheckpointAt, 20_000);
});

test("an advance at an unusable time leaves the time unknown instead of keeping the older one", () => {
  const readings: readonly (readonly [string, () => unknown])[] = [
    ["minus one", () => -1], ["fraction", () => 0.5], ["NaN", () => Number.NaN],
    ["Infinity", () => Infinity], ["minus Infinity", () => -Infinity],
    ["first unsafe integer", () => Number.MAX_SAFE_INTEGER + 1],
    ["numeric text", () => "10000"], ["bigint", () => 10_000n], ["Date", () => new Date(10_000)],
    ["null", () => null], ["undefined", () => undefined],
    ["throwing clock", () => { throw new Error("synthetic clock failure"); }],
  ];
  for (const [name, read] of readings) {
    const {observer, clock, measured} = harness();
    observer.checkpointed(1, 1);
    observer.completed(outcome([], [checkpoint(100)]), range(100, 110, tip(107)));
    assert.deepEqual(observer.status(), {state: "ok", lagSlots: 7, lastCheckpointAt: CLOCK}, name);

    clock.read = read;
    observer.checkpointed(1, 1);
    assert.deepEqual(observer.status(), {state: "ok", lagSlots: 7, lastCheckpointAt: null}, name);
    assert.deepEqual(measured, [["checkpointed", 1], ["checkpointed", 1]], name);

    // A working clock does not let a later replay fill in the missing time.
    clock.read = () => 20_000;
    observer.checkpointed(0, 1);
    assert.equal(observer.status().lastCheckpointAt, null, name);
    // The next real advance does, and it keeps the last run's state and lag.
    observer.checkpointed(1, 1);
    assert.deepEqual(observer.status(), {state: "ok", lagSlots: 7, lastCheckpointAt: 20_000}, name);
  }
});

test("completed is degraded exactly when this source has an undecoded record inside the window", () => {
  // One observer judges every case, so a state that stuck from an earlier run would show.
  const {observer} = harness();
  const inside = [100, 101, 102, 103, 104];
  const seen = {ok: 0, degraded: 0};
  for (const status of [...NOT_DECODED, "decoded"] as const) {
    for (const sourceId of [SOURCE, OTHER_SOURCE]) {
      for (let slot = 98; slot <= 106; slot++) {
        for (let position = 0; position < 3; position++) {
          const records = [record("decoded", 100), record("decoded", 104)];
          records.splice(position, 0, record(status, slot, sourceId));
          observer.completed(outcome(records), range(100, 104));
          const expected = status !== "decoded" && sourceId === SOURCE && inside.includes(slot) ? "degraded" : "ok";
          assert.deepEqual(observer.status(), {state: expected, lagSlots: null, lastCheckpointAt: null},
            `${status} of ${sourceId} at slot ${slot}, position ${position}`);
          seen[expected]++;
        }
      }
    }
  }
  // Degraded: 3 statuses * 5 slots * 3 positions. Total: 4 * 2 * 9 * 3 = 216.
  assert.deepEqual(seen, {ok: 171, degraded: 45});
});

test("a one-slot window is judged, and a window without any record is ok", () => {
  const {observer} = harness();
  const records = [record("decoded", 100), record("unknown-program", 101), record("decoded", 102)];
  const states = [100, 101, 102].map(slot => {
    observer.completed(outcome(records), range(slot, slot));
    return observer.status().state;
  });
  assert.deepEqual(states, ["ok", "degraded", "ok"]);
  observer.completed(outcome([]), range(0, Number.MAX_SAFE_INTEGER));
  assert.equal(observer.status().state, "ok");
});

test("lag is the distance to this source's oldest checkpoint on the tip's chain, for every short list", () => {
  const {observer} = harness();
  const choices = [SOURCE, OTHER_SOURCE].flatMap(sourceId => [CHAIN, OTHER_CHAIN].flatMap(chain =>
    [0, 1, 3].map(slot => checkpoint(slot, sourceId, chain))));
  let lists: PipelineCheckpoint[][] = [[]];
  let previous = lists;
  for (let length = 1; length <= 3; length++) {
    previous = previous.flatMap(list => choices.map(choice => [...list, choice]));
    lists = [...lists, ...previous];
  }
  const seen = {absent: 0, contradictory: 0, measured: 0};
  for (const checkpoints of lists) {
    const own = checkpoints.filter(cp => cp.sourceId === SOURCE && cp.chain === CHAIN).map(cp => cp.lastFinalizedSlot);
    for (let slot = 0; slot <= 4; slot++) {
      const kind = own.length === 0 ? "absent" : Math.max(...own) > slot ? "contradictory" : "measured";
      observer.completed(outcome([], checkpoints), range(0, 4, tip(slot)));
      assert.equal(observer.status().lagSlots, kind === "measured" ? slot - Math.min(...own) : null,
        `tip ${slot} against ${JSON.stringify(checkpoints)}`);
      seen[kind]++;
    }
  }
  // S(n) = 1 + n + n^2 + n^3 lists use only n of the 12 choices. Nine choices are foreign, and
  // tips 0 to 4 have 1, 2, 2, 3 and 3 own choices at or below them.
  // Absent: 5 * S(9). Measured: S(10) + 2 * S(11) + 2 * S(12) - 5 * S(9). Total: 5 * S(12).
  assert.deepEqual(seen, {absent: 4100, contradictory: 1616, measured: 3709});
});

test("a tip at the checkpoint is a measured zero, and the largest distance is an exact integer", () => {
  const {observer} = harness();
  for (const [at, slot, lag] of [
    [0, 0, 0], [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, 0],
    [0, Number.MAX_SAFE_INTEGER, 9_007_199_254_740_991], [1, Number.MAX_SAFE_INTEGER, 9_007_199_254_740_990],
  ] as const) {
    observer.completed(outcome([], [checkpoint(at)]), range(0, 10, tip(slot)));
    assert.deepEqual(observer.status(), {state: "ok", lagSlots: lag, lastCheckpointAt: null}, `${at} to ${slot}`);
  }
});

test("a missing or unusable tip turns a known lag into unknown and leaves the state alone", () => {
  const invalid: readonly (readonly [string, unknown])[] = [
    ["no tip", undefined], ["null tip", null], ["empty chain", {chain: "", slot: 107}],
    ["numeric chain", {chain: 7, slot: 107}], ["no chain", {slot: 107}], ["no slot", {chain: CHAIN}],
    ["negative slot", tip(-1)], ["fraction", tip(107.5)], ["NaN", tip(Number.NaN)], ["Infinity", tip(Infinity)],
    ["first unsafe integer", tip(Number.MAX_SAFE_INTEGER + 1)],
    ["numeric text", {chain: CHAIN, slot: "107"}], ["bigint", {chain: CHAIN, slot: 107n}],
    ["throwing slot", {chain: CHAIN, get slot() { throw new Error("synthetic tip failure"); }}],
  ];
  // The odd chains exist as checkpoints too, so only the check of the tip can refuse them.
  const checkpoints = [CHAIN, "", 7, undefined].map(chain => ({...checkpoint(100), chain}) as PipelineCheckpoint);
  for (const [name, observedTip] of invalid) {
    const {observer, logged} = harness();
    observer.checkpointed(1, 1);
    observer.completed(outcome([], checkpoints), range(100, 110, tip(107)));
    assert.deepEqual(observer.status(), {state: "ok", lagSlots: 7, lastCheckpointAt: CLOCK}, name);
    observer.completed(outcome([], checkpoints), {...range(100, 110), observedTip: observedTip as ObservedPipelineTip});
    assert.deepEqual(observer.status(), {state: "ok", lagSlots: null, lastCheckpointAt: CLOCK}, name);
    assert.deepEqual(logged.at(-1), ["info", "pipeline.end"], name);
  }
});

test("a failure is degraded with unknown lag from every state and keeps the last checkpoint time", () => {
  const bad = record("quarantined", 105);
  const starts: readonly (readonly [PipelineHealth, (observer: PipelineObserver) => void])[] = [
    [UNKNOWN, () => undefined],
    [{state: "ok", lagSlots: 7, lastCheckpointAt: CLOCK}, observer => {
      observer.checkpointed(1, 1);
      observer.completed(outcome([], [checkpoint(100)]), range(100, 110, tip(107)));
    }],
    [{state: "degraded", lagSlots: 7, lastCheckpointAt: null}, observer =>
      observer.completed(outcome([bad], [checkpoint(100)]), range(100, 110, tip(107)))],
  ];
  for (const [start, reach] of starts) {
    const {observer, clock, logged, measured} = harness();
    reach(observer);
    assert.deepEqual(observer.status(), start);
    const reads = clock.reads;
    const failed = {state: "degraded", lagSlots: null, lastCheckpointAt: start.lastCheckpointAt};
    for (let repeat = 0; repeat < 2; repeat++) {
      observer.failed();
      assert.deepEqual(observer.status(), failed);
      assert.deepEqual(measured.at(-1), ["failed", 1]);
      assert.deepEqual(logged.at(-1), ["error", "pipeline.failure", {stage: "failed", count: 1}]);
    }
    assert.equal(clock.reads, reads, "a failure is not a checkpoint");
    // Only a completed run clears a failure.
    observer.checkpointed(0, 1);
    assert.deepEqual(observer.status(), failed);
    observer.completed(outcome([]), range(100, 110));
    assert.deepEqual(observer.status(), {...failed, state: "ok"});
  }
});

test("observePipeline runs the action once, synchronously, and swallows whatever it throws", () => {
  const thrown = [new Error("synthetic failure"), "synthetic text", undefined, null, Promise.resolve()];
  for (const value of thrown) {
    let calls = 0;
    assert.equal(observePipeline(() => { calls++; throw value; }), undefined);
    assert.equal(calls, 1);
  }
  for (const value of [undefined, 1, {then: "not a function"}, Promise.resolve(1)]) {
    let calls = 0;
    assert.equal(observePipeline(() => { calls++; return value; }), undefined);
    assert.equal(calls, 1);
  }
});

test("observePipeline swallows early and late rejections without waiting for the action", async t => {
  const {reasons, turn} = unhandledRejections(t);
  let rejectLate: (reason: Error) => void = () => assert.fail("the promise has not been created");
  const late = new Promise<never>((_, reject) => { rejectLate = reject; });
  const actions: readonly (() => unknown)[] = [
    async () => { throw new Error("synthetic async failure"); },
    () => Promise.reject(new Error("synthetic rejection")),
    () => Promise.reject(undefined),
    () => ({then: (_: unknown, reject: (reason: Error) => void) => reject(new Error("synthetic thenable rejection"))}),
    () => ({then: () => { throw new Error("synthetic thenable failure"); }}),
    () => ({get then() { throw new Error("synthetic getter failure"); }}),
    () => late,
    () => new Promise(() => undefined),
  ];
  for (const action of actions) assert.equal(observePipeline(action), undefined);
  await turn();
  rejectLate(new Error("synthetic late rejection"));
  await turn();
  assert.deepEqual(reasons, []);
});

test("health is the same whether the logger and the metrics work, throw or reject", async t => {
  const {reasons, turn} = unhandledRejections(t);
  const sinks: readonly (readonly [string, () => unknown])[] = [
    ["working", () => undefined],
    ["throwing", () => { throw new Error("synthetic sink failure"); }],
    ["rejecting", () => Promise.reject(new Error("synthetic sink rejection"))],
  ];
  for (const [name, sink] of sinks) {
    const calls = {log: 0, metric: 0};
    const observer = new PipelineObserver({
      logger: {log: () => { calls.log++; return sink() as void; }},
      metrics: {...createObservabilityMetrics(), pipeline: () => { calls.metric++; return sink() as void; }},
      now: () => CLOCK,
    });
    const checkpoints = [checkpoint(100)];
    const steps: readonly (readonly [() => void, PipelineHealth])[] = [
      [() => observer.started(), UNKNOWN],
      [() => observer.stage("source", 1), UNKNOWN],
      [() => observer.checkpointed(1, 1), {state: "unknown", lagSlots: null, lastCheckpointAt: CLOCK}],
      [() => observer.completed(outcome([], checkpoints), range(100, 110, tip(107))), {state: "ok", lagSlots: 7, lastCheckpointAt: CLOCK}],
      [() => observer.failed(), {state: "degraded", lagSlots: null, lastCheckpointAt: CLOCK}],
      [() => observer.completed(outcome([record("quarantined", 105)], checkpoints), range(100, 110, tip(108))),
        {state: "degraded", lagSlots: 8, lastCheckpointAt: CLOCK}],
    ];
    for (const [index, [step, expected]] of steps.entries()) {
      step();
      assert.deepEqual(observer.status(), expected, `${name} sinks, step ${index}`);
    }
    // Each step logs once. Only the stage, the advance and the failure are counted.
    assert.deepEqual(calls, {log: 6, metric: 3}, name);
  }
  await turn();
  assert.deepEqual(reasons, []);
});
