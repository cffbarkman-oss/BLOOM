import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cashbackLamports,
  tierForVolume,
  validateCashbackProgram,
  type CashbackProgram,
} from "../src/cashback.js";
import { CENTI_BPS_PER_WHOLE, cashbackLamportsPrecise, validatePreciseProgram } from "../src/cashback-precise.js";
import { splitReferral, validateReferralProgram, type ReferralProgram } from "../src/referral.js";
import {
  creatorFeeBpsAt,
  nextMilestone,
  validateCreatorFeeSchedule,
  type CreatorFeeSchedule,
} from "../src/milestones.js";

function cashback(): CashbackProgram {
  return {
    maxCashbackBps: 2_500,
    tiers: [
      { name: "Iron", minVolumeLamports: 0n, cashbackBps: 500 },
      { name: "Silver", minVolumeLamports: 1_000n, cashbackBps: 1_400 },
      { name: "Platinum", minVolumeLamports: 10_000n, cashbackBps: 2_500 },
    ],
  };
}

test("cashback selects the highest reached tier", () => {
  assert.equal(tierForVolume(0n, cashback()).name, "Iron");
  assert.equal(tierForVolume(999n, cashback()).name, "Iron");
  assert.equal(tierForVolume(1_000n, cashback()).name, "Silver");
  assert.equal(tierForVolume(50_000n, cashback()).name, "Platinum");
});

test("cashback never returns more than the fee paid", () => {
  const platinum = tierForVolume(50_000n, cashback());
  assert.equal(cashbackLamports(1_000n, platinum), 250n);
  assert.equal(cashbackLamports(0n, platinum), 0n);
});

test("cashback validation refuses a rebate above the fee it refunds", () => {
  const bad = { ...cashback(), maxCashbackBps: 12_000 };
  assert.ok(validateCashbackProgram(bad).some((e) => e.code === "max-above-whole"));
  const notAscending = { ...cashback(), tiers: [...cashback().tiers].reverse() };
  assert.ok(validateCashbackProgram(notAscending).some((e) => e.code === "first-tier-not-zero" || e.code === "tiers-not-ascending"));
});

function referral(): ReferralProgram {
  return { levelShareBps: [2_000, 700, 300], maxTotalBps: 3_000 };
}

test("referral splits a fee across three levels, exactly", () => {
  const split = splitReferral(10_000n, referral());
  assert.deepEqual(split.levels, [2_000n, 700n, 300n]);
  assert.equal(split.total, 3_000n);
  assert.equal(split.dust, 7_000n);
  // the 7,000 is the platform's own 70% share; an exact split leaves no rounding residue
  assert.equal(split.platformShare, 7_000n);
  assert.equal(split.residue, 0n);
});

test("referral dust stays with the platform rather than vanishing", () => {
  const split = splitReferral(101n, referral());
  assert.equal(split.levels.reduce((a, b) => a + b, 0n), split.total);
  assert.equal(split.total + split.dust, 101n);
  // dust is the platform's whole remainder; its own floored share and the rounding residue are apart
  assert.equal(split.platformShare, 70n); // floor(101 * 70%)
  assert.equal(split.residue, 1n); // the levels' 0.2 + 0.07 + 0.03, carried for them, plus the platform's 0.7
  assert.equal(split.platformShare + split.residue, split.dust);
  // in every split the residue is exactly the platform's own fraction plus what the carry grew by
  const whole = 10_000n;
  const sum = (values: readonly bigint[]) => values.reduce((a, b) => a + b, 0n);
  for (let fee = 0n; fee <= 2_000n; fee++) {
    const fresh = splitReferral(fee, referral());
    assert.ok(fresh.residue >= 0n && fresh.residue <= 3n, String(fee));
    assert.equal(fresh.residue * whole, (fee * (whole - 3_000n)) % whole + sum(fresh.carry), String(fee));
  }
  const program = { levelShareBps: [3_333, 1_111, 37], maxTotalBps: 5_000 };
  let carry: bigint[] | undefined;
  let residueSum = 0n;
  for (let i = 0; i < 1_000; i++) {
    const before = carry ?? [0n, 0n, 0n];
    const next = splitReferral(999n, program, carry);
    assert.equal(next.total + next.platformShare + next.residue, 999n);
    assert.equal(next.residue * whole, (999n * (whole - 4_481n)) % whole + sum(next.carry) - sum(before));
    residueSum += next.residue;
    assert.ok(residueSum >= 0n, String(i));
    carry = next.carry;
  }
  // a carried fraction that comes due is paid out of the platform's share: residue below 0, dust never
  const due = splitReferral(10n, { levelShareBps: [1, 1, 1], maxTotalBps: 3 }, [9_999n, 9_999n, 9_999n]);
  assert.deepEqual(due.levels, [1n, 1n, 1n]);
  assert.equal(due.platformShare, 9n);
  assert.equal(due.residue, -2n);
  assert.equal(due.dust, 7n);
});

test("referral refuses a fourth level and an over-ceiling total", () => {
  const four = { levelShareBps: [1_000, 1_000, 1_000, 1_000], maxTotalBps: 5_000 };
  assert.ok(validateReferralProgram(four).some((e) => e.code === "too-many-levels"));
  const greedy = { levelShareBps: [3_000, 3_000, 3_000], maxTotalBps: 3_000 };
  assert.ok(validateReferralProgram(greedy).some((e) => e.code === "total-exceeds-ceiling"));
  assert.throws(() => splitReferral(1_000n, greedy), /invalid referral program/);
});

function milestones(): CreatorFeeSchedule {
  return {
    maxCreatorFeeBps: 500,
    milestones: [
      { minVolumeLamports: 0n, creatorFeeBps: 100 },
      { minVolumeLamports: 1_000_000_000_000n, creatorFeeBps: 250 },
      { minVolumeLamports: 10_000_000_000_000n, creatorFeeBps: 500 },
    ],
  };
}

test("creator fee rises as volume crosses milestones", () => {
  assert.equal(creatorFeeBpsAt(0n, milestones()), 100);
  assert.equal(creatorFeeBpsAt(999_999_999_999n, milestones()), 100);
  assert.equal(creatorFeeBpsAt(1_000_000_000_000n, milestones()), 250);
  assert.equal(creatorFeeBpsAt(99_000_000_000_000n, milestones()), 500);
});

test("nextMilestone points forward and ends at null", () => {
  assert.equal(nextMilestone(0n, milestones())?.creatorFeeBps, 250);
  assert.equal(nextMilestone(5_000_000_000_000n, milestones())?.creatorFeeBps, 500);
  assert.equal(nextMilestone(99_000_000_000_000n, milestones()), null);
});

test("a milestone may not cut a rate that was already earned", () => {
  const regressive = {
    maxCreatorFeeBps: 500,
    milestones: [
      { minVolumeLamports: 0n, creatorFeeBps: 300 },
      { minVolumeLamports: 1_000n, creatorFeeBps: 100 },
    ],
  };
  assert.ok(validateCreatorFeeSchedule(regressive).some((e) => e.code === "rate-decreases"));
});

test("a creator fee above the ceiling is refused outright", () => {
  const greedy = { maxCreatorFeeBps: 2_000, milestones: [{ minVolumeLamports: 0n, creatorFeeBps: 2_000 }] };
  assert.ok(validateCreatorFeeSchedule(greedy).some((e) => e.code === "ceiling-too-high"));
});

const invalidRates = [1.5, NaN, Infinity, -Infinity, -1];

test("cashback validation rejects noninteger and out-of-range tier rates", () => {
  for (const cashbackBps of [...invalidRates, 10_001]) {
    const tier = { name: "test", minVolumeLamports: 0n, cashbackBps };
    assert.ok(validateCashbackProgram({ tiers: [tier], maxCashbackBps: 10_000 })
      .some((e) => e.code === "tier-rate-out-of-range"), String(cashbackBps));
  }
});

test("cashback validation rejects invalid ceilings even with a zero rate", () => {
  const tiers = [{ name: "test", minVolumeLamports: 0n, cashbackBps: 0 }];
  for (const maxCashbackBps of [...invalidRates, 10_001]) {
    assert.ok(validateCashbackProgram({ tiers, maxCashbackBps })
      .some((e) => e.code === "max-above-whole"), String(maxCashbackBps));
  }
});

test("cashback calculation rejects invalid rates without prior program validation", () => {
  for (const cashbackBps of [...invalidRates, 10_001]) {
    const tier = { name: "test", minVolumeLamports: 0n, cashbackBps };
    assert.throws(() => cashbackLamports(10_000n, tier), RangeError, String(cashbackBps));
  }
  // the centi-bps sibling checks its rate at use too; -25,000 used to return a rebate of -25,000n
  for (const cashbackCentiBps of [...invalidRates, -25_000, CENTI_BPS_PER_WHOLE + 1]) {
    const tier = { name: "test", minVolumeLamports: 0n, cashbackCentiBps };
    assert.throws(() => cashbackLamportsPrecise(1_000_000n, tier), RangeError, String(cashbackCentiBps));
    assert.throws(() => cashbackLamportsPrecise(0n, tier), RangeError, String(cashbackCentiBps));
  }
});

test("cashback accepts zero and whole-fee rates and ceilings", () => {
  for (const cashbackBps of [0, 10_000]) {
    const tier = { name: "test", minVolumeLamports: 0n, cashbackBps };
    assert.deepEqual(validateCashbackProgram({ tiers: [tier], maxCashbackBps: cashbackBps }), []);
    assert.equal(cashbackLamports(10_000n, tier), BigInt(cashbackBps));
    assert.equal(cashbackLamports(0n, tier), 0n);
  }
  // zero cashback stays a valid rate in the centi-bps model, not a missing one
  for (const cashbackCentiBps of [0, CENTI_BPS_PER_WHOLE]) {
    const tier = { name: "test", minVolumeLamports: 0n, cashbackCentiBps };
    assert.deepEqual(validatePreciseProgram({ tiers: [tier], maxCashbackCentiBps: cashbackCentiBps }), []);
    assert.equal(cashbackLamportsPrecise(10_000n, tier), cashbackCentiBps === 0 ? 0n : 10_000n);
    assert.equal(cashbackLamportsPrecise(0n, tier), 0n);
  }
});

test("referral validation rejects noninteger and out-of-range shares", () => {
  for (const share of [...invalidRates, 10_000]) {
    const program = { levelShareBps: [share], maxTotalBps: 9_999 };
    assert.ok(validateReferralProgram(program).length > 0, String(share));
    assert.throws(() => splitReferral(10_000n, program), /invalid referral program/, String(share));
  }
});

test("referral validation rejects invalid ceilings even with a zero share", () => {
  for (const maxTotalBps of [...invalidRates, 10_000]) {
    const program = { levelShareBps: [0], maxTotalBps };
    assert.ok(validateReferralProgram(program).some((e) => e.code === "ceiling-too-high"), String(maxTotalBps));
    assert.throws(() => splitReferral(10_000n, program), /invalid referral program/, String(maxTotalBps));
  }
});

test("referral accepts zero and the largest ceiling below the whole fee", () => {
  for (const share of [0, 9_999]) {
    const program = { levelShareBps: [share], maxTotalBps: share };
    assert.deepEqual(validateReferralProgram(program), []);
    assert.equal(splitReferral(10_000n, program).total, BigInt(share));
    assert.equal(splitReferral(10_000n, program).platformShare, 10_000n - BigInt(share));
    assert.equal(splitReferral(10_000n, program).residue, 0n);
    // fee 0: nothing is paid or left over, and a carried fraction is kept rather than paid
    assert.deepEqual(splitReferral(0n, program, [9_999n]), { levels: [0n], total: 0n, platformShare: 0n, residue: 0n, dust: 0n, carry: [9_999n] });
  }
  // a zero programme across three levels is valid: the whole fee is the platform's own share, no residue
  const zero = { levelShareBps: [0, 0, 0], maxTotalBps: 0 };
  assert.deepEqual(validateReferralProgram(zero), []);
  assert.deepEqual(splitReferral(10_001n, zero), { levels: [0n, 0n, 0n], total: 0n, platformShare: 10_001n, residue: 0n, dust: 10_001n, carry: [0n, 0n, 0n] });
});

test("milestone validation rejects noninteger and out-of-range rates", () => {
  for (const creatorFeeBps of [...invalidRates, 1_001]) {
    const schedule = { milestones: [{ minVolumeLamports: 0n, creatorFeeBps }], maxCreatorFeeBps: 1_000 };
    assert.ok(validateCreatorFeeSchedule(schedule).some((e) => e.code === "rate-out-of-range"), String(creatorFeeBps));
    assert.throws(() => creatorFeeBpsAt(0n, schedule), /invalid creator fee schedule/, String(creatorFeeBps));
  }
});

test("milestone validation rejects invalid ceilings even with a zero rate", () => {
  for (const maxCreatorFeeBps of [...invalidRates, 1_001]) {
    const schedule = { milestones: [{ minVolumeLamports: 0n, creatorFeeBps: 0 }], maxCreatorFeeBps };
    assert.ok(validateCreatorFeeSchedule(schedule).some((e) => e.code === "ceiling-too-high"), String(maxCreatorFeeBps));
    assert.throws(() => creatorFeeBpsAt(0n, schedule), /invalid creator fee schedule/, String(maxCreatorFeeBps));
  }
});

test("milestone validation accepts zero and the maximum creator fee rate", () => {
  for (const creatorFeeBps of [0, 1_000]) {
    const schedule = { milestones: [{ minVolumeLamports: 0n, creatorFeeBps }], maxCreatorFeeBps: creatorFeeBps };
    assert.deepEqual(validateCreatorFeeSchedule(schedule), []);
    assert.equal(creatorFeeBpsAt(0n, schedule), creatorFeeBps);
  }
});
