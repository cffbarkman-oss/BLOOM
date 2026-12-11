import { array, choices, int, literal, nullable, obj, ref, str, union, type WireRoute } from "./wire-schema.js";

/** Nonfinancial synthetic support metadata; no imported payment snapshot on the wire. */
export type SupportRoutingCategory = "wallet" | "fees" | "claims" | "account" | "abuse";
export type SupportAssignment = { readonly state: "assigned"; readonly queueId: string } | { readonly state: "unavailable" };
export type SupportAssignmentInput =
  { readonly kind: "route"; readonly category: SupportRoutingCategory; readonly language: string; readonly expectedVersion: number } |
  { readonly kind: "reassign"; readonly queueId: string; readonly expectedVersion: number };
export interface SupportRoutingEvent {
  readonly synthetic: true;
  readonly caseId: string;
  readonly version: number;
  readonly kind: "routed" | "reassigned";
  readonly actorId: string;
  readonly at: string;
  readonly category: SupportRoutingCategory;
  readonly language: string;
  readonly assignment: SupportAssignment;
  readonly previous: SupportAssignment | null;
}
export interface SupportRoutingSnapshot {
  readonly synthetic: true;
  readonly caseId: string;
  readonly category: SupportRoutingCategory;
  readonly language: string;
  readonly version: number;
  readonly assignment: SupportAssignment;
  readonly history: readonly SupportRoutingEvent[];
}
export interface SupportQueueSnapshot {
  readonly synthetic: true;
  readonly queues: readonly { readonly queueId: string; readonly cases: readonly SupportRoutingSnapshot[] }[];
  readonly unassigned: readonly SupportRoutingSnapshot[];
}
export type SupportAttachmentType = "text/plain" | "application/json" | "image/png" | "image/jpeg" | "application/pdf";
export interface SupportAttachmentInput {
  readonly mimeType: SupportAttachmentType;
  /** UTF-8 text or canonical base64, depending on the declared MIME type. Not retained. */
  readonly content: string;
  readonly expectedVersion: number;
}
export interface SupportAttachmentMetadata {
  readonly synthetic: true;
  readonly sha256: string;
  readonly mimeType: SupportAttachmentType;
  readonly sizeBytes: number;
}
export interface SupportAttachmentRecord extends SupportAttachmentMetadata { readonly version: number }
export interface SupportSlaMetric {
  readonly targetMs: number | null;
  readonly observedCount: number;
  readonly pendingCount: number;
  readonly breachedCount: number;
  readonly metCount: number;
  readonly unavailableCount: number;
  readonly meanElapsedMs: number | null;
}
export interface SupportSlaCategory {
  readonly category: SupportRoutingCategory | "unrouted";
  readonly caseCount: number;
  readonly firstResponse: SupportSlaMetric;
  readonly resolution: SupportSlaMetric;
}
export interface SupportSlaReport {
  readonly synthetic: true;
  readonly basis: "reporting-only";
  readonly evaluatedAt: string;
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly categories: readonly SupportSlaCategory[];
}
export type SupportExportEntryType = "opened" | "note" | "response-recorded" | "financial-impact-recorded" | "reference-linked" |
  "reconciliation-recorded" | "status-changed" | "correction-recorded" | "compensation-recorded" | "payment-instruction-recorded" |
  "compliance-review-required" | "notification-intended";
export interface SupportCaseExport {
  readonly synthetic: true;
  readonly caseId: string;
  readonly audience: "requester" | "admin";
  readonly category: "trading" | "launch" | "claims" | "moderation" | "account";
  readonly status: "open" | "in-progress" | "waiting-on-user" | "resolved" | "unresolved: frontier-pending (F10/F15)";
  readonly openedAt: string;
  readonly updatedAt: string;
  readonly financialImpact: "unknown" | "money-related" | "not-money-related";
  readonly history: readonly {
    readonly type: SupportExportEntryType;
    readonly at: string;
    readonly role: "requester" | "support-agent" | "reviewer" | "system";
  }[];
  readonly attachments: readonly SupportAttachmentMetadata[];
  readonly retention: {
    readonly basis: "last-case-entry";
    readonly deletion: "frontier-pending";
    readonly state: "unavailable" | "not-due" | "review-due";
    readonly dueAt: string | null;
    readonly evaluatedAt: string;
  };
}

const id = { ...str, minLength: 1, maxLength: 128, pattern: "^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$" };
const time = { ...str, pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z$" };
const category = choices("wallet", "fees", "claims", "account", "abuse");
const count = { ...int, minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const version = { ...count, minimum: 1 };
const routingVersion = { ...version, maximum: 128 };
const language = { ...str, pattern: "^[a-z]{2,8}(?:-[a-z0-9]{1,8}){0,3}$", maxLength: 35 };
const inputLanguage = { ...language, pattern: "^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,3}$" };
const mimeType = choices("text/plain", "application/json", "image/png", "image/jpeg", "application/pdf");
const synthetic = literal(true);
const attachment = { synthetic, sha256: { ...str, pattern: "^[0-9a-f]{64}$" },
  mimeType, sizeBytes: { ...int, minimum: 1, maximum: 32 * 1024 } };
export const supportSchemas = {
  SupportAssignment: union(obj({ state: literal("assigned"), queueId: id }), obj({ state: literal("unavailable") })),
  SupportAssignmentInput: union(
    obj({ kind: literal("route"), category, language: inputLanguage, expectedVersion: count }),
    obj({ kind: literal("reassign"), queueId: id, expectedVersion: count })),
  SupportRoutingEvent: obj({ synthetic, caseId: id, version: routingVersion, kind: choices("routed", "reassigned"), actorId: id, at: time,
    category, language, assignment: ref("SupportAssignment"), previous: nullable(ref("SupportAssignment")) }),
  SupportRoutingSnapshot: obj({ synthetic, caseId: id, category, language, version: routingVersion,
    assignment: ref("SupportAssignment"), history: array(ref("SupportRoutingEvent")) }),
  SupportQueueSnapshot: obj({ synthetic, queues: array(obj({ queueId: id, cases: array(ref("SupportRoutingSnapshot")) })),
    unassigned: array(ref("SupportRoutingSnapshot")) }),
  SupportAttachmentInput: obj({ mimeType, content: { ...str, minLength: 1, maxLength: Math.ceil(32 * 1024 / 3) * 4,
    description: "UTF-8 text or canonical base64 for supported binary types; decoded bytes at most 32 KiB. Raw content is never retained." }, expectedVersion: count }),
  SupportAttachmentMetadata: obj(attachment),
  SupportAttachmentRecord: obj({ ...attachment, version }),
  SupportSlaMetric: obj({ targetMs: nullable(version), observedCount: count, pendingCount: count, breachedCount: count,
    metCount: count, unavailableCount: count, meanElapsedMs: nullable(count) }),
  SupportSlaCategory: obj({ category: choices("wallet", "fees", "claims", "account", "abuse", "unrouted"), caseCount: count,
    firstResponse: ref("SupportSlaMetric"), resolution: ref("SupportSlaMetric") }),
  SupportSlaReport: obj({ synthetic, basis: literal("reporting-only"), evaluatedAt: time, windowStart: time, windowEnd: time,
    categories: array(ref("SupportSlaCategory")) }),
  SupportCaseExport: obj({ synthetic, caseId: id, audience: choices("requester", "admin"), category: choices("trading", "launch", "claims", "moderation", "account"),
    status: choices("open", "in-progress", "waiting-on-user", "resolved", "unresolved: frontier-pending (F10/F15)"),
    openedAt: time, updatedAt: time, financialImpact: choices("unknown", "money-related", "not-money-related"),
    history: array(obj({ type: choices("opened", "note", "response-recorded", "financial-impact-recorded", "reference-linked",
      "reconciliation-recorded", "status-changed", "correction-recorded", "compensation-recorded", "payment-instruction-recorded",
      "compliance-review-required", "notification-intended"), at: time, role: choices("requester", "support-agent", "reviewer", "system") })),
    attachments: array(ref("SupportAttachmentMetadata")),
    retention: obj({ basis: literal("last-case-entry"), deletion: literal("frontier-pending"),
      state: choices("unavailable", "not-due", "review-due"), dueAt: nullable(time), evaluatedAt: time }) }),
};
export const supportWire: Record<string, WireRoute> = {
  "/v1/support/cases/:caseId/export": { response: ref("SupportCaseExport") },
  "/v1/support/admin/cases/:caseId/export": { response: ref("SupportCaseExport") },
  "/v1/support/cases/:caseId/attachments": { body: ref("SupportAttachmentInput"), response: ref("SupportAttachmentRecord") },
  "/v1/support/admin/cases/:caseId/assignment": { body: ref("SupportAssignmentInput"), response: ref("SupportRoutingSnapshot") },
  "/v1/support/admin/queues": { response: ref("SupportQueueSnapshot") },
  "/v1/support/admin/sla": { response: ref("SupportSlaReport") },
};
