import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeBackfill, mergeBackfillWithConflicts, ReplayConflictError, missingSlotCount, planBackfill } from "../src/backfill.js";

test("a gap is split into bounded batches, inclusive at both ends", () => {
  const batches = planBackfill([{ from: 0, to: 9 }], { maxSlotsPerBatch: 4 });
  assert.deepEqual(batches, [
    { from: 0, to: 3, slots: 4 },
    { from: 4, to: 7, slots: 4 },
    { from: 8, to: 9, slots: 2 },
  ]);
  assert.equal(missingSlotCount([{ from: 0, to: 9 }]), 10);
});

test("gaps are sorted, and empty or inverted ranges are refused", () => {
  assert.deepEqual(planBackfill([{ from: 20, to: 21 }, { from: 5, to: 6 }], { maxSlotsPerBatch: 10 }), [
    { from: 5, to: 6, slots: 2 },
    { from: 20, to: 21, slots: 2 },
  ]);
  assert.throws(() => planBackfill([{ from: 5, to: 4 }]), /lower to a higher/);
  assert.throws(() => planBackfill([{ from: -1, to: 4 }]), /negative/);
  assert.throws(() => planBackfill([], { maxSlotsPerBatch: 0 }), /positive integer/);
});

test("AUD-075: overlapping, adjacent and unordered gaps are counted and planned once", () => {
  const gaps = [{ from: 6, to: 7 }, { from: 2, to: 5 }, { from: 1, to: 3 }, { from: 12, to: 12 }];
  const original = gaps.map((gap) => ({ ...gap }));
  assert.equal(missingSlotCount(gaps), 8);
  assert.deepEqual(planBackfill(gaps, { maxSlotsPerBatch: 4 }), [
    { from: 1, to: 4, slots: 4 },
    { from: 5, to: 7, slots: 3 },
    { from: 12, to: 12, slots: 1 },
  ]);
  assert.deepEqual(gaps, original);
});

test("AUD-140: slot counts and batch sizes must be safely representable", () => {
  const unsafe = Number.MAX_SAFE_INTEGER + 1;
  assert.throws(() => missingSlotCount([{ from: unsafe, to: unsafe }]), /safe integer/);
  assert.throws(() => missingSlotCount([{ from: 0, to: Number.MAX_SAFE_INTEGER }]), /safe integer/);
  assert.throws(() => planBackfill([{ from: 1, to: 1 }], { maxSlotsPerBatch: unsafe }), /safe integer/);
  assert.equal(missingSlotCount([{ from: Number.MAX_SAFE_INTEGER, to: Number.MAX_SAFE_INTEGER }]), 1);
  assert.deepEqual(planBackfill([{ from: Number.MAX_SAFE_INTEGER - 1, to: Number.MAX_SAFE_INTEGER }], { maxSlotsPerBatch: 3 }), [
    { from: Number.MAX_SAFE_INTEGER - 1, to: Number.MAX_SAFE_INTEGER, slots: 2 },
  ]);
  assert.throws(() => planBackfill([{ from: 1, to: 100_001 }], { maxSlotsPerBatch: 1 }), /batch plan exceeds/);
});

test("replayed events dedupe against live ones and the merge is slot-ordered", () => {
  const live = [{ id: "b:1", slot: 5, payload: "live" }, { id: "a:0", slot: 3, payload: "live" }];
  const backfilled = [{ id: "b:1", slot: 5, payload: "replay" }, { id: "c:2", slot: 4, payload: "replay" }];
  const { events: merged, conflicts } = mergeBackfillWithConflicts(live, backfilled);
  assert.deepEqual(merged.map((event) => event.id), ["a:0", "c:2", "b:1"]);
  assert.equal(merged.find((event) => event.id === "b:1")?.payload, "live");
  assert.deepEqual(conflicts, [{ id: "b:1", fields: ["/payload"], firstSlot: 5, incomingSlot: 5 }]);
  assert.throws(() => mergeBackfill(live, backfilled), ReplayConflictError);
});

test("merged same-slot events use transaction position and numeric event ordinals", () => {
  const first = { id: "z:2", slot: 5, transactionIndex: 0, payload: "first" };
  const second = { id: "z:10", slot: 5, transactionIndex: 0, payload: "second" };
  const third = { id: "a:0", slot: 5, transactionIndex: 2, payload: "third" };
  const expected = ["z:2", "z:10", "a:0"];
  assert.deepEqual(mergeBackfill([third, second], [first]).map((e) => e.id), expected);
  assert.deepEqual(mergeBackfill([first], [second, third]).map((e) => e.id), expected);
});

test("legacy backfill ids retain numeric event ordinals even with no ordering metadata", () => {
  const live = [{ id: "sig:10", slot: 5, payload: "live" }];
  const backfilled = [{ id: "sig:2", slot: 5, payload: "replay" }];
  assert.deepEqual(mergeBackfill(live, backfilled).map((e) => e.id), ["sig:2", "sig:10"]);
});

test("mixed qualified and legacy lightweight ids keep transaction grouping and numeric ordinals", () => {
  const live = [
    { id: "sig:pumpfun:trade:10", slot: 5, payload: "first" },
    { id: "sig:pumpswap:trade:3", slot: 5, payload: "second" },
  ];
  const backfilled = [{ id: "sig:2", slot: 5, payload: "replay" }];
  assert.deepEqual(mergeBackfill(live, backfilled).map((e) => e.id), [
    "sig:2", "sig:pumpswap:trade:3", "sig:pumpfun:trade:10",
  ]);
});

test("backfill aliases complete legacy identities but does not confuse venues", () => {
  const legacy = { id: "sig:0", signature: "sig", source: "pumpfun" as const, kind: "trade" as const, index: 0, slot: 5, payload: "live" };
  const venue = { ...legacy, id: "sig:pumpswap:trade:0", source: "pumpswap" as const };
  const replay = { ...legacy, payload: "replay" };
  const { events: merged, conflicts } = mergeBackfillWithConflicts([{ ...legacy, id: "sig:pumpfun:trade:0" }, venue], [replay]);
  assert.deepEqual(merged, [
    { ...legacy, id: "sig:pumpfun:trade:0" },
    venue,
  ]);
  assert.deepEqual(conflicts, [{ id: "sig:pumpfun:trade:0", fields: ["/payload"], firstSlot: 5, incomingSlot: 5 }]);
  assert.equal(replay.id, "sig:0");
});
