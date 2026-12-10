import type { Labeled } from "./metrics.js";
import { evaluateHoldout, type HoldoutEvaluation } from "./holdout-metrics.js";
import { HOLDOUT_COHORTS, type EvalProtocol, type HoldoutLabel, type HoldoutSplits, type SplitIds } from "./protocol.js";
import type { SignalObservation } from "./signal-cache.js";

/** Existing cached holder signals from matrix-offline.mjs; evaluation-only operating
 * points never update the historical working rules or any detector implementation.
 * Owner count is mapped monotonically to 0..1, higher = smaller count.
 * The legacy union has only a binary output; invent no continuous union weights. */
export const HOLDOUT_DETECTORS = [
  { id: "share", description: "Top-ten owner concentration (raw share)", score: (r: SignalObservation) => r.share },
  { id: "owners", description: "Low owner count (1 / (1 + owners))", score: (r: SignalObservation) => 1 / (1 + r.owners) },
  { id: "union", description: "Existing concentration >= 0.3 OR owners < 50 (binary rule)", score: (r: SignalObservation) => r.share >= 0.3 || r.owners < 50 ? 1 : 0 },
] as const;

export interface HoldoutLabelCounts {
  total: number;
  rug: number;
  unclear: number;
  survivor: number;
}

export function holdoutLabelCounts(rows: readonly HoldoutLabel[]): HoldoutLabelCounts {
  const counts = { total: rows.length, rug: 0, unclear: 0, survivor: 0 };
  for (const row of rows) counts[row.verdict] += 1;
  return counts;
}

function coverage(rows: readonly HoldoutLabel[], cache: ReadonlyMap<string, SignalObservation>) {
  const labels = holdoutLabelCounts(rows);
  // Unclear are not binary outcomes, even if their features exist.
  const binary = rows.filter(row => row.verdict !== "unclear");
  const scored = binary.filter(row => cache.has(row.id));
  const missing = binary.filter(row => !cache.has(row.id));
  return {
    labels,
    unclearExcluded: labels.unclear,
    scored: holdoutLabelCounts(scored),
    missingSignals: holdoutLabelCounts(missing),
  };
}

function getRows(ids: readonly string[], byId: ReadonlyMap<string, HoldoutLabel>): HoldoutLabel[] {
  return ids.map(id => {
    const row = byId.get(id);
    if (row === undefined) throw new Error("unknown split id: " + id);
    return row;
  });
}

function requirePartition(split: SplitIds, byId: ReadonlyMap<string, HoldoutLabel>): void {
  const all = [...split.train, ...split.test, ...split.excluded];
  if (all.length !== byId.size || new Set(all).size !== all.length || all.some(id => !byId.has(id))) {
    throw new Error("split is not a disjoint complete label partition");
  }
}

function detectorRows(rows: readonly HoldoutLabel[], cache: ReadonlyMap<string, SignalObservation>, score: (r: SignalObservation) => number): Labeled[] {
  const observations: Labeled[] = [];
  for (const row of rows) {
    if (row.verdict === "unclear") continue;
    const observation = cache.get(row.id);
    if (observation === undefined) continue;
    // After protocol-defined eligibility filtering, defer computing the
    // binary outcome and score until the selected threshold is used. The
    // selector receives copies of training rows only.
    observations.push({
      id: row.id,
      get label(): 0 | 1 { return row.verdict === "rug" ? 1 : 0; },
      get score(): number { return score(observation); },
    });
  }
  return observations;
}

function evaluateSplit(
  split: SplitIds,
  byId: ReadonlyMap<string, HoldoutLabel>,
  cache: ReadonlyMap<string, SignalObservation>,
  protocol: EvalProtocol,
) {
  requirePartition(split, byId);
  const train = getRows(split.train, byId);
  const test = getRows(split.test, byId);
  const excluded = getRows(split.excluded, byId);
  const detectors = HOLDOUT_DETECTORS.map(detector => {
    const result: HoldoutEvaluation = evaluateHoldout(
      detectorRows(train, cache, detector.score),
      detectorRows(test, cache, detector.score),
      protocol.threshold.minPrecision,
    );
    return { id: detector.id, description: detector.description, calibration: protocol.calibration, ...result };
  });
  return {
    train: coverage(train, cache),
    test: coverage(test, cache),
    excluded: holdoutLabelCounts(excluded),
    cohorts: HOLDOUT_COHORTS
      .filter(cohort => [...train, ...test, ...excluded].some(row => row.cohort === cohort))
      .map(cohort => ({
        cohort,
        train: coverage(train.filter(row => row.cohort === cohort), cache),
        test: coverage(test.filter(row => row.cohort === cohort), cache),
        excluded: holdoutLabelCounts(excluded.filter(row => row.cohort === cohort)),
      })),
    detectors,
  };
}

export function buildHoldoutResults(
  labels: readonly HoldoutLabel[],
  splits: HoldoutSplits,
  cache: ReadonlyMap<string, SignalObservation>,
  protocol: EvalProtocol,
) {
  const byId = new Map(labels.map(row => [row.id, row]));
  if (labels.length !== byId.size) throw new Error("duplicate label id");
  return {
    labels: holdoutLabelCounts(labels),
    coverage: coverage(labels, cache),
    missingLaunchSlots: labels.filter(row => row.launchSlot === null).length,
    splits: {
      temporal: evaluateSplit(splits.temporal, byId, cache, protocol),
      stratified: evaluateSplit(splits.stratified, byId, cache, protocol),
    },
  };
}

export type HoldoutResults = ReturnType<typeof buildHoldoutResults>;
