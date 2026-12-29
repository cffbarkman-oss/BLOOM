/**
 * Cross-function invariants of the indexer checkpoint. Synthetic labels only.
 * No chain data, network or environment is used.
 * File tests write only below a fresh folder in os.tmpdir().
 *
 * The replay test checks seeded batch sequences against a memory store.
 * Its expected values are computed here, not taken from src.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  CHECKPOINT_VERSION,
  CheckpointError,
  CheckpointLimitError,
  FileCheckpointStore,
  advanceCheckpoint,
  decodeCheckpoint,
  encodeCheckpoint,
  inspectCheckpointState,
  pendingAfter,
  resumeCursor,
  runBoundedCheckpointedBatch,
  runCheckpointedBatch,
  summarizeBatchOutcome,
  withoutRepeats,
  type BoundedCheckpointedBatch,
  type CheckpointErrorCode,
  type CheckpointStore,
  type CheckpointTransaction,
  type IndexerCheckpoint,
} from "../src/index.js";

function tx(signature: string, slot: number, transactionIndex?: number): CheckpointTransaction {
  return { signature, slot, ...(transactionIndex === undefined ? {} : { transactionIndex }) };
}

function sigs(transactions: readonly CheckpointTransaction[]): string[] {
  return transactions.map((entry) => entry.signature);
}

/** A checkpoint whose `until` signature sorts last by code unit. */
function mark(slot: number, ...signatures: string[]): IndexerCheckpoint {
  const sorted = [...signatures].sort();
  return { version: 1, slot, signature: sorted[sorted.length - 1]!, slotSignatures: sorted };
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

function refusedWith(code: CheckpointErrorCode, message?: RegExp) {
  return (error: unknown) => {
    assert.ok(error instanceof CheckpointError, "not a CheckpointError: " + String(error));
    assert.equal(error.code, code, error.message);
    if (message !== undefined) assert.match(error.message, message);
    return true;
  };
}

type Runner = typeof runCheckpointedBatch;

/** Both batch drivers must keep the same commit guarantees. */
const RUNNERS: readonly (readonly [string, Runner])[] = [
  ["base", runCheckpointedBatch],
  ["bounded", runBoundedCheckpointedBatch],
];

/** A linear congruential generator, so every failing seed replays exactly. */
function seeded(seed: number): (below: number) => number {
  let state = seed >>> 0;
  return (below) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return (state >>> 16) % below;
  };
}

/**
 * A synthetic history in chain order: several transactions per slot.
 * Signatures are random, so their sort order is not chain order.
 * About one position in three is unknown.
 */
function chainHistory(next: (below: number) => number): CheckpointTransaction[] {
  const history: CheckpointTransaction[] = [];
  for (let slot = 100; slot < 114; slot += 1) {
    const count = 1 + next(4);
    for (let i = 0; i < count; i += 1) {
      const signature = "s-" + String(next(1000)).padStart(3, "0") + "-" + slot + "-" + i;
      history.push(tx(signature, slot, next(3) === 0 ? undefined : i));
    }
  }
  return history;
}

function shuffled<T>(items: readonly T[], next: (below: number) => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = next(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** The documented `until` rule, restated: unknown positions sort after known ones. */
function expectedUntil(fresh: readonly CheckpointTransaction[]): string {
  const top = Math.max(...fresh.map((entry) => entry.slot));
  const inTop = fresh.filter((entry) => entry.slot === top);
  const unknown = inTop.filter((entry) => entry.transactionIndex === undefined);
  if (unknown.length > 0) return sigs(unknown).sort().at(-1)!;
  return inTop.reduce((a, b) => (b.transactionIndex! > a.transactionIndex! ? b : a)).signature;
}

test("seeded replays stay monotonic, exact and truthfully counted", async () => {
  const seen = {
    sameSlot: 0, deduplicated: 0, skipped: 0, idle: 0, atCapacity: 0, resumable: 0, sortsBelow: 0,
    callbackCrash: 0, writeCrash: 0,
  };
  const crash = () => {
    throw new Error("injected crash");
  };
  for (let seed = 1; seed <= 12; seed += 1) {
    const next = seeded(seed);
    const history = chainHistory(next);
    const bound = Math.max(...history.map((entry) => history.filter((other) => other.slot === entry.slot).length));
    const bounds = { maxSlotSignatures: bound };
    const memory = memoryStore();
    const delivered: string[] = [];
    let committed = 0;

    const empty = await runBoundedCheckpointedBatch(memory.store, [], () => undefined, bounds);
    const unused = summarizeBatchOutcome(empty, bounds).next;
    assert.deepEqual(
      [unused.status, unused.signatureCount, unused.headroom, unused.atCapacity],
      ["fresh", 0, bound, false],
    );

    for (let round = 0; committed < history.length; round += 1) {
      assert.ok(round < 500, "seed " + seed + " did not finish");
      // A window starts at or before the committed edge. No hole forms.
      const start = next(committed + 1);
      const end = Math.min(history.length, start + next(committed - start + 7));
      const window = history.slice(start, end);
      const copies = window.length === 0 ? [] : Array.from({ length: next(3) }, () => window[next(window.length)]!);
      const input = shuffled([...window, ...copies], next);
      const label = "seed " + seed + " round " + round;

      const before = memory.text() === null ? null : decodeCheckpoint(memory.text());
      const writesBefore = memory.writes();
      const reached = Math.max(committed, end);
      const newly = new Set(sigs(history.slice(committed, reached)));
      const distinct = new Set(sigs(input)).size;
      // Delivery keeps input order and hands over the first copy only.
      const fresh = input.filter((entry, i) => newly.has(entry.signature) && sigs(input).indexOf(entry.signature) === i);

      // Sometimes one attempt crashes first. The run below gets it all again.
      if (fresh.length > 0 && next(4) === 0) {
        const held = memory.text();
        const atWrite = next(2) === 0;
        const store = atWrite ? { read: memory.store.read, write: crash } : memory.store;
        const handle = atWrite ? () => undefined : crash;
        await assert.rejects(runBoundedCheckpointedBatch(store, input, handle, bounds), /injected crash/u, label);
        assert.equal(memory.text(), held, label);
        seen[atWrite ? "writeCrash" : "callbackCrash"] += 1;
      }

      const batch = await runBoundedCheckpointedBatch(memory.store, input, (pending) => sigs(pending), bounds);
      assert.deepEqual(batch.result, sigs(fresh), label);
      delivered.push(...batch.result);
      committed = reached;

      const summary = summarizeBatchOutcome(batch, bounds);
      const sameSlot = before === null ? 0 : fresh.filter((entry) => entry.slot === before.slot).length;
      const toSlot = committed === 0 ? null : history[committed - 1]!.slot;
      assert.deepEqual({ ...summary, next: undefined }, {
        received: input.length,
        processed: fresh.length,
        deduplicated: input.length - distinct,
        skipped: distinct - fresh.length,
        sameSlot,
        advancedSlot: fresh.length - sameSlot,
        fromSlot: before?.slot ?? null,
        toSlot,
        written: fresh.length > 0,
        next: undefined,
      }, label);
      assert.equal(memory.writes() - writesBefore, fresh.length > 0 ? 1 : 0, label);

      const listed = sigs(history.slice(0, committed).filter((entry) => entry.slot === toSlot)).sort();
      const after = memory.text() === null ? null : decodeCheckpoint(memory.text());
      assert.deepEqual(after?.slotSignatures ?? [], listed, label);
      if (after !== null) {
        assert.equal(after.signature, fresh.length > 0 ? expectedUntil(fresh) : before!.signature, label);
        if (after.signature !== listed.at(-1)) seen.sortsBelow += 1;
      }
      if (before !== null) {
        assert.ok(after !== null && after.slot >= before.slot, label + ": the slot went back");
        if (after.slot === before.slot) {
          for (const kept of before.slotSignatures) assert.ok(after.slotSignatures.includes(kept), label);
        }
      }

      const status = committed === 0 ? "fresh" : listed.length === bound ? "at-capacity" : "resumable";
      assert.deepEqual({ ...summary.next, detail: undefined }, {
        status,
        canResume: true,
        slot: toSlot,
        signature: after?.signature ?? null,
        signatureCount: listed.length,
        maxSlotSignatures: bound,
        headroom: bound - listed.length,
        atCapacity: listed.length === bound,
        refusal: null,
        detail: undefined,
      }, label);
      assert.deepEqual(inspectCheckpointState(after, bounds), summary.next, label);

      seen.sameSlot += sameSlot;
      seen.deduplicated += summary.deduplicated;
      seen.skipped += summary.skipped;
      seen.idle += fresh.length === 0 ? 1 : 0;
      seen.atCapacity += status === "at-capacity" ? 1 : 0;
      seen.resumable += status === "resumable" ? 1 : 0;
    }
    assert.deepEqual([...delivered].sort(), sigs(history).sort(), "seed " + seed + ": once each, none lost");
  }
  // Guards against a generator change that stops reaching a case.
  for (const [name, hits] of Object.entries(seen)) assert.ok(hits > 0, name + " was never exercised");
});

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((head, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [head, ...rest]));
}

test("the codec keeps its version and refuses altered records", () => {
  const checkpoint = advanceCheckpoint(null, [tx("s-a", 11), tx("s-b", 12), tx("s-c", 12)])!;
  const text = encodeCheckpoint(checkpoint);
  const decoded = decodeCheckpoint(text);
  assert.equal(CHECKPOINT_VERSION, 1);
  assert.equal(decoded.version, CHECKPOINT_VERSION);
  assert.deepEqual(decoded, checkpoint);
  assert.equal(encodeCheckpoint(decoded), text, "a second round trip changes nothing");

  const other = { ...checkpoint, version: CHECKPOINT_VERSION + 1 } as unknown as IndexerCheckpoint;
  assert.throws(() => encodeCheckpoint(other), refusedWith("unsupported-version"));
  const altered = (from: string, to: string) => {
    assert.ok(text.includes(from), from);
    return text.replace(from, to);
  };
  assert.throws(() => decodeCheckpoint(altered("\"version\":1", "\"version\":2")), refusedWith("unsupported-version"));
  // A slot edited downwards fails the checksum, so nothing rewinds.
  assert.throws(
    () => decodeCheckpoint(altered("\"slot\":12", "\"slot\":11")),
    refusedWith("corrupt", /checksum mismatch/u),
  );
  assert.throws(() => decodeCheckpoint(text.slice(0, -1)), refusedWith("corrupt", /not valid JSON/u));
  // Same fields and checksum, but not the exact stored text.
  assert.throws(() => decodeCheckpoint(text + " "), refusedWith("corrupt", /not in canonical form/u));
});

test("batch order never changes the advanced checkpoint", () => {
  const batch = [tx("s-e", 12, 5), tx("s-a", 12), tx("s-d", 12, 3), tx("s-z", 11, 9), tx("s-b", 12)];
  const previous = mark(12, "s-c");
  const orders = permutations(batch);
  assert.equal(orders.length, 120);
  for (const order of orders) {
    assert.deepEqual(advanceCheckpoint(null, order), {
      version: 1, slot: 12, signature: "s-b", slotSignatures: ["s-a", "s-b", "s-d", "s-e"],
    }, sigs(order).join(","));
    // The slot-11 entry is behind this checkpoint, so it stays out.
    assert.deepEqual(advanceCheckpoint(previous, order.filter((entry) => entry.slot === 12)), {
      version: 1, slot: 12, signature: "s-b", slotSignatures: ["s-a", "s-b", "s-c", "s-d", "s-e"],
    }, sigs(order).join(","));
    assert.throws(() => advanceCheckpoint(previous, order), refusedWith("not-after-checkpoint"));
  }
  assert.deepEqual(previous, mark(12, "s-c"), "the previous checkpoint is not mutated");
});

test("the newest batch names the cursor, even when it sorts lower", () => {
  // The host's batch order carries chain order. Signature text does not.
  const previous = mark(8, "s-z");
  const next = advanceCheckpoint(previous, [tx("s-a", 8)]);
  assert.deepEqual(next, { version: 1, slot: 8, signature: "s-a", slotSignatures: ["s-a", "s-z"] });
  assert.ok(Object.isFrozen(next?.slotSignatures));
  const cursor = { kind: "after", checkpoint: next! } as const;
  assert.deepEqual(sigs(pendingAfter(cursor, [tx("s-z", 8), tx("s-m", 8), tx("s-a", 8)])), ["s-m"]);
});

test("slot signatures are ordered by code unit, not locale", () => {
  const next = advanceCheckpoint(null, ["a", "_", "Z", "0", "B"].map((signature) => tx(signature, 3)));
  assert.deepEqual(next?.slotSignatures, ["0", "B", "Z", "_", "a"]);
  assert.equal(next?.signature, "a");
  assert.deepEqual(decodeCheckpoint(encodeCheckpoint(next!)), next);
  const dictionaryOrder = ["_", "0", "a", "B", "Z"];
  assert.throws(
    () => encodeCheckpoint({ ...next!, slotSignatures: dictionaryOrder }),
    refusedWith("corrupt", /not sorted and unique/u),
  );
});

test("a position that is no ordinal counts as unknown", () => {
  for (const bad of [-1, 1.5, Number.NaN, 2 ** 53, "3" as unknown as number]) {
    const later = advanceCheckpoint(null, [tx("s-b", 4, 100), tx("s-a", 4, bad)]);
    assert.equal(later?.signature, "s-a", "unknown sorts after known: " + String(bad));
    assert.deepEqual(sigs(withoutRepeats([tx("s-a", 4), tx("s-a", 4, bad)])), ["s-a"], String(bad));
    assert.throws(() => withoutRepeats([tx("s-a", 4, 0), tx("s-a", 4, bad)]), refusedWith("invalid-transaction"));
  }
  // Equal known positions fall back to the signature in both orders.
  for (const order of permutations([tx("s-a", 4, 3), tx("s-b", 4, 3)])) {
    assert.equal(advanceCheckpoint(null, order)?.signature, "s-b");
  }
});

test("repeat removal keeps first copies in first-seen order", () => {
  const c = tx("s-c", 9);
  const a = tx("s-a", 7, 0);
  const b = tx("s-b", 8, 1);
  const input = [c, a, b, { ...a }, { ...c }, b];
  const kept = withoutRepeats(input);
  assert.deepEqual(sigs(kept), ["s-c", "s-a", "s-b"]);
  assert.equal(kept[0], c);
  assert.equal(kept[1], a);
  assert.equal(kept[2], b);
  assert.equal(input.length, 6, "the input is not mutated");
  assert.deepEqual(withoutRepeats(kept), kept);
  // Validation of every entry comes before any repeat is judged.
  assert.throws(
    () => withoutRepeats([tx("s-a", 1), tx("s-a", 2), tx("", 3)]),
    refusedWith("invalid-transaction", /needs a nonnegative safe-integer slot/u),
  );
});

test("the cursor filter returns a fresh, idempotent list", () => {
  const input = [tx("s-a", 10), tx("s-b", 11), tx("s-b", 11)];
  const all = pendingAfter({ kind: "start" }, input);
  assert.notEqual(all, input);
  all.length = 0;
  assert.equal(input.length, 3);
  const checkpoint = mark(10, "s-a");
  const once = pendingAfter({ kind: "after", checkpoint }, input);
  // Repeats pass the plain filter. Only the bounded batch removes them.
  assert.deepEqual(sigs(once), ["s-b", "s-b"]);
  assert.deepEqual(pendingAfter({ kind: "after", checkpoint }, once), once);
  const next = advanceCheckpoint(checkpoint, once)!;
  assert.deepEqual(next.slotSignatures, ["s-b"]);
  assert.deepEqual(pendingAfter({ kind: "after", checkpoint: next }, input), []);
});

test("advancing trusts its input across slots and positions", () => {
  // Only the newest slot keeps a list of signatures. Later reuse passes.
  assert.deepEqual(advanceCheckpoint(mark(12, "s-d"), [tx("s-d", 13)]), mark(13, "s-d"));
  // Inside one batch the same reuse is refused.
  assert.throws(
    () => advanceCheckpoint(null, [tx("s-d", 12), tx("s-d", 13)]),
    refusedWith("invalid-transaction", /two slots/u),
  );
  // Conflicting positions pass here. The bounded path refuses them.
  const conflicting = [tx("s-a", 5, 0), tx("s-a", 5, 2), tx("s-b", 5, 1)];
  assert.deepEqual(advanceCheckpoint(null, conflicting), {
    version: 1, slot: 5, signature: "s-a", slotSignatures: ["s-a", "s-b"],
  });
  assert.throws(() => withoutRepeats(conflicting), refusedWith("invalid-transaction", /twice in the batch/u));
});

test("an older slot is never delivered and never rewinds", async () => {
  const held = mark(20, "s-m");
  const memory = memoryStore(held);
  const start = memory.text();
  const late = [tx("s-old", 19, 0), tx("s-older", 3), tx("s-m", 20)];
  const idle = await runCheckpointedBatch(memory.store, late, (pending) => pending.length);
  assert.deepEqual([idle.result, idle.skipped, idle.written], [0, 3, false]);
  assert.equal(memory.text(), start);
  assert.equal(memory.writes(), 0);
  // Advancing does not filter: any covered entry refuses the whole call.
  assert.throws(() => advanceCheckpoint(held, [tx("s-old", 19)]), refusedWith("not-after-checkpoint"));
  assert.throws(() => advanceCheckpoint(held, [tx("s-n", 21), tx("s-old", 19)]), refusedWith("not-after-checkpoint"));

  const mixed = await runCheckpointedBatch(memory.store, [tx("s-old", 19), tx("s-n", 21)], (pending) => sigs(pending));
  assert.deepEqual(mixed.result, ["s-n"]);
  assert.deepEqual(decodeCheckpoint(memory.text()), mark(21, "s-n"));
});

test("an older stored text resumes and redelivers", async () => {
  // The codec keeps no history. It cannot see a rewound store.
  // Delivery is at least once, so the sink must deduplicate.
  const history = [tx("s-a", 10), tx("s-b", 11), tx("s-c", 12)];
  const memory = memoryStore();
  await runBoundedCheckpointedBatch(memory.store, history.slice(0, 1), () => undefined);
  const backup = memory.text()!;
  await runBoundedCheckpointedBatch(memory.store, history, () => undefined);
  memory.store.write(backup);
  assert.deepEqual(await resumeCursor(memory.store), { kind: "after", checkpoint: mark(10, "s-a") });
  const again = await runBoundedCheckpointedBatch(memory.store, history, (pending) => sigs(pending));
  assert.deepEqual(again.result, ["s-b", "s-c"]);
});

test("a same-slot hole is recovered, an older hole is not", async () => {
  const memory = memoryStore();
  // The host wrongly drops a transaction from slots 11 and 12.
  await runBoundedCheckpointedBatch(memory.store, [tx("s-a", 10), tx("s-c", 12)], () => undefined);
  const late = [tx("s-a", 10), tx("s-b", 11), tx("s-c", 12), tx("s-d", 12)];
  const batch = await runBoundedCheckpointedBatch(memory.store, late, (pending) => sigs(pending));
  assert.deepEqual(batch.result, ["s-d"], "the slot list finds the missed same-slot entry");
  // s-a was processed and s-b was lost. The checkpoint cannot tell them apart, so both are reported.
  const summary = summarizeBatchOutcome(batch, {}, late);
  assert.equal(summary.skipped, 3);
  assert.deepEqual(summary.reconcile, { reason: "skipped-below-cursor", count: 2, lowestSlot: 10, highestSlot: 11 });
  assert.equal(summary.next.status, "reconcile");
  // The mark changes no commit. The checkpoint advanced as before, and the next batch runs.
  assert.deepEqual(decodeCheckpoint(memory.text()), { version: 1, slot: 12, signature: "s-d", slotSignatures: ["s-c", "s-d"] });
  assert.deepEqual([summary.next.canResume, summary.next.refusal], [true, null]);
});

test("a callback that rewrites its input cannot change the commit", async () => {
  for (const [name, run] of RUNNERS) {
    const memory = memoryStore();
    const input = [tx("s-a", 10, 0), tx("s-b", 10, 1), tx("s-c", 11)];
    const batch = await run(memory.store, input, (pending) => {
      (pending[2] as { slot: number }).slot = 999;
      pending.splice(0);
    });
    assert.equal(batch.pending.length, 3, name);
    assert.deepEqual(decodeCheckpoint(memory.text()), mark(11, "s-c"), name);
  }
});

test("an async failure commits nothing and redelivers the batch", async () => {
  for (const [name, run] of RUNNERS) {
    const memory = memoryStore(mark(9, "s-z"));
    const start = memory.text();
    const sink = new Set<string>();
    const input = [tx("s-a", 10, 0), tx("s-b", 10, 1), tx("s-c", 11)];
    await assert.rejects(run(memory.store, input, async (pending) => {
      sink.add(pending[0]!.signature);
      await Promise.resolve();
      throw new Error("sink failed halfway");
    }), /sink failed halfway/u, name);
    assert.equal(memory.writes(), 0, name);

    const failingWrite: CheckpointStore = {
      read: async () => memory.text(),
      write: async () => {
        await Promise.resolve();
        throw new Error("disk full");
      },
    };
    await assert.rejects(run(failingWrite, input, (pending) => {
      for (const entry of pending) sink.add(entry.signature);
    }), /disk full/u, name);
    assert.equal(memory.text(), start, name);

    const retry = await run(memory.store, input, (pending) => sigs(pending));
    assert.deepEqual(retry.result, ["s-a", "s-b", "s-c"], name);
    assert.deepEqual([...sink].sort(), ["s-a", "s-b", "s-c"], name);
    assert.deepEqual(decodeCheckpoint(memory.text()), mark(11, "s-c"), name);
  }
});

test("unreadable or foreign state never starts a fresh run", async () => {
  const eio = Object.assign(new Error("EIO: read failed"), { code: "EIO" });
  const cases: readonly (readonly [string, CheckpointStore["read"], (error: unknown) => boolean])[] = [
    ["undefined", () => undefined as unknown as string, refusedWith("corrupt", /not text/u)],
    ["empty text", () => "", refusedWith("corrupt", /not valid JSON/u)],
    ["newer version", () => "{\"version\":2,\"slot\":5}", refusedWith("unsupported-version")],
    ["rejected read", async () => { throw eio; }, (error) => error === eio],
  ];
  for (const [label, read, matches] of cases) {
    for (const [name, run] of RUNNERS) {
      let calls = 0;
      let writes = 0;
      const store: CheckpointStore = { read, write: () => { writes += 1; } };
      await assert.rejects(run(store, [tx("s-a", 1)], () => { calls += 1; }), matches, label + " " + name);
      assert.deepEqual([calls, writes], [0, 0], label + " " + name);
    }
    const error = await resumeCursor({ read, write: () => undefined }).then(
      () => assert.fail(label + " resumed"),
      (caught: Error) => caught,
    );
    const report = inspectCheckpointState(error);
    assert.equal(report.status, label === "rejected read" ? "unavailable" : "refused", label);
    assert.deepEqual([report.canResume, report.slot, report.signatureCount], [false, null, null], label);
  }
});

test("a stalled slot stays stalled until the bound rises", async () => {
  const full = mark(30, "s-a", "s-b", "s-c");
  const memory = memoryStore(full);
  const stuck = [tx("s-d", 30)];
  const at = (maxSlotSignatures: number) => inspectCheckpointState(decodeCheckpoint(memory.text()), { maxSlotSignatures });
  for (const attempt of [1, 2]) {
    await assert.rejects(
      runBoundedCheckpointedBatch(memory.store, stuck, () => assert.fail("no callback"), { maxSlotSignatures: 3 }),
      (error: unknown) => error instanceof CheckpointLimitError && error.limit === 3 && error.actual === 4,
      "attempt " + attempt,
    );
    assert.equal(at(3).status, "at-capacity");
  }
  assert.equal(memory.writes(), 0);

  const raised = await runBoundedCheckpointedBatch(memory.store, stuck, (pending) => sigs(pending), { maxSlotSignatures: 4 });
  assert.deepEqual(raised.result, ["s-d"]);
  assert.deepEqual([at(4).status, at(4).headroom], ["at-capacity", 0]);
  assert.deepEqual([at(5).status, at(5).headroom], ["resumable", 1]);
  // Lowering the bound again refuses the stored list.
  const over = at(3);
  assert.deepEqual(
    [over.status, over.refusal?.code, over.canResume, over.headroom, over.atCapacity],
    ["refused", "slot-signatures-over-limit", false, 0, true],
  );
  // A full list lets a later slot pass. A list over the bound does not.
  await assert.rejects(
    runBoundedCheckpointedBatch(memory.store, [tx("s-e", 31)], () => assert.fail("no callback"), { maxSlotSignatures: 3 }),
    (error: unknown) => error instanceof CheckpointLimitError && error.actual === 4,
  );
  const later = await runBoundedCheckpointedBatch(memory.store, [tx("s-e", 31)], (pending) => sigs(pending), { maxSlotSignatures: 4 });
  assert.deepEqual(later.result, ["s-e"]);
  assert.deepEqual([at(3).status, at(3).headroom], ["resumable", 2]);
});

test("a base batch result lacks the repeat count summaries need", async () => {
  const base = await runCheckpointedBatch(memoryStore().store, [tx("s-a", 1), tx("s-a", 1)], () => 0);
  type Bounded = BoundedCheckpointedBatch<CheckpointTransaction, number>;
  assert.throws(
    () => summarizeBatchOutcome(base as unknown as Bounded),
    (error: unknown) => error instanceof RangeError && /skipped and repeated must be/u.test(error.message),
  );
  // Adding the count does not hide the double delivery.
  assert.throws(() => summarizeBatchOutcome({ ...base, repeated: 0 }), /s-a was processed twice/u);
});

/** Runs `body` with a checkpoint path in a fresh folder, then removes the folder. */
async function inFolder(body: (file: string, folder: string, root: string) => void | Promise<void>): Promise<void> {
  const root = fs.mkdtempSync(join(tmpdir(), "bark-indexer-invariants-"));
  const folder = join(root, "state");
  fs.mkdirSync(folder);
  try {
    await body(join(folder, "checkpoint"), folder, root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

/** What a restarted host loads: the checkpoint, null, or the error the load threw. */
async function load(store: CheckpointStore): Promise<IndexerCheckpoint | null | Error> {
  try {
    const cursor = await resumeCursor(store);
    return cursor.kind === "after" ? cursor.checkpoint : null;
  } catch (error) {
    assert.ok(error instanceof Error, String(error));
    return error;
  }
}

/** Replaces fs.openSync until `body` returns. The mock may call the real function it is given. */
function withOpen(t: TestContext, open: (real: typeof fs.openSync, ...args: Parameters<typeof fs.openSync>) => number, body: () => void): void {
  const real = fs.openSync;
  const mock = t.mock.method(fs, "openSync", (...args: Parameters<typeof fs.openSync>) => open(real, ...args));
  syncBuiltinESMExports();
  try {
    body();
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
}

test("no damage to the file or its folder reads as a fresh start", async () => {
  const committed = mark(12, "s-c", "s-d");
  const history = [tx("s-a", 11), tx("s-c", 12), tx("s-d", 12), tx("s-e", 12), tx("s-f", 13)];
  const good = encodeCheckpoint(committed);
  const rewrite = (content: string | Uint8Array) => (file: string) => fs.writeFileSync(file, content);
  type Damage = (file: string, folder: string, root: string) => void;
  const faults: readonly (readonly [string, Damage, "refused" | "unavailable", string | null])[] = [
    ["empty file", rewrite(""), "refused", "corrupt"],
    ["torn file", rewrite(good.slice(0, 60)), "refused", "corrupt"],
    ["zeroed tail", rewrite(good.slice(0, 60) + "\0".repeat(good.length - 60)), "refused", "corrupt"],
    ["byte order mark", rewrite("\ufeff" + good), "refused", "corrupt"],
    ["two records", rewrite(good + good), "refused", "corrupt"],
    ["other version", rewrite(good.replace("\"version\":1", "\"version\":2")), "refused", "unsupported-version"],
    ["oversize file", rewrite(" ".repeat(1200)), "refused", "file-over-limit"],
    ["folder at the path", (file) => { fs.rmSync(file); fs.mkdirSync(file); }, "refused", "corrupt"],
    ["link to the file", (file, _folder, root) => {
      fs.renameSync(file, join(root, "moved"));
      fs.symlinkSync(join(root, "moved"), file);
    }, "refused", "corrupt"],
    ["link to nothing", (file, _folder, root) => { fs.rmSync(file); fs.symlinkSync(join(root, "gone"), file); }, "refused", "corrupt"],
    ["missing folder", (_file, folder) => fs.rmSync(folder, { recursive: true }), "unavailable", "ENOENT"],
    ["file in place of the folder", (_file, folder) => {
      fs.rmSync(folder, { recursive: true });
      fs.writeFileSync(folder, "");
    }, "unavailable", "ENOTDIR"],
  ];
  for (const [name, damage, status, code] of faults) {
    await inFolder(async (file, folder, root) => {
      const store = new FileCheckpointStore(file, { maxSlotSignatures: 4 });
      store.write(good);
      damage(file, folder, root);
      const listing = () => fs.readdirSync(root, { recursive: true }).map((entry) => {
        const info = fs.lstatSync(join(root, String(entry)));
        return [entry, info.ino, info.size, info.mode, info.mtimeMs];
      });
      const before = listing();

      const report = inspectCheckpointState(await load(store), { maxSlotSignatures: 4 });
      assert.deepEqual({ ...report, detail: undefined, refusal: report.refusal?.code }, {
        status,
        canResume: false,
        slot: null,
        signature: null,
        signatureCount: null,
        maxSlotSignatures: 4,
        headroom: null,
        atCapacity: null,
        refusal: code,
        detail: undefined,
      }, name);
      if (status === "refused" && code !== "file-over-limit") {
        assert.throws(() => store.read(), refusedWith(code as CheckpointErrorCode), name);
      }
      await assert.rejects(
        runBoundedCheckpointedBatch(store, history, () => assert.fail("no callback")),
        (error: NodeJS.ErrnoException) => error.code === code,
        name,
      );
      assert.deepEqual(listing(), before, name + ": a refused load changes nothing on disk");

      // Restoring the record resumes at the exact place. Nothing was lost meanwhile.
      fs.rmSync(folder, { recursive: true, force: true });
      fs.mkdirSync(folder);
      fs.writeFileSync(file, good);
      const resumed = await runBoundedCheckpointedBatch(store, history, (pending) => sigs(pending));
      assert.deepEqual(resumed.result, ["s-e", "s-f"], name);
      assert.equal(summarizeBatchOutcome(resumed).fromSlot, 12, name);
    });
  }
  // The one state that is fresh: the folder exists and holds no such file.
  await inFolder(async (file) => {
    const report = inspectCheckpointState(await load(new FileCheckpointStore(file)));
    assert.deepEqual([report.status, report.signatureCount], ["fresh", 0]);
  });
});

test("every single flipped bit in the file is refused", async () => {
  await inFolder((file) => {
    const store = new FileCheckpointStore(file);
    const good = Buffer.from(encodeCheckpoint(mark(12, "s-c")), "ascii");
    let refused = 0;
    for (let at = 0; at < good.length; at += 1) {
      for (let bit = 0; bit < 8; bit += 1) {
        const flipped = Buffer.from(good);
        flipped[at]! ^= 1 << bit;
        fs.writeFileSync(file, flipped);
        assert.throws(() => store.read(), (error: unknown) => {
          assert.ok(error instanceof CheckpointError, at + "/" + bit + ": " + String(error));
          const report = inspectCheckpointState(error);
          assert.deepEqual([report.status, report.signatureCount, report.headroom], ["refused", null, null]);
          return true;
        });
        refused += 1;
      }
    }
    assert.equal(refused, good.length * 8);
  });
});

test("a write never replaces or follows a link or a folder", async () => {
  const old = encodeCheckpoint(mark(10, "s-a"));
  const next = encodeCheckpoint(mark(11, "s-b"));
  await inFolder((file, folder, root) => {
    const target = join(root, "target");
    fs.writeFileSync(target, old);
    fs.symlinkSync(target, file);
    const store = new FileCheckpointStore(file);
    assert.throws(() => store.write(next), refusedWith("corrupt", /symbolic link/u));
    assert.equal(fs.readlinkSync(file), target, "the link is still there");
    assert.equal(fs.readFileSync(target, "utf8"), old, "its target is untouched");
    assert.deepEqual(fs.readdirSync(folder), ["checkpoint"], "no temp file was created");

    fs.rmSync(target);
    assert.throws(() => store.write(next), refusedWith("corrupt", /symbolic link/u));
    assert.equal(fs.existsSync(target), false, "a link to nothing creates nothing");

    fs.rmSync(file);
    fs.mkdirSync(file);
    assert.throws(() => store.write(next), refusedWith("corrupt", /not a regular file/u));
    assert.deepEqual(fs.readdirSync(folder), ["checkpoint"]);

    // A linked folder is fine. Only the checkpoint itself must be a plain file.
    fs.rmdirSync(file);
    fs.symlinkSync(folder, join(root, "linked"));
    new FileCheckpointStore(join(root, "linked", "checkpoint")).write(next);
    assert.equal(store.read(), next);
  });
});

test("a special file is refused before anything opens it", async (t) => {
  // Opening a pipe would block until some other process writes to it.
  await inFolder((file) => {
    fs.mkdirSync(file);
    const store = new FileCheckpointStore(file);
    withOpen(t, () => assert.fail("the path was opened"), () => {
      assert.throws(() => store.read(), refusedWith("corrupt", /not a regular file/u));
      assert.throws(() => store.write(encodeCheckpoint(mark(1, "s-a"))), refusedWith("corrupt", /not a regular file/u));
    });
  });
});

test("a file swapped while it is opened is unavailable, not fresh", async (t) => {
  const swaps: readonly (readonly [string, (file: string, other: string) => void])[] = [
    ["removed", (file) => fs.rmSync(file)],
    ["renamed over", (file, other) => fs.renameSync(other, file)],
    ["linked", (file, other) => { fs.rmSync(file); fs.symlinkSync(other, file); }],
  ];
  for (const [name, swap] of swaps) {
    await inFolder((file, _folder, root) => {
      const store = new FileCheckpointStore(file);
      store.write(encodeCheckpoint(mark(12, "s-d")));
      const other = join(root, "other");
      fs.writeFileSync(other, encodeCheckpoint(mark(3, "s-a")));
      const opened: number[] = [];
      let caught: unknown;
      withOpen(t, (real, ...args) => {
        swap(file, other);
        const fd = real(...args);
        opened.push(fd);
        return fd;
      }, () => {
        assert.throws(() => store.read(), (error: unknown) => {
          caught = error;
          return true;
        }, name);
      });
      assert.ok(caught instanceof Error);
      assert.match(caught.message, /replaced or removed while it was being opened/u, name);
      const report = inspectCheckpointState(caught);
      assert.deepEqual([report.status, report.refusal?.source, report.signatureCount], ["unavailable", "load", null], name);
      assert.equal(opened.length, name === "removed" ? 0 : 1, name);
      for (const fd of opened) assert.throws(() => fs.fstatSync(fd), { code: "EBADF" }, name + ": the descriptor is closed");
    });
  }
});

test("the lower of the two bounds refuses before the callback", async () => {
  const batch = [tx("s-a", 7), tx("s-b", 7), tx("s-c", 7)];
  const cases: readonly (readonly [number, number | undefined, number])[] = [[2, undefined, 2], [2, 9, 2], [9, 2, 2], [2, 2, 2]];
  for (const [ofStore, ofRun, limit] of cases) {
    await inFolder(async (file, folder) => {
      const store = new FileCheckpointStore(file, { maxSlotSignatures: ofStore });
      const options = ofRun === undefined ? {} : { maxSlotSignatures: ofRun };
      const label = ofStore + " and " + ofRun;
      await assert.rejects(
        runBoundedCheckpointedBatch(store, batch, () => assert.fail("no callback"), options),
        (error: unknown) => error instanceof CheckpointLimitError && error.code === "slot-signatures-over-limit"
          && error.limit === limit && error.actual === 3,
        label,
      );
      assert.deepEqual(fs.readdirSync(folder), [], label);
      const fits = await runBoundedCheckpointedBatch(store, batch.slice(0, limit), (pending) => pending.length, options);
      assert.equal(fits.result, limit, label);
      assert.equal(inspectCheckpointState(decodeCheckpoint(store.read()), { maxSlotSignatures: limit }).status, "at-capacity", label);
    });
  }
});

test("a store never writes text that it would refuse to read", async () => {
  // JSON writes a backslash as two characters, so a short list can be a long text.
  // One listed signature allows 512 + 131 characters.
  const most = 643;
  const textOf = (slot: number, slashes: number) => encodeCheckpoint(mark(slot, "\\".repeat(slashes) + "s"));
  // Every backslash adds four characters and every slot digit adds one.
  const base = textOf(1, 0).length;
  const slashes = Math.floor((most - base) / 4);
  const digits = most - base - 4 * slashes;
  assert.ok(slashes < 128, "the signature stays within its own limit");
  const exact = tx("\\".repeat(slashes) + "s", 10 ** digits);
  const over = { ...exact, slot: 10 ** (digits + 1) };
  assert.equal(encodeCheckpoint(mark(exact.slot, exact.signature)).length, most);

  await inFolder(async (file, folder) => {
    const store = new FileCheckpointStore(file, { maxSlotSignatures: 1 });
    const tooLong = (error: unknown) => error instanceof CheckpointLimitError && error.code === "file-over-limit"
      && error.limit === most && error.actual === most + 1;
    assert.throws(() => store.write(encodeCheckpoint(mark(over.slot, over.signature))), tooLong);
    await assert.rejects(runBoundedCheckpointedBatch(store, [over], () => assert.fail("no callback")), tooLong);
    assert.deepEqual(fs.readdirSync(folder), []);

    const batch = await runBoundedCheckpointedBatch(store, [exact], (pending) => pending.length);
    assert.equal(batch.result, 1);
    assert.equal(store.read()?.length, most, "the longest allowed text reads back");
    // Raising the bound lets the refused batch through.
    const wider = new FileCheckpointStore(file, { maxSlotSignatures: 2 });
    assert.equal((await runBoundedCheckpointedBatch(wider, [{ ...over, signature: over.signature + "t" }], () => 1)).written, true);
  });
});

test("a signature the checkpoint lists cannot return at another slot", async () => {
  for (let size = 1; size <= 9; size += 1) {
    const listed = Array.from({ length: size }, (_, i) => "s-" + (2 * i + 1) + "x");
    const held = mark(12, ...listed);
    // Unlisted neighbours below, between and above every listed signature.
    const unlisted = Array.from({ length: size + 1 }, (_, i) => "s-" + 2 * i + "x");
    for (const slot of [11, 13]) {
      for (const signature of listed) {
        const memory = memoryStore(held);
        const before = memory.text();
        await assert.rejects(
          runBoundedCheckpointedBatch(memory.store, [tx("s-new", 14), tx(signature, slot)], () => assert.fail("no callback")),
          refusedWith("invalid-transaction", new RegExp("^signature " + signature + " is processed at slot 12 .* at slot " + slot, "u")),
        );
        assert.deepEqual([memory.writes(), memory.text()], [0, before]);
      }
      const passed = await runBoundedCheckpointedBatch(memoryStore(held).store, unlisted.map((entry) => tx(entry, slot)), sigs);
      assert.deepEqual(passed.result, slot === 13 ? unlisted : [], size + " listed, slot " + slot);
    }
    // At its own slot a listed signature is an ordinary overlap.
    const overlap = await runBoundedCheckpointedBatch(memoryStore(held).store, listed.map((entry) => tx(entry, 12)), sigs);
    assert.deepEqual([overlap.result, overlap.skipped], [[], size]);
  }
});

test("counts describe the batch as handed in, not a live buffer", async () => {
  const changes: readonly (readonly [string, (live: CheckpointTransaction[]) => void])[] = [
    ["filled", (live) => { live.push(tx("s-x", 20), tx("s-y", 21)); }],
    ["drained", (live) => { live.length = 0; }],
  ];
  for (const [name, change] of changes) {
    const live = [tx("s-a", 10), tx("s-b", 11), tx("s-b", 11), tx("s-c", 12)];
    const batch = await runBoundedCheckpointedBatch(memoryStore(mark(10, "s-a")).store, live, async (pending) => {
      await Promise.resolve();
      change(live);
      return sigs(pending);
    });
    assert.deepEqual(batch.result, ["s-b", "s-c"], name);
    const { received, processed, deduplicated, skipped } = summarizeBatchOutcome(batch);
    assert.deepEqual([received, processed, deduplicated, skipped], [4, 2, 1, 1], name);
  }
});

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

test("each broken delivery is a named violation and mutates nothing", async () => {
  const input = [tx("s-e", 13, 4), tx("s-g", 13), tx("s-f", 13), tx("s-d", 13, 9), tx("s-c", 12), tx("s-b", 12)];
  const batch = await runBoundedCheckpointedBatch(memoryStore(mark(12, "s-a", "s-b")).store, input, () => 0);
  type Batch = typeof batch;
  const resumedAfter = (signature: string) => ({ checkpoint: { ...batch.checkpoint!, signature } });
  const violations: readonly (readonly [string, Partial<Batch>, string])[] = [
    ["duplicate", { pending: [...batch.pending, tx("s-c", 14)] }, "signature s-c was processed twice"],
    ["duplicate of the cursor, same slot", { pending: [...batch.pending, tx("s-a", 12)] }, "signature s-a at slot 12 was already covered by the cursor"],
    ["duplicate of the cursor, later slot", { pending: [...batch.pending, tx("s-a", 13)] }, "signature s-a at slot 13 was already covered by the cursor"],
    ["before the cursor", { pending: [...batch.pending, tx("s-z", 11)] }, "signature s-z at slot 11 was already covered by the cursor"],
    ["until is an earlier position", resumedAfter("s-e"), "the checkpoint resumes after s-e, not after the latest processed signature s-g"],
    ["until is the last known position", resumedAfter("s-d"), "the checkpoint resumes after s-d, not after the latest processed signature s-g"],
    ["until is an earlier unknown position", resumedAfter("s-f"), "the checkpoint resumes after s-f, not after the latest processed signature s-g"],
    ["skips after a fresh start", { cursor: { kind: "start" } }, "a fresh start skipped 1 transactions, but nothing covers them"],
  ];
  const checked = (value: Batch, run: () => void) => {
    const snapshot = structuredClone(deepFreeze(value));
    run();
    assert.deepEqual(value, snapshot);
  };
  for (const [name, change, message] of violations) {
    const broken: Batch = { ...batch, ...change };
    checked(broken, () => {
      assert.throws(() => summarizeBatchOutcome(broken), { name: "RangeError", message: "not a consistent bounded batch result: " + message }, name);
    });
  }

  // Input order is free. Every order of the same delivery gives the same summary.
  const { pending } = batch;
  checked(batch, () => {
    const summary = summarizeBatchOutcome(batch);
    assert.deepEqual([summary.processed, summary.skipped, summary.sameSlot, summary.next.signature], [5, 1, 1, "s-g"]);
    for (const order of permutations(pending)) assert.deepEqual(summarizeBatchOutcome({ ...batch, pending: order }), summary);
  });
  const known = pending.filter((entry) => entry.transactionIndex !== undefined);
  for (const order of permutations(known)) {
    const checkpoint = mark(13, "s-d", "s-e");
    const result: Batch = { ...batch, pending: order, checkpoint: { ...checkpoint, signature: "s-d" } };
    assert.equal(summarizeBatchOutcome(result).next.signature, "s-d", "the higher position is the latest");
    assert.throws(() => summarizeBatchOutcome({ ...result, checkpoint: { ...checkpoint, signature: "s-e" } }), /resumes after s-e/u);
  }
});
