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

export class ClaimLedger {
  private readonly balances = new Map<FeeBucket, bigint>();
  private readonly policies = new Map<FeeBucket, ClaimPolicy>();

  /**
   * Declares who owns a bucket. Must be set before anything accrues into it.
   *
   * Once funds have accrued the owner is fixed, even after the balance is claimed down to zero:
   * otherwise whoever can declare a policy could redirect earned fees. A declared owner cannot
   * be replaced, and a bucket that received funds while it had no owner cannot be given one
   * afterwards. Declaring the same policy again is accepted and changes nothing.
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
    this.policies.set(bucket, {
      claimer: policy.claimer,
      permissionless: policy.permissionless,
      canonicalDestination: policy.canonicalDestination,
    });
  }

  /**
   * Records fees earned into a bucket.
   *
   * Funds accrued into a bucket that has no owner stay unclaimable: `setPolicy` will not assign
   * an owner afterwards. Refusing such an accrual outright is the stricter rule and is not made
   * here, because the package's own claims test still accrues into an undeclared bucket.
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
    return { ok: true, amount: requested };
  }
}
