# Axiom: cashback tiers and revenue share, and two gaps they exposed

**Confidence:** VERIFIED (published numbers) / INFERRED (tier-selection mechanics).

## What it does

Axiom pays cashback on fees by a volume multiplier and pays referrers a three-level share of its net
fee. Both numbers are published, which makes this the first competitor monetisation the repo can
model exactly.

## Cashback (docs.axiom.trade/getting-started/fees/axiom-fees)

| Tier | Multiplier | Net fee | Cashback |
| --- | --- | --- | --- |
| Wood | 1x | 0.95% | 0.05% |
| Bronze | 2x | 0.90% | 0.10% |
| Silver | 2.5x | 0.875% | 0.125% |
| Gold | 3x | 0.85% | 0.15% |
| Platinum | 3.5x | 0.825% | 0.175% |
| Diamond | 4x | 0.80% | 0.20% |
| Champion | 5x | 0.75% | 0.25% |

Gross fee is 1.00% throughout: net plus cashback equals 100 bps at every tier, which is the invariant
that keeps a rebate from exceeding the fee that funded it.

## Referral revenue share (docs.axiom.trade/getting-started/referral-program)

Level 1: **30%**, level 2: **3%**, level 3: **2%** of Axiom's net fee. On a 1 SOL fee the split is
0.30 / 0.03 / 0.02 SOL to referrers and 0.65 SOL retained - the test asserts exactly that.

## What running their numbers through Bark showed

Bark already had a validated cashback program and a three-level referral splitter from earlier work.
Feeding Axiom's data into them surfaced two things:

1. **Their referral program fits Bark's model with no changes.** 30/3/2 sums to 350 bps, under the
   400 bps ceiling, and the splitter floors correctly with dust retained.
2. **Their cashback table did not fit Bark's integer basis points.** Silver is 0.125% (12.5 bps) and
   Platinum 0.175% (17.5 bps). BigInt(12.5) throws, so five of seven tiers were exact and two were
   inexpressible. Closed in round 9: packages/rewards/src/cashback-precise.ts works in centi-basis
   points (1 bp = 100 centiBps, a whole fee = 1,000,000 centiBps), where every Axiom rate is an integer
   and the exact rebate is computable. The integer API stays for callers with whole bps.

## What is still unknown

- **The volume thresholds for each multiplier.** The docs say volume raises the multiplier but publish
  no boundaries, so a cashback program cannot be constructed without inventing them - and a test now
  pins that an invented non-ascending program is rejected rather than silently used.
- Whether the cashback is paid in SOL from fees or from a treasury (the docs say "in Solana").

## Bark's implementation and tests

The referral half needed no new API: packages/rewards already models it. The cashback half now has
a precise model, cashback-precise.ts (centi-bps), plus two test files: axiom-programs.test.ts
(6 tests: referral validation, the 1 SOL split, the 100-bps invariant, integer rebates, fractional
bps refused by the old API, invented thresholds rejected) and cashback-precise.test.ts (5 tests:
every Axiom tier an exact integer in centiBps, Silver and Platinum exact at 1,250 and 1,750 centiBps,
agreement with the integer API where rates are whole, ascending-threshold validation, ceiling).

## Next steps

1. Move cashback rates to centi-bps and re-run these tests at 1,250 and 1,750 centi-bps.
2. Recover volume thresholds from the reward/point pages or the app, then encode a full program.
3. Compare the effective fee against Bark's own launchpad schedule in docs/claims.json item 9.
