import { exactRecord, isLoadedMatrix, syntheticRef } from "./policy.js";
import type { DenialReason, EligibilityDecision } from "./types.js";

function deny(reason: DenialReason): EligibilityDecision {
  return { state: "deny", reason };
}

/**
 * Evaluate a private synthetic test predicate only. No decision is an action,
 * publication, eligibility-under-law or signing authorization.
 *
 * TODO(frontier: F14): real activation requires Q05, authenticated binding to
 * approved scope/copy/evidence, a trusted monotonic clock and current generation,
 * revocation fencing, and independent release/authority checks. Real contexts
 * stay denied; do not connect this partial matrix to an effect or public path.
 */
export function evaluate(matrix: unknown, context: unknown, now: unknown): EligibilityDecision {
  if (!isLoadedMatrix(matrix)) return deny("matrix-unapproved");
  try {
    if (!exactRecord(context, ["synthetic", "deployment", "service", "country", "ageTier", "verificationLevel"])) {
      return deny("context-invalid");
    }
    if (context.synthetic !== true || context.deployment !== "synthetic") return deny("non-synthetic-context");
    if (!syntheticRef(context.service) || !syntheticRef(context.country)
        || !syntheticRef(context.ageTier) || !syntheticRef(context.verificationLevel)) return deny("context-invalid");
    if (typeof now !== "bigint" || now < 0n) return deny("clock-unavailable");
    if (now < matrix.effectiveAt) return deny("matrix-not-effective");
    if (now >= matrix.expiresAt) return deny("matrix-expired");
    const { rows } = matrix;
    if (!rows.some(row => row.service === context.service)) return deny("unknown-service");
    if (!rows.some(row => row.country === context.country)) return deny("unknown-country");
    if (!rows.some(row => row.ageTier === context.ageTier)) return deny("unknown-age");
    if (!rows.some(row => row.verificationLevel === context.verificationLevel)) return deny("unknown-verification");
    const match = rows.find(row => row.service === context.service && row.country === context.country
      && row.ageTier === context.ageTier && row.verificationLevel === context.verificationLevel);
    if (!match) return deny("scope-unlisted");
    if (match.disposition === "deny") return deny("row-refused");
    if (match.disposition === "review-required") return deny("review-required");
    return Object.freeze({
      state: "allow", reason: "synthetic-match", synthetic: true, matrixId: matrix.id,
      generation: matrix.generation, validUntil: matrix.expiresAt,
    });
  } catch {
    // A malformed runtime context cannot confer permission or echo its contents.
    return deny("context-invalid");
  }
}
