# F1 reserve policies for Configuration A

All amounts below are synthetic base units in the test profile with zero trade fees. Both policies use the fixed supply of 1,000,000,000,000,000, a sale allocation of 800,000,000,000,000 and a successor allocation of 200,000,000,000,000. The target principal is 25,000,000,000. Charlie selected R for Config A on 6 December 2026. Both assets use six decimals in this cohort. G2 is pending external reviewer.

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

## Atomic-unit disclosure

The Config A test engine selects exact rational opening reserves. The integer engine remains a comparison strategy. For either adapter path, `venueConfigurations[path](params, disclosed?)` evaluates its opening configuration. The first call returns the computed disclosure with `admitted: false`. Resubmission admits the synthetic initialization only when every field matches a freshly computed record. Invalid field widths throw before admission.

The record includes the path, test profile, synthetic label, configuration (including decimal scales and quote identity), encoded fields, ideal and decoded effective reserves, and three signed differences. Token and quote differences are effective minus ideal in atomic units. For reduced ideal opening price n/d, the price cross-product is d × effective quote − n × effective tokens. Each difference is a reduced bigint numerator over a positive bigint denominator. Actual opening quote backing is zero.

| Synthetic adapter | Integer initialization | Effective reserve reconstruction |
| --- | --- | --- |
| LaunchLab virtual constant product | Positive u64 base = floor(x), quote = ceil(y) | The two integer fields are the reserves. At the cohort opening the differences are −2/3 token atom, +2/3 quote atom and +85334 cross-product units. |
| DBC single interval | For scale H = 2⁶⁴, positive u128 P = floor(H √(y/x)), L = floor(xP) | Effective tokens = L/P and quote = LP/H². The disclosure measures both quantization steps. |

A zero-fee one-shot model graduation has 200 million pool tokens and 25 thousand quote. For each initial debit from 1 to 64 quote atoms, buying and immediately selling the full receipt leaves one quote atom of actual backing. Finishing that history yields four quote atoms above target. Disclosing the opening conversion grants no authority to allocate a surplus or migrate balances. Native venue evidence and independent sign-off are tracked in the [qualification manifest](F1-QUALIFICATION.json).

## Per-trade differences

These are consecutive requests against each policy's own preceding state. Differences are integer policy minus rational policy. Debit is quote on buys and tokens on sells. Receipt uses the opposite asset. The final partial fill leaves unused quote with the hypothetical buyer.

| Request | Amount | Debit difference | Receipt difference | Cumulative backing difference |
| --- | ---: | ---: | ---: | ---: |
| Buy exact-in | 1234567 | 0 | −13 | 0 |
| Buy exact-out | 1234567 | 0 | 0 | 0 |
| Sell exact-in | 1234567 | 0 | 0 | 0 |
| Sell exact-out | 1 | 0 | 0 | 0 |
| Buy exact-in, partial fill | 30000000000 | 2 | 13 | 2 |

The synthetic suite pins all five signed rows and prints them from the engine. A capped preview exposes the exact reserve stage, its floor and incremental buy principal excess alongside the capped entitlement. The public EngineAdapter type describes the F1 interface for test composition. It exposes the opening state, quote, spot price, remaining gross budget and sale progress. Exact-out returns the required debit. Each crossing strategy is explicit. Bounded exact-in refuses excess, partial fill consumes the finishing budget, and exact-out requires an explicit finishing request when the budget would be exceeded. A quote is provisional and synthetic. No provider, production representation, fee policy or crossing strategy has been selected.

## F2 per-trade parity

The offline F2 report runs each fixture instruction separately from its supplied pre-state. Both F1 engines receive the fixture's sold inventory and actual quote backing. The path adapter receives the venue reserves and instruction. The continuous §4 calculation remains a separate reference at the consumed venue debit. All figures below are synthetic, in the test profile.

| Synthetic buy at DBC SDK scale 42 | Quote debit | Base receipt | Receipt rounding residual |
| --- | ---: | ---: | ---: |
| DBC single-interval adapter | 45 | 38 | SDK receipt matches exactly |
| Engine-R, exact rational reserves | 45 | 109 | −3/8 base |
| Engine-I, conservative integer reserves | 45 | 109 | −1/6 base |

At this scale the adapter delivers 71 fewer base units than either engine. The different opening reserves explain the price difference. The integer engine projects a three-quote-unit finishing overshoot at its opening. That endpoint projection provides no per-trade rounding allowance.

Run `node scripts/frontier/f2-parity.synthetic.mjs` after building. Each synthetic comparison identifies the instruction, adapter and both policies. Positive debit deltas cost the user more input. Negative receipt deltas give the user less output. The engine check requires the ceiling debit for exact-out and the floor receipt for exact-in after any inventory cap. Engine quotes outside the instruction's cap or minimum carry the raw amounts and an outside-intent status. Refusals carry a reason or domain status and yield a null comparison where amounts are unavailable. The recorded report measures discovery only for manifest-checked directories. Missing directories leave the total unknown. The admitted cohort remains empty with separate deficits. G7 qualification stays open.
