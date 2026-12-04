import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  buildHoldoutResults, createHoldoutSplits, parseHoldoutLabels, renderSplitIds, sha256,
  validateEvalProtocol, HOLDOUT_DETECTORS, type HoldoutLabel,
} from "../src/index.js";
import { readSignalCache } from "../src/signal-cache.js";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const protocolFile = "config/eval-protocol.json";
const splitFile = "data/eval/split-ids.json";
const markdownFile = "docs/eval/holdout-2026-12-04.md";
const machineFile = "docs/eval/holdout-latest.json";
const protocol = validateEvalProtocol(JSON.parse(read(protocolFile)));

function syntheticLabel(
  id: string, verdict: HoldoutLabel["verdict"], launchSlot: number | null,
  cohort: HoldoutLabel["cohort"] = "promoted feeds",
): HoldoutLabel & { synthetic: true } {
  return { id: "synthetic-" + id, verdict, launchSlot, cohort, synthetic: true };
}

test("frozen eval protocol validates snapshots, method, seed, classes and exclusion policy", () => {
  assert.equal(protocol.split.temporal, "launch-slot");
  assert.equal(protocol.split.stratified, "verdict-and-source");
  assert.deepEqual(protocol.binary, { positive: "rug", negative: "survivor", exclude: ["unclear"] });
  for (const object of [protocol, protocol.split, protocol.labelFile, protocol.signalCache,
    protocol.threshold, protocol.binary, protocol.binary.exclude, protocol.labelClasses]) {
    assert.ok(Object.isFrozen(object));
  }
  const bad = [
    { ...protocol, version: 2 },
    { ...protocol, reportDate: "2026-02-30" },
    { ...protocol, unexpected: true },
    { ...protocol, labelFile: { ...protocol.labelFile, commit: "latest" } },
    { ...protocol, labelFile: { ...protocol.labelFile, path: "../labels.jsonl" } },
    { ...protocol, signalCache: { ...protocol.signalCache, sha256: "missing" } },
    { ...protocol, split: { ...protocol.split, seed: -1 } },
    { ...protocol, split: { ...protocol.split, seed: 1.2 } },
    { ...protocol, split: { ...protocol.split, trainFraction: 1 } },
    { ...protocol, split: { ...protocol.split, trainFraction: NaN } },
    { ...protocol, split: { ...protocol.split, temporal: "labelledAt" } },
    { ...protocol, split: { ...protocol.split, missingLaunchSlot: "use-capture-time" } },
    { ...protocol, split: { ...protocol.split, stratified: "score" } },
    { ...protocol, binary: { ...protocol.binary, exclude: [] } },
    { ...protocol, labelClasses: ["rug", "survivor"] },
    { ...protocol, threshold: { ...protocol.threshold, minPrecision: -1 } },
    { ...protocol, threshold: { ...protocol.threshold, method: "test-max-f1" } },
    { ...protocol, calibration: "calibrated" },
  ];
  for (const invalid of bad) assert.throws(() => validateEvalProtocol(invalid), /invalid eval protocol/);
});

test("split labels use explicit launch slots only; outcome timestamps never fill the gap", () => {
  const raw = {
    synthetic: true, mint: "synthetic-mint-not-a-chain-address-01", verdict: "rug",
    verifier: "dexscreener-structured-capture", labelledAt: "2026-11-20T22:30:42Z",
    notes: "synthetic example only", evidence: [], capturedAt: 1795461105,
  };
  assert.equal(parseHoldoutLabels(JSON.stringify(raw))[0].launchSlot, null);
  assert.equal(parseHoldoutLabels(JSON.stringify({ ...raw, launchSlot: 42 }))[0].launchSlot, 42);
  for (const malformed of [-1, "42", 2.5]) {
    assert.throws(() => parseHoldoutLabels(JSON.stringify({ ...raw, launchSlot: malformed })), /launch slot/);
  }
  const duplicate = [raw, raw].map(row => JSON.stringify(row)).join("\n");
  assert.throws(() => parseHoldoutLabels(duplicate), /already labelled/);
});

test("temporal split is strict by launch slot, groups ties and excludes missing slots", () => {
  const labels = [
    syntheticLabel("late", "rug", 50),
    syntheticLabel("a", "rug", 10),
    syntheticLabel("b", "survivor", 20),
    syntheticLabel("c", "unclear", 20),
    syntheticLabel("unknown", "rug", null),
  ];
  const splits = createHoldoutSplits(labels, protocol);
  assert.deepEqual(splits.temporal, {
    train: ["synthetic-a", "synthetic-b", "synthetic-c"],
    test: ["synthetic-late"], excluded: ["synthetic-unknown"],
  });
  assert.deepEqual(createHoldoutSplits([...labels].reverse(), protocol), splits);
  const tied = [syntheticLabel("x", "rug", 10), syntheticLabel("y", "rug", 10)];
  assert.deepEqual(createHoldoutSplits(tied, protocol).temporal, {
    train: [], test: [], excluded: ["synthetic-x", "synthetic-y"],
  });
  assert.throws(() => createHoldoutSplits([tied[0], tied[0]], protocol), /duplicate/);
});

test("seeded stratification is deterministic and partitions each verdict/source stratum", () => {
  const labels: HoldoutLabel[] = [];
  for (const verdict of protocol.labelClasses) {
    for (const cohort of ["promoted feeds", "Boop sample"] as const) {
      for (let i = 0; i < 10; i += 1) labels.push(syntheticLabel(verdict + cohort + i, verdict, null, cohort));
    }
  }
  const { stratified } = createHoldoutSplits(labels, protocol);
  assert.deepEqual(createHoldoutSplits([...labels].reverse(), protocol).stratified, stratified);
  const differentSeed = validateEvalProtocol({ ...protocol, split: { ...protocol.split, seed: protocol.split.seed + 1 } });
  assert.notDeepEqual(createHoldoutSplits(labels, differentSeed).stratified, stratified);
  assert.equal(stratified.train.length, 42);
  assert.equal(stratified.test.length, 18);
  assert.equal(stratified.excluded.length, 0);
  assert.deepEqual([...stratified.train, ...stratified.test].sort(), labels.map(row => row.id).sort());
  for (const verdict of protocol.labelClasses) {
    for (const cohort of ["promoted feeds", "Boop sample"] as const) {
      const group = labels.filter(row => row.verdict === verdict && row.cohort === cohort);
      assert.equal(group.filter(row => stratified.train.includes(row.id)).length, 7);
    }
  }
});

test("committed protocol, label bytes, signal bytes and derived split IDs are checksum-pinned", () => {
  // A deliberate new benchmark needs a new reviewed protocol/split, not a silent reroll.
  assert.equal(sha256(read(protocolFile)), "d3d707c4085cd5483ca1d2ed0ba9ef29cf3af8e09dc3cee90e6cea87fe5d4e1d");
  assert.equal(sha256(read(protocol.labelFile.path)), protocol.labelFile.sha256);
  assert.equal(sha256(read(protocol.signalCache.path)), protocol.signalCache.sha256);
  const labels = parseHoldoutLabels(read(protocol.labelFile.path));
  const bytes = read(splitFile);
  assert.equal(sha256(bytes), "27a1c1f145475e122500d6d504961b5334cc4d68473f3a745969c77874f5fb50");
  assert.equal(renderSplitIds(createHoldoutSplits(labels, protocol)), bytes);
  const split = JSON.parse(bytes);
  assert.deepEqual(split.temporal.train, []);
  assert.deepEqual(split.temporal.test, []);
  assert.deepEqual(split.temporal.excluded, labels.map(row => row.id).sort());
});

test("holder holdout excludes unclear and missing observations without inventing scores", () => {
  const rows = [
    syntheticLabel("p1", "rug", 1), syntheticLabel("n1", "survivor", 2),
    syntheticLabel("u1", "unclear", 3), syntheticLabel("p2", "rug", 4),
    syntheticLabel("n2", "survivor", 5), syntheticLabel("missing", "survivor", 6),
  ];
  const signals = readSignalCache(rows.slice(0, 5).map(row => JSON.stringify({
    synthetic: true, mint: row.id, share: row.verdict === "survivor" ? .1 : .9,
    owners: row.verdict === "survivor" ? 100 : 10,
  })).join("\n"));
  const split = createHoldoutSplits(rows, protocol);
  const result = buildHoldoutResults(rows, split, signals, protocol);
  assert.deepEqual(result.coverage, {
    labels: { total: 6, rug: 2, unclear: 1, survivor: 3 }, unclearExcluded: 1,
    scored: { total: 4, rug: 2, unclear: 0, survivor: 2 },
    missingSignals: { total: 1, rug: 0, unclear: 0, survivor: 1 },
  });
  for (const partition of Object.values(result.splits)) {
    for (const detector of partition.detectors) {
      assert.equal(detector.calibration, "not-calibrated");
      if (detector.metrics !== null) {
        assert.equal(Object.values(detector.metrics.matrix).reduce((a, b) => a + b, 0), partition.test.scored.total);
      }
    }
  }
  assert.throws(() => buildHoldoutResults(rows, {
    ...split, temporal: { train: split.temporal.train, test: split.temporal.train, excluded: split.temporal.excluded },
  }, signals, protocol), /disjoint complete/);
});

test("evaluation adapters preserve raw share, monotone owner count and fixed legacy union", () => {
  const [share, owners, union] = HOLDOUT_DETECTORS;
  const record = { synthetic: true, mint: "synthetic-mint", share: .3, owners: 50 };
  assert.equal(share.score(record), .3);
  assert.ok(owners.score({ ...record, owners: 49 }) > owners.score(record));
  assert.equal(union.score(record), 1);
  assert.equal(union.score({ ...record, share: .2999 }), 0);
  assert.equal(union.score({ ...record, share: .2999, owners: 49 }), 1);
});

test("holdout --check reproduces both committed reports offline and is read-only", () => {
  const script = join(ROOT, "scripts/eval-holdout.mjs");
  const before = [protocolFile, splitFile, markdownFile, machineFile].map(read);
  const run = spawnSync(process.execPath, [script, "--check"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /reproduces/);
  assert.deepEqual([protocolFile, splitFile, markdownFile, machineFile].map(read), before);
  const report = JSON.parse(read(machineFile));
  assert.equal(report.missingLaunchSlots, 282);
  assert.equal(report.splits.temporal.detectors.every((d: { metrics: unknown }) => d.metrics === null), true);
  assert.match(read(markdownFile), /not a production accuracy claim/);
  assert.match(read(markdownFile), /not-calibrated/);
});

test("holdout check fails on corrupt inputs, split or either report without repairing them", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "bark-holdout-check-"));
  try {
    const paths = [protocolFile, protocol.labelFile.path, protocol.signalCache.path, splitFile, markdownFile, machineFile];
    for (const path of paths) {
      mkdirSync(dirname(join(scratch, path)), { recursive: true });
      writeFileSync(join(scratch, path), read(path), "utf8");
    }
    const { runHoldout } = await import(new URL("../../../../scripts/eval-holdout.mjs", import.meta.url).href);
    assert.match(runHoldout(scratch, "check"), /reproduces/);
    for (const path of paths) {
      const altered = read(path) + "\n";
      writeFileSync(join(scratch, path), altered, "utf8");
      assert.throws(() => runHoldout(scratch, "check"), /checksum mismatch|artifact mismatch/);
      assert.equal(readFileSync(join(scratch, path), "utf8"), altered);
      writeFileSync(join(scratch, path), read(path), "utf8");
    }
    assert.throws(() => runHoldout(scratch, "init-split"), /EEXIST/);
    assert.equal(readFileSync(join(scratch, splitFile), "utf8"), read(splitFile));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("independent report writers reproduce both committed hashes with the frozen seed and corpus", async t => {
  const scratch = mkdtempSync(join(tmpdir(), "bark-holdout-reproduce-"));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const { runHoldout } = await import(new URL("../../../../scripts/eval-holdout.mjs", import.meta.url).href);
  const inputs = [protocolFile, protocol.labelFile.path, protocol.signalCache.path];
  const hashes = [];
  for (const run of ["first", "second"]) {
    const root = join(scratch, run);
    for (const path of inputs) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), read(path), "utf8");
    }
    // Initialize from the original inputs, rather than copying the derived split or reports.
    runHoldout(root, "init-split");
    runHoldout(root, "write");
    runHoldout(root, "check");
    const paths = [splitFile, markdownFile, machineFile];
    hashes.push(paths.map(path => sha256(readFileSync(join(root, path)))));
    assert.deepEqual(hashes.at(-1), paths.map(path => sha256(read(path))));
  }
  assert.deepEqual(hashes[0], hashes[1]);
});

test("fixed holdout membership isolates training decisions from changed test observations", () => {
  const labels = Array.from({ length: 20 }, (_, i) => syntheticLabel(
    String(i), i % 2 === 0 ? "rug" : "survivor", i,
  ));
  const splits = createHoldoutSplits(labels, protocol);
  const cache = readSignalCache(labels.map(row => JSON.stringify({
    synthetic: true, mint: row.id, share: row.verdict === "rug" ? .8 : .2,
    owners: row.verdict === "rug" ? 10 : 100,
  })).join("\n"));
  const baseline = buildHoldoutResults(labels, splits, cache, protocol);
  for (const name of ["temporal", "stratified"] as const) {
    const partition = splits[name];
    assert.ok(partition.train.length > 0);
    assert.ok(partition.test.length > 0);
    const trainingIds = new Set(partition.train);
    const testIds = new Set(partition.test);
    assert.ok(partition.test.every(id => !trainingIds.has(id)));
    // Keep the frozen IDs, as the report runner does. Flip only held-out
    // features (not the training observations or the allocation protocol).
    const changed = new Map(cache);
    for (const id of testIds) {
      const row = cache.get(id)!;
      changed.set(id, { ...row, share: 1 - row.share, owners: row.owners === 10 ? 100 : 10 });
    }
    const alternate = buildHoldoutResults(labels, splits, changed, protocol).splits[name];
    const original = baseline.splits[name];
    assert.deepEqual(alternate.train, original.train);
    assert.deepEqual(alternate.detectors.map(d => [d.id, d.threshold, d.thresholdStatus]),
      original.detectors.map(d => [d.id, d.threshold, d.thresholdStatus]));
    assert.ok(original.detectors.every(d => d.thresholdStatus === "selected"));
    assert.ok(original.detectors.every(d => d.metrics?.balancedAccuracy.value === 1));
    assert.ok(alternate.detectors.every(d => d.metrics?.balancedAccuracy.value === 0));
  }
});
