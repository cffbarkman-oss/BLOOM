import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyPipelineState, FilePipelineStore, FixtureReplaySource,
  parseProgramRegistry, runPipeline, type PipelineState, type PipelineStore } from "../src/index.js";
import { fixture, pumpCurve } from "./fixtures/replay.synthetic.js";

function directory(t: { after(fn: () => void): void }): string {
  const path = mkdtempSync(join(tmpdir(), "bark-pipeline-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

test("pipeline store loads an absent directory without creating it and ignores unpublished temp files", t => {
  const path = join(directory(t), "new", "nested");
  const store = new FilePipelineStore(path);
  assert.deepEqual(store.load(), emptyPipelineState());
  assert.equal(existsSync(path), false);
  store.save(emptyPipelineState());
  assert.equal(existsSync(store.path), true);
  writeFileSync(join(path, ".pipeline-state-orphan.tmp"), "incomplete snapshot");
  assert.deepEqual(new FilePipelineStore(path).load(), emptyPipelineState());
});

test("pipeline store rejects corrupt existing snapshots rather than restarting with an empty checkpoint", t => {
  const store = new FilePipelineStore(directory(t));
  store.save(emptyPipelineState());
  const bytes = readFileSync(store.path);
  const corrupt = Buffer.from(bytes);
  corrupt[corrupt.length - 1] ^= 1;
  writeFileSync(store.path, corrupt);
  assert.throws(() => store.load(), /checksum mismatch/);
  writeFileSync(store.path, bytes.subarray(0, 8));
  assert.throws(() => store.load(), /invalid pipeline snapshot header/i);
});

test("pipeline store rejects invalid replacements without changing the last durable snapshot", t => {
  const store = new FilePipelineStore(directory(t));
  store.save(emptyPipelineState());
  const original = readFileSync(store.path);
  assert.throws(() => store.save({ ...emptyPipelineState(), version: 2 } as unknown as PipelineState));
  assert.deepEqual(readFileSync(store.path), original);
  assert.deepEqual(store.load(), emptyPipelineState());
});

test("pipeline durable events survive an interruption before checkpoint save and replay preserves exact bigint", t => {
  const dir = directory(t);
  const disk = new FilePipelineStore(dir);
  const registry = parseProgramRegistry(JSON.parse(readFileSync(
    new URL("../../../../config/programs.json", import.meta.url), "utf8")));
  const source = new FixtureReplaySource([
    fixture("store-curve", 10, pumpCurve(), { commitment: "finalized" }),
    fixture("store-trade", 11, { type: "trade", baseSize: 9007199254740993n, quoteSize: 17n }, { commitment: "finalized" }),
  ]);
  const options = { sourceId: "store-fixtures", from: 10, to: 11 };
  let saves = 0;
  const crash: PipelineStore = {
    load: () => disk.load(),
    save: state => {
      if (++saves === 2) throw new Error("simulated crash before checkpoint save");
      disk.save(state);
    },
  };
  assert.throws(() => runPipeline(source, crash, registry, options), /simulated crash/);
  const restarted = new FilePipelineStore(dir);
  const partial = restarted.load();
  assert.equal(partial.records.length, 2);
  assert.equal(partial.checkpoints.length, 0);
  runPipeline(source, restarted, registry, options);
  const completed = new FilePipelineStore(dir).load();
  assert.equal(completed.records.length, 2);
  assert.equal(completed.checkpoints.length, 1);
  const row = completed.records.find(record => record.status === "decoded" && record.event.payload.type === "trade");
  assert.ok(row && row.status === "decoded");
  const trade = row.event.payload;
  assert.equal(trade.type, "trade");
  if (trade.type !== "trade") assert.fail("Expected persisted trade");
  assert.equal(trade.baseSize, 9007199254740993n);
  assert.equal(trade.quoteSize, 17n);
  runPipeline(source, new FilePipelineStore(dir), registry, options);
  assert.deepEqual(new FilePipelineStore(dir).load(), completed);
});
