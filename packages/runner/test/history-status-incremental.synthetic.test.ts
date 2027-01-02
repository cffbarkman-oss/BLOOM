/**
 * `historyStatus()` keeps parsed gap rows between calls. These tests compare it with a reference
 * that reads everything again on every call, over seeded random histories and named file changes:
 * appended, torn, completed, rewritten at the same size, truncated, replaced, removed, unreadable.
 * All events, signatures and gap rows are synthetic.
 */
import assert from "node:assert/strict";
import fs, { appendFileSync, chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync,
  rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import type { EventEnvelope } from "@bark/stream";
import { GapJournalReader, appendGapJournal, foldGaps, mergeIntervals, readGapJournal, readPendingMarker, unknownIntervals,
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

describe("historyStatus equals a full reread", () => {
  for (const seed of [11, 4_242, 90_001, 77, 5_150, 31_337]) {
    test(`random history, seed ${seed}`, t => {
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

describe("orderingUncertain work", () => {
  const event = (n: number, position: number | undefined) => ({ id: `s${n}:pumpfun:trade:0`, signature: "s" + n, source: "pumpfun",
    kind: "trade", slot: n, index: 0, blockTime: 1, mint: "m", transactionIndex: position, payload: {} }) as unknown as EventEnvelope;

  test("looks once at each event that has a position", t => {
    const store = new FileEventStore(join(directory(t), "events.jsonl"));
    store.append(Array.from({ length: 50 }, (_, i) => event(i, 0)));
    const { events } = (store as unknown as { view: ViewFacts }).view;
    let reads = 0;
    const count = (from: number) => events.slice(from).forEach(item =>
      Object.defineProperty(item, "transactionIndex", { get() { reads++; return 0; }, configurable: true, enumerable: true }));
    count(0);
    assert.equal(store.historyStatus().orderingUncertain, false);
    const first = reads;
    assert.ok(first >= 50, "the first answer looks at every event");
    assert.equal(store.historyStatus().orderingUncertain, false);
    assert.equal(reads, first, "nothing new to look at");
    store.append([event(50, 0)]);
    count(50);
    reads = 0;
    store.historyStatus();
    assert.equal(reads, first / 50, "one new event");
  });

  test("an event that loses its position in place is found again", t => {
    const store = new FileEventStore(join(directory(t), "events.jsonl"));
    store.append([event(1, 0), event(2, 0)]);
    assert.equal(store.historyStatus().orderingUncertain, false);
    // No merge does this today. The scan must not depend on that.
    const inner = store as unknown as { publish(event: EventEnvelope, view: unknown): void; view: unknown };
    inner.publish(event(1, undefined), inner.view);
    assert.equal(store.historyStatus().orderingUncertain, true);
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
    return { path, reader, check: (label: string) => assert.deepEqual(folded(reader), foldGaps([readGapJournal(path)]), label) };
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

  test("a same-size rewrite is seen even when the file times are put back", t => {
    const { path, check } = setup(t, row(gap(100, "a")));
    const { atime, mtime } = statSync(path);
    for (let i = 1; i < 200; i++) {
      writeFileSync(path, row(gap(100 + i, "a")));
      utimesSync(path, atime, mtime);
      check("rewrite " + i);
    }
  });

  test("every kind of file change is seen, and answers repeat", t => {
    const { path, check } = setup(t, row(gap(100, "a")) + row(gap(200, "b")));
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
      check(label);
      check(label + ", repeated");
    }
  });

  test("losing read permission is malformed evidence, not the kept rows", { skip: process.getuid?.() === 0 }, t => {
    const { path, reader, check } = setup(t, row(gap(100, "a")));
    check("readable");
    chmodSync(path, 0o000);
    check("unreadable");
    assert.equal(folded(reader).malformedRows, 1);
    chmodSync(path, 0o600);
    check("readable again");
  });

  test("evidence larger than the 1,000-byte test bound: nothing kept, same answer", t => {
    const { path } = setup(t, Array.from({ length: 50 }, (_, i) => row(gap(i * 2, "s" + i, { reason: "decode-error" }))).join(""));
    const reader = new GapJournalReader(path, 1_000);
    for (let i = 0; i < 3; i++) {
      const parses = t.mock.method(JSON, "parse");
      const result = folded(reader);
      assert.equal(parses.mock.callCount(), 50 + i, "nothing was kept");
      parses.mock.restore();
      assert.deepEqual(result, foldGaps([readGapJournal(path)]));
      appendFileSync(path, row(gap(1_000 + i, "more")));
    }
  });

  test("rows that arrive during a read are counted, and do not cost a full parse", t => {
    const { path, reader, check } = setup(t, Array.from({ length: 50 }, (_, i) => row(gap(i * 2, "s" + i))).join(""));
    /** Append one row between the moment the reader asks for the size and the moment it reads. */
    const readWhileGrowing = (allocation: "allocUnsafe" | "allocUnsafeSlow", slot: number) => {
      const allocate = Buffer[allocation];
      const hook = t.mock.method(Buffer, allocation, (size: number) => {
        appendFileSync(path, row(gap(slot, "arrived during the read")));
        return allocate(size);
      });
      const parses = t.mock.method(JSON, "parse");
      const result = folded(reader);
      const counts = [hook.mock.callCount(), parses.mock.callCount()];
      hook.mock.restore();
      parses.mock.restore();
      assert.deepEqual(result, foldGaps([readGapJournal(path)]));
      return counts;
    };
    assert.deepEqual(readWhileGrowing("allocUnsafeSlow", 900), [1, 51], "first read");
    for (let i = 1; i <= 5; i++) assert.deepEqual(readWhileGrowing("allocUnsafe", 900 + i * 2), [1, 1], "later read " + i);
    check("after");
  });

  test("a row that lands after the reported size was already read is still counted", t => {
    const { path, reader, check } = setup(t, row(gap(1, "a")) + row(gap(3, "b")));
    const patched = fs as { readSync: typeof fs.readSync };
    const original = fs.readSync;
    const restore = () => { patched.readSync = original; syncBuiltinESMExports(); };
    t.after(restore);
    let appended = false;
    patched.readSync = ((...args: Parameters<typeof fs.readSync>) => {
      const bytes = original(...args);
      if (!appended) { appended = true; appendFileSync(path, row(gap(900, "late"))); }
      return bytes;
    }) as typeof fs.readSync;
    syncBuiltinESMExports();
    const during = folded(reader);
    restore();
    assert.ok(appended);
    assert.equal(during.intervals.length, 3);
    check("after");
  });

  test("a file that reports size 0 but has content is damaged evidence", { skip: !existsSync("/proc/self/status") }, t => {
    const path = join(directory(t), "gaps.jsonl");
    symlinkSync("/proc/self/status", path);
    assert.equal(statSync(path).size, 0);
    const result = folded(new GapJournalReader(path));
    assert.ok(result.malformedRows > 0 && result.unknownExtent);
    assert.equal(result.malformedRows, readGapJournal(path).malformedRows);
  });

  test("rows are cut into blocks only at a newline", t => {
    const long = row(gap(5, "é".repeat(1_500_000))); // one 3 MB row, longer than a block
    const rows = Array.from({ length: 30_000 }, (_, i) => row(gap(i * 3, "sig-é-" + i))).join("");
    const { path, reader, check } = setup(t, rows + long + rows + long);
    check("first read");
    appendFileSync(path, rows + long + row(gap(9_000_001, "last")) + "{torn");
    check("several new blocks");
    // The changed byte lies beyond the first compared block.
    const content = readFileSync(path);
    content[content.length - 200] = 0;
    writeFileSync(path, content);
    check("one changed byte near the end");
    assert.equal(folded(reader).malformedRows, 2);
  });

  describe("a quiet file", () => {
    /** Move only the reader's clock. Every change so far then looks 10 seconds older. */
    const later = (t: TestContext) => {
      const now = Date.now.bind(Date);
      t.mock.method(Date, "now", () => now() + 10_000);
    };
    /** Return once the next change must get a new time. In use, the 2-second rule sees to that. But
     * `later` moves only the reader's clock. The file system's own clock has steps of some ms. */
    const nextClockStep = (path: string) => {
      const last = statSync(path, { bigint: true, throwIfNoEntry: false })?.ctimeNs;
      if (last === undefined) return;
      do writeFileSync(path + ".probe", "x"); while (statSync(path + ".probe", { bigint: true }).ctimeNs <= last);
    };
    type Patch = Partial<Record<"fstatSync" | "openSync" | "readFileSync" | "readSync", (...args: never[]) => unknown>>;
    const withFs = (patch: Patch, run: () => void) => {
      const originals = Object.fromEntries(Object.keys(patch).map(name => [name, fs[name as keyof Patch]]));
      Object.assign(fs, patch);
      syncBuiltinESMExports();
      try { run(); } finally { Object.assign(fs, originals); syncBuiltinESMExports(); }
    };
    /** Call `after` each time the named function has returned. */
    const hooked = (name: keyof Patch, after: () => void): Patch => {
      const original = fs[name] as (...args: unknown[]) => unknown;
      return { [name]: (...args: unknown[]) => { const result = original(...args); after(); return result; } };
    };
    const byteReads = (run: () => void): number => {
      let count = 0;
      const add = () => { count++; };
      withFs({ ...hooked("readSync", add), ...hooked("readFileSync", add) }, run);
      return count;
    };
    const failing = (code: string) => () => { throw Object.assign(new Error(code), { code }); };
    const rows = (slot: number) => row(gap(slot, "a")) + row(gap(slot + 100, "b", { reason: "decode-error" }));
    /** A reader that has already answered once without reading a byte of `rows(100)`. */
    const quietSetup = (t: TestContext) => {
      const made = setup(t, rows(100));
      utimesSync(made.path, 1_700_000_000, 1_700_000_000); // whole seconds, so that they can be put back exactly
      later(t);
      made.check("first read");
      assert.equal(byteReads(() => made.reader.read()), 0, "not quiet");
      nextClockStep(made.path);
      return made;
    };

    test("costs no byte reads, also with an unfinished last row", t => {
      const { path, reader } = setup(t, Array.from({ length: 2_000 }, (_, i) => row(gap(i * 3, "s" + i))).join("") + "{torn");
      const want = foldGaps([readGapJournal(path)]);
      later(t);
      assert.ok(byteReads(() => assert.deepEqual(folded(reader), want)) > 0, "the first read");
      for (let i = 0; i < 5; i++) assert.equal(byteReads(() => assert.deepEqual(folded(reader), want)), 0, "read " + i);
      assert.ok(byteReads(() => new GapJournalReader(path).read()) > 0, "a restarted process knows nothing yet");
    });

    const changes: [string, (path: string) => void][] = [
      ["an append", path => appendGapJournal(path, [gap(300, "c")])],
      ["a torn append", path => appendFileSync(path, "{\"source\":\"pump")],
      ["a same-size rewrite", path => writeFileSync(path, rows(101))],
      ["one byte written in place", path => {
        const fd = openSync(path, "r+");
        writeSync(fd, "9", rows(100).indexOf("100"));
        closeSync(fd);
      }],
      ["a rewrite with the times put back", path => {
        const before = statSync(path, { bigint: true });
        writeFileSync(path, rows(101));
        utimesSync(path, 1_700_000_000, 1_700_000_000);
        const after = statSync(path, { bigint: true });
        assert.deepEqual([after.ino, after.size, after.mtimeNs], [before.ino, before.size, before.mtimeNs]);
      }],
      ["a replacement by rename", path => {
        writeFileSync(path + ".new", rows(101));
        utimesSync(path + ".new", 1_700_000_000, 1_700_000_000);
        renameSync(path + ".new", path);
      }],
      ["a truncation", path => truncateSync(path, row(gap(100, "a")).length)],
      ["an emptied file", path => truncateSync(path, 0)],
      ["a removal", path => rmSync(path)],
      ["a directory in its place", path => { rmSync(path); mkdirSync(path); }],
      ["lost permission", path => chmodSync(path, 0o000)],
    ];
    for (const [label, change] of changes) {
      test(`after a quiet read, ${label} is seen`, { skip: label === "lost permission" && process.getuid?.() === 0 }, t => {
        const { path, reader, check } = quietSetup(t);
        const before = folded(reader);
        change(path);
        assert.notDeepEqual(folded(reader), before);
        check("after the change");
        check("repeated");
      });
    }

    for (const field of ["dev", "ino", "size", "mtimeNs", "ctimeNs"] as const) {
      test(`is read again when only its ${field} differs`, t => {
        const { reader } = quietSetup(t);
        const original = fs.fstatSync;
        const moved = (fd: number) => {
          const file = original(fd, { bigint: true });
          file[field] += 1n;
          return file;
        };
        withFs({ fstatSync: moved }, () => assert.ok(byteReads(() => reader.read()) > 0));
      });
    }

    for (const [label, step] of [["the file system's own clock", 1n], ["a clock with steps of 1 second", 1_000n]] as const) {
      test(`300 rapid same-size rewrites are all seen: ${label}`, t => {
        const { path, reader } = setup(t, rows(1_000));
        const original = fs.fstatSync;
        const stepped = (fd: number) => {
          const file = original(fd, { bigint: true });
          for (const name of ["mtime", "ctime"] as const) {
            if (step === 1n) continue;
            file[`${name}Ms`] -= file[`${name}Ms`] % step;
            file[`${name}Ns`] = file[`${name}Ms`] * 1_000_000n;
          }
          return file;
        };
        withFs({ fstatSync: stepped }, () => {
          for (let i = 1; i <= 300; i++) {
            writeFileSync(path, rows(1_000 + i));
            assert.deepEqual(folded(reader).intervals, unknownIntervals([1_000 + i, 1_100 + i]), "rewrite " + i);
          }
        });
      });
    }

    test("only a read at least 2 seconds after the last change makes it quiet", t => {
      const { path } = setup(t, rows(100));
      utimesSync(path, 1_700_000_000, 1_700_000_000); // an old modification time alone proves nothing
      let now = 0;
      t.mock.method(Date, "now", () => now);
      const secondReadIsQuiet = (firstReadAt: number, firstReadTakes = 0) => {
        const reader = new GapJournalReader(path);
        now = firstReadAt;
        withFs(hooked("readSync", () => { now += firstReadTakes; }), () => reader.read());
        now += 60_000; // the age at the first read counts, not the age now
        return byteReads(() => reader.read()) === 0;
      };
      const changed = Number(statSync(path, { bigint: true }).ctimeMs); // rounded down to a whole ms
      for (const age of [-5_000, 0, 1_999]) assert.equal(secondReadIsQuiet(changed + age), false, `${age} ms`);
      for (const age of [2_001, 60_000]) assert.equal(secondReadIsQuiet(changed + age), true, `${age} ms`);
      assert.equal(secondReadIsQuiet(changed + 1_000, 30_000), false, "a slow read that began too early");
      utimesSync(path, changed / 1_000, changed / 1_000 + 3_600);
      assert.equal(secondReadIsQuiet(changed + 60_000), false, "a modification time in the future");
    });

    for (const [moment, name] of [["before its bytes are read", "fstatSync"], ["after its bytes are read", "readSync"]] as const) {
      test(`a change during the read, ${moment}, is not remembered as quiet`, t => {
        const { path, reader, check } = setup(t, rows(100));
        later(t);
        nextClockStep(path);
        let changed = false;
        withFs(hooked(name, () => {
          if (!changed) writeFileSync(path, rows(101));
          changed = true;
        }), () => reader.read());
        const { kept } = reader as unknown as { kept: { quiet: unknown } };
        assert.ok(changed && "quiet" in kept);
        assert.equal(kept.quiet, undefined);
        assert.deepEqual(folded(reader).intervals, unknownIntervals([101, 201]));
        check("repeated");
      });
    }

    test("a file that reports less than it holds is never quiet", t => {
      const { path, reader } = setup(t, rows(100));
      later(t);
      const original = fs.fstatSync;
      const short = (fd: number) => Object.assign(original(fd, { bigint: true }), { size: 10n });
      withFs({ fstatSync: short }, () => {
        for (let i = 0; i < 3; i++) assert.ok(byteReads(() => assert.deepEqual(folded(reader), foldGaps([readGapJournal(path)]))) > 1);
      });
    });

    test("one that can no longer be opened is malformed evidence", t => {
      const { reader, check } = quietSetup(t);
      withFs({ openSync: failing("EACCES"), readFileSync: failing("EACCES") }, () => assert.equal(folded(reader).malformedRows, 1));
      assert.ok(byteReads(() => reader.read()) > 0, "nothing was kept");
      check("readable again");
    });

    test("a failed read leaves the full answer and nothing stale", t => {
      const { path, reader, check } = quietSetup(t);
      for (const [name, calls] of [["fstatSync", 1], ["fstatSync", 2], ["readSync", 1], ["readSync", 2]] as const) {
        appendGapJournal(path, [gap(1_000 + Math.floor(statSync(path).size), "more")]);
        let left: number = calls;
        withFs(hooked(name, () => { if (--left === 0) failing("EIO")(); }), () => check(`${name} call ${calls} fails`));
        assert.ok(left <= 0, `${name} was called fewer than ${calls} times`);
        nextClockStep(path);
        check("after it");
        assert.equal(byteReads(() => reader.read()), 0, "quiet again");
      }
    });

    for (const seed of [3, 808, 65_537]) {
      test(`equals a full read over random changes, seed ${seed}`, t => {
        const next = random(seed);
        const { path, reader } = setup(t, rows(100));
        later(t);
        let quiet = 0;
        for (let round = 0; round < 100; round++) {
          nextClockStep(path);
          const stat = statSync(path, { throwIfNoEntry: false });
          if (stat?.isDirectory()) rmSync(path, { recursive: true });
          else if (stat !== undefined) chmodSync(path, 0o600);
          const text = existsSync(path) ? readFileSync(path, "utf8") : "";
          switch (next(10)) {
            case 0: case 1: appendGapJournal(path, [gap(next(20) === 0 ? null : next(400), "sig-é-" + next(50),
              next(3) === 0 ? { reason: "conflicting-occurrence" } : {})]); break;
            case 2: appendFileSync(path, ["{\"source\":\"pump", "é", "null\n", "\n", row(gap(next(400), "x")).trimEnd()][next(5)]!); break;
            case 3: writeFileSync(path, text.replace(/"slot":(\d)/g, (_all, digit: string) => `"slot":${Number(digit) % 9 + 1}`)); break;
            case 4: if (text.length > 0) truncateSync(path, next(Buffer.byteLength(text))); break;
            case 5: writeFileSync(path + ".new", text + rows(next(400))); renameSync(path + ".new", path); break;
            case 6: rmSync(path, { force: true }); break;
            case 7: rmSync(path, { force: true }); mkdirSync(path); break;
            case 8: if (text.length > 0) chmodSync(path, 0o000); break;
            default: // nothing but the change time moves
          }
          const want = foldGaps([readGapJournal(path)]);
          const reads = [0, 1, 2].map(repeat => byteReads(() => assert.deepEqual(folded(reader), want, `round ${round}, read ${repeat}`)));
          if (reads[0]! > 0 && reads[1] === 0 && reads[2] === 0) quiet++;
        }
        assert.ok(quiet >= 50, `only ${quiet} rounds became quiet`);
      });
    }

    test("with 100,000 rows, 99 of 100 reads take under 5 ms", t => {
      const { reader, check } = setup(t, Array.from({ length: 100_000 }, (_, i) => row(gap(1_000 + i * 3, "sig-" + i))).join(""));
      later(t);
      for (let i = 0; i < 50; i++) reader.read();
      const rounds: number[] = [];
      // Other work on the machine can slow one round. Reading the file would slow all three.
      while (rounds.length < 3 && !(Math.min(...rounds) < 5)) {
        const costs = Array.from({ length: 300 }, () => {
          const start = process.hrtime.bigint();
          reader.read();
          return Number(process.hrtime.bigint() - start) / 1e6;
        }).sort((a, b) => a - b);
        rounds.push(costs[296]!);
        t.diagnostic(`median ${costs[149]!.toFixed(3)} ms, p99 ${costs[296]!.toFixed(3)} ms`);
      }
      assert.ok(Math.min(...rounds) < 5, "p99 of each round in ms: " + rounds.join(", "));
      check("still the full answer");
    });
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
