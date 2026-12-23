import { isFrontierPending } from "./index.js";
import type { FrontierQuestion, OwnerQuestionN } from "./index.js";
import { evaluateOwnerDecision, parseDecisionRegister } from "./decision.js";
import { isAnswered } from "./gate.js";
import type { FrontierGate } from "./gate.js";

/**
 * How the register records one required gate:
 * - `answered`: an answer row is recorded (see `isAnswered`); it is never an approval.
 * - `pending`: the row is recorded as unanswered.
 * - `missing`: a valid register has no row for this ID (an unknown gate ID).
 * - `unavailable`: the register is invalid, so the gate's state is unknown.
 */
export type FrontierDecisionGateStatus = "answered" | "pending" | "missing" | "unavailable";

/** One required gate. `reason` is the fence's own denial text from `evaluateOwnerDecision`. */
export interface FrontierDecisionGateRow {
  readonly gateId: string;
  readonly status: FrontierDecisionGateStatus;
  /** False only for an answered row whose pinned decision ID matches. G6 review still applies. */
  readonly blocking: boolean;
  readonly reason: string;
  /** The caller's pinned decision ID, or null when none (or a non-string) was given. */
  readonly expectedDecisionId: string | null;
  /** The decision ID on a recorded answer, or null for any other status. */
  readonly recordedDecisionId: string | null;
  /** The calendar date on a recorded answer, or null for any other status. */
  readonly answeredOn: string | null;
}

/**
 * Deterministic audit of a decision register against required gate IDs.
 * Gate lists hold unique IDs in code-unit order. `readyForReview` means every required
 * decision is recorded with its pinned ID, so only independent G6 review and implementation
 * authorization remain. It is never a release: `fenceRelease` is always `false`.
 */
export interface FrontierDecisionGateAudit {
  readonly register: "valid" | "invalid";
  readonly gates: readonly FrontierDecisionGateRow[];
  readonly answered: readonly string[];
  readonly pending: readonly string[];
  readonly missing: readonly string[];
  readonly unavailable: readonly string[];
  readonly blocking: readonly string[];
  readonly readyForReview: boolean;
  readonly fenceRelease: false;
}

const SITE = "frontier-decision-gate-audit";
// The best outcome the fence can give; any other text keeps the gate blocking.
const REVIEW_ONLY = "independent review (G6) and implementation authorization required";

function codeUnitOrder(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Ask the real fence and keep its denial reason; it never returns normally. */
function fenceReason(register: unknown, gateId: string, expected: string | undefined): string {
  try {
    evaluateOwnerDecision(register, gateId as FrontierQuestion | OwnerQuestionN, SITE, expected);
  } catch (error) {
    if (!isFrontierPending(error)) throw error;
    const prefix = `Owner decision ${gateId} pending: `;
    return error.message.startsWith(prefix) ? error.message.slice(prefix.length) : error.message;
  }
}

/**
 * Summarize which required owner-decision gates still block. It reads no files,
 * environment or network. An invalid register, an unknown ID, an unanswered
 * row or a missing or mismatched pin all block (fail closed). No required gates means
 * nothing was audited, so the summary is not ready. Pins count only as own string values.
 */
export function summarizeFrontierDecisionGates(
  register: unknown,
  requiredGateIds: readonly string[],
  pinnedDecisionIds: Readonly<Record<string, string>> = {},
): FrontierDecisionGateAudit {
  if (!Array.isArray(requiredGateIds) || !requiredGateIds.every(id => typeof id === "string")) {
    throw new TypeError("Required decision gate IDs must be an array of strings");
  }
  if (typeof pinnedDecisionIds !== "object" || pinnedDecisionIds === null || Array.isArray(pinnedDecisionIds)) {
    throw new TypeError("Pinned decision IDs must be an object keyed by gate ID");
  }
  let parsed: FrontierGate | undefined;
  try {
    parsed = parseDecisionRegister(register);
  } catch {
    parsed = undefined;
  }
  const gateIds = [...requiredGateIds].sort(codeUnitOrder).filter((id, at, sorted) => at === 0 || sorted[at - 1] !== id);
  const gates = gateIds.map((gateId): FrontierDecisionGateRow => {
    const pin: unknown = Object.hasOwn(pinnedDecisionIds, gateId) ? pinnedDecisionIds[gateId] : undefined;
    const expected = typeof pin === "string" ? pin : undefined;
    const reason = fenceReason(register, gateId, expected);
    const record = parsed?.decisions.find(row => row.question === gateId);
    const recorded = record !== undefined && isAnswered(record) ? record : undefined;
    const status: FrontierDecisionGateStatus = parsed === undefined ? "unavailable"
      : record === undefined ? "missing" : recorded === undefined ? "pending" : "answered";
    return {
      gateId,
      status,
      // Both the parsed row and the fence must agree before a gate stops blocking.
      blocking: !(status === "answered" && reason === REVIEW_ONLY),
      reason,
      expectedDecisionId: expected ?? null,
      recordedDecisionId: recorded?.decisionId ?? null,
      answeredOn: recorded?.answeredOn ?? null,
    };
  });
  const withStatus = (status: FrontierDecisionGateStatus) => gates.filter(gate => gate.status === status).map(gate => gate.gateId);
  const blocking = gates.filter(gate => gate.blocking).map(gate => gate.gateId);
  return {
    register: parsed === undefined ? "invalid" : "valid",
    gates,
    answered: withStatus("answered"),
    pending: withStatus("pending"),
    missing: withStatus("missing"),
    unavailable: withStatus("unavailable"),
    blocking,
    readyForReview: gates.length > 0 && blocking.length === 0,
    fenceRelease: false,
  };
}
