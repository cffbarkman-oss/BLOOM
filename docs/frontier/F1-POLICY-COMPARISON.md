# F1 reserve policies for Configuration A

All amounts below are synthetic base units in the test profile with zero trade fees. Both policies use the fixed supply of 1,000,000,000,000,000, a sale allocation of 800,000,000,000,000 and a successor allocation of 200,000,000,000,000. The target principal is 25,000,000,000. G2 and Q01/O3 remain open.

| Preferred one-shot buy | ExactRationalPolicy | ConservativeIntegerPolicy |
| --- | ---: | ---: |
| Opening effective token reserve | 3200000000000000/3 | 1066666666666666 |
| Opening effective quote reserve | 25000000000/3 | 8333333334 |
| Actual opening backing | 0 | 0 |
| Final buyer principal | 25000000000 | 25000000003 |
| Terminal marginal quote/token | 1/8000 | 33333333337/266666666666666 |
| Principal above target | 0 | 3 |
| Terminal parity residual, 8000y − x | 0 | 29334 |
| Opening token shortfall at fixed target principal (signed) | 0 | −16001 |
| Change in sale allocation | 0 | 0 |

For sale S, successor tokens B and quote target R, the exact policy solves x = S²/(S−B) and y = RB/(S−B). The integer policy floors x and ceils y. The former needs a rational state contract for fractional seeds. The latter fits integer reserves and requires disclosure of the endpoint discrepancy. At the unchanged principal target the integer curve leaves 16,001 sale units unsold. Completing the sale consumes three additional buyer quote units. Their ownership remains open.

Both policies settle hypothetical trades in integer units. Each state projects its deviation vector by finishing the remaining sale in one exact-output buy. The cross-product uses the reduced target price denominator and numerator. It measures price parity. The pricing invariant uses the separate reserve product xy. Earlier rounded trades can increase xy and terminal backing under either policy. Neither the one-shot residual nor the spot price bounds cumulative drift. Progress measures the fraction of sale inventory sold. It confers no migration authority.

## Per-trade differences

These are consecutive requests against each policy's own preceding state. Differences are integer policy minus rational policy. Debit is quote on buys and tokens on sells. Receipt uses the opposite asset. The final partial fill leaves unused quote with the hypothetical buyer.

| Request | Amount | Debit difference | Receipt difference | Cumulative backing difference |
| --- | ---: | ---: | ---: | ---: |
| Buy exact-in | 1234567 | 0 | −13 | 0 |
| Buy exact-out | 1234567 | 0 | 0 | 0 |
| Sell exact-in | 1234567 | 0 | 0 | 0 |
| Sell exact-out | 1 | 0 | 0 | 0 |
| Buy exact-in, partial fill | 30000000000 | 2 | 13 | 2 |

The package test prints these rows from the engine. A10c and A22c can use the type-only EngineAdapter for test composition. It exposes the opening state, quote, spot price, remaining gross budget and sale progress. Exact-out returns the required debit. Each crossing strategy is explicit. Bounded exact-in refuses excess, partial fill consumes the finishing budget, and exact-out requires an explicit finishing request when the budget would be exceeded. A quote is provisional and synthetic. No provider, production representation, fee policy or crossing strategy has been selected.
