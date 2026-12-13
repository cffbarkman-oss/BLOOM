# Filter and trader-outcome evaluation plan

Prepared 22 October 2026. Plan only: no dataset acquired, benchmark run, paid service, real trade or production experiment. Independent of the deferred broad AI model-routing experiment. Source rationale and confirmed versus proposed decisions are in TRADER-OUTCOMES-RESEARCH-AND-DIRECTION.md.

## Questions to test

- Do screens reduce exposure to supported technical failure/manipulation outcomes while retaining useful, executable opportunities?
- What is the false-exclusion cost, discovery delay and effect on returns after all costs under a fixed strategy?
- Do execution improvements and pricing changes produce more benefit than adding another prediction signal?
- Does the system correctly distinguish missing/stale data from absence of detected problems across each launch network?
- Can users explain why an asset appeared or was excluded and what their AI is permitted to do?

## Labels and data specification

Keep separate labels for demonstrated sell restrictions/honeypot behavior, unauthorized dilution/control abuse, liquidity removal, suspected coordinated distribution, ordinary severe price decline, failed execution and unresolved cases. Record evidence and event time; do not equate a price collapse, inactive project or zero later liquidity with proven intent. Ground truth must be adjudicated with uncertainty rather than copied wholesale from one scanner.

Each token/route observation needs network and canonical address, launch/observation timestamp, source provenance and retrieval time, token controls, liquidity/quote data at defined sizes, distribution and related-wallet evidence with confidence, source freshness, fees, token taxes, decisions and subsequent outcomes. Add token standard and protocol/venue context. Exclude LP/burn/system addresses appropriately from holder counts, while preserving evidence for the rule. Exchange-funded wallets are not automatically the same owner.

Use all eligible launches within selected windows, not only surviving winners or advertised calls. Stratify by chain, venue, token age, liquidity and market regime. Include legitimate tokens with admin controls, anonymous projects, thin early markets, and known fraud patterns to expose shortcut learning. Preserve contemporaneous snapshots; if reconstruction is incomplete, mark the feature unavailable rather than invent history.

## Comparators and design

Compare the approved unfiltered base against user-selected transparent screening presets, layered rules with corroborating sources, and an optional learned model if justified by evidence. This tests optional filters, not a compulsory curated default. Keep the trading/exit strategy and cost assumptions constant for outcome comparisons; a filter is not itself a trading strategy. Run ablations to separate screening improvement from route/cost changes. Treat user-size effects explicitly.

Split chronologically; hold out future periods and linked deployer/wallet clusters to limit leakage. Freeze thresholds before evaluation. Labels may use later evidence but inputs cannot. Evaluate the complete signal set with first-visible times, executable entry/exit assumptions, failed fills, fees, price impact, gas, taxes and liquidity constraints. No assumption of selling at a later peak. Report estimates and confidence intervals rather than perfect-realism claims.

## Metrics

- Detection: precision/recall per event type, false-positive exclusions, severe missed events, calibration where probabilities are published, unknown rate and data coverage by chain/venue.
- Usability: time to discover, signal staleness, proportion of assets deferred for critical missing evidence, understanding of exclusion reasons and mandate behavior.
- Execution: quote-to-fill shortfall, failure rate, net received, all-in round-trip cost, route protection limits, blocked valid exits and duplicate action incidence.
- Outcomes: net realized/unrealized results with a stated valuation method, costs, drawdown and lower-tail losses; compare identical strategy/capital/time windows. Report small-balance and advanced-user cohorts separately without claiming aggregate universal profits.
- Integrity: no silent unknown-to-clean conversions, no paid-placement override, no mandate widening, and no simulation/live confusion.

Do not choose arbitrary numerical launch thresholds now. Owner should approve severity tolerance, false-exclusion/coverage trade-offs and latency targets after baseline evidence.

## Stages and exit conditions

1. Define source availability, labels and privacy-preserving records; no credentials or purchases required for the initial specification.
2. Build a bounded labeled historical/replay set when data access is approved. Independently inspect difficult labels; no trading.
3. Run reproducible offline comparisons and stress cases. Do not select a model on the same window used to report its performance.
4. Observe current feeds without execution once implementation/data collection is authorized; measure drift and detection delay.
5. Evaluate paper workflows and user comprehension; then propose release acceptance from measured results. No unsafe live A/B experiment that deliberately withholds known critical warnings.

All stages beyond this written plan require their applicable implementation/data/spend authorization. Reuse approved evidence services where feasible while preserving AstraSol separation; do not inspect, change or consume its runtime/resources as part of this work.

## Seek reference evaluation

Public reference verified: https://x.com/seektrades and https://tokendiscovery.ai. Study visible feed categories and explanations. A valid benchmark needs a complete, timestamped export of signals, inclusion/exclusion rules and executable outcomes; public screenshots and price-run claims are insufficient. Dashboard sign-in is required; no account or access request made. Build independently from public information; do not claim reverse engineering of unseen proprietary code or bypass access controls.

## Robinhood / Pump hypothesis test

First define what market share means (chain volume, launchpad volume, net funding, trader count or fee revenue) and exact comparison dates. Compare matched asset/launch/trader cohorts, inflow regimes, effective fees and fee recipients, liquidity/exit costs, insider/developer proceeds and net trader outcomes. Address survivorship, wash volume, multiple-wallet identity uncertainty and missing off-platform positions. Network/venue selection is endogenous; association alone is not causal proof. No such study has yet been run.

## Current completion status

Completed: public-source research, direct Seek reference inspection, owner clarification approving an unfiltered base with optional editable filters and search/wallet visibility independent of filters (22 October 2026), proposed filter taxonomy, incentive review and this evaluation specification. Pending: exact thresholds and hard-block/override criteria, usable data inventory and approved dataset, actual measurements, implementation, source/provider selection and any paid work. No claimed filter performance or guaranteed capital preservation.

## Owner clarification acceptance checks — 22 October 2026

Add required checks: zero-filter view excludes no token due to discovery screening; single/multiple filter combinations behave as visibly specified; reset removes discovery exclusions; a filtered-out token remains discoverable in search and direct lookup; user and third-party wallet holdings/history remain visible regardless of filters; missing metadata/price does not erase known holdings; unknown index/source state is labeled honestly; browsing changes do not mutate AI mandates. These are a written validation specification, not implemented or executed tests. Supersedes the earlier screened-default product assumption.
