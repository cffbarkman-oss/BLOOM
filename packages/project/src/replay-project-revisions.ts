/**
 * Decides what a batch of already recorded revisions may add to a repository.
 * Pure: it reads the held revisions and writes nothing. The repository applies the
 * plan, so one refused revision keeps the whole batch out.
 */
import { isDeepStrictEqual } from "node:util";
import type { VersionedRecord } from "./repository.js";

/** Most revisions in one replay. Split a longer log: each part is then all-or-nothing on its own. */
export const MAX_REPLAY_REVISIONS = 10_000;

/** What a replay did with one revision of its batch. */
export interface ReplayedRevision {
  readonly id: string;
  readonly version: number;
  readonly revisionId: string;
  /** `added` is new to the repository. `repeated` was already in it, or earlier in the batch, unchanged. */
  readonly outcome: "added" | "repeated";
}

/**
 * - `invalid-batch`: not an array, or longer than MAX_REPLAY_REVISIONS.
 * - `invalid-revision`: not a well-formed revision; the error's `cause` says why.
 * - `conflict`: this id and version is already known with other content.
 * - `gap`: an earlier version is in neither the repository nor the batch.
 */
export type RevisionReplayReason = "invalid-batch" | "invalid-revision" | "conflict" | "gap";

/** The first revision, in batch order, that cannot be replayed. */
export interface RevisionReplayRefusal {
  readonly reason: "conflict" | "gap";
  readonly index: number;
  readonly revisionId: string;
  readonly detail: string;
}

export type RevisionReplayPlan<T> =
  | { readonly refusal: RevisionReplayRefusal }
  | {
    readonly refusal?: undefined;
    /** New revisions, in the order to store them. */
    readonly additions: readonly VersionedRecord<T>[];
    /** One per received revision, in batch order. */
    readonly outcomes: readonly ReplayedRevision[];
  };

interface Received<T> {
  readonly revision: VersionedRecord<T>;
  readonly index: number;
}

/** One id after another, each by version. Equal versions keep batch order, so the first one counts. */
function byIdAndVersion<T>(a: Received<T>, b: Received<T>): number {
  if (a.revision.id !== b.revision.id) return a.revision.id < b.revision.id ? -1 : 1;
  return a.revision.version - b.revision.version || a.index - b.index;
}

/**
 * `received` holds valid, detached revisions; `held(id)` returns every stored revision
 * of that id, oldest first. Content means the record time and the value. The order of
 * object keys does not count, because a store such as jsonb may change it.
 *
 * A batch in log order keeps that order, so replaying a whole log reproduces the log.
 * Otherwise a revision waits until every version before it has arrived.
 */
export function planRevisionReplay<T>(
  received: readonly VersionedRecord<T>[],
  held: (id: string) => readonly VersionedRecord<T>[],
): RevisionReplayPlan<T> {
  // `ready`: the batch position by which this and every earlier new revision has arrived.
  const accepted: (Received<T> & { readonly added: boolean; readonly ready: number })[] = [];
  const refused: RevisionReplayRefusal[] = [];
  let current: string | undefined; // the id whose revisions are being read
  let latest = 0; // its newest version, counting what the batch adds
  let newest: VersionedRecord<T> | undefined; // that version, once the batch adds it
  let ready = 0;

  for (const { revision, index } of received.map((revision, index) => ({ revision, index })).sort(byIdAndVersion)) {
    const { id, version, revisionId } = revision;
    const history = held(id);
    if (id !== current) {
      current = id;
      latest = history.length;
      newest = undefined;
      ready = 0;
    }
    if (version === latest + 1) {
      latest = version;
      newest = revision;
      ready = Math.max(ready, index);
      accepted.push({ revision, index, added: true, ready });
    } else if (version > latest) {
      refused.push({ reason: "gap", index, revisionId, detail: `${revisionId} at index ${index} needs version ${latest + 1} first` });
    } else if (isDeepStrictEqual(version > history.length ? newest : history[version - 1], revision)) {
      accepted.push({ revision, index, added: false, ready });
    } else {
      refused.push({ reason: "conflict", index, revisionId, detail: `${revisionId} at index ${index} differs from the revision already known` });
    }
  }
  if (refused.length > 0) return { refusal: refused.reduce((first, other) => other.index < first.index ? other : first) };

  return {
    additions: accepted.filter(({ added }) => added)
      .sort((a, b) => a.ready - b.ready || a.revision.version - b.revision.version)
      .map(({ revision }) => revision),
    outcomes: accepted.sort((a, b) => a.index - b.index)
      .map(({ revision: { id, version, revisionId }, added }) => ({ id, version, revisionId, outcome: added ? "added" : "repeated" })),
  };
}
