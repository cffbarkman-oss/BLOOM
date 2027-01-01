/**
 * The next step for support on one bridge transfer: wait, offer the user's own recovery path, or say that
 * the state is unknown.
 *
 *   const timeline = bridgeTransferTimeline(transfer, observations); // @bark/lifecycle
 *   escrowRecoveryNextStep({ provider, transferId, recipient, escrow, timeline }, nowSeconds);
 *
 * | Status of the timeline                 | Mayan Swift                 | deBridge DLN                |
 * | -------------------------------------- | --------------------------- | --------------------------- |
 * | awaiting-source, delivering, refunding | wait                        | wait                        |
 * | in-transit                             | wait                        | offer: the user can cancel  |
 * | expired                                | offer: the bridge refunds   | unknown: it has no limit    |
 * | completed, refunded                    | wait until final, then none | wait until final, then none |
 * | unknown                                | unknown                     | unknown                     |
 *
 * An offer needs all of this proof:
 * - The host found the escrow to be recoverable by the user (BRIDGE1, 24 Dec 2026).
 * - The payment is final. No delivery and no refund was seen.
 * - Every reading is from the last minute. For Mayan Swift, every reading is also from after the time limit.
 *
 * A deBridge DLN order never expires, and it is never refunded by itself. So waiting cannot lead to an offer there.
 * The offer therefore comes as soon as the payment is final, and its text says that a delivery can still arrive.
 *
 * This is advice only. It recovers nothing, and it cannot cancel, sign, send, refund or hold anything. It keeps
 * nothing and reads no clock. Not checked here: whether a reading is true, and whether `recipient` and `escrow`
 * are right. Those are the host's findings.
 *
 * The text is for support staff. Do not show it to users before the legal answer on provider terms (BRIDGE2).
 */
import { isProxy } from "node:util/types";
import type {
  BridgeNetwork, BridgeProvider, BridgeReason, BridgeStatus, BridgeStep, BridgeStepStatus, BridgeTimeline,
} from "@bark/lifecycle";
import { OUTCOME_UNKNOWN } from "./b2-states.js";
import { BRIDGE_TEST_LABEL } from "./bridge-recovery-case.js";
import type { BridgeRecoveryRecord } from "./bridge-recovery-case.js";
import { timestamp } from "./validate.js";

export interface EscrowRecoveryRecord {
  /** The provider and its order id, from Bark's own record of the case. Never take them from the timeline. */
  readonly provider: BridgeProvider;
  readonly transferId: string;
  /** Who controls the account that is paid. */
  readonly recipient: BridgeRecoveryRecord["recipient"];
  /** Who can take the funds back out. Escrow that needs validator signatures is `unknown` until BRIDGE1 settles it. */
  readonly escrow: BridgeRecoveryRecord["escrow"];
  /** The timeline of this transfer, unchanged. */
  readonly timeline: BridgeTimeline;
}

/** `none` means that the transfer ended, so there is nothing to wait for and nothing to recover. */
export type EscrowRecoveryStep = "wait" | "offer-recovery" | "none" | "unknown";

/**
 * Each reason has one step and one fixed fact, so a step and its text cannot disagree. Keep every run of plain
 * words under twelve: the case journal refuses longer ones, because they look like a recovery phrase.
 */
const REASONS = {
  "payment-not-confirmed": ["wait", "No confirmed payment to the bridge was seen yet."],
  "payment-not-final": ["wait", "The payment to the bridge is confirmed but not final yet."],
  "time-limit-open": ["wait", "The order can still be delivered. Its time limit is not confirmed as passed."],
  "delivery-not-final": ["wait", "A delivery was seen, but the transfer is not final yet."],
  "refund-not-final": ["wait", "A refund was seen, but the transfer is not final yet."],

  "refund-after-time-limit": ["offer-recovery", "The time limit has passed. No delivery and no refund was seen. " +
    "Mayan Swift refunds an undelivered order after its time limit. The user does not have to request it. " +
    "A refund is not certain, and it can be less than was sent. A late delivery can still show up."],
  "user-can-cancel": ["offer-recovery", "The payment is final. No delivery and no refund was seen. " +
    "deBridge DLN does not refund by itself. The user has to cancel the order there first, with their own wallet. " +
    "A refund is not certain, and it can be less than was sent. Without a cancellation, a delivery can still arrive."],

  "delivered": ["none", "The delivery to the user is final."],
  "refunded": ["none", "The refund to the account that paid is final. It can be less than was sent."],

  "invalid-clock": ["unknown", "The time of this check is not valid."],
  "bark-controlled": ["unknown", "The record names Bark as the recipient or the escrow holder. Bark may be neither."],
  "recipient-not-user": ["unknown", "It is not proven that the user controls the receiving account."],
  "unsupported-bridge": ["unknown", "Bark has no reviewed recovery path for this bridge."],
  "other-transfer": ["unknown", "The evidence is not about the transfer of this case."],
  "not-test-network": ["unknown", "The transfer is not between two different test networks."],
  /** Missing, partial, malformed or contradictory. */
  "evidence-unclear": ["unknown", "The evidence does not show where the funds are."],
  /** Older than a minute, ahead of the clock, or from before the time limit. */
  "evidence-not-current": ["unknown", "The evidence is not current. Read both chains again."],
  "escrow-not-proven": ["unknown", "It is not proven that the user can recover the funds."],
} as const satisfies Readonly<Record<string, readonly [EscrowRecoveryStep, string]>>;
export type EscrowRecoveryReason = keyof typeof REASONS;

const NEXT_STEPS: Readonly<Record<EscrowRecoveryStep, readonly [before: string, after: string]>> = {
  "wait": ["Next step: wait. Don't offer recovery now.", " Don't send it again."],
  "offer-recovery": ["Next step: offer the user's own recovery path.", " Don't send it again. Bark does not hold the escrow."],
  "none": ["Next step: none. Nothing is left to recover.", ""],
  "unknown": [`Next step: say that the state is unknown. ${OUTCOME_UNKNOWN}`, ""],
};

export interface EscrowRecoveryNextStep {
  readonly label: typeof BRIDGE_TEST_LABEL;
  readonly step: EscrowRecoveryStep;
  readonly reason: EscrowRecoveryReason;
  /** The status of the timeline, word for word. Null when the evidence cannot show it for this transfer now. */
  readonly transferStatus: BridgeStatus | null;
  /** From this Unix second on, read the chains and ask again. Null when the answer does not age. */
  readonly staleAt: number | null;
  /** Fixed wording that fits a case note. It repeats no id, account or amount. */
  readonly text: string;
}

// The tables below list every word of their @bark/lifecycle type. A new word there stops this build.

const PROVIDERS: Readonly<Record<BridgeProvider, true>> = { "mayan-swift": true, "debridge-dln": true };
const TEST_NETWORKS: Readonly<Record<BridgeNetwork, true>> = {
  "solana:devnet": true, "solana:testnet": true, "solana:localnet": true, "eip155:11155111": true,
  "eip155:97": true, "eip155:421614": true, "eip155:84532": true, "eip155:998": true,
};

const STEP_NAMES = ["source", "destination", "expiry", "refund"] as const satisfies readonly BridgeStep[];
type Shown = readonly BridgeStepStatus[];
const NOT_SEEN: Shown = ["not-seen"], UNCONFIRMED: Shown = ["unconfirmed"], FINAL: Shown = ["finalized"];
const CONFIRMED: Shown = ["confirmed", "finalized"], SEEN: Shown = ["unconfirmed", "confirmed", "finalized"];
const PASSED: Shown = ["passed"], NOT_PASSED: Shown = ["open", "reached-unconfirmed", "no-deadline"];
const ANY_LIMIT: Shown = [...NOT_PASSED, ...PASSED];
/** A refund contradicts an order that can still be filled. */
const NOT_OPEN: Shown = ANY_LIMIT.filter(word => word !== "open");

/**
 * For each reason of a timeline: its status, what its four steps have to show, and the answer. A status
 * without proof from its own steps is not used. An open order has no answer here, because that depends on the bridge.
 */
const TIMELINES: Readonly<Record<Exclude<BridgeReason, `evidence-${string}`>, readonly [
  status: BridgeStatus, steps: readonly [source: Shown, destination: Shown, expiry: Shown, refund: Shown],
  answer: EscrowRecoveryReason | "open-order",
]>> = {
  "source-not-seen": ["awaiting-source", [NOT_SEEN, NOT_SEEN, ANY_LIMIT, NOT_SEEN], "payment-not-confirmed"],
  "source-unconfirmed": ["awaiting-source", [UNCONFIRMED, NOT_SEEN, ANY_LIMIT, NOT_SEEN], "payment-not-confirmed"],
  "in-transit": ["in-transit", [CONFIRMED, NOT_SEEN, NOT_PASSED, NOT_SEEN], "open-order"],
  "time-limit-passed": ["expired", [CONFIRMED, NOT_SEEN, PASSED, NOT_SEEN], "open-order"],
  "delivery-unconfirmed": ["delivering", [SEEN, UNCONFIRMED, ANY_LIMIT, NOT_SEEN], "delivery-not-final"],
  "delivered": ["completed", [SEEN, CONFIRMED, ANY_LIMIT, NOT_SEEN], "delivery-not-final"],
  "delivered-final": ["completed", [FINAL, FINAL, ANY_LIMIT, NOT_SEEN], "delivered"],
  "refund-unconfirmed": ["refunding", [SEEN, NOT_SEEN, NOT_OPEN, UNCONFIRMED], "refund-not-final"],
  "refunded": ["refunded", [SEEN, NOT_SEEN, NOT_OPEN, CONFIRMED], "refund-not-final"],
  "refunded-final": ["refunded", [FINAL, NOT_SEEN, NOT_OPEN, FINAL], "refunded"],
};

/** The same limits as the other bridge views. Two clocks never agree exactly, so a reading may be a little ahead. */
const MAX_AGE_SECONDS = 60, MAX_AHEAD_SECONDS = 2;
/** The last second of the year 9999. A present-day time in milliseconds lies above it. */
const MAX_UNIX_SECOND = 253_402_300_799;

/** A nested own data field. No getter or proxy trap runs, and nothing is inherited. */
function own(value: unknown, ...path: readonly string[]): unknown {
  return path.reduce<unknown>((part, key) => {
    if (part === null || typeof part !== "object" || isProxy(part)) return undefined;
    const property = Object.getOwnPropertyDescriptor(part, key);
    return property !== undefined && Object.hasOwn(property, "value") ? property.value : undefined;
  }, value);
}

function isListed<Word extends string>(table: Readonly<Record<Word, unknown>>, word: unknown): word is Word {
  return typeof word === "string" && Object.hasOwn(table, word);
}

/** The Unix second of a UTC time as every support record writes it, or NaN. */
function secondOf(time: unknown): number {
  try { return Math.floor(timestamp(time) / 1_000); } catch { return Number.NaN; }
}

function answer(
  reason: EscrowRecoveryReason, transferStatus: BridgeStatus | null = null, staleAt: number | null = null,
): EscrowRecoveryNextStep {
  const [step, fact] = REASONS[reason], [before, after] = NEXT_STEPS[step];
  const text = `${BRIDGE_TEST_LABEL} ${before} ${fact}${after} This next step cancels, signs and sends nothing.`;
  return Object.freeze({ label: BRIDGE_TEST_LABEL, step, reason, transferStatus, staleAt, text });
}

/** A paid order without a delivery or a refund. `checkedAt` is the oldest reading, or the clock if that is behind it. */
function openOrder(
  provider: BridgeProvider, deadline: unknown, payment: unknown, limit: unknown, escrow: unknown, checkedAt: number,
): EscrowRecoveryReason {
  const hasLimit = limit !== "no-deadline";
  // Every Mayan Swift order has a time limit, and deBridge DLN orders have none. Anything else is a bad record.
  if (hasLimit !== (provider === "mayan-swift") || (hasLimit ? typeof deadline !== "bigint" : deadline !== null)) {
    return "evidence-unclear";
  }
  if (hasLimit && limit !== "passed") return "time-limit-open";
  // The order can be filled up to and including the second of the deadline. A check from before its end can have
  // missed the delivery.
  if (typeof deadline === "bigint" && checkedAt <= deadline) return "evidence-not-current";
  if (payment !== "finalized") return "payment-not-final";
  if (escrow !== "user-recoverable") return "escrow-not-proven";
  return hasLimit ? "refund-after-time-limit" : "user-can-cancel";
}

/**
 * The next step for support at `nowSeconds`, a Unix second from the trusted server clock. The record may be
 * decoded data. Malformed input gives `unknown` and never throws. The result is frozen plain JSON data.
 */
export function escrowRecoveryNextStep(record: EscrowRecoveryRecord, nowSeconds: number): EscrowRecoveryNextStep {
  const recipient = own(record, "recipient"), escrow = own(record, "escrow");
  // Custody is judged first, so no other problem can hide it.
  if (recipient === "bark" || escrow === "bark") return answer("bark-controlled");
  if (recipient !== "user") return answer("recipient-not-user");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds < 1 || nowSeconds > MAX_UNIX_SECOND) return answer("invalid-clock");

  const provider = own(record, "provider"), transferId = own(record, "transferId"), timeline = own(record, "timeline");
  if (!isListed(PROVIDERS, provider)) return answer("unsupported-bridge");
  const transfer = own(timeline, "transfer");
  if (typeof transferId !== "string" || transferId === "" || own(transfer, "transferId") !== transferId
    || own(transfer, "provider") !== provider) return answer("other-transfer");
  const from = own(transfer, "sent", "asset", "chain"), to = own(transfer, "minimumReceived", "asset", "chain");
  if (!isListed(TEST_NETWORKS, from) || !isListed(TEST_NETWORKS, to) || from === to) return answer("not-test-network");

  const status = own(timeline, "status"), cause = own(timeline, "reason"), steps = own(timeline, "steps");
  if (status === "unknown") return answer("evidence-unclear", status);
  if (!isListed(TIMELINES, cause) || own(steps, "length") !== STEP_NAMES.length) return answer("evidence-unclear");
  const [expected, shown, settled] = TIMELINES[cause];
  const seen = STEP_NAMES.map((name, position) => {
    const entry = own(steps, String(position)), stepStatus = own(entry, "status");
    const isProven = own(entry, "step") === name && shown[position].some(word => word === stepStatus);
    return { stepStatus, readAt: isProven ? secondOf(own(entry, "evidence", "observedAt")) : Number.NaN };
  });
  const times = seen.map(({ readAt }) => readAt), oldest = Math.min(...times);
  // One NaN makes the oldest time NaN too.
  if (status !== expected || Number.isNaN(oldest)) return answer("evidence-unclear");

  const isFinal = settled === "delivered" || settled === "refunded";
  if (Math.max(...times) > nowSeconds + MAX_AHEAD_SECONDS || (!isFinal && nowSeconds >= oldest + MAX_AGE_SECONDS)) {
    return answer("evidence-not-current");
  }
  const reason = settled !== "open-order" ? settled : openOrder(provider, own(transfer, "deadline"),
    seen[0].stepStatus, seen[2].stepStatus, escrow, Math.min(oldest, nowSeconds));
  // Evidence that was not good enough shows no status.
  if (reason === "evidence-unclear" || reason === "evidence-not-current") return answer(reason);
  return answer(reason, expected, isFinal ? null : oldest + MAX_AGE_SECONDS);
}
