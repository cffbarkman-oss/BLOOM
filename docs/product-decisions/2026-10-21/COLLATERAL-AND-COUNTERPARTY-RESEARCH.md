# Bloom collateral expansion and counterparty research

22 October 2026. Owner-approved planning direction: selected stablecoins and majors plus a small set of established tokens and memecoins after repeated approval. The owner asks whether Bloom should take the other side of leveraged positions or use external providers. The owner has selected external execution and collateral financing first as the preferred launch approach. No token list, capital commitment, provider contract, spending or implementation approved.

## Conclusion

External trading infrastructure and commercial integration routes exist. The owner approved an external-first structure for further qualification in which Bloom earns disclosed service revenue and does not automatically fund trader profits, lend against unsupported collateral, seed a liquidity pool or guarantee a partner's losses. No provider has offered or agreed to Bloom's full collateral/market/region package. Public documentation establishes candidate mechanisms, not willingness to accept bespoke terms.

Safety and long-term profit cannot be guaranteed by established-token status, multiple reviews, conservative collateral discounts or external execution. Assess expected contribution under conservative assumptions, capital at risk and stress losses separately. Do not list an asset solely to increase trading revenue, promise principal protection, or base the business case on users losing.

## The two exposures must be separated

Trading exposure is the obligation to settle a user's profitable position and the risk of a position becoming insolvent after losses. Collateral financing exposure is the risk that pledged assets cannot be sold for enough to cover obligations. They may be borne by different entities.

A provider might accept a memecoin perpetual market but require stablecoin collateral. If Bloom accepts a different memecoin from the user and advances stablecoins itself, Bloom is still lending against that token. Routing the ensuing trade externally does not transfer that credit risk. Keeping the user's token requires verified direct acceptance by the venue or a separately qualified external lender. A conversion requires explicit consent and does not fulfill the same keep-the-token promise.

Simplified secured-loan example, not a perp margin formula: $1,000 of collateral supports a $250 advance. If the token gaps down 80% before liquidation, only $200 remains before liquidation costs, creating at least a $50 shortfall. A large collateral discount reduces risk but does not ensure repayment. Liquidity depth and manipulation resistance matter alongside price history.

## Operating models

| Model | Who bears market and collateral exposure | Bloom economics | Assessment |
| --- | --- | --- | --- |
| Bloom acts as unhedged principal or funds its own counterparty pool | Bloom's committed capital bears net trader PnL and relevant liquidation shortfalls | Fees plus uncertain trading/pool PnL, less funding, losses and operations | Not recommended for launch; requires capital, strong risk operations and creates an incentive conflict with trader outcomes |
| External venue or externally funded pool, with verified collateral funding | Other market participants, LP capital and venue loss mechanisms bear specified exposures; exact contracts govern residual obligations | Disclosed service fees or negotiated revenue share, less costs | Recommended research direction; does not eliminate integration, legal, security or provider risk |
| Bloom intermediates and hedges externally, or shares losses with a provider | Depends on executed hedge, custody, financing and guarantees; Bloom can retain gap, basis and default exposure | Potential spread/revenue share, minus hedging, financing, capital and residual loss costs | Possible later or as a separate decision; do not label it risk-free external routing |

An externally supplied pool is still a risk-taking pool. If Bloom seeds it, guarantees withdrawals, accepts first-loss obligations or signs broad indemnities, Bloom has taken capital exposure even if another party runs the software. Assess legal and actual economic loss allocation, not the provider label.

## Verified candidate mechanisms

### Hyperliquid

Hyperliquid documents user-approved builder fees on fills, enabling an interface revenue model. Its liquidation process first attempts execution through the order book and uses a liquidator vault associated with HLP as a backstop. These are external market/backstop mechanisms, not evidence of acceptance of Bloom's desired memecoin collateral list. [Builder fees](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes) · [Liquidations](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/liquidations)

Its auto-deleveraging mechanism can close profitable opposing positions when an account becomes insolvent. External routing can therefore affect user positions during a venue shortfall; it is not a guarantee of uninterrupted payouts or positions. [Auto-deleveraging](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/auto-deleveraging)

Evaluate precise collateral, market and small-account eligibility separately, preserving the limitations already identified in LAUNCH-COLLATERAL-OPTIONS.md. No newly approved token support is inferred.

### GMX

GMX documents LP-funded pools backing leveraged markets, with market-isolated pools and configurable exposure/PnL limits. Its SDK exposes market configuration, capacity and order workflows. This supports investigating existing external liquidity through an integrated Bloom interface; exact collateral eligibility, profit limits, chain settlement, interface compensation and regional access remain unresolved. [Liquidity structure](https://docs.gmx.io/docs/providing-liquidity/) · [Integration capabilities](https://docs.gmx.io/docs/sdk/v2/)

LP income includes fees but also exposure to market/trader PnL. Pool yield is not equivalent to a predictable service margin. Bloom participating as an LP would deliberately assume exposure and is not included in the external-first recommendation.

### Bybit as a centralized comparison

Bybit publishes an API broker program covering trading platforms and bots, derivatives support, rebates and KYC-based onboarding. Its unified account supports approved margin assets across cross/portfolio margin, while isolated margin requires the relevant settlement asset. This is evidence of a commercial brokerage route and multi-asset collateral design, not a verified shortlist of memecoins for Bloom. [API broker program](https://www.bybit.com/en/help-center/article/FAQ-API-Brokers-Program) · [Unified account](https://www.bybit.com/en/help-center/article/Unified-Trading-Account-Asset-Page?category=3012ff2c3c3f57d670)

The public supported-margin-assets link returned no readable asset table in this review. No individual memecoin acceptance or current haircut was established. A centralized exchange route also changes custody, onboarding and jurisdictional dependencies; it cannot be silently substituted for Bloom's assisted-recovery/user-control wallet model. Provider acceptance and any material product change require their own decision.

### 10x

Retain as a product reference. The previously reviewed terms include pool-linked payout restrictions and broad region exclusions. Public inspiration does not establish an API integration agreement, wholesale liquidity commitment or acceptable liability allocation. See TENX-LEVERAGE-REFERENCE-REVIEW.md; no provider contact occurred.

## Proposed repeated admission review for established tokens

The owner requires repeated approval. Recommend distinct evidence checks rather than repeating the same checklist or asking several models to agree:

1. Initial asset and route qualification: exact contract/representation, credible independent prices, holder concentration, contract/admin powers, executable liquidity and provider acceptance.
2. Independent challenge of the risk case: price gaps, disappearing liquidity, oracle manipulation, correlated collateral/positions, liquidation delays, venue failure and chain/bridge outages. Set initial exposure from plausible sale proceeds, not reported market cap or raw volume.
3. Pre-enablement revalidation and ongoing event-driven review: reconfirm current depth, pricing, concentration, lender/venue capacity and unchanged contractual exposure. Review again after material incidents or changes; prior approvals do not establish perpetual safety.

The procedure and numerical parameters are recommendations, not yet approved pilot rules. Give the extra collateral tier lower recognized value, smaller aggregate and account exposures and tighter concentration limits where evidence warrants it. A market may be acceptable to trade but unacceptable as collateral. Avoid simultaneously allowing a token to be inflated as collateral and leveraged in closely correlated positions without a tested limit.

Recommend isolating experimental established-token collateral in explicitly opted-in, limited pools/accounts where actual provider mechanics permit. Do not assume one profile provides segregation or allow experimental assets to drain otherwise protected collateral. This restriction proposal needs to be reconciled with the desired shared-collateral experience before selection.

No specific memecoin or other token is approved by this report. A token unable to pass the evidence and provider checks remains outside usable collateral; this does not hide it from research, wallets or otherwise eligible trading. If none qualifies, return the delivery gap to the owner rather than invent a safe list or silently remove the ambition.

## Economics and selection evidence

For an external route, model Bloom's service fees plus net subscriptions and agreed revenue share, less reward obligations where permitted, data/AI, infrastructure, support, compliance, financing borne by Bloom, capital costs and residual liabilities. Provider fee income, funding transfers and trader losses are not automatically Bloom income. Keep derivatives pricing separate from the proposed 0.60% spot fee.

For principal or liquidity provision, add hedge and funding costs, adverse selection, trader PnL, liquidation shortfalls, manipulation losses, capital requirements and the time funds are locked. An attractive average can conceal a loss larger than years of fees. Illustratively, a $1m loss takes $10bn of filled volume at a 0.01% gross interface fee to recover before any operating costs; this is not an adopted price or forecast.

Before a concrete provider recommendation, require evidence for: exact assets/markets/chains and customer eligibility; executable depth and open capacity; collateral custody and liquidity funding; losses borne in normal trades, price gaps, oracle failure and insolvency; payout caps, ADL and withdrawal restrictions; commercial economics; and whether Bloom provides any guarantee or first-loss capital. Record the responsible entity for each exposure. Neither audit reports nor reserves alone establish all of these.

Research can continue without accounts or spending. Commercial willingness to accept the bespoke package is unverified until providers respond through an explicitly authorized contact process. No external message was sent. The external-first selection authorizes further qualification, not contacts, contracts, deposits, provider selection or implementation.

## Subsequent provider comparison — 22 October 2026

See [LEVERAGE-PROVIDER-COMPARISON.md](LEVERAGE-PROVIDER-COMPARISON.md) for the completed public-evidence comparison, fee examples and qualification priorities. No reviewed provider is proven to satisfy the full package. Hyperliquid, GMX and Jupiter have distinct execution roles; Bybit is a conditional centralized route, and Kamino is a separate financing candidate. Drift is excluded from the current shortlist because its app displays a pause notice. 10x remains a reference.

The earlier statement that no memecoin collateral table could be read is superseded: subsequent browser inspection of Bybit Margin Specifications confirmed positive tiered collateral recognition for DOGE and SHIB. This is evidence about published provider settings, not Bloom token approval, safety, or customer eligibility. Exact assets, regions and contractual exposure remain unapproved. No implementation, provider contact or funded transaction occurred.
