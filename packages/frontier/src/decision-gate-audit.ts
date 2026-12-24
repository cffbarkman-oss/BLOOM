import { isDeepStrictEqual } from "node:util";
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
 * - `unavailable`: the register is invalid or changed while it was read, so the gate's state is unknown.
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
 * The whole result is frozen, so a consumer cannot turn a blocked audit into a ready one.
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
const BAD_GATE_IDS = "Required decision gate IDs must be an array of strings";
// The best outcome the fence can give; any other text keeps the gate blocking.
const REVIEW_ONLY = "independent review (G6) and implementation authorization required";

function codeUnitOrder(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Unique required IDs in code-unit order, in a new array. `Array.from` reads each entry once, so the
 * value checked is the value audited, and it visits holes, which `every` would skip.
 */
function sortedGateIds(required: readonly unknown[]): readonly string[] {
  const ids = Array.from(required, id => {
    if (typeof id !== "string") throw new TypeError(BAD_GATE_IDS);
    return id;
  });
  return ids.sort(codeUnitOrder).filter((id, at, sorted) => at === 0 || sorted[at - 1] !== id);
}

/**
 * Copy the register into plain rows, or return undefined when it is invalid. Accessors on a row can
 * pass the schema check and then copy other values, so the copy has to pass the check as well.
 * A second read must give the same rows: a register that changes under the audit proves nothing.
 */
function settledRegister(register: unknown): FrontierGate | undefined {
  try {
    const copy = parseDecisionRegister(parseDecisionRegister(register));
    return isDeepStrictEqual(parseDecisionRegister(register), copy) ? copy : undefined;
  } catch {
    return undefined;
  }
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
 * row or a missing or mismatched pin all block (fail closed). A duplicate, unknown or
 * incomplete register row makes the whole register invalid, so it cannot hide another row.
 * A repeated required ID is audited once. No required gates means
 * nothing was audited, so the summary is not ready. Pins count only as own string values.
 */
export function summarizeFrontierDecisionGates(
  register: unknown,
  requiredGateIds: readonly string[],
  pinnedDecisionIds: Readonly<Record<string, string>> = {},
): FrontierDecisionGateAudit {
  if (!Array.isArray(requiredGateIds)) throw new TypeError(BAD_GATE_IDS);
  const gateIds = sortedGateIds(requiredGateIds);
  if (typeof pinnedDecisionIds !== "object" || pinnedDecisionIds === null || Array.isArray(pinnedDecisionIds)) {
    throw new TypeError("Pinned decision IDs must be an object keyed by gate ID");
  }
  const settled = settledRegister(register);
  const gates = gateIds.map((gateId): FrontierDecisionGateRow => {
    const pin: unknown = Object.hasOwn(pinnedDecisionIds, gateId) ? pinnedDecisionIds[gateId] : undefined;
    const expected = typeof pin === "string" ? pin : undefined;
    // The fence judges the same rows as the status, so the two cannot contradict each other.
    const reason = fenceReason(settled, gateId, expected);
    const record = settled?.decisions.find(row => row.question === gateId);
    const recorded = record !== undefined && isAnswered(record) ? record : undefined;
    const status: FrontierDecisionGateStatus = settled === undefined ? "unavailable"
      : record === undefined ? "missing" : recorded === undefined ? "pending" : "answered";
    return Object.freeze({
      gateId,
      status,
      // Both the recorded row and the fence must agree before a gate stops blocking.
      blocking: !(status === "answered" && reason === REVIEW_ONLY),
      reason,
      expectedDecisionId: expected ?? null,
      recordedDecisionId: recorded?.decisionId ?? null,
      answeredOn: recorded?.answeredOn ?? null,
    });
  });
  const idsWhere = (keep: (gate: FrontierDecisionGateRow) => boolean) => Object.freeze(gates.filter(keep).map(gate => gate.gateId));
  const withStatus = (status: FrontierDecisionGateStatus) => idsWhere(gate => gate.status === status);
  const blocking = idsWhere(gate => gate.blocking);
  return Object.freeze({
    register: settled === undefined ? "invalid" : "valid",
    gates: Object.freeze(gates),
    answered: withStatus("answered"),
    pending: withStatus("pending"),
    missing: withStatus("missing"),
    unavailable: withStatus("unavailable"),
    blocking,
    readyForReview: gates.length > 0 && blocking.length === 0,
    fenceRelease: false,
  });
}
