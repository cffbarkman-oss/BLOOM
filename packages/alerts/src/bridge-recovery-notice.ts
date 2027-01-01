/**
 * Decides whether to tell the owner of a bridge transfer that the funds may be recoverable.
 *
 *   const timeline = bridgeTransferTimeline(transfer, observations); // @bark/lifecycle
 *   const decision = bridgeRecoveryNotice({ ownerId, now }, { ...saved, escrow, timeline });
 *   if (decision.notify) { ... } // The host sends `decision.notice`, once for each `noticeId`.
 *
 * This is a decision only. Nothing here sends, stores, signs, cancels or refunds anything, or reads a clock.
 *
 * A notice needs all of this proof. Everything else is silence with a reason:
 * 1. The transfer belongs to the owner who asks. Of another account's record, only the owner is read.
 * 2. The timeline is about the recorded order, between two test networks.
 * 3. The host found out that the user can take the funds back out of the escrow.
 * 4. The timeline is "expired". The payment is final. No delivery and no refund was seen.
 * 5. The chain and the clock are both past the time limit, and so is every reading. A delivery that was looked
 *    for before the limit can have arrived since.
 * 6. Every reading is from the last minute.
 *
 * Only Mayan Swift orders can give this proof, because they have a time limit and are refunded after it. A
 * deBridge DLN order has none. Its user can cancel it at any time, for a fee. So its timeline cannot tell a stuck
 * order from one that is about to be delivered. A notice could make the user cancel a healthy transfer.
 *
 * Not checked here: whether a reading is true, and whether `escrow` is right. Both are the host's findings.
 * The text is in English. Sending it to users waits for the legal answer on provider terms (BRIDGE2, 24 Dec 2026).
 */

/** The bridges whose timeline can prove that a refund is due. */
const BRIDGES = { "mayan-swift": "Mayan Swift" } as const;

/** The test networks of @bark/lifecycle. A mainnet has no entry here. */
const NETWORKS = {
  "solana:devnet": "Solana devnet",
  "solana:testnet": "Solana testnet",
  "solana:localnet": "Solana localnet",
  "eip155:11155111": "Ethereum Sepolia",
  "eip155:97": "BNB Smart Chain testnet",
  "eip155:421614": "Arbitrum Sepolia",
  "eip155:84532": "Base Sepolia",
  "eip155:998": "HyperEVM testnet",
} as const;

/** The statuses of the lifecycle timeline, without its "unknown". */
const STATUSES: readonly unknown[] =
  ["awaiting-source", "in-transit", "delivering", "completed", "expired", "refunding", "refunded"];
/** The steps of the lifecycle timeline, in its order. */
const STEPS = ["source", "destination", "expiry", "refund"] as const;

export interface BridgeNoticeRequest {
  /** The account that would be told. */
  readonly ownerId: string;
  /** Unix second of the trusted server clock. */
  readonly now: number;
}

/** What is read of a `BridgeTimeline` from @bark/lifecycle. Pass the timeline unchanged. */
export interface BridgeNoticeTimeline {
  readonly transfer: {
    readonly provider: string;
    readonly transferId: string;
    readonly sent: { readonly asset: { readonly chain: string } };
    readonly minimumReceived: { readonly asset: { readonly chain: string } };
    /** The last Unix second in which the order can be filled. Null when the order has no time limit. */
    readonly deadline: bigint | null;
  };
  readonly status: string;
  readonly reason: string;
  readonly steps: readonly {
    readonly step: string;
    readonly status: string;
    readonly evidence: { readonly observedAt: string } | null;
  }[];
}

/** One transfer from the host's own records. */
export interface BridgeNoticeRecord {
  /** The account that made the transfer, as Bark's own record says. Never take it from a request. */
  readonly ownerId: string;
  readonly provider: string;
  /** The provider's order id, compared exactly. */
  readonly transferId: string;
  /**
   * Who can take the funds back out of the escrow, as the host found out itself. "user-recoverable" means that Bark
   * has neither a key nor a role in it. BRIDGE1 (24 Dec 2026) leaves open whether escrow counts that needs validator
   * signatures. So report such escrow as "unknown" until the owner decides.
   */
  readonly escrow: "user-recoverable" | "bark" | "unknown";
  readonly timeline: BridgeNoticeTimeline;
}

export interface BridgeRecoveryNotice {
  /** The only account that may get this notice. */
  readonly ownerId: string;
  /** The same for every decision about one order. Send one notice for each account and id. */
  readonly noticeId: string;
  /** The word of the timeline for this order. */
  readonly status: "expired";
  /** Fixed wording with the names of the bridge and the networks. It repeats no id, account or amount. */
  readonly message: string;
  /** Unix second of the oldest reading. */
  readonly observedAt: number;
  /** From this Unix second on, do not send the notice. Read the chains and decide again. */
  readonly expiresAt: number;
}

/**
 * Why nobody is told. No reason is an all-clear.
 * - invalid-request: the request has no owner or no usable clock.
 * - other-owner: the record belongs to another account, or names none.
 * - escrow-not-proven: Bark holds the escrow, or nobody has proven that the user can recover it.
 * - unsupported-bridge: this bridge's timeline cannot prove that a refund is due. This includes deBridge DLN.
 * - other-transfer: the timeline is about another order, or the record has no valid order id.
 * - unsupported-network: one network is not a listed test network, or both are the same.
 * - unknown: no timeline, or evidence that is partial, malformed or contradictory.
 * - stale: a reading is older than a minute, ahead of the clock, or from before the time limit.
 * - not-expired: recent readings give the order another status.
 * - payment-not-final: the order is expired, but its payment can still disappear from the source chain.
 */
export type BridgeNoticeSilence =
  | "invalid-request" | "other-owner" | "escrow-not-proven" | "unsupported-bridge" | "other-transfer"
  | "unsupported-network" | "unknown" | "stale" | "not-expired" | "payment-not-final";

export type BridgeRecoveryDecision =
  | { readonly notify: true; readonly notice: BridgeRecoveryNotice }
  | { readonly notify: false; readonly reason: BridgeNoticeSilence };

/** A notice lasts this long after its oldest reading. */
const MAX_AGE_SECONDS = 60;
/** A reading may lie this far ahead of the clock. Two clocks never agree exactly. */
const MAX_AHEAD_SECONDS = 2;
/** The last second of the year 9999. A present-day time in milliseconds lies above it. */
const MAX_UNIX_SECOND = 253_402_300_799;
/** The order ids that @bark/lifecycle accepts. */
const TRANSFER_ID = /^[0-9A-Za-z_.:-]{1,128}$/;
/** A date, a time and a zone. Without a zone, the zone of this machine would decide. */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/** A nested own data field. No getter runs, nothing is inherited, and a proxy that throws reads as missing. */
function own(value: unknown, ...path: readonly string[]): unknown {
  try {
    return path.reduce<unknown>((part, key) => {
      const field = typeof part === "object" && part !== null ? Object.getOwnPropertyDescriptor(part, key) : undefined;
      return field !== undefined && Object.hasOwn(field, "value") ? field.value : undefined;
    }, value);
  } catch { return undefined; }
}

function isListed<Id extends string>(table: Readonly<Record<Id, string>>, id: unknown): id is Id {
  return typeof id === "string" && Object.hasOwn(table, id);
}

function isUnixSecond(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= MAX_UNIX_SECOND;
}

interface Step {
  /** Unchecked. */
  readonly status: unknown;
  /** The Unix second in which it was read. */
  readonly readAt: number;
}

/** The four steps. Null when one is missing, misplaced or has no usable time. */
function readSteps(steps: unknown): readonly Step[] | null {
  if (own(steps, "length") !== STEPS.length) return null;
  const read = STEPS.map((name, position): Step | null => {
    const entry = own(steps, String(position)), time = own(entry, "evidence", "observedAt");
    const readAt = typeof time === "string" && TIMESTAMP.test(time) ? Math.floor(Date.parse(time) / 1_000) : Number.NaN;
    return own(entry, "step") === name && isUnixSecond(readAt) ? { status: own(entry, "status"), readAt } : null;
  });
  return read.every(step => step !== null) ? read : null;
}

function messageFor(bridge: string, from: string, to: string): string {
  return [
    `${bridge} transfer from ${from} to ${to}: expired.`,
    "You may be able to recover these funds. No delivery and no refund was seen.",
    `${bridge} refunds an undelivered order after its time limit. You do not have to request it.`,
    "A refund is not certain, and it can be less than you sent. It needs signatures from validators outside Bark.",
    "A late delivery can still show up. Don't send it again.",
    "Bark does not hold the escrow. Test networks only. Not real funds.",
  ].join("\n");
}

const silent = (reason: BridgeNoticeSilence): BridgeRecoveryDecision => Object.freeze({ notify: false, reason });

/**
 * The decision for one recorded transfer. The inputs may be decoded data, so each field is read once and checked.
 * Malformed input gives a silent decision and never throws. The result is frozen plain JSON data.
 */
export function bridgeRecoveryNotice(request: BridgeNoticeRequest, record: BridgeNoticeRecord): BridgeRecoveryDecision {
  const ownerId = own(request, "ownerId"), now = own(request, "now");
  if (typeof ownerId !== "string" || ownerId.trim() === "" || !isUnixSecond(now)) return silent("invalid-request");
  // First of all: another account's transfer must not even show in the reason.
  if (own(record, "ownerId") !== ownerId) return silent("other-owner");
  if (own(record, "escrow") !== "user-recoverable") return silent("escrow-not-proven");

  const provider = own(record, "provider"), transferId = own(record, "transferId");
  if (!isListed(BRIDGES, provider)) return silent("unsupported-bridge");
  const timeline = own(record, "timeline"), transfer = own(timeline, "transfer");
  if (!transfer) return silent("unknown");
  if (typeof transferId !== "string" || !TRANSFER_ID.test(transferId)
    || own(transfer, "provider") !== provider || own(transfer, "transferId") !== transferId) {
    return silent("other-transfer");
  }
  const from = own(transfer, "sent", "asset", "chain"), to = own(transfer, "minimumReceived", "asset", "chain");
  if (!isListed(NETWORKS, from) || !isListed(NETWORKS, to) || from === to) return silent("unsupported-network");

  const status = own(timeline, "status"), steps = readSteps(own(timeline, "steps"));
  if (steps === null || !STATUSES.includes(status)) return silent("unknown");
  const times = steps.map(({ readAt }) => readAt);
  const observedAt = Math.min(...times), expiresAt = observedAt + MAX_AGE_SECONDS;
  if (now >= expiresAt || Math.max(...times) > now + MAX_AHEAD_SECONDS) return silent("stale");
  if (status !== "expired") return silent("not-expired");

  // The steps have to show by themselves what the status says.
  const [payment, delivery, limit, refund] = steps.map(step => step.status), deadline = own(transfer, "deadline");
  if (own(timeline, "reason") !== "time-limit-passed" || typeof deadline !== "bigint" || limit !== "passed"
    || delivery !== "not-seen" || refund !== "not-seen") return silent("unknown");
  if (payment !== "finalized") return silent(payment === "confirmed" ? "payment-not-final" : "unknown");
  // The order can still be filled in the second of the deadline itself.
  if (now <= deadline || observedAt <= deadline) return silent("stale");

  return Object.freeze({ notify: true, notice: Object.freeze({
    ownerId, noticeId: `bridge-recovery:${provider}:${transferId}`, status,
    message: messageFor(BRIDGES[provider], NETWORKS[from], NETWORKS[to]), observedAt, expiresAt,
  }) });
}
