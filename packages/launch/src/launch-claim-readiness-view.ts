/**
 * Whether one creator or holder claim is ready, paid, not yet claimable or unknown.
 *
 * A read-only view of the ClaimLedger for the launch page and for the recorded M2 rehearsal. It
 * moves no balance, builds no transaction and signs nothing. Devnet and localnet only.
 *
 * - ready: the launch is recorded and not under review, the open claim has a balance of finalized
 *   accruals of this launch, and every earlier claim of the bucket is proven paid.
 * - paid: the ledger holds the finalized payment of this claim, and its slot is not older than the
 *   fees are. That claim is never ready again. Fees that accrue later belong to the next number.
 * - not-yet-claimable: the bucket was read and is empty, or it waits for a recorded migration.
 * - unknown: anything else, with its cause. An empty balance proves no payment. A bucket that nobody
 *   has read is not empty. The open claim is unknown too while an earlier one is: a second
 *   collection could race the first, and the amount left to collect depends on it.
 *
 * The launch comes in as the phase view and the status of @bark/lifecycle. The recorded state decides,
 * not the phase. So a quiet curve feed, which leaves the phase unknown, does not hide a valid claim.
 * The phase view adds that the status was readable and that the launch is not under review.
 *
 * The lifecycle gives no slots for a launch that is disputed or under review. The oldest proven accrual
 * then shows that the launch existed, so a valid creator payment stays paid. Nothing stands in for the
 * slot of a migration, so a surplus payment is unknown until the migration can be read again.
 *
 * Every view names the policy's destination and no other. A request that states a different one is
 * refused. Before the first accrual the ledger still accepts a new policy for the bucket, so only
 * a claim that is not yet claimable can name a destination that changes later.
 */

import { isClaimNetwork, type ClaimLedger, type ClaimNetwork, type ClaimPayment, type FeeBucket } from "./claims.js";

/** `LaunchPhaseView` of @bark/lifecycle, by shape. This package does not depend on that one. */
export interface ClaimLaunchPhase {
  readonly launchId: string | null;
  readonly network: ClaimNetwork | null;
  readonly mint: string | null;
  readonly phase: string;
  readonly synthetic?: true;
}

/** `LaunchTradingStatus` of @bark/lifecycle, by shape: what is recorded, finalized and permanent. */
export interface ClaimLaunchStatus {
  readonly launchId: string;
  readonly network: ClaimNetwork;
  readonly state: string;
  readonly mint: string | null;
  readonly createdSlot: number | null;
  readonly migration: { readonly slot: number } | null;
  readonly synthetic?: true;
}

export interface LaunchClaimRequest {
  readonly network: ClaimNetwork;
  readonly bucket: FeeBucket;
  /** Number within the bucket, from 1. `ledger.openClaim(bucket)` gives the latest. */
  readonly claim: number;
  /** The destination the caller expects. It is only compared, never used. Leave it out to learn it. */
  readonly destination?: string;
  /** What `viewLaunchPhase` says about the launch. Null while the host has nothing. */
  readonly launch: ClaimLaunchPhase | null;
  /** The status that the phase was made from. The phase view keeps neither its state nor its slots. */
  readonly recorded: ClaimLaunchStatus | null;
}

interface LaunchClaimTerms {
  readonly ok: true;
  readonly network: ClaimNetwork;
  /** The launch and mint that the ledger is bound to. Null for a ledger without a binding. */
  readonly launchId: string | null;
  readonly mint: string | null;
  /** Present when the ledger or the launch rests on synthetic evidence. */
  readonly synthetic?: true;
  readonly bucket: FeeBucket;
  readonly claim: number;
  /** The only account this claim pays, taken from the policy. */
  readonly destination: string;
  /** Bark takes nothing from a claim. */
  readonly barkFeeBps: 0;
}

export type LaunchClaimDoubt =
  /** A released claim has no finalized payment on this network, or only one older than its fees. */
  | "payment-not-proven"
  /** Fees were added without evidence of their event, or with a slot before the launch existed. */
  | "accrual-not-proven"
  /** Nobody has read the bucket since the launch was created, or since the migration that fills it. That is not zero. */
  | "accrual-not-read"
  /** The recorded launch is missing, unreadable, disputed or under review. */
  | "launch-not-verified";

/** Amounts are exact base units. */
export type LaunchClaimView = LaunchClaimTerms & (
  | {
    readonly status: "ready";
    readonly amount: bigint;
    /** The bucket was read in full up to here. Null or an old slot: more may have accrued. */
    readonly readThroughSlot: number | null;
    /** Who may start the collection. The destination stays the same. */
    readonly triggerableBy: "anyone" | "claimer";
  }
  | { readonly status: "paid"; readonly amount: bigint; readonly payment: ClaimPayment }
  | {
    readonly status: "not-yet-claimable";
    /** Above 0 only for surplus or leftovers that wait for a recorded migration. */
    readonly amount: bigint;
    readonly readThroughSlot: number | null;
  }
  | {
    readonly status: "unknown";
    readonly cause: LaunchClaimDoubt;
    /** What a released claim should pay. Null for the open claim, whose amount is in doubt. */
    readonly amount: bigint | null;
    /** The released claim that has to be settled first. Null when the doubt is about no payment. */
    readonly unresolvedClaim: number | null;
    /** Present with `unresolvedClaim`: a payment may have been sent. */
    readonly notice: "Outcome unknown. Don't retry." | null;
  }
);

export type LaunchClaimReadiness =
  | LaunchClaimView
  | {
    readonly ok: false;
    readonly reason: "network-not-allowed" | "wrong-network" | "wrong-launch" | "wrong-mint" | "unknown-bucket" |
      "destination-not-canonical" | "unknown-claim";
  };

/** The recorded states of a launch that exists and is not under review. The first has no trade yet. */
const LAUNCHED: readonly unknown[] = Object.freeze(["published", "curve-trading", "graduation-pending", "migrating", "graduated"]);
const MIGRATED: readonly unknown[] = Object.freeze(["migrating", "graduated"]);
/** Paid out of what the migration leaves over. */
const FROM_MIGRATION: readonly unknown[] = Object.freeze(["surplusCreator", "surplusProtocol", "leftover"]);

const isSlot = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** A copy that reads each own field once and inherits nothing. A missing object becomes empty. */
const ownFields = <T extends object>(value: T | null | undefined): { readonly [K in keyof T]?: unknown } =>
  Object.assign(Object.create(null), value);

export function viewLaunchClaimReadiness(ledger: ClaimLedger, request: LaunchClaimRequest): LaunchClaimReadiness {
  const refused = (reason: Extract<LaunchClaimReadiness, { ok: false }>["reason"]) => Object.freeze({ ok: false, reason } as const);
  const { network, bucket, claim, destination, launch, recorded }: LaunchClaimRequest = Object.assign(Object.create(null), request);
  const phase = ownFields(launch), status = ownFields(recorded);
  if (!isClaimNetwork(network)) return refused("network-not-allowed");
  const bound = ledger.binding;
  if (bound !== null) {
    if (network !== bound.network) return refused("wrong-network");
    // What names another launch is a mix-up. What names none is missing, and the claim is unknown.
    for (const named of [phase, status]) {
      if (typeof named.network === "string" && named.network !== bound.network) return refused("wrong-network");
      if (typeof named.launchId === "string" && named.launchId !== bound.launchId) return refused("wrong-launch");
      if (typeof named.mint === "string" && named.mint !== bound.mint) return refused("wrong-mint");
    }
  }
  const policy = ledger.policy(bucket);
  if (policy === undefined) return refused("unknown-bucket");
  if (destination !== undefined && destination !== policy.canonicalDestination) return refused("destination-not-canonical");

  const isBound = (named: typeof phase | typeof status) => bound !== null && named.network === bound.network &&
    named.launchId === bound.launchId && named.mint === bound.mint && named.synthetic === bound.synthetic;
  const createdSlot = isBound(status) && isSlot(status.createdSlot) ? status.createdSlot : null;
  const { slot: migration } = ownFields(status.migration as ClaimLaunchStatus["migration"]);
  const migrationSlot = createdSlot !== null && isSlot(migration) && migration >= createdSlot ? migration : null;

  const terms: LaunchClaimTerms = {
    ok: true, network, launchId: bound?.launchId ?? null, mint: bound?.mint ?? null,
    ...([bound?.synthetic, phase.synthetic, status.synthetic].includes(true) ? { synthetic: true } : {}),
    bucket, claim, destination: policy.canonicalDestination, barkFeeBps: 0,
  };
  const unknown = (cause: LaunchClaimDoubt, amount: bigint | null = null, unresolvedClaim: number | null = null): LaunchClaimView => {
    const notice = unresolvedClaim === null ? null : "Outcome unknown. Don't retry.";
    return Object.freeze({ ...terms, status: "unknown", cause, amount, unresolvedClaim, notice });
  };

  const { unproven, firstSlot, readThroughSlot } = ledger.accruals(bucket);
  const fromMigration = FROM_MIGRATION.includes(bucket);
  // No payment of this bucket can be older than `earliest`. The slot of an unproven accrual is not known.
  const oldest = unproven ? null : firstSlot;
  const since = fromMigration ? migrationSlot : createdSlot ?? oldest;
  const earliest = since === null ? null : Math.max(since, oldest ?? since);
  /** Why this payment does not prove its claim. Null when it does. */
  const doubt = (payment: ClaimPayment | null | undefined): LaunchClaimDoubt | null => {
    if (payment?.network === network && earliest === null && createdSlot === null) return "launch-not-verified";
    return payment?.network === network && earliest !== null && payment.slot >= earliest ? null : "payment-not-proven";
  };

  const released = ledger.releasedClaim(bucket, claim);
  if (released !== undefined) {
    const { amount, payment } = released, cause = doubt(payment);
    return cause === null && payment !== null
      ? Object.freeze({ ...terms, status: "paid", amount, payment })
      : unknown(cause ?? "payment-not-proven", amount, claim);
  }
  if (claim !== ledger.openClaim(bucket)) return refused("unknown-claim");
  for (let earlier = 1; earlier < claim; earlier++) {
    const cause = doubt(ledger.releasedClaim(bucket, earlier)?.payment);
    if (cause !== null) return unknown(cause, null, earlier);
  }

  if (createdSlot === null || !isBound(phase) || phase.phase === "review" || !LAUNCHED.includes(status.state)) {
    return unknown("launch-not-verified");
  }
  if (unproven || (firstSlot !== null && firstSlot < createdSlot)) return unknown("accrual-not-proven");
  if (fromMigration && migrationSlot === null && MIGRATED.includes(status.state)) return unknown("launch-not-verified");
  const amount = ledger.balance(bucket);
  if (amount === 0n && (readThroughSlot === null || readThroughSlot < (since ?? createdSlot))) return unknown("accrual-not-read");
  if (amount === 0n || (fromMigration && !MIGRATED.includes(status.state))) {
    return Object.freeze({ ...terms, status: "not-yet-claimable", amount, readThroughSlot });
  }
  return Object.freeze({
    ...terms, status: "ready", amount, readThroughSlot, triggerableBy: policy.permissionless ? "anyone" : "claimer",
  });
}
