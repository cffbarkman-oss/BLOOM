import assert from "node:assert/strict";
import { test } from "node:test";
import { thresholdForF1, thresholdFromTraining } from "../src/split.js";
import { evaluate, confusionMatrix, type Labeled } from "../src/metrics.js";

function sample(id: string, label: 0 | 1, score: number): Labeled {
  return { id, label, score };
}

test("the rule respects the precision floor", () => {
  // ten scores: raising the bar trades recall for precision
  const samples: Labeled[] = [];
  for (let i = 0; i < 50; i += 1) samples.push(sample("p" + i, 1, 0.5 + i / 100));
  for (let i = 0; i < 50; i += 1) samples.push(sample("n" + i, 0, 0.2 + i / 200));

  const threshold = thresholdForF1(samples, 0.9);
  assert.ok(threshold !== null, "a floor must select a threshold on separable data");
  let tp = 0;
  let fp = 0;
  for (const s of samples) {
    if (s.score >= threshold) {
      if (s.label === 1) tp += 1;
      else fp += 1;
    }
  }
  assert.ok(tp + fp > 0, "a floor should still flag something on separable data");
  assert.ok(tp / (tp + fp) >= 0.9, "precision at the chosen threshold must meet the floor");
});

test("a lower floor buys recall", () => {
  const samples: Labeled[] = [];
  for (let i = 0; i < 40; i += 1) samples.push(sample("p" + i, 1, 0.3 + i / 100));
  for (let i = 0; i < 40; i += 1) samples.push(sample("n" + i, 0, 0.1 + i / 100));

  const strict = thresholdForF1(samples, 0.95);
  const loose = thresholdForF1(samples, 0.5);
  assert.ok(strict !== null && loose !== null, "both floors can be met on these samples");
  assert.ok(loose <= strict, "a looser floor cannot pick a stricter threshold on the same data");
});

test("an unreachable floor with no positives disables threshold selection", () => {
  const samples = [sample("a", 0, 0.9), sample("b", 0, 0.8), sample("c", 0, 0.7)];
  const threshold = thresholdForF1(samples, 0.99);
  // every candidate has zero precision (no positives exist), so the rule must flag nothing
  assert.equal(threshold, null, "nothing can meet the floor; the rule flags nothing rather than something");
  assert.equal(evaluate(samples, threshold).matrix.falsePositives, 0);
});

test("the rule is deterministic and ties break toward the higher threshold", () => {
  const samples = [sample("a", 1, 0.9), sample("b", 0, 0.8), sample("c", 1, 0.85)];
  assert.equal(thresholdForF1(samples, 0.5), thresholdForF1(samples, 0.5));
});

test("empty training data flags nothing", () => {
  const threshold = thresholdForF1([], 0.5);
  assert.equal(threshold, null);
  assert.equal(evaluate([sample("n", 0, 1)], threshold).matrix.falsePositives, 0);
});

test("a disabled threshold does not flag even maximum scores in the test set", () => {
  const train = [sample("n", 0, 1)];
  const heldOut = [sample("p", 1, 1), sample("n", 0, 1)];
  for (const select of [thresholdFromTraining, thresholdForF1]) {
    const threshold = select(train, 0.5);
    const { matrix, warnings } = evaluate(heldOut, threshold);
    assert.equal(matrix.falsePositives, 0);
    assert.equal(matrix.truePositives, 0);
    assert.equal(matrix.trueNegatives, 1);
    assert.equal(matrix.falseNegatives, 1);
    assert.equal(threshold, null);
    assert.equal(matrix.threshold, null);
    assert.ok(warnings.some((w) => w.includes("disabled")));
  }
});

test("a precision floor that cannot be met disables threshold selection even with positives", () => {
  const train = [sample("p", 1, 1), sample("n", 0, 1)];
  for (const select of [thresholdFromTraining, thresholdForF1]) {
    assert.equal(select(train, 0.8), null);
  }
});

test("a precision floor achievable only at the maximum score selects threshold one", () => {
  const train = [sample("n", 0, 0.995), sample("p", 1, 1)];
  for (const select of [thresholdFromTraining, thresholdForF1]) {
    const threshold = select(train, 0.8);
    assert.equal(threshold, 1);
    const { matrix } = evaluate(train, threshold);
    assert.equal(matrix.precision, 1);
    assert.equal(matrix.recall, 1);
  }
});

test("a positive with score zero can be flagged when the precision floor permits it", () => {
  const train = [sample("p", 1, 0), sample("n", 0, 1)];
  for (const select of [thresholdFromTraining, thresholdForF1]) {
    const threshold = select(train, 0.5);
    assert.equal(threshold, 0);
    const { matrix } = evaluate(train, threshold);
    assert.equal(matrix.precision, 0.5);
    assert.equal(matrix.recall, 1);
  }
});

test("empty or all-negative training data disables selection even with a zero precision floor", () => {
  for (const select of [thresholdFromTraining, thresholdForF1]) {
    assert.equal(select([], 0), null);
    assert.equal(select([sample("n", 0, 1)], 0), null);
  }
});

test("AUD-013: score boundaries between grid points are candidates", () => {
  const training = [sample("negative", 0, .501), sample("positive", 1, .505)];
  for (const threshold of [thresholdFromTraining(training, .8), thresholdForF1(training, .8)]) {
    assert.equal(threshold, .505);
    assert.equal(evaluate(training, threshold).matrix.f1, 1);
  }
});

test("AUD-013: thresholds reject invalid precision floors and training scores", () => {
  for (const select of [thresholdFromTraining, thresholdForF1]) {
    for (const floor of [NaN, Infinity, -.1, 1.1]) {
      assert.throws(() => select([sample("p", 1, .5)], floor), /precision/);
    }
    for (const score of [NaN, Infinity, -.1, 1.1]) {
      assert.throws(() => select([sample("p", 1, score)]), /score/);
    }
  }
});


test("AUD-013: sweep matches exhaustive boundary candidates including tied scores", () => {
  const scoreSets = [[.001, .005, .005, .011], [.799, .8, .81, 1], [0, 0, .2, .2]];
  for (const scores of scoreSets) {
    for (let mask = 0; mask < 16; mask++) {
      const samples = scores.map((score, i) => sample("unit-" + i, ((mask >> i) & 1) as 0 | 1, score));
      for (const floor of [0, .5, .8, 1]) {
        const candidates = [...new Set([...scores, ...Array.from({ length: 101 }, (_, i) => i / 100)])]
          .sort((a, b) => a - b)
          .map(threshold => ({ threshold, matrix: confusionMatrix(samples, threshold) }))
          .filter(({ matrix }) => matrix.truePositives > 0 && matrix.precision >= floor);
        const best = [...candidates].sort((a, b) => b.matrix.f1 - a.matrix.f1 || b.threshold - a.threshold)[0];
        assert.equal(thresholdFromTraining(samples, floor), candidates[0]?.threshold ?? null);
        assert.equal(thresholdForF1(samples, floor), best?.threshold ?? null);
      }
    }
  }
});
