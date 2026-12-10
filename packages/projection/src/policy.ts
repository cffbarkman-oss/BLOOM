import type { Evidence } from "@bark/project";
import type { Projection, ProjectTrack } from "./projection.js";

/** TODO(Q09): select providers per field, freshness limits and confidence policy.
 * Confidence scheme/limit is an unresolved policy reference, not a numeric score.
 * Omitted fields and unknown evidence supply no default.
 */
export interface FieldObservationPolicy {
  readonly provider: Evidence<string>;
  readonly freshnessLimitSeconds: Evidence<number>;
  readonly confidencePolicyReference: Evidence<string>;
}

export interface ProjectionPolicy {
  readonly fields: Readonly<Partial<Record<keyof ProjectTrack, FieldObservationPolicy>>>;
  /** TODO(Q01): reference venue registry does not select the Bark launch venue. */
  readonly barkLaunchVenueProgramId: Evidence<string>;
}

/** TODO(Q08): production datastore choice and snapshot/concurrency contract.
 * Only the read surface is declared here; fixture replay allocates a fresh in-memory projection.
 */
export interface ProjectionReadStore {
  read(): Projection;
}
