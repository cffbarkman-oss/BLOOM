/**
 * Read-only view of one bridge transfer for a partner's embed. It names the bridge and the two test
 * networks, and it says whether the user can still recover the funds.
 *
 *   const timeline = bridgeTransferTimeline(transfer, observations); // @bark/lifecycle
 *   bridgeStatusEmbedView({ timeline, escrow }, { provider, transferId, sourceNetwork, destinationNetwork }, now);
 *
 * The result is plain data to draw, without any action, link or callback. So a widget built from it
 * cannot cancel, sign or send. Its text is fixed wording from this file. No amount, wallet, order id,
 * transaction or evidence text of the timeline reaches a partner's page.
 *
 * - Unknown stays unknown. Missing, contradictory, new or old evidence never reads as recoverable,
 *   refunded or delivered.
 * - A timeline of another transfer, bridge or network shows nothing.
 * - Test networks only. Every other network is refused, and so is escrow that Bark holds (BRIDGE1, 24 Dec 2026).
 *
 * Call this only after `verifyEmbed` has accepted the request. Its signature covers a mint and no
 * transfer. So take the expected transfer from the signed-in user's own record, never from the embed URL.
 *
 * Not checked here: whether a reading is true, and whether `escrow` is right. Both are the host's findings.
 * Showing this to users waits for the legal answer on provider terms (BRIDGE2, 24 Dec 2026).
 */

import { isObject, isUnixSecond, ownValue } from "./market-ticket-embed.js";

// The tables, texts and helpers exported below also serve embed-dln-recovery-view.ts. The package index
// does not export them.

/** The bridges in scope (BRIDGE2). `refundRule` says what the refund of an open order waits for. */
export const PROVIDERS = {
  "mayan-swift": {
    name: "Mayan Swift",
    refundRule: "Mayan Swift refunds an undelivered order after its time limit.",
  },
  "debridge-dln": {
    name: "deBridge DLN",
    refundRule: "deBridge DLN does not refund by itself. You have to cancel the order there first.",
  },
} as const;
export type BridgeStatusProvider = keyof typeof PROVIDERS;

/** The test networks of @bark/lifecycle. A mainnet has no entry here. */
export const NETWORKS = {
  "solana:devnet": "Solana devnet",
  "solana:testnet": "Solana testnet",
  "solana:localnet": "Solana localnet",
  "eip155:11155111": "Ethereum Sepolia",
  "eip155:97": "BNB Smart Chain testnet",
  "eip155:421614": "Arbitrum Sepolia",
  "eip155:84532": "Base Sepolia",
  "eip155:998": "HyperEVM testnet",
} as const;
export type BridgeStatusNetwork = keyof typeof NETWORKS;

/** The transfer that this embed is about. It comes from the host's own record. */
export interface BridgeStatusTransfer {
  readonly provider: BridgeStatusProvider;
  /** The provider's order id, compared exactly and never shown. */
  readonly transferId: string;
  readonly sourceNetwork: BridgeStatusNetwork;
  readonly destinationNetwork: BridgeStatusNetwork;
}

/** What the view reads of a `BridgeTimeline` from @bark/lifecycle. Pass the timeline unchanged. */
export interface BridgeStatusTimeline {
  readonly transfer: {
    readonly provider: string;
    readonly transferId: string;
    readonly sent: { readonly asset: { readonly chain: string } };
    readonly minimumReceived: { readonly asset: { readonly chain: string } };
  };
  readonly status: string;
  readonly reason: string;
  /** Source base units that were sent and did not come back. */
  readonly refundShortfall: bigint | null;
  /** One entry each for the payment, the delivery, the time limit and the refund. */
  readonly steps: readonly { readonly evidence: { readonly observedAt: string } | null }[];
}

export interface BridgeStatusReading {
  readonly timeline: BridgeStatusTimeline;
  /**
   * Who can take the funds back out of the bridge's escrow, as the host found out itself.
   * - user-recoverable: the user can. Bark has no key and no role in it.
   * - bark: Bark holds it. Nothing is shown then.
   * - unknown: not proven. BRIDGE1 leaves open whether escrow counts that needs validator signatures to
   *   unlock, so report such escrow as unknown until the owner decides.
   */
  readonly escrow: "user-recoverable" | "bark" | "unknown";
}

/**
 * - recoverable: paid, with no delivery or refund seen. A later delivery ends this, unless the order was cancelled.
 * - refunding: a refund was seen, but it is not confirmed.
 * - refunded: a refund to the paying account is confirmed.
 * - delivered: the delivery is confirmed, or deBridge DLN reports it. Nothing is left to recover.
 * - unknown: the evidence does not settle it.
 */
export type BridgeRecovery = "recoverable" | "refunding" | "refunded" | "delivered" | "unknown";

/** Why no status is shown. Each reason is a fixed code that repeats no input. */
export type BridgeStatusUnavailableReason =
  | "invalid-clock"
  /** The expected transfer names no bridge that Bark supports. */
  | "unsupported-bridge"
  /** An expected network is not one of the listed test networks. */
  | "unsupported-network"
  /** The expected transfer has no order id, or its two networks are the same. */
  | "invalid-transfer"
  | "bark-holds-escrow"
  /** There is no timeline, or it names no transfer. */
  | "invalid-timeline"
  /** There is no DLN reading, or it does not say what was asked for. */
  | "invalid-reading"
  /** The evidence is about another order or another bridge. */
  | "other-transfer"
  /** The evidence is about another source or destination network. */
  | "other-network";

/** A stable id to switch on, and its name to show. */
export interface BridgeStatusLabel<Id extends string> {
  readonly id: Id;
  readonly name: string;
}

export type BridgeStatusEmbedView =
  | {
    readonly state: "status";
    readonly bridge: BridgeStatusLabel<BridgeStatusProvider>;
    readonly source: BridgeStatusLabel<BridgeStatusNetwork>;
    readonly destination: BridgeStatusLabel<BridgeStatusNetwork>;
    /** The code to switch on or to translate. */
    readonly recovery: BridgeRecovery;
    /** English text that answers whether the user can still get the funds back. */
    readonly headline: string;
    /** What the user must know next to the headline, one line each and the most important first. */
    readonly details: readonly string[];
    /**
     * Unix second of the oldest reading. Null unless every reading has a usable time. Show it with
     * its date, because an old check has to look old.
     */
    readonly observedAt: number | null;
    /**
     * From this Unix second on, a loaded widget must stop showing the status. Null when time cannot
     * make it wrong: a final outcome, or evidence that gives no answer.
     */
    readonly staleAt: number | null;
    /** Fixed copy that belongs next to every status. */
    readonly notice: typeof BRIDGE_STATUS_NOTICE;
  }
  | {
    readonly state: "unavailable";
    /** For the host. The page shows `message`. */
    readonly reason: BridgeStatusUnavailableReason;
    readonly message: typeof UNAVAILABLE_MESSAGE;
  };

/** Shown with every status. */
export const BRIDGE_STATUS_NOTICE =
  "Read-only view of a test network transfer. It cannot cancel the transfer or move funds.";

/**
 * How long a reading counts, in seconds, while the transfer can still change. After that, a delivery or
 * a refund may have happened unseen. Proposed default; the owner may change it.
 */
const MAX_AGE_SECONDS = 60;
/** How far a reading may lie ahead of the server clock. Two clocks never agree exactly. */
const MAX_AHEAD_SECONDS = 2;

/** Fixed safety wording for an unknown outcome (6 Dec 2026 #7). */
const OUTCOME_UNKNOWN = "Outcome unknown. Don't retry.";
/** It warns as well. A page that only says "unavailable" could make a user send a second transfer. */
const UNAVAILABLE_MESSAGE = `Bridge status unavailable. ${OUTCOME_UNKNOWN}` as const;

const DO_NOT_RESEND = "Don't send this transfer again.";
const REFUND_UNKNOWN = "It is unknown whether a refund is still possible.";
export const REFUND_POSSIBLE = "A refund is still possible.";
export const REFUND_UNCONFIRMED = "A refund was seen, but it is not confirmed.";
export const DELIVERY_ENDS_REFUND = "After a delivery, a refund is no longer possible.";

/** What settled evidence says. `answerView` decides whether it still counts. */
export type BridgeAnswer = {
  /** Nothing can change the answer any more, so its age does not matter. */
  readonly final: boolean;
  /** What was seen. It is also shown when the answer itself may not be. */
  readonly fact: string;
} & ({ readonly recovery: "unknown" } | {
  readonly recovery: Exclude<BridgeRecovery, "unknown">;
  readonly headline: string;
  readonly details: readonly string[];
});

interface Outcome {
  /** The timeline's status for this reason. Any other status contradicts the reason. */
  readonly status: string;
  readonly recovery: BridgeRecovery;
  /** Both chains are final, so a later reading changes nothing. */
  readonly final: boolean;
  /** `from` and `to` are the names of the source and the destination network. */
  readonly fact: (from: string, to: string) => string;
}

/** By `reason` of the timeline. The three evidence reasons have no entry and stay unsettled. */
const OUTCOMES: Readonly<Record<string, Outcome>> = {
  "source-not-seen": {
    status: "awaiting-source", recovery: "unknown", final: false,
    fact: from => "No payment was seen on " + from + " yet. It may still arrive.",
  },
  "source-unconfirmed": {
    status: "awaiting-source", recovery: "unknown", final: false,
    fact: from => "The payment was seen on " + from + ". It is not confirmed yet.",
  },
  "in-transit": {
    status: "in-transit", recovery: "recoverable", final: false,
    fact: (from, to) => "The payment is confirmed on " + from + ". No delivery was seen on " + to + " yet.",
  },
  "time-limit-passed": {
    status: "expired", recovery: "recoverable", final: false,
    fact: (_, to) => "The time limit has passed. No delivery was seen on " + to + ".",
  },
  "delivery-unconfirmed": {
    status: "delivering", recovery: "unknown", final: false,
    fact: (_, to) => "A delivery was seen on " + to + ". It is not confirmed yet.",
  },
  "delivered": {
    status: "completed", recovery: "delivered", final: false,
    fact: (_, to) => "The delivery is confirmed on " + to + ", but not final yet.",
  },
  "delivered-final": {
    status: "completed", recovery: "delivered", final: true,
    fact: (_, to) => "The delivery is final on " + to + ".",
  },
  "refund-unconfirmed": {
    status: "refunding", recovery: "refunding", final: false,
    fact: from => "Wait until " + from + " confirms the refund.",
  },
  "refunded": {
    status: "refunded", recovery: "refunded", final: false,
    fact: from => "The refund is confirmed on " + from + ", but not final yet.",
  },
  "refunded-final": {
    status: "refunded", recovery: "refunded", final: true,
    fact: from => "The refund is final on " + from + ".",
  },
};

export function unavailable(reason: BridgeStatusUnavailableReason): BridgeStatusEmbedView {
  return Object.freeze({ state: "unavailable", reason, message: UNAVAILABLE_MESSAGE });
}

/** A nested own data field. Undefined when any part of the path is missing, inherited or an accessor. */
export function at(value: unknown, ...path: readonly string[]): unknown {
  return path.reduce<unknown>((part, key) => isObject(part) ? ownValue(part, key) : undefined, value);
}

function isListed<Id extends string>(table: Readonly<Record<Id, unknown>>, id: unknown): id is Id {
  return typeof id === "string" && Object.hasOwn(table, id);
}

function label<Id extends string>(id: Id, name: string): BridgeStatusLabel<Id> {
  return Object.freeze({ id, name });
}

/** Whether a reading can have this Unix second. One that lies ahead of the clock is no usable time. */
export function isReadingTime(second: unknown, now: number): second is number {
  return isUnixSecond(second) && second <= now + MAX_AHEAD_SECONDS;
}

/** A date, a time and a zone. A time without a zone would be read in the zone of this machine. */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/** The Unix second of the oldest of the four readings. Null when one has no usable time, or a future one. */
function oldestReading(steps: unknown, now: number): number | null {
  if (at(steps, "length") !== 4) return null;
  let oldest = Infinity;
  for (const index of ["0", "1", "2", "3"]) {
    const observedAt = at(steps, index, "evidence", "observedAt");
    if (typeof observedAt !== "string" || !TIMESTAMP.test(observedAt)) return null;
    const second = Math.floor(Date.parse(observedAt) / 1000);
    if (!isReadingTime(second, now)) return null;
    oldest = Math.min(oldest, second);
  }
  return oldest;
}

/** The headline and the amount line of a refund. The timeline states the shortfall. A missing one is not zero. */
function refundTexts(shortfall: unknown): readonly [headline: string, amount: string] {
  if (shortfall === 0n) return ["The funds were refunded.", "The full amount came back."];
  if (typeof shortfall === "bigint" && shortfall > 0n) {
    return ["Part of the funds was refunded.", "The refund is less than the amount sent."];
  }
  return ["A refund was paid.", "It is unknown whether the full amount came back."];
}

/** What a view needs besides the evidence itself. `now` and the transfer are checked. */
export interface BridgeViewBasis {
  readonly now: number;
  readonly transfer: BridgeStatusTransfer;
  /** The host's finding. Only the exact word "user-recoverable" supports an open refund. */
  readonly escrow: unknown;
}

/** The checks that come before any evidence is read, or the reason why nothing is shown. */
export function viewBasis(
  reading: unknown, transfer: unknown, now: unknown,
): BridgeViewBasis | BridgeStatusUnavailableReason {
  if (!isUnixSecond(now)) return "invalid-clock";

  const provider = at(transfer, "provider"), transferId = at(transfer, "transferId");
  const sourceNetwork = at(transfer, "sourceNetwork"), destinationNetwork = at(transfer, "destinationNetwork");
  if (!isListed(PROVIDERS, provider)) return "unsupported-bridge";
  if (!isListed(NETWORKS, sourceNetwork) || !isListed(NETWORKS, destinationNetwork)) return "unsupported-network";
  if (typeof transferId !== "string" || transferId === "" || sourceNetwork === destinationNetwork) return "invalid-transfer";

  const escrow = at(reading, "escrow");
  if (escrow === "bark") return "bark-holds-escrow";
  return { now, transfer: { provider, transferId, sourceNetwork, destinationNetwork }, escrow };
}

/**
 * Shows `answer` while its reading counts. Evidence that settles nothing, has no usable time or is too
 * old reads as unknown, and so does an open refund from escrow that the user does not provably control.
 */
export function answerView(
  { now, transfer, escrow }: BridgeViewBasis, observedAt: number | null, answer: BridgeAnswer | undefined,
): BridgeStatusEmbedView {
  const { provider, sourceNetwork, destinationNetwork } = transfer;
  const show = (
    recovery: BridgeRecovery, staleAt: number | null, headline: string, ...details: readonly string[]
  ): BridgeStatusEmbedView => Object.freeze({
    state: "status",
    bridge: label(provider, PROVIDERS[provider].name),
    source: label(sourceNetwork, NETWORKS[sourceNetwork]),
    destination: label(destinationNetwork, NETWORKS[destinationNetwork]),
    recovery,
    headline,
    details: Object.freeze(details),
    observedAt,
    staleAt,
    notice: BRIDGE_STATUS_NOTICE,
  });
  const showUnknown = (staleAt: number | null, ...facts: readonly string[]): BridgeStatusEmbedView =>
    show("unknown", staleAt, OUTCOME_UNKNOWN, REFUND_UNKNOWN, ...facts);

  if (answer === undefined) return showUnknown(null, "The evidence does not show where the funds are.");
  if (observedAt === null) return showUnknown(null, "It is unknown when this transfer was last checked.");
  if (!answer.final && now >= observedAt + MAX_AGE_SECONDS) {
    return showUnknown(null, "The last check is too old to rely on.");
  }

  const staleAt = answer.final ? null : observedAt + MAX_AGE_SECONDS;
  if (answer.recovery === "unknown") return showUnknown(staleAt, answer.fact);
  if (answer.recovery === "recoverable" && escrow !== "user-recoverable") {
    return showUnknown(staleAt, answer.fact, "It is not verified that you can get a refund.");
  }
  return show(answer.recovery, staleAt, answer.headline, ...(answer.final ? [] : [DO_NOT_RESEND]), ...answer.details);
}

/** The answer of a timeline whose status and reason belong together. */
function timelineAnswer(
  { recovery, final, fact: factOf }: Outcome, { provider, sourceNetwork, destinationNetwork }: BridgeStatusTransfer,
  refundShortfall: unknown,
): BridgeAnswer {
  const fact = factOf(NETWORKS[sourceNetwork], NETWORKS[destinationNetwork]);
  switch (recovery) {
    case "unknown":
      return { recovery, final, fact };
    case "recoverable":
      return { recovery, final, fact, headline: REFUND_POSSIBLE,
        details: [PROVIDERS[provider].refundRule, fact, DELIVERY_ENDS_REFUND] };
    case "refunding":
      return { recovery, final, fact, headline: REFUND_UNCONFIRMED, details: [fact] };
    case "refunded": {
      const [headline, amount] = refundTexts(refundShortfall);
      return { recovery, final, fact, headline, details: [fact, amount] };
    }
    case "delivered":
      return { recovery, final, fact, headline: "The funds were delivered.", details: [fact, DELIVERY_ENDS_REFUND] };
  }
}

/**
 * The view of one bridge transfer at `nowSeconds`, a Unix second from the trusted server clock.
 *
 * `transfer` is the transfer that the page is about. A timeline of any other transfer is not shown.
 * The inputs may be decoded data, so each field is read once and checked. Malformed input gives a
 * reason or an unknown status, and does not throw. The result is frozen plain JSON data.
 */
export function bridgeStatusEmbedView(
  reading: BridgeStatusReading, transfer: BridgeStatusTransfer, nowSeconds: number,
): BridgeStatusEmbedView {
  const basis = viewBasis(reading, transfer, nowSeconds);
  if (typeof basis === "string") return unavailable(basis);
  const { provider, transferId, sourceNetwork, destinationNetwork } = basis.transfer;

  const timeline = at(reading, "timeline");
  const seen = at(timeline, "transfer");
  if (!isObject(seen)) return unavailable("invalid-timeline");
  if (at(seen, "provider") !== provider || at(seen, "transferId") !== transferId) return unavailable("other-transfer");
  if (at(seen, "sent", "asset", "chain") !== sourceNetwork
    || at(seen, "minimumReceived", "asset", "chain") !== destinationNetwork) return unavailable("other-network");

  const observedAt = oldestReading(at(timeline, "steps"), basis.now);
  const reason = at(timeline, "reason");
  const outcome = isListed(OUTCOMES, reason) ? OUTCOMES[reason] : undefined;
  const settled = outcome !== undefined && at(timeline, "status") === outcome.status;
  return answerView(basis, observedAt,
    settled ? timelineAnswer(outcome, basis.transfer, at(timeline, "refundShortfall")) : undefined);
}
