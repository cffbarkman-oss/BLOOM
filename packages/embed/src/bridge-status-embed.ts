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

/** The bridges in scope (BRIDGE2). `refundRule` says what the refund of an open order waits for. */
const PROVIDERS = {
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
 * - recoverable: paid, with no delivery or refund seen. A later delivery ends this.
 * - refunding: a refund was seen, but it is not confirmed.
 * - refunded: a refund to the paying account is confirmed.
 * - delivered: the delivery is confirmed. Nothing is left to recover.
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
  /** The timeline is about another order or another bridge. */
  | "other-transfer"
  /** The timeline is about another source or destination network. */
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
     * Unix second of the oldest reading. Null unless all four readings have a usable time. Show it with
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
const DELIVERY_ENDS_REFUND = "After a delivery, a refund is no longer possible.";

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

function unavailable(reason: BridgeStatusUnavailableReason): BridgeStatusEmbedView {
  return Object.freeze({ state: "unavailable", reason, message: UNAVAILABLE_MESSAGE });
}

/** A nested own data field. Undefined when any part of the path is missing, inherited or an accessor. */
function at(value: unknown, ...path: readonly string[]): unknown {
  return path.reduce<unknown>((part, key) => isObject(part) ? ownValue(part, key) : undefined, value);
}

function isListed<Id extends string>(table: Readonly<Record<Id, unknown>>, id: unknown): id is Id {
  return typeof id === "string" && Object.hasOwn(table, id);
}

function label<Id extends string>(id: Id, name: string): BridgeStatusLabel<Id> {
  return Object.freeze({ id, name });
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
    if (!isUnixSecond(second) || second > now + MAX_AHEAD_SECONDS) return null;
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
  if (!isUnixSecond(nowSeconds)) return unavailable("invalid-clock");

  const provider = at(transfer, "provider"), transferId = at(transfer, "transferId");
  const source = at(transfer, "sourceNetwork"), destination = at(transfer, "destinationNetwork");
  if (!isListed(PROVIDERS, provider)) return unavailable("unsupported-bridge");
  if (!isListed(NETWORKS, source) || !isListed(NETWORKS, destination)) return unavailable("unsupported-network");
  if (typeof transferId !== "string" || transferId === "" || source === destination) return unavailable("invalid-transfer");

  const escrow = at(reading, "escrow");
  if (escrow === "bark") return unavailable("bark-holds-escrow");

  const timeline = at(reading, "timeline");
  const seen = at(timeline, "transfer");
  if (!isObject(seen)) return unavailable("invalid-timeline");
  if (at(seen, "provider") !== provider || at(seen, "transferId") !== transferId) return unavailable("other-transfer");
  if (at(seen, "sent", "asset", "chain") !== source
    || at(seen, "minimumReceived", "asset", "chain") !== destination) return unavailable("other-network");

  const { name, refundRule } = PROVIDERS[provider];
  const observedAt = oldestReading(at(timeline, "steps"), nowSeconds);
  const show = (
    recovery: BridgeRecovery, staleAt: number | null, headline: string, ...details: readonly string[]
  ): BridgeStatusEmbedView => Object.freeze({
    state: "status",
    bridge: label(provider, name),
    source: label(source, NETWORKS[source]),
    destination: label(destination, NETWORKS[destination]),
    recovery,
    headline,
    details: Object.freeze(details),
    observedAt,
    staleAt,
    notice: BRIDGE_STATUS_NOTICE,
  });
  const showUnknown = (staleAt: number | null, ...facts: readonly string[]): BridgeStatusEmbedView =>
    show("unknown", staleAt, OUTCOME_UNKNOWN, REFUND_UNKNOWN, ...facts);

  const reason = at(timeline, "reason");
  const outcome = isListed(OUTCOMES, reason) ? OUTCOMES[reason] : undefined;
  if (outcome === undefined || at(timeline, "status") !== outcome.status) {
    return showUnknown(null, "The evidence does not show where the funds are.");
  }
  if (observedAt === null) return showUnknown(null, "It is unknown when this transfer was last checked.");
  if (!outcome.final && nowSeconds >= observedAt + MAX_AGE_SECONDS) {
    return showUnknown(null, "The last check is too old to rely on.");
  }

  const staleAt = outcome.final ? null : observedAt + MAX_AGE_SECONDS;
  const fact = outcome.fact(NETWORKS[source], NETWORKS[destination]);
  const caution = outcome.final ? [] : [DO_NOT_RESEND];
  switch (outcome.recovery) {
    case "unknown":
      return showUnknown(staleAt, fact);
    case "recoverable":
      return escrow === "user-recoverable"
        ? show("recoverable", staleAt, "A refund is still possible.", ...caution, refundRule, fact, DELIVERY_ENDS_REFUND)
        : showUnknown(staleAt, fact, "It is not verified that you can get a refund.");
    case "refunding":
      return show("refunding", staleAt, "A refund was seen, but it is not confirmed.", ...caution, fact);
    case "refunded": {
      const [headline, amount] = refundTexts(at(timeline, "refundShortfall"));
      return show("refunded", staleAt, headline, ...caution, fact, amount);
    }
    case "delivered":
      return show("delivered", staleAt, "The funds were delivered.", ...caution, fact, DELIVERY_ENDS_REFUND);
  }
}
