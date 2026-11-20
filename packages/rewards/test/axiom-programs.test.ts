import assert from "node:assert/strict";
import { test } from "node:test";
import { cashbackLamports, validateCashbackProgram, type CashbackTier } from "../src/cashback.js";
import { splitReferral, validateReferralProgram } from "../src/referral.js";

/**
 * Axiom's published numbers, run through Bark's own validators.
 *
 * Referral: 30% / 3% / 2% of the net fee (docs.axiom.trade/getting-started/referral-program).
 * Cashback: seven multiplier tiers from Wood (0.05%) to Champion (0.25%) of the fee
 * (docs.axiom.trade/getting-started/fees/axiom-fees).
 */

const AXIOM_REFERRAL = { levelShareBps: [3_000, 300, 200], maxTotalBps: 4_000 };

test("Axiom's three-level revenue share fits Bark's referral model", () => {
  assert.deepEqual(validateReferralProgram(AXIOM_REFERRAL), []);
  const split = splitReferral(1_000_000_000n, AXIOM_REFERRAL);
  assert.deepEqual(split.levels, [300_000_000n, 30_000_000n, 20_000_000n]);
  assert.equal(split.total, 350_000_000n);
  assert.equal(split.dust, 650_000_000n);
});

const AXIOM_RATES = [
  { name: "Wood", multiplier: 1, cashbackBps: 5, netFeeBps: 95 },
  { name: "Bronze", multiplier: 2, cashbackBps: 10, netFeeBps: 90 },
  { name: "Silver", multiplier: 2.5, cashbackBps: 12.5, netFeeBps: 87.5 },
  { name: "Gold", multiplier: 3, cashbackBps: 15, netFeeBps: 85 },
  { name: "Platinum", multiplier: 3.5, cashbackBps: 17.5, netFeeBps: 82.5 },
  { name: "Diamond", multiplier: 4, cashbackBps: 20, netFeeBps: 80 },
  { name: "Champion", multiplier: 5, cashbackBps: 25, netFeeBps: 75 },
];

test("every published tier satisfies gross minus cashback equals net", () => {
  for (const tier of AXIOM_RATES) {
    assert.equal(tier.cashbackBps + tier.netFeeBps, 100, tier.name);
  }
});

test("integer basis points represent five of the seven tiers exactly", () => {
  const fee = 10_000_000n; // 0.01 SOL
  for (const tier of AXIOM_RATES.filter((entry) => Number.isInteger(entry.cashbackBps))) {
    const rebate = cashbackLamports(fee, { name: tier.name, minVolumeLamports: 0n, cashbackBps: tier.cashbackBps });
    assert.equal(rebate, BigInt(tier.cashbackBps) * fee / 10_000n, tier.name);
    assert.ok(rebate <= fee, tier.name);
  }
});

test("fractional basis points are refused by Bark's integer model, which is a precision gap", () => {
  // Axiom publishes Silver at 0.125% and Platinum at 0.175%, i.e. 12.5 and 17.5 bps. BigInt(12.5)
  // throws, so Bark cannot express those tiers without moving to milli-bps.
  for (const tier of AXIOM_RATES.filter((entry) => !Number.isInteger(entry.cashbackBps))) {
    assert.throws(() => cashbackLamports(10_000_000n, { name: tier.name, minVolumeLamports: 0n, cashbackBps: tier.cashbackBps }), RangeError);
  }
});

test("a cashback program needs ascending thresholds, which Axiom does not publish", () => {
  const invented: CashbackTier[] = [
    { name: "Wood", minVolumeLamports: 0n, cashbackBps: 5 },
    { name: "Champion", minVolumeLamports: 0n, cashbackBps: 25 },
  ];
  const errors = validateCashbackProgram({ tiers: invented, maxCashbackBps: 25 });
  assert.equal(errors.some((error) => error.code === "tiers-not-ascending"), true);
});

test("the cashback ceiling above the whole fee is refused", () => {
  const errors = validateCashbackProgram({ tiers: [{ name: "x", minVolumeLamports: 0n, cashbackBps: 10 }], maxCashbackBps: 10_001 });
  assert.equal(errors.some((error) => error.code === "max-above-whole"), true);
});
