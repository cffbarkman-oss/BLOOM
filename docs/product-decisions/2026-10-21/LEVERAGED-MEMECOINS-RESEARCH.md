# Leveraged memecoins and unified collateral — initial investigation

22 October 2026. Research requested by owner; specific architecture, collateral eligibility, leverage limits and fee terms are NOT approved. Existing derivatives category approval remains intact. No contracts, accounts, trades, capital commitments, integrations, paid research or implementation.

## Owner proposal and precise interpretation

Users fund from supported chains, maintain one account, and receive risk-weighted collateral credit for eligible tokens or stablecoins. They can take long/short exposure without routinely selling their original holdings. The owner also wants broad international availability and an evaluation of retail and professional access; see LEVERAGE-ACCESS-REGIONS.md.

This describes multi-asset cross-margin at a minimum. Full portfolio margin additionally recognizes permitted offsets between positions through a portfolio risk model; simply discounting token values does not implement that model. Funding from multiple chains is a separate settlement problem. One visible account does not imply instantaneous, fungible collateral across chains or independent venues.

All tokens can remain visible in Bloom, but three lists must remain separate: discovery/spot coverage, eligible leveraged markets, and acceptable collateral. A token can qualify for the first or second and have zero collateral weight. Do not turn the owner's desire for broad access into credit against every displayed asset.

## Feasibility and alternatives

| Route | What Bloom operates | Opportunity | Exposure / limitation |
| --- | --- | --- | --- |
| A. Integrate existing qualified venues | Interface, routing, account/permission experience, research and eligible strategy automation | Access existing liquidity and risk infrastructure; potential disclosed execution fees | Venue/asset/collateral limits remain real; integration bugs and legal responsibilities remain. A unified display cannot fabricate shared margin across venues. |
| B. Deploy Bloom markets on an existing engine | Market selection, oracle and operational parameters in addition to the interface | More market flexibility and potential fee share | Direct responsibility for market design, pricing and operational failures; possible stake/slashing obligations and capital requirements. Not equivalent to simple routing. |
| C. Build a Bloom-native margin/lending/derivative system | Collateral accounting, markets, matching or LP counterparty model, liquidation, backstop and solvency | Maximum control over supported collateral and experience | Highest cost, audit burden, capital requirements, attack exposure and ongoing staffing. Revenue without loss modeling is not a viability case. |

Recommendation: investigate A first for launch, preserving the long-term unified-collateral vision. B/C require a separate capital-and-risk business case. This does not select a vendor or silently remove previously approved derivatives coverage. Establish which supported launch workflows can actually be provided before making release commitments.

Hyperliquid's current documentation demonstrates eligible-asset portfolio margin, borrowing caps and LTV-based credit, with liquidation covering assets in that account. It is evidence that the category exists, not proof that arbitrary Bloom assets/chains can be supported [1]. Its builder-code system allows a user-approved fee on routed fills [2]. HIP-3 deployers instead take responsibility for oracle/market definition and operation and face staking requirements [3]. The live pages supersede older cached search snippets; do not copy stale limits into Bloom's design.

## How unified collateral could work

1. User explicitly allocates assets to a margin account/subaccount, separate from unpledged wallets. Linking a wallet or owning a profile does not pledge all assets.
2. Verify token contract, chain, representation and settled ownership/control. Use qualified bridging, custody or collateral-transfer infrastructure only after review. Pending transfers provide no spendable collateral; count each economic asset once.
3. Evaluate amount × conservative current price × collateral factor, with size/concentration caps and reductions for bridge, issuer, volatility and liquidity risk. Stablecoins may receive the highest weights when their backing/redemption and liquidity justify it; they are not automatically worth $1 or risk-free.
4. Subtract debts, interest, funding/fees and existing commitments; treat unrealized P&L using validated rules. Compare remaining resources against initial and maintenance margin requirements. Cross-asset stress and correlation must be included; the simple weighted sum alone is insufficient.
5. Enforce withdrawable balances and monitor risk independently of the language model. In stress, collateral may be sold or positions closed. 'Without selling what you hold' can describe opening the trade, not a promise against forced liquidation later.

Illustration ONLY: $1,000 stablecoin at 95% weight plus $1,000 ETH at 70% weight gives $1,650 of preliminary weighted value before debt, commitments and margin requirements. This is neither a proposed rate schedule nor permission to borrow $1,650 or multiply it by any selected leverage. It assumes those assets are settled and eligible.

If preservation of the exact native asset is impossible with a chosen venue, disclose the need to transfer, wrap, borrow against it or convert it. Do not secretly sell a user's asset to fulfill the headline experience. Independent venue balances cannot offset each other's obligations unless an explicitly funded, enforceable credit/settlement arrangement exists.

## Market and collateral policy recommended for evaluation

- **Established liquid assets:** candidates for leveraged markets and, separately, capped collateral inclusion after liquidity/oracle/settlement review.
- **Liquid, established memecoins:** candidates for limited leveraged markets, initially isolated margin funded with stronger collateral. Recommend zero memecoin collateral weight initially; any later exception requires a separate stress-tested case.
- **Thin lowcaps, fresh launches and unreliable-price assets:** retain spot/discovery visibility but no leverage until qualified. Low nominal leverage does not solve an unliquidatable asset. A zero-to-one eligibility gate matters more than choosing 2x versus 5x.
- **Algorithmic, depegged or thin stablecoins; vulnerable wrappers:** do not grant the stablecoin top tier by name. Assess issuer, redemption, freeze, bridge and exit dependencies.
- **Issuer-controlled or Bloom-related collateral:** recommend exclusion initially because of control/conflict and correlated failure; changes require explicit review.

Qualification should use stressed executable depth, independent price sources, genuine participation, concentration/control risks, trading history, contract behavior, liquidation access and funding/borrow supply. Market cap alone is insufficient. Set per-market and per-account position/open-interest/collateral caps, increasing margin as exposure grows. Longs and shorts need independent stress scenarios; short squeezes can exceed a simple 100% downward-loss assumption.

Exact leverage numbers remain unselected. Limits depend on asset, position size, venue and jurisdiction. Every approved market needs realistic manual, AI and paper behavior. Explicit AI leverage permission does not override platform eligibility, legal or protocol limits.

## How Bloom or its users could be exploited

| Failure mechanism | Why a simple haircut is insufficient | Design response to test |
| --- | --- | --- |
| Inflated low-liquidity collateral | A marked price may far exceed what liquidators can sell for | Exclude weak collateral; conservative prices, concentration/supply caps, verified sources and stressed exit tests |
| Manipulated market/oracle or unrealized P&L | Apparent profits can become withdrawable credit before a reliable exit exists | Robust price inputs, conservative profit credit, exposure/withdrawal checks, divergence and stale-price controls |
| Collateral and long position crash together | Collateral protection disappears as the leveraged loss grows | Correlation stress, isolated lowcap margin, debt/collateral caps, enforceable reserves |
| Short squeeze, price gaps or failed liquidations | Positions can become insolvent before liquidation completes | Stressed open-interest limits, multiple liquidation paths, capitalized backstop and disclosed residual-loss rules |
| Reorg, bridge failure or duplicate credit | The same asset can appear available twice, or backing can vanish | Finality, reconciled single ledger, pending-state locks, wrapper/bridge limits and withdrawal reconciliation |
| Stale price, chain outage or depeg | Risk can change while prices or execution are unavailable | Stop new risk when integrity fails; preserve supported reductions; conservative valuation and tested outage procedures |
| Unauthorized signing or unsafe token behavior | Integration or token-level failures bypass economic assumptions | Scoped permissions, contract qualification, independent reviews, reconciled settlement and operational monitoring |

These are defensive threat classes, not an attack procedure. Aave documents multiple-source price feeds as one pricing safeguard [4]; this does not eliminate correlated-source manipulation. Hyperliquid documents order-book liquidation, backstop liquidations and auto-deleveraging [5,6]. The last mechanism can close profitable counterparties' positions, so a claim that 'the exchange stays solvent' must not be confused with every user being unaffected.

Define who absorbs losses: the borrower/position margin first under agreed terms, then any contracted backstop/insurance and final venue rules. A fee reserve is not comprehensive insurance. Do not promise negative-balance protection or protection of unrelated balances unless the legal, technical and capital arrangement supports it. Jurisdictional protection requirements may constrain the architecture.

## Could it be profitable for Bloom?

Potentially, particularly as a qualified integration, but current evidence cannot establish long-term profitability. Users may value hedging and capital efficiency; volume, conversion and retention are unmeasured. Funding payments normally transfer between market sides under venue rules, and borrow interest goes to capital providers; neither is automatically Bloom revenue. Deposits and open interest are also not revenue. Spot launchpad fees must not be applied automatically to leveraged notional.

Illustrative integrator model, not a selected fee: Bloom receives 0.01% (1 bp) of filled derivative notional. $10m/$100m/$1bn monthly volume yields $1k/$10k/$100k gross. Assume $40k/month fixed incremental cost plus 0.003% (0.3 bp) variable cost: break-even is approximately $571.43m/month before taxes and losses not included in those inputs. Subscription contribution could lower this; rebates, support, acquisition and losses could increase it. These assumptions are invented sensitivity inputs, not cost estimates or demand forecasts.

A $1m unrecovered loss would consume the gross fee revenue from $10bn notional at 1 bp. This illustrates why own-engine economics require expected credit losses, stress capital and tail-risk analysis, not just volume × fee. Integrating a venue reduces the need to operate its balance sheet only if agreements and architecture actually leave that exposure there; it does not remove all Bloom obligations or reputational/integration risk.

Fees on notional magnify relative to margin: at 10x leverage, a 0.01% fee each way on equal notionals consumes 0.2% of initial margin before venue fees, funding and price changes. Show this to the user. Do not design AI or marketing to increase leverage/turnover merely to meet break-even.

## Work required before selecting or launching

Compare qualified venues by jurisdictions, exact supported collateral/markets, custody/control, APIs, liquidity, fees, liquidation waterfall, audit/incident evidence, uptime and exit paths. Public docs alone do not establish readiness or reliability. Test paper stress cases including correlated crashes, price spikes, depegs, halted chains, missing prices and insolvent accounts. Independently review permission and solvency invariants before handling value. No live exploit testing or paid access is authorized here.

Remaining owner decisions: integration versus operated venue; access policy; eligible market/collateral philosophy; liability/capital appetite; and numerical risk/fee boundaries once evidence exists. Group these into one coherent leverage specification rather than many minor questions.

## Sources checked 22 October 2026

1. [Hyperliquid portfolio margin](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-margin)
2. [Builder codes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes)
3. [HIP-3 market-deployer responsibilities](https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-3-builder-deployed-perpetuals)
4. [Aave oracles](https://www.aave.com/docs/ecosystem/oracle)
5. [Liquidations](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/liquidations)
6. [Auto-deleveraging](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/auto-deleveraging)

These are primary protocol descriptions, not independent assurance or vendor selection.

## Subsequent model development — 22 October 2026

The owner endorsed the recommended direction and requested its development. See [LEVERAGE-INTEGRATION-MODEL.md](LEVERAGE-INTEGRATION-MODEL.md) for the proposed account/settlement model, two reference candidates, user flows, failure behavior and qualification gates. Neither provider is selected or qualified by this research.
