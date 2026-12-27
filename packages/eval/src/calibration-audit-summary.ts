/**
 * One deterministic record of how well a detector's scores are calibrated, how uncertain that
 * calibration figure is, and, optionally, how far a blind human audit agrees with the rule labels.
 *
 * It composes four existing pieces and relaxes none of their rules:
 *
 * - `calibrationSummary` (calibration-bins.ts): every equal-width reliability bin, empty ones with
 *   `null` rates, expected and maximum calibration error, Brier score and Brier skill. A label must be
 *   exactly 0 or 1 and a score a finite number in 0..1; a malformed row is refused, never dropped.
 * - `expectedCalibrationError` and `brierScore` as bootstrap metrics: `bootstrapInterval`
 *   (bootstrap.ts) resamples the rows from a seeded mulberry32 stream and reports type-7
 *   percentile bounds for each metric. Both metrics are bootstrapped with the same seed over the same row count, so their
 *   resamples are identical (paired) and the two intervals describe the same resampled datasets.
 * - `auditAgreement` (audit.ts): raw agreement, Cohen's kappa on decidable pairs, and every
 *   disagreement. This summary adds how many pairs kappa could not use because one side said
 *   "unclear", and reports an empty audit's agreement rate as `null` (unmeasured) rather than the 0
 *   that `auditAgreement` returns for no rows.
 *
 * Honesty rules:
 * - Missing evidence is never good evidence. With no samples, ECE, MCE and Brier are `null` and both
 *   bootstraps report "insufficient-samples", never 0. No audit rows gives `null` rate and kappa.
 * - Binned ECE is biased upward when bins hold few rows, and a resample repeats rows, so the
 *   percentile interval need not contain the full-sample estimate. When it does not, a warning says so;
 *   the summary never moves the bounds.
 * - The bin count is checked here: `calibrationSummary` would silently turn a missing bin count
 *   into 10 bins.
 *
 * Inputs are never mutated. All arithmetic is IEEE double in input order, so the same input in the
 * same order gives the same summary on every platform. A good summary is a property of this
 * labelled sample only, not a guarantee about future scores, and not evidence of live skill.
 */

import { auditAgreement, type AuditAgreement } from "./audit.js";
import { bootstrapInterval, type BootstrapResult } from "./bootstrap.js";
import {
  calibrationSummary,
  expectedCalibrationError,
  MAX_CALIBRATION_BINS,
  type CalibrationSample,
  type ReliabilityBin,
} from "./calibration-bins.js";
import { brierScore, type Labeled } from "./metrics.js";

type Verdict = "rug" | "survivor" | "unclear";

export interface EvalBootstrapSettings {
  /** Unsigned 32-bit seed; the same seed gives the same bounds. */
  seed: number;
  /** Resample count, 1..MAX_RESAMPLES of bootstrap.ts. Use at least 1_000 for a reported interval. */
  resamples: number;
  /** Two-sided confidence in (0, 1); default 0.95. */
  confidence?: number;
  /** Fewest rows the bootstrap runs on, at least 2; default 30. */
  minSamples?: number;
}

export interface EvalAuditPairs {
  /** Blind human verdicts, one per sheet row. */
  human: ReadonlyArray<{ mint: string; verdict: Verdict }>;
  /** The rule's verdicts for the same mints, kept apart from the sheet while it was reviewed. */
  key: ReadonlyArray<{ mint: string; rule: Verdict }>;
}

export interface EvalCalibrationAuditInput {
  /** Labelled detector scores. */
  samples: readonly CalibrationSample[];
  /** Equal-width bin count, an integer within 1..MAX_CALIBRATION_BINS. */
  binCount: number;
  bootstrap: EvalBootstrapSettings;
  /** Omit when no blind audit was run. */
  audit?: EvalAuditPairs;
}

/**
 * - `not-requested`: no audit input was given.
 * - `empty`: the audit had no rows; rate and kappa are `null` (unmeasured).
 * - `measured`: one or more human rows were each matched one-to-one with a key row.
 */
export type EvalAuditStatus = "not-requested" | "empty" | "measured";

export interface EvalAuditDiagnostics {
  status: Exclude<EvalAuditStatus, "not-requested">;
  /** Matched pairs. */
  total: number;
  /** Pairs with the same verdict, "unclear" with "unclear" included. */
  agree: number;
  /** agree / total; null with no pairs. */
  rate: number | null;
  /** Pairs where neither side said "unclear": the only pairs kappa uses. */
  decidablePairs: number;
  /** Pairs where at least one side said "unclear"; left out of kappa. */
  unclearPairs: number;
  /** Cohen's kappa on the decidable pairs; null when it is undefined there. */
  kappa: number | null;
  /** Every disagreement in human-sheet order, never a rounded share. */
  disagreements: AuditAgreement["disagreements"];
}

export interface EvalCalibrationAuditSummary {
  sampleCount: number;
  positives: number;
  /** positives / sampleCount; null with no samples. */
  baseRate: number | null;
  binCount: number;
  /** Bins holding no sample; their rates are null, not zero. */
  emptyBinCount: number;
  /** Every bin, empty ones included, lowest scores first. */
  reliability: ReliabilityBin[];
  /** Count-weighted mean bin gap; null with no samples. */
  expectedCalibrationError: number | null;
  /** Largest gap of any nonempty bin; null with no samples. */
  maxCalibrationError: number | null;
  /** Mean squared error of score against label; null with no samples. */
  brierScore: number | null;
  /** 1 - brierScore / reference; null with no samples or only one class. Can be negative. */
  brierSkill: number | null;
  /** Percentile bootstrap of the binned ECE at `binCount` bins. */
  eceBootstrap: BootstrapResult;
  /** Percentile bootstrap of the Brier score, paired with `eceBootstrap` (same resamples). */
  brierBootstrap: BootstrapResult;
  auditStatus: EvalAuditStatus;
  /** Null when no audit input was given. */
  audit: EvalAuditDiagnostics | null;
  /** Warnings a report should print before any number above. */
  warnings: string[];
}

function checkBinCount(binCount: unknown): number {
  if (typeof binCount !== "number" || !Number.isSafeInteger(binCount) || binCount < 1 || binCount > MAX_CALIBRATION_BINS) {
    throw new Error("binCount must be an integer within 1.." + MAX_CALIBRATION_BINS + ", got " + String(binCount));
  }
  return binCount;
}

function checkBootstrapSettings(settings: unknown): EvalBootstrapSettings {
  if (settings === null || typeof settings !== "object") throw new Error("bootstrap settings must be an object");
  return settings as EvalBootstrapSettings;
}

function checkAuditPairs(audit: unknown): EvalAuditPairs {
  if (audit === null || typeof audit !== "object") throw new Error("audit must be an object when given");
  const { human, key } = audit as Partial<EvalAuditPairs>;
  if (!Array.isArray(human) || !Array.isArray(key)) throw new Error("audit.human and audit.key must be arrays");
  return audit as EvalAuditPairs;
}

/**
 * Agreement diagnostics. `auditAgreement` checks every row and the one-to-one match first,
 * so the counts below only see checked input.
 *
 * A pair is decidable when neither side is "unclear". With H human "unclear" verdicts, R rule
 * "unclear" verdicts and B pairs where both are "unclear", the pairs with any "unclear" number
 * H + R - B. B is H minus the disagreements whose human side is "unclear", because a human "unclear"
 * either matches a rule "unclear" or is listed as a disagreement.
 */
function auditDiagnostics(pairs: EvalAuditPairs): EvalAuditDiagnostics {
  const agreement = auditAgreement(pairs.human.slice(), pairs.key.slice());
  let humanUnclear = 0;
  for (const entry of pairs.human) if (entry.verdict === "unclear") humanUnclear += 1;
  let ruleUnclear = 0;
  for (const entry of pairs.key) if (entry.rule === "unclear") ruleUnclear += 1;
  let humanUnclearDisagreements = 0;
  for (const entry of agreement.disagreements) if (entry.human === "unclear") humanUnclearDisagreements += 1;
  const bothUnclear = humanUnclear - humanUnclearDisagreements;
  const unclearPairs = humanUnclear + ruleUnclear - bothUnclear;
  return {
    status: agreement.total === 0 ? "empty" : "measured",
    total: agreement.total,
    agree: agreement.agree,
    rate: agreement.total === 0 ? null : agreement.rate,
    decidablePairs: agreement.total - unclearPairs,
    unclearPairs,
    kappa: agreement.kappa,
    disagreements: agreement.disagreements,
  };
}

function bootstrapWarnings(name: string, result: BootstrapResult): string[] {
  if (result.status === "insufficient-samples") {
    return [name + " bootstrap not run (" + result.sampleCount + " rows, minimum " + result.minSamples
      + "): no interval, which is not a narrow interval"];
  }
  if (result.status === "unmeasured") return [name + " is unmeasured on the full sample, so it has no interval"];
  if (result.interval === null) return [name + " bootstrap measured no resample, so it has no interval"];
  if (result.estimate < result.interval.low || result.estimate > result.interval.high) {
    return [name + " estimate falls outside its own bootstrap interval (small-sample bias)"];
  }
  return [];
}

function auditWarnings(audit: EvalAuditDiagnostics): string[] {
  if (audit.status === "empty") return ["audit has no rows: agreement is unmeasured, not perfect"];
  const warnings: string[] = [];
  if (audit.unclearPairs > 0) {
    warnings.push(audit.unclearPairs + " of " + audit.total + " audit pairs hold an unclear verdict, so kappa leaves them out");
  }
  if (audit.kappa === null) {
    warnings.push("audit kappa is unmeasured: the decidable pairs are empty or use one class only");
  }
  return warnings;
}

/**
 * Calibration, bootstrap and (with `audit`) agreement summary for one labelled, scored sample.
 * Malformed input throws; nothing is summarised on part of it.
 */
export function summarizeEvalCalibrationAudit(input: EvalCalibrationAuditInput): EvalCalibrationAuditSummary {
  if (input === null || typeof input !== "object") throw new Error("calibration audit input must be an object");
  const binCount = checkBinCount(input.binCount);
  const settings = checkBootstrapSettings(input.bootstrap);
  const summary = calibrationSummary(input.samples, { bins: binCount });

  let emptyBinCount = 0;
  for (const bin of summary.reliability) if (bin.count === 0) emptyBinCount += 1;

  const options = {
    seed: settings.seed,
    resamples: settings.resamples,
    confidence: settings.confidence,
    minSamples: settings.minSamples,
  };
  const eceBootstrap = bootstrapInterval(
    input.samples,
    (resample) => expectedCalibrationError(resample, binCount),
    options,
  );
  const brierBootstrap = bootstrapInterval(
    input.samples,
    (resample) => brierScore(resample as Labeled[]),
    options,
  );

  const audit = input.audit === undefined ? null : auditDiagnostics(checkAuditPairs(input.audit));

  return {
    sampleCount: summary.total,
    positives: summary.positives,
    baseRate: summary.baseRate,
    binCount,
    emptyBinCount,
    reliability: summary.reliability,
    expectedCalibrationError: summary.expectedCalibrationError,
    maxCalibrationError: summary.maxCalibrationError,
    brierScore: summary.brierScore,
    brierSkill: summary.brierSkill,
    eceBootstrap,
    brierBootstrap,
    auditStatus: audit === null ? "not-requested" : audit.status,
    audit,
    warnings: [
      ...summary.warnings,
      ...bootstrapWarnings("ECE", eceBootstrap),
      ...bootstrapWarnings("Brier score", brierBootstrap),
      ...(audit === null ? [] : auditWarnings(audit)),
    ],
  };
}
