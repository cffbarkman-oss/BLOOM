import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test, type TestContext } from "node:test";
import {
  CheckpointError,
  CheckpointLimitError,
  FileCheckpointStore,
  MAX_SLOT_SIGNATURES,
  decodeCheckpoint,
  encodeCheckpoint,
  runBoundedCheckpointedBatch,
  runCheckpointedBatch,
  withoutRepeats,
  type CheckpointStore,
  type CheckpointTransaction,
  type IndexerCheckpoint,
} from "../src/index.js";

// The real fs functions, captured before any test installs a mock.
const real = {
  openSync: fs.openSync,
  writeFileSync: fs.writeFileSync,
  fsyncSync: fs.fsyncSync,
  closeSync: fs.closeSync,
  renameSync: fs.renameSync,
  unlinkSync: fs.unlinkSync,
};

const root = fs.mkdtempSync(join(tmpdir(), "bark-indexer-checkpoint-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let folders = 0;

/** A fresh empty directory and the checkpoint path inside it. */
function place(): { dir: string; file: string } {
  folders += 1;
  const dir = join(root, "case-" + folders);
  fs.mkdirSync(dir);
  return { dir, file: join(dir, "checkpoint") };
}

/** Synthetic signatures only; no real chain data. */
function tx(signature: string, slot: number, transactionIndex?: number): CheckpointTransaction {
  return { signature, slot, ...(transactionIndex === undefined ? {} : { transactionIndex }) };
}

const history = [tx("s-a", 10, 0), tx("s-b", 10, 1), tx("s-c", 11, 0), tx("s-d", 12, 3), tx("s-e", 12, 5), tx("s-f", 13)];

function checkpointText(slot: number, signatures: string[]): string {
  const sorted = [...signatures].sort();
  return encodeCheckpoint({ version: 1, slot, signature: sorted[sorted.length - 1]!, slotSignatures: sorted });
}

function refusedWith(code: CheckpointError["code"]) {
  return (error: unknown) => error instanceof CheckpointError && error.code === code;
}

function limitRefusal(code: CheckpointLimitError["code"], limit: number, actual: number) {
  return (error: unknown) =>
    error instanceof CheckpointLimitError && error.name === "CheckpointLimitError" && error.code === code && error.limit === limit && error.actual === actual;
}

function memoryStore(initial: string | null = null) {
  let text = initial;
  const writes: string[] = [];
  const store: CheckpointStore = {
    read: () => text,
    write: (next) => {
      writes.push(next);
      text = next;
    },
  };
  return { store, writes };
}

type Step = "open" | "write" | "fsync" | "close" | "rename" | "unlink";

/**
 * Records every fs call a write makes, in order, with temp, directory and descriptor names made
 * stable (the temp name is random and the kernel reuses descriptor numbers). The call at index
 * `failAt` fails. It first leaves what a real crash there would leave.
 */
function recordWrites(t: TestContext, dir: string, file: string, failAt = -1): string[] {
  const log: string[] = [];
  const fds = new Map<number, string>();
  let opened = 0;
  const label = (path: unknown) => (path === file ? "file" : path === dir ? "dir" : String(path).startsWith(file + ".") && String(path).endsWith(".tmp") ? "tmp" : "other");
  const fdLabel = (fd: unknown) => fds.get(fd as number) ?? "fd?";
  const fault = (step: string) => {
    if (log.length - 1 === failAt) throw Object.assign(new Error("injected fault at " + step), { code: "EIO" });
  };
  t.mock.method(fs, "openSync", (path: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode) => {
    log.push("open " + label(path) + " " + String(flags) + (mode === undefined ? "" : " " + (mode as number).toString(8)));
    fault("open");
    const fd = real.openSync(path, flags, mode);
    opened += 1;
    fds.set(fd, "fd" + opened);
    return fd;
  });
  t.mock.method(fs, "writeFileSync", (fd: number, data: string, encoding: BufferEncoding) => {
    log.push("write " + fdLabel(fd));
    // A fault here is a torn write. Half the bytes reach the temp file before the write fails.
    if (log.length - 1 === failAt) real.writeFileSync(fd, data.slice(0, Math.floor(data.length / 2)), encoding);
    fault("write");
    real.writeFileSync(fd, data, encoding);
  });
  t.mock.method(fs, "fsyncSync", (fd: number) => {
    log.push("fsync " + fdLabel(fd));
    fault("fsync");
    real.fsyncSync(fd);
  });
  t.mock.method(fs, "closeSync", (fd: number) => {
    log.push("close " + fdLabel(fd));
    real.closeSync(fd);
    fault("close");
  });
  t.mock.method(fs, "renameSync", (from: fs.PathLike, to: fs.PathLike) => {
    log.push("rename " + label(from) + " " + label(to));
    fault("rename");
    real.renameSync(from, to);
  });
  t.mock.method(fs, "unlinkSync", (path: fs.PathLike) => {
    log.push("unlink " + label(path));
    real.unlinkSync(path);
  });
  syncBuiltinESMExports();
  return log;
}

function restoreFs(t: TestContext): void {
  t.mock.restoreAll();
  syncBuiltinESMExports();
}

const DURABLE_ORDER = ["open tmp wx 600", "write fd1", "fsync fd1", "close fd1", "rename tmp file", "open dir r", "fsync fd2", "close fd2"];

/** The calls made when the step at each index fails. The temp descriptor is still closed and the temp file removed. */
const BEFORE_RENAME_FAULTS = [
  ["open tmp wx 600"],
  ["open tmp wx 600", "write fd1", "close fd1", "unlink tmp"],
  ["open tmp wx 600", "write fd1", "fsync fd1", "close fd1", "unlink tmp"],
  ["open tmp wx 600", "write fd1", "fsync fd1", "close fd1", "unlink tmp"],
  ["open tmp wx 600", "write fd1", "fsync fd1", "close fd1", "rename tmp file", "unlink tmp"],
];

/** After the rename nothing is removed; a failed directory sync still closes the directory. */
const AFTER_RENAME_FAULTS = [
  DURABLE_ORDER.slice(0, 6),
  [...DURABLE_ORDER.slice(0, 7), "close fd2"],
  DURABLE_ORDER,
];

describe("file checkpoint store", () => {
  test("a missing file reads as no checkpoint and the first write creates it owner-only", () => {
    const { dir, file } = place();
    const store = new FileCheckpointStore(file);
    assert.equal(store.read(), null);
    const text = checkpointText(10, ["s-a", "s-b"]);
    store.write(text);
    assert.equal(store.read(), text);
    assert.equal(fs.readFileSync(file, "utf8"), text);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(fs.readdirSync(dir), ["checkpoint"], "no temp file is left behind");
  });

  test("a write syncs a fresh exclusive temp file, renames it, then syncs the directory", (t) => {
    const { dir, file } = place();
    const store = new FileCheckpointStore(file);
    store.write(checkpointText(10, ["s-a"]));
    const log = recordWrites(t, dir, file);
    try {
      store.write(checkpointText(11, ["s-c"]));
    } finally {
      restoreFs(t);
    }
    assert.deepEqual(log, DURABLE_ORDER);
    assert.equal(decodeCheckpoint(store.read()).slot, 11);
  });

  test("restart from the file resumes the synthetic poll with no gap and no duplicate", async () => {
    const { file } = place();
    const delivered: string[] = [];
    const deliver = (pending: CheckpointTransaction[]) => {
      delivered.push(...pending.map((t) => t.signature));
    };
    const before = new FileCheckpointStore(file);
    // Overlapping windows, as an RPC poll returns them.
    await runBoundedCheckpointedBatch(before, history.slice(0, 2), deliver);
    await runBoundedCheckpointedBatch(before, history.slice(0, 4), deliver);

    // A new process: nothing carried over in memory, only the file.
    const restarted = new FileCheckpointStore(file);
    await assert.rejects(
      runBoundedCheckpointedBatch(restarted, history.slice(1, 5), () => {
        throw new Error("killed mid-batch");
      }),
      /killed mid-batch/u,
    );
    const resumed = await runBoundedCheckpointedBatch(restarted, history.slice(1, 5), deliver);
    assert.equal(resumed.cursor.kind, "after");
    assert.equal(resumed.skipped, 3);
    await runBoundedCheckpointedBatch(new FileCheckpointStore(file), history, deliver);
    const idle = await runBoundedCheckpointedBatch(new FileCheckpointStore(file), history, deliver);

    assert.deepEqual(delivered, ["s-a", "s-b", "s-c", "s-d", "s-e", "s-f"]);
    assert.equal(idle.written, false);
    assert.deepEqual(decodeCheckpoint(fs.readFileSync(file, "utf8")), { version: 1, slot: 13, signature: "s-f", slotSignatures: ["s-f"] });
  });

  test("a failure at any step before the rename leaves the previous checkpoint readable", async (t) => {
    const steps = DURABLE_ORDER.indexOf("rename tmp file");
    for (let failAt = 0; failAt <= steps; failAt += 1) {
      const { dir, file } = place();
      const store = new FileCheckpointStore(file);
      const previous = checkpointText(10, ["s-a", "s-b"]);
      store.write(previous);
      const log = recordWrites(t, dir, file, failAt);
      try {
        assert.throws(() => store.write(checkpointText(11, ["s-c"])), /injected fault at/u, "step " + failAt);
      } finally {
        restoreFs(t);
      }
      const step = DURABLE_ORDER[failAt]!;
      assert.deepEqual(log, BEFORE_RENAME_FAULTS[failAt], step);
      assert.equal(store.read(), previous, step);
      assert.deepEqual(fs.readdirSync(dir), ["checkpoint"], step + ": the temp file is removed");
      // The retry is offered the same batch again. Nothing is skipped or lost.
      const retry = await runBoundedCheckpointedBatch(store, history, () => undefined);
      assert.deepEqual(retry.pending.map((p) => p.signature), ["s-c", "s-d", "s-e", "s-f"], step);
    }
  });

  test("a failed directory sync after the rename leaves the new checkpoint in place", (t) => {
    const after = DURABLE_ORDER.indexOf("rename tmp file") + 1;
    for (let failAt = after; failAt < DURABLE_ORDER.length; failAt += 1) {
      const { dir, file } = place();
      const store = new FileCheckpointStore(file);
      store.write(checkpointText(10, ["s-a"]));
      const next = checkpointText(11, ["s-c"]);
      const log = recordWrites(t, dir, file, failAt);
      try {
        assert.throws(() => store.write(next), /injected fault at/u);
      } finally {
        restoreFs(t);
      }
      assert.deepEqual(log, AFTER_RENAME_FAULTS[failAt - after], DURABLE_ORDER[failAt]);
      assert.equal(store.read(), next);
      assert.deepEqual(fs.readdirSync(dir), ["checkpoint"]);
    }
  });

  test("a crash's half-written temp file is ignored and blocks no write", () => {
    const { dir, file } = place();
    const store = new FileCheckpointStore(file);
    const previous = checkpointText(10, ["s-a"]);
    store.write(previous);
    const torn = checkpointText(11, ["s-c"]);
    fs.writeFileSync(file + ".0011223344556677889900aa.tmp", torn.slice(0, 40), { mode: 0o600 });
    assert.equal(store.read(), previous);
    store.write(torn);
    assert.equal(new FileCheckpointStore(file).read(), torn);
    assert.equal(fs.readdirSync(dir).length, 2, "the stale temp file stays; it is never read back");
  });

  test("a temp name that already exists is neither followed nor removed", (t) => {
    const { dir, file } = place();
    const store = new FileCheckpointStore(file);
    const previous = checkpointText(10, ["s-a"]);
    store.write(previous);
    const victim = join(dir, "victim");
    let planted = "";
    t.mock.method(fs, "openSync", (path: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode) => {
      if (String(path).endsWith(".tmp")) {
        planted = String(path);
        fs.symlinkSync(victim, planted);
      }
      return real.openSync(path, flags, mode);
    });
    syncBuiltinESMExports();
    try {
      assert.throws(() => store.write(checkpointText(11, ["s-c"])), (error: NodeJS.ErrnoException) => error.code === "EEXIST");
    } finally {
      restoreFs(t);
    }
    assert.equal(fs.existsSync(victim), false, "the symlink target was not created");
    assert.equal(fs.lstatSync(planted).isSymbolicLink(), true, "the planted link was not removed");
    assert.equal(store.read(), previous);
  });

  test("a torn or corrupt checkpoint file is refused and never read as empty", async () => {
    const good = checkpointText(12, ["s-d", "s-e"]);
    const cases: [string, string | Uint8Array][] = [
      ["empty file", ""],
      ["torn in half", good.slice(0, Math.floor(good.length / 2))],
      ["one byte short", good.slice(0, -1)],
      ["flipped slot digit", good.replace("\"slot\":12", "\"slot\":13")],
      ["pretty printed", JSON.stringify(JSON.parse(good), null, 2)],
      ["trailing newline", good + "\n"],
      ["not UTF-8", Uint8Array.from([0x7b, 0xff, 0xfe, 0x7d])],
      ["zero bytes", new Uint8Array(64)],
    ];
    for (const [name, content] of cases) {
      const { file } = place();
      fs.writeFileSync(file, content);
      const store = new FileCheckpointStore(file);
      assert.throws(() => store.read(), refusedWith("corrupt"), name);
      let called = false;
      await assert.rejects(
        runBoundedCheckpointedBatch(store, history, () => {
          called = true;
        }),
        refusedWith("corrupt"),
        name,
      );
      assert.equal(called, false, name);
      assert.deepEqual(new Uint8Array(fs.readFileSync(file)), typeof content === "string" ? new TextEncoder().encode(content) : content, name + ": file untouched");
    }
  });

  test("a future version is unsupported and a directory at the path is corrupt", () => {
    const { dir, file } = place();
    fs.writeFileSync(file, "{\"version\":2,\"slot\":1}");
    assert.throws(() => new FileCheckpointStore(file).read(), refusedWith("unsupported-version"));
    assert.throws(() => new FileCheckpointStore(dir).read(), refusedWith("corrupt"));
  });

  test("a write refuses text it would not read back, creating nothing at all", () => {
    const { dir, file } = place();
    const store = new FileCheckpointStore(file);
    const good = checkpointText(10, ["s-a"]);
    for (const bad of ["", good + "\n", good.replace("\"slot\":10", "\"slot\":11"), "null"]) {
      assert.throws(() => store.write(bad), refusedWith("corrupt"));
    }
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  test("a path that cannot be opened is an error, not a missing checkpoint", () => {
    const { file } = place();
    fs.writeFileSync(file, "");
    // A regular file used as a directory: the open fails with ENOTDIR, not ENOENT.
    const store = new FileCheckpointStore(join(file, "checkpoint"));
    assert.throws(() => store.read(), (error: NodeJS.ErrnoException) => error.code === "ENOTDIR");
  });

  test("a missing directory fails the write and leaves nothing behind", () => {
    const { dir } = place();
    const store = new FileCheckpointStore(join(dir, "absent", "checkpoint"));
    assert.throws(() => store.write(checkpointText(10, ["s-a"])), (error: NodeJS.ErrnoException) => error.code === "ENOENT");
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  test("invalid options are refused when the store is made", () => {
    for (const maxSlotSignatures of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
      assert.throws(() => new FileCheckpointStore("unused", { maxSlotSignatures }), RangeError, String(maxSlotSignatures));
    }
    assert.throws(() => new FileCheckpointStore(""), TypeError);
    assert.equal(new FileCheckpointStore("unused").maxSlotSignatures, MAX_SLOT_SIGNATURES);
    assert.equal(MAX_SLOT_SIGNATURES, 65_536);
  });
});

describe("repeated signatures in one batch", () => {
  const repeated = [tx("s-a", 10, 0), tx("s-b", 10, 1), tx("s-b", 10, 1), tx("s-c", 11, 0), tx("s-a", 10, 0)];

  test("the base batch hands a repeated signature over twice; the bounded batch hands it over once", async () => {
    const seen: string[][] = [];
    const base = await runCheckpointedBatch(memoryStore().store, repeated, (pending) => {
      seen.push(pending.map((p) => p.signature));
    });
    assert.deepEqual(seen[0], ["s-a", "s-b", "s-b", "s-c", "s-a"], "the #339 finding this module fixes");
    assert.equal(base.skipped, 0);

    const { store, writes } = memoryStore();
    const bounded = await runBoundedCheckpointedBatch(store, repeated, (pending) => {
      seen.push(pending.map((p) => p.signature));
      return pending.length;
    });
    assert.deepEqual(seen[1], ["s-a", "s-b", "s-c"]);
    assert.equal(bounded.result, 3);
    assert.equal(bounded.repeated, 2);
    assert.equal(bounded.skipped, 0);
    assert.deepEqual(decodeCheckpoint(writes[0]), { version: 1, slot: 11, signature: "s-c", slotSignatures: ["s-c"] });
  });

  test("a repeat of a signature the checkpoint already covers counts once as skipped", async () => {
    const { store } = memoryStore(checkpointText(10, ["s-a", "s-b"]));
    const batch = await runBoundedCheckpointedBatch(store, [tx("s-b", 10, 1), tx("s-b", 10, 1), tx("s-c", 11, 0)], (pending) => pending.map((p) => p.signature));
    assert.deepEqual(batch.result, ["s-c"]);
    assert.equal(batch.skipped, 1);
    assert.equal(batch.repeated, 1);
  });

  test("a repeat with no position on both copies counts as the same transaction", () => {
    assert.deepEqual(withoutRepeats([tx("s-a", 7), tx("s-a", 7), tx("s-b", 7)]).map((p) => p.signature), ["s-a", "s-b"]);
    assert.deepEqual(withoutRepeats([]), []);
  });

  test("a repeat that disagrees on slot or position is refused before the callback", async () => {
    const conflicts: CheckpointTransaction[][] = [
      [tx("s-a", 10, 0), tx("s-a", 11, 0)],
      [tx("s-a", 10, 0), tx("s-a", 10, 1)],
      [tx("s-a", 10, 0), tx("s-a", 10)],
      [tx("s-a", 10), tx("s-b", 10), tx("s-a", 10, 4)],
    ];
    for (const batch of conflicts) {
      const { store, writes } = memoryStore();
      let called = false;
      await assert.rejects(
        runBoundedCheckpointedBatch(store, batch, () => {
          called = true;
        }),
        refusedWith("invalid-transaction"),
      );
      assert.equal(called, false);
      assert.deepEqual(writes, []);
    }
  });

  test("a conflicting repeat hidden behind the checkpoint is still refused", async () => {
    // The first copy is covered by the checkpoint, the second claims a later slot.
    const { store, writes } = memoryStore(checkpointText(10, ["s-a"]));
    await assert.rejects(runBoundedCheckpointedBatch(store, [tx("s-a", 10), tx("s-a", 12)], () => undefined), refusedWith("invalid-transaction"));
    assert.deepEqual(writes, []);
  });

  test("an unorderable transaction is refused even when its signature repeats", () => {
    assert.throws(() => withoutRepeats([tx("s-a", 1), { signature: "s-a", slot: -1 }]), refusedWith("invalid-transaction"));
    assert.throws(() => withoutRepeats([{ signature: "", slot: 1 }]), refusedWith("invalid-transaction"));
  });
});

describe("slot signature bound", () => {
  const slotTen = (count: number) => Array.from({ length: count }, (_, i) => tx("s-" + String(i).padStart(2, "0"), 10, i));

  test("the bound itself is accepted; one more is refused by name before the callback", async () => {
    const { file } = place();
    const store = new FileCheckpointStore(file, { maxSlotSignatures: 3 });
    const first = await runBoundedCheckpointedBatch(store, slotTen(3), (pending) => pending.length, { maxSlotSignatures: 3 });
    assert.equal(first.result, 3);
    const committed = fs.readFileSync(file, "utf8");
    assert.equal(decodeCheckpoint(committed).slotSignatures.length, 3);

    let called = false;
    await assert.rejects(
      runBoundedCheckpointedBatch(store, slotTen(4), () => {
        called = true;
      }, { maxSlotSignatures: 3 }),
      limitRefusal("slot-signatures-over-limit", 3, 4),
    );
    assert.equal(called, false);
    assert.equal(fs.readFileSync(file, "utf8"), committed);

    // The bound is per slot. The next slot starts a new list.
    const next = await runBoundedCheckpointedBatch(store, [tx("s-x", 11, 0), tx("s-y", 11, 1), tx("s-z", 11, 2)], (pending) => pending.length, { maxSlotSignatures: 3 });
    assert.equal(next.result, 3);
  });

  test("one oversize batch is refused with the default bound applied to any store", async () => {
    const { store, writes } = memoryStore();
    await assert.rejects(runBoundedCheckpointedBatch(store, slotTen(5), () => undefined, { maxSlotSignatures: 4 }), limitRefusal("slot-signatures-over-limit", 4, 5));
    assert.deepEqual(writes, []);
    const fits = await runBoundedCheckpointedBatch(store, slotTen(5), (pending) => pending.length);
    assert.equal(fits.result, 5);
    await assert.rejects(runBoundedCheckpointedBatch(store, [], () => undefined, { maxSlotSignatures: 0 }), RangeError);
  });

  test("a stored checkpoint over the bound is refused on read", async () => {
    const { file } = place();
    const four = checkpointText(10, ["s-1", "s-2", "s-3", "s-4"]);
    new FileCheckpointStore(file).write(four);
    assert.throws(() => new FileCheckpointStore(file, { maxSlotSignatures: 3 }).read(), limitRefusal("slot-signatures-over-limit", 3, 4));
    await assert.rejects(runBoundedCheckpointedBatch(memoryStore(four).store, [tx("s-9", 11)], () => undefined, { maxSlotSignatures: 3 }), limitRefusal("slot-signatures-over-limit", 3, 4));
  });

  test("a write over the bound is refused and creates nothing", () => {
    const { dir, file } = place();
    assert.throws(() => new FileCheckpointStore(file, { maxSlotSignatures: 2 }).write(checkpointText(10, ["s-1", "s-2", "s-3"])), limitRefusal("slot-signatures-over-limit", 2, 3));
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  test("the largest checkpoint within the bound fits the file size limit", () => {
    const { file } = place();
    const signatures = ["a", "b", "c"].map((last) => "x".repeat(127) + last);
    const largest: IndexerCheckpoint = { version: 1, slot: Number.MAX_SAFE_INTEGER, signature: signatures[2]!, slotSignatures: signatures };
    const store = new FileCheckpointStore(file, { maxSlotSignatures: 3 });
    store.write(encodeCheckpoint(largest));
    assert.deepEqual(decodeCheckpoint(store.read()), largest);
  });

  test("a file larger than any bounded checkpoint is refused before it is read", () => {
    const { file } = place();
    // A bound of 1 allows 512 + 131 = 643 bytes.
    fs.writeFileSync(file, " ".repeat(644));
    assert.throws(() => new FileCheckpointStore(file, { maxSlotSignatures: 1 }).read(), limitRefusal("file-over-limit", 643, 644));
    fs.writeFileSync(file, " ".repeat(643));
    assert.throws(() => new FileCheckpointStore(file, { maxSlotSignatures: 1 }).read(), refusedWith("corrupt"));
  });

  test("a file that grows between its size check and the read is still bounded", (t) => {
    const { file } = place();
    fs.writeFileSync(file, " ".repeat(644));
    const fstat = fs.fstatSync;
    // Reports the size from before another process appended to the file.
    t.mock.method(fs, "fstatSync", (fd: number) => Object.assign(fstat(fd), { size: 10 }));
    syncBuiltinESMExports();
    try {
      assert.throws(() => new FileCheckpointStore(file, { maxSlotSignatures: 1 }).read(), limitRefusal("file-over-limit", 643, 644));
    } finally {
      restoreFs(t);
    }
  });

  test("a sparse four gigabyte file is refused by its size without being read", () => {
    const { file } = place();
    fs.writeFileSync(file, "");
    fs.truncateSync(file, 2 ** 32);
    assert.throws(() => new FileCheckpointStore(file).read(), limitRefusal("file-over-limit", 512 + MAX_SLOT_SIGNATURES * 131, 2 ** 32));
    fs.rmSync(file);
  });
});
