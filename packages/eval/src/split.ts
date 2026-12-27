/**
 * Temporal splits.
 *
 * A random split on time-series data leaks the future into the training set: the model sees
 * events that happened after the ones it is scored on, and every metric improves for the wrong
 * reason. Every label Bark evaluates has a timestamp, so every split must be temporal.
 */

import type { Labeled, Threshold } from "./metrics.js";

/**
 * A temporal partition. Every training sample is strictly before `splitAt` and every test sample
 * is at or after it, so `newestTrain < splitAt <= oldestTest`.
 */
export interface Split {
  train: Labeled[];
  test: Labeled[];
  splitAt: number;
}

/**
 * Copies a sample list into a dense array after refusing anything but an array of non-null
 * objects. Unchecked, a hole reads as `undefined` under `for...of` and is skipped by `map` and
 * `filter`, and a null entry surfaces as a bare TypeError or a misleading timestamp error. Each
 * slot is read once, and the copy is what the caller iterates.
 */
function requireSamples(value: unknown, role: string): Labeled[] {
  if (!Array.isArray(value)) throw new Error(role + " must be an array of samples");
  const checked: Labeled[] = [];
  for (let index = 0; index < value.length; index += 1) {
    // Object.hasOwn, not `in`: an inherited index must never fill a hole.
    if (!Object.hasOwn(value, index)) {
      throw new Error(role + " must not be sparse: index " + index + " holds no sample");
    }
    const sample: unknown = value[index];
    if (typeof sample !== "object" || sample === null) {
      throw new Error(
        role + " index " + index + " must be a sample object, not " + (sample === null ? "null" : typeof sample),
      );
    }
    checked.push(sample as Labeled);
  }
  return checked;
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
  for (const sample of requireSamples(samples, "samples")) {
    const at = requireTimestamp(sample);
    (at < splitAt ? train : test).push(sample);
  }
  if (train.length === 0 || test.length === 0) {
    throw new Error("the split leaves one side empty; choose a split point inside the data range");
  }
  return { train, test, splitAt };
}

/**
 * Throws unless the split is a real temporal partition: both sides are non-empty dense sample
 * arrays, the test set starts after the training set ends, and `splitAt` lies between them,
 * strictly after the newest training sample and at or before the oldest test sample (the rule
 * temporalSplit applies). A split point outside that range mislabels the partition, so the
 * metadata a report quotes would not describe the data that was scored.
 */
export function assertNoLeakage(split: Split): void {
  if (typeof split !== "object" || split === null) {
    throw new Error("split must be an object with train, test and splitAt");
  }
  const splitAt: unknown = split.splitAt;
  if (typeof splitAt !== "number" || !Number.isFinite(splitAt)) throw new Error("split point must be finite");
  const train = requireSamples(split.train, "split.train");
  const test = requireSamples(split.test, "split.test");
  if (train.length === 0 || test.length === 0) {
    throw new Error("the split leaves one side empty; choose a split point inside the data range");
  }
  let newestTrain = -Infinity;
  let oldestTest = Infinity;
  for (const sample of train) newestTrain = Math.max(newestTrain, requireTimestamp(sample));
  for (const sample of test) oldestTest = Math.min(oldestTest, requireTimestamp(sample));
  if (oldestTest <= newestTrain) {
    throw new Error(
      "leakage: the test set starts at " + oldestTest + " but training data runs to " + newestTrain,
    );
  }
  if (newestTrain >= splitAt) {
    throw new Error(
      "leakage: training data runs to " + newestTrain + ", not strictly before the split point " + splitAt,
    );
  }
  if (oldestTest < splitAt) {
    throw new Error("leakage: the test set starts at " + oldestTest + ", before the split point " + splitAt);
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
  const positives = samples.filter(sample => sample.label === 1).length;
  // No positive label leaves recall undefined (0 / 0): there is no operating point to choose.
  if (positives === 0) return;
  const sorted = [...samples].sort((a, b) => b.score - a.score);
  const candidates = [...new Set([
    ...Array.from({ length: 101 }, (_, i) => i / 100),
    ...samples.map(sample => sample.score),
  ])].sort((a, b) => b - a);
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

/**
 * Picks the lowest candidate meeting the precision target, or null to disable flags (also when
 * the training data holds no positive label).
 */
export function thresholdFromTraining(train: Labeled[], targetPrecision = 0.8): Threshold {
  let best: Threshold = null;
  const checked = requireSamples(train, "training samples");
  for (const { threshold } of trainingCandidates(checked, targetPrecision)) best = threshold;
  return best;
}

/**
 * Picks the threshold that maximises F1 on training data, subject to a precision floor.
 * Ties break toward the higher threshold. No feasible positive threshold means flags are disabled.
 */
export function thresholdForF1(samples: Labeled[], minPrecision = 0.5): Threshold {
  let best: { threshold: number; f1: number } | null = null;
  const checked = requireSamples(samples, "training samples");
  for (const candidate of trainingCandidates(checked, minPrecision)) {
    // Descending threshold order already implements the higher-threshold tie rule.
    if (best === null || candidate.f1 > best.f1) best = candidate;
  }
  return best?.threshold ?? null;
}
