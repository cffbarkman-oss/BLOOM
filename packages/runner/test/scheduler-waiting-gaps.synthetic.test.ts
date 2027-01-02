// Synthetic and offline: transactions that a fetcher listed but has not read yet stay on record between polls.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { RpcTransaction } from "@bark/indexer";
import { readGapJournal, readPendingMarker } from "../src/history.js";
import { runOnce } from "../src/runner.js";
import { startScheduler, type SchedulerBatch } from "../src/scheduler.js";
import { FileEventStore, type FetchGap } from "../src/store.js";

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
        store, source: "pumpfun", intervalMs: 10, decode: () => [], logger: { log() {} },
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

const unknown = { slot: null, reason: "fetch-expired" as const };
/** A batch or an error whose fetcher learned more after it. */
const later = <T extends object>(from: T, outstanding: () => Promise<Pick<SchedulerBatch, "historyGaps" | "waitingGaps">>): T =>
  Object.assign(from, { outstanding });

test("what a fetcher learns after its last batch is on record before a stop resolves, and after a restart", async (t) => {
  for (const [name, answers] of [
    ["a batch", (found: Parameters<typeof later>[1]) => [later(batch([9], [5]), found)]],
    ["an earlier batch", (found: Parameters<typeof later>[1]) => [later(batch([9], [5]), found), batch([], [5]), failure()]],
    ["an error", (found: Parameters<typeof later>[1]) => [later(failure([5]), found)]],
  ] as const) {
    const { file, run, marker, journal } = setup(t);
    let asked = 0;
    await run(answers(async () => {
      asked += 1;
      return { historyGaps: [unknown], waitingGaps: [5, 6, 7].map(row) };
    }));
    assert.equal(asked, 1, name);
    assert.deepEqual(marker(), [5, 6, 7], name);
    assert.ok(journal().includes(null), name);
    const reopened = new FileEventStore(file).historyStatus();
    assert.deepEqual([reopened.unknownIntervals, reopened.unknownExtent], [[{ from: 5, to: 7, status: "unknown" }], true]);
    await run([batch([20], [])]);
    assert.deepEqual(marker(), []);
    assert.deepEqual(new FileEventStore(file).historyStatus().unknownIntervals, reopened.unknownIntervals, "for good");
  }
});

test("a stop whose late evidence cannot be read or written does not pass for a clean one", async (t) => {
  const found = async () => ({ historyGaps: [unknown], waitingGaps: [row(5)] });
  const broken = setup(t);
  await broken.run([later(batch([9], []), () => Promise.reject(new Error("synthetic")))]);
  assert.deepEqual(broken.journal(), [null], "that it is not known is on record");
  for (const step of ["recordHistoryGaps", "recordPendingBatch"] as const) {
    const { run } = setup(t);
    const faults: Step[] = [];
    await assert.rejects(run([later(batch([], []), found)], () => { faults.push(step); }, faults), /unpersisted/, step);
  }
  const { run, marker } = setup(t);
  await assert.rejects(run([later(batch([9], [5]), async () => ({ waitingGaps: [5, 6].map(row) }))], () => {}, ["append"]), /unpersisted/);
  assert.deepEqual(marker(), [9, 5, 6], "beside the batch that could not be written");
});

test("a stop waits for late evidence no longer than its deadline", async (t) => {
  for (const [name, outstanding, resolves] of [
    ["never answers", () => new Promise<never>(() => {}), false],
    ["has more", async () => ({ historyGaps: [], waitingGaps: [5, 6].map(row) }), false],
    ["has nothing new", async () => ({ historyGaps: [], waitingGaps: [row(5)] }), true],
  ] as const) {
    for (const aborted of [true, false]) {
      const { file, marker } = setup(t);
      let polled!: () => void;
      const once = new Promise<void>((resolve) => { polled = resolve; });
      const scheduler = startScheduler({
        store: new FileEventStore(file), source: "pumpfun", intervalMs: 10, decode: () => [],
        fetchBatch: async () => later(batch([9], [5]), outstanding),
        sleep: () => { polled(); return new Promise<void>(() => {}); },
      });
      await once;
      const deadline = new AbortController();
      if (aborted) deadline.abort();
      const stopped = scheduler.stop(deadline.signal);
      if (name === "never answers") deadline.abort();
      // Before the deadline there is time to write what is new.
      if (resolves || (!aborted && name === "has more")) await stopped;
      else await assert.rejects(stopped, /unpersisted/, name);
      assert.deepEqual(marker(), !aborted && name === "has more" ? [5, 6] : [5], name);
    }
  }
});

test("lost reads fill at most a thousand rows of the journal, each signature once", async (t) => {
  const { file } = setup(t);
  const store = new FileEventStore(file);
  const rows = () => readGapJournal(file + ".history-gaps.jsonl").gaps;
  const missing = (from: number, attempts: number) => Object.assign([tx(1_000_000 + from)], {
    historyGaps: Array.from({ length: 10 }, (_, at) => ({
      signature: "s" + (from + at), slot: from + at, reason: attempts < 3 ? "fetch-unavailable" as const : "fetch-expired" as const, attempts,
    })),
  });
  const cut = { trades: [], unreadable: 1, unpriceable: 1 };
  // 900 runs would print more than a megabyte of log lines.
  const logger = { log() {} };
  for (let round = 0; round < 300; round += 1) {
    for (const attempts of [1, 2, 3]) runOnce(store, missing(10 * round, attempts), "pumpfun", () => cut, { logger });
    if (round === 9) assert.equal(rows().length, 110, "ten that were never read and one that was not readable, per round");
  }
  assert.equal(rows().length, 1_000);
  assert.deepEqual(rows().at(-1), { source: "pumpfun", ...unknown });
  const named = rows().map((gap) => gap.signature).slice(0, -1);
  assert.equal(new Set(named).size, 999);
  const { unknownExtent, unknownIntervals } = new FileEventStore(file).historyStatus();
  assert.deepEqual([unknownExtent, unknownIntervals[0]!.from], [true, 0]);
  // The limit is that of the file: a new process gets no new room, and removes nothing.
  const before = rows();
  runOnce(new FileEventStore(file), missing(5_000, 1), "pumpfun", () => [], { logger });
  assert.deepEqual(rows(), before);
});

test("markers that restarts turn into gaps share the thousand rows, over many starts and many stores", async (t) => {
  const { file, run } = setup(t);
  const rows = () => readGapJournal(file + ".history-gaps.jsonl").gaps;
  const slots = (start: number) => Array.from({ length: 501 }, (_, at) => 1_000 * start + at);
  for (let start = 0; start < 6; start += 1) {
    const before = rows();
    await run([batch([], slots(start))]);
    assert.deepEqual(rows().slice(0, before.length), before, "nothing is removed");
    assert.equal(rows().length, [0, 501, 1_000, 1_000, 1_000, 1_000][start]);
  }
  assert.deepEqual(rows().at(-1), { source: "pumpfun", ...unknown });
  assert.equal(new FileEventStore(file).historyStatus().unknownExtent, true);
  // The same with one store for all starts. Each start brings the same slots.
  const other = setup(t);
  const store = new FileEventStore(other.file);
  const marker = (start: number) => slots(start).map((slot) => ({ source: "pumpfun" as const, ...row(slot) }));
  for (let start = 0; start < 4; start += 1) store.recordPendingBatch(marker(0));
  assert.equal(other.journal().length, 501, "each slot once");
  assert.equal(store.historyStatus().unknownExtent, false);
  for (let start = 1; start < 5; start += 1) store.recordPendingBatch(marker(start));
  assert.equal(other.journal().length, 1_000);
  assert.equal(store.historyStatus().unknownExtent, true);
});

test("a journal that is longer than the limit already keeps every row and gets one that says more is missing", async (t) => {
  const { file, journal } = setup(t);
  const old = Array.from({ length: 1_500 }, (_, slot) => ({ source: "pumpfun" as const, slot, reason: "fetch-expired" as const }));
  new FileEventStore(file).recordHistoryGaps(old);
  for (const slot of [2_000, 2_001]) new FileEventStore(file).recordHistoryGaps([{ ...old[0]!, slot }], true);
  assert.deepEqual(journal(), [...old.map((gap) => gap.slot), null]);
});

test("a transaction that is missing at one slot and unreadable at another is on record at both", async (t) => {
  const { file, journal } = setup(t);
  const store = new FileEventStore(file);
  const missing = Object.assign([] as RpcTransaction[], { historyGaps: [{ signature: "s2", slot: 1, reason: "fetch-unavailable" as const, attempts: 1 }] });
  for (let round = 0; round < 2; round += 1) {
    runOnce(store, missing, "pumpfun", () => []);
    runOnce(store, [tx(2)], "pumpfun", () => ({ trades: [], unreadable: 0, unpriceable: 1 }));
  }
  assert.deepEqual(journal(), [1, 2]);
  // A hole in the list of a fetcher is skipped. It must not stop the batch.
  const sparse = Object.assign([tx(3)], { historyGaps: Object.assign([], { 1: row(4) }) as unknown as NonNullable<SchedulerBatch["historyGaps"]> });
  runOnce(store, sparse, "pumpfun", () => []);
  assert.deepEqual(journal(), [1, 2, 4]);
});

test("a stop during the first poll records what that poll had listed, or rejects", async (t) => {
  for (const late of [false, true]) {
    const { file, marker, journal } = setup(t);
    const store = new FileEventStore(file);
    const scheduler = startScheduler({
      store, source: "pumpfun", intervalMs: 10, decode: () => [],
      fetchBatch: (signal) => new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          reject(later(signal.reason as Error, async () => ({ historyGaps: [unknown], waitingGaps: [5, 6].map(row) })));
        }, { once: true });
      }),
    });
    await new Promise<void>((resolve) => { setImmediate(resolve); });
    if (late) await assert.rejects(scheduler.stop(AbortSignal.abort()), /unpersisted/);
    else await scheduler.stop();
    assert.deepEqual([marker(), journal()], late ? [[], []] : [[5, 6], [null]]);
    assert.deepEqual(scheduler.status().history!.unknownIntervals, [{ from: 5, to: 6, status: "unknown" }]);
    assert.equal(scheduler.status().failures, 0);
  }
});

test("rejected polls share the same thousand rows, and a failed write does not count", async (t) => {
  const { run, journal } = setup(t);
  const polls = Array.from({ length: 300 }, (_, at) => Object.assign(failure(), {
    historyGaps: Array.from({ length: 5 }, (_, more) => ({ signature: "s" + (5 * at + more), slot: 5 * at + more, reason: "fetch-unavailable" as const, attempts: 1 })),
  }));
  await run([...polls, batch([])], () => {}, ["recordHistoryGaps"]);
  assert.deepEqual(journal(), [...Array.from({ length: 999 }, (_, at) => at), null]);
});

const buy = ({ signature }: RpcTransaction) =>
  [{ mint: "A", price: Number(signature.slice(1)), baseSize: 1n, quoteSize: 1n, trader: "T", side: "buy" as const }];
/** Two trades of slot 9 and the list that their positions come from. */
const placed = (list = ["b1", "b3"]) => Object.assign(["b1", "b3"].map((signature) => ({ ...tx(9), signature, transactionIndex: list.indexOf(signature) })), {
  positionLists: new Map([[9, new Map(list.map((signature, at) => [signature, at] as const))]]),
});
const quiet = { logger: { log() {} } };
const positionsIn = (file: string) => new FileEventStore(file).all().map((event) => event.transactionIndex);

test("a slot with rows that an earlier process left behind gets positions only if its list has all of them", async (t) => {
  const many = Array.from({ length: 101 }, (_, at) => "b" + at);
  for (const [name, left, list, known] of [
    ["one is missing", { signatures: ["b1", "b2", "b3"] }, undefined, false],
    ["all are there", { signatures: ["b1", "b2", "b3"] }, ["b1", "b2", "b3"], true],
    ["none has a name", { signatures: [] }, undefined, true],
    ["the record does not say which", {}, undefined, false],
    ["the record has something else there", { signatures: [7] }, undefined, false],
    ["there are more than a record names", { signatures: many }, many, false],
    ["they are of another slot", { slot: 8, signatures: ["b2"] }, undefined, true],
  ] as Array<[string, Partial<ReturnType<typeof row>> & { signatures?: string[] }, string[] | undefined, boolean]>) {
    for (const where of ["waiting", "lost"]) {
      const { file, run, marker, journal } = setup(t);
      const gap = { ...row(9), ...left };
      await run([Object.assign([], where === "waiting" ? { waitingGaps: [gap] } : { historyGaps: [{ ...gap, reason: "fetch-expired" as const }] })]);
      assert.deepEqual([marker(), journal()], where === "waiting" ? [[gap.slot], []] : [[], [gap.slot]], name);
      assert.equal(readFileSync(file + (where === "waiting" ? ".pending.json" : ".history-gaps.jsonl"), "utf8").includes("b100"), false, name);
      runOnce(new FileEventStore(file), placed(list), "pumpfun", buy, quiet);
      const expected = known ? placed(list).map(({ transactionIndex }) => transactionIndex) : [undefined, undefined];
      assert.deepEqual(positionsIn(file), expected, name + ", " + where);
    }
  }
});

test("a full journal does not hide which rows the last process left behind", async (t) => {
  const { file, run, journal } = setup(t);
  new FileEventStore(file).recordHistoryGaps(Array.from({ length: 1_000 }, (_, at) => ({ source: "pumpfun" as const, slot: 100 + at, reason: "fetch-expired" as const })), true);
  await run([Object.assign([], { waitingGaps: [{ ...row(9), signatures: ["b2"] }] })]);
  const store = new FileEventStore(file);
  // As the scheduler does: the marker of this process takes the place of the last one, for which the journal has no room.
  store.recordPendingBatch([{ source: "pumpfun", signature: "b1", slot: 9, reason: "unpersisted-batch" }]);
  store.recordPendingBatch([{ source: "pumpfun", signature: "b1", slot: 9, reason: "unpersisted-batch" }], true);
  assert.equal(journal().includes(9), false);
  runOnce(store, placed(), "pumpfun", buy, quiet);
  assert.deepEqual(positionsIn(file), [undefined, undefined]);
});

test("a slot that a stop cut off gets no false order from any later process, with or without room in the journal", async (t) => {
  for (const room of [true, false]) {
    const { file, run, marker, journal } = setup(t);
    if (!room) new FileEventStore(file).recordHistoryGaps(Array.from({ length: 1_000 }, (_, at) => ({ source: "pumpfun" as const, slot: 100 + at, reason: "fetch-expired" as const })), true);
    await run([Object.assign([], { waitingGaps: [{ ...row(9), signatures: ["b1", "b2", "b3"] }] })]);
    // Two processes that know nothing of the slot write markers of their own, and take them back.
    await run([batch([2_000])]);
    const status = new FileEventStore(file).historyStatus();
    await run([batch([2_001], [2_050]), batch([2_050], [])]);
    assert.equal(journal().includes(9), room);
    // The last row of a full journal only says that more is missing, so the slot it should have named is kept too.
    assert.deepEqual(marker(), room ? [] : [9, 1_099]);
    assert.deepEqual(new FileEventStore(file).historyStatus(), status, "what only positions depend on is no open work");
    const replay = () => {
      const store = new FileEventStore(file);
      return { order: store.tradesFor("A").map(({ price }) => price), positions: store.all().map(({ transactionIndex }) => transactionIndex), uncertain: store.orderingUncertainFor("A") };
    };
    runOnce(new FileEventStore(file), placed(), "pumpfun", buy, quiet);
    assert.deepEqual(replay(), { order: [1, 3], positions: [undefined, undefined], uncertain: true });
    const all = ["b1", "b2", "b3"];
    const whole = Object.assign(all.map((signature, at) => ({ ...tx(9), signature, transactionIndex: at })), { positionLists: new Map([[9, new Map(all.map((signature, at) => [signature, at] as const))]]) });
    runOnce(new FileEventStore(file), whole, "pumpfun", buy, quiet);
    const { order, positions, uncertain } = replay();
    assert.deepEqual([order, uncertain], [[1, 2, 3], !room]);
    assert.deepEqual(new Set(positions), new Set(room ? [0, 1, 2] : [undefined]));
    // Another slot is not in doubt.
    const other = Object.assign([{ ...tx(3_000), signature: "b7", transactionIndex: 4 }], { positionLists: new Map([[3_000, new Map([["b7", 4]])]]) });
    runOnce(new FileEventStore(file), other, "pumpfun", buy, quiet);
    assert.equal(new FileEventStore(file).all().at(-1)!.transactionIndex, 4);
  }
});

test("forgotten slots are kept in the marker, for later processes only, and never in more than a hundred ranges", async (t) => {
  const { file, run, journal } = setup(t);
  const marked = () => (readPendingMarker(file + ".pending.json").gaps as FetchGap[]).map(({ from, slot }) => [from, slot]);
  const forgets = (...ranges: unknown[]) => Object.assign([], { forgottenSlots: ranges }) as SchedulerBatch;
  const at9 = (range: [number, number]) => forgets({ from: range[0], to: range[1] });
  await run([at9([8, 10]), batch([20], [15]), batch([15], [])], (poll) => {
    assert.deepEqual(marked(), [[[8, 10]], [[undefined, 15], [8, 10]], [[8, 10]]][poll - 1], "after poll " + poll);
  });
  assert.deepEqual(journal(), []);
  const { unknownIntervals, unknownExtent } = new FileEventStore(file).historyStatus();
  assert.deepEqual([unknownIntervals, unknownExtent], [[], false], "no gap of its own");
  // The process whose fetcher said so still gets positions: that fetcher knows which rows it is about.
  const own = new FileEventStore(file + ".own");
  own.recordHistoryGaps([{ source: "pumpfun", from: 9, slot: 9, reason: "fetch-expired" } as FetchGap], true);
  runOnce(own, placed(), "pumpfun", buy, quiet);
  assert.deepEqual(own.all().map(({ transactionIndex }) => transactionIndex), [0, 1]);
  runOnce(new FileEventStore(file), placed(), "pumpfun", buy, quiet);
  assert.deepEqual(positionsIn(file), [undefined, undefined], "a later one does not");

  // A failed poll and a stop say it too. What is not a range becomes a gap of unknown extent, as before.
  const other = setup(t);
  await other.run([Object.assign(failure([]), { forgottenSlots: [{ from: 5, to: 5 }] }), later(batch([]), async () => Object.assign(forgets({ from: 7, to: 7 }), { waitingGaps: [] }))]);
  const of = (path: string) => (readPendingMarker(path + ".pending.json").gaps as FetchGap[]).map(({ from, slot }) => [from, slot]);
  assert.deepEqual(of(other.file), [[5, 5], [7, 7]]);
  await other.run([forgets({ from: 4, to: 3 }), Object.assign([], { forgottenSlots: 7 }) as unknown as SchedulerBatch]);
  assert.deepEqual(of(other.file), [[5, 5], [7, 7]]);
  assert.ok(other.journal().includes(null));

  // Neighbours become one. Beyond the limit the oldest do too, and the slots between them then count as forgotten.
  await other.run([forgets({ from: 6, to: 6 }, ...Array.from({ length: 150 }, (_, at) => ({ from: 1_000 + 2 * at, to: 1_000 + 2 * at })))]);
  const ranges = of(other.file);
  assert.equal(ranges.length, 100);
  assert.deepEqual([ranges[0], ranges[1], ranges.at(-1)], [[5, 1_100], [1_102, 1_102], [1_298, 1_298]]);
  // A marker that was changed by hand is believed in nothing up to its slot, and a damaged one leaves a gap.
  for (const [content, kept] of [[[{ source: "pumpfun", slot: 30, from: "x", reason: "fetch-expired" }], [[0, 30]]], ["{", []]] as const) {
    writeFileSync(other.file + ".pending.json", typeof content === "string" ? content : JSON.stringify(content));
    await other.run([forgets({ from: 40, to: 40 })]);
    assert.deepEqual(of(other.file), [...kept, [40, 40]]);
  }
});

test("waiting rows that change within the same slots are written again", async (t) => {
  const { file, run } = setup(t);
  const named = (...signatures: string[]) => Object.assign([], { waitingGaps: [{ ...row(9), signatures }] });
  const seen: unknown[] = [];
  await run([named("b1"), named("b1", "b2"), named("b2")], () => {
    seen.push((readPendingMarker(file + ".pending.json").gaps as FetchGap[]).map(({ signatures }) => signatures));
  });
  assert.deepEqual(seen, [[["b1"]], [["b1", "b2"]], [["b2"]]]);
});
