import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger, createObservabilityMetrics, currentRequestId, newRequestId, withRequestId } from "@bark/telemetry";
import {
  createProgramRegistry, emptyPipelineState, FilePipelineStore, PipelineObserver,
  ProjectionPipelineFeed, runPipeline, type PipelineState, type PipelineStore,
} from "../src/index.js";
import { fixture, key, PUMP, PUMP_MINT, pumpCurve } from "./fixtures/replay.synthetic.js";

const registry = createProgramRegistry();
const sourceId = "synthetic-private-source";
const options = {sourceId, from: 100, to: 110};
const valid = fixture("synthetic-private-occurrence", 101, pumpCurve(), {commitment: "finalized"});
const invalid = {...fixture("synthetic-private-quarantine", 102, pumpCurve(), {commitment: "finalized"}),
  payload: {synthetic: true, message: "synthetic confidential body"}};
const unknown = {...fixture("synthetic-unknown-occurrence", 103, pumpCurve(), {commitment: "finalized"}),
  programId: key(45)};

class MemoryStore implements PipelineStore {
  private state = emptyPipelineState();
  saves = 0;
  failOn: number | null = null;
  load(): PipelineState { return structuredClone(this.state); }
  save(state: PipelineState): void {
    if (++this.saves === this.failOn) throw new Error("synthetic private disk diagnostics");
    this.state = structuredClone(state);
  }
}
function capture(now: () => number = () => 1_800_000_000_000) {
  const lines: string[] = [];
  const metrics = createObservabilityMetrics();
  const logger = createLogger("projection", {sink: line => lines.push(line), now});
  const observer = new PipelineObserver({logger, metrics, now});
  return {lines, metrics, observer};
}
type Record = {requestId: string; event: string; fields: {stage?: string; count?: number; venue?: string; checkpointCount?: number}};
const records = (lines: string[]): Record[] => lines.map(line => JSON.parse(line) as Record);

test("pipeline aggregates stages, quarantine, and checkpoints under the active trace without source or payload labels", () => {
  const {observer, metrics, lines} = capture();
  const requestId = newRequestId();
  const disk = new MemoryStore();
  const source = {synthetic: true as const, read: () => {
    assert.equal(currentRequestId(), requestId);
    return [valid, valid, invalid, unknown];
  }};
  const result = withRequestId(requestId, () => runPipeline(source, disk, registry, {...options, telemetry: observer}));
  assert.equal(currentRequestId(), null);
  assert.equal(result.records.length, 3);
  const seen = records(lines);
  assert.equal(seen[0]?.event, "pipeline.start");
  assert.equal(seen.at(-1)?.event, "pipeline.end");
  assert.ok(seen.every(row => row.requestId === requestId));
  assert.ok(seen.some(row => row.event === "pipeline.quarantine" && row.fields.count === 1 && row.fields.venue === "pumpfun"));
  assert.ok(seen.some(row => row.event === "pipeline.checkpoint" && row.fields.count === 2 && row.fields.checkpointCount === 2));
  const exposition = metrics.exposition();
  for (const [stage, venue, count] of [
    ["source", "all", 4], ["deduplicated", "all", 1], ["decoded", "pumpfun", 1],
    ["quarantined", "pumpfun", 1], ["unknown-program", "unknown", 1], ["persisted", "all", 3],
    ["checkpointed", "all", 2], ["projected", "all", 1],
  ] as const) {
    assert.ok(exposition.includes(`bark_pipeline_events_total{stage="${stage}",venue="${venue}"} ${count}\n`));
  }
  for (const sensitive of [sourceId, PUMP, PUMP_MINT, unknown.programId, valid.signature, invalid.signature, invalid.payload.message, valid.projectId]) {
    assert.equal(lines.join("\n").includes(sensitive), false);
    assert.equal(exposition.includes(sensitive), false);
  }
  assert.deepEqual(observer.status(), {state: "degraded", lagSlots: null, lastCheckpointAt: 1_800_000_000_000});
});

test("health observations retain real checkpoint advance time, never infer lag from requested slots or replay", () => {
  let now = 10_000;
  const {observer, lines} = capture(() => now);
  const disk = new MemoryStore();
  const feed = new ProjectionPipelineFeed(disk, registry, observer);
  assert.deepEqual(feed.status(), {state: "unknown", lagSlots: null, lastCheckpointAt: null});
  const source = {synthetic: true as const, read: () => [valid]};
  const tip = {chain: valid.chain, slot: 107};
  let publicationTrace: string | null = null;
  feed.subscribe(() => { publicationTrace = currentRequestId(); });
  feed.run(source, {...options, observedTip: tip});
  assert.deepEqual(feed.status(), {state: "ok", lagSlots: 6, lastCheckpointAt: 10_000});
  assert.equal(publicationTrace, records(lines)[0]?.requestId);
  assert.ok(publicationTrace !== null);
  now = 20_000;
  feed.run(source, {...options, observedTip: {...tip, slot: 108}});
  assert.deepEqual(feed.status(), {state: "ok", lagSlots: 7, lastCheckpointAt: 10_000});
  feed.run(source, {...options, observedTip: {...tip, slot: 90}});
  assert.equal(feed.status().lagSlots, null, "contradictory tip is not zero lag");
  feed.run(source, {...options, observedTip: {...tip, chain: "synthetic-other-chain"}});
  assert.equal(feed.status().lagSlots, null, "a different chain does not supply matching tip evidence");
  feed.run(source, options);
  assert.equal(feed.status().lagSlots, null);
  feed.replay();
  assert.equal(feed.status().lastCheckpointAt, 10_000);
  const restarted = capture(() => now).observer;
  runPipeline(source, disk, registry, {...options, observedTip: tip, telemetry: restarted});
  assert.deepEqual(restarted.status(), {state: "ok", lagSlots: 6, lastCheckpointAt: null});
});

test("failed checkpoint write reports the persisted stage but no checkpoint advance, then retry reports the real advance", () => {
  let now = 10_000;
  const {observer, lines, metrics} = capture(() => now);
  const disk = new MemoryStore();
  disk.failOn = 2;
  const source = {synthetic: true as const, read: () => [valid]};
  const requestId = newRequestId();
  const observedTip = {chain: valid.chain, slot: 109};
  const run = () => runPipeline(source, disk, registry, {...options, telemetry: observer, observedTip});
  assert.throws(() => withRequestId(requestId, run), /synthetic private disk diagnostics/);
  assert.equal(disk.load().records.length, 1);
  assert.equal(disk.load().checkpoints.length, 0);
  assert.deepEqual(observer.status(), {state: "degraded", lagSlots: null, lastCheckpointAt: null});
  assert.ok(metrics.exposition().includes('bark_pipeline_events_total{stage="persisted",venue="all"} 1\n'));
  assert.ok(metrics.exposition().includes('bark_pipeline_events_total{stage="failed",venue="all"} 1\n'));
  assert.equal(metrics.exposition().includes('stage="checkpointed"'), false);
  assert.equal(records(lines).some(row => row.event === "pipeline.checkpoint"), false);
  assert.equal(records(lines).at(-1)?.event, "pipeline.failure");
  assert.ok(records(lines).every(row => row.requestId === requestId));
  assert.equal(lines.join("\n").includes("synthetic private disk diagnostics"), false);
  now = 20_000;
  disk.failOn = null;
  run();
  assert.equal(disk.load().checkpoints.length, 1);
  assert.deepEqual(observer.status(), {state: "ok", lagSlots: 8, lastCheckpointAt: 20_000});
  assert.ok(metrics.exposition().includes('bark_pipeline_events_total{stage="persisted",venue="all"} 1\n'));
  assert.ok(metrics.exposition().includes('bark_pipeline_events_total{stage="checkpointed",venue="all"} 1\n'));
});

test("throwing observers cannot change durable pipeline processing or invent a checkpoint time", () => {
  const broken = () => { throw new Error("synthetic diagnostic observer failure"); };
  const observer = new PipelineObserver({
    logger: {log: broken}, metrics: {...createObservabilityMetrics(), pipeline: broken}, now: broken,
  });
  const disk = new MemoryStore();
  const result = runPipeline({synthetic: true, read: () => [valid]}, disk, registry, {...options, telemetry: observer});
  assert.equal(result.records.length, 1);
  assert.equal(disk.load().checkpoints.length, 1);
  assert.deepEqual(observer.status(), {state: "ok", lagSlots: null, lastCheckpointAt: null});
});

test("pipeline store reports observed I/O failure, poisoning, recovery without paths or exception text", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-store-observability-"));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const path = join(dir, "synthetic-private-blocker");
  writeFileSync(path, "synthetic private disk bytes");
  const lines: string[] = [];
  const metrics = createObservabilityMetrics();
  const logger = createLogger("pipeline-store", {sink: line => lines.push(line)});
  const disk = new FilePipelineStore(path, {logger, metrics});
  assert.equal(disk.healthState(), "unknown");
  const trace = newRequestId();
  withRequestId(trace, () => {
    assert.throws(() => disk.load());
    assert.equal(disk.healthState(), "degraded");
    assert.throws(() => disk.save(emptyPipelineState()));
    assert.equal(disk.healthState(), "degraded");
    rmSync(path);
    mkdirSync(path);
    disk.save(emptyPipelineState());
    assert.equal(disk.healthState(), "ok");
    const original = readFileSync(disk.path);
    writeFileSync(disk.path, "synthetic private corrupt snapshot");
    assert.throws(() => disk.load(), /invalid pipeline snapshot header/i);
    assert.equal(disk.healthState(), "degraded");
    writeFileSync(disk.path, original);
    assert.deepEqual(disk.load(), emptyPipelineState());
    assert.equal(disk.healthState(), "ok");
  });
  assert.deepEqual(records(lines).map(row => row.event),
    ["store.read_failed", "store.write_failed", "store.recovered", "store.poisoned", "store.recovered"]);
  assert.ok(records(lines).every(row => row.requestId === trace));
  for (const secret of [path, disk.path, "synthetic private disk bytes", "synthetic private corrupt snapshot", "Invalid pipeline snapshot header"]) {
    assert.equal(lines.join("\n").includes(secret), false);
    assert.equal(metrics.exposition().includes(secret), false);
  }
  for (const [event, count] of [["read-failed", 1], ["write-failed", 1], ["poisoned", 1], ["recovered", 2]] as const) {
    assert.ok(metrics.exposition().includes(`bark_store_events_total{store="pipeline",event="${event}"} ${count}\n`));
  }
});

test("pipeline store absence remains unknown and telemetry failure cannot hide actual persistence outcome", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-store-observability-"));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const broken = () => { throw new Error("synthetic broken diagnostics"); };
  const disk = new FilePipelineStore(join(dir, "empty"), {
    logger: {log: broken}, metrics: {...createObservabilityMetrics(), store: broken},
  });
  assert.deepEqual(disk.load(), emptyPipelineState());
  assert.equal(disk.healthState(), "unknown");
  disk.save(emptyPipelineState());
  assert.equal(disk.healthState(), "ok");
  writeFileSync(disk.path, "synthetic invalid snapshot");
  assert.throws(() => disk.load(), /invalid pipeline snapshot header/i);
  assert.equal(disk.healthState(), "degraded");
});
