/**
 * Confusion matrices and calibration.
 *
 * The research literature (F46) documents "evaluation errors that turn the same data into
 * apparent profit" - the mechanism by which most smart-money backtests become marketing.
 * The defence is boring: fixed thresholds, out-of-sample data, and a matrix that shows the
 * false positives as prominently as the true ones.
 *
 * A detector is a claim about the future. These functions measure whether the claim survives
 * contact with labels.
 */

export interface Labeled {
  id: string;
  /** 1 = the thing actually happened, 0 = it did not. */
  label: 0 | 1;
  /** Detector output, expected in 0..1. */
  score: number;
  /** Optional timestamp; temporal splits require a finite value in the same unit as the split point. */
  at?: number;
}

/** A selected numeric threshold, or null to explicitly disable all flags. */
export type Threshold = number | null;

export interface Confusion {
  truePositives: number;
  falsePositives: number;
  trueNegatives: number;
  falseNegatives: number;
  precision: number;
  recall: number;
  f1: number;
  /** Share of negatives incorrectly flagged. The number that gets people hurt. */
  falsePositiveRate: number;
  support: { positives: number; negatives: number };
  threshold: Threshold;
}

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

export function confusionMatrix(samples: Labeled[], threshold: Threshold): Confusion {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;

  for (const sample of samples) {
    // a boolean label is the same shape and a different value: true !== 1, and a silent zero here
    // makes every metric look like a model that never fires
    if (sample.label !== 0 && sample.label !== 1) {
      throw new Error("label must be 0 or 1, got " + String(sample.label));
    }
    const flagged = threshold !== null && sample.score >= threshold;
    if (sample.label === 1) {
      if (flagged) tp += 1;
      else fn += 1;
    } else if (flagged) {
      fp += 1;
    } else {
      tn += 1;
    }
  }

  const precision = ratio(tp, tp + fp);
  const recall = ratio(tp, tp + fn);
  return {
    truePositives: tp,
    falsePositives: fp,
    trueNegatives: tn,
    falseNegatives: fn,
    precision,
    recall,
    f1: precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall),
    falsePositiveRate: ratio(fp, fp + tn),
    support: { positives: tp + fn, negatives: fp + tn },
    threshold,
  };
}

/**
 * Mean squared error of the score against the label. Lower is better calibrated.
 *
 * Null when there are no samples: a score nobody measured is not a perfect one.
 */
export function brierScore(samples: Labeled[]): number | null {
  if (samples.length === 0) return null;
  let sum = 0;
  for (const sample of samples) {
    const error = sample.score - sample.label;
    sum += error * error;
  }
  return sum / samples.length;
}

/** Calibration buckets: predicted probability vs observed rate. */
export function calibration(samples: Labeled[], buckets = 10): Array<{ low: number; high: number; predicted: number; observed: number; count: number }> {
  const rows: Array<{ low: number; high: number; predicted: number; observed: number; count: number }> = [];
  for (let b = 0; b < buckets; b += 1) {
    const low = b / buckets;
    const high = (b + 1) / buckets;
    const inBucket = samples.filter((s) =>
      b === buckets - 1 ? s.score >= low && s.score <= 1 : s.score >= low && s.score < high,
    );
    if (inBucket.length === 0) continue;
    const predicted = inBucket.reduce((sum, s) => sum + s.score, 0) / inBucket.length;
    const observed = inBucket.reduce((sum, s) => sum + s.label, 0) / inBucket.length;
    rows.push({ low, high, predicted, observed, count: inBucket.length });
  }
  return rows;
}

/** Warnings a report should print before any headline number. */
export function evaluate(samples: Labeled[], threshold: Threshold): { matrix: Confusion; warnings: string[] } {
  const matrix = confusionMatrix(samples, threshold);
  const warnings: string[] = [];
  if (threshold === null) warnings.push("no threshold selected: detector disabled (flags nothing)");
  const { positives, negatives } = matrix.support;
  if (positives < 30) warnings.push("only " + positives + " positives: any precision figure is noise at this size");
  if (negatives < 30) warnings.push("only " + negatives + " negatives: false-positive rate is unreliable");
  if (negatives === 0) warnings.push("no negatives at all: precision is undefined, not perfect");
  if (samples.length > 0 && positives / samples.length > 0.5) {
    warnings.push("more positives than negatives: check the sampling frame for selection bias");
  }
  return { matrix, warnings };
}
