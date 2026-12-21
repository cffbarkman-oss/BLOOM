import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { barSlots, buildCandles, MAX_BAR_SLOTS, type BarIdentity, type BarSeries, type Trade } from "@bark/chart";
import {
  barSlotsWithCoverage,
  gapTimeSpans,
  type CoverageGap,
  type CoveredBarSlot,
  type SlotTime,
  type StreamCoverage,
} from "../src/bar-coverage.js";
import type { SlotRange } from "../src/backfill.js";
import { eventId, type EventEnvelope } from "../src/events.js";
import { createGapDetector } from "../src/gaps.js";

// Synthetic fixtures only, with no network and no recorded chain data.
// The asset mint, the slots and the block times are invented. The quote mint is wrapped SOL.
const ASSET = "BarkAsset1111111111111111111111111111111111";
const WSOL = "So11111111111111111111111111111111111111112";
const IDENTITY: BarIdentity = {
  asset: ASSET,
  venue: "pumpfun",
  quoteMint: WSOL,
  quoteDecimals: 9,
  interval: "1m",
  dataVersion: "trades@3",
};
// Aligned to every interval, so the window below holds ten 1m buckets, minute 0 to minute 9.
const T0 = 1_699_920_000;
const WINDOW_TO = T0 + 600;

/** Block time at `minute` and `second` into the window. */
function at(minute: number, second = 0): number {
  return T0 + minute * 60 + second;
}

function anchor(slot: number, blockTime: number): SlotTime {
  return { slot, blockTime };
}

function envelope(slot: number, blockTime: number): EventEnvelope {
  const signature = "syn" + slot;
  return {
    id: eventId(signature, 0, "pumpfun", "trade"), kind: "trade", source: "pumpfun", slot, transactionIndex: 0,
    index: 0, blockTime, signature, payload: { synthetic: true },
  };
}

function trade(timestamp: number, price: number): Trade {
  return { timestamp, price, baseSize: 10n, quoteSize: 100n, quoteMint: WSOL, quoteDecimals: 9 };
}

function series(...times: number[]): BarSeries {
  return { identity: IDENTITY, bars: buildCandles(times.map((time, i) => trade(time, i + 1)), IDENTITY.interval) };
}

function cover(bars: BarSeries, coverage: StreamCoverage): CoveredBarSlot[] {
  return barSlotsWithCoverage(bars, T0, WINDOW_TO, coverage);
}

/** One character per bucket: "." no-open-gap, "s" stream-gap, "u" unbounded-gap. */
function row(slots: CoveredBarSlot[]): string {
  const mark = { "no-open-gap": ".", "stream-gap": "s", "unbounded-gap": "u" } as const;
  return slots.map((slot) => mark[slot.coverage]).join("");
}

function withoutCoverage(slots: CoveredBarSlot[]): unknown[] {
  return slots.map(({ coverage: _coverage, ...slot }) => slot);
}

test("with no open gap every bucket keeps its barSlots slot and reads no-open-gap", () => {
  const bars = series(at(1, 5), at(4, 50));
  const result = cover(bars, { gaps: [], anchors: [] });
  assert.equal(row(result), "..........");
  assert.deepEqual(withoutCoverage(result), barSlots(bars, T0, WINDOW_TO));
});

test("buckets inside a bounded detector gap read stream-gap, and missing buckets stay missing", () => {
  const detector = createGapDetector();
  detector.observe({ source: "pumpfun", slot: 100 });
  assert.equal(detector.observe({ source: "pumpfun", slot: 160 }).kind, "gap");
  const events = [envelope(100, at(2, 10)), envelope(160, at(5, 30))];
  const bars = series(at(2, 10), at(5, 30));
  const coverage: StreamCoverage = { gaps: detector.openRanges("pumpfun"), anchors: events };

  assert.deepEqual(gapTimeSpans(coverage), [
    { coverage: "stream-gap", slots: { from: 101, to: 159 }, from: at(2, 10), to: at(5, 30) },
  ]);
  const result = cover(bars, coverage);
  assert.equal(row(result), "..ssss....");
  // The edge buckets hold the observed trades; each keeps its bar exactly and carries the gap.
  assert.deepEqual(result[2], { time: at(2), status: "observed", bar: bars.bars[0], coverage: "stream-gap" });
  assert.deepEqual(result[5], { time: at(5), status: "observed", bar: bars.bars[1], coverage: "stream-gap" });
  // No interpolation: the unread middle has no bar, no price and no volume.
  assert.deepEqual(result[3], { time: at(3), status: "missing", coverage: "stream-gap" });
  assert.deepEqual(result[4], { time: at(4), status: "missing", coverage: "stream-gap" });
  // Without coverage the same buckets are indistinguishable from a quiet market.
  assert.deepEqual(withoutCoverage(result), barSlots(bars, T0, WINDOW_TO));
});

test("a reconnect gap keeps its observed edge slots and marks both of their buckets", () => {
  const detector = createGapDetector();
  detector.observe({ source: "pumpfun", slot: 100 });
  detector.reconnect("pumpfun");
  const result = detector.observe({ source: "pumpfun", slot: 140 });
  assert.equal(result.gap?.reason, "reconnect");
  const coverage = { gaps: detector.openRanges("pumpfun"), anchors: [anchor(100, at(1, 40)), anchor(140, at(3, 20))] };
  assert.equal(row(cover(series(at(1, 40), at(3, 20)), coverage)), ".sss......");
});

test("bucket edges are exact to the second", () => {
  const gaps = [{ from: 11, to: 19 }];
  // The last second of minute 2 and the first second of minute 5 both reach their buckets.
  assert.equal(row(cover(series(), { gaps, anchors: [anchor(10, at(2, 59)), anchor(20, at(5))] })), "..ssss....");
  // A span from the first second of minute 3 to the last second of minute 4 stays inside them.
  assert.equal(row(cover(series(), { gaps, anchors: [anchor(10, at(3)), anchor(20, at(4, 59))] })), "...ss.....");
  // Both anchors in one second mark that one bucket.
  assert.equal(row(cover(series(), { gaps, anchors: [anchor(10, at(6, 30)), anchor(20, at(6, 30))] })), "......s...");
});

test("slot times are never interpolated, and a late event inside the gap does not shrink it", () => {
  const detector = createGapDetector();
  detector.observe({ source: "pumpfun", slot: 100 });
  detector.observe({ source: "pumpfun", slot: 200 });
  // At a nominal 400 ms per slot, slots 101 to 199 would all fit in minute 0. Nothing assumes that.
  const anchors = [anchor(100, at(0)), anchor(200, at(9))];
  assert.equal(row(cover(series(), { gaps: detector.openRanges("pumpfun"), anchors })), "ssssssssss");

  assert.equal(detector.observe({ source: "pumpfun", slot: 150 }).kind, "late");
  const withLate = [...anchors, anchor(150, at(1))];
  assert.deepEqual(gapTimeSpans({ gaps: detector.openRanges("pumpfun"), anchors: withLate }), [
    { coverage: "stream-gap", slots: { from: 101, to: 199 }, from: at(0), to: at(9) },
  ]);
  assert.equal(row(cover(series(at(1)), { gaps: detector.openRanges("pumpfun"), anchors: withLate })), "ssssssssss");
});

test("a source that dropped and has not come back is an unbounded gap to the window end", () => {
  const anchors = [anchor(300, at(6, 15)), anchor(400, at(8))];
  const coverage = { gaps: [{ from: 301, to: null }], anchors };
  // An open side stays open even when a later anchor exists: the host says nothing after 300 was read.
  assert.deepEqual(gapTimeSpans(coverage), [
    { coverage: "unbounded-gap", slots: { from: 301, to: null }, from: at(6, 15), to: null },
  ]);
  const bars = series(at(6, 15));
  const result = cover(bars, coverage);
  assert.equal(row(result), "......uuuu");
  assert.deepEqual(result[6], { time: at(6), status: "observed", bar: bars.bars[0], coverage: "unbounded-gap" });
  assert.deepEqual(result[9], { time: at(9), status: "missing", coverage: "unbounded-gap" });
});

test("unread history before the stream started is an unbounded gap from the window start", () => {
  const coverage = { gaps: [{ from: null, to: 499 }], anchors: [anchor(500, at(3, 5))] };
  assert.deepEqual(gapTimeSpans(coverage), [
    { coverage: "unbounded-gap", slots: { from: null, to: 499 }, from: null, to: at(3, 5) },
  ]);
  assert.equal(row(cover(series(at(3, 5)), coverage)), "uuuu......");
});

test("a bounded slot range with no recorded block time on a side is unbounded on that side", () => {
  const gaps = [{ from: 101, to: 159 }];
  assert.deepEqual(gapTimeSpans({ gaps, anchors: [anchor(100, at(7))] }), [
    { coverage: "unbounded-gap", slots: { from: 101, to: 159 }, from: at(7), to: null },
  ]);
  assert.equal(row(cover(series(), { gaps, anchors: [anchor(100, at(7))] })), ".......uuu");
  assert.equal(row(cover(series(), { gaps, anchors: [anchor(160, at(2))] })), "uuu.......");
  // An anchor inside the range bounds neither side.
  assert.equal(row(cover(series(), { gaps, anchors: [anchor(130, at(4))] })), "uuuuuuuuuu");
  assert.equal(row(cover(series(at(4)), { gaps, anchors: [] })), "uuuuuuuuuu");
});

test("a backfill that fills a detector gap clears its buckets, partly and then fully", () => {
  const detector = createGapDetector();
  detector.observe({ source: "pumpfun", slot: 100 });
  detector.observe({ source: "pumpfun", slot: 200 });
  const anchors: SlotTime[] = [envelope(100, at(1, 10)), envelope(200, at(8, 20))];
  const bars = series(at(1, 10), at(4, 30), at(8, 20));
  assert.equal(row(cover(bars, { gaps: detector.openRanges("pumpfun"), anchors })), ".ssssssss.");

  // The backfill read slots 101 to 150 and found a trade at slot 150; slots 151 to 199 stay open.
  assert.deepEqual(detector.markFilled("pumpfun", [{ from: 101, to: 150 }]), []);
  anchors.push(envelope(150, at(4, 30)));
  assert.equal(row(cover(bars, { gaps: detector.openRanges("pumpfun"), anchors })), "....sssss.");

  assert.equal(detector.markFilled("pumpfun", [{ from: 151, to: 199 }]).length, 1);
  assert.deepEqual(detector.openRanges("pumpfun"), []);
  const result = cover(bars, { gaps: detector.openRanges("pumpfun"), anchors });
  assert.equal(row(result), "..........");
  assert.deepEqual(withoutCoverage(result), barSlots(bars, T0, WINDOW_TO));
});

test("filled ranges passed in with the coverage are removed from every gap first", () => {
  // The stream started at slot 1000; every slot before it is unread until a backfill reads it.
  const live = anchor(1000, at(6));
  assert.equal(row(cover(series(), { gaps: [{ from: null, to: 999 }], anchors: [live] })), "uuuuuuu...");
  // A backfill read 600 to 999 and found a trade at slot 600: the unread history now ends there.
  const partly = {
    gaps: [{ from: null, to: 999 }], filled: [{ from: 600, to: 999 }], anchors: [anchor(600, at(2)), live],
  };
  assert.deepEqual(gapTimeSpans(partly), [
    { coverage: "unbounded-gap", slots: { from: null, to: 599 }, from: null, to: at(2) },
  ]);
  assert.equal(row(cover(series(), partly)), "uuu.......");
  // Reading back to slot 0 clears the gap completely.
  const fully = { ...partly, filled: [{ from: 0, to: 599 }, { from: 600, to: 999 }] };
  assert.deepEqual(gapTimeSpans(fully), []);
  assert.equal(row(cover(series(), fully)), "..........");
});

test("a fill inside an open-ended gap leaves a bounded run before it and an open one after", () => {
  const coverage = {
    gaps: [{ from: 301, to: null }],
    filled: [{ from: 400, to: 500 }],
    anchors: [anchor(300, at(1)), anchor(400, at(3)), anchor(500, at(5))],
  };
  assert.deepEqual(gapTimeSpans(coverage), [
    { coverage: "stream-gap", slots: { from: 301, to: 399 }, from: at(1), to: at(3) },
    { coverage: "unbounded-gap", slots: { from: 501, to: null }, from: at(5), to: null },
  ]);
  assert.equal(row(cover(series(), coverage)), ".sss.uuuuu");
});

test("unbounded-gap wins where spans of both kinds reach a bucket, and touching gaps merge", () => {
  const anchors = [anchor(100, at(2)), anchor(160, at(5, 10))];
  // Slot 160 was read, so these are two runs; both reach minute 5.
  const apart = { gaps: [{ from: 101, to: 159 }, { from: 161, to: null }], anchors };
  assert.equal(row(cover(series(at(5, 10)), apart)), "..sssuuuuu");
  // Without slot 160 between them the gaps are one run, open at its end.
  const touching = { gaps: [{ from: 101, to: 159 }, { from: 160, to: null }], anchors };
  assert.deepEqual(gapTimeSpans(touching), [
    { coverage: "unbounded-gap", slots: { from: 101, to: null }, from: at(2), to: null },
  ]);
  assert.equal(row(cover(series(), touching)), "..uuuuuuuu");
});

test("spans outside the window mark nothing and spans across its edges are clipped", () => {
  const before = { gaps: [{ from: 11, to: 19 }], anchors: [anchor(10, T0 - 600), anchor(20, T0 - 1)] };
  assert.equal(row(cover(series(), before)), "..........");
  const after = { gaps: [{ from: 11, to: 19 }], anchors: [anchor(10, WINDOW_TO), anchor(20, WINDOW_TO + 900)] };
  assert.equal(row(cover(series(), after)), "..........");
  const across = { gaps: [{ from: 11, to: 19 }], anchors: [anchor(10, T0 - 600), anchor(20, WINDOW_TO + 900)] };
  assert.equal(row(cover(series(), across)), "ssssssssss");
});

test("anchors that contradict the chain clock are refused, but identical repeats are not", () => {
  const gaps = [{ from: 11, to: 19 }];
  assert.throws(() => gapTimeSpans({ gaps, anchors: [anchor(10, at(1)), anchor(10, at(2))] }), /two block times/);
  assert.throws(() => gapTimeSpans({ gaps, anchors: [anchor(10, at(3)), anchor(20, at(2))] }), /earlier block time/);
  // Events of one slot share its block time, and input order makes no difference.
  assert.deepEqual(
    gapTimeSpans({ gaps, anchors: [anchor(20, at(4)), anchor(10, at(1)), anchor(10, at(1)), anchor(20, at(4))] }),
    [{ coverage: "stream-gap", slots: { from: 11, to: 19 }, from: at(1), to: at(4) }],
  );
  for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
    assert.throws(() => gapTimeSpans({ gaps, anchors: [anchor(bad, at(1))] }), RangeError);
    assert.throws(() => gapTimeSpans({ gaps, anchors: [anchor(10, bad)] }), RangeError);
  }
  assert.throws(() => gapTimeSpans({ gaps, anchors: [{ slot: 10 } as unknown as SlotTime] }), RangeError);
  assert.throws(() => gapTimeSpans({ gaps, anchors: [null as unknown as SlotTime] }), TypeError);
  assert.throws(() => gapTimeSpans({ gaps, anchors: undefined as unknown as SlotTime[] }), TypeError);
});

test("malformed gaps, fills and coverage objects are refused instead of guessed", () => {
  const anchors = [anchor(10, at(1))];
  assert.throws(() => gapTimeSpans({ gaps: [{ from: null, to: null }], anchors }), /at least one slot/);
  // A detector record from openGaps() names its slots under `range`; it is refused, not read as open.
  const record = { id: 0, source: "pumpfun", reason: "slot-skip", range: { from: 11, to: 19 }, detectedAtSlot: 20 };
  assert.throws(() => gapTimeSpans({ gaps: [record as unknown as CoverageGap], anchors }), /needs from/);
  assert.throws(() => gapTimeSpans({ gaps: [{ from: 19, to: 11 }], anchors }), /lower to a higher slot/);
  for (const bad of [-1, 2.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "11"]) {
    assert.throws(() => gapTimeSpans({ gaps: [{ from: bad as number, to: 19 }], anchors }), RangeError);
    assert.throws(() => gapTimeSpans({ gaps: [{ from: null, to: bad as number }], anchors }), RangeError);
  }
  assert.throws(() => gapTimeSpans({ gaps: [null as unknown as CoverageGap], anchors }), TypeError);
  assert.throws(() => gapTimeSpans({ gaps: {} as unknown as CoverageGap[], anchors }), TypeError);
  assert.throws(() => gapTimeSpans({ gaps: [], filled: [{ from: 5, to: 4 }], anchors }), RangeError);
  assert.throws(() => gapTimeSpans({ gaps: [], filled: {} as unknown as SlotRange[], anchors }), TypeError);
  assert.throws(() => gapTimeSpans(null as unknown as StreamCoverage), TypeError);
  // An empty window still checks its coverage.
  const empty = { gaps: [{ from: null, to: null }], anchors };
  assert.throws(() => barSlotsWithCoverage(series(), T0, T0, empty), RangeError);
  assert.deepEqual(barSlotsWithCoverage(series(), T0, T0, { gaps: [{ from: 1, to: 2 }], anchors }), []);
});

test("window and series rules are the ones barSlots enforces", () => {
  const coverage = { gaps: [], anchors: [] };
  assert.throws(() => barSlotsWithCoverage(series(), T0 + 1, WINDOW_TO, coverage), /aligned/);
  assert.throws(() => barSlotsWithCoverage(series(), WINDOW_TO, T0, coverage), /to >= from/);
  assert.throws(() => barSlotsWithCoverage(series(), T0, T0 + (MAX_BAR_SLOTS + 1) * 60, coverage), /exceeds/);
  const bad = { identity: { ...IDENTITY, quoteDecimals: 6 }, bars: series(at(1)).bars };
  assert.throws(() => barSlotsWithCoverage(bad, T0, WINDOW_TO, coverage), /quote precision/);
});

test("inputs are left unchanged and returned bars are copies", () => {
  const bars = series(at(2, 10), at(5, 30));
  const coverage: StreamCoverage = {
    gaps: [{ from: 101, to: 159 }, { from: 300, to: null }],
    filled: [{ from: 120, to: 130 }],
    anchors: [anchor(160, at(5, 30)), anchor(100, at(2, 10)), anchor(300, at(8))],
  };
  const snapshot = structuredClone({ bars, coverage });
  const result = cover(bars, coverage);
  assert.deepEqual({ bars, coverage }, snapshot);
  const observed = result[2]!;
  assert.equal(observed.status, "observed");
  if (observed.status === "observed") {
    assert.notEqual(observed.bar, bars.bars[0]);
    observed.bar.close = 999;
    assert.equal(bars.bars[0]!.close, 1);
  }
});

// Property check against a brute-force model over slots 0 to 40, with slot 41 standing for every later slot.
const LAST = 40;
const BEYOND = LAST + 1;

function modelRow(gaps: CoverageGap[], filled: SlotRange[], anchors: SlotTime[]): string {
  const unread = new Array<boolean>(BEYOND + 1).fill(false);
  for (const gap of gaps) for (let slot = gap.from ?? 0; slot <= (gap.to ?? BEYOND); slot += 1) unread[slot] = true;
  for (const range of filled) for (let slot = range.from; slot <= range.to; slot += 1) unread[slot] = false;
  const atOrBefore = (slot: number) =>
    anchors.filter((a) => a.slot <= slot).sort((a, b) => b.slot - a.slot)[0]?.blockTime ?? null;
  const atOrAfter = (slot: number) =>
    anchors.filter((a) => a.slot >= slot).sort((a, b) => a.slot - b.slot)[0]?.blockTime ?? null;
  const hulls: { lower: number | null; upper: number | null }[] = [];
  for (let slot = 0; slot <= BEYOND; slot += 1) {
    if (!unread[slot] || (slot > 0 && unread[slot - 1])) continue;
    let end = slot;
    while (end < BEYOND && unread[end + 1]) end += 1;
    const openStart = slot === 0 && gaps.some((gap) => gap.from === null);
    const openEnd = end === BEYOND;
    hulls.push({ lower: openStart ? null : atOrBefore(slot), upper: openEnd ? null : atOrAfter(end) });
  }
  // Soundness of the model itself: every unread slot's possible block times lie inside its run's hull.
  for (let slot = 0; slot <= BEYOND; slot += 1) {
    if (!unread[slot]) continue;
    const lower = atOrBefore(slot);
    const upper = atOrAfter(slot);
    assert.ok(hulls.some((hull) => (hull.lower === null || (lower !== null && hull.lower <= lower))
      && (hull.upper === null || (upper !== null && upper <= hull.upper))));
  }
  let text = "";
  for (let bucket = T0; bucket < WINDOW_TO; bucket += 60) {
    const reached = hulls.filter((hull) => (hull.lower === null || hull.lower < bucket + 60)
      && (hull.upper === null || hull.upper >= bucket));
    text += reached.some((hull) => hull.lower === null || hull.upper === null) ? "u" : reached.length > 0 ? "s" : ".";
  }
  return text;
}

const slotArb = fc.integer({ min: 0, max: LAST });
const rangeArb = fc.tuple(slotArb, slotArb).map(([a, b]) => ({ from: Math.min(a, b), to: Math.max(a, b) }));
const gapArb: fc.Arbitrary<CoverageGap> = fc.oneof(
  rangeArb,
  slotArb.map((to) => ({ from: null, to })),
  slotArb.map((from) => ({ from, to: null })),
);
// Distinct slots whose block times never decrease, from two minutes before the window to three minutes after.
const anchorsArb = fc.array(fc.tuple(slotArb, fc.integer({ min: -120, max: 780 })), { maxLength: 7 }).map((pairs) => {
  const slots = [...new Set(pairs.map(([slot]) => slot))].sort((a, b) => a - b);
  const offsets = pairs.map(([, offset]) => offset).sort((a, b) => a - b);
  return slots.map((slot, i) => anchor(slot, T0 + offsets[i]!));
});

test("coverage equals a brute-force slot model and bars equal barSlots", () => {
  fc.assert(fc.property(
    fc.array(gapArb, { maxLength: 4 }),
    fc.array(rangeArb, { maxLength: 3 }),
    anchorsArb,
    fc.uniqueArray(fc.integer({ min: 0, max: 9 }), { maxLength: 4 }),
    (gaps, filled, anchors, minutes) => {
      const bars = series(...[...minutes].sort((a, b) => a - b).map((minute) => at(minute, 7)));
      const result = cover(bars, { gaps, filled, anchors: [...anchors].reverse() });
      assert.equal(row(result), modelRow(gaps, filled, anchors));
      assert.deepEqual(withoutCoverage(result), barSlots(bars, T0, WINDOW_TO));
    },
  ), { seed: 20261219, numRuns: 500 });
});
