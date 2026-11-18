/**
 * Temporal splits.
 *
 * A random split on time-series data leaks the future into the training set: the model sees
 * events that happened after the ones it is scored on, and every metric improves for the wrong
 * reason. Every label Bark evaluates has a timestamp, so every split must be temporal.
 */

import type { Labeled } from "./metrics.js";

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

/** Picks a threshold from training data only, so the test set never informs the model. */
export function thresholdFromTraining(train: Labeled[], targetPrecision = 0.8): number {
  const candidates = Array.from({ length: 99 }, (_, i) => (i + 1) / 100);
  for (const threshold of candidates) {
    if (confusionMatrixLocal(train, threshold) >= targetPrecision) {
      return threshold;
    }
  }
  return 1;
}

function confusionMatrixLocal(samples: Labeled[], threshold: number): number {
  let tp = 0;
  let fp = 0;
  for (const s of samples) {
    if (s.score >= threshold) {
      if (s.label === 1) tp += 1;
      else fp += 1;
    }
  }
  return tp + fp === 0 ? 0 : tp / (tp + fp);
}
