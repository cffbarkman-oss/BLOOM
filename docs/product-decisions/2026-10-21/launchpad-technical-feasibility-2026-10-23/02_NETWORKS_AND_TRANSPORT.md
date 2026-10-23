# Network, asset and transport findings

## Coverage retained

Six EVM hosts remain bound to E1C/E1D for qualification: Robinhood, Ethereum, Base, BNB Smart Chain, Arc and Ink. Solana retains S1/S3M; HyperEVM retains H1C/H1D. Alternatives remain S2/S3R/R1. No path or chain is marked ready. The new HyperEVM v4 evidence is an additional comparison, not a replacement.

[NETWORK_BINDINGS.json](NETWORK_BINDINGS.json) records chain IDs and published v4 PoolManager/PositionManager addresses for all seven EVM networks. Earlier research did not find HyperEVM in this registry; current evidence supersedes that absence finding. [Official v4 registry](https://developers.uniswap.org/docs/protocols/v4/deployments).

## What was actually checked on chain

| Network | Evidence from this review | What it does not prove |
|---|---|---|
| Robinhood | RPC chain ID 4663; nonempty code at published v4 PoolManager, PositionManager and Router 2.1.2, at block `0x5b6d213` | Source match, upgrade/control graph, actual pool settings, routing quality or operational reliability |
| HyperEVM | RPC chain ID 999; code at HyperSwap V2 factory/router and v4 PoolManager/PositionManager, at block `0x2f04b78` | Matching audited release, correct selected fee, user-fund safety or source equivalence |
| Arc | Official mainnet RPC read returned HTTP 403 | Nothing about chain availability or absence of contracts; access failure is not a chain finding |
| Ethereum, Base, BNB, Ink | Current official registry bindings | No runtime or account-state qualification in this review |
| Solana | Pinned DBC and DAMM source inspection | No deployed program/source match or upgrade-authority attestation |

Raw observed code, block references and SHA-256 file fingerprints are preserved in the pack. Calls used the latest block returned by each endpoint and then pinned reads to that block. Block finality was not independently checked. One endpoint's response is observational evidence, not independent consensus verification. [Public RPC observations](CODE-PRESENCE-CHECKS.JSON), [access failures](RPC-ATTEMPTS.JSON).

## Quote assets cannot be generic dollar labels

| Network | Candidate evidence | Remaining work |
|---|---|---|
| Solana | Circle publishes native USDC mint `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` | Read mint decimals/authorities/token program and provider compatibility before binding |
| Ethereum | Circle native USDC `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48` | Exact account/state and spend/recovery behavior |
| Base | Circle native USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` | Same |
| HyperEVM | Circle native USDC `0xb88339CB7199b77E23DB6E890353E22632Ba630f` | Exact AMM support and routing, finality and liquidity |
| Ink | Circle native USDC `0x2D270e6886d130D724215A266106e6832161EAEd` | Same |
| Arc | Circle USDC interface `0x3600000000000000000000000000000000000000`; chain uses native USDC gas units | Bind which currency representation the pool uses; verify each interface's decimals; no implicit 18-to-6 conversion |
| Robinhood | Chain documentation publishes USDG and WETH; read-only calls returned 6 and 18 decimals respectively | Issuer/bridge/control/availability review; USDG is not approved as the default quote here |
| BNB | No native USDC entry in the inspected Circle mainnet list | Select and qualify a specific stablecoin or native quote; do not call a bridged token native USDC |

Circle's current address list does not include Robinhood either; absence from that list is not proof that no bridged USDC exists. [Circle address registry](https://developers.circle.com/stablecoins/usdc-contract-addresses). Robinhood documents [USDG/WETH addresses](https://docs.robinhood.com/chain/contracts/) and [ETH gas, chain ID and providers](https://docs.robinhood.com/chain/connecting/). Arc documents [18-decimal native gas USDC](https://docs.arc.io/arc/references/connect-to-arc). The actual Robinhood decimal responses are in [ROBINHOOD-ASSET-READS.JSON](ROBINHOOD-ASSET-READS.JSON).

**Implication:** preserve net-liquidity economics using an exact quote asset and fixed units per preset. Do not silently substitute USDG, bridged USDC or native ETH into a 25,000-USDC configuration. Quote-asset selection and issuer controls need review before final rates and launch costs can be validated.

## Transport fit

LayerZero lists mainnet endpoint pages for the eight intended networks. Wormhole's NTT matrix lists the eight mainnets too, but its Robinhood and HyperEVM rows do not offer equivalent public testnet coverage. These findings support further qualification, not a completed Bloom route. [LayerZero deployments](https://docs.layerzero.network/v2/deployments/deployed-contracts), [Wormhole NTT matrix](https://wormhole.com/docs/products/token-transfers/native-token-transfers/reference/supported-networks/).

The LayerZero chain-page retrievals did not expose enough endpoint/security-library addresses to bind a production configuration. No transport provider, peer set, verifier quorum, rate limit, finality policy or execution budget is selected. A supported chain is not a supported newly launched token, funded buy route, sell route or recovery service.

The canonical-lock plus remote-representation candidate fits the documented adapter concept. Shared decimals require floor/dust handling and integer-cap checks. One billion units fits a 64-bit amount with 6 or 9 token decimals; that arithmetic fact does not choose decimals or validate every conversion. Untransferred dust stays with the authorized owner, cannot earn rewards twice and is not silently swept. [OFT technical reference](https://docs.layerzero.network/v2/concepts/technical-reference/oft-reference).

Three separate services must be proven:

1. Move a token representation while preserving one economic supply and replay protection.
2. Fund a purchase on the primary chain with a qualified quote asset, then return the purchased representation.
3. Return a representation for sale and settle the correct proceeds on the requested chain.

Transport completion and trading completion are different events. A failed destination swap after a successful transfer must expose a recoverable balance/claim, not claim an atomic refund on the source chain. Limit signatures to authorized assets, recipients, deadlines and maximum costs. Resumption cannot execute both a refund and the original trade. Changing peers or verifier policy must not bypass accepted supply/custody protections.

The planned 56 directed remote/primary pairs and 112 curve/graduated phase cells remain acceptance coverage, with no passed cells. Canonical hub routing can share components; it does not remove the need to prove every advertised user journey. Missing public testnets requires a deliberately reviewed alternative validation environment later; it does not authorize production experiments now.
