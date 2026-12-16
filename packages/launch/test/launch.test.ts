import assert from "node:assert/strict";
import { it, test } from "node:test";
import { ClaimLedger } from "../src/claims.js";
import {
  BOUNDS, LAMPORTS_PER_SOL,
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

test("a sane configuration validates", async (t) => {
  assert.deepEqual(validateLaunchConfig(config()), []);
  // A 0% rate is accepted wherever a rate above 0% is (owner picks N6 and F1 B, 8 Dec 2026): every
  // fee at 0, each fee alone at 0, on every venue, with a schedule that states 0%.
  const zeroSchedules: LaunchConfig["feeSchedule"][] = [
    { mode: "fixed", cliffBps: 0, floorBps: 0, periods: 0 },
    { mode: "linear", cliffBps: 0, floorBps: 0, periods: 10 },
    { mode: "linear", cliffBps: 500, floorBps: 0, periods: 10 },
  ];
  const paidSchedules: LaunchConfig["feeSchedule"][] = [
    { mode: "fixed", cliffBps: 135, floorBps: 135, periods: 0 },
    { mode: "linear", cliffBps: 500, floorBps: 100, periods: 10 },
    { mode: "exponential", cliffBps: 500, floorBps: 100, periods: 8 },
  ];
  for (const migration of ["cpmm", "damm-v2", "pumpswap"] as const) {
    for (const feeSchedule of [...paidSchedules, ...zeroSchedules]) {
      for (const rates of [{}, { protocolFeeBps: 0 }, { creatorFeeBps: 0 }, { referralFeeBps: 0 },
        { protocolFeeBps: 0, creatorFeeBps: 0, referralFeeBps: 0 }, { protocolFeeBps: -0, creatorFeeBps: -0, referralFeeBps: -0 }]) {
        const cfg = config({ migration, feeSchedule, ...rates });
        assert.deepEqual(validateLaunchConfig(cfg), [], migration + " " + JSON.stringify(feeSchedule) + " " + JSON.stringify(rates));
        assert.doesNotThrow(() => assertLaunchConfig(cfg));
      }
    }
  }
  // The preview of a 0% schedule is 0% at every period, and the table has the same rows as a paid one.
  for (const feeSchedule of zeroSchedules.slice(0, 2)) {
    assert.ok(scheduleTable(feeSchedule).every((row) => row.feeBps === 0));
    assert.equal(feeAtPeriod(feeSchedule, 0), 0);
    assert.equal(feeAtPeriod(feeSchedule, 99), 0);
    assert.equal(isMonotonic(feeSchedule), true);
  }
  assert.deepEqual(scheduleTable(zeroSchedules[2]!).map((row) => row.feeBps), [500, 450, 400, 350, 300, 250, 200, 150, 100, 50, 0]);

  // Owner pick F1 B (8 Dec 2026): 0% is the default in every profile. research-01 launch F7/S8 asked for one
  // explicit launch with every rate at 0 and a 0% schedule, taken through validation, the schedule preview,
  // the live split, the unapproved candidate split and the claim ledger. It sits here, not in the pinned
  // sum test, which the zero-fee plan keeps unchanged when splitFee is retired (Z06, zf-05).
  await t.test("an all-zero-rate launch validates, previews 0% and charges, splits or accrues nothing at all", () => {
    const allZero = config({ protocolFeeBps: 0, creatorFeeBps: 0, referralFeeBps: 0, feeSchedule: { mode: "fixed", cliffBps: 0, floorBps: 0, periods: 0 } });
    assert.deepEqual(validateLaunchConfig(allZero), []);
    assert.doesNotThrow(() => assertLaunchConfig(allZero));
    assert.equal(totalPlatformFeeBps(allZero), 0);
    assert.deepEqual(scheduleTable(allZero.feeSchedule), [{ period: 0, feeBps: 0 }]);
    assert.equal(feeAtPeriod(allZero.feeSchedule, 0), 0);
    assert.equal(feeAtPeriod(allZero.feeSchedule, 1_000), 0);
    const ledger = new ClaimLedger();
    ledger.setPolicy("creator", { claimer: "synthetic-creator", permissionless: true, canonicalDestination: "synthetic-creator-account" });
    const draw = seededDraw(0x1a_0c_00n);
    const largest = (1n << 64n) - 1n;
    const fees = [...Array.from({ length: 10_001 }, (_, i) => BigInt(i)), (1n << 53n) + 1n, largest - 1n, largest,
      ...Array.from({ length: 200 }, () => draw(largest + 1n))];
    for (const fee of fees) {
      const split = splitFee(fee, allZero);
      assert.deepEqual(split, { gross: 0n, protocol: 0n, creator: 0n, referral: 0n, dust: 0n }, fee.toString());
      assert.deepEqual(candidateNotionalSplit({ tradeNotional: fee }, allZero),
        { gross: 0n, protocol: 0n, creator: 0n, referral: 0n, disclosedResidual: 0n }, fee.toString());
      ledger.accrue("protocol", split.protocol);
      ledger.accrue("creator", split.creator);
      ledger.accrue("referral", split.referral);
    }
    assert.equal(fees.length, 10_204);
    assert.equal(ledger.total(), 0n);
    assert.deepEqual(ledger.claim("creator", "synthetic-bot", "synthetic-creator-account"), { ok: false, reason: "non-positive-amount" });
    // Nothing accrued, so no bucket's owner is fixed: the protocol and referral owners can still be declared.
    for (const leg of ["protocol", "referral"] as const) {
      assert.doesNotThrow(() => ledger.setPolicy(leg, { claimer: "synthetic-" + leg, permissionless: false, canonicalDestination: "synthetic-" + leg + "-account" }));
    }
  });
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

  // CLAUDE-money-curve-005: a NaN, a fraction, a value of the wrong type and an unknown mode or venue
  // are each refused with a named reason. Before, every one of these returned no error.
  const codes = (overrides: Record<string, unknown>) =>
    validateLaunchConfig(config(overrides as Partial<LaunchConfig>)).map((e) => e.code);
  assert.deepEqual(codes({ onCurveBps: NaN }), ["on-curve-out-of-range"]);
  assert.deepEqual(codes({ onCurveBps: 6_500.5 }), ["on-curve-out-of-range"]);
  assert.deepEqual(codes({ onCurveBps: "6500" }), ["on-curve-out-of-range"]);
  assert.deepEqual(codes({ onCurveBps: Infinity }), ["on-curve-out-of-range"]);
  assert.deepEqual(codes({ onCurveBps: undefined }), ["on-curve-out-of-range"]);
  assert.deepEqual(codes({ totalSupply: "5" }), ["supply-invalid"]);
  assert.deepEqual(codes({ totalSupply: 5 }), ["supply-invalid"]);
  assert.deepEqual(codes({ totalSupply: undefined }), ["supply-invalid"]);
  assert.deepEqual(codes({ totalSupply: -1n }), ["supply-zero"]);
  assert.deepEqual(codes({ targetLamports: 85_000_000_000 }), ["target-invalid"]);
  assert.deepEqual(codes({ targetLamports: "85000000000" }), ["target-invalid"]);
  assert.deepEqual(codes({ targetLamports: null }), ["target-invalid"]);
  assert.deepEqual(codes({ creatorFeeBps: NaN }), ["fee-bps-invalid"]);
  assert.deepEqual(codes({ creatorFeeBps: 12.5 }), ["fee-bps-invalid"]);
  assert.deepEqual(codes({ protocolFeeBps: "95" }), ["fee-bps-invalid"]);
  // A bigint where a number belongs is a named reason too; the sums never mix the two types.
  assert.deepEqual(codes({ protocolFeeBps: 95n }), ["fee-bps-invalid"]);
  assert.deepEqual(codes({ onCurveBps: 6_500n }), ["on-curve-out-of-range"]);
  assert.deepEqual(codes({ onCurveBps: 6_500n, reserved: { reservedBps: 3_500, rounds: [{ opensAt: 1, shareBps: 10_000 }] } }), ["on-curve-out-of-range"]);
  assert.deepEqual(codes({ migration: "evil" }), ["migration-venue-unknown"]);
  assert.deepEqual(codes({ migration: "toString" }), ["migration-venue-unknown"]);
  assert.deepEqual(codes({ migration: undefined }), ["migration-venue-unknown"]);
  assert.deepEqual(codes({ migration: 1 }), ["migration-venue-unknown"]);
  const schedule = (overrides: Record<string, unknown>) =>
    codes({ feeSchedule: { mode: "linear", cliffBps: 500, floorBps: 100, periods: 10, ...overrides } });
  assert.deepEqual(schedule({ mode: "quadratic" }), ["schedule-mode-unknown"]);
  assert.deepEqual(schedule({ mode: "constructor" }), ["schedule-mode-unknown"]);
  assert.deepEqual(schedule({ mode: undefined }), ["schedule-mode-unknown"]);
  assert.deepEqual(schedule({ mode: 2 }), ["schedule-mode-unknown"]);
  assert.deepEqual(schedule({ cliffBps: NaN }), ["schedule-cliff-out-of-range"]);
  assert.deepEqual(schedule({ cliffBps: 500.5 }), ["schedule-cliff-out-of-range"]);
  assert.deepEqual(schedule({ floorBps: 99.5 }), ["schedule-floor-above-cliff"]);
  assert.deepEqual(schedule({ floorBps: "100" }), ["schedule-floor-above-cliff"]);
  assert.deepEqual(schedule({ periods: NaN }), ["schedule-periods-invalid"]);
  assert.deepEqual(schedule({ periods: 2.5 }), ["schedule-periods-invalid"]);
  assert.deepEqual(schedule({ periods: "10" }), ["schedule-periods-invalid"]);
  assert.deepEqual(schedule({ mode: "fixed", cliffBps: 100, periods: NaN }), ["schedule-periods-invalid"]);
  // A schedule that is not an object fails every schedule check and nothing throws.
  for (const feeSchedule of [undefined, null, 7, "linear"]) {
    assert.deepEqual(codes({ feeSchedule }),
      ["schedule-mode-unknown", "schedule-cliff-out-of-range", "schedule-floor-above-cliff", "schedule-periods-invalid"]);
  }
  assert.throws(() => assertLaunchConfig(config({ migration: "evil" as LaunchConfig["migration"] })), /migration-venue-unknown/);
});

test("fees cannot exceed the ceiling or go negative", async (t) => {
  const greedy = config({ protocolFeeBps: 400, creatorFeeBps: 400, referralFeeBps: 400 });
  assert.ok(validateLaunchConfig(greedy).some((e) => e.code === "fee-bps-sum-too-high"));
  assert.ok(
    validateLaunchConfig(config({ referralFeeBps: -1 })).some((e) => e.code === "fee-bps-negative"),
  );

  // characterization, not qualification: research-01 launch F7/S8. splitFee does not validate its
  // configuration; validateLaunchConfig is the guard. A non-integral rate that skipped it is refused by the
  // bigint conversion with a RangeError, on a fee of 0 too, and is never rounded to a nearby rate. A bigint
  // rate passes the conversion, so splitFee splits with it while validation refuses the same configuration.
  await t.test("characterization: validation names non-integral rates and splitFee never rounds them", () => {
    const nonIntegral: Partial<LaunchConfig>[] = [{ creatorFeeBps: 12.5 }, { referralFeeBps: NaN }, { protocolFeeBps: 0.5 },
      { protocolFeeBps: -0.5 }, { creatorFeeBps: Infinity }, { referralFeeBps: -Infinity }, { protocolFeeBps: NaN }];
    for (const overrides of nonIntegral) {
      const cfg = config(overrides);
      const label = JSON.stringify(overrides) + " " + String(Object.values(overrides)[0]);
      assert.ok(validateLaunchConfig(cfg).some((e) => e.code === "fee-bps-invalid"), label);
      assert.throws(() => assertLaunchConfig(cfg), /fee-bps-invalid/, label);
      for (const fee of [0n, 1n, 1_000n, 10_000n]) {
        assert.throws(() => splitFee(fee, cfg), RangeError, label);
      }
      assert.throws(() => candidateNotionalSplit({ tradeNotional: 1_000n }, cfg), /fee-bps-invalid/, label);
    }
    const bigintRate = config({ protocolFeeBps: 95n as unknown as number });
    assert.deepEqual(validateLaunchConfig(bigintRate).map((e) => e.code), ["fee-bps-invalid"]);
    assert.deepEqual(splitFee(1_000n, bigintRate), splitFee(1_000n, config()));
    assert.deepEqual(splitFee(1_000n, bigintRate), { gross: 1_000n, protocol: 996n, creator: 3n, referral: 1n, dust: 987n });
  });
});

test("a fixed schedule never moves", () => {
  const fixed = { mode: "fixed" as const, cliffBps: 300, floorBps: 300, periods: 0 };
  assert.equal(feeAtPeriod(fixed, 0), 300);
  assert.equal(feeAtPeriod(fixed, 99), 300);
  assert.equal(isMonotonic(fixed), true);
  // CLAUDE-money-curve-014 and R3-G11-007: an unknown mode is refused by the preview. Before, it was read
  // as exponential: mode "quadratic" with cliff 500, floor 100 and 10 periods returned 224 at period 5.
  for (const mode of ["quadratic", "", "Linear", "toString", undefined, null, 1]) {
    const odd = { mode, cliffBps: 500, floorBps: 100, periods: 10 } as unknown as LaunchConfig["feeSchedule"];
    assert.throws(() => feeAtPeriod(odd, 5), { name: "RangeError", message: /unknown schedule mode/ });
    assert.throws(() => isMonotonic(odd), { name: "RangeError", message: /unknown schedule mode/ });
    assert.throws(() => scheduleTable(odd), { name: "RangeError", message: /unknown schedule mode/ });
    assert.throws(() => feeAtPeriod({ ...odd, periods: 0 }, 0), { name: "RangeError", message: /unknown schedule mode/ });
  }
  assert.equal(feeAtPeriod({ mode: "exponential", cliffBps: 500, floorBps: 100, periods: 10 }, 5), 224);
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
  // The previewed values are the ones from before the unknown-mode refusal, written out here.
  assert.deepEqual(table.map((row) => row.feeBps), [500, 460, 420, 380, 340, 300, 260, 220, 180, 140, 100]);
  assert.deepEqual(scheduleTable({ mode: "linear", cliffBps: 135, floorBps: 0, periods: 7 }).map((row) => row.feeBps),
    [135, 116, 96, 77, 58, 39, 19, 0]);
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
  // The preview stays in floating point (CLAUDE-money-curve-014): these are the values from before the
  // unknown-mode refusal, written out here, so a change of arithmetic cannot move a previewed rate unseen.
  assert.deepEqual(scheduleTable(exp).map((row) => row.feeBps), [500, 409, 334, 273, 224, 183, 150, 122, 100]);
  assert.deepEqual(scheduleTable({ mode: "exponential", cliffBps: 135, floorBps: 1, periods: 5 }).map((row) => row.feeBps),
    [135, 51, 19, 7, 3, 1]);
});

test("an exponential schedule needs a floor to converge on", () => {
  const exp = config({ feeSchedule: { mode: "exponential", cliffBps: 500, floorBps: 0, periods: 5 } });
  assert.ok(validateLaunchConfig(exp).some((e) => e.code === "schedule-exponential-needs-floor"));
});

test("fee splitting is exact for awkward amounts", async (t) => {
  const cfg = config();
  for (const gross of [0n, 1n, 7n, 999n, 1_000_003n, 123_456_789n]) {
    const split = splitFee(gross, cfg);
    assert.doesNotThrow(() => assertSplitBalances(split));
    assert.equal(split.protocol + split.creator + split.referral, gross);
  }

  // research-01 launch F7/S8: generated valid rate tuples and fees, not only the examples above. Every
  // expected value is an inequality or an identity on the inputs, not the expressions splitFee uses:
  // a floored share s of rate b on a fee g satisfies s * 10,000 <= g * b < (s + 1) * 10,000, and the dust is
  // what the floors leave, dust * 10,000 = g * (10,000 - total rate) + the three remainders mod 10,000.
  await t.test("generated valid rates and fees conserve every lamport and keep the dust identity", () => {
    const BPS = 10_000n;
    const draw = seededDraw(0x1a_0c_02n);
    const rate = () => (draw(4n) === 0n ? [0, 1, 499, 500][Number(draw(4n))]! : Number(draw(501n)));
    // [protocol, creator, referral] in basis points: the edges first, then generated tuples.
    const tuples: [number, number, number][] = [[0, 0, 0], [0, 500, 500], [500, 500, 0], [500, 0, 500], [1, 0, 0], [0, 1, 0],
      [0, 0, 1], [95, 30, 10], [0, 30, 10], [1, 500, 499], [334, 333, 333]];
    while (tuples.length < 160) {
      const tuple: [number, number, number] = [draw(5n) === 0n ? 0 : rate(), rate(), rate()];
      if (tuple[0] + tuple[1] + tuple[2] <= BOUNDS.maxTotalFeeBps) tuples.push(tuple);
    }
    const largest = (1n << 64n) - 1n;
    const grosses = Array.from({ length: 1_001 }, (_, i) => BigInt(i));
    for (let k = 1n; k <= 5n; k++) grosses.push(k * BPS - 1n, k * BPS, k * BPS + 1n);
    grosses.push((1n << 53n) - 1n, 1n << 53n, (1n << 53n) + 1n, largest - 1n, largest);
    for (let i = 0; i < 100; i++) grosses.push(draw(1_000_000n), draw(largest + 1n));
    const within = (share: bigint, product: bigint) => share * BPS <= product && product < (share + 1n) * BPS;
    let paid = 0;
    let zeroProtocol = 0;
    for (const [protocolFeeBps, creatorFeeBps, referralFeeBps] of tuples) {
      const cfg = config({ protocolFeeBps, creatorFeeBps, referralFeeBps });
      const label = String(protocolFeeBps) + "/" + String(creatorFeeBps) + "/" + String(referralFeeBps) + " bps";
      // The generator makes only configurations the launch validator accepts.
      assert.deepEqual(validateLaunchConfig(cfg), [], label);
      const total = protocolFeeBps + creatorFeeBps + referralFeeBps;
      assert.equal(totalPlatformFeeBps(cfg), total, label);
      const [p, c, r] = [BigInt(protocolFeeBps), BigInt(creatorFeeBps), BigInt(referralFeeBps)];
      for (const gross of grosses) {
        const split = splitFee(gross, cfg);
        const at = label + " fee " + gross.toString();
        assert.ok(within(split.creator, gross * c), at);
        assert.ok(within(split.referral, gross * r), at);
        assert.doesNotThrow(() => assertSplitBalances(split), at);
        if (protocolFeeBps > 0) {
          // Above 0% the whole fee passed in is charged and divided, the dust going to the protocol.
          assert.equal(split.gross, gross, at);
          assert.equal(split.protocol + split.creator + split.referral, gross, at);
          assert.ok(within(split.protocol - split.dust, gross * p), at);
          assert.equal(split.dust * BPS, gross * (BPS - BigInt(total)) + (gross * p) % BPS + (gross * c) % BPS + (gross * r) % BPS, at);
        } else {
          // At 0% (owner decision, 10 Dec 2026) only the floored creator and referral legs are charged;
          // what is left is not charged, by the same identity without a protocol leg.
          assert.equal(split.protocol, 0n, at);
          assert.equal(split.dust, 0n, at);
          assert.equal(split.gross, split.creator + split.referral, at);
          assert.equal((gross - split.gross) * BPS, gross * (BPS - BigInt(total)) + (gross * c) % BPS + (gross * r) % BPS, at);
        }
      }
      // A fee one lamport larger never lowers the creator or referral share and raises each by at most 1.
      let previous = splitFee(0n, cfg);
      for (let gross = 1n; gross <= 1_000n; gross++) {
        const split = splitFee(gross, cfg);
        assert.ok(split.creator - previous.creator >= 0n && split.creator - previous.creator <= 1n, label);
        assert.ok(split.referral - previous.referral >= 0n && split.referral - previous.referral <= 1n, label);
        previous = split;
      }
      if (protocolFeeBps > 0) paid++;
      else zeroProtocol++;
    }
    // Both branches of splitFee are exercised by many tuples.
    assert.equal(paid + zeroProtocol, 160);
    assert.ok(paid >= 100 && zeroProtocol >= 20, String(paid) + " paid, " + String(zeroProtocol) + " at 0%");
  });
});

test("rounding dust is assigned to the protocol, never lost", async (t) => {
  // A protocol rate above 0%. At 0% the protocol takes nothing (owner decision, 10 Dec 2026; tests below).
  const cfg = config({ protocolFeeBps: 1, creatorFeeBps: 33, referralFeeBps: 33 });
  const split = splitFee(101n, cfg);
  assert.equal(split.creator, 0n);
  assert.equal(split.referral, 0n);
  assert.equal(split.protocol, 101n);
  assert.equal(split.dust, 101n);

  // research-01 launch F7/S8: repeated accrual and claims. Every leg of every split is accrued into a claim
  // ledger (synthetic owners) and claimed back in random parts. After every step each bucket's balance plus
  // what was claimed from it equals what was charged into it, and nothing is left once all is claimed.
  const legs = ["protocol", "creator", "referral"] as const;
  const rateSets = [[95, 30, 10], [1, 33, 33], [500, 500, 0], [1, 0, 0], [0, 30, 10], [0, 500, 500], [0, 0, 0]] as const;
  await t.test("repeated splits accrued and claimed in parts conserve every lamport", () => {
    const draw = seededDraw(0x1a_0c_03n);
    for (const [protocolFeeBps, creatorFeeBps, referralFeeBps] of rateSets) {
      const cfg = config({ protocolFeeBps, creatorFeeBps, referralFeeBps });
      const label = String(protocolFeeBps) + "/" + String(creatorFeeBps) + "/" + String(referralFeeBps) + " bps";
      const ledger = new ClaimLedger();
      for (const leg of legs) {
        ledger.setPolicy(leg, { claimer: "synthetic-" + leg, permissionless: false, canonicalDestination: "synthetic-" + leg + "-account" });
      }
      const charged = { protocol: 0n, creator: 0n, referral: 0n };
      const claimed = { protocol: 0n, creator: 0n, referral: 0n };
      let feesPassedIn = 0n;
      let chargedTotal = 0n;
      for (let step = 0; step < 500; step++) {
        const fee = step % 50 === 0 ? draw(1n << 64n) : draw(20_000n);
        const split = splitFee(fee, cfg);
        feesPassedIn += fee;
        chargedTotal += split.gross;
        for (const leg of legs) {
          ledger.accrue(leg, split[leg]);
          charged[leg] += split[leg];
        }
        if (draw(3n) === 0n) {
          const leg = legs[Number(draw(3n))]!;
          const available = ledger.balance(leg);
          const result = ledger.claim(leg, "synthetic-" + leg, "synthetic-" + leg + "-account", available === 0n ? undefined : 1n + draw(available));
          if (available === 0n) {
            assert.deepEqual(result, { ok: false, reason: "non-positive-amount" }, label);
          } else {
            assert.ok(result.ok && result.amount > 0n && result.amount <= available, label);
            claimed[leg] += result.amount;
          }
        }
        for (const leg of legs) assert.equal(ledger.balance(leg) + claimed[leg], charged[leg], label + " " + leg);
        assert.equal(ledger.total() + claimed.protocol + claimed.creator + claimed.referral, chargedTotal, label);
      }
      if (protocolFeeBps > 0) {
        // Above 0% every fee passed in is charged in full.
        assert.equal(chargedTotal, feesPassedIn, label);
      } else {
        // At 0% the protocol bucket never receives anything and less than the fees passed in is charged.
        assert.equal(charged.protocol, 0n, label);
        assert.deepEqual(ledger.claim("protocol", "synthetic-protocol", "synthetic-protocol-account"), { ok: false, reason: "non-positive-amount" });
        assert.ok(chargedTotal <= feesPassedIn, label);
      }
      for (const leg of legs) {
        const rest = ledger.balance(leg);
        if (rest > 0n) assert.deepEqual(ledger.claim(leg, "synthetic-" + leg, "synthetic-" + leg + "-account"), { ok: true, amount: rest });
        claimed[leg] += rest;
      }
      assert.equal(ledger.total(), 0n, label);
      assert.deepEqual(claimed, charged, label);
    }
  });

  // Charging n trades one by one instead of their summed fee once: each floored creator or referral leg can
  // only lose its fraction, under 1 per trade, so the n legs together get between 0 and n - 1 less. Above 0%
  // that difference is dust and goes to the protocol; at 0% it is not charged at all.
  await t.test("n trades split one by one move each leg by under n units against one split of their sum", () => {
    const draw = seededDraw(0x1a_0c_05n);
    for (const [protocolFeeBps, creatorFeeBps, referralFeeBps] of rateSets) {
      const cfg = config({ protocolFeeBps, creatorFeeBps, referralFeeBps });
      for (let run = 0; run < 200; run++) {
        const n = 1n + draw(40n);
        const fees = Array.from({ length: Number(n) }, () => (run % 4 === 0 ? draw(1n << 60n) : draw(30_000n)));
        const parts = fees.map((fee) => splitFee(fee, cfg));
        const once = splitFee(fees.reduce((sum, fee) => sum + fee, 0n), cfg);
        const sum = (leg: "gross" | "protocol" | "creator" | "referral") => parts.reduce((total, part) => total + part[leg], 0n);
        const creatorLoss = once.creator - sum("creator");
        const referralLoss = once.referral - sum("referral");
        const label = String(protocolFeeBps) + "/" + String(creatorFeeBps) + "/" + String(referralFeeBps) + " bps, " + n.toString() + " trades";
        assert.ok(creatorLoss >= 0n && creatorLoss <= n - 1n, label);
        assert.ok(referralLoss >= 0n && referralLoss <= n - 1n, label);
        if (protocolFeeBps > 0) {
          assert.equal(sum("gross"), once.gross, label);
          assert.equal(sum("protocol") - once.protocol, creatorLoss + referralLoss, label);
        } else {
          assert.equal(sum("protocol"), 0n, label);
          assert.equal(once.gross - sum("gross"), creatorLoss + referralLoss, label);
        }
      }
    }
  });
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

// The split before the owner decision of 10 Dec 2026, written out here and not imported. It is the trunk's
// split (frontier/round3b-2026-12 at f8908e90, fees.ts; owner pick A2, 8 Dec 2026): every share of the
// collected fee is floored and the remainder goes to the protocol, at every rate. Above a 0% protocol rate
// splitFee must still equal it exactly. At a 0% protocol rate it no longer does: the protocol takes nothing.
function trunkSplit(gross: bigint, protocolFeeBps: number, creatorFeeBps: number, referralFeeBps: number) {
  const creator = gross * BigInt(creatorFeeBps) / 10_000n;
  const referral = gross * BigInt(referralFeeBps) / 10_000n;
  const dust = gross - creator - referral - gross * BigInt(protocolFeeBps) / 10_000n;
  return { gross, protocol: gross * BigInt(protocolFeeBps) / 10_000n + dust, creator, referral, dust };
}

test("above a 0% protocol rate splitFee equals the split before the 10 Dec 2026 decision, on every fee from 0 to 100,000", () => {
  let seed = 0xa2_5eedn;
  const draw = (bound: bigint) => {
    seed = (seed * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) & ((1n << 64n) - 1n);
    return (seed >> 11n) % bound;
  };
  const largest = (1n << 64n) - 1n;
  // [protocol, creator, referral] in basis points. Every protocol rate is above 0, down to 1 basis point.
  const fixedRates = [[95, 30, 10], [1, 33, 33], [1, 0, 0], [500, 500, 0], [250, 0, 10], [7, 499, 3], [60, 3, 5], [1, 500, 499]];
  let cases = 0;
  for (const [protocolFeeBps, creatorFeeBps, referralFeeBps] of fixedRates) {
    const cfg = config({ protocolFeeBps, creatorFeeBps, referralFeeBps });
    for (let gross = 0n; gross <= 100_000n; gross++) {
      assert.deepEqual(splitFee(gross, cfg), trunkSplit(gross, protocolFeeBps, creatorFeeBps, referralFeeBps));
      cases++;
    }
  }
  assert.equal(cases, 8 * 100_001);
  const randomRates = Array.from({ length: 40 }, () => [1 + Number(draw(500n)), Number(draw(501n)), Number(draw(501n))]);
  const largeGrosses = [100_001n, 1_000_003n, 123_456_789n, 1n << 53n, BigInt(Number.MAX_SAFE_INTEGER), largest - 1n, largest,
    ...Array.from({ length: 200 }, () => draw(largest + 1n))];
  for (const [protocolFeeBps, creatorFeeBps, referralFeeBps] of [...fixedRates, ...randomRates]) {
    assert.ok(protocolFeeBps >= 1 && protocolFeeBps <= 500, String(protocolFeeBps));
    const cfg = config({ protocolFeeBps, creatorFeeBps, referralFeeBps });
    for (const gross of [...largeGrosses, ...Array.from({ length: 2_001 }, (_, i) => BigInt(i))]) {
      assert.deepEqual(splitFee(gross, cfg), trunkSplit(gross, protocolFeeBps, creatorFeeBps, referralFeeBps));
      cases++;
    }
    // The candidate's input shape cannot select it through splitFee.
    assert.throws(() => splitFee({ tradeNotional: 10_000n } as unknown as bigint, cfg), TypeError);
  }
  assert.equal(cases, 8 * 100_001 + 48 * (207 + 2_001));
});

// Owner decision (Charlie, 10 Dec 2026): "we should have a 0% fee and that also means that it's gonna be a
// 0% protocol rate." At a 0% protocol rate the protocol receives nothing, the remainder included. The
// remainder is not charged: the fee is the sum of the floored creator and referral shares.
// Expected values below are written as floors of each leg, not taken from splitFee.
test("a 0% protocol rate pays the protocol nothing: a fee of 1,000 with a 30 bps creator share gives protocol 0, not 997", () => {
  const split = splitFee(1_000n, config({ protocolFeeBps: 0, creatorFeeBps: 30, referralFeeBps: 0 }));
  assert.deepEqual(split, { gross: 3n, protocol: 0n, creator: 3n, referral: 0n, dust: 0n });
  assert.doesNotThrow(() => assertSplitBalances(split));
  // Before the decision the same call paid the protocol 997.
  assert.equal(trunkSplit(1_000n, 0, 30, 0).protocol, 997n);
  // One basis point above 0% is unchanged: the protocol still takes the remainder.
  assert.deepEqual(splitFee(1_000n, config({ protocolFeeBps: 1, creatorFeeBps: 30, referralFeeBps: 0 })),
    { gross: 1_000n, protocol: 997n, creator: 3n, referral: 0n, dust: 997n });
  // The candidate's input shape cannot select it through splitFee at 0% either.
  assert.throws(() => splitFee({ tradeNotional: 10_000n } as unknown as bigint, config({ protocolFeeBps: 0 })), TypeError);
});

test("a 0% protocol rate charges only the floored creator and referral shares, worked by hand", () => {
  const maxSafe = BigInt(Number.MAX_SAFE_INTEGER); // 9,007,199,254,740,991
  const largest = (1n << 64n) - 1n; // 18,446,744,073,709,551,615
  // [fee passed in, creator bps, referral bps, creator share, referral share]. Each share is
  // floor(fee * bps / 10,000), worked by hand.
  const cases: ReadonlyArray<readonly [bigint, number, number, bigint, bigint]> = [
    [0n, 30, 10, 0n, 0n],
    [1n, 30, 10, 0n, 0n],
    [1_000n, 30, 10, 3n, 1n],
    [9_999n, 30, 10, 29n, 9n],
    [10_000n, 30, 10, 30n, 10n],
    [maxSafe, 30, 10, 27_021_597_764_222n, 9_007_199_254_740n],
    [largest, 30, 10, 55_340_232_221_128_654n, 18_446_744_073_709_551n],
    [1n, 30, 0, 0n, 0n],
    [9_999n, 30, 0, 29n, 0n],
    [10_000n, 30, 0, 30n, 0n],
    [maxSafe, 30, 0, 27_021_597_764_222n, 0n],
    [1n, 0, 10, 0n, 0n],
    [1_000n, 0, 10, 0n, 1n],
    [9_999n, 0, 10, 0n, 9n],
    [10_000n, 0, 10, 0n, 10n],
    [maxSafe, 0, 10, 0n, 9_007_199_254_740n],
    [101n, 33, 33, 0n, 0n],
    [1n, 500, 500, 0n, 0n],
    [19n, 500, 500, 0n, 0n],
    [20n, 500, 500, 1n, 1n],
    [9_999n, 500, 500, 499n, 499n],
    [10_000n, 500, 500, 500n, 500n],
    [10_001n, 500, 500, 500n, 500n],
    [1n, 0, 0, 0n, 0n],
    [9_999n, 0, 0, 0n, 0n],
    [10_000n, 0, 0, 0n, 0n],
    [maxSafe, 0, 0, 0n, 0n],
    [largest, 0, 0, 0n, 0n],
  ];
  for (const [fee, creatorFeeBps, referralFeeBps, creator, referral] of cases) {
    const label = fee.toString() + " at " + String(creatorFeeBps) + "/" + String(referralFeeBps) + " bps";
    const split = splitFee(fee, config({ protocolFeeBps: 0, creatorFeeBps, referralFeeBps }));
    assert.deepEqual(split, { gross: creator + referral, protocol: 0n, creator, referral, dust: 0n }, label);
    assert.doesNotThrow(() => assertSplitBalances(split), label);
  }
});

test("a 0% protocol rate: on every fee from 0 to 100,000 the protocol takes nothing and the other shares do not move", () => {
  // [creator, referral] in basis points, with a 0 bps protocol rate.
  const zeroRates = [[30, 10], [30, 0], [0, 10], [0, 0], [33, 33], [500, 500], [499, 1], [1, 7]];
  let cases = 0;
  for (const [creatorFeeBps, referralFeeBps] of zeroRates) {
    const cfg = config({ protocolFeeBps: 0, creatorFeeBps, referralFeeBps });
    for (let fee = 0n; fee <= 100_000n; fee++) {
      const creator = fee * BigInt(creatorFeeBps) / 10_000n;
      const referral = fee * BigInt(referralFeeBps) / 10_000n;
      const split = splitFee(fee, cfg);
      assert.deepEqual(split, { gross: creator + referral, protocol: 0n, creator, referral, dust: 0n });
      assertSplitBalances(split);
      assert.ok(split.gross <= fee);
      // The creator and referral shares are the ones from before the decision, and what the protocol
      // took then is exactly what is no longer charged.
      const before = trunkSplit(fee, 0, creatorFeeBps, referralFeeBps);
      assert.equal(split.creator, before.creator);
      assert.equal(split.referral, before.referral);
      assert.equal(fee - split.gross, before.protocol);
      cases++;
    }
    // The candidate rule charges the same legs at a 0% protocol rate.
    for (const fee of [0n, 1n, 1_000n, 9_999n, 10_000n, 100_000n, (1n << 64n) - 1n]) {
      const split = splitFee(fee, cfg);
      const candidate = candidateNotionalSplit({ tradeNotional: fee }, cfg);
      assert.deepEqual([split.gross, split.protocol, split.creator, split.referral],
        [candidate.gross, candidate.protocol, candidate.creator, candidate.referral]);
    }
  }
  assert.equal(cases, 8 * 100_001);
});

test("a 0% protocol rate refuses shares that do not fit in the fee", () => {
  // validateLaunchConfig refuses these rates. splitFee does not validate its configuration, so the 0%
  // branch must itself refuse to charge more than it was given or to pay a negative share.
  assert.throws(() => splitFee(1_000n, config({ protocolFeeBps: 0, creatorFeeBps: 6_000, referralFeeBps: 6_000 })), RangeError);
  assert.throws(() => splitFee(1_000n, config({ protocolFeeBps: 0, creatorFeeBps: 20_000, referralFeeBps: 0 })), RangeError);
  assert.throws(() => splitFee(1_000n, config({ protocolFeeBps: 0, creatorFeeBps: -30 })), RangeError);
  assert.throws(() => splitFee(1_000n, config({ protocolFeeBps: 0, referralFeeBps: -10 })), RangeError);
  assert.throws(() => splitFee(-1n, config({ protocolFeeBps: 0 })), /fee cannot be negative/);
  // Shares that take the whole fee still fit.
  assert.deepEqual(splitFee(1_000n, config({ protocolFeeBps: 0, creatorFeeBps: 5_000, referralFeeBps: 5_000 })),
    { gross: 1_000n, protocol: 0n, creator: 500n, referral: 500n, dust: 0n });
});

test("a protocol rate that converts to zero is a 0% protocol rate", () => {
  // splitFee tests the rate after the same conversion its shares use, so a negative zero or a zero read
  // from text cannot bring the remainder back.
  for (const zero of [0, -0, "0" as unknown as number]) {
    assert.deepEqual(splitFee(1_000n, config({ protocolFeeBps: zero, creatorFeeBps: 30, referralFeeBps: 10 })),
      { gross: 4n, protocol: 0n, creator: 3n, referral: 1n, dust: 0n });
  }
});

// A seeded 64-bit linear congruential generator, so every generated case is the same on every run. One
// draw joins the high 32 bits of two steps, so draws below 2^64 reach the whole range.
function seededDraw(start: bigint): (bound: bigint) => bigint {
  let seed = start;
  const step = () => {
    seed = (seed * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) & ((1n << 64n) - 1n);
    return seed >> 32n;
  };
  return (bound) => ((step() << 32n) | step()) % bound;
}
