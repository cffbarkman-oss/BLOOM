import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cashbackLamports, cashbackLamportsPrecise, splitReferral, tierForVolume, tierForVolumePrecise,
  validateCashbackProgram, validatePreciseProgram, validateReferralProgram, type ReferralProgram,
} from "../src/index.js";

const BPS = 10_000n;
const CENTI_BPS = 1_000_000n;
const LIMIT = 1n << 64n;
const EDGES = [
  0n, 1n, 2n, BPS - 1n, BPS, BPS + 1n, CENTI_BPS - 1n, CENTI_BPS, CENTI_BPS + 1n,
  (1n << 53n) + 1n, LIMIT - 1n, LIMIT,
];

// Restart xorshift32 per property so each failure replays independently.
function* cases() {
  let state = 0x24b0_2026;
  function next() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  }
  const u64 = () => (BigInt(next()) << 32n) | BigInt(next());
  for (let i = 0; i < 20_000; i++) {
    const fee = EDGES[i] ?? u64();
    yield { i, fee, next, u64, label: `case ${i}, fee ${fee}` };
  }
}

function referral(i: number, next: () => number): ReferralProgram {
  const maxTotalBps = i % 4 === 0 ? 9_999 : next() % 10_000;
  let budget = maxTotalBps;
  const count = 1 + i % 3;
  const levelShareBps = Array.from({ length: count }, (_, level) => {
    const fillCeiling = level === count - 1 && i % 2 === 0;
    const share = fillCeiling ? budget : next() % (budget + 1);
    budget -= share;
    return share;
  });
  const program = { levelShareBps, maxTotalBps };
  assert.deepEqual(validateReferralProgram(program), [], `case ${i}`);
  return program;
}

function checkSplit(fee: bigint, program: ReferralProgram, label: string, carry?: bigint[]) {
  const split = splitReferral(fee, program, carry);
  const { levels, total, platformShare, residue, dust } = split;
  assert.equal(levels.length, program.levelShareBps.length, label);
  assert.equal(split.carry.length, levels.length, label);
  assert.equal(total, levels.reduce((a, b) => a + b, 0n), label);
  assert.ok(total <= fee, label);
  assert.equal(total + dust, fee, label);
  assert.equal(platformShare + residue, dust, label);
  const shares = program.levelShareBps.reduce((a, b) => a + BigInt(b), 0n);
  assert.equal(platformShare, fee * (BPS - shares) / BPS, label);
  for (let level = 0; level < levels.length; level++) {
    assert.ok(levels[level] >= 0n && levels[level] <= fee, label);
    assert.ok(split.carry[level] >= 0n, label);
    if (dust > 0n) assert.ok(split.carry[level] < BPS, label);
  }
  return split;
}

test("fresh referrals conserve fees and floor each level independently", () => {
  for (const { i, fee, next, label } of cases()) {
    const program = referral(i, next);
    const split = checkSplit(fee, program, label);
    program.levelShareBps.forEach((share, level) => {
      const earned = fee * BigInt(share);
      assert.equal(split.levels[level], earned / BPS, label);
      assert.equal(split.carry[level], earned % BPS, label);
    });
  }
});

test("every capped prefix balances each level including initial carry", () => {
  for (const { i, fee, next, u64, label } of cases()) {
    const program = referral(i, next);
    // Include resumed streams with whole lamports still outstanding.
    const carryLimit = i % 2 === 0 ? 30_000 : 10_000;
    let carry = program.levelShareBps.map(() => BigInt(next() % carryLimit));
    const earned = [...carry];
    const paid = carry.map(() => 0n);
    // Initial debt is below nine lamports across all levels.
    // Exhausting a fee cannot grow aggregate debt. Spare dust leaves only fractions.
    // At 9,999 bps the final fee still frees ten lamports.
    const fees = [fee, 2n, 1n, 0n, u64(), 1n, 100_000n];
    for (const [index, amount] of fees.entries()) {
      const step = `${label}, split ${index}, amount ${amount}`;
      const split = checkSplit(amount, program, step, carry);
      carry = split.carry;
      program.levelShareBps.forEach((share, level) => {
        earned[level] += amount * BigInt(share);
        paid[level] += split.levels[level];
        assert.equal(paid[level] * BPS + carry[level], earned[level], `${step}, level ${level}`);
      });
    }
    earned.forEach((value, level) => {
      assert.equal(paid[level], value / BPS, label);
      assert.equal(carry[level], value % BPS, label);
    });
  }
});

test("a one-lamport cap defers the second level until funded", () => {
  const program = { levelShareBps: [4_000, 4_000], maxTotalBps: 8_000 };
  assert.deepEqual(validateReferralProgram(program), []);
  const first = checkSplit(2n, program, "initial");
  const capped = checkSplit(1n, program, "capped", first.carry);
  assert.deepEqual(capped.levels, [1n, 0n]);
  assert.deepEqual(capped.carry, [2_000n, 12_000n]);
  const empty = checkSplit(0n, program, "unfunded", capped.carry);
  assert.deepEqual(empty.carry, [2_000n, 12_000n]);
  const funded = checkSplit(10n, program, "funded", empty.carry);
  assert.deepEqual(funded.levels, [4n, 5n]);
  assert.deepEqual(funded.carry, [2_000n, 2_000n]);
  assert.equal(funded.residue, -1n);
  for (const level of [0, 1]) {
    const paid = first.levels[level] + capped.levels[level] + empty.levels[level] + funded.levels[level];
    assert.equal(paid, 13n * 4_000n / BPS);
  }
});

test("referrals reject malformed carry and negative fees", () => {
  const program = { levelShareBps: [1, 2], maxTotalBps: 3 };
  assert.deepEqual(validateReferralProgram(program), []);
  for (const carry of [[0n], [0n, 0n, 0n], [0n, -1n]]) {
    assert.throws(() => splitReferral(0n, program, carry), /carry/);
  }
  assert.throws(() => splitReferral(-1n, program), /fee cannot be negative/);
});

function* cashbackCases() {
  for (const { i, fee, next, u64, label } of cases()) {
    const threshold = i === 0 ? (1n << 53n) + 1n : 1n + u64() % (LIMIT - 1n);
    const tiers = [0n, threshold, LIMIT].map((minVolumeLamports, j) => ({ name: `tier ${j}`, minVolumeLamports }));
    // Exercise both rate endpoints and the first one-unit payout on each scale.
    const sampleRate = (scale: number) => {
      if (fee === 1n) return scale;
      if (fee === 2n) return 0;
      if (fee === LIMIT - 1n) return scale - 1;
      if (fee >= BigInt(scale) - 1n && fee <= BigInt(scale) + 1n) return 1;
      return next() % (scale + 1);
    };
    const whole = {
      maxCashbackBps: 10_000,
      tiers: tiers.map(t => ({ ...t, cashbackBps: sampleRate(10_000) })),
    };
    const precise = {
      maxCashbackCentiBps: 1_000_000,
      tiers: tiers.map(t => ({ ...t, cashbackCentiBps: sampleRate(1_000_000) })),
    };
    assert.deepEqual(validateCashbackProgram(whole), [], label);
    assert.deepEqual(validatePreciseProgram(precise), [], label);
    yield { fee, label, whole, precise, threshold };
  }
}

function checkFloor(rebate: bigint, fee: bigint, rate: number, scale: bigint, label: string) {
  assert.ok(rebate >= 0n && rebate <= fee, label);
  const remainder = fee * BigInt(rate) - rebate * scale;
  assert.ok(remainder >= 0n && remainder < scale, label);
}

test("whole and centi-bps cashback both floor within the fee", () => {
  for (const { fee, label, whole, precise } of cashbackCases()) {
    const tier = tierForVolume(fee, whole);
    const fine = tierForVolumePrecise(fee, precise);
    checkFloor(cashbackLamports(fee, tier), fee, tier.cashbackBps, BPS, label);
    checkFloor(cashbackLamportsPrecise(fee, fine), fee, fine.cashbackCentiBps, CENTI_BPS, label);
  }
});

test("whole rates pay identically after conversion to centi-bps", () => {
  for (const { fee, label, whole } of cashbackCases()) {
    const tier = tierForVolume(fee, whole);
    const fine = { name: tier.name, minVolumeLamports: tier.minVolumeLamports, cashbackCentiBps: tier.cashbackBps * 100 };
    assert.equal(cashbackLamportsPrecise(fee, fine), cashbackLamports(fee, tier), label);
  }
});

test("cashback rejects negative fees and invalid rates on unchecked tiers", () => {
  const tier = { name: "unchecked", minVolumeLamports: 0n };
  assert.throws(() => cashbackLamports(-1n, { ...tier, cashbackBps: 0 }), /fee cannot be negative/);
  assert.throws(() => cashbackLamportsPrecise(-1n, { ...tier, cashbackCentiBps: 0 }), /fee cannot be negative/);
  for (const fee of [0n, 1n, LIMIT]) {
    for (const bad of [-1, 0.5, NaN, Infinity, -Infinity, 10_001]) {
      assert.throws(() => cashbackLamports(fee, { ...tier, cashbackBps: bad }),
        { name: "RangeError", message: /cashback rate/ }, `bps ${bad}, fee ${fee}`);
    }
    for (const bad of [-1, 0.5, NaN, Infinity, -Infinity, 1_000_001]) {
      assert.throws(() => cashbackLamportsPrecise(fee, { ...tier, cashbackCentiBps: bad }),
        { name: "RangeError", message: /cashback rate/ }, `centi-bps ${bad}, fee ${fee}`);
    }
  }
});

test("both tier selectors advance monotonically at inclusive volume thresholds", () => {
  for (const { fee, label, whole, precise, threshold } of cashbackCases()) {
    // Validators order thresholds only. Rates can fall at a higher tier.
    const volumes = [0n, threshold - 1n, threshold, threshold + 1n, LIMIT - 1n, LIMIT, fee];
    volumes.sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    let previous = 0n;
    let previousFine = 0n;
    for (const volume of volumes) {
      const selected = tierForVolume(volume, whole);
      const fine = tierForVolumePrecise(volume, precise);
      const expected = volume === LIMIT ? 2 : volume >= threshold ? 1 : 0;
      const step = `${label}, threshold ${threshold}, volume ${volume}`;
      assert.deepEqual(selected, whole.tiers[expected], step);
      assert.deepEqual(fine, precise.tiers[expected], step);
      assert.ok(selected.minVolumeLamports >= previous, label);
      assert.ok(fine.minVolumeLamports >= previousFine, label);
      previous = selected.minVolumeLamports;
      previousFine = fine.minVolumeLamports;
    }
  }
});
