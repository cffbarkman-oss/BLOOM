import type { SlotRange } from "./backfill.js";

/**
 * Use the same exact slot domain for planning and durable coverage: an inclusive range of non-negative safe
 * integer slots that runs from a lower to a higher (or the same) slot. A null or non-object range is a
 * TypeError, and bounds outside that domain are a RangeError. Nothing is coerced.
 *
 * Each bound is read exactly once, and the checked copy is returned, so a caller that uses the result counts
 * or merges exactly the values that passed the check, even if the input has getters or changes later.
 */
export function validateSlotRange(range: SlotRange): SlotRange {
  if (typeof range !== "object" || range === null) throw new TypeError("slot range must be an object");
  const checked = { from: range.from, to: range.to };
  if (!Number.isSafeInteger(checked.from) || !Number.isSafeInteger(checked.to)) {
    throw new RangeError("slot range must use safe integers");
  }
  if (checked.from < 0) throw new RangeError("slot range must not be negative");
  if (checked.from > checked.to) throw new RangeError("slot range must run from a lower to a higher slot");
  return checked;
}

/**
 * The sorted union of inclusive ranges, without modifying the caller's ranges. `ranges` must be a real,
 * dense array: a non-array (including iterables such as a Set) or an array with a hole is a TypeError, never
 * read as some other list.
 */
export function normalizeSlotRanges(ranges: SlotRange[]): SlotRange[] {
  if (!Array.isArray(ranges)) throw new TypeError("slot ranges must be an array");
  const length = ranges.length;
  const copies: SlotRange[] = [];
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(ranges, index)) throw new TypeError(`slot ranges must not be sparse (hole at index ${index})`);
    copies.push(validateSlotRange(ranges[index]));
  }
  // The copies are owned here, so sorting and widening them in place cannot reach the caller's objects.
  copies.sort((a, b) => a.from - b.from);
  const merged: SlotRange[] = [];
  for (const range of copies) {
    const last = merged[merged.length - 1];
    if (last !== undefined && range.from - last.to <= 1) last.to = Math.max(last.to, range.to);
    else merged.push(range);
  }
  return merged;
}

/** The number of slots in an inclusive range. Refuses every range `validateSlotRange` refuses. */
export function slotCount(range: SlotRange): number {
  const { from, to } = validateSlotRange(range);
  const slots = to - from + 1;
  if (!Number.isSafeInteger(slots)) throw new RangeError("slot count exceeds the safe integer domain");
  return slots;
}
