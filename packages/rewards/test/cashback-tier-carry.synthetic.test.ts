import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cashbackLamports, cashbackLamportsPrecise, splitReferral, tierForVolume, tierForVolumePrecise,
  validateCashbackProgram, validatePreciseProgram,
} from "../src/index.js";

function programs(volumes: bigint[]) {
  const tiers = volumes.map((minVolumeLamports, i) => ({ name: String(i), minVolumeLamports }));
  return {
    whole: { maxCashbackBps: 2_000, tiers: tiers.map((tier, i) => ({ ...tier, cashbackBps: i * 1_000 })) },
    precise: { maxCashbackCentiBps: 200_000, tiers: tiers.map((tier, i) => ({ ...tier, cashbackCentiBps: i * 100_000 })) },
  };
}

function expectThresholdErrors(volumes: unknown[], ...codes: string[]) {
  // Model JavaScript callers that bypass the bigint annotation.
  const { whole, precise } = programs(volumes as bigint[]);
  assert.deepEqual(validateCashbackProgram(whole).map(error => error.code), codes, "bps");
  assert.deepEqual(validatePreciseProgram(precise).map(error => error.code), codes, "centi-bps");
}

test("both cashback models require bigint thresholds at every later tier", () => {
  for (const value of [5, 1.5, "5", NaN, Infinity, undefined, null, Symbol("volume")]) {
    expectThresholdErrors([0n, value, 10n], "tiers-not-ascending");
    expectThresholdErrors([0n, 1n, value], "tiers-not-ascending");
  }
});

test("cashback preserves the zero origin and strict ordering errors", () => {
  expectThresholdErrors([0, 1n], "first-tier-not-zero");
  expectThresholdErrors([-1n, 1n], "first-tier-not-zero", "tiers-not-ascending");
  expectThresholdErrors([0n, 2n, 2n], "tiers-not-ascending");
  expectThresholdErrors([0n, 2n, 1n], "tiers-not-ascending");
});

test("a negative precise ceiling fails separately from the tier rate", () => {
  const { precise } = programs([0n]);
  const errors = validatePreciseProgram({ ...precise, maxCashbackCentiBps: -1 });
  assert.deepEqual(errors.map(error => error.code), ["max-above-whole", "tier-out-of-range"]);
  assert.deepEqual(validatePreciseProgram({ ...precise, maxCashbackCentiBps: 0 }), []);
});

test("adjacent bigint thresholds select exact rebates above safe integer range", () => {
  const boundary = 1n << 53n;
  const { whole, precise } = programs([0n, boundary, boundary + 1n]);
  assert.deepEqual(validateCashbackProgram(whole), []);
  assert.deepEqual(validatePreciseProgram(precise), []);
  for (const [volume, rebate] of [[boundary - 1n, 0n], [boundary, 10n], [boundary + 1n, 20n]]) {
    assert.equal(cashbackLamports(101n, tierForVolume(volume, whole)), rebate);
    assert.equal(cashbackLamportsPrecise(101n, tierForVolumePrecise(volume, precise)), rebate);
  }
});

const referral = { levelShareBps: [2_000, 0, 1_000], maxTotalBps: 3_000 };
const carryError = { name: "Error", message: "a carry needs one non-negative bigint per level" };

test("referral rejects holes even at zero-share levels and zero fees", () => {
  for (const level of [0, 1, 2]) {
    const carry = [0n, 0n, 0n];
    delete carry[level];
    assert.throws(() => splitReferral(0n, referral, carry), carryError);
    // An inherited balance cannot supply a missing level.
    Object.setPrototypeOf(carry, [1n, 2n, 3n]);
    assert.throws(() => splitReferral(10n, referral, carry), carryError);
  }
});

test("referral rejects explicit invalid balances and mismatched lengths", () => {
  const malformed: unknown[] = [
    null, { 0: 0n, 1: 0n, 2: 0n, length: 3 }, [0n, 0n], [0n, 0n, 0n, 0n],
    [0n, -1n, 0n], [0n, 0, 0n], [0n, 0n, undefined],
  ];
  for (const carry of malformed) {
    assert.throws(() => splitReferral(1n, referral, carry as bigint[]), carryError);
  }
});

test("referral pays only the balance it validated", () => {
  const carry = [0n, 0n, 0n];
  let reads = 0;
  Object.defineProperty(carry, 0, { get: () => ++reads === 1 ? 0n : 10_000n });
  const split = splitReferral(1n, referral, carry);
  assert.deepEqual(split.levels, [0n, 0n, 0n]);
  assert.deepEqual(split.carry, [2_000n, 0n, 1_000n]);
});

test("dense carries preserve deferred lamports in level order", () => {
  assert.deepEqual(splitReferral(1n, referral), splitReferral(1n, referral, [0n, 0n, 0n]));
  const split = splitReferral(1n, referral, [8_000n, 0n, 9_000n]);
  assert.deepEqual(split, {
    levels: [1n, 0n, 0n], total: 1n, platformShare: 0n, residue: 0n, dust: 0n, carry: [0n, 0n, 10_000n],
  });
  const next = splitReferral(1n, referral, split.carry);
  assert.deepEqual(next.levels, [0n, 0n, 1n]);
  assert.deepEqual(next.carry, [2_000n, 0n, 1_000n]);
});
