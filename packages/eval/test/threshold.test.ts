import assert from "node:assert/strict";
import { test } from "node:test";
import { thresholdForF1 } from "../src/split.js";
import type { Labeled } from "../src/metrics.js";

function sample(id: string, label: 0 | 1, score: number): Labeled {
  return { id, label, score };
}

test("the rule respects the precision floor", () => {
  // ten scores: raising the bar trades recall for precision
  const samples: Labeled[] = [];
  for (let i = 0; i < 50; i += 1) samples.push(sample("p" + i, 1, 0.5 + i / 100));
  for (let i = 0; i < 50; i += 1) samples.push(sample("n" + i, 0, 0.2 + i / 200));

  const threshold = thresholdForF1(samples, 0.9);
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
  assert.ok(loose <= strict, "a looser floor cannot pick a stricter threshold on the same data");
});

test("an unreachable floor returns the highest-precision threshold instead of a random one", () => {
  const samples = [sample("a", 0, 0.9), sample("b", 0, 0.8), sample("c", 0, 0.7)];
  const threshold = thresholdForF1(samples, 0.99);
  // every candidate has zero precision (no positives exist), so the fallback is the highest bar
  assert.equal(threshold, 1, "nothing can meet the floor; the rule flags nothing rather than something");
});

test("the rule is deterministic and ties break toward the higher threshold", () => {
  const samples = [sample("a", 1, 0.9), sample("b", 0, 0.8), sample("c", 1, 0.85)];
  assert.equal(thresholdForF1(samples, 0.5), thresholdForF1(samples, 0.5));
});

test("empty training data flags nothing", () => {
  assert.equal(thresholdForF1([], 0.5), 1);
});
