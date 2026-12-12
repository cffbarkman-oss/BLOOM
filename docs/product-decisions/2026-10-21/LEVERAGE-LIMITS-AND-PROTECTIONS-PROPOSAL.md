# Leverage limits and protections

Prepared and approved 22 October 2026. Status: modified Option 3 approved, retaining the proposed protections. Start with each provider's permitted range, subject to legal requirements, Bloom's mandatory checks and adjustments for Bloom's particular trading experience. Read with [approved launch markets](LAUNCH-LEVERAGE-MARKETS-PROPOSAL.md) and [optional exchange accounts](OPTIONAL-EXCHANGE-ACCOUNT-PROPOSAL.md). No numerical launch limit, market or implementation is approved here.

## Options

| Option | Approach | Benefit | Limitation |
| --- | --- | --- | --- |
| 1. Simple fixed ceilings | A small number of market categories with fixed maximum leverage, plus exposure and execution checks | Predictable and easier to explain | Category settings can fit some markets poorly and react slowly to changed conditions |
| 2. Market-specific ceilings with adaptive restrictions | Evidence-based maximums per market/route; conditions can tighten them; users choose stricter limits | Fits liquidity, volatility, size, collateral and user constraints without routine per-trade approvals | Requires reliable inputs, transparent reasons and robust enforcement |
| 3. Provider ceilings with user-led controls | Expose the provider's permitted range, subject to legal eligibility and mandatory platform checks; users choose their own settings | Broadest range and fewer independent Bloom leverage parameters | A provider maximum may exceed what Bloom can justify for a particular user workflow or stressed market |

Owner selected modified Option 3, superseding the recommendation of Option 2. The original options above are retained for history. Provider-permitted ranges are the starting point, with legal eligibility, mandatory checks, experience-specific adjustments and user/mandate constraints applied. This does not adopt a separate default schedule of Bloom category ceilings. Rank and subscription do not increase leverage entitlement. Risk tolerance does not establish legal professional status.

## Approved approach and remaining numerical work

For a new order, start with the provider's actual permitted range for that market, account, margin mode and size, rather than a promotional maximum. Apply legal/customer restrictions, Bloom's mandatory checks and justified adjustments for its trading experience, plus any stricter user/mandate limits. Where multiple numerical constraints apply, the strictest governs. A missing reliable limit or unreliable account state is not unlimited permission. Bloom should decline new exposure until the relevant state can be established.

Adjust the available provider range or position size when evidence about Bloom's workflow requires it. Liquidity, price reliability, volatility, collateral correlation and aggregate exposure matter. Larger positions may need lower leverage because exits have greater market impact. Do not impose an unapproved fixed major-versus-memecoin schedule merely because it was part of the earlier recommendation; apply the approved market-specific qualification and protections. Exact adjustment criteria, leverage values and exposure thresholds remain open.

Automatic relaxation must stay within a previously approved maximum and verified policy; it must never silently increase an existing position, alter the user's setting or expand an AI mandate. Tightening availability for new orders is separate from changing margin requirements or liquidating existing positions. Explain provider-driven changes and apply only authorized, feasible responses to existing positions; do not promise grandfathering against venue rules.

## Position sizing and loss planning

Measure at least position notional, posted/pledged collateral, aggregate exposure and concentrations, plus estimated loss under ordinary and stressed moves. Gross exposure must remain visible even if an apparent hedge makes net exposure small; basis, funding and liquidation can differ across markets and venues.

Illustrative linear position with stable-value collateral: $100 margin at 2x, 5x and 10x creates $200, $500 and $1,000 exposure. A 5% adverse underlying move produces approximately $10, $25 and $50 loss before costs. These are arithmetic examples, not proposed launch ceilings or liquidation predictions. Inverse contracts and volatile collateral require different calculations.

Offer sizing from a planned loss and exit level. Example: $10 planned loss at a 2% adverse move implies at most $500 notional before fees and slippage; costs reduce the size affordable within that estimate. A stop plan is not a guaranteed loss cap. Show liquidation estimates using actual venue rules, not simply 1/leverage.

## Manual trading protections

- Show position exposure, margin mode, collateral at risk, estimated liquidation level, relevant fees/funding and account effects before commitment. Keep detailed evidence inspectable without repeated interruptions to ordinary valid orders.
- Provide editable stops, take profits, partial exits, reduce-only orders and alerts where the provider supports their actual behavior. Do not require one universal stop distance across strategies; make absence of a protective order visible.
- Enforce qualified market, venue and aggregate exposure limits independently of optional user alerts. Check price freshness, execution capacity and user slippage tolerances; unreliable execution is not made acceptable by a warning click.
- Preserve approved isolated margin by default for memecoin leverage. Shared collateral and any automatic margin top-up need explicit, bounded authorization; no silent use of unrelated wallet funds.
- Keep pause, cancel-orders and close-positions distinct. Disclose local-only versus venue-resident protection and outage dependencies. Confirm submitted orders and reconcile uncertain outcomes before retrying to avoid duplicate exposure.

## Autonomous AI protections

Use the same platform/market ceilings as manual trading plus the specific mandate's stricter controls. Broad autonomy and strategy reallocation remain approved within that envelope; individual trades do not require routine confirmation.

Before activation, require defined capital, eligible venues/markets, leverage/exposure limits, concentration constraints and loss-response rules. Calculate loss/drawdown triggers with an explicit equity baseline that handles deposits/withdrawals, realized and unrealized PnL, funding and fees. Exact values and windows remain open.

When an approved loss or uncertainty trigger is reached, stop new exposure, cancel risk-increasing orders where possible, notify the user and follow the preauthorized reduction/exit plan. Do not unconditionally liquidate a coherent hedge or collateral position without accounting for resulting risk. Protective action may fail or fill worse than expected; triggers are operational controls, not insured maximum losses. AI cannot waive limits, enlarge its own capital allocation, silently add collateral or resume after a hard pause without the mandate's explicit restart conditions. Use deterministic enforcement outside the model.

## Source grounding and regional constraints

Hyperliquid documents asset-dependent maximum leverage and distinct cross/isolated margin behavior. Actual margin calculations and account modes must be verified for each route. [Margining](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margining)

GMX documents moving liquidation levels as fees accrue, absolute collateral floors affecting small positions, and best-effort protective orders. Stops may fail to execute before liquidation; profitable positions can also be reduced by ADL. These are reasons to model actual mechanics, not universal formulas for all providers. [Liquidations](https://docs.gmx.io/docs/trading/liquidations/)

ESMA's 24 February 2026 statement warns that perpetual derivatives may fall under national CFD intervention measures. Applicable requirements can include leverage restrictions, margin close-out, negative balance protection, appropriateness assessment and restrictions on monetary/non-monetary benefits. Product, entity and customer eligibility require jurisdiction-specific verification. Do not assume spot cashback/referrals can be copied to these products, or imply that a user waiver permits exceeding a legal restriction. No universal EU or global leverage number is established by this proposal. [ESMA statement](https://www.esma.europa.eu/press-news/esma-news/esma-reminds-firms-their-obligations-under-cfd-product-intervention-measures)

Negative balance protection is a separate contractual/regulatory feature. Do not infer it from isolated margin, stop losses or external execution. Verify who bears deficits and any Bloom obligations before offering the route. Bloom has not approved funding a guarantee.

## Numerical work before launch

Verify provider ranges and set any Bloom-specific adjustments only after qualifying market/venue/region combinations. Test representative small and larger positions, stressed depth, price gaps, collateral correlation, funding changes, execution latency, outage/revocation behavior, and provider loss allocation. Determine how much exposure can actually be exited and whether charges make small positions unsuitable. Paper/backtest results alone do not establish live reliability. No spending or funded testing is authorized by this approval.

Owner choice here approves a policy approach and boundaries only. Exact leverage multiples, position sizes, loss thresholds, concentration caps, alerts, restart conditions and launch configurations remain unselected. No implementation, contact or external account mutation occurred.

## Owner approval — modified Option 3, 22 October 2026

The owner selects each provider's permitted leverage range, subject to legal requirements, Bloom's mandatory checks and adjustments to Bloom's particular trading experience, while retaining the proposed protections. This is modified Option 3, not approval of the previously recommended Option 2.

Retained protections include exposure and loss planning; inspectable costs, collateral and liquidation estimates; supported editable exit controls; execution-quality checks; isolated memecoin margin by default; explicit shared-collateral and bounded top-up consent; distinct pause/cancel/close actions; and AI autonomy within externally enforced mandates and preauthorized loss-response plans. No existing position, user setting or AI mandate is silently expanded when a higher range becomes available. Stop orders and loss triggers are not guarantees. Exact providers, ranges and adjustment rules remain open; no implementation or spending authorized.
