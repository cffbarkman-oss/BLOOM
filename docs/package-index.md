# Package index

Generated from the package manifests and docs/claims.json by scripts/index.mjs. Do not edit by
hand; run the script. CI fails if this file is stale or a package has no description.

## Where to start

| If you are building... | Use |
| --- | --- |
| a decoder for a Solana program | @bark/solana, then a venue package (pumpfun, pumpswap, bags) |
| a launchpad | @bark/launch (config, fees, reserve, migration, claims, routes) |
| payouts, cashback or referrals | @bark/rewards |
| order state and settlement | @bark/execution |
| a chart | @bark/chart for the data contract, lightweight-charts for rendering |
| an indexer | @bark/stream for the envelope, @bark/solana for decoding |
| a token page | @bark/tokenpage for the view-model |
| an HTTP client or server | @bark/api for the route table and pagination |
| honeypot checks | @bark/simulate |
| latency measurement | @bark/telemetry |
| wallet or market intelligence | @bark/market-intel, @bark/venues |
| detector evaluation | @bark/eval |
| an embeddable widget | @bark/embed |

## Packages

| Package | Purpose | Tests | Depends on | Backs ranked items |
| --- | --- | --- | --- | --- |
| @bark/alerts | Alert rules over the event stream: first-touch, value thresholds and throttling. | 98 | - | - |
| @bark/api | The HTTP contract: routes, auth, pagination and rate-limit headers as data. | 30 | - | #18 |
| @bark/api-client | Generated standalone typed HTTP client for recorded reads and drafts; financial effects denied locally. | 7 | - | - |
| @bark/auth | API keys: issue, hash at rest, verify in constant time, scope. | 21 | - | - |
| @bark/authenticity | Creator-signed authenticity claims: canonical message, ed25519 verify, staleness. | 7 | @bark/txbuilder | #16 |
| @bark/bags | bags.fm on-chain surface: instruction shapes and discriminators for its two swap programs, as observed. | 26 | @bark/solana | #1 |
| @bark/chart | Candles and event markers: the data contract behind every chart surface. | 27 | @bark/launch | #11 |
| @bark/cli | Command-line inspector for pump.fun activity on Solana: decode a transaction, inspect a curve, reconcile settlement. | 185 | @bark/alerts, @bark/chart, @bark/eval, @bark/frontier, @bark/harness, @bark/market-intel, @bark/pnl, @bark/project, @bark/projection, @bark/pumpfun, @bark/pumpswap, @bark/runner, @bark/series, @bark/solana, @bark/stream, @bark/tokenpage, @bark/venues | - |
| @bark/community | Offline project community, private-by-default social profiles and posts, and auditable moderation. | 62 | @bark/project, @bark/api | - |
| @bark/costs | Monthly operating cost from published provider terms, parameterised by usage. | 18 | @bark/embedded | - |
| @bark/curve | Configuration A planning values, curve contracts and a development-only property harness (engine unimplemented). | 53 | @bark/frontier | - |
| @bark/embed | Signed, allowlisted embed parameters for a Bark chart widget. | 11 | - | - |
| @bark/embedded | Requirements and selection for embedded wallet providers. | 19 | - | #22 |
| @bark/eval | Honest evaluation for detectors: temporal splits, activity-matched placebos, confusion matrices. | 139 | @bark/stream | #25 |
| @bark/evidence | Typed provenance, coverage and model limitations for market research observations. | 42 | - | - |
| @bark/execution | Order lifecycle and settlement reconciliation: quoted, signed, submitted, landed, failed, expired. | 58 | @bark/alerts, @bark/solana | #4, #17 |
| @bark/frontier | Shared pending-frontier error identity and fail-closed denial contract. | 3 | - | - |
| @bark/harness | Offline synthetic launchpad scenario harness and fixture checks; no execution authority. | 48 | - | - |
| @bark/indexer | Reference indexer: RPC transactions in, @bark/stream events out. | 15 | @bark/stream | #24 |
| @bark/integration | One scenario that runs every path in sequence: index, store, chart, fills, labels, claim, keeper, page. | 44 | @bark/authenticity, @bark/bags, @bark/chart, @bark/indexer, @bark/labels, @bark/market-intel, @bark/orders, @bark/pnl, @bark/pumpfun, @bark/pumpswap, @bark/runner, @bark/solana, @bark/stream, @bark/tokenpage, @bark/txbuilder, @bark/venues | - |
| @bark/labels | Wallet labels with provenance: every label carries a source, a confidence and an evidence link. | 43 | @bark/telemetry | #13 |
| @bark/launch | Launch configuration, decaying fee schedules and exact fee splitting for a bonding-curve launchpad. | 52 | - | #3, #6, #7, #9 |
| @bark/ledger | Append-only ledger record contracts, evidence-qualified claim status and fail-closed policy stubs. | 40 | @bark/frontier | - |
| @bark/lifecycle | Launch lifecycle facts, declarative transitions, append-only event logs and fail-closed reconciliation stubs. | 70 | @bark/frontier | - |
| @bark/market | Read-only marketplace discovery, listing, evidence and route preview contracts. | 50 | - | - |
| @bark/market-intel | Explainable market-intelligence primitives: holder concentration, wallet clustering, bundle detection, developer history and risk scoring. | 100 | @bark/solana, @bark/stream | #5, #16 |
| @bark/messaging | Private pull-only project rooms, gated channels, message requests and auditable DMs. | 35 | @bark/api, @bark/community, @bark/evidence, @bark/support | - |
| @bark/orderentry | Order entry state machine: quote freshness, cost preview and signing guards. | 10 | - | #10 |
| @bark/orders | Conditional orders: trigger evaluation for price, event, time and trailing stops. | 19 | - | #10 |
| @bark/paper | Isolated paper accounts, append-only simulated receipts and disclosed reference analytics. | 32 | @bark/frontier | - |
| @bark/pnl | FIFO cost basis: realized and unrealized PnL from fills, in integer quote units. | 36 | - | #17 |
| @bark/project | Launchpad project domain, structural validation and append-only repositories. | 78 | - | - |
| @bark/projection | Synthetic project/discovery replay and opt-in read-only RPC observations. | 114 | @bark/stream, @bark/rpc, @bark/runner, @bark/pumpfun, @bark/pumpswap, @bark/bags, @bark/venues, @bark/api, @bark/market-intel, @bark/evidence, @bark/telemetry | - |
| @bark/pumpfun | pump.fun bonding-curve math, on-chain account and event decoders, transaction parser and launchpad integration surface. | 105 | @bark/solana | #1, #14 |
| @bark/pumpswap | PumpSwap AMM: pool and swap decoding plus constant-product pricing for post-graduation pump tokens. | 45 | @bark/solana | #1, #15 |
| @bark/quote | Quote, disclosure and consent contracts, structural checks and fail-closed frontier stubs. | 85 | @bark/frontier | - |
| @bark/rewards | Cashback tiers, multi-level referral splits and milestone creator fees. | 31 | - | #8, #12 |
| @bark/rpc | A minimal Solana JSON-RPC client: signatures and transactions, in the shapes the indexer reads. | 37 | @bark/solana | - |
| @bark/runner | Single-process runner: index to a file store, compose a token page from it. | 64 | @bark/chart, @bark/indexer, @bark/stream, @bark/telemetry, @bark/tokenpage | #24 |
| @bark/series | Sampled metrics: parse a JSONL series, summarise it, and name the periods nobody watched. | 22 | - | - |
| @bark/server | HTTP server implementing the @bark/api read routes over the file store. | 158 | @bark/api, @bark/auth, @bark/chart, @bark/community, @bark/execution, @bark/labels, @bark/market-intel, @bark/pnl, @bark/runner, @bark/stream, @bark/telemetry, @bark/tokenpage, @bark/frontier, @bark/messaging | #18, #24 |
| @bark/simulate | Sell-path simulation: build the request, classify the result, decide honeypot. | 10 | - | #19 |
| @bark/solana | Zero-dependency Solana primitives: base58, addresses, program-derived addresses, amount math and a resilient JSON-RPC client. | 45 | - | - |
| @bark/stream | The indexer event envelope: identity, ordering, deduplication and validation. | 50 | @bark/chart | #24 |
| @bark/support | Offline support cases, append-only history, evidence references and response targets. | 31 | @bark/project, @bark/frontier | - |
| @bark/telemetry | Order timing, redacted structured logs, and bounded in-process operational metrics. | 27 | @bark/api, @bark/support | #20 |
| @bark/tokenpage | The token page view-model: one typed object every surface renders. | 48 | @bark/chart | - |
| @bark/txbuilder | Instruction encoding for a Bark launch: create, configure, fund. | 24 | - | - |
| @bark/venues | Venue adapters for Bark: one interface over Jupiter, DexScreener and the closed trading terminals, with their integration status made explicit. | 160 | @bark/solana | #2, #23 |
| @bark/wallet | Wallet Standard capability checks and wallet selection. | 8 | - | #21 |

**Totals:** 50 packages, 2542 tests.
