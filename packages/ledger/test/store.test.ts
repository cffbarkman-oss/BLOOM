import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileLedgerStore, InMemoryLedgerStore, RecordConflictError } from "../src/store.js";
import type { LedgerStore } from "../src/store.js";
import type { LedgerRecord } from "../src/types.js";
import {
  SYNTHETIC_AMOUNT, syntheticEntitlement, syntheticJournal, syntheticPeriod, syntheticReceipt,
} from "./fixtures/records.synthetic.js";

function recordsFixture(): LedgerRecord[] {
  // Arbitrary supplied records, deliberately not a derived entitlement or settlement.
  return [syntheticJournal(), syntheticEntitlement(), syntheticPeriod(), syntheticReceipt()];
}

/** Both implementations must record exactly the same detached, insertion-ordered facts. */
function storeContract(store: LedgerStore): void {
  assert.deepEqual(store.records(), []);
  const inputs = recordsFixture();
  const original = structuredClone(inputs);
  for (const entry of inputs) {
    assert.equal(entry.synthetic, true);
    assert.equal(store.append(entry), "appended");
  }
  assert.deepEqual(store.records(), original);

  // Identical records (including idempotency keys where present) must not be appended twice.
  for (const entry of original) assert.equal(store.append(structuredClone(entry)), "duplicate");
  const { kind, ...journalFields } = syntheticJournal();
  assert.equal(store.append({ ...journalFields, kind }), "duplicate");
  assert.deepEqual(store.records(), original);

  // Reused IDs with differing content and reused keys with differing IDs are conflicts.
  assert.throws(() => store.append(syntheticReceipt({ claimRequestId: "synthetic-other-request" })), RecordConflictError);
  assert.throws(() => store.append(syntheticReceipt({ id: "synthetic-receipt-other" })), RecordConflictError);
  assert.throws(() => store.append(syntheticReceipt({ idempotencyKey: "synthetic-other-receipt-key" })), RecordConflictError);
  assert.throws(() => store.append(syntheticJournal({ amount: 1n })), RecordConflictError);
  assert.throws(() => store.append(syntheticJournal({ id: "synthetic-other-journal" })), RecordConflictError);
  assert.throws(() => store.append(syntheticEntitlement({ amount: 1n })), RecordConflictError);
  assert.throws(() => store.append(syntheticPeriod({ endsAt: "2026-01-03T00:00:00.000Z" })), RecordConflictError);
  assert.deepEqual(store.records(), original);

  // Runtime inputs can bypass TypeScript, but malformed shapes must not alter the log.
  const invalid = syntheticJournal({ id: "synthetic-malformed", idempotencyKey: "synthetic-malformed-key" });
  const { evidence: _evidence, ...missingEvidence } = invalid;
  for (const malformed of [
    { ...invalid, amount: 1 },
    { ...invalid, asset: { ...invalid.asset, decimals: -0 } },
    missingEvidence,
    { ...invalid, unexpected: true },
    { ...invalid, evidence: { status: "missing" } },
  ]) {
    assert.throws(() => store.append(malformed as unknown as LedgerRecord));
    assert.deepEqual(store.records(), original);
  }

  // A caller must not gain a reference that can rewrite stored facts after append or read.
  const input = inputs[0];
  const returned = store.records();
  const read = returned[0];
  assert.ok(input.kind === "journalEntry");
  assert.ok(read.kind === "journalEntry");
  Reflect.set(input.debitAccount, "id", "synthetic-mutated-input");
  Reflect.set(read.creditAccount, "id", "synthetic-mutated-read");
  Reflect.set(returned, 0, syntheticPeriod());
  assert.deepEqual(store.records(), original);
  assert.equal(store.append(syntheticJournal()), "duplicate");

  // Namespaces follow the per-table primary/unique constraints in the reference schema.
  const tableLocal = syntheticReceipt({
    id: syntheticJournal().id,
    idempotencyKey: syntheticJournal().idempotencyKey,
  });
  assert.equal(store.append(tableLocal), "appended");
  assert.deepEqual(store.records(), [...original, tableLocal]);
}

test("in-memory ledger store satisfies the shared append-only contract", () => {
  storeContract(new InMemoryLedgerStore());
});

test("file ledger store satisfies the same shared append-only contract", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-ledger-contract-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "ledger.synthetic.jsonl");
  const store = new FileLedgerStore(path);
  storeContract(store);
  assert.deepEqual(new FileLedgerStore(path).records(), store.records());
  assert.equal(readFileSync(path, "utf8").trimEnd().split("\n").length, store.records().length);
});

test("file ledger preserves append order, exact bigint and distinct evidence states across reopen", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-ledger-reopen-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "ledger.synthetic.jsonl");
  const inputs = recordsFixture();
  const initial = new FileLedgerStore(path);
  for (const entry of inputs) assert.equal(initial.append(entry), "appended");
  const originalBytes = readFileSync(path);
  const reopened = new FileLedgerStore(path);
  assert.deepEqual(reopened.records(), inputs);
  const [journal, entitlement, period, receipt] = reopened.records();
  assert.ok(journal.kind === "journalEntry");
  assert.equal(journal.amount, SYNTHETIC_AMOUNT);
  assert.equal(journal.evidence.status, "observed");
  assert.ok(entitlement.kind === "entitlement");
  assert.equal(entitlement.carriedFraction.millionthsOfBaseUnit, 123456n);
  assert.equal(entitlement.evidence.status, "unavailable");
  assert.equal(period.evidence.status, "unknown");
  assert.ok(receipt.kind === "claimReceipt");
  assert.equal(receipt.amount, 0n);
  assert.equal(receipt.evidence.status, "observed");

  // Receipt replay and conflicting replacements must not write any bytes after restart.
  assert.equal(reopened.append(syntheticReceipt()), "duplicate");
  assert.throws(() => reopened.append(syntheticReceipt({ id: "synthetic-other-receipt" })), RecordConflictError);
  assert.throws(() => reopened.append(syntheticReceipt({ amount: 1n })), RecordConflictError);
  assert.deepEqual(readFileSync(path), originalBytes);

  const extra = syntheticJournal({
    id: "synthetic-new-entry",
    idempotencyKey: "synthetic-new-entry-key",
    beneficiary: { status: "unknown" },
  });
  assert.equal(reopened.append(extra), "appended");
  const afterBytes = readFileSync(path);
  assert.ok(afterBytes.length > originalBytes.length);
  assert.deepEqual(afterBytes.subarray(0, originalBytes.length), originalBytes);
  assert.deepEqual(new FileLedgerStore(path).records(), [...inputs, extra]);
});

test("file ledger refuses torn, corrupt and duplicate persisted record lines without rewriting", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-ledger-invalid-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "ledger.synthetic.jsonl");
  new FileLedgerStore(path).append(syntheticReceipt());
  const valid = readFileSync(path);
  for (const broken of [
    Buffer.concat([valid, Buffer.from("{")]),
    Buffer.concat([valid, Buffer.from("not-json\n")]),
    Buffer.concat([valid, Buffer.from("{}\n")]),
    Buffer.concat([valid, valid]),
    Buffer.concat([valid, Buffer.from([0xff, 0x0a])]),
  ]) {
    writeFileSync(path, broken);
    assert.throws(() => new FileLedgerStore(path));
    assert.deepEqual(readFileSync(path), broken);
  }
});

test("a failed local file append denies subsequent reads and writes until a valid reopen", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-ledger-write-failure-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "ledger.synthetic.jsonl");
  const store = new FileLedgerStore(path);
  // A directory in place of the log causes a deterministic local append failure.
  mkdirSync(path);
  assert.throws(() => store.append(syntheticJournal()));
  assert.throws(() => store.records());
  rmSync(path, { recursive: true });
  assert.throws(() => store.append(syntheticJournal()));
  assert.throws(() => store.records());
  const reopened = new FileLedgerStore(path);
  assert.deepEqual(reopened.records(), []);
  assert.equal(reopened.append(syntheticJournal()), "appended");
  assert.deepEqual(reopened.records(), [syntheticJournal()]);
});

test("a relative ledger journal stays bound to its initial path across a working-directory change", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-ledger-relative-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const initialDir = join(dir, "initial");
  const otherDir = join(dir, "other");
  mkdirSync(initialDir);
  mkdirSync(otherDir);
  const name = "ledger.synthetic.jsonl";
  const path = join(initialDir, name);
  const first = syntheticPeriod();
  const second = syntheticPeriod({ id: "synthetic-second-period" });
  assert.equal(new FileLedgerStore(path).append(first), "appended");
  const cwd = process.cwd();
  try {
    process.chdir(initialDir);
    const store = new FileLedgerStore(name);
    process.chdir(otherDir);
    assert.equal(store.append(second), "appended");
    assert.deepEqual(new FileLedgerStore(path).records(), [first, second]);
    assert.equal(existsSync(join(otherDir, name)), false);
  } finally {
    process.chdir(cwd);
  }
});
