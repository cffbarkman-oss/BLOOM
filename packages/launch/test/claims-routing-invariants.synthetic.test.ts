// Synthetic accounts and split weights only. No trades or live fee settings.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ClaimLedger, type ClaimPolicy, type FeeBucket } from "../src/claims.js";
import type { FeeSchedule } from "../src/config.js";
import { feeAtPeriod, isMonotonic, scheduleTable } from "../src/fee-schedule.js";
import { splitSurplus, validateMigrationConfig, type MigrationConfig } from "../src/migration.js";
import { routePayout, toClaimPolicies, validateRoutes, type FeeRoute, type RouteId } from "../src/routes.js";

// Keep the authority distinct from the receiving account.
const owner: ClaimPolicy = { claimer: "owner", canonicalDestination: "vault", permissionless: true };

function funded(policy: ClaimPolicy = owner): ClaimLedger {
  const ledger = new ClaimLedger();
  ledger.setPolicy("creator", policy);
  ledger.accrue("creator", 7n);
  return ledger;
}

test("unrelated payers can collect successive parts into the same vault", () => {
  const ledger = funded();
  assert.deepEqual(ledger.claim("creator", "payer-a", "vault", 1n), { ok: true, amount: 1n });
  assert.equal(ledger.balance("creator"), 6n);
  assert.deepEqual(ledger.claim("creator", "payer-b", "vault"), { ok: true, amount: 6n });
  assert.equal(ledger.total(), 0n);
  assert.deepEqual(ledger.claim("creator", "payer-a", "vault"), { ok: false, reason: "non-positive-amount" });
});

test("neither payer nor owner can redirect a permissionless claim", () => {
  const ledger = funded();
  for (const caller of ["payer", "owner"]) {
    for (const destination of ["payer", "owner", "Vault", "vault ", ""]) {
      assert.deepEqual(ledger.claim("creator", caller, destination, 1n),
        { ok: false, reason: "destination-not-canonical" });
      assert.equal(ledger.balance("creator"), 7n);
    }
  }
  assert.deepEqual(ledger.claim("creator", "owner", "vault"), { ok: true, amount: 7n });
});

test("a private vault cannot authorize its own withdrawal", () => {
  const ledger = funded({ ...owner, permissionless: false });
  for (const caller of ["vault", "payer"]) {
    assert.deepEqual(ledger.claim("creator", caller, "vault"), { ok: false, reason: "not-authorized" });
  }
  assert.deepEqual(ledger.claim("creator", "owner", "owner"), { ok: false, reason: "destination-not-canonical" });
  assert.deepEqual(ledger.claim("creator", "owner", "vault"), { ok: true, amount: 7n });
});

test("invalid amounts cannot borrow from another bucket", () => {
  const ledger = funded();
  ledger.setPolicy("leftover", owner);
  ledger.accrue("leftover", 1n);
  for (const amount of [-1n, 0n, 8n]) {
    assert.deepEqual(ledger.claim("creator", "payer", "vault", amount),
      { ok: false, reason: amount === 8n ? "insufficient-balance" : "non-positive-amount" });
    assert.equal(ledger.balance("creator"), 7n);
    assert.equal(ledger.balance("leftover"), 1n);
  }
});

test("every drained bucket keeps all three policy fields locked", () => {
  const buckets: FeeBucket[] = [
    "creator", "protocol", "referral", "holders", "liquidity", "surplusCreator", "surplusProtocol", "leftover",
  ];
  const ledger = new ClaimLedger();
  for (const bucket of buckets) {
    ledger.setPolicy(bucket, owner);
    ledger.accrue(bucket, 7n);
    assert.deepEqual(ledger.claim(bucket, "payer", "vault"), { ok: true, amount: 7n });
    assert.equal(ledger.balance(bucket), 0n);
    for (const change of [{ claimer: "other" }, { canonicalDestination: "other" }, { permissionless: false }]) {
      assert.throws(() => ledger.setPolicy(bucket, { ...owner, ...change }), /cannot change after funds/, bucket);
    }
    ledger.accrue(bucket, 1n);
    assert.deepEqual(ledger.claim(bucket, "other", "other"), { ok: false, reason: "destination-not-canonical" });
    assert.deepEqual(ledger.claim(bucket, "payer", "vault"), { ok: true, amount: 1n });
  }
  assert.equal(ledger.total(), 0n);
});

test("identical replay after a drain cannot install a mutable policy reference", () => {
  const original = { ...owner, permissionless: false };
  const ledger = funded(original);
  assert.deepEqual(ledger.claim("creator", "owner", "vault", 7n), { ok: true, amount: 7n });
  const replay = { ...original };
  ledger.setPolicy("creator", replay);
  for (const policy of [original, replay]) {
    policy.claimer = "other";
    policy.permissionless = true;
    policy.canonicalDestination = "other";
  }
  ledger.accrue("creator", 1n);
  assert.deepEqual(ledger.claim("creator", "other", "vault"), { ok: false, reason: "not-authorized" });
  assert.deepEqual(ledger.claim("creator", "owner", "other"), { ok: false, reason: "destination-not-canonical" });
  assert.deepEqual(ledger.claim("creator", "owner", "vault"), { ok: true, amount: 1n });
});

test("draining a private bucket cannot enable public collection", () => {
  const ledger = funded({ ...owner, permissionless: false });
  for (const amount of [3n, 4n]) {
    assert.deepEqual(ledger.claim("creator", "owner", "vault", amount), { ok: true, amount });
    assert.throws(() => ledger.setPolicy("creator", owner), /cannot change after funds/);
  }
  ledger.accrue("creator", 7n);
  assert.deepEqual(ledger.claim("creator", "payer", "vault"), { ok: false, reason: "not-authorized" });
  assert.deepEqual(ledger.claim("creator", "owner", "vault"), { ok: true, amount: 7n });
});

test("refusing unowned surplus leaves the bucket open for declaration", () => {
  const ledger = new ClaimLedger();
  assert.throws(() => ledger.accrue("surplusCreator", 1n), /surplusCreator without a declared owner/);
  assert.deepEqual(ledger.claim("surplusCreator", "owner", "vault"), { ok: false, reason: "unknown-bucket" });
  assert.equal(ledger.balance("surplusCreator"), 0n);
  ledger.setPolicy("surplusCreator", owner);
  ledger.accrue("surplusCreator", 2n);
  assert.deepEqual(ledger.claim("surplusCreator", "payer", "vault"), { ok: true, amount: 2n });
  assert.equal(ledger.total(), 0n);
});

const amounts = [0n, 1n, 7n, 999_999_999_997n, 10n ** 15n, 2n ** 64n - 1n];
const scale = 10_000n;
const routes: FeeRoute[] = [
  { id: "creator", bucket: "creator", bps: 3101, permissionless: true, destination: { kind: "wallet", address: "artist" } },
  { id: "protocol", bucket: "protocol", bps: 1290, permissionless: false, destination: { kind: "wallet", address: "treasury" } },
  { id: "holders", bucket: "holders", bps: 2407, permissionless: true, destination: { kind: "pda", seeds: ["pool/one"] } },
  { id: "referral", bucket: "referral", bps: 1901, permissionless: false, destination: { kind: "wallet", address: "partner" } },
  { id: "liquidity", bucket: "liquidity", bps: 1301, permissionless: true, destination: { kind: "pda", seeds: ["pool", "one"] } },
];

test("positive protocol weight receives exactly the routing remainder", () => {
  assert.deepEqual(validateRoutes(routes), []);
  for (const fee of amounts) {
    const payout = routePayout(fee, routes);
    assert.equal(payout.length, routes.length);
    assert.equal(payout.reduce((sum, row) => sum + row.amount, 0n), fee);
    let remainder = fee;
    for (const { id, bps } of routes) {
      if (id === "protocol") continue;
      const units = fee * BigInt(bps);
      assert.deepEqual(payout.find(row => row.id === id), { id, amount: units / scale, carry: units % scale });
      remainder -= units / scale;
    }
    assert.deepEqual(payout.find(row => row.id === "protocol"), { id: "protocol", amount: remainder, carry: 0n });
  }
});

test("zero protocol weight keeps every unpaid fraction in route carries", () => {
  const zeroProtocol = routes.map(route => {
    if (route.id === "protocol") return { ...route, bps: 0 };
    if (route.id === "creator") return { ...route, bps: 4391 };
    return route;
  });
  for (const fee of amounts) {
    const payout = routePayout(fee, zeroProtocol);
    assert.deepEqual(payout.find(row => row.id === "protocol"), { id: "protocol", amount: 0n, carry: 0n });
    const paid = payout.reduce((sum, row) => sum + row.amount, 0n);
    const owed = payout.reduce((sum, row) => sum + row.carry, 0n);
    assert.equal(paid * scale + owed, fee * scale);
    for (const { id, bps } of zeroProtocol) {
      const row = payout.find(part => part.id === id);
      assert.ok(row);
      assert.equal(row.amount, fee * BigInt(bps) / scale);
      assert.equal(row.carry, fee * BigInt(bps) % scale);
    }
  }
});

test("competing carries cannot overdraw a one-lamport payout", () => {
  const payout = routePayout(1n, routes, { creator: 9999n, holders: 9999n });
  assert.deepEqual(payout.find(row => row.id === "creator"), { id: "creator", amount: 1n, carry: 3100n });
  assert.deepEqual(payout.find(row => row.id === "holders"), { id: "holders", amount: 0n, carry: 12406n });
  assert.ok(payout.every(row => row.amount >= 0n));
  assert.equal(payout.reduce((sum, row) => sum + row.amount, 0n), 1n);
});

test("routing rejects negative fees and invalid carries", () => {
  assert.throws(() => routePayout(-1n, routes), /fee cannot be negative/);
  assert.throws(() => routePayout(7n, routes, { creator: -1n }), /non-negative bigint/);
  assert.throws(() => routePayout(7n, routes, { protocol: 1n }), /carries nothing/);
});

const migration: MigrationConfig = {
  venue: "cpmm", surplusCreatorBps: 3333, surplusProtocolBps: 6667,
  leftoverReceiver: "burn", lockBps: 10000, feeKeyOwner: "creator",
};
const thresholdLamports = 1_000_000_000n;
const reserve = (surplus: bigint) => ({ thresholdLamports, quoteReserveLamports: thresholdLamports + surplus });

test("surplus shares conserve every lamport across interior and extreme weights", () => {
  for (const bps of [0, 1, 3333, 9999, 10000]) {
    const config = { ...migration, surplusCreatorBps: bps, surplusProtocolBps: 10000 - bps };
    assert.deepEqual(validateMigrationConfig(config), []);
    for (const amount of amounts) {
      const split = splitSurplus(reserve(amount), config);
      assert.equal(split.surplus, amount);
      assert.ok(split.creator >= 0n && split.protocol >= 0n);
      assert.equal(split.creator + split.protocol, amount);
      assert.equal(split.creator, amount * BigInt(bps) / scale);
      assert.equal(split.creatorCarry, amount * BigInt(bps) % scale);
      assert.equal(split.dust, split.protocol - amount * BigInt(config.surplusProtocolBps) / scale);
    }
  }
});

test("creator fractions settle exactly across successive surplus splits", () => {
  let carry = 0n;
  let creator = 0n;
  let surplus = 0n;
  for (const amount of [1n, 7n, 9992n]) {
    const split = splitSurplus(reserve(amount), migration, carry);
    assert.ok(split.creator >= 0n && split.protocol >= 0n);
    assert.equal(split.creator + split.protocol, amount);
    creator += split.creator;
    surplus += amount;
    carry = split.creatorCarry;
    assert.equal(creator, surplus * 3333n / scale);
    assert.equal(carry, surplus * 3333n % scale);
  }
});

test("migration rejects short reserves and malformed shares", () => {
  assert.throws(() => splitSurplus(reserve(-1n), migration), /below the threshold/);
  assert.throws(() => splitSurplus(reserve(7n), migration, -1n), /non-negative bigint/);
  assert.throws(() => splitSurplus(reserve(7n), { ...migration, surplusCreatorBps: -1 }), /surplus shares/);
  const errors = validateMigrationConfig({ ...migration, surplusProtocolBps: 6666 });
  assert.deepEqual(errors.map(error => error.code), ["surplus-split-not-whole"]);
});

// These PDAs would collide if seed boundaries were lost.
const destinations: Record<RouteId, string> = {
  protocol: "treasury", creator: "artist", referral: "partner",
  holders: "pda:8:pool/one", liquidity: "pda:4:pool,3:one",
};

test("every route maps to its own canonical claim authority", () => {
  const policies = toClaimPolicies(routes);
  assert.equal(policies.size, Object.keys(destinations).length);
  for (const { id, permissionless } of routes) {
    assert.deepEqual(policies.get(id), {
      claimer: destinations[id], canonicalDestination: destinations[id], permissionless,
    });
  }
});

test("no routed share can settle into another route's account", () => {
  const ledger = new ClaimLedger();
  for (const [bucket, policy] of toClaimPolicies(routes)) ledger.setPolicy(bucket, policy);
  const fee = 999_999_999_997n;
  const payout = routePayout(fee, routes);
  for (const { id, amount } of payout) ledger.accrue(id, amount);
  assert.equal(ledger.total(), fee);
  for (const { id, amount } of payout) {
    const destination = destinations[id];
    const caller = id === "protocol" || id === "referral" ? destination : "bot";
    if (caller === destination) {
      assert.deepEqual(ledger.claim(id, "bot", destination), { ok: false, reason: "not-authorized" });
    }
    for (const other of Object.values(destinations)) {
      if (other === destination) continue;
      assert.deepEqual(ledger.claim(id, caller, other), { ok: false, reason: "destination-not-canonical" });
      assert.equal(ledger.balance(id), amount);
    }
    assert.deepEqual(ledger.claim(id, caller, destination), { ok: true, amount });
  }
  assert.equal(ledger.total(), 0n);
});

test("a wallet cannot impersonate the holder PDA", () => {
  const forged = routes.map(route => route.id === "creator"
    ? { ...route, destination: { kind: "wallet" as const, address: destinations.holders } } : route);
  assert.throws(() => toClaimPolicies(forged), /destination-malformed/);
  assert.throws(() => routePayout(7n, forged), /destination-malformed/);
});

function checkSchedule(schedule: FeeSchedule, expected: number[]): void {
  assert.equal(isMonotonic(schedule), true);
  assert.deepEqual(scheduleTable(schedule), expected.map((feeBps, period) => ({ period, feeBps })));
  assert.equal(feeAtPeriod(schedule, -1), schedule.cliffBps);
  let previous = schedule.cliffBps;
  for (const [period, rate] of expected.entries()) {
    const current = feeAtPeriod(schedule, period);
    assert.equal(current, rate);
    assert.ok(current <= previous && current >= schedule.floorBps);
    previous = current;
  }
  assert.equal(feeAtPeriod(schedule, schedule.periods + 1), schedule.floorBps);
}

test("fixed previews preserve both zero and nonzero rates beyond opening", () => {
  checkSchedule({ mode: "fixed", periods: 0, cliffBps: 0, floorBps: 0 }, [0]);
  checkSchedule({ mode: "fixed", periods: 0, cliffBps: 7, floorBps: 7 }, [7]);
});

test("linear decay rounds half steps and reaches zero", () => {
  checkSchedule({ mode: "linear", periods: 4, cliffBps: 7, floorBps: 0 }, [7, 5, 4, 2, 0]);
});

test("exponential decay halves to a positive floor", () => {
  checkSchedule({ mode: "exponential", periods: 4, cliffBps: 112, floorBps: 7 }, [112, 56, 28, 14, 7]);
});

test("unknown modes and invalid bounds cannot certify a schedule", () => {
  const valid: FeeSchedule = { mode: "linear", periods: 4, cliffBps: 7, floorBps: 0 };
  for (const invalid of [
    { ...valid, mode: "unknown" as FeeSchedule["mode"], floorBps: 1 },
    { ...valid, mode: "exponential" as const },
    { ...valid, floorBps: 8 },
  ]) {
    assert.throws(() => feeAtPeriod(invalid, 0), RangeError);
    assert.throws(() => isMonotonic(invalid), RangeError);
    assert.throws(() => scheduleTable(invalid), RangeError);
  }
});
