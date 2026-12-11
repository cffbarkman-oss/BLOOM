/**
 * Temporal splits.
 *
 * A random split on time-series data leaks the future into the training set: the model sees
 * events that happened after the ones it is scored on, and every metric improves for the wrong
 * reason. Every label Bark evaluates has a timestamp, so every split must be temporal.
 */

import type { Labeled, Threshold } from "./metrics.js";

export interface Split {
  train: Labeled[];
  test: Labeled[];
  splitAt: number;
}

function requireTimestamp(sample: Labeled): number {
  const at = sample?.at;
  if (typeof at !== "number" || !Number.isFinite(at)) {
    throw new Error("every sample needs a finite timestamp to split temporally");
  }
  return at;
}

export function temporalSplit(samples: Labeled[], splitAt: number): Split {
  if (!Number.isFinite(splitAt)) throw new Error("split point must be finite");
  const train: Labeled[] = [];
  const test: Labeled[] = [];
  for (const sample of samples) {
    const at = requireTimestamp(sample);
    (at < splitAt ? train : test).push(sample);
  }
  if (train.length === 0 || test.length === 0) {
    throw new Error("the split leaves one side empty; choose a split point inside the data range");
  }
  return { train, test, splitAt };
}

/** Throws when the test set contains anything older than the training set's newest sample. */
export function assertNoLeakage(split: Split): void {
  if (!Number.isFinite(split.splitAt)) throw new Error("split point must be finite");
  if (split.train.length === 0 || split.test.length === 0) {
    throw new Error("the split leaves one side empty; choose a split point inside the data range");
  }
  let newestTrain = -Infinity;
  let oldestTest = Infinity;
  for (const sample of split.train) newestTrain = Math.max(newestTrain, requireTimestamp(sample));
  for (const sample of split.test) oldestTest = Math.min(oldestTest, requireTimestamp(sample));
  if (oldestTest <= newestTrain) {
    throw new Error(
      "leakage: the test set starts at " + oldestTest + " but training data runs to " + newestTrain,
    );
  }
}

/**
 * Every distinct score is a decision boundary for score >= threshold. Retain the historical
 * hundredth-grid candidates too (including endpoints) for the lowest-threshold tie policy.
 * A descending sweep includes tied scores together and costs O(n log n), not O(n²).
 */
function* trainingCandidates(samples: Labeled[], floor: number) {
  if (!Number.isFinite(floor) || floor < 0 || floor > 1) {
    throw new Error("precision floor must be within 0..1");
  }
  for (const sample of samples) {
    if (!Number.isFinite(sample.score) || sample.score < 0 || sample.score > 1) {
      throw new Error("training score must be within 0..1");
    }
    if (sample.label !== 0 && sample.label !== 1) throw new Error("training label must be 0 or 1");
  }
  const sorted = [...samples].sort((a, b) => b.score - a.score);
  const candidates = [...new Set([
    ...Array.from({ length: 101 }, (_, i) => i / 100),
    ...samples.map(sample => sample.score),
  ])].sort((a, b) => b - a);
  const positives = samples.filter(sample => sample.label === 1).length;
  let cursor = 0;
  let tp = 0;
  let fp = 0;
  for (const threshold of candidates) {
    while (cursor < sorted.length && sorted[cursor].score >= threshold) {
      if (sorted[cursor++].label === 1) tp += 1;
      else fp += 1;
    }
    if (tp === 0 || tp / (tp + fp) < floor) continue;
    const precision = tp / (tp + fp);
    const recall = tp / positives;
    yield { threshold, f1: (2 * precision * recall) / (precision + recall) };
  }
}

/** Picks the lowest candidate meeting the precision target, or null to disable flags. */
export function thresholdFromTraining(train: Labeled[], targetPrecision = 0.8): Threshold {
  let best: Threshold = null;
  for (const { threshold } of trainingCandidates(train, targetPrecision)) best = threshold;
  return best;
}

/**
 * Picks the threshold that maximises F1 on training data, subject to a precision floor.
 * Ties break toward the higher threshold. No feasible positive threshold means flags are disabled.
 */
export function thresholdForF1(samples: Labeled[], minPrecision = 0.5): Threshold {
  let best: { threshold: number; f1: number } | null = null;
  for (const candidate of trainingCandidates(samples, minPrecision)) {
    // Descending threshold order already implements the higher-threshold tie rule.
    if (best === null || candidate.f1 > best.f1) best = candidate;
  }
  return best?.threshold ?? null;
}
