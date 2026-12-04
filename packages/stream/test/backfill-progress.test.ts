import assert from "node:assert/strict";
import { test } from "node:test";
import { BackfillProgress } from "../src/backfill-progress.js";

test("adjacent batches merge and cover the whole span", () => {
  const progress = new BackfillProgress();
  progress.markDone({ from: 0, to: 3 });
  progress.markDone({ from: 4, to: 7 });
  assert.deepEqual(progress.toJSON(), [{ from: 0, to: 7 }]);
  assert.equal(progress.isCovered({ from: 0, to: 7 }), true);
  assert.equal(progress.isCovered({ from: 2, to: 5 }), true);
  assert.equal(progress.isCovered({ from: 6, to: 9 }), false);
});

test("remaining keeps a partly covered batch, which is the conservative direction", () => {
  const progress = new BackfillProgress();
  progress.markDone({ from: 0, to: 3 });
  const remaining = progress.remaining([{ from: 0, to: 3 }, { from: 2, to: 5 }, { from: 8, to: 9 }]);
  assert.deepEqual(remaining, [{ from: 2, to: 5 }, { from: 8, to: 9 }]);
});

test("progress round-trips through JSON and skips corrupt entries", () => {
  const progress = BackfillProgress.fromJSON([{ from: 0, to: 4 }, { from: 10, to: 10 }, { from: 9, to: 2 }, null, { from: "x" }]);
  assert.deepEqual(progress.toJSON(), [{ from: 0, to: 4 }, { from: 10, to: 10 }]);
  const restored = BackfillProgress.fromJSON(progress.toJSON());
  assert.equal(restored.isCovered({ from: 0, to: 4 }), true);
  assert.equal(BackfillProgress.fromJSON("nonsense").toJSON().length, 0);
});

test("AUD-075: overlapping pending batches are returned without redundant slot work", () => {
  const progress = BackfillProgress.fromJSON([{ from: 1, to: 3 }]);
  assert.deepEqual(progress.remaining([
    { from: 4, to: 6 }, { from: 1, to: 3 }, { from: 5, to: 7 }, { from: 9, to: 10 },
  ]), [{ from: 4, to: 6 }, { from: 7, to: 7 }, { from: 9, to: 10 }]);
  const overlappingBatches = [{ from: 4, to: 6, slots: 3 }, { from: 5, to: 7, slots: 3 }];
  assert.deepEqual(progress.remaining(overlappingBatches), [{ from: 4, to: 6, slots: 3 }, { from: 7, to: 7, slots: 1 }]);
});

test("AUD-140: checkpoints never acquire coverage outside the safe integer slot domain", () => {
  const unsafe = Number.MAX_SAFE_INTEGER + 1;
  const progress = BackfillProgress.fromJSON([{ from: 2, to: 3 }, { from: unsafe, to: unsafe }]);
  assert.deepEqual(progress.toJSON(), [{ from: 2, to: 3 }]);
  assert.throws(() => progress.markDone({ from: unsafe, to: unsafe }), /safe integer/);
  assert.throws(() => progress.isCovered({ from: unsafe, to: unsafe }), /safe integer/);
  assert.deepEqual(progress.toJSON(), [{ from: 2, to: 3 }]);
});
