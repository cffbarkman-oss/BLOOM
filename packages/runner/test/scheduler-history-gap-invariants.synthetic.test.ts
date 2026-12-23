/**
 * Class C4 invariants: history evidence shapes, the gap journal and the scheduler lifecycle.
 *
 * The history half calls src/history.ts directly. It pins which slots, records and gap rows count
 * as evidence, and that a refused or damaged row never looks like "no gaps". Those tests write
 * through the module's own functions, to uniquely named temporary files that the module's
 * own clearPendingMarker removes again.
 *
 * The scheduler half drives startScheduler against an in-memory store that logs every write
 * attempt and fails on request, so a test can state the exact write sequence. Fetches, clock and
 * sleep are injected. Two tests use the scheduler's default timer on purpose: one through mocked
 * timers, one with a delay that is too long to elapse. The real FileEventStore paths are covered by
 * durability.synthetic, scheduler.test and scheduler-stop-backoff.synthetic.
 *
 * "current behaviour" in a title marks an edge that a follow-up may change.
 * Devnet and synthetic data only.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { getEventListeners } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import type { DecodedTrade, RpcTransaction } from "@bark/indexer";
import type { EventEnvelope, EventSource } from "@bark/stream";
import { createLogger, createObservabilityMetrics } from "@bark/telemetry";
import { appendGapJournal, clearPendingMarker, isRecord, isSlot, readGapJournal, readPendingMarker,
  replacePendingMarker, unknownIntervals, type HistoryGap, type HistoryGapReason } from "../src/history.js";
import type { HistoryBatch } from "../src/runner.js";
import type { DecodeFailure, FileEventStore } from "../src/store.js";
import { startScheduler, type SchedulerHandle, type SchedulerOptions, type SchedulerStatus } from "../src/scheduler.js";

const MAX = Number.MAX_SAFE_INTEGER;

/** Values that are never a slot. Each one is wrong for exactly the reason in its label. */
const NOT_SLOTS: ReadonlyArray<readonly [string, unknown]> = [
  ["negative one", -1], ["most negative safe integer", -MAX], ["fraction", 1.5], ["tiny fraction", Number.EPSILON],
  ["NaN", Number.NaN], ["Infinity", Infinity], ["-Infinity", -Infinity], ["past the safe range", MAX + 1],
  ["numeric string", "42"], ["empty string", ""], ["bigint", 42n], ["boxed number", new Number(42)],
  ["one-element array", [42]], ["object with valueOf", { valueOf: () => 42 }], ["true", true], ["null", null],
  ["undefined", undefined],
];

describe("history shape guards", () => {
  test("isSlot accepts every non-negative safe integer and nothing else", () => {
    for (const slot of [0, -0, 1, 432_000, 2 ** 32, MAX - 1, MAX]) assert.equal(isSlot(slot), true, "slot " + slot);
    for (const [label, value] of NOT_SLOTS) assert.equal(isSlot(value), false, label);
  });

  test("isRecord accepts keyed objects and rejects arrays, null, functions and primitives", () => {
    class Row { slot = 1; }
    for (const [label, value] of [
      ["empty object", {}], ["object", { slot: 1 }], ["null prototype", Object.create(null)],
      ["class instance", new Row()], ["array-like object", { length: 0 }],
    ] as const) assert.equal(isRecord(value), true, label);
    for (const [label, value] of [
      ["null", null], ["undefined", undefined], ["empty array", []], ["array of records", [{}]],
      ["proxied array", new Proxy([], {})], ["function", () => ({})], ["class", Row], ["string", "{}"],
      ["number", 0], ["NaN", Number.NaN], ["bigint", 0n], ["boolean", true], ["symbol", Symbol("row")],
    ] as const) assert.equal(isRecord(value), false, label);
  });
});

describe("unknownIntervals", () => {
  test("covers exactly the given slots with maximal sorted intervals", () => {
    // The range crosses from three digits to four, so sorting slots as text would fail here.
    const base = 995;
    for (let mask = 0; mask < 1 << 10; mask += 1) {
      const slots = Array.from({ length: 10 }, (_, bit) => base + bit).filter((slot) => (mask >> (slot - base)) & 1);
      // Reversed and doubled input: neither order nor repetition may change the answer.
      const input = [...slots].reverse().concat(slots);
      const given = [...input];
      const intervals = unknownIntervals(input);
      assert.deepEqual(input, given, "the input is not reordered");
      const covered = intervals.flatMap(({ from, to }) => Array.from({ length: to - from + 1 }, (_, i) => from + i));
      assert.deepEqual(covered, slots, "mask " + mask);
      for (const [index, interval] of intervals.entries()) {
        assert.equal(interval.status, "unknown");
        if (index > 0) assert.ok(interval.from - intervals[index - 1]!.to >= 2, "unmerged neighbours at mask " + mask);
      }
    }
  });

  test("merges at slot zero and at the safe-integer ceiling, and takes a one-shot iterable", () => {
    assert.deepEqual(unknownIntervals([]), []);
    function* once() { yield MAX; yield 1; yield MAX - 1; yield 0; yield 3; }
    assert.deepEqual(unknownIntervals(once()), [
      { from: 0, to: 1, status: "unknown" },
      { from: 3, to: 3, status: "unknown" },
      { from: MAX - 1, to: MAX, status: "unknown" },
    ]);
  });
});

/** A path nothing else uses. The module under test creates the file, and removes it afterwards. */
function evidencePath(t: TestContext): string {
  const path = join(tmpdir(), "bark-gap-invariants-" + randomUUID());
  t.after(() => clearPendingMarker(path));
  return path;
}

const SOURCES: readonly EventSource[] = ["pumpfun", "pumpswap", "bags", "raydium", "meteora", "bark"];
const REASONS: readonly HistoryGapReason[] = ["unpersisted-batch", "fetch-unresolved", "fetch-unavailable",
  "fetch-expired", "decode-error", "conflicting-occurrence"];
const FETCH_GAP: HistoryGap = { source: "pumpfun", signature: "gap", slot: 7, reason: "fetch-unavailable", attempts: 0 };
const DECODE_GAP: HistoryGap = { source: "pumpfun", signature: "bad", slot: 7, reason: "decode-error", attempts: 1 };
const NOTHING = { gaps: [], malformedRows: 0 };

/** Rows that must be refused, each built from an accepted gap by one change. */
const REFUSED: ReadonlyArray<readonly [string, unknown]> = [
  ["null row", null],
  ["array row", [FETCH_GAP]],
  ["string row", "fetch-unavailable"],
  ["missing source", { ...FETCH_GAP, source: undefined }],
  ["unknown source", { ...FETCH_GAP, source: "astrasol" }],
  ["inherited name as source", { ...FETCH_GAP, source: "constructor" }],
  ["missing reason", { ...FETCH_GAP, reason: undefined }],
  ["unknown reason", { ...FETCH_GAP, reason: "fetch-failed" }],
  // An unknown extent is an explicit null. Every other non-slot, undefined included, is refused.
  ...NOT_SLOTS.filter(([, value]) => value !== null)
    .map(([label, value]) => ["slot: " + label, { ...FETCH_GAP, slot: value }] as const),
  ["empty signature", { ...FETCH_GAP, signature: "" }],
  ["null signature", { ...FETCH_GAP, signature: null }],
  ["negative attempts", { ...FETCH_GAP, attempts: -1 }],
  ["fractional attempts", { ...FETCH_GAP, attempts: 0.5 }],
  ["null attempts", { ...FETCH_GAP, attempts: null }],
  ["empty occurrence id", { ...FETCH_GAP, occurrenceId: "" }],
  ["conflict fields not a list", { ...FETCH_GAP, conflictFields: "price" }],
  ["blank conflict field", { ...FETCH_GAP, conflictFields: ["price", ""] }],
  ["decode error without a signature", { ...DECODE_GAP, signature: undefined }],
  ["decode error without a known slot", { ...DECODE_GAP, slot: null }],
  ["decode error without attempts", { ...DECODE_GAP, attempts: undefined }],
  ["decode error after zero attempts", { ...DECODE_GAP, attempts: 0 }],
];

describe("gap journal", () => {
  test("every source and reason survives the journal in append order, with null kept apart from slot zero", (t) => {
    const path = evidencePath(t);
    const gaps = SOURCES.flatMap((source) => REASONS.flatMap((reason) =>
      [null, 0, MAX].filter((slot) => slot !== null || reason !== "decode-error").map((slot): HistoryGap => ({
        source, reason, slot, signature: source + "-" + reason, attempts: 1,
        ...(reason === "conflicting-occurrence" ? { occurrenceId: "id", conflictFields: ["price", "side"] } : {}),
      }))));
    assert.equal(gaps.length, 6 * (5 * 3 + 2));
    appendGapJournal(path, gaps.slice(0, 40));
    appendGapJournal(path, gaps.slice(40));
    assert.deepEqual(readGapJournal(path), { gaps, malformedRows: 0 });
    // Append-only: a retried write adds a duplicate and never replaces a row.
    appendGapJournal(path, gaps.slice(0, 1));
    assert.deepEqual(readGapJournal(path), { gaps: [...gaps, gaps[0]], malformedRows: 0 });
  });

  test("only decode errors require a signature, a known slot and a positive attempt count", (t) => {
    const path = evidencePath(t);
    const minimal = REASONS.filter((reason) => reason !== "decode-error")
      .map((reason): HistoryGap => ({ source: "bark", slot: null, reason }));
    appendGapJournal(path, [...minimal, DECODE_GAP]);
    assert.deepEqual(readGapJournal(path), { gaps: [...minimal, DECODE_GAP], malformedRows: 0 });
    for (const field of ["signature", "slot", "attempts"] as const) {
      const partial: Partial<HistoryGap> = { ...DECODE_GAP };
      delete partial[field];
      assert.throws(() => appendGapJournal(path, [partial as HistoryGap]), /invalid history gap evidence/, field);
    }
  });

  test("one refused row refuses the whole write and leaves earlier evidence as it was", (t) => {
    const journal = evidencePath(t);
    const marker = evidencePath(t);
    const fresh = evidencePath(t);
    appendGapJournal(journal, [FETCH_GAP, DECODE_GAP]);
    replacePendingMarker(marker, [FETCH_GAP]);
    for (const [label, row] of REFUSED) {
      const mixed = [FETCH_GAP, row as HistoryGap];
      assert.throws(() => appendGapJournal(journal, mixed), { message: "invalid history gap evidence" }, label);
      assert.throws(() => replacePendingMarker(marker, mixed), { message: "invalid pending history gap evidence" }, label);
      assert.throws(() => appendGapJournal(fresh, mixed), { message: "invalid history gap evidence" }, label);
    }
    assert.deepEqual(readGapJournal(journal), { gaps: [FETCH_GAP, DECODE_GAP], malformedRows: 0 });
    assert.deepEqual(readPendingMarker(marker), { gaps: [FETCH_GAP], malformedRows: 0 });
    // An empty file would be a damaged marker, so this also proves that no file was created.
    assert.deepEqual(readPendingMarker(fresh), NOTHING);
  });

  test("the pending marker is one replaceable snapshot, and clearing it twice is harmless", (t) => {
    const path = evidencePath(t);
    assert.deepEqual(readPendingMarker(path), NOTHING, "no marker yet");
    replacePendingMarker(path, [FETCH_GAP, DECODE_GAP]);
    replacePendingMarker(path, [DECODE_GAP]);
    assert.deepEqual(readPendingMarker(path), { gaps: [DECODE_GAP], malformedRows: 0 }, "replaced, not appended");
    clearPendingMarker(path);
    clearPendingMarker(path);
    assert.deepEqual(readPendingMarker(path), NOTHING);
    appendGapJournal(path, []);
    assert.deepEqual(readPendingMarker(path), NOTHING, "an empty append creates no file");
  });

  test("damaged or unreadable evidence is counted, never reported as no gaps", (t) => {
    const path = evidencePath(t);
    // A marker line is not a journal row. The complete rows after it stay readable.
    replacePendingMarker(path, [FETCH_GAP]);
    appendGapJournal(path, [DECODE_GAP]);
    assert.deepEqual(readGapJournal(path), { gaps: [DECODE_GAP], malformedRows: 1 });
    assert.deepEqual(readPendingMarker(path), { gaps: [], malformedRows: 1 }, "trailing data voids the snapshot");

    const single = evidencePath(t);
    appendGapJournal(single, [FETCH_GAP]);
    assert.deepEqual(readPendingMarker(single), { gaps: [], malformedRows: 1 }, "a journal row is not a snapshot");

    // A directory exists but cannot be read as a file, unlike a path that does not exist.
    assert.deepEqual(readGapJournal(tmpdir()), { gaps: [], malformedRows: 1 });
    assert.deepEqual(readPendingMarker(tmpdir()), { gaps: [], malformedRows: 1 });
    assert.deepEqual(readGapJournal(evidencePath(t)), NOTHING);
  });

  test("current behaviour: a hole in conflictFields is written, then read back as a malformed row", (t) => {
    // Array.prototype.every skips holes, and JSON turns a hole into null. The damage is counted
    // on read, so it fails closed. The writer could refuse the row instead.
    const path = evidencePath(t);
    const holed = { ...FETCH_GAP, conflictFields: new Array<string>(1) };
    appendGapJournal(path, [holed, DECODE_GAP]);
    assert.deepEqual(readGapJournal(path), { gaps: [DECODE_GAP], malformedRows: 1 });
  });
});

type WriteStep = "pending" | "gaps" | "failures" | "append" | "clear";
type StoreSurface = Pick<FileEventStore, "append" | "recordDecodeFailures" | "recordHistoryGaps"
  | "recordPendingBatch" | "clearPendingBatch" | "historyStatus">;

/**
 * The store methods startScheduler uses, in memory. `trace` logs every write attempt, as "step:ids"
 * on success and as "step!" on an injected fault. As in FileEventStore, an empty
 * gap or failure list is not a write, and a repeated event id counts as a duplicate.
 */
function memoryStore() {
  const trace: string[] = [];
  /** Each entry makes the next attempt of that step fail once. */
  const faults: WriteStep[] = [];
  const events = new Map<string, EventEnvelope>();
  const gaps: HistoryGap[] = [];
  const failures: DecodeFailure[] = [];
  let pending: readonly HistoryGap[] = [];
  const attempt = (step: WriteStep, ids: readonly (string | undefined)[], write: () => void): void => {
    const fault = faults.indexOf(step);
    if (fault >= 0) {
      faults.splice(fault, 1);
      trace.push(step + "!");
      throw Object.assign(new Error("synthetic store fault"), { code: "ENOSPC" });
    }
    write();
    trace.push(step + ":" + ids.map((id) => id ?? "?").join(","));
  };
  const surface: StoreSurface = {
    recordPendingBatch: (rows) => attempt("pending", rows.map((row) => row.signature), () => { pending = [...rows]; }),
    recordHistoryGaps: (rows) => {
      if (rows.length > 0) attempt("gaps", rows.map((row) => row.signature), () => { gaps.push(...rows); });
    },
    recordDecodeFailures: (rows) => {
      if (rows.length > 0) attempt("failures", rows.map((row) => row.signature), () => { failures.push(...rows); });
    },
    append: (incoming) => {
      let added = 0;
      attempt("append", incoming.map((event) => event.signature), () => {
        for (const event of incoming) {
          if (events.has(event.id)) continue;
          events.set(event.id, event);
          added += 1;
        }
      });
      return { added, duplicates: incoming.length - added };
    },
    clearPendingBatch: () => attempt("clear", [], () => { pending = []; }),
    historyStatus: (additional = []) => {
      const evidence = [...gaps, ...failures, ...pending, ...additional];
      return {
        status: "unknown", finality: "unverified",
        unknownIntervals: unknownIntervals(evidence.flatMap((gap) => gap.slot === null ? [] : [gap.slot])),
        unknownExtent: evidence.some((gap) => gap.slot === null),
        malformedRows: 0, conflicts: 0,
        quarantined: new Set(failures.map((row) => row.signature)).size,
        orderingUncertain: false,
      };
    },
  };
  return {
    trace, faults, gaps, failures,
    stored: () => [...events.values()].map((event) => event.signature),
    store: surface as unknown as FileEventStore,
  };
}

const START = 1_700_000_000_000;
const MINT = "SyntheticMint";

function tx(signature: string, slot: number, change: Partial<RpcTransaction> = {}): RpcTransaction {
  return {
    signature, slot, blockTime: 1_700_000_000,
    transaction: { message: { accountKeys: [MINT] } }, meta: { err: null }, ...change,
  };
}

const trade = (): DecodedTrade[] => [{ mint: MINT, price: 2, baseSize: 10n, quoteSize: 20n }];

/** Throws for signatures that start with "bad", and logs every call. */
function tradesUnlessBad(calls: string[] = []) {
  return (record: RpcTransaction): DecodedTrade[] => {
    calls.push(record.signature);
    if (record.signature.startsWith("bad")) throw new Error("synthetic unsupported record");
    return trade();
  };
}

const outage = () => Object.assign(new Error("synthetic outage"), { code: "EIO" });

/** One macrotask: every microtask queued before it has run. */
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Runs the scheduler with a manual sleep. Each wake() performs exactly one more cycle. */
function rig(t: TestContext, options: Partial<SchedulerOptions> & Pick<SchedulerOptions, "fetchBatch">) {
  const memory = memoryStore();
  const clock = { now: START };
  const delays: number[] = [];
  let wakeCurrent: (() => void) | null = null;
  const handle = startScheduler({
    store: memory.store,
    decode: tradesUnlessBad(),
    source: "pumpfun",
    intervalMs: 1_000,
    now: () => clock.now,
    sleep: (ms) => {
      delays.push(ms);
      return new Promise<void>((resolve) => {
        wakeCurrent = () => { wakeCurrent = null; clock.now += ms; resolve(); };
      });
    },
    logger: createLogger("scheduler", { sink: () => {}, salt: "synthetic" }),
    metrics: createObservabilityMetrics(),
    ...options,
  });
  // Never wait in cleanup: a hung loop must fail its own test, not the run.
  t.after(() => { void handle.stop(AbortSignal.abort()).catch(() => {}); });
  return {
    ...memory, handle, clock, delays,
    /** End the current sleep and let the next cycle reach its own sleep. */
    async wake(): Promise<void> {
      assert.ok(wakeCurrent, "the loop is not sleeping");
      wakeCurrent();
      await turn();
    },
  };
}

/** Delivers each scripted batch once, then empty polls. A function entry may throw or resolve. */
function scripted(...script: Array<HistoryBatch | (() => HistoryBatch)>) {
  const state = { fetches: 0 };
  return {
    state,
    fetchBatch: async (): Promise<HistoryBatch> => {
      const step = script[state.fetches];
      state.fetches += 1;
      return typeof step === "function" ? step() : step ?? [];
    },
  };
}

const counts = (status: SchedulerStatus) =>
  [status.runs, status.failures, status.consecutiveFailures, status.nextDelayMs, status.lastError];

describe("scheduler batches and status", () => {
  test("one script always gives the same writes and status", { timeout: 5_000 }, async (t) => {
    const run = async () => {
      const r = rig(t, scripted(
        [tx("a", 10), tx("b", 11)],
        [],
        [tx("a", 10), tx("err", 12, { meta: { err: "reverted" } }), tx("untimed", 13, { blockTime: null }),
          tx("bare", 14, { meta: null }), tx("bad", 15), tx("c", 16)],
      ));
      const seen: SchedulerStatus[] = [];
      await turn();
      seen.push(r.handle.status());
      await r.wake();
      seen.push(r.handle.status());
      await r.wake();
      seen.push(r.handle.status());
      await r.handle.stop();
      return { r, seen };
    };
    const { r, seen } = await run();
    assert.deepEqual(r.trace, [
      "pending:a,b", "append:a,b", "clear:",
      // The empty poll writes nothing at all.
      "pending:a,err,untimed,bare,bad,c", "failures:bad", "append:a,c", "clear:",
    ]);
    assert.deepEqual(r.stored(), ["a", "b", "c"]);
    assert.deepEqual(seen.map(counts), [[1, 0, 0, 1_000, null], [2, 0, 0, 1_000, null], [3, 0, 0, 1_000, null]]);
    assert.deepEqual(seen.map((status) => [status.lastRunAt! - START, status.lastSuccessAt! - START]),
      [[0, 0], [1_000, 1_000], [2_000, 2_000]]);

    const first = { seen: 2, indexed: 2, failed: 0, unclassified: 0, unclassifiedReasons: {}, deduped: 0,
      stored: 2, duplicates: 0, unverifiedMint: 0, versions: {} };
    assert.deepEqual(seen[0]!.lastBatch, first);
    assert.deepEqual(seen[1]!.lastBatch, first, "an empty poll keeps the last batch that had work");
    assert.deepEqual(seen[2]!.lastBatch, {
      seen: 6, indexed: 2, failed: 1, unclassified: 3,
      unclassifiedReasons: { "missing-block-time": 1, "missing-metadata": 1, "decode-error": 1 },
      deduped: 0, stored: 1, duplicates: 1, unverifiedMint: 0, versions: {},
    });

    const again = await run();
    assert.deepEqual(again.r.trace, r.trace);
    assert.deepEqual(again.seen, seen);
  });

  test("a batch counts as unknown history until its last write, and snapshots do not change later", { timeout: 5_000 }, async (t) => {
    let handle: SchedulerHandle | undefined;
    const during: SchedulerStatus[] = [];
    const source = scripted([], [tx("a", 20), tx("b", 21)]);
    const r = rig(t, {
      ...source,
      decode: () => { during.push(handle!.status()); return trade(); },
    });
    handle = r.handle;
    const idle = handle.status();
    const idleCopy = structuredClone(idle);
    assert.deepEqual([idle.running, idle.loopFailed, idle.runs, idle.lastRunAt, idle.lastSuccessAt, idle.lastBatch],
      [true, false, 0, null, null, null]);
    await turn();
    await r.wake();

    assert.equal(during.length, 2);
    for (const status of during) {
      assert.equal(status.pendingTransactions, 2);
      assert.deepEqual(status.history?.unknownIntervals, [{ from: 20, to: 21, status: "unknown" }]);
      assert.equal(status.runs, 1, "the batch in progress is not a run yet");
      assert.equal(status.lastBatch, null);
    }
    const done = handle.status();
    assert.equal(done.pendingTransactions, 0);
    assert.deepEqual(done.history?.unknownIntervals, []);
    assert.equal(done.history?.status, "unknown", "stored rows never prove complete coverage");
    assert.equal(done.runs, 2);
    assert.deepEqual(idle, idleCopy, "an earlier snapshot is not live");
    await handle.stop();
  });

  test("the decoder is retried up to its limit, then only that record is quarantined", { timeout: 5_000 }, async (t) => {
    const attempts = new Map<string, number>();
    const errors: unknown[] = [];
    const r = rig(t, {
      ...scripted([tx("ok", 30), tx("third-time", 31), tx("never", 32), tx("after", 33)]),
      maxDecodeAttempts: 3,
      onError: (error) => { errors.push(error); },
      decode: (record) => {
        const attempt = (attempts.get(record.signature) ?? 0) + 1;
        attempts.set(record.signature, attempt);
        if (record.signature === "never" || (record.signature === "third-time" && attempt < 3)) throw outage();
        return trade();
      },
    });
    await turn();
    assert.deepEqual([...attempts], [["ok", 1], ["third-time", 3], ["never", 3], ["after", 1]]);
    assert.deepEqual(r.stored(), ["ok", "third-time", "after"]);
    assert.deepEqual(r.failures, [{ source: "pumpfun", signature: "never", slot: 32, reason: "decode-error", attempts: 3 }]);
    const status = r.handle.status();
    assert.deepEqual(counts(status), [1, 0, 0, 1_000, null], "a quarantined record is not a failed cycle");
    assert.equal(status.history?.quarantined, 1);
    assert.deepEqual(status.history?.unknownIntervals, [{ from: 32, to: 32, status: "unknown" }]);
    assert.deepEqual(errors, []);
    await r.handle.stop();
  });
});

describe("scheduler fault isolation", () => {
  /** One batch that needs all five writes, in the order the loop performs them. */
  const STEPS: readonly WriteStep[] = ["pending", "gaps", "failures", "append", "clear"];
  const WRITES = ["pending:ok,bad,lost", "gaps:lost", "failures:bad", "append:ok", "clear:"];
  const cases: ReadonlyArray<readonly WriteStep[]> = [...STEPS.map((step) => [step]), STEPS];
  for (const faults of cases) {
    test("a fault at " + faults.join(" + ") + " resumes there and repeats no completed write", { timeout: 5_000 }, async (t) => {
      const calls: string[] = [];
      const source = scripted(Object.assign([tx("ok", 40), tx("bad", 41)], {
        historyGaps: [{ signature: "lost", slot: 42, reason: "fetch-expired" as const, attempts: 2 }],
      }));
      const r = rig(t, { ...source, decode: tradesUnlessBad(calls) });
      // The first fetch is still pending, so the faults are in place before the first write.
      r.faults.push(...faults);
      await turn();
      for (let failed = 1; failed <= faults.length; failed += 1) {
        const status = r.handle.status();
        assert.deepEqual(counts(status), [0, failed, failed, Math.min(1_000 * 2 ** failed, 30_000), "ENOSPC"]);
        assert.equal(status.pendingTransactions, 2);
        assert.deepEqual(status.history?.unknownIntervals, [{ from: 40, to: 42, status: "unknown" }],
          "unfinished work stays visible during the backoff");
        await r.wake();
      }
      assert.deepEqual(r.trace, WRITES.flatMap((write, index) =>
        faults.includes(STEPS[index]!) ? [STEPS[index] + "!", write] : [write]));
      assert.equal(source.state.fetches, 1, "the delivered batch is retried, not fetched again");
      assert.deepEqual(calls, ["ok", "bad", "bad"], "write retries never run the decoder again");
      const status = r.handle.status();
      assert.deepEqual(counts(status), [1, faults.length, 0, 1_000, null]);
      assert.equal(status.pendingTransactions, 0);
      assert.deepEqual(status.history?.unknownIntervals, [{ from: 41, to: 42, status: "unknown" }],
        "the stored slot is resolved and the two real gaps remain");
      await r.handle.stop();
    });
  }

  test("a logger and metrics that throw or reject change neither writes nor counters", { timeout: 5_000 }, async (t) => {
    const observers: Array<() => unknown> = [
      () => { throw new Error("synthetic observer fault"); },
      () => Promise.reject(new Error("synthetic observer fault")),
    ];
    for (const observer of observers) {
      let observed = 0;
      const hostile = () => { observed += 1; return observer() as void; };
      const r = rig(t, {
        ...scripted(() => { throw outage(); }, [tx("a", 50)]),
        logger: { log: hostile },
        metrics: { ...createObservabilityMetrics(), pipeline: hostile },
      });
      await turn();
      assert.deepEqual(counts(r.handle.status()), [0, 1, 1, 2_000, "EIO"]);
      const onFailure = observed;
      assert.equal(onFailure, 2, "one metric and one log line for the failed cycle");
      await r.wake();
      assert.ok(observed > onFailure, "the successful cycle was observed too");
      assert.deepEqual(counts(r.handle.status()), [1, 1, 0, 1_000, null]);
      assert.deepEqual(r.trace, ["gaps:?", "pending:a", "append:a", "clear:"]);
      await r.handle.stop();
    }
  });

  test("a clock fault after the last write fails the cycle but repeats no write", { timeout: 5_000 }, async (t) => {
    let reads = 0;
    const source = scripted([tx("a", 60)], [tx("b", 61)]);
    const r = rig(t, {
      ...source,
      // Read once when a cycle starts and once when it succeeds. Only the second read fails.
      now: () => { reads += 1; if (reads === 2) throw new Error("synthetic clock fault"); return START + reads; },
    });
    await turn();
    // The finished batch counts as a run, and the clock fault counts as a failure of the same cycle.
    assert.deepEqual(counts(r.handle.status()), [1, 1, 1, 2_000, "internal"]);
    assert.equal(r.handle.status().lastSuccessAt, null);
    assert.equal(r.handle.status().pendingTransactions, 0);
    await r.wake();
    assert.equal(source.state.fetches, 2);
    assert.deepEqual(r.trace, ["pending:a", "append:a", "clear:", "pending:b", "append:b", "clear:"]);
    assert.deepEqual(counts(r.handle.status()), [2, 1, 0, 1_000, null]);
    assert.equal(r.handle.status().lastSuccessAt, START + 4);
    await r.handle.stop();
  });

  test("a fetcher that resolves to null fails that cycle, then the next poll recovers", { timeout: 5_000 }, async (t) => {
    const source = scripted(() => null as unknown as HistoryBatch, [tx("a", 70)]);
    const r = rig(t, source);
    await turn();
    assert.deepEqual(counts(r.handle.status()), [0, 1, 1, 2_000, "internal"]);
    assert.deepEqual(r.trace, []);
    await r.wake();
    assert.equal(source.state.fetches, 2);
    assert.deepEqual(r.stored(), ["a"]);
    assert.deepEqual(counts(r.handle.status()), [1, 1, 0, 1_000, null]);
    await r.handle.stop();
  });

  test("current behaviour: a fetcher that resolves to undefined is never polled again", { timeout: 5_000 }, async (t) => {
    // The loop retains any delivery that is not null. So undefined is kept as a batch that
    // the loop can never write. It keeps failing visibly and stores nothing, but it cannot recover.
    const source = scripted(() => undefined as unknown as HistoryBatch, [tx("a", 71)]);
    const r = rig(t, source);
    await turn();
    for (let cycle = 0; cycle < 3; cycle += 1) await r.wake();
    assert.equal(source.state.fetches, 1);
    assert.deepEqual(counts(r.handle.status()), [0, 4, 4, 16_000, "internal"]);
    assert.equal(r.handle.status().running, true);
    assert.equal(r.handle.status().lastSuccessAt, null);
    assert.equal(r.handle.status().pendingTransactions, 0);
    assert.deepEqual(r.trace, []);
    await r.handle.stop();
  });

  test("current behaviour: a fetcher that resolves to a plain object makes status() throw and stop() reject", { timeout: 5_000 }, async (t) => {
    // Nothing is written and the shutdown fails closed. A health endpoint gets an exception.
    const source = scripted(() => ({}) as unknown as HistoryBatch);
    const r = rig(t, source);
    await turn();
    assert.throws(() => r.handle.status(), TypeError);
    assert.deepEqual(r.delays, [2_000], "the loop itself is still backing off");
    await assert.rejects(r.handle.stop(), { message: "indexer stopped with unpersisted history evidence" });
    assert.equal(source.state.fetches, 1);
    assert.deepEqual(r.trace, []);
  });
});

describe("scheduler stop", () => {
  test("repeated stop() calls after a clean stop resolve and change nothing", { timeout: 5_000 }, async (t) => {
    const source = scripted([tx("a", 80)], () => { throw outage(); });
    const r = rig(t, source);
    await turn();
    await r.wake();
    await r.handle.stop();
    const stopped = r.handle.status();
    const trace = [...r.trace];
    assert.equal(stopped.running, false);
    assert.equal(stopped.loopFailed, false);
    assert.deepEqual(counts(stopped), [1, 1, 1, 2_000, "EIO"], "stopping does not erase the last failure");

    r.clock.now += 60_000;
    assert.equal(await r.handle.stop(), undefined);
    await Promise.all([r.handle.stop(), r.handle.stop(AbortSignal.abort()), r.handle.stop()]);
    // Ending the abandoned sleep must not revive the loop either.
    await r.wake();
    assert.deepEqual(r.handle.status(), stopped);
    assert.deepEqual(r.trace, trace);
    assert.equal(source.state.fetches, 2);
    assert.deepEqual(r.delays, [1_000, 2_000]);
  });

  test("stop() keeps rejecting for an unwritten batch and writes its marker exactly once", { timeout: 5_000 }, async (t) => {
    const source = scripted([tx("a", 81), tx("b", 82)]);
    const r = rig(t, source);
    r.faults.push("pending", "pending");
    await turn();
    await assert.rejects(r.handle.stop(), { message: "indexer stopped with unpersisted history evidence" });
    assert.deepEqual(r.trace, ["pending!", "pending!"]);
    // The store works again: the marker lands, but the batch itself was still never stored.
    for (let call = 0; call < 3; call += 1) {
      await assert.rejects(r.handle.stop(), { message: "indexer stopped with unpersisted history" });
      assert.deepEqual(r.trace, ["pending!", "pending!", "pending:a,b"]);
    }
    const status = r.handle.status();
    assert.equal(status.running, false);
    assert.equal(status.pendingTransactions, 2);
    assert.deepEqual(status.history?.unknownIntervals, [{ from: 81, to: 82, status: "unknown" }]);
    assert.deepEqual(r.stored(), []);
    assert.equal(source.state.fetches, 1);
  });

  test("stop() resolves after writing a rejected poll's gap evidence exactly once", { timeout: 5_000 }, async (t) => {
    const source = scripted(() => {
      throw Object.assign(outage(), { historyGaps: [{ signature: "lost", slot: 83, reason: "fetch-unavailable" }] });
    });
    const r = rig(t, source);
    r.faults.push("gaps", "gaps");
    await turn();
    assert.equal(r.handle.status().lastError, "EIO", "the provider failure is reported, not the store fault behind it");
    await assert.rejects(r.handle.stop(), { message: "indexer stopped with unpersisted history evidence" });
    await r.handle.stop();
    await r.handle.stop();
    assert.deepEqual(r.trace, ["gaps!", "gaps!", "gaps:lost"]);
    assert.deepEqual(r.gaps, [{ source: "pumpfun", signature: "lost", slot: 83, reason: "fetch-unavailable" }]);
    assert.deepEqual(r.handle.status().history?.unknownIntervals, [{ from: 83, to: 83, status: "unknown" }]);
  });
});

describe("scheduler timers and listeners", () => {
  test("the default timer polls exactly at the interval, never after stop()", { timeout: 5_000 }, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const source = scripted([tx("a", 90)], () => { throw outage(); });
    const r = rig(t, { ...source, sleep: undefined });
    const advance = async (ms: number): Promise<number> => {
      t.mock.timers.tick(ms);
      await turn();
      return source.state.fetches;
    };
    await turn();
    assert.equal(source.state.fetches, 1);
    assert.equal(await advance(999), 1, "one millisecond early");
    assert.equal(await advance(1), 2, "exactly one interval");
    // That poll failed, so the next delay is the doubled one.
    assert.equal(await advance(1_999), 2);
    assert.equal(await advance(1), 3);
    await r.handle.stop();
    assert.equal(await advance(60_000), 3, "no poll after stop()");
  });

  test("stop() releases the armed timer, in an interval or a backoff", { timeout: 5_000 }, async (t) => {
    // Real timers, observed through a spy: a leaked one is released again after the test, so a
    // regression fails here instead of keeping the test process alive for the whole delay.
    const spy = t.mock.method(globalThis, "setTimeout");
    t.after(() => { for (const call of spy.mock.calls) clearTimeout(call.result); });
    const armed = () => process.getActiveResourcesInfo().filter((kind) => kind === "Timeout").length;
    for (const fetchBatch of [async () => [], async () => { throw outage(); }]) {
      const before = armed();
      // The longest valid delay: the timer cannot fire, so only stop() can release it.
      const r = rig(t, { fetchBatch, sleep: undefined, intervalMs: 2_147_483_647 });
      await turn();
      assert.equal(r.handle.status().runs + r.handle.status().failures, 1);
      assert.equal(armed(), before + 1, "exactly one timer while waiting");
      await r.handle.stop();
      assert.equal(armed(), before, "no timer is left to keep the process alive");
    }
  });

  test("every fetch shares one signal, and no cycle leaks a listener", { timeout: 5_000 }, async (t) => {
    const signals = new Set<AbortSignal>();
    const atFetch: number[] = [];
    const r = rig(t, {
      fetchBatch: async (signal) => {
        signals.add(signal);
        atFetch.push(getEventListeners(signal, "abort").length);
        return [];
      },
    });
    await turn();
    for (let cycle = 0; cycle < 30; cycle += 1) await r.wake();
    assert.equal(signals.size, 1);
    assert.deepEqual(atFetch, new Array<number>(31).fill(0), "the previous sleep removed its listener");
    const [signal] = signals;
    assert.equal(getEventListeners(signal!, "abort").length, 1, "the current sleep holds one");
    await r.handle.stop();
    assert.equal(signal!.aborted, true);
    assert.equal(getEventListeners(signal!, "abort").length, 0);
  });
});
