import type { LabelRecord, Resolution } from "@bark/labels";
import type { LabelRecord as HistoricalLabel, LabelProgress } from "@bark/eval";
import { evidence, mapInput, UNKNOWN_PROVENANCE, type Context, type Input } from "../evidence.js";

function claim(r: LabelRecord) {
  return {
    address: r.address, claim: r.label, category: r.kind, assertedBy: r.source,
    observedAt: r.observedAt, sourceConfidence: r.confidence, reference: r.evidence ?? null,
  };
}

/** A source's assertion is an interpretation even if its confidence is 1. */
export function adaptLabel(input: Input<LabelRecord>, context: Context = UNKNOWN_PROVENANCE) {
  return evidence("interpretation", "labels.record", mapInput(input, claim), input.state === "observed"
    ? { ...context, source: input.value.source, observedAt: input.value.observedAt,
        confidence: { basis: "source-reported", score: input.value.confidence } } : context);
}

export function adaptLabelResolution(input: Input<Resolution>, context: Context = UNKNOWN_PROVENANCE) {
  const best = input.state === "observed" ? input.value.best : null;
  return evidence("interpretation", "labels.resolve", mapInput(input, r => r.best === null ? null : ({
    selectedClaim: claim(r.best), conflicts: r.conflicts.map(claim), considered: r.considered.map(claim),
    sourceMarkedStale: r.stale,
  })), best ? { ...context, source: best.source, observedAt: best.observedAt,
    confidence: { basis: "source-reported", score: best.confidence } } : context);
}

/** A historical human/rule-based classification, not a present-day token conclusion. */
export function adaptHistoricalLabel(input: Input<HistoricalLabel>, context: Context = UNKNOWN_PROVENANCE) {
  return evidence("interpretation", "eval.historicalLabel", mapInput(input, r => ({
    mint: r.mint, historicalCategory: r.verdict, references: r.evidence,
  })), input.state === "observed"
    ? { ...context, source: input.value.verifier, observedAt: Date.parse(input.value.labelledAt) / 1000 } : context);
}

export function adaptLabelProgress(input: Input<LabelProgress>, context: Context = UNKNOWN_PROVENANCE) {
  return evidence("fact", "eval.labellingProgress", mapInput(input, r => ({
    labelled: r.labelled, target: r.target, remaining: r.remaining,
    counts: { rug: r.byVerdict.rug, unclear: r.byVerdict.unclear, survivor: r.byVerdict.survivor },
  })), context);
}
