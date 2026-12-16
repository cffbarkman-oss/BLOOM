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

  // CLAUDE-money-curve-003 (fixed in rf-ledger-curve): once a bucket has received funds its owner is
  // fixed, also after it was claimed down to zero. A change to the claimer, the destination or the
  // permissionless flag is refused and moves nothing; the same policy again is accepted.
  const owner: ClaimPolicy = { claimer: CREATOR, permissionless: true, canonicalDestination: CREATOR };
  for (const changed of [{ ...owner, claimer: STRANGER }, { ...owner, canonicalDestination: STRANGER },
    { ...owner, permissionless: false }, { claimer: STRANGER, permissionless: false, canonicalDestination: STRANGER }]) {
    assert.throws(() => l.setPolicy("creator", changed), /the claim policy of a bucket cannot change after funds have accrued into it/);
  }
  assert.doesNotThrow(() => l.setPolicy("creator", { ...owner }));
  l.accrue("creator", 30n);
  assert.deepEqual(l.claim("creator", STRANGER, STRANGER), { ok: false, reason: "destination-not-canonical" });
  assert.deepEqual(l.claim("creator", STRANGER, CREATOR, 10n), { ok: true, amount: 10n });
  assert.deepEqual(l.claim("creator", CREATOR, CREATOR), { ok: true, amount: 20n });
  // A policy needs a claimer and a canonical destination.
  for (const empty of [{ ...owner, claimer: "" }, { ...owner, canonicalDestination: "" }]) {
    assert.throws(() => l.setPolicy("referral", empty), /needs both a claimer and a canonical destination/);
  }
  assert.deepEqual(l.claim("referral", CREATOR, CREATOR), { ok: false, reason: "unknown-bucket" });

  // characterization, not qualification: CLAUDE-money-curve-006. Before anything accrues the ledger
  // takes the last declaration for a bucket, and a zero accrual does not fix the owner (it leaves no
  // balance entry). The ledger alone does not notice two owners for one bucket; validateRoutes
  // (duplicate-bucket) is the guard for route tables.
  const early = new ClaimLedger();
  early.setPolicy("referral", { claimer: STRANGER, permissionless: false, canonicalDestination: STRANGER });
  early.accrue("referral", 0n);
  early.setPolicy("referral", owner);
  early.accrue("referral", 5n);
  assert.deepEqual(early.claim("referral", STRANGER, STRANGER), { ok: false, reason: "destination-not-canonical" });
  assert.deepEqual(early.claim("referral", STRANGER, CREATOR), { ok: true, amount: 5n });
  // The stored policy is a copy: changing the object passed in does not move the owner.
  const passed: ClaimPolicy = { claimer: CREATOR, permissionless: false, canonicalDestination: CREATOR };
  early.setPolicy("holders", passed);
  passed.claimer = STRANGER;
  passed.canonicalDestination = STRANGER;
  passed.permissionless = true;
  early.accrue("holders", 9n);
  assert.deepEqual(early.claim("holders", STRANGER, STRANGER), { ok: false, reason: "not-authorized" });
  assert.deepEqual(early.claim("holders", CREATOR, STRANGER), { ok: false, reason: "destination-not-canonical" });
  assert.deepEqual(early.claim("holders", CREATOR, CREATOR), { ok: true, amount: 9n });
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

  // Partial claims by the owner and by any payer, each paid only into the canonical account, add up to
  // exactly what accrued. A refused claim moves nothing.
  let paid = 400n;
  const take = (requester: string, destination: string, amount?: bigint) => {
    const outcome = l.claim("creator", requester, destination, amount);
    if (outcome.ok) paid += outcome.amount;
    return outcome;
  };
  assert.deepEqual(take(STRANGER, CREATOR, 1n), { ok: true, amount: 1n });
  assert.deepEqual(take(STRANGER, STRANGER, 1n), { ok: false, reason: "destination-not-canonical" });
  assert.deepEqual(take(CREATOR, PROTOCOL, 1n), { ok: false, reason: "destination-not-canonical" });
  assert.deepEqual(take(STRANGER, STRANGER, 600n), { ok: false, reason: "destination-not-canonical" });
  assert.deepEqual(take(CREATOR, CREATOR, 600n), { ok: false, reason: "insufficient-balance" });
  assert.deepEqual(take(CREATOR, CREATOR, 0n), { ok: false, reason: "non-positive-amount" });
  assert.deepEqual(take(CREATOR, CREATOR, -1n), { ok: false, reason: "non-positive-amount" });
  assert.equal(l.balance("creator"), 599n);
  l.accrue("creator", 401n);
  assert.deepEqual(take(STRANGER, CREATOR, 999n), { ok: true, amount: 999n });
  assert.deepEqual(take(CREATOR, CREATOR), { ok: true, amount: 1n });
  assert.deepEqual(take(STRANGER, CREATOR), { ok: false, reason: "non-positive-amount" });
  assert.equal(paid, 1_000n + 401n);
  assert.equal(l.balance("creator"), 0n);
  // A private bucket refuses a stranger's partial claim before it looks at the amount, and its owner
  // may take it in parts. Claims on one bucket never move another.
  l.accrue("protocol", 70n);
  assert.deepEqual(l.claim("protocol", STRANGER, PROTOCOL, 1n), { ok: false, reason: "not-authorized" });
  assert.deepEqual(l.claim("protocol", STRANGER, PROTOCOL, 71n), { ok: false, reason: "not-authorized" });
  assert.deepEqual(l.claim("protocol", PROTOCOL, PROTOCOL, 30n), { ok: true, amount: 30n });
  assert.deepEqual(l.claim("creator", CREATOR, CREATOR, 1n), { ok: false, reason: "insufficient-balance" });
  assert.deepEqual(l.claim("protocol", PROTOCOL, PROTOCOL), { ok: true, amount: 40n });
  assert.equal(l.total(), 0n);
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

  // characterization, not qualification: CLAUDE-money-curve-003 (the accrual half, still a todo in its
  // review test). An accrual into a bucket with no declared owner is accepted, not refused. The funds
  // count in the ledger total, nobody can claim them, and the bucket cannot be given an owner later,
  // not even the owner it should have had.
  assert.equal(l.balance("leftover"), 10n);
  assert.equal(l.total(), 10n);
  for (const [requester, destination] of [[CREATOR, CREATOR], [STRANGER, STRANGER], [PROTOCOL, PROTOCOL], [STRANGER, CREATOR]] as const) {
    assert.deepEqual(l.claim("leftover", requester, destination, 1n), { ok: false, reason: "unknown-bucket" });
  }
  for (const late of [{ claimer: CREATOR, permissionless: true, canonicalDestination: CREATOR },
    { claimer: STRANGER, permissionless: false, canonicalDestination: STRANGER }]) {
    assert.throws(() => l.setPolicy("leftover", late), /a claim policy cannot be declared after funds have accrued into the bucket/);
  }
  assert.deepEqual(l.claim("leftover", CREATOR, CREATOR), { ok: false, reason: "unknown-bucket" });
  assert.equal(l.balance("leftover"), 10n);
});

test("accrual is additive across trades", () => {
  const l = ledger();
  l.accrue("creator", 100n);
  l.accrue("creator", 250n);
  l.accrue("protocol", 50n);
  assert.equal(l.balance("creator"), 350n);
  assert.equal(l.total(), 400n);
});
