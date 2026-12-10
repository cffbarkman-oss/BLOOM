import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { mergeBackfill, mergeBackfillWithConflicts } from "../src/backfill.js";

const occurrence = {
  id: "s:pumpfun:trade:0", signature: "s", source: "pumpfun" as const,
  kind: "trade" as const, slot: 1, index: 0,
};
const fixture = { ...occurrence, payload: { synthetic: true } };

test("AUD-016: replay cannot remove a known transaction position (r2 regression)", () => {
  const positioned = { ...fixture, transactionIndex: 4 };
  assert.deepEqual(mergeBackfill([positioned], [fixture]), [positioned]);
  assert.deepEqual(mergeBackfill([fixture], [positioned]), [positioned]);
});

test("compatible partial replay is order-insensitive and preserves all known fields", () => {
  fc.assert(fc.property(
    fc.nat(), fc.bigInt(), fc.string(), fc.boolean(), fc.boolean(),
    (transactionIndex, amount, label, leftKnown, rightKnown) => {
      const full = { ...fixture, transactionIndex, payload: { synthetic: true, amount, metadata: { label } } };
      const a = {
        ...fixture, ...(leftKnown ? { transactionIndex } : {}),
        payload: { synthetic: true, amount, metadata: rightKnown ? { label } : {} },
      };
      const b = {
        ...fixture, ...(!leftKnown ? { transactionIndex } : {}),
        payload: { synthetic: true, metadata: !rightKnown ? { label } : {} },
      };
      assert.deepEqual(mergeBackfill([a], [b]), [full]);
      assert.deepEqual(mergeBackfill([b], [a]), [full]);
      assert.deepEqual(mergeBackfill([full], [full]), [full]);
    },
  ), { numRuns: 200, seed: 20 });
});

test("contradictory replay preserves first evidence, rejects enrichment and reports fields", () => {
  fc.assert(fc.property(fc.nat({ max: 100_000 }), fc.bigInt(), (position, amount) => {
    const first = { ...fixture, transactionIndex: position, payload: { synthetic: true, amount } };
    const incoming = { ...fixture, transactionIndex: position + 1, payload: { synthetic: true, amount: amount + 1n, extra: true } };
    const before = structuredClone(first);
    const result = mergeBackfillWithConflicts([first], [incoming]);
    assert.deepEqual(result.events, [first]);
    assert.deepEqual(result.conflicts, [{
      id: fixture.id, fields: ["/payload/amount", "/transactionIndex"], firstSlot: 1, incomingSlot: 1,
    }]);
    assert.deepEqual(first, before);
    assert.deepEqual(mergeBackfillWithConflicts([incoming], [first]).events, [incoming]);
  }), { numRuns: 200, seed: 21 });
});

test("AUD-017/018: same occurrence across ID formats but a contradictory slot is not finality repair", () => {
  const legacy = { ...fixture, id: "s:0" };
  const finalizedObservation = { ...fixture, slot: 2, transactionIndex: 3 };
  const result = mergeBackfillWithConflicts([legacy], [finalizedObservation]);
  assert.deepEqual(result.events, [fixture]);
  assert.deepEqual(result.conflicts, [{
    id: fixture.id, fields: ["/slot"], firstSlot: 1, incomingSlot: 2,
  }]);
});
