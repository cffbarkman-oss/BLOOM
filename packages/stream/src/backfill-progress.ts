/**
 * Which backfill batches are done, so a restart does not replay them all.
 *
 * Completed slot ranges are kept merged and inclusive. A batch is remaining unless its whole range is already
 * covered, which is the conservative direction: redoing part of a batch is cheaper than pretending a gap is
 * closed.
 */

import type { SlotRange } from "./backfill.js";
import { normalizeSlotRanges, slotCount, validateSlotRange } from "./slot-ranges.js";

export class BackfillProgress {
  /** Always the output of `normalizeSlotRanges`: sorted, disjoint and never adjacent. `isCovered` relies on it. */
  private ranges: SlotRange[] = [];

  /** Merges the range in place. Ranges it does not touch are neither copied nor sorted again. */
  markDone(range: SlotRange): void {
    const { from, to } = validateSlotRange(range);
    // Only the last range starting at or before `from` can touch it from below. Earlier ones end sooner.
    let first = this.startedBy(from);
    if (first > 0 && this.ranges[first - 1].to >= from - 1) first -= 1;
    const end = this.startedBy(to + 1);
    const merged = first === end
      ? { from, to }
      : { from: Math.min(from, this.ranges[first].from), to: Math.max(to, this.ranges[end - 1].to) };
    this.ranges.splice(first, end - first, merged);
  }

  isCovered(range: SlotRange): boolean {
    const { from, to } = validateSlotRange(range);
    // Only the last done range starting at or before `from` can hold it.
    const started = this.startedBy(from);
    return started > 0 && to <= this.ranges[started - 1].to;
  }

  /** The number of done ranges that start at or before `slot`, found by halving. */
  private startedBy(slot: number): number {
    let low = 0;
    let high = this.ranges.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.ranges[middle].from <= slot) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  remaining(batches: SlotRange[]): SlotRange[] {
    // Keep partially covered batches as before, but remove overlap between
    // pending batches without combining them into larger requests.
    const pending = batches.filter((batch) => !this.isCovered(batch)).sort((a, b) => a.from - b.from);
    const result: SlotRange[] = [];
    let through: number | undefined;
    for (const batch of pending) {
      if (through !== undefined && batch.to <= through) continue;
      const from = through !== undefined && batch.from <= through ? through + 1 : batch.from;
      const trimmed = { ...batch, from };
      if (from !== batch.from && "slots" in trimmed) trimmed.slots = slotCount(trimmed);
      result.push(trimmed);
      through = batch.to;
    }
    return result;
  }

  toJSON(): SlotRange[] {
    return this.ranges.map((range) => ({ ...range }));
  }

  /** The checkpoint as it will read once `range` is done. Nothing is marked done here, and the copy is the caller's. */
  toJSONWith(range: SlotRange): SlotRange[] {
    const next = new BackfillProgress();
    next.ranges = this.toJSON();
    next.markDone(range);
    return next.ranges;
  }

  /**
   * Restores from untrusted stored data and skips entries that are not valid ranges. The entries may overlap and
   * come in any order, so a saved checkpoint followed by the ranges appended to it since is read as it is.
   */
  static fromJSON(value: unknown): BackfillProgress {
    const progress = new BackfillProgress();
    if (!Array.isArray(value)) return progress;
    const valid: SlotRange[] = [];
    for (const entry of value) {
      try { valid.push(validateSlotRange(entry)); } catch { /* skip corrupt range */ }
    }
    // Merge once for the whole checkpoint. Merging after every entry re-sorts all earlier ranges each time.
    progress.ranges = normalizeSlotRanges(valid);
    return progress;
  }
}
