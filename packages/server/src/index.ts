/**
 * @bark/server - the read routes, over a file store.
 *
 * Implements what the store can answer; says 501 with a reason for what it cannot. An empty object
 * would be indistinguishable from "no data" to every client.
 */

export * from "./server.js";
export * from "./shutdown.js";
export * from "./metrics.js";
export type { LaunchpadOptions } from "./routes/launchpad/http.js";
export * from "./routes/launchpad/identity.js";
export type * from "./routes/launchpad/ports.js";
export * from "./routes/launchpad/idempotency.js";
export type { MarketOptions } from "./routes/market/http.js";
export { LIVE_MARKET_TYPE, LIVE_PORTFOLIO_TYPE } from "./server-live-market-portfolio.js";
export type {
  LiveFeedReport, LiveMarketBody, LiveMarketRow, LiveMarketSource, LiveNetwork, LivePortfolioBody, LivePortfolioSource,
  LiveStaleReason, LiveWalletGap, LiveWalletSnapshot, LiveWalletToken, LiveWalletView,
} from "./server-live-market-portfolio.js";
export type { IntelOptions } from "./routes/intel/read.js";
export type { SocialOptions, SocialPrincipalBinding } from "./routes/social/http.js";

export type { R1Options } from "./routes/r1/http.js";
export type { R1PeripheralPorts } from "./routes/r1/peripheral.js";
export type { R2Options } from "./routes/r2/http.js";
export type { R2MarketPorts } from "./routes/r2/market.js";
export type { R2SocialPorts } from "./routes/r2/social.js";
export type { R2PaperPorts } from "./routes/r2/paper.js";
export type { R2WatchlistPorts, R2EmbedPorts } from "./routes/r2/conditional.js";

export type { NotificationOptions, NotificationPrincipalBinding } from "./routes/notify/http.js";
export type { WatchlistOptions, WatchlistPrincipalBinding } from "./routes/watchlists/http.js";
export type { WebhookOptions, WebhookPrincipalBinding } from "./routes/webhooks/http.js";

export type { SearchOptions } from "./routes/search/http.js";

export type { WalletTrackingOptions, WalletTrackingPrincipalBinding } from "./routes/wallet-tracking/http.js";

export type { ModerationOptions, ModerationPrincipalBinding } from "./routes/moderation/http.js";

export type { CreatorOptions, CreatorPrincipalBinding } from "./routes/creator/http.js";

export type { SupportOptions, SupportPrincipalBinding, SupportService } from "./routes/support/http.js";

export type { ListingWorkflowOptions, ListingPrincipalBinding } from "./routes/listing/http.js";

export type { PaperRecordsOptions, PaperPrincipalBinding } from "./routes/paper/http.js";

export type { RateLimiterOptions, AbuseSignalRecord } from "./rate-limit.js";
export type { HttpSecurityOptions } from "./http-security.js";

export type { PrivacyOptions, PrivacyPrincipalBinding } from "./routes/privacy/http.js";

export type { HttpLimitsOptions } from "./http-limits.js";

export type { RankingOptions } from "./routes/rankings/http.js";

export type { HelpContentOptions } from "./routes/help-content/http.js";
