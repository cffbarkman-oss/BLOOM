// Review test for CLAUDE-money-ledger-003 (medium).
// Reservation checks only the aggregate "beneficiary-liabilities/available" balance.
// When collected backing is smaller than the exact earned rights, the first beneficiary
// to claim can reserve the whole collected amount, including the part that backs other
// beneficiaries' rights and undistributed holder/charity pools. The design requires
// blocking affected reservations until full allocation backing is proved, "or explicitly
// approved, beneficiary-specific partial funding with no first-claim race"
// (docs/frontier/claims-ledger.md §4.3, invariant 22).
//
// Run from the repository root after `npm run build`:
//   node --test review-tests/money-ledger/CLAUDE-money-ledger-003.review.test.mjs
// Expected on 74c3c9a5: FAIL.
import assert from "node:assert/strict";
import test from "node:test";
import {
  claim, collection, direction, earning, grant, openSimulation, policy, price,
} from "../../packages/frontier-ledger/dist/test/fixtures.synthetic.js";

test("half-funded equal rights: one beneficiary cannot reserve the whole collected backing", () => {
  const s = openSimulation(policy([direction("Alice", 500000n), direction("Bob", 500000n)]), () => 1n);
  s.accrue(earning(8n));          // Alice 4, Bob 4
  s.collect(collection(4n));      // only 4 of the 8 owed units are in the vault
  // Positive control: both hold an exact right of 4.
  assert.deepEqual(s.snapshot().lots.map(l => [l.instruction, l.remaining.numerator]), [["Alice", 4n], ["Bob", 4n]]);
  const all = claim(4n, "Alice");
  assert.equal(s.canClaim(all, price, grant(all)), false,
    "Alice may reserve all 4 collected units although they back 8 units of rights shared equally with Bob");
});

test("creator cannot reserve units that back the undistributed holder pool and charity share", () => {
  const s = openSimulation(policy([
    direction("Alice", 400000n), direction("pool", 500000n, "holder-pool"), direction("Carol", 100000n, "charity-held"),
  ]), () => 1n);
  s.accrue(earning(10n));         // Alice 4, holder pool 5, charity 1
  s.collect(collection(4n));      // 4 of 10 collected
  const all = claim(4n, "Alice");
  assert.equal(s.canClaim(all, price, grant(all)), false,
    "Alice may reserve all 4 collected units; nothing is left behind the holder pool or the charity share");
});
