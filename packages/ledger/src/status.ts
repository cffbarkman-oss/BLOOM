/** A read-only view of supplied journal/receipt records, not a claimability or balance oracle. */
import { isClaimFact } from "./claim-facts.js";
import type { LedgerReadStore } from "./store.js";
import type { BeneficiaryId, ClaimReceipt, JournalEntry, LedgerRecord, ProjectId } from "./types.js";

export type ClaimFact = JournalEntry | ClaimReceipt;
export type ClaimStatus =
  | { readonly status: "unknown" }
  | { readonly status: "unavailable"; readonly reason: string }
  /** Observed record presence only; each fact retains its own evidence state. */
  | { readonly status: "observed"; readonly facts: readonly ClaimFact[] };

export function claimStatus(store: LedgerReadStore, projectId: ProjectId, beneficiary: BeneficiaryId): ClaimStatus {
  let records: readonly LedgerRecord[];
  try {
    records = store.claimFacts === undefined ? store.records() : store.claimFacts(projectId, beneficiary);
  } catch {
    return { status: "unavailable", reason: "Ledger record store unavailable" };
  }
  // Checked again here: a faulty scoped read must not return another beneficiary's facts.
  const facts = records.filter((record): record is ClaimFact => isClaimFact(record, projectId, beneficiary));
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
