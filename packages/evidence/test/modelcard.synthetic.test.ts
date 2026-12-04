import test from "node:test";
import assert from "node:assert/strict";
import {
  MODEL_CARDS, modelCardFor, parseModelCardHoldoutReport, readModelCardHoldoutReport,
} from "../src/index.js";

/** Synthetic aggregate shapes for parser tests; not an evaluation result. */
function syntheticReport() {
  return {
    synthetic: true,
    reportDate: "2026-12-01",
    labels: { total: 9, rug: 4, unclear: 3, survivor: 2 },
    splits: {
      temporal: { detectors: [] },
      stratified: {
        detectors: [
          {
            id: "share", threshold: 0.7, thresholdStatus: "selected",
            metrics: {
              matrix: { truePositives: 2, falsePositives: 1, trueNegatives: 1, falseNegatives: 2 },
              precision: { value: 2 / 3, interval: { low: 0.1, high: 0.95 } },
              recall: { value: 0.5, interval: { low: 0.1, high: 0.9 } },
              specificity: { value: 0.5, interval: { low: 0.1, high: 0.9 } },
              balancedAccuracy: { value: 0.5, interval: { low: 0.05, high: 0.95 } },
            },
          },
          {
            id: "owners", threshold: null, thresholdStatus: "disabled",
            metrics: {
              matrix: { truePositives: 0, falsePositives: 0, trueNegatives: 2, falseNegatives: 4 },
              precision: { value: null, interval: null },
              recall: { value: 0, interval: { low: 0, high: 0.6 } },
              specificity: { value: 1, interval: { low: 0.2, high: 1 } },
              balancedAccuracy: { value: 0.5, interval: { low: 0.05, high: 0.95 } },
            },
          },
        ],
      },
    },
  };
}

test("ModelCard report distinguishes missing detector results, undefined metrics and disabled thresholds", () => {
  const input = syntheticReport();
  const report = parseModelCardHoldoutReport(input);
  assert.ok(report);
  assert.deepEqual(report.labels, input.labels);
  assert.equal(report.reference, "docs/eval/holdout-2026-12-01.md");
  assert.deepEqual(report.byDetector.share[0], {
    split: "temporal", threshold: null, thresholdStatus: "unavailable", metrics: null,
  });
  assert.deepEqual(report.byDetector.share[1]?.metrics, input.splits.stratified.detectors[0]?.metrics);
  assert.equal(report.byDetector.owners[1]?.thresholdStatus, "disabled");
  assert.deepEqual(report.byDetector.owners[1]?.metrics?.precision, { value: null, interval: null });
  assert.deepEqual(report.byDetector.owners[1]?.metrics?.recall, { value: 0, interval: { low: 0, high: 0.6 } });
  assert.equal(report.byDetector.union[1]?.thresholdStatus, "unavailable");
});

test("ModelCard report rejects missing intervals, bad bounds and inconsistent counts", () => {
  const sample = syntheticReport();
  const { stratified } = sample.splits;
  const row = stratified.detectors[0]!;
  const replaceFirst = (replacement: unknown) => ({
    ...sample,
    splits: { ...sample.splits, stratified: { detectors: [replacement, stratified.detectors[1]] } },
  });
  const replacePrecision = (precision: unknown) => replaceFirst({
    ...row, metrics: { ...row.metrics, precision },
  });
  for (const invalid of [
    { ...sample, reportDate: "2026-02-30" },
    { ...sample, labels: { ...sample.labels, total: 8 } },
    replacePrecision({ value: 2 / 3 }),
    replacePrecision({ value: 2 / 3, interval: null }),
    replacePrecision({ value: 2 / 3, interval: { low: 0.8, high: 0.9 } }),
    replacePrecision({ value: 2 / 3, interval: { low: 0.1, high: 2 } }),
    replacePrecision({ value: 0.1, interval: { low: 0, high: 1 } }),
    replaceFirst({ ...row, thresholdStatus: "unavailable", threshold: null }),
    replaceFirst({ ...row, thresholdStatus: "disabled", threshold: null }),
    replaceFirst({ ...row, id: "unrecognised" }),
    {
      ...sample,
      splits: { ...sample.splits, stratified: { detectors: [row, row] } },
    },
  ]) assert.equal(parseModelCardHoldoutReport(invalid), null);
});

test("missing ModelCard report is unavailable rather than invented metric data", () => {
  assert.equal(readModelCardHoldoutReport(new URL("./absent-report.synthetic.json", import.meta.url)), null);
});

test("ModelCards read committed holdout aggregates for exact detector methods only", () => {
  const report = readModelCardHoldoutReport();
  assert.ok(report, "expected committed, valid holdout report");
  const methodIds = {
    "eval.holderShare": "share",
    "eval.holderOwnerCount": "owners",
    "eval.holderUnion": "union",
  } as const;
  for (const [method, id] of Object.entries(methodIds)) {
    const card = modelCardFor(method);
    assert.ok(card);
    assert.deepEqual(card.labels, report.labels);
    assert.deepEqual(card.holdoutReport, { date: report.date, reference: report.reference });
    assert.deepEqual(card.holdoutResults, report.byDetector[id]);
    assert.ok(card.holdoutResults?.find(result => result.split === "stratified")?.metrics,
      "expected actual retrospective held-out metrics");
    assert.equal(card.holdoutResults?.find(result => result.split === "temporal")?.metrics, null);
    assert.equal(card.heldOutValidated, false);
    assert.equal(card.calibrationReference, null);
    assert.match(card.caveats.join(" "), /not a production accuracy claim/i);
  }
  for (const [method, card] of Object.entries(MODEL_CARDS)) {
    if (!Object.hasOwn(methodIds, method)) assert.equal(card.holdoutResults, null);
  }
});

test("ModelCard report projections are deeply immutable and cannot be mutated through the input", () => {
  const input = syntheticReport();
  const report = parseModelCardHoldoutReport(input);
  assert.ok(report);
  input.splits.stratified.detectors[0]!.metrics.precision.value = 0.9;
  const results = report.byDetector.share;
  const result = results[1]!;
  const metrics = result.metrics!;
  assert.equal(metrics.precision.value, 2 / 3);
  for (const frozen of [
    report, report.labels, report.byDetector, results, result, metrics, metrics.matrix,
    metrics.precision, metrics.precision.interval,
  ]) assert.ok(Object.isFrozen(frozen));
});

test.todo("FRONTIER-WORK F15 / Q09: qualify prospective observation windows and independent calibration before enabling forecasts");

test("ModelCard report refuses point-only intervals disguised as bounds", () => {
  const input = syntheticReport();
  const precision = input.splits.stratified.detectors[0]!.metrics.precision;
  precision.interval = { low: precision.value!, high: precision.value! };
  assert.equal(parseModelCardHoldoutReport(input), null);
});

test("ModelCard report requires metric presence to agree with the training decision", () => {
  const input = syntheticReport();
  for (const row of input.splits.stratified.detectors) {
    const inconsistent = { ...input, splits: {
      ...input.splits, stratified: { detectors: [{ ...row, metrics: null }] },
    }};
    assert.equal(parseModelCardHoldoutReport(inconsistent), null);
  }
});

test("ModelCard report checks confusion counts against supplied scored test coverage", () => {
  const input = syntheticReport();
  const stratified = input.splits.stratified;
  const withCoverage = (scored: unknown) => ({
    ...input, splits: { ...input.splits, stratified: { ...stratified, test: { scored } } },
  });
  assert.ok(parseModelCardHoldoutReport(withCoverage({ total: 6, rug: 4, unclear: 0, survivor: 2 })));
  for (const scored of [
    { total: 5, rug: 3, unclear: 0, survivor: 2 },
    { total: 7, rug: 4, unclear: 1, survivor: 2 },
    { total: 5, rug: 4, unclear: 0, survivor: 2 },
    null,
  ]) assert.equal(parseModelCardHoldoutReport(withCoverage(scored)), null);
});
