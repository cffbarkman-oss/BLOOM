# Bloom trader outcomes — owner direction and initial research

Recorded 22 October 2026 (Europe/Stockholm). Research and product documentation only. No implementation, live trading, paid data/model calls, account creation, provider selection, publication or messages to other chats. Two local copies are maintained; no claim of GitHub or off-device persistence.

## Confirmed owner direction

Traders are Bloom's first priority. Aim to help them retain and grow capital, make better decisions and enjoy the experience. Platform revenue must not be the sole objective at the expense of traders. The owner's phrase about keeping money in the trenches is treated as reducing avoidable extraction and harm, not restricting withdrawals or discouraging legitimate profit-taking. Profitability is an ambition to measure, not a guaranteed outcome for every trader.

Provide different configurable filters for both manual traders and delegated AI, across categories such as newly launched tokens and other relevant strategies. Research how to identify likely rugs and manipulation and how defaults should work. The user has not yet chosen global blocking, default thresholds, a vendor, a scoring model, precise fee rules or incentive mechanisms. The owner subsequently clarified that the base view must be unfiltered, with optional single or multiple user-selected filters, editable filters and a no-filters mode. Search and wallet visibility must always bypass discovery filters. This clarification supersedes the earlier screened-default approval; exact thresholds and implementation details remain open.

Latest direction controls interpretation of earlier design ideas: preserve luxury, artistic expression, playfulness, community, progression and mastery, while evaluating whether any proposed mechanism encourages unnecessary trading or excessive risk. The prior interest in making users feel compelled to trade should not be used as a design objective against this trader-priority direction. Exact progression rules remain subject to reconciliation rather than silently deleting approved tracks.

## Research findings and their limits

### Seek: reference verified directly, performance unverified

The user confirmed https://x.com/seektrades. Web retrieval returned 403, but the normal browser displayed the profile and posts. The profile links to https://tokendiscovery.ai. Its public landing page describes new-pair screening, momentum discovery, sorting by risk and social signals. The dashboard requires sign-in; no account was created or access requested.

An October 19 post advertises selecting 101 tokens over a 48-hour window and an approximately 193% average price run. Its public site claims zero rug exposure and advertises return statistics. These are publisher claims, not independently reproduced investor returns. Public material reviewed did not establish executable entry/exit times, losing signals, costs, liquidity at trade size, the rug label definition or out-of-sample performance. Dashboard internals and proprietary algorithm were not inspected.

References: https://x.com/seektrades/status/2112246260581450052 ; https://x.com/seektrades/status/2100286137239564389 ; https://tokendiscovery.ai/

What to borrow: useful workflow categories and explainable screening. What remains unknown: actual model/rules, complete signal history, false-negative/false-positive rates and achievable returns. Public observation supports an independently designed implementation, not claims of reproducing proprietary internals. Do not copy marketing claims into Bloom's evidence labels.

### Security screening has useful signals and blind spots

GoPlus documents sell restrictions/taxes, privileged contract controls and unknown fields; it also notes some sandbox results can be affected by cooldown/anti-bot behavior. It has a separate Solana endpoint labeled beta. Useful input candidates, not complete coverage proof or a chosen vendor. Unknown must never be transformed into no risk. Equivalent coverage on Robinhood Chain and every supported token standard still needs validation.

References: https://docs.gopluslabs.io/reference/response-details ; https://docs.gopluslabs.io/reference/solanatokensecurityusingget ; https://docs.gopluslabs.io/reference/response-detail-1

### Manipulation indicators do not prove intent

Chainalysis' 2025 original analysis explicitly frames on-chain heuristics as starting points, not sufficient proof of manipulation or victim losses. Its examples distinguish suspicious trading patterns from legitimate arbitrage and analyze selected networks/time periods. Bloom should not transfer headline rates to current Solana launches, equate abandonment with fraud or claim a related wallet proves common ownership.

Reference: https://www.chainalysis.com/blog/crypto-market-manipulation-wash-trading-pump-and-dump-2025/

### Fees and execution require attention alongside filters

Pump's official fee page, updated October 17, 2026, describes several fee components and differing reward/recipient arrangements. This establishes inspectable fee mechanics, not a conclusion about corporate intent, comparative profitability or the owner's reported market-share story. Bloom must measure total execution costs and disclose who receives them. Fee schedules are changeable and must be refreshed before provider/economic decisions.

Reference: https://pump.fun/docs/fees

Jito documents sandwich mitigation with explicit limitations; it is not immunity from every ordering attack. Candidate execution protection must be tested for the actual route, cost and chain. No provider selected.

Reference: https://docs.jito.wtf/lowlatencytxnsend/#sandwich-mitigation

### Enjoyment and excessive trading are different outcomes

An FCA experiment with over 9,000 consumers found that tested engagement features could increase trading frequency and risk-taking. This is design evidence, not a Bloom-specific finding or determination of applicable law. It supports testing progression, notifications and celebratory feedback against trader outcomes, rather than only clicks, trades or time spent.

Reference: https://www.fca.org.uk/publications/fca-research/research-note-digital-engagement-practices-trading-apps-experiment

### Robinhood / Pump narrative remains unverified

No reviewed source establishes that shifts in Robinhood Chain versus Pump/Solana activity caused better or worse aggregate trader outcomes. Chain activity and a launchpad's share are different denominators; fee policy, token supply, inflows, insiders, liquidity and market regime may all confound comparisons. A causal test needs dates, a defined market-share measure, comparable cohorts, total fees, net flows and executable outcome data. Social sentiment alone is insufficient. Do not record allegations of scamming or motives as established facts.

## Approved discovery direction — unfiltered base with optional filters

Latest owner clarification on 22 October 2026 supersedes the prior screened-default decision. Axiom and pump.fun are user-provided experience references, not independently verified exhaustive token-coverage claims.

- Base discovery shows the full token universe rather than a safety-curated allowlist. Within Bloom's supported-network scope, aim to index every token; do not exclude tokens because of inferred quality, risk, incomplete research, market size or lack of a current trading route.
- Users may apply zero, one or multiple filters. Provide editable filters and a clear way to remove them all. The screen shows which filters are active and why a token is excluded from that filtered view. Composition is now approved: AND across active rule groups, OR across selected values within a field, with a combined preview and explicit contradictions. See OPTIONAL-LAUNCH-FILTERS-PRESETS-PROPOSAL.md; numerical thresholds remain open.
- Discovery filters never hide matching tokens from search, direct token pages or wallet holdings/history, whether the wallet is the user's or someone else's. Search may order relevant matches and distinguish duplicate tickers by network/address, but must not silently apply the discovery filters. Exact network/address lookup must be independent of feed filter state.
- Existing holdings remain visible even when a token fails every selected discovery filter. Display balances even when price, metadata or analysis is unavailable; missing price does not mean zero balance or zero value.
- Broad token coverage is a product requirement, not a claim that an index already exists. Indexing failures, newly created tokens not yet ingested, unsupported networks and unavailable sources must be represented honestly as coverage/loading problems, not as a filter exclusion or fabricated token information. A direct-address lookup should attempt supported-network resolution when the local index lacks the token; exact infrastructure remains open.
- Risk information is explanatory metadata, not an automatic hiding rule. All-filters-off means no discovery-filter exclusions; it does not mean warnings disappear, every token is executable or prior mandatory transaction/permission checks are waived.
- Manual filter preferences and AI mandate eligibility are distinct. Users can explicitly attach selected filters to AI eligibility, but editing the browsing view must not silently change a running mandate. AI still follows its approved assets, strategies and permissions.

The previous options and selection of a screened default are superseded by this owner clarification. Optional screened presets remain compatible with the new model, but must not be forced on the base view.

## What the evidence labels mean

These describe different aspects of available information, not mutually exclusive token buckets or automatic filters:

- Warning signs: observed facts or supported patterns that warrant investigation, such as a documented prior deployer incident or a sudden unexplained liquidity change. A pattern or suspected association is not proof of fraud. Show the fact, inference, confidence, source and timestamp separately.
- Speculative/market risk: uncertainty of investment outcome even in the absence of suspected misconduct, for example extreme volatility, thin exit liquidity or concentrated exposure. A project can be legitimate and still lose substantial value.
- Missing evidence: Bloom cannot establish a relevant fact because information is absent, stale or unverified. Examples include unavailable holder data or insufficient history to assess developer behavior. Unknown is not a clean result and is not proof of a rug.

A token can exhibit all three. Users decide which dimensions their selected filters exclude; exact missing-data behavior and thresholds need explicit filter settings. Do not publish numerical risk probabilities without a validated basis. A token matching chosen checks is not guaranteed safe or profitable.

Execution policy remains separately governed by previously approved integrity and permission checks; precise hard-block criteria remain open. Discovery visibility is not execution authorization. Keep technically valid risk-reducing exits available where supported; do not automatically liquidate because a scanner changed its assessment.

Public criteria, versioned reasons, factual evidence, timestamps and correction paths remain recommended. Commercial placement must not be confused with passing a screen. Exact commercial and policy mechanics still need owner choices.

## Approved token-page labels and visual direction — 22 October 2026

Applicable warning-sign, speculative-risk and missing-evidence labels appear whenever a user opens a token through the feed, search, a wallet, a direct link or another route. Labels persist when discovery filters are disabled; multiple labels may coexist. The owner subsequently approved the proposed treatments: amber with an alert emblem for warning signs; violet with a market-wave motif for speculative risk; cool slate/blue-grey with an incomplete-ring motif for missing evidence. Artwork should be original, clean, artistic and luxurious, consistent with Bloom.

Use text and distinct symbols as well as colour. Evidence, timestamps and uncertainty expand by click/tap. No displayed label does not imply a safety guarantee. Maintain readability on mobile and dense desktop views. Exact colour values, final artwork, component layouts and severity rules remain design work; any separate critical/red severity treatment is still a proposal. No UI implementation or generated artwork has begun.

The owner selected Option 3 in OPTIONAL-LAUNCH-FILTERS-PRESETS-PROPOSAL.md: the community preset marketplace at launch, including all seven editable Bloom presets and the composition rules proposed in Option 2. The unfiltered base and filter-independent search/wallet visibility remain authoritative. The following table is supporting research on dimensions, not a competing list of approved presets.

## Proposed filter families

| Preset / dimension | Useful checks | Important limitation |
| --- | --- | --- |
| Screened new launches | Executable buy/sell path at relevant size, controls/taxes, actual exit depth, concentration, deployer evidence, observed coordinated entries, freshness | New does not mean fraudulent; short history and observation delay matter |
| Liquid markets | Estimated price impact at user size, spread, market depth, volume diversity and route costs | Market cap and headline volume are not exit liquidity |
| Holder/developer behavior | Supply allocation, funding/transfer relationships, developer sales, liquidity changes and repeat-launch history | Exchanges, bridges, treasury and LP contracts need special treatment; cluster inference is uncertain |
| Momentum with evidence | Price/volume change corroborated by trading activity, buyer diversity and liquidity | Momentum is not an investment-quality or fraud guarantee |
| Social with evidence | Original source, attributed narrative, coordinated-promotion signals, disclosed commercial links | Popularity, follower count and paid verification cannot establish truth |
| DeFi/yield | Yield source, emissions versus external revenue, utilization, withdrawal conditions, admin/oracle/bridge dependencies | High APY and audit status alone do not establish quality |
| Portfolio/strategy fit | Concentration, overlap, correlated exposures, liquidity needs and mandate eligibility | Asset quality and suitability for this user are different questions |
| Evidence requirements | Required sources, missing values, age, uncertainty and recent state changes | Unknown is neither a clean result nor a proven scam |

Filters are editable and saveable for manual users. A saved screen can become an explicit AI eligibility rule after user review. Feed preferences alone must not silently change a live mandate. Recheck eligibility before new exposure and monitor open positions; a deteriorating signal triggers the preauthorized management policy. Existing paper/live distinctions remain. Provide material security warnings and truthful execution information to free as well as paid users; premium can add depth, history, throughput and customization rather than selectively hiding known hazards. That packaging detail is recommended, not a new pricing decision.

## Other ways to improve trader outcomes — recommended for evaluation

1. Reduce cost drag: disclose full round-trip costs, estimate break-even move after fees, compare routes by executable net outcome and count failed transactions, gas, bridge charges and funding. Bloom's routing objective should not maximize its own rebates.
2. Align AI incentives: make evidence-led, mandate-constrained decisions among buying, holding, waiting, reducing and exiting. Evaluate after-cost outcomes, risk, uncertainty and mandate compliance. Neither holding duration nor turnover is a goal; do not optimize for fees, referrals, platform capital retention or price support. Partial and immediate exits are legitimate when justified.
3. Sustainable economics: model subscription-led intelligence plus transparent execution fees against pure turnover-based revenue. Performance fees can create leverage or cherry-picking incentives and need separate design; zero advertised fees can hide spreads or other charges. No fee model selected.
4. Keep more value with users: examine direct fee reductions, transparent rebates and capped gas subsidies. Do not presume token buybacks/burns improve trader outcomes or require funds to remain on-platform. Volume-based rewards can encourage wash trading and churn. The separate Bloom marketing token must not receive preferential discovery/risk treatment.
5. Preserve enjoyable use: artistic customization, community, learning, practice, thesis quality and process-based achievements. Revisit raw summed-return rankings and trade-count streaks for gaming/overtrading incentives. No loss-chasing notifications or pressure to deposit to regain status. Existing progression tracks remain; exact scoring changes need approval.
6. Fair discovery and launch economics: disclose paid placement and creator holdings; separate promotions from organic rankings and screening. Evaluate creator incentive vesting/delayed payouts and transparent launch mechanics later; do not silently change the launchpad token rules.
7. Support profitable exits: surface actual sell depth, concentration and venue status. A valid withdrawal or realized gain leaving Bloom is a user success, not product failure. Capital retention means reducing avoidable leakage, not trapping balances.

## Measurement and practical work now

Prepared FILTER-EVALUATION-PLAN.md with hypotheses, labels, time-aware comparisons, metrics and rollout gates. This is separate from the deferred broad LLM-routing experiment; no model benchmark or paid evaluation started. Next authorized work can define data sources and annotated examples without trading or buying access. Implementation still awaits authorization.

Success measures: after-cost outcome distributions and drawdowns by comparable cohort/strategy; scam/technical-loss exposure; fee drag; execution shortfall; prediction precision/recall and coverage; false exclusions; discovery delay; permission compliance and user understanding. Do not judge success from average peak price runs, volume, deposits or retention alone. Separate transfers from profit and disclose missing wallet/cost data. Portfolio growth cannot be attributed to Bloom from a before/after market rally alone.

Open owner choices: exact hard-block criteria and override mechanics; free/paid protection boundary; fees/rebates/creator incentives; game and rank adjustments; exact data and evidence thresholds; integration coverage and budget. The trader-priority direction, unfiltered base, optional zero/one/multiple editable filters, search/wallet visibility independent of discovery filters, and availability of manual/AI filters are confirmed. Exact implementation policies, commercial choices and scoring changes remain unresolved.

## Owner growth ambition and research — 22 October 2026

The owner asks Bloom to help projects, including externally launched tokens, reach greater sustainable scale and help traders retain/grow wealth, attracting a larger crypto community. Historical $100 million and billion-dollar projects are an aspiration, not a promised outcome or numerical acceptance criterion. Research and product planning are authorized; fees, tokenomics, liquidity spending, incentive contracts and implementation remain unapproved.

See [SUSTAINABLE-TOKEN-GROWTH-RESEARCH.md](SUSTAINABLE-TOKEN-GROWTH-RESEARCH.md) for verified public mechanisms, recommendations, limits and a proposed comparative evaluation. Distinguish market capitalization and FDV from usable exit liquidity and after-cost trader outcomes. This extends the trader-first direction without changing universal token visibility or mandating any discovery filter.

## Owner clarification — evidence-led AI decisions, 22 October 2026

The owner approves the sustainable-growth direction and clarifies that AI must make qualified, rational decisions from available evidence and the user's approved mandate. Neither longer holding nor greater trading activity is an objective. Evaluate buying, adding, holding, waiting, reducing, staged exits and full exits based on expected after-cost outcomes, risk, liquidity, portfolio exposure, time horizon, uncertainty and permissions. Do not bias decisions toward platform revenue, creator income, keeping capital on Bloom or supporting a token price. Existing mandate limits still apply; the bot cannot widen them itself.

The owner's example of selling 50% shortly after entry, 30% weeks later and the remainder later illustrates flexible timing and partial exits. These percentages and intervals are not a default strategy, instruction to liquidate unrelated assets, or a predefined schedule. Any executable order must identify the asset, quantity and whether a percentage refers to the original position, remaining position or portfolio. Decisions should be explained using information available at the time; a rational decision does not guarantee profit.

Broad agreement approves the trader-first growth principles, not numerical fees, incentive allocations, providers, token contracts or implementation. Launchpad economics is the next owner decision, presented separately in LAUNCHPAD-ECONOMICS-PROPOSAL.md.

## Owner approval — balanced launchpad economics, 22 October 2026

The owner selected Option 2 and agreed with its proposed principles: a disclosed, bounded combined schedule for fees Bloom controls; optional creator funding within that budget; distinct LP compensation and liquidity reinvestment; a viable Bloom share alongside paid services; creator compensation without price-support obligations; no early-sale penalty; neutral evidence and AI treatment; and no mandatory buyback, burn, holder redistribution or Bloom-token purchase in the starting model.

AI remains evidence-led and mandate-constrained, without optimizing holding duration, turnover, platform revenue or capital retention. Exact rates, caps, allocations, creator payout conditions, initial liquidity funding, liquidity ownership/locks, discounts and later fee-change mechanics remain open. The separate marketing token's fee split and autonomous AI pricing remain separate decisions. See LAUNCHPAD-ECONOMICS-PROPOSAL.md for the approved structural package and remaining modeling work. No implementation or spending authorized.
