import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { eventId, type EventEnvelope } from "../src/events.js";
import { applyRollback, type CommittedEvent, type StreamCommitment } from "../src/rollback.js";

function observed(
  signature: string,
  slot: number,
  commitment: StreamCommitment,
  transactionIndex?: number,
): CommittedEvent {
  const event: EventEnvelope = {
    id: eventId(signature, 0, "pumpfun", "trade"),
    kind: "trade",
    source: "pumpfun",
    slot,
    index: 0,
    blockTime: 1_700_000_000 + slot,
    signature,
    payload: { synthetic: true },
    ...(transactionIndex === undefined ? {} : { transactionIndex }),
  };
  return { event, commitment };
}

const ids = (events: CommittedEvent[]): string[] => events.map((e) => e.event.id);

describe("applyRollback", () => {
  test("rollback mid-batch drops non-finalized events above the slot and keeps the slot itself", () => {
    const batch = [
      observed("sig-a", 100, "finalized", 0),
      observed("sig-b", 101, "confirmed", 0),
      observed("sig-c", 102, "processed", 0),
      observed("sig-d", 102, "confirmed", 1),
      observed("sig-e", 103, "processed", 0),
    ];
    const result = applyRollback(batch, { slot: 101 });
    assert.deepEqual(ids(result.kept), ["sig-a:pumpfun:trade:0", "sig-b:pumpfun:trade:0"]);
    assert.deepEqual(ids(result.removed), [
      "sig-c:pumpfun:trade:0",
      "sig-d:pumpfun:trade:0",
      "sig-e:pumpfun:trade:0",
    ]);
    assert.deepEqual(result.finalizedAboveSlot, []);
    assert.equal(batch.length, 5, "input is not mutated");
  });

  test("finalized events above the rollback slot are kept and reported as a conflict", () => {
    const batch = [
      observed("sig-a", 100, "processed", 0),
      observed("sig-b", 105, "finalized", 0),
      observed("sig-c", 105, "processed", 1),
    ];
    const result = applyRollback(batch, { slot: 100 });
    assert.deepEqual(ids(result.kept), ["sig-a:pumpfun:trade:0", "sig-b:pumpfun:trade:0"]);
    assert.deepEqual(ids(result.removed), ["sig-c:pumpfun:trade:0"]);
    assert.deepEqual(ids(result.finalizedAboveSlot), ["sig-b:pumpfun:trade:0"]);
    assert.equal(result.removed.some((e) => e.commitment === "finalized"), false);
  });

  test("a rollback below every event never removes a finalized event", () => {
    const batch = [observed("sig-a", 7, "finalized", 0), observed("sig-b", 9, "finalized", 2)];
    const result = applyRollback(batch, { slot: 0 });
    assert.deepEqual(ids(result.kept), ids(batch));
    assert.deepEqual(result.removed, []);
    assert.equal(result.finalizedAboveSlot.length, 2);
  });

  test("a repeated notice is idempotent", () => {
    const batch = [
      observed("sig-a", 50, "confirmed", 0),
      observed("sig-b", 51, "processed", 0),
      observed("sig-c", 52, "finalized", 0),
    ];
    const first = applyRollback(batch, { slot: 50 });
    const second = applyRollback(first.kept, { slot: 50 });
    assert.deepEqual(second.kept, first.kept);
    assert.deepEqual(second.removed, []);
    assert.deepEqual(second.finalizedAboveSlot, first.finalizedAboveSlot);
    // A later, deeper notice composes with an earlier one like the deeper notice alone.
    const deeper = applyRollback(first.kept, { slot: 49 });
    assert.deepEqual(deeper.kept, applyRollback(batch, { slot: 49 }).kept);
  });

  test("output order is replay order, independent of delivery order", () => {
    const batch = [
      observed("sig-c", 12, "processed", 1),
      observed("sig-a", 10, "confirmed", 3),
      observed("sig-d", 12, "confirmed", 0),
      observed("sig-b", 10, "processed", 1),
      observed("sig-e", 11, "finalized"),
    ];
    const forward = applyRollback(batch, { slot: 10 });
    const reversed = applyRollback([...batch].reverse(), { slot: 10 });
    assert.deepEqual(forward, reversed);
    assert.deepEqual(ids(forward.kept), ["sig-b:pumpfun:trade:0", "sig-a:pumpfun:trade:0", "sig-e:pumpfun:trade:0"]);
    assert.deepEqual(ids(forward.removed), ["sig-d:pumpfun:trade:0", "sig-c:pumpfun:trade:0"]);
  });

  test("an event seen at processed and at finalized above the slot is kept once and never removed", () => {
    const processed = observed("sig-x", 105, "processed", 0);
    const finalized = observed("sig-x", 105, "finalized", 0);
    for (const batch of [[processed, finalized], [finalized, processed]]) {
      const result = applyRollback(batch, { slot: 100 });
      assert.deepEqual(result.removed, []);
      assert.deepEqual(result.kept, [finalized]);
      assert.deepEqual(result.finalizedAboveSlot, [finalized]);
    }
  });

  test("duplicate observations give one entry per id, whatever the delivery order", () => {
    const batch = [
      observed("sig-a", 10, "confirmed", 0),
      observed("sig-a", 10, "processed", 0),
      observed("sig-a", 10, "finalized", 0),
      observed("sig-b", 12, "processed", 0),
      observed("sig-b", 12, "confirmed", 0),
    ];
    const forward = applyRollback(batch, { slot: 11 });
    const reversed = applyRollback([...batch].reverse(), { slot: 11 });
    assert.deepEqual(forward, reversed);
    assert.deepEqual(forward.kept, [batch[2]]);
    assert.deepEqual(forward.removed, [batch[4]]);
    const keptIds = new Set(ids(forward.kept));
    assert.equal(ids(forward.removed).some((id) => keptIds.has(id)), false);
  });

  test("an id also observed at or below the slot on a surviving fork is kept, not removed", () => {
    const abandoned = observed("sig-y", 105, "confirmed", 0);
    const surviving = observed("sig-y", 103, "processed", 0);
    const result = applyRollback([abandoned, surviving], { slot: 104 });
    assert.deepEqual(result.kept, [surviving]);
    assert.deepEqual(result.removed, []);
  });

  test("malformed notices, slots and commitments are refused", () => {
    const batch = [observed("sig-a", 1, "processed", 0)];
    for (const slot of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => applyRollback(batch, { slot }), RangeError);
    }
    const unknown = { ...batch[0]!, commitment: "rooted" as unknown as StreamCommitment };
    assert.throws(() => applyRollback([unknown], { slot: 0 }), /unknown commitment/);
    const badSlot = observed("sig-b", -3, "processed", 0);
    assert.throws(() => applyRollback([badSlot], { slot: 0 }), /slot must be/);
  });
});
