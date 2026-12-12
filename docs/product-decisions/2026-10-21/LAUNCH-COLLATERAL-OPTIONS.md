# Bloom launch collateral options

22 October 2026. Owner selected Option 2 with an addition: a small set of established tokens and memecoins may also be collateral candidates after repeated approval. The owner requires research into safety and long-term profitability and whether Bloom or external providers should bear trading exposure. This is an approved planning direction, not evidence of guaranteed safety/profit, an approved token list, selected provider or implementation authorization. Both margin experiences remain in scope. The original options below are retained for comparison.

## The decision

Which assets may users explicitly pledge to support leveraged positions? This is independent of which tokens they can discover, hold, trade spot or trade through an admitted leveraged market. A coin can be tradable without being acceptable collateral. Funding source chain, actual collateral asset representation and settlement venue are separate facts.

## Options

| Option | Collateral scope | Benefit | Main tradeoff |
| --- | --- | --- | --- |
| 1 — Selected stablecoins | Approved stablecoins and exact supported chain representations | Simplest portfolio valuation and least collateral price volatility of the three designs | Users holding majors may need a separately authorized conversion to participate; only partially delivers the keep-your-holdings ambition |
| 2 — Selected stablecoins and liquid major assets | A small approved stablecoin list plus individually qualified major assets | Supports keeping eligible holdings while limiting collateral complexity | Asset and position prices can fall together; provider support, weights and concentration controls matter |
| 3 — Broader token collateral | Option 2 plus individually admitted established memecoins and other volatile tokens | Closest to a broad 10x-style experience | Harder to value and liquidate in stress; more exposure to manipulated prices, concentrated holdings and correlated falls |

Current owner choice: Option 2 plus a limited, repeatedly reviewed established-token/memecoin collateral tier. The original Option 2 recommendation below is supplemented by this addition. Option 3 would still require a controlled list, not permission to pledge every token visible in Bloom. Larger collateral choice is not evidence of stronger borrowing capacity.

## Recommended Option 2 package

Use USDC as the first stablecoin candidate to evaluate, with USDT or other stablecoins separately evaluated where appropriate. Neither the stablecoin label nor a nominal dollar peg establishes safety: examine redemption, backing, issuer/freezing risks, depegs, liquidity and the exact token representation.

Evaluate ETH, SOL and BTC exposure as major-asset candidates; these are research priorities, not promises that all three can qualify on every venue at launch. Native BTC, wrapped BTC and a venue-issued BTC balance are distinct arrangements. Staked, restaked, LP, synthetic and yield-bearing representations do not inherit the underlying asset's approval.

Keep new or thin memecoins, Bloom's own token, LP tokens and unreviewed wrappers outside launch collateral eligibility under this option. Existing memecoins can still be admitted as leveraged trading markets backed by stronger collateral. A few established tokens and memecoins are now part of the launch collateral planning target, subject to repeated admission review and verified delivery. Other broader collateral remains for later evaluation. No token has qualified through this discussion.

For isolated memecoin positions, recommend approved stablecoins as the default backing. A qualified major asset may be offered as a separate choice only where its volatility, liquidation and isolation behavior are verified for that market. Isolated means only the explicitly assigned collateral backs the position under verified venue/account rules; a UI label alone does not establish that separation.

For shared collateral, let the user opt in and choose which approved assets and quantities support the account. Show how both position losses and collateral depreciation affect the account. Do not pledge an entire Bloom profile by default or sweep unrelated wallets to rescue a position. No double counting collateral across venues, positions or AI mandates.

A user holding ETH who wants leveraged exposure to an admitted memecoin could either explicitly convert an amount to stablecoins and assign it to an isolated position, or retain and pledge supported ETH through a qualified shared-collateral route. The latter adds ETH price exposure to the position's risk. Conversion and bridging require an explicit preview; unsupported ETH must not be silently sold under a promise to preserve it.

## Asset admission and user protection

Evaluate each asset plus representation plus venue using executable liquidation depth at stress sizes, reliable independent prices, market concentration, correlations, chain/bridge/custody exposure, available borrowing and venue support. Reduce recognized collateral value as risk rises; a discount alone does not make an illiquid token acceptable. Set individual and aggregate exposure limits before lending against a market that can be manipulated.

Qualify each collateral/position combination. Holding SOL as collateral while taking long exposure to Solana memecoins can worsen losses during a shared market fall; a generic major-asset label does not resolve that correlation. Test stablecoin depegs and simultaneous provider/bridge outages as well as ordinary price volatility.

Collateral rules apply to manual and AI users. AI may allocate only explicitly pledged, eligible assets within the approved mandate and enforceable platform/venue limits. A mandate can authorize protective actions but cannot override a venue liquidation. Paid status and community rank do not waive asset admission, account eligibility or margin requirements.

If a collateral asset becomes ineligible, distinguish stopping new risk from treatment of existing positions. Explain provider-driven margin changes and potential liquidation; do not promise indefinite grandfathering. Numerical weights, buffers, concentration caps, margin calls and transition timing remain separate risk-model decisions.

## Current provider evidence and launch implications

Hyperliquid documents eligible-asset portfolio margin with collateral LTVs, borrowing caps and account eligibility. Its current page requires a master account with more than $5 million weighted volume or more than $10,000 account value, plus an upper account-value condition. This makes it an unproven fit for universal small-account access. A shared-collateral feature existing at one venue does not mean every Bloom user can access it. [Hyperliquid portfolio margin](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-margin)

GMX documents selected Ethereum, Base and BNB source-chain funding into its Arbitrum GMX Account, with a specific supported-asset matrix. Depositing an asset into an account is not proof that it backs all positions without conversion or supports portfolio-wide cross-margin. The documentation does not establish the full Solana/Robinhood funding ambition. [GMX trading overview](https://docs.gmx.io/docs/trading/overview/)

10x describes shared, risk-weighted collateral for listed tokens from supported chains. That is product inspiration, not evidence of unrestricted asset support or an approved integration. Its material commercial terms remain documented in TENX-LEVERAGE-REFERENCE-REVIEW.md. [10x](https://10x.gg/)

These observations support researching multiple routes. They do not establish which provider should be selected. If no route delivers the selected launch target for intended users, present the exact gap and a choice to change provider, phase coverage or change timing. Do not quietly relabel stablecoin-only support as fulfillment of selected-major shared collateral.

## What owner selection would authorize

The owner has approved Option 2 with the established-token/memecoin addition for launch planning. Safety and economic feasibility remain to be demonstrated; they cannot be guaranteed. Exact stablecoins/majors/representations, provider and regional availability, minimum account sizes, collateral weights and leverage limits remain unselected. No deposit, live experiment, spending, implementation or new chain commitment follows from this planning choice.

## Collateral addition and counterparty research

See [COLLATERAL-AND-COUNTERPARTY-RESEARCH.md](COLLATERAL-AND-COUNTERPARTY-RESEARCH.md). Asset admission and counterparty selection are separate: an external venue accepting a leveraged market does not establish that it accepts the pledged memecoin, finances it, or releases Bloom from contractual loss obligations. The owner has selected external execution with genuinely external collateral financing as the preferred launch approach; providers and specific collateral routes remain to be qualified.
