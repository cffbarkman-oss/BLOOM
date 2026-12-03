import type { ProjectId, Repository, Timestamp } from "@bark/project";
import { barkOnlyAdmission, referenceCopy, type AdmissionDecision, type AdmissionPolicy, type AdmissionSubject } from "./admission.js";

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
      !["bark-origin-observed", "external-origin-observed", "origin-not-established", "configured-policy"].includes(decision.reason))
    throw new TypeError("Invalid admission decision");
  const evidenceReferences = decision.evidenceReferences.map(referenceCopy);
  if (decision.state === "admitted" && evidenceReferences.length === 0)
    throw new TypeError("Admission requires evidence references");
  return { state: decision.state, reason: decision.reason, evidenceReferences };
}

/** Use a dedicated @bark/project repository instance for listing snapshots.
 * The host supplies origin evidence, the review actor and clock; no request can override policy.
 */
export class ListingService {
  constructor(
    private readonly repository: Repository<ListingRecord>,
    private readonly policy: AdmissionPolicy = barkOnlyAdmission,
  ) {}

  get(projectId: ProjectId): ListingHistory | null {
    const current = this.repository.get(projectId);
    return current === undefined ? null : structuredClone({
      record: current.value,
      history: this.repository.history(projectId).map(version => version.value),
    });
  }

  review(subject: AdmissionSubject, actorId: string, at: Timestamp): ListingHistory {
    actorAndTime(actorId, at);
    if (typeof subject.projectId !== "string" || !subject.projectId.trim()) throw new TypeError("Missing project id");
    const previous = this.repository.get(subject.projectId);
    if (previous?.value.status === "delisted") throw new ListingConflictError("Delisted listing cannot be reopened by admission review");
    const admission = decisionCopy(this.policy.evaluate(structuredClone(subject)));
    const status = admission.state === "admitted" ? "listed" : admission.state;
    const record: ListingRecord = {
      id: subject.projectId, status, admission, originState: subject.origin.status, delistReason: null,
      audit: { action: "admission", status, actorId, at, reason: admission.reason },
    };
    this.repository.append(record, previous?.version ?? 0);
    return this.get(subject.projectId)!;
  }

  delist(projectId: ProjectId, reason: DelistReason, actorId: string, at: Timestamp): ListingHistory | null {
    actorAndTime(actorId, at);
    if (!DELIST_REASONS.includes(reason)) throw new TypeError("Invalid delisting reason");
    const previous = this.repository.get(projectId);
    if (!previous) return null;
    if (previous.value.status === "delisted") throw new ListingConflictError("Listing already delisted");
    this.repository.append({
      id: projectId, status: "delisted", admission: previous.value.admission, originState: previous.value.originState, delistReason: reason,
      audit: { action: "delist", status: "delisted", actorId, at, reason },
    }, previous.version);
    return this.get(projectId);
  }
}
