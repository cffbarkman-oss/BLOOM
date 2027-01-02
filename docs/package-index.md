# Package index

Generated from the package manifests, source exports, docs/claims.json and docs/frontier-todos.md
by scripts/index.mjs. Do not edit by hand; run the script. CI fails if this file is stale or
a package has no description.

Package names link to individual READMEs. Whole-path protected packages use companion
READMEs under docs/packages/ to preserve the protection seals; the package READMEs gate
checks coverage and required sections for both locations.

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
| [@bark/alerts](../packages/alerts/README.md) | Alert rules over the event stream: first-touch, value thresholds and throttling. | 369 | @bark/compliance, @bark/i18n | - |
| [@bark/api](../packages/api/README.md) | The HTTP contract: routes, auth, pagination and rate-limit headers as data. | 367 | @bark/i18n | #18 |
| [@bark/api-client](../packages/api-client/README.md) | Generated standalone typed HTTP client for recorded reads and drafts; financial effects denied locally. | 368 | - | - |
| [@bark/auth](../docs/packages/auth/README.md) | API keys: issue, hash at rest, verify in constant time, scope. | 120 | @bark/frontier, @bark/solana | - |
| [@bark/authenticity](../packages/authenticity/README.md) | Creator-signed authenticity claims: canonical message, ed25519 verify, staleness. | 72 | @bark/txbuilder | #16 |
| [@bark/bags](../packages/bags/README.md) | bags.fm on-chain surface: instruction shapes and discriminators for its two swap programs, as observed. | 143 | @bark/solana | #1 |
| [@bark/chart](../packages/chart/README.md) | Candles and event markers: the data contract behind every chart surface. | 510 | @bark/launch | #11 |
| [@bark/cli](../packages/cli/README.md) | Command-line inspector for pump.fun activity on Solana: decode a transaction, inspect a curve, read venue prices and graduation progress. | 465 | @bark/alerts, @bark/api, @bark/chart, @bark/community, @bark/compliance, @bark/eval, @bark/frontier, @bark/harness, @bark/market-intel, @bark/notify, @bark/pnl, @bark/project, @bark/projection, @bark/pumpfun, @bark/pumpswap, @bark/runner, @bark/search, @bark/series, @bark/solana, @bark/stream, @bark/support, @bark/tokenpage, @bark/venues | - |
| [@bark/community](../packages/community/README.md) | Offline project community, private-by-default social profiles and posts, and auditable moderation. | 413 | @bark/compliance, @bark/project, @bark/api | - |
| [@bark/compliance](../packages/compliance/README.md) | Synthetic-only eligibility matrix and fail-closed terms, promotion and retention contracts. | 240 | @bark/frontier | - |
| [@bark/costs](../packages/costs/README.md) | Monthly operating cost from published provider terms, parameterised by usage. | 135 | @bark/embedded | - |
| [@bark/curve](../packages/curve/README.md) | Configuration A planning values, curve contracts and a development-only property harness (engine unimplemented). | 203 | @bark/frontier | - |
| [@bark/embed](../packages/embed/README.md) | Signed, allowlisted embed parameters for a Bark chart widget. | 184 | - | - |
| [@bark/embedded](../docs/packages/embedded/README.md) | Requirements and selection for embedded wallet providers. | 141 | - | #22 |
| [@bark/eval](../packages/eval/README.md) | Honest evaluation for detectors: temporal splits, activity-matched placebos, confusion matrices. | 273 | @bark/stream | #25 |
| [@bark/evidence](../packages/evidence/README.md) | Typed provenance, coverage and model limitations for market research observations. | 226 | - | - |
| [@bark/execution](../docs/packages/execution/README.md) | Order lifecycle and settlement reconciliation: quoted, signed, submitted, landed, failed, expired. | 94 | @bark/alerts, @bark/frontier, @bark/solana | #4, #17 |
| [@bark/frontier](../packages/frontier/README.md) | Shared pending-frontier error identity and fail-closed denial contract. | 89 | - | - |
| [@bark/frontier-compliance](../docs/packages/frontier-compliance/README.md) | Scoped terms acceptance and retention review for synthetic F14 qualification. | 126 | @bark/frontier-gates, @bark/compliance, @bark/community, @bark/market | - |
| [@bark/frontier-curve](../docs/packages/frontier-curve/README.md) | Test-profile final-fill parity and synthetic integer comparisons. | 132 | @bark/frontier-gates | - |
| [@bark/frontier-e2e](../docs/packages/frontier-e2e/README.md) | Test-profile synthetic curve-to-claim composition. | 65 | @bark/frontier-gates | - |
| [@bark/frontier-fees](../packages/frontier-fees/README.md) | Synthetic fee waterfalls and atomic one-use consent reservations. | 73 | @bark/frontier-gates, @bark/quote, @bark/frontier-compliance | - |
| [@bark/frontier-gates](../docs/packages/frontier-gates/README.md) | Profile, cluster, key and owner-decision guards for isolated frontier composition. | 118 | @bark/frontier, @bark/solana | - |
| [@bark/frontier-ledger](../packages/frontier-ledger/README.md) | Synthetic exact fee accrual, holder periods and segregated claim accounting. | 51 | @bark/frontier-gates, @bark/ledger, @bark/frontier-compliance | - |
| [@bark/frontier-liquidity](../docs/packages/frontier-liquidity/README.md) | Synthetic fee-only controller custody and prefix verification. | 119 | @bark/frontier-gates, @bark/solana | - |
| [@bark/frontier-localnet](../packages/frontier-localnet/README.md) | Test-only loopback validator lifecycle and synthetic SPL fixtures. | 61 | @bark/frontier-gates, @bark/solana | - |
| [@bark/frontier-migration](../docs/packages/frontier-migration/README.md) | Provider-neutral synthetic migration coordination and fenced recovery. | 45 | @bark/frontier-gates, @bark/projection | - |
| [@bark/frontier-reconcile](../docs/packages/frontier-reconcile/README.md) | Test-profile evidence reconciliation, journal recovery and synthetic lifecycle guards. | 63 | @bark/frontier-gates, @bark/frontier-fees, @bark/lifecycle | - |
| [@bark/frontier-settlement](../packages/frontier-settlement/README.md) | Localnet-only synthetic fee-vault reconciliation and F10 destination assessment. | 107 | @bark/frontier-gates, @bark/frontier-migration | - |
| [@bark/frontier-solana](../docs/packages/frontier-solana/README.md) | Read-only Raydium instruction-data fixtures for F6 qualification. | 176 | @bark/frontier-gates, @bark/projection | - |
| [@bark/frontier-wallet](../docs/packages/frontier-wallet/README.md) | Scoped external-wallet session and exact signing qualification for F9. | 102 | @bark/frontier-gates, @bark/solana, @bark/server, @bark/frontier-compliance | - |
| [@bark/harness](../packages/harness/README.md) | Offline synthetic launchpad scenario harness and fixture checks; no execution authority. | 133 | - | - |
| [@bark/i18n](../packages/i18n/README.md) | Server message catalogues, locale negotiation and exact bigint display formatting. | 177 | - | - |
| [@bark/indexer](../packages/indexer/README.md) | Reference indexer: RPC transactions in, @bark/stream events out. | 60 | @bark/stream | #24 |
| [@bark/integration](../packages/integration/README.md) | One scenario that runs every path in sequence: index, store, chart, fills, labels, claim, keeper, page. | 131 | @bark/authenticity, @bark/bags, @bark/chart, @bark/indexer, @bark/labels, @bark/market-intel, @bark/orders, @bark/pnl, @bark/pumpfun, @bark/pumpswap, @bark/runner, @bark/solana, @bark/stream, @bark/tokenpage, @bark/txbuilder, @bark/venues | - |
| [@bark/labels](../packages/labels/README.md) | Wallet labels with provenance: every label carries a source, a confidence and an evidence link. | 270 | @bark/telemetry | #13 |
| [@bark/launch](../docs/packages/launch/README.md) | Launch configuration, decaying fee schedules and exact fee splitting for a bonding-curve launchpad. | 319 | @bark/frontier | #3, #6, #7, #9 |
| [@bark/ledger](../packages/ledger/README.md) | Append-only ledger record contracts, evidence-qualified claim status and fail-closed policy stubs. | 166 | @bark/frontier | - |
| [@bark/lifecycle](../packages/lifecycle/README.md) | Launch lifecycle facts, declarative transitions, append-only event logs and fail-closed reconciliation stubs. | 254 | @bark/frontier | - |
| [@bark/market](../packages/market/README.md) | Read-only marketplace discovery, listing, evidence and route preview contracts. | 493 | @bark/compliance | - |
| [@bark/market-intel](../packages/market-intel/README.md) | Explainable market-intelligence primitives: holder concentration, wallet clustering, bundle detection, developer history and risk scoring. | 258 | @bark/solana, @bark/stream | #5, #16 |
| [@bark/messaging](../packages/messaging/README.md) | Private pull-only project rooms, gated channels, message requests and auditable DMs. | 278 | @bark/api, @bark/community, @bark/evidence, @bark/support, @bark/compliance | - |
| [@bark/notify](../packages/notify/README.md) | Synthetic event-to-notification rules, private inbox and disabled delivery outbox. | 323 | @bark/alerts, @bark/community, @bark/compliance, @bark/i18n, @bark/ledger, @bark/lifecycle, @bark/projection, @bark/support | - |
| [@bark/orderentry](../packages/orderentry/README.md) | Order entry state machine: quote freshness, cost preview and signing guards. | 153 | - | #10 |
| [@bark/orders](../packages/orders/README.md) | Conditional orders: trigger evaluation for price, event, time and trailing stops. | 98 | - | #10 |
| [@bark/paper](../packages/paper/README.md) | Isolated paper accounts, append-only simulated receipts and disclosed reference analytics. | 235 | @bark/frontier | - |
| [@bark/pnl](../packages/pnl/README.md) | FIFO cost basis: realized and unrealized PnL from fills, in integer quote units. | 350 | - | #17 |
| [@bark/project](../packages/project/README.md) | Launchpad project domain, structural validation and append-only repositories. | 158 | - | - |
| [@bark/projection](../packages/projection/README.md) | Synthetic project/discovery replay and opt-in read-only RPC observations. | 456 | @bark/stream, @bark/rpc, @bark/runner, @bark/pumpfun, @bark/pumpswap, @bark/bags, @bark/venues, @bark/api, @bark/market-intel, @bark/evidence, @bark/telemetry | - |
| [@bark/pumpfun](../packages/pumpfun/README.md) | pump.fun bonding-curve math, on-chain account and event decoders, transaction parser and launchpad integration surface. | 213 | @bark/solana | #1, #14 |
| [@bark/pumpswap](../packages/pumpswap/README.md) | PumpSwap AMM: pool and swap decoding plus constant-product pricing for post-graduation pump tokens. | 173 | @bark/solana | #1, #15 |
| [@bark/quote](../packages/quote/README.md) | Quote, disclosure and consent contracts, structural checks and fail-closed frontier stubs. | 209 | @bark/frontier | - |
| [@bark/rewards](../docs/packages/rewards/README.md) | Cashback tiers, multi-level referral splits and milestone creator fees. | 71 | - | #8, #12 |
| [@bark/rpc](../packages/rpc/README.md) | A minimal Solana JSON-RPC client: signatures and transactions, in the shapes the indexer reads. | 179 | @bark/solana | - |
| [@bark/runner](../packages/runner/README.md) | Single-process runner: index to a file store, compose a token page from it. | 156 | @bark/chart, @bark/indexer, @bark/stream, @bark/telemetry, @bark/tokenpage | #24 |
| [@bark/search](../packages/search/README.md) | Synthetic cross-entity visibility-filtered search index with explainable ranking. | 212 | @bark/community, @bark/market, @bark/messaging, @bark/project, @bark/projection, @bark/compliance | - |
| [@bark/series](../packages/series/README.md) | Sampled metrics: parse a JSONL series, summarise it, and name the periods nobody watched. | 269 | - | - |
| [@bark/server](../packages/server/README.md) | HTTP server implementing the @bark/api read routes over the file store. | 679 | @bark/i18n, @bark/api, @bark/auth, @bark/chart, @bark/community, @bark/execution, @bark/labels, @bark/market-intel, @bark/pnl, @bark/runner, @bark/stream, @bark/telemetry, @bark/tokenpage, @bark/frontier, @bark/messaging, @bark/notify, @bark/search, @bark/wallet-tracking, @bark/compliance, @bark/webhooks, @bark/alerts, @bark/paper | #18, #24 |
| [@bark/simulate](../docs/packages/simulate/README.md) | Sell-path simulation: build the request, classify the result, decide honeypot. | 126 | @bark/solana | #19 |
| [@bark/solana](../packages/solana/README.md) | Zero-dependency Solana primitives: base58, addresses, program-derived addresses, amount math and a resilient JSON-RPC client. | 317 | - | - |
| [@bark/stream](../packages/stream/README.md) | The indexer event envelope: identity, ordering, deduplication and validation. | 209 | @bark/chart | #24 |
| [@bark/support](../packages/support/README.md) | Offline support cases, append-only history, evidence references and response targets. | 326 | @bark/project, @bark/frontier, @bark/compliance | - |
| [@bark/telemetry](../packages/telemetry/README.md) | Order timing, redacted structured logs, and bounded in-process operational metrics. | 275 | @bark/api, @bark/support | #20 |
| [@bark/tokenpage](../packages/tokenpage/README.md) | The token page view-model: one typed object every surface renders. | 231 | @bark/chart | - |
| [@bark/txbuilder](../docs/packages/txbuilder/README.md) | Instruction encoding for a Bark launch: create, configure, fund. | 159 | @bark/solana | - |
| [@bark/venues](../packages/venues/README.md) | Venue adapters for Bark: one interface over Jupiter, DexScreener and the closed trading terminals, with their integration status made explicit. | 423 | @bark/solana, @bark/frontier, @bark/i18n | #2, #23 |
| [@bark/wallet](../docs/packages/wallet/README.md) | Wallet Standard capability checks and wallet selection. | 104 | @bark/solana | #21 |
| [@bark/wallet-tracking](../packages/wallet-tracking/README.md) | Private, synthetic wallet observation lists and read-only activity. | 194 | @bark/api, @bark/compliance, @bark/notify, @bark/projection, @bark/solana | - |
| [@bark/webhooks](../packages/webhooks/README.md) | Scoped synthetic read-only webhook subscriptions and delivery worker. | 218 | @bark/alerts, @bark/compliance, @bark/market, @bark/notify, @bark/project, @bark/projection | - |
| [@bark/web](../packages/web/README.md) | Night Orchard workspace with a synthetic fixture preview, a separate live devnet mode, and accessible presentation components. | 164 | @bark/api-client, @bark/frontier-gates, react, react-dom, @bark/community, @bark/evidence, @bark/market, @bark/paper, @bark/project, @bark/projection | - |

**Totals:** 70 packages, 14869 tests.

## Package READMEs

The sections below cover every workspace, including the wave-1 and wave-2 additions and
existing packages extended by either wave. Public API names (including types) come from the
manifest entrypoints and their source exports; they describe the interface, not permission to
call a financial-effect path. The status fields describe the verified local checkout: tests
passing excludes TODO tests and requires the test gates to pass. The index generator itself
does not run tests or establish independent review or production readiness. Frontier items are
grouped from the [frontier TODO registry](frontier-todos.md), including its test markers; no
direct markers is not clearance, including for packages with frontier-bearing dependencies.

### @bark/alerts

**Purpose:** Alert rules over the event stream: first-touch, value thresholds and throttling.

**Status:** code written; tests passing

**Public API:**

- `@bark/alerts` ([src/index.ts](../packages/alerts/src/index.ts))
  - From [src/alerts.ts](../packages/alerts/src/alerts.ts): `AlertDecision`, `AlertEvent`, `AlertRule`, `AlertSource`, `AlertState`, `AlertVerdict`, `Channel`, `DEFAULT_FIRST_TOUCH_CAPACITY`, `checkAlert`, `emptyAlertState`, `evaluateAlert`, `firstTouchKey`.
  - From [src/delivery.ts](../packages/alerts/src/delivery.ts): `AlertChannel`, `Delivery`, `DeliveryResult`, `DispatchOutcome`, `deliver`, `fileChannel`, `stdoutChannel`.
  - From [src/engine.ts](../packages/alerts/src/engine.ts): `Engine`, `EngineOptions`, `EngineOutcome`, `LiveAlertEngine`, `LiveAlertEngineOptions`, `LiveAlertEngineOutcome`, `LiveAlertExpiry`, `RuleOutcome`, `createEngine`, `createLiveAlertEngine`.
  - From [src/seen-set.ts](../packages/alerts/src/seen-set.ts): `BoundedHold`, `BoundedSeenSet`, `SeenStats`.
  - From [src/dry-run.ts](../packages/alerts/src/dry-run.ts): `CountingChannel`, `DryRunSummary`, `RuleSummary`, `countingChannel`, `renderDryRun`, `summarizeDryRun`.
  - From [src/from-context.ts](../packages/alerts/src/from-context.ts): `HolderFact`, `LabelFact`, `ProposalSet`, `RuleContext`, `RuleProposal`, `WatchlistContext`, `proposeRules`, `proposeWatchlistRules`, `renderProposals`.
  - From [src/network-channels.ts](../packages/alerts/src/network-channels.ts): `DISCORD_MAX`, `DiscordRequest`, `FetchLike`, `HttpChannelOptions`, `TELEGRAM_MAX`, `TelegramRequest`, `WebhookRequest`, `clampMessage`, `discordRequest`, `escapeTelegramMarkdownV2`, `httpChannel`, `telegramRequest`, `webhookPreviewOrigin`, `webhookRequest`.
  - From [src/graduation-delivery.ts](../packages/alerts/src/graduation-delivery.ts): `GraduationAlertContext`, `GraduationDispatch`, `GraduationSignalLike`, `deliverGraduation`, `graduationDelivery`.
  - From [src/spread-delivery.ts](../packages/alerts/src/spread-delivery.ts): `SpreadAlertContext`, `SpreadDispatch`, `SpreadSignalLike`, `deliverSpread`, `spreadDelivery`.
  - From [src/liquidity-drop.ts](../packages/alerts/src/liquidity-drop.ts): `LiquidityDrop`, `LiquidityDropAlert`, `LiquidityDropOptions`, `LiquidityObservation`, `deepestLiquidityUsd`, `liquidityDrop`, `liquidityDropAlert`.
  - From [src/liquidity-watch.ts](../packages/alerts/src/liquidity-watch.ts): `LiquidityWatch`, `LiquidityWatchOptions`, `PollReading`, `PollResult`, `SavedWatchEntry`, `WatchEntry`.
  - From [src/liquidity-state-file.ts](../packages/alerts/src/liquidity-state-file.ts): `LockedLiquidityStateOptions`, `withLockedLiquidityState`.
  - From [src/liquidity-delivery.ts](../packages/alerts/src/liquidity-delivery.ts): `LiquidityAlertContext`, `liquidityDelivery`.
  - From [src/sentiment-alert.ts](../packages/alerts/src/sentiment-alert.ts): `SentimentAlert`, `SentimentAlertOptions`, `SentimentSummaryLike`, `sentimentAlert`.
  - From [src/sentiment-delivery.ts](../packages/alerts/src/sentiment-delivery.ts): `SentimentAlertContext`, `sentimentDelivery`.
  - From [src/telegram-commands.ts](../packages/alerts/src/telegram-commands.ts): `TelegramCommand`, `TelegramCommandError`, `TelegramCommandName`, `isSolanaAddress`, `parseTelegramCommand`.
  - From [src/concentration-alert.ts](../packages/alerts/src/concentration-alert.ts): `ConcentrationAlertOptions`, `ConcentrationAlerts`, `ConcentrationDelivery`, `ConcentrationEvidence`, `ConcentrationIdentity`, `ConcentrationObservation`, `ConcentrationOutcome`, `ConcentrationRule`, `createConcentrationAlerts`.
  - From [src/dev-sell-alert.ts](../packages/alerts/src/dev-sell-alert.ts): `DEFAULT_DEV_SELL_HISTORY`, `DevSellAlertOptions`, `DevSellAlerts`, `DevSellDelivery`, `DevSellEvidence`, `DevSellOutcome`, `DevSellRule`, `DevSellTrade`, `DevSellTradeEvidence`, `DevWallet`, `DevWalletRole`, `createDevSellAlerts`.
  - From [src/quiet-hours.ts](../packages/alerts/src/quiet-hours.ts): `MINUTES_PER_DAY`, `QUIET_HOURS_MAX_SECONDS`, `QuietCandidate`, `QuietDeferral`, `QuietHours`, `QuietHoursPolicy`, `QuietRecord`, `QuietRelease`, `createQuietHours`, `releaseDue`.
  - From [src/digest.ts](../packages/alerts/src/digest.ts): `DEFAULT_DIGEST_LINES_PER_RECIPIENT`, `DEFAULT_DIGEST_REPLAY_CAPACITY`, `Digest`, `DigestBatcher`, `DigestFlush`, `DigestHold`, `DigestLine`, `DigestOptions`, `DigestStats`, `DigestVerdict`, `createDigestBatcher`.
  - From [src/market-alerts.ts](../packages/alerts/src/market-alerts.ts): `MarketAlertAsset`, `MarketAlertCondition`, `MarketAlertFire`, `MarketAlertInputError`, `MarketAlertMetric`, `MarketAlertObservation`, `MarketAlertOptions`, `MarketAlertRatio`, `MarketAlertRule`, `MarketAlertRuleInput`, `MarketAlertService`, `MarketWatchlist`, `MarketWatchlistInput`.
  - From [src/risk-correlation.ts](../packages/alerts/src/risk-correlation.ts): `TOKEN_RISK_CORRELATION_RULE_ID`, `TaggedConcentrationOutcome`, `TaggedDevSellOutcome`, `TokenRiskAlert`, `TokenRiskAlertBatch`, `TokenRiskCorrelationInput`, `TokenRiskDelivery`, `TokenRiskEvidence`, `TokenRiskReading`, `TokenRiskSignal`, `TokenRiskSignalName`, `TokenRiskSignalStatus`, `TokenRiskStatus`, `TokenRiskSuppression`, `TokenRiskUnattributed`, `correlateTokenRiskOutcomes`.
  - From [src/price-cross-alert.ts](../packages/alerts/src/price-cross-alert.ts): `PriceCrossAlertOptions`, `PriceCrossAlerts`, `PriceCrossDelivery`, `PriceCrossDirection`, `PriceCrossEvidence`, `PriceCrossMemory`, `PriceCrossObserved`, `PriceCrossOutcome`, `PriceCrossPhase`, `PriceCrossRemembered`, `PriceCrossRule`, `PriceCrossRuleResult`, `PriceCrossStatus`, `PriceReading`, `PriceReadingKind`, `PriceReadingPosition`, `createPriceCrossAlerts`, `priceCrossRearmLevel`.
  - From [src/gate-live-alert-rollback.ts](../packages/alerts/src/gate-live-alert-rollback.ts): `LiveAlertCommitment`, `LiveAlertDelivery`, `LiveAlertDrop`, `LiveAlertDropReason`, `LiveAlertEvent`, `LiveAlertInput`, `LiveAlertMemory`, `LiveAlertNetwork`, `LiveAlertOrigin`, `LiveAlertOutcome`, `LiveAlertRuleResult`, `LiveAlertStep`, `LiveGraduationDelivery`, `LiveMarketAlertOptions`, `LiveMarketAlerts`, `LivePriceDelivery`, `MAX_LIVE_RULES`, `createLiveMarketAlerts`, `livePriceUnit`.
  - From [src/watchlist-daily-digest.ts](../packages/alerts/src/watchlist-daily-digest.ts): `WATCHLIST_DIGEST_RULE_ID`, `WatchlistDailyDigest`, `WatchlistDataLabel`, `WatchlistDigestInput`, `WatchlistDigestMark`, `WatchlistDigestOutcome`, `WatchlistDigestRun`, `WatchlistDigestUser`, `WatchlistGraduationDay`, `WatchlistGraduationFeed`, `WatchlistLiquidityDay`, `WatchlistLiquidityReading`, `WatchlistPriceDay`, `WatchlistRefusedReading`, `WatchlistTokenDay`, `buildWatchlistDailyDigests`.
- `@bark/alerts/test-kit` ([test-kit/index.ts](../packages/alerts/test-kit/index.ts))
  - Declared: `DeliveryLog`, `LiquidityCheckpoint`, `alertEngineRepositoryContract`, `deliveryRepositoryContract`, `liquidityCheckpointRepositoryContract`, `seenSetRepositoryContract`.

**Frontier stubs / TODOs:** [F14: Compliance-sensitive features](frontier/compliance.md) (2 markers); [F16: Money-moving audit remediation](audit/FIX-STATUS.md) (2 markers).

### @bark/api

**Purpose:** The HTTP contract: routes, auth, pagination and rate-limit headers as data.

**Status:** code written; tests passing

**Public API:**

- `@bark/api` ([src/index.ts](../packages/api/src/index.ts))
  - From [src/routes.ts](../packages/api/src/routes.ts): `AuthMode`, `CREATOR_ROUTES`, `CreatorScope`, `HELP_CONTENT_ROUTES`, `INTEL_ROUTES`, `LAUNCHPAD_ROUTES`, `LISTING_ROUTES`, `ListingScope`, `MARKET_ROUTES`, `MESSAGING_ROUTES`, `MODERATION_ROUTES`, `MarketScope`, `Method`, `ModerationScope`, `NOTIFY_ROUTES`, `PAPER_ROUTES`, `PRIVACY_ROUTES`, `PrivacyScope`, `R1_ROUTES`, `R2_ROUTES`, `RANKING_ROUTES`, `ROUTES`, `RateLimit`, `RouteDef`, `RouteMatch`, `SEARCH_ROUTES`, `SOCIAL_ROUTES`, `SUPPORT_ROUTES`, `SocialScope`, `SupportScope`, `WALLET_TRACKING_ROUTES`, `WATCHLIST_ROUTES`, `WEBHOOK_ROUTES`, `assertDistinctTemplates`, `matchRoute`.
  - From [src/pagination.ts](../packages/api/src/pagination.ts): `DEFAULT_LIMIT`, `LAUNCHPAD_DISCOVERY_CURSOR_SCOPE`, `MAX_CURSOR_LENGTH`, `MAX_LIMIT`, `Page`, `R1_DISCOVERY_CURSOR_SCOPE`, `clampLimit`, `decodeCursor`, `encodeCursor`, `paginate`.
  - From [src/http.ts](../packages/api/src/http.ts): `ApiError`, `ErrorCode`, `RateLimitState`, `RequestFailureCode`, `apiError`, `consume`, `isExhausted`, `mapRequestError`, `rateLimitHeaders`.
  - From [src/launchpad.ts](../packages/api/src/launchpad.ts): `IDEMPOTENCY_KEY_HEADER`, `LAUNCHPAD_MODES`, `LaunchpadAmount`, `LaunchpadAsset`, `LaunchpadCoverage`, `LaunchpadDraftRequest`, `LaunchpadEvidence`, `LaunchpadMode`, `LaunchpadRoutePolicy`, `LaunchpadScope`.
  - From [src/launch-discovery-feed.ts](../packages/api/src/launch-discovery-feed.ts): `LAUNCH_FEED_GROUPS`, `LAUNCH_FEED_NETWORKS`, `LAUNCH_FEED_STALE_REASONS`, `LAUNCH_FEED_STATUSES`, `LIVE_LAUNCHES_SCHEMA`, `LIVE_LAUNCHES_TYPE`, `LaunchFacts`, `LaunchFeedBody`, `LaunchFeedGroup`, `LaunchFeedItem`, `LaunchFeedNetwork`, `LaunchFeedPage`, `LaunchFeedReply`, `LaunchFeedSource`, `LaunchFeedStaleReason`, `LaunchFeedStatus`, `LaunchReading`, `LaunchRecord`, `MAX_LAUNCH_RECORDS`, `createLaunchFeed`.
  - From [src/wire-schema.ts](../packages/api/src/wire-schema.ts): `QueryDef`, `WireRoute`, `WireSchema`, `array`, `bool`, `choices`, `decimal`, `int`, `literal`, `nil`, `nonnegative`, `nullable`, `num`, `obj`, `page`, `pagination`, `positiveDecimal`, `query`, `ref`, `str`, `union`, `unknown`.
  - From [src/wire.ts](../packages/api/src/wire.ts): `WIRE_ROUTES`, `WIRE_SCHEMAS`.
  - From [src/wire-candles.ts](../packages/api/src/wire-candles.ts): `MARKET_CANDLE_DISCLOSURE`, `MARKET_CANDLE_IDENTIFIER_PATTERN`, `MARKET_CANDLE_MAX_BUCKETS`, `MARKET_CANDLE_PATH`.
  - From [src/views/r1/core.ts](../packages/api/src/views/r1/core.ts): `ClaimFactSourceValue`, `ClaimStatusSource`, `DiscoveryFactRow`, `DiscoverySource`, `DraftSource`, `DraftSourceValue`, `LifecycleSource`, `LifecycleSourceValue`, `Pending`, `R1Activity`, `R1Claims`, `R1Commitment`, `R1Discovery`, `R1Envelope`, `R1Lifecycle`, `R1Project`, `R1Quote`, `R1Screen`, `R1Source`, `R1State`, `R1Studio`, `R1_STATES`, `ReceiptSource`, `Unavailable`, `activitySchema`, `buildActivity`, `buildClaims`, `buildDiscovery`, `buildLifecycle`, `buildProject`, `buildQuote`, `buildStudio`, `claimFactSchema`, `claimFactSelection`, `claimsSchema`, `commitmentValues`, `disclosureRegions`, `disclosureRegionsSchema`, `discoverySchema`, `draftSelection`, `draftSelectionSchema`, `knownLabel`, `launchStages`, `lifecycleSchema`, `lifecycleSelection`, `lifecycleSelectionSchema`, `mapEvidence`, `mapSource`, `pending`, `pendingSchema`, `projectDisclosures`, `projectDisclosuresSchema`, `projectSchema`, `quoteSchema`, `r1CoreSchemas`, `r1Envelope`, `r1EnvelopeSchema`, `r1SourceSchema`, `receiptPageSchema`, `receiptPageSelection`, `sourceState`, `studioSchema`, `unavailable`, `unavailableEvidence`, `unavailableSchema`, `unknownEvidence`, `unknownSource`.
  - From [src/views/r1/account.ts](../packages/api/src/views/r1/account.ts): `R1AccountView`, `accountSchema`, `accountView`.
  - From [src/views/r1/community.ts](../packages/api/src/views/r1/community.ts): `CommunitySnapshot`, `R1Announcement`, `R1Appeal`, `R1ChatMessage`, `R1CommunityEvent`, `R1CommunityView`, `R1MarkupNode`, `R1ModerationGround`, `R1ModerationRole`, `R1ModerationState`, `R1PostAttribution`, `communitySchema`, `communityView`.
  - From [src/views/r1/support.ts](../packages/api/src/views/r1/support.ts): `R1CaseCategory`, `R1CaseEntryType`, `R1CaseRole`, `R1CaseStatus`, `R1FinancialImpact`, `R1PaymentState`, `R1Reconciliation`, `R1ReferenceKind`, `R1SupportCase`, `R1SupportEntry`, `R1SupportPayment`, `R1SupportView`, `SupportSnapshot`, `supportSchema`, `supportView`.
  - From [src/views/r2/common.ts](../packages/api/src/views/r2/common.ts): `Pending`, `R2Envelope`, `R2Mode`, `R2Screen`, `R2State`, `R2_STATES`, `Unavailable`, `observedSeconds`, `pending`, `pendingSchema`, `r2Envelope`, `r2EnvelopeSchema`, `r2ModeQuery`, `unavailable`, `unavailableSchema`, `wholeSeconds`.
  - From [src/views/r2/market.ts](../packages/api/src/views/r2/market.ts): `HolderSource`, `IntelHolderSnapshot`, `MarketObservation`, `MarketProjectSource`, `MarketRowSource`, `MarketSearchSource`, `PreviewRequest`, `PreviewSource`, `R2Intelligence`, `R2ListingOps`, `R2Marketplace`, `R2Terminal`, `ResearchSource`, `boundPreviewRequest`, `buildIntelligence`, `buildListingOps`, `buildMarketplace`, `buildTerminal`, `marketObservation`, `marketSchemas`, `marketWire`, `missingMarketObservation`, `recordedDefaultListing`, `screenedMarketText`.
  - From [src/views/r2/social.ts](../packages/api/src/views/r2/social.ts): `R2Announcement`, `R2CommunityEvent`, `R2CommunityView`, `R2Discussion`, `R2ModerationAction`, `R2ModerationAppeal`, `R2ModerationCases`, `R2ModerationState`, `R2ModerationView`, `R2Participation`, `R2Preferences`, `R2ProfileFacts`, `R2ProfileIdentity`, `R2ProfileView`, `R2SocialAttribution`, `R2SocialFact`, `R2Subscription`, `buildR2Community`, `buildR2Moderation`, `buildR2Profile`, `missingSocialFact`, `observedSocialFact`, `socialSchemas`, `socialTimestamp`, `socialWire`.
  - From [src/views/r2/paper.ts](../packages/api/src/views/r2/paper.ts): `PAPER_VIEW_ASSET`, `PaperViewAccountSource`, `PaperViewBalanceSource`, `PaperViewBinding`, `PaperViewDisclosure`, `PaperViewFillSource`, `PaperViewObservation`, `PaperViewOrderSource`, `PaperViewPerformanceSource`, `PaperViewReceiptSource`, `PaperViewSnapshotSource`, `buildPaperAccount`, `buildPaperTrade`, `paperPerformanceSchema`, `paperSchemas`, `paperWire`, `selectPaperReceipt`, `selectPaperSnapshot`, `selectPerformance`.
  - From [src/views/r2/conditional.ts](../packages/api/src/views/r2/conditional.ts): `ConditionalEvidence`, `EmbedChart`, `EmbedData`, `EmbedPoint`, `R2Flags`, `R2_DEFAULT_FLAGS`, `WatchedList`, `WatchedProject`, `buildEmbed`, `buildWatchlist`, `conditionalEvidence`, `conditionalSchemas`, `conditionalWire`.
  - From [src/jupiter-zero-fee-preview.ts](../packages/api/src/jupiter-zero-fee-preview.ts): `JupiterZeroFeePreviewFields`, `JupiterZeroFeePreviewGap`, `JupiterZeroFeePreviewRefusal`, `JupiterZeroFeePreviewReport`, `JupiterZeroFeePreviewRequest`, `JupiterZeroFeePreviewView`, `buildJupiterZeroFeePreview`, `jupiterZeroFeePreviewSchemas`, `jupiterZeroFeeTerminalPreview`.
  - Types only from [src/wire-notify.ts](../packages/api/src/wire-notify.ts): `NotificationAcknowledgement`, `NotificationInboxItem`, `NotificationInboxPage`.
  - From [src/wire-watchlists.ts](../packages/api/src/wire-watchlists.ts): `MarketAlertAssetDto`, `MarketAlertConditionDto`, `MarketAlertRuleDto`, `MarketAlertRuleInputDto`, `MarketWatchlistDeletedDto`, `MarketWatchlistDto`, `MarketWatchlistInputDto`, `MarketWatchlistListDto`, `WATCHLIST_ID_PATTERN`, `watchlistSchemas`, `watchlistWire`.
  - From [src/wire-webhooks.ts](../packages/api/src/wire-webhooks.ts): `WEBHOOK_SUBSCRIPTION_ID_PATTERN`.
  - Types only from [src/wire-webhooks.ts](../packages/api/src/wire-webhooks.ts): `WebhookCreatedDto`, `WebhookDeletedDto`, `WebhookDeliveryLogDto`, `WebhookDeliveryLogsDto`, `WebhookScopeDto`, `WebhookSubscriptionDto`, `WebhookSubscriptionInput`, `WebhookSubscriptionListDto`.
  - Types only from [src/wire-search.ts](../packages/api/src/wire-search.ts): `SearchPage`, `SearchRankingComponents`, `SearchResultItem`.
  - Types only from [src/wire-wallet-tracking.ts](../packages/api/src/wire-wallet-tracking.ts): `PortfolioHistory`, `PortfolioHolding`, `PortfolioPrice`, `PortfolioSnapshot`, `WalletActivityGap`, `WalletActivityInterval`, `WalletActivityItem`, `WalletActivityPage`, `WalletActivityProvenance`, `WalletTrackingDeletion`, `WalletTrackingInput`, `WalletTrackingPage`, `WalletTrackingRecord`.
  - Types only from [src/wire-moderation.ts](../packages/api/src/wire-moderation.ts): `ModerationAppealInput`, `ModerationAppealReviewInput`, `ModerationCaseDto`, `ModerationCasePage`, `ModerationDecisionAction`, `ModerationDecisionInput`, `ModerationPolicyArea`, `ModerationReasonCode`, `ModerationReceiptDto`, `ModerationReportInput`, `ModerationSeverity`, `ModerationSweepDto`, `ModerationTargetDto`, `ModerationTargetKind`.
  - Types only from [src/wire-creator.ts](../packages/api/src/wire-creator.ts): `CreatorAnnouncementEditInput`, `CreatorAnnouncementPublishInput`, `CreatorAnnouncementRevision`, `CreatorAnnouncementSnapshot`, `CreatorContentSnapshotDto`, `CreatorDraftInput`, `CreatorDraftVersion`, `CreatorLaunchRequest`, `CreatorMediaInput`, `CreatorMediaRecord`, `CreatorMetadata`, `CreatorSubmitInput`, `CreatorValidationIssue`, `CreatorValidationReport`.
  - Types only from [src/wire-support.ts](../packages/api/src/wire-support.ts): `SupportAssignment`, `SupportAssignmentInput`, `SupportAttachmentInput`, `SupportAttachmentMetadata`, `SupportAttachmentRecord`, `SupportAttachmentType`, `SupportCaseExport`, `SupportExportEntryType`, `SupportQueueSnapshot`, `SupportRoutingCategory`, `SupportRoutingEvent`, `SupportRoutingSnapshot`, `SupportSlaCategory`, `SupportSlaMetric`, `SupportSlaReport`.
  - Types only from [src/wire-listing.ts](../packages/api/src/wire-listing.ts): `ListingAppealDecisionInput`, `ListingAppealInput`, `ListingAppealOutcome`, `ListingAssetDto`, `ListingMutationReceipt`, `ListingRemovalNoticeDto`, `ListingRemovalReason`, `ListingRemoveInput`, `ListingRequestDto`, `ListingRequestPage`, `ListingRequestState`, `ListingSubmitInput`.
  - From [src/wire-paper-records.ts](../packages/api/src/wire-paper-records.ts): `PaperOrderRecordDto`, `PaperRecordAccountDto`, `PaperRecordContextDto`, `PaperRecordExportDto`, `PaperRecordFillDto`, `PaperRecordHistoryDto`, `PaperRecordIntentDto`, `PaperRecordMutationDto`, `PaperRecordPerformanceDto`, `PaperRecordReasonDto`, `PaperRecordRulesDto`, `PaperRecordStatusDto`, `PaperRecordTransitionDto`, `paperRecordSchemas`, `paperRecordWire`.
  - From [src/limit-policy.ts](../packages/api/src/limit-policy.ts): `AbusePolicy`, `AbuseSignalKind`, `AbuseSignalPolicy`, `IpRateLimitPolicy`, `LIMIT_POLICY_V1`, `routeLimit`, `routePolicyKey`.
  - From [src/limits.ts](../packages/api/src/limits.ts): `BucketDecision`, `BucketKey`, `BucketPolicy`, `BucketState`, `BucketStore`, `BucketSubject`, `FileBucketStore`, `InMemoryBucketStore`, `LimitClock`, `TokenBucketService`, `rollingBudget`.
  - Types only from [src/wire-privacy.ts](../packages/api/src/wire-privacy.ts): `PrivacyBundleDto`, `PrivacyExportRow`, `PrivacyRequestDto`, `PrivacyRequestInput`, `PrivacyRequestKind`, `PrivacyStoreProgress`, `PrivacyStoreReason`, `PrivacyStoreStatus`.
  - From [src/wire-rankings.ts](../packages/api/src/wire-rankings.ts): `CREATOR_RANKING_PUBLIC_ID_PATTERN`, `CreatorRankingRowDto`, `CreatorRankingsDto`, `PAPER_RANKING_HANDLE_PATTERN`, `PaperLeaderboardDto`, `PaperLeaderboardRowDto`, `PaperRankingPeriod`, `rankingSchemas`, `rankingWire`.
  - From [src/wire-help-content.ts](../packages/api/src/wire-help-content.ts): `HELP_CONTENT_LOCALE_PATTERN`, `HELP_CONTENT_SLUG_PATTERN`, `HelpContentCreateDto`, `HelpContentDeletedDto`, `HelpContentDto`, `HelpContentEditorialListDto`, `HelpContentKindDto`, `HelpContentListDto`, `HelpContentRevisionDto`, `HelpContentSearchDto`, `HelpContentStatusDto`, `HelpContentUpdateDto`, `HelpContentVersionDto`, `helpContentSchemas`, `helpContentWire`.

**Frontier stubs / TODOs:** [F1: Configuration A curve engine](frontier/curve-engine-and-final-fill.md) (4 markers); [F2: Final fill against real provider integers](frontier/curve-engine-and-final-fill.md) (2 markers); [F3: Fee waterfall and consent enforcement](frontier/fees-and-consent.md) (4 markers); [F4: Reconciliation and lifecycle guards](frontier/reconciliation.md) (2 markers); [F5: Authoritative claims ledger](frontier/claims-ledger.md) (4 markers); [F6: On-chain integration and transaction building](frontier/meteora-raydium-transactions.md) (1 marker); [F7: Liquidity controller and LP locks](frontier/liquidity-controller-and-lp-locks.md) (3 markers); [F8: Migration and graduation execution](frontier/migration.md) (2 markers); [F9: Wallet and embedded-wallet signing](frontier/wallet-signing.md) (4 markers); [F14: Compliance-sensitive features](frontier/compliance.md) (10 markers); [F15: Small boundary items](frontier/README.md#f15-small-boundary-items) (5 markers).

### @bark/api-client

**Purpose:** Generated standalone typed HTTP client for recorded reads and drafts; financial effects denied locally.

**Status:** code written; tests passing

**Public API:**

- `@bark/api-client` ([src/index.ts](../packages/api-client/src/index.ts))
  - Declared: `ApiClientError`, `BarkApiClient`, `FetchTransport`.
  - Types only from [src/generated.ts](../packages/api-client/src/generated.ts): `ApiError`, `ClientContract`, `ClientResponseContract`, `CreatorAnnouncementEditInput`, `CreatorAnnouncementPublishInput`, `CreatorAnnouncementRevision`, `CreatorAnnouncementSnapshot`, `CreatorContentSnapshotDto`, `CreatorDraftInput`, `CreatorDraftVersion`, `CreatorLaunchRequest`, `CreatorMediaInput`, `CreatorMediaRecord`, `CreatorMetadata`, `CreatorRankingRowDto`, `CreatorRankingsDto`, `CreatorSubmitInput`, `CreatorValidationIssue`, `CreatorValidationReport`, `DenominatedAmount`, `ExactFraction`, `FrontierPending`, `FrontierPendingResponse`, `GetHealthRequest`, `GetHealthResponse`, `GetIntelCreatorsByAddressHistoryRequest`, `GetIntelCreatorsByAddressHistoryResponse`, `GetIntelTokensByMintEvidenceRequest`, `GetIntelTokensByMintEvidenceResponse`, `GetIntelTokensByMintHoldersRequest`, `GetIntelTokensByMintHoldersResponse`, `GetLaunchesRequest`, `GetLaunchesResponse`, `GetLaunchpadDiscoveryRequest`, `GetLaunchpadDiscoveryResponse`, `GetLaunchpadProjectsByProjectIdClaimStatusRequest`, `GetLaunchpadProjectsByProjectIdClaimStatusResponse`, `GetLaunchpadProjectsByProjectIdLifecycleRequest`, `GetLaunchpadProjectsByProjectIdLifecycleResponse`, `GetLaunchpadProjectsByProjectIdQuoteRequest`, `GetLaunchpadProjectsByProjectIdQuoteResponse`, `GetLaunchpadProjectsByProjectIdReceiptsRequest`, `GetLaunchpadProjectsByProjectIdReceiptsResponse`, `GetLaunchpadProjectsByProjectIdRequest`, `GetLaunchpadProjectsByProjectIdResponse`, `GetMarketDiscoveryRequest`, `GetMarketDiscoveryResponse`, `GetMarketProjectsByProjectIdEvidenceRequest`, `GetMarketProjectsByProjectIdEvidenceResponse`, `GetMarketProjectsByProjectIdHoldersRequest`, `GetMarketProjectsByProjectIdHoldersResponse`, `GetMarketProjectsByProjectIdQuoteRequest`, `GetMarketProjectsByProjectIdQuoteResponse`, `GetMarketProjectsByProjectIdRequest`, `GetMarketProjectsByProjectIdResponse`, `GetMarketSearchRequest`, `GetMarketSearchResponse`, `GetMetricsRequest`, `GetMetricsResponse`, `GetNotificationsInboxRequest`, `GetNotificationsInboxResponse`, `GetOrdersByRequestIdRequest`, `GetOrdersByRequestIdResponse`, `GetSocialAppealsByAppealIdRequest`, `GetSocialAppealsByAppealIdResponse`, `GetSocialAppealsRequest`, `GetSocialAppealsResponse`, `GetSocialDmAppealsByAppealIdRequest`, `GetSocialDmAppealsByAppealIdResponse`, `GetSocialDmAppealsRequest`, `GetSocialDmAppealsResponse`, `GetSocialDmConversationsByConversationIdEventsRequest`, `GetSocialDmConversationsByConversationIdEventsResponse`, `GetSocialDmConversationsByConversationIdMessagesRequest`, `GetSocialDmConversationsByConversationIdMessagesResponse`, `GetSocialDmConversationsRequest`, `GetSocialDmConversationsResponse`, `GetSocialDmModerationRequest`, `GetSocialDmModerationResponse`, `GetSocialDmReportsByReportIdRequest`, `GetSocialDmReportsByReportIdResponse`, `GetSocialDmRequestsRequest`, `GetSocialDmRequestsResponse`, `GetSocialFeedAssetByAssetIdRequest`, `GetSocialFeedAssetByAssetIdResponse`, `GetSocialFeedHomeRequest`, `GetSocialFeedHomeResponse`, `GetSocialFeedProfileByPrincipalIdRequest`, `GetSocialFeedProfileByPrincipalIdResponse`, `GetSocialModerationRequest`, `GetSocialModerationResponse`, `GetSocialPostsByPostIdConsentsRequest`, `GetSocialPostsByPostIdConsentsResponse`, `GetSocialPostsByPostIdHistoryRequest`, `GetSocialPostsByPostIdHistoryResponse`, `GetSocialPostsByPostIdRequest`, `GetSocialPostsByPostIdResponse`, `GetSocialProfilesByPrincipalIdRequest`, `GetSocialProfilesByPrincipalIdResponse`, `GetSocialRelationsRequest`, `GetSocialRelationsResponse`, `GetSocialRoomsAppealsByAppealIdRequest`, `GetSocialRoomsAppealsByAppealIdResponse`, `GetSocialRoomsAppealsRequest`, `GetSocialRoomsAppealsResponse`, `GetSocialRoomsByRoomIdEligibilityRequest`, `GetSocialRoomsByRoomIdEligibilityResponse`, `GetSocialRoomsByRoomIdEventsRequest`, `GetSocialRoomsByRoomIdEventsResponse`, `GetSocialRoomsByRoomIdMembershipsRequest`, `GetSocialRoomsByRoomIdMembershipsResponse`, `GetSocialRoomsByRoomIdMessagesRequest`, `GetSocialRoomsByRoomIdMessagesResponse`, `GetSocialRoomsByRoomIdRequest`, `GetSocialRoomsByRoomIdResponse`, `GetSocialRoomsListRequest`, `GetSocialRoomsListResponse`, `GetSocialRoomsModerationRequest`, `GetSocialRoomsModerationResponse`, `GetSocialRoomsReportsByReportIdRequest`, `GetSocialRoomsReportsByReportIdResponse`, `GetTokensByMintCandlesRequest`, `GetTokensByMintCandlesResponse`, `GetTokensByMintChartSvgRequest`, `GetTokensByMintChartSvgResponse`, `GetTokensByMintMarkersRequest`, `GetTokensByMintMarkersResponse`, `GetTokensByMintMetricsRequest`, `GetTokensByMintMetricsResponse`, `GetTokensByMintPageRequest`, `GetTokensByMintPageResponse`, `GetTokensByMintRequest`, `GetTokensByMintResponse`, `GetTokensSearchRequest`, `GetTokensSearchResponse`, `GetTradesRequest`, `GetTradesResponse`, `GetV1AlertsWatchlistsByWatchlistIdRequest`, `GetV1AlertsWatchlistsByWatchlistIdResponse`, `GetV1AlertsWatchlistsRequest`, `GetV1AlertsWatchlistsResponse`, `GetV1CreatorProjectsByProjectIdAnnouncementsByAnnouncementIdRequest`, `GetV1CreatorProjectsByProjectIdAnnouncementsByAnnouncementIdResponse`, `GetV1CreatorProjectsByProjectIdContentRequest`, `GetV1CreatorProjectsByProjectIdContentResponse`, `GetV1CreatorsRankingsRequest`, `GetV1CreatorsRankingsResponse`, `GetV1HelpContentBySlugRequest`, `GetV1HelpContentBySlugResponse`, `GetV1HelpContentEditorBySlugRequest`, `GetV1HelpContentEditorBySlugResponse`, `GetV1HelpContentEditorRequest`, `GetV1HelpContentEditorResponse`, `GetV1HelpContentRequest`, `GetV1HelpContentResponse`, `GetV1HelpContentSearchRequest`, `GetV1HelpContentSearchResponse`, `GetV1ListingProjectsByProjectIdRemovalNoticeRequest`, `GetV1ListingProjectsByProjectIdRemovalNoticeResponse`, `GetV1ListingQueueRequest`, `GetV1ListingQueueResponse`, `GetV1ListingRequestsByRequestIdRequest`, `GetV1ListingRequestsByRequestIdResponse`, `GetV1MarketByAssetCandlesRequest`, `GetV1MarketByAssetCandlesResponse`, `GetV1ModerationCasesRequest`, `GetV1ModerationCasesResponse`, `GetV1ModerationQueueRequest`, `GetV1ModerationQueueResponse`, `GetV1PaperAccountsByAccountIdArchiveRequest`, `GetV1PaperAccountsByAccountIdArchiveResponse`, `GetV1PaperAccountsByAccountIdExportRequest`, `GetV1PaperAccountsByAccountIdExportResponse`, `GetV1PaperAccountsByAccountIdOrdersRequest`, `GetV1PaperAccountsByAccountIdOrdersResponse`, `GetV1PaperAccountsByAccountIdPerformanceRequest`, `GetV1PaperAccountsByAccountIdPerformanceResponse`, `GetV1PaperAccountsByAccountIdRequest`, `GetV1PaperAccountsByAccountIdResponse`, `GetV1PaperAccountsByAccountIdRulesRequest`, `GetV1PaperAccountsByAccountIdRulesResponse`, `GetV1PaperLeaderboardRequest`, `GetV1PaperLeaderboardResponse`, `GetV1PrivacyAdminRequestsByRequestIdRequest`, `GetV1PrivacyAdminRequestsByRequestIdResponse`, `GetV1PrivacyRequestsByRequestIdBundleRequest`, `GetV1PrivacyRequestsByRequestIdBundleResponse`, `GetV1PrivacyRequestsByRequestIdRequest`, `GetV1PrivacyRequestsByRequestIdResponse`, `GetV1SearchRequest`, `GetV1SearchResponse`, `GetV1SupportAdminCasesByCaseIdExportRequest`, `GetV1SupportAdminCasesByCaseIdExportResponse`, `GetV1SupportAdminQueuesRequest`, `GetV1SupportAdminQueuesResponse`, `GetV1SupportAdminSlaRequest`, `GetV1SupportAdminSlaResponse`, `GetV1SupportCasesByCaseIdExportRequest`, `GetV1SupportCasesByCaseIdExportResponse`, `GetV1ViewsR1AccountRequest`, `GetV1ViewsR1AccountResponse`, `GetV1ViewsR1ActivityByProjectIdRequest`, `GetV1ViewsR1ActivityByProjectIdResponse`, `GetV1ViewsR1ClaimsByProjectIdRequest`, `GetV1ViewsR1ClaimsByProjectIdResponse`, `GetV1ViewsR1CommunityByProjectIdRequest`, `GetV1ViewsR1CommunityByProjectIdResponse`, `GetV1ViewsR1DiscoveryRequest`, `GetV1ViewsR1DiscoveryResponse`, `GetV1ViewsR1LifecycleByProjectIdRequest`, `GetV1ViewsR1LifecycleByProjectIdResponse`, `GetV1ViewsR1ProjectByProjectIdRequest`, `GetV1ViewsR1ProjectByProjectIdResponse`, `GetV1ViewsR1QuoteReviewByProjectIdRequest`, `GetV1ViewsR1QuoteReviewByProjectIdResponse`, `GetV1ViewsR1StudioByProjectIdRequest`, `GetV1ViewsR1StudioByProjectIdResponse`, `GetV1ViewsR1SupportRequest`, `GetV1ViewsR1SupportResponse`, `GetV1ViewsR2CommunityByProjectIdRequest`, `GetV1ViewsR2CommunityByProjectIdResponse`, `GetV1ViewsR2EmbedByProjectIdRequest`, `GetV1ViewsR2EmbedByProjectIdResponse`, `GetV1ViewsR2IntelligenceByProjectIdRequest`, `GetV1ViewsR2IntelligenceByProjectIdResponse`, `GetV1ViewsR2ListingOpsByProjectIdRequest`, `GetV1ViewsR2ListingOpsByProjectIdResponse`, `GetV1ViewsR2MarketplaceRequest`, `GetV1ViewsR2MarketplaceResponse`, `GetV1ViewsR2ModerationRequest`, `GetV1ViewsR2ModerationResponse`, `GetV1ViewsR2PaperAccountRequest`, `GetV1ViewsR2PaperAccountResponse`, `GetV1ViewsR2PaperTradeRequest`, `GetV1ViewsR2PaperTradeResponse`, `GetV1ViewsR2ProfileByPrincipalIdRequest`, `GetV1ViewsR2ProfileByPrincipalIdResponse`, `GetV1ViewsR2TerminalByProjectIdRequest`, `GetV1ViewsR2TerminalByProjectIdResponse`, `GetV1ViewsR2WatchlistRequest`, `GetV1ViewsR2WatchlistResponse`, `GetV1WalletTrackingByTrackingIdActivityRequest`, `GetV1WalletTrackingByTrackingIdActivityResponse`, `GetV1WalletTrackingByTrackingIdPortfolioHistoryRequest`, `GetV1WalletTrackingByTrackingIdPortfolioHistoryResponse`, `GetV1WalletTrackingByTrackingIdPortfolioRequest`, `GetV1WalletTrackingByTrackingIdPortfolioResponse`, `GetV1WalletTrackingRequest`, `GetV1WalletTrackingResponse`, `GetV1WebhooksSubscriptionsBySubscriptionIdDeliveriesRequest`, `GetV1WebhooksSubscriptionsBySubscriptionIdDeliveriesResponse`, `GetV1WebhooksSubscriptionsBySubscriptionIdRequest`, `GetV1WebhooksSubscriptionsBySubscriptionIdResponse`, `GetV1WebhooksSubscriptionsRequest`, `GetV1WebhooksSubscriptionsResponse`, `GetWalletsByAddressRequest`, `GetWalletsByAddressResponse`, `HelpContentCreateDto`, `HelpContentDeletedDto`, `HelpContentDto`, `HelpContentEditorialListDto`, `HelpContentListDto`, `HelpContentRevisionDto`, `HelpContentSearchDto`, `HelpContentUpdateDto`, `HelpContentVersionDto`, `Inputs`, `IntelDeveloperHistory`, `IntelTokenEvidence`, `IntelTokenHolders`, `LaunchpadAmount`, `LaunchpadAsset`, `LaunchpadClaimStatus`, `LaunchpadDiscovery`, `LaunchpadDraft`, `LaunchpadDraftRequest`, `LaunchpadLifecycle`, `LaunchpadQuote`, `LaunchpadReceipts`, `LegacyCandle`, `LegacyCandles`, `LegacyHealth`, `LegacyHistory`, `LegacyLaunches`, `LegacyMarkers`, `LegacyOrder`, `LegacySearch`, `LegacyTokenMetrics`, `LegacyTokenPage`, `LegacyTradeEvent`, `LegacyTrades`, `LegacyWallet`, `ListingAppealDecisionInput`, `ListingAppealInput`, `ListingAssetDto`, `ListingMutationReceipt`, `ListingRemovalNoticeDto`, `ListingRemoveInput`, `ListingRequestDto`, `ListingRequestPage`, `ListingSubmitInput`, `MarketAlertAsset`, `MarketAlertCondition`, `MarketAlertRule`, `MarketAlertRuleInput`, `MarketCandlePage`, `MarketConfirmedCandle`, `MarketConfirmedStats`, `MarketEvidence`, `MarketFinalizedCandle`, `MarketFinalizedStats`, `MarketHolders`, `MarketListingResult`, `MarketObservationAge`, `MarketProject`, `MarketQuote`, `MarketSearch`, `MarketWatchlist`, `MarketWatchlistDeleted`, `MarketWatchlistInput`, `MarketWatchlistList`, `Message`, `MessageAppealCase`, `MessageConversation`, `MessageEvent`, `MessageEventPage`, `MessageModerationAction`, `MessageModerationState`, `MessagePage`, `MessageReport`, `MessageReportReview`, `MessageRequest`, `ModerationAppealDto`, `ModerationAppealInput`, `ModerationAppealReviewDto`, `ModerationAppealReviewInput`, `ModerationCaseDto`, `ModerationCasePage`, `ModerationDecisionDto`, `ModerationDecisionInput`, `ModerationReceiptDto`, `ModerationReportDto`, `ModerationReportInput`, `ModerationSweepDto`, `ModerationTargetDto`, `NotImplemented`, `NotificationAcknowledgement`, `NotificationInboxItem`, `NotificationInboxPage`, `Operation`, `Outputs`, `PaperLeaderboardDto`, `PaperLeaderboardRowDto`, `PaperOrderRecordDto`, `PaperRecordAccountDto`, `PaperRecordExportDto`, `PaperRecordFillDto`, `PaperRecordHistoryDto`, `PaperRecordIntentDto`, `PaperRecordMutationDto`, `PaperRecordPerformanceDto`, `PaperRecordRulesDto`, `PaperRecordTransitionDto`, `PortfolioHistory`, `PortfolioHolding`, `PortfolioPrice`, `PortfolioSnapshot`, `PrivacyBundleDto`, `PrivacyExportRow`, `PrivacyRequestDto`, `PrivacyRequestInput`, `PrivacyStoreProgress`, `PublicMarketListing`, `R1Account`, `R1Activity`, `R1Claims`, `R1Community`, `R1Discovery`, `R1Lifecycle`, `R1Project`, `R1Quote`, `R1Studio`, `R1Support`, `R2Community`, `R2Embed`, `R2Intelligence`, `R2ListingOps`, `R2Marketplace`, `R2Moderation`, `R2PaperAccount`, `R2PaperTrade`, `R2Profile`, `R2Terminal`, `R2Watchlist`, `ReadApiMethods`, `ReadOperation`, `ResearchBundle`, `ResearchConfidence`, `ResearchCoverage`, `ResearchEvidence`, `ResearchFreshness`, `ResearchModelCard`, `ResearchSubject`, `Room`, `RoomEligibility`, `RoomMembership`, `SearchPage`, `SearchRankingComponents`, `SearchResultItem`, `SocialAcknowledgement`, `SocialAcknowledgementWithId`, `SocialAppeal`, `SocialAppealCase`, `SocialAppealRecord`, `SocialMarkup`, `SocialModerationAction`, `SocialModerationState`, `SocialPost`, `SocialPostConsent`, `SocialPostConsents`, `SocialPostPage`, `SocialProfile`, `SocialRelations`, `SupportAssignment`, `SupportAssignmentInput`, `SupportAttachmentInput`, `SupportAttachmentMetadata`, `SupportAttachmentRecord`, `SupportCaseExport`, `SupportQueueSnapshot`, `SupportRoutingEvent`, `SupportRoutingSnapshot`, `SupportSlaCategory`, `SupportSlaMetric`, `SupportSlaReport`, `WalletActivityGap`, `WalletActivityInterval`, `WalletActivityItem`, `WalletActivityPage`, `WalletActivityProvenance`, `WalletTrackingDeletion`, `WalletTrackingInput`, `WalletTrackingPage`, `WalletTrackingRecord`, `WebhookCreated`, `WebhookDeleted`, `WebhookDeliveryLog`, `WebhookDeliveryLogs`, `WebhookSubscription`, `WebhookSubscriptionInput`, `WebhookSubscriptionList`, `contracts`, `readOperationIds`, `schemas`.
  - From [src/generated.ts](../packages/api-client/src/generated.ts): `readOperationIds`.
  - From [src/schema.ts](../packages/api-client/src/schema.ts): `Schema`, `schemaProblems`.
  - From [src/amount.ts](../packages/api-client/src/amount.ts): `BaseUnitDomain`, `parseBaseUnits`.
  - From [src/read-model.ts](../packages/api-client/src/read-model.ts): `ApiErrorKind`, `ClientErrorCode`, `ReadModelContinuation`, `ReadModelCursorOperation`, `ReadModelCursorView`, `ReadModelEnvelope`, `ReadModelError`, `ReadModelErrorKind`, `ReadModelOperation`, `ReadModelPage`, `ReadModelPageContinuation`, `apiErrorKind`, `paginateReadModel`, `readModelContinuation`, `readModelError`.
  - From [src/hyperliquid-market-data.ts](../packages/api-client/src/hyperliquid-market-data.ts): `HyperliquidBook`, `HyperliquidBookLevel`, `HyperliquidMark`, `HyperliquidMarket`, `HyperliquidMarketData`, `HyperliquidMarketDataOptions`, `HyperliquidMarkets`, `HyperliquidNetwork`, `HyperliquidReader`, `HyperliquidReply`, `HyperliquidRequest`, `HyperliquidResponseError`, `HyperliquidTimeProblem`, `createHyperliquidMarketData`.
  - From [src/hl-live-subscriptions.ts](../packages/api-client/src/hl-live-subscriptions.ts): `HyperliquidLiveBook`, `HyperliquidLiveData`, `HyperliquidLiveGap`, `HyperliquidLiveMark`, `HyperliquidLiveOptions`, `HyperliquidLiveProblem`, `HyperliquidLiveStatus`, `HyperliquidLiveTrades`, `HyperliquidSocket`, `HyperliquidTrade`, `createHyperliquidLiveData`.
  - From [src/hyperliquid-margin-liquidation.ts](../packages/api-client/src/hyperliquid-margin-liquidation.ts): `HyperliquidAmount`, `HyperliquidLiquidationRoom`, `HyperliquidMarginClient`, `HyperliquidMarginMarkProblem`, `HyperliquidMarginOptions`, `HyperliquidMarginPosition`, `HyperliquidMarginReader`, `HyperliquidMarginRequest`, `HyperliquidMarginView`, `HyperliquidReading`, `createHyperliquidMarginClient`, `formatHyperliquidAmount`.
  - From [src/client-bridge-session.ts](../packages/api-client/src/client-bridge-session.ts): `BridgeSessionAmount`, `BridgeSessionApproval`, `BridgeSessionAsset`, `BridgeSessionAttempt`, `BridgeSessionAttemptReading`, `BridgeSessionCosts`, `BridgeSessionDlnAnswer`, `BridgeSessionDlnRequest`, `BridgeSessionError`, `BridgeSessionErrorCode`, `BridgeSessionExecutionPort`, `BridgeSessionHoldPort`, `BridgeSessionMayanAnswer`, `BridgeSessionMayanTrade`, `BridgeSessionNetwork`, `BridgeSessionOffer`, `BridgeSessionOfferGap`, `BridgeSessionOptions`, `BridgeSessionOrder`, `BridgeSessionProblem`, `BridgeSessionProvider`, `BridgeSessionReadPort`, `BridgeSessionReading`, `BridgeSessionRecoveryOffer`, `BridgeSessionRecoveryRequest`, `BridgeSessionRefundTerms`, `BridgeSessionRequest`, `BridgeSessionRoute`, `BridgeSessionStatus`, `BridgeSessionTimeline`, `BridgeSessionTransfer`, `BridgeSessionView`, `ClientBridgeSession`, `openClientBridgeSession`.

**Frontier stubs / TODOs:** [F3: Fee waterfall and consent enforcement](frontier/fees-and-consent.md) (1 marker); [F5: Authoritative claims ledger](frontier/claims-ledger.md) (1 marker); [F9: Wallet and embedded-wallet signing](frontier/wallet-signing.md) (1 marker).

### @bark/auth

**Purpose:** API keys: issue, hash at rest, verify in constant time, scope.

**Status:** code written; tests passing

**Public API:**

- `@bark/auth` ([src/index.ts](../packages/auth/src/index.ts))
  - From [src/keys.ts](../packages/auth/src/keys.ts): `ApiKey`, `IssuedKey`, `KEY_PREFIX`, `KeyStore`, `Scope`, `Verification`, `VerifyFailure`, `hashKey`, `issueKey`, `parseAuthorization`.
  - From [src/wallet-proof.ts](../packages/auth/src/wallet-proof.ts): `BindingChallenge`, `BindingFailure`, `bindingMessage`, `createBindingChallenge`, `isWalletAddress`, `validBindingWindow`, `verifyBindingProof`.
  - From [src/telegram-binding.ts](../packages/auth/src/telegram-binding.ts): `BindingReason`, `IssueResult`, `TelegramBindingOptions`, `TelegramBindingStore`.
  - From [src/binding-store-file.ts](../packages/auth/src/binding-store-file.ts): `FileTelegramBindingStore`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/authenticity

**Purpose:** Creator-signed authenticity claims: canonical message, ed25519 verify, staleness.

**Status:** code written; tests passing

**Public API:**

- `@bark/authenticity` ([src/index.ts](../packages/authenticity/src/index.ts))
  - From [src/claims.ts](../packages/authenticity/src/claims.ts): `ClaimFailure`, `CreatorClaim`, `Verification`, `claimMessage`, `signClaim`, `verifyClaim`.
  - From [src/creator-proof-replay.ts](../packages/authenticity/src/creator-proof-replay.ts): `CreatorProof`, `CreatorProofReason`, `CreatorProofVerdict`, `ProofEvidence`, `ProofEvidenceGap`, `RecordedLaunch`, `matchCreatorProof`.
  - From [src/gate-signed-creators.ts](../packages/authenticity/src/gate-signed-creators.ts): `ClaimNetwork`, `NETWORK_CLAIM_LIMITS`, `NetworkClaim`, `SignedCreatorFailure`, `SignedCreatorPins`, `SignedCreatorVerdict`, `gateSignedCreator`, `networkClaimMessage`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/bags

**Purpose:** bags.fm on-chain surface: instruction shapes and discriminators for its two swap programs, as observed.

**Status:** code written; tests passing

**Public API:**

- `@bark/bags` ([src/index.ts](../packages/bags/src/index.ts))
  - Declared: `ACCOUNT_DISCRIMINATORS`, `ACCOUNT_SIZES`, `DAMM_V2_POOL_OFFSETS`, `DBC_POOL_CONFIG_OFFSETS`, `DBC_VIRTUAL_POOL_OFFSETS`, `DammV2BaseFee`, `DammV2InitializationIdentity`, `DammV2Pool`, `DammV2PoolStatus`, `DammV2QuotePool`, `DbcMigrationIdentity`, `DbcPoolConfig`, `DbcQuotePool`, `DbcVirtualPool`, `INSTRUCTION_DISCRIMINATORS`, `METEORA_DAMM_V2_PROGRAM_ID`, `MeteoraDecodeError`, `MeteoraIdentityInput`, `MeteoraIdentityResult`, `MeteoraInstruction`, `decodeDammV2Pool`, `decodeDammV2PoolInitialization`, `decodeDammV2QuotePool`, `decodeDbcMigration`, `decodeDbcPoolConfig`, `decodeDbcQuotePool`, `decodeDbcVirtualPool`, `identifyMeteoraInstruction`.
  - From [src/dbc-quote.ts](../packages/bags/src/dbc-quote.ts): `DBC_BOUND_QUOTE_SCHEMA`, `DBC_FEE_DENOMINATOR`, `DBC_MAX_CURVE_POINTS`, `DBC_MAX_FEE_NUMERATOR`, `METEORA_DBC_PROGRAM_ID`, `bindDbcQuote`, `checkBoundDbcQuote`, `quoteDbcBoundedExactIn`, `quoteDbcExactIn`.
  - Types only from [src/dbc-quote.ts](../packages/bags/src/dbc-quote.ts): `DbcBaseFeeConfig`, `DbcBindErrorCode`, `DbcBindRequest`, `DbcBindResult`, `DbcBoundMarket`, `DbcBoundQuote`, `DbcBoundQuoteCheck`, `DbcBoundedQuoteError`, `DbcBoundedQuoteErrorCode`, `DbcBoundedQuoteResult`, `DbcCheckErrorCode`, `DbcCheckResult`, `DbcCurvePoint`, `DbcDynamicFeeConfig`, `DbcFeeSplit`, `DbcNetwork`, `DbcNetworkCost`, `DbcQuote`, `DbcQuoteConfig`, `DbcQuoteError`, `DbcQuoteErrorCode`, `DbcQuoteRequest`, `DbcQuoteResult`.
  - From [src/bags-devnet-market-data.ts](../packages/bags/src/bags-devnet-market-data.ts): `BAGS_MARKET_MAX_TRADE_SIZES`, `createBagsMarketFeed`.
  - Types only from [src/bags-devnet-market-data.ts](../packages/bags/src/bags-devnet-market-data.ts): `BagsMarketAccount`, `BagsMarketAsset`, `BagsMarketClosedReason`, `BagsMarketDetail`, `BagsMarketFeed`, `BagsMarketFeedOptions`, `BagsMarketPhase`, `BagsMarketPrice`, `BagsMarketReads`, `BagsMarketSide`, `BagsMarketSuccessor`, `BagsMarketUnavailable`, `BagsMarketUnavailableReason`, `BagsMarketUnknownReason`, `BagsMarketView`, `BagsTradeEstimate`.
  - Types only from [src/bags-graduated-market-data.ts](../packages/bags/src/bags-graduated-market-data.ts): `DammV2QuoteErrorCode`.

**Frontier stubs / TODOs:** [F15: Small boundary items](frontier/README.md#f15-small-boundary-items) (3 markers).

### @bark/chart

**Purpose:** Candles and event markers: the data contract behind every chart surface.

**Status:** code written; tests passing

**Public API:**

- `@bark/chart` ([src/index.ts](../packages/chart/src/index.ts))
  - Declared: `renderCandlesSvg`.
  - From [src/candles.ts](../packages/chart/src/candles.ts): `Candle`, `INTERVAL_SECONDS`, `IdentifiedTrade`, `Interval`, `Trade`, `TradeCorrections`, `assertCandles`, `bucketStart`, `buildCandles`, `correctTrades`, `isInterval`, `mergeCandles`, `sameCandle`.
  - From [src/svg.ts](../packages/chart/src/svg.ts): `ChartWindow`, `RenderOptions`, `formatPrice`, `formatTime`, `isStaticChartSvg`.
  - From [src/markers.ts](../packages/chart/src/markers.ts): `Marker`, `MarkerEvidence`, `MarkerKind`, `ObservedMarker`, `OwnTradeMarker`, `OwnTradeMarkerKind`, `VerifiedGraduationMarker`, `feeChangeMarkers`, `launchMarker`, `markersInWindow`, `reserveMarkers`.
  - From [src/trade-graduation-markers.ts](../packages/chart/src/trade-graduation-markers.ts): `GraduationMarkerEvent`, `MAX_MARKER_EVENTS`, `MarkerEvent`, `MarkerSourceLabel`, `MarkerSourceReading`, `MarkerSourceStatus`, `MarkerWithheldReason`, `TradeGraduationMarkerInput`, `TradeGraduationMarkers`, `TradeMarkerEvent`, `WithheldMarker`, `buildTradeGraduationMarkers`.
  - From [src/bar-identity.ts](../packages/chart/src/bar-identity.ts): `BAR_IDENTITY_FIELDS`, `BAR_IDENTITY_KEY_PREFIX`, `BarIdentity`, `BarIdentityField`, `BarIdentityInput`, `BarIdentityResolution`, `BarSeries`, `BarSeriesCombination`, `BarSlot`, `MAX_BAR_SLOTS`, `assertBarSeries`, `barIdentityDifferences`, `barIdentityKey`, `barSlots`, `combineBarSeries`, `resolveBarIdentity`, `sameBarIdentity`.
  - From [src/percent-scale.ts](../packages/chart/src/percent-scale.ts): `PercentBasis`, `PercentBasisSource`, `PercentCandle`, `PercentSeries`, `PercentUnavailable`, `PercentUnavailableReason`, `PercentValue`, `PriceValue`, `declarePercentBasis`, `firstOpenPercentBasis`, `fromPercent`, `percentCandles`, `toPercent`.
  - From [src/studies.ts](../packages/chart/src/studies.ts): `EMA_FORMULA`, `EMA_SEEDS`, `EmaSeed`, `EmaSpec`, `MAX_SIGNIFICANT_DIGITS`, `MAX_STUDY_PERIOD`, `MAX_STUDY_SAMPLES`, `SMA_FORMULA`, `STUDY_SOURCES`, `SmaSpec`, `StudyPoint`, `StudyResult`, `StudySample`, `StudySource`, `StudySpec`, `StudyUnavailableReason`, `StudyUnavailableSpan`, `computeStudy`, `ema`, `samplesFromCandles`, `sma`, `unavailableSpans`.
  - From [src/bar-closure.ts](../packages/chart/src/bar-closure.ts): `AsOfStudyLine`, `AsOfStudyPoint`, `AsOfStudyResult`, `AsOfUnavailableReason`, `BarClosure`, `BarRevision`, `BarStream`, `BarsAsOf`, `ClosureStudyEcho`, `ClosureStudySpec`, `FormingBar`, `RevisedBar`, `RevisedStudyLine`, `RevisedStudyPoint`, `RevisedStudyResult`, `StreamQuote`, `StudyLineName`, `UPDATE_POLICIES`, `UpdatePolicy`, `advanceBarStream`, `barClosureAt`, `barsAsOf`, `openBarStream`, `reviseClosedBars`, `reviseStudyAsOf`, `seedBarStream`, `streamBars`, `streamTrade`, `studyAsOf`.
  - From [src/observed-samples.ts](../packages/chart/src/observed-samples.ts): `MAX_OBSERVED_RATIO_DIGITS`, `OBSERVED_UNKNOWN_REASONS`, `ObservedCandleLike`, `ObservedFinality`, `ObservedPriceRatio`, `ObservedPriceStatus`, `ObservedSampleOptions`, `ObservedStudySample`, `ObservedUnknownReason`, `ObservedVwapSample`, `observedStudySamples`, `observedVwapSamples`, `ratioToNearestNumber`.
  - From [src/synthetic-views.ts](../packages/chart/src/synthetic-views.ts): `HeikinAshiParameters`, `ObservedSeries`, `SyntheticBar`, `SyntheticMethod`, `SyntheticSeries`, `SyntheticUnavailableReason`, `SyntheticViewResult`, `TriggerSourceCheck`, `TriggerSourceRefusal`, `checkTriggerSource`, `deriveHeikinAshi`, `observedSeries`, `syntheticBadge`.
  - From [src/compare.ts](../packages/chart/src/compare.ts): `CompareOptions`, `CompareQuote`, `CompareSeriesInput`, `Comparison`, `PerformanceBasis`, `PerformancePoint`, `PerformanceSeries`, `PerformanceUnavailableReason`, `QuoteRelation`, `RawAxis`, `RawAxisUnavailableReason`, `RawCompareSeries`, `compareSeries`.
  - From [src/compare-summary.ts](../packages/chart/src/compare-summary.ts): `ComparisonSummary`, `ComparisonUnavailableSeries`, `NormalizedOnlyReason`, `SharedRawAxis`, `summarizeComparison`.
  - From [src/annotations.ts](../packages/chart/src/annotations.ts): `Annotation`, `AnnotationAudience`, `AnnotationKind`, `AnnotationRequest`, `AnnotationRetrieval`, `AnnotationSet`, `AnnotationUnavailableReason`, `MarketAnnotationKind`, `NoteAnnotationKind`, `PrivateActivityKind`, `assertAnnotationRenderInput`, `isAnnotationAudience`, `isAnnotationKind`, `isPrivateActivityKind`, `retrieveAnnotations`.
  - From [src/drawings.ts](../packages/chart/src/drawings.ts): `AnchorCoverage`, `DRAWINGS_FORMAT`, `DRAWINGS_VERSION`, `DRAWING_ANCHOR_COUNT`, `DRAWING_KINDS`, `Drawing`, `DrawingAnchor`, `DrawingEdit`, `DrawingHistory`, `DrawingKind`, `DrawingSeries`, `DrawingSet`, `DrawingsDocument`, `DrawingsResult`, `DrawingsUnavailableReason`, `MAX_DRAWINGS`, `MAX_HISTORY`, `MAX_TEXT_LENGTH`, `anchorCoverage`, `applyDrawingEdit`, `drawingsDocument`, `drawingsInWindow`, `editHistory`, `emptyDrawings`, `readDrawingsDocument`, `redoDrawing`, `startHistory`, `undoDrawing`.
  - From [src/live-market-chart-session.ts](../packages/chart/src/live-market-chart-session.ts): `LIVE_CHART_LIMITS`, `LiveChartAwaited`, `LiveChartChange`, `LiveChartCommitment`, `LiveChartCoverage`, `LiveChartFailedTrade`, `LiveChartHistoryPage`, `LiveChartHistoryRequest`, `LiveChartLimits`, `LiveChartMarket`, `LiveChartMessage`, `LiveChartNetwork`, `LiveChartOptions`, `LiveChartSlot`, `LiveChartSource`, `LiveChartTrade`, `LiveChartView`, `LiveMarketChartSession`, `createLiveMarketChartSession`, `renderLiveMarketChart`.
  - From [src/hyperliquid-perp-view.ts](../packages/chart/src/hyperliquid-perp-view.ts): `PerpBookInput`, `PerpBookLevel`, `PerpBookView`, `PerpCandleReading`, `PerpCandleSlot`, `PerpCandleWindow`, `PerpMarkInput`, `PerpMarkView`, `PerpUnknownReason`, `perpBookView`, `perpCandleSlots`, `perpMarkView`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/cli

**Purpose:** Command-line inspector for pump.fun activity on Solana: decode a transaction, inspect a curve, read venue prices and graduation progress.

**Status:** code written; tests passing

**Public API:**

- Executable `bark` ([src/entry.ts](../packages/cli/src/entry.ts)); see the [command reference](commands.md).
- Executable `bark-recon` ([src/entry.ts](../packages/cli/src/entry.ts)); see the [command reference](commands.md).

**Frontier stubs / TODOs:** [F4: Reconciliation and lifecycle guards](frontier/reconciliation.md) (4 markers); [F14: Compliance-sensitive features](frontier/compliance.md) (4 markers); [F16: Money-moving audit remediation](audit/FIX-STATUS.md) (4 markers).

### @bark/community

**Purpose:** Offline project community, private-by-default social profiles and posts, and auditable moderation.

**Status:** code written; tests passing

**Public API:**

- `@bark/community` ([src/index.ts](../packages/community/src/index.ts))
  - From [src/repository.ts](../packages/community/src/repository.ts): `CommunityRepository`, `FileCommunityRepository`, `InMemoryCommunityRepository`, `JournalRecord`.
  - From [src/types.ts](../packages/community/src/types.ts): `Announcement`, `Appeal`, `AppealDecision`, `AppealRecord`, `Attribution`, `ChatMessage`, `CommunityIdentity`, `CommunityPost`, `CommunityRecord`, `MODERATION_GROUNDS`, `MarkupNode`, `ModerationAction`, `ModerationGround`, `ModerationRole`, `ModerationState`, `ModerationTarget`, `PostKind`, `Reversal`, `RoleGrant`, `VerificationState`, `XPost`, `validXPost`.
  - From [src/sanitize.ts](../packages/community/src/sanitize.ts): `InvalidContent`, `allowedHttpsUrl`, `sanitize`, `validateAllowedHosts`.
  - From [src/moderation.ts](../packages/community/src/moderation.ts): `AppealEscalation`, `CommunitySnapshot`, `CommunityState`, `MODERATION_PERMISSIONS`, `ModerationService`, `POST_PERMISSIONS`, `ReviewerAssignment`, `admitRecord`, `assertTime`, `canPublish`, `currentCommunity`, `hasRole`, `isRemoved`, `isRestricted`, `isVisible`, `permitsModeration`, `replayCommunity`, `requireRead`.
  - From [src/attribution.ts](../packages/community/src/attribution.ts): `AttributionEvidence`, `AttributionInput`, `attribute`.
  - From [src/policy.ts](../packages/community/src/policy.ts): `ChatPolicy`, `ContentDecision`, `ContentPolicy`, `comparableText`, `conservativeContentDecision`, `conservativeContentPolicy`, `hiddenTextReason`, `loadChatPolicy`, `parseChatPolicy`, `textReadings`.
  - From [src/posting.ts](../packages/community/src/posting.ts): `AnnouncementGate`, `PostInput`, `PostingDenialCode`, `PostingDenied`, `PostingService`, `ProjectAbuseOptions`, `communityPostId`.
  - From [src/profile.ts](../packages/community/src/profile.ts): `Reputation`, `SubscriptionStatus`, `VerifiedPerformance`.
  - From [src/preferences.ts](../packages/community/src/preferences.ts): `PreferenceKind`, `PreferenceStore`, `PrivatePreferences`.
  - From [src/queries.ts](../packages/community/src/queries.ts): `AffectedAction`, `CommunityEvent`, `CommunityQueries`, `PageOptions`.
  - From [src/social-types.ts](../packages/community/src/social-types.ts): `Follow`, `Friendship`, `FriendshipAction`, `Post`, `PrivacySettings`, `Profile`, `ProfileData`, `ProfileInput`, `SocialEditInput`, `SocialFeedKind`, `SocialLink`, `SocialModerationLabel`, `SocialPostInput`, `SocialRecord`, `SocialTarget`, `SocialVisibility`, `Visibility`, `WalletAssociation`.
  - From [src/social.ts](../packages/community/src/social.ts): `SocialConflictError`, `SocialDeniedError`, `SocialInputError`, `SocialOptions`, `SocialService`, `socialFeedScope`.
  - From [src/social-moderation.ts](../packages/community/src/social-moderation.ts): `SocialModerationAction`, `SocialModerationDenied`, `SocialModerationInput`, `SocialModerationRecord`, `SocialModerationService`, `SocialModerationSnapshot`, `SocialModerationState`, `replaySocialModeration`.
  - From [src/social-consent.ts](../packages/community/src/social-consent.ts): `PromotionalConsent`, `SocialConsentDenied`, `SocialConsentPost`, `SocialConsentService`, `promotionalReuseStatus`.
  - From [src/social-backend.ts](../packages/community/src/social-backend.ts): `SocialBackend`, `SocialBackendOptions`, `SocialJournalPaths`, `SocialWorkspaceOptions`.
  - From [src/moderation-rules.ts](../packages/community/src/moderation-rules.ts): `ModerationProjection`, `assertId`, `assertReason`.
  - Types only from [src/moderation-rules.ts](../packages/community/src/moderation-rules.ts): `ActionState`, `ModerationMutation`.
  - From [src/moderation-workspace.ts](../packages/community/src/moderation-workspace.ts): `AppealInput`, `AppealReviewInput`, `AuditCheckpoint`, `DecisionInput`, `MODERATION_WORKSPACE_POLICY_VERSION`, `ModerationAuditEntry`, `ModerationAuditEvent`, `ModerationCase`, `ModerationWorkspace`, `ModerationWorkspaceError`, `ModerationWorkspaceIdentity`, `ModerationWorkspaceOptions`, `ModerationWorkspaceTarget`, `POLICY_AREAS`, `POLICY_PENDING`, `PolicyArea`, `QueueFilter`, `ReportInput`, `Severity`, `WorkspaceAction`, `WorkspaceAppeal`, `WorkspaceAppealReview`, `WorkspaceDecision`, `verifyModerationAudit`.
  - From [src/announcement-scheduler.ts](../packages/community/src/announcement-scheduler.ts): `AnnouncementEditInput`, `AnnouncementPublication`, `AnnouncementPublishInput`, `AnnouncementPublisher`, `AnnouncementRevision`, `AnnouncementScheduler`, `AnnouncementSchedulerOptions`, `AnnouncementSnapshot`, `announcementModerationTargetId`.
  - From [src/gate-launch-announcements.ts](../packages/community/src/gate-launch-announcements.ts): `AnnouncementModeration`, `AnnouncementTargets`, `LaunchAnnouncementHost`, `LaunchAnnouncementOptions`, `LaunchAnnouncementQueries`, `LaunchAnnouncements`, `gateLaunchAnnouncements`.
  - From [src/creator-content.ts](../packages/community/src/creator-content.ts): `CreatorContent`, `CreatorContentError`, `CreatorContentOptions`, `CreatorContentPolicy`, `CreatorContentSnapshot`, `DraftInput`, `DraftValidationReport`, `DraftVersion`, `ExistingTicker`, `InMemoryMediaStore`, `LaunchRequest`, `MediaInput`, `MediaRecord`, `MediaStore`, `ProjectContentMetadata`, `SubmitInput`, `ValidationIssue`, `loadCreatorContentPolicy`, `parseCreatorContentPolicy`.
  - From [src/creator-rankings.ts](../packages/community/src/creator-rankings.ts): `CreatorHolderObservation`, `CreatorRankingEvidence`, `CreatorRankingMissingObservation`, `CreatorRankingModerationObservation`, `CreatorRankingOptions`, `CreatorRankingPartialResult`, `CreatorRankingPartialRow`, `CreatorRankingProject`, `CreatorRankingResult`, `CreatorRankingRow`, `CreatorRankingSnapshot`, `CreatorRankingSource`, `creatorRankings`.
  - From [src/abuse.ts](../packages/community/src/abuse.ts): `ABUSE_REASONS`, `AbuseAssessment`, `AbuseEvidence`, `AbuseInput`, `AbuseMetrics`, `AbusePolicy`, `AbusePrior`, `AbuseReason`, `AbuseReviewRow`, `abuseMetrics`, `abuseReviewExport`, `assessAbuse`, `parseAbusePolicy`, `pendingAbuseAppeal`, `validateAbuseAssessment`, `validateAbuseEvidence`.
  - From [src/help-content.ts](../packages/community/src/help-content.ts): `HELP_CONTENT_KINDS`, `HELP_CONTENT_STATUSES`, `HelpContentActor`, `HelpContentEdit`, `HelpContentError`, `HelpContentInput`, `HelpContentKey`, `HelpContentKind`, `HelpContentRevision`, `HelpContentRole`, `HelpContentStatus`, `HelpContentStore`, `MAX_HELP_CONTENT_BODY`, `MAX_HELP_CONTENT_ENTRIES`, `MAX_HELP_CONTENT_REVISIONS`, `MAX_HELP_CONTENT_SLUG`, `MAX_HELP_CONTENT_TITLE`, `canonicalHelpLocale`, `validateHelpMarkdown`, `validateHelpTitle`.
  - From [src/help-seeds.ts](../packages/community/src/help-seeds.ts): `ENGLISH_HELP_SEED_SLUGS`, `EnglishHelpSeed`, `parseEnglishHelpSeed`, `readEnglishHelpSeeds`.
  - From [src/bridge-recovery-help.ts](../packages/community/src/bridge-recovery-help.ts): `BridgeHelpNetwork`, `BridgeHelpProblem`, `BridgeHelpProvider`, `BridgeHelpReading`, `BridgeHelpRecovery`, `BridgeHelpTimeline`, `BridgeHelpTransfer`, `BridgeRecoveryHelp`, `bridgeRecoveryHelp`.
- `@bark/community/test-kit` ([test-kit/index.ts](../packages/community/test-kit/index.ts))
  - Declared: `OpenJournal`, `SyntheticJournalRecord`, `communityRepositoryContract`, `journalRepositoryContract`, `preferenceRepositoryContract`, `repositoryClock`, `socialConsentRepositoryContract`, `socialModerationRepositoryContract`, `socialRepositoryContract`.

**Frontier stubs / TODOs:** [F6: On-chain integration and transaction building](frontier/meteora-raydium-transactions.md) (2 markers); [F8: Migration and graduation execution](frontier/migration.md) (2 markers); [F9: Wallet and embedded-wallet signing](frontier/wallet-signing.md) (2 markers); [F14: Compliance-sensitive features](frontier/compliance.md) (13 markers).

### @bark/compliance

**Purpose:** Synthetic-only eligibility matrix and fail-closed terms, promotion and retention contracts.

**Status:** code written; tests passing

**Public API:**

- `@bark/compliance` ([src/index.ts](../packages/compliance/src/index.ts))
  - Types only from [src/types.ts](../packages/compliance/src/types.ts): `ComplianceReviewRequired`, `DenialReason`, `Digest`, `EligibilityContext`, `EligibilityDecision`, `EligibilityMatrix`, `EligibilityRow`, `EligibilityScope`, `MatrixApproval`, `PromotionRule`, `Ref`, `TermsVersion`, `UnixSeconds`.
  - From [src/policy.ts](../packages/compliance/src/policy.ts): `loadEligibilityMatrix`.
  - From [src/evaluate.ts](../packages/compliance/src/evaluate.ts): `evaluate`.
  - Types only from [src/retention.ts](../packages/compliance/src/retention.ts): `DataClass`, `RetentionDecision`, `RetentionRule`, `reviewRetention`.
  - From [src/retention.ts](../packages/compliance/src/retention.ts): `reviewRetention`.
  - Types only from [src/ports.ts](../packages/compliance/src/ports.ts): `EligibilityPort`, `PolicyPort`, `PromotionPolicyPort`, `RecordLifecyclePort`, `RetentionPolicyPort`, `TermsPort`.
  - Types only from [src/privacy.ts](../packages/compliance/src/privacy.ts): `PrivacyDisposalReason`, `PrivacyDisposalSummary`, `PrivacyExportBundle`, `PrivacyExportField`, `PrivacyExportManifestEntry`, `PrivacyExportRow`, `PrivacyExportStore`, `PrivacyJsonScalar`, `PrivacyRequestKind`, `PrivacyRequestRecord`, `PrivacyRequestStatus`, `PrivacyRequests`, `PrivacyRequestsOptions`, `PrivacyRetentionConfig`, `PrivacyRetentionFacts`, `PrivacyStoreOutcome`, `PrivacyStorePort`, `PrivacyStoreReason`, `PrivacyStoreStatus`, `PrivacyTombstones`.
  - From [src/privacy.ts](../packages/compliance/src/privacy.ts): `PrivacyRequests`, `PrivacyTombstones`.
  - Types only from [src/privacy-inventory.ts](../packages/compliance/src/privacy-inventory.ts): `PRIVACY_STORES`, `PrivacyStoreDefinition`, `PrivacyStoreId`.
  - From [src/privacy-inventory.ts](../packages/compliance/src/privacy-inventory.ts): `PRIVACY_STORES`.
  - Types only from [src/privacy-reference.ts](../packages/compliance/src/privacy-reference.ts): `SyntheticPrivacyHistoryEntry`.
  - From [src/privacy-reference.ts](../packages/compliance/src/privacy-reference.ts): `SyntheticPrivacyStore`.
  - Types only from [src/recon.ts](../packages/compliance/src/recon.ts): `ReconComplianceCategory`, `ReconComplianceDecision`.
  - From [src/recon.ts](../packages/compliance/src/recon.ts): `CompliancePendingError`, `reconCompliance`, `requireReconCompliance`.
  - Types only from [src/alpha-eligibility.ts](../packages/compliance/src/alpha-eligibility.ts): `AlphaEligibilityDecision`, `AlphaEligibilityInput`, `AlphaNotEligibleReason`.
  - From [src/alpha-eligibility.ts](../packages/compliance/src/alpha-eligibility.ts): `ALPHA_ADULT_AGE_TIER`, `ALPHA_ADULT_SELF_CONFIRMED`, `ALPHA_SERVICE`, `alphaEligibility`.
  - Types only from [src/alpha-notice.ts](../packages/compliance/src/alpha-notice.ts): `AlphaNoticeAgreement`, `AlphaNoticeCheck`, `AlphaNoticePoint`, `AlphaNoticePointStatus`.
  - From [src/alpha-notice.ts](../packages/compliance/src/alpha-notice.ts): `ALPHA_NOTICE_LANGUAGE`, `ALPHA_NOTICE_PENDING_POINTS`, `ALPHA_NOTICE_POINTS`, `ALPHA_NOTICE_SOURCE`, `ALPHA_NOTICE_VERSION`, `alphaNoticeCanonicalText`, `alphaNoticeVersion`, `checkNoticeAgreement`, `noticeAgreed`.
  - Types only from [src/gate-private-discovery.ts](../packages/compliance/src/gate-private-discovery.ts): `PublicBody`, `PublicSurface`, `PublicView`, `PublicViewRefusal`.
  - From [src/gate-private-discovery.ts](../packages/compliance/src/gate-private-discovery.ts): `PublicViewError`, `publicView`.
  - Types only from [src/trade-eligibility-gate.ts](../packages/compliance/src/trade-eligibility-gate.ts): `AllowedTradePreview`, `MarketplaceTrade`, `RefusedTradePreview`, `TradeEligibilityInput`, `TradeEligibilityResult`.
  - From [src/trade-eligibility-gate.ts](../packages/compliance/src/trade-eligibility-gate.ts): `MARKETPLACE_TRADE_SERVICES`, `gateTradeEligibility`.

**Frontier stubs / TODOs:** [F14: Compliance-sensitive features](frontier/compliance.md) (7 markers).

### @bark/costs

**Purpose:** Monthly operating cost from published provider terms, parameterised by usage.

**Status:** code written; tests passing

**Public API:**

- `@bark/costs` ([src/index.ts](../packages/costs/src/index.ts))
  - From [src/costs.ts](../packages/costs/src/costs.ts): `CostReport`, `HELIUS_ADDITIONAL_CREDITS_USD_PER_MILLION`, `HELIUS_PLANS`, `HELIUS_PROFESSIONAL_DATA_ADD_ON`, `LineItem`, `Profile`, `monthlyCost`.
  - From [src/rpc-budget.ts](../packages/costs/src/rpc-budget.ts): `CreditWeight`, `HELIUS_RPC_TERMS`, `RpcBudgetBreakdown`, `RpcBudgetLine`, `RpcBudgetReport`, `RpcLimitBreakdown`, `RpcLimitUsage`, `RpcMethodTerms`, `RpcMethodUsage`, `RpcPlanLimits`, `RpcPlanTerms`, `RpcProviderTerms`, `RpcUnavailableMethod`, `RpcWorkload`, `RpcWorkloadLine`, `estimateRpcBudget`, `explainRpcBudget`, `readRpcPlan`.
  - From [src/gate-rpc-budget.ts](../packages/costs/src/gate-rpc-budget.ts): `RpcBudgetError`, `RpcBudgetGate`, `RpcBudgetGateOptions`, `RpcBudgetGuardOptions`, `RpcBudgetRefusal`, `RpcBudgetTimers`, `RpcBudgetUsage`, `RpcGuardedRequest`, `RpcReservation`, `createRpcBudgetGate`.
  - From [src/plan-compare.ts](../packages/costs/src/plan-compare.ts): `HeliusPlanName`, `RankedStackScenario`, `RpcPlanBlocker`, `RpcPlanComparison`, `RpcPlanOption`, `StackCostComparison`, `StackScenario`, `compareHeliusRpcPlans`, `compareStackProfiles`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/curve

**Purpose:** Configuration A planning values, curve contracts and a development-only property harness (engine unimplemented).

**Status:** code written; tests passing

**Public API:**

- `@bark/curve` ([src/index.ts](../packages/curve/src/index.ts))
  - From [src/config.ts](../packages/curve/src/config.ts): `ConfigurationA`, `ConfigurationError`, `loadConfigurationA`, `parseConfigurationA`.
  - From [src/types.ts](../packages/curve/src/types.ts): `CurveParams`, `CurveState`, `ExactRational`, `FeeComponents`, `FeeRates`, `ProviderDeductions`, `ProviderFillAdapter`, `ProviderFillObservation`, `ProviderFinalFill`, `Quote`, `QuoteAsset`, `QuoteInput`, `QuoteSide`, `RoundingMode`.
  - From [src/engine.ts](../packages/curve/src/engine.ts): `CurveEngine`, `NotImplementedError`, `StubCurveEngine`.
  - From [src/graduation-progress-view.ts](../packages/curve/src/graduation-progress-view.ts): `GRADUATION_STALE_AFTER_SLOTS`, `GraduationBuyBudget`, `GraduationDoubt`, `GraduationLaunch`, `GraduationNetwork`, `GraduationProgressRequest`, `GraduationProgressResult`, `GraduationProgressView`, `GraduationRaise`, `GraduationReading`, `buildGraduationProgressView`.
- `@bark/curve/harness` ([src/harness.ts](../packages/curve/src/harness.ts))
  - Declared: `CurveEngineUnderTest`, `compareRationals`, `runCurveProperties`, `runCurvePropertyStages`, `snapshotCurveParams`.
- `@bark/curve/test-kit` ([test-kit/index.ts](../packages/curve/test-kit/index.ts))
  - Declared: `ContractCaseResult`, `runContractKit`.

**Frontier stubs / TODOs:** [F1: Configuration A curve engine](frontier/curve-engine-and-final-fill.md) (13 markers); [F2: Final fill against real provider integers](frontier/curve-engine-and-final-fill.md) (3 markers).

### @bark/embed

**Purpose:** Signed, allowlisted embed parameters for a Bark chart widget.

**Status:** code written; tests passing

**Public API:**

- `@bark/embed` ([src/index.ts](../packages/embed/src/index.ts))
  - From [src/embed.ts](../packages/embed/src/embed.ts): `EmbedFailure`, `EmbedPartner`, `EmbedPolicy`, `EmbedRenderState`, `EmbedRequest`, `EmbedResult`, `canonicalPayload`, `embedRenderState`, `embedUrl`, `signEmbed`, `verifyEmbed`.
  - From [src/policy-audit.ts](../packages/embed/src/policy-audit.ts): `EMBED_DEFAULT_MAX_LIFETIME_SECONDS`, `EmbedPolicyAudit`, `auditEmbedPolicy`.
  - From [src/bridge-status-embed.ts](../packages/embed/src/bridge-status-embed.ts): `BRIDGE_STATUS_NOTICE`, `BridgeRecovery`, `BridgeStatusEmbedView`, `BridgeStatusLabel`, `BridgeStatusNetwork`, `BridgeStatusProvider`, `BridgeStatusReading`, `BridgeStatusTimeline`, `BridgeStatusTransfer`, `BridgeStatusUnavailableReason`, `bridgeStatusEmbedView`.
  - From [src/embed-dln-recovery-view.ts](../packages/embed/src/embed-dln-recovery-view.ts): `DlnRecoveryReading`, `DlnRecoveryStatus`, `dlnRecoveryEmbedView`.
  - From [src/bridge-route-choice-embed.ts](../packages/embed/src/bridge-route-choice-embed.ts): `BRIDGE_ROUTE_CHOICE_NOTICE`, `BridgeRoute`, `BridgeRouteAnswer`, `BridgeRouteAsset`, `BridgeRouteChoiceEmbedView`, `BridgeRouteChoiceInput`, `BridgeRouteDlnResult`, `BridgeRouteGap`, `BridgeRouteMayanResult`, `BridgeRouteRequest`, `bridgeRouteChoiceEmbedView`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/embedded

**Purpose:** Requirements and selection for embedded wallet providers.

**Status:** code written; tests passing

**Public API:**

- `@bark/embedded` ([src/index.ts](../packages/embedded/src/index.ts))
  - From [src/providers.ts](../packages/embedded/src/providers.ts): `Assessment`, `Custody`, `Failure`, `ProviderProfile`, `REQUIREMENTS`, `Recovery`, `assess`, `chooseProvider`, `describeFit`.
  - From [src/cost.ts](../packages/embedded/src/cost.ts): `COST_TERMS`, `CostEstimate`, `CostTerms`, `Usage`, `estimateMonthlyCost`, `rankByCost`.
  - From [src/hyperliquid-testnet-status.ts](../packages/embedded/src/hyperliquid-testnet-status.ts): `HyperliquidFillLookup`, `HyperliquidOrderExecution`, `HyperliquidOrderLookup`, `HyperliquidTestnetFill`, `HyperliquidTestnetFills`, `HyperliquidTestnetOrderStatus`, `HyperliquidTestnetSource`, `readHyperliquidTestnetFills`, `readHyperliquidTestnetOrderStatus`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/eval

**Purpose:** Honest evaluation for detectors: temporal splits, activity-matched placebos, confusion matrices.

**Status:** code written; tests passing

**Public API:**

- `@bark/eval` ([src/index.ts](../packages/eval/src/index.ts))
  - From [src/metrics.ts](../packages/eval/src/metrics.ts): `Confusion`, `Labeled`, `Threshold`, `brierScore`, `calibration`, `confusionMatrix`, `evaluate`.
  - From [src/split.ts](../packages/eval/src/split.ts): `Split`, `assertNoLeakage`, `temporalSplit`, `thresholdForF1`, `thresholdFromTraining`.
  - From [src/placebo.ts](../packages/eval/src/placebo.ts): `PlaceboResult`, `activityMatchedPlacebo`, `matchRate`.
  - From [src/labelling.ts](../packages/eval/src/labelling.ts): `LabelFile`, `LabelProgress`, `LabelRecord`, `LabellingCost`, `Verdict`, `labellingCost`, `labellingProgress`, `parseLabels`, `renderCost`, `renderProgress`.
  - From [src/dataset.ts](../packages/eval/src/dataset.ts): `DatasetAudit`, `DatasetJoin`, `DatasetRow`, `DetectionWindow`, `EventWindow`, `StoredMint`, `StoredMints`, `WindowGap`, `WindowOutcome`, `auditDataset`, `auditJoinedDataset`, `createEventWindow`, `joinDataset`, `readStoredMints`, `renderAudit`, `renderJoin`.
  - From [src/decay.ts](../packages/eval/src/decay.ts): `DecayCandidateRecord`, `DecayDecision`, `DecayOptions`, `DecaySelection`, `LiquidityObservation`, `decayLabel`, `selectDecayCandidates`.
  - From [src/capture.ts](../packages/eval/src/capture.ts): `LaunchClassification`, `LaunchObservation`, `LaunchReplay`, `RUG_LIQUIDITY_USD`, `SURVIVOR_LIQUIDITY_USD`, `SURVIVOR_VOLUME_USD`, `StructuredLabel`, `classifyLaunch`, `formatUsd`, `replayLaunchCapture`, `structuredLabel`.
  - From [src/replay-capture-records.ts](../packages/eval/src/replay-capture-records.ts): `CaptureMark`, `CaptureRecord`, `CaptureReplay`, `CaptureStatus`, `CaptureWindowMark`, `CaptureWriter`, `MAX_CAPTURE_BYTES`, `ResumedCaptureWriter`, `captureRecord`, `createCaptureWriter`, `replayCaptureRecords`, `resumeCaptureWriter`.
  - From [src/replay-live-detection-window.ts](../packages/eval/src/replay-live-detection-window.ts): `Detection`, `DetectionPolicy`, `DetectionReplay`, `Detector`, `LiveDetection`, `ObservedEvent`, `ResumedLiveDetection`, `replayLiveDetection`, `resumeLiveDetection`, `startLiveDetection`.
  - From [src/scoring.ts](../packages/eval/src/scoring.ts): `ScoreConfusion`, `ScoredRecord`, `ScoredVerdict`, `alwaysRug`, `confusionCounts`, `countsBySource`.
  - From [src/audit.ts](../packages/eval/src/audit.ts): `AuditAgreement`, `AuditRecord`, `AuditSample`, `AuditSheetRow`, `auditAgreement`, `sampleForAudit`.
  - From [src/pacing.ts](../packages/eval/src/pacing.ts): `DEFAULT_PACING`, `PacingOptions`, `RateBudget`, `acquire`, `pacingDelayMs`.
  - From [src/targets.ts](../packages/eval/src/targets.ts): `TargetSelection`, `selectTargets`.
  - From [src/protocol.ts](../packages/eval/src/protocol.ts): `EvalProtocol`, `HOLDOUT_COHORTS`, `HoldoutCohort`, `HoldoutLabel`, `HoldoutSplits`, `SplitIds`, `createHoldoutSplits`, `parseHoldoutLabels`, `renderSplitIds`, `sha256`, `validateEvalProtocol`.
  - From [src/holdout-metrics.ts](../packages/eval/src/holdout-metrics.ts): `HoldoutEvaluation`, `HoldoutInterval`, `HoldoutMetric`, `HoldoutMetrics`, `evaluateHoldout`, `holdoutMetrics`.
  - From [src/holdout.ts](../packages/eval/src/holdout.ts): `HOLDOUT_DETECTORS`, `HoldoutLabelCounts`, `HoldoutResults`, `buildHoldoutResults`, `holdoutLabelCounts`.
  - From [src/ranking.ts](../packages/eval/src/ranking.ts): `RankingAtK`, `RankingMetrics`, `RankingOptions`, `RankingRate`, `averagePrecision`, `precisionAtK`, `rankingMetrics`, `recallAtK`.
  - From [src/calibration-bins.ts](../packages/eval/src/calibration-bins.ts): `CalibrationSample`, `CalibrationSummary`, `MAX_CALIBRATION_BINS`, `ReliabilityBin`, `calibrationSummary`, `expectedCalibrationError`, `reliabilityBins`.
  - From [src/bootstrap.ts](../packages/eval/src/bootstrap.ts): `BootstrapInterval`, `BootstrapMetric`, `BootstrapOptions`, `BootstrapResult`, `DEFAULT_CONFIDENCE`, `DEFAULT_MIN_SAMPLES`, `MAX_RESAMPLES`, `bootstrapInterval`, `mulberry32Uint32`, `percentileSorted`, `uniformBelow`.
  - From [src/eval-report.ts](../packages/eval/src/eval-report.ts): `DetectorEvalInput`, `DetectorEvalReport`, `DetectorHoldoutInput`, `DetectorHoldoutStatus`, `MAX_DETECTOR_ID_LENGTH`, `buildDetectorEvalReport`.

**Frontier stubs / TODOs:** [F16: Money-moving audit remediation](audit/FIX-STATUS.md) (1 marker).

### @bark/evidence

**Purpose:** Typed provenance, coverage and model limitations for market research observations.

**Status:** code written; tests passing

**Public API:**

- `@bark/evidence` ([src/index.ts](../packages/evidence/src/index.ts))
  - From [src/evidence.ts](../packages/evidence/src/evidence.ts): `Confidence`, `Context`, `Coverage`, `Evidence`, `EvidenceKind`, `EvidenceState`, `Input`, `NonPredictionKind`, `Provenance`, `UNKNOWN_COVERAGE`, `UNKNOWN_PROVENANCE`, `copyNeutral`, `coverage`, `evidence`, `isComplete`, `mapInput`, `neutralText`.
  - From [src/adapters/index.ts](../packages/evidence/src/adapters/index.ts): `DeveloperHistoryScope`, `LensStackOutput`, `PageFieldContext`, `PageObservations`, `UpstreamGradeOutput`, `WalletAttribution`, `WashDetectorOutput`, `adaptBeliefSplit`, `adaptBelieveMarket`, `adaptBundles`, `adaptConcentration`, `adaptDeveloperHistory`, `adaptFlow`, `adaptFullHolders`, `adaptFundingClusters`, `adaptHistoricalLabel`, `adaptHolderSnapshot`, `adaptLabel`, `adaptLabelProgress`, `adaptLabelResolution`, `adaptLookalikes`, `adaptOrigin`, `adaptPageConcentration`, `adaptPageRisks`, `adaptSentiment`, `adaptTokenPage`, `adaptTokenRisk`, `adaptTradeMetrics`, `adaptWalletAttribution`.
  - From [src/bundle.ts](../packages/evidence/src/bundle.ts): `EvidenceBundle`, `EvidenceFieldPolicy`, `EvidenceSubject`, `ResearchGrade`, `createEvidenceBundle`, `createM2RehearsalBundle`, `researchGrade`.
  - From [src/modelcard.ts](../packages/evidence/src/modelcard.ts): `Detector`, `MODEL_CARDS`, `ModelCard`, `ModelCardHoldoutReport`, `ModelCardHoldoutResult`, `ModelCardLabelCounts`, `ModelCardMetric`, `modelCardFor`, `parseModelCardHoldoutReport`, `readModelCardHoldoutReport`.
  - From [src/render.ts](../packages/evidence/src/render.ts): `renderPlain`, `serializeBundle`.
  - From [src/astrasol.ts](../packages/evidence/src/astrasol.ts): `AstraSolClient`, `AstraSolContractClient`, `AstraSolDisclosure`, `AstraSolEvidence`, `AstraSolTransport`, `mapAstraSolEvidence`.
  - From [src/astrasol-contract.ts](../packages/evidence/src/astrasol-contract.ts): `ASTRA_SOL_CAPABILITIES`, `ASTRA_SOL_STATUSES`, `AstraSolCapability`, `AstraSolRequest`, `AstraSolResponse`, `AstraSolStatus`, `astraSolV1Schemas`, `parseAstraSolRequest`, `parseAstraSolResponse`.
  - From [src/astrasol-modelcard.ts](../packages/evidence/src/astrasol-modelcard.ts): `ASTRA_SOL_EVALUATION_SUMMARY`, `ASTRA_SOL_MODEL_CARDS`, `ASTRA_SOL_SYNTHETIC_MODEL_VERSION`, `AstraSolModelCard`, `modelCardForAstraSol`, `validateAstraSolModelCards`.
  - From [src/developer-history.ts](../packages/evidence/src/developer-history.ts): `DEFAULT_HISTORY_MAXIMUM`, `DeveloperLaunch`, `HistoryProjection`, `HistoryScope`, `HistoryTrack`, `IntelCommitment`, `MAX_HISTORY_MAXIMUM`, `ProjectedLaunch`, `ProjectionObservation`, `RecordedLifecycle`, `developerHistory`, `historyMaximum`, `observationContext`, `observationTime`, `projectionEvidence`.
  - From [src/holders.ts](../packages/evidence/src/holders.ts): `DistributionRow`, `EXCLUSION_CLASSES`, `ExactShare`, `ExclusionClass`, `HolderDistribution`, `HolderDistributionOptions`, `HolderDistributionSnapshot`, `holderDistribution`.
  - From [src/intelligence.ts](../packages/evidence/src/intelligence.ts): `CapturedHolderOptions`, `CapturedRisk`, `IntelOptions`, `IntelProjection`, `IntelReader`.
  - From [src/freshness.ts](../packages/evidence/src/freshness.ts): `DEFAULT_FRESHNESS_POLICY`, `FreshEvidence`, `Freshness`, `FreshnessPolicy`, `freshness`, `loadFreshnessPolicy`, `parseFreshnessPolicy`, `withFreshness`.
  - From [src/astrasol-conformance.ts](../packages/evidence/src/astrasol-conformance.ts): `ASTRA_SOL_CONFORMANCE_CODES`, `AstraSolCapabilityCoverage`, `AstraSolConformanceCode`, `AstraSolConformanceIssue`, `AstraSolConformanceResult`, `AstraSolCoverageReport`, `auditAstraSolCapabilityCoverage`, `checkAstraSolConformance`.
  - From [src/m2-recorded-driver.ts](../packages/evidence/src/m2-recorded-driver.ts): `M2Answer`, `M2BuyFacts`, `M2Call`, `M2LaunchFacts`, `M2ListingFacts`, `M2Mode`, `M2Outcome`, `M2RecordedStep`, `M2Recording`, `M2RecoveryFacts`, `M2RehearsalOptions`, `M2RehearsalPorts`, `M2RehearsalReport`, `M2RehearsalRun`, `M2ScenarioResult`, `M2SellFacts`, `M2StepInput`, `M2StepName`, `M2StepResult`, `M2Target`, `M2TokenInput`, `replayM2Rehearsal`, `runM2Rehearsal`.
- `@bark/evidence/test-kit` ([test-kit/index.ts](../packages/evidence/test-kit/index.ts))
  - Declared: `evidenceSnapshotContract`.

**Frontier stubs / TODOs:** [F14: Compliance-sensitive features](frontier/compliance.md) (1 marker); [F15: Small boundary items](frontier/README.md#f15-small-boundary-items) (3 markers).

### @bark/execution

**Purpose:** Order lifecycle and settlement reconciliation: quoted, signed, submitted, landed, failed, expired.

**Status:** code written; tests passing

**Public API:**

- `@bark/execution` ([src/index.ts](../packages/execution/src/index.ts))
  - From [src/gates.ts](../packages/execution/src/gates.ts): `GateContext`, `GateName`, `GateRejectionError`, `Rejection`, `assertGatesPass`, `evaluateGates`.
  - From [src/order-state.ts](../packages/execution/src/order-state.ts): `ChainStatusInput`, `FreshConsentRequiredError`, `OrderReconciler`, `OrderRecord`, `OrderState`, `OrderStateError`, `QuoteInput`, `StateTransition`, `isTerminal`.
  - From [src/order-store.ts](../packages/execution/src/order-store.ts): `FileOrderStore`, `OrderPersister`.
  - From [src/settlement.ts](../packages/execution/src/settlement.ts): `ObservedSwap`, `SettlementError`, `SettlementReport`, `SettlementStatus`, `SwapIntent`, `reconcileSwap`.
  - From [src/jito.ts](../packages/execution/src/jito.ts): `JITO_TIP_ACCOUNTS`, `TipAccount`, `TipSummary`, `isJitoTipAccount`, `summarizeTips`.
  - From [src/policy.ts](../packages/execution/src/policy.ts): `DEFAULT_POLICY`, `ExecutionPolicy`, `MAX_PRIORITY_PLUS_TIP_LAMPORTS`, `MevMode`, `PolicyResult`, `WARN_PRIORITY_PLUS_TIP_LAMPORTS`, `describePolicy`, `parsePolicy`.
  - From [src/sniper.ts](../packages/execution/src/sniper.ts): `Distribution`, `MigrationEvent`, `MigrationSnipeConfig`, `MigrationSnipePlan`, `MultiBuyPlan`, `MultiBuyRequest`, `SniperConfig`, `SniperTrigger`, `TriggerKind`, `analyzeMultiBuy`, `analyzeSniperConfig`, `backtestMigrationSnipe`, `planMigrationSnipe`, `planMultiBuy`, `validateSniperConfig`.
  - From [src/copy-trade.ts](../packages/execution/src/copy-trade.ts): `Chain`, `CopyDecision`, `CopyTradeConfig`, `FREE_WALLET_LIMIT`, `PREMIUM_WALLET_LIMIT`, `Sizing`, `analyzeCopyTradeConfig`, `backtestCopyTrade`, `planCopyTrade`, `validateCopyTradeConfig`.
  - From [src/confirmation.ts](../packages/execution/src/confirmation.ts): `ConfirmFailure`, `ConfirmationOptions`, `OrderConfirmationStore`, `ProposedOrder`.
  - From [src/rate-limit.ts](../packages/execution/src/rate-limit.ts): `ChatRateLimiter`, `ChatRateLimiterOptions`, `RateDecision`.
  - From [src/telegram-flow.ts](../packages/execution/src/telegram-flow.ts): `BindingLookup`, `FlowResult`, `TelegramFlowDeps`, `TelegramOrderFlow`.
  - From [src/dca.ts](../packages/execution/src/dca.ts): `DcaPlan`, `DcaSchedule`, `DcaTranche`, `dueTranches`, `planDca`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/frontier

**Purpose:** Shared pending-frontier error identity and fail-closed denial contract.

**Status:** code written; tests passing

**Public API:**

- `@bark/frontier` ([src/index.ts](../packages/frontier/src/index.ts))
  - Declared: `FrontierDenial`, `FrontierItem`, `FrontierPendingError`, `FrontierQuestion`, `OwnerQuestionN`, `frontierDeny`, `isFrontierPending`.
  - From [src/registry.ts](../packages/frontier/src/registry.ts): `FrontierRegistryRow`, `readFrontierRegistry`.
  - From [src/gate.ts](../packages/frontier/src/gate.ts): `FrontierGate`, `OwnerDecision`, `isAnswered`.
  - From [src/gate-devnet-launch.ts](../packages/frontier/src/gate-devnet-launch.ts): `DevnetLaunchReport`, `LAUNCH_GATES`, `LaunchEvidence`, `LaunchGate`, `LaunchGateId`, `LaunchGateProblem`, `LaunchGateReport`, `LaunchRefusal`, `LaunchRequest`, `LaunchReviewer`, `MAX_LAUNCH_EVIDENCE`, `evaluateDevnetLaunch`.
  - From [src/decision.ts](../packages/frontier/src/decision.ts): `requireOwnerDecision`.

**Frontier stubs / TODOs:** [F3: Fee waterfall and consent enforcement](frontier/fees-and-consent.md) (2 markers); [F4: Reconciliation and lifecycle guards](frontier/reconciliation.md) (1 marker); [F16: Money-moving audit remediation](audit/FIX-STATUS.md) (1 marker).

### @bark/frontier-compliance

**Purpose:** Scoped terms acceptance and retention review for synthetic F14 qualification.

**Status:** code written; tests passing

**Public API:**

- `@bark/frontier-compliance` ([src/index.ts](../packages/frontier-compliance/src/index.ts))
- `@bark/frontier-compliance/hooks` ([src/hooks.ts](../packages/frontier-compliance/src/hooks.ts))
  - Declared: `Hook`, `MatrixSource`, `requireHook`.
  - From [src/review.ts](../packages/frontier-compliance/src/review.ts): `SyntheticTermsReview`, `Terms`.
- `@bark/frontier-compliance/test-kit` ([test-kit/index.ts](../packages/frontier-compliance/test-kit/index.ts))
  - Declared: `matrixFixture`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/frontier-curve

**Purpose:** Test-profile final-fill parity and synthetic integer comparisons.

**Status:** code written; tests passing

**Public API:**

- `@bark/frontier-curve` ([src/index.ts](../packages/frontier-curve/src/index.ts))
  - Types only from [src/model.synthetic.ts](../packages/frontier-curve/src/model.synthetic.ts): `ProviderFillAdapter`.
  - Types only from [src/engine.ts](../packages/frontier-curve/src/engine.ts): `Crossing`, `EngineAdapter`, `EngineQuote`.
  - Types only from [src/policy.ts](../packages/frontier-curve/src/policy.ts): `RationalCurveState`, `ReservePolicy`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/frontier-e2e

**Purpose:** Test-profile synthetic curve-to-claim composition.

**Status:** code written; tests passing

**Public API:**

- `@bark/frontier-e2e` ([src/index.ts](../packages/frontier-e2e/src/index.ts))
  - Types only from [src/recorded-rehearsal-summary.ts](../packages/frontier-e2e/src/recorded-rehearsal-summary.ts): `RecordedRehearsalSummary`, `RecordedRunOutcome`.
  - Types only from [src/rehearsal-timeline.ts](../packages/frontier-e2e/src/rehearsal-timeline.ts): `RehearsalTimeline`.
- `@bark/frontier-e2e/recorded-rehearsal-summary` ([src/recorded-rehearsal-summary.ts](../packages/frontier-e2e/src/recorded-rehearsal-summary.ts))
  - Declared: `RecordedRehearsalSummary`, `RecordedRunOutcome`, `summarizeRecordedRehearsal`.
- `@bark/frontier-e2e/rehearsal-timeline` ([src/rehearsal-timeline.ts](../packages/frontier-e2e/src/rehearsal-timeline.ts))
  - Declared: `RehearsalTimeline`, `rehearsalTimeline`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/frontier-fees

**Purpose:** Synthetic fee waterfalls and atomic one-use consent reservations.

**Status:** code written; tests passing

**Public API:**

- `@bark/frontier-fees` ([src/index.ts](../packages/frontier-fees/src/index.ts))
  - Types only from [src/store.ts](../packages/frontier-fees/src/store.ts): `ConsentReservationStore`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/frontier-gates

**Purpose:** Profile, cluster, key and owner-decision guards for isolated frontier composition.

**Status:** code written; tests passing

**Public API:**

- `@bark/frontier-gates` ([src/index.ts](../packages/frontier-gates/src/index.ts))
  - Types only from [src/profile.ts](../packages/frontier-gates/src/profile.ts): `Profile`.
  - Types only from [src/cluster.ts](../packages/frontier-gates/src/cluster.ts): `GenesisProvider`.
- `@bark/frontier-gates/cluster` ([src/cluster.ts](../packages/frontier-gates/src/cluster.ts))
  - Declared: `ClusterNotAllowed`, `GenesisProvider`, `requireCluster`.
- `@bark/frontier-gates/decisions` ([src/decisions.ts](../packages/frontier-gates/src/decisions.ts))
  - Declared: `requireAssumption`, `requireDecision`.
  - From [src/errors.ts](../packages/frontier-gates/src/errors.ts): `OwnerDecisionPending`.
- `@bark/frontier-gates/flags` ([src/flags.ts](../packages/frontier-gates/src/flags.ts))
  - Declared: `anyFlagEnabled`, `flagEnabled`.
- `@bark/frontier-gates/keys` ([src/keys.ts](../packages/frontier-gates/src/keys.ts))
  - Declared: `generateTestSigner`, `loadDevnetSigner`, `loadPathSignerForTest`.
- `@bark/frontier-gates/profile` ([src/profile.ts](../packages/frontier-gates/src/profile.ts))
  - Declared: `Profile`, `parseProfile`, `profile`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/frontier-ledger

**Purpose:** Synthetic exact fee accrual, holder periods and segregated claim accounting.

**Status:** code written; tests passing

**Public API:**

- `@bark/frontier-ledger` ([src/index.ts](../packages/frontier-ledger/src/index.ts))
  - Types only from `@bark/ledger`: `NativePayoutWithTopUpStrategy`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/frontier-liquidity

**Purpose:** Synthetic fee-only controller custody and prefix verification.

**Status:** code written; tests passing

**Public API:**

- `@bark/frontier-liquidity` ([src/index.ts](../packages/frontier-liquidity/src/index.ts))
  - Types only from [src/controller.synthetic.ts](../packages/frontier-liquidity/src/controller.synthetic.ts): `Account`, `Binding`, `Checkpoint`, `Prefix`.
  - Types only from [src/marketplace-sell-guard.ts](../packages/frontier-liquidity/src/marketplace-sell-guard.ts): `AllowedMarketplaceSell`, `GuardedSell`, `GuardedSellPreview`, `MarketplaceSellCheck`, `MarketplaceSellGuardInput`, `RefusedMarketplaceSell`, `SellGuardReason`, `SellLiquidityLabel`, `SellLiquidityReading`, `SellMarket`, `SellPoolFacts`.
- `@bark/frontier-liquidity/marketplace-sell-guard` ([src/marketplace-sell-guard.ts](../packages/frontier-liquidity/src/marketplace-sell-guard.ts))
  - Declared: `AllowedMarketplaceSell`, `GuardedSell`, `GuardedSellPreview`, `MarketplaceSellCheck`, `MarketplaceSellGuardInput`, `RefusedMarketplaceSell`, `SellGuardReason`, `SellLiquidityLabel`, `SellLiquidityReading`, `SellMarket`, `SellPoolFacts`, `guardMarketplaceSell`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/frontier-localnet

**Purpose:** Test-only loopback validator lifecycle and synthetic SPL fixtures.

**Status:** code written; tests passing

**Public API:**

- `@bark/frontier-localnet` ([src/index.ts](../packages/frontier-localnet/src/index.ts))
  - Types only from [src/harness.localnet.ts](../packages/frontier-localnet/src/harness.localnet.ts): `LocalEvidence`.
- `@bark/frontier-localnet/test` ([src/harness.localnet.ts](../packages/frontier-localnet/src/harness.localnet.ts))
  - Declared: `LocalEvidence`, `ToolchainUnavailable`, `checkProgramArgs`, `findValidator`, `mint`, `settlementFixtureId`, `signer`, `start`, `token`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/frontier-migration

**Purpose:** Provider-neutral synthetic migration coordination and fenced recovery.

**Status:** code written; tests passing

**Public API:**

- `@bark/frontier-migration` ([src/index.ts](../packages/frontier-migration/src/index.ts))
  - Types only from [src/destination.ts](../packages/frontier-migration/src/destination.ts): `FeeDestinationPort`, `RightsContract`.
- `@bark/frontier-migration/destination` ([src/destination.ts](../packages/frontier-migration/src/destination.ts))
  - Declared: `DenyByDefaultFeeDestination`, `FeeDestinationPort`, `RightsContract`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/frontier-reconcile

**Purpose:** Test-profile evidence reconciliation, journal recovery and synthetic lifecycle guards.

**Status:** code written; tests passing

**Public API:**

- `@bark/frontier-reconcile` ([src/index.ts](../packages/frontier-reconcile/src/index.ts))
  - Types only from [src/model.synthetic.ts](../packages/frontier-reconcile/src/model.synthetic.ts): `SyntheticOutcome`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/frontier-settlement

**Purpose:** Localnet-only synthetic fee-vault reconciliation and F10 destination assessment.

**Status:** code written; tests passing

**Public API:**

- `@bark/frontier-settlement` ([src/index.ts](../packages/frontier-settlement/src/index.ts))
  - Types only from [src/destination.localnet.ts](../packages/frontier-settlement/src/destination.localnet.ts): `LocalSettlementReceipt`.
  - Types only from [src/gate-settlement-user-return.ts](../packages/frontier-settlement/src/gate-settlement-user-return.ts): `DevnetConfirmation`, `DevnetConfirmationTransport`, `DevnetSettlementIntent`, `DevnetSettlementResult`, `SettlementClaim`, `SettlementClaims`, `SettlementRefusal`.
- `@bark/frontier-settlement/devnet-settlement` ([src/gate-settlement-user-return.ts](../packages/frontier-settlement/src/gate-settlement-user-return.ts))
  - Declared: `DevnetSettlementIntent`, `DevnetSettlementResult`, `SettlementClaim`, `SettlementClaims`, `SettlementRefusal`, `reconcileDevnetSettlement`.
  - From [src/devnet-send-confirm.ts](../packages/frontier-settlement/src/devnet-send-confirm.ts): `confirmDevnetSend`.
  - Types only from [src/devnet-send-confirm.ts](../packages/frontier-settlement/src/devnet-send-confirm.ts): `DevnetConfirmation`, `DevnetConfirmationTransport`.
- `@bark/frontier-settlement/localnet` ([src/destination.localnet.ts](../packages/frontier-settlement/src/destination.localnet.ts))
  - Declared: `LocalSettlementReceipt`, `localFeeDestination`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/frontier-solana

**Purpose:** Read-only Raydium instruction-data fixtures for F6 qualification.

**Status:** code written; tests passing

**Public API:**

- `@bark/frontier-solana` ([src/index.ts](../packages/frontier-solana/src/index.ts))
  - Types only from [src/conduct.ts](../packages/frontier-solana/src/conduct.ts): `AppealRecord`, `ConductPolicy`, `ConductRule`, `OpeningHypothesis`.
  - Types only from [src/devnet-receipt-replay.ts](../packages/frontier-solana/src/devnet-receipt-replay.ts): `AcceptedFills`, `DevnetFill`, `DevnetReceipt`, `DevnetReceiptCheck`, `FillIdentity`.
- `@bark/frontier-solana/devnet-receipt-replay` ([src/devnet-receipt-replay.ts](../packages/frontier-solana/src/devnet-receipt-replay.ts))
  - Declared: `AcceptedFills`, `DevnetFill`, `DevnetReceipt`, `DevnetReceiptCheck`, `FillIdentity`, `checkDevnetReceiptReplay`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/frontier-wallet

**Purpose:** Scoped external-wallet session and exact signing qualification for F9.

**Status:** code written; tests passing

**Public API:**

- `@bark/frontier-wallet` ([src/index.ts](../packages/frontier-wallet/src/index.ts))
  - Types only from [src/port.ts](../packages/frontier-wallet/src/port.ts): `WalletPort`, `WalletSigningRequest`.
  - Types only from [src/devnet-signer-transport-bind.ts](../packages/frontier-wallet/src/devnet-signer-transport-bind.ts): `DevnetBindingCluster`, `DevnetBindingRefusal`, `DevnetCluster`, `DevnetPreview`, `DevnetSignerSession`, `DevnetTestKey`, `DevnetUnsignedBinding`.
- `@bark/frontier-wallet/devnet-signer` ([src/devnet-signer-transport-bind.ts](../packages/frontier-wallet/src/devnet-signer-transport-bind.ts))
  - Declared: `DevnetBindingCluster`, `DevnetBindingRefusal`, `DevnetUnsignedBinding`, `bindDevnetSignerTransport`.
  - From [src/devnet-signer-session.ts](../packages/frontier-wallet/src/devnet-signer-session.ts): `createDevnetSignerSession`.
  - Types only from [src/devnet-signer-session.ts](../packages/frontier-wallet/src/devnet-signer-session.ts): `DevnetCluster`, `DevnetPreview`, `DevnetSignerSession`, `DevnetTestKey`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/harness

**Purpose:** Offline synthetic launchpad scenario harness and fixture checks; no execution authority.

**Status:** code written; tests passing

**Public API:**

- `@bark/harness` ([src/index.ts](../packages/harness/src/index.ts))
  - From [src/mock-provider.ts](../packages/harness/src/mock-provider.ts): `ScriptedMockProvider`, `ScriptedMockProviderOptions`, `ScriptedProviderReceipt`.
  - From [src/config.ts](../packages/harness/src/config.ts): `HarnessConfig`, `loadHarnessConfig`, `parseHarnessConfig`.
  - From [src/runner.ts](../packages/harness/src/runner.ts): `AssertionStep`, `FrontierStep`, `HARNESS_RESULT_LABEL`, `HarnessReport`, `Scenario`, `ScenarioResult`, `formatHarnessResult`, `loadScenarios`, `parseScenario`, `runHarness`, `runScenario`.
  - From [src/seed.ts](../packages/harness/src/seed.ts): `SEED_FILENAME`, `SeedDataset`, `buildDataset`, `serializeDataset`.
  - From [src/seed-read.ts](../packages/harness/src/seed-read.ts): `ReadDataError`, `openSeedReadModel`.

**Frontier stubs / TODOs:** [F1: Configuration A curve engine](frontier/curve-engine-and-final-fill.md) (2 markers); [F2: Final fill against real provider integers](frontier/curve-engine-and-final-fill.md) (2 markers); [F3: Fee waterfall and consent enforcement](frontier/fees-and-consent.md) (2 markers); [F4: Reconciliation and lifecycle guards](frontier/reconciliation.md) (3 markers); [F5: Authoritative claims ledger](frontier/claims-ledger.md) (2 markers); [F6: On-chain integration and transaction building](frontier/meteora-raydium-transactions.md) (7 markers); [F14: Compliance-sensitive features](frontier/compliance.md) (1 marker).

### @bark/i18n

**Purpose:** Server message catalogues, locale negotiation and exact bigint display formatting.

**Status:** code written; tests passing

**Public API:**

- `@bark/i18n` ([src/index.ts](../packages/i18n/src/index.ts))
  - From [src/locale.ts](../packages/i18n/src/locale.ts): `Locale`, `currentLocale`, `negotiateLocale`, `withLocale`.
  - From [src/format.ts](../packages/i18n/src/format.ts): `MessageParameter`, `MessageParameters`, `formatAmount`, `formatNumber`, `formatSpokenAmount`.
  - From [src/message.ts](../packages/i18n/src/message.ts): `placeholderSignature`, `renderMessage`.
  - From [src/catalogues.ts](../packages/i18n/src/catalogues.ts): `translate`, `validateCatalogues`.
  - From [src/format-summary.ts](../packages/i18n/src/format-summary.ts): `LocaleContext`, `formatLocalizedSummary`, `selectLocaleContext`.
  - From [src/gate-trade-disclosures.ts](../packages/i18n/src/gate-trade-disclosures.ts): `BridgeTransferTerms`, `ConfirmationDisclosure`, `ConfirmationTerms`, `DisclosureAmount`, `DisclosureAsset`, `DisclosureField`, `DisclosureGap`, `DisclosureLine`, `MarketTradeTerms`, `PerpOrderTerms`, `confirmationDisclosure`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/indexer

**Purpose:** Reference indexer: RPC transactions in, @bark/stream events out.

**Status:** code written; tests passing

**Public API:**

- `@bark/indexer` ([src/index.ts](../packages/indexer/src/index.ts))
  - From [src/indexer.ts](../packages/indexer/src/indexer.ts): `AnnouncedSignature`, `DecodeOutcome`, `DecodedTrade`, `EventMerge`, `IndexResult`, `IndexStats`, `IndexerOptions`, `MergeBatch`, `MergeOrder`, `MergePlace`, `MergeStep`, `RpcTransaction`, `SignatureWindow`, `TradeDecoder`, `createEventMerge`, `createSignatureWindow`, `indexTransactions`.
  - From [src/checkpoint.ts](../packages/indexer/src/checkpoint.ts): `CHECKPOINT_VERSION`, `CheckpointBoundOptions`, `CheckpointError`, `CheckpointErrorCode`, `CheckpointLimitError`, `CheckpointLimitErrorCode`, `CheckpointStore`, `CheckpointTransaction`, `CheckpointedBatch`, `IndexerCheckpoint`, `MAX_SLOT_SIGNATURES`, `ResumeCursor`, `TradeCount`, `TradeDelivery`, `TradeOutcome`, `advanceCheckpoint`, `advanceTradeCount`, `decodeCheckpoint`, `decodeTradeCount`, `encodeCheckpoint`, `encodeTradeCount`, `ownElements`, `pendingAfter`, `resumeCursor`, `runCheckpointedBatch`, `slotUnion`, `tradesIn`.
  - From [src/checkpoint-file.ts](../packages/indexer/src/checkpoint-file.ts): `BoundedBatchOptions`, `BoundedBatchResult`, `BoundedCheckpointedBatch`, `CheckpointBoundOptions`, `CheckpointLimitError`, `CheckpointLimitErrorCode`, `FileCheckpointStore`, `FileTradeCountStore`, `MAX_SLOT_SIGNATURES`, `runBoundedCheckpointedBatch`, `withoutRepeats`.
  - From [src/recovery-report.ts](../packages/indexer/src/recovery-report.ts): `BatchOutcomeSummary`, `CheckpointRecoveryReport`, `CheckpointRecoveryStatus`, `CheckpointRefusal`, `inspectCheckpointState`, `summarizeBatchOutcome`.
  - From [src/checkpoint-gap-audit.ts](../packages/indexer/src/checkpoint-gap-audit.ts): `CheckedBatchOptions`, `CheckedBatchResult`, `CheckpointHealth`, `CheckpointHealthCode`, `CheckpointHealthCounts`, `CheckpointHealthError`, `CheckpointHealthInput`, `CheckpointHealthRefusal`, `CheckpointHealthSource`, `CheckpointHole`, `HoleRecovery`, `HoleRecoveryFailure`, `HoleRecoveryOptions`, `HoleSource`, `HoleStore`, `recordCheckpointHoles`, `recoverCheckpointHoles`, `runCheckedCheckpointedBatch`, `summarizeIndexerCheckpointHealth`.
  - From [src/indexer-live-devnet.ts](../packages/indexer/src/indexer-live-devnet.ts): `LiveDevnetBatch`, `LiveDevnetCluster`, `LiveDevnetCounts`, `LiveDevnetEndpoint`, `LiveDevnetFailure`, `LiveDevnetFailureCode`, `LiveDevnetFeed`, `LiveDevnetFeedOptions`, `LiveDevnetGap`, `LiveDevnetGapReason`, `LiveDevnetGroup`, `LiveDevnetLimits`, `LiveDevnetNotification`, `LiveDevnetRpc`, `LiveDevnetSignature`, `LiveDevnetStatus`, `LiveDevnetSubscriptions`, `LiveDevnetTimers`, `checkLiveDevnetOptions`, `createPortCalls`, `startLiveDevnetFeed`.
  - From [src/indexer-multi-market-feed.ts](../packages/indexer/src/indexer-multi-market-feed.ts): `MultiMarket`, `MultiMarketBatch`, `MultiMarketEndpoint`, `MultiMarketFailure`, `MultiMarketFeed`, `MultiMarketFeedOptions`, `MultiMarketLimits`, `MultiMarketMarketStatus`, `MultiMarketPart`, `MultiMarketRpc`, `MultiMarketStatus`, `startMultiMarketFeed`.
  - From [src/live-clock.ts](../packages/indexer/src/live-clock.ts): `LiveClock`, `LiveClockClaim`, `LiveClockEndpoint`, `LiveClockOptions`, `createLiveClock`.
  - From [src/replay-gap-dedupe.ts](../packages/indexer/src/replay-gap-dedupe.ts): `TradeCountReport`, `TradeCountStep`, `TradeCounter`, `TradeCounterOptions`, `createTradeCounter`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/integration

**Purpose:** One scenario that runs every path in sequence: index, store, chart, fills, labels, claim, keeper, page.

**Status:** code written; tests passing

**Public API:**

- `@bark/integration` ([src/index.ts](../packages/integration/src/index.ts))
  - From [src/scenario.ts](../packages/integration/src/scenario.ts): `FailureReport`, `MigrationReport`, `ScenarioReport`, `runFailureScenario`, `runMigrationScenario`, `runScenario`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/labels

**Purpose:** Wallet labels with provenance: every label carries a source, a confidence and an evidence link.

**Status:** code written; tests passing

**Public API:**

- `@bark/labels` ([src/index.ts](../packages/labels/src/index.ts))
  - From [src/labels.ts](../packages/labels/src/labels.ts): `DEFAULT_LABEL_TTL_SECONDS`, `EVIDENCE_THRESHOLD`, `LabelCoverage`, `LabelError`, `LabelErrorCode`, `LabelKind`, `LabelRecord`, `Resolution`, `describe`, `resolve`, `validateLabel`.
  - From [src/store.ts](../packages/labels/src/store.ts): `AddResult`, `FileLabelStore`, `LabelStoreTelemetry`, `StoredProvenance`.
  - From [src/from-launches.ts](../packages/labels/src/from-launches.ts): `EVIDENCE_THRESHOLD`, `LaunchRecord`, `labelsFromLaunches`.
  - From [src/from-trades.ts](../packages/labels/src/from-trades.ts): `BehaviourOptions`, `TradeLike`, `labelsFromTrades`.
  - From [src/arkham.ts](../packages/labels/src/arkham.ts): `ArkhamEntityRecord`, `ArkhamLabelEntry`, `ArkhamTag`, `KIND_TO_TAG`, `toArkhamRecords`.
  - From [src/entity-merge.ts](../packages/labels/src/entity-merge.ts): `EntityExplanation`, `EntityFreshness`, `EntityMergeCoverage`, `EntityMergeError`, `EntityMergeErrorCode`, `EntityMergeOptions`, `ExplainedClaim`, `ExplainedConflict`, `ExplainedEntityLabels`, `ExplainedLabel`, `MergedEntity`, `MergedEntityLabels`, `MergedLabelProvenance`, `ProvenanceMergeOptions`, `RejectedLabel`, `explainEntityLabels`, `mergeEntityLabels`, `mergeLabelProvenance`.
  - Types only from [src/merge-conflicting-provenance.ts](../packages/labels/src/merge-conflicting-provenance.ts): `LabelProvenance`, `LabelStanding`, `ProvenanceClaim`, `ProvenanceConflict`, `ProvenanceConflictReason`, `ProvenancedLabel`, `WalletProvenance`.
  - From [src/gate-creator-label-trust.ts](../packages/labels/src/gate-creator-label-trust.ts): `CREATOR_TRUST_LIMITS`, `ConflictingCreatorLabel`, `CreatorClaimFacts`, `CreatorEvidence`, `CreatorEvidenceReading`, `CreatorLabelTrust`, `CreatorNetwork`, `CreatorRevocation`, `CreatorSubject`, `CreatorTrustReason`, `CreatorVerdict`, `VerifiedCreator`, `creatorLabelEvidence`, `gateCreatorLabel`, `isNetworkBoundCreatorLabel`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/launch

**Purpose:** Launch configuration, decaying fee schedules and exact fee splitting for a bonding-curve launchpad.

**Status:** code written; tests passing

**Public API:**

- `@bark/launch` ([src/index.ts](../packages/launch/src/index.ts))
  - From [src/config.ts](../packages/launch/src/config.ts): `BOUNDS`, `ConfigError`, `ConfigErrorCode`, `FeeSchedule`, `FeeScheduleMode`, `LAMPORTS_PER_SOL`, `LaunchConfig`, `MAX_SCHEDULE_PERIODS`, `MigrationVenue`, `assertLaunchConfig`, `validateLaunchConfig`.
  - From [src/reserved.ts](../packages/launch/src/reserved.ts): `RESERVED_BOUNDS`, `ReleaseRound`, `ReserveRow`, `ReservedError`, `ReservedErrorCode`, `ReservedSupply`, `assertReserved`, `nextRound`, `releasedAmountAt`, `releasedBpsAt`, `reserveTable`, `reservedAmount`, `validateReserved`.
  - From [src/migration.ts](../packages/launch/src/migration.ts): `FeeKeyOwner`, `LAUNCH_GRADUATION_STALE_AFTER_SLOTS`, `LaunchGraduationEvidence`, `LaunchMigrationDoubt`, `LaunchMigrationFeeAmounts`, `LaunchMigrationPolicy`, `LaunchMigrationReadiness`, `LaunchMigrationRequest`, `LaunchMigrationView`, `LeftoverReceiver`, `MigrationConfig`, `MigrationError`, `MigrationErrorCode`, `MigrationInput`, `MigrationPlan`, `SurplusSplit`, `planBalances`, `planMigration`, `splitSurplus`, `validateMigrationConfig`, `viewLaunchMigrationReadiness`.
  - From [src/claims.ts](../packages/launch/src/claims.ts): `ClaimAccrualEvidence`, `ClaimAccrualResult`, `ClaimAccruals`, `ClaimBinding`, `ClaimBucketReading`, `ClaimLedger`, `ClaimNetwork`, `ClaimPayment`, `ClaimPaymentEvidence`, `ClaimPaymentResult`, `ClaimPolicy`, `ClaimReadResult`, `ClaimResult`, `FeeBucket`, `ReleasedClaim`, `isClaimNetwork`.
  - From [src/launch-claim-readiness-view.ts](../packages/launch/src/launch-claim-readiness-view.ts): `ClaimLaunchPhase`, `ClaimLaunchStatus`, `LaunchClaimDoubt`, `LaunchClaimReadiness`, `LaunchClaimRequest`, `LaunchClaimView`, `viewLaunchClaimReadiness`.
  - From [src/market-sell-ticket.ts](../packages/launch/src/market-sell-ticket.ts): `MarketSellBalance`, `MarketSellLimits`, `MarketSellPreview`, `MarketSellQuote`, `MarketSellRefusal`, `MarketSellRequest`, `MarketSellReview`, `MarketSellTicket`, `previewMarketSell`.
  - From [src/routes.ts](../packages/launch/src/routes.ts): `Destination`, `FeeRoute`, `RouteError`, `RouteErrorCode`, `RouteId`, `RoutedAmount`, `assertRoutes`, `routePayout`, `toClaimPolicies`, `validateRoutes`.
  - From [src/risk.ts](../packages/launch/src/risk.ts): `FindingSeverity`, `RiskFinding`, `assessLaunchRisk`, `worstFinding`.
  - From [src/fee-schedule.ts](../packages/launch/src/fee-schedule.ts): `BPS`, `feeAtPeriod`, `isMonotonic`, `scheduleTable`.
  - From [src/fees.ts](../packages/launch/src/fees.ts): `FeeSplit`, `NotionalFeeSplit`, `assertSplitBalances`, `candidateNotionalSplit`, `splitFee`, `totalPlatformFeeBps`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/ledger

**Purpose:** Append-only ledger record contracts, evidence-qualified claim status and fail-closed policy stubs.

**Status:** code written; tests passing

**Public API:**

- `@bark/ledger` ([src/index.ts](../packages/ledger/src/index.ts))
  - Types only from `@bark/launch`: `ClaimLedger`, `FeeBucket`, `FeeRoute`.
  - Types only from `@bark/rewards`: `CashbackProgram`, `CreatorFeeSchedule`, `PreciseCashbackProgram`, `ReferralProgram`.
  - Types only from [src/types.ts](../packages/ledger/src/types.ts): `AccountId`, `AccrualPeriod`, `AssetIdentity`, `BarkOperatingMoney`, `BeneficiaryId`, `BeneficiaryInstruction`, `BeneficiaryLiabilities`, `CarriedFraction`, `ClaimReceipt`, `ClaimRequest`, `ConversionConsentReference`, `Entitlement`, `Evidence`, `EvidenceReference`, `FundClass`, `JournalEntry`, `LedgerAccount`, `LedgerRecord`, `LedgerRecordKind`, `ProjectId`, `RecordEvidence`, `RestrictedProgrammeFunds`, `SplitDirection`, `Timestamp`, `UserFunds`.
  - From [src/store.ts](../packages/ledger/src/store.ts): `ClaimConsistency`, `ClaimFactReference`, `FileLedgerStore`, `InMemoryLedgerStore`, `LedgerReadStore`, `LedgerStore`, `RecordConflictError`, `checkClaimConsistency`.
  - From [src/status.ts](../packages/ledger/src/status.ts): `ClaimFact`, `ClaimStatus`, `ClaimStatusQuery`, `claimStatus`, `createClaimStatusQuery`.
  - Types only from [src/claim-facts.ts](../packages/ledger/src/claim-facts.ts): `ClaimTrace`.
  - From [src/claim-evidence-replay.ts](../packages/ledger/src/claim-evidence-replay.ts): `ClaimIdentity`, `ClaimRecordResult`, `ClaimReplay`, `checkClaimReplay`, `recordClaimReceipt`.
  - From [src/devnet-trade-receipt.ts](../packages/ledger/src/devnet-trade-receipt.ts): `DevnetTradeEvidence`, `DevnetTradeReceipt`, `DevnetTradeReceiptResult`, `recordDevnetTradeReceipt`.
  - From [src/config.ts](../packages/ledger/src/config.ts): `LedgerConfig`, `LedgerConfigError`, `loadLedgerConfig`, `parseLedgerConfig`.
  - From [src/stubs.ts](../packages/ledger/src/stubs.ts): `AssetAmount`, `CreatorShareAllocation`, `DEFAULT_CONVERSION_ENABLED`, `DEFAULT_PAYOUT_MODE`, `FundingAvailability`, `FundingSource`, `HolderObservation`, `HolderWeight`, `NO_FUNDING_SOURCE`, `NativePayoutWithTopUpStrategy`, `NativeTopUpPlan`, `NotImplementedError`, `accrue`, `canClaim`, `holderWeights`, `settle`, `splitCreatorShare`.
- `@bark/ledger/harness` ([src/harness.ts](../packages/ledger/src/harness.ts))
  - Declared: `LedgerAssetInput`, `LedgerBalanceWitness`, `LedgerEntitlementWitness`, `LedgerExactAmount`, `LedgerHarnessEvent`, `LedgerObservation`, `LedgerPaymentWitness`, `LedgerPostingGroup`, `LedgerPropertyImplementation`, `LedgerScenario`, `LedgerSplitWitness`, `runLedgerProperties`.
- `@bark/ledger/test-kit` ([test-kit/index.ts](../packages/ledger/test-kit/index.ts))
  - Declared: `ClaimLegV2`, `ContractCaseResult`, `EffectObservationV2`, `HolderHistoryV2`, `HolderWeightsV2`, `LedgerContractImplementation`, `LedgerContractImplementationV2`, `LedgerRepositoryAdapter`, `LedgerSessionV2`, `ScopeV2`, `StepV2`, `StoredFractionV2`, `WitnessV2`, `ledgerRepositoryContract`, `runContractKit`.

**Frontier stubs / TODOs:** [F5: Authoritative claims ledger](frontier/claims-ledger.md) (10 markers).

### @bark/lifecycle

**Purpose:** Launch lifecycle facts, declarative transitions, append-only event logs and fail-closed reconciliation stubs.

**Status:** code written; tests passing

**Public API:**

- `@bark/lifecycle` ([src/index.ts](../packages/lifecycle/src/index.ts))
  - Declared: `LIFECYCLE_SCHEMA_VERSION`.
  - From [src/states.ts](../packages/lifecycle/src/states.ts): `AmountReceipt`, `LAUNCH_STAGES`, `LIFECYCLE_STATES`, `LaunchStage`, `LifecycleState`, `LifecycleStepRecord`, `OwnershipRecord`, `REVIEW_ACTIONS`, `ReviewAction`, `TERMINAL_STATES`, `TransferReceipts`.
  - From [src/events.ts](../packages/lifecycle/src/events.ts): `EVIDENCE_PURPOSES`, `EvidencePurpose`, `LIFECYCLE_EVENT_TYPES`, `LifecycleEvent`, `LifecycleEventOf`, `LifecycleEventType`, `LifecycleEvidenceReference`, `LoggedLifecycleEvent`.
  - From [src/table.ts](../packages/lifecycle/src/table.ts): `GuardName`, `LifecycleTransition`, `TRANSITION_TABLE`.
  - From [src/log.ts](../packages/lifecycle/src/log.ts): `FileEventLog`, `InMemoryEventLog`, `LifecycleClock`, `LifecycleEventLog`, `LifecycleLogError`, `LifecycleTimeline`, `LifecycleTimelineEntry`, `lifecycleEventId`, `summarizeLifecycleTimeline`.
  - From [src/guards.ts](../packages/lifecycle/src/guards.ts): `GUARDS`, `GuardContext`, `GuardDenial`, `LifecycleGuard`, `deny`.
  - From [src/transition.ts](../packages/lifecycle/src/transition.ts): `TransitionExplanation`, `TransitionInput`, `TransitionRefusal`, `canTransition`, `evaluateTransitionGuard`, `explainTransition`.
  - From [src/reconciliation.ts](../packages/lifecycle/src/reconciliation.ts): `NotImplementedError`, `ReconciliationExplanation`, `ReconciliationGap`, `ReconciliationInput`, `ReconciliationRecord`, `ReconciliationVerdict`, `explainReconciliation`, `reconcile`.
  - From [src/bridge-progress.ts](../packages/lifecycle/src/bridge-progress.ts): `BridgeAmount`, `BridgeAsset`, `BridgeCommitment`, `BridgeConflict`, `BridgeExpiryReading`, `BridgeMismatch`, `BridgeNetwork`, `BridgeObservations`, `BridgePayment`, `BridgePaymentReading`, `BridgeProvider`, `BridgeReason`, `BridgeStatus`, `BridgeStep`, `BridgeStepStatus`, `BridgeTimeline`, `BridgeTimelineStep`, `BridgeTransfer`, `BridgeTransferIdentity`, `bridgeTransferTimeline`.
  - From [src/launch-graduation-lifecycle.ts](../packages/lifecycle/src/launch-graduation-lifecycle.ts): `AdmittedLaunchVenue`, `LAUNCH_READING_MAX_AGE_MS`, `LaunchChainEvent`, `LaunchChainEventKind`, `LaunchChainEventOf`, `LaunchCurveReading`, `LaunchEventGap`, `LaunchEventResult`, `LaunchGraduationLifecycle`, `LaunchGraduationOptions`, `LaunchMarket`, `LaunchMigration`, `LaunchNetwork`, `LaunchPhase`, `LaunchPhaseRequest`, `LaunchPhaseView`, `LaunchPoolReading`, `LaunchReadingVerdict`, `LaunchTradingPhase`, `LaunchTradingStatus`, `LaunchVenue`, `LaunchVenueAddress`, `createLaunchGraduationLifecycle`, `viewLaunchPhase`.
  - From [src/devnet-transport-states.ts](../packages/lifecycle/src/devnet-transport-states.ts): `DEVNET_TRANSPORT_MAX_AGE_MS`, `DevnetTransportReason`, `DevnetTransportRecord`, `DevnetTransportRequest`, `DevnetTransportStatus`, `DevnetTransportView`, `viewDevnetTransport`.
  - From [src/policy.ts](../packages/lifecycle/src/policy.ts): `LifecyclePolicyConfig`, `LifecyclePolicyError`, `ProviderTimingPolicy`, `StepTimeoutPolicy`, `loadLifecyclePolicy`, `parseLifecyclePolicy`, `providerTimingPolicy`.
  - From [src/provider.ts](../packages/lifecycle/src/provider.ts): `MockProviderAdapter`, `ProviderAdapter`, `ProviderDraft`, `ProviderDraftRequest`, `ProviderObservation`, `UnsignedProviderPlan`.
- `@bark/lifecycle/harness` ([src/harness.ts](../packages/lifecycle/src/harness.ts))
  - Declared: `LifecycleHarnessAttempt`, `LifecycleHarnessCommand`, `LifecycleHarnessFactory`, `LifecycleHarnessFixture`, `LifecycleHarnessObservation`, `LifecycleHarnessSession`, `LifecycleHarnessVerdict`, `runLifecycleProperties`.
- `@bark/lifecycle/test-kit` ([test-kit/index.ts](../packages/lifecycle/test-kit/index.ts))
  - Declared: `ContractKitImplementation`, `ContractKitResult`, `LifecycleRepositoryAdapter`, `lifecycleRepositoryContract`, `runContractKit`.

**Frontier stubs / TODOs:** [F4: Reconciliation and lifecycle guards](frontier/reconciliation.md) (20 markers); [F6: On-chain integration and transaction building](frontier/meteora-raydium-transactions.md) (5 markers).

### @bark/market

**Purpose:** Read-only marketplace discovery, listing, evidence and route preview contracts.

**Status:** code written; tests passing

**Public API:**

- `@bark/market` ([src/index.ts](../packages/market/src/index.ts))
  - From [src/discovery.ts](../packages/market/src/discovery.ts): `LiveMarketplace`, `MarketAge`, `MarketRow`, `discoveryRows`, `evidenceAge`, `marketAge`, `pipelineRows`, `projectionAge`, `withSales`.
  - From [src/admission.ts](../packages/market/src/admission.ts): `AdmissionDecision`, `AdmissionPolicy`, `AdmissionReason`, `AdmissionState`, `AdmissionSubject`, `LaunchOrigin`, `barkOnlyAdmission`, `referenceCopy`.
  - From [src/listing.ts](../packages/market/src/listing.ts): `DELIST_REASONS`, `DelistReason`, `ListingAuditEntry`, `ListingConflictError`, `ListingHistory`, `ListingRecord`, `ListingService`, `ListingStatus`.
  - From [src/search.ts](../packages/market/src/search.ts): `GraduationProgressBasis`, `MARKET_SORTS`, `MarketSearchIndex`, `MarketSearchStore`, `MarketSort`, `RANKED_GRADUATION_PROGRESS_BASIS`, `RankingInputs`, `SearchDocument`, `SearchHit`, `SearchIndexSnapshot`, `SearchMatch`, `SearchResult`, `graduationProgressBasis`.
  - From [src/views.ts](../packages/market/src/views.ts): `EvidenceTools`, `EvidenceView`, `HolderAccountSnapshot`, `HolderView`, `evidenceView`, `fromProjection`, `holderView`.
  - From [src/routes.ts](../packages/market/src/routes.ts): `PreviewNetwork`, `ReadOnlyQuoteVenue`, `RouteQuotePreview`, `RouteQuoteRequest`, `RouteQuoteService`, `RouteQuoteStep`, `VenueExpiryFields`, `VenueFeeFields`, `VenueQuoteObservation`, `VenueQuoteReport`, `Watchlist`, `WatchlistStore`.
  - From [src/service.ts](../packages/market/src/service.ts): `MarketCandleQuery`, `MarketCandleResult`, `MarketChart`, `MarketDataProvider`, `MarketInputError`, `MarketOptions`, `MarketProjectInputs`, `MarketProjectPage`, `MarketQuoteView`, `MarketService`, `MarketTrade`, `SearchFieldAges`.
  - From [src/watchlist.ts](../packages/market/src/watchlist.ts): `AccountWatchlists`, `MAX_WATCHLISTS`, `MAX_WATCHLIST_NAME_LENGTH`, `MAX_WATCHLIST_TOKENS`, `PrivateWatchlistStore`, `SavedWatchlist`, `WatchlistRefusal`, `WatchlistRefusedError`.
  - From [src/watchlist-privacy.ts](../packages/market/src/watchlist-privacy.ts): `watchlistPrivacyPort`.
  - From [src/listing-workflow.ts](../packages/market/src/listing-workflow.ts): `LISTING_POLICY_PENDING`, `LISTING_REQUEST_STATES`, `LISTING_REQUEST_TRANSITIONS`, `ListingAppealOutcome`, `ListingFeePolicy`, `ListingRemovalNotice`, `ListingRequest`, `ListingRequestAppeal`, `ListingRequestAppealReview`, `ListingRequestDecision`, `ListingRequestInput`, `ListingRequestRemoval`, `ListingRequestState`, `ListingWorkflow`, `ListingWorkflowError`, `ListingWorkflowLookup`, `ListingWorkflowOptions`.
  - From [src/candles.ts](../packages/market/src/candles.ts): `DEFAULT_REORDER_WINDOW_SECONDS`, `DISPLAY_ONLY`, `MARKET_INTERVAL_SECONDS`, `MARKET_PRICE_FRACTION_DIGITS`, `MAX_MARKET_CANDLES`, `MarketDataInputError`, `MarketDataSeries`, `MarketFinality`, `MarketInterval`, `MarketObservation`, `MarketPriceRatio`, `MarketPriceRounding`, `MarketPriceStatus`, `MarketStats`, `ObservedCandle`, `isMarketInterval`.
  - From [src/trending.ts](../packages/market/src/trending.ts): `DEFAULT_TRENDING_POLICY`, `TRENDING_DISCLOSURE`, `TRENDING_FORMULA`, `TRENDING_PPM`, `TrendingBasis`, `TrendingComponents`, `TrendingCurrentWindow`, `TrendingEntry`, `TrendingExclusion`, `TrendingExclusionReason`, `TrendingInputError`, `TrendingList`, `TrendingPolicy`, `TrendingScore`, `TrendingTokenStats`, `TrendingVolumeWindow`, `TrendingWeights`, `rankTrending`, `scoreTrendingToken`.
  - From [src/alert-observations.ts](../packages/market/src/alert-observations.ts): `MarketAlertRead`, `capturedAlertSourceId`.
  - From [src/listing-report.ts](../packages/market/src/listing-report.ts): `ADMISSION_REASONS`, `LISTING_ANOMALY_CODES`, `LISTING_ORIGINS`, `LISTING_STATUSES`, `ListingAnomaly`, `ListingAnomalyCode`, `ListingAuditSummary`, `ListingHistoryAudit`, `ListingOrigin`, `ListingTransitionSummary`, `ListingUnrecognizedCounts`, `summarizeListingHistory`, `summarizeListingRecords`.
  - From [src/market-sell-listings.ts](../packages/market/src/market-sell-listings.ts): `AvailableSellListing`, `MAX_SELL_LISTINGS`, `MAX_SELL_LISTING_SECONDS`, `MAX_SHOWN_OFFERS`, `SELL_LISTING_NOTICE`, `SELL_LISTING_NOT_CHECKED`, `SELL_LISTING_STATUSES`, `SaleAvailability`, `SellListing`, `SellListingBasis`, `SellListingDraft`, `SellListingField`, `SellListingNetwork`, `SellListingOffer`, `SellListingOptions`, `SellListingPreparation`, `SellListingPrice`, `SellListingProblem`, `SellListingProblemCode`, `SellListingRequest`, `SellListingService`, `SellListingSnapshot`, `SellListingStatus`, `SellListingTerms`, `SellListingUnavailableReason`, `SellerListing`, `SellerListingPage`, `SellerListingQuery`, `SellerListings`, `UnavailableSellListing`, `listingOf`, `ownValue`.
  - From [src/market-live-listing-fills.ts](../packages/market/src/market-live-listing-fills.ts): `MAX_HELD_LISTING_EVENTS`, `SellListingEvent`, `SellListingNotice`, `SellListingObservation`, `SellListingsCaughtUp`.
- `@bark/market/test-kit` ([test-kit/index.ts](../packages/market/test-kit/index.ts))
  - Declared: `legacyWatchlistRepositoryContract`, `listingRepositoryContract`, `privateWatchlistRepositoryContract`, `searchRepositoryContract`.

**Frontier stubs / TODOs:** [F14: Compliance-sensitive features](frontier/compliance.md) (1 marker).

### @bark/market-intel

**Purpose:** Explainable market-intelligence primitives: holder concentration, wallet clustering, bundle detection, developer history and risk scoring.

**Status:** code written; tests passing

**Public API:**

- `@bark/market-intel` ([src/index.ts](../packages/market-intel/src/index.ts))
  - From [src/bundles.ts](../packages/market-intel/src/bundles.ts): `Bundle`, `BundleConfidence`, `BundleOptions`, `BundleReport`, `ServiceFunding`, `WalletBuy`, `detectBundles`.
  - From [src/clusters.ts](../packages/market-intel/src/clusters.ts): `FunderLabel`, `FundingEdge`, `SHARED_FUNDER_KINDS`, `SharedFunder`, `SharedFunderKind`, `WalletCluster`, `WalletClusterer`, `WalletClustererOptions`, `sharedFunders`.
  - From [src/dev.ts](../packages/market-intel/src/dev.ts): `DevHistoryError`, `DevProfile`, `DevProfileOptions`, `LaunchRecord`, `buildDevProfile`, `isCollapsed`.
  - From [src/holders.ts](../packages/market-intel/src/holders.ts): `ConcentrationOptions`, `ConcentrationReport`, `HolderBalance`, `HolderIdentity`, `HolderIdentityScope`, `HolderShare`, `analyseConcentration`, `assertHolderConservation`, `giniCoefficient`, `herfindahlIndex`, `holderIdentityScope`, `parseHolderAmount`.
  - From [src/metrics.ts](../packages/market-intel/src/metrics.ts): `MetricEvent`, `QuoteMetrics`, `TokenMetrics`, `TokenMetricsFold`, `deriveTokenMetrics`.
  - From [src/lookalike.ts](../packages/market-intel/src/lookalike.ts): `LookalikeMatch`, `LookalikeOptions`, `TokenFingerprint`, `compareFingerprints`, `editDistance`, `findLookalikes`, `normalizeTokenText`.
  - From [src/risk.ts](../packages/market-intel/src/risk.ts): `RiskAssessment`, `RiskFactor`, `RiskInput`, `RiskLevel`, `assessRisk`.
  - From [src/snapshot.ts](../packages/market-intel/src/snapshot.ts): `HolderSnapshot`, `LargestAccount`, `buildHolderSnapshot`, `toHolderBalances`.
  - From [src/full-holders.ts](../packages/market-intel/src/full-holders.ts): `FullHolderSet`, `SPL_TOKEN_PROGRAM_ID`, `TOKEN_2022_PROGRAM_ID`, `TokenHolder`, `aggregateTokenAccounts`, `fetchFullHolders`.
  - From [src/origin.ts](../packages/market-intel/src/origin.ts): `OriginPage`, `OriginResult`, `OriginWalk`, `findOriginPrograms`, `programIdsFromParsedTransaction`, `walkSignatureHistory`.
  - From [src/sentiment.ts](../packages/market-intel/src/sentiment.ts): `AggregateOptions`, `PostScore`, `SentimentPost`, `SentimentSummary`, `aggregateSentiment`, `scorePost`.
  - From [src/programs.ts](../packages/market-intel/src/programs.ts): `LabelledProgram`, `PROGRAM_LABELS`, `ProgramLabel`, `labelProgram`, `labelPrograms`.
  - From [src/belief-sentiment.ts](../packages/market-intel/src/belief-sentiment.ts): `BeliefSplit`, `beliefSplit`.
  - From [src/sentiment-ingest.ts](../packages/market-intel/src/sentiment-ingest.ts): `PostIngestResult`, `parseSentimentPosts`.
  - From [src/quote-assets.ts](../packages/market-intel/src/quote-assets.ts): `PoolNameParts`, `isStockTicker`, `parsePoolName`.
  - From [src/snipers.ts](../packages/market-intel/src/snipers.ts): `CappedList`, `CreationObservation`, `EarlyBuyObservation`, `EarlyBuyerClusterFact`, `EarlyBuyerClusterOptions`, `EarlyBuyerClusterReport`, `EarlyBuyerClusterSummary`, `EarlyBuyerGroup`, `EarlySlotBuyer`, `EarlySlotCoverage`, `EarlySlotInput`, `EarlySlotOptions`, `EarlySlotReport`, `EarlySlotTotals`, `EarlySlotWindow`, `MAX_LISTED_CLUSTER_WALLETS`, `SniperEvidence`, `SupplyShare`, `findEarlySlotBuyers`, `summarizeEarlyBuyerClusters`.
  - From [src/wash-trades.ts](../packages/market-intel/src/wash-trades.ts): `RoundTrip`, `RoundTripLeg`, `RoundTripRelation`, `WashFinding`, `WashTradeLeg`, `WashTradeOptions`, `WashTradeReport`, `WashVolume`, `detectWashTrades`.
  - From [src/dev-flow.ts](../packages/market-intel/src/dev-flow.ts): `DevFlowError`, `DevFlowInput`, `DevFlowOptions`, `DevFlowPoint`, `DevFlowReport`, `DevFlowSet`, `DevFlowTransfer`, `DevOutflow`, `DevWallet`, `DevWalletCoverage`, `DevWalletFlow`, `FlowAmounts`, `FlowAsset`, `FlowSums`, `NetStatus`, `RecipientAge`, `RecipientAgeObservation`, `RecipientClass`, `analyseDevFlow`, `classifyRecipient`.
  - From [src/holder-churn.ts](../packages/market-intel/src/holder-churn.ts): `HolderChurn`, `HolderChurnEntry`, `HolderChurnOptions`, `HolderChurnReport`, `HolderChurnStatus`, `HolderChurnUnavailable`, `HolderChurnWindow`, `HolderCoverage`, `HolderObservation`, `analyseHolderChurn`, `holderObservationFromFullHolders`, `holderObservationFromSnapshot`.
  - From [src/whale-moves.ts](../packages/market-intel/src/whale-moves.ts): `CounterpartyKind`, `CounterpartySummary`, `UnresolvedHolder`, `UnresolvedReason`, `WhaleCounterparty`, `WhaleFinding`, `WhaleMove`, `WhaleMoveOptions`, `WhaleMoveReport`, `WhaleSnapshot`, `WhaleTransfer`, `detectWhaleMoves`.
  - From [src/liquidity-depth.ts](../packages/market-intel/src/liquidity-depth.ts): `ConstantProductReserves`, `DEFAULT_DEPTH_LIMITS_BPS`, `DepthLevel`, `LiquidityDepthEvidence`, `LiquidityDepthOptions`, `LiquidityDepthReport`, `LiquidityDepthUnavailableReason`, `LiquidityDepthUnknownReason`, `POOL_CURVE_KINDS`, `PoolCurveKind`, `PoolReserveObservation`, `STANDARD_SOL_SIZES`, `SizeImpact`, `SizeImpacts`, `TradeImpact`, `analyseLiquidityDepth`.
  - From [src/volume-profile.ts](../packages/market-intel/src/volume-profile.ts): `MAX_VOLUME_PROFILE_BINS`, `VolumeProfile`, `VolumeProfileBin`, `VolumeProfileCoverage`, `VolumeProfileHistogram`, `VolumeProfileOptions`, `VolumeProfilePointOfControl`, `VolumeProfilePrice`, `VolumeProfileSplit`, `VolumeProfileStatus`, `VolumeProfileUnavailable`, `VolumeProfileWindow`, `buildVolumeProfile`.
  - From [src/risk-explain.ts](../packages/market-intel/src/risk-explain.ts): `RISK_COMPONENTS`, `RISK_EXPLANATION_KEYS`, `RiskComponent`, `RiskComponentExplanation`, `RiskEvidenceStatus`, `RiskEvidenceValue`, `RiskExplainOptions`, `RiskExplanation`, `RiskExplanationKey`, `RiskMessage`, `RiskMessageParams`, `explainRisk`.
  - From [src/authority-flags.ts](../packages/market-intel/src/authority-flags.ts): `AUTHORITY_FLAG_IDS`, `AddressSlot`, `AuthorityFacts`, `AuthorityFlag`, `AuthorityFlagId`, `AuthorityFlagReport`, `FLAG_REASON_TEXT`, `Fact`, `FactSource`, `FactUnavailableReason`, `FactUnknownReason`, `FlagReading`, `FlagReason`, `FlagStatus`, `ScheduledTransferFee`, `SourcedAuthorityFacts`, `TransferFeeFacts`, `TransferFeeRate`, `TransferHookFacts`, `assessAuthorityFlags`.
  - From [src/mint-facts-read.ts](../packages/market-intel/src/mint-facts-read.ts): `MintFactsReadOptions`, `readMintFacts`.
  - From [src/gate-token-transfer-risk.ts](../packages/market-intel/src/gate-token-transfer-risk.ts): `TOKEN_TRANSFER_LAUNCH_GATE`, `TokenAccountFacts`, `TokenTransferCheck`, `TokenTransferCheckId`, `TokenTransferReadOptions`, `TokenTransferRisk`, `TokenTransferStatus`, `readTokenTransferRisk`, `tokenTransferStatusOf`.

**Frontier stubs / TODOs:** [F16: Money-moving audit remediation](audit/FIX-STATUS.md) (1 marker).

### @bark/messaging

**Purpose:** Private pull-only project rooms, gated channels, message requests and auditable DMs.

**Status:** code written; tests passing

**Public API:**

- `@bark/messaging` ([src/index.ts](../packages/messaging/src/index.ts))
  - From [src/gates.ts](../packages/messaging/src/gates.ts): `Eligibility`, `GateConfig`, `GatePorts`, `HolderSnapshotBinding`, `RoomGate`, `evaluateGate`, `requireRoomCompliance`, `validateGateConfig`.
  - From `@bark/support`: `assertNoSecrets`.
  - From [src/types.ts](../packages/messaging/src/types.ts): `ChannelDigest`, `ChannelDigestAuthor`, `ChannelDigestWindow`, `Conversation`, `ConversationSummary`, `Membership`, `MembershipState`, `Message`, `MessageEvent`, `MessageModerationPort`, `MessageRequest`, `MessageScope`, `MessageState`, `MessageTarget`, `MessagingOptions`, `MessagingPageOptions`, `MessagingRecord`, `RequestState`, `Room`, `RoomInput`.
  - From [src/service.ts](../packages/messaging/src/service.ts): `MessagingConflict`, `MessagingDenied`, `MessagingInputError`, `MessagingRateLimited`, `MessagingService`, `messagingPageScope`.
  - From [src/moderation.ts](../packages/messaging/src/moderation.ts): `MessageModerationAction`, `MessageModerationDenied`, `MessageModerationRecord`, `MessageModerationService`, `MessageModerationState`, `MessageReport`.
  - From [src/backend.ts](../packages/messaging/src/backend.ts): `MessagingBackend`, `MessagingBackendOptions`, `MessagingJournalPaths`, `messagingReleaseStatus`.
  - From [src/bridge-recovery-notice.ts](../packages/messaging/src/bridge-recovery-notice.ts): `bridgeRecoveryNotice`.
  - Types only from [src/bridge-recovery-notice.ts](../packages/messaging/src/bridge-recovery-notice.ts): `BridgeRecovery`, `BridgeRecoveryControl`, `BridgeRecoveryNotice`, `BridgeRecoveryNoticeProblem`, `BridgeRecoveryNoticeRequest`, `BridgeRecoveryReading`, `BridgeRecoveryTimeline`.
  - Types only from [src/messaging-bridge-refund-deadline.ts](../packages/messaging/src/messaging-bridge-refund-deadline.ts): `BridgeRefundDeadline`.
- `@bark/messaging/test-kit` ([test-kit/index.ts](../packages/messaging/test-kit/index.ts))
  - Declared: `messagingModerationRepositoryContract`, `messagingRepositoryContract`, `repositoryClock`.

**Frontier stubs / TODOs:** [F14: Compliance-sensitive features](frontier/compliance.md) (2 markers).

### @bark/notify

**Purpose:** Synthetic event-to-notification rules, private inbox and disabled delivery outbox.

**Status:** code written; tests passing

**Public API:**

- `@bark/notify` ([src/index.ts](../packages/notify/src/index.ts))
  - From [src/types.ts](../packages/notify/src/types.ts): `ExternalChannel`, `InboxItem`, `NOTIFICATION_CATEGORIES`, `NOTIFICATION_CHANNELS`, `NotificationCategory`, `NotificationChannel`, `NotificationConfig`, `NotificationEvent`, `NotificationIntake`, `NotificationRule`, `ORDER_ALERT_KINDS`, `ORDER_FINAL_ALERT_KINDS`, `ORDER_NOTIFICATION_CATEGORY`, `OrderAlertEvent`, `OrderAlertKind`, `OrderFinalAlertKind`, `OrderFinalNotificationEvent`, `OrderNotificationCategory`, `OrderNotificationEvent`, `OutboxMessage`, `Preference`, `QuietHours`, `SocialBlockLookup`, `SocialShare`, `SocialShareError`, `WalletActivityAccess`.
  - From [src/preferences.ts](../packages/notify/src/preferences.ts): `nextNotificationTime`, `parseNotificationConfig`, `parsePreference`.
  - From [src/engine.ts](../packages/notify/src/engine.ts): `NOTIFICATION_RULES`, `NotificationEngine`, `notificationCategoryAllows`, `notificationReleaseStatus`.
  - From [src/preserve-read-notifications.ts](../packages/notify/src/preserve-read-notifications.ts): `LabelledNotification`, `NOTIFICATION_READ_COVERAGE`, `NotificationLoadReport`, `NotificationReadCoverage`, `NotificationReadLabel`, `NotificationReadView`, `SavedNotice`, `SavedNotificationEvent`, `SavedNotifications`, `SavedNotificationsReading`, `notificationReadView`.
  - From [src/sources.ts](../packages/notify/src/sources.ts): `ClaimAudience`, `FriendRequestLimit`, `ProjectAudience`, `ProjectionAudience`, `SocialNoticeRules`, `SocialNotificationEvent`, `SocialNotificationIntake`, `SourceAudience`, `SupportAudience`, `claimNotificationEvent`, `lifecycleNotificationEvent`, `moderationNotificationEvent`, `projectionNotificationEvent`, `socialNotificationEvent`, `socialNotificationId`, `supportNotificationEvent`.
  - From [src/order-sources.ts](../packages/notify/src/order-sources.ts): `ORDER_ALERT_COPY`, `ORDER_ALERT_TEST_LABEL`, `ORDER_FINAL_ALERT_COPY`, `OrderAlertSource`, `OrderAlertText`, `OrderAlertThread`, `OrderAlertThreadWithFinal`, `OrderFinalAlertSource`, `OrderOwnerBinding`, `latestOrderAlerts`, `latestOrderAlertsWithFinal`, `orderAlertHref`, `orderAlertText`, `orderAttemptClosableEvent`, `orderFinalEvent`, `orderOutcomeUnknownEvent`.
  - From [src/delivery.ts](../packages/notify/src/delivery.ts): `DeliveryEnvelope`, `DeliveryResult`, `EXTERNAL_DELIVERY`, `EmailAdapter`, `ExternalChannelAdapter`, `PushAdapter`, `WebhookAdapter`, `previewWebhookDestination`.
  - From [src/order-routing-preview.ts](../packages/notify/src/order-routing-preview.ts): `OrderChannelRoute`, `OrderChannelSkip`, `OrderFinalRoutingPreview`, `OrderRoutingDeferral`, `OrderRoutingPreference`, `OrderRoutingRefusal`, `OrderRoutingSettings`, `previewOrderFinalRouting`.
  - From [src/market-trade-preview.ts](../packages/notify/src/market-trade-preview.ts): `MARKET_TRADE_NOTICE_COPY`, `MarketTradeChannelRoute`, `MarketTradeNoticePreview`, `MarketTradeNoticeText`, `MarketTradeQuote`, `MarketTradeQuoteRefusal`, `MarketTradeRefusal`, `MarketTradeSide`, `MarketTradeTicket`, `MarketTradeTicketRefusal`, `previewMarketTradeNotice`.
  - From [src/market-trade-receipt-preview.ts](../packages/notify/src/market-trade-receipt-preview.ts): `MARKET_TRADE_RECEIPT_COPY`, `MarketTradeAmount`, `MarketTradeOutcome`, `MarketTradeReceipt`, `MarketTradeReceiptNotice`, `MarketTradeReceiptNoticePreview`, `MarketTradeReceiptRefusal`, `MarketTradeReceiptTicket`, `previewMarketTradeReceiptNotice`.
  - From [src/market-alert-cycle.ts](../packages/notify/src/market-alert-cycle.ts): `MAX_CYCLE_BUCKETS`, `MarketAlertBucket`, `MarketAlertCycle`, `MarketAlertCycleInput`, `MarketAlertObserver`, `MarketCycleAlert`, `runMarketAlertCycle`.

**Frontier stubs / TODOs:** [F14: Compliance-sensitive features](frontier/compliance.md) (7 markers).

### @bark/orderentry

**Purpose:** Order entry state machine: quote freshness, cost preview and signing guards.

**Status:** code written; tests passing

**Public API:**

- `@bark/orderentry` ([src/index.ts](../packages/orderentry/src/index.ts))
  - From [src/entry.ts](../packages/orderentry/src/entry.ts): `EntryStatus`, `MarketBuyPreview`, `MarketBuyQuote`, `MarketBuyReview`, `MarketBuyTicket`, `OrderEntry`, `OrderEntryError`, `Preview`, `Quote`, `preview`.
  - From [src/fee-preview.ts](../packages/orderentry/src/fee-preview.ts): `AssetUnits`, `CostAmount`, `CostStatus`, `FeePreview`, `FeePreviewError`, `FeePreviewInput`, `FeePreviewRefusal`, `FeePreviewRow`, `FeePreviewTotal`, `MissingCost`, `VenueFeeInput`, `feePreview`.
  - From [src/hyperliquid-order-preview.ts](../packages/orderentry/src/hyperliquid-order-preview.ts): `HYPERLIQUID_PREVIEW_CONFIG`, `HyperliquidFeeEstimate`, `HyperliquidFeeRates`, `HyperliquidMarkQuote`, `HyperliquidOrderDraft`, `HyperliquidOrderPreview`, `HyperliquidOrderSide`, `HyperliquidPreviewConfig`, `HyperliquidPreviewError`, `HyperliquidPreviewRefusal`, `describeHyperliquidPreview`, `isHyperliquidPreviewFresh`, `previewHyperliquidOrder`.
  - From [src/marketplace-order-session.ts](../packages/orderentry/src/marketplace-order-session.ts): `MarketplaceOrderAttempt`, `MarketplaceOrderConfirmation`, `MarketplaceOrderInput`, `MarketplaceOrderPorts`, `MarketplaceOrderSession`, `MarketplaceOrderView`, `MarketplaceSellTicket`, `openMarketplaceOrder`, `resumeMarketplaceOrder`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/orders

**Purpose:** Conditional orders: trigger evaluation for price, event, time and trailing stops.

**Status:** code written; tests passing

**Public API:**

- `@bark/orders` ([src/index.ts](../packages/orders/src/index.ts))
  - From [src/orders.ts](../packages/orders/src/orders.ts): `Decision`, `Evaluation`, `Market`, `Order`, `OrderError`, `OrderSettings`, `OrderStatus`, `Side`, `TrailingState`, `Trigger`, `evaluate`, `evaluateTrailing`, `usablePrice`, `validateOrder`.
  - From [src/keeper.ts](../packages/orders/src/keeper.ts): `KeeperState`, `TickResult`, `emptyState`, `tick`.
  - From [src/order-summary.ts](../packages/orders/src/order-summary.ts): `OrderBatchResult`, `OrderBatchSettings`, `OrderBatchSummary`, `OrderWaitCause`, `summarizeOrderBatch`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/paper

**Purpose:** Isolated paper accounts, append-only simulated receipts and disclosed reference analytics.

**Status:** code written; tests passing

**Public API:**

- `@bark/paper` ([src/index.ts](../packages/paper/src/index.ts))
  - Declared: `PAPER_MODE`.
  - From [src/types.ts](../packages/paper/src/types.ts): `PAPER_QUOTE_ASSET`, `PaperAccount`, `PaperAccountId`, `PaperFill`, `PaperFillId`, `PaperLifetimeObservation`, `PaperObservation`, `PaperOrder`, `PaperOrderId`, `PaperPerformance`, `PaperPosition`, `PaperReceiptId`, `PaperReportingObservation`, `PaperResult`, `PaperWeightedAveragePosition`, `ReturnRatio`, `SimulatedResultsDisclosure`, `referenceDisclosure`.
  - From [src/config.ts](../packages/paper/src/config.ts): `PaperConfig`, `PaperConfigError`, `PaperRankThreshold`, `loadPaperConfig`, `parsePaperConfig`.
  - From [src/ledger.ts](../packages/paper/src/ledger.ts): `PaperBalanceSnapshot`, `PaperLedger`, `PaperLedgerError`, `PaperLedgerErrorCode`, `PaperLedgerSnapshot`, `PaperReceipt`, `PaperRefillDenial`.
  - From [src/simulator.ts](../packages/paper/src/simulator.ts): `CalibratedSimulator`, `CalibrationSource`, `FillRejectionReason`, `FillSimulator`, `NotImplementedError`, `PAPER_QUOTE_MAX_LEAD_MS`, `PAPER_QUOTE_MAX_ORDER_LAG_MS`, `PaperQuote`, `PaperQuoteInput`, `ReferenceSimulator`, `SimulationResult`.
  - From [src/performance.ts](../packages/paper/src/performance.ts): `PaperExtendedAnalytics`, `PaperExternalFlow`, `PaperMark`, `PaperPerformanceInput`, `PaperPnlReader`, `paperPerformance`.
  - From [src/rank.ts](../packages/paper/src/rank.ts): `Leaderboard`, `LeaderboardResult`, `PaperPublicRules`, `PaperRankResult`, `UnassignedLeaderboard`, `paperRank`.
  - From [src/records.ts](../packages/paper/src/records.ts): `PAPER_HYPERLIQUID_PREVIEW_LIMIT`, `PAPER_RECORD_SIMULATOR`, `PaperAccountArchive`, `PaperAccountReset`, `PaperLeaderboardPrivateAccount`, `PaperOrderHistoryPage`, `PaperOrderIntent`, `PaperOrderRecord`, `PaperOrderStatus`, `PaperOrderTransition`, `PaperRecords`, `PaperRecordsError`, `PaperRecordsErrorCode`.
  - From [src/record-reporting.ts](../packages/paper/src/record-reporting.ts): `PaperCompetitionPort`, `PaperCompetitionResult`, `PaperExportFormat`, `PaperRecordExport`, `PaperRecordsPerformance`, `PaperRecordsPerformanceInput`, `UnavailablePaperCompetitions`, `exportPaperRecords`, `paperRecordsPerformance`.
  - From [src/leaderboard.ts](../packages/paper/src/leaderboard.ts): `PaperLeaderboardModerationFlag`, `PaperLeaderboardPeriod`, `PaperLeaderboardResult`, `PaperLeaderboardRow`, `SyntheticPaperLeaderboard`, `SyntheticPaperLeaderboardOptions`.
  - From [src/slippage.ts](../packages/paper/src/slippage.ts): `CONSTANT_PRODUCT_IMPACT_MODEL`, `ConstantProductImpactDisclosure`, `ConstantProductImpactRecord`, `ConstantProductPaperFill`, `ConstantProductRejectionReason`, `ConstantProductReserves`, `ConstantProductReservesInput`, `ConstantProductSimulationResult`, `constantProductDisclosure`, `constantProductQuoteUnits`, `simulateConstantProductFill`.
  - From [src/trigger-orders.ts](../packages/paper/src/trigger-orders.ts): `PAPER_TRIGGER_BARK_FEE_BPS`, `PaperPriceObservation`, `PaperPricePoint`, `PaperTrigger`, `PaperTriggerCoverage`, `PaperTriggerEvaluation`, `PaperTriggerOrder`, `PaperTriggerPolicy`, `PaperTriggerReceipt`, `PaperTriggerRefusal`, `evaluatePaperTrigger`.
  - From [src/hl-order-preview.ts](../packages/paper/src/hl-order-preview.ts): `PaperHyperliquidFee`, `PaperHyperliquidMissing`, `PaperHyperliquidPreview`, `PaperHyperliquidPreviewError`, `PaperHyperliquidPreviewId`, `PaperHyperliquidPreviewRecord`, `PaperHyperliquidPreviewRefusal`, `PaperHyperliquidPreviewRequest`, `createPaperHyperliquidPreview`.
  - From [src/simulated-bridge-choice.ts](../packages/paper/src/simulated-bridge-choice.ts): `PAPER_BRIDGE_NATIVE`, `PAPER_BRIDGE_OUTCOMES`, `PAPER_BRIDGE_PROVIDERS`, `PAPER_BRIDGE_QUOTE_MAX_AGE_MS`, `PaperBridgeError`, `comparePaperBridges`.
  - Types only from [src/simulated-bridge-choice.ts](../packages/paper/src/simulated-bridge-choice.ts): `PaperBridgeAnswer`, `PaperBridgeAsset`, `PaperBridgeBalance`, `PaperBridgeChoice`, `PaperBridgeComparison`, `PaperBridgeCosts`, `PaperBridgeDlnResult`, `PaperBridgeFigure`, `PaperBridgeHolding`, `PaperBridgeKnownStatus`, `PaperBridgeMayanResult`, `PaperBridgeMovement`, `PaperBridgeNetwork`, `PaperBridgeOffer`, `PaperBridgeOfferReason`, `PaperBridgeOfferStatus`, `PaperBridgeOpening`, `PaperBridgeOutcome`, `PaperBridgeProvider`, `PaperBridgeQuotes`, `PaperBridgeRefund`, `PaperBridgeRefusal`, `PaperBridgeRequest`, `PaperBridgeStatus`, `PaperBridgeTerms`, `PaperBridgeTransfer`, `PaperBridgeTransferId`, `PaperBridgeTransition`.
- `@bark/paper/test-kit` ([test-kit/index.ts](../packages/paper/test-kit/index.ts))
  - Declared: `LedgerRecords`, `paperRepositoryContract`.

**Frontier stubs / TODOs:** [F14: Compliance-sensitive features](frontier/compliance.md) (4 markers); [F15: Small boundary items](frontier/README.md#f15-small-boundary-items) (6 markers).

### @bark/pnl

**Purpose:** FIFO cost basis: realized and unrealized PnL from fills, in integer quote units.

**Status:** code written; tests passing

**Public API:**

- `@bark/pnl` ([src/index.ts](../packages/pnl/src/index.ts))
  - From [src/pnl.ts](../packages/pnl/src/pnl.ts): `Fill`, `IncrementalFifo`, `Lot`, `PnlError`, `Portfolio`, `Position`, `Valuation`, `computePosition`, `portfolio`, `valuePosition`.
  - From [src/fills.ts](../packages/pnl/src/fills.ts): `ExtractionResult`, `TradeEventLike`, `fillsFromEvents`.
  - From [src/leaderboard.ts](../packages/pnl/src/leaderboard.ts): `LeaderboardOptions`, `WalletRank`, `walletLeaderboard`.
  - From [src/card.ts](../packages/pnl/src/card.ts): `PnlCardOptions`, `renderPnlCard`.
  - From [src/reporting-cost.ts](../packages/pnl/src/reporting-cost.ts): `OpenLot`, `Rational`, `ReportingFill`, `ReportingResult`, `ReportingRounding`, `RoundTrip`, `RoundTripPosition`, `WeightedAveragePosition`, `roundReportingRatio`, `roundTrips`, `weightedAverageCost`.
  - From [src/xirr.ts](../packages/pnl/src/xirr.ts): `XirrCashflow`, `XirrResult`, `XirrUnavailableReason`, `xirr`.
  - From [src/fee-breakdown.ts](../packages/pnl/src/fee-breakdown.ts): `BARK_FEE_BPS`, `BarkFee`, `FeeAmount`, `FeeFill`, `FeeSummary`, `FeeTotal`, `FeeWindow`, `FillFeeBreakdown`, `FillFees`, `PeriodFees`, `PositionFees`, `VenueFeeTotal`, `fillFeeBreakdown`, `periodFees`, `positionFees`.
  - From [src/period.ts](../packages/pnl/src/period.ts): `MAX_PNL_PERIODS`, `MAX_PNL_PERIOD_TIME`, `PnlPeriod`, `PnlPeriodOptions`, `PnlPeriodReport`, `PnlPeriodUnit`, `realizedPnlByPeriod`.
  - From [src/drawdown.ts](../packages/pnl/src/drawdown.ts): `DrawdownBps`, `DrawdownEpisode`, `DrawdownInputCode`, `DrawdownInputError`, `DrawdownRecovery`, `DrawdownReport`, `EquityPoint`, `MaxRelativeDrawdown`, `drawdownStats`.
  - From [src/portfolio-summary.ts](../packages/pnl/src/portfolio-summary.ts): `NetRealizedAfterFees`, `PnlPeriodResult`, `PortfolioDrawdownSummary`, `PortfolioRealizedSummary`, `PortfolioRiskInput`, `PortfolioRiskInputCode`, `PortfolioRiskInputError`, `PortfolioRiskSnapshot`, `computePortfolioRiskSnapshot`.
  - From [src/hyperliquid-positions.ts](../packages/pnl/src/hyperliquid-positions.ts): `HyperliquidFigure`, `HyperliquidLeverageFigure`, `HyperliquidMarkFigure`, `HyperliquidMarkProblem`, `HyperliquidPositionMark`, `HyperliquidPositionView`, `HyperliquidPositionsSnapshot`, `HyperliquidPositionsView`, `HyperliquidTimeProblem`, `hyperliquidPositionsView`.
  - Types only from [src/hl-position-funding.ts](../packages/pnl/src/hl-position-funding.ts): `HyperliquidPositionFunding`, `HyperliquidPositionFundingProblem`.
  - From [src/hl-fills-funding.ts](../packages/pnl/src/hl-fills-funding.ts): `HyperliquidAccountHistory`, `HyperliquidAccountHistoryOptions`, `HyperliquidAccountReader`, `HyperliquidAccountRequest`, `HyperliquidCoinResult`, `HyperliquidFill`, `HyperliquidFundingPayment`, `HyperliquidHistoryPart`, `HyperliquidHistoryProblem`, `HyperliquidHistoryTotal`, `HyperliquidOpenOrder`, `hyperliquidAccountHistory`.
  - From [src/hl-live-account-portfolio.ts](../packages/pnl/src/hl-live-account-portfolio.ts): `HyperliquidAccountPortfolio`, `HyperliquidAccountPortfolioOptions`, `HyperliquidAccountPortfolioSession`, `HyperliquidCollateral`, `HyperliquidDexAccount`, `HyperliquidMarginFigure`, `HyperliquidPortfolioPart`, `HyperliquidPortfolioPosition`, `HyperliquidPortfolioProblem`, `HyperliquidPortfolioReader`, `HyperliquidPortfolioRequest`, `HyperliquidPortfolioStatus`, `HyperliquidPortfolioView`, `HyperliquidSpotBalance`, `createHyperliquidAccountPortfolio`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/project

**Purpose:** Launchpad project domain, structural validation and append-only repositories.

**Status:** code written; tests passing

**Public API:**

- `@bark/project` ([src/index.ts](../packages/project/src/index.ts))
  - From [src/types.ts](../packages/project/src/types.ts): `Account`, `AccountId`, `AccountReference`, `Amount`, `AssetIdentity`, `AuthorityDisclosure`, `Balance`, `BeneficiaryInstruction`, `CanonicalTokenId`, `Chain`, `Creator`, `CreatorId`, `CurvePath`, `CurveStateReference`, `DemoAccount`, `DirectPoolPath`, `EventAccount`, `Evidence`, `EvidenceReference`, `FeeDisclosure`, `FeeSheet`, `Fill`, `IdentityDisclosure`, `LPControl`, `LaunchPath`, `LayoutSettings`, `LiveAccount`, `Mode`, `Obligation`, `OptionalSection`, `Order`, `PaperAccount`, `PoolId`, `Project`, `ProjectConfiguration`, `ProjectId`, `ProviderBinding`, `QuoteAsset`, `QuoteReference`, `Receipt`, `ReceiptReference`, `RequiredDisclosure`, `RequiredDisclosures`, `SupplyConfiguration`, `TeamSchedule`, `TeamVestingPolicy`, `TemplateVersion`, `Timestamp`, `WalletAssociation`.
  - From [src/validate.ts](../packages/project/src/validate.ts): `ValidationIssue`, `quickPreset`, `validateProjectConfig`, `walletVisibility`.
  - From [src/repository.ts](../packages/project/src/repository.ts): `FileRepository`, `InMemoryRepository`, `Repository`, `RevisionReplayError`, `VersionConflictError`, `VersionedRecord`, `decodeFileRepositoryRecord`.
  - From [src/replay-project-revisions.ts](../packages/project/src/replay-project-revisions.ts): `MAX_REPLAY_REVISIONS`.
  - Types only from [src/replay-project-revisions.ts](../packages/project/src/replay-project-revisions.ts): `ReplayedRevision`, `RevisionReplayReason`.
- `@bark/project/test-kit` ([test-kit/index.ts](../packages/project/test-kit/index.ts))
  - Declared: `ProjectRepositoryAdapter`, `SyntheticRepositoryRecord`, `projectRepositoryContract`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/projection

**Purpose:** Synthetic project/discovery replay and opt-in read-only RPC observations.

**Status:** code written; tests passing

**Public API:**

- `@bark/projection` ([src/index.ts](../packages/projection/src/index.ts))
  - Types only from `@bark/project`: `CanonicalTokenId`, `EvidenceReference`, `PoolId`, `ProjectId`.
  - Types only from `@bark/lifecycle`: `LaunchStage`.
  - From [src/source.ts](../packages/projection/src/source.ts): `AccountKind`, `Commitment`, `EventSource`, `FixtureEvent`, `FixtureObservation`, `FixturePayload`, `FixtureProjectIdError`, `FixtureReplaySource`, `assertFixtureEvent`, `assertFixtureMetadata`, `isObservationTime`.
  - From [src/observations.ts](../packages/projection/src/observations.ts): `Coverage`, `Observation`, `Observed`, `observed`, `unavailable`, `unknown`.
  - From [src/accounts.ts](../packages/projection/src/accounts.ts): `AccountFact`, `AccountPayload`, `CurveFact`, `DecodedTradeFact`, `InstructionPayload`, `OtherVenueFact`, `PoolFact`, `SwapState`, `VenueDefinition`, `VenueInstructionHexError`, `VenueInstructionIdentity`, `VenueInstructionInput`, `VenueInstructionResult`, `VenueRegistry`, `createVenueRegistry`, `decodeVenueInstruction`, `migrationDestination`.
  - From [src/projection.ts](../packages/projection/src/projection.ts): `IncrementalDiscoveryProjection`, `MigrationIdentityEvidence`, `PoolIdentityEvidence`, `PoolLink`, `ProjectState`, `ProjectTrack`, `Projection`, `ProjectionRebuildReason`, `ProjectionUpdate`, `TradeFact`, `projectEvents`.
  - From [src/coverage.ts](../packages/projection/src/coverage.ts): `DataCoverage`, `StreamCoverage`, `UnknownInterval`, `prepareReplay`.
  - Types only from [src/coverage-diagnostics.ts](../packages/projection/src/coverage-diagnostics.ts): `ObservationTally`.
  - From [src/discovery.ts](../packages/projection/src/discovery.ts): `DISCOVERY_FACTS`, `DISCOVERY_SORTS`, `DiscoveryCoverageLimit`, `DiscoveryCoverageSummary`, `DiscoveryFact`, `DiscoveryGroup`, `DiscoveryPage`, `DiscoveryQuery`, `DiscoveryRow`, `DiscoveryRowCoverage`, `DiscoverySortKey`, `DiscoverySortValues`, `GroupInterpretation`, `LiveDiscoveryPage`, `LiveDiscoveryRow`, `discover`, `discoverLive`, `summarizeDiscoveryCoverage`.
  - From [src/holders.ts](../packages/projection/src/holders.ts): `CoverageFraction`, `HolderAge`, `HolderFact`, `LiveHolderAccount`, `LiveHolderFact`, `LiveUnsettledAccount`, `holderAge`, `holderFact`, `liveHolderFact`, `readTransactionBalances`.
  - From [src/policy.ts](../packages/projection/src/policy.ts): `FieldObservationPolicy`, `ProjectionPolicy`, `ProjectionReadStore`.
  - From [src/sources/rpc.ts](../packages/projection/src/sources/rpc.ts): `LiveBalanceFeed`, `LiveBalanceFeedOptions`, `LiveBalanceListener`, `RpcAccountEvent`, `RpcChainHint`, `RpcEvent`, `RpcEventSource`, `RpcEventSourceOptions`, `RpcSourceStatus`, `RpcTransactionEvent`, `RpcUnavailableInterval`, `RpcUnknownInterval`, `readBalanceRpc`.
  - Types only from [src/projection-live-balances.ts](../packages/projection/src/projection-live-balances.ts): `BalanceFailureReason`, `BalanceGap`, `BalanceReadMethod`, `LiveBalanceChain`, `LiveBalanceSnapshot`, `LiveBalanceView`, `SolBalance`, `StaleReason`, `TokenBalance`, `TokenMintFacts`, `TokenProgram`, `TradingWarning`, `TransferFeeTerms`.
  - Types only from [src/projection-live-trade-pipeline.ts](../packages/projection/src/projection-live-trade-pipeline.ts): `LiveBalanceChange`, `LiveChain`, `LiveGap`, `LiveNetwork`, `LiveObservation`, `LiveProject`, `LiveProjectTrack`, `LiveReadModel`, `LiveStreamCoverage`, `LiveTokenBalance`, `LiveTradeBatch`, `LiveTradeFact`, `LiveTradeFacts`, `LiveTradeRecord`, `LiveTransactionReading`.
  - Types only from [src/multi-market-port.ts](../packages/projection/src/multi-market-port.ts): `LiveMarketBatch`, `LiveMarketPart`, `LiveMarketPrograms`, `LiveMarketsPort`.
  - From [src/live-market-rows.ts](../packages/projection/src/live-market-rows.ts): `LiveMarketRows`, `LiveMarketTrade`, `LiveMarketplaceRow`, `liveMarketRows`.
  - From [src/pipeline.ts](../packages/projection/src/pipeline.ts): `CoverageSlotRange`, `DecoderFailureReason`, `LIVE_PROJECTION_LIMITS`, `LiveProjectionChange`, `LiveProjectionCounts`, `LiveProjectionFeed`, `LiveProjectionLimits`, `LiveProjectionOptions`, `LiveProjectionPort`, `LiveProjectionStatus`, `LiveProjectionSubscriber`, `PipelineCheckpoint`, `PipelineDiscoveryCoverageSummary`, `PipelineOptions`, `PipelineRecord`, `PipelineResult`, `PipelineState`, `PipelineStore`, `PipelineWindow`, `ProgramConfig`, `ProgramDecoder`, `ProgramRegistry`, `ProjectCoverage`, `ProjectionPipelineFeed`, `ProjectionSubscriber`, `buildPipelineReadModel`, `createProgramRegistry`, `decodePipelineEvent`, `emptyPipelineState`, `normalizePipelineRecords`, `parseProgramRegistry`, `readPipeline`, `reportPipelineCoverage`, `runPipeline`, `summarizePipelineDiscoveryCoverage`, `validatePipelineState`.
  - From [src/pipeline-store.ts](../packages/projection/src/pipeline-store.ts): `FilePipelineStore`, `PipelineStoreTelemetry`.
  - From [src/pipeline-observer.ts](../packages/projection/src/pipeline-observer.ts): `ObservedPipelineTip`, `PipelineObserver`, `PipelineObserverOptions`, `PipelineStage`, `observePipeline`.
  - From [src/indexer-adapter.ts](../packages/projection/src/indexer-adapter.ts): `EpochMilliseconds`, `FixtureTradeBinding`, `IndexedFixtureTrade`, `LiveTradeBinding`, `LiveTradeRefusal`, `LiveTradeTimes`, `UnixSeconds`, `epochMillisecondsFromUnixSeconds`, `fixtureTradeFromIndexer`, `liveTradeFromIndexer`, `liveTradeTimes`.
  - From [src/privacy-view.ts](../packages/projection/src/privacy-view.ts): `PrivacyVisibility`, `managedProjectView`, `privacySubjectActive`.
- `@bark/projection/test-kit` ([test-kit/index.ts](../packages/projection/test-kit/index.ts))
  - Declared: `MemoryPipelineRepository`, `ProjectionRepositoryAdapter`, `projectionRepositoryContract`.

**Frontier stubs / TODOs:** [F4: Reconciliation and lifecycle guards](frontier/reconciliation.md) (2 markers); [F14: Compliance-sensitive features](frontier/compliance.md) (1 marker); [F15: Small boundary items](frontier/README.md#f15-small-boundary-items) (2 markers).

### @bark/pumpfun

**Purpose:** pump.fun bonding-curve math, on-chain account and event decoders, transaction parser and launchpad integration surface.

**Status:** code written; tests passing

**Public API:**

- `@bark/pumpfun` ([src/index.ts](../packages/pumpfun/src/index.ts))
  - From [src/accounts.ts](../packages/pumpfun/src/accounts.ts): `AccountDecodeError`, `BONDING_CURVE_CURRENT_LENGTH`, `BONDING_CURVE_V1_LENGTH`, `BONDING_CURVE_V2_LENGTH`, `BondingCurveAccount`, `CurveLayout`, `GLOBAL_CURRENT_LENGTH`, `GLOBAL_LENGTH`, `GlobalConfig`, `decodeBondingCurve`, `decodeGlobalConfig`.
  - From [src/creator-vault.ts](../packages/pumpfun/src/creator-vault.ts): `CREATOR_VAULT_RENT_EXEMPT_MINIMUM`, `CREATOR_VAULT_SEED`, `CreatorVaultBalance`, `CreatorVaultRead`, `CreatorVaultReadOptions`, `deriveCreatorVaultAddress`, `readCreatorVaultBalance`.
  - From [src/curve.ts](../packages/pumpfun/src/curve.ts): `BuyQuote`, `CurveParams`, `CurveState`, `DEFAULT_CURVE_PARAMS`, `FeeBreakdown`, `SellQuote`, `completionQuoteReserves`, `feeBreakdown`, `graduationProgress`, `initialCurveState`, `invariant`, `marketCapQuote`, `maximumIn`, `minimumOut`, `quoteBuy`, `quoteBuyForTokens`, `quoteBuyWithBudget`, `quoteSell`, `splitBudget`, `spotPrice`, `spotPriceExact`, `totalCostForTokens`.
  - From [src/derive.ts](../packages/pumpfun/src/derive.ts): `deriveBondingCurveAddress`.
  - From [src/events.ts](../packages/pumpfun/src/events.ts): `CompleteEvent`, `CreateEvent`, `EventDecodeError`, `PostCompleteBuyEvent`, `PumpEvent`, `Shareholder`, `TRADE_EVENT_V1_BODY_LENGTH`, `TRADE_EVENT_V2_MIN_BODY_LENGTH`, `TradeEvent`, `TradeEventBase`, `TradeEventV1`, `TradeEventV2`, `decodeCompleteEvent`, `decodeCreateEvent`, `decodePostCompleteBuyEvent`, `decodePumpEvent`, `decodeTradeEvent`.
  - From [src/index-trades.ts](../packages/pumpfun/src/index-trades.ts): `IndexableTrade`, `TradeIndexError`, `toIndexableTrade`.
  - From [src/decode-transaction.ts](../packages/pumpfun/src/decode-transaction.ts): `DecodeResult`, `RpcTransactionLike`, `decodePumpfunTransaction`, `decodePumpfunTransactionDetailed`.
  - From [src/launch.ts](../packages/pumpfun/src/launch.ts): `LaunchEconomics`, `LaunchParamsError`, `previewLaunch`, `validateLaunchParams`.
  - From [src/parse.ts](../packages/pumpfun/src/parse.ts): `ParseOptions`, `ParsedPumpTransaction`, `PumpCompletion`, `PumpCreate`, `PumpTrade`, `parsePumpLogs`, `parsePumpTransaction`, `toCreate`.
  - From [src/programs.ts](../packages/pumpfun/src/programs.ts): `BONDING_CURVE_SEED`, `DISCRIMINATORS`, `DiscriminatorName`, `PROGRAM_LOGS`, `PUMP_EVENT_AUTHORITY`, `PUMP_FEE_PROGRAM_ID`, `PUMP_FEE_RECIPIENT`, `PUMP_GLOBAL_ACCOUNT`, `PUMP_PROGRAM_ID`, `PUMP_ROUTER_PROGRAM_ID`, `PUMP_TOKEN_PROGRAM_ID`, `PumpAction`, `hexToDiscriminator`, `matchesDiscriminator`.
  - From [src/progress.ts](../packages/pumpfun/src/progress.ts): `CurveGraduation`, `CurveGraduationInput`, `GraduationField`, `GraduationRatio`, `curveGraduation`, `formatGraduation`.
  - From [src/settlement.ts](../packages/pumpfun/src/settlement.ts): `NativeFlow`, `TradeSettlement`, `accountKeyList`, `nativeFlows`, `reconcileTrade`.
  - From [src/watch.ts](../packages/pumpfun/src/watch.ts): `LaunchWatcherOptions`, `PumpLaunchWatcher`.
  - From [src/v3.ts](../packages/pumpfun/src/v3.ts): `FeeConfigAccount`, `FeeTier`, `Fees`, `PumpV3Args`, `PumpV3Name`, `V3_INSTRUCTIONS`, `decodeFeeConfig`, `decodeV3Instruction`, `identifyV3Instruction`, `selectFeeTier`.

**Frontier stubs / TODOs:** [F3: Fee waterfall and consent enforcement](frontier/fees-and-consent.md) (5 markers); [F11: Anti-snipe and MEV](frontier/anti-snipe-mev.md) (2 markers).

### @bark/pumpswap

**Purpose:** PumpSwap AMM: pool and swap decoding plus constant-product pricing for post-graduation pump tokens.

**Status:** code written; tests passing

**Public API:**

- `@bark/pumpswap` ([src/index.ts](../packages/pumpswap/src/index.ts))
  - From [src/events.ts](../packages/pumpswap/src/events.ts): `AmmBuyEvent`, `AmmCreatePoolEvent`, `AmmSellEvent`, `AmmSwapEvent`, `EventDecodeError`, `decodeBuyEvent`, `decodeCreatePoolEvent`, `decodeSellEvent`, `decodeSwapEvent`.
  - From [src/decode-transaction.ts](../packages/pumpswap/src/decode-transaction.ts): `DecodePumpswapOptions`, `PumpswapDecodeResult`, `PumpswapTrade`, `RpcTransactionLike`, `decodePumpswapTransaction`.
  - From [src/markers.ts](../packages/pumpswap/src/markers.ts): `DecodeMarkersResult`, `GraduationMarker`, `decodePumpswapMarkers`.
  - From [src/math.ts](../packages/pumpswap/src/math.ts): `AmmBuyQuote`, `AmmFeeConfig`, `AmmFees`, `AmmSellQuote`, `DEFAULT_AMM_FEES`, `GrossSplit`, `PoolReserves`, `effectiveQuote`, `quoteBuy`, `quoteBuyForBase`, `quoteSell`, `splitAmmFees`, `splitFromGross`, `spotPrice`.
  - From [src/parse.ts](../packages/pumpswap/src/parse.ts): `AmmSwap`, `ParsedAmmTransaction`, `parseAmmTransaction`.
  - From [src/pool.ts](../packages/pumpswap/src/pool.ts): `POOL_DECODED_LENGTH`, `POOL_OBSERVED_LENGTH`, `Pool`, `PoolDecodeError`, `decodePool`.
  - From [src/programs.ts](../packages/pumpswap/src/programs.ts): `DISCRIMINATORS`, `OBSERVED_FEES`, `PUMPSWAP_PROGRAM_ID`, `matchesDiscriminator`.
  - From [src/quote.ts](../packages/pumpswap/src/quote.ts): `PumpswapFeeBreakdown`, `PumpswapFeeLine`, `PumpswapQuote`, `PumpswapQuoteError`, `PumpswapQuoteErrorCode`, `PumpswapQuoteRequest`, `quotePumpswapBuyExactIn`, `quotePumpswapBuyExactOut`, `quotePumpswapSellExactIn`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/quote

**Purpose:** Quote, disclosure and consent contracts, structural checks and fail-closed frontier stubs.

**Status:** code written; tests passing

**Public API:**

- `@bark/quote` ([src/index.ts](../packages/quote/src/index.ts))
  - From [src/types.ts](../packages/quote/src/types.ts): `AggregateRetryBound`, `AssetAmount`, `AssetIdentity`, `Consent`, `ConsentScope`, `CostAmounts`, `CostSplit`, `CreationReserve`, `Disclosure`, `DisclosureData`, `ExactFraction`, `FeeAmount`, `FeeWaterfall`, `OrderCostPreview`, `PriorGateRejections`, `Quote`, `QuoteAction`, `QuoteExpiry`, `QuoteFreshness`, `QuoteRoute`, `Unknown`.
  - From [src/disclosure.ts](../packages/quote/src/disclosure.ts): `DisclosureIssue`, `DisclosureValidationError`, `createDisclosure`, `validateDisclosure`.
  - From [src/freshness.ts](../packages/quote/src/freshness.ts): `QuoteAgeNow`, `QuoteAgeStamp`, `QuoteFreshnessLimits`, `QuoteFreshnessReason`, `QuoteFreshnessVerdict`, `SlotAgeCheck`, `TimeAgeCheck`, `checkQuoteFreshness`.
  - From [src/hash.ts](../packages/quote/src/hash.ts): `canonicalJson`, `quoteHash`.
  - From [src/interfaces.ts](../packages/quote/src/interfaces.ts): `FakeQuoteSource`, `FeeSheet`, `FeeSheetObservation`, `FeeSheetProvider`, `QuoteObservation`, `QuoteRequest`, `QuoteSource`, `SyntheticQuoteRecord`.
  - From [src/stubs.ts](../packages/quote/src/stubs.ts): `ConsentContext`, `NotImplementedError`, `computeWaterfall`, `consumeConsent`, `isConsentValid`.
  - From [src/preflight.ts](../packages/quote/src/preflight.ts): `PreflightDisclosure`, `QuotePreflightInput`, `QuotePreflightRefusal`, `QuotePreflightVerdict`, `evaluateQuotePreflight`.
- `@bark/quote/harness` ([src/harness.ts](../packages/quote/src/harness.ts))
  - Declared: `ConsentHarness`, `ConsentHarnessSession`, `runConsentProperties`.
- `@bark/quote/test-kit` ([test-kit/index.ts](../packages/quote/test-kit/index.ts))
  - Declared: `ContractKitResult`, `QuoteContractImplementation`, `runContractKit`.

**Frontier stubs / TODOs:** [F3: Fee waterfall and consent enforcement](frontier/fees-and-consent.md) (21 markers).

### @bark/rewards

**Purpose:** Cashback tiers, multi-level referral splits and milestone creator fees.

**Status:** code written; tests passing

**Public API:**

- `@bark/rewards` ([src/index.ts](../packages/rewards/src/index.ts))
  - From [src/cashback.ts](../packages/rewards/src/cashback.ts): `CashbackError`, `CashbackErrorCode`, `CashbackProgram`, `CashbackTier`, `cashbackLamports`, `tierForVolume`, `validateCashbackProgram`.
  - From [src/referral.ts](../packages/rewards/src/referral.ts): `MAX_LEVELS`, `ReferralError`, `ReferralErrorCode`, `ReferralProgram`, `ReferralSplit`, `splitReferral`, `validateReferralProgram`.
  - From [src/milestones.ts](../packages/rewards/src/milestones.ts): `CreatorFeeSchedule`, `MAX_CREATOR_FEE_BPS`, `MILESTONE_BPS`, `Milestone`, `MilestoneError`, `MilestoneErrorCode`, `creatorFeeBpsAt`, `milestoneTable`, `nextMilestone`, `validateCreatorFeeSchedule`.
  - From [src/cashback-precise.ts](../packages/rewards/src/cashback-precise.ts): `CENTI_BPS_PER_WHOLE`, `PreciseCashbackError`, `PreciseCashbackProgram`, `PreciseCashbackTier`, `cashbackLamportsPrecise`, `tierForVolumePrecise`, `validatePreciseProgram`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/rpc

**Purpose:** A minimal Solana JSON-RPC client: signatures and transactions, in the shapes the indexer reads.

**Status:** code written; tests passing

**Public API:**

- `@bark/rpc` ([src/index.ts](../packages/rpc/src/index.ts))
  - From [src/fetcher.ts](../packages/rpc/src/fetcher.ts): `FetchLike`, `RpcError`, `RpcFetchBatch`, `RpcFetcher`, `RpcFetcherOptions`, `RpcFetcherStatus`, `RpcHistoryGap`, `RpcLossGap`, `RpcTransactionLike`, `SignatureInfo`, `createRpcFetcher`, `getSignaturesForAddress`, `getTransaction`, `readRpc`.
  - From [src/failover.ts](../packages/rpc/src/failover.ts): `FailoverFailure`, `FailoverFailureKind`, `FailoverObservation`, `FailoverRead`, `FailoverReadMethod`, `FailoverReadOptions`, `FailoverReader`, `FailoverReaderOptions`, `FailoverTimers`, `createFailoverReader`.
  - From [src/failover-summary.ts](../packages/rpc/src/failover-summary.ts): `FailoverEndpointSummary`, `FailoverFlaggedRecord`, `FailoverSlotSummary`, `FailoverSummary`, `summarizeFailoverObservations`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/runner

**Purpose:** Single-process runner: index to a file store, compose a token page from it.

**Status:** code written; tests passing

**Public API:**

- `@bark/runner` ([src/index.ts](../packages/runner/src/index.ts))
  - From [src/store.ts](../packages/runner/src/store.ts): `AppendResult`, `CandleHistoryPage`, `DecodeFailure`, `EventStoreTelemetry`, `FileEventStore`, `HistoryGap`, `HistoryGapReason`, `HistoryPage`, `HistoryStatus`, `MAX_HISTORY_ITEMS`, `TradeFold`, `TradeObservationSummary`, `UnknownInterval`.
  - From [src/runner.ts](../packages/runner/src/runner.ts): `FetchHistoryGap`, `HistoryBatch`, `PageInputs`, `RunOptions`, `RunResult`, `decodeAttemptLimit`, `fetchEvidence`, `pageFromHistory`, `pageFromStore`, `prepareRun`, `runOnce`, `unknownFetchGap`.
  - From [src/scheduler.ts](../packages/runner/src/scheduler.ts): `SchedulerBatch`, `SchedulerHandle`, `SchedulerOptions`, `SchedulerStatus`, `startScheduler`.
  - From [src/market.ts](../packages/runner/src/market.ts): `MarketSnapshot`, `marketFromStore`.

**Frontier stubs / TODOs:** [F17: Disposition of AUD-016 scope violation](handoff/wave2-14-integrate-wave1-and-audit.md#f17-kept-for-frontier-review) (2 markers).

### @bark/search

**Purpose:** Synthetic cross-entity visibility-filtered search index with explainable ranking.

**Status:** code written; tests passing

**Public API:**

- `@bark/search` ([src/index.ts](../packages/search/src/index.ts))
  - From [src/types.ts](../packages/search/src/types.ts): `SEARCH_KINDS`, `SearchAudience`, `SearchComponents`, `SearchDocument`, `SearchFacetOptions`, `SearchFacets`, `SearchHit`, `SearchKind`, `SearchResponse`, `SearchState`, `SearchTextMatch`, `SearchVisibility`.
  - From [src/tokenizer.ts](../packages/search/src/tokenizer.ts): `MAX_ADDRESS_LENGTH`, `MAX_ID_LENGTH`, `MAX_QUERY_LENGTH`, `MAX_TEXT_LENGTH`, `MAX_TICKER_LENGTH`, `MAX_TITLE_LENGTH`, `confusableSkeleton`, `foldText`, `foldTitle`, `tokenize`, `tokenizeBody`, `wellFormed`.
  - From [src/search.ts](../packages/search/src/search.ts): `MAX_SUGGESTIONS`, `RANKING_CONFIG`, `RANKING_VERSION`, `SearchIndex`, `searchDocumentAllows`.
  - From [src/sources.ts](../packages/search/src/sources.ts): `DiscoveryPermission`, `ProjectOriginObservation`, `ProjectSearchMetadata`, `ProjectVerificationObservation`, `SearchSourcePorts`, `SearchSources`, `SearchSubject`, `projectedTokenSearchId`.
  - From [src/help-content.ts](../packages/search/src/help-content.ts): `HelpContentSearchResult`, `searchHelpContent`.
  - From [src/fuzzy.ts](../packages/search/src/fuzzy.ts): `DEFAULT_FUZZY_LIMIT`, `FuzzyField`, `FuzzyHit`, `FuzzyMatch`, `FuzzyOptions`, `FuzzyResponse`, `FuzzyToken`, `MAX_FUZZY_DISTANCE`, `MAX_FUZZY_KEY_LENGTH`, `MAX_FUZZY_LIMIT`, `MAX_FUZZY_TOKENS`, `MAX_REFERENCE_SYMBOLS`, `ReferenceCheck`, `ReferenceSymbol`, `boundedEditDistance`, `fuzzyBound`, `fuzzyKey`, `fuzzyTokenSearch`, `prepareFuzzyTokens`.
  - From [src/paste-resolve.ts](../packages/search/src/paste-resolve.ts): `AssetQuery`, `MAX_PASTE_LENGTH`, `PASTE_HOSTS`, `PasteAddressRole`, `PasteHost`, `PasteRefusal`, `PasteResolution`, `PasteRoute`, `PasteSource`, `PasteTake`, `isMintAddress`, `resolveAssetQuery`, `resolvePaste`.
  - From [src/search-live-assets.ts](../packages/search/src/search-live-assets.ts): `DEFAULT_LIVE_ASSET_LIMIT`, `LIVE_ASSET_CHAINS`, `LIVE_ASSET_ORDER`, `LIVE_RISK_LEVELS`, `LiveAsset`, `LiveAssetAudience`, `LiveAssetChain`, `LiveAssetHit`, `LiveAssetIntake`, `LiveAssetObservation`, `LiveAssetRefusal`, `LiveAssetResponse`, `LiveAssetSearchOptions`, `LiveLabel`, `LiveLiquidityObservation`, `LiveRiskCoverage`, `LiveRiskLevel`, `LiveRiskObservation`, `LiveTradingAvailability`, `LiveTradingObservation`, `LiveTradingValue`, `MAX_LIVE_ASSETS`, `MAX_LIVE_ASSET_BATCH`, `MAX_LIVE_ASSET_LIMIT`, `MAX_LIVE_UNITS`.
  - From [src/search-live-market-buyers.ts](../packages/search/src/search-live-market-buyers.ts): `LIVE_MARKET_SORTS`, `LiveMarketAvailability`, `LiveMarketHit`, `LiveMarketLiquidity`, `LiveMarketOptions`, `LiveMarketRequest`, `LiveMarketResponse`, `LiveMarketRisk`, `LiveMarketSale`, `LiveMarketSort`, `LiveMarketTarget`.
  - From [src/own-bridge-transfer-search.ts](../packages/search/src/own-bridge-transfer-search.ts): `MAX_OWN_BRIDGE_TRANSFERS`, `OwnBridgeAsset`, `OwnBridgeNetwork`, `OwnBridgeProviderId`, `OwnBridgeStatusWord`, `OwnBridgeTimeline`, `OwnBridgeTransferHit`, `OwnBridgeTransferList`, `OwnBridgeTransferRecord`, `OwnBridgeTransferResponse`, `OwnBridgeTransferStatus`.

**Frontier stubs / TODOs:** [F14: Compliance-sensitive features](frontier/compliance.md) (4 markers); [F15: Small boundary items](frontier/README.md#f15-small-boundary-items) (1 marker).

### @bark/series

**Purpose:** Sampled metrics: parse a JSONL series, summarise it, and name the periods nobody watched.

**Status:** code written; tests passing

**Public API:**

- `@bark/series` ([src/index.ts](../packages/series/src/index.ts))
  - Declared: `Gap`, `MetricScan`, `ParsedSeries`, `Sample`, `SampleOptions`, `SampleRun`, `SampledPoint`, `Summary`, `detectGaps`, `detectMetric`, `parseSeries`, `sampleFor`, `summarize`.
  - From [src/coverage-summary.ts](../packages/series/src/coverage-summary.ts): `ObservedRange`, `ResampleCoverageRefusal`, `ResampleCoverageRefusalReason`, `ResampleCoverageSummary`, `resampleCoverageRefusal`, `summarizeResampleCoverage`.
  - From [src/hl-funding-trends.ts](../packages/series/src/hl-funding-trends.ts): `HYPERLIQUID_FUNDING_MAX_HOURS`, `HyperliquidCurrentFunding`, `HyperliquidFundingBucket`, `HyperliquidFundingCost`, `HyperliquidFundingError`, `HyperliquidFundingEstimate`, `HyperliquidFundingHour`, `HyperliquidFundingOptions`, `HyperliquidFundingPosition`, `HyperliquidFundingProblem`, `HyperliquidFundingReader`, `HyperliquidFundingReading`, `HyperliquidFundingReply`, `HyperliquidFundingRequest`, `HyperliquidFundingSpan`, `HyperliquidFundingTrends`, `estimateHyperliquidFunding`, `hyperliquidFundingPayer`, `readHyperliquidFundingTrends`.
  - From [src/hl-live-candle-history.ts](../packages/series/src/hl-live-candle-history.ts): `HYPERLIQUID_CANDLE_INTERVALS`, `HYPERLIQUID_CANDLE_MAX_BARS`, `HyperliquidCandleConnection`, `HyperliquidCandleHistory`, `HyperliquidCandleInterval`, `HyperliquidCandleOptions`, `HyperliquidCandleProblem`, `HyperliquidCandleReader`, `HyperliquidCandleReading`, `HyperliquidCandleRequest`, `HyperliquidCandleSlot`, `HyperliquidCandleStatus`, `HyperliquidCandleSubscription`, `HyperliquidCandleView`, `createHyperliquidCandleHistory`.
  - From [src/token-volume-windows.ts](../packages/series/src/token-volume-windows.ts): `TOKEN_VOLUME_WINDOWS`, `TokenVolumeEvidence`, `TokenVolumeFigures`, `TokenVolumeInput`, `TokenVolumeRollback`, `TokenVolumeStatus`, `TokenVolumeTrade`, `TokenVolumeUpdate`, `TokenVolumeView`, `TokenVolumeWindow`, `TokenVolumeWindowName`, `tokenVolumeWindows`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/server

**Purpose:** HTTP server implementing the @bark/api read routes over the file store.

**Status:** code written; tests passing

**Public API:**

- `@bark/server` ([src/index.ts](../packages/server/src/index.ts))
  - From [src/server.ts](../packages/server/src/server.ts): `PageRegistration`, `PageVenueSnapshot`, `ServerOptions`, `TRADE_STATUS_TYPE`, `TradeStatus`, `TradeStatusName`, `TradeStatusReason`, `createServer`.
  - From [src/shutdown.ts](../packages/server/src/shutdown.ts): `ShutdownOptions`, `ShutdownResult`, `closeGracefully`.
  - From [src/metrics.ts](../packages/server/src/metrics.ts): `MetricsSnapshot`, `RequestRecord`, `RouteMetrics`, `ServerMetrics`, `UNMATCHED_ROUTE`, `createMetrics`, `formatRecord`.
  - Types only from [src/routes/launchpad/http.ts](../packages/server/src/routes/launchpad/http.ts): `LaunchpadOptions`.
  - From [src/routes/launchpad/identity.ts](../packages/server/src/routes/launchpad/identity.ts): `IdentityProvider`, `KeyBinding`, `KeyIdentityProvider`, `LaunchpadIdentity`.
  - Types only from [src/routes/launchpad/ports.ts](../packages/server/src/routes/launchpad/ports.ts): `AccountContext`, `DraftInput`, `DraftRecord`, `LaunchpadInputError`, `LaunchpadPorts`, `LaunchpadResult`, `LifecycleRecord`, `ReceiptPageQuery`, `Scoped`.
  - From [src/routes/launchpad/idempotency.ts](../packages/server/src/routes/launchpad/idempotency.ts): `IdempotencyStore`, `InMemoryIdempotencyStore`, `Reservation`, `StoredResponse`, `fingerprint`, `namespace`.
  - Types only from [src/routes/market/http.ts](../packages/server/src/routes/market/http.ts): `MarketOptions`.
  - From [src/server-live-market-portfolio.ts](../packages/server/src/server-live-market-portfolio.ts): `LIVE_MARKET_TYPE`, `LIVE_PORTFOLIO_TYPE`.
  - Types only from [src/server-live-market-portfolio.ts](../packages/server/src/server-live-market-portfolio.ts): `LiveFeedReport`, `LiveMarketBody`, `LiveMarketRow`, `LiveMarketSource`, `LiveNetwork`, `LivePortfolioBody`, `LivePortfolioSource`, `LiveStaleReason`, `LiveWalletGap`, `LiveWalletSnapshot`, `LiveWalletToken`, `LiveWalletView`.
  - Types only from [src/routes/intel/read.ts](../packages/server/src/routes/intel/read.ts): `IntelOptions`.
  - Types only from [src/routes/social/http.ts](../packages/server/src/routes/social/http.ts): `SocialOptions`, `SocialPrincipalBinding`.
  - Types only from [src/routes/r1/http.ts](../packages/server/src/routes/r1/http.ts): `R1Options`.
  - Types only from [src/routes/r1/peripheral.ts](../packages/server/src/routes/r1/peripheral.ts): `R1PeripheralPorts`.
  - Types only from [src/routes/r2/http.ts](../packages/server/src/routes/r2/http.ts): `R2Options`.
  - Types only from [src/routes/r2/market.ts](../packages/server/src/routes/r2/market.ts): `R2MarketPorts`.
  - Types only from [src/routes/r2/social.ts](../packages/server/src/routes/r2/social.ts): `R2SocialPorts`.
  - Types only from [src/routes/r2/paper.ts](../packages/server/src/routes/r2/paper.ts): `R2PaperPorts`.
  - Types only from [src/routes/r2/conditional.ts](../packages/server/src/routes/r2/conditional.ts): `R2EmbedPorts`, `R2WatchlistPorts`.
  - Types only from [src/routes/notify/http.ts](../packages/server/src/routes/notify/http.ts): `NotificationOptions`, `NotificationPrincipalBinding`.
  - Types only from [src/routes/watchlists/http.ts](../packages/server/src/routes/watchlists/http.ts): `WatchlistOptions`, `WatchlistPrincipalBinding`.
  - Types only from [src/routes/webhooks/http.ts](../packages/server/src/routes/webhooks/http.ts): `WebhookOptions`, `WebhookPrincipalBinding`.
  - Types only from [src/routes/search/http.ts](../packages/server/src/routes/search/http.ts): `SearchOptions`.
  - Types only from [src/routes/wallet-tracking/http.ts](../packages/server/src/routes/wallet-tracking/http.ts): `WalletTrackingOptions`, `WalletTrackingPrincipalBinding`.
  - Types only from [src/routes/moderation/http.ts](../packages/server/src/routes/moderation/http.ts): `ModerationOptions`, `ModerationPrincipalBinding`.
  - Types only from [src/routes/creator/http.ts](../packages/server/src/routes/creator/http.ts): `CreatorOptions`, `CreatorPrincipalBinding`.
  - Types only from [src/routes/support/http.ts](../packages/server/src/routes/support/http.ts): `SupportOptions`, `SupportPrincipalBinding`, `SupportService`.
  - Types only from [src/routes/listing/http.ts](../packages/server/src/routes/listing/http.ts): `ListingPrincipalBinding`, `ListingWorkflowOptions`.
  - Types only from [src/routes/paper/http.ts](../packages/server/src/routes/paper/http.ts): `PaperPrincipalBinding`, `PaperRecordsOptions`.
  - Types only from [src/rate-limit.ts](../packages/server/src/rate-limit.ts): `AbuseSignalRecord`, `RateLimiterOptions`.
  - Types only from [src/http-security.ts](../packages/server/src/http-security.ts): `HttpSecurityOptions`.
  - Types only from [src/routes/privacy/http.ts](../packages/server/src/routes/privacy/http.ts): `PrivacyOptions`, `PrivacyPrincipalBinding`.
  - Types only from [src/http-limits.ts](../packages/server/src/http-limits.ts): `HttpLimitsOptions`.
  - Types only from [src/routes/rankings/http.ts](../packages/server/src/routes/rankings/http.ts): `RankingOptions`.
  - Types only from [src/routes/help-content/http.ts](../packages/server/src/routes/help-content/http.ts): `HelpContentOptions`.
- `@bark/server/test-kit` ([test-kit/index.ts](../packages/server/test-kit/index.ts))
  - Declared: `idempotencyRepositoryContract`.

**Frontier stubs / TODOs:** [F3: Fee waterfall and consent enforcement](frontier/fees-and-consent.md) (6 markers); [F4: Reconciliation and lifecycle guards](frontier/reconciliation.md) (1 marker); [F5: Authoritative claims ledger](frontier/claims-ledger.md) (3 markers); [F9: Wallet and embedded-wallet signing](frontier/wallet-signing.md) (6 markers); [F14: Compliance-sensitive features](frontier/compliance.md) (20 markers); [F15: Small boundary items](frontier/README.md#f15-small-boundary-items) (1 marker).

### @bark/simulate

**Purpose:** Sell-path simulation: build the request, classify the result, decide honeypot.

**Status:** code written; tests passing

**Public API:**

- `@bark/simulate` ([src/index.ts](../packages/simulate/src/index.ts))
  - From [src/honeypot.ts](../packages/simulate/src/honeypot.ts): `SellSimulationContext`, `SimulationRequest`, `SimulationResponse`, `Verdict`, `VerdictDetail`, `buildSellSimulation`, `classifySimulation`, `honeypotFactor`, `simulationCapacity`.
  - From [src/gate-trade-simulation.ts](../packages/simulate/src/gate-trade-simulation.ts): `BlockedTrade`, `JupiterTradeBuild`, `MatchedTrade`, `ReviewedTrade`, `ReviewedVenueFee`, `SimulatedTradeChanges`, `TRADE_SIMULATION_LIMITS`, `TradeRelease`, `TradeSimulationCall`, `TradeSimulationGap`, `TradeSimulationInput`, `TradeSimulationPort`, `TradeSimulationRefusal`, `TradeSimulationResult`, `TradeSimulationUse`, `gateTradeSimulation`, `reviewJupiterTrade`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/solana

**Purpose:** Zero-dependency Solana primitives: base58, addresses, program-derived addresses, amount math and a resilient JSON-RPC client.

**Status:** code written; tests passing

**Public API:**

- `@bark/solana` ([src/index.ts](../packages/solana/src/index.ts))
  - From [src/account-data.ts](../packages/solana/src/account-data.ts): `ProgramAccountDataContract`, `decodeAccountData`, `readProgramAccountData`.
  - From [src/base58.ts](../packages/solana/src/base58.ts): `Base58Error`, `decodeBase58`, `encodeBase58`, `isBase58`.
  - From [src/bytes.ts](../packages/solana/src/bytes.ts): `ByteReader`, `bytesEqual`, `concatBytes`, `fromHex`, `toHex`, `utf8`.
  - From [src/compute-budget.ts](../packages/solana/src/compute-budget.ts): `COMPUTE_BUDGET_PROGRAM_ID`, `ComputeBudgetInstruction`, `ComputeBudgetOptions`, `ComputeBudgetRefusal`, `ComputeBudgetSummary`, `ComputeUnitLimit`, `DEFAULT_INSTRUCTION_COMPUTE_UNIT_LIMIT`, `KnownComputeBudgetInstruction`, `MAX_BUILTIN_ALLOCATION_COMPUTE_UNIT_LIMIT`, `MAX_COMPUTE_UNIT_LIMIT`, `MAX_HEAP_FRAME_BYTES`, `MAX_LOADED_ACCOUNTS_DATA_SIZE_BYTES`, `MICRO_LAMPORTS_PER_LAMPORT`, `MIN_HEAP_FRAME_BYTES`, `NON_MIGRATING_BUILTIN_PROGRAM_IDS`, `PriorityFee`, `TopLevelInstruction`, `priorityFeeLamports`, `readComputeBudgetInstruction`, `summarizeComputeBudget`.
  - From [src/ed25519.ts](../packages/solana/src/ed25519.ts): `isOnCurve`.
  - From [src/lookup-table.ts](../packages/solana/src/lookup-table.ts): `ADDRESS_LOOKUP_TABLE_PROGRAM`, `AddressLookupTable`, `AddressLookupTableReadError`, `LOOKUP_TABLE_MAX_ADDRESSES`, `LOOKUP_TABLE_META_SIZE`, `LookupGap`, `MessageAddressTableLookup`, `MessageKeyResolution`, `readAddressLookupTable`, `readAddressLookupTableAccount`, `resolveMessageAccountKeys`.
  - From [src/metadata.ts](../packages/solana/src/metadata.ts): `MAX_METADATA_CREATORS`, `MAX_METADATA_NAME_LENGTH`, `MAX_METADATA_SYMBOL_LENGTH`, `MAX_METADATA_URI_LENGTH`, `METADATA_SEED`, `METADATA_V1_KEY`, `MetadataCreator`, `MetadataReadError`, `TOKEN_METADATA_PROGRAM`, `TokenMetadata`, `findMetadataAddress`, `readMintMetadata`, `readTokenMetadata`.
  - From [src/pda.ts](../packages/solana/src/pda.ts): `MAX_SEED_LENGTH`, `PDA_MARKER`, `PdaNotFoundError`, `ProgramAddress`, `createProgramAddress`, `findAssociatedTokenAddress`, `findProgramAddress`.
  - From [src/public-key.ts](../packages/solana/src/public-key.ts): `ASSOCIATED_TOKEN_PROGRAM`, `PUBLIC_KEY_LENGTH`, `PublicKey`, `SPL_TOKEN_PROGRAM`, `SYSTEM_PROGRAM`, `TOKEN_2022_PROGRAM`, `isTokenProgram`.
  - From [src/program-data.ts](../packages/solana/src/program-data.ts): `ProgramDataLine`, `programDataLines`.
  - From [src/tx-version.ts](../packages/solana/src/tx-version.ts): `TransactionVersion`, `VersionDetection`, `detectTransactionVersion`, `isSupportedVersion`.
  - From [src/rpc.ts](../packages/solana/src/rpc.ts): `FetchLike`, `RpcError`, `RpcTransportError`, `SolanaRpc`, `SolanaRpcOptions`.
  - From [src/read-transport-error.ts](../packages/solana/src/read-transport-error.ts): `ProviderBodySummary`, `ReadFailureKind`, `ReadTransportError`, `isReadRecord`, `readJsonRpcResult`, `safeEndpointHost`, `summarizeProviderBody`.
  - From [src/token-account.ts](../packages/solana/src/token-account.ts): `TOKEN_ACCOUNT_MIN_LENGTH`, `TokenAccountDecodeError`, `TokenAccountInfo`, `decodeTokenAccount`.
  - From [src/token2022-extensions.ts](../packages/solana/src/token2022-extensions.ts): `TOKEN_2022_MINT_BASE_LENGTH`, `Token2022ExtensionEntry`, `Token2022ExtensionError`, `Token2022Mint`, `Token2022TransferFee`, `Token2022TransferFeeAt`, `Token2022TransferFeeConfig`, `Token2022UndecodedExtension`, `readToken2022Mint`, `token2022TransferFeeAt`.
  - From [src/types.ts](../packages/solana/src/types.ts): `RpcAccountInfo`, `RpcAccountKey`, `RpcBlockhash`, `RpcContext`, `RpcInnerInstructionGroup`, `RpcInstruction`, `RpcLoadedAddresses`, `RpcMessage`, `RpcSignatureInfo`, `RpcTokenAmount`, `RpcTokenBalance`, `RpcTokenLargestAccount`, `RpcTokenSupply`, `RpcTransaction`, `RpcTransactionMeta`, `RpcValueResponse`.
  - From [src/units.ts](../packages/solana/src/units.ts): `AmountError`, `BPS_DENOMINATOR`, `FormatAmountOptions`, `LAMPORTS_PER_SOL`, `RoundingMode`, `applyBps`, `assertSafeLamports`, `formatAmount`, `lamportsToSol`, `mulDivCeil`, `mulDivFloor`, `parseAmount`, `ratio`, `solToLamports`, `toNumber`.
  - From [src/ws.ts](../packages/solana/src/ws.ts): `LogsNotification`, `LogsSubscriber`, `LogsSubscriberOptions`, `WebSocketLike`.
  - From [src/denomination.ts](../packages/solana/src/denomination.ts): `Denominated`, `Denomination`, `NATIVE_SOL_MINT`, `UNKNOWN_QUOTE_MINT`, `denominationKey`, `quoteDenomination`, `sameDenomination`.
  - From [src/receipt-replay.ts](../packages/solana/src/receipt-replay.ts): `RECEIPT_READ_CONFIG`, `replayReceipts`.
  - Types only from [src/receipt-replay.ts](../packages/solana/src/receipt-replay.ts): `BalanceObservation`, `BarkFeeLegEntry`, `LamportDelta`, `ReceiptDisposition`, `ReceiptReadConfig`, `ReceiptReason`, `ReceiptReplay`, `ReceiptReplayInput`, `ReceiptRow`, `ReceiptTransactionReader`, `TokenDelta`.
  - From [src/outcome-observer.ts](../packages/solana/src/outcome-observer.ts): `MAX_WATCHED_ACCOUNTS`, `OutcomeReadError`, `observeOutcome`, `readBalanceSnapshot`.
  - Types only from [src/outcome-observer.ts](../packages/solana/src/outcome-observer.ts): `BalanceSnapshot`, `ObservedSignatureStatus`, `OutcomeAttempt`, `OutcomeObservation`, `OutcomeRead`, `OutcomeReadMethod`, `WatchedBalance`.

**Frontier stubs / TODOs:** [F16: Money-moving audit remediation](audit/FIX-STATUS.md) (2 markers).

### @bark/stream

**Purpose:** The indexer event envelope: identity, ordering, deduplication and validation.

**Status:** code written; tests passing

**Public API:**

- `@bark/stream` ([src/index.ts](../packages/stream/src/index.ts))
  - From [src/events.ts](../packages/stream/src/events.ts): `EventEnvelope`, `EventError`, `EventErrorCode`, `EventKind`, `EventOrderKey`, `EventSource`, `assertEvents`, `canonicalEventId`, `compareEvents`, `dedupe`, `eventId`, `orderEvents`, `slotGaps`, `transactionPosition`, `validateEvent`.
  - From [src/trades.ts](../packages/stream/src/trades.ts): `TradeFacts`, `TradePayload`, `tradeFactsFromEvent`, `tradeFromEvent`, `tradesFromEvents`.
  - From [src/benchmark.ts](../packages/stream/src/benchmark.ts): `ArrivalSample`, `FeedFigures`, `FeedMeasurement`, `FeedRefusal`, `FeedScorecard`, `RankedFeed`, `RefusedFeed`, `StreamBenchmark`, `ThroughputMeter`, `scoreFeeds`, `summarizeStream`.
  - From [src/backfill.ts](../packages/stream/src/backfill.ts): `BackfillBatch`, `BackfillMerge`, `BackfillOptions`, `EventEnvelopeLike`, `ReplayConflict`, `ReplayConflictError`, `SlotRange`, `mergeBackfill`, `mergeBackfillWithConflicts`, `missingSlotCount`, `planBackfill`.
  - From [src/backfill-progress.ts](../packages/stream/src/backfill-progress.ts): `BackfillProgress`.
  - From [src/backfill-run.ts](../packages/stream/src/backfill-run.ts): `BackfillRunResult`, `BackfillSink`, `runBackfill`.
  - From [src/replay-merge.ts](../packages/stream/src/replay-merge.ts): `mergeReplayOccurrence`.
  - From [src/gaps.ts](../packages/stream/src/gaps.ts): `GapBackfillRequest`, `GapCounts`, `GapDetector`, `GapReason`, `ObservationKind`, `ObservationResult`, `SequenceRange`, `StreamGap`, `StreamObservation`, `createGapDetector`.
  - From [src/rollback.ts](../packages/stream/src/rollback.ts): `CommittedEvent`, `RollbackNotice`, `RollbackResult`, `StreamCommitment`, `applyRollback`.
  - From [src/commitment.ts](../packages/stream/src/commitment.ts): `CommitmentBook`, `CommitmentBookStep`, `CommitmentChange`, `CommitmentClockNotice`, `CommitmentLevel`, `CommitmentNotice`, `CommitmentPhase`, `CommitmentPolicy`, `CommitmentRefusal`, `CommitmentStatusNotice`, `CommitmentStep`, `CommitmentTrack`, `applyCommitmentNotice`, `expireCommitment`, `stepCommitment`.
  - From [src/stream-live-tape.ts](../packages/stream/src/stream-live-tape.ts): `FailedTransaction`, `LiveTape`, `LiveTapeAwaited`, `LiveTapeChange`, `LiveTapeCounts`, `LiveTapeFailedRow`, `LiveTapeGaps`, `LiveTapeIgnored`, `LiveTapeNetwork`, `LiveTapePolicy`, `LiveTapeRead`, `LiveTapeRemoval`, `LiveTapeRollback`, `LiveTapeRow`, `LiveTapeSnapshot`, `LiveTapeStep`, `LiveTapeSubscribe`, `LiveTapeSubscription`, `LiveTapeTradeRow`, `LiveTapeUpdate`, `applyLiveTapeUpdate`, `createLiveTape`.
  - From [src/stream-tape-freshness-label.ts](../packages/stream/src/stream-tape-freshness-label.ts): `LiveTapeFreshness`, `LiveTapeLabel`, `LiveTapeRowLabel`, `ageLiveTapeFreshness`, `liveTapeLabels`.
  - From [src/marketplace-fill-tape.ts](../packages/stream/src/marketplace-fill-tape.ts): `MarketplaceFill`, `MarketplaceFillStatus`, `MarketplaceFillTape`, `MarketplaceFills`, `createMarketplaceFillTape`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/support

**Purpose:** Offline support cases, append-only history, evidence references and response targets.

**Status:** code written; tests passing

**Public API:**

- `@bark/support` ([src/index.ts](../packages/support/src/index.ts))
  - Declared: `SUPPORT_SCHEMA_VERSION`.
  - From [src/types.ts](../packages/support/src/types.ts): `ActiveCaseStatus`, `ActorKind`, `ApprovedPaymentInstruction`, `CASE_CATEGORIES`, `Case`, `CaseCategory`, `CaseEntry`, `CaseRole`, `CaseStatus`, `Compensation`, `Correction`, `EvidenceCitation`, `EvidenceState`, `ExecutedPaymentInstruction`, `FinancialImpact`, `IdentityRecoveryProvider`, `NotificationIntent`, `PaymentInstruction`, `ProposedPaymentInstruction`, `ReconciliationId`, `ReconciliationObservation`, `ReferenceLink`, `Resolution`.
  - From [src/case.ts](../packages/support/src/case.ts): `CaseRepository`, `fileCaseRepository`, `hasMoneyHistory`, `inMemoryCaseRepository`, `replayCase`.
  - From [src/secrets.ts](../packages/support/src/secrets.ts): `SecretInputError`, `assertNoSecrets`, `detectSecret`, `redactForLog`.
  - From [src/sla.ts](../packages/support/src/sla.ts): `FirstResponse`, `PREFERRED_SUPPORT_POLICY`, `PolicySelection`, `ResponseSla`, `SlaClock`, `SupportPolicy`, `responseSla`.
  - From [src/payments.ts](../packages/support/src/payments.ts): `NotImplementedError`, `approvePayment`, `executePayment`.
  - From [src/routing.ts](../packages/support/src/routing.ts): `Assignment`, `ROUTING_CATEGORIES`, `RoutingCategory`, `RoutingError`, `RoutingEvent`, `RoutingRule`, `RoutingSnapshot`, `SupportRouting`, `SupportRoutingConfig`, `replayRouting`.
  - From [src/sla-report.ts](../packages/support/src/sla-report.ts): `SlaCaseHistory`, `SlaCategoryReport`, `SlaMetric`, `SlaReport`, `SlaReportPolicy`, `supportSlaReport`, `validateSlaReportPolicy`.
  - From [src/attachments.ts](../packages/support/src/attachments.ts): `ATTACHMENT_TYPES`, `AttachmentInputError`, `AttachmentMetadata`, `AttachmentMimeType`, `MAX_ATTACHMENT_BYTES`, `describeAttachment`, `snapshotAttachmentMetadata`.
  - From [src/export.ts](../packages/support/src/export.ts): `CaseExport`, `ExportPrincipal`, `MAX_EXPORT_ATTACHMENTS`, `MAX_EXPORT_ENTRIES`, `RetentionReport`, `SupportExportError`, `SupportRetentionPolicy`, `exportCase`, `requestCaseDeletion`, `retentionReport`.
  - From [src/workspace.ts](../packages/support/src/workspace.ts): `AttachedMetadata`, `SupportPrincipal`, `SupportQueues`, `SupportWorkspace`, `SupportWorkspaceConfig`, `SupportWorkspaceError`.
  - From [src/retention-policy.ts](../packages/support/src/retention-policy.ts): `RetentionConfig`, `RetentionPolicy`, `loadRetentionPolicies`, `parseRetentionPolicies`.
  - From [src/retention-job.ts](../packages/support/src/retention-job.ts): `RetentionCascadeCounts`, `RetentionMode`, `RetentionRun`, `RetentionScalar`, `RetentionStoreResult`, `SyntheticRetentionExport`, `SyntheticRetentionRecord`, `SyntheticRetentionWorkspace`.
  - From [src/pause-registry.ts](../packages/support/src/pause-registry.ts): `AlphaPauseError`, `FRESH_REVIEW_LABEL`, `PAUSE_CHAIN_GENESIS`, `PAUSE_SCOPE_ORDER`, `createAlphaPauses`, `pauseRecordHash`, `replayAlphaPauses`.
  - Types only from [src/pause-registry.ts](../packages/support/src/pause-registry.ts): `AlphaPauseErrorCode`, `AlphaPauses`, `FreshReviewRef`, `PausableFeature`, `PauseAction`, `PauseActor`, `PauseChainRecord`, `PauseGate`, `PauseInput`, `PauseQuery`, `PauseRecord`, `PauseRepeatRecord`, `PauseScope`, `UnpauseInput`, `UnpauseRecord`.
  - From [src/incident.ts](../packages/support/src/incident.ts): `INCIDENT_DECISIONS`, `INCIDENT_LEVELS`, `INCIDENT_LEVEL_NAMES`, `INCIDENT_MILESTONES`, `INCIDENT_PUBLICATION`, `INCIDENT_SLOT_MAX`, `IncidentRecordError`, `affectedNotice`, `appendIncidentEntry`, `identifierKinds`, `redactedSummary`, `replayIncident`.
  - Types only from [src/incident.ts](../packages/support/src/incident.ts): `AffectedIncidentNotice`, `IdentifierKind`, `IncidentActor`, `IncidentDecision`, `IncidentDecisionMark`, `IncidentEntry`, `IncidentLevel`, `IncidentLevelChange`, `IncidentMilestone`, `IncidentMilestoneMark`, `IncidentPublication`, `IncidentRecord`, `NoticeWording`, `RedactedIncidentSummary`, `SummaryWording`.
  - From [src/openers.ts](../packages/support/src/openers.ts): `caseSourceKey`, `openClaimCase`, `openOrderCase`, `openWalletAttemptCase`, `signatureEvidence`, `supportCaseIdFor`.
  - Types only from [src/openers.ts](../packages/support/src/openers.ts): `CaseLinks`, `CaseOpening`, `CaseSourceKind`, `ClaimLinks`, `ClaimReceiptSource`, `ClaimRequestSource`, `OpenerContext`, `OpenerRule`, `OrderSource`, `SettlementSource`, `WalletAttemptSource`.
  - From [src/launch-openers.ts](../packages/support/src/launch-openers.ts): `launchCaseIdFor`, `launchCaseStage`, `launchSourceKey`, `openLaunchFundingCase`, `openMigrationStepCase`.
  - Types only from [src/launch-openers.ts](../packages/support/src/launch-openers.ts): `FundingLinks`, `LaunchCaseOpening`, `LaunchCaseStage`, `LaunchFundingSource`, `LaunchLinks`, `LaunchOpenerRule`, `LaunchSourceKind`, `MigrationEntrySource`, `MigrationPhase`, `MigrationStepSource`, `ReconciliationRead`, `ReconciliationRecordSource`.
  - From [src/launch-case-next-step.ts](../packages/support/src/launch-case-next-step.ts): `LAUNCH_EVIDENCE_MAX_AGE_MS`, `launchCaseNextStep`.
  - Types only from [src/launch-case-next-step.ts](../packages/support/src/launch-case-next-step.ts): `LaunchCaseEvidence`, `LaunchCaseNextStep`, `LaunchCaseView`, `LaunchCaseWait`, `LaunchEvidenceGap`.
  - From [src/b2-states.ts](../packages/support/src/b2-states.ts): `B2_STEP_LABELS`, `OUTCOME_UNKNOWN`, `b2View`.
  - Types only from [src/b2-states.ts](../packages/support/src/b2-states.ts): `B2OrderSource`, `B2Step`, `B2View`, `Commitment`, `HeightReading`, `HistoryReading`, `ProofView`.
  - From [src/bridge-recovery-case.ts](../packages/support/src/bridge-recovery-case.ts): `BRIDGE_TEST_LABEL`, `summarizeBridgeRecovery`.
  - Types only from [src/bridge-recovery-case.ts](../packages/support/src/bridge-recovery-case.ts): `BridgeRecovery`, `BridgeRecoveryCase`, `BridgeRecoveryRecord`, `BridgeRecoveryRefusal`, `BridgeRecoverySummary`.
- `@bark/support/test-kit` ([test-kit/index.ts](../packages/support/test-kit/index.ts))
  - Declared: `SyntheticEntry`, `caseJournalContract`, `caseRepositoryContract`, `repositoryClock`.

**Frontier stubs / TODOs:** [F10: Settlement Option 3, on-chain parts](frontier/onchain-settlement.md) (3 markers); [F14: Compliance-sensitive features](frontier/compliance.md) (4 markers); [F15: Small boundary items](frontier/README.md#f15-small-boundary-items) (11 markers).

### @bark/telemetry

**Purpose:** Order timing, redacted structured logs, and bounded in-process operational metrics.

**Status:** code written; tests passing

**Public API:**

- `@bark/telemetry` ([src/index.ts](../packages/telemetry/src/index.ts))
  - From [src/spans.ts](../packages/telemetry/src/spans.ts): `Moment`, `OrderTiming`, `Phase`, `measureOrder`, `phasesInOrder`.
  - From [src/percentiles.ts](../packages/telemetry/src/percentiles.ts): `Breach`, `Budget`, `Summary`, `breaches`, `nearestRank`, `percentile`, `summarize`.
  - From [src/histogram.ts](../packages/telemetry/src/histogram.ts): `LATENCY_HISTOGRAM_BUCKETS`, `LATENCY_HISTOGRAM_EXACT_BELOW_US`, `LATENCY_HISTOGRAM_RELATIVE_ERROR`, `LatencyBucket`, `LatencyHistogram`, `LatencySummary`, `createLatencyHistogram`, `mergeLatencyHistograms`.
  - From [src/operation-latency.ts](../packages/telemetry/src/operation-latency.ts): `LATENCY_OPERATIONS`, `LATENCY_OUTCOMES`, `LatencyOperation`, `LatencyOutcome`, `OperationLatency`, `createOperationLatency`.
  - From [src/logger.ts](../packages/telemetry/src/logger.ts): `LogLevel`, `Logger`, `LoggerOptions`, `createLogger`, `currentRequestId`, `newRequestId`, `withRequestId`.
  - From [src/gate-log-redaction.ts](../packages/telemetry/src/gate-log-redaction.ts): `RedactedLogValue`, `redactLogFields`, `redactLogUrl`.
  - From [src/observability.ts](../packages/telemetry/src/observability.ts): `FRESHNESS_VIEWS`, `FreshnessView`, `OBSERVABILITY_METRICS`, `ObservabilityMetrics`, `OperationalHealthMetrics`, `PIPELINE_STAGES`, `PipelineHealth`, `STORES`, `STORE_EVENTS`, `UNMATCHED`, `VENUES`, `createObservabilityMetrics`, `observabilityMetrics`, `renderOperationalHealthMetrics`, `routeLabel`.
  - From [src/product-events.ts](../packages/telemetry/src/product-events.ts): `ProductAnalyticsInput`, `ProductAnalyticsRecord`, `ProductEvent`, `ProductEventRefusal`, `ProductEventRefusalDiagnostic`, `ProductViewId`, `explainProductEventRefusal`, `isProductAnalyticsHour`, `storableProductAnalyticsRecord`, `validateProductAnalyticsInput`, `validateProductAnalyticsRecord`.
  - From [src/private-product-event-fields.ts](../packages/telemetry/src/private-product-event-fields.ts): `MARKETPLACE_STATUSES`, `MarketplaceEventData`, `MarketplaceStatus`, `marketplaceEventData`.
  - From [src/product-analytics.ts](../packages/telemetry/src/product-analytics.ts): `InMemoryProductAnalyticsConsent`, `ProductAnalyticsConsentSource`, `ProductAnalyticsIngestionResult`, `ProductAnalyticsOptions`, `ProductAnalyticsPipeline`.
  - From [src/product-metrics.ts](../packages/telemetry/src/product-metrics.ts): `NO_TARGET_SET`, `PRODUCT_ANALYTICS_METRICS`, `ProductAnalyticsCounts`, `ProductAnalyticsMetricDefinition`, `ProductAnalyticsMetricSource`, `ProductAnalyticsWindow`, `countProductAnalyticsMetrics`.
  - From [src/alpha-metrics.ts](../packages/telemetry/src/alpha-metrics.ts): `ALPHA_METRICS`, `ALPHA_METRICS_EXCLUDED`, `ALPHA_METRIC_SOURCES`, `ALPHA_ROLES`, `ALPHA_WAVES`, `AlphaCellRef`, `AlphaCount`, `AlphaEvidence`, `AlphaMetricCell`, `AlphaMetricDefinition`, `AlphaMetricId`, `AlphaMetricSource`, `AlphaMetricsInput`, `AlphaMetricsReport`, `AlphaParticipantCount`, `AlphaParticipantsInput`, `AlphaRole`, `AlphaRolePlan`, `AlphaRoleReport`, `AlphaSourceEvidence`, `AlphaSourceInput`, `AlphaWave`, `AlphaWavePlan`, `AlphaWaveReport`, `reportAlphaMetrics`.
  - From [src/product-sinks.ts](../packages/telemetry/src/product-sinks.ts): `FileProductAnalyticsSink`, `InMemoryProductAnalyticsSink`, `ProductAnalyticsSink`.
  - From [src/sliding-rate.ts](../packages/telemetry/src/sliding-rate.ts): `SLIDING_RATE_MAX_BUCKETS`, `SLIDING_RATE_MAX_EVENTS`, `SlidingRateCounter`, `SlidingRateMeasured`, `SlidingRateNoEvents`, `SlidingRateOptions`, `SlidingRateOutcome`, `SlidingRateReading`, `SlidingRateSpan`, `createSlidingRateCounter`, `errorRatioBps`, `eventsPerMinute`.
  - From [src/slo-snapshot.ts](../packages/telemetry/src/slo-snapshot.ts): `CollectedLatencyCounts`, `CollectedLatencyReading`, `CollectedSloHealth`, `CollectedSloInput`, `CollectedSloJudgement`, `CollectedSloRefusal`, `SloBreach`, `SloCollectionGap`, `SloErrorRatioBreach`, `SloEvidenceGap`, `SloHealthInput`, `SloHealthSnapshot`, `SloHealthStatus`, `SloLatencyBreach`, `computeSloHealthSnapshot`, `judgeCollectedSloHealth`.

**Frontier stubs / TODOs:** [F14: Compliance-sensitive features](frontier/compliance.md) (2 markers).

### @bark/tokenpage

**Purpose:** The token page view-model: one typed object every surface renders.

**Status:** code written; tests passing

**Public API:**

- `@bark/tokenpage` ([src/index.ts](../packages/tokenpage/src/index.ts))
  - From [src/page.ts](../packages/tokenpage/src/page.ts): `Concentration`, `CostSummary`, `FlowSummary`, `LaunchState`, `PageIdentity`, `PageIdentityMismatch`, `PageSubject`, `Phase`, `RiskFactor`, `Severity`, `TokenIdentity`, `TokenPage`, `TokenPageInput`, `assertPageSubject`, `composeTokenPage`, `fairnessVerdict`, `launchPhase`.
  - From [src/html.ts](../packages/tokenpage/src/html.ts): `PageHtmlView`, `VenueRow`, `escapeHtml`, `renderHtmlPage`.
  - From [src/demo.ts](../packages/tokenpage/src/demo.ts): `DemoAlertSample`, `DemoOptions`, `renderDemoPage`.
  - From [src/believe-record.ts](../packages/tokenpage/src/believe-record.ts): `BelieveCoinRecord`, `BelieveCoinStatus`, `BelieveMarketSummary`, `parseBelieveCoinRecord`.
  - From [src/believe-badges.ts](../packages/tokenpage/src/believe-badges.ts): `BadgeTone`, `BelieveBadge`, `believeBadges`.
  - From [src/believe-page.ts](../packages/tokenpage/src/believe-page.ts): `renderBelievePage`.
  - From [src/risk-section.ts](../packages/tokenpage/src/risk-section.ts): `ObservedAbsentRiskFact`, `ObservedPresentRiskFact`, `RiskFact`, `RiskFactStatus`, `RiskSection`, `RiskSectionCoverage`, `RiskSectionRow`, `UnavailableRiskFact`, `UnknownRiskFact`, `buildRiskSection`.
  - From [src/holders-section.ts](../packages/tokenpage/src/holders-section.ts): `HOLDER_CONCENTRATION_THRESHOLDS`, `HoldersClusterFact`, `HoldersConcentrationLevel`, `HoldersDataAge`, `HoldersFact`, `HoldersFacts`, `HoldersSection`, `HoldersSectionClusterRow`, `HoldersSectionClusters`, `HoldersSectionConcentration`, `HoldersSectionCoverage`, `HoldersSectionIdentity`, `HoldersSectionInput`, `HoldersSectionRow`, `HoldersShareBound`, `composeHoldersSection`.
  - From [src/venues-section.ts](../packages/tokenpage/src/venues-section.ts): `BARK_POOL_FEE_BPS`, `PoolFact`, `PoolLiquidity`, `VenuePoolLine`, `VenueRouteFact`, `VenuesCoverage`, `VenuesSection`, `VenuesSectionInput`, `buildVenuesSection`.
  - From [src/tokenpage-trade-panel.ts](../packages/tokenpage/src/tokenpage-trade-panel.ts): `TradePanel`, `TradePanelFact`, `TradePanelInput`, `TradePanelNetwork`, `TradePanelPage`, `TradePanelPrice`, `TradePanelPriceText`, `TradePanelReading`, `TradePanelSide`, `TradePanelStatus`, `TradePanelTrade`, `TradePanelTradeLine`, `TradePanelTrades`, `buildTradePanel`.
  - From [src/tokenpage-graduation-progress.ts](../packages/tokenpage/src/tokenpage-graduation-progress.ts): `GRADUATION_STALE_AFTER_SECONDS`, `buildGraduationSection`, `graduationFacts`.
  - Types only from [src/tokenpage-graduation-progress.ts](../packages/tokenpage/src/tokenpage-graduation-progress.ts): `GraduationCurveAmounts`, `GraduationCurveReading`, `GraduationEvidence`, `GraduationMarket`, `GraduationMigration`, `GraduationProgressInput`, `GraduationRaise`, `GraduationReadings`, `GraduationSection`.
  - From [src/jupiter-zero-fee-preview.ts](../packages/tokenpage/src/jupiter-zero-fee-preview.ts): `JUPITER_PREVIEW_STALE_AFTER_SECONDS`, `JupiterPreview`, `JupiterPreviewAmount`, `JupiterPreviewBuild`, `JupiterPreviewInput`, `JupiterPreviewPage`, `JupiterPreviewReading`, `JupiterPreviewRouteStep`, `JupiterPreviewSection`, `JupiterPreviewStep`, `buildJupiterPreviewSection`, `jupiterPreviewFacts`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/txbuilder

**Purpose:** Instruction encoding for a Bark launch: create, configure, fund.

**Status:** code written; tests passing

**Public API:**

- `@bark/txbuilder` ([src/index.ts](../packages/txbuilder/src/index.ts))
  - From [src/instructions.ts](../packages/txbuilder/src/instructions.ts): `ATA_PROGRAM`, `AccountMeta`, `AuthorityType`, `Instruction`, `MINT_SIZE`, `SYSTEM_PROGRAM`, `TOKEN_PROGRAM`, `createAccount`, `createAta`, `initializeMint`, `mintTo`, `pubkeyBytes`, `setAuthority`, `u64`.
  - From [src/launch-plan.ts](../packages/txbuilder/src/launch-plan.ts): `LaunchPlanParams`, `PlanStep`, `assertPlanOrder`, `buildLaunchPlan`.
  - From [src/message.ts](../packages/txbuilder/src/message.ts): `CompiledMessage`, `MessageError`, `compileMessage`, `shortVec`.
  - From [src/signer.ts](../packages/txbuilder/src/signer.ts): `LocalKeypair`, `UnsupportedVersionError`, `assembleTransaction`, `keypairFromSeed`, `verifySignature`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/venues

**Purpose:** Venue adapters for Bark: one interface over Jupiter, DexScreener and the closed trading terminals, with their integration status made explicit.

**Status:** code written; tests passing

**Public API:**

- `@bark/venues` ([src/index.ts](../packages/venues/src/index.ts))
  - From [src/attribution.ts](../packages/venues/src/attribution.ts): `AttributionMechanism`, `FeeCheck`, `VENUE_ATTRIBUTION`, `checkFee`.
  - From [src/axiom.ts](../packages/venues/src/axiom.ts): `AxiomVenue`.
  - From [src/backpack.ts](../packages/venues/src/backpack.ts): `AssetParse`, `BACKPACK_BASE_URL`, `BackpackAsset`, `BackpackAssetToken`, `BackpackBasis`, `BackpackMarket`, `BackpackParse`, `BackpackTicker`, `BackpackVenue`, `DEFAULT_CHAIN_OVERRIDES`, `DEFAULT_CHAIN_POLICY`, `OverrideDoc`, `PreferredResolution`, `TokenResolution`, `chainSlug`, `describeOverrides`, `describePolicy`, `parseBackpackAssets`, `parseBackpackMarkets`, `parseBackpackTicker`, `perpBasis`, `resolvePreferred`, `resolveToken`, `resolveWithOverrides`.
  - From [src/birdeye.ts](../packages/venues/src/birdeye.ts): `BIRDEYE_BASE_URL`, `BirdeyeVenue`.
  - From [src/dexscreener.ts](../packages/venues/src/dexscreener.ts): `DexScreenerPair`, `DexScreenerVenue`.
  - From [src/goplus.ts](../packages/venues/src/goplus.ts): `AuthorityStatus`, `GoPlusAuthority`, `GoPlusAuthorityHolder`, `GoPlusFlags`, `GoPlusReading`, `GoPlusRiskRead`, `GoPlusTransferFee`, `GoPlusUnavailableReason`, `GoPlusUnknownReason`, `GoPlusVenue`, `SecurityFactor`, `TokenSecurity`, `decodeGoPlusTokenSecurity`, `securityFactors`.
  - From [src/helius.ts](../packages/venues/src/helius.ts): `DasAsset`, `HeliusOptions`, `HeliusVenue`.
  - From [src/fomo.ts](../packages/venues/src/fomo.ts): `FOMO_DATA_HOST`, `FomoVenue`, `FomoVenueOptions`.
  - From [src/http.ts](../packages/venues/src/http.ts): `HttpError`, `JsonClientOptions`, `JsonHttpClient`, `ReadJsonHttpClient`.
  - From [src/jupiter.ts](../packages/venues/src/jupiter.ts): `JupiterField`, `JupiterMarketSnapshot`, `JupiterToken`, `JupiterTokenFieldError`, `JupiterTokenFields`, `JupiterVenue`, `JupiterVenueOptions`, `hasJupiterTag`, `parseJupiterToken`.
  - From [src/jupiter-swap.ts](../packages/venues/src/jupiter-swap.ts): `JupiterQuote`, `JupiterRouteStep`, `JupiterSwapVenue`, `QuoteRequest`, `describeRoute`, `parseQuote`.
  - From [src/jupiter-swap-v2.ts](../packages/venues/src/jupiter-swap-v2.ts): `JupiterSwapV2Venue`, `JupiterV2ExecuteResult`, `JupiterV2Order`, `JupiterV2OrderRequest`, `JupiterV2RouteStep`, `isExpired`, `parseOrder`.
  - From [src/pyth.ts](../packages/venues/src/pyth.ts): `PythFeed`, `PythPrice`, `PythVenue`, `isStale`.
  - From [src/pumpfun.ts](../packages/venues/src/pumpfun.ts): `PUMP_FUN_API_HOST`, `PUMP_FUN_ENDPOINTS`, `PumpFunVenue`, `PumpFunVenueOptions`.
  - From [src/types.ts](../packages/venues/src/types.ts): `MarketSnapshot`, `TokenIdentity`, `VenueAdapter`, `VenueAuthRequiredError`, `VenueCapabilities`, `VenueUnavailableError`.
  - From [src/dexscreener-pairs.ts](../packages/venues/src/dexscreener-pairs.ts): `DexPairMeasurement`, `DexPairParse`, `DexPairRow`, `DexSpread`, `DexVenueSummary`, `liquidityUsdOf`, `measureDexScreenerPairs`, `numberOrNull`, `parseDexScreenerPairs`, `readDexScreenerPairList`, `summariseDexVenues`.
  - From [src/raydium-amm.ts](../packages/venues/src/raydium-amm.ts): `AMM_V4_ACCOUNT_SIZE`, `RAYDIUM_AMM_V4_PROGRAM_ID`, `RaydiumAmmV4Pool`, `RaydiumDecodeError`, `decodeRaydiumAmmV4`.
  - From [src/orca-whirlpool.ts](../packages/venues/src/orca-whirlpool.ts): `ORCA_WHIRLPOOL_PROGRAM_ID`, `OrcaDecodeError`, `OrcaWhirlpool`, `WHIRLPOOL_ACCOUNT_SIZE`, `WHIRLPOOL_DISCRIMINATOR`, `decodeOrcaWhirlpool`.
  - From [src/onchain-price.ts](../packages/venues/src/onchain-price.ts): `OrcaSpotPrice`, `RaydiumSpotPrice`, `VenueSpotPrice`, `clmmPriceFromSqrtPrice`, `dlmmPriceFromActiveId`, `orcaWhirlpoolSpotPrice`, `priceFromReserves`, `raydiumAmmSpotPrice`.
  - From [src/raydium-cpmm.ts](../packages/venues/src/raydium-cpmm.ts): `CPMM_POOL_DISCRIMINATOR`, `CPMM_POOL_SIZE`, `CpmmDecodeError`, `RAYDIUM_CPMM_PROGRAM_ID`, `RaydiumCpmmPool`, `decodeRaydiumCpmmPool`.
  - From [src/meteora-dlmm.ts](../packages/venues/src/meteora-dlmm.ts): `DlmmDecodeError`, `LB_PAIR_DISCRIMINATOR`, `LB_PAIR_SIZE`, `METEORA_DLMM_PROGRAM_ID`, `MeteoraLbPair`, `decodeMeteoraLbPair`.
  - From [src/raydium-clmm.ts](../packages/venues/src/raydium-clmm.ts): `CLMM_POOL_DISCRIMINATOR`, `CLMM_POOL_SIZE`, `ClmmDecodeError`, `RAYDIUM_CLMM_PROGRAM_ID`, `RaydiumClmmPool`, `decodeRaydiumClmmPool`.
  - From [src/chain-prices.ts](../packages/venues/src/chain-prices.ts): `ChainQuote`, `SOL_USDC_VENUES`, `VenueSpotPrice`, `readSolUsdcChainQuotes`, `spreadBps`, `summarizeQuotes`.
  - From [src/raydium-launchlab.ts](../packages/venues/src/raydium-launchlab.ts): `LAUNCHLAB_POOL_DISCRIMINATOR`, `LAUNCHLAB_POOL_SIZE`, `LaunchLabDecodeError`, `RAYDIUM_LAUNCHLAB_PROGRAM_ID`, `RaydiumLaunchPool`, `decodeRaydiumLaunchPool`, `launchPrice`.
  - From [src/launch-graduation.ts](../packages/venues/src/launch-graduation.ts): `GraduationSignal`, `GraduationState`, `LaunchProgress`, `graduationPercent`, `graduationSignal`, `graduationState`, `launchProgress`.
  - From [src/boop.ts](../packages/venues/src/boop.ts): `BOOP_CURVE_DISCRIMINATOR`, `BOOP_CURVE_SIZE`, `BOOP_PROGRAM_ID`, `BoopBondingCurve`, `BoopDecodeError`, `BoopProgress`, `boopPrice`, `boopProgress`, `decodeBoopBondingCurve`.
  - From [src/moonshot.ts](../packages/venues/src/moonshot.ts): `MOONSHOT_CURVE_DISCRIMINATOR`, `MOONSHOT_CURVE_SIZE`, `MOONSHOT_PROGRAM_ID`, `MoonshotCurve`, `MoonshotDecodeError`, `decodeMoonshotCurve`, `moonshotSold`.
  - From [src/spread-alert.ts](../packages/venues/src/spread-alert.ts): `SpreadAlert`, `spreadAlert`.
  - From [src/bonkswap.ts](../packages/venues/src/bonkswap.ts): `BONKSWAP_POOL_DISCRIMINATOR`, `BONKSWAP_POOL_SIZE`, `BONKSWAP_PROGRAM_ID`, `BonkswapDecodeError`, `BonkswapPool`, `bonkswapPriceFromBalances`, `bonkswapReserveRatio`, `bonkswapSpotPrice`, `decodeBonkswapPool`.
  - From [src/volatile-tokens.ts](../packages/venues/src/volatile-tokens.ts): `TokenLiquidityRow`, `VolatileOptions`, `VolatileToken`, `selectVolatileTokens`.
  - From [src/observation.ts](../packages/venues/src/observation.ts): `Observation`, `UnavailableReason`.
  - From [src/pair-identity.ts](../packages/venues/src/pair-identity.ts): `PairIdentityValidation`, `VenuePairIdentity`, `asRecord`, `isIdentity`, `validateDexPairIdentity`, `validateVenuePairIdentity`.
  - From [src/raydium-migration-events.ts](../packages/venues/src/raydium-migration-events.ts): `CpmmInitializationObservation`, `LaunchLabMigrationObservation`, `RaydiumIdentityDecodeResult`, `RaydiumInstructionObservation`, `decodeCpmmPoolInitialization`, `decodeLaunchLabMigration`.
  - From [src/rugcheck.ts](../packages/venues/src/rugcheck.ts): `RUGCHECK_BASE_URL`, `RUGCHECK_MAX_REPORT_BYTES`, `RUGCHECK_SOURCE`, `RugCheckAuthority`, `RugCheckFact`, `RugCheckFacts`, `RugCheckLocker`, `RugCheckOptions`, `RugCheckProviderView`, `RugCheckRead`, `RugCheckRisk`, `RugCheckTransferFee`, `RugCheckTransferFeeEntry`, `RugCheckUnavailableReason`, `RugCheckVenue`, `createRugCheckVenue`, `decodeRugCheckReport`.
  - From [src/lp-protection.ts](../packages/venues/src/lp-protection.ts): `LP_BURN_ADDRESSES`, `LP_LOCKERS`, `LpLock`, `LpLocker`, `LpPart`, `LpPoolFacts`, `LpProtection`, `LpProtectionFacts`, `LpShare`, `LpTokenAccount`, `LpUncountedLock`, `LpUncountedReason`, `LpUnlock`, `evaluateLpProtection`.
  - From [src/raydium-cpmm-quote.ts](../packages/venues/src/raydium-cpmm-quote.ts): `RAYDIUM_CPMM_FEE_RATE_DENOMINATOR`, `RaydiumCpmmAccruedFees`, `RaydiumCpmmFeeConfig`, `RaydiumCpmmQuote`, `RaydiumCpmmQuoteError`, `RaydiumCpmmQuoteErrorCode`, `RaydiumCpmmQuoteRequest`, `RaydiumCpmmQuoteResult`, `RaydiumCpmmVaultBalances`, `quoteRaydiumCpmmExactIn`, `quoteRaydiumCpmmExactOut`.
  - From [src/meteora-dlmm-quote.ts](../packages/venues/src/meteora-dlmm-quote.ts): `DLMM_BASIS_POINT_MAX`, `DLMM_FEE_PRECISION`, `DLMM_MAX_EXPONENTIAL`, `DLMM_MAX_FEE_RATE`, `DLMM_PAIR_STATUS_ENABLED`, `DlmmBin`, `DlmmBinFill`, `DlmmFeeParameters`, `DlmmFeeRates`, `DlmmInsufficientLiquidityError`, `DlmmQuote`, `DlmmQuoteError`, `DlmmQuoteRequest`, `DlmmSwapDirection`, `decodeDlmmFeeParameters`, `dlmmBinPrice`, `dlmmFeeRates`, `quoteDlmmExactIn`.
  - From [src/whirlpool-quote.ts](../packages/venues/src/whirlpool-quote.ts): `WHIRLPOOL_FEE_RATE_DENOMINATOR`, `WHIRLPOOL_MAX_FEE_RATE`, `WHIRLPOOL_MAX_PROTOCOL_FEE_RATE`, `WHIRLPOOL_MAX_SQRT_PRICE_X64`, `WHIRLPOOL_MAX_TICK_INDEX`, `WHIRLPOOL_MIN_SQRT_PRICE_X64`, `WHIRLPOOL_MIN_TICK_INDEX`, `WHIRLPOOL_PROTOCOL_FEE_RATE_DENOMINATOR`, `WhirlpoolQuote`, `WhirlpoolQuoteError`, `WhirlpoolQuoteErrorCode`, `WhirlpoolQuoteInput`, `WhirlpoolQuoteRequest`, `WhirlpoolQuoteResult`, `WhirlpoolRange`, `quoteWhirlpoolExactIn`, `quoteWhirlpoolExactOut`, `readWhirlpoolQuoteInput`, `whirlpoolSqrtPriceAtTick`.
  - From [src/launchlab-quote.ts](../packages/venues/src/launchlab-quote.ts): `LAUNCHLAB_CURVE_CONSTANT_PRODUCT`, `LAUNCHLAB_FEE_RATE_DENOMINATOR`, `LaunchLabCurvePool`, `LaunchLabCurveRequest`, `LaunchLabFeeRates`, `LaunchLabFeeSplit`, `LaunchLabGraduationDistance`, `LaunchLabGraduationResult`, `LaunchLabQuote`, `LaunchLabQuoteError`, `LaunchLabQuoteErrorCode`, `LaunchLabQuoteResult`, `LaunchLabTradeRequest`, `launchLabGraduationDistance`, `quoteLaunchLabBuyExactIn`, `quoteLaunchLabSellExactIn`.
  - From [src/route-table.ts](../packages/venues/src/route-table.ts): `CanonicalPair`, `PoolObservation`, `PoolReserves`, `RouteLiquidity`, `RouteTable`, `RouteTableRequest`, `RouteUnknownReason`, `VenueRoute`, `buildRouteTable`, `canonicalPair`.
  - From [src/price-consensus.ts](../packages/venues/src/price-consensus.ts): `DEFAULT_MIN_AGREEING`, `DecimalPrice`, `MAX_PRICE_DECIMALS`, `NoConsensusReason`, `PriceConsensus`, `PriceConsensusCounts`, `PriceConsensusOptions`, `PriceObservation`, `SourceSetAside`, `SourceVerdict`, `SourceVerdictKind`, `priceConsensus`.
  - From [src/launchlab-trade-ix.ts](../packages/venues/src/launchlab-trade-ix.ts): `LAUNCHLAB_DEVNET_PROGRAM_ID`, `LAUNCHLAB_DOCS_COMMIT`, `LAUNCHLAB_TRADE_ACCOUNT_ROLES`, `LAUNCHLAB_TRADE_SEEDS`, `LaunchLabTradeIxError`, `buildLaunchLabBuyExactIn`, `buildLaunchLabSellExactIn`, `isConfirmedLaunchLabTrade`.
  - Types only from [src/launchlab-trade-ix.ts](../packages/venues/src/launchlab-trade-ix.ts): `LaunchLabAccountMeta`, `LaunchLabConfirmedTradeTerms`, `LaunchLabSeedAddress`, `LaunchLabTradeInstruction`, `LaunchLabTradeIxErrorCode`, `LaunchLabTradeIxRequest`, `LaunchLabTradeRole`, `LaunchLabTradeRoleName`, `LaunchLabTradeSeed`.
  - From [src/launchlab-launch-ix.ts](../packages/venues/src/launchlab-launch-ix.ts): `LAUNCHLAB_BASE_MINT_DECIMALS`, `LAUNCHLAB_FULL_BURN_SCALE`, `LAUNCHLAB_GLOBAL_CONFIG_SEED`, `LAUNCHLAB_LAUNCH_ACCOUNT_ROLES`, `LAUNCHLAB_LAUNCH_IDL_RELEASE`, `LaunchLabLaunchIxError`, `buildLaunchLabInitializeV2`, `checkLaunchLabLaunchSigners`.
  - Types only from [src/launchlab-launch-ix.ts](../packages/venues/src/launchlab-launch-ix.ts): `LaunchLabLaunchCurve`, `LaunchLabLaunchInstruction`, `LaunchLabLaunchIxErrorCode`, `LaunchLabLaunchIxRequest`, `LaunchLabLaunchPlan`, `LaunchLabLaunchRole`, `LaunchLabLaunchRoleName`, `LaunchLabLaunchToken`.
  - From [src/launchlab-claim-read.ts](../packages/venues/src/launchlab-claim-read.ts): `LAUNCHLAB_FEE_VAULT_SEEDS`, `LaunchLabClaimReadError`, `launchLabFeeVaultAddresses`, `readLaunchLabClaimBalance`.
  - Types only from [src/launchlab-claim-read.ts](../packages/venues/src/launchlab-claim-read.ts): `LaunchLabClaimRead`, `LaunchLabClaimReadErrorCode`, `LaunchLabClaimReadPort`, `LaunchLabClaimReadRequest`, `LaunchLabClaimUnavailableReason`, `LaunchLabClaimUnknownReason`, `LaunchLabFeeVaultAddresses`, `LaunchLabFeeVaultKind`, `LaunchLabFeeVaultSeeds`, `LaunchLabVaultDerivation`, `LaunchLabVaultRead`.
  - From [src/launchlab-graduation-observe.ts](../packages/venues/src/launchlab-graduation-observe.ts): `DEVNET_SCALED_LABEL`, `DEVNET_SCALED_TARGET_CAP_LAMPORTS`, `LaunchLabGraduationError`, `RAYDIUM_DEVNET_PROGRAM_IDS`, `observeLaunchLabGraduation`.
  - Types only from [src/launchlab-graduation-observe.ts](../packages/venues/src/launchlab-graduation-observe.ts): `CreatorFeeSide`, `CurveStatus`, `GraduationAccountRead`, `GraduationCurve`, `GraduationLiveFee`, `GraduationLpProtection`, `GraduationLpRead`, `GraduationMigration`, `GraduationSuccessor`, `GraduationTransactionRead`, `LaunchLabGraduationErrorCode`, `LaunchLabGraduationReads`, `LaunchLabGraduationRecord`, `MigrationUnknownReason`.
  - From [src/venue-fee-configs.ts](../packages/venues/src/venue-fee-configs.ts): `VENUE_FEE_ACCOUNTS`, `VENUE_FEE_FIELD_NAMES`, `VenueFeeConfigError`, `decodeCpmmAmmConfigFees`, `decodeDammV2ConfigFees`, `decodeDammV2PoolFees`, `decodeDbcPoolConfigFees`, `decodeLaunchLabGlobalConfigFees`, `decodeLaunchLabPlatformConfigFees`, `observeVenueFees`.
  - Types only from [src/venue-fee-configs.ts](../packages/venues/src/venue-fee-configs.ts): `CpmmAmmConfigFees`, `DammV2BaseFee`, `DammV2ConfigFees`, `DammV2PoolFees`, `DbcBaseFee`, `DbcPoolConfigFees`, `FeeReading`, `LaunchLabGlobalConfigFees`, `LaunchLabPlatformConfigFees`, `MeteoraDynamicFee`, `VenueFeeAccountKind`, `VenueFeeAccountSpec`, `VenueFeeConfigErrorCode`, `VenueFeeFieldsByKind`, `VenueFeeReadings`.

**Frontier stubs / TODOs:** [F16: Money-moving audit remediation](audit/FIX-STATUS.md) (2 markers).

### @bark/wallet

**Purpose:** Wallet Standard capability checks and wallet selection.

**Status:** code written; tests passing

**Public API:**

- `@bark/wallet` ([src/index.ts](../packages/wallet/src/index.ts))
  - From [src/standard.ts](../packages/wallet/src/standard.ts): `Compatibility`, `REQUIRED_FEATURES`, `WalletAccount`, `WalletCapabilities`, `WalletError`, `WalletErrorCode`, `checkCompatibility`, `selectWallet`, `validateWallet`.

**Frontier stubs / TODOs:** No direct registered markers.

### @bark/wallet-tracking

**Purpose:** Private, synthetic wallet observation lists and read-only activity.

**Status:** code written; tests passing

**Public API:**

- `@bark/wallet-tracking` ([src/index.ts](../packages/wallet-tracking/src/index.ts))
  - From [src/types.ts](../packages/wallet-tracking/src/types.ts): `TrackWalletInput`, `TrackedWallet`, `TrackingChain`, `TrackingPage`, `TrackingPageOptions`, `WalletActivity`, `WalletActivityConflict`, `WalletActivityPage`, `WalletConflictReason`, `WalletFreshnessLevel`, `WalletTrackingRefresh`.
  - From [src/store.ts](../packages/wallet-tracking/src/store.ts): `WalletTrackingInputError`, `WalletTrackingStore`, `conflictingCopies`, `isWalletAddress`, `parseWalletTrackingFlag`, `walletTrackingReleaseStatus`.
  - From [src/alerts.ts](../packages/wallet-tracking/src/alerts.ts): `walletActivityNotificationAccess`, `walletActivityNotificationEvent`.
  - From [src/portfolio.ts](../packages/wallet-tracking/src/portfolio.ts): `PORTFOLIO_FRESHNESS_REASONS`, `PortfolioBalanceObservation`, `PortfolioCandleClose`, `PortfolioConflict`, `PortfolioFreshness`, `PortfolioFreshnessReason`, `PortfolioHolding`, `PortfolioPrice`, `PortfolioPriceObservation`, `PortfolioSnapshot`, `PortfolioStore`, `PortfolioStoreOptions`, `PortfolioTransferObservation`, `PortfolioView`, `portfolioFreshness`.
  - From [src/portfolio-privacy.ts](../packages/wallet-tracking/src/portfolio-privacy.ts): `portfolioPrivacyPort`.
  - From [src/portfolio-candles.ts](../packages/wallet-tracking/src/portfolio-candles.ts): `PortfolioCandleInterval`, `PortfolioCandleRequest`, `PortfolioCandleSource`, `readPortfolioCandleClose`.
  - From [src/activity-feed.ts](../packages/wallet-tracking/src/activity-feed.ts): `WALLET_FEED_FRESHNESS_REASONS`, `WalletActivityFeedConflict`, `WalletActivityFeedItem`, `WalletActivityFeedOptions`, `WalletActivityFeedPage`, `WalletFeedClock`, `WalletFeedFreshness`, `WalletFeedFreshnessReason`, `WalletFeedFreshnessReport`, `WalletFeedSide`, `walletActivityFeed`, `walletTradeFreshness`, `walletTradesFreshness`.
  - From [src/market-activity.ts](../packages/wallet-tracking/src/market-activity.ts): `MarketTradeRecord`, `PortfolioMarketActivity`, `PortfolioMarketActivityOptions`, `PortfolioMarketTrade`, `PortfolioMarketTradeStatus`, `portfolioMarketActivity`.
  - From [src/wallet-portfolio-market-positions.ts](../packages/wallet-tracking/src/wallet-portfolio-market-positions.ts): `PORTFOLIO_MARKET_POSITION_REASONS`, `PortfolioMarketCost`, `PortfolioMarketPosition`, `PortfolioMarketPositionReason`, `PortfolioMarketPositionStatus`, `PortfolioMarketPositions`, `PortfolioMarketPositionsOptions`, `portfolioMarketPositions`.
  - From [src/marketplace-fill-activity.ts](../packages/wallet-tracking/src/marketplace-fill-activity.ts): `MarketplaceFillReader`, `MarketplaceTapeFill`, `MarketplaceTapeGaps`, `WalletMarketplaceFill`, `WalletMarketplaceFillPage`, `WalletMarketplaceFillStatus`, `walletMarketplaceFills`.
  - From [src/wallet-stats.ts](../packages/wallet-tracking/src/wallet-stats.ts): `WalletMintStats`, `WalletStats`, `WalletStatsFigures`, `WalletStatsFill`, `WalletStatsOptions`, `WalletStatsUnknownReason`, `walletStats`.

**Frontier stubs / TODOs:** [F14: Compliance-sensitive features](frontier/compliance.md) (8 markers).

### @bark/webhooks

**Purpose:** Scoped synthetic read-only webhook subscriptions and delivery worker.

**Status:** code written; tests passing

**Public API:**

- `@bark/webhooks` ([src/index.ts](../packages/webhooks/src/index.ts))
  - From [src/types.ts](../packages/webhooks/src/types.ts): `DeliveryLog`, `SubscriptionInput`, `WEBHOOK_SCOPES`, `WebhookEvent`, `WebhookScope`, `WebhookSubscription`, `WebhookSubscriptionUsage`.
  - From [src/signatures.ts](../packages/webhooks/src/signatures.ts): `WEBHOOK_REPLAY_WINDOW_SECONDS`, `signWebhook`, `validWebhookTime`, `verifyWebhookSignature`.
  - From [src/service.ts](../packages/webhooks/src/service.ts): `WebhookInputError`, `WebhookService`, `WebhookServiceOptions`, `WebhookSubscriptionLimitError`.
  - From [src/sources.ts](../packages/webhooks/src/sources.ts): `AlertWebhookAudience`, `AlertWebhookSource`, `ListingWebhookAudience`, `alertFiredWebhookEvent`, `listingStatusWebhookEvent`, `projectObservedWebhookEvent`.
  - From [src/transport.ts](../packages/webhooks/src/transport.ts): `WebhookRequest`, `WebhookResolver`, `WebhookTarget`, `WebhookTransport`, `WebhookTransportError`, `WebhookTransportErrorCode`, `WebhookTransportOptions`, `createWebhookTransport`, `isPublicWebhookAddress`, `resolveWebhookTarget`, `validateWebhookUrl`.
  - From [src/delivery-preflight.ts](../packages/webhooks/src/delivery-preflight.ts): `WEBHOOK_PREFLIGHT_MAX_ADDRESSES`, `WEBHOOK_PREFLIGHT_MAX_BODY_BYTES`, `WebhookPreflightAccepted`, `WebhookPreflightInput`, `WebhookPreflightRefusal`, `WebhookPreflightRefused`, `WebhookPreflightResult`, `WebhookSignedHeaders`, `checkWebhookDeliveryPreflight`.

**Frontier stubs / TODOs:** [F14: Compliance-sensitive features](frontier/compliance.md) (2 markers).

### @bark/web

**Purpose:** Night Orchard workspace with a synthetic fixture preview, a separate live devnet mode, and accessible presentation components.

**Status:** code written; tests passing

**Public API:**

- `@bark/web` ([src/index.ts](../apps/web/src/index.ts))
  - Declared: `App`, `CheckedTransaction`, `LiveAccount`, `LiveBuilder`, `LiveConfirmation`, `LiveDevnetPorts`, `LiveTransport`, `LiveVenue`, `LiveWallet`, `TransactionRequest`, `VenueTrade`, `WRAPPED_SOL`, `openWorkspace`, `readUnsigned`, `sameOriginPorts`.
  - From [src/data.ts](../apps/web/src/data.ts): `LiveQuoteRequest`, `LiveReads`, `liveReads`.

**Frontier stubs / TODOs:** No direct registered markers.
