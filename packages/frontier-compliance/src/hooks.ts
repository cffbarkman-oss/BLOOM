import { evaluate, type EligibilityContext, type EligibilityMatrix, type PrivacyStoreId } from "@bark/compliance";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";

export type Hook = "quote" | "consent" | "wallet-handoff" | "wallet-verified" | "wallet-simulation"
  | "wallet-dispatch" | "claim-reserve" | "claim-handoff" | "expense-reserve" | "listing-admit"
  | "listing-remove" | "community-post" | "publication" | "promotion"
  | `privacy-${"export" | "delete"}-${PrivacyStoreId}`;

/** Trusted host resolves evidence for the exact subject/action or publication scope on each call. */
export type MatrixSource = (hook: Hook, scope: unknown) => {
  synthetic: true;
  profile: "test";
  matrix: EligibilityMatrix;
  context: Omit<EligibilityContext, "service">;
  now: bigint;
} | undefined;

export function requireHook(hook: Hook, scope: unknown, source?: MatrixSource): void {
  if (requireAssumption("ASSUME-Q05-DENY-EFFECTFUL").profile !== "test" || flagEnabled("F14")) requireDecision(requireAssumption("ASSUME-Q05-DENY-EFFECTFUL").question);
  let evidence: ReturnType<MatrixSource>;
  try { evidence = source?.(hook, scope); } catch { throw Error("eligibility-unavailable"); }
  const context = evidence?.profile === "test" && evidence.synthetic === true
    ? { ...evidence.context, service: "synthetic-" + hook } : undefined;
  const decision = evaluate(evidence?.matrix, context, evidence?.now);
  if (decision.state === "deny") throw new Error(decision.reason);
}

export { SyntheticTermsReview, type Terms } from "./review.js";
