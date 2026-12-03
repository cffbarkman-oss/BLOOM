/**
 * Backfill planning for streams with slots missing.
 *
 * A live feed leaves gaps, and a gap is not a request: it is one or more requests that must respect a batch
 * limit, a rate budget and the fact that a replayed event may duplicate a live one. This module plans the
 * requests and merges the replies; it performs no I/O, so the logic is testable without an endpoint.
 */

import { canonicalEventId, compareEvents, type EventOrderKey } from "./events.js";

export interface SlotRange {
  /** Inclusive first slot. */
  from: number;
  /** Inclusive last slot. */
  to: number;
}

export interface BackfillBatch extends SlotRange {
  slots: number;
}

export interface BackfillOptions {
  /** Maximum slots per request. Default 500. */
  maxSlotsPerBatch?: number;
}

function validateRange(range: SlotRange): void {
  if (!Number.isInteger(range.from) || !Number.isInteger(range.to)) throw new Error("slot range must use integers");
  if (range.from < 0) throw new Error("slot range must not be negative");
  if (range.from > range.to) throw new Error("slot range must run from a lower to a higher slot");
}

export function missingSlotCount(gaps: SlotRange[]): number {
  let total = 0;
  for (const gap of gaps) { validateRange(gap); total += gap.to - gap.from + 1; }
  return total;
}

export function planBackfill(gaps: SlotRange[], options: BackfillOptions = {}): BackfillBatch[] {
  const maxSlotsPerBatch = options.maxSlotsPerBatch ?? 500;
  if (!Number.isInteger(maxSlotsPerBatch) || maxSlotsPerBatch < 1) throw new Error("batch size must be a positive integer");
  const batches: BackfillBatch[] = [];
  for (const gap of [...gaps].sort((a, b) => a.from - b.from)) {
    validateRange(gap);
    for (let from = gap.from; from <= gap.to; from += maxSlotsPerBatch) {
      const to = Math.min(gap.to, from + maxSlotsPerBatch - 1);
      batches.push({ from, to, slots: to - from + 1 });
    }
  }
  return batches;
}

/** Merges replayed events into the live set: duplicates collapse and the result uses replay order. */
export function mergeBackfill<T>(live: EventEnvelopeLike<T>[], backfilled: EventEnvelopeLike<T>[]): EventEnvelopeLike<T>[] {
  const byId = new Map<string, EventEnvelopeLike<T>>();
  for (const event of [...live, ...backfilled]) {
    const id = canonicalEventId(event);
    byId.set(id, id === event.id ? event : { ...event, id });
  }
  return [...byId.values()].sort(compareEvents);
}

export interface EventEnvelopeLike<T = unknown> extends EventOrderKey {
  payload: T;
}
