/** Replaying revisions that were recorded elsewhere. Every record and journal here is synthetic. */
import assert from "node:assert/strict";
import fs, { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import {
  decodeFileRepositoryRecord, FileRepository, InMemoryRepository, MAX_REPLAY_REVISIONS, RevisionReplayError,
  type Project, type ReplayedRevision, type Repository, type RevisionReplayReason, type VersionedRecord,
} from "../src/index.js";
import { repositoryFixture } from "./fixtures/repository.synthetic.js";

interface Row { readonly id: string; readonly data: unknown }
type Revision<T = Row> = VersionedRecord<T>;

const at = "2026-01-01T00:00:00.000Z";
const clock = () => at;
const LATCHED = { message: "Repository write failed previously; reopen and validate the log" };
const CHANGED = { message: "Repository log changed since this instance read it; reopen and validate the log" };

function revision(id: string, version: number, data: unknown = `${id}${version}`, recordedAt = at): Revision {
  return { id, version, revisionId: JSON.stringify([id, version]), recordedAt, value: { id, data } };
}
const outcome = ({ id, version, revisionId }: Revision, what: ReplayedRevision["outcome"]): ReplayedRevision =>
  ({ id, version, revisionId, outcome: what });

function scratch(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "bark-project-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const open = (path: string) => new FileRepository<Row>(path, clock);
const journal = (path: string) => existsSync(path) ? readFileSync(path, "utf8") : "";
const lines = (path: string) => journal(path).split("\n").slice(0, -1).map(line => decodeFileRepositoryRecord<Row>(line));

/** Runs the same checks on the memory store and on a file store in a directory of its own. */
function bothStores(t: TestContext, check: (repository: InMemoryRepository<Row>, path?: string) => void): void {
  check(new InMemoryRepository<Row>(clock));
  const path = join(scratch(t), "rows.synthetic.jsonl");
  check(open(path), path);
}

/** Everything that a caller can see, to compare before and after a refused batch. */
function visible(repository: InMemoryRepository<Row>, path?: string) {
  const all = repository.all();
  return {
    all, histories: all.map(({ id }) => repository.history(id)), size: repository.size,
    revision: repository.revision, bytes: path === undefined ? undefined : journal(path),
  };
}

function refusal(call: () => unknown): RevisionReplayError {
  try {
    call();
  } catch (error) {
    assert.ok(error instanceof RevisionReplayError, String(error));
    assert.equal(error.name, "RevisionReplayError");
    return error;
  }
  return assert.fail("the batch must be refused");
}

/** The batch is refused for this reason at this index, and nothing about the store changes. */
function assertRefused(repository: InMemoryRepository<Row>, path: string | undefined, batch: readonly Revision[],
  reason: RevisionReplayReason, index: number | undefined, revisionId?: string): RevisionReplayError {
  const before = visible(repository, path);
  const error = refusal(() => repository.replayRevisions(batch));
  assert.deepEqual([error.reason, error.index, error.revisionId], [reason, index, revisionId]);
  assert.deepEqual(visible(repository, path), before);
  return error;
}

test("a project log replays through the repository port, and a repeat changes nothing", t => {
  const dir = scratch(t);
  const [from, to] = [join(dir, "from.synthetic.jsonl"), join(dir, "to.synthetic.jsonl")];
  const source = new FileRepository<Project>(from, clock);
  const project = repositoryFixture.project();
  source.append(project, 0);
  source.append({ ...project, id: "synthetic-other" }, 0);
  source.append({ ...project, templateVersion: "synthetic-v2" }, 1);
  const log = readFileSync(from, "utf8").trimEnd().split("\n").map(line => decodeFileRepositoryRecord<Project>(line));

  const file = new FileRepository<Project>(to, () => assert.fail("a replay keeps the recorded time"));
  const port: Repository<Project> = file;
  assert.deepEqual(port.replayRevisions!(log).map(({ outcome }) => outcome), ["added", "added", "added"]);
  assert.equal(readFileSync(to, "utf8"), readFileSync(from, "utf8"), "a log in order is reproduced byte for byte");
  assert.deepEqual(file.all(), source.all());
  assert.equal(file.get(project.id)?.value.supply.fixedSupply.units, 900719925474099312345n);

  // A repeat keeps what readers may cache, and does not even touch the journal.
  const stored = file.stored(project.id);
  rmSync(to);
  assert.deepEqual(port.replayRevisions!(log).map(({ outcome }) => outcome), ["repeated", "repeated", "repeated"]);
  assert.equal(existsSync(to), false);
  assert.equal(file.revision, 3);
  assert.equal(file.stored(project.id), stored);
  assert.deepEqual(port.replayRevisions!([]), []);
});

test("a late or conflicting listing revision never replaces a newer one", t => {
  bothStores(t, (repository, path) => {
    const listed = revision("listing", 1, { status: "listed", units: 10n });
    const delisted = revision("listing", 2, { status: "delisted", units: 10n });
    repository.replayRevisions([listed, delisted]);
    const latest = repository.stored("listing");

    assert.deepEqual(repository.replayRevisions([listed]), [outcome(listed, "repeated")]);
    assert.equal(repository.stored("listing"), latest);
    // The other revisions in these batches are valid, but stay out.
    const [before, after] = [revision("a", 1), revision("z", 1)];
    for (const changed of [
      { status: "delisted", units: 10n }, { status: "listed", units: 11n }, { status: "listed", units: "10" },
      { status: "listed", units: 10 }, { status: "listed" }, { status: "listed", units: 10n, note: null },
    ]) {
      const error = assertRefused(repository, path, [before, revision("listing", 1, changed), after], "conflict", 1, listed.revisionId);
      assert.match(error.message, /^Revision replay refused: \["listing",1\] at index 1 differs from the revision already known$/);
    }
    assertRefused(repository, path, [{ ...listed, recordedAt: "2026-01-01T00:00:00Z" }], "conflict", 0, listed.revisionId);
    assertRefused(repository, path, [revision("listing", 3), revision("listing", 2, "other")], "conflict", 1, delisted.revisionId);
    // Two versions of one new revision: neither is trusted.
    assertRefused(repository, path, [revision("listing", 3, "one"), revision("listing", 3, "two")], "conflict", 1, '["listing",3]');

    const next = revision("listing", 3, { status: "listed", units: 12n });
    assert.deepEqual(repository.replayRevisions([delisted, next, next, listed]),
      [outcome(delisted, "repeated"), outcome(next, "added"), outcome(next, "repeated"), outcome(listed, "repeated")]);
    assert.deepEqual(repository.history("listing"), [listed, delisted, next]);
    if (path !== undefined) assert.deepEqual(open(path).history("listing"), [listed, delisted, next]);
  });
});

test("object key order is not a conflict, array order is", t => {
  bothStores(t, (repository, path) => {
    repository.replayRevisions([revision("a", 1, { x: 1n, list: [1, 2] })]);
    const [first] = repository.history("a");
    const { value, recordedAt, ...rest } = revision("a", 1, { list: [1, 2], x: 1n });
    assert.deepEqual(repository.replayRevisions([{ recordedAt, value: { data: value.data, id: "a" }, ...rest }]), [outcome(first, "repeated")]);
    assertRefused(repository, path, [revision("a", 1, { x: 1n, list: [2, 1] })], "conflict", 0, first.revisionId);
    // An own "__proto__" key is data like any other.
    const own = JSON.parse('{"__proto__":{"y":1}}') as object;
    repository.replayRevisions([revision("b", 1, own)]);
    assertRefused(repository, path, [revision("b", 1, {})], "conflict", 0, '["b",1]');
    assert.deepEqual(repository.replayRevisions([revision("b", 1, own)]).map(({ outcome }) => outcome), ["repeated"]);
  });
});

test("a missing version refuses the batch until the gap is filled", t => {
  bothStores(t, (repository, path) => {
    const error = assertRefused(repository, path, [revision("b", 1), revision("a", 4), revision("a", 1), revision("a", 3)], "gap", 1, '["a",4]');
    assert.match(error.message, /\["a",4\] at index 1 needs version 2 first$/);
    // The earliest refusal in batch order is the one reported, whatever its reason.
    assertRefused(repository, path, [revision("z", 1), revision("z", 1, "other"), revision("a", 2)], "conflict", 1, '["z",1]');
    assertRefused(repository, path, [revision("a", 2), revision("z", 1), revision("z", 1, "other")], "gap", 0, '["a",2]');

    // `a` waits for its first version, so `b` is stored first.
    const batch = [revision("a", 3), revision("b", 1), revision("a", 2), revision("a", 1), revision("b", 2)];
    assert.deepEqual(repository.replayRevisions(batch), batch.map(item => outcome(item, "added")));
    assert.deepEqual(repository.all(), [revision("b", 2), revision("a", 3)]);
    if (path !== undefined) {
      assert.deepEqual(lines(path).map(({ revisionId }) => revisionId), ['["b",1]', '["a",1]', '["a",2]', '["a",3]', '["b",2]']);
      assert.deepEqual(visible(open(path), path), visible(repository, path));
    }
  });
});

/** Small seeded generator (mulberry32), so every run sees the same batches. */
function random(seed: number): (below: number) => number {
  let state = seed;
  return below => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

/** What a batch must do, worked out one arrival at a time instead of by sorting. */
function arrive(log: readonly Revision[], batch: readonly Revision[]): { log: Revision[]; refused?: [RevisionReplayReason, number] } {
  const next = [...log], waiting = new Map<string, Revision>();
  const count = (id: string) => next.filter(item => item.id === id).length;
  for (const item of batch) {
    if (!waiting.has(item.revisionId)) waiting.set(item.revisionId, item);
    for (let ready; (ready = waiting.get(JSON.stringify([item.id, count(item.id) + 1]))) !== undefined;) next.push(ready);
  }
  const text = (item: Revision) => item.recordedAt + JSON.stringify(item.value.data);
  for (const [index, item] of batch.entries()) {
    const known = next.find(({ revisionId }) => revisionId === item.revisionId);
    if (known === undefined) return { log: [...log], refused: ["gap", index] };
    if (text(known) !== text(item)) return { log: [...log], refused: ["conflict", index] };
  }
  return { log: next };
}

test("random repeated, shuffled, incomplete and conflicting batches match a step by step model", t => {
  const pick = random(20261230), dir = scratch(t);
  const seen = { added: 0, unchanged: 0, conflict: 0, gap: 0 };
  for (let run = 0; run < 60; run++) {
    const path = join(dir, `${run}.synthetic.jsonl`);
    const memory = new InMemoryRepository<Row>(clock), file = open(path);
    let log: Revision[] = [];
    for (let step = 0; step < 8; step++) {
      const repeats = log.length > 0 && pick(3) === 0;
      const batch = Array.from({ length: 1 + pick(6) }, () => {
        if (repeats) return log[pick(log.length)];
        const id = "abc"[pick(3)], version = 1 + pick(log.filter(item => item.id === id).length + 2);
        const recordedAt = pick(20) === 0 ? "2026-01-01T00:00:01Z" : at;
        return revision(id, version, pick(8) === 0 ? "other" : `${id}${version}`, recordedAt);
      });
      const expected = arrive(log, batch);
      for (const repository of [memory, file]) {
        if (expected.refused !== undefined) {
          const [reason, index] = expected.refused;
          assertRefused(repository, repository === file ? path : undefined, batch, reason, index, batch[index].revisionId);
        } else {
          const added = repository.replayRevisions(batch).filter(({ outcome }) => outcome === "added").length;
          assert.equal(added, expected.log.length - log.length);
        }
        const ids = [...new Set(expected.log.map(({ id }) => id))];
        const histories = ids.map(id => expected.log.filter(item => item.id === id));
        assert.deepEqual(ids.map(id => repository.history(id)), histories);
        assert.deepEqual(repository.all(), histories.map(history => history.at(-1)));
        assert.equal(repository.revision, expected.log.length);
      }
      assert.deepEqual(lines(path), expected.log, "the journal holds the revisions in arrival order");
      seen[expected.refused?.[0] as "gap" | "conflict" ?? (expected.log.length > log.length ? "added" : "unchanged")]++;
      log = expected.log;
    }
    assert.deepEqual(visible(open(path), path), visible(file, path));
  }
  t.diagnostic(JSON.stringify(seen));
  for (const [kind, times] of Object.entries(seen)) assert.ok(times >= 25, `${kind}: ${times}`);
});

test("one malformed revision refuses the whole batch and names its position", t => {
  const good = revision("a", 1);
  const { recordedAt: _time, ...untimed } = good;
  const cyclic: { self?: unknown } = {};
  cyclic.self = cyclic;
  const malformed: unknown[] = [
    undefined, null, "a", 1n, [], [good], untimed, { ...good, extra: 1 }, { ...good, extra: undefined },
    ...[0, -1, -0, 1.5, 2 ** 53, NaN, "1", 1n].map(version => ({ ...good, version })),
    { ...good, version: 2 }, { ...good, id: "b" }, { ...good, revisionId: "a1" }, { ...good, revisionId: '["a", 1]' },
    ...["", "2026-02-30T00:00:00Z", "2026-01-01T00:00:00", "2026-01-01T00:00:00+00:00", 0].map(recordedAt => ({ ...good, recordedAt })),
    { ...good, value: { id: "b" } }, { ...good, value: null }, { ...good, value: { data: 1 } }, { ...good, value: ["a"] },
    ...[undefined, NaN, -0, new Date(0), new Map(), () => 1, cyclic, [, 1]].map(data => ({ ...good, value: { id: "a", data } })),
    Object.defineProperty({ ...good }, "value", { enumerable: true, get: () => good.value }),
    Object.assign(Object.create({ inherited: true }) as object, good),
  ];
  bothStores(t, (repository, path) => {
    repository.replayRevisions([revision("held", 1)]);
    for (const [i, item] of malformed.entries()) {
      const error = assertRefused(repository, path, [revision("b", 1), item as Revision, revision("held", 2)], "invalid-revision", 1);
      assert.ok(error.cause instanceof Error, `malformed case ${i}`);
    }
    const holes: Revision[] = [good];
    holes.length = 2;
    assertRefused(repository, path, holes, "invalid-revision", 1);
    for (const batch of [undefined, null, good, "[]", { length: 1, 0: good }, new Set([good])]) {
      assertRefused(repository, path, batch as unknown as Revision[], "invalid-batch", undefined);
    }
  });
});

test("an oversized batch is refused unread, a full one is replayed", () => {
  const repository = new InMemoryRepository<Row>(clock);
  let reads = 0;
  const batch = Array.from({ length: MAX_REPLAY_REVISIONS }, (_, i) => revision(`id${i % 100}`, 1 + Math.floor(i / 100)));
  const oversized = [...batch, revision("last", 1)];
  Object.defineProperty(oversized, 0, { get: () => { reads++; return batch[0]; } });
  assertRefused(repository, undefined, oversized, "invalid-batch", undefined);
  assert.equal(reads, 0);
  assert.equal(repository.replayRevisions(batch.reverse()).length, MAX_REPLAY_REVISIONS);
  assert.deepEqual([repository.size, repository.revision], [100, MAX_REPLAY_REVISIONS]);
});

test("a value too deep to read back is never stored", t => {
  const nested = (depth: number) => {
    let data: unknown = 1n;
    for (let i = 0; i < depth; i++) data = { data };
    return data;
  };
  bothStores(t, (repository, path) => {
    // The revision and its value are two levels themselves.
    repository.replayRevisions([revision("deep", 1, nested(198))]);
    const error = assertRefused(repository, path, [revision("a", 1), revision("a", 2, nested(199))], "invalid-revision", 1);
    assert.match(String(error.cause), /nested too deeply/);
    assertRefused(repository, path, [revision("a", 1, nested(100_000))], "invalid-revision", 0);
    // An appended value has no fixed limit. It can be read again, or the append left nothing.
    let refused = 0;
    for (const [i, depth] of [500, 1_000, 2_000, 3_000, 5_000, 20_000].entries()) {
      const id = `append${i}`, before = path && journal(path);
      try {
        repository.append({ id, data: nested(depth) }, 0);
      } catch {
        refused++;
        assert.equal(repository.stored(id)?.version, undefined, `depth ${depth}`);
        assert.equal(path && journal(path), before, `depth ${depth}`);
        continue;
      }
      assert.equal(repository.get(id)?.version, 1);
    }
    assert.ok(refused > 0);
    assert.equal(repository.all().length, repository.size);
  });
});

test("stored revisions are detached from the batch, the results and the reads that follow", t => {
  bothStores(t, (repository, path) => {
    const data = { list: [{ units: 1n }] };
    const batch = [revision("a", 1, data)];
    const outcomes = repository.replayRevisions(batch);
    const bytes = path && journal(path);
    data.list[0].units = 9n;
    data.list.push({ units: 9n });
    Object.assign(batch[0], { version: 7 });
    Object.assign(batch[0].value, { data: null });
    Object.assign(outcomes[0], { version: 7 });
    batch.length = 0;
    Object.assign(repository.get("a")!.value, { data: null });
    const expected = revision("a", 1, { list: [{ units: 1n }] });
    assert.deepEqual(repository.history("a"), [expected]);
    assert.deepEqual(repository.stored("a"), expected);
    assert.equal(path && journal(path), bytes);
    // A frozen revision can go straight from one repository into another.
    const copy = new InMemoryRepository<Row>(clock);
    copy.replayRevisions([repository.stored("a")!]);
    assert.notEqual(copy.stored("a"), repository.stored("a"));
    assert.deepEqual(copy.stored("a"), expected);
  });
});

test("caller code that runs while the batch is read cannot cause an overwrite", t => {
  bothStores(t, (repository, path) => {
    repository.replayRevisions([revision("a", 1)]);
    // Reading the second position appends a newer revision that the batch does not know.
    const batch = [revision("a", 2, "batch"), revision("b", 1)];
    let intervene = true;
    Object.defineProperty(batch, 1, { get() {
      if (intervene) repository.append({ id: "a", data: "intervening" }, 1);
      intervene = false;
      return revision("b", 1);
    } });
    const error = refusal(() => repository.replayRevisions(batch));
    assert.deepEqual([error.reason, error.index], ["conflict", 0]);
    assert.deepEqual(repository.all(), [revision("a", 2, "intervening")]);
    if (path !== undefined) assert.deepEqual(lines(path), [revision("a", 1), revision("a", 2, "intervening")]);

    // A revision that changes between reads is stored as it was read, once.
    let reads = 0;
    const shifting = new Proxy(revision("c", 1), { getOwnPropertyDescriptor(target, key) {
      const property = Reflect.getOwnPropertyDescriptor(target, key);
      return key === "value" ? { ...property, configurable: true, value: { id: "c", data: ++reads } } : property;
    } });
    repository.replayRevisions([shifting]);
    assert.equal(reads, 1);
    assert.deepEqual(repository.get("c"), revision("c", 1, 1));
  });
});

test("a custom store persists only the new revisions, and its failure keeps them out of memory", () => {
  const written: string[] = [];
  let full = false;
  class Custom extends InMemoryRepository<Row> {
    protected override persist({ revisionId }: Revision) {
      if (full) throw new Error("synthetic full store");
      written.push(revisionId);
    }
  }
  const repository = new Custom(clock);
  repository.replayRevisions([revision("a", 1), revision("a", 2)]);
  repository.replayRevisions([revision("a", 3), revision("a", 2)]);
  assert.deepEqual(written, ['["a",1]', '["a",2]', '["a",3]']);
  full = true;
  const before = visible(repository);
  assert.throws(() => repository.replayRevisions([revision("b", 1)]), /synthetic full store/);
  assert.deepEqual(visible(repository), before);
});

/** Replaces functions of node:fs for the length of one call. */
function withFs<T>(changes: Partial<typeof fs>, call: () => T): T {
  const original = Object.fromEntries(Object.keys(changes).map(name => [name, fs[name as keyof typeof fs]]));
  Object.assign(fs, changes);
  syncBuiltinESMExports();
  try {
    return call();
  } finally {
    Object.assign(fs, original);
    syncBuiltinESMExports();
  }
}
const fault = (code: string) => Object.assign(new Error(`synthetic ${code}`), { code });
/** A disk that fills up: a write stores its first bytes and then fails. */
const shortWrite = (bytes: number) => ({
  appendFileSync: ((file: number, text: string) => {
    fs.writeSync(file, text.slice(0, bytes));
    throw fault("ENOSPC");
  }) as typeof fs.appendFileSync,
});

test("a batch is one write, and a write that fails half way is undone", t => {
  const path = join(scratch(t), "short.synthetic.jsonl");
  const held = revision("a", 1), batch = [revision("a", 2), revision("b", 1), revision("a", 3)];
  open(path).replayRevisions([held]);
  const before = journal(path);
  const line = before.length;
  // Nothing, part of a line, exactly one line, and all but the last byte.
  for (const bytes of [0, 10, line, 2 * line + 5, 3 * line - 1]) {
    const repository = open(path);
    withFs(shortWrite(bytes), () => {
      assert.throws(() => repository.replayRevisions(batch), { code: "ENOSPC" });
      assert.equal(journal(path), before, `after ${bytes} bytes`);
    });
    // Reads still serve. Writing waits for a fresh look at the log, as after any failed append.
    assert.deepEqual(repository.all(), [held]);
    assert.deepEqual(repository.replayRevisions([held]), [outcome(held, "repeated")]);
    assert.throws(() => repository.replayRevisions(batch), LATCHED);
    assert.throws(() => repository.append({ id: "a", data: 2 }, 1), LATCHED);
    assert.equal(journal(path), before);
  }
  const single = open(path);
  withFs(shortWrite(10), () => assert.throws(() => single.append({ id: "a", data: 2 }, 1), { code: "ENOSPC" }));
  assert.equal(journal(path), before, "a single append is undone as well");

  let writes = 0;
  const { appendFileSync } = fs;
  const repository = open(path);
  withFs({ appendFileSync: (...args) => { writes++; appendFileSync(...args); } }, () => repository.replayRevisions(batch));
  assert.equal(writes, 1);
  assert.deepEqual(lines(path), [held, ...batch]);
  assert.deepEqual(visible(open(path), path), visible(repository, path));
});

test("a write that can be neither finished nor undone is reported, and a repeat repairs the log", t => {
  const path = join(scratch(t), "crash.synthetic.jsonl");
  const batch = [revision("a", 1), revision("b", 1), revision("a", 2)];
  const repository = open(path);
  withFs({ ...shortWrite(150), ftruncateSync: () => { throw fault("EIO"); } }, () => {
    assert.throws(() => repository.replayRevisions(batch), (error: unknown) => {
      assert.ok(error instanceof AggregateError);
      assert.match(error.message, /could not be undone/);
      assert.deepEqual(error.errors.map(({ code }: NodeJS.ErrnoException) => code), ["ENOSPC", "EIO"]);
      return true;
    });
  });
  assert.deepEqual(repository.all(), []);
  assert.throws(() => repository.replayRevisions(batch), LATCHED);
  // A torn line is never read as history, exactly as before.
  const torn = journal(path);
  assert.equal(torn.length, 150);
  assert.throws(() => open(path), { message: "Incomplete repository log" });
  // Cut between two lines, as a crash might do, the log is completed by the same batch.
  writeFileSync(path, torn.slice(0, torn.lastIndexOf("\n") + 1));
  const reopened = open(path);
  assert.equal(reopened.revision, 1);
  assert.deepEqual(reopened.replayRevisions(batch).map(({ outcome }) => outcome), ["repeated", "added", "added"]);
  assert.deepEqual(lines(path), batch);
});

test("a stale handle cannot write behind revisions it has not read", t => {
  const dir = scratch(t);
  const writes: ((stale: FileRepository<Row>) => unknown)[] = [
    stale => stale.append({ id: "a", data: "stale" }, 1),
    stale => stale.append({ id: "other", data: "stale" }, 0),
    stale => stale.replayRevisions([revision("a", 2, "stale")]),
  ];
  for (const [i, write] of writes.entries()) {
    const path = join(dir, `${i}.synthetic.jsonl`);
    open(path).replayRevisions([revision("a", 1)]);
    const stale = open(path);
    open(path).replayRevisions([revision("a", 2, "newer")]);
    const bytes = journal(path);
    assert.throws(() => write(stale), CHANGED);
    assert.equal(journal(path), bytes);
    assert.deepEqual(open(path).all(), [revision("a", 2, "newer")], "the newer revision is still readable");
  }
  // A journal that vanished must not restart in the middle of a history.
  const path = join(dir, "gone.synthetic.jsonl");
  const repository = open(path);
  repository.replayRevisions([revision("a", 1), revision("a", 2, "雪")]);
  repository.append({ id: "a", data: 3 }, 2);
  rmSync(path);
  assert.throws(() => repository.append({ id: "a", data: 4 }, 3), CHANGED);
  assert.equal(journal(path), "");
});

test("journals written before this feature still open, replay and grow without a rewrite", t => {
  const path = join(scratch(t), "existing.synthetic.jsonl");
  const existing = [
    String.raw`{"id":"synthetic-A","version":1,"revisionId":"[\"synthetic-A\",1]","recordedAt":"2025-12-31T23:59:59Z","value":["object",[["id","synthetic-A"],["data",["bigint","900719925474099312345"]]]]}`,
    String.raw`{"id":"synthetic-雪","version":1,"revisionId":"[\"synthetic-雪\",1]","recordedAt":"2026-01-01T00:00:00.5Z","value":["object",[["id","synthetic-雪"],["data",["array",["bigint","1"]]]]]}`,
    String.raw`{"revisionId":"[\"synthetic-A\",2]","version":2e0,"id":"synthetic-A","recordedAt":"2025-01-01T00:00:00.000Z","value":["object",[["id","synthetic-A"],["data",0.25]]]}`,
  ].join("\n") + "\n";
  writeFileSync(path, existing);
  const log = lines(path);
  assert.deepEqual(log.map(({ value }) => value.data), [900719925474099312345n, ["bigint", "1"], 0.25]);
  const repository = open(path);
  assert.deepEqual(repository.replayRevisions(log), log.map(item => outcome(item, "repeated")));
  assert.equal(journal(path), existing);
  const next = revision("synthetic-A", 3);
  repository.replayRevisions([next, ...log]);
  assert.ok(journal(path).startsWith(existing));
  assert.deepEqual(open(path).history("synthetic-A"), [log[0], log[2], next]);
});
