/** The optional immutable read. All records are synthetic. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileRepository, InMemoryRepository, keepsRevisions, type VersionedRecord } from "../src/repository.js";

interface Row { readonly id: string; readonly synthetic: true; readonly data: { list: { units: bigint }[] } }
const at = "2026-01-01T00:00:00.000Z";
const row = (units: bigint, id = "a"): Row => ({ id, synthetic: true, data: { list: [{ units }] } });

function frozenThroughout(value: unknown): boolean {
  return typeof value !== "object" || value === null || Object.isFrozen(value) && Object.values(value).every(frozenThroughout);
}

test("stored returns one immutable object until a revision is appended", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-stored-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "rows.synthetic.jsonl");
  for (const repository of [new InMemoryRepository<Row>(() => at), new FileRepository<Row>(path, () => at)]) {
    assert.equal(repository.stored("a"), undefined);
    const input = row(1n);
    const returned = repository.append(input, 0);
    const first = repository.stored("a")!;
    assert.ok(frozenThroughout(first));
    assert.throws(() => { first.value.data.list[0].units = 9n; }, TypeError);
    // Everything handed in or out by the other methods stays writable and detached.
    for (const copy of [input, returned.value, repository.get("a")!.value, repository.history("a")[0].value, repository.all()[0].value])
      copy.data.list[0].units = 9n;
    assert.equal(repository.stored("a"), first);
    assert.deepEqual(repository.get("a"), first);
    assert.equal(first.value.data.list[0].units, 1n);
    repository.append(row(5n, "b"), 0);
    assert.equal(repository.stored("a"), first, "another id does not change this one");
    repository.append(row(2n), 1);
    assert.notEqual(repository.stored("a"), first);
    assert.equal(repository.stored("a")!.version, 2);
  }
  const reopened = new FileRepository<Row>(path, () => at);
  assert.ok(frozenThroughout(reopened.stored("a")));
  assert.deepEqual(reopened.stored("a"), reopened.get("a"));
});

test("stored is withheld when a read was replaced", () => {
  class Hiding extends InMemoryRepository<Row> { override get() { return undefined; } }
  const hiding = new Hiding(() => at);
  hiding.append(row(1n), 0);
  assert.equal(hiding.stored("a"), undefined);
  const repository = new InMemoryRepository<Row>(() => at);
  repository.append(row(1n), 0);
  repository.history = () => [];
  assert.equal(repository.stored("a"), undefined);
});

test("writing a revision does not freeze it; asking for it does", () => {
  const written: unknown[] = [];
  class Watching extends InMemoryRepository<Row> { protected override persist(record: VersionedRecord<Row>) { written.push(record); } }
  const repository = new Watching(() => at);
  repository.append(row(1n), 0);
  repository.get("a"); repository.history("a"); repository.all();
  assert.equal(Object.isFrozen(written[0]), false);
  assert.equal(repository.stored("a"), written[0]);
  assert.ok(frozenThroughout(written[0]));
});

test("stored deeply freezes a revision even if persist shallow-froze the outer record", () => {
  class ShallowFreezing extends InMemoryRepository<Row> {
    protected override persist(record: VersionedRecord<Row>) { Object.freeze(record); }
  }
  const repository = new ShallowFreezing(() => at);
  repository.append(row(1n), 0);
  const stored = repository.stored("a");
  assert.ok(stored !== undefined);
  assert.ok(frozenThroughout(stored));
  assert.throws(() => { stored.value.data.list[0]!.units = 99n; }, TypeError);
  assert.equal(repository.get("a")?.value.data.list[0]?.units, 1n);
});

/** One new repository of each class, both with one stored row. */
function bothClasses(t: { after(fn: () => void): void }): InMemoryRepository<Row>[] {
  const dir = mkdtempSync(join(tmpdir(), "bark-keeps-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const both = [new InMemoryRepository<Row>(() => at), new FileRepository<Row>(join(dir, "rows.synthetic.jsonl"), () => at)];
  for (const repository of both) repository.append(row(1n), 0);
  return both;
}

test("keepsRevisions accepts both repository classes, also after writes and a reopened file", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-keeps-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "rows.synthetic.jsonl");
  for (const repository of [new InMemoryRepository<Row>(() => at), new FileRepository<Row>(path, () => at)]) {
    assert.equal(keepsRevisions(repository), true, "an empty repository");
    repository.append(row(1n), 0);
    repository.stored("a");
    assert.equal(keepsRevisions(repository), true);
  }
  assert.equal(keepsRevisions(new FileRepository<Row>(path, () => at)), true);
});

test("keepsRevisions refuses a subclass, even one that changes nothing", () => {
  class Same extends InMemoryRepository<Row> {}
  class SameFile extends FileRepository<Row> {}
  assert.equal(keepsRevisions(new Same(() => at)), false);
  assert.equal(keepsRevisions(new SameFile(join(tmpdir(), "bark-keeps-never-written.synthetic.jsonl"), () => at)), false);
  // The reverse case: made by the constructor, but with the prototype of a subclass.
  assert.equal(keepsRevisions(Reflect.construct(InMemoryRepository, [() => at], Same)), false);
});

test("keepsRevisions refuses a proxy, and no trap of it runs", t => {
  for (const repository of bothClasses(t)) {
    const transparent = new Proxy(repository, {});
    assert.equal(transparent.stored("a"), repository.stored("a"), "the proxy answers like the repository");
    assert.equal(keepsRevisions(transparent), false);
    const trapped = new Proxy(repository, new Proxy({}, { get: (_target, trap) => { throw new Error("trap ran: " + String(trap)); } }));
    assert.equal(keepsRevisions(trapped), false);
    const { proxy, revoke } = Proxy.revocable(repository, {});
    revoke();
    assert.equal(keepsRevisions(proxy), false);
    assert.equal(keepsRevisions(repository), true, "the repository behind them still counts");
  }
});

test("keepsRevisions refuses each replaced read until the host takes it back", t => {
  for (const repository of bothClasses(t)) {
    for (const name of ["get", "history", "all", "stored"] as const) {
      const original = repository[name];
      // Same answers, but the promise is now the host's.
      Object.assign(repository, { [name]: (id: string): unknown => Reflect.apply(original, repository, [id]) });
      assert.equal(keepsRevisions(repository), false, name);
      Object.assign(repository, { [name]: original });
      assert.equal(keepsRevisions(repository), true, name + " put back");
      let asked = 0;
      Object.defineProperty(repository, name, { configurable: true, get() { asked++; return original; } });
      assert.equal(keepsRevisions(repository), false, name + " as an accessor can answer differently next time");
      assert.equal(asked, 0, "the accessor is not run");
      Reflect.deleteProperty(repository, name);
      assert.equal(keepsRevisions(repository), true, name + " removed");
    }
  }
});

test("keepsRevisions refuses a read replaced for the whole class", t => {
  const both = bothClasses(t);
  const patched = t.mock.method(InMemoryRepository.prototype, "history", () => []);
  for (const repository of both) assert.equal(keepsRevisions(repository), false);
  patched.mock.restore();
  for (const repository of both) assert.equal(keepsRevisions(repository), true);
});

test("keepsRevisions refuses an own revision, whatever it holds", t => {
  for (const repository of bothClasses(t)) {
    for (const property of [{ value: repository.revision }, { value: undefined }, { get: () => { throw new Error("the accessor ran"); } }]) {
      Object.defineProperty(repository, "revision", { configurable: true, ...property });
      assert.equal(keepsRevisions(repository), false);
      Reflect.deleteProperty(repository, "revision");
      assert.equal(keepsRevisions(repository), true);
    }
  }
});

test("keepsRevisions refuses copies and everything that is no repository", t => {
  for (const repository of bothClasses(t)) {
    const structural = { append: repository.append, get: repository.get, history: repository.history, all: repository.all,
      stored: repository.stored, replayRevisions: repository.replayRevisions };
    assert.equal(keepsRevisions(structural), false);
    assert.equal(keepsRevisions(Object.create(repository)), false);
    // Shares the prototype and the rows, but its count stands still while the rows change.
    const copy = Object.assign(Object.create(Object.getPrototypeOf(repository) as object) as InMemoryRepository<Row>, repository);
    repository.append(row(2n), 1);
    assert.deepEqual([copy.stored("a")!.version, copy.revision, repository.revision], [2, 1, 2]);
    assert.equal(keepsRevisions(copy), false);
  }
  for (const other of [undefined, null, 1, "a", {}, [], () => {}, InMemoryRepository, InMemoryRepository.prototype, FileRepository.prototype])
    assert.equal(keepsRevisions(other), false);
});

test("keepsRevisions answers within 20 microseconds at p99 over 10,000 calls", t => {
  for (const repository of bothClasses(t)) {
    for (let i = 0; i < 2_000; i++) keepsRevisions(repository);
    const times: bigint[] = [];
    for (let i = 0; i < 10_000; i++) {
      const start = process.hrtime.bigint();
      const kept = keepsRevisions(repository);
      times.push(process.hrtime.bigint() - start);
      assert.equal(kept, true);
    }
    const p99 = times.sort((a, b) => a < b ? -1 : a > b ? 1 : 0)[9_899]!;
    t.diagnostic(`${repository.constructor.name}: p50 ${times[4_999]} ns, p99 ${p99} ns`);
    assert.ok(p99 < 20_000n, `p99 was ${p99} ns`);
  }
});
