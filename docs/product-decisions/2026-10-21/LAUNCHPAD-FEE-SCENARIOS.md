# Launchpad fee and allocation scenarios

**Superseded numerical recommendation, 22 October 2026:** The owner rejects the prior 0.10% Bloom share as too low and requests rank cashback, referrals and mobile/web economics. The scenarios below are retained as historical modeling, not the current recommended baseline. See [FEE-REWARDS-AND-GROWTH-MODEL.md](FEE-REWARDS-AND-GROWTH-MODEL.md) for the replacement proposal. No new rate is approved.

22 October 2026. Proposed modeling scenarios only; no rate or allocation approved. Option 2's structural principles remain approved in LAUNCHPAD-ECONOMICS-PROPOSAL.md. No implementation or spending.

## Scope and arithmetic

Compare Bloom-controlled spot launchpad fees on executed trade notional, per side. These are original scenarios, not measured optimal rates, vendor quotes or revenue forecasts. One basis point (bp) is 0.01%. Allocation columns below are percentages of traded notional, not percentages of the fee. Components add to the total. Gas, external venue/bridge charges, spread, impact, token transfer taxes and failed transactions are additional where applicable. Initial liquidity funding is separate.

| Scenario | LP compensation | Liquidity reinvestment | Creator | Bloom | Total per side | $1,000 buy + $1,000 sell |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 — Lean | 0.10% | 0.03% | 0.02% | 0.05% | 0.20% | $4.00 |
| 2 — Balanced | 0.12% | 0.05% | 0.03% | 0.10% | 0.30% | $6.00 |
| 3 — Higher funding | 0.15% | 0.10% | 0.10% | 0.15% | 0.50% | $10.00 |

The round-trip example assumes separately executed $1,000 entry and $1,000 exit, with fees paid on top; token price and notional are held fixed to isolate fees. If fees reduce the purchased position or the price changes, actual exit notional changes. Splitting an unchanged aggregate sell notional into several fills does not change a proportional fee, but may change gas, price impact and external costs. There is no early-sale penalty.

## Recommendation awaiting owner choice

Historical recommendation, now superseded: use Scenario 2, 0.30% total per side, as the central cost-modeling candidate; compare 0.20% and 0.50% as sensitivity cases. Do not finalize a live rate before confirming liquidity-provider participation, pool compatibility, source/service costs and unit economics. Choosing this baseline would authorize planning around it, not collection or deployment.

At 0.30%, a $1,000 trade pays $3: $1.20 LP compensation, $0.50 earmarked for liquidity reinvestment, $0.30 creator income and $1 Bloom gross revenue. Within the fee, the proportions are 40%, 16.67%, 10% and 33.33% respectively, with rounding. A two-sided $1,000/$1,000 example pays $6 total, of which Bloom receives $2 before operating costs.

This is not a promise that 12 bp attracts adequate liquidity. If the chosen pool cannot support this division, revise the candidate or mechanism rather than silently add an LP fee. Fee reinvestment has conversion/ownership/range-management costs and is not equivalent to paying LPs. The creator slice is a funding choice, not evidence of legitimate development.

Proposed zero-creator treatment: remove the 3 bp creator charge, producing 0.27%, rather than silently redirecting it. This is not yet selected. Payout timing, initial pool funding, liquidity ownership/withdrawal rights, subscription discounts, referrals and stage/network differences remain open. External venues' fees are not controlled by this schedule. Bonding-curve and post-graduation phases may require different implementation; this table is not a claim of identical feasibility at every stage.

## Revenue and viability sensitivity

Filled monthly volume means the sum of absolute executed trade notionals, counting each chargeable fill once. It is not deposits, TVL, open interest or doubled again for both counterparties. Subscription contribution is excluded here to expose transaction economics.

| Scenario | Bloom gross at $10m monthly filled volume | At $100m | Volume to cover $40k fixed cost after illustrative 2 bp variable cost |
| --- | ---: | ---: | ---: |
| 1 — Lean | $5,000 | $50,000 | $133.33m |
| 2 — Balanced | $10,000 | $100,000 | $50.00m |
| 3 — Higher funding | $15,000 | $150,000 | $30.77m |

All costs above are invented sensitivity inputs: $40,000/month fixed cost plus 0.02% of volume in variable costs beyond the fee allocations. They are not an estimate of Bloom's real costs. For the balanced case, $100m volume yields $100k Bloom gross less $20k assumed variable and $40k fixed = $40k operating contribution before tax, capital charges and losses not included in those inputs. $10m yields $10k minus $2k minus $40k = negative $32k. Actual profitability is unknown until costs, discounts, demand, acquisition and support are measured.

Formula: contribution = volume × (Bloom fee rate − variable cost rate) + net subscription contribution − fixed costs. Break-even volume = (fixed costs − net subscription contribution) / (Bloom rate − variable rate), only when the denominator is positive. Never count the LP/creator/reinvestment shares as Bloom revenue.

## Competitive context checked today

Uniswap Labs describes Pools.trade's 0.25% LP-fee design, autocompounding and optional creator allocation; this is a reference, not a claim that Bloom's broader service can use its economics. The proposed 0.30% is above that advertised fee, so Bloom should not market it as cheapest. [Pools.trade](https://blog.uniswap.org/pools-trade-a-new-way-to-launch-on-robinhood-chain).

Pump's official page lists multiple fee components and additional costs by route/platform. Like-for-like comparisons require current full user cost rather than a single pool headline. [Pump fees](https://pump.fun/docs/fees). Neither source determines Bloom's optimal allocation.

## Boundary with leverage

Do not apply these spot launchpad percentages automatically to leveraged notional. Derivative fees need their own much lower notional-based comparison and must include venue fees, funding, any borrowing interest and liquidation costs. Fee scales that look small against notional can be large against posted margin.

## Validation still needed

Obtain cost ranges without purchasing access; confirm fee implementation and actual liquidity capital requirements; stress low activity and subscription conversion; compare routes at multiple trade sizes and splitting patterns; check who earns each fee and whether discounts erode the budget. Any binding provider agreement, spending, live collection or final fee commitment requires its appropriate approval. No paid research started.

## Owner status — comparison requested, 22 October 2026

The owner is positive about Scenario 2 but explicitly requests competitor comparison before final agreement. The numerical baseline remains unapproved. See [TRADING-TERMINAL-FEE-COMPARISON.md](TRADING-TERMINAL-FEE-COMPARISON.md); terminal charges, underlying market fees and derivatives charges must not be conflated.
