/**
 * Which backfill batches are done, so a restart does not replay them all.
 *
 * Completed slot ranges are kept merged and inclusive. A batch is remaining unless its whole range is already
 * covered, which is the conservative direction: redoing part of a batch is cheaper than pretending a gap is
 * closed.
 */

import type { SlotRange } from "./backfill.js";

function validate(range: SlotRange): void {
  if (!Number.isInteger(range.from) || !Number.isInteger(range.to)) throw new Error("slot range must use integers");
  if (range.from < 0) throw new Error("slot range must not be negative");
  if (range.from > range.to) throw new Error("slot range must run from a lower to a higher slot");
}

export class BackfillProgress {
  private ranges: SlotRange[] = [];

  markDone(range: SlotRange): void {
    validate(range);
    this.ranges.push({ from: range.from, to: range.to });
    this.ranges.sort((a, b) => a.from - b.from);
    const merged: SlotRange[] = [];
    for (const current of this.ranges) {
      const last = merged[merged.length - 1];
      if (last !== undefined && current.from <= last.to + 1) last.to = Math.max(last.to, current.to);
      else merged.push({ ...current });
    }
    this.ranges = merged;
  }

  isCovered(range: SlotRange): boolean {
    validate(range);
    return this.ranges.some((done) => done.from <= range.from && range.to <= done.to);
  }

  remaining(batches: SlotRange[]): SlotRange[] {
    return batches.filter((batch) => !this.isCovered(batch)).map((batch) => ({ ...batch }));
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
