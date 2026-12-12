# Multi-chain liquidity and graduation — owner decision proposal

23 October 2026. Owner approved Option 2: primary market, qualified cross-chain access and optionally funded local pools. Product/research documentation only; no implementations, transfers, purchases, deployments or spending.

## Current status reconciliation — 23 October 2026

See the [consolidated launchpad readiness review](LAUNCHPAD-READINESS-REVIEW-2026-10-23.md) for current approval, provisional-setting and dependency status. Earlier alternatives, recommendations and dated pending references below are retained as history; they do not reopen a subsequently approved choice. This pointer does not finalize provisional numbers or authorize implementation.

## Confirmed basis

[Option 2 numerical baseline](NUMERICAL-LAUNCH-SETTINGS-COMPARISON.md) is provisionally selected: 1 billion maximum global tokens, 800m sold through the curve at completion, 200m reserved for a pool, $25,000 net pool-quote target in a normalized dollar-valued illustration. It is not a production configuration, an eight-pool capital budget or proof of optimum economics. Fees, quote assets, migration funding, precision and technical qualifications remain open.

[Eight-network target](LAUNCHPAD-NETWORK-AND-TEMPLATE-COVERAGE-PROPOSAL.md), full initial integrated milestone, one economic token, warning-first creation, creator controls and both liquidity paths remain approved. The following options determine market organization, not more global issuance. No option establishes an already functional route or a provider partnership.

## Options

1. Local markets on every selected chain from opening: each selected network has a separately funded curve/pool, with explicit inventory and reserve allocations under one global supply. This offers native local execution, but partitions liquidity, may produce different prices and needs coordinated rules for incoming transferred tokens, redemptions and graduation. The $25,000 illustration cannot be assigned to each chain without additional funding and recalculation. Local curves must not promise redemption against someone else's reserves. Supply partitions, local thresholds and graduation policy need further modeling.
2. One primary launch market, cross-chain access and optional funded secondary pools (recommended): creator approves a primary network from the selected set. Initial curve trading and its reserves settle in that one market. Qualified cross-chain routes allow users from other selected networks to fund buys, receive valid token representations and sell back through the primary market, subject to explicit permissions, costs, timing and availability. The primary curve graduates once into its primary funded pool. Local secondary pools can be added when actually funded; they are not independently re-selling new curve inventory or re-running the same token's initial graduation.
3. Distributed coordinated liquidity from the outset: multiple local execution venues with a shared global launch budget/state and reviewed inventory, settlement and rebalancing mechanisms. Potentially improves local experience when backed by real inventory and reliable coordination, but introduces material settlement, counterparty, bridge and working-capital dependencies. An intent/solver or coordinated architecture cannot make one dollar simultaneously spendable on every chain. No synchronous global price or instant finality promise. Providers, capital sources and reconciliation must be established before feasibility claims.

## Approved Option 2 direction

### Creator and scope

Creators still select one, several or all eight target networks. They also see and approve the primary execution network. Use the approved quick-preset context for its suggestion, but no silent network choice or change after authorization. Multi-chain deployment/receipt is distinct from a local funded trading venue. Labels should distinguish token available, cross-chain trading available, local pool available, and route interrupted.

The owner selected this explicit interpretation of the coverage commitment: all eight networks must qualify for launchpad capability, including hosting the primary curve/direct-pool path; each individual token need not have eight funded local pools. Selected remote networks must have functioning buy, receive, sell and recovery paths before claiming complete multi-chain trading coverage. If the owner instead requires every selected network to host a local market immediately for every token, Option 1 or an independently funded variant is required. This selection approves the product distinction, not implementation or unverified route availability.

The first integrated milestone must prove the agreed network/template matrix, representative multi-chain combinations and failure cases. A Solana hub with several unqualified remote routes does not fulfill it. The exact testing matrix must reflect every approved chain and required route; a full eight-chain claim is not justified by a single demonstration.

### Buys, sells and user control

A cross-chain buy may require moving/converting payment assets to the primary market, executing there and then delivering tokens to the selected destination. A sell may require debiting/returning the canonical token representation before execution and sending proceeds onward. These are illustrative transaction stages, not a chosen integration. Validate token support, composability, contract calls and inventory; a bridge/aggregator listing does not prove a newly launched token or custom curve can be routed.

Show execution chain, receipt chain, expected output, minimum output where enforceable, time estimate, total fees and recovery states. Avoid charging the same Bloom service fee repeatedly merely because one trade has internal legs. Multiple actual network/provider charges can still exist and must be shown. Fixed or bounded user approvals are not permission to silently widen slippage, change assets, networks or strategies. A cross-chain swap can take longer or cost more than a local trade. No instant-execution or fee-parity promise.

Only verified final asset receipts enter curve reserve/supply accounting. In-flight payments do not count as settled graduation funding; in-flight tokens cannot be credited as spendable twice or redeemed against duplicate backing. Curve trades are priced at authorized execution, not an old unreserved cross-chain quote. If the quote expires or a later step fails, follow the approved bounded execution/recovery mechanism rather than forcing an unfavorable trade. The permitted intermediate asset, custody and retry/refund treatment must be explicit before release. No universal rollback or automatic instant refund is promised.

### Graduation and concurrent orders

Use one primary curve completion and funded migration event, after the approved outstanding-token/reserve accounting and migration budget reconcile. Do not run eight copies of the 1b supply or create eight $25,000 claims on the same reserve. Other networks' interface status follows verified primary migration, and remote orders must not execute against a stale curve after it closes. Exact handling of an order in transit at graduation requires a tested route: execute in the new pool only within prior authorization and bounds, otherwise provide a recoverable stop/requote state. Preserve sell/return handling and show any temporary interruption; uninterrupted execution is not assumed.

A direct-funded launch starts with its declared funded primary pool and bypasses curve graduation. It may fund local secondary pools upfront. It still needs the global supply, transfer and operational checks, not the curve's funding target.

### Adding secondary pools

A creator, holders or independent liquidity provider can contribute real quote plus existing valid token units. No extra minting, mandatory team grant, hidden Bloom subsidy or promised returns. Funding sources and LP ownership/withdrawal rights must be disclosed; outside LP contributions need not share the protected core pool's exact rights. When token units are bought from the primary pool to fund another one, that trade changes primary price/depth and must be modeled. Equal token ratios do not guarantee lasting equal prices.

For the default proposal, do not automatically split or drain the protected primary launch pool to seed other chains. Any later managed relocation of core liquidity needs the separately approved control policy and holder-facing disclosures, not arbitrary creator withdrawal. Proposed new liquidity is incremental, traceable capital rather than double-counting existing reserves. Do not require an arbitrary additional $25,000 for every secondary pool; quote actual depth and impact, and select suitable arrangements with available funds.

### Numerical illustration and limitations

Keeping $25,000 quote and 200m tokens in the single primary pool preserves the earlier 4% average price-impact example for a $1,000 local buy before fees, under its simplified constant-product assumptions. A remote buyer additionally faces transfer/conversion costs, latency and changing execution state; 4% is not an all-in cross-chain guarantee. Additional market depth requires actual additional liquidity. Prices can diverge across local secondary pools.

Primary network or market failure can interrupt all users relying on that primary route. Independent local pools may remain executable but need their own evidence. A remote bridge outage may leave local primary trading available while remote users cannot reach it. Mark exact affected paths, retain pending states, reconcile delivery before retry and do not create unbacked emergency tokens. This concentration of dependency is a material trade-off of Option 2.

## Evidence and qualification

- [LayerZero OFT reference](https://docs.layerzero.network/v2/concepts/technical-reference/oft-reference) describes per-network deployment/peering, source debit and destination credit under one supply model. It provides a possible token-transfer building block, not pooled liquidity or proof of Bloom's custom-curve execution.
- [LI.FI quote API](https://docs.li.fi/api-reference/get-a-quote-for-a-token-transfer) exposes route estimates including received amounts, minimums and gas/fee costs. It supports comparing full-route costs conceptually; no route was requested and no Bloom token, chain set or integration is established.
- [Wormhole transfer flow](https://wormhole.com/docs/products/token-transfers/native-token-transfers/concepts/transfer-flow/) describes transfer and queue/rate-limit states. Remote settlement needs explicit pending/recovery behavior; this does not select its service.

Read-only public documentation only. No benchmark, provider account, actual quote, chain operation or funding. Compare primary-only routing overhead against separately funded local depth using realistic trade sizes, supported networks and traffic before final technical commitment.

## Proposed next decision

If Option 2 is selected, next decide the funding and quote assets: what creators/traders can pay with, which asset the primary curve and pool actually hold, and how conversion/volatility affect the provisional $25,000 target. This resolves a material economic dependency, with exact bridge, provider, primary-chain selection criteria and liquidity-control implementation still requiring qualification. Keep numerical baseline provisional and preserve full-quality Bloom work with AstraSol separation.


## Owner approval

The owner says “Choose Option 2 and discuss funding assets”. Approve the primary-market model and stated coverage boundaries. Eight-network qualification and complete integrated milestone remain; no guarantee of local pools on every chain for each token. [Funding and quote assets](LAUNCH-FUNDING-AND-QUOTE-ASSETS-PROPOSAL.md) remains pending. No implementation or spending.
