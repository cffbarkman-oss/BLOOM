// Synthetic accounts and amounts only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ClaimLedger, type ClaimPolicy, type FeeBucket } from "../src/claims.js";

// Distinct balances expose swaps that preserve the total.
const credits: Record<FeeBucket, bigint> = {
  creator: 1n, protocol: 2n, referral: 3n, holders: 4n, liquidity: 5n,
  surplusCreator: 6n, surplusProtocol: 7n, leftover: 2n ** 64n - 1n,
};
const buckets = Object.keys(credits) as FeeBucket[];

function policy(bucket: FeeBucket): ClaimPolicy {
  return { claimer: "owner-" + bucket, canonicalDestination: "vault-" + bucket, permissionless: false };
}

test("refusing an unowned credit preserves every balance and policy", () => {
  for (const missing of buckets) {
    const ledger = new ClaimLedger();
    let total = 0n;
    for (const bucket of buckets) {
      if (bucket === missing) continue;
      ledger.setPolicy(bucket, policy(bucket));
      ledger.accrue(bucket, credits[bucket]);
      total += credits[bucket];
    }

    const owner = policy(missing);
    for (const amount of [1n, 2n ** 64n - 1n]) {
      assert.throws(() => ledger.accrue(missing, amount), {
        name: "Error", message: `cannot accrue into ${missing} without a declared owner`,
      });
      assert.equal(ledger.total(), total, missing);
      for (const bucket of buckets) {
        assert.equal(ledger.balance(bucket), bucket === missing ? 0n : credits[bucket], bucket);
      }
      assert.deepEqual(ledger.claim(missing, owner.claimer, owner.canonicalDestination),
        { ok: false, reason: "unknown-bucket" }, missing);
    }

    // Only the new credit may be paid after declaration.
    ledger.setPolicy(missing, owner);
    ledger.accrue(missing, credits[missing]);
    assert.equal(ledger.total(), total + credits[missing]);
    for (const bucket of buckets) {
      const original = policy(bucket);
      // Replaying a locked policy checks all three fields.
      ledger.setPolicy(bucket, original);
      assert.deepEqual(ledger.claim(bucket, original.claimer, original.canonicalDestination),
        { ok: true, amount: credits[bucket] }, bucket);
    }
    assert.equal(ledger.total(), 0n);
  }
});

test("zero accrual neither creates nor locks an owner", () => {
  for (const bucket of buckets) {
    const ledger = new ClaimLedger();
    const owner = policy(bucket);
    ledger.accrue(bucket, 0n);
    assert.deepEqual(ledger.claim(bucket, owner.claimer, owner.canonicalDestination),
      { ok: false, reason: "unknown-bucket" }, bucket);
    ledger.setPolicy(bucket, { ...owner, claimer: "initial" });
    ledger.accrue(bucket, 0n);
    assert.equal(ledger.balance(bucket), 0n);
    assert.equal(ledger.total(), 0n);
    ledger.setPolicy(bucket, owner);
    ledger.accrue(bucket, 1n);
    assert.deepEqual(ledger.claim(bucket, owner.claimer, owner.canonicalDestination), { ok: true, amount: 1n }, bucket);
  }
});

test("amount errors take precedence over a missing owner", () => {
  const ledger = new ClaimLedger();
  assert.throws(() => ledger.accrue("creator", -1 as unknown as bigint),
    { name: "TypeError", message: "cannot accrue an amount that is not a bigint" });
  assert.throws(() => ledger.accrue("creator", -1n),
    { name: "Error", message: "cannot accrue a negative amount" });
  assert.equal(ledger.total(), 0n);
  ledger.setPolicy("creator", policy("creator"));
});
