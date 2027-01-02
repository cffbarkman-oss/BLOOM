// Synthetic accounts and amounts only. The claim ledger takes bigint amounts and nothing else, also from
// callers the compiler does not check. Each wrong value here is cast, as untyped JSON would arrive.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ClaimLedger, type ClaimPolicy, type FeeBucket } from "../src/claims.js";

const owner: ClaimPolicy = { claimer: "owner", canonicalDestination: "vault", permissionless: true };
const accrueRefusal = { name: "TypeError", message: "cannot accrue an amount that is not a bigint" };
const claimRefusal = {
  name: "TypeError",
  message: "cannot claim an amount that is not a bigint; omit it to claim the whole balance",
};

/** Every kind of value that is neither a bigint nor undefined. A bigint in a wrapper is an object. */
const wrong: readonly (readonly [string, unknown])[] = [
  ["null", null],
  ["text 3", "3"], ["text 0", "0"], ["text -3", "-3"], ["text 3n", "3n"], ["empty text", ""], ["blank text", " "],
  ["number 3", 3], ["number 0", 0], ["number -0", -0], ["number -3", -3], ["number 8", 8], ["number 0.5", 0.5],
  ["number 2^53", 2 ** 53], ["NaN", Number.NaN], ["Infinity", Number.POSITIVE_INFINITY],
  ["-Infinity", Number.NEGATIVE_INFINITY],
  ["true", true], ["false", false], ["symbol", Symbol("3")], ["function", () => 3n],
  ["empty object", {}], ["empty list", []], ["list of 3n", [3n]], ["boxed 3n", Object(3n)],
  ["amount record", { amount: 3n }], ["object worth 3n", { valueOf: () => 3n }],
];

function funded(policy: ClaimPolicy = owner): ClaimLedger {
  const ledger = new ClaimLedger();
  ledger.setPolicy("creator", policy);
  ledger.accrue("creator", 7n);
  ledger.setPolicy("leftover", owner);
  ledger.accrue("leftover", 2n);
  return ledger;
}

/** Strict equality, so a balance that turned into text or a number fails even when it looks the same. */
function holds(ledger: ClaimLedger, creator: bigint, label: string): void {
  assert.strictEqual(ledger.balance("creator"), creator, label);
  assert.strictEqual(ledger.balance("leftover"), 2n, label);
  assert.strictEqual(ledger.total(), creator + 2n, label);
}

test("accrue refuses every amount that is not a bigint and keeps the balances", () => {
  for (const [label, value] of [...wrong, ["undefined", undefined] as const]) {
    const ledger = funded();
    assert.throws(() => ledger.accrue("creator", value as bigint), accrueRefusal, label);
    holds(ledger, 7n, label);
    // The bucket still adds exactly afterwards and pays out what was really accrued.
    ledger.accrue("creator", 5n);
    holds(ledger, 12n, label);
    assert.deepEqual(ledger.claim("creator", "payer", "vault"), { ok: true, amount: 12n }, label);
    holds(ledger, 0n, label);
  }
});

test("a refused first accrual leaves an empty bucket whose owner can still change", () => {
  // The first positive accrual fixes the owner. Without the guard the text "0" does so too, with a balance of "00".
  for (const [label, value] of [...wrong, ["undefined", undefined] as const]) {
    const ledger = new ClaimLedger();
    ledger.setPolicy("creator", { ...owner, claimer: "typo" });
    assert.throws(() => ledger.accrue("creator", value as bigint), accrueRefusal, label);
    assert.strictEqual(ledger.balance("creator"), 0n, label);
    assert.strictEqual(ledger.total(), 0n, label);
    ledger.setPolicy("creator", { ...owner, permissionless: false });
    ledger.accrue("creator", 1n);
    assert.deepEqual(ledger.claim("creator", "typo", "vault"), { ok: false, reason: "not-authorized" }, label);
    assert.deepEqual(ledger.claim("creator", "owner", "vault"), { ok: true, amount: 1n }, label);
  }
});

test("accrue refuses a wrong type in every bucket, declared or not", () => {
  const buckets: FeeBucket[] = [
    "creator", "protocol", "referral", "holders", "liquidity", "surplusCreator", "surplusProtocol", "leftover",
  ];
  for (const declared of [true, false]) {
    const ledger = new ClaimLedger();
    for (const bucket of buckets) {
      if (declared) ledger.setPolicy(bucket, owner);
      assert.throws(() => ledger.accrue(bucket, "3" as unknown as bigint), accrueRefusal, bucket);
      assert.strictEqual(ledger.balance(bucket), 0n, bucket);
    }
    assert.strictEqual(ledger.total(), 0n);
  }
});

test("bigint accruals behave as before: negative refused, zero ignored, positive added", () => {
  const ledger = funded();
  for (const amount of [-1n, -(2n ** 64n)]) {
    assert.throws(() => ledger.accrue("creator", amount), { name: "Error", message: "cannot accrue a negative amount" });
    holds(ledger, 7n, amount.toString());
  }
  ledger.accrue("creator", 0n);
  holds(ledger, 7n, "zero");
  ledger.setPolicy("protocol", owner);
  ledger.accrue("protocol", 0n);
  // A zero accrual does not fix the owner, so the policy may still change.
  assert.doesNotThrow(() => ledger.setPolicy("protocol", { ...owner, claimer: "other" }));
  // Exact far above the range in which a number still counts whole units.
  ledger.accrue("creator", 2n ** 64n - 1n);
  holds(ledger, 2n ** 64n + 6n, "u64 maximum");
});

test("claim refuses every given amount that is not a bigint and moves nothing", () => {
  const callers: readonly (readonly [string, ClaimPolicy])[] = [
    ["owner", owner], ["payer", owner], ["owner", { ...owner, permissionless: false }],
  ];
  for (const [caller, policy] of callers) {
    for (const [label, value] of wrong) {
      const ledger = funded(policy);
      assert.throws(() => ledger.claim("creator", caller, "vault", value as bigint), claimRefusal, label);
      holds(ledger, 7n, label);
      assert.deepEqual(ledger.claim("creator", caller, "vault", 3n), { ok: true, amount: 3n }, label);
      holds(ledger, 4n, label);
    }
  }
});

test("null never means the whole balance, even for an empty bucket", () => {
  const ledger = new ClaimLedger();
  ledger.setPolicy("creator", owner);
  const claimNull = () => ledger.claim("creator", "payer", "vault", null as unknown as bigint);
  assert.throws(claimNull, claimRefusal);
  ledger.accrue("creator", 7n);
  assert.throws(claimNull, claimRefusal);
  assert.strictEqual(ledger.balance("creator"), 7n);
  assert.deepEqual(ledger.claim("creator", "payer", "vault"), { ok: true, amount: 7n });
  assert.throws(claimNull, claimRefusal);
  assert.strictEqual(ledger.balance("creator"), 0n);
});

test("an omitted or undefined amount still claims the whole balance", () => {
  const omitted = funded();
  assert.deepEqual(omitted.claim("creator", "payer", "vault"), { ok: true, amount: 7n });
  holds(omitted, 0n, "omitted");
  assert.deepEqual(omitted.claim("creator", "payer", "vault"), { ok: false, reason: "non-positive-amount" });
  const explicit = funded();
  assert.deepEqual(explicit.claim("creator", "payer", "vault", undefined), { ok: true, amount: 7n });
  holds(explicit, 0n, "undefined");
});

test("bigint claims behave as before at every boundary", () => {
  const ledger = funded();
  for (const [amount, reason] of [[-1n, "non-positive-amount"], [0n, "non-positive-amount"],
    [8n, "insufficient-balance"], [2n ** 64n, "insufficient-balance"]] as const) {
    assert.deepEqual(ledger.claim("creator", "payer", "vault", amount), { ok: false, reason });
    holds(ledger, 7n, amount.toString());
  }
  assert.deepEqual(ledger.claim("creator", "payer", "vault", 1n), { ok: true, amount: 1n });
  assert.deepEqual(ledger.claim("creator", "payer", "vault", 6n), { ok: true, amount: 6n });
  holds(ledger, 0n, "drained");
});

test("a wrong bucket, claimer or destination is refused before the amount is looked at", () => {
  for (const [label, value] of wrong) {
    const amount = value as bigint;
    const open = funded();
    const closed = funded({ ...owner, permissionless: false });
    assert.deepEqual(open.claim("referral", "owner", "vault", amount), { ok: false, reason: "unknown-bucket" }, label);
    assert.deepEqual(closed.claim("creator", "payer", "vault", amount), { ok: false, reason: "not-authorized" }, label);
    assert.deepEqual(closed.claim("creator", "payer", "payer", amount), { ok: false, reason: "not-authorized" }, label);
    for (const [ledger, caller] of [[open, "payer"], [open, "owner"], [closed, "owner"]] as const) {
      assert.deepEqual(ledger.claim("creator", caller, "payer", amount),
        { ok: false, reason: "destination-not-canonical" }, label);
    }
    holds(open, 7n, label);
    holds(closed, 7n, label);
  }
});

test("an object that changes its value between reads is never read at all", () => {
  // Without the guard this passes both range checks as 1n and is then subtracted as -1000n, which adds money.
  let reads = 0;
  const shifting = { valueOf: () => (++reads <= 2 ? 1n : -1000n) } as unknown as bigint;
  const ledger = funded();
  assert.throws(() => ledger.claim("creator", "payer", "vault", shifting), claimRefusal);
  assert.throws(() => ledger.accrue("creator", shifting), accrueRefusal);
  assert.equal(reads, 0);
  holds(ledger, 7n, "shifting value");
});
