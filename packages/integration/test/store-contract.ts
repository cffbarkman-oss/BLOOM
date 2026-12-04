/** Dev-only contract for local single-writer, append-only strict journals.
 * No database, network, timing dependence, or financial-effect semantics. */
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";

export interface StoreAdapter<T> {
  open(path: string): { append(record: T): unknown; read(): readonly unknown[] };
  record(suffix: string): T;
  mutateInput(record: T): void;
  mutateRead(rows: readonly unknown[]): void;
  duplicate: "reject" | "no-op";
  poisonedReads: "committed" | "deny";
  diagnostic: RegExp;
}

/** Each caller registers a top-level test so the repository's static test
 * declaration count matches actual node:test registration. The cases use
 * independent journals to ensure no corrupt fixture escapes its own test. */
export function fileStoreContract<T>(t: TestContext, adapter: StoreAdapter<T>): void {
  const dir = mkdtempSync(join(tmpdir(), "bark-strict-store-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = (name: string) => join(dir, name + ".synthetic.jsonl");

  // Alias isolation: both incoming nested data and detached read rows.
  const alias = adapter.open(path("alias"));
  const incoming = adapter.record("first");
  alias.append(incoming);
  const snapshot = structuredClone(alias.read());
  assert.equal(snapshot.length, 1, "one acknowledged row");
  adapter.mutateInput(incoming);
  adapter.mutateRead(alias.read());
  assert.deepEqual(alias.read(), snapshot, "caller mutation must not change remembered data");
  assert.deepEqual(adapter.open(path("alias")).read(), snapshot, "replay must match remembered data");

  // Reload is repeatable; retries of an already committed identity don't add
  // a row. Some interfaces use optimistic conflicts, others exact no-ops.
  const replayPath = path("reload");
  const initial = adapter.open(replayPath);
  initial.append(adapter.record("first"));
  initial.append(adapter.record("second"));
  const expected = initial.read();
  assert.equal(expected.length, 2);
  const bytes = readFileSync(replayPath);
  const reopened = adapter.open(replayPath);
  assert.deepEqual(reopened.read(), expected);
  if (adapter.duplicate === "reject") assert.throws(() => reopened.append(adapter.record("first")));
  else reopened.append(adapter.record("first"));
  assert.deepEqual(reopened.read(), expected, "retry changed logical history");
  assert.deepEqual(readFileSync(replayPath), bytes, "retry wrote another row");
  assert.deepEqual(adapter.open(replayPath).read(), expected, "second reload differs");
  const firstRow = bytes.subarray(0, bytes.indexOf(10) + 1);
  assert.ok(firstRow.length > 1, "expected newline-delimited rows");
  appendFileSync(replayPath, firstRow);
  const duplicateBytes = readFileSync(replayPath);
  assert.throws(() => adapter.open(replayPath), "duplicate persisted row must not double count");
  assert.deepEqual(readFileSync(replayPath), duplicateBytes, "reload must not silently rewrite history");

  // Torn and corrupt rows are fail-closed, not silently discarded or joined
  // to the next append. Diagnostics need not include potentially sensitive input.
  for (const [name, tail, diagnostic] of [
    ["torn", "{", undefined],
    ["corrupt", "{}\n", adapter.diagnostic],
  ] as const) {
    const corruptPath = path(name);
    adapter.open(corruptPath).append(adapter.record("first"));
    appendFileSync(corruptPath, tail);
    const corrupted = readFileSync(corruptPath);
    if (diagnostic) assert.throws(() => adapter.open(corruptPath), diagnostic);
    else assert.throws(() => adapter.open(corruptPath));
    assert.deepEqual(readFileSync(corruptPath), corrupted, name + " journal rewritten");
  }

  // Failure after a committed prefix: replace the target with a directory to
  // force a deterministic append error, even under privileged test users.
  // Once restored the old handle must remain poisoned; the failed identity
  // must not have become acknowledged (or counted as a durable duplicate).
  const failurePath = path("write-failure");
  const handle = adapter.open(failurePath);
  handle.append(adapter.record("first"));
  const committed = handle.read();
  const original = readFileSync(failurePath);
  const saved = path("saved");
  renameSync(failurePath, saved);
  mkdirSync(failurePath);
  assert.throws(() => handle.append(adapter.record("second")));
  if (adapter.poisonedReads === "deny") assert.throws(() => handle.read());
  else assert.deepEqual(handle.read(), committed, "failed append advanced in-memory duplicate state");
  rmSync(failurePath, { recursive: true });
  renameSync(saved, failurePath);
  assert.throws(() => handle.append(adapter.record("second")), "failed write retry was acknowledged by poisoned handle");
  assert.throws(() => handle.append(adapter.record("third")), "fresh append not poisoned");
  assert.deepEqual(readFileSync(failurePath), original, "poisoned handle wrote after failure");
  const recovered = adapter.open(failurePath);
  assert.deepEqual(recovered.read(), committed, "failed append changed persisted state");
  recovered.append(adapter.record("second"));
  assert.equal(recovered.read().length, 2, "failed identity must be accepted on valid reopen");
  assert.deepEqual(adapter.open(failurePath).read(), recovered.read());

  // Also exercise a first-ever failed write; it must not accidentally create
  // an empty persisted journal or a phantom record on reopen.
  const emptyPath = path("empty-failure");
  const empty = adapter.open(emptyPath);
  mkdirSync(emptyPath);
  assert.throws(() => empty.append(adapter.record("first")));
  rmSync(emptyPath, { recursive: true });
  assert.throws(() => empty.append(adapter.record("first")));
  assert.equal(existsSync(emptyPath), false);
  const fresh = adapter.open(emptyPath);
  assert.deepEqual(fresh.read(), []);
  fresh.append(adapter.record("first"));
  assert.equal(fresh.read().length, 1);
}
