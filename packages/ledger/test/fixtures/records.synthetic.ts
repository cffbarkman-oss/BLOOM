import type {
  AccrualPeriod, AssetIdentity, ClaimReceipt, ClaimRequest, Entitlement, EvidenceReference, JournalEntry,
} from "../../src/types.js";

export const SYNTHETIC_PROJECT = "synthetic-ledger-project";
export const SYNTHETIC_BENEFICIARY = "synthetic-beneficiary";
export const SYNTHETIC_AT = "2026-01-01T00:00:00.000Z";
export const SYNTHETIC_AMOUNT = 9007199254740993000123n;

export function syntheticReference(): EvidenceReference {
  return { id: "synthetic-evidence", source: "synthetic-fixture", observedAt: SYNTHETIC_AT };
}

export function syntheticAsset(): AssetIdentity {
  return { kind: "chainAsset", chain: "localnet", assetId: "synthetic-owed-asset", decimals: 9 };
}

export function syntheticJournal(overrides: Partial<JournalEntry> = {}): JournalEntry {
  return {
    synthetic: true,
    kind: "journalEntry",
    id: "synthetic-journal-1",
    idempotencyKey: "synthetic-journal-key-1",
    projectId: SYNTHETIC_PROJECT,
    debitAccount: { id: "synthetic-debit", fundClass: "restricted-programme-funds" },
    creditAccount: { id: "synthetic-credit", fundClass: "beneficiary-liabilities" },
    asset: syntheticAsset(),
    amount: SYNTHETIC_AMOUNT,
    recordedAt: SYNTHETIC_AT,
    beneficiary: {
      status: "observed",
      value: SYNTHETIC_BENEFICIARY,
      evidence: syntheticReference(),
    },
    evidence: { status: "observed", reference: syntheticReference() },
    ...overrides,
  };
}

export function syntheticPeriod(overrides: Partial<AccrualPeriod> = {}): AccrualPeriod {
  return {
    synthetic: true,
    kind: "accrualPeriod",
    id: "synthetic-period-1",
    projectId: SYNTHETIC_PROJECT,
    startsAt: SYNTHETIC_AT,
    endsAt: "2026-01-02T00:00:00.000Z",
    recordedAt: SYNTHETIC_AT,
    evidence: { status: "unknown" },
    ...overrides,
  };
}

export function syntheticEntitlement(overrides: Partial<Entitlement> = {}): Entitlement {
  return {
    synthetic: true,
    kind: "entitlement",
    id: "synthetic-entitlement-1",
    projectId: SYNTHETIC_PROJECT,
    beneficiaryId: SYNTHETIC_BENEFICIARY,
    accrualPeriodId: "synthetic-period-1",
    asset: syntheticAsset(),
    amount: SYNTHETIC_AMOUNT,
    carriedFraction: { millionthsOfBaseUnit: 123456n },
    recordedAt: SYNTHETIC_AT,
    evidence: { status: "unavailable", reason: "synthetic evidence unavailable" },
    ...overrides,
  };
}

export function syntheticReceipt(overrides: Partial<ClaimReceipt> = {}): ClaimReceipt {
  return {
    synthetic: true,
    kind: "claimReceipt",
    id: "synthetic-receipt-1",
    idempotencyKey: "synthetic-receipt-key-1",
    claimRequestId: "synthetic-claim-request-1",
    beneficiaryId: SYNTHETIC_BENEFICIARY,
    projectId: SYNTHETIC_PROJECT,
    asset: syntheticAsset(),
    amount: 0n,
    recordedAt: SYNTHETIC_AT,
    evidence: { status: "observed", reference: syntheticReference() },
    ...overrides,
  };
}

export function syntheticClaimRequest(overrides: Partial<ClaimRequest> = {}): ClaimRequest {
  return {
    synthetic: true,
    id: "synthetic-claim-request-1",
    projectId: SYNTHETIC_PROJECT,
    beneficiaryId: SYNTHETIC_BENEFICIARY,
    beneficiaryInstructionId: "synthetic-instruction",
    assetOwed: syntheticAsset(),
    amount: SYNTHETIC_AMOUNT,
    idempotencyKey: "synthetic-request-key",
    conversionConsent: { status: "unknown" },
    ...overrides,
  };
}
