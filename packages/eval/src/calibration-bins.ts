/**
 * Reliability bins, expected calibration error and Brier score for probability-scored detectors.
 *
 * `metrics.ts` already has `brierScore` and `calibration` (nonempty buckets only). This module reuses
 * them and adds what an honest calibration report needs on top:
 *
 * - every row is checked first: a label must be exactly 0 or 1 and a score a finite number in 0..1.
 *   `calibration` drops an out-of-range or NaN score silently, so its counts can sum to less than the
 *   sample; here such a row is refused instead.
 * - every bin is returned, empty ones included, with `null` (unmeasured) rates rather than zeros.
 * - expected calibration error (ECE) and maximum calibration error (MCE) over those bins.
 * - the base-rate reference Brier score, so a small Brier score on a rare class is not read as skill.
 *
 * Bins are equal width with the same boundaries as `calibration`: bin b of n holds scores in
 * [b/n, (b+1)/n), and the last bin also holds 1. A score is compared with the boundary b/n itself, not
 * only bucketed by floor(score * n), so 0.29 lands in bin 29 of 100 even though 0.29 * 100 rounds to
 * 28.999999999999996.
 *
 * ECE here is the usual binned estimator: sum over bins of (count / total) * |mean score - observed
 * rate|, computed as sum |score sum - positives| / total. It depends on the bin count, it is biased
 * upward when bins hold few samples, and a low value is a property of this labelled sample only, not
 * a guarantee about future scores. All arithmetic is IEEE double in sample order, so the result is
 * deterministic for a given input order; tests compare with a 1e-12 tolerance.
 */

import { brierScore, type Labeled } from "./metrics.js";

/** The fields calibration reads; a full `Labeled` row fits. */
export type CalibrationSample = Pick<Labeled, "label" | "score">;

export interface ReliabilityBin {
  /** Inclusive lower score boundary, b / bins. */
  low: number;
  /** Exclusive upper boundary, (b + 1) / bins; inclusive for the last bin (holds 1). */
  high: number;
  count: number;
  positives: number;
  /** Mean detector score in the bin; null when the bin is empty. */
  meanScore: number | null;
  /** Share of the bin's rows labelled 1; null when the bin is empty. */
  observedRate: number | null;
  /** |meanScore - observedRate|; null when the bin is empty. */
  gap: number | null;
}

export interface CalibrationSummary {
  bins: number;
  total: number;
  positives: number;
  /** positives / total; null with no samples. */
  baseRate: number | null;
  reliability: ReliabilityBin[];
  /** Count-weighted mean gap over the bins; null with no samples. */
  expectedCalibrationError: number | null;
  /** Largest gap of any nonempty bin; null with no samples. */
  maxCalibrationError: number | null;
  /** Mean squared error of score against label; null with no samples. */
  brierScore: number | null;
  /** Brier score of always predicting the base rate: baseRate * (1 - baseRate). */
  referenceBrierScore: number | null;
  /**
   * 1 - brierScore / referenceBrierScore. Null with no samples or when only one class is present
   * (the reference is 0, so there is nothing to be skilful against). Can be negative.
   */
  brierSkill: number | null;
  /** Warnings a report should print before any of the numbers above. */
  warnings: string[];
}

/** Upper bound on the bin count, so a typo cannot allocate a huge table. */
export const MAX_CALIBRATION_BINS = 10_000;

/** Fewer rows than this in a nonempty bin make its observed rate noise (same cut as `evaluate`). */
const SMALL_BIN = 30;

function requireBins(bins: number): void {
  if (!Number.isSafeInteger(bins) || bins < 1 || bins > MAX_CALIBRATION_BINS) {
    throw new Error("calibration bins must be an integer within 1.." + MAX_CALIBRATION_BINS + ", got " + String(bins));
  }
}

function requireSamples(samples: readonly CalibrationSample[]): void {
  if (!Array.isArray(samples)) throw new Error("calibration samples must be an array");
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i];
    // a boolean label is the same shape and a different value; see confusionMatrix
    if (sample?.label !== 0 && sample?.label !== 1) {
      throw new Error("calibration label must be 0 or 1 at row " + i + ", got " + String(sample?.label));
    }
    if (typeof sample.score !== "number" || !Number.isFinite(sample.score) || sample.score < 0 || sample.score > 1) {
      throw new Error("calibration score must be a finite number within 0..1 at row " + i + ", got " + String(sample.score));
    }
  }
}

/** The bin of a checked score, using the same boundaries as `calibration` in metrics.ts. */
function binOf(score: number, bins: number): number {
  let b = Math.floor(score * bins);
  if (b > bins - 1) b = bins - 1;
  // score * bins is off by at most one rounding step, so one correction either way is enough
  if (b < bins - 1 && score >= (b + 1) / bins) b += 1;
  else if (b > 0 && score < b / bins) b -= 1;
  return b;
}

interface BinTotals {
  count: number[];
  positives: number[];
  scoreSum: number[];
}

function binTotals(samples: readonly CalibrationSample[], bins: number): BinTotals {
  const count = Array.from({ length: bins }, () => 0);
  const positives = Array.from({ length: bins }, () => 0);
  const scoreSum = Array.from({ length: bins }, () => 0);
  for (const sample of samples) {
    const b = binOf(sample.score, bins);
    count[b] += 1;
    positives[b] += sample.label;
    scoreSum[b] += sample.score;
  }
  return { count, positives, scoreSum };
}

function binRows(totals: BinTotals, bins: number): ReliabilityBin[] {
  const table: ReliabilityBin[] = [];
  for (let b = 0; b < bins; b += 1) {
    const count = totals.count[b];
    const positives = totals.positives[b];
    const meanScore = count === 0 ? null : totals.scoreSum[b] / count;
    const observedRate = count === 0 ? null : positives / count;
    table.push({
      low: b / bins,
      high: (b + 1) / bins,
      count,
      positives,
      meanScore,
      observedRate,
      gap: meanScore === null || observedRate === null ? null : Math.abs(meanScore - observedRate),
    });
  }
  return table;
}

/** Every equal-width bin, empty ones included. Refuses malformed rows instead of dropping them. */
export function reliabilityBins(samples: readonly CalibrationSample[], bins = 10): ReliabilityBin[] {
  requireBins(bins);
  requireSamples(samples);
  return binRows(binTotals(samples, bins), bins);
}

/** Binned expected calibration error; null with no samples (unmeasured, not perfect). */
export function expectedCalibrationError(samples: readonly CalibrationSample[], bins = 10): number | null {
  requireBins(bins);
  requireSamples(samples);
  return eceOf(binTotals(samples, bins), samples.length);
}

function eceOf(totals: BinTotals, total: number): number | null {
  if (total === 0) return null;
  let sum = 0;
  for (let b = 0; b < totals.count.length; b += 1) sum += Math.abs(totals.scoreSum[b] - totals.positives[b]);
  return sum / total;
}

/** Reliability table, ECE, MCE and Brier scores for one labelled, scored sample. */
export function calibrationSummary(samples: readonly CalibrationSample[], options: { bins?: number } = {}): CalibrationSummary {
  const bins = options.bins ?? 10;
  requireBins(bins);
  requireSamples(samples);
  const totals = binTotals(samples, bins);
  const reliability = binRows(totals, bins);
  const total = samples.length;
  let positives = 0;
  for (const sample of samples) positives += sample.label;

  let maxCalibrationError: number | null = null;
  let emptyBins = 0;
  let smallBins = 0;
  for (const row of reliability) {
    if (row.gap === null) {
      emptyBins += 1;
      continue;
    }
    if (row.count < SMALL_BIN) smallBins += 1;
    if (maxCalibrationError === null || row.gap > maxCalibrationError) maxCalibrationError = row.gap;
  }

  const baseRate = total === 0 ? null : positives / total;
  const brier = total === 0 ? null : brierScore(samples as Labeled[]);
  const referenceBrierScore = baseRate === null ? null : baseRate * (1 - baseRate);
  const brierSkill = brier === null || referenceBrierScore === null || referenceBrierScore === 0
    ? null
    : 1 - brier / referenceBrierScore;

  const warnings: string[] = [];
  if (total === 0) {
    warnings.push("no samples: calibration is unmeasured, not perfect");
  } else {
    if (positives === 0 || positives === total) {
      warnings.push("only one class present: Brier skill is undefined and calibration says nothing about the other class");
    }
    if (smallBins > 0) {
      warnings.push(smallBins + " of " + (bins - emptyBins) + " nonempty bins hold fewer than " + SMALL_BIN
        + " samples: their observed rates are noise and binned ECE is biased upward at this size");
    }
    if (emptyBins > 0) warnings.push(emptyBins + " of " + bins + " bins are empty: no evidence for those score ranges");
  }

  return {
    bins,
    total,
    positives,
    baseRate,
    reliability,
    expectedCalibrationError: eceOf(totals, total),
    maxCalibrationError,
    brierScore: brier,
    referenceBrierScore,
    brierSkill,
    warnings,
  };
}
