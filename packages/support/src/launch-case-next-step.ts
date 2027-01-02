/**
 * What the owner of a launch support case is waiting for, and what to do next.
 *
 * `SupportWorkspace.launchNextStep` is the way in for a host. The view is built from the case journal alone:
 *
 * - The stage is creation, graduation or claim. It comes from the source record behind the case
 *   (launch-openers.ts). Without such a record the stage is unknown. It is never guessed from text.
 * - The evidence is the newest observation of each reconciliation the case links, plus the stage's own
 *   receipt or transaction link. The openers name that link as unknown when the host could not supply it.
 *
 * Missing evidence is never safe:
 *
 * - Only observations that are complete and at most 24 hours old give a verdict. Everything else is labelled
 *   unknown, unavailable, partial or stale, and its verdict is null.
 * - A later failed read replaces an earlier observation, as it does in `replayCase`.
 * - `matched` says that the records agree. A launch that provably failed or was never sent is `matched` too
 *   (reconciliation-followup.ts), so the wording never calls a matched stage created, graduated or paid.
 *
 * Only the account that opened the case gets a view. An admin does not: `exportCase` serves admins. The view
 * holds the case ID, times and fixed wording. It copies no note, response, summary, attachment, reference or
 * actor ID. Nor does it show that a note or attachment exists. Nothing here writes, sends, signs or retries.
 */
import { OUTCOME_UNKNOWN } from "./b2-states.js";
import { replayCase } from "./case.js";
import { launchCaseStage } from "./launch-openers.js";
import type { LaunchCaseStage } from "./launch-openers.js";
import { timestamp } from "./validate.js";
import type { Case, CaseEntry, CaseStatus } from "./types.js";

/** An observation older than this is stale. A placeholder that equals the preferred 24-hour response target. */
export const LAUNCH_EVIDENCE_MAX_AGE_MS = 86_400_000;

export type LaunchCaseWait =
  | "creation-evidence" | "graduation-evidence" | "claim-evidence"
  /** The evidence is in. A person at support has to judge it. */
  | "support-review"
  /** Support set the case to `waiting-on-user`. */
  | "owner-reply"
  /** The case does not say which launch step it is about. */
  | "unknown"
  /** The case is resolved. */
  | "nothing";

export type LaunchEvidenceGap = "reconciliation" | "receipt" | "transaction";

export interface LaunchCaseEvidence {
  /**
   * - unknown: no linked reconciliation is observed now.
   * - unavailable: the newest read of every linked reconciliation failed.
   * - partial: something was observed, and something in `missing` was not.
   * - stale: all of it was observed, and at least one observation is too old.
   * - current: all of it was observed recently enough. Only then is there a verdict.
   */
  readonly state: "unknown" | "unavailable" | "partial" | "stale" | "current";
  /** The worst verdict of the linked reconciliations. Null unless `state` is `current`. */
  readonly verdict: "matched" | "mismatched" | "unresolved" | null;
  readonly missing: readonly LaunchEvidenceGap[];
  /** When the oldest observation in use was recorded in the case. Null when there is none. */
  readonly recordedAt: string | null;
  /** True when any observation in use is too old. The state can still be `partial`. */
  readonly outdated: boolean;
  readonly text: string;
}

export interface LaunchCaseView {
  readonly synthetic: true;
  readonly caseId: string;
  readonly stage: LaunchCaseStage | "unknown";
  readonly caseStatus: CaseStatus;
  readonly waitingFor: LaunchCaseWait;
  readonly evidence: LaunchCaseEvidence;
  /** Shown before anything else. Null only for a resolved case. */
  readonly warning: string | null;
  readonly nextStep: string;
  readonly evaluatedAt: string;
}

export type LaunchCaseNextStep =
  | { readonly status: "shown"; readonly view: LaunchCaseView }
  | { readonly status: "refused"; readonly reason:
      /** The account did not open this case. */
      | "not-owner"
      /** The case is about something else, such as a trade. */
      | "not-launch-case"
      /** The journal does not replay, is not labelled synthetic, or is newer than the given time. */
      | "invalid" };

interface StageWording {
  readonly name: string;
  readonly wait: LaunchCaseWait;
  /** The link the stage needs next to its reconciliation. Null when the stage is unknown. */
  readonly link: "receipt" | "transaction" | null;
  readonly nextStep: string;
}

const STAGES: Readonly<Record<LaunchCaseStage | "unknown", StageWording>> = {
  creation: { name: "creation", wait: "creation-evidence", link: "receipt",
    nextStep: "Wait for support to check whether the launch funding went through." },
  graduation: { name: "graduation", wait: "graduation-evidence", link: "transaction",
    nextStep: "Wait for support to check whether the graduation step finished." },
  claim: { name: "claim", wait: "claim-evidence", link: "receipt",
    nextStep: "Wait for support to check whether the claim was paid." },
  unknown: { name: "launch", wait: "unknown", link: null,
    nextStep: "Tell support whether this is about creation, graduation or a claim." },
};

const VERDICT_TEXT = {
  matched: (name: string) => `The ${name} records match. That alone does not show that it succeeded.`,
  mismatched: (name: string) => `The ${name} records do not match.`,
  unresolved: (name: string) => `The last ${name} check could not settle the outcome.`,
} as const;

/** The stage's own link. A claim's opener links only receipts that disagree with the request. So for a claim,
 * receipts of the opening entry do not count. The right one has to be linked later. */
function hasStageLink(stage: LaunchCaseStage | "unknown", link: StageWording["link"], record: Case,
  opening: Extract<CaseEntry, { type: "opened" }>): boolean {
  if (link === null) return true;
  const kind = link === "receipt" ? "receipt" : "evidence";
  return record.references.some(reference => reference.kind === kind &&
    !(stage === "claim" && opening.references.some(first => first.kind === kind && first.id === reference.id)));
}

function readEvidence(stage: LaunchCaseStage | "unknown", record: Case, entries: readonly CaseEntry[],
  opening: Extract<CaseEntry, { type: "opened" }>, now: number): LaunchCaseEvidence {
  const { name, link } = STAGES[stage];
  const linked = record.references.filter(reference => reference.kind === "reconciliation");
  const verdicts: ("matched" | "mismatched" | "unresolved")[] = [];
  let unavailable = 0;
  let recordedAt: string | null = null;
  for (const reference of linked) {
    let entry: Extract<CaseEntry, { type: "reconciliation-recorded" }> | undefined;
    for (const candidate of entries) {
      if (candidate.type === "reconciliation-recorded" && candidate.observation.reconciliationId === reference.id) entry = candidate;
    }
    if (entry === undefined) continue;
    if (entry.observation.state === "unavailable") unavailable++;
    if (entry.observation.state !== "observed") continue;
    verdicts.push(entry.observation.verdict);
    if (recordedAt === null || timestamp(entry.at) < timestamp(recordedAt)) recordedAt = entry.at;
  }
  const missing: LaunchEvidenceGap[] = [];
  if (linked.length === 0 || verdicts.length < linked.length) missing.push("reconciliation");
  if (link !== null && !hasStageLink(stage, link, record, opening)) missing.push(link);
  const outdated = recordedAt !== null && now - timestamp(recordedAt) > LAUNCH_EVIDENCE_MAX_AGE_MS;
  const facts = { missing: Object.freeze(missing), recordedAt, outdated };
  const unsettled = (state: Exclude<LaunchCaseEvidence["state"], "current">, text: string): LaunchCaseEvidence =>
    Object.freeze({ state, verdict: null, ...facts, text });

  // A linked receipt is only an unchecked ID. Without an observation it proves nothing.
  if (verdicts.length === 0) {
    return linked.length > 0 && unavailable === linked.length
      ? unsettled("unavailable", `The ${name} evidence is unavailable. The last check could not read it.`)
      : unsettled("unknown", `The ${name} evidence is unknown. No check shows a result.`);
  }
  if (missing.length > 0) {
    const words = { reconciliation: "a completed check", receipt: `the ${stage === "claim" ? "claim" : "funding"} receipt`,
      transaction: "the transaction record" };
    return unsettled("partial", `The ${name} evidence is partial. Still missing: ` +
      missing.map(gap => words[gap]).join(" and ") + "." + (outdated ? " Some of the rest is stale." : ""));
  }
  if (outdated) return unsettled("stale", `The ${name} evidence is stale. It is more than 24 hours old.`);
  const verdict = verdicts.includes("mismatched") ? "mismatched"
    : verdicts.includes("unresolved") ? "unresolved" : "matched";
  return Object.freeze({ state: "current", verdict, ...facts, text: VERDICT_TEXT[verdict](name) });
}

/** Builds the owner's view of one case, or says why there is none. The host vouches for `principalId` and
 * for the time. Malformed input is refused, never thrown and never read as "nothing to wait for". */
export function launchCaseNextStep(history: readonly CaseEntry[], principalId: string,
  evaluatedAt: string): LaunchCaseNextStep {
  const refused = (reason: Extract<LaunchCaseNextStep, { status: "refused" }>["reason"]): LaunchCaseNextStep =>
    Object.freeze({ status: "refused", reason });
  let entries: readonly CaseEntry[];
  let record: Case;
  let now: number;
  try {
    // One private copy, so what is checked is what is shown. A proxy cannot be cloned and is refused.
    entries = structuredClone(history);
    if (!Array.isArray(entries)) return refused("invalid");
    record = replayCase(entries);
    now = timestamp(evaluatedAt);
    if (now < timestamp(record.updatedAt)) return refused("invalid");
  } catch { return refused("invalid"); }
  const opening = entries[0];
  // Ownership comes first, so a stranger learns nothing else about the case.
  if (opening.type !== "opened" || opening.role !== "requester" || opening.actorId !== principalId) return refused("not-owner");
  if (!entries.every(entry => entry.synthetic === true)) return refused("invalid");
  const stage = launchCaseStage(record.category, record.subjectId);
  if (stage === undefined) return refused("not-launch-case");

  const evidence = readEvidence(stage, record, entries, opening, now);
  const settled = evidence.verdict === "matched" || evidence.verdict === "mismatched";
  let waitingFor = STAGES[stage].wait;
  let { nextStep } = STAGES[stage];
  if (record.status === "resolved") {
    waitingFor = "nothing";
    nextStep = "Support marked this case as resolved. Read the resolution before you act.";
  } else if (record.status === "waiting-on-user") {
    waitingFor = "owner-reply";
    nextStep = "Support is waiting for you. Answer support's last question.";
  } else if (settled && stage !== "unknown") {
    waitingFor = "support-review";
    nextStep = "Wait for support to review the result.";
  }
  const warning = record.status === "resolved" ? null
    : settled ? "Don't retry until support confirms the outcome." : OUTCOME_UNKNOWN;
  return Object.freeze({ status: "shown", view: Object.freeze({ synthetic: true, caseId: record.id, stage,
    caseStatus: record.status, waitingFor, evidence, warning, nextStep, evaluatedAt }) });
}
