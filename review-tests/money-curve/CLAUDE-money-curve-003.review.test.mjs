// Review evidence for CLAUDE-money-curve-003 (medium).
// ClaimLedger: the bucket policy is replaceable after funds accrue, and accrual does not require a policy.
// EXPECTED TO FAIL at head 74c3c9a5.
// Run: node --test review-tests/money-curve/CLAUDE-money-curve-003.review.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

const { ClaimLedger } = await import(new URL("../../packages/launch/dist/src/claims.js", import.meta.url).href);

test("an accrued creator balance cannot be redirected by declaring the bucket policy a second time", () => {
  const ledger = new ClaimLedger();
  ledger.setPolicy("creator", { claimer: "creator", permissionless: true, canonicalDestination: "creatorATA" });
  ledger.accrue("creator", 1000n);
  let replaced = true;
  try {
    ledger.setPolicy("creator", { claimer: "attacker", permissionless: false, canonicalDestination: "attackerATA" });
  } catch { replaced = false; }
  const stolen = ledger.claim("creator", "attacker", "attackerATA");
  const owner = ledger.claim("creator", "creator", "creatorATA");
  assert.equal(stolen.ok, false, "second setPolicy redirected the accrued balance: " + JSON.stringify(stolen, (k, v) => typeof v === "bigint" ? v.toString() : v));
  assert.deepEqual(owner, { ok: true, amount: 1000n });
  assert.equal(replaced, false, "setPolicy accepted a replacement for a bucket holding a balance");
});

test("accrual into a bucket with no declared owner is refused ('Must be set before anything accrues into it')", () => {
  const ledger = new ClaimLedger();
  assert.throws(() => ledger.accrue("creator", 1000n), "accrued 1000 into a bucket that has no policy");
});
