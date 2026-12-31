/**
 * Whether one creator or holder claim is ready, paid, not yet claimable or unknown.
 *
 * A read-only view of the ClaimLedger for the launch page and for the recorded M2 rehearsal. It
 * moves no balance, builds no transaction and signs nothing. Devnet and localnet only.
 *
 * - ready: the open claim has a balance, and every earlier claim of the bucket is proven paid.
 * - paid: the ledger holds the finalized payment of this claim. That claim is never ready again.
 *   Fees that accrue later belong to the next number.
 * - not-yet-claimable: nothing has accrued for the open claim and none of the earlier ones is in doubt.
 * - unknown: the claim was released, but there is no proof that it was paid. An empty balance
 *   proves nothing. The open claim is unknown too while an earlier one is: a second collection
 *   could race the first, and the amount left to collect depends on it.
 *
 * Every view names the policy's destination and no other. A request that states a different one is
 * refused. Before the first accrual the ledger still accepts a new policy for the bucket, so only
 * a claim that is not yet claimable can name a destination that changes later.
 */

import { isClaimNetwork, type ClaimLedger, type ClaimNetwork, type ClaimPayment, type FeeBucket } from "./claims.js";

export interface LaunchClaimRequest {
  readonly network: ClaimNetwork;
  readonly bucket: FeeBucket;
  /** Number within the bucket, from 1. `ledger.openClaim(bucket)` gives the latest. */
  readonly claim: number;
  /** The destination the caller expects. It is only compared, never used. Leave it out to learn it. */
  readonly destination?: string;
}

interface LaunchClaimTerms {
  readonly ok: true;
  readonly network: ClaimNetwork;
  readonly bucket: FeeBucket;
  readonly claim: number;
  /** The only account this claim pays, taken from the policy. */
  readonly destination: string;
  /** Bark takes nothing from a claim. */
  readonly barkFeeBps: 0;
}

/** Amounts are exact base units. */
export type LaunchClaimView = LaunchClaimTerms & (
  | {
    readonly status: "ready";
    readonly amount: bigint;
    /** Who may start the collection. The destination stays the same. */
    readonly triggerableBy: "anyone" | "claimer";
  }
  | { readonly status: "paid"; readonly amount: bigint; readonly payment: ClaimPayment }
  | { readonly status: "not-yet-claimable"; readonly amount: 0n }
  | {
    readonly status: "unknown";
    /** What a released claim should pay. Null for the open claim, whose amount is in doubt. */
    readonly amount: bigint | null;
    /** The claim whose payment has to be proven first. */
    readonly unresolvedClaim: number;
    readonly notice: "Outcome unknown. Don't retry.";
  }
);

export type LaunchClaimReadiness =
  | LaunchClaimView
  | {
    readonly ok: false;
    readonly reason: "network-not-allowed" | "unknown-bucket" | "destination-not-canonical" | "unknown-claim";
  };

/** A payment counts only on the network the caller asks about. */
function paymentOn(network: ClaimNetwork, payment: ClaimPayment | null | undefined): ClaimPayment | null {
  return payment?.network === network ? payment : null;
}

export function viewLaunchClaimReadiness(ledger: ClaimLedger, request: LaunchClaimRequest): LaunchClaimReadiness {
  // The copy reads each own field once and inherits nothing.
  const asked: LaunchClaimRequest = Object.assign(Object.create(null), request);
  const { network, bucket, claim, destination } = asked;
  if (!isClaimNetwork(network)) return Object.freeze({ ok: false, reason: "network-not-allowed" });
  const policy = ledger.policy(bucket);
  if (policy === undefined) return Object.freeze({ ok: false, reason: "unknown-bucket" });
  if (destination !== undefined && destination !== policy.canonicalDestination) {
    return Object.freeze({ ok: false, reason: "destination-not-canonical" });
  }

  const terms: LaunchClaimTerms = {
    ok: true, network, bucket, claim, destination: policy.canonicalDestination, barkFeeBps: 0,
  };
  const unknown = (unresolvedClaim: number, amount: bigint | null): LaunchClaimView =>
    Object.freeze({ ...terms, status: "unknown", amount, unresolvedClaim, notice: "Outcome unknown. Don't retry." });

  const released = ledger.releasedClaim(bucket, claim);
  if (released !== undefined) {
    const payment = paymentOn(network, released.payment);
    return payment === null
      ? unknown(claim, released.amount)
      : Object.freeze({ ...terms, status: "paid", amount: released.amount, payment });
  }

  if (claim !== ledger.openClaim(bucket)) return Object.freeze({ ok: false, reason: "unknown-claim" });
  for (let earlier = 1; earlier < claim; earlier++) {
    if (paymentOn(network, ledger.releasedClaim(bucket, earlier)?.payment) === null) return unknown(earlier, null);
  }
  const amount = ledger.balance(bucket);
  return amount > 0n
    ? Object.freeze({ ...terms, status: "ready", amount, triggerableBy: policy.permissionless ? "anyone" : "claimer" })
    : Object.freeze({ ...terms, status: "not-yet-claimable", amount: 0n });
}
