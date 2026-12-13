# Bloom performance accounting comparison

23 October 2026. Planning only. Accounting Option 2 below is a recommendation awaiting owner selection.

## Approval recorded this turn

The owner chose strategy-combination Option 2, with Option 3 services as a long-term expansion. This approves the bounded reusable workflow approach and C01–C11 qualification catalogue in the [previous proposal](../bloom-strategy-combinations-2026-10-23/PROPOSAL.md). Catalogue entries remain targets requiring route/product qualification, not working integrations. The long-term direction adds a visual/conversational custom workflow builder: users can design additional combinations, with explicit permission review and qualification before activation. It does not silently authorize new debt structures, arbitrary contracts, launch delivery of the builder, implementation or spending. The previous proposal is preserved unchanged; this approval supersedes its pending status.

## Recovered decisions, not questions to repeat

The [paper-performance decision](</Users/charlesbarkman/Documents/Codex/BLOOM-build/docs/product-decisions/2026-10-21/PAPER-TRADING-AND-PERFORMANCE-PROPOSAL.md>) already requires net realized/unrealized PnL, costs, liabilities, open losses, flow-adjusted returns, time-weighted returns where evidence supports them, realistic simulation and distinct live/paper attribution. Missing prices/history stay incomplete. Tiny last trades cannot establish the value of a large illiquid position.

The [live-league decision](</Users/charlesbarkman/Documents/Codex/BLOOM-build/docs/product-decisions/2026-10-21/LIVE-LEAGUE-STARTING-CAPITAL-PROPOSAL.md>) already establishes open-capital live leagues ranked by net cash profit. Deposits are not profit; withdrawing eligible earned profit does not erase it. Gains earned using subsequent deposits count. Losses remain included. Fixed-capital special tournaments and equal-capital paper leagues remain distinct.

The [leaderboard decision](</Users/charlesbarkman/Documents/Codex/BLOOM-build/docs/product-decisions/2026-10-21/LEADERBOARDS-AND-TOURNAMENTS-DIRECTION.md>) already preserves cash and percentage views, configurable tournaments and realized-net target races. Public scoring cannot be changed by selecting a private display method. Permanent Diamond from League 1 and any-one-achievement-track-can-enable-rank-up remain approved. This proposal does not choose progression point formulas or replace league cash profit with percentage returns.

## The remaining choice

1. **One standardized result view.** One published valuation and PnL method, with costs, flows and strategy labels. Lower presentation complexity; offers less visibility into the difference between quoted holdings value and estimated sale proceeds. Still must satisfy all approved conservative valuation and completeness requirements.
2. **One accounting record with layered explanations — recommended.** Reconcile portfolio balances, realized/unrealized results, costs, cash flows and strategy attribution from the same events. Separately explain estimated exit value and official assessment adjustments. Gives traders useful detail without letting them select whichever calculation wins a competition.
3. **Fully configurable analytics at launch.** Add user-defined attribution, lot methods, comparison portfolios and extensive analytics alongside the fixed official method. More flexibility, but greater reconciliation and interface scope before the underlying accounting is qualified. Private analytics never overwrite official scores.

These are product choices, not alternatives to honest accounting. Option 2 is recommended because Bloom combines manual, copied and AI decisions with lending, liquidity, leverage and cross-chain transfers.

## Proposed Option 2 package

### Currency, scope and returns

Use USD as the standard cross-asset reporting and ordinary league scoring unit. Users can display other currencies or SOL/ETH equivalents; an explicitly SOL-denominated tournament retains its declared unit. Value stablecoins at supported market values rather than assuming a permanent dollar peg. Preserve source/time and conversion evidence. USD is a new proposed default, not a recovered approval.

Each result declares its enrolled account/strategy scope and period. Period net PnL equals closing net equity minus opening net equity minus external deposits plus external withdrawals, after consistently classifying non-trading receipts. Reconcile owned transfers within scope once. Moving funds outside eligible scope does not import subsequent outside trading gains. Existing positions start a period at their opening valuation, not original acquisition cost.

Time-weighted percentage returns link subperiod returns across capital-flow boundaries, using credible valuations immediately before flows and after flows are applied. Do not add individual trade percentages. When history does not support an exact calculation, show an explicitly approximate or unavailable result and withhold verified placement where material. Zero/negative equity and uncertain flow ordering need explicit unsupported states until a tested method applies; never manufacture a meaningful percentage by dividing by zero.

The [GIPS handbook](https://www.gipsstandards.org/standards/gips-standards-for-firms/gips-standards-handbook-for-firms/) provides methodological support for flow-neutral time-weighted reporting and reliable valuation. Bloom's proposed competition policy is its own specification; this is not a GIPS compliance claim.

### Valuation and liquidity

Show a primary reference valuation using qualified observable market data and a separate estimated exit value where sufficient executable depth is available. Label timing, size, fees, constraints and uncertainty. Exit estimates are not guaranteed proceeds.

Official assessments use a fixed published valuation policy: reliable liquid-market observations where appropriate, with disclosed conservative treatment for thin/manipulable markets and constrained positions. Where no defensible assessment exists, the result is provisional, not a fabricated zero or an omitted loss. Display the adjustment reconciling reference equity to assessed equity. Aggregate holdings inside the enrolled scope so splitting one position across wallets cannot bypass the same liquidity rule. Do not imply every participant can liquidate simultaneously at an individual estimate.

Exact source precedence, stale-data tolerances, depth tests and product valuation adapters remain qualification work before verified rankings. Approval of the framework does not approve arbitrary haircuts. Changes require versioning and consistent application, not retrospective selection of the most flattering price. Unknown unsolicited dust must follow existing competition exclusion rules rather than allow anyone to invalidate another user's score.

### Costs and different products

Count execution fees, network/bridge charges, token taxes, borrowing interest, funding and liquidation expenses once when applicable. Price impact and spread are already reflected in actual fills; show execution-quality breakdowns without deducting them again. General subscription costs appear separately from trading PnL; offer an all-in personal cost view, with disclosed allocation if allocated across strategies. Direct action charges belong to their action.

| Product | Accounting treatment proposed |
|---|---|
| Spot and copy | Actual fills and remaining inventory; source and strategy ownership retained |
| Lending/borrowing | Asset claims minus outstanding debt and accrued interest; loan principal is neither gain nor loss |
| Derivatives | Margin/equity and position PnL with costs; notional is exposure, not another owned asset |
| Staking | Value the actual claim once; do not add both a receipt token and its underlying backing |
| Liquidity provision | Underlying inventory plus eligible earned fees once; holding-comparison shortfall is context, not a second expense |
| Cross-chain transfers | Reconcile one economic claim through pending/completed/failed states, with costs or supported impairment; never spendable at both ends |

Aave documents immediate, variable borrowing-interest accrual in its [borrowing guide](https://aave.com/help/borrowing/borrow-tokens). Hyperliquid documents periodic funding movements in [its funding specification](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding). Venue adapters must reconcile these actual ledger effects, including amounts already reflected in balances, rather than subtracting a headline rate again.

Recognize supported earned strategy rewards once; claiming an already accrued reward cannot generate a second gain. Proposed classification: own-trade cashback reduces the corresponding cost once; referral revenue, creator revenue, prizes and unsolicited airdrops appear as separate income rather than trading performance. Those receipts remain real assets in the wallet and become external capital flows when admitted into an eligible trading scope. Their subsequent eligible trading gains count. Fixed-capital events do not automatically admit extra capital merely because it is labelled income. This income classification is a new recommendation.

### Attribution and explanation

Preserve source lots and original events. For the default app's realized/unrealized breakdown, propose weighted-average acquisition cost within each attributable strategy/source bucket, not indiscriminate pooling across every wallet. This is a product presentation method, not tax reporting. Full-period total PnL must reconcile regardless of realized/unrealized presentation.

Label manual decisions, assistant-executed user instructions, standalone copy sources and autonomous AI decisions. A single combined portfolio cannot count their overlapping gains twice. Fees attributable to an action follow that action; genuinely shared costs use a published consistent allocation. Keep unexplained residuals visible, not silently distributed to improve a strategy's result.

Capital reallocations between strategy buckets are internal flows for the overall portfolio. Close the old bucket's attribution at the recorded transfer valuation and start the receiving bucket there, preserving prior gains and losses. An accounting reassignment is not a real market sale. Partial exits remain linked to their originating position episode; neither splitting fills nor relabelling a winning position creates extra achievements.

Expose holding comparisons where suitable and qualified; select comparison rules prospectively. A spot holding benchmark is not automatically fair for a hedged or leveraged workflow. Product-specific benchmark selection can follow qualification without blocking the core ledger. Do not claim the AI caused all gains simply because it managed a rising-market position.

Corrections preserve previous versions and explain changed totals. A data correction is not permission to silently revoke a permanent achievement or rewrite settled tournament rules. Existing appeal and correction safeguards remain applicable.

## Illustrations and remaining work

Synthetic examples in ARITHMETIC-CHECKS.json validate arithmetic only. They do not test providers, simulations, data ingestion, tax compliance or accounting software. Future qualification cases are separately marked not run.

Example: start with $1,000, earn $300, withdraw $300, deposit $500. Closing equity is $1,500 and eligible profit is $300, not $500 or zero. Another $100 gain raises eligible profit to $400.

Example: $1,000 equity plus $300 borrowed gives $1,300 assets and $300 debt, still $1,000 equity. If assets gain $50 and interest accrues by $3, net equity becomes $1,047 and profit is $47.

After the owner chooses accounting, the next consequential discussion should consolidate **assessed-run eligibility and trading-achievement progression**: what history supports a verified achievement and how performance maps to progression. Recover existing numerical rank decisions first; preserve the independent community/live/paper routes and cash-based leagues. Avoid another chain of minor governance decisions.

## Preservation and authority

This is a local, checksummed planning pack. It is not committed or independently backed up. Existing source files are checked for changes and left intact. No implementation, provider qualification, paid work, transactions, messages to other chats or AstraSol changes are authorized or performed.
