/**
 * One evaluation report per detector: reliability bins, calibration errors, Brier skill and,
 * optionally, a threshold selected on training rows and measured on the same rows.
 *
 * `calibrationSummary` (calibration-bins.ts) and `evaluateHoldout` (holdout-metrics.ts) each answer
 * half of "is this detector any good". A reader who sees only one half can be misled: a detector can
 * have a small Brier score and no skill over the base rate, or a good confusion matrix at a threshold
 * while its scores are badly calibrated. This module puts both halves into one deterministic record.
 *
 * Rules, all inherited from the two modules it composes and none relaxed here:
 *
 * - malformed rows are refused, never dropped: a label must be exactly 0 or 1 and a score a finite
 *   number in 0..1, so the reported sample count is the input length.
 * - an empty bin keeps `null` rates (unmeasured), and the report counts how many bins are empty.
 * - Brier skill is 1 - brier / reference, where the reference is the Brier score of always
 *   predicting the base rate. With only one class present the reference is 0, and skill is `null`
 *   rather than the NaN of 0 / 0.
 * - the holdout threshold is selected on `holdout.train` only and then measured on `samples`, so the
 *   calibration and the threshold metrics describe exactly the same held-out rows. A training row
 *   whose id also appears in `samples` is refused as leakage.
 *
 * The bin count is checked here before it reaches `calibrationSummary`, whose options default would
 * otherwise silently turn a missing or null bin count into 10 bins.
 *
 * Inputs are never mutated. All arithmetic is IEEE double in sample order, so the same input in the
 * same order gives the same report. A good report is a property of this labelled sample only, not a
 * guarantee about future scores.
 */

import { calibrationSummary, MAX_CALIBRATION_BINS, type CalibrationSample, type ReliabilityBin } from "./calibration-bins.js";
import { evaluateHoldout, type HoldoutEvaluation } from "./holdout-metrics.js";
import type { Labeled } from "./metrics.js";

/** Longest detector id a report accepts, so an id cannot smuggle a large payload into a report. */
export const MAX_DETECTOR_ID_LENGTH = 128;

export interface DetectorHoldoutInput {
  /** Rows the threshold is selected on. They must have ids, and none may also be in `samples`. */
  train: readonly Labeled[];
  /** Precision floor passed to the threshold search, within 0..1. */
  minPrecision: number;
}

export interface DetectorEvalInput {
  detectorId: string;
  /**
   * Held-out labelled scores. Calibration is always measured on them; with `holdout` set they are
   * also the threshold test rows, and then each one needs a unique, nonempty id.
   */
  samples: readonly CalibrationSample[];
  /** Equal-width bin count, an integer within 1..MAX_CALIBRATION_BINS. */
  binCount: number;
  /** Omit for a calibration-only report. */
  holdout?: DetectorHoldoutInput;
}

/**
 * - `not-requested`: no `holdout` input was given.
 * - `unavailable`: the training sample was empty, so no threshold exists.
 * - `disabled`: the training search found no threshold meeting the precision floor; it flags nothing.
 * - `selected`: a numeric threshold was chosen on training rows only, then measured on `samples`.
 */
export type DetectorHoldoutStatus = "not-requested" | HoldoutEvaluation["thresholdStatus"];

export interface DetectorEvalReport {
  detectorId: string;
  sampleCount: number;
  positives: number;
  /** positives / sampleCount; null with no samples. */
  baseRate: number | null;
  binCount: number;
  /** Bins holding no sample; their rates are null (unmeasured), not zero. */
  emptyBinCount: number;
  /** Every bin, empty ones included, lowest scores first. */
  reliability: ReliabilityBin[];
  /** Count-weighted mean bin gap; null with no samples. */
  expectedCalibrationError: number | null;
  /** Largest gap of any nonempty bin; null with no samples. */
  maxCalibrationError: number | null;
  /** Mean squared error of score against label; null with no samples. */
  brierScore: number | null;
  /** Brier score of always predicting the base rate; null when there are no samples. */
  referenceBrierScore: number | null;
  /** 1 - brierScore / referenceBrierScore; null with no samples or with a reference of 0. Can be negative. */
  brierSkill: number | null;
  holdoutStatus: DetectorHoldoutStatus;
  /** The threshold evaluation on `samples`; null when not requested. */
  holdout: HoldoutEvaluation | null;
  /** Warnings a report should print before any number above. */
  warnings: string[];
}

function checkDetectorId(detectorId: unknown): string {
  if (typeof detectorId !== "string" || detectorId.length === 0 || detectorId.length > MAX_DETECTOR_ID_LENGTH
    || detectorId.trim() !== detectorId || /[\u0000-\u001f\u007f]/u.test(detectorId)) {
    throw new Error("detectorId must be a trimmed string of 1.." + MAX_DETECTOR_ID_LENGTH
      + " characters without control characters");
  }
  return detectorId;
}

function checkBinCount(binCount: unknown): number {
  if (typeof binCount !== "number" || !Number.isSafeInteger(binCount) || binCount < 1 || binCount > MAX_CALIBRATION_BINS) {
    throw new Error("binCount must be an integer within 1.." + MAX_CALIBRATION_BINS + ", got " + String(binCount));
  }
  return binCount;
}

function checkHoldoutInput(holdout: unknown): DetectorHoldoutInput {
  if (holdout === null || typeof holdout !== "object") throw new Error("holdout must be an object when given");
  const { train } = holdout as Partial<DetectorHoldoutInput>;
  if (!Array.isArray(train)) throw new Error("holdout.train must be an array");
  return holdout as DetectorHoldoutInput;
}

function holdoutWarnings(evaluation: HoldoutEvaluation): string[] {
  if (evaluation.thresholdStatus === "unavailable") {
    return ["holdout threshold unavailable: no training rows, so no threshold metrics exist"];
  }
  if (evaluation.thresholdStatus === "disabled") {
    return ["holdout threshold disabled: no training threshold met the precision floor; the detector flags nothing"];
  }
  return [];
}

/**
 * Calibration (and, with `holdout`, threshold) report for one detector. Malformed input throws; nothing is
 * reported on part of it.
 */
export function buildDetectorEvalReport(input: DetectorEvalInput): DetectorEvalReport {
  if (input === null || typeof input !== "object") throw new Error("detector evaluation input must be an object");
  const detectorId = checkDetectorId(input.detectorId);
  const binCount = checkBinCount(input.binCount);
  const summary = calibrationSummary(input.samples, { bins: binCount });

  let emptyBinCount = 0;
  for (const bin of summary.reliability) if (bin.count === 0) emptyBinCount += 1;

  let holdout: HoldoutEvaluation | null = null;
  let holdoutStatus: DetectorHoldoutStatus = "not-requested";
  if (input.holdout !== undefined) {
    const { train, minPrecision } = checkHoldoutInput(input.holdout);
    // Copies of the arrays only: evaluateHoldout takes mutable arrays and copies training rows itself.
    // Test rows without an id are refused there, as is any id shared with a training row.
    holdout = evaluateHoldout(train.slice(), input.samples.slice() as Labeled[], minPrecision);
    holdoutStatus = holdout.thresholdStatus;
  }

  return {
    detectorId,
    sampleCount: summary.total,
    positives: summary.positives,
    baseRate: summary.baseRate,
    binCount,
    emptyBinCount,
    reliability: summary.reliability,
    expectedCalibrationError: summary.expectedCalibrationError,
    maxCalibrationError: summary.maxCalibrationError,
    brierScore: summary.brierScore,
    referenceBrierScore: summary.referenceBrierScore,
    brierSkill: summary.brierSkill,
    holdoutStatus,
    holdout,
    warnings: [...summary.warnings, ...(holdout === null ? [] : holdoutWarnings(holdout))],
  };
}
