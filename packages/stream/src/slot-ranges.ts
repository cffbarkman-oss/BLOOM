import type { SlotRange } from "./backfill.js";

/** Use the same exact slot domain for planning and durable coverage. */
export function validateSlotRange(range: SlotRange): void {
  if (!Number.isSafeInteger(range.from) || !Number.isSafeInteger(range.to)) {
    throw new RangeError("slot range must use safe integers");
  }
  if (range.from < 0) throw new RangeError("slot range must not be negative");
  if (range.from > range.to) throw new RangeError("slot range must run from a lower to a higher slot");
}

/** The sorted union of inclusive ranges, without modifying the caller's ranges. */
export function normalizeSlotRanges(ranges: SlotRange[]): SlotRange[] {
  for (const range of ranges) validateSlotRange(range);
  const merged: SlotRange[] = [];
  for (const range of [...ranges].sort((a, b) => a.from - b.from)) {
    const last = merged[merged.length - 1];
    if (last !== undefined && range.from - last.to <= 1) last.to = Math.max(last.to, range.to);
    else merged.push({ from: range.from, to: range.to });
  }
  return merged;
}

export function slotCount(range: SlotRange): number {
  const slots = range.to - range.from + 1;
  if (!Number.isSafeInteger(slots)) throw new RangeError("slot count exceeds the safe integer domain");
  return slots;
}
