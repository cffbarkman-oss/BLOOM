import assert from "node:assert/strict";
import { test } from "node:test";
import { cashbackLamports } from "../src/cashback.js";
import { CENTI_BPS_PER_WHOLE, cashbackLamportsPrecise, validatePreciseProgram, type PreciseCashbackTier } from "../src/cashback-precise.js";

const AXIOM_CENTI_BPS = [
  { name: "Wood", centiBps: 500 },
  { name: "Bronze", centiBps: 1_000 },
  { name: "Silver", centiBps: 1_250 },
  { name: "Gold", centiBps: 1500 },
  { name: "Platinum", centiBps: 1_750 },
  { name: "Diamond", centiBps: 2_000 },
  { name: "Champion", centiBps: 2500 },
];

test("every Axiom tier is an exact integer in centi-bps", () => {
  for (const tier of AXIOM_CENTI_BPS) assert.equal(Number.isInteger(tier.centiBps), true, tier.name);
  assert.equal(AXIOM_CENTI_BPS[6]!.centiBps, 2500);
});

test("the previously inexpressible tiers now compute exactly", () => {
  const fee = 10_000_000n; // 0.01 SOL
  const silver = cashbackLamportsPrecise(fee, { name: "Silver", minVolumeLamports: 0n, cashbackCentiBps: 1_250 });
  const platinum = cashbackLamportsPrecise(fee, { name: "Platinum", minVolumeLamports: 0n, cashbackCentiBps: 1_750 });
  // 12.5 bps of 0.01 SOL is 0.0000125 SOL; 17.5 bps is 0.0000175 SOL
  assert.equal(silver, 12_500n);
  assert.equal(platinum, 17_500n);
});

test("precise and integer models agree wherever the rate is whole", () => {
  const fee = 10_000_000n;
  for (const tier of AXIOM_CENTI_BPS.filter((entry) => entry.centiBps % 100 === 0)) {
    const wholeBps = tier.centiBps / 100;
    const integer = cashbackLamports(fee, { name: tier.name, minVolumeLamports: 0n, cashbackBps: wholeBps });
    const precise = cashbackLamportsPrecise(fee, { name: tier.name, minVolumeLamports: 0n, cashbackCentiBps: tier.centiBps });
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
