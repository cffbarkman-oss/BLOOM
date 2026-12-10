import { replayCase } from "./case.js";
import { assertNoSecrets } from "./secrets.js";
import { CASE_CATEGORIES } from "./types.js";
import type { CaseCategory, CaseEntry } from "./types.js";
import { timestamp } from "./validate.js";

/** A policy reference is data only. TODO(Q06): select tooling, staffing and escalation. */
export type PolicySelection =
  | { readonly state: "unknown" | "unavailable" }
  | { readonly state: "observed"; readonly referenceId: string };

export interface SupportPolicy {
  readonly designation: "PREFERRED" | "configured";
  /** Published elapsed-time first response targets in milliseconds, not guarantees.
   * TODO(Q06): agree real targets and working hours/calendar policy.
   */
  readonly responseTargetsMs: Readonly<Record<CaseCategory, number>>;
  readonly tooling: PolicySelection;
  readonly staffing: PolicySelection;
  readonly escalation: PolicySelection;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** PREFERRED placeholders only: no priority, staffing or guarantee implied. */
export const PREFERRED_SUPPORT_POLICY: SupportPolicy = Object.freeze({
  designation: "PREFERRED",
  responseTargetsMs: Object.freeze({
    trading: DAY_MS, launch: DAY_MS, claims: DAY_MS, moderation: DAY_MS, account: DAY_MS,
  }),
  tooling: Object.freeze({ state: "unknown" }),
  staffing: Object.freeze({ state: "unknown" }),
  escalation: Object.freeze({ state: "unknown" }),
});

export type SlaClock = () => string;
export type FirstResponse = { readonly state: "unknown" } |
  { readonly state: "observed"; readonly at: string };

export interface ResponseSla {
  readonly designation: SupportPolicy["designation"];
  readonly basis: "target-not-guarantee";
  readonly targetMs: number;
  readonly dueAt: string;
  readonly evaluatedAt: string;
  readonly firstResponse: FirstResponse;
  readonly state: "pending" | "met" | "breached";
}

function validatePolicy(policy: SupportPolicy): void {
  assertNoSecrets(policy);
  if (!policy || !["PREFERRED", "configured"].includes(policy.designation) ||
      !policy.responseTargetsMs || CASE_CATEGORIES.some(category => {
        const target = policy.responseTargetsMs[category];
        return !Number.isSafeInteger(target) || target <= 0;
      })) throw new Error("Invalid support response targets");
  for (const selection of [policy.tooling, policy.staffing, policy.escalation]) {
    if (!selection || !["unknown", "unavailable", "observed"].includes(selection.state) ||
        (selection.state === "observed" &&
          (typeof selection.referenceId !== "string" || !selection.referenceId.trim()))) {
      throw new Error("Invalid support policy selection");
    }
  }
}

/** Pure elapsed-time clock over the first explicit support-agent response.
 * Notes, system acknowledgements, status changes and reopening do not restart
 * or suspend the clock. A recorded late response remains a breach.
 */
export function responseSla(
  entries: readonly CaseEntry[], policy: SupportPolicy, clock: SlaClock,
): ResponseSla {
  validatePolicy(policy);
  const record = replayCase(entries);
  const evaluatedAt = clock();
  const now = timestamp(evaluatedAt);
  if (now < timestamp(record.updatedAt)) throw new Error("SLA clock precedes case history");
  const targetMs = policy.responseTargetsMs[record.category];
  const due = timestamp(record.openedAt) + targetMs;
  if (!Number.isSafeInteger(due) || !Number.isFinite(new Date(due).valueOf())) {
    throw new Error("Support response target exceeds clock range");
  }
  const dueAt = new Date(due).toISOString();
  // Every emitted deadline must be representable by the same UTC timestamp
  // contract as the opening and evaluation instants (four-digit years).
  try {
    timestamp(dueAt);
  } catch {
    throw new Error("Support response target exceeds clock range");
  }
  const first = entries.find(entry => entry.type === "response-recorded");
  return {
    designation: policy.designation,
    basis: "target-not-guarantee",
    targetMs,
    dueAt,
    evaluatedAt,
    firstResponse: first ? { state: "observed", at: first.at } : { state: "unknown" },
    state: first ? (timestamp(first.at) <= due ? "met" : "breached") :
      now > due ? "breached" : "pending",
  };
}
