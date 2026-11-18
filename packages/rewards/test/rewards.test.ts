import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cashbackLamports,
  tierForVolume,
  validateCashbackProgram,
  type CashbackProgram,
} from "../src/cashback.js";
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
});

test("referral dust stays with the platform rather than vanishing", () => {
  const split = splitReferral(101n, referral());
  assert.equal(split.levels.reduce((a, b) => a + b, 0n), split.total);
  assert.equal(split.total + split.dust, 101n);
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
