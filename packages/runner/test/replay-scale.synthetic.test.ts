import assert from "node:assert/strict";
import fs, { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { EventEnvelope } from "@bark/stream";
import { FileEventStore } from "../src/store.js";

function journal(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-scale-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "events.synthetic.jsonl");
}

function event(signature: string, slot: number): EventEnvelope & { synthetic: true } {
  return {
    synthetic: true, id: signature + ":pumpfun:trade:0", signature,
    kind: "trade", source: "pumpfun", index: 0, slot, blockTime: 1_700_000_000 + slot,
    mint: "synthetic-replay-mint", payload: { price: 1, baseSize: 9_007_199_254_740_993n, quoteSize: 1n },
  };
}

function line(record: unknown): string {
  return JSON.stringify(record, (_key, value) => typeof value === "bigint" ? value.toString() : value) + "\n";
}

test("replay loads and recovers in chunks across UTF-8 and record boundaries", t => {
  const path = journal(t);
  const first = event("synthetic-first", 1);
  const other = { ...event("synthetic-wide", 2), payload: { ...first.payload as object, note: "雪".repeat(800_000) } };
  const enriched = { ...first, transactionIndex: 3 };
  const next = event("synthetic-next", 4);
  const content = line(first) + line(other) + line(enriched) + line({ ...other, slot: 3 }) + '{"synthetic":';
  writeFileSync(path, content);
  const originalRead = fs.readSync;
  const originalReadFile = fs.readFileSync;
  let reads = 0;
  const whole = t.mock.method(fs, "readFileSync", ((...args: Parameters<typeof fs.readFileSync>) => {
    assert.notEqual(args[0], path, "replay must not read the entire journal into a buffer");
    return originalReadFile(...args);
  }) as typeof fs.readFileSync);
  const chunks = t.mock.method(fs, "readSync", ((fd: number, buffer: Buffer, offset: number, length: number, position: number | null) => {
    reads++;
    assert.ok(typeof length === "number" && length <= 1024 * 1024, "bounded replay read");
    // Short reads deliberately cross record and UTF-8 boundaries, including a multi-chunk row.
    return originalRead(fd, buffer, offset, Math.min(length, 32_771), position);
  }) as typeof fs.readSync);
  syncBuiltinESMExports();
  try {
    const store = new FileEventStore(path);
    assert.ok(reads > 10);
    assert.deepEqual(store.all(), [enriched, other]);
    assert.equal(store.historyStatus().malformedRows, 1);
    assert.equal(store.historyStatus().conflicts, 1);
    assert.equal(store.historyStatus().unknownExtent, true);
    assert.deepEqual(store.historyStatus().unknownIntervals, [{ from: 2, to: 3, status: "unknown" }]);
    const before = reads;
    assert.deepEqual(store.append([next]), { added: 1, duplicates: 0 });
    assert.ok(reads > before, "uncertain writer recovery also reads in chunks");
    const reopened = new FileEventStore(path);
    assert.deepEqual(store.all(), [enriched, other, next]);
    assert.deepEqual(reopened.all(), store.all());
    assert.deepEqual(reopened.historyStatus(), store.historyStatus());
    assert.deepEqual(reopened.tradeHistoryPage(undefined, 10), store.tradeHistoryPage(undefined, 10));
    assert.equal(reopened.lastAppendedAt(), store.lastAppendedAt());
  } finally {
    whole.mock.restore();
    chunks.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(readFileSync(path, "utf8"), content + "\n" + line(next));
});

test("replay rejects a changing image before healing an uncertain tail", t => {
  const path = journal(t);
  const first = event("synthetic-first", 1);
  const next = event("synthetic-next", 2);
  const content = line(first) + '{"synthetic":';
  writeFileSync(path, content);
  const store = new FileEventStore(path);
  const originalRead = fs.readSync;
  const originalReadFile = fs.readFileSync;
  // Exercise the same race against either a chunked reader or a whole-file reader.
  const wholeRace = t.mock.method(fs, "readFileSync", ((...args: Parameters<typeof fs.readFileSync>) => {
    const value = originalReadFile(...args);
    if (args[0] === path) appendFileSync(path, "true}");
    return value;
  }) as typeof fs.readFileSync);
  const race = t.mock.method(fs, "readSync", ((...args: Parameters<typeof fs.readSync>) => {
    const count = originalRead(...args);
    // An unexpected external change to the captured journal image cannot be acknowledged.
    appendFileSync(path, "true}");
    return count;
  }) as typeof fs.readSync);
  syncBuiltinESMExports();
  try {
    assert.throws(() => store.append([next]), /changed during replay/);
  } finally {
    race.mock.restore();
    wholeRace.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(readFileSync(path, "utf8"), content + "true}", "failed replay may not write a repair separator");
  assert.deepEqual(store.all(), [first], "keep the previously observed view");
  assert.equal(store.healthState(), "degraded");
  assert.deepEqual(store.append([next]), { added: 1, duplicates: 0 });
  const reopened = new FileEventStore(path);
  assert.deepEqual(reopened.all(), [first, next]);
  assert.equal(reopened.historyStatus().malformedRows, 1);
});
