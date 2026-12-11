# Network and provider feasibility

23 October 2026. All capabilities below are documentation-level evidence or explicitly named gaps. Sources are defined in [the source register](07_SOURCES.md). No mainnet compatibility certificate is implied.

## Qualification standard

Track each capability through: **documented → exact deployment/configuration inspected → representative integration tested → independently reviewed → production-qualified**. Only the first stage was performed here. Product coverage, RPC access, wallet signing, bridge messaging, supported assets, arbitrary destination calls and pool creation are separate capabilities.

The eight target networks must each qualify to host a primary curve and a direct pool, and to participate in selected remote buy/receive/sell workflows. A token need not open eight separately funded local pools. An unavailable route cannot be disguised as working by showing a chain logo.

## Eight-network matrix

| Network | Network / wallet basis | Quote and funding evidence | Primary-market candidate | New-token transport and principal open issue |
| --- | --- | --- | --- | --- |
| Solana | SVM; embedded/external wallet adapters. Privy documents Solana support; Helius RPC candidate. | Native USDC listed; CCTP listed; SOL alternative needs its own fixed-unit preset. | Compare Meteora DBC→DAMM v2 against Raydium LaunchLab→CPMM; direct pools separately. | LayerZero listing and Wormhole NTT mainnet listing. Must reconcile native mint authorities, bridge representation and graduation. |
| Robinhood Chain | EVM 4663; ETH gas. Mainnet RPC/archive providers documented. | No native USDC entry in Circle registry; candidate ETH/WETH or separately verified stablecoin. 0x lists Relay/Across and OFT routes. | Uniswap v4 deployment listed; Bloom curve/migration adapter required. | LayerZero listing; NTT mainnet listed but NTT testnet not listed. New-token peers, quote issuer and representative testing are priority gaps. |
| Ethereum | EVM 1; embedded/external signing. | Native USDC and CCTP listed; ETH quote alternative. | Uniswap v4 deployment listed; curve is separate. | Messaging candidates listed. Gas/claim costs and confirmation policy must be measured. |
| Base | EVM 8453; embedded/external signing. | Native USDC/CCTP listed. | Uniswap v4 deployment listed; curve is separate. | Messaging candidates listed. Prove remote execution, failure exits and index finality. |
| BNB Smart Chain | EVM 56; embedded/external signing. | No native USDC entry in Circle registry; CCTP entry is USYC only. Qualify BNB or a precise stablecoin representation independently. | Uniswap v4 deployment listed; local alternatives require exact compatibility review. | Messaging candidates listed. Stablecoin identity/backing and complete funding route remain open. |
| HyperEVM | EVM 999; do not conflate with HyperCore. | Native USDC and CCTP standard listed. | 0x supports swapping, but that does not establish pool creation. Exact primary venue/contract and license remain open. | LayerZero HyperEVM listing and NTT mainnet listing; NTT testnet not listed. Close venue and test-environment gaps early. |
| Arc | EVM 5042; native gas USDC uses 18 decimals. ERC-20 USDC uses 6; model both interfaces accurately. | Native USDC/CCTP standard listed. Aggregator descriptions of fast-mode availability need reconciliation with Circle. | Uniswap v4 deployment listed; Bloom curve/migration adapter required. | LayerZero and NTT mainnet listings. Confirm executor gas payment, precise decimal conversions and fresh-token routes. |
| Ink | EVM 57073; embedded/external signing. | Native USDC/CCTP listed. | Uniswap v4 deployment listed; curve is separate. | Messaging candidates listed. Confirm funding, primary deployment and complete remote return paths. |

Source mapping: network configuration S01–S02; quotes S03–S04; EVM pool deployments S05; wallet scope S12; routing S13; messaging S06–S08; Solana venues S09–S11; RPC pricing S15–S16. The seven EVM chain IDs are corroborated by S13. Native gas configuration for chains other than Robinhood/Arc is not independently audited here and must enter the deployment registry before execution.

Circle absence means “not in the inspected issuer registry”, not “no asset with the same ticker exists”. Uniswap's inspected v4 table did not establish a HyperEVM deployment. Do not replace that absence with an assumption that any EVM deployment will work unchanged.

## Provider shortlist and recommendation

| Function | Lead candidate for qualification | Alternative / fallback | Why and what remains unproved |
| --- | --- | --- | --- |
| User-controlled embedded wallets | Privy | Turnkey; external-wallet connectivity remains available | Privy documents EVM/Solana and export. Recovery, owner configuration, delegation revocation and per-chain policy parsing require tests. Turnkey pricing/controls provide a comparison, not an established cheaper option. |
| EVM RPC and archive | Alchemy | A separately operated provider selected by chain | Robinhood/Arc docs name it. Obtain exact archive, logs, simulation, subscriptions, rate limits and retention for all seven EVM targets; no universal feature parity assumed. |
| Solana RPC/events | Helius | Independently qualified second provider | Published tiers support a workload model. High-frequency account streaming, backfill and transaction landing have different costs. No shared AstraSol account or infrastructure. |
| Established-asset funding | Compare 0x routing and LI.FI; CCTP where exact native-USDC route qualifies | Direct qualified Relay/Across routes or chain-specific bridges | 0x lists all eight in its cross-chain matrix; LI.FI exposes cost/minimum-receipt quote fields. Exact asset, size, destination call and both directions still need quotes and settlement tests. |
| New Bloom token family | Compare LayerZero OFT/adapter with Wormhole NTT | No automatic fallback across bridge identities | Both offer relevant patterns and network listings. Need exact deployed programs, verifiers, peers, rate limits, administration, decimals and recovery. Switching transports is a supply migration, not a blind HTTP retry. |
| Solana curve and pool | Meteora DBC/DAMM v2 first compatibility review | Raydium LaunchLab/CPMM | Configurable templates are promising; fees, authority model and permanent-lock versus migration compatibility could disqualify either. No selection yet. |
| EVM curve and pool | Narrow Bloom curve/escrow adapter plus qualified existing AMM | More complete existing launch framework if requirements match | Six EVM targets have an inspected Uniswap v4 listing. HyperEVM venue remains open. Do not build a new general AMM merely to match one illustrative fee. |
| Charity delivery | Qualified processor; Donate.gg is a research candidate | Direct verified charity receipt where supported | Pump documents a processor integration, not availability or terms for Bloom. Need API agreement, assets/regions, fees, refunds and proof of delivery. |
| Stock rewards | Qualified brokerage or explicitly described tokenized instrument provider | Quote-asset alternative with recipient consent | Alpaca documents a firm-to-user securities-journal pattern. No Bloom partnership, worldwide coverage or crypto-funded stock payout path is established. |

## Hard compatibility findings

1. **Do not assume automatic EVM equivalence.** Contract addresses, bytecode, native-asset treatment, wallet policies, indexers, fee tiers and chain finality are separately qualified.
2. **A fixed-supply original and mint/burn representation can coexist**, using a correctly designed lock adapter, but escrow and remote claims must reconcile. Raydium's inspected overview contains inconsistent mint-authority timing in older and newer sections. Resolve against pinned source and deployed behavior before choosing it; do not call the text an audit.
3. **Permanent pool lock is not controlled migration.** A venue may lock principal irretrievably. If that prevents the approved migration design, select another design or return the actual trade-off to the owner.
4. **General routing does not guarantee fresh-token routing.** A new token may lack solver inventory, pool indexing, quote support or destination execution. Bloom needs a native adapter for its own curve; aggregate routing can remain unavailable until qualified.
5. **Test environments can differ.** NTT's table lacks Robinhood/HyperEVM testnet support even while listing mainnet. Local/fork tests can establish contract behavior, but cannot be reported as actual cross-chain settlement on those networks. Any later low-value mainnet qualification needs separate authorization and budget.

## Qualification worksheet for each exact route

Record chain IDs; token addresses/programs and decimals; issuer/backing; original versus representation; selected primary market; source/destination wallet type; transport and verifier configuration; exact contract versions; spender permissions; allowed destination calls; quote age; minimum receipt; all fee components; maximum exposure; finality policy; retry/cancel/claim states; destination gas; measured p50/p95/p99; provider terms; test evidence; approver and date. Every unsupported field stays unknown.

For eight primary-host choices, there are 8×7=56 directed remote-to-primary combinations before asset, wallet and failure variants. A hub route may reduce transport deployments, but not the user journeys to verify. Test both primary-side holdings and the approved destination-token receipt behavior; do not substitute one for the other.

## Questions prepared for providers — not sent

- Can the exact new token and pre-graduation curve be used, or only already indexed/liquid assets? Are custom destination calls supported and allowlisted?
- What contract versions, administrators, upgrade powers, supported verifiers and per-direction failure states apply? Can a user recover without Bloom's frontend?
- How do fees apply to a buy, sell, failed attempt, bridge, migration and claim? Is integrator revenue compatible with cashback/referrals without double charging?
- Which functions are available on each named mainnet and testnet, with historical replay, mobile signing, external wallets and native gas behavior?
- What quotas, commercial commitments, data rights, service terms and support response apply? Give a written workload quote rather than a generic chain count.

No provider has been contacted or selected. Priority investigations are the Solana venue/bridge authority combination, Robinhood quote/recovery path, HyperEVM primary venue, Arc denomination/execution, and fee/LP-control compatibility across the entire set.
