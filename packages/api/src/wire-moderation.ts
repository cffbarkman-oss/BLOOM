import { array, bool, choices, literal, nonnegative, nullable, obj, pagination, query, ref, str, type WireRoute } from "./wire-schema.js";

export type ModerationTargetKind = "profile" | "post" | "token" | "launch";
export type ModerationReasonCode = "spam" | "harassment" | "threatening-content" | "prohibited-link" | "impersonation-report" | "scam-report";
export type ModerationPolicyArea = "community" | "identity" | "link-safety" | "launch-conduct";
export type ModerationSeverity = "low" | "medium" | "high";
export type ModerationDecisionAction = "hide" | "label" | "restrict-posting" | "remove-from-listing" | "escalated";
export interface ModerationTargetDto { readonly kind: ModerationTargetKind; readonly id: string }
export interface ModerationReportInput {
  readonly target: ModerationTargetDto;
  readonly reasonCode: ModerationReasonCode;
  readonly policyArea: ModerationPolicyArea;
  readonly severity: ModerationSeverity;
  readonly evidenceRefs: readonly string[];
}
export interface ModerationDecisionInput {
  readonly action: ModerationDecisionAction;
  readonly reason: string;
}
export interface ModerationAppealInput { readonly reason: string }
export interface ModerationAppealReviewInput {
  readonly outcome: "upheld" | "overturned";
  readonly reason: string;
}
export interface ModerationReceiptDto { readonly synthetic: true; readonly id: string }
export interface ModerationSweepDto { readonly synthetic: true; readonly recorded: true }
export interface ModerationCaseDto {
  readonly synthetic: true;
  readonly report: {
    readonly id: string;
    readonly target: ModerationTargetDto;
    readonly reasonCode: ModerationReasonCode;
    readonly policyArea: ModerationPolicyArea;
    readonly severity: ModerationSeverity;
    readonly createdAt: number;
    readonly dueAt: number;
    readonly evidenceCount: number;
  };
  readonly status: "queued" | "escalated" | "decided" | "appeal-pending" | "appeal-upheld" | "appeal-overturned";
  readonly overdue: boolean;
  readonly decision: null | {
    readonly id: string;
    readonly reportId: string;
    readonly action: Exclude<ModerationDecisionAction, "escalated"> | "escalated: policy-pending (Q04)";
    readonly reason: string;
    readonly policyVersion: string;
    readonly reviewerId: string;
    readonly createdAt: number;
  };
  readonly appeal: null | {
    readonly id: string;
    readonly reportId: string;
    readonly reason: string;
    readonly createdAt: number;
    readonly review: null | {
      readonly id: string;
      readonly outcome: "upheld" | "overturned";
      readonly reason: string;
      readonly reviewerId: string;
      readonly createdAt: number;
    };
  };
}
export interface ModerationCasePage {
  readonly synthetic: true;
  readonly items: readonly ModerationCaseDto[];
  readonly nextCursor?: string;
}

const identifier = { ...str, minLength: 1, maxLength: 256, pattern: "^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$" };
const reason = { ...str, minLength: 1, maxLength: 2000 };
const policyArea = choices("community", "identity", "link-safety", "launch-conduct");
const severity = choices("low", "medium", "high");
const reasonCode = choices("spam", "harassment", "threatening-content", "prohibited-link", "impersonation-report", "scam-report");
const actions = ["hide", "label", "restrict-posting", "remove-from-listing"] as const;
const reportFields = { target: ref("ModerationTargetDto"), reasonCode, policyArea, severity };
const outcome = choices("upheld", "overturned");
const record = { id: identifier, createdAt: nonnegative };

export const moderationSchemas = {
  ModerationTargetDto: obj({ kind: choices("profile", "post", "token", "launch"), id: identifier }),
  ModerationReportInput: obj({ ...reportFields, evidenceRefs: array(identifier) }),
  ModerationDecisionInput: obj({ action: choices(...actions, "escalated"), reason }),
  ModerationAppealInput: obj({ reason }),
  ModerationAppealReviewInput: obj({ outcome, reason }),
  ModerationReceiptDto: obj({ synthetic: literal(true), id: identifier }),
  ModerationSweepDto: obj({ synthetic: literal(true), recorded: literal(true) }),
  ModerationReportDto: obj({ ...record, ...reportFields, dueAt: nonnegative, evidenceCount: nonnegative }),
  ModerationDecisionDto: obj({ ...record, reportId: identifier, action: choices(...actions, "escalated: policy-pending (Q04)"),
    reason, policyVersion: identifier, reviewerId: identifier }),
  ModerationAppealReviewDto: obj({ ...record, outcome, reason, reviewerId: identifier }),
  ModerationAppealDto: obj({ ...record, reportId: identifier, reason, review: nullable(ref("ModerationAppealReviewDto")) }),
  ModerationCaseDto: obj({ synthetic: literal(true), report: ref("ModerationReportDto"), status: choices("queued", "escalated", "decided",
    "appeal-pending", "appeal-upheld", "appeal-overturned"), overdue: bool, decision: nullable(ref("ModerationDecisionDto")),
    appeal: nullable(ref("ModerationAppealDto")) }),
  ModerationCasePage: obj({ synthetic: literal(true), items: array(ref("ModerationCaseDto")), nextCursor: str }, ["nextCursor"]),
};

export const moderationWire: Record<string, WireRoute> = {
  "/v1/moderation/reports": { body: ref("ModerationReportInput"), response: ref("ModerationReceiptDto") },
  "/v1/moderation/queue": { query: { ...pagination, policyArea: query(policyArea), severity: query(severity) }, response: ref("ModerationCasePage") },
  "/v1/moderation/cases": { query: pagination, response: ref("ModerationCasePage") },
  "/v1/moderation/reports/:reportId/decision": { body: ref("ModerationDecisionInput"), response: ref("ModerationCaseDto") },
  "/v1/moderation/reports/:reportId/appeal": { body: ref("ModerationAppealInput"), response: ref("ModerationReceiptDto") },
  "/v1/moderation/reports/:reportId/appeal-decision": { body: ref("ModerationAppealReviewInput"), response: ref("ModerationCaseDto") },
  "/v1/moderation/escalate-overdue": { response: ref("ModerationSweepDto") },
};
