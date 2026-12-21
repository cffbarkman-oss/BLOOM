import { isDeepStrictEqual } from "node:util";
import type { ProjectId, Timestamp } from "@bark/project";
import type { AdmissionReason, AdmissionState, AdmissionSubject } from "./admission.js";
import { DELIST_REASONS, type DelistReason, type ListingHistory, type ListingRecord, type ListingStatus } from "./listing.js";

/** Read-only audit reporting over listing records. It never repairs, drops or
 * re-orders the input: every inconsistency is reported as an anomaly instead.
 *
 * Two axes are kept apart on purpose:
 * - origin: what the host observed about launch origin (`originState`), a fact;
 * - policy: why the listing has its status (`admission.reason`, `delistReason`).
 * An unavailable origin is never counted as a delist. A "source-unavailable"
 * delist is a policy reason and never changes the origin count.
 */

export const LISTING_STATUSES = Object.freeze(["listed", "pending", "refused", "delisted"] as const satisfies readonly ListingStatus[]);
export type ListingOrigin = AdmissionSubject["origin"]["status"];
export const LISTING_ORIGINS = Object.freeze(["unknown", "unavailable", "observed"] as const satisfies readonly ListingOrigin[]);
export const ADMISSION_REASONS = Object.freeze([
  "bark-origin-observed", "external-origin-observed", "origin-not-established", "configured-policy",
] as const satisfies readonly AdmissionReason[]);
const ADMISSION_STATES: readonly AdmissionState[] = ["admitted", "pending", "refused"];

/** Report order: anomalies at one position are listed in this order. */
export const LISTING_ANOMALY_CODES = Object.freeze([
  "malformed-record",
  "unknown-status",
  "unknown-origin",
  "unknown-admission-state",
  "unknown-admission-reason",
  "invalid-admission-evidence",
  "unknown-delist-reason",
  "delisted-without-reason",
  "reason-without-delist",
  "admission-status-mismatch",
  "unknown-audit-action",
  "audit-status-mismatch",
  "audit-reason-mismatch",
  "invalid-audit-actor",
  "invalid-audit-time",
  "duplicate-id",
  "id-mismatch",
  "revision-after-delist",
  "delist-without-prior-revision",
  "delist-changed-origin",
  "delist-changed-admission",
  "time-went-backwards",
  "empty-history",
  "record-not-latest-revision",
] as const);
export type ListingAnomalyCode = typeof LISTING_ANOMALY_CODES[number];

export interface ListingAnomaly {
  /** Input position (record list or history revision); null for whole-history findings. */
  readonly position: number | null;
  readonly id: ProjectId | null;
  readonly code: ListingAnomalyCode;
}

/** Values outside the closed vocabularies. They are counted here, never folded into a known bucket. */
export interface ListingUnrecognizedCounts {
  readonly status: number;
  readonly origin: number;
  readonly admissionReason: number;
  readonly delistReason: number;
}

export interface ListingAuditSummary {
  readonly total: number;
  readonly byStatus: Readonly<Record<ListingStatus, number>>;
  /** Policy axis: delist reasons, counted only where a reason is present. */
  readonly byDelistReason: Readonly<Record<DelistReason, number>>;
  /** Policy axis: the admission decision's reason, for every record. */
  readonly byAdmissionReason: Readonly<Record<AdmissionReason, number>>;
  /** Fact axis: observed origin state, independent of status and reasons. */
  readonly byOrigin: Readonly<Record<ListingOrigin, number>>;
  /** Cross-tab origin x status, so origin facts and policy outcomes stay visibly separate. */
  readonly statusByOrigin: Readonly<Record<ListingOrigin, Readonly<Record<ListingStatus, number>>>>;
  readonly unrecognized: ListingUnrecognizedCounts;
  readonly anomalies: readonly ListingAnomaly[];
}

export interface ListingTransitionSummary {
  readonly position: number;
  readonly action: "admission" | "delist" | null;
  readonly from: ListingStatus | null;
  readonly to: ListingStatus | null;
  readonly at: Timestamp | null;
  /** Fact: the origin observation carried by this revision. */
  readonly origin: ListingOrigin | null;
  /** Policy: the admission reason, or the delist reason on a delist revision. */
  readonly policyReason: AdmissionReason | DelistReason | null;
}

export interface ListingHistoryAudit {
  readonly id: ProjectId | null;
  readonly revisions: number;
  readonly current: {
    readonly status: ListingStatus | null;
    readonly origin: ListingOrigin | null;
    readonly admissionReason: AdmissionReason | null;
    readonly delistReason: DelistReason | null;
  };
  readonly admissions: number;
  readonly delists: number;
  /** Admission reviews whose origin observation differs from the previous revision. */
  readonly originChanges: number;
  readonly transitions: readonly ListingTransitionSummary[];
  /** Counts over every retained revision, not only over the current record. */
  readonly revisionSummary: Omit<ListingAuditSummary, "anomalies">;
  readonly anomalies: readonly ListingAnomaly[];
}

type Loose = Record<string, unknown>;

function isObject(value: unknown): value is Loose {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function member<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

function zeroCounts<T extends string>(keys: readonly T[]): Record<T, number> {
  const counts = {} as Record<T, number>;
  for (const key of keys) counts[key] = 0;
  return counts;
}

function checkIsoTime(value: unknown): value is Timestamp {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

function checkEvidenceReference(value: unknown): boolean {
  return isObject(value) && typeof value.id === "string" && value.id.trim() !== "" &&
    typeof value.source === "string" && value.source.trim() !== "" && checkIsoTime(value.observedAt);
}

/** Admission evidence: an array of well-formed references, never empty once admitted. */
function checkAdmissionEvidence(admission: Loose): boolean {
  const references = admission.evidenceReferences;
  if (!Array.isArray(references) || !references.every(checkEvidenceReference)) return false;
  return admission.state !== "admitted" || references.length > 0;
}

function compareAnomalies(a: ListingAnomaly, b: ListingAnomaly): number {
  const left = a.position ?? Number.MAX_SAFE_INTEGER;
  const right = b.position ?? Number.MAX_SAFE_INTEGER;
  if (left !== right) return left - right;
  return LISTING_ANOMALY_CODES.indexOf(a.code) - LISTING_ANOMALY_CODES.indexOf(b.code);
}

/** Record-local consistency findings (no knowledge of neighbours), pushed in report order. */
function inspectRecord(value: unknown): ListingAnomalyCode[] {
  if (!isObject(value)) return ["malformed-record"];
  const found: ListingAnomalyCode[] = [];
  const { status, originState, delistReason } = value;
  const admission = isObject(value.admission) ? value.admission : null;
  const audit = isObject(value.audit) ? value.audit : null;
  if (typeof value.id !== "string" || !value.id.trim() || admission === null || audit === null) found.push("malformed-record");
  if (!member(LISTING_STATUSES, status)) found.push("unknown-status");
  if (!member(LISTING_ORIGINS, originState)) found.push("unknown-origin");
  if (admission !== null && !member(ADMISSION_STATES, admission.state)) found.push("unknown-admission-state");
  if (admission !== null && !member(ADMISSION_REASONS, admission.reason)) found.push("unknown-admission-reason");
  if (admission !== null && !checkAdmissionEvidence(admission)) found.push("invalid-admission-evidence");
  if (delistReason !== null && !member(DELIST_REASONS, delistReason)) found.push("unknown-delist-reason");
  if (status === "delisted" && delistReason === null) found.push("delisted-without-reason");
  if (status !== "delisted" && delistReason !== null && delistReason !== undefined) found.push("reason-without-delist");
  if (status !== "delisted" && admission !== null && member(ADMISSION_STATES, admission.state) &&
      member(LISTING_STATUSES, status) && status !== (admission.state === "admitted" ? "listed" : admission.state))
    found.push("admission-status-mismatch");
  if (audit !== null) {
    const action = audit.action;
    if (action !== "admission" && action !== "delist") found.push("unknown-audit-action");
    if (audit.status !== status || (action === "delist" && status !== "delisted") ||
        (action === "admission" && status === "delisted")) found.push("audit-status-mismatch");
    const expected = action === "delist" ? delistReason : admission?.reason;
    if ((action === "admission" || action === "delist") && audit.reason !== expected) found.push("audit-reason-mismatch");
    if (typeof audit.actorId !== "string" || !audit.actorId.trim()) found.push("invalid-audit-actor");
    if (!checkIsoTime(audit.at)) found.push("invalid-audit-time");
  }
  return found;
}

function idOf(value: unknown): ProjectId | null {
  return isObject(value) && typeof value.id === "string" ? value.id : null;
}

function countRecords(list: readonly unknown[]): Omit<ListingAuditSummary, "anomalies"> {
  const byStatus = zeroCounts(LISTING_STATUSES);
  const byDelistReason = zeroCounts(DELIST_REASONS);
  const byAdmissionReason = zeroCounts(ADMISSION_REASONS);
  const byOrigin = zeroCounts(LISTING_ORIGINS);
  const statusByOrigin = {} as Record<ListingOrigin, Record<ListingStatus, number>>;
  for (const origin of LISTING_ORIGINS) statusByOrigin[origin] = zeroCounts(LISTING_STATUSES);
  const unrecognized = { status: 0, origin: 0, admissionReason: 0, delistReason: 0 };
  for (const value of list) {
    const loose: Loose = isObject(value) ? value : {};
    const admission = isObject(loose.admission) ? loose.admission : {};
    const { status, originState, delistReason } = loose;
    if (member(LISTING_STATUSES, status)) byStatus[status]++; else unrecognized.status++;
    if (member(LISTING_ORIGINS, originState)) byOrigin[originState]++; else unrecognized.origin++;
    if (member(LISTING_STATUSES, status) && member(LISTING_ORIGINS, originState)) statusByOrigin[originState][status]++;
    if (member(ADMISSION_REASONS, admission.reason)) byAdmissionReason[admission.reason]++; else unrecognized.admissionReason++;
    // A missing reason (null) is the normal non-delisted case; anything else unknown is counted.
    if (member(DELIST_REASONS, delistReason)) byDelistReason[delistReason]++;
    else if (delistReason !== null) unrecognized.delistReason++;
  }
  return { total: list.length, byStatus, byDelistReason, byAdmissionReason, byOrigin, statusByOrigin, unrecognized };
}

function requireList(value: unknown, label: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new TypeError(`${label} must be an array`);
  return value;
}

/** Summarise current listing records (one per project). The input is only read. */
export function summarizeListingRecords(records: readonly ListingRecord[]): ListingAuditSummary {
  const list = requireList(records, "Listing records");
  const anomalies: ListingAnomaly[] = [];
  const firstSeen: Record<string, number> = Object.create(null);
  list.forEach((value, position) => {
    const id = idOf(value);
    for (const code of inspectRecord(value)) anomalies.push({ position, id, code });
    if (id === null) return;
    if (Object.hasOwn(firstSeen, id)) anomalies.push({ position, id, code: "duplicate-id" });
    else firstSeen[id] = position;
  });
  return { ...countRecords(list), anomalies: anomalies.sort(compareAnomalies) };
}

/** Summarise one project's retained revisions in order. Each refusal shape that
 * ListingService checks is flagged with a code from LISTING_ANOMALY_CODES; unknown
 * extra fields on a record are not reported.
 */
export function summarizeListingHistory(history: ListingHistory): ListingHistoryAudit {
  if (!isObject(history)) throw new TypeError("Listing history must be an object");
  const list = requireList(history.history, "Listing history revisions");
  const record: unknown = history.record;
  const id = idOf(record) ?? idOf(list[0]);
  const anomalies: ListingAnomaly[] = [];
  const transitions: ListingTransitionSummary[] = [];
  let admissions = 0;
  let delists = 0;
  let originChanges = 0;
  let previous: Loose | null = null;
  let delistedAt: number | null = null;
  list.forEach((value, position) => {
    const loose: Loose | null = isObject(value) ? value : null;
    const add = (code: ListingAnomalyCode) => anomalies.push({ position, id: idOf(value), code });
    for (const code of inspectRecord(value)) add(code);
    if (loose !== null && id !== null && loose.id !== id) add("id-mismatch");
    if (delistedAt !== null) add("revision-after-delist");
    const audit = loose !== null && isObject(loose.audit) ? loose.audit : {};
    const admission = loose !== null && isObject(loose.admission) ? loose.admission : {};
    const action = audit.action === "admission" || audit.action === "delist" ? audit.action : null;
    if (action === "admission") admissions++;
    if (action === "delist") {
      delists++;
      if (previous === null) add("delist-without-prior-revision");
      else {
        if (loose?.originState !== previous.originState) add("delist-changed-origin");
        if (!isDeepStrictEqual(admission, previous.admission)) add("delist-changed-admission");
      }
    }
    if (action === "admission" && previous !== null && loose?.originState !== previous.originState) originChanges++;
    if (previous !== null && isObject(previous.audit) && checkIsoTime(previous.audit.at) && checkIsoTime(audit.at) &&
        Date.parse(audit.at) < Date.parse(previous.audit.at)) add("time-went-backwards");
    if (loose?.status === "delisted") delistedAt ??= position;
    const prior = previous?.status;
    transitions.push({
      position,
      action,
      from: member(LISTING_STATUSES, prior) ? prior : null,
      to: member(LISTING_STATUSES, loose?.status) ? loose.status : null,
      at: checkIsoTime(audit.at) ? audit.at : null,
      origin: member(LISTING_ORIGINS, loose?.originState) ? loose.originState : null,
      policyReason: action === "delist"
        ? (member(DELIST_REASONS, loose?.delistReason) ? loose.delistReason : null)
        : (member(ADMISSION_REASONS, admission.reason) ? admission.reason : null),
    });
    previous = loose ?? {};
  });
  if (list.length === 0) anomalies.push({ position: null, id, code: "empty-history" });
  else if (!isDeepStrictEqual(list.at(-1), record)) anomalies.push({ position: null, id, code: "record-not-latest-revision" });
  const current: Loose = isObject(record) ? record : {};
  const currentAdmission = isObject(current.admission) ? current.admission : {};
  return {
    id,
    revisions: list.length,
    current: {
      status: member(LISTING_STATUSES, current.status) ? current.status : null,
      origin: member(LISTING_ORIGINS, current.originState) ? current.originState : null,
      admissionReason: member(ADMISSION_REASONS, currentAdmission.reason) ? currentAdmission.reason : null,
      delistReason: member(DELIST_REASONS, current.delistReason) ? current.delistReason : null,
    },
    admissions,
    delists,
    originChanges,
    transitions,
    revisionSummary: countRecords(list),
    anomalies: anomalies.sort(compareAnomalies),
  };
}
