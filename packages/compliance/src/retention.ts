import type { Ref } from "./types.js";

export type DataClass = "policy-copy" | "decision" | "screen-attestation"
  | "identity-evidence" | "geo-signal" | "quote-review" | "financial-reference"
  | "public-evidence" | "case-material" | "access-log" | "backup";

/** Contract for counsel/data-protection-approved input, with no default duration. */
export interface RetentionRule {
  readonly dataClass: DataClass;
  readonly purposeRef: Ref;
  readonly jurisdictionPolicyRef: Ref;
  readonly lawfulBasisRef: Ref;
  readonly clockStart: "collected" | "case-closed" | "relationship-ended"
    | "settlement-finalized" | "approved-trigger";
  readonly durationSeconds: bigint | "unresolved";
  readonly holdPolicyRef: Ref;
  readonly deletionMethodRef: Ref;
}

export type RetentionDecision = "keep-until-due" | "hold" | "erase" | "review-required";

/**
 * TODO(frontier: F14): Q05 must approve lawful basis, trigger, duration, holds
 * and erasure per class/purpose. Until then no real collection or destruction
 * is authorized. Neither missing duration nor policy expiry means erase or
 * retain indefinitely; a typed rule alone is not an approval.
 */
export function reviewRetention(_rule?: RetentionRule | null): "review-required" {
  return "review-required";
}
