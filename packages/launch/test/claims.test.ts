import assert from "node:assert/strict";
import { test } from "node:test";
import { ClaimLedger, type ClaimPolicy } from "../src/claims.js";

const CREATOR = "CreatorCanonicalAccount1111111111111111111";
const PROTOCOL = "ProtocolTreasuryAccount11111111111111111111";
const STRANGER = "SomePayerAccount111111111111111111111111";

function ledger(policy: Partial<ClaimPolicy> = {}): ClaimLedger {
  const l = new ClaimLedger();
  l.setPolicy("creator", {
    claimer: CREATOR,
    permissionless: true,
    canonicalDestination: CREATOR,
    ...policy,
  });
  l.setPolicy("protocol", {
    claimer: PROTOCOL,
    permissionless: false,
    canonicalDestination: PROTOCOL,
  });
  return l;
}

test("a creator can claim their accrued fees", () => {
  const l = ledger();
  l.accrue("creator", 1_000n);
  const result = l.claim("creator", CREATOR, CREATOR);
  assert.deepEqual(result, { ok: true, amount: 1_000n });
  assert.equal(l.balance("creator"), 0n);
});

test("anyone may trigger a permissionless collection, but only to the canonical account", () => {
  const l = ledger();
  l.accrue("creator", 500n);
  const redirected = l.claim("creator", STRANGER, STRANGER);
  assert.deepEqual(redirected, { ok: false, reason: "destination-not-canonical" });
  const collected = l.claim("creator", STRANGER, CREATOR);
  assert.deepEqual(collected, { ok: true, amount: 500n });
});

test("a non-permissionless bucket refuses a stranger even to the right destination", () => {
  const l = ledger();
  l.accrue("protocol", 900n);
  assert.deepEqual(l.claim("protocol", STRANGER, PROTOCOL), { ok: false, reason: "not-authorized" });
  assert.deepEqual(l.claim("protocol", PROTOCOL, PROTOCOL), { ok: true, amount: 900n });
});

test("a partial claim leaves the remainder accrued", () => {
  const l = ledger();
  l.accrue("creator", 1_000n);
  assert.deepEqual(l.claim("creator", CREATOR, CREATOR, 400n), { ok: true, amount: 400n });
  assert.equal(l.balance("creator"), 600n);
});

test("claiming more than accrued is refused, not clamped", () => {
  const l = ledger();
  l.accrue("creator", 100n);
  assert.deepEqual(l.claim("creator", CREATOR, CREATOR, 101n), { ok: false, reason: "insufficient-balance" });
  assert.equal(l.balance("creator"), 100n);
});

test("claiming an empty bucket is refused rather than sending zero", () => {
  const l = ledger();
  assert.deepEqual(l.claim("creator", CREATOR, CREATOR), { ok: false, reason: "non-positive-amount" });
});

test("an undeclared bucket cannot be claimed at all", () => {
  const l = ledger();
  l.accrue("leftover", 10n);
  assert.deepEqual(l.claim("leftover", CREATOR, CREATOR), { ok: false, reason: "unknown-bucket" });
});

test("accrual is additive across trades", () => {
  const l = ledger();
  l.accrue("creator", 100n);
  l.accrue("creator", 250n);
  l.accrue("protocol", 50n);
  assert.equal(l.balance("creator"), 350n);
  assert.equal(l.total(), 400n);
});
