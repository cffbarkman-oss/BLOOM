/** Draft message that says whether the user can still recover the funds in a bridge escrow.
 *
 *   const timeline = bridgeTransferTimeline(transfer, observations); // @bark/lifecycle
 *   escrowRecoveryNotice({ provider, transferId, nowMs }, { timeline, control, escrowReview });
 *
 * `bridgeRecoveryNotice` judges the evidence and writes the details. This notice puts the answer first. It
 * never claims more than that one does, and it adds three rules:
 *
 * - Recoverable needs proof. Open escrow counts as recoverable only with the host's finding that the user can
 *   recover it. Without that finding, the answer is "unknown". See BRIDGE1, 24 Dec 2026.
 * - The status of the timeline has to fit its reason. If they contradict each other, the answer is "unknown".
 * - There is always a text. Where `bridgeRecoveryNotice` refuses, the text says "unknown" and uses nothing
 *   of the reading. `problem` tells the host why.
 *
 * | Status of the timeline               | Recovery                                            |
 * | ------------------------------------ | --------------------------------------------------- |
 * | in-transit, expired                  | recoverable with the host's finding, else unknown   |
 * | refunding                            | refunding                                           |
 * | refunded                             | refunded                                            |
 * | completed                            | delivered                                           |
 * | awaiting-source, delivering, unknown | unknown                                             |
 *
 * Readings that are missing or too old give "unknown" for every status. Only a final result does not age.
 *
 * This is a draft only. Nothing here sends or stores a message, opens a connection or reads a clock. It
 * cannot cancel, claim, sign or move anything. The text has fixed wording, two network names and one time.
 * It repeats no id, account, amount or other input. So no secret or key can get into it.
 *
 * Take the request from the signed-in user's own record. Whether a reading is true is not checked here.
 * Users see the text only after the legal answer on provider terms (BRIDGE2, 24 Dec 2026). */
import { OUTCOME_UNKNOWN, type BridgeRecoveryRecord } from "@bark/support";
import {
  bridgeRecoveryNotice,
  type BridgeRecovery, type BridgeRecoveryNotice, type BridgeRecoveryNoticeProblem, type BridgeRecoveryNoticeRequest,
  type BridgeRecoveryReading, type BridgeRecoveryTimeline,
} from "./bridge-recovery-notice.js";

/** The transfer that the message is about, and the time of the host's clock. */
export type EscrowRecoveryRequest = Pick<BridgeRecoveryNoticeRequest, "provider" | "transferId" | "nowMs">;

export interface EscrowRecoveryReading extends BridgeRecoveryReading {
  /** The `BridgeTimeline` of @bark/lifecycle, unchanged. */
  readonly timeline: BridgeRecoveryTimeline & { readonly status: string };
  /** What the host's own review of the escrow found. `control` says who holds it. This says who can get the
   * funds back out. BRIDGE1 leaves open whether escrow counts that needs validator signatures. So report
   * such escrow as "unknown" until the owner decides. */
  readonly escrowReview: BridgeRecoveryRecord["escrow"];
}

export interface EscrowRecoveryNotice {
  /** The code to switch on. It is "recoverable" only with proof, and "unknown" in every doubt. */
  readonly recovery: BridgeRecovery;
  /** Why the evidence was not used. Null when it was judged. With a problem, the recovery is "unknown". */
  readonly problem: BridgeRecoveryNoticeProblem | null;
  /** The last millisecond at which the whole text holds. Build the notice again after that. Null for a final
   * result, which never ages. Null for "unknown" too, but its line about the time limit can go out of date at
   * any moment. So build an "unknown" notice again each time you show it. */
  readonly validUntilMs: number | null;
  /** English text with one statement per line. */
  readonly text: string;
}

/** The status for each reason of the timeline, as in @bark/lifecycle. */
const STATUS_BY_REASON: Readonly<Record<string, string>> = {
  "evidence-mismatched": "unknown",
  "evidence-conflicting": "unknown",
  "evidence-missing": "unknown",
  "source-not-seen": "awaiting-source",
  "source-unconfirmed": "awaiting-source",
  "in-transit": "in-transit",
  "time-limit-passed": "expired",
  "delivery-unconfirmed": "delivering",
  "delivered": "completed",
  "delivered-final": "completed",
  "refund-unconfirmed": "refunding",
  "refunded": "refunded",
  "refunded-final": "refunded",
};

/** How long a reading counts. This is the limit of `bridgeRecoveryNotice`, and a test keeps the two equal. */
const MAX_AGE_MS = 60_000;

/** The first lines. A room refuses twelve words in a row as a possible seed phrase. So each sentence is short. */
const ANSWERS: Readonly<Record<BridgeRecovery, string>> = {
  recoverable: "This bridge escrow is still recoverable by you. A delivery would end that.",
  refunding: "A refund of this bridge escrow is not confirmed yet.",
  refunded: "This bridge escrow was refunded.",
  delivered: "Nothing is left to recover from this bridge escrow.",
  unknown: "It is unknown whether you can recover this bridge escrow. There is no proof that you can get a refund.",
};

/** The details when no evidence could be used. They hold for every problem. */
const NO_DETAILS = ["Recovery state: unknown.", OUTCOME_UNKNOWN, "Unknown does not mean safe, and it does not mean lost."].join("\n");

/** A nested data field of the object itself. No getter runs, nothing is inherited, and no error gets out. */
function own(value: unknown, ...path: readonly string[]): unknown {
  try {
    return path.reduce<unknown>((part, name) => Object.getOwnPropertyDescriptor(part, name)?.value, value);
  } catch {
    return undefined; // Nothing to read from, or a proxy that throws. Its message could quote the input.
  }
}

/** Plain copies of the fields that are used. Each field is read once, so a live object cannot answer one check
 * with the truth and the next one with a lie. The values are still unchecked. */
function copyReading(reading: unknown) {
  const timeline = own(reading, "timeline"), transfer = own(timeline, "transfer"), steps = own(timeline, "steps");
  const control = own(reading, "control");
  return {
    control: { escrow: own(control, "escrow"), recipient: own(control, "recipient"), refund: own(control, "refund") },
    status: own(timeline, "status"),
    reason: own(timeline, "reason"),
    timeline: {
      transfer: {
        provider: own(transfer, "provider"), transferId: own(transfer, "transferId"), deadline: own(transfer, "deadline"),
        sent: { asset: { chain: own(transfer, "sent", "asset", "chain") } },
        minimumReceived: { asset: { chain: own(transfer, "minimumReceived", "asset", "chain") } },
      },
      refundShortfall: own(timeline, "refundShortfall"),
      steps: own(steps, "length") === 4 ? ["0", "1", "2", "3"].map(index => copyStep(own(steps, index))) : [],
    },
  };
}

function copyStep(step: unknown) {
  const evidence = own(step, "evidence");
  return {
    step: own(step, "step"), status: own(step, "status"),
    evidence: evidence === null ? null : { observedAt: own(evidence, "observedAt") },
  };
}

const refused = (problem: BridgeRecoveryNoticeProblem): EscrowRecoveryNotice =>
  ({ recovery: "unknown", problem, validUntilMs: null, text: ANSWERS.unknown + "\n" + NO_DETAILS });

/** The message for the user of one transfer. Malformed input gives "unknown" and does not throw. */
export function escrowRecoveryNotice(request: EscrowRecoveryRequest, reading: EscrowRecoveryReading): EscrowRecoveryNotice {
  const asked = {
    provider: own(request, "provider"), transferId: own(request, "transferId"), nowMs: own(request, "nowMs"), refundDeadline: true,
  };
  const review = own(reading, "escrowReview"), { control, status, reason, timeline } = copyReading(reading);
  if (review === "bark") return refused("bark-controlled");

  // The copies are typed as if they were sound. `bridgeRecoveryNotice` checks each field of them.
  const judge = (told: unknown): BridgeRecoveryNotice => bridgeRecoveryNotice(
    asked as BridgeRecoveryNoticeRequest, { control, timeline: { ...timeline, reason: told } } as BridgeRecoveryReading);

  const fits = typeof reason === "string" && Object.hasOwn(STATUS_BY_REASON, reason) && STATUS_BY_REASON[reason] === status;
  let judged = judge(fits ? reason : "evidence-conflicting");
  // Without the finding, the proof of an open escrow is incomplete. This is the timeline's own word for that.
  if (judged.state === "notice" && judged.recovery === "recoverable" && review !== "user-recoverable") {
    judged = judge("evidence-missing");
  }
  if (judged.state === "unavailable") return refused(judged.reason);

  const { recovery, text } = judged;
  const ages = recovery !== "unknown" && reason !== "delivered-final" && reason !== "refunded-final";
  // An answer that ages has four valid times. `bridgeRecoveryNotice` checked them.
  const oldest = Math.min(...timeline.steps.map(({ evidence }) => Date.parse(String(evidence?.observedAt))));
  // An open time limit is a checked Unix second. The order can still be filled in that second, but not after it.
  const limitEnd = judged.refundDeadline === "open" ? (Number(timeline.transfer.deadline) + 1) * 1_000 - 1 : Infinity;
  const validUntilMs = ages ? Math.min(oldest + MAX_AGE_MS, limitEnd) : null;
  return { recovery, problem: null, validUntilMs, text: ANSWERS[recovery] + "\n" + text };
}
