# Bloom leverage provider comparison

Research date: 22 October 2026. Public evidence and product recommendations; no provider selected or implementation authorized. Read with [approved counterparty direction](COLLATERAL-AND-COUNTERPARTY-RESEARCH.md) and [collateral scope](LAUNCH-COLLATERAL-OPTIONS.md).

## Conclusion

No reviewed provider is proven to deliver Bloom's complete package: broad market access, small-account accessibility, isolated and optional shared collateral, selected established memecoins retained as collateral, multichain funding, user-controlled permissions, broad regional availability, and sustainable interface economics without Bloom underwriting losses.

Recommend qualifying Hyperliquid for execution, GMX for complementary pool-backed markets, and Jupiter for Solana major-asset positions. Keep Bybit as a conditional centralized route with unusually relevant collateral evidence. Investigate Kamino separately for externally funded borrowing. Exclude Drift from the current launch shortlist and retain 10x as a product reference. These are research priorities, not a decision to integrate all of them.

## Requirements and evidence standard

The owner approved external execution and financing first, both margin experiences, selected stablecoins/majors plus a small repeatedly reviewed established-token tier, and trader-first economics. No exact token, collateral percentage, leverage limit or venue has been approved. Trading an asset, depositing it, keeping it as collateral, borrowing against it, and withdrawing it on its native chain are separate capabilities.

This review verifies published documentation and selected public interfaces. It does not establish executable liquidity, account eligibility, private commercial terms, legal clearance, solvency, incident remediation or profitability. No funded tests, account creation, contacts or installations occurred. Pricing and collateral tables are snapshots, not launch promises.

## Candidate comparison

| Candidate | Useful role for Bloom | Main gap or tradeoff | Recommendation |
| --- | --- | --- | --- |
| Hyperliquid | Order-book perpetual execution and user-approved builder fees | Shared portfolio collateral has eligibility and asset restrictions; not universal small-account or memecoin collateral | Qualify for execution; assess shared collateral separately |
| GMX | Wallet-based, externally funded pool markets; SDK integration | Market-specific collateral/capacity; cross-portfolio collateral not verified; regional and commercial terms unresolved | Complementary execution candidate |
| Jupiter JLP perps | Solana-native major-asset positions with public integration documentation | Reviewed route covers SOL/BTC/ETH; arbitrary input tokens are converted, not retained as collateral | Solana majors candidate, not full memecoin solution |
| Bybit | Broker program plus isolated and multi-asset shared margin; positive DOGE/SHIB collateral evidence | Centralized custody, identity verification, regional/entity restrictions and account-specific eligibility | Conditional route requiring an explicit custody/product decision |
| Kamino Borrow | External Solana lending against accepted collateral | Separate loan and liquidation process; not a trading venue or unified margin across venues | Financing-only investigation |
| Drift | Historically relevant multi-asset margin design | Current app displays a pause notice; recovery work follows the April incident | Exclude pending fresh operational/security qualification |
| 10x | Reference for pooled collateral experience | Payout restrictions, broad exclusions and unverified integration/commercial availability | Reference only |

## Provider findings

### Hyperliquid

Portfolio-margin documentation lists USDC, USDT, HYPE and BTC, with asset-specific supply/borrow conditions. Eligibility requires master-account weighted volume above $5 million or account value above $10,000, and account value below $25 million. Supply/borrow caps also apply. This is not evidence that ordinary trading requires $10,000, or that ETH, SOL or established memecoins qualify as shared collateral. [Portfolio margin](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-margin)

Builder fees provide a documented interface revenue mechanism, subject to user approval. No builder funding or setup was performed. [Builder codes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes)

Liquidation uses market execution and a backstop vault; auto-deleveraging can affect opposing positions during insolvency. Bloom must disclose this possibility rather than promise uninterrupted profitable positions. [Liquidations](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/liquidations) · [ADL](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/auto-deleveraging)

The official interface terms, read in the browser, exclude the US, Ontario and sanctioned jurisdictions/persons and require compliance with applicable local law. Interface access is not a derivatives license for Bloom. [Terms](https://app.hyperliquid.xyz/terms)

### GMX

Detailed trading documentation describes direct markets on Arbitrum, Avalanche and MegaETH and GMX Account funding routes into Arbitrum. Funding from Ethereum, Base or BNB Chain does not prove native settlement or collateral retention on those chains. Marketing also mentions Solana; the relationship between that offering and the reviewed GMX SDK/routes remains unreconciled. [Trading overview](https://docs.gmx.io/docs/trading/overview/) · [SDK](https://docs.gmx.io/docs/sdk/v2/) · [Marketing site](https://gmx.io/)

Existing LP pools supply capital. Bloom would take additional exposure if it chose to become an LP. Pool limits and auto-deleveraging affect the experience; per-market absolute minimum collateral can particularly affect small positions. [Liquidity](https://docs.gmx.io/docs/providing-liquidity/) · [Liquidations](https://docs.gmx.io/docs/trading/liquidations/)

Referral terms materially affect recurring economics: standard affiliate rewards are tied to opening/closing fees, and a referral graduates after 12 months or $20,000 of affiliate rewards from that trader. Do not model lifetime recurring revenue without a separate agreement. Exact negotiated partner economics and regional clearance remain open. [Referrals](https://docs.gmx.io/docs/referrals/)

### Jupiter

The reviewed official integration guide identifies SOL, BTC and ETH markets and a $10 minimum collateral amount for new positions. Public API documentation exposes position workflows. Broader or beta products require separate qualification and are not inferred from the classic route. [Official guide](https://github.com/jup-ag/cli/blob/main/docs/perps.md) · [API specification](https://perps-api.jup.ag/v1/docs)

The live support FAQ states that supported SPL input tokens are swapped into the required collateral: the underlying asset for longs and USDC for shorts. Thus funding with a memecoin does not mean keeping it pledged. The FAQ also states that trader profits come from the JLP pool. Commercial integration revenue and regional eligibility remain unverified. [Support FAQ, Perps & JLP tab](https://support.jup.ag/)

### Bybit

The broker program covers API-based platforms and derivatives, with identity-verification requirements and conditional commercial rewards. Unified accounts distinguish isolated settlement-asset margin from approved cross/portfolio margin assets. This is an exchange-account route; it does not preserve the same custody model as the user's Bloom wallet. [Broker program](https://www.bybit.com/en/help-center/article/FAQ-API-Brokers-Program) · [Unified account](https://www.bybit.com/en/help-center/article/Unified-Trading-Account-Asset-Page?category=3012ff2c3c3f57d670)

New evidence supersedes the earlier inability to read the collateral table: browser inspection of Margin Specifications confirmed positive tiered collateral ratios for DOGE and SHIB. The displayed first tiers were 90%, with lower ratios at larger balances and eventual zero recognition. These are provider settings, not recommended Bloom values or proof of safety. Exact asset representation, account/entity/region eligibility, limits and withdrawal networks still require verification. Neither token is approved for Bloom by this finding. [Margin specifications](https://www.bybit.com/en/announcement-info/fullstock-leverage-uta/)

Global restrictions include the US, Canada, Singapore and other locations. A different regional entity's spot authorization must not be treated as derivatives access. [Restricted countries](https://www.bybit.com/en/help-center/article/Service-Restricted-Countries)

Insurance funds address specified liquidation shortfalls, but ADL can reduce opposing positions. Current rules include drawdown triggers, so ADL should not be described as possible only after the fund is entirely exhausted. [ADL](https://www.bybit.com/en/help-center/article/Auto-Deleveraging-ADL)

### Kamino as a separate lender

Kamino describes Solana borrowing markets with distinct collateral, debt, liquidity and risk settings. Cross mode combines assets within a borrowing position; it does not combine that position with an external perpetual account. The primary market lists SOL, wETH, tBTC, stablecoins and selected staking tokens. An Altcoins market exists, but this review did not verify a named memecoin reserve suitable for Bloom. [Markets](https://kamino.com/docs/products/borrow/markets)

Borrowing rates depend on reserve utilization; liquidation can begin when collateral health breaches the applicable threshold. A profitable trade elsewhere does not automatically protect this loan. Both positions may need closing, and transfer delays can matter. The exact borrowed token representation and venue funding route need validation. [Rates](https://kamino.com/docs/products/borrow/fees) · [Liquidations](https://kamino.com/docs/products/borrow/liquidations)

This is a possible way to preserve accepted holdings while borrowing trading funds externally. It is not verified as an integrated Bloom workflow. No new lending pool, Bloom guarantee, lender allocation or curation role is proposed as approved.

### Drift and 10x

Drift's app displayed a pause notice during browser inspection on the research date. Its October 1 recovery announcement concerns the April incident. Historical feature descriptions cannot establish current launch readiness. Any successor/relaunch needs a separate assessment of operating status, liabilities and security controls. [App](https://app.drift.trade/) · [Recovery announcement](https://www.drift.trade/updates/dfx-claim-and-redemptions)

10x terms include a single-position profit limit linked to pool value and possible deferred payment of excess realized profits; they exclude numerous major jurisdictions. This conflicts with treating it as an uncomplicated global provider. No API/broker agreement was established. [Terms](https://10x.gg/terms) · [Earlier review](TENX-LEVERAGE-REFERENCE-REVIEW.md)

## Comparable base trading fees

Illustration: a $1,000 notional entry and $1,000 notional exit. This is position value, not collateral. Excludes funding, interest, price impact, spread, network/bridge costs, liquidation, rebates, and any Bloom charge. A lower base rate does not prove lower total cost.

| Route | Published base charge per fill/action | Illustrative round trip |
| --- | --- | --- |
| Hyperliquid ordinary tier-zero perpetual taker | 0.045%; maker 0.015% | $0.90 taker |
| GMX ordinary crypto position changes | 0.04% when improving balance / 0.06% when worsening it | $0.80–$1.20 |
| Bybit standard VIP-zero perpetual taker | 0.055%; maker 0.020% | $1.10 taker |
| Jupiter reviewed JLP route | 0.06% open and close | $1.20 |

[Hyperliquid fees](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees) · [GMX fees](https://docs.gmx.io/docs/trading/fees/) · [Bybit fees](https://www.bybit.com/en/help-center/article/Trading-Fee-Structure) · [Jupiter fee FAQ](https://support.jup.ag/)

Hyperliquid deployer markets can differ. Bybit region and special market categories can differ. For small accounts, quote absolute minimums and all fixed costs, not just percentages. Exact small-order outcomes were not measured. Kamino interest would be an additional financing cost if used. Bloom's candidate spot fee must not be copied into leveraged trading automatically.

## Where the risk and money go

Under the proposed external-first design, traders commit margin; counterparties, external LPs or lenders supply the relevant external capital. Venue liquidation, insurance, backstop and loss-sharing rules govern residual exposures. External financing does not insure users against liquidation or provider failure. Bloom can still face operational, integration, contractual and legal exposure.

Keep the distinction between deposits from many chains and one economically shared collateral account. No reviewed route establishes native pledged collateral across all Bloom launch chains, including Robinhood Chain. An aggregate balance screen cannot make collateral on one venue secure a position on another. Transfers, conversion or a genuine cross-venue credit arrangement are required.

Bloom should earn disclosed service revenue with viable net economics after provider charges, permitted referral/cashback obligations, support, data and infrastructure. Rebate rates do not establish profitability. Do not select an inferior execution route for a larger commission. No requirement to maximize user turnover or losses follows from this comparison.

## Qualification work before a provider decision

1. Build an exact asset/market/chain matrix: contract, collateral representation, borrow asset, long/short market, settlement chain, eligibility and withdrawal route. Separate docs from executable quotes.
2. Compare representative small and large positions, short and long holding periods, entry/exit costs and capacity. Inspect stressed depth and liquidation routes. No funded tests until separately authorized.
3. Verify manual and delegated permissions: revocation, scoped access, reduce-only controls, partial exits, emergency handling and correct accounting. Public API availability alone is not a security review.
4. Verify user/region/entity access, custody and recovery, loss allocation, withdrawal restrictions, and whether any proposed agreement gives Bloom capital obligations. Provider legal terms and Bloom's own eligibility both matter.
5. Model net user cost and Bloom contribution margin, including referral expiration, support and operating costs. Resolve gaps explicitly with the owner before changing launch scope.

The next material product choice is whether an optional centralized, identity-verified leverage account is acceptable alongside Bloom's user-controlled wallet. Do not silently make that change to obtain broader collateral support. The recommended qualification shortlist itself does not approve a venue or token, or authorize provider contacts, contracts, spending or implementation.
