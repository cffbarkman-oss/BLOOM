/**
 * Recovery summary over logs of bounded batches. Synthetic labels only, such as "s-a".
 * No chain data, file, network or environment is used.
 *
 * The small host below records logs from the real `runBoundedCheckpointedBatch`.
 * Refusal tests then damage one field of such a log.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  CheckpointError,
  CheckpointLimitError,
  advanceCheckpoint,
  encodeCheckpoint,
  indexTransactions,
  resumeCursor,
  runBoundedCheckpointedBatch,
  withoutRepeats,
  type CheckpointErrorCode,
  type CheckpointTransaction,
  type IndexerCheckpoint,
  type RpcTransaction,
} from "../src/index.js";
import {
  CheckpointRecoveryError,
  summarizeCheckpointRecovery,
  type CheckpointRecoveryErrorCode,
  type RecoveryAttempt,
} from "../src/checkpoint-recovery-summary.js";

const START = { kind: "start" } as const;

function tx(signature: string, slot: number, transactionIndex?: number): CheckpointTransaction {
  return { signature, slot, ...(transactionIndex === undefined ? {} : { transactionIndex }) };
}

function sigs(transactions: readonly CheckpointTransaction[]): string[] {
  return transactions.map((entry) => entry.signature);
}

/** A checkpoint that resumes after the signature sorting last. */
function mark(slot: number, ...signatures: string[]): IndexerCheckpoint {
  const sorted = [...signatures].sort();
  return { version: 1, slot, signature: sorted[sorted.length - 1]!, slotSignatures: sorted };
}

const textOf = (slot: number, ...signatures: string[]) => encodeCheckpoint(mark(slot, ...signatures));

/** Where one attempt fails. "after-write" is a rename that landed before its folder sync threw. */
type Fault = { readonly indexOnly: number } | "before-write" | "after-write";

/** A host with one store. Its sink drops what it already holds, keyed by event id. */
class Host {
  text: string | null;
  readonly log: RecoveryAttempt[] = [];
  readonly finished = new Set<string>();
  readonly events = new Map<string, number>();
  replayed = 0;

  constructor(start: IndexerCheckpoint | null = null) {
    this.text = start === null ? null : encodeCheckpoint(start);
  }

  readonly store = { read: () => this.text, write: (text: string) => { this.text = text; } };

  /** Runs one real batch and records it, even when it throws. */
  async run(transactions: readonly CheckpointTransaction[], fault?: Fault, maxSlotSignatures?: number): Promise<unknown> {
    const before = this.text;
    const indexed: string[] = [];
    const store = {
      read: this.store.read,
      write: (text: string) => {
        if (fault === "before-write") throw new Error("injected write failure");
        this.store.write(text);
        if (fault === "after-write") throw new Error("injected sync failure");
      },
    };
    let failure: unknown = null;
    try {
      await runBoundedCheckpointedBatch(store, transactions, (pending) => {
        this.replayed += pending.filter((entry) => this.finished.has(entry.signature)).length;
        const most = typeof fault === "object" ? fault.indexOnly : pending.length;
        for (const entry of pending.slice(0, most)) if (this.index(entry)) indexed.push(entry.signature);
        if (typeof fault === "object") throw new Error("injected callback failure");
      }, maxSlotSignatures === undefined ? {} : { maxSlotSignatures });
    } catch (error) {
      failure = error;
    }
    this.log.push({ before, transactions, indexed, after: this.text });
    return failure;
  }

  /** Indexes one transaction into the sink; false when the sink already held it. */
  private index(entry: CheckpointTransaction): boolean {
    if (this.finished.has(entry.signature)) return false;
    this.finished.add(entry.signature);
    const rpc: RpcTransaction = {
      ...entry, blockTime: 1_790_000_000, transaction: { message: { accountKeys: ["mint-a"] } }, meta: { err: null },
    };
    const result = indexTransactions([rpc], {
      source: "pumpfun", decode: () => [{ mint: "mint-a", price: 1, baseSize: 5n, quoteSize: 5n }],
    });
    for (const event of result.events) this.events.set(event.id, (this.events.get(event.id) ?? 0) + 1);
    return true;
  }
}

/** Replaces fields of one attempt in a copy of the log. */
function altered(log: readonly RecoveryAttempt[], index: number, change: Partial<Record<keyof RecoveryAttempt, unknown>>): RecoveryAttempt[] {
  return log.map((entry, i) => (i === index ? { ...entry, ...change } as RecoveryAttempt : entry));
}

function brokenAt(attempt: number, code: CheckpointRecoveryErrorCode, message?: RegExp) {
  return (error: unknown) => {
    assert.ok(error instanceof CheckpointRecoveryError, "not a CheckpointRecoveryError: " + String(error));
    assert.deepEqual([error.name, error.code, error.attempt], ["CheckpointRecoveryError", code, attempt], error.message);
    assert.ok(error.message.startsWith("attempt " + (attempt + 1) + ": "), error.message);
    if (message !== undefined) assert.match(error.message, message);
    return true;
  };
}

function refusedWith(code: CheckpointErrorCode, message: RegExp) {
  return (error: unknown) => {
    assert.ok(error instanceof CheckpointError, "not a CheckpointError: " + String(error));
    assert.equal(error.code, code, error.message);
    assert.match(error.message, message);
    return true;
  };
}

/** Three committed attempts: slot 10, then slot 11, then more of slot 11. */
async function healthyLog(): Promise<RecoveryAttempt[]> {
  const host = new Host();
  await host.run([tx("s-a", 10)]);
  await host.run([tx("s-b", 11, 0), tx("s-c", 11, 1)]);
  await host.run([tx("s-d", 11, 2)]);
  return host.log;
}

describe("recovery after a partial failure", () => {
  test("a half-indexed batch is finished once by its retry", async () => {
    const host = new Host();
    const batch = [tx("s-a", 10, 0), tx("s-b", 10, 1), tx("s-c", 11, 0)];
    assert.match(String(await host.run(batch, { indexOnly: 2 })), /injected callback failure/u);
    assert.equal(host.text, null, "a failed callback commits nothing");
    assert.equal(await host.run([...batch, batch[1]!]), null);

    assert.deepEqual(host.log.map((entry) => entry.indexed), [["s-a", "s-b"], ["s-c"]]);
    assert.deepEqual(summarizeCheckpointRecovery(host.log), {
      status: "caught-up",
      attempts: 2, committed: 1, interrupted: 1, idle: 0,
      received: 7, pending: 6, skipped: 0, repeated: 1,
      indexed: 3, replayed: 2,
      start: START,
      end: { kind: "after", checkpoint: mark(11, "s-c") },
      outstanding: [], missed: [], unverified: 0,
    });
    assert.deepEqual([...host.events.values()], [1, 1, 1], "one event per trade, never two");
  });

  test("a lost write replays the whole batch into the sink", async () => {
    const host = new Host(mark(9, "s-z"));
    const batch = [tx("s-a", 10), tx("s-b", 11)];
    assert.match(String(await host.run(batch, "before-write")), /injected write failure/u);
    const crashed = summarizeCheckpointRecovery(host.log);
    assert.equal(crashed.status, "outstanding", "indexed but uncommitted work is not caught up");
    assert.deepEqual(crashed.outstanding, [{ slot: 10, signature: "s-a" }, { slot: 11, signature: "s-b" }]);
    assert.deepEqual([crashed.indexed, crashed.replayed, crashed.interrupted], [2, 0, 1]);

    await host.run(batch);
    const recovered = summarizeCheckpointRecovery(host.log);
    assert.deepEqual([recovered.status, recovered.indexed, recovered.replayed], ["caught-up", 2, 2]);
    assert.deepEqual(host.log[1]!.indexed, [], "the retry adds nothing new");
  });

  test("a write that landed before its error still counts as committed", async () => {
    const host = new Host();
    const batch = [tx("s-a", 10), tx("s-b", 11)];
    assert.match(String(await host.run(batch, "after-write")), /injected sync failure/u);
    await host.run(batch);
    const summary = summarizeCheckpointRecovery(host.log);
    assert.deepEqual([summary.committed, summary.interrupted, summary.idle], [1, 0, 1]);
    assert.deepEqual([summary.pending, summary.skipped, summary.replayed], [2, 2, 0]);
    assert.equal(summary.status, "caught-up");
  });

  test("the cursors match what the real resume reads", async () => {
    const start = mark(9, "s-y", "s-z");
    const host = new Host(start);
    const before = await resumeCursor(host.store);
    await host.run([tx("s-x", 9), tx("s-a", 12)]);
    const summary = summarizeCheckpointRecovery(host.log);
    assert.deepEqual(summary.start, before);
    assert.deepEqual(summary.end, await resumeCursor(host.store));
    assert.deepEqual(summary.start, { kind: "after", checkpoint: start });
    assert.deepEqual(summary.end, { kind: "after", checkpoint: mark(12, "s-a") });
  });

  test("removing repeats first changes only the repeat counts", async () => {
    const host = new Host();
    const a = tx("s-a", 10, 0);
    const b = tx("s-b", 10, 1);
    await host.run([a, b, { ...a }, b, a]);
    const once = altered(host.log, 0, { transactions: withoutRepeats(host.log[0]!.transactions) });
    const twice = altered(once, 0, { transactions: withoutRepeats(once[0]!.transactions) });
    const raw = summarizeCheckpointRecovery(host.log);
    assert.deepEqual([raw.received, raw.repeated, raw.pending], [5, 3, 2]);
    assert.deepEqual(summarizeCheckpointRecovery(once), { ...raw, received: 2, repeated: 0 });
    assert.deepEqual(summarizeCheckpointRecovery(twice), summarizeCheckpointRecovery(once));
  });
});

describe("what a log leaves open", () => {
  test("outstanding work is listed by slot and then signature", async () => {
    const host = new Host(mark(10, "s-m"));
    const batch = [tx("s-c", 12), tx("s-b", 9), tx("s-z", 10), tx("s-a", 12), tx("s-k", 11), tx("s-m", 10)];
    await host.run(batch, { indexOnly: 0 });
    const summary = summarizeCheckpointRecovery(host.log);
    assert.equal(summary.status, "outstanding");
    assert.deepEqual(summary.outstanding, [
      { slot: 10, signature: "s-z" }, { slot: 11, signature: "s-k" },
      { slot: 12, signature: "s-a" }, { slot: 12, signature: "s-c" },
    ]);
    assert.deepEqual([summary.skipped, summary.unverified, summary.indexed], [2, 1, 0]);
    // The next real batch delivers exactly the outstanding ones.
    let delivered: string[] = [];
    await runBoundedCheckpointedBatch(host.store, batch, (pending) => { delivered = sigs(pending); });
    assert.deepEqual(delivered.sort(), sigs(summary.outstanding).sort());
  });

  test("a hole behind the cursor is missed, one in its slot is not", async () => {
    const host = new Host();
    await host.run([tx("s-a", 10), tx("s-d", 12)]);
    const late = [tx("s-c", 11), tx("s-b", 11), tx("s-e", 12)];
    await host.run(late, { indexOnly: 0 });
    const open = summarizeCheckpointRecovery(host.log);
    assert.equal(open.status, "missed", "a lost transaction outranks waiting work");
    assert.deepEqual(open.missed, [{ slot: 11, signature: "s-b" }, { slot: 11, signature: "s-c" }]);
    assert.deepEqual(open.outstanding, [{ slot: 12, signature: "s-e" }]);

    await host.run(late);
    const after = summarizeCheckpointRecovery(host.log);
    assert.deepEqual([after.status, after.missed.length, after.outstanding.length], ["missed", 2, 0]);
    assert.equal(host.finished.has("s-b"), false, "the sink really lacks it");
  });

  test("a transaction dropped before its commit is missed only if unindexed", async () => {
    for (const [indexOnly, missed] of [[0, ["s-a"]], [1, []]] as const) {
      const host = new Host();
      await host.run([tx("s-a", 10), tx("s-b", 11)], { indexOnly });
      await host.run([tx("s-b", 11)]);
      const summary = summarizeCheckpointRecovery(host.log);
      assert.deepEqual(sigs(summary.missed), missed, "indexed " + indexOnly);
      assert.equal(summary.status, missed.length > 0 ? "missed" : "caught-up");
      assert.equal(host.finished.has("s-a"), missed.length === 0);
    }
  });

  test("transactions older than the log are unverified, not indexed", async () => {
    const host = new Host(mark(10, "s-m"));
    await host.run([tx("s-old", 9), tx("s-older", 0), tx("s-m", 10), tx("s-n", 10)]);
    await host.run([tx("s-old", 9), tx("s-n", 10)]);
    const summary = summarizeCheckpointRecovery(host.log);
    assert.equal(summary.unverified, 2, "distinct, and the start slot itself is judged exactly");
    assert.deepEqual([summary.status, summary.indexed, summary.skipped, summary.idle], ["caught-up", 1, 5, 1]);
    // The same feed from a fresh start has nothing older than the log.
    const fresh = new Host();
    await fresh.run([tx("s-n", 10)]);
    await fresh.run([tx("s-old", 9)]);
    const judged = summarizeCheckpointRecovery(fresh.log);
    assert.deepEqual([judged.unverified, sigs(judged.missed)], [0, ["s-old"]]);
  });

  test("an empty run on an empty store stays at the start", async () => {
    const host = new Host();
    await host.run([]);
    const summary = summarizeCheckpointRecovery(host.log);
    assert.deepEqual([summary.status, summary.idle, summary.received], ["caught-up", 1, 0]);
    assert.deepEqual([summary.start, summary.end], [START, START]);
  });
});

describe("corrupt and regressed checkpoints fail closed", () => {
  test("every torn or altered stored text is refused where it stands", async () => {
    const log = await healthyLog();
    const good = log[1]!.after!;
    const places = [[1, "after", "attempt 2 end"], [2, "before", "attempt 3 start"]] as const;
    for (const [index, field, where] of places) {
      for (let cut = 0; cut < good.length; cut += 1) {
        const torn = altered(log, index, { [field]: good.slice(0, cut) });
        assert.throws(() => summarizeCheckpointRecovery(torn), refusedWith("corrupt", new RegExp("^" + where + ": ", "u")), String(cut));
      }
      const lowered = altered(log, index, { [field]: good.replace("\"slot\":11", "\"slot\":10") });
      assert.throws(() => summarizeCheckpointRecovery(lowered), refusedWith("corrupt", /checksum mismatch/u), where);
      const future = altered(log, index, { [field]: good.replace("\"version\":1", "\"version\":2") });
      assert.throws(() => summarizeCheckpointRecovery(future), refusedWith("unsupported-version", new RegExp("^" + where, "u")));
      const absent = altered(log, index, { [field]: undefined });
      assert.throws(() => summarizeCheckpointRecovery(absent), refusedWith("corrupt", /stored value is not text/u), where);
    }
    const first = altered(log, 0, { before: "" });
    assert.throws(() => summarizeCheckpointRecovery(first), refusedWith("corrupt", /^attempt 1 start: /u));
  });

  test("a store rewound between attempts is a regressed cursor", async () => {
    const log = await healthyLog();
    const rewound = [
      ["a lower slot", textOf(10, "s-a")],
      ["a lower slot with the same list", textOf(10, "s-b", "s-c")],
      ["a dropped signature", textOf(11, "s-b")],
      ["a swapped signature", textOf(11, "s-b", "s-x")],
      ["no checkpoint at all", null],
    ] as const;
    for (const [name, before] of rewound) {
      const damaged = altered(log, 2, { before, after: before });
      assert.throws(() => summarizeCheckpointRecovery(damaged), brokenAt(2, "cursor-regressed"), name);
    }
    // The real batch cannot tell: it runs on the backup and delivers again.
    const host = new Host();
    await host.run([tx("s-a", 10)]);
    const backup = host.text;
    await host.run([tx("s-b", 11)]);
    host.text = backup;
    assert.equal(await host.run([tx("s-b", 11)]), null);
    assert.throws(
      () => summarizeCheckpointRecovery(host.log),
      brokenAt(2, "cursor-regressed", /starts from slot 10 signature s-a, but the attempt before it left slot 11 signature s-b/u),
    );
  });

  test("an attempt that moves its own checkpoint back is refused", async () => {
    const log = await healthyLog();
    for (const after of [textOf(10, "s-a"), textOf(11, "s-c", "s-d"), null]) {
      assert.throws(() => summarizeCheckpointRecovery(altered(log, 2, { after })), brokenAt(2, "cursor-regressed"), String(after));
    }
    assert.throws(
      () => summarizeCheckpointRecovery(altered(log, 1, { after: null })),
      brokenAt(1, "cursor-regressed", /from slot 10 signature s-a back to no checkpoint/u),
    );
  });

  test("a jump ahead between attempts is a broken chain", async () => {
    const log = await healthyLog();
    // The healthy log without its middle attempt has the same gap.
    assert.throws(() => summarizeCheckpointRecovery([log[0]!, log[2]!]), brokenAt(1, "broken-chain"));
    for (const before of [textOf(12, "s-q"), textOf(11, "s-b", "s-c", "s-q")]) {
      assert.throws(() => summarizeCheckpointRecovery(altered(log, 2, { before })), brokenAt(2, "broken-chain"));
    }
    const otherUntil = encodeCheckpoint({ ...mark(11, "s-b", "s-c"), signature: "s-b" });
    assert.throws(() => summarizeCheckpointRecovery(altered(log, 2, { before: otherUntil })), brokenAt(2, "broken-chain"));
    const appeared = altered(log, 0, { after: null, indexed: [] });
    assert.throws(() => summarizeCheckpointRecovery(appeared), brokenAt(1, "broken-chain", /left no checkpoint/u));
  });

  test("a commit has to be the exact checkpoint of its batch", async () => {
    const log = await healthyLog();
    const wrong = [
      ["past the batch", textOf(12, "s-q")],
      ["an extra signature", textOf(11, "s-b", "s-c", "s-d", "s-q")],
      ["another until", encodeCheckpoint({ ...mark(11, "s-b", "s-c", "s-d"), signature: "s-c" })],
    ] as const;
    for (const [name, after] of wrong) {
      assert.throws(() => summarizeCheckpointRecovery(altered(log, 2, { after })), brokenAt(2, "wrong-commit"), name);
    }
    // Nothing was pending, so nothing may be written.
    const idle = altered(log, 2, { transactions: [tx("s-c", 11, 1)], indexed: [] });
    assert.throws(() => summarizeCheckpointRecovery(idle), brokenAt(2, "wrong-commit"));
    const unborn = [{ before: null, transactions: [], indexed: [], after: textOf(5, "s-a") }];
    assert.throws(() => summarizeCheckpointRecovery(unborn), brokenAt(0, "wrong-commit", /ends at no checkpoint/u));
  });
});

describe("duplicate and lost indexing fail closed", () => {
  test("no signature is indexed twice, in one attempt or across them", async () => {
    const host = new Host(mark(9, "s-z"));
    const batch = [tx("s-a", 10), tx("s-b", 11)];
    await host.run(batch, { indexOnly: 1 });
    await host.run(batch);
    assert.equal(summarizeCheckpointRecovery(host.log).indexed, 2);

    const again = altered(host.log, 1, { indexed: ["s-a", "s-b"] });
    assert.throws(() => summarizeCheckpointRecovery(again), brokenAt(1, "indexed-twice", /signature s-a /u));
    const doubled = altered(host.log, 1, { indexed: ["s-b", "s-b"] });
    assert.throws(() => summarizeCheckpointRecovery(doubled), brokenAt(1, "indexed-twice", /signature s-b /u));
    const listed = altered(host.log, 0, { indexed: ["s-z"] });
    assert.throws(() => summarizeCheckpointRecovery(listed), brokenAt(0, "indexed-twice", /signature s-z /u));
  });

  test("indexing something the batch never delivered is refused", async () => {
    const log = await healthyLog();
    for (const foreign of ["s-q", 7, undefined]) {
      const extra = altered(log, 2, { indexed: ["s-d", foreign] });
      assert.throws(() => summarizeCheckpointRecovery(extra), brokenAt(2, "not-pending"), String(foreign));
    }
    // An older transaction is handed in but never pending.
    const older = altered(log, 1, { transactions: [tx("s-0", 9), ...log[1]!.transactions], indexed: ["s-b", "s-c", "s-0"] });
    assert.throws(() => summarizeCheckpointRecovery(older), brokenAt(1, "not-pending", /signature s-0 /u));
  });

  test("a commit over an unindexed transaction is refused as lost", async () => {
    const log = await healthyLog();
    const early = altered(log, 1, { indexed: ["s-c"] });
    assert.throws(() => summarizeCheckpointRecovery(early), brokenAt(1, "committed-unindexed", /signature s-b /u));
    // Without the commit, the same attempt is an ordinary interruption.
    const held = altered(log.slice(0, 2), 1, { indexed: ["s-c"], after: log[1]!.before });
    assert.deepEqual(sigs(summarizeCheckpointRecovery(held).outstanding), ["s-b", "s-c"]);
  });

  test("a signature at two slots is refused, even after its commit", async () => {
    const log = await healthyLog();
    const moved = altered(log, 2, { transactions: [tx("s-a", 12), tx("s-d", 11, 2)] });
    assert.throws(
      () => summarizeCheckpointRecovery(moved),
      refusedWith("invalid-transaction", /^attempt 3: signature s-a is at slot 12 here but at slot 10\b/u),
    );
    const listed = [{ before: textOf(9, "s-z"), transactions: [tx("s-z", 10)], indexed: [], after: textOf(9, "s-z") }];
    assert.throws(() => summarizeCheckpointRecovery(listed), refusedWith("invalid-transaction", /slot 10 here but at slot 9/u));
    const split = altered(log, 2, { transactions: [tx("s-d", 11, 2), tx("s-d", 11, 3)] });
    assert.throws(() => summarizeCheckpointRecovery(split), refusedWith("invalid-transaction", /appears twice/u));
    const nameless = altered(log, 2, { transactions: [tx("", 11)] });
    assert.throws(() => summarizeCheckpointRecovery(nameless), refusedWith("invalid-transaction", /nonnegative safe-integer slot/u));
  });
});

describe("bounds, malformed logs and purity", () => {
  test("a refused bound recovers once the bound is raised", async () => {
    const host = new Host(mark(10, "s-a"));
    const batch = [tx("s-b", 10), tx("s-c", 10)];
    assert.ok(await host.run(batch, undefined, 2) instanceof CheckpointLimitError);
    const stalled = summarizeCheckpointRecovery(host.log, { maxSlotSignatures: 2 });
    assert.deepEqual([stalled.interrupted, stalled.indexed, sigs(stalled.outstanding)], [1, 0, ["s-b", "s-c"]]);

    assert.equal(await host.run(batch, undefined, 3), null);
    assert.equal(summarizeCheckpointRecovery(host.log, { maxSlotSignatures: 3 }).status, "caught-up");
    const over = (where: string) => (error: unknown) => {
      assert.ok(error instanceof CheckpointLimitError, String(error));
      assert.deepEqual([error.code, error.limit, error.actual], ["slot-signatures-over-limit", 2, 3]);
      assert.ok(error.message.startsWith(where), error.message);
      return true;
    };
    assert.throws(() => summarizeCheckpointRecovery(host.log, { maxSlotSignatures: 2 }), over("attempt 2 end: "));
    await host.run([]);
    assert.throws(() => summarizeCheckpointRecovery(host.log.slice(2), { maxSlotSignatures: 2 }), over("attempt 1 start: "));
    for (const maxSlotSignatures of [0, -1, 1.5, Number.NaN, 2 ** 53]) {
      assert.throws(() => summarizeCheckpointRecovery(host.log, { maxSlotSignatures }), RangeError, String(maxSlotSignatures));
    }
  });

  test("a missing list or an empty log is refused, never read as zero", async () => {
    const log = await healthyLog();
    for (const value of [[], null, undefined, {}, "log"]) {
      assert.throws(() => summarizeCheckpointRecovery(value as never), /at least one attempt/u, String(value));
    }
    for (const entry of [null, undefined, 7]) {
      assert.throws(() => summarizeCheckpointRecovery([log[0]!, entry as never]), /^TypeError: attempt 2 is not an object$/u);
    }
    for (const field of ["transactions", "indexed"] as const) {
      for (const value of [undefined, null, { length: 0 }, "s-a"]) {
        assert.throws(
          () => summarizeCheckpointRecovery(altered(log, 1, { [field]: value })),
          new RegExp("^TypeError: attempt 2 has no " + field + " list$", "u"),
        );
      }
    }
  });

  test("a frozen log is accepted and the summary is frozen", async () => {
    const host = new Host();
    await host.run([tx("s-b", 11), tx("s-c", 12)]);
    await host.run([tx("s-a", 10), tx("s-d", 13)], { indexOnly: 0 });
    const copy = structuredClone(host.log);
    for (const entry of host.log) {
      for (const item of entry.transactions) Object.freeze(item);
      Object.freeze(entry.transactions);
      Object.freeze(entry.indexed);
      Object.freeze(entry);
    }
    const summary = summarizeCheckpointRecovery(Object.freeze(host.log));
    assert.deepEqual(host.log, copy);
    assert.deepEqual([summary.missed.length, summary.outstanding.length], [1, 1]);
    for (const part of [summary, summary.missed, summary.outstanding, summary.missed[0], summary.outstanding[0]]) {
      assert.ok(Object.isFrozen(part));
    }
    assert.deepEqual(summarizeCheckpointRecovery(host.log), summary, "a second call gives the same answer");
  });
});

/** A linear congruential generator, so a failing seed replays exactly. */
function seeded(seed: number): (below: number) => number {
  let value = seed >>> 0;
  return (below) => {
    value = (Math.imul(value, 1_664_525) + 1_013_904_223) >>> 0;
    return (value >>> 16) % below;
  };
}

describe("seeded crash runs", () => {
  test("every summary matches a model kept outside the package", async () => {
    const reached = { "caught-up": 0, outstanding: 0, missed: 0, interrupted: 0, replayed: 0, unverified: 0, cut: 0 };
    for (let seed = 1; seed <= 60; seed += 1) {
      const next = seeded(seed);
      const history: CheckpointTransaction[] = [];
      for (let slot = 100; slot < 108; slot += 1) {
        for (let i = 0; i <= next(3); i += 1) history.push(tx("s-" + next(1000) + "-" + slot + "-" + i, slot, next(3) === 0 ? undefined : i));
      }
      const startSlot = 101;
      const start = seed % 2 === 0 ? null : advanceCheckpoint(null, history.filter((entry) => entry.slot === startSlot));
      const host = new Host(start);
      // The model: what the store covers, kept as plain sets.
      const committed = new Set(start === null ? [] : start.slotSignatures);
      const offered = new Map<string, number>();
      let top = start === null ? -1 : startSlot;
      const total = { pending: 0, received: 0, distinct: 0, committed: 0, interrupted: 0, idle: 0 };

      for (let round = 0; round < 12; round += 1) {
        const from = next(history.length);
        // Dropping entries at random leaves the holes a faulty feed would.
        const window = history.slice(from, from + 1 + next(6)).filter(() => next(8) !== 0);
        const input = window.flatMap((entry) => (next(4) === 0 ? [entry, { ...entry }] : [entry]));
        if (next(2) === 0) input.reverse();
        const fault = ([undefined, undefined, { indexOnly: next(4) }, "before-write", "after-write"] as const)[next(5)];
        const work = window.filter((entry) => entry.slot > top || (entry.slot === top && !committed.has(entry.signature)));
        await host.run(input, fault);

        for (const entry of window) offered.set(entry.signature, entry.slot);
        const commits = work.length > 0 && (fault === undefined || fault === "after-write");
        if (commits) {
          for (const entry of work) {
            committed.add(entry.signature);
            top = Math.max(top, entry.slot);
          }
        }
        total.received += input.length;
        total.distinct += window.length;
        total.pending += work.length;
        total[work.length === 0 ? "idle" : commits ? "committed" : "interrupted"] += 1;

        const summary = summarizeCheckpointRecovery(host.log);
        const label = "seed " + seed + " round " + round;
        const open = [...offered].filter(([signature]) => !committed.has(signature));
        const old = open.filter(([, slot]) => start !== null && slot < startSlot);
        const waiting = open.filter(([, slot]) => slot >= top);
        const lost = open.filter(([signature, slot]) => slot < top && (start === null || slot >= startSlot) && !host.finished.has(signature));
        assert.deepEqual(sigs(summary.outstanding).sort(), waiting.map(([signature]) => signature).sort(), label);
        assert.deepEqual(sigs(summary.missed).sort(), lost.map(([signature]) => signature).sort(), label);
        assert.deepEqual({ ...summary, start: null, end: null, outstanding: null, missed: null }, {
          status: lost.length > 0 ? "missed" : waiting.length > 0 ? "outstanding" : "caught-up",
          attempts: round + 1,
          committed: total.committed, interrupted: total.interrupted, idle: total.idle,
          received: total.received, pending: total.pending,
          skipped: total.distinct - total.pending, repeated: total.received - total.distinct,
          indexed: host.finished.size, replayed: host.replayed, unverified: old.length,
          start: null, end: null, outstanding: null, missed: null,
        }, label);
        assert.deepEqual(summary.end, await resumeCursor(host.store), label);
        assert.ok([...host.events.values()].every((times) => times === 1), label);
        reached[summary.status] += 1;
      }
      // Cutting a commit out of the log always shows, except at its end.
      const cuts = host.log.flatMap((entry, i) => (i > 0 && i < host.log.length - 1 && entry.before !== entry.after ? [i] : []));
      for (const cut of cuts) {
        const rest = host.log.filter((_, i) => i !== cut);
        assert.throws(() => summarizeCheckpointRecovery(rest), brokenAt(cut, "broken-chain"), "seed " + seed + " cut " + cut);
      }
      const last = summarizeCheckpointRecovery(host.log);
      reached.cut += cuts.length;
      reached.interrupted += last.interrupted;
      reached.replayed += last.replayed;
      reached.unverified += last.unverified;
    }
    // Guards against a generator change that stops reaching a case.
    for (const [name, hits] of Object.entries(reached)) assert.ok(hits > 20, name + " was reached only " + hits + " times");
  });
});
