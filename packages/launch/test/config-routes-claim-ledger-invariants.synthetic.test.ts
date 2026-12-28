// Synthetic previews and allocations only. No trades or live fee settings.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ClaimLedger } from "../src/claims.js";
import {
  BOUNDS, LAMPORTS_PER_SOL, MAX_SCHEDULE_PERIODS, assertLaunchConfig, validateLaunchConfig,
  type ConfigErrorCode, type FeeSchedule, type LaunchConfig,
} from "../src/config.js";
import { feeAtPeriod, isMonotonic, scheduleTable } from "../src/fee-schedule.js";
import {
  assertRoutes, routePayout, toClaimPolicies, validateRoutes, type FeeRoute, type RouteId,
} from "../src/routes.js";

const launch: LaunchConfig = {
  totalSupply: 1n, onCurveBps: BOUNDS.minOnCurveBps, targetLamports: 24n * LAMPORTS_PER_SOL,
  protocolFeeBps: 0, creatorFeeBps: 0, referralFeeBps: 0,
  feeSchedule: { mode: "fixed", cliffBps: 0, floorBps: 0, periods: 0 },
  migration: "damm-v2",
};

function checkLaunch(config: LaunchConfig, ...expected: ConfigErrorCode[]): void {
  const errors = validateLaunchConfig(config);
  assert.deepEqual(errors.map(error => error.code), expected);
  if (expected.length === 0) {
    assert.doesNotThrow(() => assertLaunchConfig(config));
  } else {
    const reasons = errors.map(error => `${error.code}: ${error.message}`);
    assert.throws(() => assertLaunchConfig(config), { message: "invalid launch config - " + reasons.join("; ") });
  }
}

test("both curve endpoints admit one supply unit at exactly 24 SOL", () => {
  assert.equal(LAMPORTS_PER_SOL, 1_000_000_000n);
  assert.equal(BOUNDS.minTargetLamports, launch.targetLamports);
  for (const [onCurveBps, step] of [[BOUNDS.minOnCurveBps, -1], [BOUNDS.maxOnCurveBps, 1]]) {
    const edge = { ...launch, onCurveBps };
    checkLaunch(edge);
    checkLaunch({ ...edge, targetLamports: BOUNDS.minTargetLamports - 1n }, "target-too-small");
    checkLaunch({ ...edge, onCurveBps: onCurveBps + step }, "on-curve-out-of-range");
    checkLaunch({ ...edge, totalSupply: 0n, targetLamports: 0n }, "supply-zero", "target-too-small");
  }
});

test("redistributing the maximum combined fee still respects each individual cap", () => {
  assert.equal(BOUNDS.maxTotalFeeBps, 1_000);
  const creatorFeeBps = BOUNDS.maxFeeBps;
  const referralFeeBps = BOUNDS.maxTotalFeeBps - creatorFeeBps;
  const full = { ...launch, creatorFeeBps, referralFeeBps };
  checkLaunch(full);
  checkLaunch({ ...full, creatorFeeBps: creatorFeeBps + 1, referralFeeBps: referralFeeBps - 1 }, "fee-bps-sum-too-high");
  // Validation only. This extra basis point breaches just the combined limit.
  checkLaunch({ ...full, protocolFeeBps: 1 }, "fee-bps-sum-too-high");
  checkLaunch({ ...full, referralFeeBps: referralFeeBps - 0.5 }, "fee-bps-invalid");
});

test("maximum linear schedule drops its last basis point after the midpoint", () => {
  const periods = MAX_SCHEDULE_PERIODS;
  const schedule: FeeSchedule = { mode: "linear", cliffBps: 1, floorBps: 0, periods };
  checkLaunch({ ...launch, feeSchedule: schedule });
  const rows = scheduleTable(schedule);
  assert.equal(rows.length, periods + 1);
  const midpoint = periods / 2;
  for (const p of [0, midpoint - 1, midpoint, midpoint + 1, periods - 1, periods]) {
    const feeBps = p <= midpoint ? 1 : 0;
    assert.deepEqual(rows[p], { period: p, feeBps });
    assert.equal(feeAtPeriod(schedule, p), feeBps);
    assert.equal(feeAtPeriod(schedule, p + 0.75), feeBps);
  }
  assert.equal(isMonotonic(schedule), true);
});

test("invalid period counts and rising floors fail before previewing", () => {
  for (const mode of ["linear", "exponential"] as const) {
    const schedule = { mode, cliffBps: 2, floorBps: 1, periods: 1 };
    checkLaunch({ ...launch, feeSchedule: schedule });
    for (const [invalid, code] of [
      [{ ...schedule, periods: 0 }, "schedule-periods-invalid"],
      [{ ...schedule, periods: MAX_SCHEDULE_PERIODS + 1 }, "schedule-periods-invalid"],
      [{ ...schedule, floorBps: 3 }, "schedule-floor-above-cliff"],
    ] as const) {
      checkLaunch({ ...launch, feeSchedule: invalid }, code);
      assert.throws(() => scheduleTable(invalid), RangeError);
      assert.throws(() => feeAtPeriod(invalid, 0), RangeError);
      assert.throws(() => isMonotonic(invalid), RangeError);
    }
  }
});

test("monotonicity detects a one-period rebound below the opening rate", (t) => {
  const schedule: FeeSchedule = { mode: "linear", cliffBps: 5, floorBps: 0, periods: 5 };
  assert.equal(isMonotonic(schedule), true);
  // Valid schedules only decay. Inject a single faulty preview via the test-scoped mock.
  const round = Math.round;
  t.mock.method(Math, "round", (value: number) => value === 2 ? 4 : round(value));
  assert.deepEqual(scheduleTable(schedule).map(row => row.feeBps), [5, 4, 3, 4, 1, 0]);
  assert.equal(isMonotonic(schedule), false);
});

// Two buckets share a destination but grant different collection rights.
const routes: FeeRoute[] = [
  { id: "creator", bucket: "creator", bps: 5_000, permissionless: false, destination: { kind: "wallet", address: "artist" } },
  { id: "protocol", bucket: "protocol", bps: 0, permissionless: false, destination: { kind: "wallet", address: "treasury" } },
  { id: "holders", bucket: "holders", bps: 2_500, permissionless: true, destination: { kind: "pda", seeds: ["pool", "A"] } },
  { id: "referral", bucket: "referral", bps: 2_500, permissionless: true, destination: { kind: "wallet", address: "artist" } },
];

function ledgerFor(plan: FeeRoute[]): ClaimLedger {
  assert.deepEqual(validateRoutes(plan), []);
  assertRoutes(plan);
  const ledger = new ClaimLedger();
  for (const [bucket, policy] of toClaimPolicies(plan)) ledger.setPolicy(bucket, policy);
  return ledger;
}

function checkSettlement(schedule: FeeSchedule, expected: [feeBps: number, referralLamports: bigint][]): void {
  checkLaunch({ ...launch, feeSchedule: schedule });
  const rows = scheduleTable(schedule);
  assert.deepEqual(rows, expected.map(([feeBps], period) => ({ period, feeBps })));
  assert.equal(isMonotonic(schedule), true);
  assert.equal(feeAtPeriod(schedule, -1), schedule.cliffBps);
  assert.equal(feeAtPeriod(schedule, schedule.periods + 1), expected[schedule.periods][0]);

  const ledger = ledgerFor(routes);
  const carry: Partial<Record<RouteId, bigint>> = {};
  let gross = 0n;
  let claimed = 0n;
  for (const { period, feeBps } of rows) {
    assert.equal(feeAtPeriod(schedule, period), feeBps);
    assert.equal(feeAtPeriod(schedule, period + 0.99), feeBps);
    // Synthetic notional of 10,000 lamports gives one lamport per previewed bps.
    const fee = BigInt(feeBps);
    gross += fee;
    const payout = routePayout(fee, routes, carry);
    assert.deepEqual(payout.find(row => row.id === "protocol"), { id: "protocol", amount: 0n, carry: 0n });
    assert.ok(payout.reduce((sum, row) => sum + row.amount, 0n) <= fee);
    for (const row of payout) {
      assert.ok(row.carry >= 0n, row.id);
      ledger.accrue(row.id, row.amount);
      carry[row.id] = row.carry;
    }

    // Drain referrals between periods. Even a whole lamport in carry stays outside the ledger.
    const [, due] = expected[period];
    assert.equal(ledger.balance("referral"), due);
    assert.deepEqual(ledger.claim("referral", "payer", "artist", due + 1n), { ok: false, reason: "insufficient-balance" });
    if (due > 0n) {
      assert.deepEqual(ledger.claim("referral", "payer", "artist"), { ok: true, amount: due });
      claimed += due;
    }
    assert.deepEqual(ledger.claim("referral", "payer", "artist"), { ok: false, reason: "non-positive-amount" });
    assert.equal(ledger.balance("referral"), 0n);
    for (const { id, bps } of routes) {
      const earned = ledger.balance(id) + (id === "referral" ? claimed : 0n);
      assert.equal(carry[id], gross * BigInt(bps) - earned * 10_000n, `${id} at period ${period}`);
    }
    const unpaid = payout.reduce((sum, row) => sum + row.carry, 0n);
    assert.equal((ledger.total() + claimed) * 10_000n + unpaid, gross * 10_000n);
  }
}

test("a fixed zero preview leaves every routed entitlement empty", () => {
  checkSettlement(launch.feeSchedule, [[0, 0n]]);
});

test("linear half steps carry unpaid referrals through the zero floor", () => {
  checkSettlement({ mode: "linear", cliffBps: 9, floorBps: 0, periods: 6 },
    [[9, 2n], [8, 2n], [6, 1n], [5, 0n], [3, 2n], [2, 0n], [0, 0n]]);
});

test("exponential decay settles a carried referral at the final period", () => {
  checkSettlement({ mode: "exponential", cliffBps: 81, floorBps: 1, periods: 4 },
    [[81, 20n], [27, 6n], [9, 3n], [3, 0n], [1, 1n]]);
});

test("positive protocol weight reconciles competing carries above safe integer precision", () => {
  // Synthetic routing weights only. The first three lamports go to protocol.
  const quarters = routes.map(route => ({ ...route, bps: 2_500 }));
  const ledger = ledgerFor(quarters);
  const carry: Partial<Record<RouteId, bigint>> = {};
  const share = (1n << 62n) - 1n;
  let total = 0n;
  for (const fee of [3n, 1n, 0n, 4n * (share - 1n)]) {
    const payout = routePayout(fee, quarters, carry);
    assert.equal(payout.reduce((sum, row) => sum + row.amount, 0n), fee);
    for (const row of payout) {
      ledger.accrue(row.id, row.amount);
      carry[row.id] = row.carry;
    }
    total += fee;
    assert.equal(ledger.total(), total);
    if (total === 4n) {
      assert.equal(ledger.balance("protocol"), 3n);
      assert.deepEqual(carry, { creator: 0n, protocol: 0n, holders: 10_000n, referral: 10_000n });
    }
  }
  for (const { id } of quarters) {
    assert.equal(ledger.balance(id), share);
    assert.equal(carry[id], 0n);
  }
  assert.deepEqual(ledger.claim("creator", "artist", "artist", share + 1n), { ok: false, reason: "insufficient-balance" });
  assert.deepEqual(ledger.claim("creator", "artist", "artist", share - 1n), { ok: true, amount: share - 1n });
  assert.equal(ledger.total(), 3n * share + 1n);
  assert.deepEqual(ledger.claim("creator", "artist", "artist"), { ok: true, amount: 1n });
  assert.equal(ledger.total(), 3n * share);
});

test("one wallet cannot pool balances or share authorization across buckets", () => {
  const ledger = ledgerFor(routes);
  for (const row of routePayout(20n, routes)) ledger.accrue(row.id, row.amount);
  assert.deepEqual(ledger.claim("leftover", "artist", "artist", 1n), { ok: false, reason: "unknown-bucket" });
  assert.deepEqual(ledger.claim("creator", "payer", "artist", 1n), { ok: false, reason: "not-authorized" });
  assert.deepEqual(ledger.claim("referral", "payer", "artist", 6n), { ok: false, reason: "insufficient-balance" });
  assert.deepEqual(ledger.claim("referral", "payer", "artist", 4n), { ok: true, amount: 4n });
  assert.deepEqual(ledger.claim("referral", "payer", "artist", 4n), { ok: false, reason: "insufficient-balance" });
  assert.equal(ledger.balance("referral"), 1n);
  assert.equal(ledger.total(), 16n);
  assert.deepEqual(ledger.claim("creator", "artist", "artist"), { ok: true, amount: 10n });
  assert.deepEqual(ledger.claim("creator", "artist", "artist", 1n), { ok: false, reason: "insufficient-balance" });
  assert.equal(ledger.total(), 6n);
});

test("partial PDA collection preserves the destination and rejects stale totals", () => {
  const ledger = ledgerFor(routes);
  for (const row of routePayout(12n, routes)) ledger.accrue(row.id, row.amount);
  const pool = "pda:4:pool,1:A";
  assert.deepEqual(ledger.claim("holders", "first", pool, 2n), { ok: true, amount: 2n });
  assert.throws(() => ledger.accrue("holders", -1n), /cannot accrue a negative amount/);
  for (const amount of [-1n, 0n]) {
    assert.deepEqual(ledger.claim("holders", "second", pool, amount), { ok: false, reason: "non-positive-amount" });
  }
  for (const other of ["pda:6:pool/A", "pda:4:pool,1:a", "artist", ""]) {
    assert.deepEqual(ledger.claim("holders", "second", other, 1n), { ok: false, reason: "destination-not-canonical" });
  }
  assert.deepEqual(ledger.claim("holders", "second", pool, 3n), { ok: false, reason: "insufficient-balance" });
  assert.equal(ledger.balance("holders"), 1n);
  assert.equal(ledger.total(), 10n);
  assert.deepEqual(ledger.claim("holders", "second", pool), { ok: true, amount: 1n });
  assert.deepEqual(ledger.claim("holders", "first", pool), { ok: false, reason: "non-positive-amount" });
  assert.equal(ledger.total(), 9n);
});

test("a malformed zero-weight recipient blocks both policies and payouts", () => {
  const invalid = routes.map(route => route.id === "protocol"
    ? { ...route, destination: { kind: "wallet" as const, address: "" } } : route);
  assert.deepEqual(validateRoutes(invalid).map(error => error.code), ["destination-unspecified"]);
  assert.throws(() => assertRoutes(invalid), /destination-unspecified/);
  assert.throws(() => toClaimPolicies(invalid), /destination-unspecified/);
  assert.throws(() => routePayout(0n, invalid), /destination-unspecified/);
});

test("a sparse seed list cannot authorize a bare PDA prefix", () => {
  const sparse = routes.map(route => route.id === "holders"
    ? { ...route, destination: { kind: "pda" as const, seeds: new Array<string>(1) } } : route);
  assert.deepEqual(validateRoutes(sparse).map(error => error.code), ["destination-malformed"]);
  assert.throws(() => assertRoutes(sparse), /destination-malformed/);
  assert.throws(() => toClaimPolicies(sparse), /destination-malformed/);
  assert.throws(() => routePayout(0n, sparse), /destination-malformed/);
});
