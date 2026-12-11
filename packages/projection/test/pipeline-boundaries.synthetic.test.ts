import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  createProgramRegistry, FilePipelineStore, readPipeline, runPipeline,
} from "../src/index.js";
import {
  bridge, boundaryPoints, crashExitCode, durablePrefix, laterWindow, replayBridge,
  type CrashPoint,
} from "./fixtures/pipeline-boundaries.synthetic.js";
import { PUMP, PUMP_SWAP, fixture, pumpCurve } from "./fixtures/replay.synthetic.js";

const childModule = new URL("./fixtures/pipeline-boundaries.synthetic.js", import.meta.url).href;
const crash = (dir: string, at: CrashPoint) => {
  const result = spawnSync(process.execPath, ["--input-type=module", "--eval",
    `import { crashDuringBridge } from ${JSON.stringify(childModule)}; crashDuringBridge(process.argv[1], process.argv[2]);`, dir, at],
    { env: {}, timeout: 15_000, encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.status, crashExitCode, `${at}: ${result.stderr}`);
  assert.equal(result.signal, null);
};

function prepare(dir: string) {
  durablePrefix(dir);
  laterWindow(dir);
  return readPipeline(new FilePipelineStore(dir), createProgramRegistry());
}

test("pipeline restart at durable boundaries", t => {
  const root = mkdtempSync(join(tmpdir(), "bark-pipeline-boundaries-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const registry = createProgramRegistry();
  const referenceDir = join(root, "reference");
  const before = prepare(referenceDir);
  assert.equal(before.records.length, 2);
  assert.equal(before.checkpoints[0]?.lastFinalizedSlot, 10);
  const initialCoverage = before.coverage.get("project-pump")!;
  assert.equal(initialCoverage.state, "observed");
  assert.ok(initialCoverage.value.gaps.some(gap => gap.from === 11 && gap.to === 13 && gap.reason === "unexamined-input-range"));
  const expected = replayBridge(referenceDir);
  const expectedState = new FilePipelineStore(referenceDir).load();
  assert.equal(expected.records.length, 2 + bridge.events.length);
  assert.deepEqual(expected.records.map(row => row.event.signature).sort(),
    ["boundary-prefix", "boundary-distant", ...bridge.events.map(row => row.signature)].sort());
  const trades = expected.projection.projects.get("project-pump")!.finalized.tradeHistory;
  assert.equal(trades.status, "observed");
  assert.deepEqual(trades.value.map(row => [row.value.baseSize, row.value.quoteSize]), [
    [9_007_199_254_740_994n, 21n], [9_007_199_254_740_993n, 17n],
  ]);
  assert.equal(expected.checkpoints.find(cp => cp.chain === "solana-localnet" && cp.programId === PUMP)?.lastFinalizedSlot, 20);
  assert.equal(expected.checkpoints.find(cp => cp.chain === "solana-devnet" && cp.programId === PUMP)?.lastFinalizedSlot, 13);
  assert.equal(expected.checkpoints.find(cp => cp.programId === PUMP_SWAP)?.lastFinalizedSlot, 13);
  const coverage = expected.coverage.get("project-pump")!;
  assert.equal(coverage.state, "observed");
  assert.equal(coverage.coverage.total, null);
  assert.equal(coverage.confidence, null);
  assert.ok(coverage.value.gaps.some(gap => gap.from === 12 && gap.to === 19 && gap.status === "unknown" && gap.reason === "no-observation" && gap.commitment === "finalized"));
  const bad = expected.coverage.get("quarantine-only")!;
  assert.equal(bad.state, "observed");
  assert.deepEqual(bad.value.decoderFailures, {
    "account-decode-failed": 1, "invalid-fixture-payload": 1,
    "trade-decode-failed": 1, "holder-decode-failed": 1,
  });
  assert.deepEqual(expected.records.filter(row => row.status === "quarantined").map(row => row.event.signature).sort(),
    ["boundary-bad-account", "boundary-bad-holders", "boundary-bad-payload", "boundary-bad-trade"]);
  for (const row of expected.records.filter(row => row.status === "quarantined")) {
    assert.deepEqual(row.event, bridge.events.find(event => event.signature === row.event.signature));
  }
  assert.equal(expected.projection.projects.has("quarantine-only"), false);

  for (const point of boundaryPoints) {
    const path = join(root, point);
    assert.deepEqual(prepare(path), before);
    crash(path, point);
    // A different process terminated at the boundary. Reconstruct via the actual
    // file-store reader, not its prior in-memory objects or acknowledged saves.
    const restart = new FilePipelineStore(path);
    const partial = restart.load();
    if (point === "before-record-save") {
      assert.equal(partial.records.length, before.records.length, point);
      assert.deepEqual(partial.checkpoints, before.checkpoints, point);
    } else {
      assert.deepEqual(partial.records, expectedState.records, point);
      const checkpointPublished = point === "after-checkpoint-save" || point === "before-result-read";
      assert.deepEqual(partial.checkpoints, checkpointPublished ? expectedState.checkpoints : before.checkpoints, point);
    }
    // Replay includes the same identities twice and in reverse arrival order.
    assert.deepEqual(replayBridge(path), expected, point);
    assert.deepEqual(new FilePipelineStore(path).load(), expectedState, point);
    assert.deepEqual(readPipeline(new FilePipelineStore(path), registry), expected, point);
    assert.deepEqual(replayBridge(path), expected, point);
  }
});

test("pipeline keeps its validated registry snapshot throughout a synthetic source read", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-pipeline-registry-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new FilePipelineStore(dir);
  const registry = new Map(createProgramRegistry());
  const options = { sourceId: "synthetic-registry", from: 100, to: 101 };
  runPipeline({ synthetic: true, read: () => [fixture("registry-prefix", 100, pumpCurve(), { commitment: "finalized" })] }, store, registry, options);
  const pinned = store.load().programs;
  const next = fixture("registry-next", 101, { type: "stage", stage: "published" }, { commitment: "finalized" });
  const source = { synthetic: true as const, read: () => {
    // Registry is a host-owned Map. A synchronous source callback can change it.
    registry.set(PUMP_SWAP, { ...registry.get(PUMP_SWAP)!, enabled: false });
    return [next];
  } };
  runPipeline(source, store, registry, options);
  assert.deepEqual(store.load().programs, pinned);
  assert.throws(() => readPipeline(store, registry), /registry differs/);
  assert.equal(readPipeline(store, createProgramRegistry()).records.length, 2);
});
