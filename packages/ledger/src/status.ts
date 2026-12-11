/** A read-only view of supplied journal/receipt records, not a claimability or balance oracle. */
import type { LedgerReadStore } from "./store.js";
import type { BeneficiaryId, ClaimReceipt, JournalEntry, ProjectId } from "./types.js";

export type ClaimFact = JournalEntry | ClaimReceipt;
export type ClaimStatus =
  | { readonly status: "unknown" }
  | { readonly status: "unavailable"; readonly reason: string }
  /** Observed record presence only; each fact retains its own evidence state. */
  | { readonly status: "observed"; readonly facts: readonly ClaimFact[] };

export function claimStatus(store: LedgerReadStore, projectId: ProjectId, beneficiary: BeneficiaryId): ClaimStatus {
  let records: ReturnType<LedgerReadStore["records"]>;
  try {
    records = store.records();
  } catch {
    return { status: "unavailable", reason: "Ledger record store unavailable" };
  }
  const facts = records.filter((record): record is ClaimFact => {
    if (record.projectId !== projectId) return false;
    switch (record.kind) {
      case "journalEntry":
        return record.beneficiary.status === "observed" && record.beneficiary.value === beneficiary;
      case "claimReceipt":
        return record.beneficiaryId === beneficiary;
      default:
        // No accrued entitlement or period is interpreted as a claimable amount.
        return false;
    }
  });
  return facts.length === 0 ? { status: "unknown" } : { status: "observed", facts: structuredClone(facts) };
}

export interface ClaimStatusQuery {
  claimStatus(projectId: ProjectId, beneficiary: BeneficiaryId): ClaimStatus;
}

/** Inject only the read contract. No write methods or payment paths are exposed. */
export function createClaimStatusQuery(store: LedgerReadStore): ClaimStatusQuery {
  return {
    claimStatus: (projectId, beneficiary) => claimStatus(store, projectId, beneficiary),
  };
}
