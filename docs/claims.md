# The claim ledger

Generated from docs/claims.json by scripts/claims.mjs. Do not edit by hand.

**Every item cites by name the test that justifies it**, and the citation is checked against the
test files: a built item needs its test to pass the claim, a partial item needs one to prove the
code it says exists; every item marked **built** must also name a package that exists and contains
at least one test;
every partial item must name a real package and evidence long enough to check; and any
**packages/...** or **docs/...** path cited in evidence must exist. Ranks must run 1-25 with no
gaps or duplicates.

Partial statuses name **who unblocks them**: partial-code needs engineering, partial-deploy
needs a credential or a running system, partial-human needs a person to label or decide.

| # | Item | Status | Tests | Cited test | Evidence |
| --- | --- | --- | --- | --- | --- |
| 1 | Own the decoder layer | built | 185 | reproduces the captured buy including its output | one published rate shown before signing; per-venue attribution capability enforced by checkFee |
| 2 | Managed data slice: Helius + Jupiter V2 + GoPlus | partial-deploy | 169 | parses a live V2 order with fees and expiry | adapters exist; no key, so live calls are unverified end to end |
| 3 | Configurable launch parameters | built | 56 | bounds reject the configurations that make a launch unfair | launch config with named validation errors, plus an economic-risk assessment of extractive choices |
| 4 | Execution state machine + settlement reconciliation | built | 71 | an expired blockhash is refused before submission | order lifecycle with pending reconciliation, settlement reconciliation, seven pre-submission gates, and a builder that refuses v1 |
| 5 | Concentration, clustering, bundle detection | built | 103 | measures bundled share of total tokens | HHI, top-N, union-find clusters, bundle heuristics |
| 6 | Decaying fee schedule | built | 56 | a linear schedule starts at the cliff and lands exactly on the floor | fixed, linear and exponential with floor convergence |
| 7 | Reserved supply with staged release | built | 56 | the final round releases exactly the reserved amount | rounds summing to 10000 bps, floored once |
| 8 | Milestone-based creator fees | built | 32 | creator fee rises as volume crosses milestones | monotonic rates capped at 10% |
| 9 | Creator + holder fee routes | partial-code | 56 | payouts sum exactly to the fee, with dust in the protocol share | instruction encoding, plan order, signing, and a full launch executed on a local validator with on-chain assertions |
| 10 | Order entry: pre-computed orders, total cost | partial-code | 36 | an expired quote cannot be signed, and cancels instead | order state machine, expiry guard, cost preview, four triggers, keeper, and a file-backed order store served over HTTP |
| 11 | Charting on lightweight-charts | partial-code | 31 | candles carry open, high, low, close and volume | data contract plus a dependency-free SVG renderer for previews, OG images and embeds; interactive renderer still needed |
| 12 | Referral graph + tiered cashback | built | 32 | referral splits a fee across three levels, exactly | tiers, three-level split with ceiling, dust to platform |
| 13 | Wallet labels with provenance | partial-code | 43 | an unsourced label is rejected before it reaches the file | provenance, kind-scoped conflicts, staleness, a store, launch and trade-derived sources, and a wallet route that serves them |
| 14 | Live launch discovery | built | 111 | derives the curve address seen in the launch event | watch command over websocket |
| 15 | Graduated-token coverage via PumpSwap | built | 48 | decodes a live buy event | pool model reproduces captured trades to one lamport |
| 16 | Authenticity: lookalike + signed claims | partial-code | 111 | tampering with any signed field breaks verification | lookalike detector plus creator-signed claims verified against the deployer key |
| 17 | PnL from balance deltas | partial-deploy | 141 | events without a trader or side are counted, not invented | FIFO cost basis, portfolio aggregation, fills from events and a pump.fun adapter exposing trader and side |
| 18 | Public explainable metrics API | partial-code | 421 | the envelope has items and a cursor only when more remain | eleven served read routes including wallet PnL from fills, launches, markers, search, metrics and SVG charts, plus keys |
| 19 | Honeypot detection via sell simulation | partial-deploy | 12 | an unattributed custom error reverts and is not attributed to the token program | request builder and classifier built; live run needs a funded account |
| 20 | Instrument the four latency gaps | partial-deploy | 55 | each interval is measured between the right pair of moments | span schema, percentiles, budgets, /metrics, /health with lastBatch, and first live route latencies |
| 21 | Wallet Standard integration | partial-code | 9 | a wallet missing a required feature is incompatible and says which | capability checks and deterministic selection built; host integration not wired |
| 22 | Embedded wallets for onboarding | partial-deploy | 20 | the per-user vendor is free where the per-signature vendor is not | requirements, deterministic selection, and a published-terms cost model ranking vendors by trading intensity |
| 23 | Risk factors inline | built | 169 | security factors name each authority separately | GoPlus factors, one per authority |
| 24 | Own indexer + ClickHouse | partial-code | 465 | a failed transaction is skipped, not indexed as a trade | indexer, store, scheduler, decoders, RPC client, and a serve run against mainnet that stored and served real trades |
| 25 | Publish a labelled benchmark | partial-human | 141 | a detector that flags everything has perfect recall and useless precision | 282 rule-based labels (235 decidable) across five sources on three market days, integrity-tested with 27 untimed early rows documented, a tested decay selector run at the horizon, a 174-record matrix snapshot superseded by a 172-of-235 re-score in the evening RPC window (share 94.6% precision, owners cohort-dependent), and a blind 30-record audit protocol; the human audit has not happened and 63 decidable records remain unscored |

**Totals:** 11 built, 8 partial-code, 5 partial-deploy, 1 partial-human of 25 ranked items.

| Status | Meaning | Count |
| --- | --- | --- |
| built | code exists, tested, and needs nothing external | 11 |
| partial-code | needs more engineering | 8 |
| partial-deploy | needs a credential, validator or deployment | 5 |
| partial-human | needs human labelling or judgement | 1 |
