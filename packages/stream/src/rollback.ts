import { canonicalEventId, compareEvents, type EventEnvelope } from "./events.js";

/**
 * Fork rollback for events seen on a non-finalized commitment.
 *
 * A processed or confirmed subscription can deliver events from a fork that the cluster later
 * abandons. When the stream reports a rollback to a slot, every event above that slot that was not
 * finalized may belong to the abandoned fork and is dropped; the replacement fork's events arrive
 * through the normal stream. Finalized events are never removed. A finalized event above the
 * rollback slot contradicts the notice, so it is kept and reported for investigation instead of
 * being treated as either safe or gone.
 *
 * One event is often observed more than once (a retry, or the same transaction seen at processed and
 * later at finalized, possibly in a different slot on another fork). Observations are grouped by
 * canonical event id and each id is decided once: it survives when any of its observations is
 * finalized or at or below the rollback slot, and only otherwise is it removed. So an id never
 * appears in both `kept` and `removed`, and a consumer that deletes stored events by the ids in
 * `removed` can never delete a finalized event.
 */

export type StreamCommitment = "processed" | "confirmed" | "finalized";

/** An envelope with the commitment level it was observed at. The envelope itself is unchanged. */
export interface CommittedEvent<T extends EventEnvelope = EventEnvelope> {
  event: T;
  commitment: StreamCommitment;
}

/** Events above `slot` that are not finalized are no longer valid; `slot` itself stays. */
export interface RollbackNotice {
  slot: number;
}

export interface RollbackResult<T extends EventEnvelope = EventEnvelope> {
  /** Events still valid after the rollback, one observation per event id, in replay order. */
  kept: CommittedEvent<T>[];
  /** Events whose every observation is non-finalized and above the rollback slot, one per id, in replay order. */
  removed: CommittedEvent<T>[];
  /** Finalized events above the rollback slot: kept, but in conflict with the notice. */
  finalizedAboveSlot: CommittedEvent<T>[];
}

function isCommitment(value: unknown): value is StreamCommitment {
  return value === "processed" || value === "confirmed" || value === "finalized";
}

function isOrdinal(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function commitmentRank(commitment: StreamCommitment): number {
  if (commitment === "finalized") return 2;
  if (commitment === "confirmed") return 1;
  return 0;
}

function compareCommitted(a: CommittedEvent, b: CommittedEvent): number {
  return compareEvents(a.event, b.event);
}

/** Picks one observation of an event: highest commitment, then earliest in replay order. */
function strongest<T extends EventEnvelope>(observations: readonly CommittedEvent<T>[]): CommittedEvent<T> {
  let best = observations[0]!;
  for (const candidate of observations.slice(1)) {
    const byRank = commitmentRank(candidate.commitment) - commitmentRank(best.commitment);
    if (byRank > 0 || (byRank === 0 && compareCommitted(candidate, best) < 0)) best = candidate;
  }
  return best;
}

/**
 * Applies a rollback notice to a set of observed events without mutating the input.
 *
 * Each event id is reported once, as its strongest observation (highest commitment, then replay
 * order). Output order is the shared replay order, so the result does not depend on delivery order;
 * only observations identical in id, commitment and replay key fall back to the first delivered.
 * Applying the same notice again to `kept` removes nothing and returns the same `kept`.
 * Throws on a malformed notice, slot or commitment, so a bad batch never reaches storage.
 */
export function applyRollback<T extends EventEnvelope>(
  events: readonly CommittedEvent<T>[],
  notice: RollbackNotice,
): RollbackResult<T> {
  if (!isOrdinal(notice.slot)) throw new RangeError("rollback slot must be a nonnegative safe integer");
  const tagged = events.map((observed) => {
    if (!isCommitment(observed.commitment)) {
      throw new RangeError("unknown commitment for event " + observed.event.id + ": " + String(observed.commitment));
    }
    if (!isOrdinal(observed.event.slot)) {
      throw new RangeError("event " + observed.event.id + " slot must be a nonnegative safe integer");
    }
    return { id: canonicalEventId(observed.event), observed };
  });
  // Stable sort by id: each id's observations become one adjacent run, still in delivery order.
  tagged.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const groups: CommittedEvent<T>[][] = [];
  for (let i = 0; i < tagged.length; i += 1) {
    if (i === 0 || tagged[i]!.id !== tagged[i - 1]!.id) groups.push([]);
    groups[groups.length - 1]!.push(tagged[i]!.observed);
  }
  const kept: CommittedEvent<T>[] = [];
  const removed: CommittedEvent<T>[] = [];
  const finalizedAboveSlot: CommittedEvent<T>[] = [];
  for (const group of groups) {
    const survivors = group.filter((o) => o.commitment === "finalized" || o.event.slot <= notice.slot);
    if (survivors.length === 0) {
      removed.push(strongest(group));
      continue;
    }
    const chosen = strongest(survivors);
    kept.push(chosen);
    if (chosen.commitment === "finalized" && chosen.event.slot > notice.slot) finalizedAboveSlot.push(chosen);
  }
  return {
    kept: kept.sort(compareCommitted),
    removed: removed.sort(compareCommitted),
    finalizedAboveSlot: finalizedAboveSlot.sort(compareCommitted),
  };
}
