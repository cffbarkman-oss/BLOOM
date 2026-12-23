import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cashbackLamportsPrecise,
  creatorFeeBpsAt,
  nextMilestone,
  splitReferral,
  tierForVolumePrecise,
  validateCreatorFeeSchedule,
  validatePreciseProgram,
  validateReferralProgram,
  type CreatorFeeSchedule,
  type PreciseCashbackTier,
  type ReferralProgram,
} from "../src/index.js";

// Synthetic amounts. Adjacent lamports above this boundary can collapse into one Number.
const boundary = 1n << 53n;
const huge = (1n << 128n) + 1n;
const invalidShares = [-1, 0.5, NaN, Infinity, -Infinity];
const invalidRates = [...invalidShares, Number.MAX_VALUE];

// Fixed-seed 64-bit LCG. Each property starts its own sequence.
function samples(seed: bigint) {
  let state = seed;
  return () => {
    state = BigInt.asUintN(64, state * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n);
    return state;
  };
}

function tier(cashbackCentiBps: number, minVolumeLamports = 0n): PreciseCashbackTier {
  return { name: String(cashbackCentiBps), minVolumeLamports, cashbackCentiBps };
}

test("one centi-bps pays only at the millionth lamport", () => {
  assert.equal(cashbackLamportsPrecise(999_999n, tier(1)), 0n);
  assert.equal(cashbackLamportsPrecise(1_000_000n, tier(1)), 1n);
  assert.equal(cashbackLamportsPrecise(1_000_001n, tier(1)), 1n);
});

test("zero and full cashback preserve exact endpoints beyond u64", () => {
  for (const fee of [0n, 1n, boundary + 1n, (1n << 64n) - 1n, huge]) {
    assert.equal(cashbackLamportsPrecise(fee, tier(0)), 0n);
    assert.equal(cashbackLamportsPrecise(fee, tier(1_000_000)), fee);
  }
});

test("seeded cashback floors stay bounded across increasing volume tiers", () => {
  const next = samples(702n);
  for (let i = 0; i < 256; i++) {
    const fee = (next() << 64n) + next();
    const middle = Number(next() % 999_998n) + 1;
    const tiers = [tier(0), tier(middle, boundary + 1n), tier(middle + 1, boundary + 2n), tier(1_000_000, huge)];
    const program = { tiers, maxCashbackCentiBps: 1_000_000 };
    assert.deepEqual(validatePreciseProgram(program), []);
    let previous = 0n;
    for (const [volume, rate] of [
      [0n, 0], [boundary, 0], [boundary + 1n, middle], [boundary + 2n, middle + 1], [huge, 1_000_000],
    ] as const) {
      const selected = tierForVolumePrecise(volume, program);
      const label = `case ${i}, volume ${volume}, rate ${rate}`;
      assert.equal(selected.cashbackCentiBps, rate, label);
      const rebate = cashbackLamportsPrecise(fee, selected);
      assert.ok(previous <= rebate && rebate <= fee, label);
      const remainder = fee * BigInt(rate) - rebate * 1_000_000n;
      assert.ok(0n <= remainder && remainder < 1_000_000n, label);
      previous = rebate;
    }
  }
});

test("cashback rejects invalid centi-bps even without prior validation", () => {
  for (const rate of [...invalidRates, 1_000_001]) {
    const errors = validatePreciseProgram({ tiers: [tier(rate)], maxCashbackCentiBps: 1_000_000 });
    assert.ok(errors.some(e => e.code === "tier-out-of-range"), String(rate));
    assert.throws(() => cashbackLamportsPrecise(huge, tier(rate)), RangeError, String(rate));
  }
});

test("cashback rejects invalid ceilings and rates above a lower cap", () => {
  for (const maxCashbackCentiBps of [...invalidRates, 1_000_001]) {
    const errors = validatePreciseProgram({ tiers: [tier(0)], maxCashbackCentiBps });
    assert.ok(errors.length > 0, String(maxCashbackCentiBps));
  }
  const errors = validatePreciseProgram({ tiers: [tier(10_001)], maxCashbackCentiBps: 10_000 });
  assert.deepEqual(errors.map(e => e.code), ["tier-out-of-range"]);
});

test("cashback rejects negative, duplicate and descending thresholds", () => {
  for (const volume of [-1n, boundary, boundary - 1n]) {
    const tiers = [tier(0), tier(1, boundary), tier(2, volume)];
    const errors = validatePreciseProgram({ tiers, maxCashbackCentiBps: 2 });
    assert.deepEqual(errors.map(e => e.code), ["tiers-not-ascending"]);
  }
});

function milestone(minVolumeLamports: bigint, creatorFeeBps: number) {
  return { minVolumeLamports, creatorFeeBps };
}

function rejectSchedule(schedule: CreatorFeeSchedule, code: string) {
  assert.ok(validateCreatorFeeSchedule(schedule).some(e => e.code === code), code);
  assert.throws(() => creatorFeeBpsAt(huge, schedule), new RegExp(code));
}

test("creator rates start exactly at adjacent bigint milestones", () => {
  const milestones = [milestone(0n, 0), milestone(boundary + 1n, 17), milestone(boundary + 2n, 1_000)];
  const schedule = { milestones, maxCreatorFeeBps: 1_000 };
  assert.deepEqual(validateCreatorFeeSchedule(schedule), []);
  for (const [volume, rate, upcoming] of [
    [0n, 0, milestones[1]],
    [boundary, 0, milestones[1]],
    [boundary + 1n, 17, milestones[2]],
    [boundary + 2n, 1_000, null],
    [huge, 1_000, null],
  ] as const) {
    assert.equal(creatorFeeBpsAt(volume, schedule), rate, String(volume));
    assert.deepEqual(nextMilestone(volume, schedule), upcoming, String(volume));
  }
});

test("creator lookup rejects missing or unordered volume thresholds", () => {
  const maxCreatorFeeBps = 100;
  rejectSchedule({ milestones: [], maxCreatorFeeBps }, "no-milestones");
  rejectSchedule({ milestones: [milestone(1n, 0)], maxCreatorFeeBps }, "first-milestone-not-zero");
  for (const volume of [-1n, boundary, boundary - 1n]) {
    const milestones = [milestone(0n, 0), milestone(boundary, 1), milestone(volume, 2)];
    rejectSchedule({ milestones, maxCreatorFeeBps }, "milestones-not-ascending");
  }
});

test("creator lookup rejects rate cuts and breaches of a local ceiling", () => {
  const milestones = [milestone(0n, 20), milestone(huge, 19)];
  rejectSchedule({ milestones, maxCreatorFeeBps: 20 }, "rate-decreases");
  rejectSchedule({ milestones: [milestone(0n, 21)], maxCreatorFeeBps: 20 }, "rate-out-of-range");
});

test("creator rates and ceilings reject overflow and invalid bps", () => {
  for (const rate of [...invalidRates, 1_001, 10_001]) {
    rejectSchedule({ milestones: [milestone(0n, rate)], maxCreatorFeeBps: 1_000 }, "rate-out-of-range");
    rejectSchedule({ milestones: [milestone(0n, 0)], maxCreatorFeeBps: rate }, "ceiling-too-high");
  }
});

const nearCap = { levelShareBps: [3_333, 3_333, 3_333], maxTotalBps: 9_999 };

test("negative fees fail before cashback or referral payouts", () => {
  for (const fee of [-1n, -huge]) {
    assert.throws(() => cashbackLamportsPrecise(fee, tier(0)), /fee cannot be negative/);
    assert.throws(() => splitReferral(fee, nearCap), /fee cannot be negative/);
  }
});

test("simultaneous carry claims cannot spend the same lamport twice", () => {
  const first = splitReferral(3n, nearCap);
  assert.deepEqual(first.carry, [9_999n, 9_999n, 9_999n]);
  const due = splitReferral(1n, nearCap, first.carry);
  assert.deepEqual(due, {
    levels: [1n, 0n, 0n], total: 1n, platformShare: 0n, residue: 0n, dust: 0n,
    carry: [3_332n, 13_332n, 13_332n],
  });
  const paused = splitReferral(0n, nearCap, due.carry);
  assert.deepEqual(paused.levels, [0n, 0n, 0n]);
  assert.deepEqual(paused.carry, [3_332n, 13_332n, 13_332n]);
  const settled = splitReferral(2n, nearCap, paused.carry);
  assert.deepEqual(settled.levels, [0n, 1n, 1n]);
  assert.deepEqual(settled.carry, [9_998n, 9_998n, 9_998n]);
});

test("seeded referral streams conserve each fee and every level entitlement", () => {
  const next = samples(703n);
  for (const shares of [[0], [9_999], [2_507, 101], [5_111, 3_222, 1_666]]) {
    const program = { levelShareBps: shares, maxTotalBps: 9_999 };
    assert.deepEqual(validateReferralProgram(program), []);
    const platformBps = 10_000n - shares.reduce((sum, bps) => sum + BigInt(bps), 0n);
    const paid = shares.map(() => 0n);
    let carry = shares.map(() => 0n);
    let fees = 0n;
    for (let i = 0; i < 256; i++) {
      const fee = i % 4 === 0 ? (next() << 64n) + next() : next() % 7n;
      const label = `shares ${shares}, step ${i}, fee ${fee}`;
      const split = splitReferral(fee, program, carry);
      fees += fee;
      const total = split.levels.reduce((sum, amount) => sum + amount, 0n);
      assert.equal(split.total, total, label);
      assert.equal(total + split.dust, fee, label);
      assert.ok(split.dust >= 0n, label);
      assert.equal(split.platformShare, fee * platformBps / 10_000n, label);
      assert.equal(total + split.platformShare + split.residue, fee, label);
      assert.equal(split.levels.length, shares.length, label);
      assert.equal(split.carry.length, shares.length, label);
      for (const [level, bps] of shares.entries()) {
        assert.ok(split.levels[level] >= 0n && split.carry[level] >= 0n, label);
        paid[level] += split.levels[level];
        assert.equal(paid[level] * 10_000n + split.carry[level], fees * BigInt(bps), label);
        if (split.dust > 0n) assert.ok(split.carry[level] < 10_000n, label);
      }
      carry = split.carry;
    }
  }
});

function rejectReferral(program: ReferralProgram, code: string) {
  assert.ok(validateReferralProgram(program).some(e => e.code === code), code);
  assert.throws(() => splitReferral(huge, program), new RegExp(code));
}

test("referral shares reject invalid bps and overflowing sums", () => {
  for (const share of invalidShares) {
    rejectReferral({ levelShareBps: [share], maxTotalBps: 9_999 }, "level-share-invalid");
  }
  for (const levelShareBps of [[10_001], [5_000, 5_000], [Number.MAX_VALUE, Number.MAX_VALUE]]) {
    rejectReferral({ levelShareBps, maxTotalBps: 9_999 }, "total-exceeds-ceiling");
  }
});

test("referral ceilings must leave a platform share", () => {
  for (const maxTotalBps of [...invalidRates, 10_000, 10_001]) {
    rejectReferral({ levelShareBps: [0], maxTotalBps }, "ceiling-too-high");
  }
});

test("referral carry rejects negative balances and mismatched level counts", () => {
  for (const carry of [[0n, -1n, 0n], [0n, 0n], [0n, 0n, 0n, 0n]]) {
    assert.throws(() => splitReferral(huge, nearCap, carry), /one non-negative bigint per level/);
  }
});
