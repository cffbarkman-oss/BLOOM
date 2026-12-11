
/**
 * Precision and recall, computed per source rather than pooled.
 *
 * The label file has two populations: promoted feeds where about a quarter survive, and uniform launchpad
 * samples where none did. A detector scored on the pooled file reports a number that describes the mix, not
 * the detector. This module makes the split the default by keying every metric on a source.
 */

export type ScoredVerdict = "rug" | "survivor";

export interface ScoredRecord {
  source: string;
  /** Ground truth, decidable labels only. */
  label: ScoredVerdict;
  /** The detector's call. */
  predicted: ScoredVerdict;
}

export interface ScoreConfusion {
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  trueNegatives: number;
  /** Positive class is rug. */
  precision: number | null;
  recall: number | null;
  total: number;
}

export function confusionCounts(records: Array<{ label: ScoredVerdict; predicted: ScoredVerdict }>): ScoreConfusion {
  let truePositives = 0;
  let falsePositives = 0;
  let falseNegatives = 0;
  let trueNegatives = 0;
  for (const record of records) {
    // an unexpected verdict is not a true negative: counting one as such would score a
    // missing or malformed call as a correct rejection, which is the same shape of lie
    // as a confusion matrix that reports a class nobody observed
    if (record.label !== "rug" && record.label !== "survivor") {
      throw new Error("label must be rug or survivor, got " + String(record.label));
    }
    if (record.predicted !== "rug" && record.predicted !== "survivor") {
      throw new Error("predicted must be rug or survivor, got " + String(record.predicted));
    }
    if (record.label === "rug" && record.predicted === "rug") truePositives += 1;
    else if (record.label === "survivor" && record.predicted === "rug") falsePositives += 1;
    else if (record.label === "rug" && record.predicted === "survivor") falseNegatives += 1;
    else trueNegatives += 1;
  }
  const positives = truePositives + falsePositives;
  const actualPositives = truePositives + falseNegatives;
  return {
    truePositives,
    falsePositives,
    falseNegatives,
    trueNegatives,
    precision: positives === 0 ? null : truePositives / positives,
    recall: actualPositives === 0 ? null : truePositives / actualPositives,
    total: records.length,
  };
}

/** One confusion per source, in first-seen order. */
export function countsBySource(records: ScoredRecord[]): Array<{ source: string; confusion: ScoreConfusion }> {
  const groups = new Map<string, Array<{ label: ScoredVerdict; predicted: ScoredVerdict }>>();
  for (const record of records) {
    const group = groups.get(record.source) ?? [];
    group.push({ label: record.label, predicted: record.predicted });
    groups.set(record.source, group);
  }
  return [...groups.entries()].map(([source, group]) => ({ source, confusion: confusionCounts(group) }));
}

/** The always-rug detector, useful because its precision IS the source base rate. */
export function alwaysRug(records: Array<{ label: ScoredVerdict }>): Array<{ label: ScoredVerdict; predicted: ScoredVerdict }> {
  return records.map((record) => ({ label: record.label, predicted: "rug" as const }));
}
