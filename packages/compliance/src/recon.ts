import { FrontierPendingError } from "@bark/frontier";
import { evaluate } from "./evaluate.js";

/** Entry-point categories from the F14 counsel packet, not an eligibility
 * matrix, jurisdiction list, legal classification or approval. Callers must
 * classify by the operation and trusted current record, never a client flag. */
export type ReconComplianceCategory = "listing" | "publication" | "promotion" |
  "eligibility-restricted" | "privacy" | "unrestricted";

export type ReconComplianceDecision =
  | { readonly state: "allow"; readonly reason: "unrestricted-read" }
  | { readonly state: "allow"; readonly reason: "synthetic-test"; readonly synthetic: true }
  | { readonly state: "deny"; readonly reason: "compliance-pending"; readonly question: "Q05" };

export class CompliancePendingError extends FrontierPendingError {
  readonly code = "compliance-pending" as const;
  constructor(readonly category: ReconComplianceCategory) {
    super(undefined, "recon compliance: " + category, "Q05", "approved scope and independent review required");
  }
}

function testProfile(): boolean {
  // Existing offline node:test suites are synthetic. An explicit non-test
  // profile takes precedence even there. Outside that runner, an unspecified
  // or unrecognized profile is not test. Neither a request nor a loaded
  // fixture can set the deployment profile.
  const profile = process.env.BARK_FRONTIER_PROFILE;
  return profile === "test" || (profile === undefined &&
    (process.env.NODE_TEST_CONTEXT === "child-v8" || process.env.NODE_TEST_CONTEXT === "child"));
}

/** TODO(frontier: F14): Q05 scope, copy, evidence, revocation and G10
 * independent approval are absent. Only local synthetic test mechanics may
 * proceed. In particular, a consent, listing admission or synthetic matrix
 * cannot provide permission in a non-test deployment. */
export function reconCompliance(category: ReconComplianceCategory): ReconComplianceDecision {
  if (category === "unrestricted") return { state: "allow", reason: "unrestricted-read" };
  const restricted = category === "listing" || category === "publication" ||
    category === "promotion" || category === "eligibility-restricted" || category === "privacy";
  // There is no approved policy input port here. The wave-3 evaluator
  // must report absent authority; only the retained synthetic mechanics
  // can continue in the test profile. An unexpected evaluator result
  // cannot activate scope in any profile.
  const policy = evaluate(undefined, undefined, undefined);
  if (restricted && testProfile() && policy.state === "deny" && policy.reason === "matrix-unapproved")
    return { state: "allow", reason: "synthetic-test", synthetic: true };
  return { state: "deny", reason: "compliance-pending", question: "Q05" };
}

/** Fail closed before a new effect, an idempotent replay or a restricted read. */
export function requireReconCompliance(category: ReconComplianceCategory): void {
  if (reconCompliance(category).state === "deny") throw new CompliancePendingError(category);
}
