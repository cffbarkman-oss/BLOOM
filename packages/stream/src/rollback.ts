import { compareEvents, type EventEnvelope } from "./events.js";

/**
 * Fork rollback for events seen on a non-finalized commitment.
 *
 * A processed or confirmed subscription can deliver events from a fork that the cluster later
 * abandons. When the stream reports a rollback to a slot, every event above that slot that was not
 * finalized may belong to the abandoned fork and is dropped; the replacement fork's events arrive
 * through the normal stream. Finalized events are never removed. A finalized event above the
 * rollback slot contradicts the notice, so it is kept and reported for investigation instead of
 * being treated as either safe or gone.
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
  /** Events still valid after the rollback, in replay order. */
  kept: CommittedEvent<T>[];
  /** Non-finalized events above the rollback slot, in replay order. */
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

function compareCommitted(a: CommittedEvent, b: CommittedEvent): number {
  return compareEvents(a.event, b.event);
}

/**
 * Applies a rollback notice to a set of observed events without mutating the input.
 *
 * Output order is the shared replay order, so the result does not depend on delivery order.
 * Applying the same notice again to `kept` removes nothing and returns the same `kept`.
 * Throws on a malformed notice, slot or commitment, so a bad batch never reaches storage.
 */
export function applyRollback<T extends EventEnvelope>(
  events: readonly CommittedEvent<T>[],
  notice: RollbackNotice,
): RollbackResult<T> {
  if (!isOrdinal(notice.slot)) throw new RangeError("rollback slot must be a nonnegative safe integer");
  const kept: CommittedEvent<T>[] = [];
  const removed: CommittedEvent<T>[] = [];
  const finalizedAboveSlot: CommittedEvent<T>[] = [];
  for (const observed of events) {
    if (!isCommitment(observed.commitment)) {
      throw new RangeError("unknown commitment for event " + observed.event.id + ": " + String(observed.commitment));
    }
    if (!isOrdinal(observed.event.slot)) {
      throw new RangeError("event " + observed.event.id + " slot must be a nonnegative safe integer");
    }
    if (observed.event.slot <= notice.slot) {
      kept.push(observed);
    } else if (observed.commitment === "finalized") {
      kept.push(observed);
      finalizedAboveSlot.push(observed);
    } else {
      removed.push(observed);
    }
  }
  return {
    kept: kept.sort(compareCommitted),
    removed: removed.sort(compareCommitted),
    finalizedAboveSlot: finalizedAboveSlot.sort(compareCommitted),
  };
}
