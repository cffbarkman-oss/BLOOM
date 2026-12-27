/**
 * Crash recovery and bounded-batch invariants of the indexer checkpoint, seen through the recovery
 * report. Synthetic fixtures only: every signature is a short made-up label such as "s-a", never
 * chain data. Temp files live under os.tmpdir() and a finally block removes them. Nothing here
 * reads the network or the environment.
 *
 * Each scenario ends by checking that the report predicts what runBoundedCheckpointedBatch really
 * does with the same store and bound: a state that can resume is accepted, a refused one throws the
 * reported code before the callback runs, and a refusal never reads as a fresh start.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { describe, test } from "node:test";
import {
  CheckpointError,
  CheckpointLimitError,
  FileCheckpointStore,
  MAX_SLOT_SIGNATURES,
  encodeCheckpoint,
  inspectCheckpointState,
  resumeCursor,
  runBoundedCheckpointedBatch,
  summarizeBatchOutcome,
  type BoundedCheckpointedBatch,
  type CheckpointBoundOptions,
  type CheckpointRecoveryReport,
  type CheckpointStore,
  type CheckpointTransaction,
  type IndexerCheckpoint,
} from "../src/index.js";

/** Runs `body` in a fresh directory under os.tmpdir() and always removes it afterwards. */
async function inTempDir(body: (dir: string, file: string) => void | Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(join(tmpdir(), "bark-indexer-recovery-"));
  try {
    await body(dir, join(dir, "checkpoint"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function tx(signature: string, slot: number, transactionIndex?: number): CheckpointTransaction {
  return { signature, slot, ...(transactionIndex === undefined ? {} : { transactionIndex }) };
}

/** A valid checkpoint; the last listed signature is the `until` cursor. */
function checkpointOf(slot: number, signatures: readonly string[]): IndexerCheckpoint {
  const sorted = [...signatures].sort();
  return { version: 1, slot, signature: sorted[sorted.length - 1]!, slotSignatures: sorted };
}

/** `count` distinct synthetic signatures, already in code-unit order. */
function labels(count: number, prefix = "s-"): string[] {
  return Array.from({ length: count }, (_, i) => prefix + String(i).padStart(6, "0"));
}

function memoryStore(initial: IndexerCheckpoint | null = null) {
  let text = initial === null ? null : encodeCheckpoint(initial);
  let writes = 0;
  const store: CheckpointStore = {
    read: () => text,
    write: (next) => {
      writes += 1;
      text = next;
    },
  };
  return { store, writes: () => writes, text: () => text };
}

/** What a restarted host loads: the checkpoint, null, or the error the load threw. */
async function loadOutcome(store: CheckpointStore): Promise<IndexerCheckpoint | null | Error> {
  try {
    const cursor = await resumeCursor(store);
    return cursor.kind === "after" ? cursor.checkpoint : null;
  } catch (error) {
    assert.ok(error instanceof Error, "a load throws Error values only");
    return error;
  }
}

/**
 * Runs an empty bounded batch on `store` and checks that the report predicted it. A resumable state
 * is accepted with no write. A refused state throws the reported code before the callback. Returns
 * the batch result when it ran.
 */
async function assertPredicts(report: CheckpointRecoveryReport, store: CheckpointStore, bounds: CheckpointBoundOptions = {}) {
  let calls = 0;
  const run = runBoundedCheckpointedBatch(store, [], () => {
    calls += 1;
  }, bounds);
  if (report.canResume) {
    const batch = await run;
    assert.equal(calls, 1);
    assert.equal(batch.written, false);
    assert.equal(batch.cursor.kind, report.status === "fresh" ? "start" : "after");
    return batch;
  }
  await assert.rejects(run, (error: unknown) => {
    assert.ok(error instanceof CheckpointError || error instanceof CheckpointLimitError, String(error));
    assert.equal(error.code, report.refusal?.code);
    return true;
  });
  assert.equal(calls, 0, "a refused state never reaches the callback");
  return undefined;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

describe("inspectCheckpointState on loaded checkpoints", () => {
  test("no checkpoint is fresh with the whole bound as headroom", () => {
    const report = inspectCheckpointState(null);
    assert.deepEqual({ ...report, detail: undefined }, {
      status: "fresh",
      canResume: true,
      slot: null,
      signature: null,
      signatureCount: 0,
      maxSlotSignatures: MAX_SLOT_SIGNATURES,
      headroom: 65_536,
      atCapacity: false,
      refusal: null,
      detail: undefined,
    });
    assert.match(report.detail, /configured start/u);
    assert.ok(Object.isFrozen(report));
    assert.equal(inspectCheckpointState(null, { maxSlotSignatures: 3 }).headroom, 3);
  });

  test("a partial checkpoint resumes after its slot with exact headroom", async () => {
    const checkpoint = deepFreeze(checkpointOf(12, ["s-d", "s-e"]));
    const report = inspectCheckpointState(checkpoint, { maxSlotSignatures: 5 });
    assert.equal(report.status, "resumable");
    assert.equal(report.canResume, true);
    assert.equal(report.slot, 12);
    assert.equal(report.signature, "s-e");
    assert.equal(report.signatureCount, 2);
    assert.equal(report.headroom, 3);
    assert.equal(report.atCapacity, false);
    assert.equal(report.refusal, null);
    assert.equal(report.detail, "Resume after slot 12: 2 of 5 slot signatures listed, 3 more fit.");
    assert.equal(inspectCheckpointState(checkpoint).headroom, MAX_SLOT_SIGNATURES - 2);
    assert.deepEqual(checkpoint, checkpointOf(12, ["s-d", "s-e"]), "the input is untouched");
    await assertPredicts(report, memoryStore(checkpoint).store, { maxSlotSignatures: 5 });
  });

  test("a full slot still resumes; only a batch that reaches a later slot passes", async () => {
    const bounds = { maxSlotSignatures: 3 };
    const full = checkpointOf(12, ["s-a", "s-b", "s-c"]);
    const report = inspectCheckpointState(full, bounds);
    assert.equal(report.status, "at-capacity");
    assert.equal(report.canResume, true);
    assert.equal(report.headroom, 0);
    assert.equal(report.atCapacity, true);
    await assertPredicts(report, memoryStore(full).store, bounds);

    // Adding one signature to the full slot is refused before the callback, and nothing is written.
    const stuck = memoryStore(full);
    let calls = 0;
    await assert.rejects(
      runBoundedCheckpointedBatch(stuck.store, [tx("s-d", 12)], () => {
        calls += 1;
      }, bounds),
      (error: unknown) => error instanceof CheckpointLimitError && error.limit === 3 && error.actual === 4,
    );
    assert.equal(calls, 0);
    assert.equal(stuck.writes(), 0);

    // The same signature beside a later slot moves the checkpoint on; the new slot has room.
    const moving = memoryStore(full);
    const batch = await runBoundedCheckpointedBatch(moving.store, [tx("s-d", 12), tx("s-e", 13)], () => undefined, bounds);
    const summary = summarizeBatchOutcome(batch, bounds);
    assert.deepEqual([summary.sameSlot, summary.advancedSlot, summary.fromSlot, summary.toSlot], [1, 1, 12, 13]);
    assert.equal(summary.next.status, "resumable");
    assert.equal(summary.next.headroom, 2);
  });

  test("a valid checkpoint over the bound is refused with the batch's own error", async () => {
    const bounds = { maxSlotSignatures: 3 };
    const over = checkpointOf(9, ["s-a", "s-b", "s-c", "s-d"]);
    const report = inspectCheckpointState(over, bounds);
    assert.equal(report.status, "refused");
    assert.equal(report.canResume, false);
    assert.equal(report.slot, 9, "the content was loaded, so it is known");
    assert.equal(report.signatureCount, 4);
    assert.equal(report.headroom, 0);
    assert.equal(report.atCapacity, true);
    const { store } = memoryStore(over);
    await assert.rejects(runBoundedCheckpointedBatch(store, [], () => undefined, bounds), (error: unknown) => {
      assert.ok(error instanceof CheckpointLimitError);
      assert.deepEqual(report.refusal, { source: "limit", code: error.code, limit: error.limit, actual: error.actual, message: error.message });
      return true;
    });
    assert.match(report.detail, /does not fall back to slot 0/u);
  });

  test("the bound edge is exact: under resumes, equal is full, over is refused", async () => {
    for (const bound of [1, 2, 3, 7]) {
      for (const count of [bound - 1, bound, bound + 1]) {
        if (count < 1) continue;
        const checkpoint = checkpointOf(40, labels(count));
        const report = inspectCheckpointState(checkpoint, { maxSlotSignatures: bound });
        const expected = count < bound ? "resumable" : count === bound ? "at-capacity" : "refused";
        assert.equal(report.status, expected, count + " of " + bound);
        assert.equal(report.atCapacity, count >= bound, count + " of " + bound);
        assert.equal(report.headroom, Math.max(0, bound - count), count + " of " + bound);
        await assertPredicts(report, memoryStore(checkpoint).store, { maxSlotSignatures: bound });
      }
    }
  });

  test("an invalid bound is a RangeError, as the file store itself refuses it", () => {
    for (const maxSlotSignatures of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
      assert.throws(() => new FileCheckpointStore("unused", { maxSlotSignatures }), RangeError);
      assert.throws(() => inspectCheckpointState(null, { maxSlotSignatures }), /^RangeError: maxSlotSignatures must be a positive safe integer$/u);
    }
  });

  test("a hand-built value that is not a checkpoint gets a TypeError, never a report", () => {
    const sparse: string[] = [];
    sparse[1] = "s-b";
    const values: unknown[] = [
      undefined,
      "s-a",
      7,
      [],
      {},
      { ...checkpointOf(3, ["s-a"]), version: 2 },
      { ...checkpointOf(3, ["s-a"]), slot: -1 },
      { ...checkpointOf(3, ["s-a"]), slot: 2 ** 53 },
      { ...checkpointOf(3, ["s-a"]), signature: "" },
      { version: 1, slot: 3, signature: "s-a", slotSignatures: [] },
      { version: 1, slot: 3, signature: "s-b", slotSignatures: ["s-b", "s-a"] },
      { version: 1, slot: 3, signature: "s-a", slotSignatures: ["s-a", "s-a"] },
      { version: 1, slot: 3, signature: "s-z", slotSignatures: ["s-a", "s-b"] },
      { version: 1, slot: 3, signature: "s-b", slotSignatures: sparse },
      { version: 1, slot: 3, signature: "s-a", slotSignatures: ["s-a", 5] },
    ];
    for (const value of values) {
      assert.throws(() => inspectCheckpointState(value as IndexerCheckpoint), (error: unknown) => {
        assert.ok(error instanceof TypeError, String(value) + ": " + String(error));
        assert.match(error.message, /^not a loaded checkpoint: /u);
        return true;
      });
    }
  });
});

describe("inspectCheckpointState on failed loads", () => {
  test("a codec refusal is refused with every content field unknown", () => {
    for (const code of ["corrupt", "unsupported-version"] as const) {
      const error = new CheckpointError(code, "checkpoint refused: synthetic " + code);
      const report = inspectCheckpointState(error);
      assert.deepEqual({ ...report, detail: undefined }, {
        status: "refused",
        canResume: false,
        slot: null,
        signature: null,
        signatureCount: null,
        maxSlotSignatures: MAX_SLOT_SIGNATURES,
        headroom: null,
        atCapacity: null,
        refusal: { source: "checkpoint", code, message: "checkpoint refused: synthetic " + code },
        detail: undefined,
      });
      assert.equal(report.detail, "The next batch is refused (" + code + ") and does not fall back to slot 0: " + error.message);
      assert.ok(Object.isFrozen(report.refusal));
    }
  });

  test("a batch-input refusal is not a load outcome, so it gets a TypeError", () => {
    for (const code of ["invalid-transaction", "not-after-checkpoint"] as const) {
      assert.throws(() => inspectCheckpointState(new CheckpointError(code, "synthetic")), /comes from a batch's input/u);
    }
  });

  test("a size refusal from the file keeps its exact limit and actual size", async () => {
    await inTempDir(async (_dir, file) => {
      fs.writeFileSync(file, "x".repeat(512 + 2 * 131 + 1), { mode: 0o600 });
      const store = new FileCheckpointStore(file, { maxSlotSignatures: 2 });
      const outcome = await loadOutcome(store);
      assert.ok(outcome instanceof CheckpointLimitError);
      const report = inspectCheckpointState(outcome, { maxSlotSignatures: 2 });
      assert.equal(report.status, "refused");
      assert.deepEqual(report.refusal, { source: "limit", code: "file-over-limit", limit: 774, actual: 775, message: outcome.message });
      assert.equal(report.signatureCount, null, "the file was never decoded");
      await assertPredicts(report, store, { maxSlotSignatures: 2 });
    });
  });

  test("an unreadable store is unavailable, which is neither fresh nor refused", async () => {
    const denied = Object.assign(new Error("EACCES: permission denied, open 'checkpoint'"), { code: "EACCES" });
    const failing: CheckpointStore = {
      read: () => {
        throw denied;
      },
      write: () => assert.fail("never written"),
    };
    const report = inspectCheckpointState(await loadOutcome(failing));
    assert.equal(report.status, "unavailable");
    assert.equal(report.canResume, false);
    assert.equal(report.signatureCount, null);
    assert.deepEqual(report.refusal, { source: "load", code: "EACCES", message: denied.message });
    assert.match(report.detail, /state is unknown/u);
    await assert.rejects(runBoundedCheckpointedBatch(failing, [tx("s-a", 1)], () => assert.fail("no callback")), /EACCES/u);
    assert.deepEqual(inspectCheckpointState(new Error("plain")).refusal, { source: "load", code: null, message: "plain" });
  });
});

describe("file checkpoint crash recovery under os.tmpdir()", () => {
  test("a write renames a complete owner-only temp file over the old checkpoint file", async (t) => {
    await inTempDir(async (dir, file) => {
      const store = new FileCheckpointStore(file);
      const first = encodeCheckpoint(checkpointOf(10, ["s-a"]));
      const second = encodeCheckpoint(checkpointOf(11, ["s-c"]));
      store.write(first);
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      const before = fs.statSync(file).ino;

      // At the instant of the rename the old file is whole and the temp file is complete and 0600.
      const seen: { name: string; dir: string; mode: number; temp: string; target: string }[] = [];
      const realRename = fs.renameSync;
      t.mock.method(fs, "renameSync", (from: fs.PathLike, to: fs.PathLike) => {
        const path = String(from);
        seen.push({
          name: basename(path),
          dir: dirname(path),
          mode: fs.statSync(path).mode & 0o777,
          temp: fs.readFileSync(path, "utf8"),
          target: fs.readFileSync(String(to), "utf8"),
        });
        realRename(from, to);
      });
      syncBuiltinESMExports();
      try {
        store.write(second);
      } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
      }
      assert.equal(seen.length, 1);
      assert.match(seen[0]!.name, /^checkpoint\.[0-9a-f]{24}\.tmp$/u);
      assert.deepEqual({ ...seen[0]!, name: undefined }, { name: undefined, dir, mode: 0o600, temp: second, target: first });
      assert.notEqual(fs.statSync(file).ino, before, "replaced by rename, not rewritten in place");
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      assert.deepEqual(fs.readdirSync(dir), ["checkpoint"], "no temp file is left behind");
      assert.equal(inspectCheckpointState(await loadOutcome(store)).slot, 11);
    });
  });

  test("every torn prefix of the file is refused as corrupt, never as empty", async () => {
    await inTempDir(async (_dir, file) => {
      const good = encodeCheckpoint(checkpointOf(12, ["s-d", "s-e"]));
      const store = new FileCheckpointStore(file);
      const damaged = [...Array.from({ length: good.length }, (_, cut) => good.slice(0, cut)), good.replace("\"slot\":12", "\"slot\":13")];
      for (const text of damaged) {
        fs.writeFileSync(file, text, { mode: 0o600 });
        assert.throws(() => store.read(), (error: unknown) => error instanceof CheckpointError && error.code === "corrupt", "length " + text.length);
        const report = inspectCheckpointState(await loadOutcome(store));
        assert.equal(report.status, "refused", "length " + text.length);
        assert.equal(report.refusal?.code, "corrupt");
        assert.equal(report.slot, null);
        await assertPredicts(report, store);
        assert.equal(fs.readFileSync(file, "utf8"), text, "a refused load rewrites nothing");
      }
      assert.equal(damaged.length, good.length + 1);
    });
  });

  test("a killed write's torn temp file is ignored and the previous checkpoint resumes", async () => {
    await inTempDir(async (dir, file) => {
      const store = new FileCheckpointStore(file);
      store.write(encodeCheckpoint(checkpointOf(10, ["s-a", "s-b"])));
      const lost = encodeCheckpoint(checkpointOf(11, ["s-c"]));
      fs.writeFileSync(join(dir, "checkpoint.00112233445566778899aabb.tmp"), lost.slice(0, 30), { mode: 0o600 });

      const restarted = new FileCheckpointStore(file);
      const report = inspectCheckpointState(await loadOutcome(restarted));
      assert.deepEqual([report.status, report.slot, report.signatureCount], ["resumable", 10, 2]);
      const delivered: string[] = [];
      const batch = await runBoundedCheckpointedBatch(restarted, [tx("s-a", 10), tx("s-b", 10), tx("s-c", 11)], (pending) => {
        delivered.push(...pending.map((p) => p.signature));
      });
      assert.deepEqual(delivered, ["s-c"], "no gap and no duplicate after the crash");
      assert.equal(summarizeBatchOutcome(batch).skipped, 2);
    });
  });

  test("a failed rename leaves the previous checkpoint and the batch is offered again", async (t) => {
    await inTempDir(async (dir, file) => {
      const store = new FileCheckpointStore(file);
      const previous = encodeCheckpoint(checkpointOf(10, ["s-a"]));
      store.write(previous);
      const batch = [tx("s-a", 10), tx("s-b", 11), tx("s-c", 12)];
      t.mock.method(fs, "renameSync", () => {
        throw Object.assign(new Error("injected rename fault"), { code: "EIO" });
      });
      syncBuiltinESMExports();
      let firstRun: string[] = [];
      try {
        await assert.rejects(runBoundedCheckpointedBatch(store, batch, (pending) => {
          firstRun = pending.map((p) => p.signature);
        }), /injected rename fault/u);
      } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
      }
      assert.equal(fs.readFileSync(file, "utf8"), previous);
      assert.deepEqual(fs.readdirSync(dir), ["checkpoint"], "the temp file was removed");
      assert.equal(inspectCheckpointState(await loadOutcome(store)).slot, 10);
      const retry = await runBoundedCheckpointedBatch(store, batch, () => undefined);
      assert.deepEqual(retry.pending.map((p) => p.signature), firstRun);
      assert.deepEqual(firstRun, ["s-b", "s-c"]);
    });
  });

  test("a crash between the callback and the checkpoint write re-delivers the whole batch", async () => {
    await inTempDir(async (_dir, file) => {
      const store = new FileCheckpointStore(file);
      store.write(encodeCheckpoint(checkpointOf(10, ["s-a"])));
      const killed: CheckpointStore = {
        read: () => store.read(),
        write: () => {
          throw new Error("process killed before the checkpoint write");
        },
      };
      // An idempotent sink keyed by signature, as the checkpoint contract asks of the host.
      const sink = new Map<string, number>();
      const deliveries: number[] = [];
      const handle = (pending: CheckpointTransaction[]) => {
        deliveries.push(pending.length);
        for (const p of pending) sink.set(p.signature, p.slot);
      };
      const batch = [tx("s-b", 11), tx("s-c", 11, 2), tx("s-d", 12)];
      await assert.rejects(runBoundedCheckpointedBatch(killed, batch, handle), /process killed/u);
      assert.equal(inspectCheckpointState(await loadOutcome(store)).slot, 10, "the checkpoint did not move");

      const resumed = await runBoundedCheckpointedBatch(new FileCheckpointStore(file), batch, handle);
      assert.deepEqual(deliveries, [3, 3], "the whole batch came again");
      assert.deepEqual([...sink.entries()], [["s-b", 11], ["s-c", 11], ["s-d", 12]]);
      const summary = summarizeBatchOutcome(resumed);
      assert.deepEqual([summary.processed, summary.skipped, summary.written, summary.toSlot], [3, 0, true, 12]);
      assert.equal(inspectCheckpointState(await loadOutcome(store)).slot, 12);
    });
  });
});

describe("bounded batch repeats and overflow", () => {
  test("identical repeats reach the callback once and are counted as deduplicated", async () => {
    const { store, writes } = memoryStore();
    const input = [tx("s-a", 5, 0), tx("s-b", 5, 1), tx("s-a", 5, 0), tx("s-c", 6), tx("s-b", 5, 1), tx("s-a", 5, 0)];
    const seen: string[][] = [];
    const batch = await runBoundedCheckpointedBatch(store, input, (pending) => {
      seen.push(pending.map((p) => p.signature));
    });
    assert.deepEqual(seen, [["s-a", "s-b", "s-c"]]);
    assert.equal(writes(), 1);
    const summary = summarizeBatchOutcome(batch);
    assert.deepEqual({ ...summary, next: undefined }, {
      received: 6,
      processed: 3,
      deduplicated: 3,
      skipped: 0,
      sameSlot: 0,
      advancedSlot: 3,
      fromSlot: null,
      toSlot: 6,
      written: true,
      next: undefined,
    });
    assert.deepEqual([summary.next.status, summary.next.signature, summary.next.signatureCount], ["resumable", "s-c", 1]);
  });

  test("a repeat that disagrees on slot or position is refused before the callback", async () => {
    const conflicts: CheckpointTransaction[][] = [
      [tx("s-a", 5, 0), tx("s-a", 6, 0)],
      [tx("s-a", 5, 0), tx("s-a", 5, 1)],
      [tx("s-a", 5, 0), tx("s-a", 5)],
      // The first copy is already covered by the checkpoint; the conflict is still caught.
      [tx("s-old", 4, 0), tx("s-old", 4, 3)],
    ];
    for (const input of conflicts) {
      const memory = memoryStore(checkpointOf(4, ["s-old"]));
      const before = memory.text();
      let calls = 0;
      await assert.rejects(
        runBoundedCheckpointedBatch(memory.store, input, () => {
          calls += 1;
        }),
        (error: unknown) => error instanceof CheckpointError && error.code === "invalid-transaction",
      );
      assert.equal(calls, 0);
      assert.equal(memory.writes(), 0);
      assert.equal(memory.text(), before);
      assert.equal(inspectCheckpointState(await loadOutcome(memory.store)).status, "resumable");
    }
  });

  test("the default bound of 65,536 fills a real file; one more signature is refused", async () => {
    await inTempDir(async (_dir, file) => {
      const full = labels(MAX_SLOT_SIGNATURES).map((signature) => tx(signature, 77));
      const store = new FileCheckpointStore(file);
      const filled = await runBoundedCheckpointedBatch(store, full, () => undefined);
      assert.equal(summarizeBatchOutcome(filled).processed, MAX_SLOT_SIGNATURES);
      const report = inspectCheckpointState(await loadOutcome(new FileCheckpointStore(file)));
      assert.deepEqual([report.status, report.slot, report.signatureCount, report.headroom, report.atCapacity], ["at-capacity", 77, 65_536, 0, true]);
      await assertPredicts(report, store);

      const bytes = fs.readFileSync(file, "utf8");
      let calls = 0;
      await assert.rejects(
        runBoundedCheckpointedBatch(store, [tx("s-zz", 77)], () => {
          calls += 1;
        }),
        (error: unknown) =>
          error instanceof CheckpointLimitError && error.code === "slot-signatures-over-limit" && error.limit === 65_536 && error.actual === 65_537,
      );
      assert.equal(calls, 0);
      assert.equal(fs.readFileSync(file, "utf8"), bytes, "the full checkpoint is untouched");

      // One oversize fresh batch is refused the same way, and nothing is created.
      fs.rmSync(file);
      await assert.rejects(
        runBoundedCheckpointedBatch(store, [...full, tx("s-zz", 77)], () => assert.fail("no callback")),
        (error: unknown) => error instanceof CheckpointLimitError && error.actual === 65_537,
      );
      assert.equal(fs.existsSync(file), false);
      assert.equal(inspectCheckpointState(await loadOutcome(store)).status, "fresh");
    });
  });
});

describe("summarizeBatchOutcome", () => {
  async function resumedBatch() {
    const { store } = memoryStore(checkpointOf(12, ["s-d"]));
    const input = [tx("s-c", 11), tx("s-d", 12), tx("s-e", 12), tx("s-f", 13, 4), tx("s-f", 13, 4), tx("s-g", 13)];
    return runBoundedCheckpointedBatch(store, input, (pending) => pending.length);
  }

  test("a resumed batch splits same-slot catch-up from later slots", async () => {
    const batch = await resumedBatch();
    const summary = summarizeBatchOutcome(batch);
    assert.deepEqual({ ...summary, next: undefined }, {
      received: 6,
      processed: 3,
      deduplicated: 1,
      skipped: 2,
      sameSlot: 1,
      advancedSlot: 2,
      fromSlot: 12,
      toSlot: 13,
      written: true,
      next: undefined,
    });
    assert.equal(summary.received, summary.processed + summary.deduplicated + summary.skipped);
    assert.deepEqual(summary.next, inspectCheckpointState(batch.checkpoint));
    assert.deepEqual(batch.checkpoint?.slotSignatures, ["s-f", "s-g"]);
  });

  test("an idle rerun processes nothing, writes nothing and keeps the slot", async () => {
    const { store, writes } = memoryStore(checkpointOf(13, ["s-f", "s-g"]));
    const batch = await runBoundedCheckpointedBatch(store, [tx("s-f", 13), tx("s-g", 13), tx("s-f", 13)], () => undefined);
    const summary = summarizeBatchOutcome(batch, { maxSlotSignatures: 2 });
    assert.deepEqual([summary.received, summary.processed, summary.deduplicated, summary.skipped], [3, 0, 1, 2]);
    assert.deepEqual([summary.fromSlot, summary.toSlot, summary.written], [13, 13, false]);
    assert.equal(summary.next.status, "at-capacity");
    assert.equal(writes(), 0);
  });

  test("the summary mutates nothing and is itself frozen", async () => {
    const batch = await resumedBatch();
    const snapshot = structuredClone(batch);
    const frozen = deepFreeze(batch);
    const summary = summarizeBatchOutcome(frozen);
    assert.deepEqual(frozen, snapshot);
    assert.ok(Object.isFrozen(summary));
    assert.ok(Object.isFrozen(summary.next));
    assert.deepEqual(summarizeBatchOutcome(frozen), summary, "the same input gives the same summary");
  });

  test("a result that breaks a replay guarantee is refused instead of being counted", async () => {
    const batch = await resumedBatch();
    const cursorCheckpoint = (batch.cursor as { checkpoint: IndexerCheckpoint }).checkpoint;
    const next = batch.checkpoint!;
    type Change = Partial<BoundedCheckpointedBatch<CheckpointTransaction, number>>;
    // Each case breaks one guarantee in a way only that guarantee's check can catch.
    const broken: [string, Change, RegExp][] = [
      ["a repeat in an earlier slot", { pending: [...batch.pending, tx("s-e", 12)] }, /signature s-e was processed twice$/u],
      ["a signature the cursor listed", { pending: [tx("s-d", 12), ...batch.pending.slice(1)] }, /s-d at slot 12 was already covered by the cursor$/u],
      ["a slot below the cursor", { pending: [tx("s-c", 11), ...batch.pending] }, /s-c at slot 11 was already covered by the cursor$/u],
      ["a checkpoint at another slot", { checkpoint: { ...next, slot: 14 } }, /checkpoint slot 14 is not the latest processed slot 13$/u],
      ["a missing processed signature", { checkpoint: checkpointOf(13, ["s-f", "s-x"]) }, /signature s-g is missing from the checkpoint$/u],
      ["an extra listed signature", { checkpoint: checkpointOf(13, ["s-f", "s-g", "s-h"]) }, /lists 3 signatures for slot 13, not 2$/u],
      ["an unwritten nonempty batch", { written: false }, /a nonempty batch did not write its checkpoint$/u],
      ["no checkpoint after a nonempty batch", { checkpoint: null }, /a nonempty batch did not write its checkpoint$/u],
      ["a written flag that is text", { written: "yes" as unknown as boolean }, /written is not a boolean$/u],
      ["an unsorted checkpoint list", { checkpoint: { ...next, slotSignatures: ["s-g", "s-f"] } }, /checkpoint: slotSignatures is not sorted, unique text$/u],
      ["a negative skip count", { skipped: -1 }, /skipped and repeated must be nonnegative safe integers$/u],
      ["a fractional repeat count", { repeated: 0.5 }, /skipped and repeated must be nonnegative safe integers$/u],
      ["counts past the safe range", { skipped: Number.MAX_SAFE_INTEGER }, /past the safe integer range$/u],
      ["a missing pending list", { pending: undefined as unknown as CheckpointTransaction[] }, /pending is not an array$/u],
      ["an unknown cursor kind", { cursor: { kind: "later" } as unknown as Change["cursor"] }, /cursor is neither start nor after$/u],
      ["a negative cursor slot", { cursor: { kind: "after", checkpoint: { ...cursorCheckpoint, slot: -3 } } }, /cursor checkpoint: slot is not a nonnegative safe integer$/u],
      ["a transaction with no slot", { pending: [{ signature: "s-e" } as CheckpointTransaction] }, /no valid slot and signature$/u],
    ];
    for (const [label, change, reason] of broken) {
      assert.throws(() => summarizeBatchOutcome({ ...batch, ...change }), (error: unknown) => {
        assert.ok(error instanceof RangeError, label + ": " + String(error));
        assert.match(error.message, /^not a consistent bounded batch result: /u, label);
        assert.match(error.message, reason, label);
        return true;
      });
    }

    // Same-slot exactness: a checkpoint that stays in the cursor slot must keep the cursor's signatures.
    const sameSlot = await runBoundedCheckpointedBatch(memoryStore(checkpointOf(12, ["s-d"])).store, [tx("s-e", 12)], () => 0);
    assert.deepEqual(sameSlot.checkpoint?.slotSignatures, ["s-d", "s-e"]);
    assert.equal(summarizeBatchOutcome(sameSlot).sameSlot, 1);
    assert.throws(() => summarizeBatchOutcome({ ...sameSlot, checkpoint: checkpointOf(12, ["s-e"]) }), /dropped a signature the cursor listed/u);

    // An empty batch must neither write nor move the checkpoint.
    const idle = await runBoundedCheckpointedBatch(memoryStore(checkpointOf(12, ["s-d"])).store, [tx("s-d", 12)], () => 0);
    assert.equal(summarizeBatchOutcome(idle).processed, 0);
    assert.throws(() => summarizeBatchOutcome({ ...idle, written: true }), /an empty batch wrote a checkpoint/u);
    assert.throws(() => summarizeBatchOutcome({ ...idle, checkpoint: checkpointOf(12, ["s-d", "s-e"]) }), /an empty batch moved the checkpoint/u);
    const fresh = await runBoundedCheckpointedBatch(memoryStore().store, [], () => 0);
    assert.equal(summarizeBatchOutcome(fresh).next.status, "fresh");
    assert.throws(() => summarizeBatchOutcome({ ...fresh, checkpoint: checkpointOf(1, ["s-a"]) }), /an empty batch moved the checkpoint/u);
    assert.throws(() => summarizeBatchOutcome(batch, { maxSlotSignatures: 0 }), RangeError);
  });
});
