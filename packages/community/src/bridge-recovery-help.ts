/**
 * Help for one bridge transfer: can the user still recover the escrow, and what does the refund deadline mean?
 *
 *   const timeline = bridgeTransferTimeline(transfer, observations); // @bark/lifecycle
 *   bridgeRecoveryHelp({ provider, transferId, sourceNetwork, destinationNetwork }, { timeline, escrow }, now);
 *
 * The result is plain data with an article in the Markdown subset of help-content.ts. Nothing here stores,
 * sends, signs, cancels or refunds anything, or reads a clock.
 *
 * - Fixed wording, two network names and two times. No order id, account, amount or evidence text is repeated.
 * - An order past its deadline is "expired" and never "recoverable". No refund was seen, so none is promised.
 * - Test networks only. Any mainnet is refused. So is escrow that Bark holds (BRIDGE1, 24 Dec 2026).
 *
 * Refund rules, from the providers' public documentation on 30 Dec 2026:
 *   - Mayan Swift: each order has a deadline. An unfilled order is then refunded without a request.
 *   - deBridge DLN: an order has no deadline. Its authority has to cancel it on the destination chain, for a fee.
 *   - Both unlock the escrow with a message that validators sign.
 *
 * The article is per transfer, so it does not belong in `HelpContentStore`, which publishes to every reader.
 * Not checked here: whether a reading is true, and whether `escrow` is right. Both are the host's findings.
 * Showing this to users waits for the legal answer on provider terms (BRIDGE2, 24 Dec 2026).
 */
import { validateHelpMarkdown, validateHelpTitle, type HelpContentInput } from "./help-content.js";

/** The bridges in scope (BRIDGE2). */
const PROVIDERS = { "mayan-swift": "Mayan Swift", "debridge-dln": "deBridge DLN" } as const;
export type BridgeHelpProvider = keyof typeof PROVIDERS;

/** The test networks of @bark/lifecycle. A mainnet has no entry here. */
const NETWORKS = {
  "solana:devnet": "Solana devnet", "solana:testnet": "Solana testnet", "solana:localnet": "Solana localnet",
  "eip155:11155111": "Ethereum Sepolia", "eip155:97": "BNB Smart Chain testnet", "eip155:421614": "Arbitrum Sepolia",
  "eip155:84532": "Base Sepolia", "eip155:998": "HyperEVM testnet",
} as const;
export type BridgeHelpNetwork = keyof typeof NETWORKS;

/**
 * - recoverable: paid, not delivered, and the deadline is still open or does not exist.
 * - expired: the deadline has passed, and neither a delivery nor a refund was seen.
 * - refunding: a refund was seen, but it is not confirmed.
 * - refunded and delivered: confirmed, so nothing is left in the escrow for the user.
 * - unknown: the evidence does not settle it.
 */
export type BridgeHelpRecovery = "recoverable" | "expired" | "refunding" | "refunded" | "delivered" | "unknown";

/** The most that each settled status of the timeline can mean. A word without an entry stays unknown. */
const STATUSES = {
  "awaiting-source": "unknown", "in-transit": "recoverable", "delivering": "unknown", "completed": "delivered",
  "expired": "expired", "refunding": "refunding", "refunded": "refunded",
} as const satisfies Readonly<Record<string, BridgeHelpRecovery>>;

/** The transfer that the page is about, from the host's own record of the signed-in user. */
export interface BridgeHelpTransfer {
  readonly provider: BridgeHelpProvider;
  /** The provider's order id, compared exactly and never shown. */
  readonly transferId: string;
  readonly sourceNetwork: BridgeHelpNetwork; readonly destinationNetwork: BridgeHelpNetwork;
}

/** What is read of a `BridgeTimeline` from @bark/lifecycle. Pass the timeline unchanged. */
export interface BridgeHelpTimeline {
  readonly transfer: {
    readonly provider: string; readonly transferId: string;
    readonly sent: { readonly asset: { readonly chain: string } };
    readonly minimumReceived: { readonly asset: { readonly chain: string } };
    /** The last Unix second in which the order can be filled. Null when the order has no deadline. */
    readonly deadline: bigint | null;
  };
  readonly status: string; readonly final: boolean;
  /** The payment, the delivery, the time limit and the refund, in this order. */
  readonly steps: readonly {
    readonly step: string; readonly status: string; readonly evidence: { readonly observedAt: string } | null;
  }[];
}

export interface BridgeHelpReading {
  readonly timeline: BridgeHelpTimeline;
  /**
   * Who can take the funds back out of the escrow, as the host found out itself. "user-recoverable" means that
   * Bark has no key and no role in it, and that the user controls the account that can cancel a DLN order.
   * BRIDGE1 leaves open whether escrow counts that needs validator signatures. So report such escrow as
   * "unknown" until the owner decides.
   */
  readonly escrow: "user-recoverable" | "bark" | "unknown";
}

/** A fixed code for the host. `other-transfer` also covers a missing timeline and other networks. */
export type BridgeHelpProblem =
  | "bark-holds-escrow" | "invalid-clock" | "unsupported-bridge" | "unsupported-network" | "invalid-transfer"
  | "other-transfer";

export interface BridgeRecoveryHelp {
  /** Null when the evidence was judged. With a problem, every answer is unknown. */
  readonly problem: BridgeHelpProblem | null;
  /** The word of the timeline. Missing, old or undated evidence gives "unknown" instead. */
  readonly status: keyof typeof STATUSES | "unknown";
  readonly recovery: BridgeHelpRecovery;
  /** `unknown` never means passed. `none` is only for deBridge DLN. */
  readonly refundDeadline: "open" | "passed" | "none" | "unknown";
  /** Unix second of the deadline, once a reading of the order confirmed it. */
  readonly deadlineAt: number | null;
  /** Unix second of the oldest reading. Null unless all four readings have a usable time. */
  readonly observedAt: number | null;
  /** From this Unix second on, a loaded page must build the help again. Null when time cannot make it wrong. */
  readonly staleAt: number | null;
  /** The wording has no editorial or legal review yet. As in `HelpContentStore`, a draft is not for readers. */
  readonly article: Pick<HelpContentInput, "kind" | "locale" | "title" | "body"> & { readonly status: "draft" };
}
type Deadline = Pick<BridgeRecoveryHelp, "refundDeadline" | "deadlineAt">;

/** How old an open transfer's reading may be, and how far ahead of `now`. */
const MAX_AGE_SECONDS = 60, MAX_AHEAD_SECONDS = 2;
/** The last second of the year 9999. A present-day time in milliseconds lies above it. */
const MAX_UNIX_SECOND = 253_402_300_799;
/** A date, a time and a zone. Without a zone, the zone of this machine would decide. */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

const DO_NOT_RESEND = "Don't send this transfer again.";
const WHEN_UNKNOWN = [DO_NOT_RESEND, "Check this transfer again before you do anything else."];

/** The title and the first lines. The unknown one uses fixed safety wording (6 Dec 2026 #7). */
const ANSWERS: Readonly<Record<BridgeHelpRecovery, readonly [title: string, answer: string]>> = {
  recoverable: ["You can still recover this bridge escrow",
    "**Yes, for now.** The escrow is still recoverable by you. A delivery would end that."],
  expired: ["The refund deadline of this bridge transfer has passed",
    "**Not confirmed.** Do not count on the funds yet. This is no proof that they are lost."],
  refunding: ["A refund was seen, but it is not confirmed",
    "**Not yet.** Do not count on the refund before it is confirmed."],
  refunded: ["This bridge transfer was refunded",
    "**Nothing is left to recover.** The refund can be less than you sent."],
  delivered: ["This bridge transfer was delivered", "**Nothing is left to recover.** The funds went to the recipient."],
  unknown: ["It is unknown whether you can recover this bridge escrow",
    "**Outcome unknown. Don't retry.** This is no all-clear and no proof of a loss."],
};

/** A nested own data field. No getter runs, nothing is inherited, and a proxy that throws reads as missing. */
function own(value: unknown, ...path: readonly string[]): unknown {
  try {
    return path.reduce<unknown>((part, key) => {
      const field = typeof part === "object" && part !== null ? Object.getOwnPropertyDescriptor(part, key) : undefined;
      return field !== undefined && Object.hasOwn(field, "value") ? field.value : undefined;
    }, value);
  } catch { return undefined; }
}

function isListed<Id extends string>(table: Readonly<Record<Id, unknown>>, id: unknown): id is Id {
  return typeof id === "string" && Object.hasOwn(table, id);
}

function isUnixSecond(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= MAX_UNIX_SECOND;
}

/** "2027-01-15 08:00:00 UTC" */
function utc(second: number): string {
  return new Date(second * 1_000).toISOString().slice(0, 19).replace("T", " ") + " UTC";
}

/** The time of the oldest reading, and the unchecked status of the time limit. A future time is not usable. */
function readSteps(steps: unknown, now: number): { readonly observedAt: number | null; readonly limit: unknown } {
  let oldest = Infinity, limit: unknown;
  ["source", "destination", "expiry", "refund"].forEach((name, position) => {
    const entry = own(steps, String(position)), time = own(entry, "evidence", "observedAt");
    const isExpected = own(entry, "step") === name;
    if (isExpected && name === "expiry") limit = own(entry, "status");
    const second = isExpected && typeof time === "string" && TIMESTAMP.test(time) ? Math.floor(Date.parse(time) / 1_000) : 0;
    // Math.min keeps the NaN of an unusable time.
    oldest = Math.min(oldest, isUnixSecond(second) && second <= now + MAX_AHEAD_SECONDS ? second : Number.NaN);
  });
  return { observedAt: Number.isNaN(oldest) ? null : oldest, limit };
}

/** The chain and the clock have to agree. Each one alone can lag behind the other. */
function readDeadline(provider: BridgeHelpProvider, stated: unknown, limit: unknown, now: number, isFresh: boolean): Deadline {
  if (provider === "debridge-dln") {
    return { refundDeadline: isFresh && stated === null && limit === "no-deadline" ? "none" : "unknown", deadlineAt: null };
  }
  // Only these three words mean that the order itself names the same deadline.
  const isConfirmed = limit === "open" || limit === "reached-unconfirmed" || limit === "passed";
  const deadlineAt = isConfirmed && typeof stated === "bigint" ? Number(stated) : null;
  if (!isUnixSecond(deadlineAt)) return { refundDeadline: "unknown", deadlineAt: null };
  // The order can still be filled in the second of the deadline itself.
  if (isFresh && limit === "open" && now <= deadlineAt) return { refundDeadline: "open", deadlineAt };
  return { refundDeadline: isFresh && limit === "passed" && now > deadlineAt ? "passed" : "unknown", deadlineAt };
}

/** What the readings show. */
function factOf(status: BridgeRecoveryHelp["status"], final: boolean, from: string, to: string): string {
  const level = final ? "final." : "confirmed, but not final yet.";
  switch (status) {
    case "awaiting-source": return `No confirmed payment was seen on ${from} yet. It may still arrive.`;
    case "in-transit": return `The payment is confirmed on ${from}. No delivery was seen on ${to} yet.`;
    case "delivering": return `A delivery was seen on ${to}. It is not confirmed yet.`;
    case "completed": return `The delivery on ${to} is ${level}`;
    case "expired": return `No delivery was seen on ${to}. No refund was seen on ${from}.`;
    case "refunding": return `A refund was seen on ${from}. It can still disappear.`;
    case "refunded": return `The refund on ${from} is ${level}`;
    case "unknown": return "The evidence is missing, too old or contradictory. It does not show where the funds are.";
  }
}

function deadlineText(provider: BridgeHelpProvider, { refundDeadline, deadlineAt }: Deadline): string {
  if (provider === "debridge-dln") {
    return (refundDeadline === "none" ? "This order has no refund deadline. It stays open until it is delivered or cancelled."
      : "The terms of this order are not confirmed.")
      + " deBridge DLN refunds only a cancelled order. Waiting does not start a refund.";
  }
  const rule = " Mayan Swift refunds an undelivered order only after its deadline.";
  if (deadlineAt === null) return "The refund deadline of this order is not known." + rule;
  const time = utc(deadlineAt);
  if (refundDeadline === "open") {
    return `The refund deadline is ${time}. The order can still be delivered until then.${rule}`
      + " So a refund starts after it. It is not the last day to ask for one.";
  }
  return refundDeadline === "passed" ? `The refund deadline was ${time}. Nobody can fill the order any more.`
      + " A delivery from before it can still show up. Mayan Swift can now refund an order that was paid but not delivered."
    : `The refund deadline is ${time}. It is not confirmed whether it has passed.${rule}`;
}

function tasksFor(provider: BridgeHelpProvider, recovery: BridgeHelpRecovery, final: boolean, from: string, to: string) {
  switch (recovery) {
    case "recoverable": return provider === "debridge-dln"
      ? ["To get the funds back, cancel the order at deBridge yourself.", `You cancel on ${to}, and that costs a fee.`,
        "Do nothing if you still want the delivery.", DO_NOT_RESEND]
      : ["You do not have to request the refund.", "Wait for the deadline, and then check this transfer again.", DO_NOT_RESEND];
    case "expired": return ["You do not have to request the refund.", // No DLN order has a deadline that can pass.
      "Check this transfer again until a delivery or refund is confirmed.", DO_NOT_RESEND];
    case "refunding": return [`Wait until ${from} confirms the refund.`, DO_NOT_RESEND];
    case "refunded": case "delivered": return final ? ["You do not have to do anything."] : ["Wait until it is final.", DO_NOT_RESEND];
    case "unknown": return WHEN_UNKNOWN;
  }
}

/** The article has to pass the rules for all help content. */
function helpWith(
  answers: Omit<BridgeRecoveryHelp, "article">, tasks: readonly string[], ...paragraphs: readonly string[]
): BridgeRecoveryHelp {
  const [title, answer] = ANSWERS[answers.recovery];
  const body = [answer, ...paragraphs, "## What you must do", "- " + tasks.join("\n- "),
    "This page only reads. It cannot cancel, refund or send anything. Test networks only, not real funds."].join("\n\n");
  validateHelpTitle(title);
  validateHelpMarkdown(body);
  return Object.freeze({ ...answers, article: Object.freeze({ kind: "article", locale: "en", status: "draft", title, body }) });
}

const refused = (problem: BridgeHelpProblem): BridgeRecoveryHelp => helpWith({
  problem, status: "unknown", recovery: "unknown", refundDeadline: "unknown", deadlineAt: null, observedAt: null, staleAt: null,
}, WHEN_UNKNOWN, "This page has no evidence to show for this transfer.");

/**
 * The help for `transfer` at `now`, a Unix second from the trusted server clock. The inputs may be decoded data,
 * so each field is read once and checked. Malformed input gives a problem or an unknown answer, and does not throw.
 */
export function bridgeRecoveryHelp(transfer: BridgeHelpTransfer, reading: BridgeHelpReading, now: number): BridgeRecoveryHelp {
  const escrow = own(reading, "escrow");
  if (escrow === "bark") return refused("bark-holds-escrow");
  if (!isUnixSecond(now)) return refused("invalid-clock");
  const provider = own(transfer, "provider"), transferId = own(transfer, "transferId");
  const source = own(transfer, "sourceNetwork"), destination = own(transfer, "destinationNetwork");
  if (!isListed(PROVIDERS, provider)) return refused("unsupported-bridge");
  if (!isListed(NETWORKS, source) || !isListed(NETWORKS, destination)) return refused("unsupported-network");
  if (typeof transferId !== "string" || transferId === "" || source === destination) return refused("invalid-transfer");
  const timeline = own(reading, "timeline"), seen = own(timeline, "transfer");
  if (own(seen, "provider") !== provider || own(seen, "transferId") !== transferId
    || own(seen, "sent", "asset", "chain") !== source
    || own(seen, "minimumReceived", "asset", "chain") !== destination) return refused("other-transfer");

  const { observedAt, limit } = readSteps(own(timeline, "steps"), now), word = own(timeline, "status");
  const final = own(timeline, "final") === true && (word === "completed" || word === "refunded");
  const isFresh = observedAt !== null && now < observedAt + MAX_AGE_SECONDS;
  const status = observedAt !== null && (isFresh || final) && isListed(STATUSES, word) ? word : "unknown";
  const deadline = readDeadline(provider, own(seen, "deadline"), limit, now, isFresh);
  const { refundDeadline, deadlineAt } = deadline, isVerified = escrow === "user-recoverable";

  let recovery: BridgeHelpRecovery = status === "unknown" ? "unknown" : STATUSES[status];
  const isWindowOpen = refundDeadline === "open" || refundDeadline === "none";
  if (recovery === "recoverable" && !(isVerified && isWindowOpen)) recovery = "unknown";
  if (recovery === "expired" && refundDeadline !== "passed") recovery = "unknown";

  // An open deadline ends the answer too, one second after its last second.
  const staleAt = observedAt === null || final || status === "unknown" ? null
    : Math.min(observedAt + MAX_AGE_SECONDS, refundDeadline === "open" && deadlineAt !== null ? deadlineAt + 1 : Infinity);
  const from = NETWORKS[source], to = NETWORKS[destination], isSettled = recovery === "refunded" || recovery === "delivered";
  return helpWith(
    { problem: null, status, recovery, refundDeadline, deadlineAt, observedAt, staleAt },
    tasksFor(provider, recovery, final, from, to),
    factOf(status, final, from, to),
    `Bridge: ${PROVIDERS[provider]}, from ${from} to ${to}. Transfer status: \`${status}\`. `
      + `Oldest reading: ${observedAt === null ? "not known" : utc(observedAt)}.`,
    "## What the refund deadline means",
    isSettled ? "It no longer matters for this transfer."
      : recovery === "refunding" ? "It matters again only if the refund disappears." : deadlineText(provider, deadline),
    "## Who holds the escrow",
    (isVerified ? `The escrow is a contract of ${PROVIDERS[provider]}. Bark does not hold it and cannot spend it.`
      : "It is not verified who can take funds from this escrow. This page cannot.")
      + (isSettled ? "" : " A refund also needs signatures from validators outside Bark."),
  );
}
