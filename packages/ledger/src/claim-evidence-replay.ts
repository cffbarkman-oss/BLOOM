/**
 * Recognizes a claim that is already recorded, even when its repeat has a new id and key.
 * Nothing here pays, signs or sends, and no answer is a permission to pay.
 */
import { isDeepStrictEqual } from "node:util";
import { payoutId, receiptsOfClaim, type ClaimTrace } from "./claim-facts.js";
import { parseRecord } from "./codec.js";
import { RecordConflictError, type LedgerReadStore, type LedgerStore } from "./store.js";
import type { ClaimReceipt, ClaimRequest } from "./types.js";

/** The recorded state of one claim. It describes the supplied receipts, never a payment made here. */
export type ClaimReplay =
  /** No receipt here touches the claim. That does not prove that nothing was paid. */
  | { readonly status: "unrecorded" }
  /** A receipt exists, but none has observed evidence. The claim may have been paid: do not retry. */
  | { readonly status: "unknown"; readonly receipt: ClaimReceipt }
  /** This receipt cites an observed payout. Any repeat of it is left out, so its amount counts once. */
  | { readonly status: "evidenced"; readonly receipt: ClaimReceipt }
  /** The receipts contradict the claim or each other. A person has to check them. */
  | { readonly status: "conflict"; readonly receipts: readonly ClaimReceipt[] }
  | { readonly status: "unavailable"; readonly reason: string };

export interface ClaimRecordResult {
  readonly write: "appended" | "duplicate";
  /** The claim after the call. A duplicate of an unknown claim is still unknown, not paid. */
  readonly claim: "unknown" | "evidenced";
}

export type ClaimIdentity = Pick<ClaimRequest, "id" | "projectId" | "beneficiaryId" | "idempotencyKey" | "synthetic">;

type Claim = ClaimTrace & Pick<ClaimReceipt, "projectId" | "beneficiaryId" | "synthetic">;

function readReceipts(store: LedgerReadStore, claim: ClaimTrace): readonly ClaimReceipt[] {
  const found = store.claimReceipts === undefined ? store.records() : store.claimReceipts(claim);
  // Selected again here: a faulty scoped read must not answer with the receipts of another claim.
  return structuredClone(receiptsOfClaim(found, claim));
}

function judge(claim: Claim, receipts: readonly ClaimReceipt[]): Exclude<ClaimReplay, { status: "unavailable" }> {
  const first = receipts[0];
  if (first === undefined) return { status: "unrecorded" };
  const evidenced = receipts.find(receipt => payoutId(receipt.evidence) !== undefined);
  const payout = payoutId(evidenced?.evidence);
  const agree = receipts.every(receipt =>
    receipt.claimRequestId === claim.claimRequestId && receipt.projectId === claim.projectId &&
    receipt.beneficiaryId === claim.beneficiaryId &&
    // A synthetic receipt says nothing about a real claim, or the other way round.
    receipt.synthetic === claim.synthetic &&
    receipt.amount === first.amount && isDeepStrictEqual(receipt.asset, first.asset) &&
    // Two different payouts for one claim are a double payment, not a replay.
    (payoutId(receipt.evidence) ?? payout) === payout);
  if (!agree) return { status: "conflict", receipts };
  return evidenced === undefined ? { status: "unknown", receipt: first } : { status: "evidenced", receipt: evidenced };
}

/**
 * Ask before any payment of `request`. Every answer except "unrecorded" means that the claim must not
 * be paid again. "unrecorded" itself grants nothing: canClaim still decides, and it denies.
 * The receipt keeps its own asset and amount, which are not compared with the requested ones.
 */
export function checkClaimReplay(store: LedgerReadStore, request: ClaimIdentity): ClaimReplay {
  const { id: claimRequestId, projectId, beneficiaryId, idempotencyKey, synthetic } = request;
  // An empty identity would match no receipt and look like a claim that was never recorded.
  for (const value of [claimRequestId, projectId, beneficiaryId, idempotencyKey]) {
    if (typeof value !== "string" || !value.trim()) throw new Error("Expected nonempty claim identity");
  }
  if (synthetic !== undefined && synthetic !== true) throw new Error("Synthetic marker, when present, must be true");
  const claim = { claimRequestId, projectId, beneficiaryId, idempotencyKey, synthetic };
  try {
    return judge(claim, readReceipts(store, claim));
  } catch {
    return { status: "unavailable", reason: "Ledger record store unavailable" };
  }
}

/**
 * Appends a claim receipt only when it adds knowledge: the first receipt of a claim, or the first
 * observed payout of a claim that was unknown until then. That second record needs its own id and
 * key, because the log never rewrites a record. Any other receipt that agrees is a duplicate and is
 * not written, so a late unknown receipt cannot displace an observed payout. A contradiction throws
 * RecordConflictError, and a failed store throws too; neither writes a record.
 * Like the store itself, it expects one writer for each journal.
 */
export function recordClaimReceipt(store: LedgerStore, receipt: ClaimReceipt): ClaimRecordResult {
  const snapshot = parseRecord(receipt, false);
  if (snapshot.kind !== "claimReceipt") throw new Error("Expected a claim receipt");
  const recorded = readReceipts(store, snapshot);
  const before = judge(snapshot, recorded);
  const after = judge(snapshot, [...recorded, snapshot]);
  if (after.status !== "unknown" && after.status !== "evidenced") {
    throw new RecordConflictError("Claim receipt contradicts the recorded claim");
  }
  const write = before.status === after.status ? "duplicate" : store.append(snapshot);
  return { write, claim: after.status };
}
