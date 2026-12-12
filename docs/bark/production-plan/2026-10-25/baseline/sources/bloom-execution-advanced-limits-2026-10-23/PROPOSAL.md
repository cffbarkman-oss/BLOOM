# Bloom execution budgets and advanced action limits

23 October 2026. Planning proposal. Owner said: “Choose Option 2 and compare execution and advanced-action limits”. Record approval of the [template-specific numerical defaults](../bloom-numerical-mandate-defaults-2026-10-23/PROPOSAL.md), including the table and shared settings, as provisional editable pilot defaults. Their historical pending status is superseded by this approval record. Existing files remain unchanged. New numbers in this document await selection; no spending, implementation or testing is authorized.

## Choice and recommendation

1. One editable execution budget across all action types. For comparison, a common 1% slippage ceiling, 1% impact ceiling and 1% known execution-charge ceiling would be simple to understand, but fit stable funding, new launches and complex routes poorly. Advanced actions still need explicit debt/collateral/lockup limits; this option does not make one budget sufficient for all risk.
2. Action-specific editable budgets with separate entry and exit capacity. Recommended. Use the tables below as pilot hypotheses; validate them against actual costs and provider behavior. Keep autonomous execution within the reviewed envelope, without per-trade approvals. A user can broaden discretionary limits explicitly; AI cannot broaden its own authority.
3. Individually configured action budgets. Users enter execution tolerances, cost allowances and every advanced-category allocation before enabling those categories. Full control with less useful prefill and more setup effort. Preserve the approved guided templates in all options.

No option reopens broad AI autonomy, introduces a universal maximum leverage multiple, changes launch network coverage or charges users the permitted maximum as a fee. A ceiling is an authorization boundary; routing still seeks the user's best qualified result within it.

## Proposed entry execution defaults

| Action and market class | Maximum adverse slippage from a valid quote | Maximum estimated own-order impact | Maximum identifiable execution charges per complete action |
|---|---:|---:|---:|
| Funding between qualified stable assets | 0.20% | 0.20% | 0.50% |
| Liquid majors | 0.50% | 0.50% | 1.00% |
| Established memecoins and other qualified tokens | 1.00% | 1.00% | 1.50% |
| New launches and migrations | 2.00% | 2.00% | 2.00% |

These are entry defaults, not universal venue capabilities or empirical optimal values. Market classification must use qualified liquidity/asset evidence; token age, a ticker or model confidence alone does not establish the class. A depegging stable asset cannot silently be treated as equivalent to stable cash. Missing material cost/impact evidence blocks dependent new exposure under existing uncertainty rules rather than becoming zero. Manual research visibility remains unchanged.

Slippage is movement from the selected executable quote to the result. Impact is the estimated price effect of this order relative to an appropriate contemporaneous reference. Identifiable charges include Bloom/provider/pool fees and gas/priority/tips, account setup, bridge legs and incurred retries; charge percentages use the initial action's input notional valued consistently at authorization. Do not subtract embedded charges twice or treat cashback owed later as immediate gas funding. Spread and impact affect the net quote even when not itemized charges. These three percentages are not interchangeable and their sum is not a guaranteed maximum total loss.

Normalize the actual net minimum receipt and cumulative input/fee debits across the route. A strict price limit still binds if a fresh quote would make the slippage test look acceptable. For a composed cross-chain swap, apply one aggregate charge budget and a validated end-to-end minimum-output calculation; do not allow every leg independently to spend the full ceiling. Where a route cannot enforce the approved bounds, do not claim compatibility.

Stable funding does not automatically inherit the provisional 0.60% memecoin service fee. A route with a mandatory 0.60% charge would fail the proposed 0.50% stable-funding budget; disclose that conflict rather than waive or conceal a cost. Preserve native launchpad economics, no double Bloom service fee, and the approved price-improvement pass-through policy.

## Routine budget, retries and exits

Propose a rolling-24-hour allowance for new-exposure execution charges of **0.50% of mandate net equity**, translated to a visible absolute amount and versioned basis when approved. For the pilot, fix that dollar allowance until the user approves a funding/budget revision; a deposit or temporary price increase must not repeatedly refill the allowance. All failed attempts and pending maximum charges consume or reserve capacity. Refunds release capacity only after reconciliation. The fee allowance is separate from the already-approved portfolio loss triggers, although incurred costs also reduce performance.

Propose **one fresh retry after the original attempt, at most**, only after conclusive failure/non-execution and a fresh valid quote, within the original action's cumulative cost and expiry limits. A timeout alone never authorizes another economic trade. Provider retries, replacement transactions and fallback must reconcile to the same intent and consume the same budget. This retry count is editable, not an order-count cap or a basis for weakening the unlimited-order product ambition.

Reserve **1% of mandate equity at setup** for authorized exit/recovery transaction costs, inside the template's existing undeployed reserve, not additional allocated capital. Display the actual currency amounts and networks; segregate from routine entry spending. This is a cost budget, not a limit on how much position principal may be closed. Do not automatically replenish it from unrelated funds or charge it as a service fee. If actual required exit resources exceed it, show a larger draft for explicit approval before opening the position, or decline that configuration. An entry must not proceed with a knowingly unfunded required exit plan. The reserve does not guarantee that future network costs will fit.

For ordinary exits, start with the same execution thresholds as the relevant market class, checked against the exit budget instead of the routine-entry daily allowance. Offer a separately reviewed urgent-exit profile with up to **2× the class's slippage, impact and percentage-charge ceilings**, still within an explicit absolute exit budget and account limits. It is off until expressly authorized; each resulting numeric value must be visible at setup. If the absolute budget is insufficient, do not silently increase it. Larger tolerances increase possible adverse fills; urgent treatment does not guarantee a fill or create borrowing/top-up authority.

An entry-budget pause must not itself disable otherwise authorized exits. Fully revoked signing authority still stops dependent exit signatures, consistent with earlier decisions. Locked positions and unsettled transfers can remain unresolved despite an exit budget. Preserve tracking, recovery and user access; spending limits are not a promise that every asset will be recoverable.

## Proposed advanced category allocation defaults

All percentages below are of reliably valued current mandate net equity, checked against projected post-action state and all stricter applicable account/template constraints. They are supplementary editable controls after the user enables the category, not a default selection of categories. Individual allocation maxima are not additive permission to spend more than the mandate owns. Reservations follow actual assets and liabilities; overlapping categories are counted in each applicable risk check but cash is not duplicated in the ledger.

| Category | Proposed pilot starting boundary | Additional qualification required |
|---|---|---|
| Cross-chain transfers | At most 5% in one transfer; 10% aggregate in transit | Exact permitted networks/assets/recipients and return paths; pending funds are unavailable at both ends until reconciled |
| One external protocol or custodian | At most 25% of equity committed to one underlying dependency | Group shared implementations/bridges/custodians; two APIs can depend on the same provider; market execution through a router alone is not automatically a continuing 25% custody exposure |
| Staking or other positions with delayed exit | At most 20% in positions not reliably redeemable within 24 hours | Actual queue/lock terms and maintenance; 24 hours is a classification threshold, not a redemption promise |
| Liquidity provision | At most 10% total LP allocation | Inventory exposure, range discretion, fees, withdrawal and conservative valuation; include applicable protocol/lock limits |
| Borrowing | Outstanding debt value at most 10% of equity; pledged collateral at most 20% | Product-specific collateral eligibility, health/liquidation conditions, rate changes and allowed borrowed-fund uses; interest and price changes can breach thresholds after entry |
| Derivatives | At most 10% equity posted/committed as margin; 25% aggregate absolute derivative notional | Market/provider/user leverage range, gross asset exposure, liquidation/funding and confirmed margin mode |

The derivatives caps apply to the user's mandate allocation and gross exposure, not a universal provider leverage multiple. Keep the provider's qualified permitted range available, subject to mandatory rules, Bloom's justified constraints and the user's actual mandate. Selecting a high position leverage does not waive collateral, notional or asset caps. No rank/subscription benefit increases permission automatically.

For default inheritance, count derivative gross notional toward the relevant trading-asset exposure cap; apply the parent template entry percentage to new derivative notional rather than only posted margin. This is a proposed explicit extension of the earlier unleveraged table, not a claim it was already approved. For example, the 2% entry cap on $1,000 permits up to $20 new derivative notional under that default, regardless of the selected leverage. Provider minimums may make it unavailable; the user can explicitly change the relevant mandate settings, or it remains unexecuted. Do not silently enlarge the position. Margin and debt remain additional constraints, never substitutes for gross exposure.

Maintain the approved default of isolated margin for memecoin leverage. Shared collateral, margin top-ups, use of borrowed funds and cross-chain leverage need explicitly reviewed combinations and finite budgets. Borrowing and staking permission separately does not authorize recursive borrow-and-stake. Liquid reserve requirements remain in force: pledged or locked funds cannot satisfy them. The exact health factor, leverage multiple, maximum lock duration and operating-cost forecasts must be qualified for the selected product before activation. This proposal does not pretend those provider-specific numbers can be settled without a provider/market.

## Examples and evidence

Synthetic $1,000 Follow Trends example: the already-approved entry bound is $20. The proposed liquid-major charge ceiling allows $0.20 identifiable charges for that complete action, while the daily entry-cost allowance is $5 and the distinct exit-cost reserve is $10 within its $200 undeployed reserve. A hypothetical $0.12 service fee plus $0.03 gas totals $0.15 and fits the cost checks; a $0.50 gas quote does not. This does not prove that the slippage, impact or authority checks pass.

Synthetic $1,000 new-launch example: $5 entry, $0.10 maximum charges, $5 daily allowance and $10 reserved exit costs inside $500 undeployed reserve. If gas alone is $0.50, the action is not executable under the draft. Resizing upward or widening tolerance requires an explicit user change; a larger budget is never a guarantee of better outcomes.

For $1,000 equity, the advanced caps translate to $50 per transfer/$100 in transit, $250 per dependency, $200 delayed-exit allocation, $100 LP, $100 debt/$200 pledged collateral, and $100 derivative margin/$250 derivative notional, all before applying tighter inherited limits. These are overlapping constraints, not allocations to add together. If the full set cannot fit, reject the proposed combination and explain which constraint binds.

Primary documentation checked 23 October: [Relay costs](https://docs.relay.link/references/api/api_core_concepts/fees) identifies separately paid origin gas for ordinary transfers and additional fee components; [Uniswap](https://developers.uniswap.org/docs/trading/swapping-api/faqs) distinguishes route/quote behavior and actual net receipt; [Aave](https://aave.com/help/borrowing/liquidations) describes collateral-dependent liquidation and no universally safe health factor; [Hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margining) describes asset-dependent leverage and distinct margin modes. These establish why per-action controls are needed, not validation of Bloom's proposed numbers or vendor selection. No jurisdiction-specific eligibility determination is made by this comparison.

## What approval would mean

Option 2 would approve these tables, retry/budget rules and explicitly authorized urgent-exit profile as provisional editable pilot settings. Apply them consistently to live and paper counterparts; paper must not waive costs to make the settings attractive. Before live activation, qualify route bounds, real fees, data, product-specific liquidation/lock/maintenance parameters and user grants. Measure rejection rates and fee drag as well as successful fills. No current user permission changes silently after calibration.

Existing template defaults, broad autonomy and provider-range leverage remain preserved. No provider account, trade, paid experiment, implementation, deployment or other-chat message occurs. The next consequential planning comparison should be the exact strategy-to-action combinations offered at launch, distinguishing already-approved categories from integrations and compositions still needing qualification.
