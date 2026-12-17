import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  CHECKPOINT_VERSION,
  CheckpointError,
  advanceCheckpoint,
  decodeCheckpoint,
  encodeCheckpoint,
  indexTransactions,
  pendingAfter,
  resumeCursor,
  runCheckpointedBatch,
  type CheckpointStore,
  type IndexerCheckpoint,
  type RpcTransaction,
} from "../src/index.js";

/** Synthetic signatures only; no real chain data. */
function tx(signature: string, slot: number, transactionIndex?: number): RpcTransaction {
  return {
    signature,
    slot,
    ...(transactionIndex === undefined ? {} : { transactionIndex }),
    blockTime: 1_700_000_000 + slot,
    transaction: { message: { accountKeys: ["A", "B"] } },
    meta: { err: null, logMessages: [] },
  };
}

function memoryStore(initial: string | null = null) {
  const writes: string[] = [];
  let text = initial;
  const store: CheckpointStore = {
    read: () => text,
    write: (next) => {
      writes.push(next);
      text = next;
    },
  };
  return { store, writes, peek: () => text };
}

const decode = (t: RpcTransaction) => [{ mint: "M", price: 1, baseSize: 1n, quoteSize: 1n }].map((trade) => ({ ...trade, pool: t.signature }));

function refusedWith(code: CheckpointError["code"]) {
  return (error: unknown) => error instanceof CheckpointError && error.code === code;
}

const history = [tx("s-a", 10, 0), tx("s-b", 10, 1), tx("s-c", 11, 0), tx("s-d", 12, 3), tx("s-e", 12, 5), tx("s-f", 13)];

describe("checkpoint format", () => {
  test("round trips through the canonical text with a checksum", () => {
    const checkpoint: IndexerCheckpoint = { version: 1, slot: 12, signature: "s-e", slotSignatures: ["s-d", "s-e"] };
    const text = encodeCheckpoint(checkpoint);
    assert.match(text, /^\{"version":1,"slot":12,"signature":"s-e","slotSignatures":\["s-d","s-e"\],"sha256":"[0-9a-f]{64}"\}$/u);
    assert.deepEqual(decodeCheckpoint(text), checkpoint);
    assert.equal(CHECKPOINT_VERSION, 1);
  });

  test("slot 0 and the largest safe slot are representable", () => {
    for (const slot of [0, Number.MAX_SAFE_INTEGER]) {
      const checkpoint: IndexerCheckpoint = { version: 1, slot, signature: "s-x", slotSignatures: ["s-x"] };
      assert.equal(decodeCheckpoint(encodeCheckpoint(checkpoint)).slot, slot);
    }
  });

  test("an invalid checkpoint is never written", () => {
    const base: IndexerCheckpoint = { version: 1, slot: 5, signature: "s-a", slotSignatures: ["s-a"] };
    const bad: IndexerCheckpoint[] = [
      { ...base, slot: -1 },
      { ...base, slot: 1.5 },
      { ...base, slot: Number.MAX_SAFE_INTEGER + 1 },
      { ...base, signature: "" },
      { ...base, signature: "has space" },
      { ...base, signature: "x".repeat(129) },
      { ...base, slotSignatures: [] },
      { ...base, slotSignatures: ["s-b"] },
      { ...base, slotSignatures: ["s-b", "s-a"] },
      { ...base, slotSignatures: ["s-a", "s-a"] },
    ];
    for (const checkpoint of bad) assert.throws(() => encodeCheckpoint(checkpoint), refusedWith("corrupt"));
    assert.throws(() => encodeCheckpoint({ ...base, version: 2 } as unknown as IndexerCheckpoint), refusedWith("unsupported-version"));
  });
});

describe("corrupt data is refused, not reset", () => {
  const good = encodeCheckpoint({ version: 1, slot: 12, signature: "s-e", slotSignatures: ["s-d", "s-e"] });
  const swap = (from: string, to: string) => {
    assert.ok(good.includes(from));
    return good.replace(from, to);
  };

  test("damaged stored text is refused with a corrupt code", () => {
    const damaged: unknown[] = [
      "",
      "null",
      "[]",
      "42",
      good.slice(0, -1),
      good.slice(0, good.length >> 1),
      good + "\n",
      " " + good,
      swap("\"slot\":12", "\"slot\":13"),
      swap("\"slot\":12", "\"slot\":12.0"),
      swap("\"signature\":\"s-e\"", "\"signature\":\"s-d\""),
      swap("[\"s-d\",\"s-e\"]", "[\"s-e\"]"),
      swap("\"version\":1", "\"version\":\"1\""),
      swap("\"version\":1,", ""),
      swap("\"version\":1,", "\"version\":1,\"extra\":0,"),
      swap("{\"version\"", "{\"__proto__\":{},\"version\""),
      good.replace(/"sha256":"[0-9a-f]{64}"/u, "\"sha256\":\"" + "0".repeat(64) + "\""),
      good.replace(/[0-9a-f](?="\}$)/u, (c) => (c === "0" ? "1" : "0")),
      good.replace(/"sha256":"[0-9a-f]{64}"/u, (m) => m.toUpperCase().replace("SHA256", "sha256")),
      undefined,
      12,
      { version: 1 },
    ];
    for (const text of damaged) assert.throws(() => decodeCheckpoint(text), refusedWith("corrupt"), String(text));
  });

  test("a reordered but otherwise valid record is refused as non-canonical", () => {
    const parsed = JSON.parse(good) as Record<string, unknown>;
    const reordered = JSON.stringify({ sha256: parsed.sha256, version: 1, slot: 12, signature: "s-e", slotSignatures: ["s-d", "s-e"] });
    assert.throws(() => decodeCheckpoint(reordered), /not in canonical form/u);
  });

  test("a flipped slot digit fails the checksum", () => {
    assert.throws(() => decodeCheckpoint(swap("\"slot\":12", "\"slot\":13")), /checksum mismatch/u);
  });

  test("a future version is refused, not misread", () => {
    assert.throws(() => decodeCheckpoint(swap("\"version\":1", "\"version\":2")), refusedWith("unsupported-version"));
  });

  test("resume and a batch both stop on a corrupt store and never overwrite it", async () => {
    const torn = good.slice(0, 30);
    const { store, writes, peek } = memoryStore(torn);
    await assert.rejects(resumeCursor(store), refusedWith("corrupt"));
    let called = false;
    await assert.rejects(runCheckpointedBatch(store, history, () => { called = true; }), refusedWith("corrupt"));
    assert.equal(called, false);
    assert.deepEqual(writes, []);
    assert.equal(peek(), torn);
  });

  test("a store that hands back something other than text is refused", async () => {
    const odd: CheckpointStore = { read: () => ({}) as unknown as string, write: () => undefined };
    await assert.rejects(resumeCursor(odd), refusedWith("corrupt"));
  });
});

describe("resume cursor", () => {
  test("an empty store resumes from the start and the whole batch is pending", async () => {
    const { store } = memoryStore();
    const cursor = await resumeCursor(store);
    assert.deepEqual(cursor, { kind: "start" });
    assert.deepEqual(pendingAfter(cursor, history), history);
  });

  test("double resume returns the same cursor and writes nothing", async () => {
    const { store, writes } = memoryStore(encodeCheckpoint({ version: 1, slot: 11, signature: "s-c", slotSignatures: ["s-c"] }));
    const first = await resumeCursor(store);
    const second = await resumeCursor(store);
    assert.deepEqual(first, second);
    assert.deepEqual(first, { kind: "after", checkpoint: { version: 1, slot: 11, signature: "s-c", slotSignatures: ["s-c"] } });
    assert.deepEqual(writes, []);
  });

  test("only transactions after the checkpoint are pending, in input order", () => {
    const cursor = { kind: "after", checkpoint: { version: 1, slot: 12, signature: "s-d", slotSignatures: ["s-d"] } } as const;
    const pending = pendingAfter(cursor, [...history].reverse());
    assert.deepEqual(pending.map((t) => t.signature), ["s-f", "s-e"]);
  });

  test("same-slot transactions with unknown positions resume by signature set", () => {
    // A processed signature above the cursor (s-z) must not repeat, and an unprocessed one below it
    // (s-a) must not be dropped, so a plain signature comparison against the cursor fails here.
    const slot = [tx("s-z", 20, 9), tx("s-q", 20), tx("s-a", 20)];
    const cursor = { kind: "after", checkpoint: { version: 1, slot: 20, signature: "s-q", slotSignatures: ["s-q", "s-z"] } } as const;
    assert.deepEqual(pendingAfter(cursor, slot).map((t) => t.signature), ["s-a"]);
  });

  test("a transaction it cannot order is refused", () => {
    const bad = [{ ...tx("s-a", 1), slot: -1 }, { ...tx("s-a", 1), slot: 2 ** 53 }, { ...tx("s-a", 1), signature: "" }, null];
    for (const entry of bad) {
      assert.throws(() => pendingAfter({ kind: "start" }, [entry as unknown as RpcTransaction]), refusedWith("invalid-transaction"));
    }
  });
});

describe("advancing the checkpoint", () => {
  test("the checkpoint moves to the latest slot and records every signature in it", () => {
    const next = advanceCheckpoint(null, [tx("s-e", 12, 5), tx("s-a", 10, 0), tx("s-d", 12, 3)]);
    assert.deepEqual(next, { version: 1, slot: 12, signature: "s-e", slotSignatures: ["s-d", "s-e"] });
  });

  test("an unknown position sorts after known positions, then by signature", () => {
    assert.equal(advanceCheckpoint(null, [tx("s-z", 7, 9), tx("s-b", 7), tx("s-a", 7)])?.signature, "s-b");
    assert.equal(advanceCheckpoint(null, [tx("s-z", 7, 2), tx("s-y", 7, 9)])?.signature, "s-y");
  });

  test("a later batch in the same slot keeps the earlier signatures", () => {
    const previous: IndexerCheckpoint = { version: 1, slot: 12, signature: "s-d", slotSignatures: ["s-d"] };
    assert.deepEqual(advanceCheckpoint(previous, [tx("s-e", 12, 5)]), {
      version: 1, slot: 12, signature: "s-e", slotSignatures: ["s-d", "s-e"],
    });
  });

  test("an empty batch leaves the checkpoint as it was", () => {
    const previous: IndexerCheckpoint = { version: 1, slot: 3, signature: "s-a", slotSignatures: ["s-a"] };
    assert.equal(advanceCheckpoint(previous, []), previous);
    assert.equal(advanceCheckpoint(null, []), null);
  });

  test("a transaction already covered by the checkpoint is refused", () => {
    const previous: IndexerCheckpoint = { version: 1, slot: 12, signature: "s-d", slotSignatures: ["s-d"] };
    assert.throws(() => advanceCheckpoint(previous, [tx("s-c", 11, 0)]), refusedWith("not-after-checkpoint"));
    assert.throws(() => advanceCheckpoint(previous, [tx("s-d", 12, 3)]), refusedWith("not-after-checkpoint"));
  });

  test("one signature at two slots in a batch is refused", () => {
    assert.throws(() => advanceCheckpoint(null, [tx("s-a", 4), tx("s-a", 5)]), refusedWith("invalid-transaction"));
  });
});

describe("checkpointed batches", () => {
  test("a crash mid-batch leaves the checkpoint and the retry indexes the whole batch once", async () => {
    const { store, writes } = memoryStore();
    const first = history.slice(0, 3);
    await runCheckpointedBatch(store, first, (pending) => indexTransactions(pending, { source: "pumpfun", decode }));
    assert.equal(writes.length, 1);
    const committed = writes[0];

    const second = history.slice(2);
    await assert.rejects(runCheckpointedBatch(store, second, (pending) => {
      indexTransactions(pending.slice(0, 1), { source: "pumpfun", decode });
      throw new Error("process killed mid-batch");
    }), /killed mid-batch/u);
    assert.equal(writes.length, 1, "no checkpoint is written for an unfinished batch");

    const retry = await runCheckpointedBatch(store, second, (pending) => indexTransactions(pending, { source: "pumpfun", decode }));
    assert.equal(retry.cursor.kind, "after");
    assert.equal(retry.skipped, 1);
    assert.deepEqual(retry.pending.map((t) => t.signature), ["s-d", "s-e", "s-f"]);
    assert.equal(retry.result.stats.indexed, 3);
    assert.equal(retry.written, true);
    assert.deepEqual(decodeCheckpoint(writes[1]), { version: 1, slot: 13, signature: "s-f", slotSignatures: ["s-f"] });
    assert.notEqual(writes[1], committed);
  });

  test("a failed checkpoint write offers the same batch again", async () => {
    let text: string | null = null;
    let failNext = true;
    const store: CheckpointStore = {
      read: () => text,
      write: (next) => {
        if (failNext) {
          failNext = false;
          throw new Error("disk full");
        }
        text = next;
      },
    };
    const seen: string[][] = [];
    await assert.rejects(runCheckpointedBatch(store, history, (p) => { seen.push(p.map((t) => t.signature)); }), /disk full/u);
    assert.equal(text, null);
    await runCheckpointedBatch(store, history, (p) => { seen.push(p.map((t) => t.signature)); });
    assert.deepEqual(seen[0], seen[1]);
    assert.equal(decodeCheckpoint(text).signature, "s-f");
  });

  test("re-running a committed batch hands over nothing and writes nothing", async () => {
    const { store, writes } = memoryStore();
    await runCheckpointedBatch(store, history, () => undefined);
    const again = await runCheckpointedBatch(store, history, (pending) => pending.length);
    assert.equal(again.result, 0);
    assert.equal(again.skipped, history.length);
    assert.equal(again.written, false);
    assert.equal(writes.length, 1);
  });

  test("consecutive batches cover the history with no gap and no duplicate", async () => {
    const { store } = memoryStore();
    const delivered: string[] = [];
    // Overlapping windows, as an RPC poll returns them after a restart.
    for (const window of [history.slice(0, 2), history.slice(0, 4), history.slice(1, 5), history]) {
      await runCheckpointedBatch(store, window, (pending) => { delivered.push(...pending.map((t) => t.signature)); });
    }
    assert.deepEqual(delivered, ["s-a", "s-b", "s-c", "s-d", "s-e", "s-f"]);
  });

  test("async store calls and an async callback finish before the write", async () => {
    const order: string[] = [];
    let text: string | null = null;
    const store: CheckpointStore = {
      read: async () => text,
      write: async (next) => {
        order.push("write");
        text = next;
      },
    };
    await runCheckpointedBatch(store, history.slice(0, 1), async () => {
      await Promise.resolve();
      order.push("batch done");
    });
    assert.deepEqual(order, ["batch done", "write"]);
  });

  test("an unorderable transaction is refused before the callback runs", async () => {
    const { store, writes } = memoryStore();
    let called = false;
    await assert.rejects(
      runCheckpointedBatch(store, [tx("s-a", 1), { ...tx("s-b", 2), slot: Number.NaN }], () => { called = true; }),
      refusedWith("invalid-transaction"),
    );
    assert.equal(called, false);
    assert.deepEqual(writes, []);
  });
});
