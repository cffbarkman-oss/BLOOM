import assert from "node:assert/strict";
import { test } from "node:test";
import { cashbackLamports, validateCashbackProgram, type CashbackTier } from "../src/cashback.js";
import { splitReferral, validateReferralProgram } from "../src/referral.js";

/**
 * Axiom's published numbers, run through Bark's own validators.
 *
 * Referral: 30% / 3% / 2% of the net fee (docs.axiom.trade/getting-started/referral-program).
 * Basis: a share of the fee, which is what `levelShareBps` takes, so the rates go in unconverted.
 *
 * Cashback: seven multiplier tiers from Wood (0.05%) to Champion (0.25%) of the trade, under a gross
 * fee of 1.00% of the trade (docs.axiom.trade/getting-started/fees/axiom-fees, as recorded in
 * docs/recon/axiom-cashback-referral.md). Basis: a share of the trade. Bark's cashback APIs take a
 * share of the fee (`cashbackBps` is bps of the fee paid), so every tier is converted first:
 * fee-basis bps = trade-basis bps * 10,000 / gross fee in bps of the trade. Wood's 5 bps of the
 * trade is 500 bps (5%) of the fee.
 */

const AXIOM_REFERRAL = { levelShareBps: [3_000, 300, 200], maxTotalBps: 4_000 };

test("Axiom's three-level revenue share fits Bark's referral model", () => {
  assert.deepEqual(validateReferralProgram(AXIOM_REFERRAL), []);
  const split = splitReferral(1_000_000_000n, AXIOM_REFERRAL);
  assert.deepEqual(split.levels, [300_000_000n, 30_000_000n, 20_000_000n]);
  assert.equal(split.total, 350_000_000n);
  assert.equal(split.dust, 650_000_000n);
  // the 0.65 SOL is Axiom's own 65% share, not rounding: an exact split leaves no residue
  assert.equal(split.platformShare, 650_000_000n);
  assert.equal(split.residue, 0n);
});

/** Gross fee, in bps of the trade. */
const AXIOM_GROSS_TRADE_BPS = 100;

/** Rates as published: bps of the trade, not of the fee. */
const AXIOM_RATES = [
  { name: "Wood", multiplier: 1, cashbackTradeBps: 5, netFeeTradeBps: 95 },
  { name: "Bronze", multiplier: 2, cashbackTradeBps: 10, netFeeTradeBps: 90 },
  { name: "Silver", multiplier: 2.5, cashbackTradeBps: 12.5, netFeeTradeBps: 87.5 },
  { name: "Gold", multiplier: 3, cashbackTradeBps: 15, netFeeTradeBps: 85 },
  { name: "Platinum", multiplier: 3.5, cashbackTradeBps: 17.5, netFeeTradeBps: 82.5 },
  { name: "Diamond", multiplier: 4, cashbackTradeBps: 20, netFeeTradeBps: 80 },
  { name: "Champion", multiplier: 5, cashbackTradeBps: 25, netFeeTradeBps: 75 },
];

/** Trade-basis bps to the fee basis that cashbackLamports takes. */
function feeBasisBps(tradeBps: number): number {
  return (tradeBps * 10_000) / AXIOM_GROSS_TRADE_BPS;
}

test("every published tier satisfies gross minus cashback equals net", () => {
  for (const tier of AXIOM_RATES) {
    assert.equal(tier.cashbackTradeBps + tier.netFeeTradeBps, AXIOM_GROSS_TRADE_BPS, tier.name);
  }
});

test("converted to the fee basis, all seven tiers are whole bps and pay the published share of the trade", () => {
  const trade = 1_000_000_000n; // 1 SOL traded
  const fee = (trade * BigInt(AXIOM_GROSS_TRADE_BPS)) / 10_000n; // 0.01 SOL gross fee
  assert.deepEqual(AXIOM_RATES.map((tier) => feeBasisBps(tier.cashbackTradeBps)), [500, 1_000, 1_250, 1_500, 1_750, 2_000, 2_500]);
  for (const tier of AXIOM_RATES) {
    const rebate = cashbackLamports(fee, { name: tier.name, minVolumeLamports: 0n, cashbackBps: feeBasisBps(tier.cashbackTradeBps) });
    // the published share of the trade, worked in hundredths of a trade bp so 12.5 and 17.5 stay exact
    assert.equal(rebate, (trade * BigInt(tier.cashbackTradeBps * 100)) / 1_000_000n, tier.name);
    assert.equal(fee - rebate, (trade * BigInt(tier.netFeeTradeBps * 100)) / 1_000_000n, tier.name);
    assert.ok(rebate <= fee, tier.name);
  }
  // Wood returns 0.0005 SOL on a 0.01 SOL fee: 5% of the fee, which is 0.05% of the 1 SOL trade
  assert.equal(cashbackLamports(fee, { name: "Wood", minVolumeLamports: 0n, cashbackBps: 500 }), 500_000n);
});

test("a trade-basis rate passed to the fee-basis API unconverted is refused or understated", () => {
  const fee = 10_000_000n; // 0.01 SOL, the gross fee on a 1 SOL trade
  for (const tier of AXIOM_RATES) {
    const unconverted = { name: tier.name, minVolumeLamports: 0n, cashbackBps: tier.cashbackTradeBps };
    if (Number.isInteger(tier.cashbackTradeBps)) {
      // a whole trade-basis number is accepted as bps of the fee and pays 1/100 of the right rebate
      const converted = { ...unconverted, cashbackBps: feeBasisBps(tier.cashbackTradeBps) };
      assert.equal(cashbackLamports(fee, unconverted) * 100n, cashbackLamports(fee, converted), tier.name);
    } else {
      // Silver's 12.5 and Platinum's 17.5 are not whole bps, so the integer API refuses them
      assert.throws(() => cashbackLamports(fee, unconverted), RangeError, tier.name);
    }
  }
});

test("a cashback program needs ascending thresholds, which Axiom does not publish", () => {
  // Wood and Champion converted to the fee basis; the thresholds are invented
  const invented: CashbackTier[] = [
    { name: "Wood", minVolumeLamports: 0n, cashbackBps: feeBasisBps(5) },
    { name: "Champion", minVolumeLamports: 0n, cashbackBps: feeBasisBps(25) },
  ];
  const errors = validateCashbackProgram({ tiers: invented, maxCashbackBps: 2_500 });
  assert.equal(errors.some((error) => error.code === "tiers-not-ascending"), true);
});

test("the cashback ceiling above the whole fee is refused", () => {
  const errors = validateCashbackProgram({ tiers: [{ name: "x", minVolumeLamports: 0n, cashbackBps: 10 }], maxCashbackBps: 10_001 });
  assert.equal(errors.some((error) => error.code === "max-above-whole"), true);
});
