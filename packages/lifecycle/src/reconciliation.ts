import { FrontierPendingError } from "@bark/frontier";
import type { Amount, Evidence } from "@bark/project";
import { amount, evidence, exactCopy } from "./codec.js";
import type { GuardContext } from "./guards.js";
import { explainTransition } from "./transition.js";
import type { TransitionExplanation, TransitionRefusal } from "./transition.js";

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

export { FrontierPendingError as NotImplementedError };

/** TODO(frontier: F4) Q01: verify evidence, compare denominations, reconcile net amounts. */
export function reconcile(_input: ReconciliationInput): ReconciliationRecord {
  throw new FrontierPendingError("F4", "@bark/lifecycle.reconcile", "Q01"); // TODO(frontier: F4) Q01
}

export interface ReconciliationGap {
  readonly input: TransitionExplanation["missing"][number] | keyof ReconciliationInput;
  /** Absent was never supplied. Unknown and unavailable are what the supplied evidence itself says. */
  readonly status: "absent" | "unknown" | "unavailable" | "malformed";
}

/** Why a step has no reconciliation verdict. Never a comparison of the amounts, and never a match. */
export interface ReconciliationExplanation {
  readonly verdict: Extract<ReconciliationVerdict, "unresolved">;
  readonly cause: TransitionRefusal;
  readonly reason: string;
  /** Everything still missing, also for another cause. Supplying it does not lift a denied transition. */
  readonly missing: readonly ReconciliationGap[];
}

/** Same rule as the log codec: a nonempty string. */
function idGap(input: "launchId" | "stepId", value: unknown): ReconciliationGap[] {
  if (value === undefined || value === null) return [{ input, status: "absent" }];
  return typeof value === "string" && value.length > 0 ? [] : [{ input, status: "malformed" }];
}

function amountGap(input: "expected" | "observed", value: unknown): ReconciliationGap[] {
  if (value === undefined || value === null) return [{ input, status: "absent" }];
  try {
    const { status } = exactCopy(value as Evidence<Amount>, input, entry => evidence(entry, amount));
    return status === "observed" ? [] : [{ input, status }];
  } catch {
    return [{ input, status: "malformed" }]; // Never counted as supplied. The cause could quote the caller.
  }
}

/**
 * Tell a reviewer whether a step waits for input or its transition is denied. A denial comes first, because
 * no input can lift it. Two supplied amounts stay unresolved: reconcile is still pending.
 */
export function explainReconciliation(
  input: Partial<ReconciliationInput>, { state, event }: Partial<GuardContext>,
): ReconciliationExplanation {
  const transition = explainTransition(state, event);
  const missing: ReconciliationGap[] = [
    ...idGap("launchId", input.launchId), ...idGap("stepId", input.stepId),
    ...transition.missing.map((name): ReconciliationGap => ({ input: name, status: "absent" })),
    ...amountGap("expected", input.expected), ...amountGap("observed", input.observed),
  ];
  const waits = missing.length > 0 && (transition.refusal === "missing-input" || transition.refusal === "guard-denied");
  return {
    verdict: "unresolved",
    cause: waits ? "missing-input" : transition.refusal,
    reason: waits
      ? "missing input: " + missing.map(gap => gap.input + " (" + gap.status + ")").join(", ")
      : transition.reason,
    missing,
  };
}
