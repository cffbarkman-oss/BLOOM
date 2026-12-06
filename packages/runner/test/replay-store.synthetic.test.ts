import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { FileEventStore } from "../src/store.js";
import type { EventEnvelope } from "@bark/stream";

function path(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "events.synthetic.jsonl");
}

function event(signature: string, slot: number, position?: number): EventEnvelope & { synthetic: true } {
  return {
    synthetic: true, signature, id: signature + ":pumpfun:trade:0", index: 0,
    kind: "trade", source: "pumpfun", mint: "synthetic-mint",
    slot, blockTime: 1_700_000_000 + slot,
    ...(position === undefined ? {} : { transactionIndex: position }),
    payload: { price: 1, baseSize: 2n, quoteSize: 2n },
  };
}

function line(value: unknown): string {
  return JSON.stringify(value, (_key, field) => typeof field === "bigint" ? field.toString() : field) + "\n";
}

test("AUD-016/017 legacy replay enriches ordering metadata durably and retains distinct occurrences", t => {
  const file = path(t);
  const first = { ...event("synthetic-shared", 100), id: "synthetic-shared:0" };
  const other = { ...first, source: "pumpswap" as const, transactionIndex: 4 };
  const positioned = { ...first, id: "synthetic-shared:pumpfun:trade:0", transactionIndex: 4 };
  writeFileSync(file, line(first) + line(other));
  const store = new FileEventStore(file);
  assert.equal(store.historyStatus().orderingUncertain, true);
  assert.deepEqual(store.append([positioned, first]), { added: 0, duplicates: 2 });
  assert.equal(store.size(), 2);
  for (const reader of [store, new FileEventStore(file)]) {
    assert.deepEqual(reader.all(), [{ ...first, transactionIndex: 4 }, other]);
    assert.equal(reader.tradeCountFor("synthetic-mint"), 2);
    assert.equal(reader.historyStatus().orderingUncertain, false);
    assert.equal(reader.historyStatus().conflicts, 0);
  }
});

test.todo("TODO(frontier: F17) AUD-016: independent keeper admission requires established chronology, denomination and freshness");

test("AUD-018 finalized replay at a different slot records a conflict without rewriting old history", t => {
  const file = path(t);
  const provisional = event("synthetic-provisional", 100);
  writeFileSync(file, line(provisional));
  const store = new FileEventStore(file);
  const finalized = event("synthetic-provisional", 102, 5);
  assert.deepEqual(store.append([finalized]), { added: 0, duplicates: 1 });
  assert.equal(readFileSync(file, "utf8"), line(provisional));
  for (const reader of [store, new FileEventStore(file)]) {
    assert.deepEqual(reader.all(), [provisional], "a contradicting observation cannot enrich the accepted occurrence");
    const status = reader.historyStatus();
    assert.equal(status.status, "unknown");
    assert.equal(status.finality, "unverified");
    assert.equal(status.conflicts, 1);
    assert.deepEqual(status.unknownIntervals, [
      { from: 100, to: 100, status: "unknown" }, { from: 102, to: 102, status: "unknown" },
    ]);
  }
});

test("AUD-063/129 persisted envelope validation keeps valid neighbors and reports malformed identities", t => {
  const file = path(t);
  const valid = event("synthetic-valid", 103, 7);
  const { id: _id, ...missingId } = event("synthetic-no-id", 100);
  const secondMissingId = { ...missingId, slot: 101, signature: "synthetic-other-no-id" };
  const invalidOrdinal = { ...event("synthetic-ordinal", 102), id: "synthetic-ordinal:0.5", index: 0.5 };
  // A malformed row without a reliable slot leaves unbounded uncertainty.
  const content = line(missingId) + line(secondMissingId) + line(invalidOrdinal) + line({ ...valid, signature: null, slot: null }) + line(valid);
  writeFileSync(file, content);
  const store = new FileEventStore(file);
  assert.deepEqual(store.all(), [valid]);
  assert.equal(store.tradeCountFor("synthetic-mint"), 1);
  assert.equal(store.historyStatus().malformedRows, 4);
  assert.equal(store.historyStatus().unknownExtent, true);
  assert.deepEqual(store.historyStatus().unknownIntervals, [{ from: 100, to: 102, status: "unknown" }]);
  assert.equal(readFileSync(file, "utf8"), content, "read-only import must not rewrite evidence");
});

test("recovery counts a torn row once across retry and keeps the original diagnostic on reopen", t => {
  const file = path(t);
  writeFileSync(file, line(event("synthetic-first", 1)) + '{"torn":');
  const store = new FileEventStore(file);
  assert.equal(store.historyStatus().malformedRows, 1);
  store.append([event("synthetic-next", 2)]);
  assert.equal(store.size(), 2);
  assert.equal(store.historyStatus().malformedRows, 1);
  assert.equal(new FileEventStore(file).historyStatus().malformedRows, 1);
});

test("history diagnostics survive later successful batches and a restart; unreadable evidence stays unknown", t => {
  const file = path(t);
  const store = new FileEventStore(file);
  store.recordDecodeFailures([{ source: "pumpfun", signature: "synthetic-invalid", slot: 100, reason: "decode-error", attempts: 3 }]);
  store.recordHistoryGaps([{ source: "pumpfun", signature: "synthetic-expired", slot: 101, reason: "fetch-expired", attempts: 2 }]);
  store.append([event("synthetic-later", 102, 0)]);
  // Idempotent diagnostics on uncertain writes.
  store.recordDecodeFailures([{ source: "pumpfun", signature: "synthetic-invalid", slot: 100, reason: "decode-error", attempts: 3 }]);
  appendFileSync(file + ".decode-failures.jsonl", '{"torn":');
  for (const reader of [store, new FileEventStore(file)]) {
    assert.equal(reader.historyStatus().quarantined, 1);
    assert.equal(reader.historyStatus().unknownExtent, true);
    assert.deepEqual(reader.historyStatus().unknownIntervals, [{ from: 100, to: 101, status: "unknown" }]);
  }
});

test("a replacement pending marker retains incomplete predecessor evidence across restart", t => {
  const file = path(t);
  const store = new FileEventStore(file);
  store.recordPendingBatch([{ source: "pumpfun", signature: "synthetic-pending", slot: 3, reason: "unpersisted-batch" }]);
  const reopened = new FileEventStore(file);
  assert.deepEqual(reopened.historyStatus().unknownIntervals, [{ from: 3, to: 3, status: "unknown" }]);
  reopened.recordPendingBatch([{ source: "pumpfun", signature: "synthetic-new", slot: 5, reason: "unpersisted-batch" }]);
  assert.deepEqual(reopened.historyStatus().unknownIntervals, [{ from: 3, to: 3, status: "unknown" }, { from: 5, to: 5, status: "unknown" }]);
  reopened.clearPendingBatch();
  assert.deepEqual(new FileEventStore(file).historyStatus().unknownIntervals, [{ from: 3, to: 3, status: "unknown" }]);
});
