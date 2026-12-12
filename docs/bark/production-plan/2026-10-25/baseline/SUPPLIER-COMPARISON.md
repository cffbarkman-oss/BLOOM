# Supplier comparison and qualification recommendation

Research date: 25 October 2026. USD, excluding taxes unless stated. Published prices are observations, not binding Bloom offers. Each option below is a candidate. No account, paid evaluation, procurement contact, integration or supplier award occurred. Prices and marketing statements do not establish performance, permission compatibility or coverage of all eight networks. Legal team supplies access/rights determinations; this comparison focuses on software fit and economics.

## How to choose

Use three options for each service: managed integrated supplier, specialist/modular supplier, and independent operation where credible. First reject any option failing user control, accounting correctness, exit, privacy or required capability. Among passing options, compare measured quality, p95/p99 latency, recovery, maintainability and total cost. A cheaper candidate cannot compensate for failure of a mandatory gate. Start with managed foundations and Bloom-owned contracts, retain independent fallbacks where they actually have different failure domains. Full self-operation everywhere would add maintenance without proving a better product.

## Wallets and signing — P05

| Option | Published cost | Advantages for Bloom | Disadvantages and qualification |
|---|---|---|---|
| Privy | Core $299/mo at 500–2,499 MAU; Scale $499 at 2,500–9,999. Developer plans include 50k signatures. Beyond stated thresholds, PAYG base $2,000, $0.01/signature above 50k and $0.05/MAU above 10k. | Integrated onboarding and embedded wallets; attractive entry signature allowance. | Confirm base-fee treatment, volume-triggered terms, per-wallet/signature counting, native recovery and independent exit. App-managed authorization is not automatically user root control. |
| Turnkey | Pro minimum $99/mo, $0.05/signature, 2k-wallet limit; enterprise advertises rates as low as $0.0015/signature. Transaction management/swaps priced separately. | Policy-oriented signing and key import/export are documented product features. | Self-serve rate is expensive at trading frequency; 2k-wallet limit may bind before user limit. Root policy, export during outage and per-transaction costs need proof. Enterprise floor is not an offer to Bloom. |
| Bloom-operated signing infrastructure | No vendor tariff; security, availability, devices, backups and independent assurance must be costed. | Maximum implementation control. | Largest irreversible-security and operational burden. Do not choose merely to avoid per-signature prices. Independent user exit still required. |

**Recommendation:** equal Privy/Turnkey bake-off, gate on user authority and outage exit first, request enterprise workload quotes after contact authorization. Neither is selected. For 200k signatures, Privy’s published overage formula gives $3,500 before ambiguous base/plan stacking and volume terms; $3,999 if Scale also applies. Turnkey Pro arithmetic is $10,000 before other charges, and its wallet cap may make the plan unsuitable. These are sensitivity examples, not comparable complete offers. [Privy](https://www.privy.io/pricing), [Turnkey](https://www.turnkey.com/pricing).

## RPC, streams and indexed intelligence — P07–P10

| Option | Cost anchors | Benefits | Limits |
|---|---|---|---|
| Helius for Solana | Developer $49/mo; Business $499; Professional $999. Dedicated nodes advertised from $2,900/mo. | Solana-specialist streaming and submission candidate. | Not an eight-chain source. Method credits, streaming add-ons and archive depth need workload testing; an expired free-events promotion must not enter the budget. |
| Alchemy multi-chain | PAYG starts $0.525 per million compute units; free tier 30m CUs. | Broad RPC and indexed-service candidate, simple marginal unit price. | CUs are not requests; each required chain and method must pass. Do not assume free credits apply on paid contracts. |
| QuickNode multi-chain | Monthly Build $49/80m credits, Accelerate $249/450m, Scale $499/950m; annual prices differ. | Alternate provider and streaming candidate. | Credits are not comparable with Alchemy/Helius units; streams, archive and support may add cost. Shared upstreams could defeat redundancy. |

Recommendation: Solana-specialist primary candidate plus an independently verified fallback; compare Alchemy/QuickNode per actual network/action, including Robinhood. Bind chain ID, genesis/network, RPC methods, event completeness, historical depth and regional endpoints. A generic EVM claim never qualifies Robinhood, Arc or Ink. [Helius](https://www.helius.dev/pricing), [Alchemy](https://www.alchemy.com/pricing), [QuickNode](https://www.quicknode.com/pricing).

| Enrichment approach | Price and fit | Pros | Cons |
|---|---|---|---|
| Birdeye Data Services | Premium $199/mo/20m CUs, Business $499/60m; WebSocket overage has separate treatment. | Token/pool/trade specialist candidate useful for fast discovery. | Endpoint weights, socket billing, historical gaps and eight-chain fields require samples. Consumer Birdeye Pro is not API access. |
| CoinGecko API | Analyst $129/mo/500k call credits, Lite $499/2m; yearly discounts shown separately. | Market reference, metadata and historical comparison candidate. | Advertised history is not every token’s usable history; trade execution needs executable quotes, not reference prices. |
| Bloom indexer on qualified chain feeds | Compute, archive storage, backfill and engineering are usage-dependent; no vendor quote. | Own developer graphs, failure-inclusive history, provenance and corrections. | Highest backfill/decoder maintenance; still relies on nodes. It complements rather than automatically replaces external enrichment. |

Recommendation: hybrid primary-chain evidence plus selective enrichment and owned derived intelligence. A provider field is not an independently validated fact. [Birdeye API](https://docs.birdeye.so/docs/pricing), [CoinGecko](https://www.coingecko.com/en/api/pricing).

## X acquisition — P17

1. **Direct X API:** published Post reads $0.005/resource; user reads $0.010/resource; pay-per-use Post limit 3m/month. At 100k/1m/3m billable Post reads, arithmetic is $500/$5,000/$15,000 before expansions/other endpoints. Pros: direct identifiers and correction integration. Cons: retrieval can dominate AI classification cost; filtering after receipt does not refund acquisition. Confirm endpoint and dedup billing in the actual account. [X pricing](https://docs.x.com/x-api/getting-started/pricing).
2. **Specialist feed such as the previously discussed tracker/Jev:** quote and technical identity required; no verified tariff or ingestion entitlement is assumed. Pros: potentially prefiltered signal and latency. Cons: opaque upstream, missed posts and portability. Require original IDs, source timestamps, deletion stream and independent sample comparison.
3. **Hybrid acquisition:** direct high-priority sources plus qualified specialist discovery. Pros: controllable coverage and redundancy. Cons: dedup and correlated suppliers add complexity. **Recommended** if it beats a direct-only matched workload. Grok or another model is a classifier/research tool unless its actual product contract supplies the needed feed; model choice alone does not solve acquisition.

## Spot execution — P10

- **Jupiter Swap V2 /order + /execute:** current managed Solana candidate. The older Ultra page explicitly says it is superseded. Current referral mode takes 20% of integrator fees, with 50–255 bps integrator range; inspect total `feeBps`, `platformFee`, fee mint and gasless recoup. Pros: managed routing/landing. Cons: fee constraints, account initialization and transaction-mutation compatibility. A missing referral token account can result in a swap without Bloom's fee. [Current API](https://developers.jup.ag/docs/swap/order-and-execute), [retired-path notice](https://developers.jup.ag/docs/ultra/fees).
- **0x:** EVM aggregation candidate; returned `zeroExFee` applies on selected tokens under Standard terms. Pros: explicit quote/allowance contracts. Cons: exact charges/rate plan and supported assets need response/contract evidence. Its optional agent micropayment gateway costs $0.01/request; that is a different access product, not a universal fee for all integrations. [FAQ](https://docs.0x.org/svm/need-help/faq), [agent gateway](https://docs.0x.org/docs/introduction/develop-with-ai/autonomous-agent-payments).
- **Direct venue adapters:** existing AMM/order-book deployments with Bloom-built orchestration. Pros: permission/control clarity and possible fee savings. Cons: simulation, MEV, landing and every upgrade become Bloom responsibilities; gas/pool fees remain. **Recommendation:** managed routes first where compatible, direct paths only when qualification demonstrates better net execution or necessary capability. No unreviewed fallback may change user protection.

## Cross-chain execution — P06/P10

| Option | Cost model | Pros | Cons / pass condition |
|---|---|---|---|
| Relay | Actual route quote and integrator terms; no universal fixed fee assumed | Intent-based execution and wallet adapters are candidate strengths | Prove source finality, destination spendability, refund destination, signer scope and outage recovery. Exclude any fast-fill path requiring Bloom collateral unless separately funded/approved. |
| Across | Quote-dependent LP, relayer-capital and gas components | Explicit fee/refund interfaces | Exact supported routes/assets and expiration paths must pass; expected fill time is not a guarantee. |
| LI.FI | Underlying route fees/gas plus contracted integrator terms | Broad route selection can provide alternatives | More dependency layers; two routes may share bridge/solver risk. API fees or free access are not assumed from a sample response. |

Recommendation: compare all three on the same directed chain pairs, sizes and times, with exact wallet permission policies. No proprietary bridge build is selected now. A new bridge adds security/capital obligations and cannot abolish source-chain finality. [Relay adapters](https://docs.relay.link/references/relay-kit/sdk/adapters), [Across](https://docs.across.to/introduction/swap-api), [LI.FI quote contract](https://docs.li.fi/li.fi-api/li.fi-api/requesting-a-quote).

## Leverage, DeFi and funding — P06/P12/P13

- **External on-chain venue:** Hyperliquid is a comparison candidate, with published base perp rates 0.045% taker/0.015% maker before other tier/product effects. Pros: observable execution/account state. Cons: market/oracle/liquidation and wallet topology differ from Bloom's normal wallets; no worldwide eligibility or memecoin-collateral promise. [Fees](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees).
- **Alternative external venue / optional exchange-backed account:** compare dYdX and the previously approved exchange-backed route on identical instruments. No exact Bloom tariff or admission verified here. Pros: different liquidity/collateral products; cons: separate account/custody, funding, access and withdrawal risks. Current terms and named admitted markets remain Q04/Q05 gates.
- **Bloom as counterparty/lender:** rejected by approved external-financing-first direction; not an interchangeable inexpensive option.

For lending/staking/LP, evaluate existing Aave/Morpho, chain-native staking and approved AMM families only on networks where exact deployments exist. These are candidates to investigate, not newly awarded integrations or blanket network coverage. Read actual reserve fees, borrow/funding curves, lock rules and audited versions. A quoted APY is not a platform price or performance guarantee.

For fiat rails, compare **Coinbase Onramp/Offramp**, **MoonPay** and an additional local rail if the first two leave material gaps. Coinbase documents location-specific configuration APIs and trial/full-access distinction. Pros of integrated rails: direct wallet funding and hosted verification. Cons: variable spread/payment fees, reversibility and region-dependent settlement. No zero-fee/global offer assumed; request all-in quotes for each rail/currency/size and refund. [Coinbase interface](https://docs.cdp.coinbase.com/onramp/introduction/welcome). MoonPay's current Bloom commercial terms are unverified; the comparison is a candidate brief, not a pricing claim.

## Launchpad — P22/P23

Preserve approved comparison: Solana **Meteora DBC→DAMM v2**, **Raydium LaunchLab/CPMM** alternative, **direct-funded existing pools**; EVM **minimal Bloom launch/escrow with existing qualified AMMs**, including Uniswap-v4 candidates where actually deployed. Previously inspected pinned templates are in `sources/launchpad-template-specifications-2026-10-23/02_PROVIDER_TEMPLATES.md`.

Meteora advantages: configurable curve and migration. Risk: token-side migration deductions and lock constraints may conflict with exact 800m sale/200m net pool. Raydium advantages: alternative creation/migration path. Risk: provider configuration/signers and protected-principal compatibility were unresolved in the source review. Direct pools avoid curve graduation but require real initial funds; they do not inherit curve allocations. No current tariff/version was fully qualified this turn. Exact gas/rent, mandatory provider charges, migration and LP fees are quote/configuration dependent. Recommend test Candidate A first and preserve all 16 chain/path obligations, never silently alter supply or net LP. Independent security review is quote-based, not a public flat fee.

## Charts — P03

1. **Bloom-owned interaction layer on Lightweight Charts:** $0 component license fee; engineering/data/maintenance remain. Strong control and replaceability; advanced drawings, calculations, replay and order tools require Bloom work.
2. **TradingView Advanced Charts/Trading Platform:** distinct integration products, not consumer subscription equivalents. Rich existing controls can reduce engineering; actual product agreement/native/paid-use terms and feature exclusions require qualification. No binding price obtained.
3. **Fully original renderer:** fullest control and independence, highest numerical/interaction/accessibility test burden. No evidence that it is faster or cheaper overall.

Recommend option 1 as initial implementation candidate, benchmark option 2 if available, and retain option 3 only if real constraints justify it. Owner has now chosen Bloom-native tools at launch, Pine compatibility later. Feature parity is defined by Bloom's catalogue, not copied code or an assumed vendor bundle. [Library comparison](https://www.tradingview.com/free-charting-libraries/), [FAQ](https://www.tradingview.com/charting-library-docs/latest/getting_started/Frequently-Asked-Questions/).

## Media — P19

| Option | Published anchor | Pros | Cons |
|---|---|---|---|
| LiveKit Cloud | Ship $50/mo: 150k WebRTC minutes included, then $0.0005/min; 250GB downstream then $0.12/GB. Scale $500: 1.5m minutes, 3TB; overages $0.0004/min and $0.10/GB. | Managed-first with self-operation path; strong candidate for calls/stages | Bandwidth can exceed connection charges; recordings/transcoding/AI extra. Need actual E2EE/consent/mobile tests. |
| Daily | 10k free participant minutes; base video $0.004/min afterward before volume discounts; recording $0.01349/min plus storage. | Straightforward participant billing and managed infrastructure | Participant minutes multiply by viewers; broadcast should not be costed as one caller. Native/E2EE/exports need comparison. |
| Self-operated SFU + broadcast CDN | Servers, egress, TURN, recording and coverage; workload quote | More control and possible mature-scale efficiency | Highest global operations/battery/congestion burden; not first launch recommendation. |

Recommend LiveKit and Daily matched call/broadcast evaluation, choose by actual delivered quality/cost; not by lowest connection-minute headline. [LiveKit](https://livekit.com/pricing), [Daily](https://www.daily.co/pricing/video-sdk/).

## Hosting, storage, support and devices — P04/P27/P29

**Database/core:** Supabase Pro starts $25/mo, Team $599; compute and production recovery are separate sizing questions. Its $110 Large compute with a $10 credit gives $125 on Pro before other usage. Fast integrated setup, but daily backup alone does not meet Bloom's financial recovery objectives. Alternative AWS managed Postgres/queues/workers needs a region-specific calculator/quote and more operations; self-managed infrastructure has the highest recovery burden. Recommend managed Postgres, durable outbox, isolated signing workers, no financial authority in client/serverless request handlers. [Supabase](https://supabase.com/pricing).

**Object storage:** R2 Standard $0.015/GB-month, Class A $4.50/million and Class B $0.36/million; Internet egress free under its stated terms. Good candidate for public media/replays and encrypted exports; it does not include video transcoding, real-time transport or cross-provider replication. Compare S3 when regional/integration requirements require it; obtain actual region/request/egress pricing rather than assume equivalence. [R2](https://developers.cloudflare.com/r2/pricing/).

**Support:** Crisp Essentials $95/workspace/mo, Plus $295; Intercom Advanced displayed $85/seat/mo plus Fin from $0.99/outcome (billing-period/promotion terms must be confirmed). Crisp offers predictable workspace base; Intercom richer integrated workflows but outcome/seat costs scale. A Bloom-native assistant with a small ticket backend offers control but requires support engineering. Recommend evaluate Crisp/Intercom using recovery and financial escalation cases; neither may override signing permissions. Human coverage costs are separate. [Crisp](https://crisp.chat/en/pricing/), [Intercom](https://www.intercom.com/pricing).

**Devices:** AWS Device Farm $0.17/device-minute after initial allowance, or $250/month per concurrency slot and device-family/use type. Rent broad coverage and maintain a small physical battery/thermal/accessibility set; a large owned laboratory is not currently justified. Independent performance/security assessment needs scoped quotes. [Device Farm](https://aws.amazon.com/device-farm/pricing/).

## AI suppliers — P15

Preserve broad free/paid pools and the saved comparative experiment. For cost illustration only, current OpenAI Standard rates per million input/output tokens are GPT-6 Luna $0.10/$0.50, GPT-6.1 Sol $2/$10 and GPT-6 Astra $10/$50. At 10k input+2k output, arithmetic is $0.002/$0.04/$0.20 before tools, retries, caching and context multipliers. This is not evidence that any model meets Bloom's tasks. Compare direct multi-provider APIs, a routing gateway with explicit retention/markup, and self-hosted open-weight models after workload measurements. Self-hosting is not automatically cheap at low utilization. **Recommendation:** own routing/evaluation contract, award task classes after the saved study, not the current price table. Broad paid model experiment remains deferred until representative inputs and working contracts exist. [Official API prices](https://developers.openai.com/api/docs/pricing).

## Quote request prepared, not sent

Give every shortlisted supplier the same low/base/high workload from COST-SCENARIOS.json, required countries/devices, chain/action matrix, retention/deletion, recovery, support hours, peaks and independent-exit requirements. Require line items for base/minimum, included units, overage, burst/concurrency, historical backfill, egress, signatures versus transactions, retries, failed operations, data transformations, taxes/FX, discounts/renewal, support, portability and termination. Record validity date and actual legal entity. Supplier identity/configuration changes reopen affected tests. Do not buy annual commitments to obtain a cheaper headline before qualification.
