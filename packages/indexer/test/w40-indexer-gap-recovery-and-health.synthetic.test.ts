/**
 * Gap recovery and the pre-batch check. A bounded batch carries what it skipped below its cursor, a
 * targeted recovery repairs those holes, and a checked batch stops before a restored checkpoint or a
 * slot regression can do harm.
 *
 * Synthetic only: signatures are made-up labels such as "s-a", and prices are invented. No chain data,
 * network, clock or environment is used. File tests write only below a fresh folder in os.tmpdir().
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import type { SlotRange } from "@bark/stream";
import {
  CheckpointError,
  CheckpointHealthError,
  CheckpointLimitError,
  FileCheckpointStore,
  decodeCheckpoint,
  encodeCheckpoint,
  indexTransactions,
  recordCheckpointHoles,
  recoverCheckpointHoles,
  runBoundedCheckpointedBatch,
  runCheckedCheckpointedBatch,
  summarizeBatchOutcome,
  summarizeIndexerCheckpointHealth,
  type CheckedBatchResult,
  type CheckpointHole,
  type CheckpointStore,
  type CheckpointTransaction,
  type HoleStore,
  type IndexerCheckpoint,
  type RpcTransaction,
} from "../src/index.js";

type Tx = CheckpointTransaction;

const TOP = Number.MAX_SAFE_INTEGER;

/** Two checkpoint files in the version 1 format, written out by hand and not by this code. */
const STORED_12 = "{\"version\":1,\"slot\":12,\"signature\":\"s-n\",\"slotSignatures\":[\"s-m\",\"s-n\"],"
  + "\"sha256\":\"693e0dd0c0cd1cb5adb9ef4d3a7b04639fb1cf8a03676d4f48889b0bf36f0c6a\"}";
const STORED_13 = "{\"version\":1,\"slot\":13,\"signature\":\"s-o\",\"slotSignatures\":[\"s-o\"],"
  + "\"sha256\":\"1e04a9d3b42dd9a9b39112dbe042081c8bacfc4aa91cc41bcef8cbe494dbe85a\"}";

function tx(slot: number, signature: string, transactionIndex?: number): Tx {
  return { slot, signature, ...(transactionIndex === undefined ? {} : { transactionIndex }) };
}

function mark(slot: number, ...slotSignatures: string[]): IndexerCheckpoint {
  return { version: 1, slot, signature: slotSignatures.at(-1)!, slotSignatures };
}

const sigs = (list: readonly { readonly signature: string }[]) => list.map((entry) => entry.signature);
const hole = (slot: number, signature: string): CheckpointHole => ({ slot, signature });
const boom = (message: string) => () => {
  throw new Error(message);
};

function memory(text: string | null) {
  const state = { text, reads: 0, writes: 0 };
  const store: CheckpointStore = {
    read: () => ((state.reads += 1), state.text),
    write: (next) => void ((state.text = next), (state.writes += 1)),
  };
  return { state, store };
}

/** Keeps the holes as JSON text, the way a host would persist them. */
function holeStore(initial: readonly CheckpointHole[] | null = null) {
  const state = { json: JSON.stringify(initial), writes: 0 };
  const store: HoleStore = {
    read: () => JSON.parse(state.json) as CheckpointHole[] | null,
    write: (next) => void ((state.json = JSON.stringify(next)), (state.writes += 1)),
  };
  return { state, store, open: () => (JSON.parse(state.json) as CheckpointHole[] | null) ?? [] };
}

/** A data source over a full history. It logs each requested range. */
function sourceOf(history: readonly Tx[]) {
  const ranges: [from: number, to: number][] = [];
  const source = (range: SlotRange): Tx[] => {
    ranges.push([range.from, range.to]);
    return history.filter((entry) => entry.slot >= range.from && entry.slot <= range.to);
  };
  return { ranges, source };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

function refusedWith(code: CheckpointError["code"], message: RegExp) {
  return (error: unknown) => {
    assert.ok(error instanceof CheckpointError, String(error));
    assert.equal(error.code, code);
    assert.match(error.message, message);
    return true;
  };
}

const root = fs.mkdtempSync(join(tmpdir(), "bark-indexer-w40-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

describe("a bounded batch carries what it skipped below the cursor", () => {
  test("the result holds the older transactions themselves and a marked outcome", async () => {
    const { state, store } = memory(STORED_12);
    const lost = deepFreeze({ ...tx(11, "s-b", 4), payload: "synthetic" });
    const oldest = deepFreeze({ ...tx(9, "s-a"), payload: "synthetic" });
    const input = deepFreeze([lost, tx(12, "s-m"), { ...lost }, tx(13, "s-o"), oldest] as Tx[]);
    const batch = await runBoundedCheckpointedBatch(store, input, (pending) => sigs(pending));

    assert.deepEqual(batch.result, ["s-o"], "the callback gets only what lies after the cursor");
    assert.equal(batch.olderSkipped.length, 2);
    assert.equal(batch.olderSkipped[0], lost, "the first copy, with every field the feed gave");
    assert.equal(batch.olderSkipped[1], oldest);
    assert.ok(Object.isFrozen(batch.olderSkipped));
    assert.deepEqual([batch.skipped, batch.repeated], [3, 1], "the covered s-m is skipped, but it is not older");
    assert.deepEqual(batch.outcome, summarizeBatchOutcome(batch, {}, input));
    assert.deepEqual(batch.outcome.reconcile, { reason: "skipped-below-cursor", count: 2, lowestSlot: 9, highestSlot: 11 });
    assert.equal(batch.outcome.next.status, "reconcile");
    assert.equal(state.text, STORED_13, "the checkpoint advances and keeps its format");
  });

  test("a batch without older skips carries an empty list and an unmarked outcome", async () => {
    const cases: [name: string, stored: string | null, input: Tx[], status: string][] = [
      ["a fresh start", null, [tx(0, "s-a"), tx(9, "s-b")], "resumable"],
      ["nothing at all", null, [], "fresh"],
      ["an ordinary overlap", STORED_12, [tx(12, "s-m"), tx(12, "s-n"), tx(12, "s-n")], "resumable"],
      ["a missed one in the cursor slot", STORED_12, [tx(12, "s-a")], "resumable"],
    ];
    for (const [name, stored, input, status] of cases) {
      const batch = await runBoundedCheckpointedBatch(memory(stored).store, input, () => undefined, {
        onOlderSkipped: () => assert.fail(name + ": nothing older was skipped"),
      });
      assert.deepEqual(batch.olderSkipped, [], name);
      assert.deepEqual(batch.outcome, summarizeBatchOutcome(batch), name);
      assert.deepEqual(["reconcile" in batch.outcome, batch.outcome.next.status], [false, status], name);
    }
  });

  test("an idle batch carries its older skips and writes no checkpoint", async () => {
    const { state, store } = memory(STORED_12);
    const batch = await runBoundedCheckpointedBatch(store, [tx(0, "s-a")], (pending) => pending.length);
    assert.deepEqual([batch.result, batch.written, state.writes], [0, false, 0]);
    assert.deepEqual([sigs(batch.olderSkipped), batch.outcome.written], [["s-a"], false]);
  });

  test("a callback that rewrites its input cannot change the carried result", async () => {
    const input = [tx(11, "s-b"), tx(13, "s-o")];
    const batch = await runBoundedCheckpointedBatch(memory(STORED_12).store, input, (pending) => {
      (pending[0] as { slot: number }).slot = 999;
      input.length = 0;
    });
    assert.deepEqual(batch.olderSkipped, [tx(11, "s-b")]);
    assert.deepEqual([batch.outcome.received, batch.outcome.toSlot, batch.outcome.reconcile?.count], [2, 13, 1]);
  });

  test("the hook records older skips before the callback and the commit", async () => {
    const holes = holeStore();
    const log: string[] = [];
    const { state, store } = memory(STORED_12);
    const dying: CheckpointStore = {
      read: store.read,
      write: (text) => {
        log.push("commit");
        void store.write(text);
        throw new Error("the process dies right after its commit");
      },
    };
    const input = [tx(11, "s-b"), tx(13, "s-o")];
    await assert.rejects(runBoundedCheckpointedBatch(dying, input, () => void log.push("callback"), {
      onOlderSkipped: async (older) => {
        await recordCheckpointHoles(holes.store, older);
        log.push("recorded");
      },
    }), /dies right after its commit/u);
    assert.deepEqual(log, ["recorded", "callback", "commit"]);
    // The host never got a result, while the cursor has already moved on. The hole is still known.
    assert.equal(state.text, STORED_13);
    assert.deepEqual(holes.open(), [hole(11, "s-b")]);
  });

  test("a failing hook stops the batch, and a refused batch never reaches the hook", async () => {
    const input = [tx(11, "s-b"), tx(13, "s-o"), tx(13, "s-p")];
    const { state, store } = memory(STORED_12);
    const callback = () => assert.fail("the callback must not run");
    for (const onOlderSkipped of [boom("no space left"), async () => boom("no space left")()]) {
      await assert.rejects(runBoundedCheckpointedBatch(store, input, callback, { onOlderSkipped }), /no space left/u);
    }
    await assert.rejects(runBoundedCheckpointedBatch(store, [...input, tx(10, "s-b")], callback, {
      onOlderSkipped: () => assert.fail("the batch contradicts itself"),
    }), refusedWith("invalid-transaction", /different slot or position/u));
    assert.deepEqual([state.text, state.writes], [STORED_12, 0]);
  });

  test("an existing checkpoint file stays readable, and the outcome names its own bound", async () => {
    const file = join(root, "existing-checkpoint");
    fs.writeFileSync(file, STORED_12, { mode: 0o600 });
    const store = new FileCheckpointStore(file, { maxSlotSignatures: 2 });
    assert.deepEqual(decodeCheckpoint(store.read()), mark(12, "s-m", "s-n"));
    const idle = await runBoundedCheckpointedBatch(store, [tx(12, "s-n")], () => undefined);
    // The batch would allow 65,536 signatures, but this file refuses a third one.
    assert.deepEqual([idle.outcome.next.status, idle.outcome.next.maxSlotSignatures], ["at-capacity", 2]);
    const batch = await runBoundedCheckpointedBatch(store, [tx(3, "s-a"), tx(13, "s-o")], () => undefined, { maxSlotSignatures: 2 });
    assert.deepEqual(sigs(batch.olderSkipped), ["s-a"]);
    assert.equal(fs.readFileSync(file, "utf8"), STORED_13, "the format has no new field, also after a hole");
  });
});

describe("the open holes are kept until they are repaired", () => {
  test("recording is idempotent and stores only the slot and the signature", async () => {
    const { state, store, open } = holeStore();
    const found = deepFreeze([{ ...tx(11, "s-b", 4), payload: "synthetic" }, tx(9, "s-a"), tx(11, "s-b", 4)] as Tx[]);
    const all = await recordCheckpointHoles(store, found);
    assert.deepEqual(all, [hole(11, "s-b"), hole(9, "s-a")]);
    assert.deepEqual(open(), all);
    assert.deepEqual(await recordCheckpointHoles(store, found), all);
    assert.deepEqual(await recordCheckpointHoles(store, []), all);
    assert.equal(state.writes, 1, "a repeat writes nothing");
    assert.deepEqual(await recordCheckpointHoles(store, [tx(0, "s-0")]), [...all, hole(0, "s-0")]);
  });

  test("a contradiction or an unorderable transaction is refused, and nothing is stored at all", async () => {
    const { state, store } = holeStore([hole(9, "s-a")]);
    await assert.rejects(recordCheckpointHoles(store, [tx(9, "s-c"), tx(10, "s-a")]), refusedWith("invalid-transaction", /different slot/u));
    for (const bad of [tx(-1, "s-c"), tx(1.5, "s-c"), tx(TOP + 1, "s-c"), tx(1, ""), null as unknown as Tx]) {
      await assert.rejects(recordCheckpointHoles(store, [tx(9, "s-d"), bad]), refusedWith("invalid-transaction", /safe-integer slot/u));
    }
    assert.equal(state.writes, 0);
  });

  test("damaged holes are refused, never read as none", async () => {
    const damaged: unknown[] = [undefined, "[]", {}, 0, [null], new Array(1), [{ slot: 9 }], [hole(9, "s-a"), hole(8, "s-a")]];
    for (const value of damaged) {
      const store = { read: () => value as CheckpointHole[], write: () => assert.fail("nothing may be written") };
      const never = () => assert.fail("nothing may be fetched or processed");
      await assert.rejects(recoverCheckpointHoles(store, never, never), refusedWith("corrupt", /^stored holes refused: /u));
      await assert.rejects(recordCheckpointHoles(store, [tx(9, "s-b")]), refusedWith("corrupt", /^stored holes refused: /u));
    }
  });
});

describe("targeted recovery", () => {
  /** Three slots with holes, two of them neighbours. The slots 12 to 19 have none. */
  const HISTORY = [tx(10, "s-a"), tx(10, "s-b"), tx(11, "s-c"), tx(15, "s-between"), tx(20, "s-d"), tx(20, "s-e")];
  const HOLES = [hole(10, "s-b"), hole(11, "s-c"), hole(20, "s-d")];

  test("only the slots with a hole are fetched, whole, and neighbours share one fetch", async () => {
    const holes = holeStore(HOLES);
    const { ranges, source } = sourceOf(HISTORY);
    const seen: string[][] = [];
    const report = await recoverCheckpointHoles(holes.store, source, (list) => void seen.push(sigs(list)));
    assert.deepEqual(ranges, [[10, 11], [20, 20]]);
    // The slot also holds s-a and s-e. Only the sink knows whether it has them.
    assert.deepEqual(seen, [["s-a", "s-b", "s-c"], ["s-d", "s-e"]]);
    assert.deepEqual(report, { fetches: 2, delivered: 5, recovered: HOLES, failures: [], open: [] });
    assert.deepEqual(holes.open(), []);
    const idle = await recoverCheckpointHoles(holes.store, source, () => assert.fail("nothing is left"));
    assert.deepEqual([idle.fetches, ranges.length], [0, 2], "without holes nothing is fetched");
  });

  test("neighbours share a fetch in any recorded order, and the slot bound still holds", async () => {
    const all = Array.from({ length: 40 }, (_, slot) => hole(slot, "s-" + slot));
    const newestFirst = [...all].reverse();
    const fromTheMiddle = [...all.slice(20), ...all.slice(0, 20)];
    const cases: [name: string, order: CheckpointHole[], maxSlotsPerFetch: number, ranges: number[][]][] = [
      ["oldest first", all, 500, [[0, 39]]],
      ["newest first", newestFirst, 500, [[0, 39]]],
      ["from the middle", fromTheMiddle, 500, [[0, 39]]],
      ["newest first, one slot too many", newestFirst, 39, [[1, 39], [0, 0]]],
      ["newest first, bounded", newestFirst, 16, [[24, 39], [8, 23], [0, 7]]],
      ["from the middle, bounded", fromTheMiddle, 24, [[16, 39], [0, 15]]],
      ["newest first, slot 5 has no hole", newestFirst.filter((entry) => entry.slot !== 5), 500, [[6, 39], [0, 4]]],
    ];
    for (const [name, order, maxSlotsPerFetch, expected] of cases) {
      const holes = holeStore(order);
      const { ranges, source } = sourceOf(all);
      const seen: string[] = [];
      const report = await recoverCheckpointHoles(holes.store, source, (list) => void seen.push(...sigs(list)), { maxSlotsPerFetch });
      assert.deepEqual(ranges, expected, name);
      assert.deepEqual([report.failures, report.open, holes.open()], [[], [], []], name);
      assert.deepEqual([...seen].sort(), sigs(order).sort(), name + ": each one is handed over once");
    }
  });

  test("both bounds hold exactly, and the next calls finish the rest", async () => {
    const history = Array.from({ length: 7 }, (_, i) => tx(TOP - 6 + i, "s-" + i));
    const holes = holeStore(history.map((entry) => hole(entry.slot, entry.signature)));
    const { ranges, source } = sourceOf(history);
    const seen: string[] = [];
    const run = () => recoverCheckpointHoles(holes.store, source, (list) => void seen.push(...sigs(list)), { maxSlotsPerFetch: 3, maxFetches: 2 });
    const first = await run();
    assert.deepEqual([first.fetches, first.delivered, sigs(first.open)], [2, 6, ["s-6"]]);
    assert.deepEqual([(await run()).open, (await run()).fetches], [[], 0]);
    assert.deepEqual(ranges, [[TOP - 6, TOP - 4], [TOP - 3, TOP - 1], [TOP, TOP]]);
    assert.deepEqual(seen, sigs(history), "each one is handed over once");
  });

  test("a bound that is no positive safe integer is refused before any read", async () => {
    const store: HoleStore = { read: () => assert.fail("read"), write: () => assert.fail("write") };
    for (const value of [0, -1, 1.5, Number.NaN, Infinity, "3" as unknown as number]) {
      for (const name of ["maxSlotsPerFetch", "maxFetches"]) {
        await assert.rejects(recoverCheckpointHoles(store, () => [], () => undefined, { [name]: value }),
          { name: "RangeError", message: name + " must be a positive safe integer" });
      }
    }
  });

  test("a failed fetch or a refused reply clears nothing and hands nothing over", async () => {
    const outage = new Error("synthetic outage");
    const all = [tx(10, "s-b"), tx(11, "s-c")];
    const cases: [name: string, source: () => unknown, reason: string, detail: RegExp][] = [
      ["the source throws", () => { throw outage; }, "fetch-failed", /could not read the range/u],
      ["the source rejects", () => Promise.reject(outage), "fetch-failed", /could not read the range/u],
      ["no reply", () => undefined, "reply-invalid", /not a list/u],
      ["an iterable", () => new Set(all), "reply-invalid", /not a list/u],
      ["a null entry", () => [...all, null], "reply-invalid", /safe-integer slot/u],
      ["a slot before the range", () => [...all, tx(9, "s-x")], "reply-invalid", /slot 9, outside the range/u],
      ["a slot after the range", () => [...all, tx(12, "s-x")], "reply-invalid", /slot 12, outside the range/u],
      ["one transaction told two ways", () => [...all, tx(10, "s-c")], "reply-invalid", /different slot or position/u],
      ["a hole that moved", () => [tx(10, "s-b"), tx(10, "s-c")], "reply-invalid", /slot 11 came back at slot 10/u],
      // An empty reply is what a lagging or pruned node gives. It is no proof of an empty range.
      ["an empty reply", () => [], "reply-incomplete", /lacks 2 of 2 recorded holes/u],
      ["other transactions only", () => [tx(10, "s-x"), tx(11, "s-y")], "reply-incomplete", /lacks 2 of 2/u],
    ];
    for (const [name, source, reason, detail] of cases) {
      const holes = holeStore(HOLES.slice(0, 2));
      const report = await recoverCheckpointHoles(holes.store, source as () => Tx[], () => assert.fail(name));
      assert.deepEqual([report.fetches, report.delivered, report.recovered, report.open], [1, 0, [], HOLES.slice(0, 2)], name);
      assert.deepEqual([holes.open(), holes.state.writes], [HOLES.slice(0, 2), 0], name);
      const [failure, ...others] = report.failures;
      assert.deepEqual([failure?.reason, failure?.range, failure?.holes, others], [reason, { from: 10, to: 11 }, HOLES.slice(0, 2), []], name);
      assert.match(failure!.detail, detail, name);
      assert.equal(failure!.cause, reason === "fetch-failed" ? outage : undefined, name);
      assert.ok(!failure!.detail.includes(outage.message), name + ": the source's text can hold an endpoint");
    }
  });

  test("an incomplete slot stays open whole, and the retry repeats no repaired slot", async () => {
    const holes = holeStore([...HOLES.slice(0, 2), hole(10, "s-a")]);
    const seen: string[] = [];
    const sink = (list: Tx[]) => void seen.push(...sigs(list));
    // The node has lost s-b. Its slot is incomplete, so s-a has to wait.
    const lagging = sourceOf(HISTORY.filter((entry) => entry.signature !== "s-b"));
    const first = await recoverCheckpointHoles(holes.store, lagging.source, sink);
    assert.deepEqual([first.recovered, seen], [[hole(11, "s-c")], ["s-c"]]);
    assert.deepEqual([first.failures[0]?.reason, first.failures[0]?.holes], ["reply-incomplete", [hole(10, "s-b"), hole(10, "s-a")]]);
    assert.deepEqual(holes.open(), [hole(10, "s-b"), hole(10, "s-a")]);

    const healthy = sourceOf(HISTORY);
    const second = await recoverCheckpointHoles(holes.store, healthy.source, sink);
    assert.deepEqual([healthy.ranges, second.open], [[[10, 10]], []]);
    assert.deepEqual(seen, ["s-c", "s-a", "s-b"], "nothing twice, nothing lost");
  });

  test("a failing callback leaves its own range open and earlier ranges cleared for good", async () => {
    const holes = holeStore(HOLES);
    const { ranges, source } = sourceOf(HISTORY);
    const seen: string[] = [];
    const sinkDown = new Error("synthetic sink failure");
    await assert.rejects(recoverCheckpointHoles(holes.store, source, async (list) => {
      if (list.some((entry) => entry.slot === 20)) throw sinkDown;
      seen.push(...sigs(list));
    }), (error) => error === sinkDown);
    assert.deepEqual(holes.open(), [hole(20, "s-d")]);
    await recoverCheckpointHoles(holes.store, source, (list) => void seen.push(...sigs(list)));
    assert.deepEqual(ranges, [[10, 11], [20, 20], [20, 20]]);
    assert.deepEqual(seen, ["s-a", "s-b", "s-c", "s-d", "s-e"]);
  });

  test("a range that always fails cannot starve the others", async () => {
    const holes = holeStore([hole(5, "s-gone"), hole(10, "s-b"), hole(20, "s-d")]);
    const { ranges, source } = sourceOf(HISTORY);
    const recovered: string[] = [];
    for (let call = 0; call < 4; call += 1) {
      const report = await recoverCheckpointHoles(holes.store, source, () => undefined, { maxFetches: 1 });
      assert.equal(report.fetches, 1);
      assert.deepEqual(report.open, holes.open());
      recovered.push(...sigs(report.recovered));
    }
    assert.deepEqual(ranges, [[5, 5], [10, 10], [20, 20], [5, 5]]);
    assert.deepEqual([recovered, holes.open()], [["s-b", "s-d"], [hole(5, "s-gone")]], "the lost one stays open, never dropped");
  });

  test("a hole recorded during the recovery is not overwritten", async () => {
    const holes = holeStore([hole(10, "s-b")]);
    const report = await recoverCheckpointHoles(holes.store, sourceOf(HISTORY).source, async () => {
      await recordCheckpointHoles(holes.store, [tx(20, "s-d")]);
    });
    assert.deepEqual([report.open, holes.open()], [[hole(20, "s-d")], [hole(20, "s-d")]]);
  });

  test("a callback or a source that rewrites its input cannot change what is cleared", async () => {
    const holes = holeStore(HOLES);
    const { source } = sourceOf(HISTORY.map((entry) => ({ ...entry })));
    const report = await recoverCheckpointHoles(holes.store, (range) => {
      const reply = source(range);
      range.from = 0;
      range.to = TOP;
      return reply;
    }, (list) => {
      for (const entry of list) Object.assign(entry, { slot: 999, signature: "s-changed" });
      list.length = 0;
    });
    assert.deepEqual([report.delivered, report.recovered, holes.open()], [5, HOLES, []]);
  });
});

describe("trades from the feed to the sink", () => {
  const MINT = "synthetic-mint";
  const base = (n: number) => 10n ** 18n + BigInt(n);

  function trade(slot: number, n: number): RpcTransaction {
    return {
      signature: "s-" + String(n).padStart(3, "0"), slot, blockTime: 1_700_000_000 + slot,
      transaction: { message: { accountKeys: [MINT] } }, meta: { err: null },
    };
  }

  /** An idempotent sink: a repeated event id replaces nothing and adds nothing. */
  function tradeSink() {
    const byId = new Map<string, bigint>();
    const write = (list: RpcTransaction[]) => {
      const decode = (one: RpcTransaction) => [{ mint: MINT, price: 1, baseSize: base(Number(one.signature.slice(2))), quoteSize: 1n }];
      for (const event of indexTransactions(list, { source: "pumpfun", network: "synthetic", decode }).events) {
        if (!byId.has(event.id)) byId.set(event.id, (event.payload as { baseSize: bigint }).baseSize);
      }
    };
    const has = (one: { signature: string }) => byId.has(one.signature + ":pumpfun:trade:0");
    return { byId, write, has };
  }

  test("a dropped trade is carried, recovered and stored once, to the last unit", async () => {
    const history = [trade(10, 1), trade(11, 2), trade(11, 3), trade(12, 4), trade(13, 5)];
    const checkpoints = memory(null);
    const holes = holeStore();
    const sink = tradeSink();
    const onOlderSkipped = (older: readonly RpcTransaction[]) => recordCheckpointHoles(holes.store, older.filter((one) => !sink.has(one)));
    // The first page lacks trade 2. The next page shows it, too late for the cursor.
    await runBoundedCheckpointedBatch(checkpoints.store, history.filter((_, i) => i !== 1).slice(0, 3), sink.write, { onOlderSkipped });
    const late = await runBoundedCheckpointedBatch(checkpoints.store, history, sink.write, { onOlderSkipped });
    assert.deepEqual(sigs(late.olderSkipped), ["s-001", "s-002", "s-003"], "the checkpoint cannot tell these apart");
    assert.deepEqual(holes.open(), [hole(11, "s-002")], "the sink can");
    assert.equal(sink.byId.size, 4, "one trade is missing until the recovery");

    let attempts = 0;
    const flaky = (range: SlotRange) => {
      attempts += 1;
      if (attempts === 1) throw new Error("synthetic outage");
      return history.filter((one) => one.slot >= range.from && one.slot <= range.to);
    };
    const failing = { read: holes.store.read, write: boom("synthetic crash before the hole is cleared") };
    assert.equal((await recoverCheckpointHoles(holes.store, flaky, sink.write)).open.length, 1);
    await assert.rejects(recoverCheckpointHoles(failing, flaky, sink.write), /synthetic crash/u);
    assert.deepEqual(holes.open(), [hole(11, "s-002")], "processed, but not yet cleared, so it is offered again");
    assert.deepEqual((await recoverCheckpointHoles(holes.store, flaky, sink.write)).open, []);

    assert.deepEqual([...sink.byId.values()].reduce((a, b) => a + b, 0n), 5n * 10n ** 18n + 15n);
    // The next overlapping page brings the same older trades back. None is a hole any more.
    const again = await runBoundedCheckpointedBatch(checkpoints.store, history, sink.write, { onOlderSkipped });
    assert.deepEqual([again.olderSkipped.length, holes.open(), sink.byId.size], [4, [], 5]);
  });

  test("seeded feeds with holes, outages and crashes lose nothing", async () => {
    const seen = { holes: 0, crashes: 0, outages: 0, lagging: 0 };
    for (let seed = 1; seed <= 60; seed += 1) {
      let state = seed;
      const below = (limit: number) => (state = (state * 48_271) % 2_147_483_647) % limit;
      const history = Array.from({ length: 24 }, (_, i) => trade(100 + Math.floor(i / 2) + (i > 11 ? 5 : 0), i));
      const checkpoints = memory(null);
      const holes = holeStore();
      const sink = tradeSink();
      const crash = () => {
        if (below(5) !== 0) return;
        seen.crashes += 1;
        throw new Error("synthetic crash");
      };
      const crashing = { read: holes.store.read, write: (next: readonly CheckpointHole[]) => (crash(), holes.store.write(next)) };
      const repair = (steady: boolean) => recoverCheckpointHoles(steady ? holes.store : crashing, (range) => {
        if (!steady && below(5) === 0) {
          seen.outages += 1;
          throw new Error("synthetic outage");
        }
        const reply = history.filter((one) => one.slot >= range.from && one.slot <= range.to);
        if (steady || below(4) !== 0) return reply;
        seen.lagging += 1;
        return reply.slice(1);
      }, sink.write, { maxSlotsPerFetch: 1 + below(4), maxFetches: 1 + below(3) });
      const expected = (error: unknown) => {
        if (!(error instanceof Error) || !/^synthetic/u.test(error.message)) throw error;
      };

      for (let end = 4; end <= history.length; end += 4) {
        const page = history.slice(Math.max(0, end - 8), end);
        // The feed loses some of its page. The next page overlaps it and shows them again.
        for (const shown of [page.filter(() => below(4) !== 0), page]) {
          await runBoundedCheckpointedBatch(checkpoints.store, shown, sink.write, {
            onOlderSkipped: (older) => {
              const lost = older.filter((one) => !sink.has(one));
              seen.holes += lost.length;
              return recordCheckpointHoles(holes.store, lost);
            },
          });
        }
        await repair(false).catch(expected);
      }
      for (let round = 0; holes.open().length > 0; round += 1) {
        assert.ok(round < 40, "seed " + seed + ": the recovery makes no progress");
        await repair(true);
      }
      assert.deepEqual([...sink.byId.keys()].sort(), history.map((one) => one.signature + ":pumpfun:trade:0"), "seed " + seed);
      const total = history.reduce((sum, one) => sum + base(Number(one.signature.slice(2))), 0n);
      assert.equal([...sink.byId.values()].reduce((a, b) => a + b, 0n), total, "seed " + seed);
    }
    for (const [kind, count] of Object.entries(seen)) assert.ok(count >= 20, kind + " was reached " + count + " times");
  });
});

describe("the pre-batch check stops before any side effect", () => {
  const LAST = mark(13, "s-o");
  const never = () => assert.fail("the callback must not run");

  function stoppedWith(code: string, source: string, detail: RegExp) {
    return (error: unknown) => {
      assert.ok(error instanceof CheckpointHealthError, String(error));
      assert.deepEqual([error.name, error.code], ["CheckpointHealthError", code]);
      assert.deepEqual([error.health.status, error.health.refusal?.code, error.health.refusal?.source], ["refused", code, source]);
      assert.ok(error.message.startsWith("the pre-batch check stopped the batch (" + code + "): "));
      assert.match(error.message, detail);
      return true;
    };
  }

  test("a restored checkpoint stops the batch, where the plain batch would deliver again", async () => {
    for (const restored of [STORED_12, null]) {
      const { state, store } = memory(restored);
      const input = [tx(13, "s-o"), tx(14, "s-p")];
      await assert.rejects(runCheckedCheckpointedBatch(store, input, never, { lastCommitted: LAST }),
        stoppedWith("cursor-regression", "stored", /does not continue the last commit, slot 13 with 1 signatures$/u));
      assert.deepEqual([state.text, state.writes], [restored, 0]);
      const plain = await runBoundedCheckpointedBatch(store, input, (pending) => sigs(pending));
      assert.deepEqual(plain.result, ["s-o", "s-p"], "s-o was committed before");
    }
  });

  test("a slot regression stops the batch with its counts", async () => {
    const { state, store } = memory(STORED_12);
    const input = [tx(11, "s-b"), tx(12, "s-m"), tx(13, "s-o")];
    await assert.rejects(runCheckedCheckpointedBatch(store, input, never, { lastCommitted: mark(12, "s-m", "s-n") }), (error) => {
      stoppedWith("slot-regression", "batch", /^.*: 1 of 3 transactions are below the cursor slot 12,/u)(error);
      assert.deepEqual((error as CheckpointHealthError).health.counts, { delivered: 3, repeated: 0, covered: 1, below: 1, pending: 1 });
      return true;
    });
    assert.deepEqual([state.text, state.writes], [STORED_12, 0]);
  });

  test("every other refusal of the check stops the batch too", async () => {
    const known = { lastCommitted: mark(12, "s-m", "s-n") };
    const cases: [name: string, stored: string, input: unknown, options: object, code: string, source: string][] = [
      ["a flipped slot", STORED_12.replace("12", "13"), [], known, "corrupt", "stored"],
      ["another version", STORED_12.replace("\"version\":1", "\"version\":2"), [], known, "unsupported-version", "stored"],
      ["a damaged last commit", STORED_12, [], { lastCommitted: mark(12) }, "corrupt", "last-committed"],
      ["a full slot", STORED_12, [tx(12, "s-o")], { ...known, maxSlotSignatures: 2 }, "slot-signatures-over-limit", "next"],
      ["a listed signature at a later slot", STORED_12, [tx(13, "s-m")], known, "invalid-transaction", "batch"],
      ["no list", STORED_12, undefined, known, "batch-missing", "batch"],
    ];
    for (const [name, stored, input, options, code, source] of cases) {
      const { state, store } = memory(stored);
      await assert.rejects(
        runCheckedCheckpointedBatch(store, input as Tx[], never, options as typeof known), stoppedWith(code, source, /./u), name);
      assert.deepEqual([state.text, state.writes], [stored, 0], name);
    }
    const unreadable = Object.assign(new Error("synthetic read failure"), { code: "EIO" });
    const broken: CheckpointStore = { read: () => Promise.reject(unreadable), write: never };
    await assert.rejects(runCheckedCheckpointedBatch(broken, [], never, known), (error) => error === unreadable);
  });

  test("a healthy chain runs as the plain batch does and returns its report", async () => {
    const checkedStore = memory(null);
    const plainStore = memory(null);
    const bounds = { maxSlotSignatures: 2 };
    let lastCommitted: IndexerCheckpoint | null = null;
    for (const input of [[tx(12, "s-n"), tx(12, "s-m")], [tx(12, "s-n"), tx(13, "s-o")], [], [tx(13, "s-o"), tx(13, "s-p")]]) {
      const text: string | null = checkedStore.state.text;
      const checked: CheckedBatchResult<Tx, string[]> = await runCheckedCheckpointedBatch(checkedStore.store, input, (pending) => sigs(pending), { lastCommitted, ...bounds });
      const { health, ...batch } = checked;
      assert.deepEqual(batch, await runBoundedCheckpointedBatch(plainStore.store, input, (pending) => sigs(pending), bounds));
      assert.deepEqual(health, await summarizeIndexerCheckpointHealth({ stored: text, transactions: input, lastCommitted, ...bounds }));
      assert.deepEqual([health.lineage, health.next], ["unchanged", batch.checkpoint]);
      assert.equal(checkedStore.state.text, plainStore.state.text);
      lastCommitted = batch.checkpoint;
    }
    assert.deepEqual(lastCommitted, mark(13, "s-o", "s-p"));
  });

  test("an unknown last commit reads as not checked, never as unchanged", async () => {
    const batch = await runCheckedCheckpointedBatch(memory(STORED_12).store, [tx(13, "s-o")], (pending) => sigs(pending), { lastCommitted: undefined });
    assert.deepEqual([batch.result, batch.health.lineage, batch.health.overlap], [["s-o"], "not-checked", "unknown"]);
  });

  test("the batch runs on exactly the text and the list that were checked", async () => {
    class Shifting implements CheckpointStore {
      #reads = 0;
      written: string[] = [];
      // A second read would find a restored checkpoint that nobody checked.
      read(): string {
        this.#reads += 1;
        return this.#reads === 1 ? STORED_12 : encodeCheckpoint(mark(1, "s-0"));
      }
      write(text: string): void {
        this.written.push(text);
      }
    }
    const store = new Shifting();
    const input = [tx(13, "s-o")];
    const running = runCheckedCheckpointedBatch(store, input, (pending) => sigs(pending), { lastCommitted: mark(12, "s-m", "s-n") });
    input.push(tx(2, "s-late"));
    const batch = await running;
    assert.deepEqual([batch.cursor.kind === "after" && batch.cursor.checkpoint.slot, batch.result], [12, ["s-o"]]);
    assert.deepEqual(store.written, [STORED_13]);
  });

  test("a checkpoint file keeps its own bound behind the check", async () => {
    const file = join(root, "bounded-checkpoint");
    const store = new FileCheckpointStore(file, { maxSlotSignatures: 1 });
    const options = { lastCommitted: null };
    await assert.rejects(runCheckedCheckpointedBatch(store, [tx(13, "s-o"), tx(13, "s-p")], never, options),
      (error) => error instanceof CheckpointLimitError && error.limit === 1 && error.actual === 2);
    // JSON doubles each quote, so a signature within the bound can still be too long here.
    await assert.rejects(runCheckedCheckpointedBatch(store, [tx(13, "\"".repeat(128)), tx(12, "s-n")], never, options),
      (error) => error instanceof CheckpointLimitError && error.code === "file-over-limit");
    assert.equal(fs.existsSync(file), false);
    await runCheckedCheckpointedBatch(store, [tx(13, "s-o")], () => undefined, options);
    assert.equal(fs.readFileSync(file, "utf8"), STORED_13);
  });
});
