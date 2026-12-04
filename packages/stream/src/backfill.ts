/**
 * Backfill planning for streams with slots missing.
 *
 * A live feed leaves gaps, and a gap is not a request: it is one or more requests that must respect a batch
 * limit, a rate budget and the fact that a replayed event may duplicate a live one. This module plans the
 * requests and merges the replies; it performs no I/O, so the logic is testable without an endpoint.
 */

import { canonicalEventId, compareEvents, type EventOrderKey } from "./events.js";
import { normalizeSlotRanges, slotCount } from "./slot-ranges.js";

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

// This planner returns an eager array. Larger jobs must page their requested gaps.
const MAX_BACKFILL_BATCHES = 100_000;

export function missingSlotCount(gaps: SlotRange[]): number {
  let total = 0;
  for (const gap of normalizeSlotRanges(gaps)) {
    total += slotCount(gap);
    if (!Number.isSafeInteger(total)) throw new RangeError("slot count exceeds the safe integer domain");
  }
  return total;
}

export function planBackfill(gaps: SlotRange[], options: BackfillOptions = {}): BackfillBatch[] {
  const maxSlotsPerBatch = options.maxSlotsPerBatch ?? 500;
  if (!Number.isSafeInteger(maxSlotsPerBatch) || maxSlotsPerBatch < 1) {
    throw new RangeError("batch size must be a positive integer in the safe integer domain");
  }
  const normalized = normalizeSlotRanges(gaps);
  let count = 0;
  for (const gap of normalized) {
    count += Math.ceil(slotCount(gap) / maxSlotsPerBatch);
    if (count > MAX_BACKFILL_BATCHES) throw new RangeError("backfill batch plan exceeds " + MAX_BACKFILL_BATCHES + " batches");
  }
  const batches: BackfillBatch[] = [];
  for (const gap of normalized) {
    let from = gap.from;
    while (true) {
      const slots = Math.min(maxSlotsPerBatch, gap.to - from + 1);
      const to = from + (slots - 1);
      batches.push({ from, to, slots });
      if (to === gap.to) break;
      from = to + 1;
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
