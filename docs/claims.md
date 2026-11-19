# The claim ledger

Generated from docs/claims.json by scripts/claims.mjs. Do not edit by hand.

Every item marked **built** must name a package that exists and contain at least one test;
every partial item must name a real package and evidence long enough to check; and any
**packages/...** or **docs/...** path cited in evidence must exist. Ranks must run 1-25 with no
gaps or duplicates.

Partial statuses name **who unblocks them**: partial-code needs engineering, partial-deploy
needs a credential or a running system, partial-human needs a person to label or decide.

| # | Item | Status | Tests | Evidence |
| --- | --- | --- | --- | --- |
| 1 | Own the decoder layer | built | 95 | one published rate shown before signing; per-venue attribution capability enforced by checkFee |
| 2 | Managed data slice: Helius + Jupiter V2 + GoPlus | partial-deploy | 37 | adapters exist; no key, so live calls are unverified end to end |
| 3 | Configurable launch parameters | built | 52 | launch config with named validation errors, plus an economic-risk assessment of extractive choices |
| 4 | Execution state machine + settlement reconciliation | built | 26 | eight-state machine with slot, settlement reconciliation, and seven pre-submission gates |
| 5 | Concentration, clustering, bundle detection | built | 37 | HHI, top-N, union-find clusters, bundle heuristics |
| 6 | Decaying fee schedule | built | 52 | fixed, linear and exponential with floor convergence |
| 7 | Reserved supply with staged release | built | 52 | rounds summing to 10000 bps, floored once |
| 8 | Milestone-based creator fees | built | 10 | monotonic rates capped at 10% |
| 9 | Creator + holder fee routes | partial-code | 52 | route plan, exact payout split and claim policies built; on-chain layout undecided |
| 10 | Order entry: pre-computed orders, total cost | partial-code | 29 | order state machine, expiry guard, cost preview, four triggers, keeper, and a file-backed order store served over HTTP |
| 11 | Charting on lightweight-charts | partial-code | 17 | data contract plus a dependency-free SVG renderer for previews, OG images and embeds; interactive renderer still needed |
| 12 | Referral graph + tiered cashback | built | 10 | tiers, three-level split with ceiling, dust to platform |
| 13 | Wallet labels with provenance | partial-code | 23 | provenance, kind-scoped conflicts, staleness, a store, launch and trade-derived sources, and a wallet route that serves them |
| 14 | Live launch discovery | built | 54 | watch command over websocket |
| 15 | Graduated-token coverage via PumpSwap | built | 35 | pool model reproduces captured trades to one lamport |
| 16 | Authenticity: lookalike + signed claims | partial-code | 44 | lookalike detector plus creator-signed claims verified against the deployer key |
| 17 | PnL from balance deltas | partial-deploy | 41 | FIFO cost basis, portfolio aggregation, fills from events and a pump.fun adapter exposing trader and side |
| 18 | Public explainable metrics API | partial-code | 48 | eleven served read routes including wallet PnL from fills, launches, markers, search, metrics and SVG charts, plus keys |
| 19 | Honeypot detection via sell simulation | partial-deploy | 10 | request builder and classifier built; live run needs a funded account |
| 20 | Instrument the four latency gaps | partial-deploy | 7 | span schema, percentiles and budgets built; key-gated /metrics and /health report request and indexer liveness, still no production data |
| 21 | Wallet Standard integration | partial-code | 8 | capability checks and deterministic selection built; host integration not wired |
| 22 | Embedded wallets for onboarding | partial-deploy | 19 | requirements, deterministic selection, and a published-terms cost model ranking vendors by trading intensity |
| 23 | Risk factors inline | built | 37 | GoPlus factors, one per authority |
| 24 | Own indexer + ClickHouse | partial-code | 11 | event contract, indexer, mint-indexed store, scheduler, pump.fun and PumpSwap transaction decoders, and a tested continuous series across graduation |
| 25 | Publish a labelled benchmark | partial-human | 12 | harness built; labels and a pre-registered rule missing |

**Totals:** 11 built, 8 partial-code, 5 partial-deploy, 1 partial-human of 25 ranked items.

| Status | Meaning | Count |
| --- | --- | --- |
| built | code exists, tested, and needs nothing external | 11 |
| partial-code | needs more engineering | 8 |
| partial-deploy | needs a credential, validator or deployment | 5 |
| partial-human | needs human labelling or judgement | 1 |
