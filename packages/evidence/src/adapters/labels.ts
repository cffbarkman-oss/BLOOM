import type { LabelRecord, Resolution } from "@bark/labels";
import type { LabelRecord as HistoricalLabel, LabelProgress } from "@bark/eval";
import { evidence, mapInput, UNKNOWN_PROVENANCE, type Context, type Input } from "../evidence.js";

/** A non-null, non-array object. Arrays, functions and primitives are never envelopes. */
function isRecord(value: unknown): value is { readonly [field: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Refuses a malformed envelope or context before any evidence is built, so a
 * caller error can never surface as evidence in a fourth, unnamed state. An
 * observed envelope must carry a record. Messages are fixed text and never
 * echo the rejected input. */
function checked(input: unknown, context: unknown): void {
  if (!isRecord(input)) throw new TypeError("Label evidence input must be an object");
  const state = input["state"];
  if (state !== "unknown" && state !== "unavailable" && state !== "observed") {
    throw new TypeError("Label evidence input state must be unknown, unavailable or observed");
  }
  if (state === "observed" && !isRecord(input["value"])) {
    throw new TypeError("Observed label evidence input must carry a record value");
  }
  if (!isRecord(context)) throw new TypeError("Label evidence context must be an object");
}

/** An ISO-8601 instant with an explicit zone: the shape `@bark/eval` admits for
 * `labelledAt`. Date.parse alone is not enough. It reads a zone-less time in the
 * host's zone and rolls an impossible day (February 30) into the next month. */
const ZONED_INSTANT = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

/** Unix seconds of a historical label decision, or a refusal. Never NaN. */
function labelledSeconds(labelledAt: unknown): number {
  if (typeof labelledAt !== "string") throw new TypeError("Historical label time must be a string");
  const day = ZONED_INSTANT.exec(labelledAt)?.[1];
  const midnight = day === undefined ? Number.NaN : Date.parse(day + "T00:00:00Z");
  const millis = Date.parse(labelledAt);
  if (!Number.isFinite(midnight) || !Number.isFinite(millis) || new Date(midnight).toISOString().slice(0, 10) !== day) {
    throw new RangeError("Historical label time needs an ISO-8601 instant with an explicit zone");
  }
  return millis / 1000;
}

function claim(r: LabelRecord) {
  return {
    address: r.address, claim: r.label, category: r.kind, assertedBy: r.source,
    observedAt: r.observedAt, sourceConfidence: r.confidence, reference: r.evidence ?? null,
  };
}

/** A source's assertion is an interpretation even if its confidence is 1. */
export function adaptLabel(input: Input<LabelRecord>, context: Context = UNKNOWN_PROVENANCE) {
  checked(input, context);
  return evidence("interpretation", "labels.record", mapInput(input, claim), input.state === "observed"
    ? { ...context, source: input.value.source, observedAt: input.value.observedAt,
        confidence: { basis: "source-reported", score: input.value.confidence } } : context);
}

/** Every claim list is checked even when no claim was selected. A malformed
 * resolution is refused, never read as "no label applies". */
export function adaptLabelResolution(input: Input<Resolution>, context: Context = UNKNOWN_PROVENANCE) {
  checked(input, context);
  const best = input.state === "observed" ? input.value.best : null;
  if (input.state === "observed") {
    if (best !== null && !isRecord(best)) throw new TypeError("Label resolution best claim must be a record or null");
    if (!Array.isArray(input.value.conflicts)) throw new TypeError("Label resolution conflicts must be an array");
    if (!Array.isArray(input.value.considered)) throw new TypeError("Label resolution considered claims must be an array");
  }
  return evidence("interpretation", "labels.resolve", mapInput(input, r => r.best === null ? null : ({
    selectedClaim: claim(r.best), conflicts: r.conflicts.map(claim), considered: r.considered.map(claim),
    sourceMarkedStale: r.stale,
  })), best ? { ...context, source: best.source, observedAt: best.observedAt,
    confidence: { basis: "source-reported", score: best.confidence } } : context);
}

/** A historical human/rule-based classification, not a present-day token conclusion. */
export function adaptHistoricalLabel(input: Input<HistoricalLabel>, context: Context = UNKNOWN_PROVENANCE) {
  checked(input, context);
  const provenance = input.state === "observed"
    ? { ...context, source: input.value.verifier, observedAt: labelledSeconds(input.value.labelledAt) } : context;
  return evidence("interpretation", "eval.historicalLabel", mapInput(input, r => ({
    mint: r.mint, historicalCategory: r.verdict, references: r.evidence,
  })), provenance);
}

export function adaptLabelProgress(input: Input<LabelProgress>, context: Context = UNKNOWN_PROVENANCE) {
  checked(input, context);
  return evidence("fact", "eval.labellingProgress", mapInput(input, r => ({
    labelled: r.labelled, target: r.target, remaining: r.remaining,
    counts: { rug: r.byVerdict.rug, unclear: r.byVerdict.unclear, survivor: r.byVerdict.survivor },
  })), context);
}
