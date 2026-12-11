import { loadEligibilityMatrix } from "@bark/compliance";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { flagEnabled } from "@bark/frontier-gates/flags";
import type { Hook, MatrixSource } from "../src/hooks.js";

/** Only construct the synthetic rows explicitly requested by an offline test host. */
export function matrixFixture(...hooks: Hook[]): MatrixSource {
  const assumption = requireAssumption("ASSUME-Q05-DENY-EFFECTFUL");
  if (assumption.profile !== "test" || flagEnabled("F14")) requireDecision(requireAssumption("ASSUME-Q05-DENY-EFFECTFUL").question);
  const axes = { country: "synthetic-territory", ageTier: "synthetic-tier", verificationLevel: "synthetic-level" };
  const documentHash = "a".repeat(64);
  const matrix = loadEligibilityMatrix({
    synthetic: true, schemaVersion: 1, id: "synthetic-f14-matrix", generation: "1",
    effectiveAt: "100", expiresAt: "200", sourceDocumentHash: documentHash,
    approval: { approvedBy: "counsel", ownerApprovalRef: "synthetic-test-only", documentHash },
    rows: hooks.map(hook => ({ ...axes, service: "synthetic-" + hook, disposition: "permit" })),
  });
  return () => ({ synthetic: true, profile: "test", matrix, context: { synthetic: true, deployment: "synthetic", ...axes }, now: 101n });
}
