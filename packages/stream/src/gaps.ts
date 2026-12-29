/**
 * Live gap detection for the indexer stream.
 *
 * backfill.ts plans requests for gaps that are already known; this module finds them while a feed runs. Per
 * source it tracks the highest slot delivered and, when the transport numbers its messages, the last sequence
 * number of the current connection. A skipped slot, a skipped sequence number or a reconnect becomes a typed
 * gap record with its SlotRange. Open gaps feed planBackfill/runBackfill unchanged, and replies merge through
 * mergeBackfillWithConflicts, so the first accepted observation still wins.
 *
 * A gap is a request to check, not proof of lost data: a source can be quiet for a slot and a leader can skip
 * one. Backfill confirms a quiet range cheaply; treating an unchecked range as complete would show a false flat
 * line. So the detector errs toward reporting: a late or reordered event never closes a gap, only a completed
 * backfill (markFilled) does. A fully filled gap is dropped from memory (its counts stay), so a long-running feed
 * costs memory and time only for the gaps still open. No I/O, no clock.
 */

import type { EventSource } from "./events.js";
import { planBackfill, type BackfillBatch, type BackfillOptions, type SlotRange } from "./backfill.js";
import { normalizeSlotRanges, validateSlotRange } from "./slot-ranges.js";

export type GapReason = "slot-skip" | "sequence-skip" | "reconnect";

/** One delivered event or slot notification. An EventEnvelope satisfies it as is. */
export interface StreamObservation {
  source: EventSource;
  slot: number;
  /**
   * Transport message number on the current connection, one per message, in send order. Supply it only when
   * the transport guarantees that; it restarts after reconnect(). With contiguous numbers, a slot jump is a
   * quiet source rather than a gap.
   */
  sequence?: number;
}

/** Inclusive range of transport message numbers. */
export interface SequenceRange {
  from: number;
  to: number;
}

export interface StreamGap {
  /** Detection ordinal, unique per detector and increasing in detection order. */
  id: number;
  source: EventSource;
  reason: GapReason;
  /** Inclusive slots to re-read. */
  range: SlotRange;
  /** Message numbers that never arrived (sequence-skip only). */
  missingSequences?: SequenceRange;
  /** Slot of the observation that revealed the gap. */
  detectedAtSlot: number;
}

export type ObservationKind = "first" | "in-order" | "gap" | "late" | "reordered" | "duplicate";

export interface ObservationResult {
  kind: ObservationKind;
  /** Present when kind is "gap". */
  gap?: StreamGap;
}

/** One source's open ranges, ready for runBackfill(request.gaps, ...). */
export interface GapBackfillRequest {
  source: EventSource;
  gaps: SlotRange[];
  batches: BackfillBatch[];
}

export interface GapCounts {
  observations: number;
  /** Gap records created, by any reason. */
  detected: number;
  detectedByReason: Record<GapReason, number>;
  /** Gap records whose whole range a backfill has covered. */
  filled: number;
  /** detected - filled. */
  open: number;
  /** Older-slot (or missing-sequence) arrivals inside an open gap; they do not close it. */
  late: number;
  /** Older-slot arrivals outside every open gap. */
  reordered: number;
  /** Repeated or stale sequence numbers on the current connection. */
  duplicates: number;
  /** reconnect() calls plus inferred restarts (a stale sequence number carrying a newer slot). */
  reconnects: number;
}

export interface GapDetector {
  observe(observation: StreamObservation): ObservationResult;
  /** The source's connection dropped and was re-established; its next observation opens a reconnect gap. */
  reconnect(source: EventSource): void;
  /** Gap records not yet fully filled, in detection order, with their original ranges. */
  openGaps(source?: EventSource): StreamGap[];
  /** The source's still-unfilled slots, normalized. */
  openRanges(source: EventSource): SlotRange[];
  /** One request per source with unfilled slots, sorted by source name. */
  backfillRequests(options?: BackfillOptions): GapBackfillRequest[];
  /**
   * Record ranges that a backfill durably covered (for example BackfillProgress.toJSON() after runBackfill).
   * Returns the gap records that became fully filled by this call.
   */
  markFilled(source: EventSource, covered: SlotRange[]): StreamGap[];
  /** Totals over every source, or one source's own. A source never seen has zero observations: nothing was checked. */
  counts(source?: EventSource): GapCounts;
}

interface SourceCursor {
  highestSlot: number;
  /** Last sequence on the current connection and the slot it carried. */
  lastSequence?: { value: number; slot: number };
  connection: number;
  reconnected: boolean;
}

interface TrackedGap {
  gap: StreamGap;
  connection: number;
  unfilled: SlotRange[];
}

function isOrdinal(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function copyGap(gap: StreamGap): StreamGap {
  return {
    ...gap,
    range: { ...gap.range },
    ...(gap.missingSequences === undefined ? {} : { missingSequences: { ...gap.missingSequences } }),
  };
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function zeroCounts(): GapCounts {
  return {
    observations: 0,
    detected: 0,
    detectedByReason: { "slot-skip": 0, "sequence-skip": 0, reconnect: 0 },
    filled: 0,
    open: 0,
    late: 0,
    reordered: 0,
    duplicates: 0,
    reconnects: 0,
  };
}

/** Position of the first hole that ends at or after `slot`, found by halving. `holes` must be normalized. */
function firstEndingFrom(holes: readonly SlotRange[], slot: number): number {
  let low = 0;
  let high = holes.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (holes[middle].to < slot) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Inclusive ranges in `ranges` that `holes` does not cover. Both must already be normalized. */
function subtractRanges(ranges: readonly SlotRange[], holes: readonly SlotRange[]): SlotRange[] {
  const result: SlotRange[] = [];
  for (const range of ranges) {
    let from = range.from;
    for (let at = firstEndingFrom(holes, from); at < holes.length && holes[at].from <= range.to; at += 1) {
      const hole = holes[at];
      if (hole.from > from) result.push({ from, to: hole.from - 1 });
      if (hole.to >= range.to) {
        from = range.to + 1;
        break;
      }
      from = hole.to + 1;
    }
    if (from <= range.to) result.push({ from, to: range.to });
  }
  return result;
}

function inRanges(slot: number, ranges: SlotRange[]): boolean {
  return ranges.some((range) => range.from <= slot && slot <= range.to);
}

export function createGapDetector(): GapDetector {
  // Null-prototype records: a source named "__proto__" is an ordinary key and never reaches Object.prototype.
  const cursors: Partial<Record<EventSource, SourceCursor>> = Object.create(null);
  // Open gaps only, per source, in detection order. markFilled drops a gap once it is fully filled.
  const openBySource: Partial<Record<EventSource, TrackedGap[]>> = Object.create(null);
  const talliesBySource: Partial<Record<EventSource, GapCounts>> = Object.create(null);
  let nextId = 0;

  function tallyFor(source: EventSource): GapCounts {
    return talliesBySource[source] ??= zeroCounts();
  }

  function checkSource(source: unknown): asserts source is EventSource {
    if (typeof source !== "string" || source.length === 0) throw new TypeError("observation needs a named source");
  }

  function open(
    source: EventSource, cursor: SourceCursor, reason: GapReason, range: SlotRange,
    detectedAtSlot: number, missingSequences?: SequenceRange,
  ): StreamGap {
    validateSlotRange(range);
    const gap: StreamGap = {
      id: nextId,
      source,
      reason,
      range: { ...range },
      ...(missingSequences === undefined ? {} : { missingSequences }),
      detectedAtSlot,
    };
    const entry: TrackedGap = { gap, connection: cursor.connection, unfilled: [{ ...range }] };
    const perSource = openBySource[source];
    if (perSource === undefined) openBySource[source] = [entry];
    else perSource.push(entry);
    nextId += 1;
    const tally = tallyFor(source);
    tally.detected += 1;
    tally.detectedByReason[reason] += 1;
    tally.open += 1;
    return copyGap(gap);
  }

  function openFor(source: EventSource): TrackedGap[] {
    return openBySource[source] ?? [];
  }

  /** The current connection's open sequence-skip gaps that list `sequence` as missing. */
  function isMissingSequence(source: EventSource, cursor: SourceCursor, sequence: number): boolean {
    return openFor(source).some((entry) => entry.connection === cursor.connection
      && entry.gap.missingSequences !== undefined
      && entry.gap.missingSequences.from <= sequence && sequence <= entry.gap.missingSequences.to);
  }

  function openReconnectGap(source: EventSource, cursor: SourceCursor, slot: number, sequence?: number): StreamGap {
    // Neither the last slot before the drop nor the first slot after it is known to be complete.
    const range = { from: Math.min(cursor.highestSlot, slot), to: Math.max(cursor.highestSlot, slot) };
    cursor.highestSlot = Math.max(cursor.highestSlot, slot);
    if (sequence === undefined) delete cursor.lastSequence;
    else cursor.lastSequence = { value: sequence, slot };
    return open(source, cursor, "reconnect", range, slot);
  }

  function openRanges(source: EventSource): SlotRange[] {
    checkSource(source);
    return normalizeSlotRanges(openFor(source).flatMap((entry) => entry.unfilled));
  }

  return {
    observe(observation) {
      checkSource(observation.source);
      const { source, slot, sequence } = observation;
      if (!isOrdinal(slot)) throw new RangeError("slot must be a nonnegative safe integer");
      if (sequence !== undefined && !isOrdinal(sequence)) {
        throw new RangeError("sequence must be a nonnegative safe integer");
      }
      const tally = tallyFor(source);
      tally.observations += 1;
      const cursor = cursors[source];
      if (cursor === undefined) {
        cursors[source] = {
          highestSlot: slot,
          ...(sequence === undefined ? {} : { lastSequence: { value: sequence, slot } }),
          connection: 0,
          reconnected: false,
        };
        return { kind: "first" };
      }

      if (cursor.reconnected) {
        cursor.reconnected = false;
        return { kind: "gap", gap: openReconnectGap(source, cursor, slot, sequence) };
      }

      const last = cursor.lastSequence;
      if (sequence !== undefined && last !== undefined) {
        if (sequence <= last.value && slot > cursor.highestSlot) {
          // A passed sequence number carrying a newer slot contradicts the numbering: the transport restarted it
          // without a reconnect() call. Treat it as a reconnect, so the slots in between are re-read rather than
          // assumed complete.
          tally.reconnects += 1;
          cursor.connection += 1;
          return { kind: "gap", gap: openReconnectGap(source, cursor, slot, sequence) };
        }
        if (sequence <= last.value) {
          if (isMissingSequence(source, cursor, sequence)) {
            tally.late += 1;
            return { kind: "late" };
          }
          tally.duplicates += 1;
          return { kind: "duplicate" };
        }
        cursor.lastSequence = { value: sequence, slot };
        const previousHighest = cursor.highestSlot;
        cursor.highestSlot = Math.max(previousHighest, slot);
        if (sequence > last.value + 1) {
          // The lost messages were sent after the last numbered one and before this one.
          const range = { from: Math.min(last.slot, slot), to: Math.max(last.slot, slot) };
          const missing = { from: last.value + 1, to: sequence - 1 };
          return { kind: "gap", gap: open(source, cursor, "sequence-skip", range, slot, missing) };
        }
        // Contiguous numbering proves nothing was dropped in transport, so a slot jump is a quiet source.
        if (slot >= previousHighest) return { kind: "in-order" };
        tally.reordered += 1;
        return { kind: "reordered" };
      }
      if (sequence !== undefined) cursor.lastSequence = { value: sequence, slot };

      if (slot > cursor.highestSlot) {
        const from = cursor.highestSlot + 1;
        cursor.highestSlot = slot;
        if (slot > from) {
          return { kind: "gap", gap: open(source, cursor, "slot-skip", { from, to: slot - 1 }, slot) };
        }
        return { kind: "in-order" };
      }
      if (slot === cursor.highestSlot) return { kind: "in-order" };
      if (openFor(source).some((entry) => inRanges(slot, entry.unfilled))) {
        tally.late += 1;
        return { kind: "late" };
      }
      tally.reordered += 1;
      return { kind: "reordered" };
    },

    reconnect(source) {
      checkSource(source);
      tallyFor(source).reconnects += 1;
      const cursor = cursors[source];
      if (cursor === undefined) return;
      cursor.reconnected = true;
      cursor.connection += 1;
      delete cursor.lastSequence;
    },

    openGaps(source) {
      const entries = source === undefined
        ? Object.values(openBySource).flatMap((perSource) => perSource ?? []).sort((a, b) => a.gap.id - b.gap.id)
        : openFor(source);
      return entries.map((entry) => copyGap(entry.gap));
    },

    openRanges,

    backfillRequests(options = {}) {
      const sources = (Object.keys(openBySource) as EventSource[]).sort(compareText);
      return sources.map((source) => {
        const gaps = openRanges(source);
        return { source, gaps, batches: planBackfill(gaps, options) };
      });
    },

    markFilled(source, covered) {
      checkSource(source);
      const normalized = normalizeSlotRanges(covered);
      const filled: StreamGap[] = [];
      const entries = openFor(source);
      for (const entry of entries) {
        entry.unfilled = subtractRanges(entry.unfilled, normalized);
        if (entry.unfilled.length === 0) {
          const tally = tallyFor(source);
          tally.filled += 1;
          tally.open -= 1;
          filled.push(copyGap(entry.gap));
        }
      }
      if (filled.length > 0) {
        const remaining = entries.filter((entry) => entry.unfilled.length > 0);
        if (remaining.length === 0) delete openBySource[source];
        else openBySource[source] = remaining;
      }
      return filled;
    },

    counts(source) {
      if (source !== undefined) checkSource(source);
      const total = zeroCounts();
      for (const tally of source === undefined ? Object.values(talliesBySource) : [talliesBySource[source]]) {
        if (tally === undefined) continue;
        const { detectedByReason, ...plain } = tally;
        for (const key of Object.keys(plain) as Array<keyof typeof plain>) total[key] += plain[key];
        for (const reason of Object.keys(detectedByReason) as GapReason[]) {
          total.detectedByReason[reason] += detectedByReason[reason];
        }
      }
      return total;
    },
  };
}
