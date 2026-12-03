import type { Amount, Evidence } from "@bark/project";

export type ReconciliationVerdict = "matched" | "mismatched" | "unresolved";

export interface ReconciliationInput {
  readonly launchId: string;
  readonly stepId: string;
  readonly expected: Evidence<Amount>;
  readonly observed: Evidence<Amount>;
}

/** Per-asset record only, not a calculation. Missing difference is never zero. */
export interface ReconciliationRecord extends ReconciliationInput {
  readonly difference: Evidence<bigint>;
  readonly verdict: ReconciliationVerdict;
}

export class NotImplementedError extends Error {
  override readonly name = "NotImplementedError";
}

/** TODO(frontier): verify evidence, compare denominations, reconcile net amounts. */
export function reconcile(_input: ReconciliationInput): ReconciliationRecord {
  throw new NotImplementedError("TODO(frontier)");
}
