import assert from "node:assert/strict";
import { test } from "node:test";
import { brierScore, calibration, confusionMatrix, evaluate, type Labeled } from "../src/metrics.js";
import { assertNoLeakage, temporalSplit, thresholdFromTraining } from "../src/split.js";
import { activityMatchedPlacebo, matchRate } from "../src/placebo.js";

function sample(id: string, label: 0 | 1, score: number, at?: number): Labeled {
  return at === undefined ? { id, label, score } : { id, label, score, at };
}

const DATA: Labeled[] = [
  sample("a", 1, 0.95),
  sample("b", 1, 0.85),
  sample("c", 1, 0.35),
  sample("d", 0, 0.9),
  sample("e", 0, 0.2),
  sample("f", 0, 0.1),
];

test("confusion matrix counts every cell at the threshold", () => {
  const m = confusionMatrix(DATA, 0.5);
  assert.equal(m.truePositives, 2);
  assert.equal(m.falseNegatives, 1);
  assert.equal(m.falsePositives, 1);
  assert.equal(m.trueNegatives, 2);
  assert.equal(m.precision, 2 / 3);
  assert.equal(m.recall, 2 / 3);
  assert.equal(m.falsePositiveRate, 1 / 3);
  assert.equal(m.threshold, 0.5);
});

test("a detector that flags everything has perfect recall and useless precision", () => {
  const m = confusionMatrix(DATA, 0);
  assert.equal(m.recall, 1);
  assert.equal(m.precision, 0.5);
  assert.equal(m.falsePositiveRate, 1);
});

test("a detector that flags nothing has zero recall and zero false positives", () => {
  const m = confusionMatrix(DATA, 1.01);
  assert.equal(m.recall, 0);
  assert.equal(m.precision, 0);
  assert.equal(m.falsePositiveRate, 0);
});

test("support and f1 are consistent with the cells", () => {
  const m = confusionMatrix(DATA, 0.5);
  assert.deepEqual(m.support, { positives: 3, negatives: 3 });
  assert.ok(Math.abs(m.f1 - 2 / 3) < 1e-12);
});

test("brier score punishes confident mistakes hardest", () => {
  const good = brierScore([sample("a", 1, 0.9), sample("b", 0, 0.1)]);
  const bad = brierScore([sample("a", 1, 0.1), sample("b", 0, 0.9)]);
  assert.ok(bad > good);
  assert.ok(brierScore([sample("a", 1, 1), sample("b", 0, 0)]) === 0);
});

test("calibration compares predicted probability with observed rate", () => {
  const rows = calibration(DATA, 5);
  assert.ok(rows.length > 0);
  for (const row of rows) {
    assert.ok(row.observed >= 0 && row.observed <= 1);
    assert.ok(row.predicted >= row.low && row.predicted <= row.high);
  }
});

test("evaluate warns before anyone quotes a precision figure", () => {
  const tiny = [sample("a", 1, 0.9), sample("b", 0, 0.1)];
  const { warnings } = evaluate(tiny, 0.5);
  assert.ok(warnings.some((w) => w.includes("only 1 positives")));
  assert.ok(warnings.some((w) => w.includes("only 1 negatives")));
});

test("a temporal split keeps the future out of training", () => {
  const series = [
    sample("a", 0, 0.1, 100),
    sample("b", 1, 0.9, 200),
    sample("c", 0, 0.2, 300),
    sample("d", 1, 0.8, 400),
  ];
  const split = temporalSplit(series, 300);
  assert.deepEqual(split.train.map((s) => s.id), ["a", "b"]);
  assert.deepEqual(split.test.map((s) => s.id), ["c", "d"]);
  assert.doesNotThrow(() => assertNoLeakage(split));
  const leaky = { train: series.slice(2), test: series.slice(0, 2), splitAt: 300 };
  assert.throws(() => assertNoLeakage(leaky), /leakage/);
});

test("splitting untimestamped data is refused rather than approximated", () => {
  assert.throws(() => temporalSplit([sample("a", 1, 0.9)], 100), /timestamp/);
});

test("the threshold is chosen on training data only", () => {
  const train = [
    sample("a", 1, 0.9), sample("b", 1, 0.8),
    sample("c", 0, 0.3), sample("d", 0, 0.2),
  ];
  // the lowest threshold that still meets the precision target, so recall is as high as allowed
  const threshold = thresholdFromTraining(train, 1);
  assert.equal(threshold, 0.31);
});

test("placebos come from the same activity bucket and are never reused", () => {
  const positives = [sample("p1", 1, 0.9), sample("p2", 1, 0.8)];
  const negatives = [
    sample("n1", 0, 0.1), sample("n2", 0, 0.1), sample("n3", 0, 0.1),
  ];
  const bucketOf = (s: Labeled) => (s.id.startsWith("p") || s.id === "n3" ? "high" : "low");
  const result = activityMatchedPlacebo(positives, negatives, bucketOf);
  assert.equal(result.pairs.length, 1);
  assert.equal(result.pairs[0]?.placebo.id, "n3");
  assert.equal(result.unmatched.length, 1);
  assert.equal(matchRate(result), 0.5);
});

test("a bucket that runs dry is reported, not silently re-matched", () => {
  const positives = [sample("p1", 1, 0.9), sample("p2", 1, 0.8)];
  const negatives = [sample("n1", 0, 0.1)];
  const bucketOf = () => "same";
  const result = activityMatchedPlacebo(positives, negatives, bucketOf);
  assert.equal(result.pairs.length, 1);
  assert.equal(result.unmatched.length, 1);
});

test("a boolean label is refused instead of silently scoring as a negative", () => {
  const samples = [{ id: "x", at: 1, score: 0.9, label: true }] as unknown as never;
  assert.throws(() => confusionMatrix(samples, 0.5), /label must be 0 or 1/);
});
