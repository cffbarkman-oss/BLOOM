import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateHoldout, holdoutMetrics } from "../src/holdout-metrics.js";
import type { Labeled } from "../src/metrics.js";
import { thresholdForF1 } from "../src/split.js";

function row(id: string, label: 0 | 1, score: number): Labeled & { synthetic: true } {
  return { id: "synthetic-" + id, label, score, synthetic: true };
}

test("held-out metric counts and rates agree with a hand-computed matrix", () => {
  const result = holdoutMetrics([
    row("p1", 1, .8), row("p2", 1, .5), row("n1", 0, .9), row("n2", 0, .1),
    row("p3", 1, .2), row("p4", 1, .3), row("p5", 1, .4),
  ], .5);
  assert.deepEqual(result.matrix, { truePositives: 2, falsePositives: 1, trueNegatives: 1, falseNegatives: 3 });
  assert.equal(result.precision.value, 2 / 3);
  assert.equal(result.recall.value, 2 / 5);
  assert.equal(result.specificity.value, 1 / 2);
  assert.equal(result.balancedAccuracy.value, .45);

  // With one success in two trials, the 95% Wilson endpoints are
  // (1 ± z / sqrt(2 + z²)) / 2.
  assert.ok(result.specificity.interval !== null);
  assert.ok(Math.abs(result.specificity.interval.low - .094531205734) < 1e-10);
  assert.ok(Math.abs(result.specificity.interval.high - .905468794266) < 1e-10);
  // The BA interval combines 97.5% endpoints, not 95% marginal endpoints.
  assert.ok(result.recall.interval !== null && result.balancedAccuracy.interval !== null);
  assert.ok(result.balancedAccuracy.interval.low < (result.recall.interval.low + result.specificity.interval.low) / 2);
  assert.ok(result.balancedAccuracy.interval.high > (result.recall.interval.high + result.specificity.interval.high) / 2);
});

test("held-out intervals are bounded and small-sample perfection is uncertain", () => {
  const result = holdoutMetrics([row("positive", 1, 1), row("negative", 0, 0)], .5);
  for (const metric of [result.precision, result.recall, result.specificity, result.balancedAccuracy]) {
    assert.equal(metric.value, 1);
    assert.ok(metric.interval !== null);
    assert.ok(metric.interval.low >= 0 && metric.interval.low < .25);
    assert.equal(metric.interval.high, 1);
  }
  const inverted = holdoutMetrics([row("positive", 1, 0), row("negative", 0, 1)], .5);
  for (const metric of [inverted.precision, inverted.recall, inverted.specificity, inverted.balancedAccuracy]) {
    assert.equal(metric.value, 0);
    assert.ok(metric.interval !== null);
    assert.equal(metric.interval.low, 0);
    assert.ok(metric.interval.high > .75 && metric.interval.high <= 1);
  }
});

test("undefined held-out rates are unavailable, including absent class and no predictions", () => {
  const unavailable = { value: null, interval: null };
  const empty = holdoutMetrics([], .5);
  assert.deepEqual(empty.matrix, { truePositives: 0, falsePositives: 0, trueNegatives: 0, falseNegatives: 0 });
  for (const metric of [empty.precision, empty.recall, empty.specificity, empty.balancedAccuracy]) {
    assert.deepEqual(metric, unavailable);
  }
  const positives = holdoutMetrics([row("p", 1, .5)], .5);
  assert.deepEqual(positives.specificity, unavailable);
  assert.deepEqual(positives.balancedAccuracy, unavailable);
  const negatives = holdoutMetrics([row("n", 0, .1)], .5);
  assert.deepEqual(negatives.precision, unavailable);
  assert.deepEqual(negatives.recall, unavailable);
  assert.equal(negatives.specificity.value, 1);
  assert.deepEqual(negatives.balancedAccuracy, unavailable);
});

test("held-out threshold selector receives only training rows before any held-out score or outcome is read", () => {
  const train = [row("train-negative", 0, .3), row("train-positive", 1, .7)];
  let selected = false;
  let calls = 0;
  const heldOut: Labeled[] = [{
    id: "synthetic-test",
    get label(): 0 | 1 { assert.ok(selected); return 0; },
    get score() { assert.ok(selected); return 1; },
  }];
  const result = evaluateHoldout(train, heldOut, .8, (input, floor) => {
    calls += 1;
    assert.deepEqual(input, train);
    assert.equal(floor, .8);
    assert.equal(input.some(entry => entry.id === heldOut[0].id), false);
    selected = true;
    return thresholdForF1(input, floor);
  });
  assert.equal(calls, 1);
  assert.equal(result.threshold, .7);
  assert.equal(result.thresholdStatus, "selected");
  assert.equal(result.metrics?.matrix.falsePositives, 1);
  assert.equal(evaluateHoldout(train, [row("other-test-data", 1, 0)], .8).threshold, result.threshold);
});

test("held-out AUD-013 disabled threshold flags nothing, even at score one", () => {
  const train = [row("train-positive", 1, 1), row("train-negative", 0, 1)];
  const heldOut = [row("test-positive", 1, 1), row("test-negative", 0, 1)];
  const result = evaluateHoldout(train, heldOut, .8);
  assert.equal(result.thresholdStatus, "disabled");
  assert.equal(result.threshold, null);
  assert.deepEqual(result.metrics?.matrix, { truePositives: 0, falsePositives: 0, trueNegatives: 1, falseNegatives: 1 });
  assert.deepEqual(result.metrics?.precision, { value: null, interval: null });
  assert.equal(result.metrics?.balancedAccuracy.value, .5);
});

test("held-out missing training observations do not produce a dummy classifier or metric", () => {
  assert.deepEqual(evaluateHoldout([], [row("test", 1, 1)], .8, () => {
    assert.fail("threshold search must not run without training observations");
  }), { threshold: null, thresholdStatus: "unavailable", metrics: null });
});

test("held-out evaluation rejects overlapping and internally duplicated identities before selection", () => {
  const repeated = row("duplicate", 1, .7);
  const select = () => assert.fail("overlap must be rejected before threshold search");
  assert.throws(() => evaluateHoldout([repeated], [repeated], .8, select), /overlap/);
  assert.throws(() => evaluateHoldout([repeated, repeated], [], .8, select), /duplicate/);
  assert.throws(() => evaluateHoldout([], [repeated, repeated], .8, select), /duplicate/);
});

test("held-out metric inputs and selected thresholds fail closed on invalid values", () => {
  for (const invalid of [NaN, Infinity, -.1, 1.1]) {
    assert.throws(() => holdoutMetrics([row("test", 1, invalid)], .8), /score/);
    assert.throws(() => holdoutMetrics([], invalid), /threshold/);
    assert.throws(() => evaluateHoldout([], [], invalid), /precision/);
  }
  assert.throws(() => holdoutMetrics([{ id: "synthetic-invalid", label: 2 as 1, score: .8 }], .8), /label/);
  assert.throws(() => holdoutMetrics([{ id: "", label: 1, score: .8 }], .8), /id/);
  assert.throws(() => evaluateHoldout([row("training", 1, .5)], [], .8, () => NaN), /threshold/);
});
