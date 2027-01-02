/** Record shapes only. No amounts, entitlements, routes or payout policy are calculated here. */
import type { AssetIdentity, Evidence, EvidenceReference, ProjectId, Timestamp } from "@bark/project";

export type { AssetIdentity, Evidence, EvidenceReference, ProjectId, Timestamp } from "@bark/project";
export type BeneficiaryId = string;
export type AccountId = string;

export type FundClass = "user-funds" | "restricted-programme-funds" | "beneficiary-liabilities" | "bark-operating-money";

declare const fundBrand: unique symbol;
/** Objects, not branded bigint primitives: TypeScript disallows direct addition of these amounts. */
interface FundAmount<C extends FundClass> {
  readonly [fundBrand]: C;
  readonly fundClass: C;
  readonly asset: AssetIdentity;
  readonly units: bigint;
}

export type UserFunds = FundAmount<"user-funds">;
export type RestrictedProgrammeFunds = FundAmount<"restricted-programme-funds">;
export type BeneficiaryLiabilities = FundAmount<"beneficiary-liabilities">;
export type BarkOperatingMoney = FundAmount<"bark-operating-money">;

export interface LedgerAccount {
  readonly id: AccountId;
  readonly fundClass: FundClass;
}

/** One millionth of a base unit; this is a storage denomination, not a rounding/carry policy. */
export interface CarriedFraction {
  /** A supplied quantity, never negative. */
  readonly millionthsOfBaseUnit: bigint;
}

/** References describe evidence supplied by the record producer, not store verification. */
export type RecordEvidence =
  | { readonly status: "observed"; readonly reference: EvidenceReference }
  | { readonly status: "unknown" }
  | { readonly status: "unavailable"; readonly reason: string };

interface RecordBase {
  readonly id: string;
  readonly projectId: ProjectId;
  readonly recordedAt: Timestamp;
  readonly evidence: RecordEvidence;
  readonly synthetic?: true;
}

export interface JournalEntry extends RecordBase {
  readonly kind: "journalEntry";
  readonly debitAccount: LedgerAccount;
  readonly creditAccount: LedgerAccount;
  readonly asset: AssetIdentity;
  /**
   * Supplied integer base units, not a balance or a valuation.
   * Never negative: the debit and credit accounts carry the direction.
   */
  readonly amount: bigint;
  readonly idempotencyKey: string;
  /** A journal entry need not concern a particular beneficiary. Unknown is never a wildcard. */
  readonly beneficiary: Evidence<BeneficiaryId>;
}

export interface Entitlement extends RecordBase {
  readonly kind: "entitlement";
  readonly beneficiaryId: BeneficiaryId;
  readonly accrualPeriodId: string;
  readonly asset: AssetIdentity;
  /** Supplied integer base units, never negative. */
  readonly amount: bigint;
  readonly carriedFraction: CarriedFraction;
}

export interface AccrualPeriod extends RecordBase {
  readonly kind: "accrualPeriod";
  readonly startsAt: Timestamp;
  readonly endsAt: Timestamp;
}

/** Separate consent evidence for any conversion; no consent is implied by a claim request. */
export interface ConversionConsentReference {
  readonly id: string;
  readonly claimRequestId: string;
  readonly fromAsset: AssetIdentity;
  readonly toAsset: AssetIdentity;
}

export interface BeneficiaryInstruction {
  readonly id: string;
  readonly projectId: ProjectId;
  readonly beneficiaryId: BeneficiaryId;
  readonly assetOwed: AssetIdentity;
  readonly destinationReference: Evidence<string>;
  readonly evidence: RecordEvidence;
}

/** A supplied split instruction for the creator share only. No allowed recipients or rates inferred (Q03). */
export interface SplitDirection {
  readonly source: "creator-share";
  readonly beneficiaryInstructionId: string;
  /** Millionths of the creator share (1/1000 of a basis point). No split is performed. */
  readonly shareMillionths: bigint;
  readonly evidence: RecordEvidence;
}

export interface ClaimRequest {
  readonly synthetic?: true;
  readonly id: string;
  readonly projectId: ProjectId;
  readonly beneficiaryId: BeneficiaryId;
  readonly beneficiaryInstructionId: string;
  readonly assetOwed: AssetIdentity;
  readonly amount: bigint;
  readonly idempotencyKey: string;
  /** Unknown or unavailable does not authorize conversion. Native payout is the default policy. */
  readonly conversionConsent: Evidence<ConversionConsentReference>;
}

export interface ClaimReceipt extends RecordBase {
  readonly kind: "claimReceipt";
  readonly claimRequestId: string;
  readonly beneficiaryId: BeneficiaryId;
  /** Asset reported by the receipt, not a computed conversion or payment instruction. */
  readonly asset: AssetIdentity;
  /** Reported integer base units, never negative. */
  readonly amount: bigint;
  readonly idempotencyKey: string;
}

export type LedgerRecord = JournalEntry | Entitlement | AccrualPeriod | ClaimReceipt;
export type LedgerRecordKind = LedgerRecord["kind"];
