/** Whether the time limit of a bridge order has passed, and what a refund then needs from the user.
 *
 * `bridgeRecoveryNotice` picks the function of its provider and adds the lines to the notice. Each bridge
 * has its own function and its own wording, so one bridge's rule cannot show up for the other.
 *
 * The rules, from the providers' public documentation on 30 Dec 2026:
 *   - Mayan Swift: every order carries a deadline. An order that nobody filled by then is refunded, and the
 *     documentation asks nothing of the user. So a record without a deadline is incomplete.
 *   - deBridge DLN: an order stays open until it is filled or cancelled. Only its authority can cancel. A
 *     partner can have deBridge cancel by itself, but then deBridge is the authority, and the notice
 *     is refused, because it needs an authority that the user controls.
 *
 * Pure: no clock, network or stored state. The text holds no time, so it cannot repeat the deadline. */

/**
 * - open: the order can still be filled, and no refund starts before that ends.
 * - passed: the order can no longer be filled.
 * - none: the order has no time limit. Only for deBridge DLN.
 * - unknown: the evidence does not settle it. It never means passed. */
export type BridgeRefundDeadline = "open" | "passed" | "none" | "unknown";

/** Unchecked parts of a `BridgeTimeline` of @bark/lifecycle, each read once by the notice. */
export interface RefundDeadlineReading {
  readonly reason: string;
  /** The last Unix second in which the order can be filled. */
  readonly deadline: unknown;
  /** The name and the status of the time limit step. */
  readonly step: unknown;
  readonly status: unknown;
  /** False when that step has no evidence, or evidence that is too old or of unknown age. */
  readonly recent: boolean;
  readonly nowMs: number;
}

export interface RefundDeadlineLines {
  readonly refundDeadline: BridgeRefundDeadline;
  readonly fact: string;
  /** What the user has to do. It assumes a payment that is confirmed and still open. */
  readonly need: string;
}

const MAYAN_SWIFT = {
  open: {
    refundDeadline: "open", fact: "The time limit has not passed yet.",
    need: "The order can still be delivered until then. You only have to wait.",
  },
  passed: {
    refundDeadline: "passed", fact: "The time limit has passed.",
    need: "A refund can start now. You do not have to request it.",
  },
  unknown: {
    refundDeadline: "unknown", fact: "It is unknown whether the time limit has passed.",
    need: "You do not have to request a refund.",
  },
} as const satisfies Readonly<Record<string, RefundDeadlineLines>>;

const CANCEL_FIRST = "For a refund, you must cancel the order first. Waiting does not start one.";
const DEBRIDGE_DLN = {
  none: { refundDeadline: "none", fact: "The order has no time limit.", need: CANCEL_FIRST },
  unknown: {
    refundDeadline: "unknown", fact: "It is unknown whether the order has a time limit.", need: CANCEL_FIRST,
  },
} as const satisfies Readonly<Record<string, RefundDeadlineLines>>;

/** Conflicting evidence can include the step about the time limit, so nothing of it is used. */
const isUsable = ({ reason, step, recent }: RefundDeadlineReading): boolean =>
  recent && step === "expiry" && reason !== "evidence-conflicting";

/** The chain and the clock have to agree. A reading from before the deadline says nothing about the time
 * since, and a clock alone proves nothing about the chain that enforces the deadline. */
export function mayanSwiftRefundDeadline(reading: RefundDeadlineReading): RefundDeadlineLines {
  const { reason, deadline, status, nowMs } = reading;
  if (!isUsable(reading) || typeof deadline !== "bigint" || deadline < 1n) return MAYAN_SWIFT.unknown;
  // The order can still be filled in the second of the deadline itself.
  const isOver = Math.floor(nowMs / 1_000) > deadline;
  // The reason of the timeline follows from the same step, so it has to fit too.
  if (status === "open" && !isOver && reason !== "time-limit-passed") return MAYAN_SWIFT.open;
  if (status === "passed" && isOver && reason !== "in-transit") return MAYAN_SWIFT.passed;
  return MAYAN_SWIFT.unknown;
}

/** A record that names a deadline does not fit this bridge, so it gives "unknown" and not that deadline. */
export function debridgeDlnRefundDeadline(reading: RefundDeadlineReading): RefundDeadlineLines {
  const { reason, deadline, status } = reading;
  const hasNone = deadline === null && status === "no-deadline" && reason !== "time-limit-passed";
  return isUsable(reading) && hasNone ? DEBRIDGE_DLN.none : DEBRIDGE_DLN.unknown;
}
