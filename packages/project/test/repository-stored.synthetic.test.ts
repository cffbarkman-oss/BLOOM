/** The optional immutable read. All records are synthetic. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileRepository, InMemoryRepository, type VersionedRecord } from "../src/repository.js";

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
