# Source and evidence register

Public primary documentation inspected on 23 October 2026. Documentation can change; pin exact versions and verify deployments before execution. These are not endorsements, audit findings or signed commercial terms. Numerical business scenarios and schedule estimates elsewhere are Bloom planning assumptions, not claims made by these sources.

| ID | Primary source | Specific use and limitation |
| --- | --- | --- |
| S01 | [Robinhood connection documentation](https://docs.robinhood.com/chain/connecting/) | Mainnet configuration, ETH gas and named RPC/archive providers; no endpoint state queried |
| S02 | [Arc connection documentation](https://docs.arc.io/arc/references/connect-to-arc) | Mainnet configuration and native-USDC denomination; no independent chain-health check |
| S03 | [Circle USDC contract registry](https://developers.circle.com/stablecoins/usdc-contract-addresses) | Issuer-listed native assets; inspected registry does not list BNB/Robinhood |
| S04 | [Circle CCTP supported chains](https://developers.circle.com/cctp/concepts/supported-chains-and-domains) | Asset/mode qualification; BNB USYC-only distinction; no live attestation/transfer |
| S05 | [Uniswap v4 deployments](https://developers.uniswap.org/docs/protocols/v4/deployments) | Listed EVM pool infrastructure; listing is not a Bloom curve, license clearance or route test |
| S06 | [LayerZero OFT reference](https://docs.layerzero.network/v2/concepts/technical-reference/oft-reference) | Token/adapters, precision and administrative design; not a configured Bloom token family |
| S07 | [LayerZero deployment reference](https://docs.layerzero.network/v2/deployments/deployed-contracts) | Network listings and need for exact endpoint/configuration verification; retrieved chain pages mostly rendered navigation, not full address records |
| S08 | [Wormhole NTT supported networks](https://wormhole.com/docs/products/token-transfers/native-token-transfers/reference/supported-networks/) | Eight mainnet listings and differing testnet availability; no program identity or transfer tested |
| S09 | [Raydium LaunchLab overview in official repository](https://github.com/raydium-io/raydium-docs-v1/blob/main/products/launchlab/overview.mdx) | Curve/CPMM candidate and unresolved inconsistency between mint-authority descriptions; not treated as definitive deployed behavior |
| S10 | [Meteora migration and liquidity](https://docs.meteora.ag/core-products/dbc/migration-and-liquidity) | Migration states, lock configurations and principal deductions; exact math/version still to validate |
| S11 | [Meteora DBC fee documentation](https://docs.meteora.ag/core-products/dbc/fees/overview) | Provider/partner fee compatibility; separate from Bloom referral/cashback design |
| S12 | [Privy chain support](https://docs.privy.io/wallets/overview/chains) | Wallet capability layers; policies/actions/support vary by chain and method |
| S13 | [0x supported chains and providers](https://docs.0x.org/docs/introduction/supported-chains) | Routing shortlist and chain identities; no quote, new-token or destination-call guarantee |
| S14 | [Privy pricing](https://www.privy.io/pricing) | Public wallet price anchors and FAQ assumptions; no commercial confirmation |
| S15 | [Helius pricing](https://www.helius.dev/pricing) | Solana RPC tier anchors; usage/capacity not measured |
| S16 | [Alchemy pricing](https://www.alchemy.com/pricing) | Compute-unit rate and throughput distinction; not an all-products quote |
| S17 | [Turnkey pricing](https://www.turnkey.com/pricing) | Alternative signature-cost comparison; headline/FAQ differences require clarification |
| S18 | [Wormhole NTT transfer flow](https://wormhole.com/docs/products/token-transfers/native-token-transfers/concepts/transfer-flow/) | Stage-dependent completion/cancellation and recovery design |
| S19 | [LI.FI quote API documentation](https://docs.li.fi/api-reference/get-a-quote-for-a-token-transfer) | Minimum receipt and fee/gas fields for the proposed route contract; API not called |
| S20 | [Alpaca Journals API](https://docs.alpaca.markets/us/docs/funding-via-journals) | Firm-to-user securities distribution precedent and non-final states; no Bloom qualification |
| S21 | [Pump charity integration disclosure](https://pump.fun/docs/charitycoins) | Processor-based creator-fee routing precedent; not legal advice or availability for Bloom |
| S22 | [Meteora launch configuration](https://docs.meteora.ag/core-products/dbc/launch-configurations) | Configurable template/quote/precision constraints; exact approved template not established |
| S23 | [Robinhood bridging](https://docs.robinhood.com/chain/bridging/) | Canonical versus fast partner-route distinction; timings are provider descriptions, not measured Bloom latency |
| S24 | [0x September 30 changelog](https://docs.0x.org/changelog/2026/9/30) | Arc native/ERC-20 interfaces and route terminology; cross-check with issuer documentation |

Additional LayerZero pages opened: [Robinhood](https://docs.layerzero.network/v2/deployments/chains/robinhood), [Arc](https://docs.layerzero.network/v2/deployments/chains/arc), [Solana](https://docs.layerzero.network/v2/deployments/chains/solana), [HyperEVM](https://docs.layerzero.network/v2/deployments/chains/hyperliquid), [Ink](https://docs.layerzero.network/v2/deployments/chains/ink). Their titles/navigation establish listings only in the retrieved text. Do not invent endpoint addresses or assume default paths are active.

## Retrieval and consistency limitations

- Some guessed documentation paths returned unavailable/404; official indexes or links supplied working replacements. No absence of capability was inferred from a failed URL.
- Circle describes Arc fast-source mode as not applicable when standard attestation is already fast; 0x uses a Circle Fast entry for Arc. Resolve exact request semantics before exposing a mode or estimating its cost. Do not conclude either documentation page proves a failed route.
- Raydium's inspected overview includes older mint-authority-at-graduation prose and a newer creation-time revocation statement. The precise current program behavior needs pinned source/deployment review.
- Privy pricing thresholds, transaction-volume treatment and PAYG base replacement need a written interpretation before budget commitment. Turnkey's headline and FAQ contain differing rate language; no lowest-price claim is made.
- Third-party projects surfaced in search were not used to certify network, contract or bridge capabilities. Competitor implementation claims do not establish Bloom compatibility.
- Source dates are inspection dates. No authenticated vendor dashboard, private contract, independently reproduced audit, mainnet state, funded quote or live performance measurement was accessed.

## Local product sources

The pack follows [the consolidated decision ledger](../LAUNCHPAD-READINESS-REVIEW-2026-10-23.md), [the numerical baseline](../NUMERICAL-LAUNCH-SETTINGS-COMPARISON.md), [creator economics](../CREATOR-REVENUE-AND-LAUNCH-COSTS-PROPOSAL.md), [protected liquidity](../LIQUIDITY-OWNERSHIP-AND-PROTECTION-PROPOSAL.md), [distribution mechanics](../CREATOR-REWARD-DISTRIBUTION-MECHANICS-PROPOSAL.md) and the linked approval trail. This is not a reconciliation of the original remote recovery package, old PRs or a current application implementation.
