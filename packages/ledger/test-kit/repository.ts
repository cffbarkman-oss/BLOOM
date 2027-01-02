/** Development-only record persistence contract: no claim or accounting authority. */
import assert from "node:assert/strict";
import type { LedgerStore } from "../src/store.js";
import type { LedgerRecord } from "../src/types.js";
import { syntheticEntitlement, syntheticJournal, syntheticPeriod, syntheticReceipt } from "../test/fixtures/records.synthetic.js";

export interface LedgerRepositoryAdapter {
  open(): LedgerStore;
  /** Durable adapters must supply a fresh handle to the same journal. */
  reopen?(): LedgerStore;
}

export function ledgerRepositoryContract(adapter: LedgerRepositoryAdapter): void {
  let store = adapter.open();
  assert.deepEqual(store.records(), []);
  // Deliberately supplied arbitrary facts, not derived amounts. Include
  // wide bigint values and cross-kind IDs and idempotency keys.
  const journal = syntheticJournal({ amount: 10n ** 80n + 1n, recordedAt: "2026-01-02T00:00:00.1Z" });
  const receipt = syntheticReceipt({ id: journal.id, idempotencyKey: journal.idempotencyKey });
  const entitlement = syntheticEntitlement({ id: journal.id });
  const records = [journal, entitlement, receipt, syntheticPeriod({ id: journal.id })];
  const expected = structuredClone(records);
  // A refusal must leave the id and key free for the valid records below.
  const negatives = [
    { ...journal, amount: -journal.amount }, { ...entitlement, amount: -1n }, { ...receipt, amount: -1n },
    { ...entitlement, carriedFraction: { millionthsOfBaseUnit: -1n } },
  ];
  for (const record of negatives) assert.throws(() => store.append(record), "a negative quantity was stored");
  assert.deepEqual(store.records(), []);
  for (const record of records) assert.equal(store.append(record), "appended");
  assert.deepEqual(store.records(), expected);
  Reflect.set(journal.debitAccount, "id", "synthetic-mutated");
  const copy = store.records()[0];
  if (copy.kind !== "journalEntry") assert.fail("unexpected record kind");
  Reflect.set(copy.creditAccount, "id", "synthetic-mutated");
  assert.deepEqual(store.records(), expected);

  store = adapter.reopen?.() ?? store;
  assert.deepEqual(store.records(), expected);
  for (const record of expected) assert.equal(store.append(record), "duplicate");
  assert.throws(() => store.append(syntheticJournal({ id: "synthetic-other", idempotencyKey: journal.idempotencyKey })),
    { name: "RecordConflictError" });
  assert.throws(() => store.append({ ...receipt, amount: 1n }), { name: "RecordConflictError" });
  assert.throws(() => store.append({ ...expected[1], evidence: { status: "unknown" } }), { name: "RecordConflictError" });
  assert.throws(() => store.append({ ...journal, id: "synthetic-invalid", idempotencyKey: "synthetic-invalid", amount: 1 } as unknown as LedgerRecord));
  // An unused id and key, so that only the sign can refuse it.
  assert.throws(() => store.append({ ...journal, id: "synthetic-negative", idempotencyKey: "synthetic-negative", amount: -journal.amount }));
  assert.deepEqual(store.records(), expected);
  const next = syntheticPeriod({ id: "synthetic-later-record" });
  assert.equal(store.append(next), "appended");
  store = adapter.reopen?.() ?? store;
  assert.deepEqual(store.records(), [...expected, next]);
  assert.equal(store.append(next), "duplicate");
  assert.deepEqual(store.records(), [...expected, next]);
}
