import type { EvidenceReference, ProjectId } from "@bark/project";
import type { LifecycleStepRecord } from "./states.js";

export const LIFECYCLE_EVENT_TYPES = Object.freeze([
  "validation-recorded", "funding-started", "publication-observed",
  "curve-trading-observed", "graduation-pending-observed", "migration-started",
  "graduation-observed", "direct-pool-observed", "incomplete-recorded",
  "creator-departure-recorded", "failure-recorded", "reconciliation-required",
] as const); // Frozen like GUARDS: the log codec reads both catalogues as allowlists.
export type LifecycleEventType = typeof LIFECYCLE_EVENT_TYPES[number];

/** Labels on evidence references, not proof that a requirement has been satisfied. */
export const EVIDENCE_PURPOSES = Object.freeze([
  "draft-validation", "funding-authorization", "source-debit", "in-transit",
  "destination-spendability", "publication", "curve-trading", "graduation-threshold",
  "final-fill", "net-reserves", "protected-successor-liquidity", "funded-pool",
  "ownership", "reconciliation", "failure", "incomplete-stage",
  "creator-departure", "protected-principal", "provider-policy",
] as const);
export type EvidencePurpose = typeof EVIDENCE_PURPOSES[number];

export interface LifecycleEvidenceReference extends EvidenceReference {
  readonly purpose: EvidencePurpose;
}

interface EventFacts {
  readonly launchId: ProjectId;
  /** Scoped to the launch, not a trading authorization or retry token. */
  readonly idempotencyKey: string;
  readonly evidenceRefs: readonly LifecycleEvidenceReference[];
  readonly step: LifecycleStepRecord;
  readonly synthetic?: true;
}

/** Each event has a discriminant and the captured observation, including explicit unknowns. */
export type LifecycleEventOf<T extends LifecycleEventType> = EventFacts & { readonly type: T };
export type LifecycleEvent = {
  [T in LifecycleEventType]: LifecycleEventOf<T>;
}[LifecycleEventType];

/** Append metadata is separate from the supplied event, so repeated appends keep the first clock. */
export interface LoggedLifecycleEvent {
  readonly id: string;
  /** ISO-8601 date-time (with offset) supplied by the log's injected clock. */
  readonly recordedAt: string;
  readonly event: LifecycleEvent;
}
