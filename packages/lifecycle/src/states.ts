import type { Amount, AssetIdentity, Evidence } from "@bark/project";

// Every list in this file is frozen, as in events.ts. The log codec reads two of them as allowlists.
export const LIFECYCLE_STATES = Object.freeze([
  "draft", "validated", "funding", "published", "curve-trading",
  "graduation-pending", "migrating", "graduated", "direct-pool-created",
  "incomplete", "abandoned", "failed", "awaiting-reconciliation",
] as const);

export type LifecycleState = typeof LIFECYCLE_STATES[number];

/** Incomplete is recoverable through evidence review, not an effect retry. */
export const TERMINAL_STATES = Object.freeze([
  "graduated", "direct-pool-created", "abandoned", "failed",
] as const satisfies readonly LifecycleState[]);

/** Report the actual observed stage even when the lifecycle status is incomplete or abandoned. */
export const LAUNCH_STAGES = Object.freeze([
  "draft", "validated", "funding", "published", "curve-trading",
  "graduation-pending", "migrating", "graduated", "direct-pool-created",
] as const satisfies readonly LifecycleState[]);
export type LaunchStage = typeof LAUNCH_STAGES[number];

/** These are review actions, never authority to initiate or repeat an effect. */
export const REVIEW_ACTIONS = Object.freeze([
  "inspect-record", "inspect-evidence", "review-recovery", "request-reconciliation",
] as const);
export type ReviewAction = typeof REVIEW_ACTIONS[number];

export interface OwnershipRecord {
  readonly asset: AssetIdentity;
  readonly ownerId: string;
  /** Control/lock evidence is separate from a named owner. */
  readonly control: Evidence<string>;
}

export interface AmountReceipt {
  readonly receiptId: string;
  readonly accountId: string;
  readonly amount: Amount;
}

/** Each receipt is independent: observing one does not imply either of the others. */
export interface TransferReceipts {
  readonly sourceDebit: Evidence<AmountReceipt>;
  readonly inTransit: Evidence<AmountReceipt>;
  readonly destinationSpendability: Evidence<AmountReceipt>;
}

/** Data supplied by the observer; never derived from the lifecycle status. */
export interface LifecycleStepRecord {
  readonly stepId: string;
  readonly actualStage: Evidence<LaunchStage>;
  readonly confirmation: Evidence<"confirmed">;
  /** Independent observation. A confirmation does not establish finality. */
  readonly finality: Evidence<"finalized">;
  readonly ownership: Evidence<readonly OwnershipRecord[]>;
  readonly amountsSpent: Evidence<readonly Amount[]>;
  readonly unusedReserves: Evidence<readonly Amount[]>;
  readonly receipts: TransferReceipts;
  readonly permittedNextActions: Evidence<readonly ReviewAction[]>;
}
