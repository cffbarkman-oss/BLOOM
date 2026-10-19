# BLOOM COMPLETE PRODUCT VISION

**Owner revision — 2026-10-19, after the recovery snapshot:** [current owner direction](../../OWNER_DIRECTION_2026-10-19.md) governs the explicit changes below. The original version remains at `0bb590d` (PR #5); reports 01/02/09 and visual/reviewer artifacts are historical and unchanged. Home of DeFi, core community, Option B, future blockchain/marketing-token intent and launchpad sequencing are now confirmed. AI access/packaging is reopened; earlier premium/free assumptions are historical. Recommendations remain proposals; no implementation is authorized.

19 October 2026. **A complete future-product blueprint for owner review, not an implementation authorization.** Historical capability intent and new design choices are kept separate. Refer to the [historical register](02_HISTORICAL_DECISION_REGISTER.md) for approval evidence and the [UX blueprint](04_COMPLETE_SCREEN_AND_UX_BLUEPRINT.md) for individual screens.

## The product Bloom is trying to become

Bloom should let a person move from a market question to a defensible research view in one continuous workspace: find an asset, understand its market and liquidity, examine the participants and developer history, inspect possible coordination, read social context, test an explanation against evidence, save the work and monitor what changes. An eventual separately authorized trading surface can act on that research. Portfolio review then closes the loop by showing what actually happened, including fees, missing data and mistakes.

That workflow was the historical **Home of Memecoins** / **Bloomberg Terminal for cryptocurrency** ambition (H03/F01–F36). The owner now confirms **Home of DeFi** as the ultimate destination, beginning with Solana memecoins and serving people across experience and account sizes. “Bloomberg” describes analytical depth, connected workflows and reliability; it is not a promise of equivalent datasets, institutional coverage, execution access or proprietary technology. Bloom begins with Solana speculative tokens. Its eventual breadth should grow around the same entity, evidence and time model, rather than attach unrelated tools to a navigation menu.

The approved long-term audience is broad. Beginners need understandable explanations; active traders need concise current information; researchers need reproducible historical claims; teams need private shared work. Progressive disclosure connects these needs: a readable default overview with precise warnings, then evidence drawers, detailed tables, charts and analytical workspaces. There is no requirement to force beginners through a dense professional layout or to hide essential risk information from them.

**Recommended initial commercial focus, R:** people who repeatedly research Solana tokens and currently move between market screens, explorers, wallet tools and social tabs. Validate that recurring job with a small cohort of active traders and researchers while preserving broad eventual access. The core benefit to prove is reduced research effort and better evidence comprehension, not more trades or guaranteed returns.

## One connected terminal

The mature product has five connected areas: **Markets** for situational awareness, **Explore** for discovery and screening, **Intelligence** for token/wallet/developer/relationship investigation, **Research** for AI/notebooks/comparison, and **My workspace** for watchlists/alerts/portfolio/saved layouts. A core **Community** area now joins that product vision; its navigation label/layout remain proposals. Names and navigation are R proposals. A persistent address/name search, recent entities and an always-visible chain identity connect them. Future Trade and Ecosystem areas appear only after their individual approval gates.

The same token selected in a market table can populate a chart, wallet-flow panel, risk inspector and research note. Time ranges and evidence snapshots remain explicit. Users can choose a shared time range across panels, or deliberately unlock one panel; Bloom marks mixed time scopes rather than creating an apparently synchronized story from different periods. Clicking an alert opens the exact triggering observation and the current view, so a changed value does not erase the original reason.

Every research object has durable identity: chain + mint for assets, chain + public address for wallets, program/transaction identifiers for on-chain facts, and source-specific identifiers for social/news events. A symbol or profile name is display metadata, never the join key. A claimed developer or wallet cluster has a separate attribution record with its own evidence and confidence. This design is R; its purpose is to prevent familiar names from silently joining unrelated entities.

## Product-wide trust contract

This extends the historical provenance/freshness/coverage/confidence direction (H18/H24/F48). The exact schema and thresholds remain proposed.

| Dimension | What a user should see | Required product behavior |
|---|---|---|
| Observation versus interpretation | “Wallet A received X at slot Y” versus “pattern consistent with coordination” | Distinct labels and evidence paths. A graph edge is not proof of common ownership. |
| Freshness | Event time, last successful observation, source lag and stale badge | Fetching old data again does not make the underlying event current. |
| Coverage | Specific fields/window/venues covered, denominator and exclusions | “3/5 flags observed” means three tracked flags resolved, not 60% safe. |
| Confidence | What confidence refers to and the method version | Attribution, measurement reliability and predictive uncertainty are separate. No default-high value. |
| Missingness | Pending, unavailable, unknown, stale and error with useful reason | Unknown: a check could not resolve a fact. Unavailable: no applicable source/method/coverage. Error: attempted processing failed. |
| Source disagreement | Both values, their scopes/times and reason for conflict | Do not average incompatible liquidity snapshots or let AI pick a preferred answer silently. |
| Synthetic content | Persistent mock disclosure plus local provenance | Mocks never fall back silently into live pages or exports. |
| Reproducibility | Snapshot/as-of timestamp, method version and supporting evidence | Saved research can be inspected as originally seen; later corrections are linked. |

Pending describes active work, not an excuse for an endless spinner. A timed-out request becomes an error or an explicit unavailable result, with retry behavior appropriate to the source. No position in a table, empty badge, green icon or clean-looking card may imply that missing checks passed.

AI summaries and conversational research remain intended, but the owner explicitly reopened access and packaging. The former free-summary/premium-only-Assistant split and locked illustrations are historical. No free tier, paywall, price or quota is selected. Wherever information is displayed, material warnings and coverage limits remain visible; the Assistant remains research-only.

## 1. Market intelligence and monitoring

**Historical core:** real-time market data and discovery. **New proposed detail:** the full monitoring workspace below, requested for design by R01 §6.1.

The market dashboard should answer “What changed, where is activity moving, and what is the quality of that picture?” The top strip shows selected-universe capitalization/volume, liquidity movement, market breadth and observation coverage. Universe selection is explicit: Solana tokens indexed by an approved source is not all cryptocurrency. Excluding tokens with missing prices changes the denominator and must be visible.

A sortable market table provides price, selected-window change, market cap or FDV with clear supply basis, traded volume, pool liquidity, token/pool age, volatility estimate and data age. A user can add sector, launch state, concentration and attention columns. Price, FDV and market cap cannot share an unlabeled “value” field. A very small trade in a thin pool should not make the interface imply a whole supply could exit at that price.

Heatmaps can size tiles by market cap, liquidity or volume and color them by return or activity change. The legend always names both encodings. Missing-cap assets appear in a separate bucket instead of disappearing. Clicking a tile selects the token and exposes market/risk context before offering deeper investigation. Sector and narrative groups are provisional classifications, with source/method shown; grouping is not an endorsement.

Separate feeds show new launches, new trading pools, liquidity migrations, unusual volume, gainers/losers and large movements. Users can switch between raw activity and a manipulation-aware view. Suppressing suspected artificial activity must preserve the raw measurement and explain the adjustment; hiding unwanted evidence behind an opaque “quality” number is inappropriate.

Lifecycle timelines connect mint creation, first indexed trade, liquidity additions/removals, migrations, major holder changes, social spikes and relevant authority updates. “First seen” is source coverage, not necessarily creation time. Regime panels can summarize measured volatility, breadth and liquidity conditions; any inferred label such as risk-on uses an explicit method and uncertainty, not a confident forecast.

Historical comparisons align the same universe definitions and observation windows. Correlation matrices require a minimum overlap, disclose sampling frequency and show thin/missing overlap. Small illiquid assets with stale prices should not appear strongly independent merely because they did not trade. Event calendars carry scheduled/confirmed/cancelled/estimated status, timezone and source. Users can save monitoring layouts and send a selected subset to a screener or notebook.

## 2. Professional charting

**Historical core:** a professional analytical experience; chart breadth was largely assistant discussion/current design request. **R detail:** an expandable chart canvas paired with explicit market and data controls, rather than a chart treated as a source of truth by itself.

The default token page keeps the approved Market/Risk priority. An advanced chart workspace can be entered from Market. It identifies asset, pair/pool or consolidated market, quote currency, source, interval and current as-of time. Candles, line, area and volume form the useful base; other chart types are added when they answer a tested job. Indicators and drawing tools operate on a named dataset with warm-up requirements. An unavailable historical interval is a gap, not a fabricated flat candle.

Multi-chart layouts share token, range or crosshair selectively. A researcher can compare the token against SOL, a peer, liquidity or a narrative index. Normalized-return mode states the base time. Layouts preserve indicator parameters, pool/source selection and annotations. Unsaved workspace changes are distinguishable from a named template.

Layers may show transactions, selected wallet purchases/sales, concentration changes, authority events, liquidity changes, social/news events and AI annotations. Each has independent visibility, filtering and a legend. A wallet “buy” marker must be classified from supported transaction evidence, not merely a transfer. Social markers show publication and collection time. AI annotations link to evidence and are visually distinguishable from observed events.

Liquidity visualization should match the venue: pool reserves for a basic AMM, active-bin/range liquidity for supported concentrated models, order-book depth where applicable. A depth estimate includes hypothetical size and price impact; it is not executable liquidity or a guaranteed fill. Non-comparable venue measures should not be summed as if identical.

Historical replay should freeze information at a selected historical time. Revealing later labels, later developer outcomes or hindsight-selected survivors contaminates the exercise. A visible replay badge, frozen evidence set and clear return-to-current action prevent confusion. Chart alerts save the exact condition, interval/source and stale-data behavior. Initial chart library choice remains open: using an existing library requires its own license and product-access assessment (W02).

## 3. Advanced token discovery and screening

**Historical intent:** discovery and a token intelligence nucleus. **R detail:** a queryable discovery system where the inclusion/exclusion logic is inspectable.

Discovery combines distinct starting lists: recently created, newly trading, migrating, trending, unusual activity, liquidity acceleration and wallet accumulation. Avoid presenting them all as “opportunities.” A token can trend because of coordinated promotion or thin-liquidity price manipulation. The UI should show why it entered the list and what evidence supports that trigger.

A filter builder supports age, pool type, liquidity range/change, volume/turnover, momentum, volatility, holder concentration/trend, developer-history coverage, wallet patterns, social traction and specific risk flags. Filters include time windows and explicit missing-data handling: require known values, include unresolved candidates, or show them separately. Unavailable is never coerced into zero concentration or “no risk.” Counts show how many candidates were excluded for missing coverage.

Saved screens have versions, column sets, alert settings and a readable explanation. A natural-language query such as “young tokens with growing liquidity and a rising count of independent buyers” should generate an editable query, define “young,” define independent-buyer assumptions, and ask for required missing choices. The Assistant cannot bypass query validation by inventing an unsupported signal.

Manipulation-aware presentation uses independent facets: venue diversity, trade-size distributions, repeated counterparties, concentrated early acquisition, liquidity changes, funder relationships and unusual social amplification. Display the observations and competing explanations. An alert for apparent whale accumulation should distinguish one wallet from a related-wallet cluster and identify possible exchange/LP/program accounts. A ranking trained on later winners must not be marketed as validated early detection.

Compare candidate sets over time, including delisted/dead tokens and missing-source periods. Historical screen evaluation uses features available at the time, fees/slippage when outcome analysis is relevant, and out-of-sample windows. A “missed winner” story is not enough; false positives, coverage and opportunity costs matter. Reliable watchlist/discovery alerts can become valuable paid convenience after their quality is demonstrated.

## 4. Smart-wallet intelligence

**Historical intent:** wallet tracking, analytics and smart-wallet context. The analytical domain stays AstraSol-owned unless a separately approved shared interface provides it.

A wallet profile should show observed holdings, transactions, token exposures, trading behavior, available history and explicit role/label evidence. Navigation follows a wallet from a token holder row into that profile and back with the original token/time filter preserved. Read-only public-address research should not require wallet connection or imply verified personal ownership.

Performance tables separate realized P&L, marked unrealized P&L, fees, transfers and unknown-cost lots. Importing assets from another wallet does not create free profit. Airdrops, token rebases/fees, unpriced assets and incomplete history are flagged. Show coverage such as “priced positions X/Y; history starts at T” next to estimates. Exit-aware mark values can be shown separately from last-trade valuations, with size and assumptions.

Behavioral views can summarize holding duration, entry/exit timing, position sizing, concentration, recurrent venues and reaction to launches/events. Rankings should permit time-window/cohort selection and include drawdown, turnover, fee burden, sample size and history completeness alongside returns. “Smart” is a provider-defined classification, not certification of identity or future profitability.

Survivorship is a major design risk. Include inactive and failed wallets where coverage permits, retain historical cohort membership, and explain when source coverage only follows current winners. Out-of-sample persistence matters more than a spectacular selected period. Mirror/copy-trading research should estimate delay, crowding, liquidity and possible uncopyable funding/airdrops before suggesting that observed returns are replicable.

Wallet clustering should expose typed links: direct transfer, shared funder, common transaction, timing similarity or provider attribution. Users can inspect individual edges and hide weak inference links. A common exchange withdrawal, relayer or funding service can connect unrelated people. Labels should state what was observed, not casually identify people as insiders. Follow alerts specify event scope and confidence threshold; stale classification cannot silently trigger current accusations.

## 5. Developer reputation and token history

**Historical intent:** understanding previous launches and developer behavior. **Unresolved:** engine owner, attribution method and any reputation/outcome scoring.

A developer page is a role-aware history view, not a presumed real-world identity profile. Mint creator, transaction signer, upgrade authority, metadata updater, launch initiator and liquidity provider can be different addresses. The page shows which role is directly observed and which relationship is inferred. Verified ownership links, if later supported, need a separate evidence/consent model.

A launch-history table lists mint, date/first coverage, launch mechanism, initial liquidity, authority state, observed later liquidity events, current data coverage and factual last observed activity. Each row opens its historical token view. A summary rollup says which event is most recent across covered tokens; expanded detail shows each token's activity and missing periods. No unapproved inactivity threshold is restored by renaming it.

Potential signals include repeated deployment templates, funding paths, shared metadata authorities, authority transfers and recurring liquidity removals. Repeated launches may reflect a legitimate platform or service, so a funding connection alone cannot establish culpability. Outcomes need a defined horizon and reference set: missing market data is not automatically a rug or abandonment, and later price decline alone does not prove malicious conduct.

If reputation indicators are pursued, prefer dimensions such as attribution strength, history coverage, observed authority actions and repeated event patterns over a single moral score. Each indicator names its evidence and method version. Users should be able to challenge a label and see correction history. High attribution confidence answers “is this connection well supported?” It does not answer “was the prior history clean?”

## 6. Insider, bundle and manipulation intelligence

**Historical intent:** bundle/insider analysis. **R detail:** an investigation workspace joining launch timeline, supply distribution and relationship evidence. No detector or shared engine ownership is approved by the visualization design.

Use three coordinated panels: a time strip showing launch/early acquisition, a supply ledger showing cohort holdings at a named snapshot, and a graph of relevant wallets/transactions. Selecting a time interval filters the other panels. Selecting a cohort highlights the same wallets and supply denominator. A plain evidence table remains available for users who cannot interpret a graph or use assistive technology.

Keep several concepts separate: directly evidenced bundle inclusion; tightly timed acquisition; common funding; possible common control; and potential insider access. One does not establish the next. Where a direct bundle record is absent, say coordinated acquisition hypothesis rather than confirmed bundle. “Insider” has stronger meaning and needs stronger evidence than buying early.

Volume investigations can compare raw reported volume, distinct economic participants under stated assumptions, repeated round trips, funding flows and cross-venue behavior. Wash-trading claims require a documented method and false-positive evaluation; market making, arbitrage and routing can produce repetitive patterns legitimately. Charts must preserve raw data alongside derived flags and show excluded program/LP/exchange addresses.

Confidence needs a defined interpretation. If empirical calibration exists, describe the labeled validation set, period and false-positive characteristics. Otherwise use a qualitative evidence-strength label and do not present an invented percentage as probability. Display alternative explanations and missing data. A user should be able to open the transaction evidence behind a disputed relationship and understand why the conclusion remains uncertain.

An apparent concentration-versus-bundle conflict can be useful: a group holding 19% across 11 wallets can coexist with an overall top-10 total of 22%. These synthetic proportions are a UI example, not a detector result. Every real comparison must use the same supply denominator, token-account aggregation, snapshot and exclusion policy. That consistency is necessary before AI explains a relationship.

## 7. Social intelligence

**Historical intent:** social context. **R detail:** attention, source credibility and narrative research; underlying social intelligence is not a new Bloom engine.

The social workspace groups token-linked posts, licensed news and narrative clusters. Users can inspect mention volume, unique observed authors, change rate, language/platform mix and sentiment distribution over time. Coverage names the sampled sources, collection window and matching rule. Ticker matches alone are ambiguous; contract-address links and contextual matches carry different confidence.

Influencer/attention views should expose observed reach/engagement, posting cadence, source history and possible paid/sponsored disclosure. Raw follower count is not influence on token demand. A velocity spike can be driven by reposts or bots, so show unique-author and duplication measures alongside raw mentions. A promotion-cluster graph highlights synchronization or copied text as observations, without claiming coordinated ownership as fact.

Narrative discovery can group tokens around memes, themes or events, with user-editable labels and examples explaining the cluster. News timelines distinguish publication, collection and event time. Deleted/restricted content respects source terms; retaining an archived excerpt requires rights, not just technical ability. A sentiment outage leaves volume available and sentiment unavailable independently.

Historical social/performance analysis must align point-in-time attention with market/liquidity observations, account for later source deletion and disclose selection effects. Correlation or a useful description is not a predictive trading signal. Do not market “social alpha” before prospectively testing incremental value over price/volume baselines and costs. Alerts can notify attention changes without promising price direction. X access can be material cost, so deep social coverage may remain limited until a licensed shared capability and economics exist (W13).

## 8. AI research and intelligence

**Historical intent:** evidence-grounded summary and ubiquitous Assistant, including comparisons; the former free/premium policy is now reopened. **R detail:** a research workspace built around verifiable claims and saved investigation, with no execution channel.

The token's evidence-grounded summary answers what the current evidence establishes, what remains unknown, which sources disagree and which areas the summary excludes. Each factual/analytical claim links to a stable evidence item. The Assistant adds follow-up questions, editable comparisons and cross-entity exploration, retaining visible token/chain/time context. Starting a broader-market question intentionally changes scope; the interface must not silently switch tokens under a conversation.

A research notebook stores a question, selected evidence snapshot, annotations, unresolved hypotheses and report version. A report includes as-of time, sources/coverage, methods, factual observations, interpretations, risk considerations, alternative explanations and gaps. New data creates a revision or refresh notice; it does not silently rewrite a previously shared conclusion. Users may compare notebook versions and see which underlying claims changed.

Natural-language screening produces a validated editable query before execution. Wallet explanations cite the transfers/trades and cost-basis limits behind behavioral summaries. Social summaries distinguish sampled attention from the whole market. Event explanations use “coincided with” where causation is not established. Risk explanations remain named independent facts/inferences; the Assistant cannot invent an aggregate score or profit target.

For “find 10 coins that started like this,” define chain, token-age alignment, comparison period, features, tolerances, dataset and coverage. Exclude future information from historical features; include failed/delisted comparables where data permits. Return four real matches if only four qualify. A similarity is a comparison under specified criteria, not a forecast of the same outcome. The user can alter criteria and see how the result changes.

Citation acceptance should require a resolvable evidence ID, compatible entity/time scope and support for the actual claim. A cited webpage that merely mentions the token is insufficient. Quantitative facts should come from typed source fields/calculations, not model-generated arithmetic. If evidence is inadequate, explain the gap and offer a valid narrower question. Confidence belongs to the evidence/method; model fluency is not evidence confidence.

Retrieved social/token metadata can contain malicious instructions. Treat it as untrusted content. Research tools have read-only permissions and explicit cost/query limits; they cannot sign, trade, change subscriptions or activate automation. Tenant permissions apply before retrieval and at export. Private research is not inserted into another user's answer. AI quality gates should measure citation support, correct abstention, time consistency and stale-data disclosure on representative failure cases. The future grade stays “Not rated — methodology pending” until separately approved; no conversational workaround.

## 9. Token safety and risk

**Historical intent:** named risk factors without safety guarantees. The current prototype's five flags remain the approved starting display; wider dimensions below are proposed future work.

Risk analysis should be program- and venue-aware. A Solana token's mint/freeze authorities, token-program extensions, transfer fees/hooks, delegates or mutable metadata can affect interpretation. The actual supported check must identify the relevant mint/program and slot. A program source-build match, if applicable and later defined, establishes only reproducibility from a specified reference; it is neither audit, safety nor developer trust.

Liquidity risk requires pool type, withdrawable/locked positions, timing, active liquidity and venue concentration. A universal LP locked/burned boolean can be inapplicable or misleading across different pool designs. Keep unresolved or unsupported checks explicit until the owner approves method-specific semantics. Transfer restrictions remain unavailable in the existing prototype; a future successful simulation would still only describe specified conditions at that time, not guarantee future exits.

Holder concentration needs token-account-to-owner aggregation, supply denominator and exclusions for LP/program/burn/exchange addresses. Distinguish observed concentration, uncertain clustering and estimated related-wallet control. Developer history and manipulation indicators are separate evidence dimensions, not interchangeable risk verdicts.

A dedicated risk screen should assemble facts, scope, changes, unresolved checks and exit-liquidity scenarios without an all-clear badge. Users can compare current versus prior authority/concentration/liquidity evidence, save a risk research note and alert on specific changes. Missing data and reduced coverage are themselves visible conditions, not default passing checks. Risk warnings and essential unknowns must be understandable and visible in the displayed overview. Access and paid packaging for AI/research remain unresolved; no entitlement is selected here.

The intended coin-grade ambition must be separately defined. A research-completeness grade, token-characteristic rubric or other assessment could serve different jobs. Choosing one changes user expectations. None should imply a reliable profitability forecast or compress missing risk into a friendly number. The current hard rule against aggregate safety scores remains intact unless a later explicit owner decision changes it.

## 10. Portfolio analytics

**Historical intent:** portfolio tracking and analysis. **R detail:** read-only public-address imports first, preserving independence from trading authorization.

A user can add an address, name a portfolio and see synchronization progress, coverage start and data limitations before viewing totals. Adding a public address is not proving ownership and requires no signature. Multiple addresses can be grouped privately; private labels and inferred personal identity should not become public data. Anonymous research can remain separate from account-linked portfolios.

Holdings views show quantity, valuation method, source time, unpriced assets, exposure by token/sector/chain and concentration. Last-price mark and size-aware liquidation estimate are different numbers. Summed totals identify the share actually priced. A single stale or unpriced asset cannot vanish from a complete-looking total.

Transaction/lot views classify swaps, transfers, fees, airdrops and other supported events. Transfers between owned addresses should not create sales/profit; ownership grouping is user-supplied and reversible. Cost basis methods are explicit, with manual corrections recorded as user inputs and preserved in an audit trail. Missing acquisition history produces unknown basis and bounded estimates, not fabricated zero cost.

Performance charts separate deposits/withdrawals from investment returns. Time-weighted and money-weighted returns answer different questions; benchmarks align dates, currencies and available coverage. Drawdowns and contribution attribution state how unpriced/stale assets and missing history are handled. Strategy labels are user research metadata, not proof of a strategy's independent effect.

Alerts can track exposure limits, concentration changes, drawdown thresholds and relevant token events. Tax-data export is a future data product: transactions, assumptions, missing lots and calculation versions suitable for downstream review, not a promise of jurisdiction-compliant tax filing. Portfolio analytics can be a useful paid retention feature once ledger correctness and privacy are established.

## 11. Trading and execution — future, separately gated

**Historical intent:** eventual execution and paid AstraSol automation access. This assignment designs the experience only. No wallet, key, transaction or execution service is connected.

The future manual terminal should keep research, chart, order-entry and position context together while making the action explicit. A quote preview identifies input/output assets, route/venues, expected and minimum received, price impact, slippage tolerance, fees/tips, quote age/expiry and relevant data warnings. Quotes are estimates. An external wallet approval should identify the actual transaction, and material changes invalidate prior approval.

Jupiter-related routing is a candidate integration, not a provider selection or assumed fee-free service. Current official documentation describes multiple routing/execution paths (W14); exact APIs, commercial terms and transaction construction responsibilities must be reviewed at implementation time. The client may never ask users to paste secret keys or seed phrases. Any future custody model would require an entirely separate decision beyond a non-custodial swap interface.

Order management needs explicit lifecycle states: draft, quoted, approval required, submitted, observed, confirmed/finalized as applicable, failed, expired or unknown. Network uncertainty must not cause an automatic duplicate send. Limit orders require defined expiry/cancellation, funds/delegation model and provider failure semantics. Position management and execution history must distinguish intended orders from actual fills and reconciliation events.

Simulation should model fee burden, latency, liquidity, failed fills and stale-data gaps; it must not present paper profits as achievable live returns. Execution quality can compare contemporaneous quotes and realized results with measurement uncertainty, including priority fees and tips. Per-action and session risk controls may include size/slippage limits, stale-quote refusal and deliberate confirmation, subject to owner design review.

Before any implementation: decide operating jurisdictions/service classification, wallet and approval model, allowed venues/tokens, route validation, independent security review, incident response, transaction monitoring and support ownership. Non-custodial architecture does not automatically settle regulatory obligations (W15). Paid automation access needs separate AstraSol validation and authorization, isolated controls and service agreements. **The Assistant never places trades, signs or activates automation**, including when other parts of Bloom eventually support execution.

## 12. Marketplace and launchpad — choose the model before building

**Historical intent:** marketplace and launchpad remain ambitions. **Owner confirmation 2026-10-19:** the long-term launchpad is multi-chain, including Solana, Ethereum, BNB Chain, Bitcoin and eventually Bloom’s actual blockchain. Feasibility, support, rollout order and operating model remain open; there is no promise of identical functionality or simultaneous delivery. Marketplace models below remain proposals.

| Marketplace model | Value and fit | Main conditions / recommendation |
|---|---|---|
| Curated research products | Evidence-backed reports, notebooks and comparative studies in the user's existing workflow | Stronger initial fit if demand exists; require source rights, author conflict disclosures, correction history and clear quality standards. |
| Analytics/data subscriptions | Paid specialist datasets, dashboards or source adapters | Useful later; licensing, quota isolation and methods must survive integration. A badge cannot substitute for validation. |
| Developer tools/integrations | Approved connectors, exports, templates and API products | Good terminal extension after stable contracts. Scope permissions and sandbox third-party capabilities. |
| Strategy-research products | Share documented analytical methods | Conditional commercial extension; separate research from signals/promised returns and protect rights/private work. Core Bloom community is independently confirmed in §14. |
| Financial/token marketplace | Handle offers, execution or customer funds | Different business with substantial security/service/legal burden; do not adopt by implication from the word marketplace. |

Research sellers should disclose holdings, sponsorship and methodology where relevant. Payment does not influence risk labels or discovery rank. Refunds, subscriptions, moderation, takedowns, rights revocation and seller economics need design before launch. Marketplace fees must fund trust/support costs as well as infrastructure. No exact commission is approved.

Launch research is different from launch operation. The useful research product can show upcoming/indexed launches, lifecycle progress, authority/allocation/liquidity facts, creator history and retrospective launch cohorts. Timelines state what is known before launch versus later. Sponsorship is labeled separately from research ranking. Being listed is not vetting or endorsement.

Operating token creation, bonding curves, allocations, distribution, liquidity migration or fund handling creates a much larger product/security/commercial commitment. It can also conflict with neutral launch-risk intelligence. Require a separate go/no-go on operation, independent methodology governance, audits where applicable, service/regulatory assessment, anti-abuse rules and sustainable economics. Launchpad intent is now confirmed; operating model and implementation authority remain unresolved. Customization includes artwork/branding/token pages/layouts first, followed later by a separately defined and reviewed token-mechanics offering. No specific restriction, tax, vesting rule, mutable hook or other mechanism is approved.

## 13. Professional terminal expansion: what belongs and when

Except for the explicitly confirmed ambitions in the owner revision, these are **candidate expansions, not selected implementations**. Traditional stock trading is outside direction; tokenized stocks and other real-world assets are not separately approved. Lending, borrowing, staking, liquidity positions and yield analysis are DeFi candidates requiring prioritization. Evaluate them against shared workflow fit, source rights, validation, willingness to pay and support burden. “Keep as candidate” does not add them to an implementation backlog.

| Candidate | Long-term fit / proposed disposition | Why and minimum evidence needed |
|---|---|---|
| Multi-chain intelligence | **Conditional expansion** after Solana workflow retention | Add one chain for demonstrated user need. Reuse identities/evidence contracts; adapt chain-specific authority/finality/liquidity semantics. |
| On-chain capital flows | **Strong analytical extension** | Explains where capital moves across tokens/venues; distinguish economic flows from internal shuffling, bridges and issuance. |
| Stablecoin flows | **Useful market-context extension** | Supply/bridge/exchange flows can contextualize liquidity; avoid interpreting every mint or transfer as buying demand. |
| Exchange flows | **Conditional on attribution quality** | Valuable wallet/market context, but uncertain address coverage and internal transfers can mislead. |
| Perpetuals/funding/open interest | **Selective professional module** | Strong relevance for larger crypto assets; require normalized contract sizes, venue coverage and funding timestamps. Research precedes any leverage trading. |
| Options intelligence | **Defer until specialist demand** | Volatility surfaces and skew require expensive specialist coverage and user sophistication; weak near-term memecoin fit. |
| DeFi/protocol revenue | **Selective expansion** | Helps assess non-memecoin assets; distinguish fees, revenue, incentives and token-holder accrual, with consistent definitions. |
| Tokenomics/unlocks | **Strong extension for broader assets** | Supply schedules and actual unlocks are relevant to research; scheduled events versus on-chain realization must differ. |
| Governance | **Contextual extension** | Link proposal, vote, execution and parameter changes. A passed proposal is not necessarily executed. |
| Cross-chain liquidity | **Later, high complexity** | Bridges and wrapped assets create duplicated/fragmented exposure; must avoid double-counted supply/liquidity. |
| Macro-financial context | **Small contextual layer** | Event calendar and broad context can help; do not recreate a complete global macro terminal or imply causal forecasts. |
| Advanced alert engine | **Core terminal capability** | Repeated monitoring creates durable value. Conditions must handle evidence quality, outages, cooldown and delivery history. |
| Collaboration | **Team-stage core** | Shared notebooks, comments, role permissions and review history support professional research; privacy and licensing required. |
| Public/private APIs and exports | **Commercial extension after stable data rights** | Valuable reproducibility and integration. Separate display rights, cached storage, derived data and raw redistribution. |
| Custom workspaces | **Professional-stage core** | Users combine a common underlying evidence model around different research jobs without fragmenting the product. |

## 14. Community — confirmed core product

Community is Bloom's own product, distinct from external social-intelligence engines. The long-term scope includes trader profiles, posts/thoughts/memes on profiles, asset-specific discussions and groups organized by interests, ranks, countries and creators. Asset ownership is not required to participate in an asset discussion. Posting eligibility, chat permissions, message limits, group administration and moderation remain unresolved.

Community ranks/status/progression and later-defined benefits are intended. Rookie, Gold and Platinum are illustrative names; merchandise, referral codes and fee reductions are illustrative benefits. No hierarchy, formula, maintenance rule, abuse policy or benefit schedule is selected. Community reputation, verified performance and subscription are separate: payment does not automatically imply expertise, trust or trading success. Public performance, wallet linking and identity verification require distinct methods and privacy choices; user claims must not appear as validated analytics.

**Confirmed Option B:** consider account/trader-identity/social architecture from the beginning while prioritizing exceptional Solana intelligence. A full network, advanced groups, messaging, ranks and creator features need not be operational before the first useful intelligence launch. First-release selection remains open. Community value and retention hypotheses need validation, not a promise of growth or expertise.

## 15. Three distinct future initiatives

| Initiative | Confirmed intent | Unresolved boundary |
|---|---|---|
| Bloom blockchain | An actual future blockchain | Purpose, architecture, economics, funding, security, governance, timing and token relationship; no L1/L2, consensus or stack selected. |
| Bloom launchpad | Multi-chain ambition and visual customization first, reviewed token mechanics later | Chain-specific feasibility/support/sequence, operating model and reviewed offering; no specific mechanism or equivalent-chain promise. |
| pump.fun Bloom token | Future marketing/community initiative | Timing, allocation, utility, treasury authority and creator-fee allocation between operations and supply-reduction activity; no percentages or buyback/burn mechanism selected. Attention, adoption and sufficient operating revenue are hypotheses. |

These initiatives do not authorize token issuance, contract deployment, blockchain development or funds handling, and none is a prerequisite for the initial useful intelligence product. Earlier feature ambitions survive. REA may be evaluated later for interface research; no installation, protected-asset/code copying, backend access or guaranteed savings is authorized.

## What makes this coherent and commercially different

Bloom's strongest possible differentiation is the connection between evidence and workflow: the same token, snapshot, wallet relationship and method remain traceable across discovery, chart overlays, risk, AI, notes and alerts. A user should spend less time reconciling inconsistent screenshots and more time evaluating the facts. Competitors already combine many features, including AI and wallets; feature aggregation alone is not a unique moat (Document 6).

Three product promises are worth testing: understand a token and its uncertainties quickly; reproduce why a conclusion was drawn at a specific time; and monitor meaningful changes without repeatedly rebuilding the investigation. Proprietary value may eventually come from validated shared intelligence, reliable history, trustworthy normalization and accumulated research workflows. A colored score, generic chatbot or a larger sidebar is weak differentiation.

The confirmed design intent is luxurious, artistic and playful: crafted, expensive-feeling, humorous and colorful. DeGods, y00ts, NFT/digital art and illustrated roadmaps are inspiration, with colorful asset imagery on restrained surfaces, stronger art on selected pages and subtle continuity elsewhere. No palette, font, illustration, effects or motion system is selected. Aesthetic goals do not establish hormone effects or authorize compulsive-trading design. Care in typography, alignment, responsiveness and explanations remains essential. Playfulness belongs in brand, discovery and thoughtful interaction; it must not gamify risk, hide fees or pressure novices to trade. Dense tables need beginner-readable definitions and accessible alternatives, not a second inferior product.

## Independent critical product review

This is a separate skeptical review of the blueprint after reconstruction, not a claim that another agent or reviewer signed off on it.

| Challenge | Critical finding | Improvement / disposition |
|---|---|---|
| Is the vision coherent? | Research → evidence → saved monitoring → portfolio is coherent. Launch operation and selling trading signals can pull the company into different incentives. | Keep terminal core; separate ecosystem go/no-go decisions. Preserve neutral research governance. |
| Is the feature count excessive? | Building all 13 modules concurrently would spread data validation, UX and operations too thin. | Treat the ultimate vision as capability families. Fund the next family only when it improves a proved recurring workflow. |
| What is truly differentiated? | Wallet rankings, charts and AI summaries are already common. “All in one” is insufficient. | Validate cross-screen reproducibility, uncertainty communication and research-monitoring retention with users. |
| What might people pay for? | Reliable saved research, alerts, deep comparative history and team workflows have plausible recurring value; willingness to pay is unmeasured. | Prototype paid workflow concepts and measure retention/payment intent before pricing commitments. |
| What is costly with little early value? | Full-chain raw indexing, broad X coverage, options, global macro, launch infrastructure and premature microservices. | Use licensed shared outputs and focused history; defer specialist breadth. No shadow AstraSol ingestion. |
| Which data is unreliable? | Entity attribution, insider intent, wash-volume adjustment, wallet cost basis, sentiment and historical coverage. | Expose methods, abstain, show raw observations and validate false positives; do not compensate with prettier scores. |
| What creates security/legal burden? | Execution, automation access, identity allegations, raw data resale, social retention and launch operation. | Stage-specific owner decisions and professional assessment when actual services are defined. Research is not automatic exemption. |
| What can be reused? | Potential AstraSol discovery/market/wallet/risk/social/history/reasoning through separately approved contracts. Current readiness unknown. | Negotiate one stable read-only capability at a time; do not read its DB or claim its engines are ready. |
| What stays Bloom-specific? | Human UX, disclosure, accounts/permissions, community publishing/groups/chats/reputation/moderation, saved research, portfolios' consumer workflow, billing and commercial experience. | Own these cleanly; engine ownership for new developer/bundle capabilities stays unresolved. |
| What belongs in the first functional slice? | Option B prioritizes intelligence and considers account/trader-identity/social foundations early. | Exact live/release scope remains D01; full community operation is not a launch prerequisite. |
| What could kill the business? | Generic aggregation, expensive licensing, weak retention, score/reputation errors, unreliable “smart money,” competition, divided attention and dependency delay. | Budget by usage, narrow validation, independent quality gates, clear launch contract and disciplined secondary priority. |
| What was missing from the original ambition? | Source rights, point-in-time semantics, correction/appeal process, ledger uncertainty, cancellation/failure behavior and willingness-to-pay evidence. | Make these explicit product features and acceptance gates rather than invisible technical debt. |

The full ambition remains available for owner selection. The [roadmap](08_DEVELOPMENT_ROADMAP.md) sequences it from the actual static foundation; the [decision register](07_PRODUCT_DECISIONS_FOR_OWNER.md) identifies which choices block meaningful progress and which can wait.
