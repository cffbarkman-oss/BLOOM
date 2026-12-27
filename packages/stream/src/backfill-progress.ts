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

  markDone(range: SlotRange): void {
    this.ranges = normalizeSlotRanges([...this.ranges, range]);
  }

  isCovered(range: SlotRange): boolean {
    const { from, to } = validateSlotRange(range);
    // Only the last done range starting at or before `from` can hold it, so find that one by halving.
    let low = 0;
    let high = this.ranges.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.ranges[middle].from <= from) low = middle + 1;
      else high = middle;
    }
    return low > 0 && to <= this.ranges[low - 1].to;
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

  /** Restores from untrusted stored data, skipping entries that are not valid ranges. */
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
