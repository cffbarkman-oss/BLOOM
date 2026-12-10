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
  private ranges: SlotRange[] = [];

  markDone(range: SlotRange): void {
    this.ranges = normalizeSlotRanges([...this.ranges, range]);
  }

  isCovered(range: SlotRange): boolean {
    validateSlotRange(range);
    return this.ranges.some((done) => done.from <= range.from && range.to <= done.to);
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
    for (const entry of value) {
      if (typeof entry !== "object" || entry === null) continue;
      const row = entry as { from?: unknown; to?: unknown };
      if (typeof row.from !== "number" || typeof row.to !== "number") continue;
      try { progress.markDone({ from: row.from, to: row.to }); } catch { /* skip corrupt range */ }
    }
    return progress;
  }
}
