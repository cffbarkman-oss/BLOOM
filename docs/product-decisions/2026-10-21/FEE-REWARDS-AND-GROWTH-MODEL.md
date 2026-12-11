# Bloom fees cashback referrals and growth model

22 October 2026. The owner approves the fee structure for further modeling. Numerical examples remain modeling candidates, not approved live prices. The owner requires rank cashback, referrals, mobile/web treatment, low user costs and sufficient retained revenue for expansion, and rejects the earlier 0.10% Bloom allocation as too low. Balanced launchpad economics remains approved structurally. No implementation, spending or fee collection.

## Current status reconciliation — 23 October 2026

See the [consolidated launchpad readiness review](LAUNCHPAD-READINESS-REVIEW-2026-10-23.md) for current approval, provisional-setting and dependency status. Earlier alternatives, recommendations and dated pending references below are retained as history; they do not reopen a subsequently approved choice. This pointer does not finalize provisional numbers or authorize implementation.

## Structure approved for further modeling

Model a 0.60% gross service fee per executed spot side, with 0.40% and 0.80% sensitivity cases. This is a candidate for Bloom's differentiated memecoin trading experience, not a proven optimum or a universal price for stablecoin conversion, major assets, derivatives, lending, bridges or withdrawals. Test those use cases separately against total execution cost and willingness to pay. Do not silently apply a new lower or higher schedule to them.

Separate the Bloom service budget from underlying market fees, creator/LP allocations, gas, tips, bridge charges, spread and price impact. Mandatory execution-provider deductions must be funded explicitly. Quote the actual total and expected proceeds before a trade. Compare routes by expected user outcome after all costs and execution reliability, rather than by Bloom's retained fee.

### Rank cashback and referral calculation

Proposed cashback bands: 5%, 10%, 15%, 20% and 25% of the gross service fee. These are benefit bands, not a replacement rank ladder; mapping to existing ranks remains open. Preserve qualification through any one of community, live-trading or paper-trading achievement, with subscription separate. Paper trading can earn progression under the approved model but cannot generate cash trading-fee refunds.

Recommend one direct referral level at 15% of the service revenue remaining after cashback and mandatory provider deductions. Separately reviewed partner agreements could reach 20%, subject to profitability and eligibility. Avoid three-level commissions initially. An optional referred-user benefit can be a minimum 10% cashback entitlement: use the better of this and the rank entitlement, without stacking. This starter benefit is proposed, not approved. A referred beginner thus has a reason to use the code without penalizing unreferred users through a higher base fee.

For a fill with gross service fee F, cashback fraction c, provider deduction P and referral fraction r:

- Trader cashback = F × c.
- Distributable service revenue = F − cashback − P.
- Referrer reward = distributable service revenue × r.
- Bloom retained revenue = distributable service revenue × (1 − r).

The provider's actual commercial basis must be used. If P is 20% of F, retention is F × (1 − c − 0.20) × (1 − r); multiplying by 0.80 after cashback would incorrectly understate the provider deduction. A route that cannot fund the promised rewards needs a revised, disclosed commercial arrangement before launch; do not change earned benefits after execution.

| Cashback band | User service fee after cashback | Bloom retained with direct 15% referral and no provider share | Bloom retained with direct 15% referral and provider taking 20% of gross |
| --- | --- | --- | --- |
| 5% | 0.570% | 0.4845% | 0.3825% |
| 10% | 0.540% | 0.4590% | 0.3570% |
| 15% | 0.510% | 0.4335% | 0.3315% |
| 20% | 0.480% | 0.4080% | 0.3060% |
| 25% | 0.450% | 0.3825% | 0.2805% |

All fee/retention columns are percentages of executed trade value, per side. Retained revenue is before remaining operating costs, not profit. Unreferred users leave the otherwise-payable referral amount with Bloom; this does not increase their fee. At maximum 25% cashback and 20% partner commission, Bloom retains 0.360% without a provider share or 0.264% with the illustrated provider share.

### Worked example

A $1,000 executed trade produces $6.00 gross service fee. At 25% cashback the trader earns $1.50 back, making the effective service charge $4.50. If the provider takes $1.20 (20% of gross), $3.30 remains; a 15% referral earns $0.495 and Bloom retains $2.805. The four allocations sum to $6.00. Actual asset-unit rounding and settlement must reconcile; these decimal dollar amounts illustrate the economics.

For a directly operated Bloom launch market, the earlier provisional non-Bloom allocations total 0.20%: LP 0.12%, reinvestment 0.05%, creator 0.03%. Combining those unvalidated allocations with the new 0.60% service candidate gives 0.80% before cashback and 0.65% at highest cashback, before gas/impact. On $1,000: $8.00 collected, $1.50 cashback, $0.675 referral, $3.825 Bloom, $2.00 LP/reinvestment/creator. This assumes no additional execution-provider share and is not a final launchpad schedule. Outside venues have their own market costs; do not add this native 0.20% allocation to them. Do not double-charge both a launch-market Bloom fee and a terminal Bloom fee for the same execution; define one combined Bloom-controlled budget.

A $1,000 buy followed by a separate $1,000 sell incurs two charges. The same-notional example does not predict the value or proceeds of the second trade.

## What competitors establish

Axiom lists net fees ranging from 0.95% to 0.75% and cashback from 0.05% to 0.25% of trade value, implying a 1% gross fee. Its progression multiplier is based on trading volume. Bloom can use the fee-funded cashback concept while retaining its different progression model. [Axiom fees](https://docs.axiom.trade/getting-started/fees/axiom-fees)

Axiom lists referral commissions of 30%, 3% and 2% across three levels, calculated on net fees after discounts/promotions, plus a 10% referred-user fee discount. Its pages do not fully reconcile every cashback/referral stacking case, so no exact retained-profit claim is made. [Axiom referrals](https://docs.axiom.trade/getting-started/referral-program)

Jupiter's current Swap V2 documentation describes pair-dependent fees and a no-Jupiter-swap-fee Router path. Its managed path with integrator fees permits 50–255 basis points, keeps 20% of that fee and does not add its separate platform fee. The 0.60% candidate fits this published range. This substantiates the provider-share stress case, not a selected integration; account, commercial and route details still require verification. Its cheaper direct swap categories also show why beating a 1% terminal fee does not make Bloom universally cheapest. A lower-fee routing path requires comparing infrastructure costs and resulting execution quality. [Jupiter Swap V2](https://developers.jup.ag/docs/swap)

The older Ultra fee page explicitly says it is superseded by Swap V2. Do not use its historic integration status as a current implementation recommendation. [Ultra status](https://developers.jup.ag/docs/ultra/fees)

## Profit and sensitivity

Illustrative stress assumptions: every fill has highest cashback, highest 20% partner referral and 20% provider share; additional variable expense is 0.02% of traded value; fixed monthly expense is $100,000. These are sensitivity inputs, not measured Bloom expenses or a forecast. Gross executed buy and sell notional counts once per fill; routed sublegs must not inflate customer volume or fees.

| Gross service fee | Retained after rewards and provider | After illustrative additional variable cost | Monthly filled volume to cover $100,000 fixed expense |
| --- | --- | --- | --- |
| 0.40% | 0.176% | 0.156% | $64.10m |
| 0.60% | 0.264% | 0.244% | $40.98m |
| 0.80% | 0.352% | 0.332% | $30.12m |

At the middle case, $10m monthly volume contributes $24,400 before fixed expense, producing a $75,600 illustrative loss; $100m contributes $244,000, producing a $144,000 illustrative surplus before tax and other omitted costs. Profitability cannot be inferred from the fee alone. Include staff, data rights, free and paid AI, RPC/indexing, security, support, compliance, app subscriptions, fraud, reward liability and acquisition in the real budget. Per-user and per-order costs should be modeled in their actual units, not assumed to scale entirely with volume. Include tiny trades, failed orders, low subscription conversion, expensive chains and high free-user usage.

Net subscription contribution can help cover fixed expense after model/service/billing costs. Do not count gross subscription revenue as profit or rely on an unapproved AI performance fee. Reward payouts are liabilities; funds owed to users are not available for expansion.

## Mobile web and incentives

Recommend identical base trading fees, rank entitlements and referral attribution across devices for the same account, market and route. Device-specific controls and features remain part of the approved product direction. Extra on-ramp or network costs should be separately disclosed, with an alternative where feasible. Digital subscription billing is a different decision; do not assume an app-store commission applies to every onchain swap or that subscription payment rules can be bypassed.

Apple's cryptocurrency rules address exchange permissions, crypto futures providers and currency rewards for tasks such as posting or encouraging downloads. Community-derived rank cashback and referrals therefore need an app-policy classification check; a renamed credit is not automatically compliant. Avoid direct crypto bounties for social posting/downloads. Preserve account-wide entitlements where permitted, and present any necessary policy-driven change to the owner before changing the experience. [Apple review guidelines, 3.1.3 and 3.1.5](https://developer.apple.com/app-store/review/guidelines/)

Do not automatically extend spot cashback or referral incentives to leveraged products. ESMA confirms that relevant retail CFD rules prohibit monetary and non-monetary incentives, alongside other protections. Assess the actual product/customer/jurisdiction combination separately. [ESMA statement](https://www.esma.europa.eu/press-news/esma-news/esma-reminds-firms-their-obligations-under-cfd-product-intervention-measures)

## Settlement abuse and pricing changes

Cashback applies only to finalized eligible real fees. Use a transparent reconciled reward ledger, lock the rate applicable at fill time, and evaluate batched claims so small rewards are not consumed by per-trade network payouts. Exact asset, timing, minimum claim and rounding rules remain open; do not quietly substitute nonwithdrawable credits for promised cashback. No requirement to trade again to claim earned rewards.

One referral attribution per account under a clear rule; detect self-referral, linked-account abuse and fabricated activity. Normal fee-funded rewards stay below fees paid, but separate promotions can create farming incentives and need a combined budget. No unconstrained stacking with subscriptions, campaigns or creator rewards. Any extra subscription fee benefit should replace an inferior discount or fit the same tested budget, without making paid status reputation. Do not promise unlimited zero-fee trading at the highest rank. Referrers must not acquire authority over a user's AI mandate or receive incentives that influence AI trade selection.

Start with a sustainable published baseline and explicitly bounded promotions. Review rates using contribution margins, retained users, legitimate volume, route costs and growth funding needs, not user count alone. Honor already-earned rewards and apply disclosed changes prospectively. A lower fee is not automatically more profitable: cutting 0.60% to 0.50% under the stress assumptions lowers contribution from 0.244% to 0.200%, requiring 22% more legitimate volume to preserve contribution before other changes. Do not silently raise fees once users are established.

## Decision and further validation

The owner has approved the structure for further modeling. Continue with the proposed 0.60% modeling candidate and 0.40%/0.80% comparisons; this is not approval of final live prices. Exact mapping to ranks, partner eligibility, referred-user benefit, product categories and final rates remain for owner choice. Before selecting live rates, collect cost ranges without paid access, compare realistic user cohorts and per-route quotes, test reward stacking/rounding, and assess retention and acquisition economics. No live experiment, spend or implementation is authorized by this proposal.

## Owner approval and future fee review

The owner approves revisiting fees when Bloom has better economic evidence and potentially a larger user base, including consideration of modest increases. This is permission to evaluate increases, not an automatic increase, a selected future rate or blanket authority to change live pricing. Assess contribution after all rewards/provider costs, user outcomes, retention, route competitiveness, subscription contribution and expansion requirements. Bring a concrete proposed schedule and evidence back for owner decision before live changes. Honor earned benefits, disclose prospective changes, and include a comparison against keeping current rates. More users alone do not establish that an increase is necessary or beneficial. No scheduled monitoring, live experiment or implementation was started.


## Lifecycle approved with boosting intent; creator economics pending — 23 October 2026

The owner chose [lifecycle Option 2](INCOMPLETE-AND-ABANDONED-LAUNCHES-PROPOSAL.md) with the possibility of boosting eligible trending projects using old inactive liquidity. [Boosting/recycling research](BOOSTING-AND-LIQUIDITY-RECYCLING-PROPOSAL.md) preserves that intent while leaving source rights and exceptions unresolved; inactivity does not itself establish a recoverable unencumbered balance. Pump preview newsletter describes migration-related buybacks/burns, not verified sweeping of unrelated dead pools. [Creator economics](CREATOR-REVENUE-AND-LAUNCH-COSTS-PROPOSAL.md) is pending; existing fee candidates are compared with proposed phase-specific LP treatment, actual-cost setup/graduation and explicitly funded support. No implementation, spending or fund movement.
