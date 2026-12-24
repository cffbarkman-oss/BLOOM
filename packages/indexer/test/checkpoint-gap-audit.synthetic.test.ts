/**
 * Pre-flight checkpoint audit. Synthetic only: signatures are made-up labels such as "s-a".
 * No chain data, file, network or environment is used.
 *
 * Wherever the audit predicts what a batch does, the test also runs the real batch and compares.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { MAX_SLOT_SIGNATURES, runBoundedCheckpointedBatch, type BoundedCheckpointedBatch } from "../src/checkpoint-file.js";
import { encodeCheckpoint, type CheckpointTransaction, type IndexerCheckpoint } from "../src/checkpoint.js";
import {
  summarizeIndexerCheckpointHealth,
  type CheckpointHealth,
  type CheckpointHealthCode,
  type CheckpointHealthInput,
  type CheckpointHealthSource,
} from "../src/checkpoint-gap-audit.js";

function tx(slot: number, signature: string, transactionIndex?: number): CheckpointTransaction {
  return transactionIndex === undefined ? { slot, signature } : { slot, signature, transactionIndex };
}

/** A checkpoint written out by hand. `until` defaults to the last listed signature. */
function mark(slot: number, slotSignatures: readonly string[], until = slotSignatures[slotSignatures.length - 1]!): IndexerCheckpoint {
  return { version: 1, slot, signature: until, slotSignatures };
}

const textOf = (...at: Parameters<typeof mark>) => encodeCheckpoint(mark(...at));

/** The start of most tests: slot 7, where s-a and s-b are processed. */
const SEVEN = mark(7, ["s-a", "s-b"]);
const STORED = encodeCheckpoint(SEVEN);

/** Audits a batch after slot 7. Malformed values reach the audit the way untyped host data would. */
function after7(transactions: unknown, more: Partial<Record<keyof CheckpointHealthInput, unknown>> = {}): Promise<CheckpointHealth> {
  return summarizeIndexerCheckpointHealth({ stored: STORED, transactions, ...more } as CheckpointHealthInput);
}

function assertRefused(report: CheckpointHealth, source: CheckpointHealthSource, code: CheckpointHealthCode, detail: RegExp): void {
  assert.equal(report.status, "refused");
  assert.equal(report.refusal?.code, code, report.refusal?.detail);
  assert.equal(report.refusal.source, source);
  assert.match(report.refusal.detail, detail);
  // Not assert.equal: its message would print a diff of up to 65,537 signatures.
  assert.ok(report.next === null, "a refused report must not name a next checkpoint");
}

/** Runs the real batch on an in-memory store. Returns its result, or the code it was refused with. */
async function realBatch(
  stored: string | null, transactions: readonly CheckpointTransaction[], maxSlotSignatures?: number,
): Promise<{ result: BoundedCheckpointedBatch<CheckpointTransaction, void>; text: string | null } | string> {
  let text = stored;
  const store = { read: () => text, write: (next: string) => void (text = next) };
  try {
    const result = await runBoundedCheckpointedBatch(store, transactions, () => {}, maxSlotSignatures === undefined ? {} : { maxSlotSignatures });
    return { result, text };
  } catch (error) {
    return String((error as { code?: unknown }).code);
  }
}

describe("indexer checkpoint health: consistent batches", () => {
  test("a fresh start counts every transaction and names the first checkpoint", async () => {
    const report = await summarizeIndexerCheckpointHealth({ stored: null, transactions: [tx(5, "s-a"), tx(6, "s-c"), tx(6, "s-b")] });
    assert.deepEqual(report, {
      status: "consistent",
      refusal: null,
      cursor: { kind: "start" },
      lineage: "not-checked",
      overlap: "no-cursor",
      counts: { delivered: 3, repeated: 0, covered: 0, below: 0, pending: 3 },
      slotSignatures: 2,
      maxSlotSignatures: 65_536,
      next: { version: 1, slot: 6, signature: "s-c", slotSignatures: ["s-b", "s-c"] },
    });
  });

  test("an empty batch leaves the position alone, with or without a stored checkpoint", async () => {
    const fresh = await summarizeIndexerCheckpointHealth({ stored: null, transactions: [], lastCommitted: null });
    assert.deepEqual([fresh.status, fresh.overlap, fresh.lineage, fresh.slotSignatures, fresh.next], ["consistent", "no-cursor", "unchanged", 0, null]);
    const resumed = await after7([]);
    // Nothing delivered is no proof that nothing was missed.
    assert.deepEqual([resumed.status, resumed.overlap, resumed.slotSignatures], ["consistent", "unknown", 2]);
    assert.deepEqual(resumed.next, SEVEN);
  });

  test("contiguous advances: each report predicts the checkpoint the real batch commits", async () => {
    const batches = [
      [tx(7, "s-c")],
      [tx(7, "s-a"), tx(8, "s-d", 4), tx(8, "s-e", 1)],
      [],
      [tx(9, "s-f"), tx(12, "s-g")],
    ];
    const expected = [mark(7, ["s-a", "s-b", "s-c"]), mark(8, ["s-d", "s-e"], "s-d"), mark(8, ["s-d", "s-e"], "s-d"), mark(12, ["s-g"])];
    let stored: string | null = STORED;
    let lastCommitted: IndexerCheckpoint | null = SEVEN;
    for (const [i, transactions] of batches.entries()) {
      const report = await summarizeIndexerCheckpointHealth({ stored, transactions, lastCommitted });
      assert.equal(report.status, "consistent", report.refusal?.detail);
      assert.equal(report.lineage, "unchanged");
      assert.deepEqual(report.cursor, { kind: "after", checkpoint: lastCommitted });
      assert.deepEqual(report.next, expected[i]);
      const ran = await realBatch(stored, transactions);
      assert.ok(typeof ran === "object", String(ran));
      assert.deepEqual(ran.result.checkpoint, expected[i]);
      stored = ran.text;
      lastCommitted = ran.result.checkpoint;
    }
  });

  test("duplicate signatures: in-batch repeats and covered ones are counted apart", async () => {
    const report = await after7([tx(8, "s-c"), tx(7, "s-a"), tx(8, "s-c"), tx(7, "s-a"), tx(8, "s-c"), tx(7, "s-d")]);
    assert.equal(report.status, "consistent");
    assert.deepEqual(report.counts, { delivered: 6, repeated: 3, covered: 1, below: 0, pending: 2 });
    assert.deepEqual(report.next, mark(8, ["s-c"]));
  });

  test("the seam is observed only when the batch holds a transaction the cursor lists", async () => {
    assert.equal((await after7([tx(7, "s-b"), tx(8, "s-c")])).overlap, "observed");
    // Same slot, but not listed: the feed did not reach the cursor. A later slot proves nothing either.
    assert.equal((await after7([tx(7, "s-c")])).overlap, "unknown");
    assert.equal((await after7([tx(8, "s-c")])).overlap, "unknown");
  });
});

describe("indexer checkpoint health: slot and cursor regressions", () => {
  test("a transaction below the cursor slot is refused; the real batch only drops it", async () => {
    const transactions = [tx(6, "s-z"), tx(5, "s-y"), tx(6, "s-z"), tx(7, "s-a"), tx(8, "s-c")];
    const report = await after7(transactions);
    assertRefused(report, "batch", "slot-regression", /^2 of 4 transactions are below the cursor slot 7,/u);
    assert.deepEqual(report.counts, { delivered: 5, repeated: 1, covered: 1, below: 2, pending: 1 });
    const ran = await realBatch(STORED, transactions);
    assert.ok(typeof ran === "object", String(ran));
    assert.deepEqual(ran.result.pending, [tx(8, "s-c")]);
    assert.equal(ran.result.skipped, 3);
  });

  test("a stored checkpoint behind the last commit is refused", async () => {
    const last = mark(7, ["s-a", "s-b"], "s-a");
    const cases: Array<[string | null, RegExp]> = [
      [null, /^the store holds no checkpoint, .* slot 7 with 2 signatures$/u],
      [textOf(6, ["s-a", "s-b", "s-c"]), /^the store holds slot 6 with 3 signatures/u],
      [textOf(7, ["s-a"]), /^the store holds slot 7 with 1 signatures/u],
      [textOf(7, ["s-a", "s-c", "s-d"]), /^the store holds slot 7 with 3 signatures/u],
      // The same list with another `until`: no batch moves that without adding a signature.
      [textOf(7, ["s-a", "s-b"], "s-b"), /^the store holds slot 7 with 2 signatures/u],
    ];
    for (const [stored, detail] of cases) {
      const report = await summarizeIndexerCheckpointHealth({ stored, transactions: [tx(9, "s-x")], lastCommitted: last });
      assertRefused(report, "stored", "cursor-regression", detail);
      assert.equal(report.lineage, "behind");
      assert.equal(report.counts, null);
    }
  });

  test("a stored checkpoint at or after the last commit passes and says which", async () => {
    const lineage = async (stored: string | null, lastCommitted?: IndexerCheckpoint | null) => {
      const report = await summarizeIndexerCheckpointHealth({ stored, transactions: [], ...(lastCommitted === undefined ? {} : { lastCommitted }) });
      assert.equal(report.status, "consistent", report.refusal?.detail);
      return report.lineage;
    };
    assert.equal(await lineage(STORED, SEVEN), "unchanged");
    assert.equal(await lineage(textOf(7, ["s-a", "s-b", "s-c"]), SEVEN), "ahead");
    assert.equal(await lineage(textOf(8, ["s-c"]), SEVEN), "ahead");
    assert.equal(await lineage(STORED, null), "ahead");
    assert.equal(await lineage(STORED), "not-checked");
  });

  test("a restored backup: the real batch delivers a committed transaction again, the audit refuses", async () => {
    const backup = STORED;
    const first = await realBatch(backup, [tx(8, "s-c")]);
    assert.ok(typeof first === "object", String(first));
    const again = [tx(8, "s-c"), tx(9, "s-d")];
    const rerun = await realBatch(backup, again);
    assert.ok(typeof rerun === "object", String(rerun));
    assert.ok(rerun.result.pending.some((item) => item.signature === "s-c"));
    const report = await summarizeIndexerCheckpointHealth({ stored: backup, transactions: again, lastCommitted: first.result.checkpoint });
    assertRefused(report, "stored", "cursor-regression", /slot 7 with 2 signatures, .* slot 8 with 1 signatures$/u);
    // Without the last commit there is nothing to compare, and the report says so.
    assert.equal((await after7(again)).lineage, "not-checked");
  });

  test("a listed signature that comes back at another slot is refused, not run a second time", async () => {
    assertRefused(await after7([tx(8, "s-a")]), "batch", "invalid-transaction", /lists at slot 7 is at slot 8 /u);
    assertRefused(await after7([tx(8, "s-c"), tx(6, "s-b")]), "batch", "invalid-transaction", /lists at slot 7 is at slot 6 /u);
  });
});

describe("indexer checkpoint health: unreadable evidence", () => {
  test("another checkpoint version is refused, in the store and in the last commit", async () => {
    const other = STORED.replace("\"version\":1", "\"version\":2");
    assert.notEqual(other, STORED);
    const report = await after7([tx(8, "s-c")], { stored: other, lastCommitted: null });
    assertRefused(report, "stored", "unsupported-version", /version 2/u);
    // Nothing is known about the position. This must not look like a fresh start.
    assert.deepEqual([report.cursor, report.overlap, report.lineage, report.counts, report.slotSignatures], [null, "unknown", "not-checked", null, null]);

    const committed = await after7([tx(8, "s-c")], { lastCommitted: { ...SEVEN, version: 2 } });
    assertRefused(committed, "last-committed", "unsupported-version", /version 1/u);
    assert.equal(committed.lineage, "not-checked");
  });

  test("damaged text, absent text and a malformed last commit are corrupt", async () => {
    const flipped = STORED.replace("\"slot\":7", "\"slot\":8");
    assertRefused(await after7([], { stored: flipped }), "stored", "corrupt", /checksum mismatch/u);
    assertRefused(await after7([], { stored: undefined }), "stored", "corrupt", /not text/u);
    assertRefused(await after7([], { stored: "" }), "stored", "corrupt", /not valid JSON/u);
    for (const lastCommitted of [{}, "slot 7", mark(7, ["s-b", "s-a"]), mark(-1, ["s-a"])]) {
      assertRefused(await after7([], { lastCommitted }), "last-committed", "corrupt", /refusing to write checkpoint/u);
    }
  });

  test("a missing list is refused, and so is a transaction that cannot be ordered", async () => {
    for (const transactions of [undefined, null, {}, "s-a", new Set([tx(8, "s-c")])]) {
      const report = await after7(transactions);
      assertRefused(report, "batch", "batch-missing", /not a list/u);
      assert.equal(report.counts, null);
    }
    const top = Number.MAX_SAFE_INTEGER;
    assert.deepEqual((await after7([tx(top, "s-c")])).next, mark(top, ["s-c"]));
    const bad: unknown[] = [tx(top + 1, "s-c"), tx(-1, "s-c"), tx(8.5, "s-c"), tx(8, ""), { slot: 8n, signature: "s-c" }, null, undefined];
    for (const value of bad) {
      const report = await after7([tx(8, "s-d"), value]);
      assertRefused(report, "batch", "invalid-transaction", /safe-integer slot/u);
      assert.equal(report.counts, null);
    }
    assertRefused(await after7(new Array(1)), "batch", "invalid-transaction", /safe-integer slot/u);
  });

  test("repeats that disagree on slot or position are refused", async () => {
    assertRefused(await after7([tx(8, "s-c"), tx(9, "s-c")]), "batch", "invalid-transaction", /different slot or position/u);
    assertRefused(await after7([tx(8, "s-c", 1), tx(8, "s-c", 2)]), "batch", "invalid-transaction", /different slot or position/u);
  });
});

describe("indexer checkpoint health: the slot signature bound", () => {
  test("the checkpoint slot may fill the bound but not pass it", async () => {
    const full = await after7([tx(7, "s-c")], { maxSlotSignatures: 3 });
    assert.deepEqual([full.status, full.slotSignatures, full.maxSlotSignatures], ["consistent", 3, 3]);
    const over = await after7([tx(7, "s-c"), tx(7, "s-d")], { maxSlotSignatures: 3 });
    assertRefused(over, "next", "slot-signatures-over-limit", /^slot 7 would list 4 processed signatures; the bound is 3$/u);
    assert.equal(over.slotSignatures, 4);
    assert.equal(over.counts?.pending, 2);
    // Only the last slot of the batch is listed, so a crowded slot on the way there does not count.
    const passed = await after7([tx(8, "s-c"), tx(8, "s-d"), tx(8, "s-e"), tx(8, "s-f"), tx(9, "s-g")], { maxSlotSignatures: 3 });
    assert.deepEqual([passed.status, passed.slotSignatures], ["consistent", 1]);
  });

  test("a stored checkpoint already over the bound is refused before the batch is read", async () => {
    const report = await after7([tx(8, "s-c")], { maxSlotSignatures: 1 });
    assertRefused(report, "stored", "slot-signatures-over-limit", /^slot 7 would list 2 processed signatures; the bound is 1$/u);
    assert.deepEqual([report.slotSignatures, report.counts], [2, null]);
    assert.equal(await realBatch(STORED, [tx(8, "s-c")], 1), "slot-signatures-over-limit");
  });

  test("the default bound is MAX_SLOT_SIGNATURES, to the last signature", async () => {
    const names = Array.from({ length: MAX_SLOT_SIGNATURES + 1 }, (_, i) => tx(7, "s-" + i));
    const full = await summarizeIndexerCheckpointHealth({ stored: null, transactions: names.slice(1) });
    assert.deepEqual([full.status, full.slotSignatures, full.maxSlotSignatures], ["consistent", 65_536, 65_536]);
    const over = await summarizeIndexerCheckpointHealth({ stored: null, transactions: names });
    assertRefused(over, "next", "slot-signatures-over-limit", /65537 processed signatures; the bound is 65536$/u);
  });

  test("a bound that is not a positive safe integer rejects instead of reporting", async () => {
    for (const maxSlotSignatures of [0, -1, 1.5, Number.NaN, Infinity, "3"]) {
      await assert.rejects(after7([], { maxSlotSignatures }), { name: "RangeError", message: "maxSlotSignatures must be a positive safe integer" });
    }
  });
});

describe("indexer checkpoint health: against the real batch", () => {
  test("seeded batches: equal counts and checkpoint, or the same refusal code", async () => {
    let seed = 8_17;
    const below = (limit: number) => (seed = (seed * 48_271) % 2_147_483_647) % limit;
    const seen = { consistent: 0, repeated: 0, covered: 0, "slot-regression": 0, "invalid-transaction": 0, "slot-signatures-over-limit": 0 };
    for (let round = 0; round < 400; round += 1) {
      // Four signatures per slot: the name fixes the slot and position, so honest repeats agree.
      const pick = (lowest: number) => {
        const slot = lowest + below(3);
        const place = below(4);
        return tx(slot, "s-" + slot + "-" + "dbca"[place], place === 3 ? undefined : place);
      };
      const start = below(5) === 0 ? null : await realBatch(null, Array.from({ length: 1 + below(4) }, () => pick(20)));
      assert.ok(start === null || typeof start === "object", String(start));
      const stored = start === null ? null : start.text;
      const cursorSlot = start?.result.checkpoint?.slot ?? 20;
      const batch = Array.from({ length: below(8) }, () => pick(below(6) === 0 ? cursorSlot - 1 : cursorSlot));
      if (batch.length > 0 && below(8) === 0) batch.push({ ...batch[0]!, slot: batch[0]!.slot + 50 });
      const bound = 1 + below(4);

      const report = await summarizeIndexerCheckpointHealth({ stored, transactions: batch, maxSlotSignatures: bound });
      const real = await realBatch(stored, batch, bound);
      const where = "round " + round + ": " + JSON.stringify({ stored, batch, bound, refusal: report.refusal });
      if (report.refusal?.code === "slot-regression") {
        // The one code the batch has no refusal for. The model below counts it from the input alone.
        const early = new Set(batch.filter((item) => item.slot < cursorSlot).map((item) => item.signature));
        assert.equal(report.counts?.below, early.size, where);
        assert.ok(early.size > 0, where);
        seen["slot-regression"] += 1;
        continue;
      }
      if (typeof real === "string") {
        assert.equal(report.refusal?.code, real, where);
        assert.ok(real === "invalid-transaction" || real === "slot-signatures-over-limit", where);
        seen[real] += 1;
        continue;
      }
      assert.equal(report.status, "consistent", where);
      assert.deepEqual(report.counts, {
        delivered: batch.length, repeated: real.result.repeated, covered: real.result.skipped, below: 0, pending: real.result.pending.length,
      }, where);
      assert.deepEqual(report.next, real.result.checkpoint, where);
      seen.consistent += 1;
      if (real.result.repeated > 0) seen.repeated += 1;
      if (real.result.skipped > 0) seen.covered += 1;
    }
    for (const [kind, count] of Object.entries(seen)) assert.ok(count >= 20, kind + " was reached " + count + " times");
  });

  test("the input is only read, and a list that grows during the audit changes no count", async () => {
    const transactions = Object.freeze([Object.freeze(tx(8, "s-d")), Object.freeze(tx(8, "s-c"))]);
    const input = Object.freeze({ stored: STORED, transactions, lastCommitted: Object.freeze({ ...SEVEN, slotSignatures: Object.freeze([...SEVEN.slotSignatures]) }) });
    const report = await summarizeIndexerCheckpointHealth(input);
    assert.deepEqual(await summarizeIndexerCheckpointHealth(input), report);
    assert.ok(Object.isFrozen(report) && Object.isFrozen(report.counts));

    const growing = [tx(8, "s-c")];
    const audit = after7(growing);
    growing.push(tx(6, "s-z"));
    assert.deepEqual((await audit).counts, { delivered: 1, repeated: 0, covered: 0, below: 0, pending: 1 });
  });
});
