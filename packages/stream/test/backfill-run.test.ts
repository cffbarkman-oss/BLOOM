import assert from "node:assert/strict";
import { test } from "node:test";
import { BackfillProgress } from "../src/backfill-progress.js";
import { runBackfill } from "../src/backfill-run.js";

test("the loop fetches every batch, saves after each, and a second run has nothing to do", async () => {
  const progress = new BackfillProgress();
  const saves: unknown[] = [];
  const calls: string[] = [];
  const provider = async (batch: { from: number; to: number }) => {
    calls.push(batch.from + "-" + batch.to);
    return [{ id: "e" + batch.from, slot: batch.from, payload: "x" }];
  };
  const result = await runBackfill([{ from: 0, to: 9 }], progress, provider, (state) => saves.push(state), { maxSlotsPerBatch: 4 });
  assert.deepEqual(calls, ["0-3", "4-7", "8-9"]);
  assert.equal(result.planned, 3);
  assert.equal(result.completed, 3);
  assert.equal(result.events.length, 3);
  assert.equal(saves.length, 3);
  assert.deepEqual(progress.toJSON(), [{ from: 0, to: 9 }]);

  const second = await runBackfill([{ from: 0, to: 9 }], progress, provider, () => undefined, { maxSlotsPerBatch: 4 });
  assert.equal(second.planned, 0);
  assert.equal(second.completed, 0);
});

test("a provider failure stops the loop, leaves that batch undone, and keeps earlier saves", async () => {
  const progress = new BackfillProgress();
  const saves: number[] = [];
  const provider = async (batch: { from: number; to: number }) => {
    if (batch.from === 4) throw new Error("provider down");
    return [{ id: "e" + batch.from, slot: batch.from, payload: "x" }];
  };
  const result = await runBackfill([{ from: 0, to: 9 }], progress, provider, () => saves.push(1), { maxSlotsPerBatch: 4 });
  assert.equal(result.completed, 1);
  assert.equal(result.failed?.range.from, 4);
  assert.match(result.failed?.error ?? "", /provider down/);
  assert.equal(saves.length, 1);
  assert.equal(progress.isCovered({ from: 4, to: 7 }), false);
});
