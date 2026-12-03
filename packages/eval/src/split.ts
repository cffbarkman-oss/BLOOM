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

export function temporalSplit(samples: Labeled[], splitAt: number): Split {
  const withTime = samples.filter((s) => s.at !== undefined);
  if (withTime.length !== samples.length) {
    throw new Error("every sample needs a timestamp to split temporally");
  }
  const train = samples.filter((s) => (s.at as number) < splitAt);
  const test = samples.filter((s) => (s.at as number) >= splitAt);
  if (train.length === 0 || test.length === 0) {
    throw new Error("the split leaves one side empty; choose a split point inside the data range");
  }
  return { train, test, splitAt };
}

/** Throws when the test set contains anything older than the training set's newest sample. */
export function assertNoLeakage(split: Split): void {
  const newestTrain = Math.max(...split.train.map((s) => s.at as number));
  const oldestTest = Math.min(...split.test.map((s) => s.at as number));
  if (oldestTest <= newestTrain) {
    throw new Error(
      "leakage: the test set starts at " + oldestTest + " but training data runs to " + newestTrain,
    );
  }
}

/** Picks the lowest training threshold meeting the precision target, or null to disable flags. */
export function thresholdFromTraining(train: Labeled[], targetPrecision = 0.8): Threshold {
  const candidates = Array.from({ length: 101 }, (_, i) => i / 100);
  for (const threshold of candidates) {
    const precision = confusionMatrixLocal(train, threshold);
    if (precision !== null && precision >= targetPrecision) {
      return threshold;
    }
  }
  return null;
}

/**
 * Picks the threshold that maximises F1 on training data, subject to a precision floor.
 *
 * The sibling above optimises precision alone, which on noisy training data can walk into a
 * threshold that nothing clears at test time - recall zero, silently. This rule says the trade-off
 * out loud: recall is what we maximise, precision is the constraint we refuse to go below.
 *
 * Ties break toward the higher threshold, because between two equally good F1s the one that raises
 * fewer false alarms is the better product default. If no threshold with true positives meets
 * the floor, return null to disable flags rather than select a threshold below the floor.
 */
export function thresholdForF1(samples: Labeled[], minPrecision = 0.5): Threshold {
  const candidates = Array.from({ length: 101 }, (_, i) => i / 100);
  let best: { threshold: number; f1: number } | null = null;

  for (const threshold of candidates) {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    for (const sample of samples) {
      const flagged = sample.score >= threshold;
      if (flagged && sample.label === 1) tp += 1;
      else if (flagged) fp += 1;
      else if (sample.label === 1) fn += 1;
    }
    if (tp === 0) continue;
    const precision = tp / (tp + fp);
    if (precision < minPrecision) continue;
    const recall = tp / (tp + fn);
    const f1 = (2 * precision * recall) / (precision + recall);
    if (best === null || f1 > best.f1 || (f1 === best.f1 && threshold > best.threshold)) {
      best = { threshold, f1 };
    }
  }

  return best?.threshold ?? null;
}

function confusionMatrixLocal(samples: Labeled[], threshold: number): number | null {
  let tp = 0;
  let fp = 0;
  for (const s of samples) {
    if (s.score >= threshold) {
      if (s.label === 1) tp += 1;
      else fp += 1;
    }
  }
  return tp === 0 ? null : tp / (tp + fp);
}
