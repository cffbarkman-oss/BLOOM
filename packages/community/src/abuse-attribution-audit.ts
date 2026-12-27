import { validateAbuseAssessment, validateAbuseEvidence } from "./abuse.js";
import type { AbuseAssessment, AbuseEvidence, AbuseReason } from "./abuse.js";
import { announcementModerationTargetId } from "./announcement-scheduler.js";
import { attribute } from "./attribution.js";
import type { AttributionInput } from "./attribution.js";
import type { Attribution, CommunityIdentity, VerificationState } from "./types.js";

/** Conformance auditor for creator announcements that carry abuse signals.
 *
 * It correlates four existing rules and adds none of its own about content.
 * Structure: `validateAbuseAssessment` and `validateAbuseEvidence`.
 * Stable moderation target: `announcementModerationTargetId`.
 * Statement kind: `attribute` (creator or user, never verified identity).
 * The result says whether each case is ready for a human moderation review.
 * It is never a safety verdict: missing, rejected and unflagged cases are
 * distinct, and none of them means "safe". Pure and synchronous: no clock,
 * storage, network, environment or compliance-profile access. The host owns
 * access control. The output holds only ids and reasons from the caller. */

export const AUDIT_MISSING_REASONS = Object.freeze(["target-unrecorded", "no-assessment", "no-evidence"] as const);
export type AuditMissingReason = typeof AUDIT_MISSING_REASONS[number];

export const AUDIT_REJECTION_REASONS = Object.freeze([
  "malformed-case", "invalid-target-id", "duplicate-target", "target-mismatch",
  "invalid-assessment", "invalid-evidence", "duplicate-evidence", "contradictory-evidence",
  "evidence-assessment-mismatch", "invalid-attribution", "not-creator-statement",
] as const);
export type AuditRejectionReason = typeof AUDIT_REJECTION_REASONS[number];

/** Same bound as the announcement scheduler's announcement limit. */
export const MAX_AUDIT_CASES = 512;
export const MAX_AUDIT_EVIDENCE_PER_CASE = 64;

export interface AbuseAttributionCaseInput {
  readonly announcementId: string;
  /** Target id the host recorded; null means not recorded. */
  readonly recordedTargetId: string | null;
  /** Trusted host identity of the announcement author. */
  readonly author: CommunityIdentity;
  /** Untrusted source reference, passed to `attribute` unchanged. */
  readonly source: AttributionInput;
  /** Replayed assessment for this target; null = none on record. */
  readonly assessment: AbuseAssessment | null;
  readonly evidence: readonly AbuseEvidence[];
}
export interface AbuseAttributionAuditInput {
  readonly synthetic: true;
  readonly projectId: string;
  readonly cases: readonly AbuseAttributionCaseInput[];
}

export type AuditCaseStatus = "ready-for-review" | "missing-evidence" | "no-review-signal" | "rejected";
export type AuditConformance = "conformant" | "incomplete" | "rejected" | "empty";

export interface AuditAttribution {
  readonly origin: Attribution["origin"];
  readonly statement: Attribution["statement"];
  /** Copied from `attribute`, which never reports a verified identity today. */
  readonly verification: VerificationState["state"];
}
export interface AbuseAttributionCaseResult {
  /** Index of the case in the input list. */
  readonly position: number;
  readonly announcementId: string | null;
  readonly targetId: string | null;
  readonly status: AuditCaseStatus;
  /** Reasons of a structurally valid assessment, else empty. */
  readonly reasons: readonly AbuseReason[];
  /** Accepted evidence ids, sorted by code unit. */
  readonly evidenceIds: readonly string[];
  readonly pendingAppeals: number;
  readonly attribution: AuditAttribution | null;
  readonly missing: readonly AuditMissingReason[];
  readonly rejected: readonly AuditRejectionReason[];
}
export interface AbuseAttributionAuditCounts {
  readonly cases: number;
  readonly readyForReview: number;
  readonly missingEvidence: number;
  readonly noReviewSignal: number;
  readonly rejected: number;
  /** Assessments of well-formed cases only: valid + rejected + absent. */
  readonly validAssessments: number;
  readonly rejectedAssessments: number;
  readonly absentAssessments: number;
  /** Evidence of well-formed cases only: accepted + rejected. */
  readonly acceptedEvidence: number;
  readonly rejectedEvidence: number;
  /** Pending appeals on accepted evidence only. */
  readonly pendingAppeals: number;
}
export interface AbuseAttributionAudit {
  readonly synthetic: true;
  readonly projectId: string;
  /** Constant: this audit checks conformance, never whether anything is safe. */
  readonly safety: "not-assessed";
  readonly conformance: AuditConformance;
  readonly counts: AbuseAttributionAuditCounts;
  /** Number of cases carrying each reason. */
  readonly missingReasons: Readonly<Record<AuditMissingReason, number>>;
  readonly rejectionReasons: Readonly<Record<AuditRejectionReason, number>>;
  /** Sorted by target id (code unit order), cases without one last, then by position. */
  readonly cases: readonly AbuseAttributionCaseResult[];
}

const CASE_KEYS = Object.freeze(["announcementId", "recordedTargetId", "author", "source", "assessment", "evidence"]);

interface EvidenceRef {
  readonly slot: number;
  readonly evidence: AbuseEvidence;
  accepted: boolean;
}
interface CaseWork {
  readonly position: number;
  announcementId: string | null;
  targetId: string | null;
  assessment: AbuseAssessment | null;
  assessmentOutcome: "valid" | "rejected" | "absent" | "unread";
  attribution: AuditAttribution | null;
  readonly refs: EvidenceRef[];
  readonly missing: AuditMissingReason[];
  readonly rejected: AuditRejectionReason[];
  structuralRejects: number;
}

function invalid(): never { throw new Error("Invalid synthetic abuse attribution audit input"); }

/** Own enumerable data properties with exactly these keys on a plain object, else null. */
function plainFields(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      Reflect.ownKeys(value).length !== keys.length) return null;
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !("value" in descriptor)) return null;
  }
  return value as Record<string, unknown>;
}
function denseList(value: unknown, max: number): readonly unknown[] | null {
  if (!Array.isArray(value) || value.length > max || Reflect.ownKeys(value).length !== value.length + 1) return null;
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor?.enumerable || !("value" in descriptor)) return null;
  }
  return value;
}
function byCodeUnit(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }
function flag<T>(list: T[], reason: T): void { if (!list.includes(reason)) list.push(reason); }

function sameAssessment(a: AbuseAssessment, b: AbuseAssessment): boolean {
  return a.retryAfterSeconds === b.retryAfterSeconds && a.reasons.length === b.reasons.length &&
    a.reasons.every((reason, i) => reason === b.reasons[i]);
}
function sameEvidence(a: AbuseEvidence, b: AbuseEvidence): boolean {
  return a.id === b.id && a.at === b.at && a.appeal === b.appeal && sameAssessment(a.assessment, b.assessment);
}

function examineCase(raw: unknown, position: number, projectId: string): CaseWork {
  const work: CaseWork = {
    position, announcementId: null, targetId: null, assessment: null, assessmentOutcome: "unread",
    attribution: null, refs: [], missing: [], rejected: [], structuralRejects: 0,
  };
  let fields: Record<string, unknown> | null = null;
  let evidence: readonly unknown[] | null = null;
  try {
    fields = plainFields(raw, CASE_KEYS);
    evidence = fields && denseList(fields.evidence, MAX_AUDIT_EVIDENCE_PER_CASE);
  } catch { fields = null; }
  if (!fields || !evidence || typeof fields.announcementId !== "string" ||
      (fields.recordedTargetId !== null && typeof fields.recordedTargetId !== "string")) {
    work.rejected.push("malformed-case");
    return work;
  }
  work.announcementId = fields.announcementId;

  try {
    work.targetId = announcementModerationTargetId(projectId, fields.announcementId);
  } catch { flag(work.rejected, "invalid-target-id"); }
  if (work.targetId !== null) {
    if (fields.recordedTargetId === null) flag(work.missing, "target-unrecorded");
    else if (fields.recordedTargetId !== work.targetId) flag(work.rejected, "target-mismatch");
  }

  if (fields.assessment === null) {
    work.assessmentOutcome = "absent";
    flag(work.missing, "no-assessment");
  } else {
    try {
      validateAbuseAssessment(fields.assessment);
      work.assessment = fields.assessment;
      work.assessmentOutcome = "valid";
    } catch {
      work.assessmentOutcome = "rejected";
      flag(work.rejected, "invalid-assessment");
    }
  }

  for (const item of evidence) {
    try {
      validateAbuseEvidence(item);
    } catch {
      work.structuralRejects++;
      flag(work.rejected, "invalid-evidence");
      continue;
    }
    const ref: EvidenceRef = { slot: position, evidence: item, accepted: true };
    // Evidence must restate the assessment on record exactly. A different
    // reason list or retry time is a contradiction.
    if (work.assessment !== null && !sameAssessment(item.assessment, work.assessment)) {
      ref.accepted = false;
      flag(work.rejected, "evidence-assessment-mismatch");
    }
    work.refs.push(ref);
  }

  try {
    const result = attribute(fields.author as CommunityIdentity, projectId, fields.source as AttributionInput);
    work.attribution = { origin: result.origin, statement: result.statement, verification: result.verification.state };
    // Announcements are creator statements; anything else is misattributed.
    if (result.statement !== "creator-statement") flag(work.rejected, "not-creator-statement");
  } catch { flag(work.rejected, "invalid-attribution"); }
  return work;
}

/** Equal target ids in more than one case: every such case fails closed. */
function markDuplicateTargets(cases: readonly CaseWork[]): void {
  const order = cases.filter(work => work.targetId !== null)
    .sort((a, b) => byCodeUnit(a.targetId!, b.targetId!));
  for (let i = 1; i < order.length; i++) {
    if (order[i]!.targetId === order[i - 1]!.targetId) {
      flag(order[i]!.rejected, "duplicate-target");
      flag(order[i - 1]!.rejected, "duplicate-target");
    }
  }
}

/** Groups structurally valid evidence by id. An exact copy inside one case is
 * a duplicate; differing content, or one id on two cases, is a contradiction.
 * Every copy in such a group is refused, never one picked as the winner. */
function markRepeatedEvidence(cases: readonly CaseWork[]): void {
  const order = cases.flatMap(work => work.refs).sort((a, b) => byCodeUnit(a.evidence.id, b.evidence.id));
  let start = 0;
  while (start < order.length) {
    let end = start + 1;
    while (end < order.length && order[end]!.evidence.id === order[start]!.evidence.id) end++;
    if (end - start > 1) {
      const group = order.slice(start, end);
      const first = group[0]!;
      const contradictory = group.some(ref => ref.slot !== first.slot || !sameEvidence(ref.evidence, first.evidence));
      for (const ref of group) {
        ref.accepted = false;
        flag(cases[ref.slot]!.rejected, contradictory ? "contradictory-evidence" : "duplicate-evidence");
      }
    }
    start = end;
  }
}

function caseResult(work: CaseWork): AbuseAttributionCaseResult {
  const accepted = work.refs.filter(ref => ref.accepted);
  const reasons = work.assessment ? [...work.assessment.reasons] : [];
  if (work.assessment !== null && reasons.length > 0 && accepted.length === 0) flag(work.missing, "no-evidence");
  const missing = AUDIT_MISSING_REASONS.filter(reason => work.missing.includes(reason));
  const rejected = AUDIT_REJECTION_REASONS.filter(reason => work.rejected.includes(reason));
  const status: AuditCaseStatus = rejected.length ? "rejected" : missing.length ? "missing-evidence" :
    reasons.length ? "ready-for-review" : "no-review-signal";
  return {
    position: work.position, announcementId: work.announcementId, targetId: work.targetId, status, reasons,
    evidenceIds: accepted.map(ref => ref.evidence.id).sort(byCodeUnit),
    pendingAppeals: accepted.filter(ref => ref.evidence.appeal === "pending").length,
    attribution: work.attribution === null ? null : { ...work.attribution }, missing, rejected,
  };
}

/** Deterministic moderation-readiness summary over creator announcement cases.
 * Throws only on a malformed envelope: not synthetic, no case list, or over
 * the case bound. Each problem inside a case becomes a rejection reason. */
export function auditAttributionAndAbuse(input: AbuseAttributionAuditInput): AbuseAttributionAudit {
  let envelope: Record<string, unknown> | null = null;
  let list: readonly unknown[] | null = null;
  try {
    envelope = plainFields(input, ["synthetic", "projectId", "cases"]);
    list = envelope && denseList(envelope.cases, MAX_AUDIT_CASES);
  } catch { invalid(); }
  if (!envelope || !list || envelope.synthetic !== true || typeof envelope.projectId !== "string") invalid();
  const projectId = envelope.projectId;

  const work = list.map((raw, position) => examineCase(raw, position, projectId));
  markDuplicateTargets(work);
  markRepeatedEvidence(work);
  const results = work.map(caseResult).sort((a, b) =>
    a.targetId === null || b.targetId === null
      ? (a.targetId === null ? 1 : 0) - (b.targetId === null ? 1 : 0) || a.position - b.position
      : byCodeUnit(a.targetId, b.targetId) || a.position - b.position);

  const formed = work.filter(item => item.assessmentOutcome !== "unread");
  const count = (status: AuditCaseStatus) => results.filter(result => result.status === status).length;
  const counts: AbuseAttributionAuditCounts = {
    cases: results.length,
    readyForReview: count("ready-for-review"),
    missingEvidence: count("missing-evidence"),
    noReviewSignal: count("no-review-signal"),
    rejected: count("rejected"),
    validAssessments: formed.filter(item => item.assessmentOutcome === "valid").length,
    rejectedAssessments: formed.filter(item => item.assessmentOutcome === "rejected").length,
    absentAssessments: formed.filter(item => item.assessmentOutcome === "absent").length,
    acceptedEvidence: results.reduce((sum, result) => sum + result.evidenceIds.length, 0),
    rejectedEvidence: formed.reduce((sum, item) =>
      sum + item.structuralRejects + item.refs.filter(ref => !ref.accepted).length, 0),
    pendingAppeals: results.reduce((sum, result) => sum + result.pendingAppeals, 0),
  };
  const missingReasons = Object.fromEntries(AUDIT_MISSING_REASONS.map(reason =>
    [reason, results.filter(result => result.missing.includes(reason)).length])) as Record<AuditMissingReason, number>;
  const rejectionReasons = Object.fromEntries(AUDIT_REJECTION_REASONS.map(reason =>
    [reason, results.filter(result => result.rejected.includes(reason)).length])) as Record<AuditRejectionReason, number>;
  const conformance: AuditConformance = results.length === 0 ? "empty" : counts.rejected ? "rejected" :
    counts.missingEvidence ? "incomplete" : "conformant";
  return { synthetic: true, projectId, safety: "not-assessed", conformance, counts, missingReasons, rejectionReasons, cases: results };
}
