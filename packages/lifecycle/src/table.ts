import type { EvidencePurpose, LifecycleEventType } from "./events.js";
import type { LifecycleState, ReviewAction } from "./states.js";

export interface LifecycleTransition {
  readonly from: LifecycleState;
  readonly event: LifecycleEventType;
  readonly to: LifecycleState;
  readonly guard: string;
  readonly evidenceRequirement: readonly EvidencePurpose[];
  /** Candidate read-only actions after a transition, not a grant of authority. */
  readonly permittedNextActions: readonly ReviewAction[];
}

/**
 * Freeze the table, its rows and the lists in them. Returns the same value with the same literal types.
 * Every field is covered, so a list that is added to LifecycleTransition later is frozen too.
 */
function deepFrozen<T extends readonly LifecycleTransition[]>(rows: T): T {
  for (const row of rows) {
    for (const field of Object.values(row)) Object.freeze(field); // Text is immutable and stays as it is.
    Object.freeze(row);
  }
  Object.freeze(rows);
  return rows;
}

/**
 * Declarative candidate graph only. Every named guard denies in this scaffold.
 * Recovery is limited to reviewing evidence; no route automatically retries
 * an effect or resumes execution from an unresolved step.
 * Frozen at runtime, so no importer can add, redirect or relabel a transition.
 */
export const TRANSITION_TABLE = deepFrozen([
  {
    from: "draft", event: "validation-recorded", to: "validated", guard: "validateDraft",
    evidenceRequirement: ["draft-validation", "provider-policy"],
    permittedNextActions: ["inspect-record", "inspect-evidence"],
  },
  {
    from: "validated", event: "funding-started", to: "funding", guard: "beginFunding",
    evidenceRequirement: ["funding-authorization", "reconciliation", "provider-policy"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "request-reconciliation"],
  },
  {
    from: "funding", event: "publication-observed", to: "published", guard: "observePublication",
    evidenceRequirement: ["publication", "source-debit", "destination-spendability", "ownership", "reconciliation"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "request-reconciliation"],
  },
  {
    from: "published", event: "curve-trading-observed", to: "curve-trading", guard: "observeCurveTrading",
    evidenceRequirement: ["curve-trading", "ownership", "reconciliation"],
    permittedNextActions: ["inspect-record", "inspect-evidence"],
  },
  {
    from: "curve-trading", event: "graduation-pending-observed", to: "graduation-pending", guard: "observeGraduationPending",
    evidenceRequirement: ["graduation-threshold", "final-fill", "net-reserves"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "request-reconciliation"],
  },
  {
    from: "graduation-pending", event: "migration-started", to: "migrating", guard: "beginMigration",
    evidenceRequirement: ["provider-policy", "final-fill", "net-reserves", "reconciliation", "protected-principal"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "request-reconciliation"],
  },
  {
    from: "migrating", event: "graduation-observed", to: "graduated", guard: "observeGraduation",
    evidenceRequirement: ["net-reserves", "final-fill", "protected-successor-liquidity", "reconciliation", "destination-spendability", "ownership"],
    permittedNextActions: ["inspect-record", "inspect-evidence"],
  },
  {
    from: "funding", event: "direct-pool-observed", to: "direct-pool-created", guard: "observeDirectPool",
    evidenceRequirement: ["funded-pool", "destination-spendability", "ownership", "reconciliation"],
    permittedNextActions: ["inspect-record", "inspect-evidence"],
  },
  {
    from: "draft", event: "incomplete-recorded", to: "incomplete", guard: "recordIncomplete",
    evidenceRequirement: ["incomplete-stage", "ownership", "reconciliation"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation"],
  },
  {
    from: "validated", event: "incomplete-recorded", to: "incomplete", guard: "recordIncomplete",
    evidenceRequirement: ["incomplete-stage", "ownership", "reconciliation"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation"],
  },
  {
    from: "funding", event: "incomplete-recorded", to: "incomplete", guard: "recordIncomplete",
    evidenceRequirement: ["incomplete-stage", "ownership", "reconciliation"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation"],
  },
  {
    from: "published", event: "incomplete-recorded", to: "incomplete", guard: "recordIncomplete",
    evidenceRequirement: ["incomplete-stage", "ownership", "reconciliation"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation"],
  },
  {
    from: "curve-trading", event: "incomplete-recorded", to: "incomplete", guard: "recordIncomplete",
    evidenceRequirement: ["incomplete-stage", "ownership", "reconciliation"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation"],
  },
  {
    from: "graduation-pending", event: "incomplete-recorded", to: "incomplete", guard: "recordIncomplete",
    evidenceRequirement: ["incomplete-stage", "ownership", "reconciliation"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation"],
  },
  {
    from: "migrating", event: "incomplete-recorded", to: "incomplete", guard: "recordIncomplete",
    evidenceRequirement: ["incomplete-stage", "ownership", "reconciliation"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation"],
  },
  {
    from: "validated", event: "reconciliation-required", to: "awaiting-reconciliation", guard: "requireReconciliation",
    evidenceRequirement: ["reconciliation"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation"],
  },
  {
    from: "funding", event: "reconciliation-required", to: "awaiting-reconciliation", guard: "requireReconciliation",
    evidenceRequirement: ["reconciliation"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation"],
  },
  {
    from: "published", event: "reconciliation-required", to: "awaiting-reconciliation", guard: "requireReconciliation",
    evidenceRequirement: ["reconciliation"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation"],
  },
  {
    from: "curve-trading", event: "reconciliation-required", to: "awaiting-reconciliation", guard: "requireReconciliation",
    evidenceRequirement: ["reconciliation"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation"],
  },
  {
    from: "graduation-pending", event: "reconciliation-required", to: "awaiting-reconciliation", guard: "requireReconciliation",
    evidenceRequirement: ["reconciliation"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation"],
  },
  {
    from: "migrating", event: "reconciliation-required", to: "awaiting-reconciliation", guard: "requireReconciliation",
    evidenceRequirement: ["reconciliation"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation"],
  },
  {
    from: "incomplete", event: "reconciliation-required", to: "awaiting-reconciliation", guard: "requireReconciliation",
    evidenceRequirement: ["reconciliation"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation"],
  },
  {
    from: "awaiting-reconciliation", event: "incomplete-recorded", to: "incomplete", guard: "recordIncomplete",
    evidenceRequirement: ["incomplete-stage", "ownership", "reconciliation"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation"],
  },
  {
    from: "draft", event: "creator-departure-recorded", to: "abandoned", guard: "recordCreatorDeparture",
    evidenceRequirement: ["creator-departure", "incomplete-stage", "ownership", "protected-principal"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery"],
  },
  {
    from: "draft", event: "failure-recorded", to: "failed", guard: "recordFailure",
    evidenceRequirement: ["failure", "incomplete-stage", "ownership"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery"],
  },
  {
    from: "validated", event: "creator-departure-recorded", to: "abandoned", guard: "recordCreatorDeparture",
    evidenceRequirement: ["creator-departure", "incomplete-stage", "ownership", "protected-principal"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery"],
  },
  {
    from: "validated", event: "failure-recorded", to: "failed", guard: "recordFailure",
    evidenceRequirement: ["failure", "incomplete-stage", "ownership"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery"],
  },
  {
    from: "funding", event: "creator-departure-recorded", to: "abandoned", guard: "recordCreatorDeparture",
    evidenceRequirement: ["creator-departure", "incomplete-stage", "ownership", "protected-principal"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery"],
  },
  {
    from: "funding", event: "failure-recorded", to: "failed", guard: "recordFailure",
    evidenceRequirement: ["failure", "incomplete-stage", "ownership"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery"],
  },
  {
    from: "published", event: "creator-departure-recorded", to: "abandoned", guard: "recordCreatorDeparture",
    evidenceRequirement: ["creator-departure", "incomplete-stage", "ownership", "protected-principal"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery"],
  },
  {
    from: "published", event: "failure-recorded", to: "failed", guard: "recordFailure",
    evidenceRequirement: ["failure", "incomplete-stage", "ownership"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery"],
  },
  {
    from: "curve-trading", event: "creator-departure-recorded", to: "abandoned", guard: "recordCreatorDeparture",
    evidenceRequirement: ["creator-departure", "incomplete-stage", "ownership", "protected-principal"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery"],
  },
  {
    from: "curve-trading", event: "failure-recorded", to: "failed", guard: "recordFailure",
    evidenceRequirement: ["failure", "incomplete-stage", "ownership"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery"],
  },
  {
    from: "graduation-pending", event: "creator-departure-recorded", to: "abandoned", guard: "recordCreatorDeparture",
    evidenceRequirement: ["creator-departure", "incomplete-stage", "ownership", "protected-principal"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery"],
  },
  {
    from: "graduation-pending", event: "failure-recorded", to: "failed", guard: "recordFailure",
    evidenceRequirement: ["failure", "incomplete-stage", "ownership"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery"],
  },
  {
    from: "migrating", event: "creator-departure-recorded", to: "abandoned", guard: "recordCreatorDeparture",
    evidenceRequirement: ["creator-departure", "incomplete-stage", "ownership", "protected-principal"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery"],
  },
  {
    from: "migrating", event: "failure-recorded", to: "failed", guard: "recordFailure",
    evidenceRequirement: ["failure", "incomplete-stage", "ownership"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery"],
  },
  {
    from: "incomplete", event: "creator-departure-recorded", to: "abandoned", guard: "recordCreatorDeparture",
    evidenceRequirement: ["creator-departure", "incomplete-stage", "ownership", "protected-principal"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery"],
  },
  {
    from: "incomplete", event: "failure-recorded", to: "failed", guard: "recordFailure",
    evidenceRequirement: ["failure", "incomplete-stage", "ownership"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery"],
  },
  {
    from: "awaiting-reconciliation", event: "creator-departure-recorded", to: "abandoned", guard: "recordCreatorDeparture",
    evidenceRequirement: ["creator-departure", "incomplete-stage", "ownership", "protected-principal"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery"],
  },
  {
    from: "awaiting-reconciliation", event: "failure-recorded", to: "failed", guard: "recordFailure",
    evidenceRequirement: ["failure", "incomplete-stage", "ownership"],
    permittedNextActions: ["inspect-record", "inspect-evidence", "review-recovery"],
  },
] as const satisfies readonly LifecycleTransition[]);

export type GuardName = typeof TRANSITION_TABLE[number]["guard"];
