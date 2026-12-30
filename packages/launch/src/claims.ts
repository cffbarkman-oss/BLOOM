/**
 * Fee accrual and claims.
 *
 * Modelled from two documented implementations (F44):
 *
 * - Raydium accrues creator fees in the quote token on the curve, lets the creator claim through
 *   a dedicated flow, and after graduation fixes CPMM fee destinations to the creator's canonical
 *   token account - while allowing ANY payer to trigger collection, because the destination cannot
 *   be redirected.
 * - Meteora stores fee balances, surplus and claim flags on the live pool state, with a fee
 *   claimer and a leftover receiver declared in the reusable pool config.
 *
 * The invariant both share, and the one worth encoding: **a claim can be triggered by anyone but
 * can only be paid to the address the policy names.** Permissionless collection plus fixed
 * destinations is what makes claims safe to automate.
 */

export type FeeBucket =
  | "creator"
  | "protocol"
  | "referral"
  | "holders"
  | "liquidity"
  | "surplusCreator"
  | "surplusProtocol"
  | "leftover";

export interface ClaimPolicy {
  /** Address that owns this bucket. */
  claimer: string;
  /** Whether any payer may trigger a collection to the claimer's canonical account. */
  permissionless: boolean;
  /** The only destination allowed. Never supplied by the caller. */
  canonicalDestination: string;
}

export type ClaimResult =
  | { ok: true; amount: bigint }
  | { ok: false; reason: "unknown-bucket" | "not-authorized" | "destination-not-canonical" | "insufficient-balance" | "non-positive-amount" };

/** Where a claim may be paid. Never mainnet. */
export type ClaimNetwork = "devnet" | "localnet";

export function isClaimNetwork(value: unknown): value is ClaimNetwork {
  return value === "devnet" || value === "localnet";
}

/** What the host observed about the transaction that pays one claim. */
export interface ClaimPaymentEvidence {
  network: ClaimNetwork;
  /** Transaction signature in base58. */
  signature: string;
  slot: number;
  commitment: "processed" | "confirmed" | "finalized";
  outcome: "succeeded" | "failed" | "unknown";
  /** The account that received the payment, written exactly as the policy writes it. */
  destination: string;
  /** Base units that arrived there. */
  amount: bigint;
}

/** The transaction that proved a payment. Destination and amount are the claim's own. */
export type ClaimPayment = Readonly<Pick<ClaimPaymentEvidence, "network" | "signature" | "slot">>;

/** One successful claim. Its payment stays null until evidence proves that the money arrived. */
export interface ReleasedClaim {
  readonly amount: bigint;
  readonly payment: ClaimPayment | null;
}

export type ClaimPaymentResult =
  | { ok: true }
  | {
    ok: false;
    reason: "unknown-bucket" | "unknown-claim" | "network-not-allowed" | "payment-not-proven" | "malformed-evidence" |
      "destination-not-canonical" | "amount-mismatch" | "already-paid" | "signature-already-used";
  };

/** Checks the shape only. All ones is the empty signature of an unsigned transaction. */
const SIGNATURE = /^(?!1+$)[1-9A-HJ-NP-Za-km-z]{64,88}$/;

/**
 * Balances, owners and claims per bucket.
 *
 * Claims are numbered from 1 within their bucket. The open claim is the one still accruing. A
 * successful `claim` releases it, and the next number opens with the balance that is left.
 *
 * Releasing a claim lowers the balance. That does not show that anybody was paid. Only
 * `recordPayment` does, from evidence of the finalized transaction.
 */
export class ClaimLedger {
  private readonly balances = new Map<FeeBucket, bigint>();
  private readonly policies = new Map<FeeBucket, Readonly<ClaimPolicy>>();
  /** Claim n sits at index n - 1. An entry is replaced, never edited. */
  private readonly released = new Map<FeeBucket, ReleasedClaim[]>();
  /** Signatures already recorded, in any bucket. */
  private readonly usedSignatures = new Set<string>();

  /**
   * Declares who owns a bucket. Must be set before anything accrues into it.
   *
   * The first positive accrual fixes the policy. Otherwise a later declaration
   * could redirect earned fees. Claiming the entire balance leaves the policy
   * locked. Declaring the same policy again is accepted and changes nothing.
   */
  setPolicy(bucket: FeeBucket, policy: ClaimPolicy): void {
    if (policy.canonicalDestination.length === 0 || policy.claimer.length === 0) {
      throw new Error("a claim policy needs both a claimer and a canonical destination");
    }
    const current = this.policies.get(bucket);
    // A bucket has a balance entry from its first positive accrual on, including at zero after claims.
    if (this.balances.has(bucket)) {
      if (current !== undefined && current.claimer === policy.claimer &&
          current.canonicalDestination === policy.canonicalDestination &&
          current.permissionless === policy.permissionless) return;
      throw new Error(current === undefined
        ? "a claim policy cannot be declared after funds have accrued into the bucket"
        : "the claim policy of a bucket cannot change after funds have accrued into it");
    }
    // stored as a copy so a caller cannot change the owner through the object it passed in
    this.policies.set(bucket, Object.freeze({
      claimer: policy.claimer,
      permissionless: policy.permissionless,
      canonicalDestination: policy.canonicalDestination,
    }));
  }

  /** The declared owner, frozen. It is final once the bucket has accrued anything. */
  policy(bucket: FeeBucket): Readonly<ClaimPolicy> | undefined {
    return this.policies.get(bucket);
  }

  /**
   * Records fees only after the bucket has a declared owner.
   * A positive balance would otherwise lock the bucket without a claimant.
   * Zero needs no policy and leaves the ledger unchanged.
   */
  accrue(bucket: FeeBucket, amount: bigint): void {
    // Text would be joined onto the balance instead of added: 7n and "5" would become "75".
    if (typeof amount !== "bigint") {
      throw new TypeError("cannot accrue an amount that is not a bigint");
    }
    if (amount < 0n) {
      throw new Error("cannot accrue a negative amount");
    }
    // Accruing nothing leaves no entry, so it does not fix the owner.
    if (amount === 0n) return;
    if (!this.policies.has(bucket)) {
      throw new Error(`cannot accrue into ${bucket} without a declared owner`);
    }
    this.balances.set(bucket, (this.balances.get(bucket) ?? 0n) + amount);
  }

  balance(bucket: FeeBucket): bigint {
    return this.balances.get(bucket) ?? 0n;
  }

  total(): bigint {
    let sum = 0n;
    for (const amount of this.balances.values()) sum += amount;
    return sum;
  }

  /**
   * Attempts a claim.
   *
   * The requester is whoever pays for the transaction. The destination is the account they ask
   * to be paid into. Both are checked against the policy, so a bot can collect on behalf of a
   * creator and still not redirect a lamport.
   *
   * An omitted or undefined amount claims the whole balance. Any other amount that is not a
   * bigint, null included, throws a TypeError and moves nothing.
   */
  claim(bucket: FeeBucket, requester: string, destination: string, amount?: bigint): ClaimResult {
    const policy = this.policies.get(bucket);
    if (policy === undefined) {
      return { ok: false, reason: "unknown-bucket" };
    }
    const isOwner = requester === policy.claimer;
    if (!isOwner && !policy.permissionless) {
      return { ok: false, reason: "not-authorized" };
    }
    if (destination !== policy.canonicalDestination) {
      return { ok: false, reason: "destination-not-canonical" };
    }
    // Only an omitted amount means the whole balance. This runs before the default below, which
    // would read null as omitted, and after the refusals above, which never look at the amount.
    if (amount !== undefined && typeof amount !== "bigint") {
      throw new TypeError("cannot claim an amount that is not a bigint; omit it to claim the whole balance");
    }
    const available = this.balance(bucket);
    const requested = amount ?? available;
    if (requested <= 0n) {
      return { ok: false, reason: "non-positive-amount" };
    }
    if (requested > available) {
      return { ok: false, reason: "insufficient-balance" };
    }
    this.balances.set(bucket, available - requested);
    const entry: ReleasedClaim = Object.freeze({ amount: requested, payment: null });
    const earlier = this.released.get(bucket);
    if (earlier === undefined) this.released.set(bucket, [entry]);
    else earlier.push(entry);
    return { ok: true, amount: requested };
  }

  /** The number of the claim that is still accruing. Every lower number, down to 1, is released. */
  openClaim(bucket: FeeBucket): number {
    return (this.released.get(bucket)?.length ?? 0) + 1;
  }

  /** A released claim, or undefined when the bucket has not released that number. */
  releasedClaim(bucket: FeeBucket, claim: number): ReleasedClaim | undefined {
    return Number.isSafeInteger(claim) ? this.released.get(bucket)?.[claim - 1] : undefined;
  }

  /**
   * Records that a released claim was paid.
   *
   * Only a finalized, successful transaction counts. It must have moved the exact amount to the
   * canonical destination. A payment that is one unit short, for example after a fee, is
   * refused. One transaction proves one claim: the evidence cannot tell two equal claims apart.
   *
   * A refusal changes nothing, so an unproven claim stays unproven and a paid one stays paid.
   * Recording the same evidence again is accepted. No balance moves here. Nor does a failed
   * transaction return its amount to the balance.
   */
  recordPayment(bucket: FeeBucket, claim: number, evidence: ClaimPaymentEvidence): ClaimPaymentResult {
    const policy = this.policies.get(bucket);
    if (policy === undefined) return { ok: false, reason: "unknown-bucket" };
    const entry = this.releasedClaim(bucket, claim);
    if (entry === undefined) return { ok: false, reason: "unknown-claim" };

    // The copy reads each own field once and inherits nothing. Missing evidence becomes empty.
    const seen: ClaimPaymentEvidence = Object.assign(Object.create(null), evidence);
    const { network, signature, slot, commitment, outcome, destination, amount } = seen;
    if (!isClaimNetwork(network)) return { ok: false, reason: "network-not-allowed" };
    if (outcome !== "succeeded" || commitment !== "finalized") return { ok: false, reason: "payment-not-proven" };
    if (typeof signature !== "string" || !SIGNATURE.test(signature) || !Number.isSafeInteger(slot) || slot <= 0) {
      return { ok: false, reason: "malformed-evidence" };
    }
    if (destination !== policy.canonicalDestination) return { ok: false, reason: "destination-not-canonical" };
    if (amount !== entry.amount) return { ok: false, reason: "amount-mismatch" };

    const paid = entry.payment;
    if (paid !== null) {
      return paid.network === network && paid.signature === signature && paid.slot === slot
        ? { ok: true }
        : { ok: false, reason: "already-paid" };
    }
    if (this.usedSignatures.has(signature)) return { ok: false, reason: "signature-already-used" };
    this.usedSignatures.add(signature);
    const payment: ClaimPayment = Object.freeze({ network, signature, slot });
    this.released.get(bucket)![claim - 1] = Object.freeze({ amount: entry.amount, payment });
    return { ok: true };
  }
}
