# A02 · Configuration A curve engine

Date: 2026-12-04

**Disposition: STOP Q01/O3. The preferred exact reserves cannot be represented in CurveState.**

## Reproduction

The preferred synthetic 6×6 case has sale inventory S = 800000000000000 token base units, net pool B = 200000000000000 token base units and target R = 25000000000 quote base units. Let x and y be the opening effective reserves. Constant product requires xy = (x−S)(y+R), hence Sy = R(x−S). The successor price requires B(y+R) = R(x−S). Together these imply (S−B)y = BR and x = S + Sy/R. Both reserves are uniquely determined.

| Reserve | Exact opening value in base units | §4 proposed synthetic integer seed |
| --- | ---: | ---: |
| Token | 3200000000000000/3 | 1066666666666666 |
| Quote | 25000000000/3 | 8333333334 |

Both exact fractions are reduced. No decimal token scaling removes the token denominator because no power of ten contains a factor of three. Both effective reserve fields in [CurveState](../../packages/curve/src/types.ts) are bigint base units.

Using the integer seeds, the least fee-free one-shot principal is ceil(yS/(x−S)) = 25000000003. The final effective reserves give price 33333333337/266666666666666. The exact target is 1/8000. Cross-multiplication gives 8000 × 33333333337 − 266666666666666 = 29334. The three extra quote units are buyer principal. The discrepancy exists even with zero fees. These results agree with the principal and terminal state in the design's preferred integer vector. [Design §4](../frontier/curve-engine-and-final-fill.md#reference-vectors-hand-derived-synthetic-only)

## Decision and review

A02 requires rejection of inexact configurations and acceptance of the preferred integer vector. Rejecting that input precludes its finishing quote. Accepting it selects the rounded calibration. Q01/O3 must resolve whether the engine can use conservative integer seeds with explicit endpoint deviations, needs a reviewed rational-state contract, or needs a different representable allocation. G2 remains open for an independent second author to re-derive the vectors and review the chosen integer policy.

The threat is quoting a different curve while promising exact backing and price parity. Split fills can accumulate additional rounding surplus. Counting virtual quote as buyer principal, resetting terminal reserves or silently changing supply would obscure the discrepancy. Open production decisions include asset conversion, final-fill limits, deduction funding, fee policy, drift and surplus ownership, and successor price parity (O2–O6, O16 and O23). Provider qualification and the remaining [§8 register](../frontier/curve-engine-and-final-fill.md#decision-and-verification-register) remain open.

ASSUME-Q01-CONFIG-A supplies the preferred inventory and target. ASSUME-Q01-QUOTE-ASSET and ASSUME-Q03-ZERO-FEE-PLANNING scope the unit and fee examples. ASSUME-Q01-GRAD-CROSSING governs crossing requests after calibration. No runtime assumption was invoked. The existing recon stub remains the entry point.

## Verification

An offline Python Fraction calculation checked both exact denominators, exact terminal price, rounded one-shot principal and terminal cross-product difference. Changes consist of this handoff, the generated handoff index, and the Configuration A source reference in the assumption register and its generated table.

The A01 baseline recorded 2,625 registered, 2,539 passed, 86 TODO and zero failed. A02 added zero tests. The STOP occurred before implementation and workspace verification, so after-run counts are unavailable.

The seven harness checks remain pending for F1: floor output, round-trip non-profit, monotone price, conservative reserve product, sale inventory, fee conservation and fixed-supply recalibration. The contract kit and independent 100,000-case oracle comparison also remain pending. Planned seeds are 20261203, 1, 42, 314159 and 2147483647. None ran. Devnet transaction evidence is unavailable. The runner reported zero faucet SOL and this derivation required no transaction.
