import type { ProjectId } from "@bark/project";
import type { Projection, ProjectState } from "./projection.js";

/** Trusted synthetic sidecar, independent of the source event replay.
 * A missing, unavailable or ambiguous identity/deletion decision is unknown,
 * not an active subject. The host must load current deletion markers before
 * permitting any managed read, including after restoring a stale backup.
 */
export interface PrivacyVisibility {
  readonly synthetic: true;
  state(subject: string): "active" | "tombstoned" | "unknown";
}

export function privacySubjectActive(port: PrivacyVisibility, subject: string | null): boolean {
  try {
    return port.synthetic === true && typeof subject === "string" && subject.trim().length > 0 &&
      port.state(subject) === "active";
  } catch { return false; }
}

/** Restriction of a synthetic managed-project view, not a mutation of the
 * source journal, chain observations or accounting history. Caller-supplied
 * viewer/content/field policies still apply: ownership does not authorize
 * disclosure of other people's trade, holder or evidentiary references.
 * Never persist a filtered view as the authoritative financial projection.
 *
 * TODO(frontier: F14): Q05/Q08 approved bindings, field-level disposal,
 * hold/restore and live projection integrations. This is a synthetic
 * narrowing adapter only; it is not a legal-erasable data classification.
 */
export function managedProjectView(
  projection: Projection,
  ownerOf: (projectId: ProjectId) => string | null,
  privacy: PrivacyVisibility,
): ReadonlyMap<ProjectId, ProjectState> {
  const visible = new Map<ProjectId, ProjectState>();
  if (projection?.synthetic !== true) return visible;
  for (const [id, project] of projection.projects) {
    try {
      if (project.id === id && privacySubjectActive(privacy, ownerOf(id))) {
        visible.set(id, structuredClone(project));
      }
    } catch { /* unavailable owner binding refuses this row */ }
  }
  return visible;
}
