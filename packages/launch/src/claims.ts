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

/**
 * The one launch whose fees a ledger keeps. Only a bound ledger can hold proven accruals. Without a
 * binding there is nothing to compare the evidence with.
 */
export interface ClaimBinding {
  readonly network: ClaimNetwork;
  readonly launchId: string;
  readonly mint: string;
  /** Set for made-up evidence. The ledger then refuses observed evidence, and the reverse. */
  readonly synthetic?: true;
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
  /** Has to agree with a bound ledger. An unbound one does not look at it. */
  synthetic?: true;
}

/**
 * One full read of a bucket. The host states that the ledger has every finalized accrual up to `slot`.
 * Network, mint and origin have to be those of the binding.
 */
export interface ClaimBucketReading {
  network: ClaimNetwork;
  mint: string;
  slot: number;
  commitment: "processed" | "confirmed" | "finalized";
  synthetic?: true;
}

/** What the host observed about one event that added fees to a bucket. */
export interface ClaimAccrualEvidence extends ClaimBucketReading {
  /** Transaction signature in base58. */
  signature: string;
  /** Position of the event within its transaction, from 0. One transaction can hold several trades. */
  eventIndex: number;
  outcome: "succeeded" | "failed" | "unknown";
  /** Exact base units that this event added to this bucket. Zero is a valid event. */
  amount: bigint;
}

/** What the ledger knows about the accruals of one bucket. */
export interface ClaimAccruals {
  /** True once `accrue` added an amount without evidence. That never changes back. */
  readonly unproven: boolean;
  /** Slot of the oldest counted event. Null while none is counted. */
  readonly firstSlot: number | null;
  /** Everything finalized up to this slot has been delivered. Null while nobody has read the bucket. */
  readonly readThroughSlot: number | null;
}

type BucketRefusal =
  "ledger-not-bound" | "unknown-bucket" | "wrong-network" | "wrong-mint" | "wrong-origin" | "not-finalized" | "malformed-evidence";
export type ClaimReadResult = { ok: true } | { ok: false; reason: BucketRefusal };
/** `counted` is false when this event was counted before. */
export type ClaimAccrualResult =
  { ok: true; counted: boolean } | { ok: false; reason: BucketRefusal | "not-succeeded" | "event-conflict" };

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
    reason: "unknown-bucket" | "unknown-claim" | "network-not-allowed" | "wrong-network" | "wrong-origin" |
      "payment-not-proven" | "malformed-evidence" | "destination-not-canonical" | "amount-mismatch" | "already-paid" |
      "signature-already-used";
  };

/** Checks the shape only. All ones is the empty signature of an unsigned transaction. */
const SIGNATURE = /^(?!1+$)[1-9A-HJ-NP-Za-km-z]{64,88}$/;

/** A token amount is a u64 on chain, so no event can add more. */
const U64_MAX = 18_446_744_073_709_551_615n;
const UNREAD: ClaimAccruals = Object.freeze({ unproven: false, firstSlot: null, readThroughSlot: null });
const isEvidenceSlot = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

/** Reads each own field once and inherits nothing. Missing evidence becomes empty. */
const ownFields = <T extends object>(value: T): T => Object.assign(Object.create(null), value);

/** A binding is configuration, not evidence, so a bad one throws. */
function checkedBinding(given: ClaimBinding): ClaimBinding {
  const { network, launchId, mint, synthetic } = ownFields(given);
  const isNamed = (value: unknown) => typeof value === "string" && value.length > 0;
  if (!isClaimNetwork(network)) throw new TypeError("a claim ledger can be bound to devnet or localnet only");
  if (!isNamed(launchId) || !isNamed(mint)) throw new TypeError("a claim ledger binding needs a launch id and a mint");
  if (synthetic !== undefined && synthetic !== true) throw new TypeError("synthetic is true or left out");
  return Object.freeze({ network, launchId, mint, ...(synthetic === true ? { synthetic } : {}) });
}

/**
 * Balances, owners and claims per bucket.
 *
 * Claims are numbered from 1 within their bucket. The open claim is the one still accruing. A
 * successful `claim` releases it, and the next number opens with the balance that is left.
 *
 * Releasing a claim lowers the balance. That does not show that anybody was paid. Only
 * `recordPayment` does, from evidence of the finalized transaction.
 *
 * Fees get in by two ways. `accrueObserved` counts a finalized event of the bound launch. `accrue`
 * takes the caller's word, so it leaves the bucket unproven.
 */
export class ClaimLedger {
  /** Null for a ledger that names no launch. */
  readonly binding: ClaimBinding | null;
  private readonly balances = new Map<FeeBucket, bigint>();
  private readonly policies = new Map<FeeBucket, Readonly<ClaimPolicy>>();
  /** Claim n sits at index n - 1. An entry is replaced, never edited. */
  private readonly released = new Map<FeeBucket, ReleasedClaim[]>();
  /** Signatures already recorded, in any bucket. */
  private readonly usedSignatures = new Set<string>();
  /** Each counted event by bucket, signature and position. One event may add to several buckets. */
  private readonly counted = new Map<string, Readonly<{ slot: number; amount: bigint }>>();
  private readonly marks = new Map<FeeBucket, ClaimAccruals>();

  constructor(binding?: ClaimBinding) {
    this.binding = binding === undefined ? null : checkedBinding(binding);
  }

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
   *
   * No evidence comes with the amount, so the bucket is unproven from then on.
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
    this.mark(bucket, { unproven: true });
    this.balances.set(bucket, (this.balances.get(bucket) ?? 0n) + amount);
  }

  /**
   * Counts one finalized event of the bound launch, once. The same event again is accepted and adds
   * nothing. With another slot or amount it is refused, and what was counted first stays. A late event
   * counts too, also below the read-through slot. A refusal changes nothing.
   */
  accrueObserved(bucket: FeeBucket, evidence: ClaimAccrualEvidence): ClaimAccrualResult {
    const seen = ownFields(evidence);
    const reason = this.objection(bucket, seen);
    if (reason !== null) return { ok: false, reason };
    const { slot, signature, eventIndex, outcome, amount } = seen;
    if (outcome !== "succeeded") return { ok: false, reason: "not-succeeded" };
    if (typeof signature !== "string" || !SIGNATURE.test(signature) || !Number.isSafeInteger(eventIndex) || eventIndex < 0 ||
        typeof amount !== "bigint" || amount < 0n || amount > U64_MAX) {
      return { ok: false, reason: "malformed-evidence" };
    }

    const key = `${bucket}:${signature}:${eventIndex}`;
    const earlier = this.counted.get(key);
    if (earlier !== undefined) {
      return earlier.slot === slot && earlier.amount === amount ? { ok: true, counted: false } : { ok: false, reason: "event-conflict" };
    }
    this.counted.set(key, Object.freeze({ slot, amount }));
    this.mark(bucket, { firstSlot: Math.min(slot, this.accruals(bucket).firstSlot ?? slot) });
    // Zero leaves no balance entry here either. The owner stays open.
    if (amount > 0n) this.balances.set(bucket, this.balance(bucket) + amount);
    return { ok: true, counted: true };
  }

  /**
   * Records that a bucket was read in full up to a finalized slot. Deliver the events first.
   * Without the mark an empty bucket is unread. An older reading is accepted and never moves it back.
   */
  markRead(bucket: FeeBucket, reading: ClaimBucketReading): ClaimReadResult {
    const seen = ownFields(reading);
    const reason = this.objection(bucket, seen);
    if (reason !== null) return { ok: false, reason };
    this.mark(bucket, { readThroughSlot: Math.max(seen.slot, this.accruals(bucket).readThroughSlot ?? 0) });
    return { ok: true };
  }

  /** What is known about the accruals of a bucket, frozen. */
  accruals(bucket: FeeBucket): ClaimAccruals {
    return this.marks.get(bucket) ?? UNREAD;
  }

  private mark(bucket: FeeBucket, change: Partial<ClaimAccruals>): void {
    this.marks.set(bucket, Object.freeze({ ...this.accruals(bucket), ...change }));
  }

  /** Why an observation says nothing final about a bucket of the bound launch. Null when it does. */
  private objection(bucket: FeeBucket, seen: ClaimBucketReading): BucketRefusal | null {
    const bound = this.binding;
    if (bound === null) return "ledger-not-bound";
    if (!this.policies.has(bucket)) return "unknown-bucket";
    if (seen.network !== bound.network) return "wrong-network";
    if (seen.mint !== bound.mint) return "wrong-mint";
    if (seen.synthetic !== bound.synthetic) return "wrong-origin";
    if (seen.commitment !== "finalized") return "not-finalized";
    return isEvidenceSlot(seen.slot) ? null : "malformed-evidence";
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
   * transaction return its amount to the balance. A bound ledger also refuses a payment on
   * another network than its own, or one of the other origin.
   */
  recordPayment(bucket: FeeBucket, claim: number, evidence: ClaimPaymentEvidence): ClaimPaymentResult {
    const policy = this.policies.get(bucket);
    if (policy === undefined) return { ok: false, reason: "unknown-bucket" };
    const entry = this.releasedClaim(bucket, claim);
    if (entry === undefined) return { ok: false, reason: "unknown-claim" };

    const { network, signature, slot, commitment, outcome, destination, amount, synthetic } = ownFields(evidence);
    if (!isClaimNetwork(network)) return { ok: false, reason: "network-not-allowed" };
    if (this.binding !== null && network !== this.binding.network) return { ok: false, reason: "wrong-network" };
    if (this.binding !== null && synthetic !== this.binding.synthetic) return { ok: false, reason: "wrong-origin" };
    if (outcome !== "succeeded" || commitment !== "finalized") return { ok: false, reason: "payment-not-proven" };
    if (typeof signature !== "string" || !SIGNATURE.test(signature) || !isEvidenceSlot(slot)) {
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
