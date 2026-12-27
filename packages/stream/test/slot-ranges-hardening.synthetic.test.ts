import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { missingSlotCount, planBackfill, type BackfillBatch, type SlotRange } from "../src/backfill.js";
import { BackfillProgress } from "../src/backfill-progress.js";
import { normalizeSlotRanges, slotCount, validateSlotRange } from "../src/slot-ranges.js";

// Synthetic slot numbers only. Property runs use a fixed seed, so every run checks the same cases.
const SEED = 20261220;

const asRange = (value: unknown): SlotRange => value as SlotRange;
const asRanges = (value: unknown): SlotRange[] => value as SlotRange[];

function refuses(run: () => unknown, kind: typeof RangeError | typeof TypeError, message: RegExp, label: string): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof kind, `${label}: expected ${kind.name}, got ${String(error)}`);
    assert.match(error.message, message, label);
    return true;
  });
}

/** A range whose bounds report `first` on their first read and `later` on every read after it. */
function shiftingRange(first: SlotRange, later: SlotRange): { range: SlotRange; reads: { from: number; to: number } } {
  const reads = { from: 0, to: 0 };
  const range = {
    get from() {
      reads.from += 1;
      return reads.from === 1 ? first.from : later.from;
    },
    get to() {
      reads.to += 1;
      return reads.to === 1 ? first.to : later.to;
    },
  };
  return { range, reads };
}

test("slotCount refuses inverted, negative and fractional ranges instead of counting them", () => {
  // Trailing numbers show what origin/main returned when slotCount skipped validation.
  const refused: Array<[string, unknown, RegExp]> = [
    ["inverted", { from: 10, to: 5 }, /must run from a lower to a higher slot/], // -4
    ["negative start", { from: -5, to: 5 }, /must not be negative/], // 11
    ["wholly negative", { from: -1, to: -1 }, /must not be negative/], // 1
    ["fractional bounds", { from: 1.5, to: 3.5 }, /must use safe integers/], // 3
    ["fractional end", { from: 0, to: 2.5 }, /must use safe integers/],
    ["numeric strings", { from: "1", to: "3" }, /must use safe integers/], // 3
    ["bigint bounds", { from: 1n, to: 3n }, /must use safe integers/],
    ["unsafe end", { from: 0, to: Number.MAX_SAFE_INTEGER + 1 }, /must use safe integers/],
    ["NaN start", { from: Number.NaN, to: 1 }, /must use safe integers/],
    ["infinite end", { from: 0, to: Number.POSITIVE_INFINITY }, /must use safe integers/],
    ["missing end", { from: 0 }, /must use safe integers/],
    ["empty object", {}, /must use safe integers/],
    ["tuple", [0, 5], /must use safe integers/],
  ];
  for (const [label, range, message] of refused) {
    refuses(() => slotCount(asRange(range)), RangeError, message, label);
  }
});

test("slotCount still counts every valid inclusive range up to the safe integer limit", () => {
  assert.equal(slotCount({ from: 0, to: 0 }), 1);
  assert.equal(slotCount({ from: 5, to: 9 }), 5);
  assert.equal(slotCount({ from: 1, to: Number.MAX_SAFE_INTEGER }), Number.MAX_SAFE_INTEGER);
  assert.equal(slotCount({ from: Number.MAX_SAFE_INTEGER, to: Number.MAX_SAFE_INTEGER }), 1);
  // The whole domain holds one slot more than the largest safe integer, so its count is refused.
  refuses(() => slotCount({ from: 0, to: Number.MAX_SAFE_INTEGER }), RangeError, /slot count exceeds/, "whole domain");
  // A batch counts its own bounds; a stale `slots` field on it is ignored.
  assert.equal(slotCount({ from: 3, to: 7, slots: 999 } as SlotRange), 5);
});

test("slotCount matches the inclusive width for every ordered pair and refuses every inverted pair", () => {
  fc.assert(fc.property(fc.maxSafeNat(), fc.maxSafeNat(), (a, b) => {
    const low = Math.min(a, b);
    const high = Math.max(a, b);
    const width = high - low + 1;
    if (Number.isSafeInteger(width)) assert.equal(slotCount({ from: low, to: high }), width);
    else refuses(() => slotCount({ from: low, to: high }), RangeError, /slot count exceeds/, "overflow");
    if (low !== high) refuses(() => slotCount({ from: high, to: low }), RangeError, /lower to a higher/, "inverted");
    refuses(() => slotCount({ from: -1 - low, to: high }), RangeError, /negative|safe integers/, "negative");
  }), { seed: SEED, numRuns: 300 });
});

test("validateSlotRange rejects null and non-object ranges with a TypeError", () => {
  const notObjects: Array<[string, unknown]> = [
    ["null", null],
    ["undefined", undefined],
    ["number", 5],
    ["string", "0-5"],
    ["boolean", true],
    ["symbol", Symbol("range")],
    ["bigint", 5n],
    ["function", Object.assign(() => undefined, { from: 0, to: 1 })],
  ];
  for (const [label, value] of notObjects) {
    refuses(() => validateSlotRange(asRange(value)), TypeError, /slot range must be an object/, label);
    refuses(() => slotCount(asRange(value)), TypeError, /slot range must be an object/, "slotCount " + label);
  }
});

test("validateSlotRange returns an owned copy of exactly the bounds it checked", () => {
  const input = { from: 2, to: 4, slots: 3 };
  const checked = validateSlotRange(input);
  assert.deepEqual(checked, { from: 2, to: 4 });
  assert.notEqual(checked, input);
  assert.deepEqual(input, { from: 2, to: 4, slots: 3 });
});

test("a bound that changes between reads cannot slip past the check", () => {
  // Any second read of either bound would see an inverted and negative range.
  const first = { from: 0, to: 5 };
  const later = { from: 10, to: -1 };

  const validated = shiftingRange(first, later);
  assert.deepEqual(validateSlotRange(validated.range), first);
  assert.deepEqual(validated.reads, { from: 1, to: 1 });

  const counted = shiftingRange(first, later);
  assert.equal(slotCount(counted.range), 6);
  assert.deepEqual(counted.reads, { from: 1, to: 1 });

  const merged = shiftingRange(first, later);
  assert.deepEqual(normalizeSlotRanges([merged.range]), [first]);
  assert.deepEqual(merged.reads, { from: 1, to: 1 });
});

test("normalizeSlotRanges rejects non-array and sparse lists with a TypeError", () => {
  const range = { from: 1, to: 2 };
  const notArrays: Array<[string, unknown]> = [
    ["null", null],
    ["undefined", undefined],
    ["plain object", {}],
    ["single range", range],
    ["array-like", { length: 1, 0: range }],
    ["string", "12"],
    ["set", new Set([range])],
    ["generator", (function* () { yield range; })()],
    ["typed array", new Uint32Array([1, 2])],
  ];
  for (const [label, value] of notArrays) {
    refuses(() => normalizeSlotRanges(asRanges(value)), TypeError, /slot ranges must be an array/, label);
  }

  const longer = [range];
  longer.length = 3;
  const deleted = [range, range];
  delete deleted[0];
  // The prototype fills the hole for `in` and iteration, but it is not the caller's own entry.
  const inherited = asRanges([range, , range]);
  Object.setPrototypeOf(inherited, Object.assign(Object.create(Array.prototype), { 1: range }));
  assert.equal(1 in inherited, true);
  const sparse: Array<[string, unknown, number]> = [
    ["literal hole", [range, , range], 1],
    ["unfilled array", new Array(2), 0],
    ["length grown", longer, 1],
    ["deleted entry", deleted, 0],
    ["inherited entry", inherited, 1],
  ];
  for (const [label, value, hole] of sparse) {
    refuses(() => normalizeSlotRanges(asRanges(value)), TypeError, new RegExp(`must not be sparse \\(hole at index ${hole}\\)`), label);
  }

  // A dense list that holds a missing range is refused per entry, not as a hole.
  refuses(() => normalizeSlotRanges(asRanges([range, undefined])), TypeError, /slot range must be an object/, "undefined entry");
  refuses(() => normalizeSlotRanges(asRanges([null, range])), TypeError, /slot range must be an object/, "null entry");
  refuses(() => normalizeSlotRanges([range, { from: 4, to: 3 }]), RangeError, /lower to a higher/, "inverted entry");
});

test("normalizeSlotRanges matches a brute-force slot union and leaves its input untouched", () => {
  const top = 60;
  fc.assert(fc.property(fc.array(fc.tuple(fc.nat(top), fc.nat(top)), { maxLength: 12 }), (pairs) => {
    const input = pairs.map(([a, b]) => ({ from: Math.min(a, b), to: Math.max(a, b) }));
    const before = input.map((range) => ({ ...range }));
    const merged = normalizeSlotRanges(input);
    assert.deepEqual(input, before);

    const covered: boolean[] = Array.from({ length: top + 1 }, () => false);
    for (const { from, to } of input) for (let slot = from; slot <= to; slot += 1) covered[slot] = true;
    const expected: SlotRange[] = [];
    for (let slot = 0; slot <= top; slot += 1) {
      if (!covered[slot]) continue;
      const last = expected[expected.length - 1];
      if (last !== undefined && last.to === slot - 1) last.to = slot;
      else expected.push({ from: slot, to: slot });
    }
    assert.deepEqual(merged, expected);
    assert.equal(merged.reduce((sum, range) => sum + slotCount(range), 0), covered.filter(Boolean).length);
    for (const range of merged) assert.equal(input.includes(range), false);
  }), { seed: SEED, numRuns: 300 });
  assert.deepEqual(normalizeSlotRanges([]), []);
});

test("backfill entry points inherit the stricter checks through the shared helpers", () => {
  const gap = { from: 1, to: 2 };
  refuses(() => missingSlotCount(asRanges(new Set([gap]))), TypeError, /must be an array/, "missingSlotCount set");
  refuses(() => planBackfill(asRanges([gap, null])), TypeError, /slot range must be an object/, "planBackfill null gap");
  refuses(() => planBackfill(asRanges([gap, , gap])), TypeError, /must not be sparse/, "planBackfill sparse gaps");
  assert.equal(missingSlotCount([{ from: 0, to: 4 }, { from: 3, to: 9 }]), 10);

  const progress = new BackfillProgress();
  refuses(() => progress.markDone(asRange(null)), TypeError, /slot range must be an object/, "markDone null");
  // A batch trimmed behind an earlier one is recounted from its checked bounds.
  const batches: BackfillBatch[] = [{ from: 0, to: 4, slots: 5 }, { from: 3, to: 8, slots: 6 }];
  assert.deepEqual(progress.remaining(batches), [
    { from: 0, to: 4, slots: 5 },
    { from: 5, to: 8, slots: 4 },
  ]);
});
