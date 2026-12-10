import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { RpcTransaction } from "@bark/indexer";
import { startScheduler } from "../src/scheduler.js";
import { FileEventStore } from "../src/store.js";

const tx = (signature: string, slot: number): RpcTransaction => {
  const fixture = {
    synthetic: true,
    signature,
    slot,
    blockTime: 1_700_000_000,
    transaction: { message: { accountKeys: ["fixture-mint"] } },
    meta: { err: null },
  };
  return fixture;
};
const decode = () => [{ mint: "fixture-mint", price: 1, baseSize: 1n, quoteSize: 1n }];

function directory() {
  const root = mkdtempSync(join(tmpdir(), "bark-replay-synthetic-"));
  return { file: join(root, "events.synthetic.jsonl"), cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

/** Gate each poll on a controlled sleep; no network or real provider timing. */
function gate() {
  const wakes: Array<() => void> = [];
  return {
    sleep: () => new Promise<void>((resolve) => { wakes.push(resolve); }),
    async at(count: number) {
      for (let i = 0; i < 100 && wakes.length < count; i++) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      assert.equal(wakes.length, count);
    },
    next() { wakes.at(-1)?.(); },
  };
}

test("AUD-150: configurable decode quarantine stays unknown after a good poll and reopening", async (t) => {
  const { file, cleanup } = directory();
  t.after(cleanup);
  const events = new FileEventStore(file);
  const clock = gate();
  let fetches = 0;
  let attempts = 0;
  const handle = startScheduler({
    store: events,
    source: "pumpfun",
    intervalMs: 10,
    maxDecodeAttempts: 3,
    sleep: clock.sleep,
    fetchBatch: async () => ++fetches === 1 ? [tx("bad", 11)] : [tx("good", 12)],
    decode(record) {
      if (record.signature === "bad") {
        attempts++;
        throw new Error("synthetic unsupported decoder record");
      }
      return decode();
    },
  });

  try {
    await clock.at(1);
    assert.equal(attempts, 3);
    assert.equal(events.size(), 0);
    assert.equal(handle.status().runs, 1);
    assert.equal(handle.status().lastBatch?.unclassified, 1);
    assert.deepEqual(handle.status().history?.unknownIntervals, [{ from: 11, to: 11, status: "unknown" }]);
    assert.equal(handle.status().history?.quarantined, 1);
    // The gap survives even when no event has ever been committed.
    assert.deepEqual(new FileEventStore(file).historyStatus().unknownIntervals, [{ from: 11, to: 11, status: "unknown" }]);

    clock.next();
    await clock.at(2);
    assert.equal(handle.status().lastBatch?.unclassified, 0);
    assert.equal(handle.status().consecutiveFailures, 0);
    assert.equal(events.size(), 1);
    assert.equal(handle.status().history?.status, "unknown");
    assert.deepEqual(handle.status().history?.unknownIntervals, [{ from: 11, to: 11, status: "unknown" }]);
    const reopened = new FileEventStore(file);
    assert.deepEqual(reopened.historyStatus().unknownIntervals, [{ from: 11, to: 11, status: "unknown" }]);
    assert.equal(reopened.historyStatus().quarantined, 1);
    const failures = readFileSync(file + ".decode-failures.jsonl", "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(failures, [{ source: "pumpfun", signature: "bad", slot: 11, reason: "decode-error", attempts: 3 }]);
  } finally { await handle.stop(); }
});

test("AUD-150: invalid attempt counts are rejected before any fetch or decode", (t) => {
  const { file, cleanup } = directory();
  t.after(cleanup);
  let fetches = 0;
  for (const maxDecodeAttempts of [0, -1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => startScheduler({
      store: new FileEventStore(file),
      source: "pumpfun",
      intervalMs: 10,
      maxDecodeAttempts,
      fetchBatch: async () => { fetches++; return []; },
      decode,
    }), RangeError);
  }
  assert.equal(fetches, 0);
});

test("AUD-001/015: stopped failed append is not success; restart retains gap after window advances", async (t) => {
  const { file, cleanup } = directory();
  t.after(cleanup);
  const events = new FileEventStore(file);
  mkdirSync(file);
  const clock = gate();
  const handle = startScheduler({
    store: events,
    source: "pumpfun",
    intervalMs: 10,
    fetchBatch: async () => [tx("lost-window", 20)],
    decode,
    sleep: clock.sleep,
  });
  await clock.at(1);
  assert.equal(handle.status().runs, 0);
  assert.equal(handle.status().failures, 1);
  assert.equal(handle.status().pendingTransactions, 1);
  assert.deepEqual(handle.status().history?.unknownIntervals, [{ from: 20, to: 20, status: "unknown" }]);

  await assert.rejects(handle.stop(), /unpersisted/i);
  assert.equal(handle.status().running, false);
  assert.equal(handle.status().pendingTransactions, 1);
  assert.equal(events.size(), 0);
  rmdirSync(file);

  // The previous writer has exited. History readers and a fresh scheduler cannot mistake
  // this missing transaction for a quiet slot, even if the fetcher's recent window advanced.
  const restarted = new FileEventStore(file);
  assert.deepEqual(restarted.historyStatus().unknownIntervals, [{ from: 20, to: 20, status: "unknown" }]);
  const restartClock = gate();
  const next = startScheduler({
    store: restarted,
    source: "pumpfun",
    intervalMs: 10,
    fetchBatch: async () => [tx("next-window", 21)],
    decode,
    sleep: restartClock.sleep,
  });
  try {
    await restartClock.at(1);
    assert.equal(next.status().pendingTransactions, 0);
    assert.deepEqual(restarted.all().map((event) => event.signature), ["next-window"]);
    assert.deepEqual(next.status().history?.unknownIntervals, [{ from: 20, to: 20, status: "unknown" }]);
    assert.deepEqual(new FileEventStore(file).historyStatus().unknownIntervals, [{ from: 20, to: 20, status: "unknown" }]);
  } finally { await next.stop(); }
});

test("AUD-005/001: an empty poll carrying unresolved identities persists unknown slot evidence", async (t) => {
  const { file, cleanup } = directory();
  t.after(cleanup);
  const events = new FileEventStore(file);
  const clock = gate();
  const handle = startScheduler({
    store: events,
    source: "pumpfun",
    intervalMs: 10,
    fetchBatch: async () => Object.assign([] as RpcTransaction[], {
      historyGaps: [{ signature: "unavailable", slot: 31, reason: "fetch-unavailable" as const, attempts: 1 }],
    }),
    decode,
    sleep: clock.sleep,
  });
  try {
    await clock.at(1);
    assert.equal(handle.status().runs, 1);
    assert.equal(handle.status().pendingTransactions, 0);
    assert.deepEqual(handle.status().history?.unknownIntervals, [{ from: 31, to: 31, status: "unknown" }]);
    assert.deepEqual(new FileEventStore(file).historyStatus().unknownIntervals, [{ from: 31, to: 31, status: "unknown" }]);
  } finally { await handle.stop(); }
});

test("AUD-001: a rejected poll leaves gap evidence before backoff, even if stopped", async (t) => {
  const { file, cleanup } = directory();
  t.after(cleanup);
  const events = new FileEventStore(file);
  const clock = gate();
  const handle = startScheduler({
    store: events,
    source: "pumpfun",
    intervalMs: 10,
    fetchBatch: async () => {
      throw Object.assign(new Error("synthetic unavailable transaction"), {
        historyGaps: [
          { signature: "unavailable", slot: 42, reason: "fetch-unavailable" as const, attempts: 1 },
          { signature: "not-attempted", slot: 43, reason: "fetch-unavailable" as const, attempts: 0 },
        ],
      });
    },
    decode,
    sleep: clock.sleep,
  });
  try {
    await clock.at(1);
    assert.equal(handle.status().failures, 1);
    assert.deepEqual(handle.status().history?.unknownIntervals, [{ from: 42, to: 43, status: "unknown" }]);
  } finally { await handle.stop(); }
  assert.deepEqual(new FileEventStore(file).historyStatus().unknownIntervals, [{ from: 42, to: 43, status: "unknown" }]);
});

test("AUD-001: pending marker removal retries after event persistence without re-decoding or refetching", async (t) => {
  const { file, cleanup } = directory();
  t.after(cleanup);
  class FaultStore extends FileEventStore {
    clears = 0;
    override clearPendingBatch(): void {
      if (++this.clears === 1) throw new Error("synthetic marker removal failed");
      super.clearPendingBatch();
    }
  }
  const events = new FaultStore(file);
  const clock = gate();
  let fetches = 0;
  let decodes = 0;
  const handle = startScheduler({
    store: events,
    source: "pumpfun",
    intervalMs: 10,
    fetchBatch: async () => { fetches++; return [tx("persisted", 51)]; },
    decode: () => { decodes++; return decode(); },
    sleep: clock.sleep,
  });
  try {
    await clock.at(1);
    assert.equal(events.size(), 1);
    assert.equal(handle.status().runs, 0, "marker removal is required before acknowledging work");
    assert.equal(handle.status().pendingTransactions, 1);
    assert.deepEqual(new FileEventStore(file).historyStatus().unknownIntervals, [{ from: 51, to: 51, status: "unknown" }]);
    clock.next();
    await clock.at(2);
    assert.equal(fetches, 1);
    assert.equal(decodes, 1);
    assert.equal(handle.status().runs, 1);
    assert.equal(handle.status().lastBatch?.stored, 1, "preserve original successful append result");
    assert.equal(handle.status().pendingTransactions, 0);
    assert.deepEqual(new FileEventStore(file).historyStatus().unknownIntervals, []);
  } finally { await handle.stop(); }
});
