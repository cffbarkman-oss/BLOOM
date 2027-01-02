import { requireReconCompliance } from "@bark/compliance";
import { isDeepStrictEqual } from "node:util";
import { keepsRevisions, type ProjectId, type Repository, type Timestamp, type VersionedRecord } from "@bark/project";
import { barkOnlyAdmission, referenceCopy, type AdmissionDecision, type AdmissionPolicy, type AdmissionSubject } from "./admission.js";
import { immutable } from "./data.js";

export type ListingStatus = "listed" | "pending" | "refused" | "delisted";
export const DELIST_REASONS = ["owner-request", "listing-policy", "source-unavailable", "administrative"] as const;
export type DelistReason = typeof DELIST_REASONS[number];
export interface ListingAuditEntry {
  readonly action: "admission" | "delist";
  readonly actorId: string;
  readonly at: Timestamp;
  readonly reason: AdmissionDecision["reason"] | DelistReason;
  readonly status: ListingStatus;
}

export interface ListingRecord {
  readonly id: ProjectId;
  readonly status: ListingStatus;
  readonly admission: AdmissionDecision;
  /** Origin observation state is distinct from the policy decision. */
  readonly originState: AdmissionSubject["origin"]["status"];
  readonly delistReason: DelistReason | null;
  readonly audit: ListingAuditEntry;
}

export interface ListingHistory {
  readonly record: ListingRecord;
  readonly history: readonly ListingRecord[];
}

/** Only listing metadata is persisted here. No project deletion or history mutation port. */
export class ListingConflictError extends Error {
  override readonly name = "ListingConflictError";
}

function actorAndTime(actorId: string, at: Timestamp): void {
  if (typeof actorId !== "string" || !actorId.trim() || !Number.isFinite(Date.parse(at)) ||
      new Date(at).toISOString() !== at) throw new TypeError("Invalid listing audit identity or time");
}

function decisionCopy(decision: AdmissionDecision): AdmissionDecision {
  if (!["admitted", "pending", "refused"].includes(decision.state) ||
      !["bark-origin-observed", "external-origin-observed", "origin-not-established", "configured-policy"].includes(decision.reason) ||
      !Array.isArray(decision.evidenceReferences))
    throw new TypeError("Invalid admission decision");
  const evidenceReferences = Array.from(decision.evidenceReferences, referenceCopy);
  if (decision.state === "admitted" && evidenceReferences.length === 0)
    throw new TypeError("Admission requires evidence references");
  return { state: decision.state, reason: decision.reason, evidenceReferences };
}

function statusFor(decision: AdmissionDecision): ListingStatus {
  return decision.state === "admitted" ? "listed" : decision.state;
}

/** The generic repository checks revision envelopes, not the listing domain.
 * Validate every revision before presenting retained history as a decision.
 * This does not verify origin evidence or choose an admission policy (Q07). */
function validateRecord(record: ListingRecord, projectId: ProjectId, previous: ListingRecord | undefined): void {
  if (record.id !== projectId || !["unknown", "unavailable", "observed"].includes(record.originState) ||
      previous?.status === "delisted") throw new TypeError("Invalid listing history");
  actorAndTime(record.audit.actorId, record.audit.at);
  const admission = decisionCopy(record.admission);
  if (!isDeepStrictEqual(record.admission, admission) || record.audit.status !== record.status)
    throw new TypeError("Invalid listing decision");
  if (record.audit.action === "admission") {
    if (record.status !== statusFor(admission) || record.delistReason !== null || record.audit.reason !== admission.reason)
      throw new TypeError("Invalid listing admission history");
  } else if (record.audit.action === "delist") {
    if (!previous || record.status !== "delisted" || record.delistReason === null ||
        !DELIST_REASONS.includes(record.delistReason) || record.audit.reason !== record.delistReason ||
        record.originState !== previous.originState || !isDeepStrictEqual(admission, previous.admission))
      throw new TypeError("Invalid delisting history");
  } else {
    throw new TypeError("Invalid listing audit action");
  }
  // A synthetic marker is allowed on local fixture records; other fields are
  // not part of the listing/audit contract and must not reach a response.
  const { id, status, originState, delistReason, audit } = record;
  const { action, actorId, at, reason } = audit;
  const normalized = {
    id, status, originState, admission, delistReason,
    audit: { action, actorId, at, reason, status },
    ...("synthetic" in record && record.synthetic === true ? { synthetic: true } : {}),
  };
  if (!isDeepStrictEqual(record, normalized)) throw new TypeError("Invalid listing fields");
}

/** Use a dedicated @bark/project repository instance for listing snapshots.
 * The host supplies origin evidence, the review actor and clock; no request can override policy.
 */
export class ListingService {
  /** Stored revisions that agreed with a full `get` of this project. Weak: an entry
   * goes away with its revision. */
  private readonly checked = new WeakMap<VersionedRecord<ListingRecord>, ProjectId>();

  constructor(
    private readonly repository: Repository<ListingRecord>,
    private readonly policy: AdmissionPolicy = barkOnlyAdmission,
  ) {}

  get(projectId: ProjectId): ListingHistory | null {
    const current = this.repository.get(projectId);
    if (current === undefined) return null;
    const history = this.repository.history(projectId).map(version => version.value);
    for (let i = 0; i < history.length; i++) validateRecord(history[i], projectId, history[i - 1]);
    if (!isDeepStrictEqual(history.at(-1), current.value)) throw new TypeError("Invalid listing revision history");
    return structuredClone({ record: current.value, history });
  }

  /** The status `get` reports. The repository is asked every time. The checks of
   * `get` are skipped only for the same immutable revision that passed them for
   * this project before. Anything else is a full `get`, also when the stored object
   * cannot be read: a saved write must not fail on this shortcut. */
  status(projectId: ProjectId): ListingStatus | undefined {
    let stored: VersionedRecord<ListingRecord> | null | undefined;
    try { if (this.get === ListingService.prototype.get) stored = this.repository.stored?.(projectId); } catch { /* `get` decides. */ }
    if (stored && this.checked.get(stored) === projectId) return stored.value.status;
    const detail = this.get(projectId);
    try {
      if (stored && detail !== null && isDeepStrictEqual(stored.value, detail.record) && immutable(stored)) this.checked.set(stored, projectId);
    } catch { /* Not marked as checked, so the next read is a full one too. */ }
    return detail?.record.status;
  }

  /** The stored, deeply frozen revision of this listing, once a full `get` accepted it. While a
   * caller gets the same object, the answer of `get` is unchanged. Undefined means that nothing may
   * be reused, and it is no statement about the listing: only `get` and `status` say what that is. */
  revision(projectId: ProjectId): VersionedRecord<ListingRecord> | undefined {
    try {
      const stored = this.revisionsKept() ? this.repository.stored?.(projectId) : undefined;
      if (stored === undefined) return undefined;
      if (this.checked.get(stored) !== projectId) this.status(projectId);
      return this.checked.get(stored) === projectId ? stored : undefined;
    } catch { return undefined; /* `get` reports what is wrong. */ }
  }

  /** Grows with every stored revision of any listing. While a caller reads the same number, no
   * answer of `get` changed. Undefined means that nothing may be reused. */
  get storeRevision(): number | undefined {
    return this.revisionsKept() ? this.repository.revision : undefined;
  }

  /** A replaced `get` decides what is current, and another repository's promises are not checked. */
  private revisionsKept(): boolean {
    return this.get === ListingService.prototype.get && keepsRevisions(this.repository);
  }

  review(subject: AdmissionSubject, actorId: string, at: Timestamp): ListingHistory {
    requireReconCompliance("listing");
    actorAndTime(actorId, at);
    if (typeof subject.projectId !== "string" || !subject.projectId.trim()) throw new TypeError("Missing project id");
    const previous = this.repository.get(subject.projectId);
    const history = this.get(subject.projectId);
    if (history?.record.status === "delisted") throw new ListingConflictError("Delisted listing cannot be reopened by admission review");
    const admission = decisionCopy(this.policy.evaluate(structuredClone(subject)));
    const status = statusFor(admission);
    const record: ListingRecord = {
      id: subject.projectId, status, admission, originState: subject.origin.status, delistReason: null,
      audit: { action: "admission", status, actorId, at, reason: admission.reason },
    };
    validateRecord(record, subject.projectId, history?.record);
    this.repository.append(record, previous?.version ?? 0);
    return this.get(subject.projectId)!;
  }

  delist(projectId: ProjectId, reason: DelistReason, actorId: string, at: Timestamp): ListingHistory | null {
    requireReconCompliance("listing");
    actorAndTime(actorId, at);
    if (!DELIST_REASONS.includes(reason)) throw new TypeError("Invalid delisting reason");
    const previous = this.repository.get(projectId);
    if (!previous) return null;
    const retained = this.get(projectId)!.record;
    if (retained.status === "delisted") throw new ListingConflictError("Listing already delisted");
    const record: ListingRecord = {
      id: projectId, status: "delisted", admission: retained.admission, originState: retained.originState, delistReason: reason,
      audit: { action: "delist", status: "delisted", actorId, at, reason },
    };
    validateRecord(record, projectId, retained);
    this.repository.append(record, previous.version);
    return this.get(projectId);
  }
}
