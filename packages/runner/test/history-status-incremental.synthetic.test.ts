/**
 * `historyStatus()` keeps parsed gap rows between calls. These tests compare it with a reference
 * that reads everything again on every call, over seeded random histories and named file changes:
 * appended, torn, completed, rewritten at the same size, truncated, replaced, removed, unreadable.
 * All events, signatures and gap rows are synthetic.
 */
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, truncateSync,
  writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import type { EventEnvelope } from "@bark/stream";
import { GapJournalReader, foldGaps, mergeIntervals, readGapJournal, readPendingMarker, unknownIntervals,
  type HistoryGap, type HistoryStatus } from "../src/history.js";
import { FileEventStore } from "../src/store.js";

const STATUS_OPERATION = "history_status";

function random(seed: number): (below: number) => number {
  let state = seed;
  return below => {
    state = state + 0x6d2b79f5 | 0; // mulberry32
    let mixed = Math.imul(state ^ state >>> 15, 1 | state);
    mixed = mixed + Math.imul(mixed ^ mixed >>> 7, 61 | mixed) ^ mixed;
    return Math.floor(((mixed ^ mixed >>> 14) >>> 0) / 4_294_967_296 * below);
  };
}

function directory(t: TestContext): string {
  const path = mkdtempSync(join(tmpdir(), "history-status-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

interface ViewFacts {
  events: EventEnvelope[];
  problemSlots: Set<number>;
  conflictingOccurrences: Set<string>;
  malformedRows: number;
  malformedExtent: boolean;
}

/** The plain computation: parse every sidecar row and look at every event. */
function reference(store: FileEventStore, path: string, additional: readonly HistoryGap[]): HistoryStatus {
  store.size(); // refresh the view exactly as historyStatus() does
  const { view, stale } = store as unknown as { view: ViewFacts; stale: boolean };
  const slots = new Set(view.problemSlots);
  const conflicts = new Set(view.conflictingOccurrences);
  const quarantined = new Set<string>();
  let malformedRows = view.malformedRows;
  let unknownExtent = stale || view.malformedExtent;
  for (const item of [readGapJournal(path + ".decode-failures.jsonl"), readGapJournal(path + ".history-gaps.jsonl"),
    readPendingMarker(path + ".pending.json"), { gaps: additional, malformedRows: 0 }]) {
    malformedRows += item.malformedRows;
    if (item.malformedRows > 0) unknownExtent = true;
    for (const gap of item.gaps) {
      if (gap.slot === null) unknownExtent = true;
      else slots.add(gap.slot);
      if (gap.reason === "decode-error") quarantined.add(JSON.stringify([gap.source, gap.signature]));
      if (gap.reason === "conflicting-occurrence") {
        conflicts.add(gap.occurrenceId ?? JSON.stringify([gap.source, gap.signature]));
      }
    }
  }
  return { status: "unknown", finality: "unverified", unknownIntervals: unknownIntervals(slots), unknownExtent,
    malformedRows, conflicts: conflicts.size, quarantined: quarantined.size,
    orderingUncertain: view.events.some(event => event.transactionIndex === undefined) };
}

const gap = (slot: number | null, signature: string, extra: Partial<HistoryGap> = {}): HistoryGap =>
  ({ source: "pumpfun", signature, slot, reason: "fetch-unavailable", attempts: 1, ...extra });
const row = (value: HistoryGap): string => JSON.stringify(value) + "\n";

/** Let the filesystem clock tick, so that the next write must get a new timestamp. */
const tick = (): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); };

/** Make every file look old, so that an unchanged stamp is trusted without a read. */
function settledClock(t: TestContext): void {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 60_000 });
}

/** Mutate a file between the reader's first look at it and its read of the rows. */
function duringNextRead(t: TestContext, change: () => void): void {
  const original = Buffer.allocUnsafe;
  let pending = true;
  t.mock.method(Buffer, "allocUnsafe", (size: number) => {
    if (pending) { pending = false; change(); }
    return original(size);
  });
}

describe("historyStatus equals a full reread", () => {
  for (const settled of [false, true]) for (const seed of [11, 4_242, 90_001]) {
    test(`random history, seed ${seed}, ${settled ? "settled" : "just written"} files`, t => {
      if (settled) settledClock(t);
      const next = random(seed);
      const path = join(directory(t), "events.jsonl");
      const poisoned: unknown[] = [];
      const expectedPoisoned: unknown[] = [];
      const store = new FileEventStore(path, { logger: { log(_level: string, event: string, fields: { operation?: string }) {
        if (event === "store.poisoned" && fields.operation === STATUS_OPERATION) poisoned.push(fields);
      } } as never });
      let sidecarMalformed = 0;
      let written = 0;
      const files = [".history-gaps.jsonl", ".decode-failures.jsonl"].map(suffix => path + suffix);
      const read = (file: string): string => { try { return readFileSync(file, "utf8"); } catch { return ""; } };
      const someGap = (): HistoryGap => {
        const signature = "sig-é-" + next(60);
        const kind = next(6);
        // A decode failure always has a slot; the store refuses one without.
        return gap(kind !== 0 && next(25) === 0 ? null : 1_000 + next(400), signature, kind === 0 ? { reason: "decode-error" }
          : kind === 1 ? { reason: "conflicting-occurrence", occurrenceId: "occurrence-" + next(40) }
          : kind === 2 ? { reason: "conflicting-occurrence" } : {});
      };
      const someEvent = (index: number, position: boolean): EventEnvelope => ({
        id: `event-${index}:pumpfun:trade:0`, signature: "event-" + index, source: "pumpfun", kind: "trade", slot: 5_000 + index,
        index: 0, blockTime: 1_700_000_000 + index, mint: "mint-" + index % 3,
        ...(position ? { transactionIndex: index % 7 } : {}),
        payload: { mint: "mint-" + index % 3, side: "buy", price: 1, baseSize: 1n, quoteSize: 1n, trader: "trader" },
      } as unknown as EventEnvelope);
      const damaged = ["{\n", "null\n", "\n", "  \n", "\uFEFF" + row(gap(1, "bom")), "{\"source\":\"pumpfun\"}\n",
        JSON.stringify(gap(1_999, "whole row, no newline")), "{\"source\":\"pump", "é"];

      for (let round = 0; round < 150; round++) {
        const file = files[next(4) === 0 ? 1 : 0]!;
        const text = read(file);
        const gaps = Array.from({ length: 1 + next(4) }, someGap);
        switch (next(18)) {
          case 0: case 1: case 2: store.recordHistoryGaps(gaps); break;
          case 3: store.recordDecodeFailures([{ source: "pumpfun", signature: "decode-" + next(20), slot: 1_200 + next(9),
            reason: "decode-error", attempts: 2 }]); break;
          case 4: store.recordPendingBatch(gaps); break;
          case 5: store.clearPendingBatch(); break;
          case 6: writeFileSync(path + ".pending.json", ["{", "[]", "{}", "[{}]"][next(4)]!); break;
          case 7: case 8: appendFileSync(file, damaged[next(damaged.length)]!); break;
          // Same size, other content: every slot moves, no length changes.
          case 9: writeFileSync(file, text.replace(/"slot":1(\d)/g, (_all, digit: string) => `"slot":1${(Number(digit) + 1) % 10}`)); break;
          case 10: if (text.length > 0) truncateSync(file, next(Buffer.byteLength(text))); break;
          // Old rows change and the file grows, so its size alone looks like an append.
          case 11: writeFileSync(file, text.replace(/"slot":1/g, "\"slot\":2") + row(someGap())); break;
          case 12: if (next(3) === 0) rmSync(file, { force: true }); break;
          case 13: writeFileSync(file + ".new", text); renameSync(file + ".new", file); break;
          case 14: case 15: store.append([someEvent(written++, next(12) !== 0 || round < 40)]); break;
          // Replaying an event with its position resolves the uncertainty; with other facts it conflicts.
          default: if (written > 0) {
            const event = someEvent(next(written), true);
            store.append([next(5) === 0 ? { ...event, slot: event.slot + 1 } : event]);
          }
        }
        if (settled) tick();
        const extra = next(3) === 0 ? gaps : [];
        const want = reference(store, path, extra);
        const evidence = want.malformedRows - (store as unknown as { view: ViewFacts }).view.malformedRows;
        if (evidence > 0 && evidence !== sidecarMalformed) {
          expectedPoisoned.push({ store: "event", operation: STATUS_OPERATION, malformedRows: evidence });
        }
        sidecarMalformed = evidence;
        const status = store.historyStatus(extra);
        assert.deepEqual(status, want, "round " + round);
        // A caller may edit its answer without changing the next one.
        for (const interval of status.unknownIntervals) interval.to = -1;
        assert.deepEqual(store.historyStatus(extra), want, "repeat, round " + round);
      }
      assert.ok(written > 5 && expectedPoisoned.length > 5, `too little exercised: ${written} events, ${expectedPoisoned.length} damages`);
      assert.deepEqual(poisoned, expectedPoisoned);
    });
  }

  test("orderingUncertain follows load, enrichment, refresh and recovery", t => {
    const path = join(directory(t), "events.jsonl");
    const line = (index: number, position?: number): string => JSON.stringify({ id: `s${index}:pumpfun:trade:0`, signature: "s" + index,
      source: "pumpfun", kind: "trade", slot: index, index: 0, blockTime: 1_700_000_000, mint: "m",
      ...(position === undefined ? {} : { transactionIndex: position }), payload: { mint: "m", side: "buy", price: 1,
        baseSize: "1", quoteSize: "1", trader: "t" } }) + "\n";
    writeFileSync(path, line(1, 0) + line(2));
    const store = new FileEventStore(path);
    const uncertain = () => store.historyStatus().orderingUncertain;
    assert.equal(uncertain(), true, "loaded without a position");
    appendFileSync(path, line(2, 4));
    assert.equal(uncertain(), false, "another writer enriched the row");
    appendFileSync(path, line(3) + line(4) + line(3, 1));
    assert.equal(uncertain(), true, "one of two rows is still unknown");
    appendFileSync(path, line(4, 2));
    assert.equal(uncertain(), false);
    appendFileSync(path, line(5).trimEnd());
    const reopened = new FileEventStore(path);
    assert.equal(reopened.historyStatus().orderingUncertain, true, "unterminated last row counts");
    reopened.append([{ ...JSON.parse(line(5, 3)), payload: { mint: "m", side: "buy", price: 1, baseSize: 1n, quoteSize: 1n, trader: "t" } }]);
    assert.equal(reopened.historyStatus().orderingUncertain, false, "recovery and enrichment");
  });
});

describe("GapJournalReader", () => {
  const folded = (reader: GapJournalReader) => {
    const folds = reader.read();
    return {
      intervals: folds.reduce((all, item) => mergeIntervals(all, item.intervals), unknownIntervals([])),
      unknownExtent: folds.some(item => item.unknownExtent),
      malformedRows: folds.reduce((sum, item) => sum + item.malformedRows, 0),
      quarantined: new Set(folds.flatMap(item => [...item.quarantined])),
      conflicts: new Set(folds.flatMap(item => [...item.conflicts])),
    };
  };
  const setup = (t: TestContext, content: string) => {
    const path = join(directory(t), "gaps.jsonl");
    writeFileSync(path, content);
    const reader = new GapJournalReader(path);
    return { path, reader, check: (label: string) => assert.deepEqual(folded(reader), foldGaps(readGapJournal(path)), label) };
  };

  test("parses only appended rows, and nothing when unchanged", t => {
    const { path, reader, check } = setup(t, Array.from({ length: 2_000 }, (_, i) => row(gap(i * 3, "s" + i))).join(""));
    check("first read");
    const parses = t.mock.method(JSON, "parse");
    reader.read();
    assert.equal(parses.mock.callCount(), 0, "unchanged file");
    appendFileSync(path, row(gap(7, "a")) + row(gap(8, "b")) + "{torn");
    reader.read();
    assert.equal(parses.mock.callCount(), 3, "two rows and a torn tail");
    appendFileSync(path, "\n" + row(gap(9, "c")));
    reader.read();
    assert.equal(parses.mock.callCount(), 5, "the completed tail and one new row");
    parses.mock.restore();
    check("after appends");
  });

  test("status reads no event row to answer orderingUncertain", t => {
    const store = new FileEventStore(join(directory(t), "events.jsonl"));
    store.append([{ id: "s:pumpfun:trade:0", signature: "s", source: "pumpfun", kind: "trade", slot: 1, index: 0, blockTime: 1, mint: "m",
      transactionIndex: 0, payload: {} } as unknown as EventEnvelope]);
    let reads = 0;
    Object.defineProperty((store as unknown as { view: ViewFacts }).view.events[0]!, "transactionIndex",
      { get() { reads++; return 0; } });
    assert.equal(store.historyStatus().orderingUncertain, false);
    assert.equal(reads, 0);
  });

  test("a same-size rewrite is seen even when the file times do not move", t => {
    const { path, check } = setup(t, row(gap(100, "a")));
    for (let i = 0; i < 200; i++) {
      check("before rewrite " + i);
      writeFileSync(path, row(gap(100 + i, "a"))); // often in the same clock tick as the previous write
      check("after rewrite " + i);
    }
  });

  test("a settled file is trusted only until its stamp moves", t => {
    settledClock(t);
    const { path, check } = setup(t, row(gap(100, "a")) + row(gap(200, "b")));
    tick();
    check("first");
    for (const [label, change] of [
      ["same-size rewrite", () => writeFileSync(path, row(gap(101, "a")) + row(gap(201, "b")))],
      ["replacement of the same size", () => { writeFileSync(path + "2", row(gap(102, "a")) + row(gap(202, "b"))); renameSync(path + "2", path); }],
      ["changed prefix and growth", () => writeFileSync(path, row(gap(103, "a")) + row(gap(203, "b")) + row(gap(303, "c")))],
      ["truncation to a row boundary", () => truncateSync(path, row(gap(103, "a")).length)],
      ["truncation inside a row", () => truncateSync(path, 10)],
      ["empty", () => truncateSync(path, 0)],
      ["removed", () => rmSync(path)],
      ["created again", () => writeFileSync(path, row(gap(104, "é")))],
      ["blocked by a directory", () => { rmSync(path); mkdirSync(path); }],
      ["a file again", () => { rmSync(path, { recursive: true }); writeFileSync(path, row(gap(105, "a"))); }],
    ] as const) {
      change();
      tick();
      check(label);
      check(label + ", repeated");
    }
  });

  test("losing read permission is malformed evidence, not the kept rows", { skip: process.getuid?.() === 0 }, t => {
    settledClock(t);
    const { path, reader, check } = setup(t, row(gap(100, "a")));
    tick();
    check("readable");
    chmodSync(path, 0o000);
    check("unreadable");
    assert.equal(folded(reader).malformedRows, 1);
    chmodSync(path, 0o600);
    check("readable again");
  });

  test("a write during the read is not kept as the file's state", t => {
    settledClock(t);
    for (const [label, change] of [
      ["append", (path: string) => appendFileSync(path, row(gap(500, "new")))],
      ["same-size rewrite", (path: string) => writeFileSync(path, row(gap(777, "a")))],
      ["truncation", (path: string) => truncateSync(path, 0)],
      ["replacement", (path: string) => { writeFileSync(path + "2", row(gap(888, "a"))); renameSync(path + "2", path); }],
      ["removal", (path: string) => rmSync(path)],
    ] as const) {
      const { path, check, reader } = setup(t, row(gap(100, "a")));
      tick();
      duringNextRead(t, () => change(path));
      assert.deepEqual(folded(reader), foldGaps(readGapJournal(path)), label + ", same read");
      check(label);
    }
  });

  test("evidence larger than the 1,000-byte test bound: nothing kept, same answer", t => {
    const { path } = setup(t, Array.from({ length: 50 }, (_, i) => row(gap(i * 2, "s" + i, { reason: "decode-error" }))).join(""));
    const reader = new GapJournalReader(path, 1_000);
    for (let i = 0; i < 3; i++) {
      const parses = t.mock.method(JSON, "parse");
      const result = folded(reader);
      assert.equal(parses.mock.callCount(), 50 + i, "nothing was kept");
      parses.mock.restore();
      assert.deepEqual(result, foldGaps(readGapJournal(path)));
      appendFileSync(path, row(gap(1_000 + i, "more")));
    }
  });

  test("mergeIntervals equals one pass over the union of slots", () => {
    const next = random(7);
    const max = Number.MAX_SAFE_INTEGER;
    for (let round = 0; round < 500; round++) {
      const slots = () => Array.from({ length: next(12) }, () => next(8) === 0 ? max - next(3) : next(30));
      const [a, b] = [slots(), slots()];
      assert.deepEqual(mergeIntervals(unknownIntervals(a), unknownIntervals(b)), unknownIntervals([...a, ...b]));
    }
  });
});
