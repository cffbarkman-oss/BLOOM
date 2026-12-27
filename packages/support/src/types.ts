import type { ComplianceReviewRequired } from "@bark/compliance";
import type { AccountId, Amount, ProjectId, ReceiptReference, Timestamp } from "@bark/project";
import type { Consent, Quote } from "@bark/quote";
import type { ClaimReceipt, ClaimRequest } from "@bark/ledger";
import type { ReconciliationVerdict } from "@bark/lifecycle";
import type { Appeal, ModerationAction } from "@bark/community";

export const CASE_CATEGORIES = Object.freeze(["trading", "launch", "claims", "moderation", "account"] as const);
export type CaseCategory = typeof CASE_CATEGORIES[number];
export type FinancialImpact = "unknown" | "money-related" | "not-money-related";
export type CaseRole = "requester" | "support-agent" | "reviewer" | "system";
/** Host-supplied fact about who wrote an entry (support spec S-2), not a verified identity.
 * An `ai` actor may write `note` entries only. An omitted kind keeps the pre-S-2 meaning:
 * the host vouches for the role. A host running an AI assistant must mark its entries `ai`.
 */
export type ActorKind = "human" | "ai";
export type ActiveCaseStatus = "open" | "in-progress" | "waiting-on-user";
export type CaseStatus = ActiveCaseStatus | "resolved";

/** TODO(Q08): lifecycle reconciliation records do not yet expose a stable record ID.
 * The host supplies a stable opaque reference, never the reconciliation record itself.
 */
export type ReconciliationId = string;

/** IDs only. Linking does not copy, validate or grant rights to the source record. */
export type ReferenceLink =
  | { readonly kind: "receipt"; readonly id: ReceiptReference | ClaimReceipt["id"] }
  | { readonly kind: "quote"; readonly id: Quote["id"] }
  | { readonly kind: "consent"; readonly id: Consent["id"] }
  | { readonly kind: "reconciliation"; readonly id: ReconciliationId }
  | { readonly kind: "claim"; readonly id: ClaimRequest["id"] }
  | { readonly kind: "moderation"; readonly id: ModerationAction["id"] }
  | { readonly kind: "appeal"; readonly id: Appeal["id"] }
  | { readonly kind: "project"; readonly id: ProjectId }
  | { readonly kind: "account"; readonly id: AccountId }
  | { readonly kind: "evidence"; readonly id: string };

export type EvidenceState = "unknown" | "unavailable" | "observed";
export interface EvidenceCitation {
  readonly reference: ReferenceLink;
  readonly state: EvidenceState;
}

/** Supplied factual snapshot; no reconciliation is performed here. */
export type ReconciliationObservation = {
  readonly reconciliationId: ReconciliationId;
} & (
  | { readonly state: "unknown" | "unavailable" }
  | { readonly state: "observed"; readonly verdict: ReconciliationVerdict }
);

export interface Resolution {
  readonly summary: string;
  readonly evidence: readonly EvidenceCitation[];
}

/** A correction records fixing Bark's record or restoring what Bark mishandled.
 * It neither moves funds nor promises a profit.
 */
export interface Correction {
  readonly id: string;
  readonly kind: "record-correction" | "restore-mishandled";
  readonly target: ReferenceLink;
  readonly evidence: readonly EvidenceCitation[];
  readonly reason: string;
}

/** A separate payment record, with its own approval requirement; not a correction
 * or a profit guarantee. This links an instruction, not payment authority.
 */
export interface Compensation {
  readonly id: string;
  readonly paymentInstructionId: string;
  readonly evidence: readonly EvidenceCitation[];
  readonly reason: string;
}

interface PaymentRecord {
  readonly id: string;
  readonly caseId: string;
  /** Base units and asset supplied by a source record. Never calculated here. */
  readonly amount: Amount;
  readonly recipientReference: string;
  readonly proposal: { readonly actorId: string; readonly at: Timestamp };
}

export interface ProposedPaymentInstruction extends PaymentRecord {
  readonly state: "proposed";
}

export interface ApprovedPaymentInstruction extends PaymentRecord {
  readonly state: "approved";
  readonly approval: { readonly actorId: string; readonly at: Timestamp; readonly referenceId: string };
}

export interface ExecutedPaymentInstruction extends PaymentRecord {
  readonly state: "executed";
  readonly approval: ApprovedPaymentInstruction["approval"];
  readonly execution: { readonly actorId: string; readonly at: Timestamp; readonly receiptId: ReceiptReference };
}

/** Supplied snapshots only. No state confers approval or execution authority. */
export type PaymentInstruction = ProposedPaymentInstruction | ApprovedPaymentInstruction | ExecutedPaymentInstruction;

export interface NotificationIntent {
  readonly recipientId: string;
  readonly templateId: string;
}

interface EntryBase {
  readonly id: string;
  readonly caseId: string;
  readonly actorId: string;
  readonly role: CaseRole;
  /** Optional and additive (S-2); see `ActorKind`. */
  readonly actorKind?: ActorKind;
  /** Trusted host-supplied UTC ISO-8601 time. */
  readonly at: Timestamp;
  readonly synthetic?: true;
}

/** There is no update/delete entry, and no case entry represents trading consent. */
export type CaseEntry = EntryBase & (
  | { readonly type: "opened"; readonly category: CaseCategory; readonly subjectId: string;
      readonly summary: string; readonly financialImpact: FinancialImpact; readonly references: readonly ReferenceLink[] }
  | { readonly type: "note"; readonly text: string }
  | { readonly type: "response-recorded"; readonly text: string }
  | { readonly type: "financial-impact-recorded"; readonly financialImpact: FinancialImpact }
  | { readonly type: "reference-linked"; readonly reference: ReferenceLink }
  | { readonly type: "reconciliation-recorded"; readonly observation: ReconciliationObservation }
  | { readonly type: "status-changed"; readonly status: ActiveCaseStatus }
  | { readonly type: "status-changed"; readonly status: "resolved"; readonly resolution: Resolution }
  | { readonly type: "correction-recorded"; readonly correction: Correction }
  | { readonly type: "compensation-recorded"; readonly compensation: Compensation }
  | { readonly type: "payment-instruction-recorded"; readonly instruction: PaymentInstruction }
  | { readonly type: ComplianceReviewRequired }
  | { readonly type: "notification-intended"; readonly notification: NotificationIntent }
);

interface CaseFacts {
  readonly id: string;
  readonly category: CaseCategory;
  readonly subjectId: string;
  readonly summary: string;
  readonly openedAt: Timestamp;
  readonly updatedAt: Timestamp;
  readonly financialImpact: FinancialImpact;
  readonly references: readonly ReferenceLink[];
  readonly reconciliations: readonly ReconciliationObservation[];
  readonly corrections: readonly Correction[];
  readonly compensations: readonly Compensation[];
  readonly paymentInstructions: readonly PaymentInstruction[];
  readonly flags: readonly ComplianceReviewRequired[];
  readonly intendedNotifications: readonly NotificationIntent[];
  readonly version: number;
}

export type Case = CaseFacts & (
  | { readonly status: ActiveCaseStatus }
  | { readonly status: "resolved"; readonly resolution: Resolution }
);

/** TODO(Q02): identity and recovery provider undecided; no identity checks, changes
 * to account ownership, auth, or claim/receipt removal are exposed.
 */
export interface IdentityRecoveryProvider {}
