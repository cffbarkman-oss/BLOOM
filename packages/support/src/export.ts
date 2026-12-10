/** Explicit redacted JSON data contract for a synthetic scoped case journal.
 * No real-world export authorization, deletion, or payment action. */
import { isProxy } from "node:util/types";
import { FrontierPendingError } from "@bark/frontier";
import { snapshotAttachmentMetadata } from "./attachments.js";
import type { AttachmentMetadata } from "./attachments.js";
import { hasMoneyHistory, replayCase } from "./case.js";
import { assertNoSecrets } from "./secrets.js";
import type { CaseCategory, CaseEntry, CaseRole, CaseStatus, FinancialImpact } from "./types.js";
import { timestamp } from "./validate.js";

export const MAX_EXPORT_ENTRIES = 1_000;
export const MAX_EXPORT_ATTACHMENTS = 128;

/** Only a trusted host-side binding supplies a principal and its admin grant. */
export interface ExportPrincipal {
  readonly principalId: string;
  readonly role: "requester" | "admin";
}

/** TODO(Q05): retention trigger, duration, jurisdiction and legal-hold policy.
 * A window here is only a synthetic reporting parameter, not approval to retain
 * or erase. Deletion cannot be enabled through this configuration. */
export interface SupportRetentionPolicy {
  readonly retentionMs: number | null;
  readonly deletion: "frontier-pending";
}

export interface RetentionReport {
  readonly basis: "last-case-entry";
  readonly deletion: "frontier-pending";
  readonly state: "unavailable" | "not-due" | "review-due";
  readonly dueAt: string | null;
  readonly evaluatedAt: string;
}

export interface CaseExport {
  readonly synthetic: true;
  readonly caseId: string;
  readonly audience: ExportPrincipal["role"];
  readonly category: CaseCategory;
  readonly status: CaseStatus | "unresolved: frontier-pending (F10/F15)";
  readonly openedAt: string;
  readonly updatedAt: string;
  readonly financialImpact: FinancialImpact;
  readonly history: readonly { readonly type: CaseEntry["type"]; readonly at: string; readonly role: CaseRole }[];
  readonly attachments: readonly AttachmentMetadata[];
  readonly retention: RetentionReport;
}

export class SupportExportError extends Error {
  override readonly name = "SupportExportError";
  constructor(readonly code: "invalid" | "denied") {
    super(code === "denied" ? "Support case export denied" : "Invalid support case export");
  }
}

function invalid(): never { throw new SupportExportError("invalid"); }
function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/u.test(value);
}

function exactPlainRecord(value: unknown, fields: readonly string[]): void {
  assertNoSecrets(value);
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).length !== fields.length || !fields.every(field => Object.hasOwn(value, field))) invalid();
}

/** This clock reports only when a review becomes due. Missing windows remain
 * unavailable; reaching a deadline never grants permission to delete a case. */
export function retentionReport(updatedAt: string, policy: SupportRetentionPolicy,
  evaluatedAt: string): RetentionReport {
  try {
    exactPlainRecord(policy, ["retentionMs", "deletion"]);
    if (policy.deletion !== "frontier-pending" || (policy.retentionMs !== null &&
        (!Number.isSafeInteger(policy.retentionMs) || policy.retentionMs <= 0))) invalid();
    const updated = timestamp(updatedAt);
    const now = timestamp(evaluatedAt);
    if (now < updated) invalid();
    const base = { basis: "last-case-entry", deletion: "frontier-pending", evaluatedAt } as const;
    if (policy.retentionMs === null) return { ...base, state: "unavailable", dueAt: null };
    const due = updated + policy.retentionMs;
    if (!Number.isSafeInteger(due)) invalid();
    const dueAt = new Date(due).toISOString();
    timestamp(dueAt); // Four-digit UTC year range, same as history timestamps.
    return { ...base, dueAt, state: now < due ? "not-due" : "review-due" };
  } catch { return invalid(); }
}

function metadataSnapshots(attachments: readonly AttachmentMetadata[]): AttachmentMetadata[] {
  if (isProxy(attachments) || !Array.isArray(attachments) || attachments.length > MAX_EXPORT_ATTACHMENTS ||
      Object.getPrototypeOf(attachments) !== Array.prototype ||
      Reflect.ownKeys(attachments).length !== attachments.length + 1) invalid();
  const result: AttachmentMetadata[] = [];
  for (let i = 0; i < attachments.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(attachments, String(i));
    if (!descriptor?.enumerable || !("value" in descriptor)) invalid();
    result.push(snapshotAttachmentMetadata(descriptor.value));
  }
  return result;
}

/** Owner or separately granted admin access, with identical content redaction.
 * Never copy record strings, references, actor IDs, receipts, summaries, notes,
 * amounts or raw evidence/attachment data. The host supplies the scoped store,
 * grant and clock; no client-selected role is accepted at transport. */
export function exportCase(history: readonly CaseEntry[], principal: ExportPrincipal,
  attachments: readonly AttachmentMetadata[], policy: SupportRetentionPolicy,
  evaluatedAt: string): CaseExport {
  try {
    exactPlainRecord(principal, ["principalId", "role"]);
    if (!identifier(principal.principalId) || !["requester", "admin"].includes(principal.role)) invalid();
    if (isProxy(history) || !Array.isArray(history) || !history.length || history.length > MAX_EXPORT_ENTRIES) invalid();
    const record = replayCase(history);
    if (!identifier(record.id) || history.some(entry => entry.synthetic !== true)) invalid();
    const opening = history[0];
    if (opening.role !== "requester" || (principal.role !== "admin" && opening.actorId !== principal.principalId)) {
      throw new SupportExportError("denied");
    }
    return {
      synthetic: true, caseId: record.id, audience: principal.role, category: record.category,
      status: hasMoneyHistory(history) ? "unresolved: frontier-pending (F10/F15)" : record.status,
      openedAt: record.openedAt, updatedAt: record.updatedAt, financialImpact: record.financialImpact,
      history: history.map(entry => ({ type: entry.type, at: entry.at, role: entry.role })),
      attachments: metadataSnapshots(attachments), retention: retentionReport(record.updatedAt, policy, evaluatedAt),
    };
  } catch (error) {
    if (error instanceof SupportExportError) throw error;
    return invalid();
  }
}

/** TODO(frontier: F14) Q05: no actual destruction, holds or privacy workflow approved. */
export function requestCaseDeletion(_caseId: string, _principal: ExportPrincipal, _policy: SupportRetentionPolicy): never {
  throw new FrontierPendingError("F14", "@bark/support.requestCaseDeletion", "Q05");
}
