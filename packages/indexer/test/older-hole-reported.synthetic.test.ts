/**
 * The reconcile mark of `summarizeBatchOutcome`. A bounded batch silently drops a transaction below
 * the cursor slot. Nothing in the checkpoint proves that it was processed. Given the list the batch
 * was handed, the summary counts these older skips and names their range.
 *
 * Synthetic only: signatures are made-up labels such as "s-a". No chain data, file, network, clock
 * or environment is used.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  decodeCheckpoint,
  encodeCheckpoint,
  inspectCheckpointState,
  runBoundedCheckpointedBatch,
  summarizeBatchOutcome,
  type BoundedCheckpointedBatch,
  type CheckpointTransaction,
  type IndexerCheckpoint,
} from "../src/index.js";
import { summarizeIndexerCheckpointHealth } from "../src/checkpoint-gap-audit.js";

type Tx = CheckpointTransaction;
type Batch = BoundedCheckpointedBatch<Tx, string[]>;

const TOP = Number.MAX_SAFE_INTEGER;

function tx(slot: number, signature: string, transactionIndex?: number): Tx {
  return { slot, signature, ...(transactionIndex === undefined ? {} : { transactionIndex }) };
}

/** A checkpoint written out by hand. The last listed signature is the `until` cursor. */
function mark(slot: number, ...slotSignatures: string[]): IndexerCheckpoint {
  return { version: 1, slot, signature: slotSignatures.at(-1)!, slotSignatures };
}

const TWELVE = mark(12, "s-m", "s-n");

function memory(initial: IndexerCheckpoint | null) {
  const state = { text: initial === null ? null : encodeCheckpoint(initial), writes: 0 };
  const store = { read: () => state.text, write: (text: string) => void ((state.text = text), (state.writes += 1)) };
  return { state, store };
}

function run(initial: IndexerCheckpoint | null, transactions: readonly Tx[]): Promise<Batch> {
  return runBoundedCheckpointedBatch(memory(initial).store, transactions, (pending) => pending.map((entry) => entry.signature));
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

/** Every order of `items`. */
function orders<T>(items: readonly T[]): T[][] {
  if (items.length < 2) return [[...items]];
  return items.flatMap((first, i) => orders([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [first, ...rest]));
}

const older = (count: number, lowestSlot: number, highestSlot: number) =>
  ({ reason: "skipped-below-cursor", count, lowestSlot, highestSlot });

describe("older skips are reported", () => {
  test("a lost older transaction gives one exact summary", async () => {
    // The host drops s-b at slot 11. A later page delivers it, too late.
    const { state, store } = memory(null);
    await runBoundedCheckpointedBatch(store, [tx(10, "s-a"), tx(12, "s-c")], () => undefined);
    const late = deepFreeze([tx(10, "s-a"), tx(11, "s-b"), tx(12, "s-c"), tx(12, "s-d"), tx(11, "s-b"), tx(13, "s-e")]);
    const batch = await runBoundedCheckpointedBatch(store, late, (pending) => pending.map((entry) => entry.signature));
    assert.deepEqual(batch.result, ["s-d", "s-e"], "the older transaction is still not delivered");
    assert.deepEqual(decodeCheckpoint(state.text), mark(13, "s-e"), "the checkpoint still advances");

    const summary = summarizeBatchOutcome(deepFreeze(batch), { maxSlotSignatures: 4 }, late);
    assert.deepEqual(summary, {
      received: 6,
      processed: 2,
      deduplicated: 1,
      skipped: 3,
      sameSlot: 1,
      advancedSlot: 1,
      fromSlot: 12,
      toSlot: 13,
      written: true,
      next: {
        status: "reconcile",
        canResume: true,
        slot: 13,
        signature: "s-e",
        signatureCount: 1,
        maxSlotSignatures: 4,
        headroom: 3,
        atCapacity: false,
        refusal: null,
        detail: "Reconcile first: the batch skipped transactions below cursor slot 12, from slot 10 to slot 11: 2. "
          + "Nothing shows that they were processed, and the next batch will not deliver them. "
          + "Resume after slot 13: 1 of 4 slot signatures listed, 3 more fit.",
      },
      reconcile: older(2, 10, 11),
    });
    assert.ok(Object.isFrozen(summary) && Object.isFrozen(summary.next) && Object.isFrozen(summary.reconcile));
    // Slot 12 holds an ordinary overlap too. It counts as skipped, not as older.
    assert.equal(summary.skipped - summary.reconcile!.count, 1);
  });

  test("the cursor slot is the exact edge of the range", async () => {
    const cases: [cursorSlot: number, transactions: Tx[], expected: object | undefined][] = [
      [12, [tx(11, "s-a")], older(1, 11, 11)],
      [12, [tx(12, "s-a")], undefined],
      [12, [tx(13, "s-a")], undefined],
      [12, [tx(0, "s-a")], older(1, 0, 0)],
      [12, [tx(0, "s-a"), tx(11, "s-b"), tx(5, "s-c")], older(3, 0, 11)],
      [1, [tx(0, "s-a"), tx(1, "s-b"), tx(2, "s-c")], older(1, 0, 0)],
      [TOP, [tx(TOP - 1, "s-a"), tx(TOP, "s-b")], older(1, TOP - 1, TOP - 1)],
      // No slot lies below slot 0.
      [0, [tx(0, "s-a"), tx(1, "s-b"), tx(0, "s-m")], undefined],
    ];
    for (const [cursorSlot, transactions, expected] of cases) {
      const where = "cursor " + cursorSlot + ": " + JSON.stringify(transactions);
      const batch = await run(mark(cursorSlot, "s-m", "s-n"), transactions);
      const summary = summarizeBatchOutcome(batch, {}, transactions);
      assert.deepEqual(summary.reconcile, expected, where);
      assert.equal(summary.next.status, expected === undefined ? "resumable" : "reconcile", where);
    }
  });

  test("order and repeats change neither the count nor the range", async () => {
    const input = [tx(9, "s-a", 4), tx(3, "s-z"), tx(9, "s-a", 4), tx(12, "s-n"), tx(12, "s-o"), tx(14, "s-p")];
    for (const transactions of orders(input)) {
      const summary = summarizeBatchOutcome(await run(TWELVE, transactions), {}, transactions);
      assert.deepEqual(summary.reconcile, older(2, 3, 9));
      assert.deepEqual([summary.processed, summary.deduplicated, summary.skipped], [2, 1, 3]);
    }
  });

  test("an idle batch reports its older skips and writes nothing", async () => {
    const { state, store } = memory(TWELVE);
    const before = state.text;
    const transactions = [tx(12, "s-m"), tx(8, "s-a")];
    const batch = await runBoundedCheckpointedBatch(store, transactions, (pending) => pending.length);
    const summary = summarizeBatchOutcome(batch, {}, transactions);
    assert.deepEqual([batch.result, summary.processed, summary.written, summary.skipped], [0, 0, false, 2]);
    assert.deepEqual([summary.reconcile, summary.next.status], [older(1, 8, 8), "reconcile"]);
    assert.deepEqual([state.text, state.writes], [before, 0]);
  });

  test("the mark replaces a full slot's status, but never a refusal", async () => {
    const transactions = [tx(12, "s-m"), tx(7, "s-a")];
    const batch = await run(TWELVE, transactions);
    const full = summarizeBatchOutcome(batch, { maxSlotSignatures: 2 }, transactions).next;
    assert.deepEqual([full.status, full.canResume, full.atCapacity, full.headroom], ["reconcile", true, true, 0]);
    assert.match(full.detail, /^Reconcile first: .* its list is full at 2 signatures/u);

    // The next run has a lower bound and refuses the checkpoint. That report stays as it is.
    const bounds = { maxSlotSignatures: 1 };
    const refused = summarizeBatchOutcome(batch, bounds, transactions);
    assert.deepEqual(refused.next, inspectCheckpointState(TWELVE, bounds));
    assert.deepEqual([refused.next.status, refused.next.canResume], ["refused", false]);
    assert.deepEqual(refused.reconcile, older(1, 7, 7), "the summary still carries the mark");
  });

  test("the next batch runs as the mark says and does not repair the hole", async () => {
    const { state, store } = memory(TWELVE);
    const first = [tx(11, "s-lost"), tx(13, "s-p")];
    const marked = summarizeBatchOutcome(await runBoundedCheckpointedBatch(store, first, () => undefined), {}, first);
    assert.equal(marked.next.status, "reconcile");
    // The checkpoint keeps no trace of the mark, so the host must keep it.
    assert.equal(inspectCheckpointState(decodeCheckpoint(state.text)).status, "resumable");
    const second = [tx(13, "s-p"), tx(14, "s-q")];
    const batch = await runBoundedCheckpointedBatch(store, second, (pending) => pending.map((entry) => entry.signature));
    assert.deepEqual(batch.result, ["s-q"]);
    const clean = summarizeBatchOutcome(batch, {}, second);
    assert.deepEqual([clean.next.status, "reconcile" in clean], ["resumable", false]);
  });
});

describe("other batches keep their summary", () => {
  test("a batch without older skips has the same summary with and without its list", async () => {
    const cases: [name: string, cursor: IndexerCheckpoint | null, transactions: Tx[], status: string][] = [
      ["nothing at all", null, [], "fresh"],
      ["a fresh start", null, [tx(0, "s-a"), tx(9, "s-b"), tx(0, "s-a")], "resumable"],
      ["an empty resume", TWELVE, [], "at-capacity"],
      ["an ordinary overlap", TWELVE, [tx(12, "s-n"), tx(12, "s-m"), tx(12, "s-n")], "at-capacity"],
      ["an overlap and new slots", TWELVE, [tx(12, "s-n"), tx(13, "s-o"), tx(15, "s-p", 0)], "resumable"],
      ["a same-slot recovery", mark(12, "s-m"), [tx(12, "s-m"), tx(12, "s-a")], "at-capacity"],
      ["only new slots", TWELVE, [tx(20, "s-o"), tx(20, "s-p")], "at-capacity"],
    ];
    const fields = ["received", "processed", "deduplicated", "skipped", "sameSlot", "advancedSlot", "fromSlot", "toSlot", "written", "next"];
    for (const [name, cursor, transactions, status] of cases) {
      const bounds = { maxSlotSignatures: 2 };
      const batch = await run(cursor, transactions);
      const summary = summarizeBatchOutcome(batch, bounds, transactions);
      assert.deepEqual(summary, summarizeBatchOutcome(batch, bounds), name);
      assert.deepEqual(Object.keys(summary), fields, name);
      assert.deepEqual(summary.next, inspectCheckpointState(batch.checkpoint, bounds), name);
      assert.equal(summary.next.status, status, name);
    }
  });

  test("without the list only the skip count shows an older skip", async () => {
    const transactions = [tx(11, "s-a"), tx(12, "s-m")];
    const batch = await run(TWELVE, transactions);
    const unchecked = summarizeBatchOutcome(batch);
    assert.deepEqual([unchecked.skipped, "reconcile" in unchecked, unchecked.next.status], [2, false, "resumable"]);
    assert.deepEqual(summarizeBatchOutcome(batch, {}, transactions).reconcile, older(1, 11, 11));
  });
});

describe("a list that is not the batch's own is refused", () => {
  test("each mismatch is a named violation, never a missing mark", async () => {
    const input = [tx(11, "s-a"), tx(12, "s-m"), tx(12, "s-o"), tx(13, "s-p"), tx(13, "s-p")];
    const batch = await run(TWELVE, input);
    const [lost, listed, caughtUp, newer, copy] = input as [Tx, Tx, Tx, Tx, Tx];
    const cases: [name: string, transactions: unknown, message: string][] = [
      ["null", null, "the input list is not an array"],
      ["an iterable", new Set(input), "the input list is not an array"],
      ["a drained buffer", [], "the input list holds 0 transactions, but the batch received 5"],
      ["a grown buffer", [...input, tx(14, "s-q")], "the input list holds 6 transactions, but the batch received 5"],
      ["the callback's list", batch.pending, "the input list holds 2 transactions, but the batch received 5"],
      ["a hole", Object.assign([...input], { length: 4 }, { length: 5 }), "an input list transaction has no valid slot and signature"],
      ["a null entry", [null, listed, caughtUp, newer, copy], "an input list transaction has no valid slot and signature"],
      ["a slot as text", [{ ...lost, slot: "11" }, listed, caughtUp, newer, copy], "an input list transaction has no valid slot and signature"],
      ["a negative slot", [{ ...lost, slot: -1 }, listed, caughtUp, newer, copy], "an input list transaction has no valid slot and signature"],
      ["an empty signature", [{ ...lost, signature: "" }, listed, caughtUp, newer, copy], "an input list transaction has no valid slot and signature"],
      ["a repeat at another slot", [lost, listed, caughtUp, { ...lost, slot: 10 }, newer], "signature s-a is at slot 11 and at slot 10"],
      // A processed transaction moved below the cursor would read as an older skip.
      ["a processed one at an older slot", [lost, listed, { ...caughtUp, slot: 11 }, newer, copy], "signature s-o is at slot 12 and at slot 11"],
      // The next two are what a filter that lost a transaction looks like.
      ["an unprocessed one after the cursor", [tx(14, "s-q"), listed, caughtUp, newer, copy], "signature s-q at slot 14 was neither processed nor covered"],
      ["an unlisted one in the cursor slot", [tx(12, "s-q"), listed, caughtUp, newer, copy], "signature s-q at slot 12 was neither processed nor covered"],
      ["a listed one below the cursor", [lost, { ...listed, slot: 11 }, caughtUp, newer, copy], "signature s-m at slot 11 was neither processed nor covered"],
      ["a listed one after the cursor", [lost, { ...listed, slot: 13 }, caughtUp, newer, copy], "signature s-m at slot 13 was neither processed nor covered"],
      ["a processed one missing", [lost, listed, caughtUp, tx(10, "s-b"), tx(9, "s-c")], "the input list lacks a processed transaction"],
      ["a skipped one swapped for a repeat", [lost, lost, caughtUp, newer, copy], "the input list has 1 skipped transactions, but the batch result has 2"],
    ];
    for (const [name, transactions, message] of cases) {
      assert.throws(
        () => summarizeBatchOutcome(batch, {}, transactions as Tx[]),
        { name: "RangeError", message: "not a consistent bounded batch result: " + message },
        name,
      );
    }
    // The untouched list passes, so every case above fails for its own change.
    assert.deepEqual(summarizeBatchOutcome(batch, {}, input).reconcile, older(1, 11, 11));
  });

  test("a fresh start refuses a list with any skip", async () => {
    const batch = await run(null, [tx(5, "s-a")]);
    assert.throws(
      () => summarizeBatchOutcome(batch, {}, [tx(4, "s-b")]),
      /signature s-b at slot 4 was neither processed nor covered$/u,
    );
  });
});

test("the mark agrees with set arithmetic and the pre-flight audit", async () => {
  // Every batch of up to four picks from a pool around the cursor slot, repeats included.
  const pool = [tx(4, "s-w"), tx(11, "s-x", 7), tx(12, "s-m"), tx(12, "s-y"), tx(13, "s-z", 0)];
  let batches: Tx[][] = [[]];
  const all: Tx[][] = [[]];
  for (let size = 1; size <= 4; size += 1) {
    batches = batches.flatMap((head) => pool.map((entry) => [...head, entry]));
    all.push(...batches);
  }
  assert.equal(all.length, 781);
  const seen = { marked: 0, plain: 0 };
  for (const cursor of [null, mark(12, "s-m"), TWELVE]) {
    for (const transactions of all) {
      const where = JSON.stringify({ cursor, transactions });
      const batch = await run(cursor, transactions);
      const summary = summarizeBatchOutcome(batch, {}, transactions);
      const slots = cursor === null ? [] : pool.filter((entry) => transactions.includes(entry) && entry.slot < cursor.slot).map((entry) => entry.slot);
      const expected = slots.length === 0 ? undefined : older(slots.length, Math.min(...slots), Math.max(...slots));
      assert.deepEqual(summary.reconcile, expected, where);

      const audit = await summarizeIndexerCheckpointHealth({ stored: cursor === null ? null : encodeCheckpoint(cursor), transactions });
      assert.equal(audit.counts?.below, summary.reconcile?.count ?? 0, where);
      assert.equal(audit.refusal?.code, expected === undefined ? undefined : "slot-regression", where);

      // Apart from the mark, the summary is the one the batch had before.
      const { reconcile, next, ...counts } = summary;
      const { next: plain, ...before } = summarizeBatchOutcome(batch);
      assert.deepEqual(counts, before, where);
      assert.deepEqual({ ...next, status: plain.status, detail: plain.detail }, plain, where);
      assert.equal(next.status === "reconcile", reconcile !== undefined, where);
      seen[reconcile === undefined ? "plain" : "marked"] += 1;
    }
  }
  for (const [kind, count] of Object.entries(seen)) assert.ok(count > 500, kind + " was reached " + count + " times");
});
