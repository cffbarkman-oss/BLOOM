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

/** Any Unicode control character (category Cc: U+0000-U+001F, U+007F-U+009F).
 * A subject id carrying one is malformed, never a lookup key to forward. */
const CONTROL_CHARACTER = /\p{Cc}/u;

/** An opaque subject id is usable only as an exact, non-empty, printable
 * string. Edge whitespace is refused rather than trimmed: "u1 " and "u1" are
 * different keys, and normalizing here could map a malformed binding onto an
 * active subject's sidecar row. */
function wellFormedSubject(subject: unknown): subject is string {
  return typeof subject === "string" && subject.length > 0 && subject === subject.trim() &&
    !CONTROL_CHARACTER.test(subject);
}

/** True only when a well-formed synthetic port reports this exact subject as
 * "active". A malformed port, a malformed subject, any other answer and any
 * throw (getter, proxy trap or state lookup) all fail closed to false. */
export function privacySubjectActive(port: PrivacyVisibility, subject: string | null): boolean {
  try {
    if (port === null || typeof port !== "object" || port.synthetic !== true || !wellFormedSubject(subject)) return false;
    // Read the method once: a getter cannot pass the check and then swap it.
    const state: unknown = port.state;
    return typeof state === "function" && state.call(port, subject) === "active";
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
  try {
    if (projection?.synthetic !== true || typeof ownerOf !== "function") return visible;
    // Read the collection once and accept only a real Map. Anything else is
    // not a projection this adapter understands.
    const projects: unknown = projection.projects;
    if (!(projects instanceof Map)) return visible;
    for (const [id, project] of projects as ReadonlyMap<ProjectId, ProjectState>) {
      try {
        if (project.id === id && privacySubjectActive(privacy, ownerOf(id))) {
          visible.set(id, structuredClone(project));
        }
      } catch { /* unavailable owner binding refuses this row */ }
    }
  } catch {
    // A forged Map (Map.prototype without Map internals), a throwing getter
    // or a hostile iterator returns an empty view here, never a partial one.
    visible.clear();
  }
  return visible;
}
