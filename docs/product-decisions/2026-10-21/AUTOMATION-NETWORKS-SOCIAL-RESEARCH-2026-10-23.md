# Automated execution, assistant actions, token summaries and expanded networks

## Latest owner priority — 23 October 2026

**Solana and Robinhood Chain now carry the highest day-one capability and intelligence depth target.** Ethereum joins Base, BNB Smart Chain, HyperEVM, Arc and Ink at developing depth, with somewhat greater Ethereum depth where feasible. All eight retain research, wallets, manual trading, AI trading, paper trading and automatic-order scope. Both highest-depth networks continue improving after launch, alongside development of the others. This explicitly supersedes earlier Solana/Ethereum priority statements below; historical quotes and research are retained as history. See [current Solana/Robinhood depth](SOLANA-ROBINHOOD-LAUNCH-DEPTH.md). No provider, benchmark result or implementation authorization is implied.


23 October 2026. Public-source research and product planning; no provider accounts, paid calls, live trades, wallet signing, deployment or feature implementation. Findings are documentation observations, not Bloom benchmarks. AstraSol infrastructure/code remains untouched. Current owner requests supersede older five-network and native-post naming statements.

## 1. Decision register for this update

| Item | Status |
| --- | --- |
| Founding league qualification | Approved: automatic cumulative launch-to-activation net cash PnL, proposed initial tier mapping, discoverable information/privacy controls, one $10,000 founding paper allocation without eligible refills, then monthly official scoring and paper funding |
| Automated buy/sell orders on all supported networks | Confirmed product intent, including price/market-cap/percentage triggers and multiple successive entries/exits; exact execution targets and practical scale unvalidated |
| Unlimited order count | Owner ambition retained; no arbitrary product slot cap proposed. Infinite simultaneous resource use or guaranteed fills cannot be promised. Any practical active-order limit needs an explicit owner decision |
| Chatbot as a limited-permission action assistant | Confirmed intent, distinct from full autonomous portfolio management; free/paid entitlement recommendation remains pending |
| Cloud autonomous trading | Investigation requested; shared cloud execution recommended, not provisioned or approved as a vendor choice |
| Short AI overview for every token | Confirmed surface/coverage ambition; truthful sparse-data fallback required, not invented identity or cause |
| Native social post name | Bloop (plural Bloops), superseding native posts previously called Blooms; product remains Bloom, social workspace remains B |
| Followed-user activity notifications | Confirmed configurable capability: follows, buys, sells, Bloops, theses; sender/recipient privacy/defaults pending |
| HyperEVM, Arc, Ink at launch | Owner adds them to Solana, Ethereum, Base, BNB Smart Chain and Robinhood Chain: eight-network launch scope. Added chains start at the developing-depth tier, with the same integrity standards |
| Faster/cheaper cross-chain trading | Confirmed goal; comparison and routing design requested. No verified superiority or bridge implementation |
| Standalone automatic copy trading | Feasibility and pricing investigation requested, not yet an approved public-launch feature |
| Model experiment | Add action-assistant and token-overview workloads; preserve deferred staged sequence and disabled paid execution. Old budget does not automatically cover this expansion |

## 2. Orders: one execution system, several ways to instruct it

Recommend conventional order entry and natural-language instructions both compile into a reviewed, typed order plan. A deterministic execution engine monitors the approved conditions and acts when eligible. An LLM should not run on every tick or be required to evaluate a simple numeric trigger. AI can research or propose a plan; it cannot change a confirmed threshold, quantity or permission to manufacture a fill.

Distinguish price-constrained limit orders from conditional market/stop orders: a trigger crossing starts an attempt, not a guaranteed exact market-cap fill. A true limit enforces the worst permitted executable price and can remain unfilled. User-chosen slippage, expiry, venue/asset restrictions and remaining budget apply to conditional swaps. Partial fills and failures remain visible; no automatic relaxation of constraints.

Example plan: buy 100 USDC below $2m market cap; buy another 100 below $1.5m; sell 25% of the original filled quantity at +30% relative to its entry reference; sell another specified quantity at +60%. UI must resolve whether percentages refer to price, portfolio PnL, original quantity or remaining balance. Buying 25% after a previous sale is ambiguous without that basis. Market cap requires a named supply definition (circulating cap versus FDV), trusted token identity, source/time and a price reference. No automatic trigger if required supply is unknown. Supply changes can cross a market-cap threshold without a price change and must have an explicit policy.

Order graph needs dependent legs, one-cancels-other behavior, reservation of funds, account-wide aggregate budgets, allowance/gas checks, cancellation races, deduplication, partial-fill state, replay/reorg handling and token migration/pool changes. Hundreds of instructions cannot each independently spend the same balance. Each leg defaults to one execution unless repetition is explicitly authorized. External wallet connection alone grants no background signing; offline execution requires a compatible scoped permission mechanism.

Speed design: pooled per-market streams, indexed trigger conditions, workers near chosen RPC/venues, quote preparation, idempotent submission, backpressure and failover. Avoid polling per user/order and avoid an LLM in the execution-critical numeric path. Measure market-event arrival, condition evaluation, signing, submission, inclusion and finality separately, with p50/p95/p99, failed fills and net execution cost. No latency number or 'faster than Pump' claim is approved before matched tests.

Unlimited means the owner seeks unrestricted useful order creation and ladders. Recommend no artificial subscription slot limits; shared indexes and compact dormant orders control cost. Creation-rate abuse protection is distinct from a paid order cap. Active capacity is finite; publish any practical constraints after load testing and obtain owner agreement rather than silently contradicting the ambition. Cancel/pause/revoke must remain accessible when AI quotas are exhausted.

Evidence: Pump's terms describe conditional attempts, automated monitoring and potential partial/non-execution [S1]. Jupiter currently documents Solana triggers, OCO/OTOCO, private off-chain orders and custodial V2 vaults [S2]. These are reference capabilities, not proof of all-token/all-network support. Jupiter V2's documented custody configuration must not silently replace Bloom's user-control decision; Privy itself supports multiple control configurations [S3]. Prefer a common Bloom order contract with independently verified venue adapters, rather than assuming one provider covers all eight chains.

## 3. Assistant permissions and proposed free/paid package

Three modes should be visible and independently scoped:

1. Research/prepare: read approved information and draft a plan; no execution authority.
2. Instruction assistant: execute an exact reviewed instruction or bounded standing rule, with expiry, permitted networks/assets, aggregate allocation and revocation. This matches the owner wanting to make the decisions while the assistant performs the trading.
3. Autonomous manager: select/reallocate among approved strategies within a broader explicit mandate, as previously approved. Paying or asking a research question does not silently enable this mode.

A single confirmed instruction can authorize later trigger execution; do not require repetitive confirmation at every fill within its scope. Ask only for changed/ambiguous permissions or a materially different plan. The model proposes actions; deterministic policy checks and a separate constrained signing service authorize them. Never place wallet secrets in prompts. Tool outputs, token pages and imported posts are untrusted evidence, not permission grants. Privy documents enforceable policy controls [S3]; a generic agent framework alone does not establish them.

Recommended commercial structure, pending owner approval:

| Capability | Free | Paid |
| --- | --- | --- |
| Assistant research and portfolio questions | Useful quality, bounded inference usage | Larger usage/deeper research when warranted |
| Basic immediate actions or fixed-trigger plans | Draft, explain and submit after explicit approval; modest measured AI allowance | Higher allowance, more complex plan construction |
| Conventional manual order entry | Available independently of AI allowance | Same permission and execution integrity |
| Paper action assistant | Included within measured compute allowance | More extensive experiments/analysis |
| Ongoing discretionary research/reallocation | Preview/explain; no automatic free entitlement proposed | Existing paid autonomous-manager offering within mandate |
| Cancel, pause, inspect and revoke | Always accessible | Always accessible |

No final message quota, token budget, price or active-order cap selected. Persisting an already authorized fixed rule should not require an LLM subscription just to compare a price. Genuine ongoing intelligence is different recurring work. Payment widens model eligibility, never signing authority or justification for an expensive model. A free model must meet the same action-correctness threshold; if it cannot, clarify or decline that task rather than execute a lower-quality interpretation.

## 4. Cloud execution: likely useful operationally, unproven financially

Recommend an always-on shared cloud service for event ingestion, deterministic orders, scheduled agent work and reconciliation. This works while a phone is offline and can reduce dependence on device uptime. It does not inherently improve strategy returns, remove network latency or guarantee profit. Test against local/device and single-worker baselines for availability, delay, missed/duplicate orders, fill quality and net outcome.

Use isolated per-user state/permissions with shared infrastructure, not one VM or GPU per user. Keep model inference via interchangeable APIs initially; compare self-hosting only when measured volume, licensing, privacy and utilization justify it. Service placement differs by chain/provider. Durable state, safe failover, withdrawal/revocation, recovery drills and separation of signing from model interpretation are required. No AstraSol servers are assumed available.

Cost anatomy: compute + durable database/queues + RPC/indexers/streams + model/tool calls + observability + key/signing services + support/security + any fee sponsorship. Network fees are real even if billed to the user rather than Bloom. DigitalOcean publicly lists a 4 GiB/2-vCPU basic VM at $24/month [S4]; two such machines are $48/month compute only. This is an arithmetic illustration, NOT a production capacity design, complete cost, SLA or procurement request. Production sizing requires the eight-chain load profile.

Break-even formula: incremental net subscription/execution revenue minus shared fixed infrastructure, marginal data/inference/signing/support, rebates/referrals and any subsidized execution or loss exposure. Do not assume all trading fee revenue belongs to Bloom. Measure retention and execution benefit without optimizing the product for unnecessary trades. Economics remain unresolved until traffic and fee allocation are modeled.

## 5. Token overview on every token surface

Recommend a short source-backed overview: what the project/token claims to be, distinctive theme/use, observed attention changes, and verified creator/deployer information where available. Every token page gets the component, but an unknown token may truthfully say 'Project purpose not verified; creator identity unknown; no supported explanation for recent attention.' Never fill absent facts from the ticker or an LLM's memory.

Pipeline: canonical chain+contract identity -> on-chain metadata/deployer/protocol facts -> project links and attributed claims -> licensed social/news evidence and measured activity -> compact structured evidence -> low-cost summarization -> claim/source checks -> cached card with time, citations and uncertainty. DEX Screener documents profile descriptions/links and market endpoints [S5]; profile claims are not identity verification. Deployer address is not a proven human developer. A volume spike, paid boost or social coincidence does not prove why a token is trending. Display measured observations separately from plausible explanations.

Share one public evidence-based card per token/language/version across users; never cache private portfolios into shared summaries. Refresh on material new evidence, not every view or trade. Hot tokens can update more frequently; long-tail tokens get metadata-first fallback and queued/on-demand enrichment. 'All tokens' is a coverage experience goal, not a promise of fresh omniscient research for every contract instantly. Validate source rights, stale/deleted social handling and correction paths.

Pump public pages expose token descriptions and social content, but this review did not verify an official technical description of its claimed AI-summary pipeline, underlying models or private feeds. Do not mistake issuer-written copy for verified AI analysis. Public UX and licensed/public inputs can inform an independent implementation; no private code/API access, scraping bypass or source copying occurred.

Initial model candidates, not winners: DeepSeek V4.1 Flash and Claude Haiku 5.5 for compact evidence-grounded summaries and simple instruction extraction; Gemini Flash/Flash-Lite variants for fast multimodal/structured tasks; Claude Sonnet 5.5 and qualified stronger candidates for genuinely complex plans; retain existing Qwen/Mistral/GLM/MiniMax and other approved experimental challengers with fresh endpoint checks. Current primary model catalogs support tool-use candidates [S6–S8], but tool support is not measured trading correctness. Existing OpenAI candidates remain in the preserved cohort; this update does not select or reprice them. Jev stays a classifier challenger, not a signer or sole factual source.

Illustrative inference-only economics at DeepSeek's documented peak uncached $0.30/M input and $1.20/M output [S6]: a 3,000-input/250-output summary costs $0.0012; 100,000 generations cost $120. An 8,000-input/1,000-output simple action interaction costs $0.0036; 100,000 cost $360. These assume total billable tokens exactly as stated and exclude retries, reasoning excess, search, validation, data, hosting, tax and multi-turn context. They are not complete-service quotes. Shared caching reduces generations relative to views. The expanded experiment must measure all-in completed-task cost and adverse tails before free quotas are chosen.

## 6. Notifications and privacy

Confirmed configurable notifications: a followed profile follows someone; buys; sells; publishes a Bloop; publishes a thesis. Proposed additional categories: public livestream start, thesis update/retraction, public project announcement, opted-in tournament start/result. Keep categories independently selectable, with immediate/digest/mute and noise controls. Aggregate partial fills rather than sending one alert for every execution fragment; label live versus paper. Never label a transfer as a purchase or a failed order as a completed trade.

Recommend a two-sided permission model: recipients choose what to receive; the actor chooses which activity Bloom broadcasts and to whom. Public Bloops/theses follow their audience; trade and follow-graph broadcasting should be explicit opt-in, with public/followers/friends/private and optional delay where appropriate. Scheduled orders, unsigned intent, private groups and unlinked wallet identity must not leak through alerts. A disabled broadcast should not invalidate private portfolio records or already-approved league accounting. Users choosing public leagues/copy-provider status accept the separate published disclosure contract; they cannot selectively hide losses while claiming a complete verified record.

Trade-off: always-on broadcasts give followers more data but can expose strategies, deter participation and create front-running/copying pressure. Recommendation is useful voluntary transparency plus neutral public-chain research, not mandatory exposure to subsidize followers. Public blockchain transactions may still be independently observable; disabling Bloom notifications does not make an on-chain address secret. Do not re-identify a deliberately unlinked wallet just to bypass the user's setting. Sender opt-in and defaults remain owner decisions.

## 7. Eight-network launch coverage and later candidates

Solana and Robinhood Chain retain the highest day-one depth target across all five intelligence areas and capabilities. Ethereum, Base, BNB Smart Chain, HyperEVM, Arc and Ink have developing initial depth advancing toward parity; Ethereum may receive additional depth where feasible. All eight inherit launch research, wallets, manual trading, AI trading, paper trading and the new automated-order target. Lower depth does not weaken authorization, identity, accounting or evidence standards.

| Added chain | Current primary evidence | Work before supported status can be claimed |
| --- | --- | --- |
| HyperEVM | Hyperliquid docs identify mainnet chain 999 and HYPE gas [S9] | Separate HyperEVM from HyperCore order books/perps; verify providers, streams, wallet permissions, DEX routes, migrations and order support |
| Arc | Circle announced public mainnet 16 September 2026 and USDC gas [S10] | Verify exact native gas/USDC representation, token decimals and contracts, actual liquidity, indexer history, bridges and permission adapters |
| Ink | Official docs list mainnet chain 57073, ETH gas, RPC/WSS and subblock stream [S11] | Distinguish early subblock signals from finalized state; verify routes, indexer coverage, chain reorg/finality and recovery |

This confirms documented mainnet existence, not Bloom integration readiness. Check both market and data coverage on each chain. A network's existence or EVM compatibility is not proof of every-token fills or reliable historical simulation. Required capability gaps must be presented to the owner, not silently downgraded.

Future research shortlist (not added to launch): Arbitrum One first for EVM integration reuse and DeFi route assessment [S12]; Avalanche C-Chain for another EVM ecosystem [S13]; Sui for differentiated architecture/markets, with separate object-model wallet/execution work [S14]. Native Bitcoin and the future Bloom chain remain previously recorded separate long-term work. Compare demand, incremental users/liquidity, source rights/history, supported assets/venues, provider coverage, permission model, gas, bridge trust and support cost before choosing the next network; no unsupported market-share ranking is claimed.

## 8. Cross-chain execution and Pump Bridge comparison

Recommend one Bloom cross-chain purchase experience over a route-selection layer, comparing independently qualified providers rather than building a new bridge/security protocol at first. Separate 'buy completed on destination' from final settlement and confirmation. Quote net output after source/destination gas, swaps, spread/impact, provider and Bloom charges. Select fastest/cheapest/balanced within trust and user-permission constraints; UI can expose the trade-off. Use destination prefunding only with explicit allocation; count idle capital and rebalancing costs.

Primary docs show Relay solver-filled destination actions with separate settlement [S15], LI.FI quote routing [S16], and a material risk in Relay Fast Fill [S17]: app collateral is held, and the app bears a permanent debit if the source deposit never lands. Do not assume faster fulfillment transfers no risk to Bloom or silently enable app-funded credit. A provider-first integration is not equivalent to accepting every provider feature.

Pump Bridge was referenced by the owner; public search surfaced launch/performance reporting, but a direct primary benchmark specification or source implementation was not verified in this pass. No reproduction of its internal bridge was performed. Do not adopt third-party headline speed numbers as a controlled baseline or assert Bloom will beat them. Future authorized comparative test: same direction/assets/size/time, warm/cold start, congestion, quote-to-spendable fill p50/p95/p99, success/partial/refund rates, total effective cost, settlement confidence, and who holds funding/credit risk. Assess supported routes before any transactions; measured tests require a separately approved execution budget.

Do not route one side of a trade through a bridge without tracking the other side, retry ambiguous payments, count in-flight funds twice or promise atomic refunds when the route cannot provide them. Provider fallback must be within existing permissions and only after reconciliation. Own bridge protocol or large liquidity inventory is a separate proposal, not implied by 'reverse engineer'.

## 9. Standalone copy trader

Recommend a separate optional Copy mode under automation, distinct from an AI-selected copy strategy. User chooses source wallet/profile, allocation and rules; a confirmed source trade becomes an event feeding the same order engine. No LLM is required per copied trade. Shared listeners amortize observation, but every follower still needs sizing, execution, signing, reconciliation and support; cost scales with fan-out, not just number of leaders.

Copying must specify proportional/fixed sizing, minimum liquidity, price deviation, maximum allocation/exposure, permitted assets/chains, leverage policy, and whether to copy only new entries or existing positions. Sell based on follower-owned attributable quantity, not the leader's raw amount. Do not mirror deposits, gifts, self-transfers, unsupported contracts or pre-positioned holdings as buys. Handle source reorgs, missed exits, partial fills and multiple leaders holding the same token. A trader may exit before followers arrive, sell into followers, receive promotional tokens or profit elsewhere; leader returns are not follower returns. Report actual net follower results, source-to-follower delay and skipped trades. Consider capacity limits based on executable liquidity, not falsely equal fill promises.

Commercial options: (A) free core copy plus standard disclosed execution fees, paid advanced analytics/rules; (B) all live copy paid subscription, paper preview free; (C) separate per-copy/performance charge. Recommend A only if measured contribution margins support it; otherwise a transparent paid operating allowance under B. Avoid fee stacking or leader rewards proportional only to follower turnover. A free paper preview and basic single-source live pilot are recommended test cohorts, not approved entitlements or numerical production limits. No extra copy fee or performance fee is selected.

Legal feasibility is a distinct workload: ESMA Q&A 2463 says crypto copy-trading services need case-by-case service classification under MiCA [S18]. Changing the label to a tool or removing the LLM does not settle that question. Existing geographic/provider work should assess this exact product, not reopen unrelated legal micro-decisions. Scope and launch timing for standalone copy remain pending.

## 10. Experiment extension and next preparation

Add S13 bounded action assistant and S14 token overview as distinct workloads, with dry-run tools and independent grading of interpretation versus policy enforcement. The new addendum and 24 scenario seeds are saved under the experiment extensions directory. These are test design artifacts, not executed tests or sealed held-out material. Preserve original snapshots, manifests and archived budgets. Regenerate case roster, adapters, reference answers, pricing, token/tool limits and review before any paid run. Existing $350 historical planning envelope is not automatically enough for new work.

Measure free/paid quality-cost routing, ambiguity, structured orders, authority changes, cancellation races, wrong-chain/ticker confusion, injection, unavailable sources, unknown dev identity, contradictory evidence, stale trends, multilingual narratives and source attribution. Test simplified no-model and small-model baselines. No model winner or safe trading approval can be inferred from a language benchmark.

Grouped pending owner choices: free agent entitlement and pricing; practical interpretation of unlimited active orders; notification broadcasting defaults; whether standalone copy is launch scope; exact latency/economics targets and any bridge credit risk. New eight-chain and Bloop requirements are recorded now. Public research is completed for this pass; integration validation, real latency comparisons, model evaluation and capacity proof remain future authorized work.

## Primary sources checked 23 October 2026

S1 https://pump.fun/docs/terms-and-conditions — conditional-order behavior; not source code or AI-model disclosure.
S2 https://developers.jup.ag/docs/trigger — current Solana trigger architecture and custody configuration.
S3 https://docs.privy.io/security/wallet-infrastructure/policy-and-controls — configurable ownership and policy enforcement.
S4 https://www.digitalocean.com/pricing/droplets — compute-only price reference.
S5 https://docs.dexscreener.com/api/reference — token profiles and market endpoint inputs.
S6 https://api-docs.deepseek.com/quick_start/pricing/ — DeepSeek V4.1 Flash current mapping and peak/off-peak token prices.
S7 https://ai.google.dev/gemini-api/docs/models — current Gemini model catalog; capability claims are vendor claims.
S8 https://platform.claude.com/docs/en/models/overview — current Claude model catalog, tool support and base prices.
S9 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm — HyperEVM mainnet/gas; recheck version-specific limitations before implementation.
S10 https://www.circle.com/pressroom/circle-launches-arc-mainnet-an-economic-operating-system-for-the-internet — dated Arc mainnet launch announcement.
S11 https://docs.inkonchain.com/general/network-information — Ink mainnet and stream endpoints.
S12 https://docs.arbitrum.io/get-started/arbitrum-introduction — Arbitrum chain architecture.
S13 https://build.avax.network/docs/primary-network — Avalanche C-Chain EVM architecture.
S14 https://docs.sui.io/develop — Sui development and object model.
S15 https://docs.relay.link/how-relay-works — solver fill and settlement separation.
S16 https://docs.li.fi/api-reference/get-a-quote-for-a-token-transfer — route/quote fields.
S17 https://docs.relay.link/features/fast-fill — app collateral and failed-deposit loss responsibility.
S18 https://www.esma.europa.eu/publications-data/questions-answers/2463 — crypto copy-trading classification.

## Owner response to research — 23 October 2026

The owner endorses the preceding research direction with the network-priority change above and requests a focused free/paid agent decision next. Broad agreement does not make unmeasured performance or cost claims verified. Exact free/paid entitlements are now compared in [the pending capability proposal](FREE-PAID-AGENT-CAPABILITIES-PROPOSAL.md). Provider selection, numerical quotas/prices, standalone-copy launch placement and paid execution remain open.


## Agent capability approval — 23 October 2026

The owner selected [Option 2](FREE-PAID-AGENT-CAPABILITIES-PROPOSAL.md): free user-directed actions within a measured AI allowance; paid deeper assistance and ongoing autonomous management under explicit mandates. This supersedes pending entitlement-selection language above. Exact quotas/prices, model selection and manager-expiry rules remain open; standalone copy-trading packaging remains separate. No implementation or spending.


## Standalone copy decision pending — 23 October 2026

[The copy-trading proposal](STANDALONE-COPY-TRADING-PROPOSAL.md) presents public-launch scope and free/paid packaging together. Option 2 is recommended, not approved: core spot live/paper copying, useful free access, paid advanced analysis/management, shared execution infrastructure and normal disclosed execution fees without an additional copy/performance fee. Numerical economics, source admission and regional validation remain open.


## Standalone copy Option 2 approved — 23 October 2026

The owner approved [core standalone live/paper spot copy trading](STANDALONE-COPY-TRADING-PROPOSAL.md) at public launch, useful free copying, paid advanced value, the proposed protections and standard disclosed trading fees without an additional copy/performance fee. This supersedes pending scope/package language above. Source admission/privacy, numerical quotas/prices, leader compensation and provider/regional validation remain open. No implementation or spending authorized.


## Allocation approved; always-on operating model pending — 23 October 2026

The owner approved [copy allocation Option 2 with paid Option 3](COPY-ALLOCATION-AND-EXECUTION-PROPOSAL.md): flexible user-controlled portfolios plus dynamic management for paid clients under an explicit mandate. This supersedes pending allocation-choice wording. [Always-on automation options](ALWAYS-ON-AUTOMATION-PROPOSAL.md) are now pending; shared resilient cloud operation is recommended, not a provider or spending approval. No implementation or AstraSol resource allocation.


## Shared cloud automation approved; control center pending — 23 October 2026

[Always-on automation Option 2](ALWAYS-ON-AUTOMATION-PROPOSAL.md) is approved, superseding pending operating-model wording. [Control center options](AUTOMATION-CONTROL-CENTER-PROPOSAL.md) are pending, with a unified hub plus contextual controls recommended. Preserve advanced desktop/mobile capability parity and distinct layouts. No implementation, vendor selection, spending or AstraSol resource allocation.


## Subscription transition approved; notification/privacy defaults pending — 23 October 2026

[Subscription-change Option 2](SUBSCRIPTION-CHANGES-AND-RUNNING-AUTOMATION-PROPOSAL.md) is approved, superseding pending transition-policy wording. Funding, duration and detailed commercial settings remain open. [Notification and activity-privacy defaults](NOTIFICATIONS-AND-ACTIVITY-PRIVACY-PROPOSAL.md) are pending; broad public-wallet discovery and private operational alerts remain distinct. No implementation, spending or billing changes.
