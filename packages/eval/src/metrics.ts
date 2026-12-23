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

/**
 * Counts every cell at `score >= threshold`; a null threshold flags nothing.
 *
 * Throws RangeError on a score or threshold that is not a finite number. NaN compares false with
 * everything, so it would otherwise be counted as a sample the detector chose not to flag.
 */
export function confusionMatrix(samples: Labeled[], threshold: Threshold): Confusion {
  if (threshold !== null && !Number.isFinite(threshold)) {
    throw new RangeError("threshold must be a finite number or null (disabled), got " + String(threshold));
  }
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
    // checked even when flags are disabled: an unscored sample is not a true negative
    if (!Number.isFinite(sample.score)) {
      throw new RangeError("score must be a finite number, got " + String(sample.score));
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

/**
 * The bucket b with b / buckets <= score < (b + 1) / buckets; the last bucket also holds 1.
 *
 * `score * buckets` can round across a boundary (0.29 * 100 is 28.999999999999996), so the floor is
 * compared with the boundaries themselves. Rounding moves it by at most one bucket.
 */
function bucketOf(score: number, buckets: number): number {
  const b = Math.min(Math.floor(score * buckets), buckets - 1);
  if (b < buckets - 1 && score >= (b + 1) / buckets) return b + 1;
  return score < b / buckets ? b - 1 : b;
}

/**
 * Calibration buckets: predicted probability vs observed rate. Empty buckets are left out.
 *
 * Every sample is counted in exactly one row. Throws RangeError on a score that is not a finite
 * number within 0..1, and on a bucket count that is not a positive integer: dropping samples would
 * describe fewer of them than the caller passed in. One pass, O(samples + buckets).
 */
export function calibration(samples: Labeled[], buckets = 10): Array<{ low: number; high: number; predicted: number; observed: number; count: number }> {
  if (!Number.isSafeInteger(buckets) || buckets < 1) {
    throw new RangeError("calibration buckets must be a positive integer, got " + String(buckets));
  }
  // sparse: only occupied buckets take memory, whatever the bucket count
  const totals: Array<{ scoreSum: number; labelSum: number; count: number } | undefined> = [];
  for (const { score, label } of samples) {
    if (!Number.isFinite(score) || score < 0 || score > 1) {
      throw new RangeError("calibration score must be a finite number within 0..1, got " + String(score));
    }
    const total = (totals[bucketOf(score, buckets)] ??= { scoreSum: 0, labelSum: 0, count: 0 });
    total.scoreSum += score;
    total.labelSum += label;
    total.count += 1;
  }

  const rows: Array<{ low: number; high: number; predicted: number; observed: number; count: number }> = [];
  for (let b = 0; b < buckets; b += 1) {
    const total = totals[b];
    if (total === undefined) continue;
    const { scoreSum, labelSum, count } = total;
    rows.push({ low: b / buckets, high: (b + 1) / buckets, predicted: scoreSum / count, observed: labelSum / count, count });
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
