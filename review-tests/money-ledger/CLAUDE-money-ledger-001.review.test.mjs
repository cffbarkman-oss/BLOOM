// Review test for CLAUDE-money-ledger-001 (high).
// A finalized, verified debit of the project vault that is bound to no reserved claim
// (or to no reserved expense budget) must be recorded as a fault and must make the
// affected backing unavailable (docs/frontier/claims-ledger.md §4.3, invariant 24,
// vectors 5a.3.8 and 5a.3.11). On the reviewed code the observation is refused with a
// RangeError before anything is recorded, so the ledger keeps reporting the debited
// units as spendable and keeps admitting new reservations against them.
//
// Run from the repository root after `npm run build`:
//   node --test review-tests/money-ledger/CLAUDE-money-ledger-001.review.test.mjs
// Expected on 74c3c9a5: FAIL.
import assert from "node:assert/strict";
import test from "node:test";
import {
  claim, collection, delivery, earning, grant, occurrence, openSimulation, policy, price,
} from "../../packages/frontier-ledger/dist/test/fixtures.synthetic.js";

test("a finalized vault debit with no reserved claim holds the scope and is recorded", () => {
  const s = openSimulation(policy(), () => 1n);
  s.accrue(earning(8n));
  s.collect(collection(8n));
  // Positive control: the vault holds 8 claimable units and nothing is reserved.
  assert.equal(s.balance("beneficiary-liabilities", "available"), 8n);

  // Finalized, matched, complete evidence that 3 units left this project's vault under
  // a claim key the ledger never reserved. The physical vault now holds 5.
  const stray = { ...delivery(3n), claimKey: "never-reserved", ...occurrence("stray-debit") };
  try { s.settle(stray); } catch { /* a refusal is acceptable; ignoring the debit is not */ }

  const state = s.snapshot();
  assert.equal(state.held, true,
    "unexplained vault debit left the scope open (held=false): 8 units still reported spendable, 5 exist");
  assert.equal(state.faults.length, 1, "the unexplained debit was not recorded as a fault");
  assert.equal(s.canClaim(claim(8n), price, grant(claim(8n))), false,
    "a claim for all 8 units is still admitted after 3 of them left the vault");
});

test("a finalized vault debit under an unreserved expense intent holds the scope", () => {
  const p = { ...policy(), operatingBudget: { intent: "fees", destination: "network", maximum: 2n } };
  const s = openSimulation(p, () => 1n);
  s.collect({ ...collection(0n), operating: 5n, grossDebit: 5n });
  s.reserveExpenses("fees");
  const stray = { ...delivery(2n), claimKey: "other-intent", destination: "network", ...occurrence("stray-expense") };
  try { s.recordExpense(stray); } catch { /* refusal is acceptable; ignoring the debit is not */ }
  const state = s.snapshot();
  assert.equal(state.held, true, "unexplained operating debit from the vault left the scope open");
  assert.equal(state.faults.length, 1, "the unexplained operating debit was not recorded as a fault");
});
