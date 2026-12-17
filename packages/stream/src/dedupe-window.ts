/**
 * Bounded, rollback-aware dedupe window for live delivery.
 *
 * dedupe() in events.ts removes repeats inside one batch. A live feed has no batch boundary: a websocket
 * reconnect replays the last messages, and a backfill reply overlaps what the live subscription already
 * delivered, so the same transaction event arrives twice across calls. This window drops those repeats as they
 * arrive, with memory bounded by slot and by entry count.
 *
 * Key. One event occurrence is (signature, instruction index), and the index is an ordinal per source and kind
 * (EventEnvelope.index), so the key is eventId(signature, index, source, kind). A bare signature:index key would
 * drop a distinct event, for example a trade and a fee claim that are both ordinal 0 in one transaction. A
 * legacy id (signature:index) and the canonical id of one occurrence share a single key here.
 *
 * Decisions, one per observed event, and never a silent default:
 *
 *   admitted       first sighting; deliver it downstream. The window now remembers its key and slot.
 *   duplicate      the key is remembered at the same slot; drop it. Counted.
 *   slot-conflict  the key is remembered at another slot (a fork moved the transaction, or a source disagrees);
 *                  dropped like a duplicate so the first sighting still wins, but counted and reported apart so
 *                  the host can reconcile it through applyRollback or the commitment tracker.
 *   unknown        the key is not remembered and its slot is below the window floor, where memory was given up
 *                  (the slot horizon, or an eviction for capacity). The window cannot tell a new event from a
 *                  repeat here, so "unknown" never means new. The host routes it through its idempotent store (dedupe and
 *                  mergeBackfill both keep the first occurrence).
 *   refused        validateEvent rejected the event; nothing is remembered.
 *
 * Bounds. The horizon keeps keys whose slot is at least highestSlot - horizonSlots, where highestSlot is the
 * highest admitted slot. At most maxEntries keys are held. Eviction order is fixed: lowest slot first, then
 * earliest admission, whatever the cause. Because the lowest slots always go first,
 * every key admitted at or above floorSlot() and not cleared by a rollback is still held, so "absent and at or
 * above the floor" proves a first sighting. Size the window for the busiest horizon; capacity evictions are
 * counted so an undersized window is visible rather than silent.
 *
 * Rollback. A RollbackNotice for slot s (the type applyRollback takes) clears every key above s, so the
 * replacement fork's events, and re-deliveries of the abandoned ones, are admitted again. Slots above s are then
 * known to hold nothing valid, so the floor drops to at most s + 1; slots at or below s stay as they were. The
 * window does not see commitment: a finalized event above s is cleared here too and re-delivered, and
 * applyRollback and storage decide what it means. The window filters delivery; it is not a finality authority.
 *
 * Process memory only; no I/O, no clock, no network. A rollback costs O(held keys); every other call costs
 * O(log held keys) plus a pop for each evicted key.
 */

import { eventId, validateEvent, type EventEnvelope, type EventError } from "./events.js";
import type { RollbackNotice } from "./rollback.js";

export interface DedupeWindowPolicy {
  /** Slots behind the highest admitted slot that stay remembered. A nonnegative safe integer. */
  horizonSlots: number;
  /** Most keys held at once. A positive safe integer. */
  maxEntries: number;
}

/** Why a key left the window. */
export type DedupeEvictionCause = "horizon" | "capacity" | "rollback";

export interface DedupeEviction {
  key: string;
  slot: number;
  cause: DedupeEvictionCause;
}

/** A remembered key and the slot of its first sighting. */
export interface DedupeEntry {
  key: string;
  slot: number;
}

/** Which bound made the window give up memory for the event's slot. */
export type DedupeUnknownReason = "older-than-horizon" | "evicted-for-capacity";

export type DedupeDecision =
  | {
    status: "admitted";
    key: string;
    slot: number;
    /** Keys this admission pushed out, in eviction order; this may include the admitted key itself. */
    evicted: readonly DedupeEviction[];
  }
  | { status: "duplicate"; key: string; slot: number; firstSlot: number }
  | { status: "slot-conflict"; key: string; slot: number; firstSlot: number }
  | { status: "unknown"; key: string; slot: number; reason: DedupeUnknownReason; floorSlot: number }
  | { status: "refused"; errors: EventError[] };

export interface DedupeRollback {
  /** Keys above the rollback slot, removed in eviction order. */
  cleared: DedupeEviction[];
  /** Floor after the rollback. */
  floorSlot: number;
}

export interface DedupeCounts {
  /** Every observe() call, refused ones included. */
  observed: number;
  admitted: number;
  /** Repeats at the remembered slot, dropped. */
  duplicates: number;
  /** Repeats at another slot, dropped and reported. */
  slotConflicts: number;
  /** Not remembered and below the floor: undecidable here, handed back to the host. */
  unknown: number;
  unknownByReason: Record<DedupeUnknownReason, number>;
  refused: number;
  evictedByHorizon: number;
  evictedByCapacity: number;
  clearedByRollback: number;
  /** Keys held now; never above maxEntries. */
  held: number;
}

export interface DedupeWindow {
  observe(event: EventEnvelope): DedupeDecision;
  rollback(notice: RollbackNotice): DedupeRollback;
  /** Held keys in eviction order (lowest slot, then earliest admission). A copy. */
  remembered(): DedupeEntry[];
  /** Lowest slot at which an absent key still proves a first sighting. */
  floorSlot(): number;
  /** Highest admitted slot still in force, or undefined before the first admission. */
  highestSlot(): number | undefined;
  counts(): DedupeCounts;
}

interface HeldKey {
  key: string;
  slot: number;
  /** Admission ordinal: the tie-break inside one slot. */
  seq: number;
}

const NO_EVICTIONS: readonly DedupeEviction[] = Object.freeze([]);

function isOrdinal(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function checkPolicy(policy: DedupeWindowPolicy): void {
  if (!isOrdinal(policy.horizonSlots)) {
    throw new RangeError("horizonSlots must be a nonnegative safe integer, got " + String(policy.horizonSlots));
  }
  if (!isOrdinal(policy.maxEntries) || policy.maxEntries === 0) {
    throw new RangeError("maxEntries must be a positive safe integer, got " + String(policy.maxEntries));
  }
}

function before(a: HeldKey, b: HeldKey): boolean {
  return a.slot < b.slot || (a.slot === b.slot && a.seq < b.seq);
}

/** Binary min-heap on (slot, seq), so the next key to evict is always at index 0. */
function siftUp(heap: HeldKey[], start: number): void {
  let i = start;
  const item = heap[i]!;
  while (i > 0) {
    const parent = (i - 1) >> 1;
    if (!before(item, heap[parent]!)) break;
    heap[i] = heap[parent]!;
    i = parent;
  }
  heap[i] = item;
}

function siftDown(heap: HeldKey[], start: number): void {
  let i = start;
  const item = heap[i]!;
  const n = heap.length;
  for (;;) {
    const left = 2 * i + 1;
    if (left >= n) break;
    const right = left + 1;
    const child = right < n && before(heap[right]!, heap[left]!) ? right : left;
    if (!before(heap[child]!, item)) break;
    heap[i] = heap[child]!;
    i = child;
  }
  heap[i] = item;
}

function popMin(heap: HeldKey[]): HeldKey {
  const top = heap[0]!;
  const last = heap.pop()!;
  if (heap.length > 0) {
    heap[0] = last;
    siftDown(heap, 0);
  }
  return top;
}

export function createDedupeWindow(policy: DedupeWindowPolicy): DedupeWindow {
  checkPolicy(policy);
  const { horizonSlots, maxEntries } = policy;
  // Null-prototype record: no key can reach Object.prototype.
  const byKey: Record<string, HeldKey> = Object.create(null);
  let heap: HeldKey[] = [];
  let seq = 0;
  let highest: number | undefined;
  // Slots below either floor are slots where memory was given up. Each only rises, except on a rollback.
  let horizonFloor = 0;
  let capacityFloor = 0;
  const tally: DedupeCounts = {
    observed: 0,
    admitted: 0,
    duplicates: 0,
    slotConflicts: 0,
    unknown: 0,
    unknownByReason: { "older-than-horizon": 0, "evicted-for-capacity": 0 },
    refused: 0,
    evictedByHorizon: 0,
    evictedByCapacity: 0,
    clearedByRollback: 0,
    held: 0,
  };

  function release(item: HeldKey, cause: DedupeEvictionCause): DedupeEviction {
    delete byKey[item.key];
    tally.held -= 1;
    if (cause === "horizon") tally.evictedByHorizon += 1;
    else if (cause === "capacity") tally.evictedByCapacity += 1;
    else tally.clearedByRollback += 1;
    return { key: item.key, slot: item.slot, cause };
  }

  function admit(key: string, slot: number): DedupeEviction[] | undefined {
    let evicted: DedupeEviction[] | undefined;
    if (highest === undefined || slot > highest) {
      highest = slot;
      horizonFloor = Math.max(horizonFloor, slot - horizonSlots);
      while (heap.length > 0 && heap[0]!.slot < horizonFloor) {
        (evicted ??= []).push(release(popMin(heap), "horizon"));
      }
    }
    const item: HeldKey = { key, slot, seq };
    seq += 1;
    byKey[key] = item;
    heap.push(item);
    siftUp(heap, heap.length - 1);
    tally.held += 1;
    tally.admitted += 1;
    while (heap.length > maxEntries) {
      const gone = popMin(heap);
      capacityFloor = Math.max(capacityFloor, gone.slot + 1);
      (evicted ??= []).push(release(gone, "capacity"));
    }
    return evicted;
  }

  return {
    observe(event) {
      tally.observed += 1;
      if (typeof event !== "object" || event === null || typeof event.signature !== "string") {
        tally.refused += 1;
        return { status: "refused", errors: [{ code: "empty-signature", message: "an event needs a signature" }] };
      }
      const errors = validateEvent(event);
      if (errors.length > 0) {
        tally.refused += 1;
        return { status: "refused", errors };
      }
      const { slot } = event;
      const key = eventId(event.signature, event.index, event.source, event.kind);
      const held = byKey[key];
      if (held !== undefined) {
        if (held.slot === slot) {
          tally.duplicates += 1;
          return { status: "duplicate", key, slot, firstSlot: held.slot };
        }
        tally.slotConflicts += 1;
        return { status: "slot-conflict", key, slot, firstSlot: held.slot };
      }
      const floor = Math.max(horizonFloor, capacityFloor);
      if (slot < floor) {
        const reason: DedupeUnknownReason = slot < horizonFloor ? "older-than-horizon" : "evicted-for-capacity";
        tally.unknown += 1;
        tally.unknownByReason[reason] += 1;
        return { status: "unknown", key, slot, reason, floorSlot: floor };
      }
      const evicted = admit(key, slot);
      return { status: "admitted", key, slot, evicted: evicted ?? NO_EVICTIONS };
    },

    rollback(notice) {
      if (typeof notice !== "object" || notice === null || !isOrdinal(notice.slot)) {
        throw new RangeError("rollback slot must be a nonnegative safe integer");
      }
      const { slot } = notice;
      const stays: HeldKey[] = [];
      const gone: HeldKey[] = [];
      for (const item of heap) (item.slot > slot ? gone : stays).push(item);
      const cleared = gone.sort((a, b) => (before(a, b) ? -1 : 1)).map((item) => release(item, "rollback"));
      if (gone.length > 0) {
        heap = stays;
        for (let i = (heap.length >> 1) - 1; i >= 0; i -= 1) siftDown(heap, i);
      }
      // Nothing above the rollback slot is valid any more, so those slots are known to be empty.
      if (highest !== undefined && slot < highest) highest = slot;
      horizonFloor = Math.min(horizonFloor, slot + 1);
      capacityFloor = Math.min(capacityFloor, slot + 1);
      return { cleared, floorSlot: Math.max(horizonFloor, capacityFloor) };
    },

    remembered() {
      return [...heap].sort((a, b) => (before(a, b) ? -1 : 1)).map((item) => ({ key: item.key, slot: item.slot }));
    },

    floorSlot() {
      return Math.max(horizonFloor, capacityFloor);
    },

    highestSlot() {
      return highest;
    },

    counts() {
      return { ...tally, unknownByReason: { ...tally.unknownByReason } };
    },
  };
}
