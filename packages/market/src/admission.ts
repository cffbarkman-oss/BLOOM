import type { Evidence, EvidenceReference, ProjectId } from "@bark/project";

/** The host must supply origin evidence bound to this project. Project presence, a
 * source name, or a matching ticker alone does not establish launch origin.
 */
export type LaunchOrigin = "bark-launched" | "external";
export interface AdmissionSubject {
  readonly projectId: ProjectId;
  readonly origin: Evidence<LaunchOrigin>;
}

export type AdmissionState = "admitted" | "pending" | "refused";
/** Operational reasons only. TODO(Q05): listing presentation and wording. */
export type AdmissionReason = "bark-origin-observed" | "external-origin-observed" | "origin-not-established" | "configured-policy";
export interface AdmissionDecision {
  readonly state: AdmissionState;
  readonly reason: AdmissionReason;
  readonly evidenceReferences: readonly EvidenceReference[];
}

/** TODO(Q07): wider admission is an owner and counsel decision, not a default. */
export interface AdmissionPolicy {
  evaluate(subject: AdmissionSubject): AdmissionDecision;
}

export function referenceCopy(reference: EvidenceReference): EvidenceReference {
  if (typeof reference.id !== "string" || !reference.id.trim() ||
      typeof reference.source !== "string" || !reference.source.trim() ||
      typeof reference.observedAt !== "string" || !Number.isFinite(Date.parse(reference.observedAt)) ||
      new Date(reference.observedAt).toISOString() !== reference.observedAt)
    throw new TypeError("Invalid evidence reference");
  return { id: reference.id, source: reference.source, observedAt: reference.observedAt };
}

/** An admission result is a listing decision only, not a statement about the token. */
export const barkOnlyAdmission: AdmissionPolicy = Object.freeze({
  evaluate(subject: AdmissionSubject): AdmissionDecision {
    if (subject.origin.status !== "observed")
      return { state: "pending", reason: "origin-not-established", evidenceReferences: [] };
    const reference = referenceCopy(subject.origin.evidence);
    switch (subject.origin.value) {
      case "bark-launched":
        return { state: "admitted", reason: "bark-origin-observed", evidenceReferences: [reference] };
      case "external":
        return { state: "refused", reason: "external-origin-observed", evidenceReferences: [reference] };
      default:
        throw new TypeError("Unrecognized launch origin");
    }
  },
});
