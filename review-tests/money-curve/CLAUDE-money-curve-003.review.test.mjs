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

// Still open after fix/review-ledger-curve: refusing the accrual needs a change to
// packages/launch/test/claims.test.ts ("an undeclared bucket cannot be claimed at all" accrues into
// an undeclared bucket), which is outside that batch's files. Marked todo so the gap stays visible.
test("accrual into a bucket with no declared owner is refused ('Must be set before anything accrues into it')",
  { todo: "needs packages/launch/test/claims.test.ts, outside the fix batch's files" }, () => {
  const ledger = new ClaimLedger();
  assert.throws(() => ledger.accrue("creator", 1000n), "accrued 1000 into a bucket that has no policy");
});

// Added with the fix: what the batch could close without that test change. Funds accrued into an
// ownerless bucket cannot be captured by declaring an owner afterwards.
test("a bucket funded while it had no owner cannot be given one afterwards", () => {
  const ledger = new ClaimLedger();
  ledger.accrue("leftover", 10n);
  assert.throws(() => ledger.setPolicy("leftover",
    { claimer: "attacker", permissionless: false, canonicalDestination: "attackerATA" }), /after funds have accrued/);
  assert.deepEqual(ledger.claim("leftover", "attacker", "attackerATA"), { ok: false, reason: "unknown-bucket" });
  assert.equal(ledger.balance("leftover"), 10n);
});

test("the owner stays fixed after the balance is claimed to zero, and the same policy may be declared again", () => {
  const ledger = new ClaimLedger();
  const owner = { claimer: "creator", permissionless: true, canonicalDestination: "creatorATA" };
  ledger.setPolicy("creator", owner);
  // Before anything accrues the declaration may still be corrected.
  ledger.setPolicy("creator", { ...owner, permissionless: false });
  ledger.setPolicy("creator", owner);
  ledger.accrue("creator", 5n);
  assert.deepEqual(ledger.claim("creator", "creator", "creatorATA"), { ok: true, amount: 5n });
  ledger.setPolicy("creator", { ...owner });
  for (const changed of [{ ...owner, claimer: "attacker" }, { ...owner, canonicalDestination: "attackerATA" },
    { ...owner, permissionless: false }]) {
    assert.throws(() => ledger.setPolicy("creator", changed), /cannot change after funds have accrued/);
  }
  // The stored policy is a copy: mutating the caller's object does not move the owner.
  owner.canonicalDestination = "attackerATA";
  ledger.accrue("creator", 1n);
  assert.deepEqual(ledger.claim("creator", "bot", "attackerATA"), { ok: false, reason: "destination-not-canonical" });
  assert.deepEqual(ledger.claim("creator", "bot", "creatorATA"), { ok: true, amount: 1n });
});
