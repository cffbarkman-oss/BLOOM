// Synthetic and offline: transactions that a fetcher listed but has not read yet stay on record between polls.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { RpcTransaction } from "@bark/indexer";
import { readGapJournal, readPendingMarker } from "../src/history.js";
import { startScheduler, type SchedulerBatch } from "../src/scheduler.js";
import { FileEventStore } from "../src/store.js";

const row = (slot: number) => ({ slot, reason: "fetch-unavailable" as const });
const tx = (slot: number): RpcTransaction => ({
  signature: "s" + slot, slot, blockTime: 1, transaction: { message: { accountKeys: ["A"] } }, meta: { err: null },
});
const batch = (delivered: number[], waiting?: number[]): SchedulerBatch =>
  Object.assign(delivered.map(tx), waiting === undefined ? {} : { waitingGaps: waiting.map(row) });
const failure = (waiting?: number[]) => Object.assign(new Error("synthetic"), waiting === undefined ? {} : { waitingGaps: waiting.map(row) });

type Step = "recordPendingBatch" | "clearPendingBatch" | "append" | "recordHistoryGaps";

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "bark-waiting-gaps-synthetic-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "events.jsonl");
  return {
    file,
    marker: () => readPendingMarker(file + ".pending.json").gaps.map((gap) => gap.slot),
    journal: () => readGapJournal(file + ".history-gaps.jsonl").gaps.map((gap) => gap.slot),
    /** Run one poll per answer and `retries` more turns, then stop. `after` sees what is on record before the next poll. */
    async run(answers: Array<SchedulerBatch | Error | (() => SchedulerBatch)>, after: (poll: number, intervals: Array<[number, number]>) => void = () => {}, faults: Step[] = [], retries = 0) {
      const store = new FileEventStore(file);
      for (const step of ["recordPendingBatch", "clearPendingBatch", "append", "recordHistoryGaps"] as const) {
        const real = store[step].bind(store) as (...args: unknown[]) => unknown;
        (store as unknown as Record<Step, unknown>)[step] = (...args: unknown[]) => {
          if (faults[0] === step) {
            faults.shift();
            throw Object.assign(new Error("synthetic"), { code: "ENOSPC" });
          }
          return real(...args);
        };
      }
      const left = [...answers];
      let turns = 0;
      let done!: () => void;
      let fail!: (error: unknown) => void;
      const finished = new Promise<void>((resolve, reject) => {
        done = resolve;
        fail = reject;
      });
      const scheduler = startScheduler({
        store, source: "pumpfun", intervalMs: 10, decode: () => [],
        fetchBatch: async () => {
          const next = left.shift()!;
          const answer = typeof next === "function" ? next() : next;
          if (answer instanceof Error) throw answer;
          return answer;
        },
        sleep: () => {
          turns += 1;
          try {
            after(turns, scheduler.status().history!.unknownIntervals.map(({ from, to }) => [from, to]));
          } catch (error) {
            fail(error);
            throw error;
          }
          if (turns < answers.length + retries) return Promise.resolve();
          done();
          return new Promise<void>(() => {});
        },
      });
      await finished;
      await scheduler.stop();
    },
  };
}

test("waiting rows are on record until they are delivered, and leave nothing behind", async (t) => {
  const { file, run, marker, journal } = setup(t);
  await run([batch([9], [5, 6]), batch([]), batch([6], [5]), batch([5], []), batch([10])], (poll, intervals) => {
    const waiting = [[], [5, 6], [5, 6], [5], [], []][poll]!;
    assert.deepEqual(marker(), waiting, "after poll " + poll);
    assert.deepEqual(intervals, waiting.length === 0 ? [] : [[5, waiting.at(-1)]]);
    assert.deepEqual(new FileEventStore(file).historyStatus().unknownIntervals.length, intervals.length);
  });
  assert.deepEqual(journal(), []);
  assert.equal(existsSync(file + ".pending.json"), false);
});

test("a stop leaves waiting rows on record, and the next process keeps them for good", async (t) => {
  const { run, marker, journal } = setup(t);
  await run([batch([9], [5, 6])]);
  assert.deepEqual(marker(), [5, 6]);
  assert.deepEqual(journal(), []);
  await run([batch([], []), batch([20], [15]), batch([15], [])], (poll) => {
    assert.deepEqual([marker(), journal()], [[[5, 6], []], [[15], [5, 6]], [[], [5, 6]]][poll - 1], "after poll " + poll);
  });
});

test("a failed poll updates the waiting rows if it says what waits", async (t) => {
  const { run, marker, journal } = setup(t);
  await run([failure([7, 8]), failure(), batch([8], [7]), failure([]), batch([])], (poll) => {
    assert.deepEqual(marker(), [[7, 8], [7, 8], [7], [], []][poll - 1], "after poll " + poll);
  });
  // The scheduler's own record of a poll that failed without saying more.
  assert.deepEqual(journal().filter((slot) => slot !== null), []);
});

for (const [fault, during] of [
  ["recordPendingBatch", []], ["append", [5, 6, 9]], ["clearPendingBatch", undefined],
] as const) {
  test("when " + fault + " fails, both the batch and the waiting rows stay on record until the retry", async (t) => {
    const { run, marker, journal } = setup(t);
    const faults: Step[] = [fault];
    const last = fault === "clearPendingBatch" ? [] : [5, 6];
    await run([batch([9], last)], (turn, intervals) => {
      if (turn > 1) return;
      assert.deepEqual([...marker()].sort((a, b) => a! - b!), during ?? [9]);
      assert.deepEqual(intervals, last.length > 0 ? [[5, 6], [9, 9]] : [[9, 9]]);
    }, faults, 1);
    assert.deepEqual(marker(), last);
    assert.deepEqual(journal(), []);
  });
}

test("a batch that cannot be written stays on record with the waiting rows, however often it is tried", async (t) => {
  const { run, marker } = setup(t);
  await run([batch([9], [5, 6])], (turn) => {
    assert.deepEqual([...marker()].sort((a, b) => a! - b!), turn < 3 ? [5, 6, 9] : [5, 6]);
  }, ["append", "append"], 2);
});

test("a stop while a batch cannot be written keeps the batch and the waiting rows on record", async (t) => {
  const { run, marker } = setup(t);
  await assert.rejects(run([batch([9], [5, 6])], () => {}, ["append"]), /unpersisted/);
  assert.deepEqual([...marker()].sort((a, b) => a! - b!), [5, 6, 9]);
});

test("waiting rows that could not be written are written later, or by the stop", async (t) => {
  for (const answers of [[failure([7]), batch([])], [failure([7]), failure()], [failure([7])], [batch([], [7])]]) {
    const { run, marker } = setup(t);
    await run(answers, (poll, intervals) => {
      assert.deepEqual(marker(), poll === 1 ? [] : [7]);
      assert.deepEqual(intervals, [[7, 7]]);
    }, ["recordPendingBatch"]);
    assert.deepEqual(marker(), [7]);
  }
});

test("no poll starts while waiting rows are still to be written", async (t) => {
  const { run, marker } = setup(t);
  const during: unknown[] = [];
  const next = () => {
    during.push(marker());
    return batch([7], []);
  };
  await run([failure([7]), next], () => {}, ["recordPendingBatch", "recordPendingBatch"], 1);
  assert.deepEqual(during, [[7]]);
  assert.deepEqual(marker(), []);
});

test("a poll that ends after the deadline of a stop is not written, and the stop says so", async (t) => {
  const { file } = setup(t);
  let answer!: (batch: SchedulerBatch) => void;
  const scheduler = startScheduler({
    store: new FileEventStore(file), source: "pumpfun", intervalMs: 10, decode: () => [],
    fetchBatch: () => new Promise((resolve) => { answer = resolve; }),
  });
  await new Promise<void>((resolve) => { setImmediate(resolve); });
  const stopped = scheduler.stop(AbortSignal.abort());
  answer(batch([], [7]));
  await assert.rejects(stopped, /unpersisted/);
  assert.equal(existsSync(file + ".pending.json"), false);
});

test("a stop that cannot write the waiting rows says so", async (t) => {
  const { run } = setup(t);
  // Once in the poll, once in the stop.
  await assert.rejects(run([failure([7])], () => {}, ["recordPendingBatch", "recordPendingBatch"]), /unpersisted/);
});
