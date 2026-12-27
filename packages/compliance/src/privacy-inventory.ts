/**
 * Synthetic job coverage inventory. The privacy data-map gate cross-checks the
 * declarations against docs/privacy-data-map.md. These dispositions are test
 * adapter contracts only, not retention policy or authority to change a store.
 */
export const PRIVACY_STORES = [
  { id: "alerts", retentionKey: "retention.alerts.seconds", disposition: "purge" },
  { id: "api-quota", retentionKey: "retention.api-quota.seconds", disposition: "purge" },
  { id: "auth-keys", retentionKey: "retention.auth-keys.seconds", disposition: "review-required" },
  { id: "auth-bindings", retentionKey: "retention.auth-bindings.seconds", disposition: "review-required" },
  { id: "alpha-access", retentionKey: "retention.alpha-access.seconds", disposition: "review-required" },
  { id: "cli-cache", retentionKey: "retention.cli-cache.seconds", disposition: "purge" },
  { id: "community-content", retentionKey: "retention.community-content.seconds", disposition: "purge" },
  { id: "community-preferences", retentionKey: "retention.community-preferences.seconds", disposition: "purge" },
  { id: "help-content", retentionKey: "retention.help-content.seconds", disposition: "review-required" },
  { id: "creator-content", retentionKey: "retention.creator-content.seconds", disposition: "purge" },
  { id: "social-domain", retentionKey: "retention.social-domain.seconds", disposition: "purge" },
  { id: "social-moderation", retentionKey: "retention.social-moderation.seconds", disposition: "retain-history" },
  { id: "social-consent", retentionKey: "retention.social-consent.seconds", disposition: "retain-history" },
  { id: "moderation-workspace", retentionKey: "retention.moderation-workspace.seconds", disposition: "retain-history" },
  { id: "evidence", retentionKey: "retention.evidence.seconds", disposition: "review-required" },
  { id: "eval-cache", retentionKey: "retention.eval-cache.seconds", disposition: "purge" },
  { id: "execution", retentionKey: "retention.execution.seconds", disposition: "retain-history" },
  { id: "indexer", retentionKey: "retention.indexer.seconds", disposition: "review-required" },
  { id: "labels", retentionKey: "retention.labels.seconds", disposition: "review-required" },
  { id: "launch-claims", retentionKey: "retention.launch-claims.seconds", disposition: "retain-history" },
  { id: "ledger", retentionKey: "retention.ledger.seconds", disposition: "retain-history" },
  { id: "lifecycle", retentionKey: "retention.lifecycle.seconds", disposition: "retain-history" },
  { id: "market-listings", retentionKey: "retention.market-listings.seconds", disposition: "retain-history" },
  { id: "market-search", retentionKey: "retention.market-search.seconds", disposition: "purge" },
  { id: "market-alert-watchlists", retentionKey: "retention.market-alert-watchlists.seconds", disposition: "purge" },
  { id: "market-watchlists", retentionKey: "retention.market-watchlists.seconds", disposition: "purge" },
  { id: "market-data", retentionKey: "retention.market-data.seconds", disposition: "review-required" },
  { id: "messaging-domain", retentionKey: "retention.messaging-domain.seconds", disposition: "purge" },
  { id: "messaging-moderation", retentionKey: "retention.messaging-moderation.seconds", disposition: "retain-history" },
  { id: "notifications", retentionKey: "retention.notifications.seconds", disposition: "purge" },
  { id: "paper", retentionKey: "retention.paper.seconds", disposition: "retain-history" },
  { id: "paper-ranking-visibility", retentionKey: "retention.paper-ranking-visibility.seconds", disposition: "review-required" },
  { id: "paper-records", retentionKey: "retention.paper-records.seconds", disposition: "retain-history" },
  { id: "project", retentionKey: "retention.project.seconds", disposition: "retain-history" },
  { id: "projection", retentionKey: "retention.projection.seconds", disposition: "purge" },
  { id: "runner-events", retentionKey: "retention.runner-events.seconds", disposition: "retain-history" },
  { id: "search", retentionKey: "retention.search.seconds", disposition: "purge" },
  { id: "server-idempotency", retentionKey: "retention.server-idempotency.seconds", disposition: "retain-history" },
  { id: "support", retentionKey: "retention.support.seconds", disposition: "retain-history" },
  { id: "replay-scratch", retentionKey: "retention.replay-scratch.seconds", disposition: "review-required" },
  { id: "product-analytics", retentionKey: "retention.product-analytics.seconds", disposition: "review-required" },
  { id: "telemetry", retentionKey: "retention.telemetry.seconds", disposition: "retain-history" },
  { id: "wallet-portfolio", retentionKey: "retention.wallet-portfolio.seconds", disposition: "purge" },
  { id: "wallet-tracking", retentionKey: "retention.wallet-tracking.seconds", disposition: "purge" },
  { id: "stream", retentionKey: "retention.stream.seconds", disposition: "purge" },
  { id: "privacy-requests", retentionKey: "retention.privacy-requests.seconds", disposition: "review-required" },
] as const;
for (const store of PRIVACY_STORES) Object.freeze(store);
Object.freeze(PRIVACY_STORES);

export type PrivacyStoreId = typeof PRIVACY_STORES[number]["id"];
export type PrivacyStoreDefinition = typeof PRIVACY_STORES[number];
