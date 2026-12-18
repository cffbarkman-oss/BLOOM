/** Maps an F4 reconciliation outcome to a support verdict and proposes case entries.
 *
 * Proposal only (plan-03 support-05). Nothing here appends to a journal, resolves a
 * case, records a payment, compensation or correction, or grants any authority.
 * The host reviews the proposed entries and appends them through a case repository.
 * Its replay rules still apply.
 *
 * The outcome list mirrors `Outcome` in
 * `packages/frontier-reconcile/src/model.synthetic.ts`. Recon packages may not import
 * frontier packages (scripts/check-frontier-boundary.mjs), so a test pins the two
 * lists together by parsing that file.
 */
import type { ReconciliationVerdict } from "@bark/lifecycle";
import type { Timestamp } from "@bark/project";
import { assertNoSecrets } from "./secrets.js";
import { timestamp, validateEntry } from "./validate.js";
import type { ActiveCaseStatus, Case, CaseEntry, ReconciliationId } from "./types.js";

export const F4_OUTCOMES = Object.freeze([
  "unresolved", "confirmed", "finalized-unreconciled", "matched", "mismatch",
  "incident", "partial", "proven-no-dispatch", "finalized-no-success",
] as const);
export type F4Outcome = typeof F4_OUTCOMES[number];

/** Outcome to support verdict.
 *
 * - Only an outcome that F4 itself treats as closed may be `matched`
 *   (`guards.synthetic.ts` closes `matched`, `proven-no-dispatch` and
 *   `finalized-no-success`).
 * - `incident`, `partial` and `finalized-unreconciled` are never `matched`.
 * - `mismatch` and `incident` both mean the observed state disagrees with the
 *   intent or a guard fired, so both are `mismatched` and move the case to
 *   `in-progress` (support SPEC 1.3 step 5).
 * - `partial` follows a reviewed branch, so it is no mismatch, but the remainder of
 *   the request is still open: `unresolved`.
 *
 * Proposal: counting `proven-no-dispatch` and `finalized-no-success` as `matched`
 * is this module's recommended option. Open question: should support wait for a
 * human check of those two before treating the reconciliation as matched? Either
 * way a money case stays unresolvable until F10/F15 (case.ts gate).
 */
const VERDICTS: Readonly<Record<F4Outcome, ReconciliationVerdict>> = Object.freeze(Object.assign(
  Object.create(null) as Record<F4Outcome, ReconciliationVerdict>, {
    "unresolved": "unresolved",
    "confirmed": "unresolved",
    "finalized-unreconciled": "unresolved",
    "matched": "matched",
    "mismatch": "mismatched",
    "incident": "mismatched",
    "partial": "unresolved",
    "proven-no-dispatch": "matched",
    "finalized-no-success": "matched",
  } satisfies Record<F4Outcome, ReconciliationVerdict>));

/** Plain words for the journal note, so the nine-way detail is not lost. */
const EXPLANATIONS: Readonly<Record<F4Outcome, string>> = Object.freeze(Object.assign(
  Object.create(null) as Record<F4Outcome, string>, {
    "unresolved": "The evidence did not bind to the intent.",
    "confirmed": "Confirmed but not finalized, so it can still change.",
    "finalized-unreconciled": "Finalized, but the evidence is incomplete or outside the reviewed scope.",
    "matched": "Finalized, and every expected movement matched exactly.",
    "mismatch": "Finalized movements differ from the intent.",
    "incident": "A reconciliation guard raised an incident.",
    "partial": "Only the reviewed partial branch filled. The remainder stays open.",
    "proven-no-dispatch": "The journal proves the transaction was never dispatched.",
    "finalized-no-success": "The transaction failed, and only the expected failure fee moved.",
  } satisfies Record<F4Outcome, string>));

const STATUSES: readonly string[] = ["open", "in-progress", "waiting-on-user", "resolved"];

function invalid(): never { throw new Error("Invalid reconciliation follow-up"); }

function f4Outcome(value: unknown): F4Outcome {
  // A frozen tuple lookup: inherited names such as "toString" never match.
  if (typeof value !== "string" || !(F4_OUTCOMES as readonly string[]).includes(value)) invalid();
  return value as F4Outcome;
}

/** Support verdict for one F4 outcome. Unknown input throws; it never defaults. */
export function supportVerdictFor(outcome: F4Outcome): ReconciliationVerdict {
  return VERDICTS[f4Outcome(outcome)];
}

export interface FollowUpContext {
  /** The case as replayed now (`replayCase` / repository `get`). */
  readonly record: Case;
  /** Host-bound opaque ID of the reconciliation for this outcome (TODO Q08). */
  readonly reconciliationId: ReconciliationId;
  /** Actor that proposes the entries; entries carry the `system` role. */
  readonly actorId: string;
  /** Trusted host time, not earlier than the case's last entry. */
  readonly at: Timestamp;
  /** Unique per proposal within the case; entry IDs are `<idPrefix>:<step>`. */
  readonly idPrefix: string;
  /** True when the outcome came from synthetic F4 data. Every entry is then labelled. */
  readonly synthetic: boolean;
}

export interface ProposedFollowUp {
  readonly state: "proposed";
  readonly outcome: F4Outcome;
  readonly verdict: ReconciliationVerdict;
  /** Case entries in append order. None resolves a case or records money. */
  readonly entries: readonly CaseEntry[];
}

/** Proposes the case entries for one F4 outcome.
 *
 * Order: a status change (if any), then a reference link (if missing), then the
 * observation, then a note. The status change comes first so that a resolved case
 * is reopened before a link or observation that would invalidate its resolution.
 *
 * - `mismatched` moves the case to `in-progress` unless already there.
 * - A resolved case is reopened to `in-progress` when the verdict is not `matched`
 *   or the reconciliation is not linked yet, because replay refuses both on a
 *   resolved case.
 * - No entry is ever `resolved`, a payment, a compensation or a correction.
 */
export function followUpFor(outcome: F4Outcome, context: FollowUpContext): ProposedFollowUp {
  const checked = f4Outcome(outcome);
  const verdict = VERDICTS[checked];
  if (!context || typeof context !== "object") invalid();
  const { record, reconciliationId, actorId, at, idPrefix, synthetic } = context;
  if (!record || typeof record !== "object" || !STATUSES.includes(record.status) ||
      !Array.isArray(record.references)) invalid();
  if (typeof synthetic !== "boolean") invalid();
  if (typeof idPrefix !== "string" || idPrefix.trim().length === 0) invalid();
  if (timestamp(at) < timestamp(record.updatedAt)) invalid();

  const envelope = (step: string) => ({
    ...(synthetic ? { synthetic: true as const } : {}),
    id: `${idPrefix}:${step}`,
    caseId: record.id,
    actorId,
    role: "system" as const,
    at,
  });
  const linked = record.references.some(link =>
    link.kind === "reconciliation" && link.id === reconciliationId);
  const resolved = record.status === "resolved";
  const toInProgress = record.status !== "in-progress" &&
    (verdict === "mismatched" || (resolved && (verdict !== "matched" || !linked)));

  const entries: CaseEntry[] = [];
  if (toInProgress) {
    const status: ActiveCaseStatus = "in-progress";
    entries.push({ ...envelope("status"), type: "status-changed", status });
  }
  if (!linked) {
    entries.push({ ...envelope("link"), type: "reference-linked",
      reference: { kind: "reconciliation", id: reconciliationId } });
  }
  entries.push({ ...envelope("observation"), type: "reconciliation-recorded",
    observation: { reconciliationId, state: "observed", verdict } });
  entries.push({ ...envelope("note"), type: "note",
    text: `F4 outcome "${checked}" maps to support verdict "${verdict}". ${EXPLANATIONS[checked]} ` +
      "This is a proposal. Nothing is resolved or paid." });

  for (const entry of entries) {
    validateEntry(entry);
    // Defence in depth: the allowed entry kinds are fixed above.
    if (entry.type === "status-changed" && entry.status === "resolved") invalid();
  }
  assertNoSecrets(entries);
  return deepFreeze({ state: "proposed", outcome: checked, verdict, entries });
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}
