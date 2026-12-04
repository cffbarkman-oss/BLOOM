import { confusionMatrix, type Labeled, type Threshold } from "./metrics.js";
import { thresholdForF1 } from "./split.js";

export interface HoldoutInterval {
  low: number;
  high: number;
}

/** A zero denominator is unmeasured, not a zero rate. */
export interface HoldoutMetric {
  value: number | null;
  interval: HoldoutInterval | null;
}

export interface HoldoutMetrics {
  matrix: {
    truePositives: number;
    falsePositives: number;
    trueNegatives: number;
    falseNegatives: number;
  };
  precision: HoldoutMetric;
  recall: HoldoutMetric;
  specificity: HoldoutMetric;
  balancedAccuracy: HoldoutMetric;
}

// Two-sided normal quantiles for nominal 95% and 97.5% Wilson score intervals.
const Z_95 = 1.959963984540054;
const Z_975 = 2.241402727604947;

function wilson(successes: number, total: number, z: number): HoldoutInterval {
  const p = successes / total;
  const z2 = z * z;
  const scale = 1 + z2 / total;
  const centre = (p + z2 / (2 * total)) / scale;
  const radius = z * Math.sqrt(p * (1 - p) / total + z2 / (4 * total * total)) / scale;
  return {
    low: successes === 0 ? 0 : Math.max(0, centre - radius),
    high: successes === total ? 1 : Math.min(1, centre + radius),
  };
}

function rate(successes: number, total: number): HoldoutMetric {
  return total === 0
    ? { value: null, interval: null }
    : { value: successes / total, interval: wilson(successes, total, Z_95) };
}

function requireThreshold(threshold: Threshold): void {
  if (threshold !== null && (!Number.isFinite(threshold) || threshold < 0 || threshold > 1)) {
    throw new Error("threshold must be within 0..1 or null (disabled)");
  }
}

function requireIdentities(samples: Labeled[], seen = new Set<string>()): void {
  for (const sample of samples) {
    if (typeof sample?.id !== "string" || !sample.id.length || sample.id.trim() !== sample.id) {
      throw new Error("every evaluation row needs a nonempty id");
    }
    if (seen.has(sample.id)) throw new Error("duplicate evaluation id or train/test overlap: " + sample.id);
    seen.add(sample.id);
  }
}

function requireObservations(samples: Labeled[]): void {
  for (const sample of samples) {
    if (sample.label !== 0 && sample.label !== 1) throw new Error("evaluation label must be 0 or 1");
    if (!Number.isFinite(sample.score) || sample.score < 0 || sample.score > 1) {
      throw new Error("evaluation score must be within 0..1");
    }
  }
}

/**
 * Positive class: rug. The interval for each rate is a nominal 95% Wilson score
 * interval. For balanced accuracy, average the two 97.5% Wilson intervals for
 * recall and specificity (Bonferroni nominal joint 95% coverage). These are
 * deterministic intervals conditional on the scored test sample, not adjustments
 * for sampling bias, dependence, label error or retrospective measurement.
 */
export function holdoutMetrics(samples: Labeled[], threshold: Threshold): HoldoutMetrics {
  requireThreshold(threshold);
  requireIdentities(samples);
  requireObservations(samples);
  const { truePositives: tp, falsePositives: fp, trueNegatives: tn, falseNegatives: fn } =
    confusionMatrix(samples, threshold);
  const precision = rate(tp, tp + fp);
  const recall = rate(tp, tp + fn);
  const specificity = rate(tn, tn + fp);
  let balancedAccuracy: HoldoutMetric = { value: null, interval: null };
  if (recall.value !== null && specificity.value !== null) {
    const positives = wilson(tp, tp + fn, Z_975);
    const negatives = wilson(tn, tn + fp, Z_975);
    balancedAccuracy = {
      value: (recall.value + specificity.value) / 2,
      interval: {
        low: (positives.low + negatives.low) / 2,
        high: (positives.high + negatives.high) / 2,
      },
    };
  }
  return {
    matrix: { truePositives: tp, falsePositives: fp, trueNegatives: tn, falseNegatives: fn },
    precision, recall, specificity, balancedAccuracy,
  };
}

export type HoldoutEvaluation =
  | { threshold: null; thresholdStatus: "unavailable"; metrics: null }
  | { threshold: null; thresholdStatus: "disabled"; metrics: HoldoutMetrics }
  | { threshold: number; thresholdStatus: "selected"; metrics: HoldoutMetrics };

/**
 * The training threshold search cannot see test rows. Only identity overlap is
 * checked before selection; test outcomes and scores are not read until afterwards.
 * An absent training sample is different from the AUD-013 disabled threshold
 * returned by a search on actual training observations.
 */
export function evaluateHoldout(
  train: Labeled[],
  test: Labeled[],
  minPrecision: number,
  selectThreshold: (train: Labeled[], minPrecision: number) => Threshold = thresholdForF1,
): HoldoutEvaluation {
  if (!Number.isFinite(minPrecision) || minPrecision < 0 || minPrecision > 1) {
    throw new Error("precision floor must be within 0..1");
  }
  const seen = new Set<string>();
  requireIdentities(train, seen);
  requireIdentities(test, seen);
  requireObservations(train);
  if (train.length === 0) return { threshold: null, thresholdStatus: "unavailable", metrics: null };
  const threshold = selectThreshold(train.map(sample => ({ ...sample })), minPrecision);
  const metrics = holdoutMetrics(test, threshold);
  return threshold === null
    ? { threshold, thresholdStatus: "disabled", metrics }
    : { threshold, thresholdStatus: "selected", metrics };
}
