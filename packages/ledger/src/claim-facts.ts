/** Selects the claim facts of one beneficiary and the receipts of one claim. No amount is interpreted. */
import type { BeneficiaryId, ClaimReceipt, JournalEntry, LedgerRecord, ProjectId, RecordEvidence } from "./types.js";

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

/** What ties receipts to one claim. Without a receipt there is no evidence yet. */
export interface ClaimTrace {
  readonly claimRequestId: string;
  readonly idempotencyKey: string;
  readonly evidence?: RecordEvidence;
}

/**
 * The payout that observed evidence names. The source is left out on purpose: a second provider that
 * reports one payout has not seen a second payout. The reference must name one payout, not a batch.
 */
export function payoutId(evidence: RecordEvidence | undefined): string | undefined {
  return evidence?.status === "observed" ? evidence.reference.id : undefined;
}

/**
 * Every receipt that touches the claim, in the given order: by request or key, and by a payout that
 * the claim or one of those receipts cites. The scope is the whole log, since a replay can name
 * some other project or person. A journal entry names no claim, so none is selected.
 */
export function receiptsOfClaim(log: readonly LedgerRecord[], claim: ClaimTrace): readonly ClaimReceipt[] {
  const receipts = log.filter((record): record is ClaimReceipt => record.kind === "claimReceipt");
  const named = receipts.filter(receipt =>
    receipt.claimRequestId === claim.claimRequestId || receipt.idempotencyKey === claim.idempotencyKey);
  const payouts = [claim.evidence, ...named.map(receipt => receipt.evidence)].map(payoutId)
    .filter(id => id !== undefined);
  return receipts.filter(receipt => {
    const payout = payoutId(receipt.evidence);
    return named.includes(receipt) || (payout !== undefined && payouts.includes(payout));
  });
}
