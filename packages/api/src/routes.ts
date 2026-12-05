/**
 * The HTTP contract.
 *
 * Routes are data, not code: a single table describes every endpoint, who may call it, how often,
 * and what it returns. The widget, the CLI and any future mobile client read the same table, which
 * is the difference between three clients that agree and three clients that drift.
 *
 * Nothing here performs IO. Matching, validation and header construction are pure so the contract
 * can be tested without a server - and so the server cannot quietly diverge from the contract.
 */

import type { LaunchpadRoutePolicy } from "./launchpad.js";
import { MARKET_CANDLE_PATH } from "./wire-candles.js";

/** Marketplace listing administration uses the existing explicit admin key scope. */
export type MarketScope = "public" | "admin";

/** Social writes require the ordinary read scope AND an explicit host social-write grant. */
export type SocialScope = "read" | "read+social-write";

/** Host-bound moderation roles are separate from ordinary key scopes. */
export type ModerationScope = "read+moderation-queue" | "read+moderation-own" | "read+reporter-write" | "read+moderation-staff" | "read+moderation-decision" | "read+appeal-review";

/** Owner-scoped, synthetic creator content; separate from launch grants. */
export type CreatorScope = "read+creator" | "read+creator-write";

/** Host-bound support grants are independent of payment and ordinary key authority. */
export type SupportScope = "read+support-owner" | "read+support-owner-write" | "read+support-admin" | "read+support-admin-write";

/** Exact admin-key scope plus one explicit, mutually exclusive host workflow role. */
export type ListingScope = "admin+listing-principal" | "admin+listing-requester" | "admin+listing-reviewer" | "admin+listing-independent-reviewer" | "public-notice";

export type Method = "GET" | "POST";

export type AuthMode = "none" | "key";

export interface RateLimit {
  windowSeconds: number;
  max: number;
}

export interface RouteDef extends Partial<LaunchpadRoutePolicy> {
  method: Method;
  /** Explicit key scope for infrastructure routes, independent of trade authority. */
  requiredScope?: "admin";
  /** Separate from legacy POST routes: listing writes are admin-only, not trade operations. */
  marketScope?: MarketScope;
  /** Synthetic R1 view routes also require an explicit bound launchpad:read grant. */
  r1Scope?: "read";
  /** Synthetic-only release-two read views; listing metadata requires exact admin authority. */
  r2Scope?: "read" | "admin";
  /** Private synthetic intelligence, exact read-key scope. */
  intelScope?: "read";
  /** Separate nonfinancial scope: never implied by trade/admin scope. */
  socialScope?: SocialScope;
  /** Explicitly configured private notifications; same read/write grant semantics as social. */
  notifyScope?: SocialScope;
  /** Synthetic search requires a current host-bound read principal. */
  searchScope?: "read";
  /** Conditional synthetic tracking with a private principal and explicit metadata-write grant. */
  walletTrackingScope?: SocialScope;
  /** Synthetic local moderation workspace; staff/independent review are separate grants. */
  moderationScope?: ModerationScope;
  /** Synthetic content only; no execution or market authority. */
  creatorScope?: CreatorScope;
  /** Synthetic-only support metadata and reporting. */
  supportScope?: SupportScope;
  /** Local synthetic listing workflow and separately granted public notice. */
  listingScope?: ListingScope;
  /** Private synthetic paper records only; never implies trade authority. */
  paperScope?: "read" | "read+paper-write";
  /** Path pattern with :params. */
  path: string;
  auth: AuthMode;
  rateLimit: RateLimit;
  /**
   * The body type a client should expect. Declared here so a document route is visible in the route
   * table rather than only in the handler that happens to write the header.
   */
  responseType?: "json" | "html" | "svg" | "text";
  /** What the endpoint returns, in one sentence, for documentation. */
  description: string;
}

// TODO(Q03): planning-only budgets, reusing the existing rate-limit mechanism.
export const LAUNCHPAD_ROUTES: RouteDef[] = [
  { method: "POST", path: "/launchpad/projects", auth: "key", launchpadScope: "launchpad:draft",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "create a project draft without financial effects" },
  { method: "GET", path: "/launchpad/projects/:projectId", auth: "key", launchpadScope: "launchpad:read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read the account's project draft" },
  { method: "GET", path: "/launchpad/projects/:projectId/quote", auth: "key", launchpadScope: "launchpad:read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read a recorded quote without initiating an effect" },
  { method: "GET", path: "/launchpad/projects/:projectId/lifecycle", auth: "key", launchpadScope: "launchpad:read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read recorded lifecycle observations" },
  { method: "GET", path: "/launchpad/discovery", auth: "key", launchpadScope: "launchpad:read",
    rateLimit: { windowSeconds: 60, max: 60 }, description: "list evidence-qualified discovery observations" },
  { method: "GET", path: "/launchpad/projects/:projectId/claim-status", auth: "key", launchpadScope: "launchpad:read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read claim record presence, not eligibility" },
  { method: "GET", path: "/launchpad/projects/:projectId/receipts", auth: "key", launchpadScope: "launchpad:read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "list account-scoped claim receipts" },
  { method: "POST", path: "/launchpad/projects/:projectId/consent", auth: "key", launchpadScope: "launchpad:consent",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "submit consent (frontier pending)" },
  { method: "POST", path: "/launchpad/projects/:projectId/claims", auth: "key", launchpadScope: "launchpad:claim",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "request a claim (frontier pending)" },
];

/** Release-one views are GET-only and require both read authority and a launchpad binding. */
export const R1_ROUTES: RouteDef[] = [
  { method: "GET", path: "/v1/views/r1/discovery", auth: "key", r1Scope: "read",
    rateLimit: { windowSeconds: 60, max: 60 }, description: "read release-one discovery observations" },
  { method: "GET", path: "/v1/views/r1/studio/:projectId", auth: "key", r1Scope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read stored draft and disabled studio preview" },
  { method: "GET", path: "/v1/views/r1/project/:projectId", auth: "key", r1Scope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read project and lifecycle observations" },
  { method: "GET", path: "/v1/views/r1/quote-review/:projectId", auth: "key", r1Scope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read disabled quote review terms" },
  { method: "GET", path: "/v1/views/r1/activity/:projectId", auth: "key", r1Scope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read scoped activity and receipt records" },
  { method: "GET", path: "/v1/views/r1/lifecycle/:projectId", auth: "key", r1Scope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read observed lifecycle and migration status" },
  { method: "GET", path: "/v1/views/r1/claims/:projectId", auth: "key", r1Scope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read claim record presence and disabled entitlement" },
  { method: "GET", path: "/v1/views/r1/account", auth: "key", r1Scope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read bound account context without wallet operations" },
  { method: "GET", path: "/v1/views/r1/community/:projectId", auth: "key", r1Scope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read scoped synthetic project community" },
  { method: "GET", path: "/v1/views/r1/support", auth: "key", r1Scope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read synthetic scoped support case history" },
];

/** Release-two views are GET-only; exact host read/admin scopes, no effect routes. */
export const R2_ROUTES: RouteDef[] = [
  { method: "GET", path: "/v1/views/r2/marketplace", auth: "key", r2Scope: "read",
    rateLimit: { windowSeconds: 60, max: 60 }, description: "read listed marketplace snapshot" },
  { method: "GET", path: "/v1/views/r2/terminal/:projectId", auth: "key", r2Scope: "read",
    rateLimit: { windowSeconds: 60, max: 60 }, description: "read token detail and non-binding route preview" },
  { method: "GET", path: "/v1/views/r2/intelligence/:projectId", auth: "key", r2Scope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read scoped research observations" },
  { method: "GET", path: "/v1/views/r2/watchlist", auth: "key", r2Scope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read conditional private watchlists" },
  { method: "GET", path: "/v1/views/r2/community/:projectId", auth: "key", r2Scope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read scoped project community" },
  { method: "GET", path: "/v1/views/r2/profile/:principalId", auth: "key", r2Scope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read visible synthetic profile and own preferences" },
  { method: "GET", path: "/v1/views/r2/moderation", auth: "key", r2Scope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read own moderation and appeal records" },
  { method: "GET", path: "/v1/views/r2/paper/account", auth: "key", r2Scope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read explicit paper account reporting observations" },
  { method: "GET", path: "/v1/views/r2/paper/trade", auth: "key", r2Scope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read disabled paper review and recorded receipts" },
  { method: "GET", path: "/v1/views/r2/listing-ops/:projectId", auth: "key", r2Scope: "admin",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read administrative listing observations" },
  { method: "GET", path: "/v1/views/r2/embed/:projectId", auth: "key", r2Scope: "read",
    rateLimit: { windowSeconds: 60, max: 60 }, description: "read conditional synthetic chart preview" },
];

/** Default-off local paper record transport. No quote issuance or fill submission. */
export const PAPER_ROUTES: RouteDef[] = [
  { method: "POST", path: "/v1/paper/accounts", auth: "key", paperScope: "read+paper-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "create a fictional account for the bound creator" },
  { method: "GET", path: "/v1/paper/accounts/:accountId", auth: "key", paperScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read own fictional account and balance snapshot" },
  { method: "GET", path: "/v1/paper/accounts/:accountId/orders", auth: "key", paperScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "page through own paper order records including terminal states" },
  { method: "POST", path: "/v1/paper/accounts/:accountId/orders/create", auth: "key", paperScope: "read+paper-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "register a paper market or limit intent as a record only" },
  { method: "POST", path: "/v1/paper/accounts/:accountId/orders/:orderId/cancel", auth: "key", paperScope: "read+paper-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "cancel an open fictional order record" },
  { method: "POST", path: "/v1/paper/accounts/:accountId/reset", auth: "key", paperScope: "read+paper-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "retire own fictional account and start a new account without carryover" },
  { method: "GET", path: "/v1/paper/accounts/:accountId/archive", auth: "key", paperScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read the archived fictional account snapshot summary" },
  { method: "GET", path: "/v1/paper/accounts/:accountId/export", auth: "key", paperScope: "read",
    rateLimit: { windowSeconds: 60, max: 20 }, description: "export own paper records as exact JSON or CSV content" },
  { method: "GET", path: "/v1/paper/accounts/:accountId/performance", auth: "key", paperScope: "read",
    rateLimit: { windowSeconds: 60, max: 60 }, description: "read supplied reporting-only reference paper performance" },
  { method: "GET", path: "/v1/paper/accounts/:accountId/rules", auth: "key", paperScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read unavailable competitions and leaderboards disclosure" },
];

/** Discovery, display analytics and quote previews; no order, custody or transaction endpoints. */
export const MARKET_ROUTES: RouteDef[] = [
  { method: "GET", path: MARKET_CANDLE_PATH, auth: "none", marketScope: "public",
    rateLimit: { windowSeconds: 60, max: 60 }, description: "read display-only observed trade candles and 24h statistics" },
  { method: "GET", path: "/market/discovery", auth: "none", marketScope: "public",
    rateLimit: { windowSeconds: 60, max: 60 }, description: "discover listed projects with observation coverage" },
  { method: "GET", path: "/market/search", auth: "none", marketScope: "public",
    rateLimit: { windowSeconds: 60, max: 60 }, description: "search listed tokens using disclosed data ranking inputs" },
  { method: "GET", path: "/market/projects/:projectId", auth: "none", marketScope: "public",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read a project page and its listing status" },
  { method: "GET", path: "/market/projects/:projectId/holders", auth: "none", marketScope: "public",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read holder observations with coverage" },
  { method: "GET", path: "/market/projects/:projectId/evidence", auth: "none", marketScope: "public",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read evidence and source coverage" },
  { method: "GET", path: "/market/projects/:projectId/quote", auth: "none", marketScope: "public",
    rateLimit: { windowSeconds: 60, max: 60 }, description: "preview a read-only venue route quote" },
  { method: "POST", path: "/market/projects/:projectId/admission", auth: "key", marketScope: "admin",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "record the configured listing admission policy decision" },
  { method: "POST", path: "/market/projects/:projectId/delist", auth: "key", marketScope: "admin",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "remove a listing while retaining the project and history" },
];

export const INTEL_ROUTES: RouteDef[] = [
  { method: "GET", path: "/intel/tokens/:mint/evidence", auth: "key", intelScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read token research observations with model limitations" },
  { method: "GET", path: "/intel/creators/:address/history", auth: "key", intelScope: "read",
    rateLimit: { windowSeconds: 60, max: 60 }, description: "read bounded prior project observations for one creator address" },
  { method: "GET", path: "/intel/tokens/:mint/holders", auth: "key", intelScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read exact holder snapshot fractions and coverage" },
];

/** Local, explicitly configured social read and authoring routes; no promotion transport. */
export const SOCIAL_ROUTES: RouteDef[] = [
  { method: "GET", path: "/social/profiles/:principalId", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read a visible profile with per-wallet opt-ins" },
  { method: "POST", path: "/social/profile", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "create or edit own profile" },
  { method: "POST", path: "/social/profile/wallet", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "set visibility for one own declared wallet association" },
  { method: "GET", path: "/social/relations", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read own follows and friendship requests" },
  { method: "POST", path: "/social/follows/:principalId", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "set own follow relationship" },
  { method: "POST", path: "/social/friendships/:principalId", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "request, accept or revoke a friendship" },
  { method: "POST", path: "/social/preferences/:principalId", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "set own block or mute preference" },
  { method: "POST", path: "/social/posts", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "publish an authored Ruff or thesis" },
  { method: "GET", path: "/social/posts/:postId", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read the currently visible Ruff or thesis" },
  { method: "POST", path: "/social/posts/:postId/edit", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "append an authored edit to a post" },
  { method: "GET", path: "/social/posts/:postId/history", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read own append-only post edit history" },
  { method: "GET", path: "/social/feed/home", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "pull the viewer followed feed" },
  { method: "GET", path: "/social/feed/profile/:principalId", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "pull a visible profile feed" },
  { method: "GET", path: "/social/feed/asset/:assetId", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "pull an asset linked post feed" },
  { method: "POST", path: "/social/posts/:postId/consent", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "grant or revoke own per-post promotional reuse consent" },
  { method: "GET", path: "/social/posts/:postId/consents", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read own promotional consent state and audit records" },
  { method: "POST", path: "/social/moderation/actions", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "record reversible moderation of a social profile or post" },
  { method: "GET", path: "/social/moderation", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read own affected moderation actions" },
  { method: "POST", path: "/social/moderation/:actionId/reversal", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "reverse a permitted social moderation action" },
  { method: "POST", path: "/social/moderation/:actionId/appeal", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "submit an affected-user appeal" },
  { method: "GET", path: "/social/appeals", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read own appeals and decisions" },
  { method: "GET", path: "/social/appeals/:appealId", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read the assigned independent review case" },
  { method: "POST", path: "/social/appeals/:appealId/decision", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "record an assigned independent appeal decision" },
];

/** Explicitly configured private messaging routes; no push or transport. */
export const MESSAGING_ROUTES: RouteDef[] = [
  { method: "POST", path: "/social/rooms/create", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "create a room with explicit kind and ownership" },
  { method: "GET", path: "/social/rooms/list", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "list rooms with a current membership invitation" },
  { method: "GET", path: "/social/rooms/:roomId/eligibility", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read current room access eligibility" },
  { method: "GET", path: "/social/rooms/:roomId/memberships", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read room membership records within viewer scope" },
  { method: "POST", path: "/social/rooms/:roomId/memberships/:principalId", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "invite, join or leave a room within membership authority" },
  { method: "GET", path: "/social/rooms/:roomId/messages", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "pull currently eligible room messages" },
  { method: "POST", path: "/social/rooms/:roomId/messages/send", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "append a room message" },
  { method: "POST", path: "/social/rooms/:roomId/messages/:messageId/edit", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "append an authorized room message edit or revision restoration" },
  { method: "POST", path: "/social/rooms/:roomId/messages/:messageId/deletion", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "set reversible room message deletion before retention expiry" },
  { method: "GET", path: "/social/rooms/:roomId/events", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "pull scoped room message event metadata" },
  { method: "GET", path: "/social/dm/conversations", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "list viewer's own conversations" },
  { method: "POST", path: "/social/dm/conversations/open", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "open a direct conversation between friends" },
  { method: "GET", path: "/social/dm/conversations/:conversationId/messages", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "pull participant-visible DM messages" },
  { method: "POST", path: "/social/dm/conversations/:conversationId/messages/send", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "append a direct message" },
  { method: "POST", path: "/social/dm/conversations/:conversationId/messages/:messageId/edit", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "append an authorized direct message edit or revision restoration" },
  { method: "POST", path: "/social/dm/conversations/:conversationId/messages/:messageId/deletion", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "set reversible DM deletion as its author before retention expiry" },
  { method: "GET", path: "/social/dm/conversations/:conversationId/events", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "pull participant-scoped DM event metadata" },
  { method: "GET", path: "/social/dm/requests", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read viewer's own message requests" },
  { method: "POST", path: "/social/dm/requests/send", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 5 }, description: "send a nonfriend message request" },
  { method: "POST", path: "/social/dm/requests/:requestId/decision", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 5 }, description: "accept, decline or block a message request" },
  { method: "POST", path: "/social/rooms/reports/send", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "report one visible room message" },
  { method: "GET", path: "/social/rooms/reports/:reportId", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read one authorized reported room message" },
  { method: "POST", path: "/social/rooms/moderation/actions", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "record reversible scoped room message moderation" },
  { method: "GET", path: "/social/rooms/moderation", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read own affected room message moderation actions" },
  { method: "POST", path: "/social/rooms/moderation/:actionId/reversal", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "reverse an authorized room message moderation action" },
  { method: "POST", path: "/social/rooms/moderation/:actionId/appeal", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "submit an affected-author room message appeal" },
  { method: "GET", path: "/social/rooms/appeals", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read own room message appeals and decisions" },
  { method: "GET", path: "/social/rooms/appeals/:appealId", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read one assigned independent room message review case" },
  { method: "POST", path: "/social/rooms/appeals/:appealId/decision", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "record assigned independent room message appeal decision" },
  { method: "POST", path: "/social/dm/reports/send", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "report one visible DM message" },
  { method: "GET", path: "/social/dm/reports/:reportId", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read one authorized reported DM message" },
  { method: "POST", path: "/social/dm/moderation/actions", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "record reversible scoped DM message moderation" },
  { method: "GET", path: "/social/dm/moderation", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read own affected DM message moderation actions" },
  { method: "POST", path: "/social/dm/moderation/:actionId/reversal", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "reverse an authorized DM message moderation action" },
  { method: "POST", path: "/social/dm/moderation/:actionId/appeal", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "submit an affected-author DM message appeal" },
  { method: "GET", path: "/social/dm/appeals", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read own DM message appeals and decisions" },
  { method: "GET", path: "/social/dm/appeals/:appealId", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read one assigned independent DM message review case" },
  { method: "POST", path: "/social/dm/appeals/:appealId/decision", auth: "key", socialScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "record assigned independent DM message appeal decision" },
  { method: "GET", path: "/social/rooms/:roomId", auth: "key", socialScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read own invited or joined room metadata" },
];

/** Private synthetic inbox; acknowledgement is idempotent by owned item, not a retry key. */
export const NOTIFY_ROUTES: RouteDef[] = [
  { method: "GET", path: "/notifications/inbox", auth: "key", notifyScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read own currently visible notification inbox" },
  { method: "POST", path: "/notifications/inbox/:notificationId/ack", auth: "key", notifyScope: "read+social-write",
    rateLimit: { windowSeconds: 60, max: 20 }, description: "acknowledge one own notification idempotently" },
];

export const SEARCH_ROUTES: RouteDef[] = [
  { method: "GET", path: "/v1/search", auth: "key", searchScope: "read",
    rateLimit: { windowSeconds: 60, max: 60 }, description: "search current visible tokens, projects and social content" },
];

/** Q14: private synthetic metadata and observed activity only; disabled by default. */
export const WALLET_TRACKING_ROUTES: RouteDef[] = [
  { method: "GET", path: "/v1/wallet-tracking", auth: "key", walletTrackingScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "list own private tracked addresses" },
  { method: "POST", path: "/v1/wallet-tracking/track", auth: "key", walletTrackingScope: "read+social-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "add or edit own private tracking record" },
  { method: "POST", path: "/v1/wallet-tracking/:trackingId/delete", auth: "key", walletTrackingScope: "read+social-write",
    rateLimit: { windowSeconds: 60, max: 20 }, description: "delete one own tracking record by generation" },
  { method: "GET", path: "/v1/wallet-tracking/:trackingId/activity", auth: "key", walletTrackingScope: "read",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read observed activity for one own tracked address" },
];

/** Separate staff queue and affected-user paths; audit export is local-only. */
export const MODERATION_ROUTES: RouteDef[] = [
  { method: "POST", path: "/v1/moderation/reports", auth: "key", moderationScope: "read+reporter-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "submit a private report on an existing target" },
  { method: "GET", path: "/v1/moderation/queue", auth: "key", moderationScope: "read+moderation-queue",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read the authorized queue by policy area and severity" },
  { method: "GET", path: "/v1/moderation/cases", auth: "key", moderationScope: "read+moderation-own",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read own affected decisions and appeal status" },
  { method: "POST", path: "/v1/moderation/reports/:reportId/decision", auth: "key", moderationScope: "read+moderation-decision",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "record a conservative content decision or pending escalation" },
  { method: "POST", path: "/v1/moderation/reports/:reportId/appeal", auth: "key", moderationScope: "read+reporter-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "submit an affected principal's appeal" },
  { method: "POST", path: "/v1/moderation/reports/:reportId/appeal-decision", auth: "key", moderationScope: "read+appeal-review",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "record an assigned independent appeal outcome" },
  { method: "POST", path: "/v1/moderation/escalate-overdue", auth: "key", moderationScope: "read+moderation-staff",
    rateLimit: { windowSeconds: 60, max: 20 }, description: "record overdue status without dispatching a page" },
];

/** Private synthetic content records. No route issues or executes a launch. */
export const CREATOR_ROUTES: RouteDef[] = [
  { method: "GET", path: "/v1/creator/projects/:projectId/content", auth: "key", creatorScope: "read+creator",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read own metadata history, media descriptors and pending launch requests" },
  { method: "POST", path: "/v1/creator/projects/:projectId/drafts", auth: "key", creatorScope: "read+creator-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "record a versioned project metadata draft and its local validation report" },
  { method: "POST", path: "/v1/creator/projects/:projectId/media", auth: "key", creatorScope: "read+creator-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "record an owned media hash, MIME type and size only" },
  { method: "POST", path: "/v1/creator/projects/:projectId/submit", auth: "key", creatorScope: "read+creator-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "record a validated metadata submission as a pending launch request only" },
  { method: "GET", path: "/v1/creator/projects/:projectId/announcements/:announcementId", auth: "key", creatorScope: "read+creator",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read own announcement history and scheduling state" },
  { method: "POST", path: "/v1/creator/projects/:projectId/announcements/:announcementId/revisions", auth: "key", creatorScope: "read+creator-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "record an announcement draft or scheduled edit" },
  { method: "POST", path: "/v1/creator/projects/:projectId/announcements/:announcementId/publish", auth: "key", creatorScope: "read+creator-write",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "record a due local announcement publication after moderation checks" },
];

/** Private synthetic support: no intake of payment instructions or compensation decisions. */
export const SUPPORT_ROUTES: RouteDef[] = [
  { method: "GET", path: "/v1/support/cases/:caseId/export", auth: "key", supportScope: "read+support-owner",
    rateLimit: { windowSeconds: 60, max: 60 }, description: "read a redacted export of an owned synthetic case" },
  { method: "GET", path: "/v1/support/admin/cases/:caseId/export", auth: "key", supportScope: "read+support-admin",
    rateLimit: { windowSeconds: 60, max: 60 }, description: "read a redacted synthetic case export with a support admin grant" },
  { method: "POST", path: "/v1/support/cases/:caseId/attachments", auth: "key", supportScope: "read+support-owner-write",
    rateLimit: { windowSeconds: 60, max: 20 }, description: "screen owned synthetic case attachment content and record metadata only" },
  { method: "POST", path: "/v1/support/admin/cases/:caseId/assignment", auth: "key", supportScope: "read+support-admin-write",
    rateLimit: { windowSeconds: 60, max: 20 }, description: "record a case route or reassignment with expected version" },
  { method: "GET", path: "/v1/support/admin/queues", auth: "key", supportScope: "read+support-admin",
    rateLimit: { windowSeconds: 60, max: 60 }, description: "read synthetic support assignment queues" },
  { method: "GET", path: "/v1/support/admin/sla", auth: "key", supportScope: "read+support-admin",
    rateLimit: { windowSeconds: 60, max: 60 }, description: "report elapsed synthetic case SLA observations by category" },
];

/** Listing requests and independent appeal review; no listing fee or wider admission authority. */
export const LISTING_ROUTES: RouteDef[] = [
  { method: "GET", path: "/v1/listing/queue", auth: "key", listingScope: "admin+listing-reviewer",
    rateLimit: { windowSeconds: 60, max: 60 }, description: "read the restricted synthetic listing request queue" },
  { method: "GET", path: "/v1/listing/requests/:requestId", auth: "key", listingScope: "admin+listing-principal",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read an authorized synthetic listing request and its review status" },
  { method: "POST", path: "/v1/listing/requests", auth: "key", listingScope: "admin+listing-requester",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "submit an asset-specific synthetic listing request" },
  { method: "POST", path: "/v1/listing/requests/:requestId/review", auth: "key", listingScope: "admin+listing-reviewer",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "record the start of a listing review" },
  { method: "POST", path: "/v1/listing/requests/:requestId/decide", auth: "key", listingScope: "admin+listing-reviewer",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "record only the configured admission policy decision" },
  { method: "POST", path: "/v1/listing/requests/:requestId/remove", auth: "key", listingScope: "admin+listing-reviewer",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "remove an admitted asset from discovery and record a notice" },
  { method: "POST", path: "/v1/listing/requests/:requestId/appeal", auth: "key", listingScope: "admin+listing-requester",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "record the opening requester's listing appeal" },
  { method: "POST", path: "/v1/listing/requests/:requestId/appeal-decision", auth: "key", listingScope: "admin+listing-independent-reviewer",
    idempotencyRequired: true, rateLimit: { windowSeconds: 60, max: 20 }, description: "record an assigned independent review without relisting" },
  { method: "GET", path: "/v1/listing/projects/:projectId/removal-notice", auth: "none", listingScope: "public-notice",
    rateLimit: { windowSeconds: 60, max: 120 }, description: "read an explicitly public redacted synthetic removal notice" },
];

export const ROUTES: RouteDef[] = [
  {
    method: "GET",
    path: "/health",
    auth: "none",
    rateLimit: { windowSeconds: 60, max: 600 },
    description: "local liveness and observed or unknown component health",
  },
  {
    method: "GET",
    path: "/tokens/:mint",
    auth: "none",
    rateLimit: { windowSeconds: 60, max: 120 },
    description: "the token page view-model",
  },
  {
    method: "GET",
    path: "/tokens/:mint/page",
    responseType: "html",
    auth: "none",
    rateLimit: { windowSeconds: 60, max: 60 },
    description: "the token page as one static html document",
  },
  {
    method: "GET",
    path: "/tokens/:mint/candles",
    auth: "none",
    rateLimit: { windowSeconds: 60, max: 120 },
    description: "candles built from trades for one interval",
  },
  {
    method: "GET",
    path: "/metrics",
    auth: "key",
    requiredScope: "admin",
    responseType: "text",
    rateLimit: { windowSeconds: 60, max: 60 },
    description: "bounded process-local Prometheus metrics (admin scope, BARK_METRICS_ENABLED=1)",
  },
  {
    method: "GET",
    path: "/tokens/:mint/metrics",
    auth: "none",
    rateLimit: { windowSeconds: 60, max: 120 },
    description: "derived trade metrics: volume, sides, attribution and concentration",
  },
  {
    method: "GET",
    path: "/tokens/:mint/chart.svg",
    responseType: "svg",
    auth: "none",
    rateLimit: { windowSeconds: 60, max: 120 },
    description: "the candle chart as SVG, for link previews, OG images and embeds",
  },
  {
    method: "GET",
    path: "/tokens/:mint/markers",
    auth: "none",
    rateLimit: { windowSeconds: 60, max: 120 },
    description: "launch, fee-change, reserve-release and graduation markers",
  },
  {
    method: "GET",
    path: "/tokens/search",
    auth: "none",
    rateLimit: { windowSeconds: 60, max: 60 },
    description: "search by mint, symbol or name",
  },
  {
    method: "GET",
    path: "/trades",
    auth: "none",
    rateLimit: { windowSeconds: 60, max: 120 },
    description: "paginated trades, newest first",
  },
  {
    method: "GET",
    path: "/launches",
    auth: "none",
    rateLimit: { windowSeconds: 60, max: 60 },
    description: "indexed mints by first-trade time, paginated (no status filter)",
  },
  {
    method: "GET",
    path: "/wallets/:address",
    auth: "key",
    rateLimit: { windowSeconds: 60, max: 30 },
    description: "wallet labels, clusters and realised PnL from deltas",
  },
  {
    method: "POST",
    path: "/orders",
    auth: "key",
    rateLimit: { windowSeconds: 60, max: 20 },
    description: "request a quote and an unsigned transaction",
  },
  {
    method: "GET",
    path: "/orders/:requestId",
    auth: "key",
    rateLimit: { windowSeconds: 60, max: 120 },
    description: "the order lifecycle state, never a guess",
  },
  ...LAUNCHPAD_ROUTES,
  ...MARKET_ROUTES,
  ...INTEL_ROUTES,
  ...SOCIAL_ROUTES,
  ...MESSAGING_ROUTES,
  ...R1_ROUTES,
  ...R2_ROUTES,
  ...NOTIFY_ROUTES,
  ...SEARCH_ROUTES,
  ...WALLET_TRACKING_ROUTES,
  ...MODERATION_ROUTES,
  ...CREATOR_ROUTES,
  ...SUPPORT_ROUTES,
  ...LISTING_ROUTES,
  ...PAPER_ROUTES,
];

export interface RouteMatch {
  route: RouteDef;
  params: Record<string, string>;
  /** Malformed percent-encoded parameters are reported without throwing. */
  invalidParams?: true;
}

function segments(path: string): string[] {
  return path.split("/").filter((s) => s.length > 0);
}

/** Number of literal segments in a pattern; higher wins. */
function staticSegments(path: string): number {
  return segments(path).filter((part) => !part.startsWith(":")).length;
}

/** Matches a method and path against the table, extracting params. */
export function matchRoute(method: Method, path: string): RouteMatch | null {
  const request = segments(path);
  // static segments beat params: /tokens/search must not be captured by /tokens/:mint
  const candidates = ROUTES.filter((route) => route.method === method).sort(
    (a, b) => staticSegments(b.path) - staticSegments(a.path),
  );
  for (const route of candidates) {
    const pattern = segments(route.path);
    if (pattern.length !== request.length) continue;
    const params: Record<string, string> = {};
    let matched = true;
    let invalidParams = false;
    for (let i = 0; i < pattern.length; i += 1) {
      const patternPart = pattern[i]!;
      const requestPart = request[i]!;
      if (patternPart.startsWith(":")) {
        try { params[patternPart.slice(1)] = decodeURIComponent(requestPart); }
        catch { invalidParams = true; }
      } else if (patternPart !== requestPart) {
        matched = false;
        break;
      }
    }
    if (matched) return { route, params, ...(invalidParams ? { invalidParams: true } : {}) };
  }
  return null;
}
