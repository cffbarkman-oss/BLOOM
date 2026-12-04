import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BackfillProgress } from "../src/backfill-progress.js";
import { runBackfill, type BackfillSink } from "../src/backfill-run.js";
import { mergeBackfill, mergeBackfillWithConflicts, ReplayConflictError, type ReplayConflict } from "../src/backfill.js";

test("the loop fetches every batch, saves after each, and a second run has nothing to do", async () => {
  const progress = new BackfillProgress();
  const saves: unknown[] = [];
  const calls: string[] = [];
  const provider = async (batch: { from: number; to: number }) => {
    calls.push(batch.from + "-" + batch.to);
    return [{ id: "e" + batch.from, slot: batch.from, payload: "x" }];
  };
  const commits: string[] = [];
  const sink: BackfillSink<string> = {
    commitEvents: (events) => { commits.push(...events.map((event) => event.id)); },
    saveProgress: (state) => { saves.push(state); },
  };
  const result = await runBackfill([{ from: 0, to: 9 }], progress, provider, sink, { maxSlotsPerBatch: 4 });
  assert.deepEqual(calls, ["0-3", "4-7", "8-9"]);
  assert.equal(result.planned, 3);
  assert.equal(result.completed, 3);
  assert.equal(result.events.length, 3);
  assert.deepEqual(commits, ["e0", "e4", "e8"]);
  assert.equal(saves.length, 3);
  assert.deepEqual(progress.toJSON(), [{ from: 0, to: 9 }]);

  const second = await runBackfill([{ from: 0, to: 9 }], progress, provider, sink, { maxSlotsPerBatch: 4 });
  assert.equal(second.planned, 0);
  assert.equal(second.completed, 0);
});

test("AUD-075: overlapping gaps only fetch each pending slot once", async () => {
  const progress = BackfillProgress.fromJSON([{ from: 0, to: 3 }]);
  const calls: Array<{ from: number; to: number }> = [];
  const result = await runBackfill([{ from: 4, to: 7 }, { from: 0, to: 5 }, { from: 7, to: 9 }], progress, async ({ from, to }) => {
    calls.push({ from, to });
    return [];
  }, {
    commitEvents: () => undefined,
    saveProgress: () => undefined,
  }, { maxSlotsPerBatch: 4 });
  assert.deepEqual(calls, [{ from: 4, to: 7 }, { from: 8, to: 9 }]);
  assert.equal(result.planned, 2);
  assert.equal(result.completed, 2);
  assert.deepEqual(progress.toJSON(), [{ from: 0, to: 9 }]);
});

test("a provider failure stops the loop, leaves that batch undone, and keeps earlier saves", async () => {
  const progress = new BackfillProgress();
  const saves: number[] = [];
  const provider = async (batch: { from: number; to: number }) => {
    if (batch.from === 4) throw new Error("provider down");
    return [{ id: "e" + batch.from, slot: batch.from, payload: "x" }];
  };
  const result = await runBackfill([{ from: 0, to: 9 }], progress, provider, {
    commitEvents: () => undefined,
    saveProgress: () => { saves.push(1); },
  }, { maxSlotsPerBatch: 4 });
  assert.equal(result.completed, 1);
  assert.equal(result.failed?.range.from, 4);
  assert.match(result.failed?.error ?? "", /provider down/);
  assert.equal(saves.length, 1);
  assert.equal(progress.isCovered({ from: 4, to: 7 }), false);
});

test("a checkpoint save failure leaves the failed batch pending for retry", async () => {
  const progress = new BackfillProgress();
  const gaps = [{ from: 0, to: 7 }];
  const options = { maxSlotsPerBatch: 4 };
  const provider = async (batch: { from: number; to: number }) => [{ id: "e" + batch.from, slot: batch.from, payload: "x" }];
  const failed = await runBackfill(gaps, progress, provider, {
    commitEvents: () => undefined,
    saveProgress: (state) => {
      if (state[0]?.to === 7) throw new Error("save failed");
    },
  }, options);
  assert.equal(failed.completed, 1);
  assert.deepEqual(failed.failed, { range: { from: 4, to: 7, slots: 4 }, error: "save failed" });
  assert.deepEqual(progress.toJSON(), [{ from: 0, to: 3 }]);

  const retry = await runBackfill(gaps, progress, provider, {
    commitEvents: () => undefined,
    saveProgress: () => undefined,
  }, options);
  assert.equal(retry.planned, 1);
  assert.equal(retry.completed, 1);
  assert.deepEqual(retry.events.map((event) => event.id), ["e4"]);
  assert.deepEqual(progress.toJSON(), [{ from: 0, to: 7 }]);
});

test("an event sink failure leaves the batch pending without saving its checkpoint", async () => {
  const progress = new BackfillProgress();
  let saves = 0;
  const result = await runBackfill([{ from: 1, to: 1 }], progress, async () => [{ id: "e1", slot: 1, payload: "x" }], {
    commitEvents: async () => { throw new Error("event write failed"); },
    saveProgress: () => { saves += 1; },
  });
  assert.equal(result.completed, 0);
  assert.equal(result.failed?.error, "event write failed");
  assert.equal(saves, 0);
  assert.deepEqual(result.events, []);
  assert.deepEqual(progress.toJSON(), []);
});

test("restart between event and checkpoint commits replays the batch without duplicating stored events", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "bark-backfill-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const eventsPath = join(dir, "events.json");
  const progressPath = join(dir, "progress.json");
  await writeFile(eventsPath, "[]");
  await writeFile(progressPath, "[]");
  const gaps = [{ from: 1, to: 1 }];
  const expected = [{ id: "e1", slot: 1, payload: "x" }];
  const provider = async () => expected;
  const progress = new BackfillProgress();
  const commitEvents: BackfillSink<string>["commitEvents"] = async (events) => {
    const stored = JSON.parse(await readFile(eventsPath, "utf8"));
    await writeFile(eventsPath, JSON.stringify(mergeBackfill(stored, events)));
  };
  const failed = await runBackfill(gaps, progress, provider, {
    commitEvents,
    saveProgress: async () => {
      assert.deepEqual(JSON.parse(await readFile(eventsPath, "utf8")), expected);
      assert.deepEqual(progress.toJSON(), []);
      throw new Error("interrupted before checkpoint");
    },
  });
  assert.equal(failed.completed, 0);
  assert.equal(failed.failed?.error, "interrupted before checkpoint");
  assert.deepEqual(progress.toJSON(), []);
  assert.deepEqual(JSON.parse(await readFile(eventsPath, "utf8")), expected);

  const restored = BackfillProgress.fromJSON(JSON.parse(await readFile(progressPath, "utf8")));
  const sink: BackfillSink<string> = {
    commitEvents,
    saveProgress: async (state) => {
      assert.deepEqual(restored.toJSON(), []);
      await writeFile(progressPath, JSON.stringify(state));
    },
  };
  const retry = await runBackfill(gaps, restored, provider, sink);
  assert.equal(retry.planned, 1);
  assert.equal(retry.completed, 1);
  assert.deepEqual(restored.toJSON(), gaps);
  assert.deepEqual(JSON.parse(await readFile(eventsPath, "utf8")), expected);
  const restarted = BackfillProgress.fromJSON(JSON.parse(await readFile(progressPath, "utf8")));
  assert.equal((await runBackfill(gaps, restarted, provider, sink)).planned, 0);
});

test("contradictory replay records a conflict without marking its range covered", async () => {
  const first = { id: "synthetic:0", slot: 1, transactionIndex: 4, payload: { synthetic: true } };
  const incoming = { ...first, transactionIndex: 5 };
  const progress = new BackfillProgress();
  const stored = [first];
  const conflicts: ReplayConflict[] = [];
  let saves = 0;
  const result = await runBackfill([{ from: 1, to: 1 }], progress, async () => [incoming], {
    commitEvents: events => {
      const merged = mergeBackfillWithConflicts(stored, events);
      conflicts.push(...merged.conflicts);
      if (merged.conflicts.length > 0) throw new ReplayConflictError(merged.conflicts);
    },
    saveProgress: () => { saves += 1; },
  });
  assert.deepEqual(stored, [first]);
  assert.deepEqual(conflicts, [{ id: first.id, fields: ["/transactionIndex"], firstSlot: 1, incomingSlot: 1 }]);
  assert.equal(result.completed, 0);
  assert.match(result.failed?.error ?? "", /conflicting replay/);
  assert.equal(saves, 0);
  assert.deepEqual(progress.toJSON(), []);
});
