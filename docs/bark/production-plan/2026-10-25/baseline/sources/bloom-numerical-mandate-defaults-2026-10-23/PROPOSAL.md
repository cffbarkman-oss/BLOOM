# Bloom numerical mandate defaults

23 October 2026. Planning proposal awaiting owner selection. These numbers are design hypotheses for validation, not measured optimal settings, investment recommendations or production-ready permissions.

The owner approved the preceding AI mandate and paper-trading review and requested this comparison. Preserve its recovered seven families/templates, broad autonomy, editable user controls, separately enabled sensitive actions, any-one-track progression, paper competition rules and all prior approvals. No proposed numbers below have yet been approved. The source review's technical acceptance elaborations remain specifications to test, not successful test results.

## Three options

1. Uniform editable defaults across all seven templates: 5% maximum entry, 20% maximum per trading asset, 20% undeployed reserve, 5% rolling-day loss pause and 15% drawdown pause. Easy to explain, but poorly matched to deliberate accumulation or tiny new-launch positions. Users can change every discretionary number.
2. Template-specific editable defaults, with common accounting and control rules. Recommended. Use the table below as provisional pilot settings, then validate costs, fillability, pause frequency and behavior before offering public live defaults.
3. User-entered numerical limits: preserve the approved guided templates and purpose descriptions, but require the user to enter capital, sizing and response thresholds rather than prefill figures. Maximum initial numerical choice, with more effort and greater risk of accidental omissions. AI can explain and draft, but cannot grant itself authority.

This is a comparison of numerical starting settings. It does not reopen whether users have advanced controls, whether templates exist or whether AI may autonomously reallocate capital inside the mandate.

## Recommended pilot table

Percentages below refer to reliably valued current net equity inside the specific mandate, including unallocated assets and liabilities. Exposure and reserves are checked on projected post-action equity including costs. Source-level and account-wide constraints also apply. These are intended for unleveraged spot allocation; margin, debt, LP, lockups and advanced compositions require the supplementary controls below.

| Existing template | Maximum new entry | Maximum total in one trading asset | Minimum undeployed reserve | Rolling 24-hour loss pause | Drawdown pause |
|---|---:|---:|---:|---:|---:|
| Build a Position | 10% | 80% | 20% | 5% | 15% |
| Follow Trends | 2% | 10% | 20% | 5% | 15% |
| Trade Pullbacks and Ranges | 2% | 10% | 25% | 5% | 15% |
| Trade Events and Narratives | 1% | 5% | 30% | 5% | 15% |
| Follow Selected Wallets | 2% | 10% | 20% | 5% | 15% |
| Explore New Launches | 0.5% | 2% | 50% | 3% | 10% |
| Manage My Portfolio | 2% | 10% | 20% | 5% | 15% |

The entry figure is an upper bound on one new exposure decision, not a requirement to spend that much. Aggregate its partial fills and child orders; splitting an order cannot evade the bound. Independent later entries can build a position up to the asset cap, within strategy rules and aggregate funds. Do not invent an order-count limit: the approved many-order/unlimited-order ambition remains subject to later capacity qualification.

The one-asset cap includes existing marked positions and pending exposure across sources and strategies in the mandate. It constrains additional exposure; a rising asset can cross it without a new order. That prevents further conflicting additions and follows the approved management rule, rather than forcing an unapproved liquidation. Market moves can also reduce reserves below their target; no guarantee that the ratio is maintained continuously.

The reserve is part of allocated capital, held in specifically user-approved, available reserve assets. It is not extra collateral, risk-free cash or a fee charged by Bloom. Locked, pledged, in-flight and already-reserved money cannot count as freely available reserve. Designated reserve assets have their own concentration/depeg constraints to qualify; excluding them from the trading-asset cap must not hide their exposure. A reserve asset used as a speculative trading position counts toward the trading cap for that use. Exact attribution must be visible.

Why these starting differences: accumulation deliberately permits concentration and staged entries; trend/range mandates start with smaller entries; event mandates give each thesis less capital; launch mandates begin with less capital per uncertain new asset and more undeployed balance. None of those percentage choices is established as safest, most profitable or optimal by a vendor source. The pilot should compare alternatives and measure whether the defaults fit the intended behavior. A smaller position is still capable of losing its entire value.

## Shared starting settings

**Capital:** no preselected percentage of the user's total wealth or wallet balance. The user selects a currency amount or approved allocation formula. Full eligible-account allocation remains available. No automatic sweep from unrelated wallets or inclusion of new deposits without an approved contribution rule.

**Reinvestment:** propose allowing proceeds and profits to remain usable inside the mandate's existing formula and bounds, shown explicitly at activation. Users can choose distribution or no reinvestment. This is consistent with the already-approved copy-allocation reuse direction and does not enlarge a fixed maximum funding authorization.

**Time:** propose 30 days of new-entry authority, a review reminder after seven days, and no automatic renewal. This is not a forced holding period, a 30-day stop on monitoring, or automatic liquidation. Existing authorized exits and the separately qualified expiry-maintenance plan have distinct lifetimes and costs. A long-lived or locked strategy must have a viable handover/maintenance plan at setup; a generic 30-day template cannot make it ready. Users can choose another supported duration before activation.

**Loss measurement and response:** use net realized and unrealized changes including costs, adjusted for contributions and withdrawals. For the daily test, propose change in a cash-flow-neutral unit-value series over the rolling 24 hours; during the first day use activation as the starting observation. Drawdown uses that series' peak since activation. When either threshold is reached, pause new exposure, attempt to cancel risk-increasing pending orders, notify and preserve independently authorized management/exits. User confirmation is the default for resumption; no automatic midnight restart. Resumption must not erase loss history or quietly reset the high-water mark. If a trigger still holds, show the continuing block and require an explicit, recorded change to any baseline/response before restarting. Missing valuations remain uncertainty and use the approved missing-data response.

These pauses do not mean a position-level stop-loss of 5% or 15%, and do not guarantee realized loss will stop at either level. There is no universal position stop distance in this proposal. Users can edit the triggers or choose alert-only/no discretionary loss trigger where otherwise permitted, preserving the earlier mandate decision. AI cannot waive the user's selected limits.

**Copy source and portfolio allocation:** for Follow Selected Wallets, propose at most 25% of mandate equity assigned to any one source, alongside the tighter 10% asset cap and shared reserve. One source can be selected; unused funds need not be distributed elsewhere. This describes the AI template, not an unapproved change to independent standalone-copy allocations. For Manage My Portfolio, impose no new fixed maximum allocation per strategy family. It may concentrate activity in one enabled family or leave funds idle while respecting asset, reserve, action and aggregate limits. Choosing one strategy remains a useful configuration.

**Nested template use:** the portfolio mandate's overall limits are ceilings, not replacements for stricter explicitly adopted child-strategy limits. A launch strategy retaining its proposed 0.5% entry/2% asset limits cannot use the parent's 2%/10% to widen them silently. A child reserve applies only if separately allocated as a sub-mandate; do not sum seven reserve percentages over the same money. Expose the effective constraints and inheritance before activation.

## Execution costs and advanced actions

The table does not settle numerical slippage, price-impact, priority/gas, retry or maintenance budgets. Those must be meaningful at the actual trade size and route. Setting a tiny universal cost percentage can make small trades impossible, while a permissive limit can consume their expected benefit. No unfilled cost field means unlimited spending; relevant fields must be resolved in the activation preview and independently enforced.

For illustration, a $1,000 mandate's 0.5% launch entry is $5 before additional costs. If gas alone were $0.50, it would be 10% of that order. This is synthetic arithmetic, not a current gas quote. A 0.60% modeled service fee adds $0.03 before any applicable rewards or other charges. Such an order may need to be skipped, or the user may explicitly amend a limit. Bloom cannot silently enlarge the trade, waive real simulation costs or invent a universal minimum account size. With a $100 mandate, the same entry bound is $0.50; with $10,000 it is $50. This scaling is a central pilot question.

Mandatory eligibility, real balances, route constraints and permission checks remain independent of editable defaults. There is no new universal 2x/5x leverage schedule here. Preserve the approved [provider-range approach](</Users/charlesbarkman/Documents/Codex/BLOOM-build/docs/product-decisions/2026-10-21/LEVERAGE-LIMITS-AND-PROTECTIONS-PROPOSAL.md>): qualified market/account/provider limits, applicable requirements, Bloom's justified execution checks and user settings determine the effective range.

Borrowing, leverage, staking/locking, liquidity positions, cross-chain activity and sniping remain in approved product scope where qualified. They are not silently switched on by choosing a template. Once explicitly enabled, they can operate autonomously inside meaningful bounds. Derivative notional and collateral must both be constrained; a 2% spot-entry limit is not permission to post 2% margin and multiply notional arbitrarily. Debt, gross exposure, collateral, reserves, liquidation response, bridge in-flight limits and locked allocation need product-specific numbers before activation. A common spot table cannot replace those qualifications.

Current primary evidence supports these distinctions, not the proposed percentages: [Jupiter](https://developers.jup.ag/docs/swap/order-and-execute) distinguishes total swap charges from platform fees and its active integrator arrangement; [Uniswap](https://developers.uniswap.org/docs/trading/swapping-api/faqs) documents pair-dependent slippage considerations, quote minimums and that simulated execution may still fail; [Aave](https://aave.com/help/borrowing/liquidations) states that collateral behavior affects health and there is no universally safe health factor. No live quotes or tests were run.

## Worked examples and qualification

At $1,000 equity, Follow Trends begins with up to $20 per entry, up to $100 total in one trading asset and at least $200 undeployed reserve. Explore New Launches begins with $5, $20 and $500 respectively. Build a Position permits $100 entries toward an $800 asset allocation, subject to projected costs and remaining reserve; it is not an order to buy $800 immediately. Several limits bind simultaneously; never add the maximum for every asset and assume the aggregate is funded.

Use the same approved mandate controls in paper and live counterparts, with appropriate simulated versus actual enforcement. These figures do not change the $10,000 official paper league bankroll, award formulas or league ranking metric. Practice can use arbitrary capital; comparisons should disclose both capital and the actual mandate configuration.

Before live defaults are published, evaluate $100/$1,000/$10,000 example allocations across the eight target networks, market conditions and representative route costs. Record skipped trades, fee drag, entry/reserve constraints, actual drawdown/overshoot and pause frequency, not merely profitable fills. Test cash flows, concurrency, repeated position additions, nested strategies and stale valuations. Adjusting a candidate after research requires explicit versioned approval; approving a pilot baseline does not authorize silent later production changes or changing active user mandates.

Recommended owner choice: Option 2 with the exact table and shared settings as provisional pilot defaults, all discretionary values editable, and execution/advanced-action numerical fields still requiring qualification before activation. The next grouped decision should compare those execution-cost budgets and advanced-action limits, preserving the provider-range leverage decision. This is substantive completion of the mandate, not a return to small governance questions.

Local planning files only. Existing approvals and source documents remain unchanged; no implementation, signing, test execution, spending or other-chat message is authorized or performed.
