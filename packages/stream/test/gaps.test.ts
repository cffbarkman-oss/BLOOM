import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { mergeBackfillWithConflicts, type EventEnvelopeLike, type SlotRange } from "../src/backfill.js";
import { BackfillProgress } from "../src/backfill-progress.js";
import { runBackfill } from "../src/backfill-run.js";
import { compareEvents, eventId, type EventEnvelope, type EventSource } from "../src/events.js";
import { createGapDetector, type StreamObservation } from "../src/gaps.js";

// Synthetic envelopes only: no network, no recorded chain data.
function synthetic(source: EventSource, slot: number, index: number, payload: unknown = { synthetic: true }): EventEnvelope {
  const signature = "syn" + slot + "x" + index;
  return {
    id: eventId(signature, index, source, "trade"), kind: "trade", source, slot, transactionIndex: 0, index,
    blockTime: 1_700_000_000 + slot, signature, payload,
  };
}

function feed(source: EventSource, slots: number[]): StreamObservation[] {
  return slots.map((slot) => ({ source, slot }));
}

test("an unbroken slot stream opens no gap", () => {
  const detector = createGapDetector();
  const kinds = feed("pumpfun", [10, 10, 11, 12]).map((o) => detector.observe(o).kind);
  assert.deepEqual(kinds, ["first", "in-order", "in-order", "in-order"]);
  assert.deepEqual(detector.openGaps(), []);
  assert.deepEqual(detector.backfillRequests(), []);
  assert.equal(detector.counts().detected, 0);
});

test("dropped slots become a typed slot-skip gap that feeds the backfill planner", () => {
  const detector = createGapDetector();
  detector.observe({ source: "pumpfun", slot: 100 });
  const result = detector.observe({ source: "pumpfun", slot: 106 });
  assert.equal(result.kind, "gap");
  assert.deepEqual(result.gap, {
    id: 0, source: "pumpfun", reason: "slot-skip", range: { from: 101, to: 105 }, detectedAtSlot: 106,
  });
  assert.deepEqual(detector.backfillRequests({ maxSlotsPerBatch: 3 }), [{
    source: "pumpfun",
    gaps: [{ from: 101, to: 105 }],
    batches: [{ from: 101, to: 103, slots: 3 }, { from: 104, to: 105, slots: 2 }],
  }]);
  const counts = detector.counts();
  assert.equal(counts.detected, 1);
  assert.equal(counts.detectedByReason["slot-skip"], 1);
  assert.equal(counts.open, 1);
  assert.equal(counts.filled, 0);
});

test("a reordered event is late inside an open gap and never closes it", () => {
  const detector = createGapDetector();
  const kinds = feed("pumpswap", [1, 3, 2, 4, 1]).map((o) => detector.observe(o).kind);
  assert.deepEqual(kinds, ["first", "gap", "late", "in-order", "reordered"]);
  assert.deepEqual(detector.openRanges("pumpswap"), [{ from: 2, to: 2 }]);
  const counts = detector.counts();
  assert.equal(counts.late, 1);
  assert.equal(counts.reordered, 1);
  assert.equal(counts.open, 1);
});

test("repeated and stale sequence numbers count as duplicates, not gaps", () => {
  const detector = createGapDetector();
  const kinds = [
    { slot: 7, sequence: 0 }, { slot: 7, sequence: 1 }, { slot: 7, sequence: 1 }, { slot: 7, sequence: 0 },
    { slot: 8, sequence: 2 },
  ].map((o) => detector.observe({ source: "bags", ...o }).kind);
  assert.deepEqual(kinds, ["first", "in-order", "duplicate", "duplicate", "in-order"]);
  assert.equal(detector.counts().duplicates, 2);
  assert.equal(detector.counts().detected, 0);
});

test("a sequence skip covers the slots between the last numbered message and the next", () => {
  const detector = createGapDetector();
  detector.observe({ source: "raydium", slot: 10, sequence: 1 });
  detector.observe({ source: "raydium", slot: 10, sequence: 2 });
  const result = detector.observe({ source: "raydium", slot: 12, sequence: 5 });
  assert.deepEqual(result.gap, {
    id: 0, source: "raydium", reason: "sequence-skip", range: { from: 10, to: 12 },
    missingSequences: { from: 3, to: 4 }, detectedAtSlot: 12,
  });
  // A missing number that turns up later is late; one already delivered is a duplicate.
  assert.equal(detector.observe({ source: "raydium", slot: 11, sequence: 3 }).kind, "late");
  assert.equal(detector.observe({ source: "raydium", slot: 10, sequence: 2 }).kind, "duplicate");
  assert.deepEqual(detector.openRanges("raydium"), [{ from: 10, to: 12 }]);
});

test("contiguous sequence numbers prove a slot jump is a quiet source, not a gap", () => {
  const detector = createGapDetector();
  detector.observe({ source: "meteora", slot: 10, sequence: 0 });
  assert.equal(detector.observe({ source: "meteora", slot: 50, sequence: 1 }).kind, "in-order");
  assert.equal(detector.counts().detected, 0);
});

test("a reconnect opens a gap over both edge slots and restarts sequence numbering", () => {
  const detector = createGapDetector();
  detector.observe({ source: "pumpfun", slot: 10, sequence: 40 });
  detector.observe({ source: "pumpfun", slot: 11, sequence: 41 });
  detector.reconnect("pumpfun");
  const result = detector.observe({ source: "pumpfun", slot: 15, sequence: 0 });
  assert.deepEqual(result.gap, {
    id: 0, source: "pumpfun", reason: "reconnect", range: { from: 11, to: 15 }, detectedAtSlot: 15,
  });
  // The new connection's numbering is its own: 1 follows 0 and is neither a gap nor a duplicate.
  assert.equal(detector.observe({ source: "pumpfun", slot: 15, sequence: 1 }).kind, "in-order");
  // A reconnect before any observation has no baseline, so nothing is open.
  detector.reconnect("bark");
  assert.equal(detector.observe({ source: "bark", slot: 3 }).kind, "first");
  const counts = detector.counts();
  assert.equal(counts.reconnects, 2);
  assert.equal(counts.detectedByReason.reconnect, 1);
});

test("sources are tracked separately and requests come out sorted by source", () => {
  const detector = createGapDetector();
  for (const o of [
    { source: "pumpswap" as const, slot: 5 }, { source: "bags" as const, slot: 1 },
    { source: "pumpswap" as const, slot: 8 }, { source: "bags" as const, slot: 3 }, { source: "raydium" as const, slot: 2 },
  ]) detector.observe(o);
  assert.deepEqual(detector.backfillRequests().map((r) => [r.source, r.gaps]), [
    ["bags", [{ from: 2, to: 2 }]],
    ["pumpswap", [{ from: 6, to: 7 }]],
  ]);
  assert.deepEqual(detector.openRanges("raydium"), []);
});

test("a gap counts as filled only when a backfill covers all of it", async () => {
  const detector = createGapDetector();
  detector.observe({ source: "pumpfun", slot: 0 });
  detector.observe({ source: "pumpfun", slot: 9 });
  const [request] = detector.backfillRequests();
  assert.ok(request);
  const progress = new BackfillProgress();
  const saved: SlotRange[][] = [];
  const run = await runBackfill(request.gaps, progress, async (batch) => {
    if (batch.from > 4) throw new Error("synthetic provider outage");
    return [];
  }, { commitEvents: () => {}, saveProgress: (s) => { saved.push(s); } }, { maxSlotsPerBatch: 4 });
  assert.deepEqual(run.failed?.range, { from: 5, to: 8, slots: 4 });
  assert.deepEqual(detector.markFilled("pumpfun", progress.toJSON()), []);
  assert.deepEqual(detector.openRanges("pumpfun"), [{ from: 5, to: 8 }]);
  assert.equal(detector.openGaps("pumpfun")[0]?.range.from, 1, "the record keeps its original range");
  assert.deepEqual(detector.counts().filled, 0);

  const filled = detector.markFilled("pumpfun", [{ from: 5, to: 8 }]);
  assert.deepEqual(filled.map((g) => g.range), [{ from: 1, to: 8 }]);
  assert.deepEqual(detector.openGaps(), []);
  assert.deepEqual(detector.backfillRequests(), []);
  const counts = detector.counts();
  assert.equal(counts.filled, 1);
  assert.equal(counts.open, 0);
  // Covering it again does not count twice.
  assert.deepEqual(detector.markFilled("pumpfun", [{ from: 0, to: 20 }]), []);
  assert.equal(detector.counts().filled, 1);
});

test("a filled gap is forgotten: later observations in its range are reordered, not late", () => {
  const detector = createGapDetector();
  // Many quiet slots in a slot-only feed: one slot-skip gap per skipped slot.
  for (let slot = 0; slot <= 2_000; slot += 2) detector.observe({ source: "pumpfun", slot });
  detector.observe({ source: "raydium", slot: 10, sequence: 0 });
  detector.observe({ source: "raydium", slot: 12, sequence: 3 });
  assert.equal(detector.counts().open, 1_001);
  assert.equal(detector.markFilled("pumpfun", [{ from: 0, to: 2_000 }]).length, 1_000);
  assert.equal(detector.markFilled("raydium", [{ from: 10, to: 12 }]).length, 1);
  assert.deepEqual(detector.openGaps(), []);
  assert.deepEqual(detector.backfillRequests(), []);
  assert.equal(detector.observe({ source: "pumpfun", slot: 1_001 }).kind, "reordered");
  // The missing number of a filled sequence-skip gap is no longer late.
  assert.equal(detector.observe({ source: "raydium", slot: 11, sequence: 1 }).kind, "duplicate");
  // A new gap after the fill is tracked on its own.
  assert.equal(detector.observe({ source: "pumpfun", slot: 2_003 }).kind, "gap");
  assert.deepEqual(detector.backfillRequests().map((r) => [r.source, r.gaps]), [["pumpfun", [{ from: 2_001, to: 2_002 }]]]);
  const counts = detector.counts();
  assert.equal(counts.detected, 1_002);
  assert.equal(counts.filled, 1_001);
  assert.equal(counts.open, 1);
  assert.equal(counts.late, 0);
});

test("a stale sequence number carrying a newer slot is an inferred restart, not a duplicate", () => {
  const detector = createGapDetector();
  detector.observe({ source: "meteora", slot: 500, sequence: 10 });
  // The transport restarted its numbering without a reconnect() call.
  const result = detector.observe({ source: "meteora", slot: 900, sequence: 3 });
  assert.equal(result.kind, "gap");
  assert.deepEqual(result.gap, {
    id: 0, source: "meteora", reason: "reconnect", range: { from: 500, to: 900 }, detectedAtSlot: 900,
  });
  // Numbering continues from the restarted value.
  assert.equal(detector.observe({ source: "meteora", slot: 901, sequence: 4 }).kind, "in-order");
  // A repeat at a slot already seen is still a duplicate.
  assert.equal(detector.observe({ source: "meteora", slot: 901, sequence: 4 }).kind, "duplicate");
  assert.deepEqual(detector.openRanges("meteora"), [{ from: 500, to: 900 }]);
  const counts = detector.counts();
  assert.equal(counts.reconnects, 1);
  assert.equal(counts.detectedByReason.reconnect, 1);
  assert.equal(counts.duplicates, 1);
});

test("a source named like an Object.prototype key stays inside its detector", () => {
  const polluting = createGapDetector();
  polluting.observe({ source: "__proto__" as EventSource, slot: 1, sequence: 1 });
  polluting.observe({ source: "__proto__" as EventSource, slot: 4, sequence: 2 });
  assert.equal(Object.prototype.hasOwnProperty.call(Object.prototype, "lastSequence"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(Object.prototype, "highestSlot"), false);
  assert.deepEqual(polluting.openRanges("__proto__" as EventSource), []);
  const detector = createGapDetector();
  assert.equal(detector.observe({ source: "pumpfun", slot: 1 }).kind, "first");
  assert.equal(detector.observe({ source: "pumpfun", slot: 3, sequence: 1 }).kind, "gap");
});

test("returned records and counts are copies", () => {
  const detector = createGapDetector();
  detector.observe({ source: "pumpfun", slot: 1 });
  const gap = detector.observe({ source: "pumpfun", slot: 4 }).gap!;
  gap.range.from = 99;
  detector.openGaps()[0]!.range.to = 99;
  detector.counts().detectedByReason["slot-skip"] = 99;
  assert.deepEqual(detector.openRanges("pumpfun"), [{ from: 2, to: 3 }]);
  assert.deepEqual(detector.openGaps()[0]?.range, { from: 2, to: 3 });
  assert.equal(detector.counts().detectedByReason["slot-skip"], 1);
});

test("invalid observations are refused before they move any cursor", () => {
  const detector = createGapDetector();
  detector.observe({ source: "pumpfun", slot: 5 });
  assert.throws(() => detector.observe({ source: "pumpfun", slot: -1 }), RangeError);
  assert.throws(() => detector.observe({ source: "pumpfun", slot: 1.5 }), RangeError);
  assert.throws(() => detector.observe({ source: "pumpfun", slot: Number.MAX_SAFE_INTEGER + 1 }), RangeError);
  assert.throws(() => detector.observe({ source: "pumpfun", slot: 6, sequence: -1 }), RangeError);
  assert.throws(() => detector.observe({ source: "" as EventSource, slot: 6 }), TypeError);
  assert.throws(() => detector.markFilled("pumpfun", [{ from: 3, to: 2 }]), /lower to a higher/);
  assert.equal(detector.counts().observations, 1);
  assert.equal(detector.observe({ source: "pumpfun", slot: 6 }).kind, "in-order");
});

test("without sequence numbers a partly dropped slot is not detectable (documented limit)", () => {
  const detector = createGapDetector();
  // Slot 3 carried two events and only one arrived; slot continuity alone cannot see that.
  for (const o of feed("pumpfun", [2, 3, 4])) detector.observe(o);
  assert.equal(detector.counts().detected, 0);
});

test("whole-slot drops in a slot-only feed are recovered and the live copy wins the merge", async () => {
  const truth = [1, 2, 3, 4, 5, 6, 7].map((slot) => synthetic("pumpfun", slot, 0, { synthetic: true, observed: "replay" }));
  const delivered = truth.filter((e) => e.slot !== 3 && e.slot !== 5 && e.slot !== 6);
  // The live copy of slot 4 contradicts its replay: first-wins keeps the live one and reports the field.
  const live = delivered.map((e) => e.slot === 4 ? { ...e, payload: { synthetic: true, observed: "live" } } : e);
  const detector = createGapDetector();
  for (const event of live) detector.observe(event);
  assert.deepEqual(detector.openRanges("pumpfun"), [{ from: 3, to: 3 }, { from: 5, to: 6 }]);

  const progress = new BackfillProgress();
  const replayed: EventEnvelopeLike[] = [];
  const [request] = detector.backfillRequests();
  await runBackfill(request!.gaps, progress, async (batch) => {
    // A replay window may overlap a live slot; widen to slot 4 to exercise first-wins.
    return truth.filter((e) => e.slot >= Math.min(batch.from, 4) && e.slot <= batch.to);
  }, { commitEvents: (events) => { replayed.push(...events); }, saveProgress: () => {} });
  assert.deepEqual(detector.markFilled("pumpfun", progress.toJSON()).map((g) => g.range), [
    { from: 3, to: 3 }, { from: 5, to: 6 },
  ]);
  assert.equal(detector.counts().filled, 2);

  const merged = mergeBackfillWithConflicts(live, replayed);
  assert.deepEqual(merged.events.map((e) => e.slot), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(merged.events.find((e) => e.slot === 4)?.payload, { synthetic: true, observed: "live" });
  assert.deepEqual(merged.conflicts, [{ id: truth[3]!.id, fields: ["/payload/observed"], firstSlot: 4, incomingSlot: 4 }]);
});

interface Delivery { event: EventEnvelope; sequence: number; connection: number }

/** Truth: non-decreasing slots, several events per slot, numbered per connection. */
function truthStream(slotSteps: number[], cut: number): Delivery[] {
  let slot = 1_000;
  const counter = { perSlot: 0, sequence: 0 };
  return slotSteps.map((step, i) => {
    if (step > 0) counter.perSlot = 0;
    slot += step;
    const connection = i < cut ? 0 : 1;
    if (i === cut) counter.sequence = 0;
    const delivery = { event: synthetic("pumpswap", slot, counter.perSlot), sequence: counter.sequence, connection };
    counter.perSlot += 1;
    counter.sequence += 1;
    return delivery;
  });
}

test("synthetic drops, reorders, duplicates and a reconnect: backfill restores the truth and the merge is deterministic", async () => {
  await fc.assert(fc.asyncProperty(
    fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 4, maxLength: 40 }),
    fc.nat(), fc.array(fc.boolean(), { maxLength: 40 }), fc.array(fc.boolean(), { maxLength: 40 }),
    fc.array(fc.boolean(), { maxLength: 40 }), fc.nat(),
    async (steps, cutSeed, dropFlags, swapFlags, dupFlags, shuffleSeed) => {
      const cut = 1 + (cutSeed % (steps.length - 1));
      const truth = truthStream(steps, cut);
      // Never drop the very first or very last message: head and tail loss have no neighbour to reveal them.
      const kept = truth.filter((d, i) => i === 0 || i === truth.length - 1 || !dropFlags[i]);
      const delivered: Delivery[] = [];
      for (const [i, d] of kept.entries()) {
        delivered.push(d);
        if (dupFlags[i]) delivered.push(d);
      }
      // Swap neighbours on the same connection (late arrivals), never the first message of a connection.
      for (let i = 1; i + 1 < delivered.length; i += 1) {
        const a = delivered[i]!;
        const b = delivered[i + 1]!;
        const firstOfConnection = delivered.findIndex((d) => d.connection === a.connection) === i;
        if (swapFlags[i] && a.connection === b.connection && !firstOfConnection) {
          delivered[i] = b;
          delivered[i + 1] = a;
          i += 1;
        }
      }

      const detector = createGapDetector();
      let connection = 0;
      for (const d of delivered) {
        if (d.connection !== connection) {
          detector.reconnect("pumpswap");
          connection = d.connection;
        }
        detector.observe({ source: d.event.source, slot: d.event.slot, sequence: d.sequence });
      }

      // Every dropped event lies in a detected gap.
      const open = detector.openRanges("pumpswap");
      const keptIds = new Set(kept.map((d) => d.event.id));
      for (const d of truth) {
        if (!keptIds.has(d.event.id)) {
          assert.ok(open.some((r) => r.from <= d.event.slot && d.event.slot <= r.to), "missed " + d.event.id);
        }
      }

      const live = delivered.map((d) => d.event);
      const replayFor = (ranges: SlotRange[]) => truth.map((d) => d.event)
        .filter((e) => ranges.some((r) => r.from <= e.slot && e.slot <= r.to));
      const [request] = detector.backfillRequests({ maxSlotsPerBatch: 2 });
      const batches = request?.batches ?? [];
      const progress = new BackfillProgress();
      const replayed: EventEnvelopeLike[] = [];
      await runBackfill(request?.gaps ?? [], progress, async (batch) => replayFor([batch]),
        { commitEvents: (events) => { replayed.push(...events); }, saveProgress: () => {} }, { maxSlotsPerBatch: 2 });
      const filled = detector.markFilled("pumpswap", progress.toJSON());
      assert.equal(filled.length, detector.counts().detected);
      assert.equal(detector.counts().open, 0);

      const expected = truth.map((d) => d.event).sort(compareEvents);
      const merged = mergeBackfillWithConflicts(live, replayed);
      assert.deepEqual(merged.conflicts, []);
      assert.deepEqual(merged.events, expected);

      // Replies arriving in any batch order give the same merge.
      const order = [...batches].sort((a, b) => ((a.from * 31 + shuffleSeed) % 97) - ((b.from * 31 + shuffleSeed) % 97));
      const shuffled = order.flatMap((batch) => replayFor([batch]));
      assert.deepEqual(mergeBackfillWithConflicts(live, shuffled).events, expected);
    },
  ), { numRuns: 300, seed: 157 });
});
