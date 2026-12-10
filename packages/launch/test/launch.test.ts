import assert from "node:assert/strict";
import { it, test } from "node:test";
import {
  BOUNDS,
  LAMPORTS_PER_SOL,
  assertLaunchConfig,
  validateLaunchConfig,
  type LaunchConfig,
} from "../src/config.js";
import { feeAtPeriod, isMonotonic, scheduleTable } from "../src/fee-schedule.js";
import { assertSplitBalances, candidateNotionalSplit, splitFee, totalPlatformFeeBps } from "../src/fees.js";

function config(overrides: Partial<LaunchConfig> = {}): LaunchConfig {
  return {
    totalSupply: 1_000_000_000n * 1_000_000n,
    onCurveBps: 6_500,
    targetLamports: 85n * LAMPORTS_PER_SOL,
    protocolFeeBps: 95,
    creatorFeeBps: 30,
    referralFeeBps: 10,
    feeSchedule: { mode: "linear", cliffBps: 500, floorBps: 100, periods: 10 },
    migration: "cpmm",
    ...overrides,
  };
}

process.env.BARK_FRONTIER_PROFILE = "test";

test("a sane configuration validates", () => {
  assert.deepEqual(validateLaunchConfig(config()), []);
});

test("bounds reject the configurations that make a launch unfair", () => {
  assert.equal(validateLaunchConfig(config({ totalSupply: 0n }))[0]?.code, "supply-zero");
  assert.equal(validateLaunchConfig(config({ onCurveBps: 500 }))[0]?.code, "on-curve-out-of-range");
  assert.equal(validateLaunchConfig(config({ onCurveBps: 9_500 }))[0]?.code, "on-curve-out-of-range");
  assert.equal(
    validateLaunchConfig(config({ targetLamports: 10n * LAMPORTS_PER_SOL }))[0]?.code,
    "target-too-small",
  );
  assert.throws(() => assertLaunchConfig(config({ targetLamports: 1n })), /invalid launch config/);
});

test("fees cannot exceed the ceiling or go negative", () => {
  const greedy = config({ protocolFeeBps: 400, creatorFeeBps: 400, referralFeeBps: 400 });
  assert.ok(validateLaunchConfig(greedy).some((e) => e.code === "fee-bps-sum-too-high"));
  assert.ok(
    validateLaunchConfig(config({ referralFeeBps: -1 })).some((e) => e.code === "fee-bps-negative"),
  );
});

test("a fixed schedule never moves", () => {
  const fixed = { mode: "fixed" as const, cliffBps: 300, floorBps: 300, periods: 0 };
  assert.equal(feeAtPeriod(fixed, 0), 300);
  assert.equal(feeAtPeriod(fixed, 99), 300);
  assert.equal(isMonotonic(fixed), true);
});

test("a linear schedule starts at the cliff and lands exactly on the floor", () => {
  const linear = { mode: "linear" as const, cliffBps: 500, floorBps: 100, periods: 10 };
  assert.equal(feeAtPeriod(linear, 0), 500);
  assert.equal(feeAtPeriod(linear, 10), 100);
  assert.equal(feeAtPeriod(linear, 11), 100);
  assert.equal(feeAtPeriod(linear, -3), 500);
  assert.equal(isMonotonic(linear), true);
  const table = scheduleTable(linear);
  assert.equal(table.length, 11);
  assert.equal(table[5]?.feeBps, 300);
});

test("an exponential schedule converges on the floor without undershooting", () => {
  const exp = { mode: "exponential" as const, cliffBps: 500, floorBps: 100, periods: 8 };
  assert.equal(feeAtPeriod(exp, 0), 500);
  assert.equal(feeAtPeriod(exp, 8), 100);
  assert.equal(feeAtPeriod(exp, 50), 100);
  assert.equal(isMonotonic(exp), true);
  for (const row of scheduleTable(exp)) {
    assert.ok(row.feeBps >= 100 && row.feeBps <= 500, "fee out of range at period " + row.period);
  }
});

test("an exponential schedule needs a floor to converge on", () => {
  const exp = config({ feeSchedule: { mode: "exponential", cliffBps: 500, floorBps: 0, periods: 5 } });
  assert.ok(validateLaunchConfig(exp).some((e) => e.code === "schedule-exponential-needs-floor"));
});

test("fee splitting is exact for awkward amounts", () => {
  const cfg = config();
  for (const gross of [0n, 1n, 7n, 999n, 1_000_003n, 123_456_789n]) {
    const split = splitFee(gross, cfg);
    assert.doesNotThrow(() => assertSplitBalances(split));
    assert.equal(split.protocol + split.creator + split.referral, gross);
  }
});

test("rounding dust is assigned to the protocol, never lost", () => {
  const cfg = config({ protocolFeeBps: 0, creatorFeeBps: 33, referralFeeBps: 33 });
  const split = splitFee(101n, cfg);
  assert.equal(split.creator, 0n);
  assert.equal(split.referral, 0n);
  assert.equal(split.protocol, 101n);
  assert.equal(split.dust, 101n);
});

test("total platform fee is the sum of the three takes", () => {
  assert.equal(totalPlatformFeeBps(config()), 135);
  assert.equal(totalPlatformFeeBps(config({ referralFeeBps: 0 })), 125);
});

test("documented bounds are the ones enforced", () => {
  assert.equal(BOUNDS.maxTotalFeeBps, 1_000);
  assert.equal(BOUNDS.minTargetLamports, 24n * LAMPORTS_PER_SOL);
});

test("AUD-105 refuses non-integral period counts before table expansion", () => {
  for (const periods of [2.5, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => scheduleTable({ mode: "linear", periods, cliffBps: 10, floorBps: 2 }), /period/);
  }
});

it("AUD-050 candidate rule (A66, not approved, pick A2) applies rates to explicit trade notional and discloses only Bark's residual", () => {
  const cfg = config();
  assert.deepEqual(candidateNotionalSplit({ tradeNotional: 10_000n }, cfg), {
    gross: 135n, creator: 30n, referral: 10n, protocol: 95n, disclosedResidual: 0n,
  });
  assert.deepEqual(candidateNotionalSplit({ tradeNotional: 9_999n }, cfg), {
    gross: 134n, creator: 29n, referral: 9n, protocol: 96n, disclosedResidual: 2n,
  });
  for (const invalid of [-1, 0.5, NaN, Infinity, BOUNDS.maxFeeBps + 1]) {
    assert.throws(() => candidateNotionalSplit({ tradeNotional: 10_000n }, config({ creatorFeeBps: invalid })));
  }
  for (let notional = 0n; notional < 10_000n; notional++) {
    const split = candidateNotionalSplit({ tradeNotional: notional }, cfg);
    assert.ok("disclosedResidual" in split);
    assert.equal(split.gross, notional * 135n / 10_000n);
    assert.equal(split.creator, notional * 30n / 10_000n);
    assert.equal(split.referral, notional * 10n / 10_000n);
    assert.equal(split.protocol, notional * 95n / 10_000n + split.disclosedResidual);
    assert.ok(split.disclosedResidual >= 0n && split.disclosedResidual <= 2n);
    assertSplitBalances(split);
  }
});

// rev12-w-002: a 0% protocol fee is a valid configuration on every notional (owner picks F1 B, F2, N6).
// Expected values are written as floors of each leg, not taken from candidateNotionalSplit.
it("AUD-050 candidate rule (A66, not approved, pick A2): a zero protocol fee never refuses and charges only the floored legs", () => {
  assert.deepEqual(candidateNotionalSplit({ tradeNotional: 9_999n }, config({ protocolFeeBps: 0 })), {
    gross: 38n, creator: 29n, referral: 9n, protocol: 0n, disclosedResidual: 0n,
  });
  for (const rates of [{ protocolFeeBps: 0 }, { protocolFeeBps: 0, referralFeeBps: 0 },
    { protocolFeeBps: 0, creatorFeeBps: 0 }, { protocolFeeBps: 0, creatorFeeBps: 0, referralFeeBps: 0 }]) {
    const cfg = config(rates);
    for (let notional = 0n; notional < 10_000n; notional++) {
      const split = candidateNotionalSplit({ tradeNotional: notional }, cfg);
      const creator = notional * BigInt(cfg.creatorFeeBps) / 10_000n;
      const referral = notional * BigInt(cfg.referralFeeBps) / 10_000n;
      assert.deepEqual(split, { gross: creator + referral, creator, referral, protocol: 0n, disclosedResidual: 0n });
      assertSplitBalances(split);
    }
  }
  const largest = (1n << 64n) - 1n;
  assert.equal(candidateNotionalSplit({ tradeNotional: largest }, config({ protocolFeeBps: 0 })).gross, largest * 30n / 10_000n + largest * 10n / 10_000n);
});

// Owner pick A2 (8 Dec 2026): launch.splitFee keeps the trunk's rule. This is the trunk's split
// (frontier/round3b-2026-12 at f8908e90, fees.ts), written out here and not imported: every share of the
// collected fee is floored and the remainder goes to the protocol. At a 0% protocol rate the protocol still
// takes that remainder, as on the trunk (AUD-050 legacy path; owner pick F7 retires it at the import).
function trunkSplit(gross: bigint, protocolFeeBps: number, creatorFeeBps: number, referralFeeBps: number) {
  const creator = gross * BigInt(creatorFeeBps) / 10_000n;
  const referral = gross * BigInt(referralFeeBps) / 10_000n;
  const dust = gross - creator - referral - gross * BigInt(protocolFeeBps) / 10_000n;
  return { gross, protocol: gross * BigInt(protocolFeeBps) / 10_000n + dust, creator, referral, dust };
}

test("A2: splitFee equals the trunk's split on a wide sample and never takes a trade notional", () => {
  let seed = 0xa2_5eedn;
  const draw = (bound: bigint) => {
    seed = (seed * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) & ((1n << 64n) - 1n);
    return (seed >> 11n) % bound;
  };
  const largest = (1n << 64n) - 1n;
  const rates = [[95, 30, 10], [0, 30, 10], [0, 33, 33], [0, 0, 10], [0, 30, 0], [0, 0, 0], [500, 500, 0],
    ...Array.from({ length: 30 }, (_, i) => [i % 3 ? Number(draw(501n)) : 0, Number(draw(501n)), Number(draw(501n))])];
  const grosses = [...Array.from({ length: 3_001 }, (_, i) => BigInt(i)), 9_999n, 10_000n, 10_001n, 1_000_003n,
    123_456_789n, 1n << 53n, largest - 1n, largest, ...Array.from({ length: 100 }, () => draw(largest + 1n))];
  let cases = 0;
  for (const [protocolFeeBps, creatorFeeBps, referralFeeBps] of rates) {
    const cfg = config({ protocolFeeBps, creatorFeeBps, referralFeeBps });
    for (const gross of grosses) {
      assert.deepEqual(splitFee(gross, cfg), trunkSplit(gross, protocolFeeBps, creatorFeeBps, referralFeeBps));
      cases++;
    }
    // The candidate's input shape cannot select it through splitFee.
    assert.throws(() => splitFee({ tradeNotional: 10_000n } as unknown as bigint, cfg), TypeError);
  }
  assert.ok(cases > 100_000, String(cases));
});
