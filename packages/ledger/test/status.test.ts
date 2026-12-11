import assert from "node:assert/strict";
import test from "node:test";
import { createClaimStatusQuery, claimStatus, InMemoryLedgerStore } from "@bark/ledger";
import {
  SYNTHETIC_BENEFICIARY, SYNTHETIC_PROJECT, syntheticEntitlement, syntheticJournal, syntheticPeriod,
  syntheticReceipt, syntheticReference,
} from "./fixtures/records.synthetic.js";

test("absence of scoped claim facts is unknown, not zero or a calculated entitlement", () => {
  const store = new InMemoryLedgerStore();
  const query = createClaimStatusQuery(store);
  assert.deepEqual(query.claimStatus(SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY), { status: "unknown" });
  const entries = [
    syntheticEntitlement(),
    syntheticPeriod(),
    syntheticJournal({ beneficiary: { status: "unknown" } }),
    syntheticJournal({
      id: "synthetic-journal-unavailable-beneficiary", idempotencyKey: "synthetic-key-unavailable-beneficiary",
      beneficiary: { status: "unavailable", reason: "synthetic missing mapping" },
    }),
    syntheticReceipt({ projectId: "synthetic-other-project" }),
  ];
  for (const entry of entries) store.append(entry);
  assert.deepEqual(query.claimStatus(SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY), { status: "unknown" });
});

test("claimStatus returns only exact project/beneficiary journal and receipt facts, with evidence unmodified", () => {
  const store = new InMemoryLedgerStore();
  const journal = syntheticJournal();
  const receipt = syntheticReceipt();
  const unavailable = syntheticJournal({
    id: "synthetic-unavailable-journal", idempotencyKey: "synthetic-unavailable-key",
    evidence: { status: "unavailable", reason: "synthetic missing evidence" },
    asset: { kind: "projectToken", chain: "localnet", projectId: SYNTHETIC_PROJECT, decimals: 6 },
    amount: 100n,
  });
  const unknown = syntheticJournal({
    id: "synthetic-unknown-journal", idempotencyKey: "synthetic-unknown-key",
    evidence: { status: "unknown" },
  });
  const other = syntheticJournal({
    id: "synthetic-other-journal", idempotencyKey: "synthetic-other-key",
    beneficiary: { status: "observed", value: "synthetic-other-beneficiary", evidence: syntheticReference() },
  });
  const otherProject = syntheticJournal({
    id: "synthetic-other-project-journal", idempotencyKey: "synthetic-other-project-key",
    projectId: "synthetic-other-project",
  });
  for (const entry of [journal, syntheticEntitlement(), other, receipt, otherProject, unavailable, unknown]) store.append(entry);
  const before = store.records();
  const result = claimStatus(store, SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY);
  assert.deepEqual(result, { status: "observed", facts: [journal, receipt, unavailable, unknown] });
  if (result.status !== "observed") assert.fail("Expected observed record presence");
  // A recorded zero is a fact, not a claim balance or default for missing information.
  assert.equal(result.facts[1]!.amount, 0n);
  Reflect.set(result.facts[0]!, "amount", 0n);
  assert.deepEqual(store.records(), before);
  assert.equal("append" in createClaimStatusQuery(store), false);
});

test("a receipt alone is a recorded claim fact, not settlement verification", () => {
  const store = new InMemoryLedgerStore();
  const receipt = syntheticReceipt({ evidence: { status: "unknown" } });
  store.append(receipt);
  assert.deepEqual(claimStatus(store, SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY),
    { status: "observed", facts: [receipt] });
});

test("claimStatus reports an unreadable record store as unavailable", () => {
  const query = createClaimStatusQuery({ records: () => { throw new Error("synthetic store failure"); } });
  assert.deepEqual(query.claimStatus(SYNTHETIC_PROJECT, SYNTHETIC_BENEFICIARY),
    { status: "unavailable", reason: "Ledger record store unavailable" });
});
