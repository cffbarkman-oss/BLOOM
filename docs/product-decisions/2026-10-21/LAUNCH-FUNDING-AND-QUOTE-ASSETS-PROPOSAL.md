# Launch funding and quote assets — owner decision proposal

23 October 2026. Owner approved Option 2: flexible qualified payments, verified USDC preference and reviewed native/major quote alternatives. No implementation, conversions, spending, accounts or deployments.

## Current status reconciliation — 23 October 2026

See the [consolidated launchpad readiness review](LAUNCHPAD-READINESS-REVIEW-2026-10-23.md) for current approval, provisional-setting and dependency status. Earlier alternatives, recommendations and dated pending references below are retained as history; they do not reopen a subsequently approved choice. This pointer does not finalize provisional numbers or authorize implementation.

## Approved basis

[Primary-market Option 2](MULTICHAIN-LIQUIDITY-AND-GRADUATION-PROPOSAL.md) is approved, including the distinction between cross-chain access and a separately funded local market. [Numerical Option 2](NUMERICAL-LAUNCH-SETTINGS-COMPARISON.md) is provisional: 1b global units, 80/20 allocation and $25k net pool quote in normalized illustration. The actual quote asset was not selected. Fast, warning-first creation, optional AI, eight-network qualification and full integrated milestone remain.

## Distinctions

Payment asset: what a user spends. Quote/reserve asset: what a particular curve/pool holds and uses to price the token. Gas asset: what the involved network requires for execution. These may differ. Conversion and bridging are real transactions with costs, permissions and potential partial outcomes, not a free internal currency exchange. No assumption that a network has a unique volatile native asset or that all gas is paid in ETH/SOL.

## Options

1. Stablecoin-only primary reserves: a small reviewed stablecoin quote list, with qualified conversion from other payment assets. Simplifies denomination and comparisons but disallows native-asset primary pairs even where creators prefer them. Not automatically feasible on every chain.
2. Stablecoin default plus reviewed native/major-asset alternatives, with flexible payments (recommended): prefer issuer-native USDC as the quick-launch quote where the exact deployment, route and pool qualify; let creators choose reviewed chain-appropriate alternatives such as SOL on Solana or ETH on Ethereum. Each launch fixes one primary quote asset before trading and keeps that asset through normal graduation. Payment assets can be broader through executable, approved conversion routes. Never infer universal USDC availability or silently substitute a bridged version.
3. Broad creator-selected quote catalog: additionally admit more stablecoins, major tokens and selected volatile tokens as reserves from the outset. More choice but more liquidity, depeg, transfer-behavior, manipulation and integration work. Not permission for an arbitrary illiquid token to become collateral/reserves just because it has a ticker. Specific assets and review criteria need definition.

## Approved Option 2 direction

- Quick-launch preference: verified issuer-native USDC where supported; otherwise show the reviewed available quote choices explicitly. If no quote qualifies for a target primary chain, it is an unresolved delivery gap, not permission to substitute a different chain or unapproved representation. Review exact contract, issuer/bridge, token mechanics, decimals, controls, liquidity, gas and migration pool compatibility.
- Creator can select a reviewed alternative before launch. Switching to a different quote after trading begins is a material migration requiring separately approved rules, not a cosmetic settings edit. No hidden basket or automatic reserve diversification. Secondary pools can use separately reviewed quotes with actual funding and disclosed conversion/price differences.
- Flexible payment: approved assets with usable routes, including suitable stablecoins and major liquid assets. Show actual spend, conversion, network/provider charges, expected receipt, enforceable minimums and timing. Additional assets need qualification; user-owned tokens are not universally convertible. Direct quote payment should avoid unnecessary conversion. All routes remain subject to existing user permissions and limits; no duplicate Bloom charge for internal legs of one trade.
- Only the actual quote asset finally received enters curve reserves and graduation accounting. Do not count a dollar estimate, in-flight bridge claim, unsupported receipt or different stablecoin at assumed parity as settled reserve. Any intermediary holding, expired quote, failure and return path must be specified and tested. Users may opt for supported output assets when selling; extra conversion needs disclosure and authorization, not a forced change from the earned quote.
- Gas/setup: show funding of required network costs, including remote gas where applicable. A qualified route may obtain gas from the chosen payment within explicit cost bounds, but this is not guaranteed universal gas abstraction or free sponsorship. Creator setup cost, optional initial purchase, quote liquidity and trading fees remain separately visible.
- Stablecoin reserves target a more stable unit of account, not risk-free cash. Show material peg deviations and actual estimated dollar value; issuer controls, bridge exposure and execution availability still matter. Depeg/incident response and thresholds remain to specify before live use; no automatic promise to halt all exits or convert user assets on an unapproved discretionary rule.

## Graduation units and numerical baseline

For a reviewed USDC primary quote, propose a fixed 25,000 USDC net amount entering the pool as the working counterpart of the provisional $25,000 illustration, plus separately reconciled migration funding. This is not guaranteed $25,000 of market value. Keep units explicit and do not change the fixed target simply because the dollar display changes. Initial/terminal curve prices become USDC per token under the provisional equations; depeg and incident treatment still need validation.

For a volatile quote, choose and publish a fixed amount in that asset before trading. Example only, not a current market price or recommended SOL threshold: at an assumed SOL price of $200, 125 SOL equals $25,000 initially. If SOL later trades at $100, the same 125 SOL equals $12,500; at $300 it equals $37,500. Do not move the target to 250 SOL or 83.333 SOL mid-curve to chase the original dollar amount. Recalibrate and disclose the full curve in quote units. The method for setting reviewed native-asset presets, including any reference pricing and refresh schedule for new launches, is still open. No oracle-dependent moving graduation target is selected.

Net capital and supply constraints remain: a separate cost budget or jointly recalibrated equations must preserve final curve/pool accounting. No particular fee, subsidy or creator charge is added. A direct-funded pool uses actual quote/token contributions and their ratio; it has no mandatory 25,000-unit graduation gate. Fees, bridge assets and gas need per-route accounting rather than assuming one quote covers everything.

## Read-only sources checked 23 October 2026

- [Circle's USDC address registry](https://developers.circle.com/stablecoins/usdc-contract-addresses) publishes mainnet/testnet deployments separately. Use it as a starting point for exact issuer deployment verification, not proof of Bloom route or pool support across all eight chains. Do not equate any token labelled USDC with issuer-native USDC.
- [Pump creation page](https://pump.fun/create) visibly offers SOL and USDC liquidity pair choices. This establishes a concrete native/stable pair UX reference, not an adopted fee schedule or claim about Bloom infrastructure.
- [LI.FI quote API](https://docs.li.fi/api-reference/get-a-quote-for-a-token-transfer) provides source/destination amounts, minimum output, fee and gas estimates. It supports explicit conversion-cost presentation conceptually. No live quote or route test was requested.

## Proposed decision and next major topic

Recommend Option 2: flexible qualified payments, USDC-first quote preference where verified, reviewed native/major alternatives and fixed launch-specific reserve denomination. Specific network-asset matrix, providers, incident rules, final numerical quote presets and implementation remain open. Next decide liquidity ownership and protection: who controls the primary LP position, how withdrawals and migration work, and how independently added liquidity is distinguished. This resolves the existing open core-liquidity protection requirement without creating a new micro-policy chain.


## Owner approval — 23 October 2026

The owner says “Choose Option 2 and discuss liquidity ownership”. Approve the proposed quote/payment distinction, verified USDC default where qualified, reviewed alternatives, fixed launch-specific quote denomination and conversion disclosures. The 25,000 USDC case remains a provisional modeling counterpart of the numerical baseline; no native-asset amount, live fee, provider or implementation is approved. [Liquidity ownership and protection](LIQUIDITY-OWNERSHIP-AND-PROTECTION-PROPOSAL.md) is pending.
