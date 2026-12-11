# Launch funding assets — network shortlist

23 October 2026. Candidate A is now owner-approved as a provisional qualification target. The funding shortlist below is a recommendation awaiting owner selection. Existing flexible-payment/USDC-preference Option 2 remains approved. No implementation or spending authorized.

## Candidate A approval

Owner: “Choose Candidate A and compare funding assets”. For Solana DBC qualification, this selects 11% native timed LP lock for 25 hours from migration, with 89% initially native-unlocked but controller-protected. All liquidity remains protected against private withdrawal, including after expiry. Expiry permits only an otherwise qualified migration; it neither initiates migration nor releases funds to an administrator. Partial movement of the 89% is not automatically approved. Other networks do not inherit unnecessary native locks.

The [historical configuration comparison](LIQUIDITY-LOCK-CONFIGURATION-COMPARISON.md) and its offline results remain unchanged. Their pending-selection fields describe the earlier snapshot. This approval does not establish provider acceptance, deployment compatibility, security qualification or implementation authorization.

## Scope and recommendation

Keep the [approved funding model](LAUNCH-FUNDING-AND-QUOTE-ASSETS-PROPOSAL.md). Distinguish the asset a creator or buyer pays, the exact asset a launch holds as reserves and later contributes to its pool, and the network gas asset. Broad payment support does not require broad reserve support.

Recommend Option 2 below: issuer-native USDC where documented and qualified, USDG as the Robinhood stablecoin candidate, and a separately qualified BNB stablecoin. Preserve reviewed native/major quote alternatives chosen before launch. All eight networks and both curve-to-pool and direct-funded-pool paths remain required; unresolved bindings are qualification work, not silent scope cuts.

| Network | Preferred stable quote candidate | Native/major alternative to qualify | Core payment candidates |
| --- | --- | --- | --- |
| Solana | Circle-issued USDC | SOL through the provider-required native/wrapped interface | USDC, SOL |
| Robinhood Chain | USDG | ETH/WETH | USDG, ETH |
| Ethereum | Circle-issued USDC | ETH/WETH | USDC, ETH |
| Base | Circle-issued USDC | ETH/WETH | USDC, ETH |
| BNB Smart Chain | Unselected: compare USD1 and explicitly identified bridged/pegged stablecoin alternatives | BNB/WBNB | Selected stablecoin, BNB |
| HyperEVM | Circle-issued USDC | HYPE/qualified wrapped interface | USDC, HYPE |
| Arc | Circle-issued USDC | No separate volatile native alternative proposed | USDC |
| Ink | Circle-issued USDC | ETH/WETH | USDC, ETH |

Payment candidates require exact contracts and executable routes. Additional approved payment tokens may be converted; this table is the core shortlist, not a claim that all other holdings disappear or become untradeable. Asset visibility/search rules remain unchanged. Gas and wrapping support must be verified per provider; the asset labels are not executable configurations.

## What the source evidence establishes

[Circle's issuer registry](https://developers.circle.com/stablecoins/usdc-contract-addresses) lists native USDC for Solana, Ethereum, Base, HyperEVM, Arc and Ink. It does not list Robinhood Chain or BNB Smart Chain. This does not imply that bridged representations cannot exist there. Record network and exact contract, never admit a token merely because its symbol is USDC.

[Robinhood's contract registry](https://docs.robinhood.com/chain/contracts/) lists USDG and WETH. The indexed [Paxos mainnet registry](https://docs.paxos.com/guides/stablecoin/usdg/mainnet) corroborated the USDG address, but a fresh full-page request returned 403. The prior technical pack's read-only decimals/code evidence remains dated evidence; no additional chain calls were made in this comparison. USDG is a qualification candidate, not a selected provider or guaranteed stable asset.

USD1 is a concrete BNB stablecoin candidate: the indexed official [USD1 reserve dashboard](https://por.worldlibertyfinancial.com/) included BNB supply. Its fresh rendered text did not expose populated supply rows. The [official USD1 page](https://worldlibertyfinancial.com/usd1) links reserve reports, multichain and bridge products; [published contracts](https://github.com/worldliberty/usd1-smart-contracts) provide source material. None proves route depth, complete current reserve coverage or Bloom suitability. Exact BNB issuer/deployment binding and permission review remain incomplete. Keep the BNB quote unselected; do not invent a definitive USD1 address from third-party search results or silently substitute Binance-pegged USDT/USDC as issuer-native. Tether's supported-protocol page listing BNB alone is insufficient: the BNB section inspected listed XAUt, not a verified USDt deployment.

[Circle CCTP's chain/token matrix](https://developers.circle.com/cctp/concepts/supported-chains-and-domains) supports USDC on the six listed USDC networks. BNB's listed support is USYC only, not USDC; Robinhood is absent. Therefore one universal CCTP route cannot fund all eight launch networks. Conversion to USDG or a BNB quote needs separate route qualification; a stablecoin-to-stablecoin conversion is not automatically one-for-one.

[Arc's first-party wallet guide](https://www.arc.io/blog/supporting-arc-in-wallets-one-balance-usdc-fees-and-complete-history) describes one USDC balance with an 18-decimal native interface and a 6-decimal ERC-20 interface. Do not sum them. Gas consumes the same asset, so reserve enough separately from committed launch funds. Native and ERC-20 event handling must follow current documentation; stale indexed descriptions of a single unified emitter are not sufficient implementation evidence.

## Exact identity shortlist

Published addresses are discovery bindings, not live-enabled integrations. Reverify source, chain, code, decimals, issuer controls and provider compatibility before use.

| Network | Asset | Published binding |
| --- | --- | --- |
| Solana | USDC | EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v |
| Ethereum | USDC | 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48 |
| Base | USDC | 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 |
| HyperEVM | USDC | 0xb88339CB7199b77E23DB6E890353E22632Ba630f |
| Arc | USDC ERC-20 interface | 0x3600000000000000000000000000000000000000 |
| Ink | USDC | 0x2D270e6886d130D724215A266106e6832161EAEd |
| Robinhood Chain | USDG | 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168 |
| Robinhood Chain | WETH | 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73 |
| BNB Smart Chain | Stable quote | Pending qualified selection and exact issuer/deployment binding |

## Economic comparison

- Exact quote already on the launch chain avoids a conversion or bridge step. It still incurs applicable execution, setup and trading costs. This is structurally simpler, not a measured universal cheapest-route claim.
- A local native asset can be convenient for users already holding it. If selected as reserves, its changing dollar price changes the dollar value of graduation and liquidity. If used only for payment, conversion settles into the already chosen quote.
- A stable quote simplifies units and comparison but retains issuer, freeze, redemption and depeg exposure. Bridged/pegged representations add their own custody or bridge assumptions. Dollar labels are not interchangeable guarantees.
- Cross-chain payment can reduce manual steps but adds route fees, slippage, settlement and recovery dependencies. Compare net quote received and total cost, not an advertised bridge fee in isolation. No conversion fee is fixed or benchmarked in this review.
- A broad arbitrary reserve menu fragments liquidity, adds oracle/decimal/transfer-behavior complexity and makes equivalent presets harder to validate. Broad payments can still be supported without this reserve expansion.

For example, a creator holding SOL may fund a USDC-quoted Solana launch through an approved conversion. The reserves hold received USDC, not the estimated dollar value of the SOL. A user holding Base USDC funding a Robinhood USDG launch needs a qualified transfer/conversion path; neither a price estimate nor funds in transit count as USDG reserves.

## Preserve approved accounting and control boundaries

The provisional 25,000 USDC net-pool model remains USDC-denominated. It is neither guaranteed USD value nor a creator's required upfront deposit for a curve launch. A direct-funded pool uses its explicitly funded amounts and does not inherit a mandatory 25,000 target. USDG, another stablecoin or native-asset presets need explicit denomination and fee-inclusive recalculation; no automatic target or parity assumption is approved here.

Fix the quote before launch and preserve it through ordinary graduation. Different secondary-pool quotes need their own funded amounts and review. No hidden reserve basket, discretionary conversion of protected reserves, or unilateral post-launch quote change. Creator setup costs, optional purchases, liquidity and network fees remain separately visible. No duplicate Bloom fee on internal conversion legs. Extra conversions/signing must remain within the user's approved action and cost limits. User risk filters and permission boundaries remain applicable.

## The owner choice

These are refinements to the already-approved broad funding model, not a reopening of it.

1. **USDC with native-asset exceptions:** qualify USDC on six networks, ETH/WETH for Robinhood and BNB/WBNB for BNB. Fewer stablecoin issuers, but the two exceptions have volatile reserve values and require different numerical presets. This changes the preferred exception quotes, not payment flexibility.
2. **Stablecoin-first network shortlist — recommended:** USDC on six networks; qualify USDG on Robinhood; compare USD1 and exact bridged/pegged alternatives for BNB before choosing its stable quote. Reviewed SOL/ETH/BNB/HYPE alternatives remain available before launch. Better common accounting while avoiding a false universal-USDC assumption. BNB selection, issuer controls, economic settings and executable routes stay open.
3. **Broader quote choice from the first release:** qualify multiple stablecoins and native/major assets per network as equally prominent reserve choices. Most creator flexibility, with more fragmented liquidity, validation work and user choices. Still a bounded reviewed list, never any arbitrary token as reserves.

Approve Option 2 as a shortlist for qualification, not proof of production availability. Recommended next grouped decision: funding execution and recovery, covering quotes, cost limits, cross-chain delays, partial completion, refunds and issuer/route incidents together. Then consolidate remaining implementation-readiness dependencies rather than branching into repeated small policy decisions.

## Verification and preservation limits

This review used public documentation and local planning files, with no provider accounts, paid APIs, SDK installation, transactions, product implementation or AstraSol/CONTROL access. Prior packs remain unchanged. The comparison and approval entry are mirrored locally; this does not establish a remote Git commit. See the accompanying validation file for preservation checks.
