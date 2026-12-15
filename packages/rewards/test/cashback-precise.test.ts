import assert from "node:assert/strict";
import { test } from "node:test";
import { cashbackLamports } from "../src/cashback.js";
import { CENTI_BPS_PER_WHOLE, cashbackLamportsPrecise, validatePreciseProgram, type PreciseCashbackTier } from "../src/cashback-precise.js";

/** Gross fee, in bps of the trade (axiom-programs.test.ts). */
const AXIOM_GROSS_TRADE_BPS = 100;

/**
 * Axiom's cashback tiers in centi-bps. Basis as published: a share of the trade (Wood 0.05% of the
 * trade is 500 centiBps of it). cashbackLamportsPrecise takes a share of the fee, so each tier is
 * converted first: fee-basis centiBps = trade-basis centiBps * 10,000 / gross fee in bps of the trade.
 * Wood becomes 50,000 centiBps, 5% of the fee.
 */
const AXIOM_CENTI_BPS = [
  { name: "Wood", tradeCentiBps: 500 },
  { name: "Bronze", tradeCentiBps: 1_000 },
  { name: "Silver", tradeCentiBps: 1_250 },
  { name: "Gold", tradeCentiBps: 1500 },
  { name: "Platinum", tradeCentiBps: 1_750 },
  { name: "Diamond", tradeCentiBps: 2_000 },
  { name: "Champion", tradeCentiBps: 2500 },
].map((tier) => ({ ...tier, feeCentiBps: (tier.tradeCentiBps * 10_000) / AXIOM_GROSS_TRADE_BPS }));

test("every Axiom tier is an exact integer in centi-bps", () => {
  for (const tier of AXIOM_CENTI_BPS) {
    assert.equal(Number.isInteger(tier.tradeCentiBps), true, tier.name);
    assert.equal(Number.isInteger(tier.feeCentiBps), true, tier.name);
  }
  assert.deepEqual(AXIOM_CENTI_BPS.map((tier) => tier.feeCentiBps), [50_000, 100_000, 125_000, 150_000, 175_000, 200_000, 250_000]);
});

test("Silver and Platinum compute exactly on the fee basis", () => {
  const fee = 10_000_000n; // 0.01 SOL, the gross fee on a 1 SOL trade
  const silver = cashbackLamportsPrecise(fee, { name: "Silver", minVolumeLamports: 0n, cashbackCentiBps: AXIOM_CENTI_BPS[2]!.feeCentiBps });
  const platinum = cashbackLamportsPrecise(fee, { name: "Platinum", minVolumeLamports: 0n, cashbackCentiBps: AXIOM_CENTI_BPS[4]!.feeCentiBps });
  // 12.5% of the 0.01 SOL fee is 0.00125 SOL, the published 0.125% of the 1 SOL trade; 17.5% is 0.00175 SOL
  assert.equal(silver, 1_250_000n);
  assert.equal(platinum, 1_750_000n);
});

test("precise and integer models agree wherever the rate is whole", () => {
  const fee = 10_000_000n;
  const whole = AXIOM_CENTI_BPS.filter((entry) => entry.feeCentiBps % 100 === 0);
  // on the fee basis every Axiom tier is whole bps, so all seven are compared
  assert.equal(whole.length, AXIOM_CENTI_BPS.length);
  for (const tier of whole) {
    const wholeBps = tier.feeCentiBps / 100;
    const integer = cashbackLamports(fee, { name: tier.name, minVolumeLamports: 0n, cashbackBps: wholeBps });
    const precise = cashbackLamportsPrecise(fee, { name: tier.name, minVolumeLamports: 0n, cashbackCentiBps: tier.feeCentiBps });
    assert.equal(precise, integer, tier.name);
  }
});

test("a precise program needs integer centiBps and ascending thresholds", () => {
  const invalid: PreciseCashbackTier[] = [
    { name: "a", minVolumeLamports: 0n, cashbackCentiBps: 1_250 },
    { name: "b", minVolumeLamports: 0n, cashbackCentiBps: 1.5 as unknown as number },
  ];
  const errors = validatePreciseProgram({ tiers: invalid, maxCashbackCentiBps: 2500 });
  assert.equal(errors.some((error) => error.code === "tiers-not-ascending"), true);
  assert.equal(errors.some((error) => error.code === "tier-out-of-range"), true);
});

test("the ceiling is the whole fee, not above it", () => {
  assert.equal(validatePreciseProgram({ tiers: [{ name: "x", minVolumeLamports: 0n, cashbackCentiBps: 10 }], maxCashbackCentiBps: CENTI_BPS_PER_WHOLE + 1 }).some((e) => e.code === "max-above-whole"), true);
});

test("AUD-112 a whole fee comprises one million centi-basis points", () => {
  assert.equal(CENTI_BPS_PER_WHOLE, 10_000 * 100);
});
