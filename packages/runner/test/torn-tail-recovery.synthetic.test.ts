/** Writer recovery after a torn last row or a failed append. All journal rows are synthetic.
 * Every step runs on two stores with their own copy of the journal: the subject, and a control
 * that forgets its last replay before each append and so always reparses the whole file. */
import assert from "node:assert/strict";
import fs, { appendFileSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, truncateSync,
  utimesSync, writeFileSync } from "node:fs";
import { createHash, type Hash } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { EventEnvelope } from "@bark/stream";
import { createLogger, createObservabilityMetrics } from "@bark/telemetry";
import { FileEventStore } from "../src/store.js";

type Row = EventEnvelope & { synthetic: true };
type Internals = { replayed: unknown; stale: boolean; writeUncertain: boolean; failedWrites: Set<string>;
  verifiedHash: Hash | undefined; view: { conflictingRows: number; malformedExtent: boolean } };
type Fault = { bytes: number; code: "ENOSPC" | "EIO" };
const MINTS = ["synthetic-mint-a", "synthetic-mint-b"];

function row(n: number, changes: Partial<EventEnvelope> = {}): Row {
  const signature = "synthetic-" + n;
  return { synthetic: true, id: signature + ":pumpfun:trade:0", signature, index: 0, kind: "trade", source: "pumpfun",
    mint: MINTS[n % 2]!, slot: 100 + n, transactionIndex: 1, blockTime: 1_700_000_000 + n * 7,
    payload: { price: 1 + n / 8, baseSize: 9_007_199_254_740_993n + BigInt(n), quoteSize: 5n, note: "雪" }, ...changes };
}

function line(value: unknown): string {
  return JSON.stringify(value, (_key, field) => typeof field === "bigint" ? field.toString() : field) + "\n";
}

function outcome(read: () => unknown): unknown {
  try { return { value: read() }; }
  catch (error) {
    const { name, code, message } = error as NodeJS.ErrnoException;
    return { name, code, message: message.replace(/(subject|control)\.jsonl/g, "journal") };
  }
}

/** Everything a reader can see, plus the private write state that decides the next append. */
function observed(store: FileEventStore): unknown {
  const inner = store as unknown as Internals;
  return {
    reads: [
      () => store.all(), () => store.size(), () => store.lastEvent(), () => store.lastAppendedAt(),
      () => store.newestEventTime(), () => store.historyStatus(), () => store.healthState(),
      () => store.healthObservation(), () => store.tradeObservationSummaries(),
      () => store.tradeHistoryPage(undefined, 500),
      ...MINTS.flatMap(mint => [() => store.tradesFor(mint), () => store.tradeCountFor(mint),
        () => store.markerHistoryPage(mint, 500), () => store.candleHistoryPage(mint, "1m", 500),
        () => store.orderingUncertainFor(mint)]),
    ].map(outcome),
    stale: inner.stale, writeUncertain: inner.writeUncertain, failedWrites: [...inner.failedWrites],
    verified: inner.verifiedHash?.copy().digest("hex"),
    conflictingRows: inner.view.conflictingRows, malformedExtent: inner.view.malformedExtent,
  };
}

/** Fail writes to the journals after some bytes, as a full disk does. Sidecars stay writable. */
function faults(t: TestContext) {
  const original = fs.appendFileSync;
  const state: { next?: Fault } = {};
  const mocked = t.mock.method(fs, "appendFileSync", ((path: string, data: string, options: BufferEncoding) => {
    const fault = state.next;
    if (fault === undefined || !/(subject|control)\.jsonl$/.test(path)) return original(path, data, options);
    const bytes = Buffer.from(data).subarray(0, fault.bytes);
    if (bytes.length > 0) original(path, bytes);
    throw Object.assign(new Error("synthetic " + fault.code), { code: fault.code });
  }) as typeof fs.appendFileSync);
  syncBuiltinESMExports();
  t.after(() => { mocked.mock.restore(); syncBuiltinESMExports(); });
  return state;
}

class Pair {
  readonly files: [string, string];
  private stores: [FileEventStore, FileEventStore];
  private readonly logs: [string[], string[]] = [[], []];
  /** Rows parsed by the subject during its latest append. */
  parsed = 0;

  constructor(directory: string, content: string | Buffer) {
    this.files = [join(directory, "subject.jsonl"), join(directory, "control.jsonl")];
    this.external(file => {
      for (const suffix of ["", ".history-gaps.jsonl"]) rmSync(file + suffix, { force: true });
      writeFileSync(file, content);
    });
    this.stores = [this.open(0), this.open(1)];
    this.check("open");
  }

  private open(which: 0 | 1): FileEventStore {
    return new FileEventStore(this.files[which], { metrics: createObservabilityMetrics(), logger: createLogger("event-store", {
      sink: text => this.logs[which].push(text) }) });
  }

  reopen(): void {
    this.stores = [this.open(0), this.open(1)];
    this.check("reopen");
  }

  external(change: (file: string) => void): void { for (const file of this.files) change(file); }

  bytes(file = this.files[0]): Buffer {
    return statSync(file, { throwIfNoEntry: false }) === undefined ? Buffer.alloc(0) : readFileSync(file);
  }

  append(rows: EventEnvelope[], label: string): unknown {
    (this.stores[1] as unknown as Internals).replayed = undefined;
    const parse = JSON.parse;
    let parsed = 0;
    JSON.parse = (...args) => { parsed++; return parse(...args); };
    let subject: unknown;
    try { subject = outcome(() => this.stores[0].append(rows)); }
    finally { JSON.parse = parse; }
    this.parsed = parsed;
    assert.deepEqual(subject, outcome(() => this.stores[1].append(rows)), label);
    this.check(label);
    return subject;
  }

  check(label: string): void {
    assert.deepEqual(observed(this.stores[0]), observed(this.stores[1]), label);
    const [subject, control] = this.logs.map(lines => lines.map(text => {
      const { event, level, fields } = JSON.parse(text);
      return [event, level, fields];
    }));
    assert.deepEqual(subject, control, label + ": diagnostics");
    assert.ok(this.bytes().equals(this.bytes(this.files[1])), label + ": journal bytes");
  }

  /** The acknowledged view must be what a new process reads from the same bytes. */
  matchesReopened(label: string): void {
    const fresh = new FileEventStore(this.files[0], { logger: { log() {} } as never, metrics: createObservabilityMetrics() });
    assert.deepEqual(observed(this.stores[0]), observed(fresh), label + ": reopened");
  }

  get subject(): FileEventStore { return this.stores[0]; }
}

function directory(t: TestContext): string {
  const path = mkdtempSync(join(tmpdir(), "bark-torn-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

const added = (count: number) => ({ value: { added: count, duplicates: 0 } });
const failed = (code: string) => ({ name: "Error", code, message: "synthetic " + code });

test("a tail torn at every byte of the last row is isolated once, without parsing the journal again", t => {
  const dir = directory(t);
  const kept = line(row(1)) + line(row(2, { transactionIndex: undefined })) + "{malformed}\n" + line(row(2)) + line(row(1, { slot: 9 }));
  const last = Buffer.from(line(row(3)));
  for (let length = 1; length < last.length; length++) {
    const complete = length === last.length - 1; // the whole JSON row, only its newline missing
    const image = Buffer.concat([Buffer.from(kept), last.subarray(0, length)]);
    const pair = new Pair(dir, image);
    assert.equal(pair.subject.size(), complete ? 3 : 2);
    assert.equal(pair.subject.historyStatus().malformedRows, complete ? 1 : 2);
    assert.ok(pair.bytes().equals(image), "opening and reading must not write");
    assert.deepEqual(pair.append([row(4)], "torn at " + length), added(1));
    assert.equal(pair.parsed, 0, "the verified replay is reused");
    assert.equal(pair.subject.historyStatus().malformedRows, complete ? 1 : 2, "the torn row counts once");
    assert.ok(pair.bytes().equals(Buffer.concat([image, Buffer.from("\n" + line(row(4)))])));
    pair.matchesReopened("torn at " + length);
  }
});

test("a full disk that keeps part of a batch is parsed at each retry and holds no second view", t => {
  const dir = directory(t);
  const fault = faults(t);
  const batch = [row(3), row(4)];
  const content = Buffer.from(batch.map(line).join(""));
  const boundary = Buffer.byteLength(line(row(3)));
  for (const written of [1, 40, boundary - 1, boundary, boundary + 1, content.length - 1, content.length]) {
    const label = "ENOSPC after " + written;
    const image = Buffer.from(line(row(1)) + line(row(2)));
    const pair = new Pair(dir, image);
    fault.next = { bytes: written, code: "ENOSPC" };
    assert.deepEqual(pair.append(batch, label), failed("ENOSPC"));
    assert.equal(pair.subject.size(), 2, "a failed batch is not acknowledged");
    const partial = Buffer.concat([image, content.subarray(0, written)]);
    assert.ok(pair.bytes().equals(partial));
    // Still full: nothing more fits, not even the newline that isolates the tail.
    fault.next = { bytes: 0, code: "ENOSPC" };
    // Replayed rows become visible only once the newline is on disk. The control has the
    // same code, so check against a fixed count. A partial write that ends in a newline needs none.
    const visible = written === boundary ? 3 : written === content.length ? 4 : 2;
    for (const retry of [1, 2, 3]) {
      pair.append(batch, label + ", retry " + retry);
      if (visible === 2 || retry === 1) assert.ok(pair.parsed >= 2, "no replay is kept beside the visible view");
      else assert.equal(pair.parsed, 0, "the visible view is the replay of these bytes");
      assert.equal(pair.subject.size(), visible, label + ": visible after retry " + retry);
      const { view, replayed } = pair.subject as unknown as { view: object; replayed: object | undefined };
      assert.deepEqual(Object.values(pair.subject).filter(value => value instanceof Object && "events" in value), [view]);
      assert.ok(Object.values(replayed ?? {}).every(value => typeof value !== "object"), "the remembered replay holds no rows");
    }
    assert.ok(pair.bytes().equals(partial));
    delete fault.next;
    pair.append(batch, label + ", healed");
    pair.matchesReopened(label);
    assert.deepEqual(pair.subject.all().map(event => event.id).sort(), [1, 2, 3, 4].map(n => row(n).id));
    pair.append([row(5)], label + ", after");
    pair.matchesReopened(label + ", after");
  }
});

test("a torn tail that a full disk refuses to isolate is retried without parsing", t => {
  const fault = faults(t);
  const image = Buffer.from(line(row(1)) + line(row(2)) + line(row(3)).slice(0, 60));
  const pair = new Pair(directory(t), image);
  fault.next = { bytes: 0, code: "ENOSPC" };
  for (const retry of [1, 2, 3]) {
    assert.deepEqual(pair.append([row(4)], "refused " + retry), failed("ENOSPC"));
    assert.equal(pair.parsed, 0);
    assert.ok(pair.bytes().equals(image));
  }
  delete fault.next;
  assert.deepEqual(pair.append([row(4)], "healed"), added(1));
  assert.equal(pair.parsed, 0);
  pair.matchesReopened("healed");
});

test("a failed write that left no bytes reparses rows appended by this process, once", t => {
  const fault = faults(t);
  const pair = new Pair(directory(t), line(row(1)) + line(row(2)));
  fault.next = { bytes: 0, code: "EIO" };
  pair.append([row(3)], "first failure");
  pair.append([row(3)], "retry of a view that only came from replay");
  assert.equal(pair.parsed, 0);
  delete fault.next;
  // An invalid typed append stays visible in this process, but a replay rejects it.
  pair.append([row(3), row(4, { slot: -1 })], "healed");
  assert.equal(pair.subject.size(), 4);
  fault.next = { bytes: 0, code: "EIO" };
  pair.append([row(5)], "second failure");
  pair.append([row(5)], "retry over own rows");
  assert.equal(pair.parsed, 4);
  assert.equal(pair.subject.size(), 3);
  pair.append([row(5)], "retry over replayed rows");
  assert.equal(pair.parsed, 0);
  delete fault.next;
  pair.append([row(5)], "healed again");
  pair.matchesReopened("healed again");
});

test("a journal cut back to its replayed bytes after an append loses the appended row again", t => {
  const fault = faults(t);
  const content = line(row(1)) + line(row(2));
  const pair = new Pair(directory(t), content);
  pair.append([row(3)], "accepted");
  fault.next = { bytes: 0, code: "EIO" };
  pair.append([row(4)], "failure");
  delete fault.next;
  pair.external(file => truncateSync(file, Buffer.byteLength(content))); // for example a restored backup
  pair.append([row(4)], "recovered");
  assert.deepEqual(pair.subject.all().map(event => event.id), [1, 2, 4].map(n => row(n).id));
  pair.matchesReopened("recovered");
});

/** Rewrite until the kernel's coarse clock moves, so both stores see a changed file. */
function rewrite(file: string, content: string | Buffer): void {
  const before = statSync(file, { bigint: true });
  do { writeFileSync(file, content); utimesSync(file, before.atime, before.mtime); }
  while (statSync(file, { bigint: true }).ctimeNs === before.ctimeNs);
}

test("a journal changed by another writer between open and recovery is always parsed again", t => {
  const dir = directory(t);
  const kept = line(row(1)) + line(row(2)), torn = line(row(3)).slice(0, 60);
  const changes: Record<string, (file: string) => void> = {
    "same size, one digit changed, mtime restored": file => rewrite(file, (kept + torn).replace("synthetic-1:", "synthetic-9:")),
    "same size, tail changed": file => rewrite(file, kept + torn.slice(0, -1) + "#"),
    "same size, tail now terminated": file => rewrite(file, kept + torn.slice(0, -1) + "\n"),
    "tail completed": file => appendFileSync(file, line(row(3)).slice(60)),
    "more rows after the tail": file => appendFileSync(file, "\n" + line(row(8))),
    "truncated": file => truncateSync(file, Buffer.byteLength(line(row(1)))),
    "emptied": file => truncateSync(file, 0),
    "removed": file => rmSync(file),
    "replaced by another journal": file => { writeFileSync(file + ".new", line(row(7)) + torn); renameSync(file + ".new", file); },
  };
  for (const [label, change] of Object.entries(changes)) for (const readFirst of [false, true]) {
    const pair = new Pair(dir, kept + torn);
    pair.external(change);
    if (readFirst) pair.check(label + ", read");
    const bytes = pair.bytes();
    pair.append([row(4)], label);
    // A read already picks up a longer file that ends in a newline; nothing is left to recover.
    if (bytes.length > 0 && !(readFirst && ["tail completed", "more rows after the tail"].includes(label))) {
      assert.ok(pair.parsed > 0, label + ": changed bytes must be parsed");
    }
    const isolate = bytes.length > 0 && bytes.at(-1) !== 10 ? "\n" : "";
    assert.ok(pair.bytes().equals(Buffer.concat([bytes, Buffer.from(isolate + line(row(4)))])), label);
    pair.matchesReopened(label);
  }
  for (const [label, change] of Object.entries<(file: string) => void>({
    "touched": file => utimesSync(file, 1, 1),
    "same bytes under a new inode": file => { writeFileSync(file + ".new", kept + torn); renameSync(file + ".new", file); },
  })) {
    const pair = new Pair(dir, kept + torn);
    pair.external(change);
    pair.append([row(4)], label);
    assert.equal(pair.parsed, 0, label + ": identical bytes need no second parse");
    pair.matchesReopened(label);
  }
});

test("a journal that changes while it is hashed is neither reused nor healed", t => {
  const file = join(directory(t), "subject.jsonl");
  const content = line(row(1)) + line(row(2)).slice(0, 50);
  writeFileSync(file, content);
  const store = new FileEventStore(file, { logger: { log() {} } as never });
  const original = fs.readSync;
  let armed = true;
  const mocked = t.mock.method(fs, "readSync", ((...args: Parameters<typeof fs.readSync>) => {
    const bytes = original(...args);
    if (armed) { armed = false; appendFileSync(file, "x"); }
    return bytes;
  }) as typeof fs.readSync);
  syncBuiltinESMExports();
  try { assert.throws(() => store.append([row(3)]), /changed during replay; retry recovery/); }
  finally { mocked.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(readFileSync(file, "utf8"), content + "x");
  assert.deepEqual(store.append([row(3)]), { added: 1, duplicates: 0 });
  assert.equal(readFileSync(file, "utf8"), content + "x\n" + line(row(3)));
});

function random(seed: number): (limit: number) => number {
  let state = seed;
  return limit => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) % limit;
  };
}

test("seeded crash, fault and foreign-writer histories match a store that always reparses", t => {
  const dir = directory(t);
  const fault = faults(t);
  let reused = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const next = random(seed);
    let serial = 0;
    const some = () => Array.from({ length: 1 + next(4) }, () => {
      const n = next(3) === 0 ? next(serial + 1) : ++serial;
      const variants: Partial<EventEnvelope>[] = [{}, {}, {}, { transactionIndex: undefined }, { slot: 7 }, { slot: -1 }, { mint: undefined },
        { kind: "launch", payload: { creator: "synthetic-creator-" + n } }];
      return row(n, variants[next(variants.length)]);
    });
    const start = Buffer.from(some().map(line).join("") + (next(3) === 0 ? "{bad}\n" : ""));
    const pair = new Pair(dir, start.subarray(0, start.length - next(120)));
    for (let step = 0; step < 14; step++) {
      const label = `seed ${seed}, step ${step}`;
      const action = next(10);
      if (action < 4) fault.next = { bytes: next(3) === 0 ? next(700) : 0, code: next(2) === 0 ? "ENOSPC" : "EIO" };
      else if (action < 7) delete fault.next;
      else if (action === 7) {
        const cut = pair.bytes().length - next(80);
        if (cut > 0) pair.external(file => truncateSync(file, cut)); // a crash, then a new process
        pair.reopen();
      } else if (action === 8) {
        const bytes = pair.bytes();
        if (bytes.length > 0) {
          bytes[next(bytes.length)] = 32 + next(90);
          pair.external(file => rewrite(file, bytes));
        }
      } else {
        const tail = some().map(line).join("").slice(0, 1 + next(400));
        pair.external(file => { fs.writeFileSync(file, tail, { flag: "a" }); utimesSync(file, 1, 1); });
      }
      const recovering = (pair.subject as unknown as Internals).writeUncertain && pair.bytes().length > 0;
      pair.append(some(), label);
      if (recovering && pair.parsed === 0) reused++;
    }
  }
  assert.ok(reused > 20, "the seeds must exercise reuse, saw " + reused);
});

type Hint = { size: bigint; digest: string; unterminated: boolean };
const hints = (store: FileEventStore) => store as unknown as { replayed: Hint | undefined };

test("a price stored as an object is read back from disk, whatever a caller did to it", t => {
  const dir = directory(t);
  const torn = line(row(3)).slice(0, 60);
  for (const field of ["price", "quoteMint", "quoteDecimals"]) {
    const odd = row(1, { payload: { price: 1, baseSize: 1n, quoteSize: 1n, [field]: { synthetic: 1 } } });
    const pair = new Pair(dir, line(odd) + line(row(2)) + torn);
    const trade = pair.subject.tradesFor(MINTS[1]!)[0] as unknown as Record<string, { synthetic: number }>;
    trade[field]!.synthetic = 666;
    pair.append([row(4)], field);
    assert.ok(pair.parsed > 0, field + ": a mutable value is parsed again");
    assert.deepEqual(pair.subject.all()[0], odd);
    pair.matchesReopened(field);
  }
  const pair = new Pair(dir, line(row(1, { payload: { price: null, baseSize: 1n, quoteSize: 1n, quoteDecimals: null } })) + torn);
  pair.append([row(4)], "null");
  assert.equal(pair.parsed, 0, "null cannot be changed in place");
});

test("replay hint: exact bytes only, dropped by an accepted append and useless if it were not", t => {
  const fault = faults(t);
  const content = line(row(1)) + "{torn";
  const pair = new Pair(directory(t), content);
  const store = hints(pair.subject);
  const opened = store.replayed!;
  assert.deepEqual(opened, { size: BigInt(Buffer.byteLength(content)), unterminated: true,
    digest: createHash("sha256").update(content).digest("hex") });
  pair.append([row(2)], "accepted");
  assert.equal(store.replayed, undefined);
  // Suppose the drop were missed and another writer restored the replayed bytes. The digest that
  // follows accepted appends still differs from the hint, so the extra row is not kept.
  fault.next = { bytes: 0, code: "EIO" };
  pair.append([row(3)], "failure");
  delete fault.next;
  pair.external(file => truncateSync(file, Buffer.byteLength(content)));
  store.replayed = opened;
  pair.append([row(3)], "recovered");
  assert.ok(pair.parsed > 0);
  assert.deepEqual(pair.subject.all().map(event => event.id), [1, 3].map(n => row(n).id));
  pair.matchesReopened("recovered");
});

/** Run one append while the next file opened for reading is another one. */
function openingInstead(t: TestContext, other: string, action: () => unknown): unknown {
  const original = fs.openSync;
  let armed = true;
  const mocked = t.mock.method(fs, "openSync", ((path: string, ...rest: [number]) => {
    const target = armed ? other : path;
    armed = false;
    return original(target, ...rest);
  }) as typeof fs.openSync);
  syncBuiltinESMExports();
  try { return action(); } finally { mocked.mock.restore(); syncBuiltinESMExports(); }
}

test("the hashed file must be the file at the journal path", t => {
  const dir = directory(t);
  const content = line(row(1)) + line(row(2)) + "{torn";
  const pair = new Pair(dir, content);
  // The path now holds other bytes of the same size. The opened file still has the old ones, as
  // when the journal is swapped between the stat and the open.
  const copy = join(dir, "copy.synthetic");
  writeFileSync(copy, content);
  writeFileSync(pair.files[0], content.replace("synthetic-1:", "synthetic-9:"));
  assert.throws(() => openingInstead(t, copy, () => pair.subject.append([row(4)])), /changed during replay; retry recovery/);
  assert.deepEqual(pair.subject.append([row(4)]), { added: 1, duplicates: 0 });
  assert.deepEqual(pair.subject.all().map(event => event.id), [2, 4].map(n => row(n).id), "the rewritten row is refused");
  pair.matchesReopened("swapped");
});

test("a fault at any file check fails the append exactly as a full replay does", t => {
  const file = join(directory(t), "subject.jsonl");
  const content = line(row(1)) + "{torn";
  const calls = { statSync: 3, openSync: 1, fstatSync: 2, readSync: 1 };
  const changed = { name: "Error", code: undefined, message: "event store changed during replay; retry recovery" };
  type Name = keyof typeof calls;
  const compare = (name: Name, nth: number, label: string, expected: object, fault: (call: () => unknown) => unknown): void => {
    const results = [false, true].map(forget => {
      writeFileSync(file, content);
      const store = new FileEventStore(file, { logger: { log() {} } as never });
      if (forget) hints(store).replayed = undefined;
      const original = fs[name] as (...args: unknown[]) => unknown;
      let seen = 0;
      const mocked = t.mock.method(fs, name, ((...args: unknown[]) => {
        const call = () => original(...args);
        return ++seen === nth ? fault(call) : call();
      }) as never);
      syncBuiltinESMExports();
      let result: unknown;
      try { result = outcome(() => store.append([row(3)])); } finally { mocked.mock.restore(); syncBuiltinESMExports(); }
      const bytes = statSync(file, { throwIfNoEntry: false }) === undefined ? null : readFileSync(file, "utf8");
      return { result, state: observed(store), bytes, next: outcome(() => store.append([row(3)])), after: readFileSync(file, "utf8") };
    });
    assert.deepEqual(results[0], results[1], label);
    assert.deepEqual(results[0]!.result, expected, label);
    assert.ok(results[0]!.bytes === content || results[0]!.bytes === null, label + ": nothing is written after a failed check");
    assert.deepEqual(results[0]!.next, added(1), label + ": the next append recovers");
  };
  for (const [name, count] of Object.entries(calls) as [Name, number][]) for (let nth = 1; nth <= count; nth++) {
    compare(name, nth, name + " " + nth + " fails", failed("EIO"),
      () => { throw Object.assign(new Error("synthetic EIO"), { code: "EIO" }); });
  }
  compare("readSync", 1, "one read returns nothing", changed, () => 0);
  for (const nth of [1, 2]) {
    compare("fstatSync", nth, "deleted before fstat " + nth, changed, call => { rmSync(file); return call(); });
  }
});

test("a refresh that rebuilds the view drops the replay hint", t => {
  const fault = faults(t);
  const last = line(row(2));
  const torn = line(row(1)) + last.slice(0, 60);
  const pair = new Pair(directory(t), torn);
  assert.notEqual(hints(pair.subject).replayed, undefined);
  pair.external(file => fs.writeFileSync(file, last.slice(60), { flag: "a" })); // another writer completes the row
  pair.check("read");
  assert.equal(pair.subject.size(), 2);
  assert.equal(hints(pair.subject).replayed, undefined, "the hint described the old view");
  // Cut back to the bytes of the old hint: the completed row is gone from disk and must not survive.
  fault.next = { bytes: 0, code: "EIO" };
  pair.append([row(3)], "failure");
  delete fault.next;
  pair.external(file => truncateSync(file, Buffer.byteLength(torn)));
  pair.append([row(3)], "recovered");
  assert.deepEqual(pair.subject.all().map(event => event.id), [1, 3].map(n => row(n).id));
  pair.matchesReopened("recovered");
});

test("a journal of another size is read once, not hashed first", t => {
  const file = join(directory(t), "subject.jsonl");
  writeFileSync(file, line(row(1)) + "{torn");
  const store = new FileEventStore(file, { logger: { log() {} } as never });
  appendFileSync(file, "x");
  const original = fs.openSync;
  let opened = 0;
  const mocked = t.mock.method(fs, "openSync", ((...args: Parameters<typeof fs.openSync>) => {
    if (args[1] !== "a") opened++; // appendFileSync opens for writing by itself
    return original(...args);
  }) as typeof fs.openSync);
  syncBuiltinESMExports();
  try { store.append([row(3)]); } finally { mocked.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(opened, 1);
});

test("a journal cut short while it is hashed is neither reused nor healed", t => {
  const file = join(directory(t), "subject.jsonl");
  const content = line(row(1)) + "{torn";
  writeFileSync(file, content);
  const store = new FileEventStore(file, { logger: { log() {} } as never });
  const original = fs.readSync;
  const mocked = t.mock.method(fs, "readSync", ((...args: Parameters<typeof fs.readSync>) => {
    truncateSync(file, 10);
    return original(...args);
  }) as typeof fs.readSync);
  syncBuiltinESMExports();
  try { assert.throws(() => store.append([row(3)]), /changed during replay; retry recovery/); }
  finally { mocked.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(readFileSync(file, "utf8"), content.slice(0, 10));
});
