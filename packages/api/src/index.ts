/**
 * @bark/api - the HTTP contract as data.
 *
 * Routes, auth, rate limits, pagination and error shapes in one place, so the widget, the CLI and
 * any future client build against the same table rather than against three interpretations of a
 * README.
 */

export * from "./routes.js";
export * from "./pagination.js";
export * from "./http.js";
export * from "./launchpad.js";
export * from "./launch-discovery-feed.js";

export * from "./wire-schema.js";
export * from "./wire.js";
export { MARKET_CANDLE_PATH, MARKET_CANDLE_DISCLOSURE, MARKET_CANDLE_MAX_BUCKETS, MARKET_CANDLE_IDENTIFIER_PATTERN } from "./wire-candles.js";

export * from "./views/r1/core.js";
export * from "./views/r1/account.js";
export * from "./views/r1/community.js";
export * from "./views/r1/support.js";

export * from "./views/r2/common.js";
export * from "./views/r2/market.js";
export * from "./views/r2/social.js";
export * from "./views/r2/paper.js";
export * from "./views/r2/conditional.js";
export * from "./jupiter-zero-fee-preview.js";

export type { NotificationInboxItem, NotificationInboxPage, NotificationAcknowledgement } from "./wire-notify.js";
export * from "./wire-watchlists.js";
export { WEBHOOK_SUBSCRIPTION_ID_PATTERN } from "./wire-webhooks.js";
export type { WebhookScopeDto, WebhookSubscriptionInput, WebhookSubscriptionDto, WebhookCreatedDto, WebhookSubscriptionListDto, WebhookDeletedDto, WebhookDeliveryLogDto, WebhookDeliveryLogsDto } from "./wire-webhooks.js";

export type { SearchPage, SearchRankingComponents, SearchResultItem } from "./wire-search.js";

export type { WalletTrackingRecord, WalletTrackingPage, WalletTrackingInput, WalletTrackingDeletion,
  WalletActivityItem, WalletActivityPage, WalletActivityProvenance, WalletActivityInterval, WalletActivityGap, PortfolioPrice, PortfolioHolding, PortfolioSnapshot, PortfolioHistory } from "./wire-wallet-tracking.js";

export type { ModerationTargetKind, ModerationReasonCode, ModerationPolicyArea, ModerationSeverity, ModerationDecisionAction, ModerationTargetDto,
  ModerationReportInput, ModerationDecisionInput, ModerationAppealInput, ModerationAppealReviewInput,
  ModerationReceiptDto, ModerationSweepDto, ModerationCaseDto, ModerationCasePage } from "./wire-moderation.js";

export type { CreatorMetadata, CreatorDraftInput, CreatorDraftVersion, CreatorValidationReport, CreatorValidationIssue,
  CreatorMediaInput, CreatorMediaRecord, CreatorSubmitInput, CreatorLaunchRequest, CreatorContentSnapshotDto,
  CreatorAnnouncementEditInput, CreatorAnnouncementPublishInput, CreatorAnnouncementRevision, CreatorAnnouncementSnapshot } from "./wire-creator.js";

export type { SupportRoutingCategory, SupportAssignment, SupportAssignmentInput, SupportRoutingEvent, SupportRoutingSnapshot,
  SupportQueueSnapshot, SupportAttachmentType, SupportAttachmentInput, SupportAttachmentMetadata, SupportAttachmentRecord,
  SupportSlaMetric, SupportSlaCategory, SupportSlaReport, SupportExportEntryType, SupportCaseExport } from "./wire-support.js";

export type { ListingRequestState, ListingRemovalReason, ListingAppealOutcome, ListingAssetDto, ListingSubmitInput,
  ListingRemoveInput, ListingAppealInput, ListingAppealDecisionInput, ListingMutationReceipt, ListingRequestDto,
  ListingRequestPage, ListingRemovalNoticeDto } from "./wire-listing.js";

export * from "./wire-paper-records.js";

export * from "./limit-policy.js";

export * from "./limits.js";

export type { PrivacyRequestKind, PrivacyRequestInput, PrivacyRequestDto, PrivacyStoreProgress, PrivacyStoreReason, PrivacyStoreStatus, PrivacyExportRow, PrivacyBundleDto } from "./wire-privacy.js";

export * from "./wire-rankings.js";

export * from "./wire-help-content.js";
