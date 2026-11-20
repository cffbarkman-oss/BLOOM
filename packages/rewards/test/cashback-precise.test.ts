import assert from "node:assert/strict";
import { test } from "node:test";
import { cashbackLamports } from "../src/cashback.js";
import { MBPS_PER_WHOLE, cashbackLamportsPrecise, validatePreciseProgram, type PreciseCashbackTier } from "../src/cashback-precise.js";

const AXIOM_MBPS = [
  { name: "Wood", mbps: 500 },
  { name: "Bronze", mbps: 1_000 },
  { name: "Silver", mbps: 1_250 },
  { name: "Gold", mbps: 1500 },
  { name: "Platinum", mbps: 1_750 },
  { name: "Diamond", mbps: 2_000 },
  { name: "Champion", mbps: 2500 },
];

test("every Axiom tier is an exact integer in milli-bps", () => {
  for (const tier of AXIOM_MBPS) assert.equal(Number.isInteger(tier.mbps), true, tier.name);
  assert.equal(AXIOM_MBPS[6]!.mbps, 2500);
});

test("the previously inexpressible tiers now compute exactly", () => {
  const fee = 10_000_000n; // 0.01 SOL
  const silver = cashbackLamportsPrecise(fee, { name: "Silver", minVolumeLamports: 0n, cashbackMbps: 1_250 });
  const platinum = cashbackLamportsPrecise(fee, { name: "Platinum", minVolumeLamports: 0n, cashbackMbps: 1_750 });
  // 12.5 bps of 0.01 SOL is 0.0000125 SOL; 17.5 bps is 0.0000175 SOL
  assert.equal(silver, 12_500n);
  assert.equal(platinum, 17_500n);
});

test("precise and integer models agree wherever the rate is whole", () => {
  const fee = 10_000_000n;
  for (const tier of AXIOM_MBPS.filter((entry) => entry.mbps % 100 === 0)) {
    const wholeBps = tier.mbps / 100;
    const integer = cashbackLamports(fee, { name: tier.name, minVolumeLamports: 0n, cashbackBps: wholeBps });
    const precise = cashbackLamportsPrecise(fee, { name: tier.name, minVolumeLamports: 0n, cashbackMbps: tier.mbps });
    assert.equal(precise, integer, tier.name);
  }
});

test("a precise program needs integer mbps and ascending thresholds", () => {
  const invalid: PreciseCashbackTier[] = [
    { name: "a", minVolumeLamports: 0n, cashbackMbps: 1_250 },
    { name: "b", minVolumeLamports: 0n, cashbackMbps: 1.5 as unknown as number },
  ];
  const errors = validatePreciseProgram({ tiers: invalid, maxCashbackMbps: 2500 });
  assert.equal(errors.some((error) => error.code === "tiers-not-ascending"), true);
  assert.equal(errors.some((error) => error.code === "tier-out-of-range"), true);
});

test("the ceiling is the whole fee, not above it", () => {
  assert.equal(validatePreciseProgram({ tiers: [{ name: "x", minVolumeLamports: 0n, cashbackMbps: 10 }], maxCashbackMbps: MBPS_PER_WHOLE + 1 }).some((e) => e.code === "max-above-whole"), true);
});
