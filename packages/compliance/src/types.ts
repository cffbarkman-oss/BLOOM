/** A case annotation, not clearance, consent, payment or trading authority. */
export type ComplianceReviewRequired = "compliance-review-required";

export type UnixSeconds = bigint;
export type Digest = string;
export type Ref = string;

/** Values come from versioned policy input; no legal taxonomy is compiled here. */
export interface EligibilityScope {
  readonly service: Ref;
  readonly country: Ref;
  readonly ageTier: Ref;
  readonly verificationLevel: Ref;
}

export interface EligibilityRow extends EligibilityScope {
  readonly disposition: "permit" | "deny" | "review-required";
}

/** Synthetic approval metadata is not proof of an actual approval. */
export interface MatrixApproval {
  readonly approvedBy: "counsel";
  readonly documentHash: Digest;
  readonly ownerApprovalRef: Ref;
}

/** Version 1 is deliberately limited to private, fictitious policy data. */
export interface EligibilityMatrix {
  readonly schemaVersion: 1;
  readonly id: Ref;
  readonly synthetic: true;
  readonly generation: bigint;
  readonly effectiveAt: UnixSeconds;
  readonly expiresAt: UnixSeconds;
  readonly sourceDocumentHash: Digest;
  readonly approval: MatrixApproval;
  readonly rows: readonly EligibilityRow[];
}

/** Only a synthetic caller may exercise this four-axis test predicate. */
export interface EligibilityContext extends EligibilityScope {
  readonly synthetic: true;
  readonly deployment: "synthetic";
}

export type DenialReason =
  | "matrix-unapproved"
  | "context-invalid"
  | "non-synthetic-context"
  | "clock-unavailable"
  | "matrix-not-effective"
  | "matrix-expired"
  | "unknown-service"
  | "unknown-country"
  | "unknown-age"
  | "unknown-verification"
  | "scope-unlisted"
  | "row-refused"
  | "review-required";

export type EligibilityDecision =
  | { readonly state: "deny"; readonly reason: DenialReason }
  | { readonly state: "allow"; readonly reason: "synthetic-match";
      readonly synthetic: true; readonly matrixId: Ref; readonly generation: bigint;
      readonly validUntil: UnixSeconds };

/** Versioned reference to immutable terms, not legal text or proof of consent. */
export interface TermsVersion {
  readonly id: Ref;
  readonly locale: string;
  readonly sourceDocumentHash: Digest;
  readonly effectiveAt: UnixSeconds;
  readonly expiresAt: UnixSeconds;
  readonly approvalRef: Ref | "unknown";
  readonly synthetic: boolean;
}

/** Publication is independently scoped; listing/eligibility does not approve copy. */
export interface PromotionRule {
  readonly id: Ref;
  readonly scopeSelectorRef: Ref;
  readonly channelRef: Ref;
  readonly termsVersionRef: Ref;
  readonly requiredCopyRef: Ref;
  readonly approvalRef: Ref | "unknown";
  readonly disposition: "refuse" | "review-required" | "permit-if-requirements-met";
  readonly synthetic: boolean;
}
