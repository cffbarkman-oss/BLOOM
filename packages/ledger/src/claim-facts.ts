/** Selects the claim facts of one project and beneficiary. It neither reads nor interprets an amount. */
import type { BeneficiaryId, ClaimReceipt, JournalEntry, LedgerRecord, ProjectId } from "./types.js";

/**
 * The stores and claimStatus share this one definition. A scoped read and the final check on it
 * therefore cannot drift apart. Internal: the package index does not export it.
 */
export function isClaimFact(
  record: LedgerRecord, projectId: ProjectId, beneficiary: BeneficiaryId,
): record is JournalEntry | ClaimReceipt {
  if (record.projectId !== projectId) return false;
  switch (record.kind) {
    case "journalEntry":
      // An unknown or unavailable beneficiary is never matched to a person.
      return record.beneficiary.status === "observed" && record.beneficiary.value === beneficiary;
    case "claimReceipt":
      return record.beneficiaryId === beneficiary;
    default:
      // No accrued entitlement or period is interpreted as a claimable amount.
      return false;
  }
}
