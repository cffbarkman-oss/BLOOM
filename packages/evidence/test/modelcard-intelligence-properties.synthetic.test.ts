import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import fc from "fast-check";
import {
  IntelReader, MODEL_CARDS, modelCardFor, parseModelCardHoldoutReport, readModelCardHoldoutReport,
  serializeBundle, type Evidence, type IntelOptions, type IntelProjection, type ProjectionObservation,
} from "../src/index.js";

const counts = fc.integer({ min: 0, max: 10_000 });
const cases = { numRuns: 200, seed: 51020 };
function sampleReport(tp: number, fp: number, tn: number, fn: number, unclear: number) {
  const ratio = (a: number, b: number) => b === 0 ? null : a / b;
  const recall = ratio(tp, tp + fn);
  const specificity = ratio(tn, tn + fp);
  const metric = (value: number | null) => ({ value, interval: value === null ? null : { low: 0, high: 1 } });
  const metrics = {
    matrix: { truePositives: tp, falsePositives: fp, trueNegatives: tn, falseNegatives: fn },
    precision: metric(ratio(tp, tp + fp)), recall: metric(recall), specificity: metric(specificity),
    balancedAccuracy: metric(recall === null || specificity === null ? null : (recall + specificity) / 2),
  };
  return {
    synthetic: true, reportDate: "2026-12-04", labels: {
      rug: tp + fn, survivor: tn + fp, unclear, total: tp + fp + tn + fn + unclear,
    },
    splits: {
      temporal: { detectors: [{ id: "share", thresholdStatus: "unavailable", threshold: null, metrics: null }] },
      stratified: { detectors: [{ id: "share", thresholdStatus: "selected", threshold: 0.5, metrics }] },
    },
  };
}

test("holdout report parser reproduces declared aggregate fields, nullable metrics and exact detector scope", () => {
  fc.assert(fc.property(counts, counts, counts, counts, counts, (tp, fp, tn, fn, unclear) => {
    const input = sampleReport(tp, fp, tn, fn, unclear);
    const report = parseModelCardHoldoutReport(input);
    assert.ok(report);
    assert.deepEqual(report.labels, input.labels);
    assert.equal(report.reference, "docs/eval/holdout-2026-12-04.md");
    assert.deepEqual(report.byDetector.share[0], { split: "temporal", thresholdStatus: "unavailable", threshold: null, metrics: null });
    assert.deepEqual(report.byDetector.share[1]?.metrics, input.splits.stratified.detectors[0]!.metrics);
    for (const detector of ["owners", "union"] as const) {
      assert.deepEqual(report.byDetector[detector].map(result => result.split), ["temporal", "stratified"]);
      assert.ok(report.byDetector[detector].every(result => result.metrics === null && result.thresholdStatus === "unavailable"));
    }
    assert.ok(Object.isFrozen(report.byDetector.share[1]?.metrics));
    input.labels.total += 1;
    assert.equal(report.labels.total, tp + fp + tn + fn + unclear);
  }), cases);
  const zero = parseModelCardHoldoutReport(sampleReport(0, 0, 0, 0, 0));
  assert.ok(zero);
  const metrics = zero.byDetector.share[1]!.metrics!;
  for (const metric of [metrics.precision, metrics.recall, metrics.specificity, metrics.balancedAccuracy])
    assert.deepEqual(metric, { value: null, interval: null });
});

test("holdout report parser refuses malformed domains and duplicate detector records", () => {
  fc.assert(fc.property(counts, counts, counts, counts, counts, (tp, fp, tn, fn, unclear) => {
    const input = sampleReport(tp, fp, tn, fn, unclear);
    const row = input.splits.stratified.detectors[0]!;
    const withRows = (detectors: unknown) => ({
      ...input, splits: { ...input.splits, stratified: { detectors } },
    });
    const replace = (replacement: unknown) => withRows([replacement]);
    const matrix = row.metrics.matrix;
    for (const malformed of [
      { ...input, labels: { ...input.labels, total: input.labels.total + 1 } },
      { ...input, labels: { ...input.labels, rug: -1 } },
      { ...input, labels: { ...input.labels, survivor: tn + 0.5 } },
      withRows(null), withRows([row, row]),
      replace({ ...row, id: "unknown-method" }),
      replace({ ...row, thresholdStatus: "pending" }),
      replace({ ...row, threshold: 1.1 }),
      replace({ ...row, thresholdStatus: "unavailable", threshold: null }),
      replace({ ...row, metrics: { ...row.metrics, matrix: { ...matrix, trueNegatives: tn + fp + 1 } } }),
      replace({ ...row, metrics: { ...row.metrics, matrix: { ...matrix, truePositives: NaN } } }),
      replace({ ...row, metrics: { ...row.metrics, recall: { value: -0.01, interval: { low: 0, high: 1 } } } }),
    ]) assert.equal(parseModelCardHoldoutReport(malformed), null);
  }), { ...cases, seed: 51021 });
  for (const malformed of [null, [], "report", {}, { ...sampleReport(1, 1, 1, 1, 1), reportDate: "2026-12-04".repeat(10_000) }]) {
    assert.equal(parseModelCardHoldoutReport(malformed), null);
  }
});

test("model card reader does not fabricate a report for malformed or truncated local files", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-holdout-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "holdout.synthetic.json");
  const input = JSON.stringify(sampleReport(1, 1, 1, 1, 0));
  for (const content of ["{", input.slice(0, -1), "[]"]) {
    writeFileSync(path, content);
    assert.equal(readModelCardHoldoutReport(pathToFileURL(path)), null);
    assert.equal(readFileSync(path, "utf8"), content);
  }
  writeFileSync(path, input);
  assert.deepEqual(readModelCardHoldoutReport(pathToFileURL(path)), parseModelCardHoldoutReport(JSON.parse(input)));
});

test("model card lookup is exact, and catalogued claims keep the unvalidated forecast boundary", () => {
  fc.assert(fc.property(fc.integer(), n => {
    assert.equal(modelCardFor("synthetic-method-" + n), null);
    for (const [method, card] of Object.entries(MODEL_CARDS)) {
      assert.equal(modelCardFor(method), card);
      assert.equal(card.detector, method);
      assert.equal(card.calibrationReference, null);
      assert.equal(card.heldOutValidated, false);
      assert.ok(Object.isFrozen(card));
    }
  }), { ...cases, seed: 51022 });
});

type Project = IntelProjection["projects"] extends ReadonlyMap<string, infer P> ? P : never;
type Track = Project["confirmed"];
const stamp = "2026-12-04T10:00:00.000Z";
const clock = Date.parse(stamp) / 1000;
const chain = "solana-localnet";
const observed = <T>(value: T): ProjectionObservation<T> => ({
  status: "observed", source: "synthetic-observer", observedAt: stamp, commitment: "confirmed", value,
});
const unknown = <T>(): ProjectionObservation<T> => ({
  status: "unknown", source: null, observedAt: null, commitment: "confirmed",
});
function track(mint: string, createdAt: number): Track {
  return {
    tokenId: observed({ chain, address: mint }), launch: observed({ creatorAddress: "synthetic-creator", createdAt }),
    stage: observed("published"), lastObservedActivity: unknown(),
    holderSnapshot: unknown(), curveId: observed("synthetic-curve"), curveProgramId: observed("synthetic-program"),
    poolId: unknown(), poolProgramId: unknown(), migrationTime: unknown(), swapState: unknown(), poolLinks: [],
  };
}
function options(projects: ReadonlyMap<string, Project>): IntelOptions {
  return { projection: { synthetic: true, projects }, chain, commitment: "confirmed" };
}
const project = (n: number, createdAt: number): Project => {
  const mint = "synthetic-mint-" + n;
  const confirmed = track(mint, createdAt);
  return {
    id: "synthetic-project-" + n,
    confirmed, finalized: { ...confirmed, tokenId: { status: "unknown", commitment: "finalized", source: null, observedAt: null },
      launch: { status: "unknown", commitment: "finalized", source: null, observedAt: null },
      curveId: unknown(), curveProgramId: unknown(), stage: unknown() },
  };
};

test("F14 intelligence boundary rejects non-synthetic input and invalid read scope", () => {
  const valid = options(new Map());
  assert.throws(() => new IntelReader({
    ...valid, projection: { ...valid.projection, synthetic: false as true },
  }), /Invalid synthetic intelligence scope/);
  assert.throws(() => new IntelReader({ ...valid, chain: "" }), /Invalid synthetic intelligence scope/);
  assert.throws(() => new IntelReader({ ...valid, commitment: "other" as "confirmed" }), /Invalid synthetic intelligence scope/);
  assert.throws(() => new IntelReader({ ...valid, historyMaximum: 201 }), RangeError);
  assert.throws(() => new IntelReader({ ...valid, historyMaximum: 0 }), RangeError);
});

test("intelligence snapshots are detached, scoped to chain and commitment, and select requested methods", () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 100 }), fc.integer({ min: 1, max: 86_400 }), fc.boolean(),
    (id, age, includeOtherMethod) => {
      const entry = project(id, clock - age);
      const projects = new Map([[entry.id, entry]]);
      const base = options(projects);
      const reader = new IntelReader(base);
      assert.equal(reader.chain, chain);
      assert.equal(reader.commitment, "confirmed");
      assert.equal(reader.historyMaximum, 3);
      const mint = "synthetic-mint-" + id;
      const selectedMethods = ["projection.venueFacts", ...(includeOtherMethod ? ["market-intel.assessRisk"] : [])];
      const bundle = reader.token(mint, clock, selectedMethods);
      assert.deepEqual(bundle.entries.map(row => row.method), includeOtherMethod
        ? ["market-intel.assessRisk", "projection.venueFacts"] : ["projection.venueFacts"]);
      const venue = bundle.entries.at(-1)!;
      assert.equal(venue.state, "observed");
      const values = venue.value as Record<string, Evidence<unknown>>;
      assert.equal(values.curve!.value, "synthetic-curve");
      assert.equal(values.curve!.source, "synthetic-observer");
      assert.equal(values.curve!.observedAt, clock);
      assert.deepEqual(values.curve!.coverage, { examined: null, total: null });
      assert.equal(values.pool!.state, "unknown");
      assert.equal(values.pool!.value, null);
      assert.equal(reader.holders(mint, clock).state, "unknown");
      const history = reader.history("synthetic-creator", clock);
      assert.equal(history.state, "observed");
      assert.equal(history.value![0]?.mint, mint);
      assert.equal(history.coverage.total, null);
      assert.ok(reader.token("synthetic-missing", clock).entries.every(e => e.state === "unknown"));
      assert.ok(new IntelReader({ ...base, chain: "solana-devnet" }).token(mint, clock).entries.every(e => e.state === "unknown"));
      assert.ok(new IntelReader({ ...base, commitment: "finalized" }).token(mint, clock).entries.every(e => e.state === "unknown"));
      projects.clear();
      assert.equal(serializeBundle(reader.token(mint, clock, selectedMethods)), serializeBundle(bundle));
    }), { ...cases, seed: 51023 });
});

test("intelligence isolates inconsistent holder snapshots from other observations", () => {
  const sample = project(1, clock - 60);
  const observation = sample.confirmed;
  const inconsistent = { ...sample, confirmed: {
    ...observation, holderSnapshot: observed({
      snapshotReference: "synthetic-snapshot", truncated: false, coveredAccounts: 1,
      accounts: [], observedSupply: 0n, totalSupply: unknown<bigint>(),
    }),
  } };
  const reader = new IntelReader(options(new Map([[sample.id, inconsistent]])));
  const holder = reader.holders("synthetic-mint-1", clock);
  assert.equal(holder.state, "unavailable");
  assert.equal(holder.value, null);
  assert.equal(holder.source, "synthetic-observer");
  assert.equal(holder.observedAt, clock);
  const bundle = reader.token("synthetic-mint-1", clock);
  assert.equal(bundle.entries.find(e => e.method === "projection.holderDistribution")!.state, "unavailable");
  assert.equal(bundle.entries.find(e => e.method === "projection.venueFacts")!.state, "observed");
});
