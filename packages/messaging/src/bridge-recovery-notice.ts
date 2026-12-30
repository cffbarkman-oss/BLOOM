/** Draft notice about whether a bridge transfer can still be refunded.
 *
 *   const timeline = bridgeTransferTimeline(transfer, observations); // @bark/lifecycle
 *   bridgeRecoveryNotice({ provider, transferId, nowMs }, { timeline, control });
 *
 * The result is text for an in-app view. Nothing here sends or stores a message, opens a connection
 * or reads a clock. It cannot cancel, claim, sign or move anything.
 *
 * - The text is made of fixed wording, two network names and one time. No id, address, amount, evidence
 *   text or other input is repeated, so no secret and no signed payload can get into it.
 * - A missing, new, contradictory or old state is "unknown". It never reads as refunded.
 * - The notice says that Bark does not hold the escrow. So it needs evidence for that, and it is refused
 *   when Bark controls the escrow, the recipient or the refund, or when nobody knows who does.
 *
 * Refund rules, from the providers' public documentation on 30 Dec 2026:
 *   - Mayan Swift refunds an order that nobody filled by its time limit, and takes its costs from the refund.
 *   - deBridge DLN has no time limit. The order's authority has to cancel on the destination chain, for a fee.
 *   - Both unlock the escrow with a cross-chain message that validators sign. BRIDGE1 (24 Dec 2026) leaves
 *     open whether such escrow counts as recoverable, so the text calls a refund possible and not certain.
 *
 * Known limits: the text is in English. The notice trusts the timeline and does not check the evidence.
 * Showing it to users waits for the legal answer on provider terms (BRIDGE2, 24 Dec 2026). */
import { OUTCOME_UNKNOWN } from "@bark/support";

/** The transfer that the view shows. */
export interface BridgeRecoveryNoticeRequest {
  readonly provider: "mayan-swift" | "debridge-dln";
  /** The provider's order id, compared exactly and never printed. */
  readonly transferId: string;
  readonly nowMs: number;
}

/** The parts of a `BridgeTimeline` of @bark/lifecycle that the notice reads. Pass the timeline unchanged. */
export interface BridgeRecoveryTimeline {
  readonly transfer: {
    readonly provider: string;
    readonly transferId: string;
    readonly sent: { readonly asset: { readonly chain: string } };
    readonly minimumReceived: { readonly asset: { readonly chain: string } };
  };
  readonly reason: string;
  /** Source base units that were sent and did not come back. */
  readonly refundShortfall: bigint | null;
  /** One entry each for the payment, the delivery, the time limit and the refund. */
  readonly steps: readonly { readonly evidence: { readonly observedAt: string } | null }[];
}

/** Who controls the accounts of the transfer, as the host found out itself. The provider's answer is no
 * evidence for it. Without proof, or with conflicting evidence, it is "unknown". */
export interface BridgeRecoveryControl {
  /** Who can move the payment while it is locked. "provider" is the provider's own contract, where Bark
   * has no key or role. */
  readonly escrow: "provider" | "bark" | "unknown";
  /** Who controls the account that a delivery pays. */
  readonly recipient: "user" | "bark" | "unknown";
  /** Who controls the account that a refund pays and, on deBridge DLN, the account that can cancel the order. */
  readonly refund: "user" | "bark" | "unknown";
}

export interface BridgeRecoveryReading {
  readonly timeline: BridgeRecoveryTimeline;
  readonly control: BridgeRecoveryControl;
}

/**
 * - recoverable: paid, and neither a delivery nor a refund was seen. A delivery can still end this.
 * - refunding: a refund was seen, but it is not confirmed.
 * - refunded: a refund to the user is confirmed.
 * - delivered: the delivery is confirmed, so nothing is left to refund.
 * - unknown: the timeline does not settle it, or it is too old to do so. */
export type BridgeRecovery = "recoverable" | "refunding" | "refunded" | "delivered" | "unknown";

/** bark-controlled: Bark controls the escrow, the recipient or the refund.
 * unverified-control: it is not proven who controls one of them.
 * unsupported-transfer: the request names no transfer of a bridge that Bark supports.
 * transfer-mismatch: the timeline is about another transfer.
 * unsupported-network: one of the networks is a mainnet, or not a supported test network.
 * invalid-timeline: a part that every timeline has is missing or malformed. */
export type BridgeRecoveryNoticeProblem =
  | "bark-controlled" | "unverified-control" | "unsupported-transfer" | "transfer-mismatch" | "unsupported-network"
  | "invalid-timeline";

export type BridgeRecoveryNotice =
  /** `recovery` is the code to switch on. The text has one statement per line. */
  | { readonly state: "notice"; readonly recovery: BridgeRecovery; readonly text: string }
  | { readonly state: "unavailable"; readonly reason: BridgeRecoveryNoticeProblem };

/** Older than this, a transfer that was still open may have been delivered or refunded since. */
const MAX_AGE_MS = 60_000;
/** How far a reading may lie ahead of `nowMs`. Two clocks never agree exactly. */
const AHEAD_MS = 2_000;
/** Payment, delivery, time limit and refund. */
const STEP_COUNT = 4;

/** `refund` says what a refund waits for and what it costs. `to` is the name of the destination network. */
const PROVIDERS = {
  "mayan-swift": {
    name: "Mayan Swift",
    refund: () => [
      "Mayan Swift refunds an order only after its time limit, if nobody filled it.",
      "The refund costs come out of the refund, so it can be less than you sent.",
    ],
  },
  "debridge-dln": {
    name: "deBridge DLN",
    refund: (to: string) => [
      "deBridge DLN refunds an order only after you cancel it.",
      "You cancel on " + to + ", and that costs a fee.",
    ],
  },
} as const;

/** The test networks of @bark/lifecycle. A mainnet has no row and is refused. */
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

/** A room refuses twelve words in a row, even across lines, as a possible seed phrase.
 * So every sentence has to stay short with the longest network name, and end with a mark. */
const HEADLINES: Readonly<Record<BridgeRecovery, string>> = {
  recoverable: "a refund is still possible",
  refunding: "a refund was seen, but it is not confirmed yet",
  refunded: "refunded",
  delivered: "delivered, so nothing is left to refund",
  unknown: "unknown",
};

interface Finding {
  readonly recovery: BridgeRecovery;
  /** Both chains are final, so a later reading changes nothing. */
  readonly final?: true;
  readonly fact: (from: string, to: string) => string;
}

/** By `reason` of the timeline. Each reason without a row, such as the three evidence ones, is NOT_SETTLED. */
const FINDINGS = {
  "source-not-seen": {
    recovery: "unknown", fact: from => "Your payment was not seen on " + from + " yet. It may still arrive.",
  },
  "source-unconfirmed": {
    recovery: "unknown", fact: from => "Your payment was seen on " + from + ", but it is not confirmed yet.",
  },
  "in-transit": {
    recovery: "recoverable",
    fact: (from, to) => "Your payment is confirmed on " + from + ". No delivery was seen on " + to + " yet.",
  },
  "time-limit-passed": {
    recovery: "recoverable", fact: (_, to) => "The time limit has passed. No delivery was seen on " + to + ".",
  },
  "delivery-unconfirmed": {
    recovery: "unknown", fact: (_, to) => "A delivery was seen on " + to + ", but it is not confirmed yet.",
  },
  "delivered": {
    recovery: "delivered", fact: (_, to) => "The delivery is confirmed on " + to + ", but it is not final yet.",
  },
  "delivered-final": {
    recovery: "delivered", final: true, fact: (_, to) => "The delivery is final on " + to + ".",
  },
  "refund-unconfirmed": {
    recovery: "refunding", fact: from => "Do not count on it yet. It can still disappear from " + from + ".",
  },
  "refunded": {
    recovery: "refunded", fact: from => "The refund is confirmed on " + from + ", but it is not final yet.",
  },
  "refunded-final": {
    recovery: "refunded", final: true, fact: from => "The refund is final on " + from + ".",
  },
} as const satisfies Readonly<Record<string, Finding>>;

const notSettled = (fact: string): Finding => ({ recovery: "unknown", fact: () => fact });
const NOT_SETTLED = notSettled("The evidence does not show where the funds are.");
const TOO_OLD = notSettled("The readings are too old. The funds may have moved since.");
const NO_AGE = notSettled("The age of the readings is unknown. The funds may have moved since.");

const unavailable = (reason: BridgeRecoveryNoticeProblem): BridgeRecoveryNotice => ({ state: "unavailable", reason });

/** One data field of the object itself. No getter runs, and nothing is inherited. */
function own(value: unknown, name: PropertyKey): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  const field = Object.getOwnPropertyDescriptor(value, name);
  return field !== undefined && Object.hasOwn(field, "value") ? field.value : undefined;
}

/** The row of a table for an unchecked key. */
function row<T>(table: Readonly<Record<string, T>>, key: unknown): T | undefined {
  return typeof key === "string" && Object.hasOwn(table, key) ? table[key] : undefined;
}

/** A date, a time and a zone. A time without a zone would be read in the zone of this machine. */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/** The time of each reading, with null where a step has no evidence. Undefined when the steps are malformed. */
function readTimes(steps: unknown): readonly (number | null)[] | undefined {
  if (!Array.isArray(steps) || steps.length !== STEP_COUNT) return undefined;
  const times: (number | null)[] = [];
  for (let at = 0; at < STEP_COUNT; at += 1) {
    const evidence = own(own(steps, at), "evidence");
    if (evidence === null) {
      times.push(null);
      continue;
    }
    const observedAt = own(evidence, "observedAt");
    if (typeof observedAt !== "string" || !TIMESTAMP.test(observedAt)) return undefined;
    const time = Date.parse(observedAt);
    if (Number.isNaN(time)) return undefined;
    times.push(time);
  }
  return times;
}

function findingFor(reason: unknown, times: readonly (number | null)[], nowMs: number): Finding {
  const finding = row<Finding>(FINDINGS, reason);
  if (finding === undefined || times.includes(null)) return NOT_SETTLED;
  if (finding.final) return finding;
  const ages = times.map(time => nowMs - Number(time));
  // Phrased so that an age of NaN, from an unusable clock, fails too.
  if (!ages.every(age => age >= -AHEAD_MS)) return NO_AGE;
  return ages.every(age => age <= MAX_AGE_MS) ? finding : TOO_OLD;
}

export function bridgeRecoveryNotice(
  request: BridgeRecoveryNoticeRequest, reading: BridgeRecoveryReading,
): BridgeRecoveryNotice {
  const control = own(reading, "control");
  const escrow = own(control, "escrow"), recipient = own(control, "recipient"), refund = own(control, "refund");
  // Custody is judged first, whatever else is wrong.
  if ([escrow, recipient, refund].includes("bark")) return unavailable("bark-controlled");
  if (escrow !== "provider" || recipient !== "user" || refund !== "user") return unavailable("unverified-control");

  const providerId = own(request, "provider"), transferId = own(request, "transferId"), nowMs = own(request, "nowMs");
  const provider = row(PROVIDERS, providerId);
  if (provider === undefined || typeof transferId !== "string" || transferId === "") {
    return unavailable("unsupported-transfer");
  }

  const timeline = own(reading, "timeline"), transfer = own(timeline, "transfer");
  const readProvider = own(transfer, "provider"), readId = own(transfer, "transferId");
  const reason = own(timeline, "reason"), times = readTimes(own(timeline, "steps"));
  if (typeof readProvider !== "string" || typeof readId !== "string") return unavailable("invalid-timeline");
  if (readProvider !== providerId || readId !== transferId) return unavailable("transfer-mismatch");
  if (typeof reason !== "string" || times === undefined) return unavailable("invalid-timeline");
  const chainOf = (side: string): unknown => own(own(own(transfer, side), "asset"), "chain");
  const from = row(NETWORKS, chainOf("sent")), to = row(NETWORKS, chainOf("minimumReceived"));
  if (from === undefined || to === undefined) return unavailable("unsupported-network");

  const { recovery, final, fact } = findingFor(reason, times, typeof nowMs === "number" ? nowMs : Number.NaN);
  const lines = [
    provider.name + " bridge transfer",
    "Route: " + from + " to " + to,
    "Recovery state: " + HEADLINES[recovery] + ".",
    fact(from, to),
  ];
  if (recovery === "recoverable") {
    lines.push(...provider.refund(to), "A refund is not certain. It also needs signatures from validators outside Bark.");
  }
  if (recovery === "refunded") {
    const shortfall = own(timeline, "refundShortfall");
    if (typeof shortfall !== "bigint" || shortfall < 0n) lines.push("It is unknown whether the full amount came back.");
    else if (shortfall > 0n) lines.push("The refund is less than you sent.");
  }
  if (recovery === "unknown") lines.push(OUTCOME_UNKNOWN, "Unknown does not mean safe, and it does not mean lost.");
  else if (!final) lines.push("Don't send it again.");
  lines.push("Bark does not hold the escrow and cannot move these funds.");
  const seen = times.filter(time => time !== null);
  lines.push("Oldest reading: " + (seen.length === 0 ? "none"
    : new Date(Math.min(...seen)).toISOString().replace("T", " ").replace(/\..*$/, " UTC")));
  return { state: "notice", recovery, text: lines.join("\n") };
}
