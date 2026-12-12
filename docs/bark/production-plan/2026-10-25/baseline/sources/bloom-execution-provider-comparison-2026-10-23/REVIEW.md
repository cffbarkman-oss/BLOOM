# Bloom execution provider comparison

23 October 2026. Planning and public read-only research. No provider selected, contracted or contacted; no account, wallet, signature, trade, installation or paid test created.

## Approval and recommendation

Owner: “Choose Option 2 and compare execution providers.” This approves protected-first execution with less-protected fallback only when explicitly permitted for the order, preset or mandate, subject to the boundaries in the [execution architecture review](../bloom-execution-architecture-review-2026-10-23/REVIEW.md). Its pending-choice status is superseded by this record. Entry and urgent-exit permissions can differ; no automatic expansion of authority, duplicate execution or silent protection downgrade follows.

Recommend qualifying a small set of complementary providers: Jupiter for Solana spot execution; 0x and Uniswap for EVM spot comparison; Relay and LI.FI for cross-chain comparison, with Across as a direct settlement comparator. Jito and Flashbots address submission protection rather than replacing swap routers. Retain the existing leverage shortlist. These are evidence-based research priorities, not exclusive suppliers or a decision to integrate every candidate.

Bloom retains its approved routing policy, permissions, cloud automation, allocation accounting, order state, receipts and recovery responsibilities. A provider SDK is not the entire trading system. No existing launch network or capability is removed by this comparison.

## Spot execution candidates

| Candidate | Useful role | Main tradeoff to qualify | Recommendation |
|---|---|---|---|
| Jupiter Swap V2 | Solana managed routing/landing, or raw instructions for custom execution | Managed and custom paths differ in liquidity, fees, transaction modification and submission control | Lead Solana comparison; benchmark both paths |
| 0x | Broad EVM aggregation; documented separate Solana and cross-chain products | Published coverage does not establish lowcap depth, fee suitability, permission compatibility or protected submission | Lead EVM aggregation candidate; secondary Solana comparator |
| Uniswap API and direct protocol integration | Alternative EVM route, including Robinhood; relevant to the existing launchpad specifications | API coverage, protocol deployment and UniswapX availability are distinct; native launch curves may need separate adapters | Compare against 0x; preserve already-approved launch templates |
| 1inch Fusion+ | Additional cross-chain intent comparison with documented recovery phases | Ink was not listed in the inspected Fusion+ chain table; endpoint, escrow, partial-fill and permission behavior need qualification | Secondary comparator where it adds useful competition |

Jupiter documents managed `/order` plus `/execute` and customizable `/build`. The latter uses Metis routing rather than the full managed aggregation set, so it is not automatically an equivalent cheaper replacement. Managed transactions cannot simply be modified and sent through a different pipeline. Explicitly test user limits and protected-fallback consent on each path. [Jupiter Swap V2](https://developers.jup.ag/docs/swap).

0x's current supported-chain table includes all seven planned EVM networks. Its separate Solana API builds swap instructions. This supports a comparison, not an eight-chain quality guarantee. [0x coverage](https://docs.0x.org/docs/introduction/supported-chains), [API overview](https://docs.0x.org/api-reference/api-overview).

Uniswap's current swapping API list covers six of Bloom's EVM targets; HyperEVM is not listed there. Historical launchpad research found a HyperEVM v4 deployment, which does not prove API support. Its page also says older Universal Router 2.0/2.1.1 support ended October 21, 2026: pin and qualify the current route rather than reuse old allowlists. [API chain coverage](https://developers.uniswap.org/docs/trading/swapping-api/supported-chains). The [Fusion+ table](https://business.1inch.com/portal/documentation/apis/swap/cross-chain-swap/introduction) supports the narrower 1inch comparison above.

For newly launched tokens, explicitly test pre-graduation curves, migration and graduated pools. A token being searchable is not proof a router can trade it. Existing launchpad provider/template decisions remain intact; direct pool/curve adapters are qualification work where required, not an unapproved launchpad redesign.

## Cross-chain candidates

| Candidate | Strength for Bloom | Important limitation | Priority |
|---|---|---|---|
| Relay | Direct quote/step/status integration and solver-funded destination action | Exact settlement and trust model vary by route; app-sponsored Fast Fill adds Bloom capital exposure | Lead direct-provider comparison, without implicitly enabling sponsorship |
| LI.FI | Aggregates routes across bridges and exchanges, with configurable quotes and status tracking | Underlying route dependencies and per-step permissions still matter; chain listing is not token-pair availability | Lead aggregation comparison |
| Across | Direct settlement comparator against aggregated paths | Direct support differs from support through a particular aggregator; testnet is not a production performance proxy | Targeted comparator, especially important where an aggregate route is expensive or unavailable |
| 0x Cross-Chain | Another aggregator with documented provider inclusion/exclusion controls | Can use Relay or Across underneath; does not automatically provide independent redundancy | Secondary comparator and dependency cross-check |

Relay separates destination execution from later settlement and cautions that its platform routes do not all use the same settlement protocol. [Mechanism](https://docs.relay.link/how-relay-works). Its Fast Fill feature holds app collateral and charges the sponsor if the origin deposit never lands; any Bloom-sponsored use requires a separate capital, loss-limit and commercial decision. [Fast Fill](https://docs.relay.link/features/fast-fill).

Across's own chain list includes Solana. However, 0x's September 30 change log says its Across V4 integration no longer quotes Solana/HyperCore. These are different integration surfaces, not grounds to declare either universally supported or universally unavailable. [Across deployments](https://docs.across.to/chains-and-contracts), [0x change log](https://docs.0x.org/changelog). Across advertises roughly two-second fills, which does not establish Bloom's half-second target. [Across introduction](https://docs.across.to/introduction).

For redundancy, record quote API, actual bridge, solver, liquidity source, signing provider, RPC and chain dependency. Two APIs selecting the same underlying bridge do not protect against that bridge's failure. Switching after an ambiguous submission requires reconciliation, not a second independent withdrawal.

## Eight-network evidence matrix

“Listed” means documentation or inventory evidence only. Every complete Bloom execution, permission, recovery and latency test remains unrun.

| Network | Same-chain spot candidates | Relay inventory | LI.FI inventory | Direct Across documentation |
|---|---|---|---|---|
| Solana | Jupiter; 0x Solana comparator | Listed, enabled | Listed, mainnet | Listed; 0x-mediated Across route not supported in inspected table |
| Robinhood | 0x; Uniswap | Listed, enabled | Listed, mainnet | Listed |
| Ethereum | 0x; Uniswap | Listed, enabled | Listed, mainnet | Listed |
| Base | 0x; Uniswap | Listed, enabled | Listed, mainnet | Listed |
| BNB Smart Chain | 0x; Uniswap | Listed, enabled | Listed, mainnet | Listed |
| HyperEVM | 0x; direct venue comparison from existing launchpad work | Listed, enabled | Listed, mainnet | Listed |
| Arc | 0x; Uniswap | Listed, enabled | Listed, mainnet | Listed |
| Ink | 0x; Uniswap | Listed, enabled | Listed, mainnet | Listed |

Relay and LI.FI inventories were fetched without credentials at approximately 14:11:55 UTC on October 23, 2026. All eight Relay rows reported deposits enabled, disabled=false and blockProductionLagging=false. These are provider-reported flags, not independent chain-health verification. Raw inventories and timestamps are saved alongside this report. [Relay inventory API](https://docs.relay.link/references/api/get-chains), [LI.FI inventory API](https://docs.li.fi/api-reference/get-information-about-all-currently-supported-chains).

Provider-specific identifiers must be mapped explicitly: Solana is 792703809 in Relay, 1151111081099710 in LI.FI and 999999999991 in the inspected 0x cross-chain mapping. Do not treat those as interchangeable blockchain identifiers. Preserve exact token contract/mint, representation and decimals separately from ticker symbols.

## Protected submission and automation

| Layer | Candidate | What must be established |
|---|---|---|
| Solana submission | Jito or qualified managed landing | Actual submission policy, tip budget, simulation, cancellation/retry semantics and protection limitations |
| Ethereum submission | Flashbots Protect | Route compatibility, disclosure/sharing settings, nonce/cancellation behavior and consent before any less-protected fallback |
| Other EVM networks | Route-specific provider/sequencer mechanisms | Do not infer Flashbots support or equivalent protection merely from EVM compatibility |
| Cross-chain destination | Provider's destination submission | Protection must be checked for both origin and destination; destination claims do not prove origin protection |
| Signing and background authority | Existing Privy/Turnkey qualification candidates | Exact transaction validation, bounded authority, revocation and independent user control; no vendor selected here |

Jito's transaction endpoint skips RPC preflight; Bloom must deliberately account for validation. Jito also documents rebroadcast risks after uncled blocks that can defeat bundle assumptions. This is a reason to test safeguards, not to claim all bundles are harmful. [Jito documentation](https://docs.jito.wtf/lowlatencytxnsend/).

Flashbots documents private submission on Ethereum. Its non-reverting inclusion claim does not establish that every intended trade fills, or that Bloom's end-to-end failure target is met. [Flashbots Protect](https://docs.flashbots.net/flashbots-protect/overview). Relay describes protection on destination transactions; the evidence does not establish identical guarantees for every Bloom chain and every leg. [Relay protection](https://docs.relay.link/security/mev-protection).

Fixed limits, ladders and copy triggers remain Bloom's approved always-on deterministic workflows unless a qualified native-order facility offers better evidenced behavior. AI decisions use the same permission, funding and routing checks. Provider availability is not proof of unlimited order capacity; any practical constraint affecting approved product scope must return as an explicit tradeoff.

## Leverage shortlist preserved

The [existing comparison](</Users/charlesbarkman/Documents/Codex/BLOOM-build/docs/product-decisions/2026-10-21/LEVERAGE-PROVIDER-COMPARISON.md>) remains historical evidence, with its later approvals preserved: optional exchange-backed accounts are already approved in principle, and must not be asked again.

| Candidate | Qualification role | Current qualification boundary |
|---|---|---|
| Hyperliquid | Lead order-book perpetual comparison | Portfolio margin still has account eligibility/caps; not universal small-account or established-memecoin collateral support |
| GMX | Complementary pool-backed execution | SDK documents relayed order workflows; verify exact market/collateral/settlement and delegation |
| Jupiter perps | Solana majors | Current inspected guide covers SOL/BTC/ETH; does not satisfy the selected memecoin-market requirement by itself |
| Bybit | Optional separately disclosed exchange account | Broker integration exists; actual entity, users, regions, custody, collateral and contract terms remain unqualified |
| Kamino | Separate external financing investigation | Retained from prior research; no new reserve or market qualification in this review |
| Drift / 10x | Prior hold / reference positions retained | No fresh operational clearance or new integration evidence; do not portray historical findings as current status verification |

Fresh checks: [Hyperliquid portfolio margin](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-margin), [GMX SDK](https://docs.gmx.io/docs/sdk/v2/), [Jupiter perps guide](https://github.com/jup-ag/cli/blob/main/docs/perps.md), [Bybit broker program](https://www.bybit.com/en/help-center/article/FAQ-API-Brokers-Program). None establishes approval for Bloom's complete regional, collateral and user-control requirements. HyperEVM spot routing and HyperCore perpetual execution are separate products.

## Costs and trader-first economics

Compare net user receipts and actual total costs, not an advertised API price alone. Preserve approved Bloom fee modeling, cashback/referral intentions and the prohibition on preferring worse execution solely for compensation. Provider rates below are observations, not selected Bloom fees.

| Provider/path | Published cost evidence | Implication for qualification |
|---|---|---|
| Jupiter managed | Pair-dependent platform fees; inspected table lists 50 basis points (0.50%) for tokens under 24 hours old | Material for new-launch trading; compare total receipts with custom routing rather than assuming managed execution is cheapest |
| Jupiter custom build | No Jupiter swap fee on the build path; execution infrastructure and chain costs remain | Different liquidity/control tradeoff; cannot assume equal fill quality |
| 0x Standard | Page displays 0.15% transaction fee, trade-surplus capture and plan pricing | Establish negotiated rates, billing cadence, RFQ eligibility and who receives positive price improvement |
| Relay | Platform rates 0% bridge/wrap, 0.01% stable swaps, 0.06% major swaps, 0.15% minor swaps; execution includes a $0.02 component plus applicable gas/costs | Do not treat a zero platform rate as a zero-cost bridge; fixed costs matter for small accounts |
| LI.FI | Integrator fee and additional recipient-fee mechanisms documented | Distribution entries can add fees rather than divide an existing fee; do not accidentally charge cashback/referrals on top of the intended total |
| Across | LP and relayer economics reflected in quoted input/output | Read the current swap quote; avoid legacy suggested-fee assumptions and double counting embedded fees |

Sources: [Jupiter fee table](https://developers.jup.ag/docs/swap/order-and-execute), [Jupiter paths](https://developers.jup.ag/docs/swap), [0x pricing](https://0x.org/pricing), [Relay fees](https://docs.relay.link/references/api/api_core_concepts/fees), [LI.FI monetization](https://docs.li.fi/introduction/integrating-lifi/monetizing-integration), [Across fees](https://docs.across.to/introduction/fees).

Jupiter's managed referral configuration has its own fee-sharing terms; it must not be modeled as automatically additive to the standalone platform schedule. Relay's published revenue-share conditions include volume/KYB requirements and prohibit using that share to discount its product. Confirm those conditions against Bloom's cashback/referral design before projecting revenue. Model signing, RPC/data, retries, support, funding costs and monthly commitments separately. “Gasless” describes who initially pays; it does not prove costs disappear.

No executable quote, private commercial offer or standardized cost/latency benchmark was collected here. Consequently, this review cannot name the cheapest provider or quantify monthly Bloom expenditure. The 0x pricing page's displayed plan amounts and billing context need confirmation before budgeting; no purchase is proposed.

## Qualification sequence and next work

1. Freeze a representative asset/venue inventory for each approved network: major pairs, liquid established memecoins, new curves, migrated pools, thin liquidity, difficult token mechanics and unavailable routes. Pin exact contracts and units. The user-visible token universe is not narrowed by the execution inventory.
2. Compare candidate routes at matched times, sizes and wallet conditions. Separate indicative quotes, executable payloads, simulations and actual fills. Include smaller traders and both directions, not just stablecoin bridging. Classify every underlying dependency and actual net fee.
3. Establish permission compatibility: spending and recipients, fee ceilings, strict limits, approvals, deadlines, cancellation, reduce-only behavior, delegation and fallback disclosure. Reject a path that silently violates an approved boundary.
4. Test partial completion, stale data, provider outage, conflicting orders, revoked signing, reorgs and retries in an authorized environment. Preserve the half-second ambition and below-0.1% failure target; report latency percentiles, confidence and failures per chain/route rather than pooling away weak coverage.
5. Verify user/region/entity access, contracts, security evidence, upgrade controls and loss allocation. Then model user costs and Bloom contribution margin including rank/referral obligations.
6. Present a concrete selection recommendation with gaps and total costs. Any account creation, provider contact, paid testing, loss-bearing capital or implementation follows its own authorization. Public evidence work can continue in this planning chat.

The accompanying matrix includes eight network rows and 56 directed cross-chain pairs, all with transaction qualification marked not run. They are coverage planning cells, not proof that all token pairs have routes. Test case and budget approval must precede funded measurements. The broad AI-model experiment remains on its approved later schedule.

The recommended next planning step is total execution-cost and permission compatibility qualification for this shortlist. There is no need for another vote on external-provider architecture, cloud operation, custody principles or the fallback choice just approved. A provider selection is not ready until the remaining evidence supports it.
