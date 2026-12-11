# Launch leveraged-market scope

Prepared and approved 22 October 2026. Status: Option 2 and its proposed boundaries approved. Owner response: “Choose option 2 with these boundaries”. Supplements [provider comparison](LEVERAGE-PROVIDER-COMPARISON.md), [approved optional exchange-account model](OPTIONAL-EXCHANGE-ACCOUNT-PROPOSAL.md) and [collateral direction](LAUNCH-COLLATERAL-OPTIONS.md). No market, token, numerical limit or implementation is approved here.

## Decision

Choose which market categories Bloom should seek to qualify for live leverage at launch. This is a product scope choice, not approval to enable every provider-listed contract. Funding chains, underlying exposure, settlement chain and collateral eligibility remain distinct. A SOL derivative on another venue does not establish native Solana settlement.

| Option | Launch planning scope | Benefits | Tradeoffs |
| --- | --- | --- | --- |
| 1. Majors and selected liquid established crypto assets | Evaluate BTC, ETH and SOL first, with other assets admitted individually | Focused execution/hedging proposition and fewer markets to qualify | Weaker connection to Bloom's memecoin audience |
| 2. Majors plus selected established memecoins | Option 1 plus an individually qualified memecoin list | Balances core hedging/trading with Bloom's starting audience | Requires market-specific monitoring and tighter constraints where evidence warrants |
| 3. Broader early-market coverage | Option 2 plus a limited, separately identified selection of newer/lower-cap markets passing enhanced checks | Earlier access and more differentiated discovery-to-trade flows | Harder price discovery, liquidation and capacity assessment; greater operational burden; no guarantee any such market qualifies |

Owner selected Option 2; the alternatives above are retained for decision history. Maintain a defined admission path for newer markets later without promising a date or waiting for an arbitrary age. Market history should demonstrate durable execution and pricing; age, market capitalization, trading volume or a familiar name alone is insufficient. No fixed count or age threshold is proposed. Do not add weak candidates to fill a quota.

## Three separate eligibility decisions

1. Discovery: users can still find tokens in search, wallets and the unfiltered catalog under the approved visibility model.
2. Leveraged market: Bloom may route exposure only through a qualified live contract, venue and eligible customer route.
3. Collateral: an asset must separately qualify before it can support debt or leveraged positions.

For example, an admitted memecoin market could be traded with approved stablecoin collateral while the memecoin itself remains ineligible collateral. Conversely, collateral eligibility does not create a corresponding perpetual contract. Leverage restrictions do not hide a token, prohibit otherwise eligible spot trading, or label the project fraudulent.

## Approved Option 2 boundaries

- Evaluate majors first and a selected established-memecoin tier alongside them. Treat BTC/ETH/SOL as research priorities, not final market approvals. Build the memecoin list from actual venue and market evidence.
- Support long and short exposure where independently qualified; neither direction nor unlimited capacity is assumed from a listing. Set limits by market, venue, direction and account size. Exact leverage, notional and concentration limits remain open.
- Use isolated margin as the proposed default for memecoin leverage, with its actual protection verified. Offer shared collateral only for explicitly eligible combinations and opted-in users. Do not assume that a UI account separation changes venue liquidation rules.
- Use the same underlying market admission standard for manual and AI trading. An AI may use eligible markets only within its mandate, approved strategies and additional execution checks. Manual availability is not automatic permission for every AI strategy; this does not require approval for each trade once an appropriate mandate is granted.
- Rank or subscription payment does not waive market/region eligibility or grant higher leverage by itself. Pricing and rewards remain separate decisions.
- Show fees, funding or borrowing costs, relevant liquidation mechanics, venue, evidence freshness and material restrictions before committing funds. A derivative price can differ from the spot token price.
- Preserve the token warning-sign, speculative-risk and missing-evidence labels across discovery routes. A market passing admission is not a guarantee of safety or profit.
- Maintain paper access where a credible simulation is possible. Show unavailable or approximate liquidity, funding and liquidation assumptions instead of implying realism where data is missing. Paper results do not qualify a live market by themselves.

## Admission evidence to require

Assess the exact contract and token identity; independent price inputs and manipulation exposure; executable bid/ask depth at intended entry and exit sizes; liquidity concentration and behavior during stress; supply/holder concentration and relevant token controls; funding/borrow dynamics; provider open-interest capacity; long/short availability; and liquidation, backstop, ADL and profit-settlement rules. Test small-account economics, including absolute collateral floors and fixed charges.

Assess correlated collateral and positions together. A user pledging a volatile asset while going long related memecoins can suffer collateral depreciation and position losses simultaneously. A lender haircut or a low leverage number alone does not solve inadequate exit liquidity or manipulated pricing.

Primary sources support the need for these checks: Hyperliquid distinguishes oracle and mark prices and uses the latter for margin and liquidations. GMX documents absolute collateral floors affecting small positions, best-effort protective-order execution and ADL that can reduce profitable positions. These mechanics are provider-specific; do not generalize their formulas across venues. [Price indices](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/robust-price-indices) · [GMX liquidations](https://docs.gmx.io/docs/trading/liquidations/) · [Hyperliquid ADL](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/auto-deleveraging)

## If conditions deteriorate

Propose stopping new exposure when price reliability, capacity or execution evidence fails and retaining risk-reducing routes when reliable and supported. Reassess resting increase orders and AI activity, explain restrictions and provide the provider's actual position/withdrawal status. Do not indiscriminately block exits, promise fills when reliable pricing is absent, or claim Bloom can override venue liquidations. Delisting and forced settlement may require provider-specific treatment.

## Relationship to the broader launch vision

The recommendation scopes leverage, not Bloom's overall research, wallets, spot trading, social coverage or multichain ambition. New launches can remain visible and support otherwise qualified services without receiving leverage immediately. Full AI autonomy remains available within approved and enforceable mandates.

Bloom does not manufacture a missing market with its own capital to meet this scope. Qualified external execution and financing remain the approved direction. If the recommended categories cannot be delivered for intended customers, return the precise scope/provider/timing tradeoff to the owner. No provider, route, asset list, numerical limit, launch promise, spending or coding is approved by this proposal.

## Owner approval — 22 October 2026

The owner approves majors plus selected established memecoin markets as the launch leverage planning scope, with individual admission rather than a forced market count; isolated margin as the default for memecoin leverage; shared collateral only for qualified combinations with explicit opt-in; market-specific limits; common market standards for manual and AI trading within approved mandates; and restrictions on new exposure when conditions deteriorate while retaining reliable risk-reducing routes where supported. Rank and payment do not override market eligibility.

Newer low-cap markets retain a later qualification path, without an automatic launch promise. Discovery, otherwise eligible spot trading, collateral admission and credible paper simulation remain separate. Exact assets, providers, numerical limits and live delivery remain unresolved. Approval does not authorize implementation, spending or provider contact.
