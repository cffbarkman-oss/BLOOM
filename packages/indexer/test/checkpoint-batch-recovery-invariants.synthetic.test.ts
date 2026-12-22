/**
 * Cross-function invariants of the indexer checkpoint. Synthetic labels only.
 * No chain data, network, filesystem or environment is used.
 *
 * The replay test checks seeded batch sequences against a memory store.
 * Its expected values are computed here, not taken from src.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CHECKPOINT_VERSION,
  CheckpointError,
  CheckpointLimitError,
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
  // Current behaviour: an older hole is silent. Nothing flags it.
  const summary = summarizeBatchOutcome(batch);
  assert.equal(summary.skipped, 3);
  assert.equal(summary.next.status, "resumable");
  assert.equal(summary.next.refusal, null);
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
