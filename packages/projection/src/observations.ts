import type { EvidenceReference, Timestamp } from "@bark/project";
import type { Commitment, FixtureEvent } from "./source.js";

/** Coverage of an observation, not a confidence or safety score. */
export type Coverage = "observed" | "partial" | "truncated" | "unknown";
interface Metadata {
  readonly source: string;
  readonly programId: string;
  readonly observedAt: Timestamp;
  readonly commitment: Commitment;
  readonly evidence: EvidenceReference;
  readonly slot: number;
}
export interface Observed<T> extends Metadata {
  readonly status: "observed";
  readonly value: T;
  readonly coverage: Coverage;
}
export type Observation<T> =
  | Observed<T>
  | (Metadata & { readonly status: "unavailable"; readonly coverage: "unknown"; readonly reason: string })
  | { readonly status: "unknown"; readonly coverage: "unknown"; readonly commitment: Commitment;
      readonly source: null; readonly observedAt: null; readonly programId: null; readonly evidence: null; readonly slot: null };

export function unknown<T>(commitment: Commitment): Observation<T> {
  return { status: "unknown", coverage: "unknown", commitment, source: null, observedAt: null,
    programId: null, evidence: null, slot: null };
}

function metadata(event: FixtureEvent): Metadata {
  return { source: event.source, programId: event.programId, observedAt: event.observedAt, slot: event.slot,
    commitment: event.commitment, evidence: { id: event.id, source: event.source, observedAt: event.observedAt } };
}
export function observed<T>(event: FixtureEvent, value: T, coverage: Coverage = "observed"): Observed<T> {
  return { ...metadata(event), status: "observed", value, coverage };
}
export function unavailable<T>(event: FixtureEvent, reason: string): Observation<T> {
  return { ...metadata(event), status: "unavailable", coverage: "unknown", reason };
}
