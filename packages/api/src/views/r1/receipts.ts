import type { LaunchpadAmount, LaunchpadEvidence } from "../../launchpad.js";
import { choices, literal, obj, page, str } from "../../wire-schema.js";
import { pending, pendingSchema, type R1Source } from "./common.js";

/** This source is already filtered by the existing project/account/beneficiary read adapter. */
export interface ClaimFactSourceValue {
  readonly id: string;
  readonly kind: string;
  readonly recordedAt: string;
  readonly amount: LaunchpadEvidence<LaunchpadAmount>;
  readonly synthetic?: true;
}
export type ClaimStatusSource = R1Source<{ readonly facts: readonly ClaimFactSourceValue[] }>;
export type ReceiptSource = R1Source<{ readonly items: readonly ClaimFactSourceValue[]; readonly nextCursor?: string }>;

/** No entitlement, received/spendable balance or payout is derived from record presence. */
export function claimFactSelection(fact: ClaimFactSourceValue) {
  if (fact.kind !== "journalEntry" && fact.kind !== "claimReceipt") throw new Error("unsupported claim fact kind");
  return { id: fact.id, kind: fact.kind, recordedAt: fact.recordedAt,
    // TODO(frontier: F5): authoritative claim and receipt denomination/reconciliation.
    amount: pending("F5"), ...(fact.synthetic === true ? { synthetic: true as const } : {}) };
}
export function receiptPageSelection(page: NonNullable<ReceiptSource["evidence"]["value"]>) {
  return { items: page.items.map(fact => {
    if (fact.kind !== "claimReceipt") throw new Error("unsupported receipt kind");
    return { ...claimFactSelection(fact), kind: "claimReceipt" as const };
  }), ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }) };
}
export const claimFactSchema = obj({ id: str, kind: choices("journalEntry", "claimReceipt"), recordedAt: str,
  amount: pendingSchema("F5"), synthetic: literal(true) }, ["synthetic"]);
export const receiptPageSchema = page(obj({ id: str, kind: literal("claimReceipt"), recordedAt: str,
  amount: pendingSchema("F5"), synthetic: literal(true) }, ["synthetic"]));
