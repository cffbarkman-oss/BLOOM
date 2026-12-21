/**
 * Versioned local HTTP budgets. Values are exactly the pre-v1 table:
 * full-window refill, first-use route anchor and a separate global ceiling.
 * No product limits are inferred from endpoint names or missing policy.
 */

import type { Method, RateLimit } from "./routes.js";

/** A method token: uppercase ASCII letters only, so it can never hold the key's space separator. */
const POLICY_METHOD = /^[A-Z]+$/;
/** Any Unicode whitespace (`\s`), every C0 control and DEL; none may appear in a policy path. */
const POLICY_PATH_UNSAFE = /[\s\x00-\x1f\x7f]/;

/**
 * The method and declared template, never the raw request target.
 *
 * Fails closed on malformed input instead of coercing it: a non-string is a `TypeError`;
 * a blank string, a method outside `^[A-Z]+$`, or a path that does not start with `/`
 * or holds whitespace or an ASCII control character is a `RangeError`. With both
 * halves free of whitespace the key splits back at its single space, so no two
 * distinct (method, path) pairs can share a key. Messages never echo the input.
 */
export function routePolicyKey(method: Method, path: string): string {
  if (typeof method !== "string") throw new TypeError("Route policy method must be a string");
  if (typeof path !== "string") throw new TypeError("Route policy path must be a string");
  if (method.trim() === "") throw new RangeError("Route policy method must not be blank");
  if (path.trim() === "") throw new RangeError("Route policy path must not be blank");
  if (!POLICY_METHOD.test(method)) throw new RangeError("Route policy method must be uppercase ASCII letters");
  if (!path.startsWith("/")) throw new RangeError("Route policy path must start with \"/\"");
  if (POLICY_PATH_UNSAFE.test(path)) {
    throw new RangeError("Route policy path must not contain whitespace or control characters");
  }
  return method + " " + path;
}

function window(max: number, windowSeconds: number): Readonly<RateLimit> {
  return Object.freeze({ windowSeconds, max });
}

const routes: Readonly<Record<string, RateLimit>> = Object.freeze({
  "POST /launchpad/projects": window(20, 60),
  "GET /launchpad/projects/:projectId": window(120, 60),
  "GET /launchpad/projects/:projectId/quote": window(120, 60),
  "GET /launchpad/projects/:projectId/lifecycle": window(120, 60),
  "GET /launchpad/discovery": window(60, 60),
  "GET /launchpad/projects/:projectId/claim-status": window(120, 60),
  "GET /launchpad/projects/:projectId/receipts": window(120, 60),
  "POST /launchpad/projects/:projectId/consent": window(20, 60),
  "POST /launchpad/projects/:projectId/claims": window(20, 60),
  "GET /v1/views/r1/discovery": window(60, 60),
  "GET /v1/views/r1/studio/:projectId": window(120, 60),
  "GET /v1/views/r1/project/:projectId": window(120, 60),
  "GET /v1/views/r1/quote-review/:projectId": window(120, 60),
  "GET /v1/views/r1/activity/:projectId": window(120, 60),
  "GET /v1/views/r1/lifecycle/:projectId": window(120, 60),
  "GET /v1/views/r1/claims/:projectId": window(120, 60),
  "GET /v1/views/r1/account": window(120, 60),
  "GET /v1/views/r1/community/:projectId": window(120, 60),
  "GET /v1/views/r1/support": window(120, 60),
  "GET /v1/views/r2/marketplace": window(60, 60),
  "GET /v1/views/r2/terminal/:projectId": window(60, 60),
  "GET /v1/views/r2/intelligence/:projectId": window(120, 60),
  "GET /v1/views/r2/watchlist": window(120, 60),
  "GET /v1/views/r2/community/:projectId": window(120, 60),
  "GET /v1/views/r2/profile/:principalId": window(120, 60),
  "GET /v1/views/r2/moderation": window(120, 60),
  "GET /v1/views/r2/paper/account": window(120, 60),
  "GET /v1/views/r2/paper/trade": window(120, 60),
  "GET /v1/views/r2/listing-ops/:projectId": window(120, 60),
  "GET /v1/views/r2/embed/:projectId": window(60, 60),
  "POST /v1/paper/accounts": window(20, 60),
  "GET /v1/paper/accounts/:accountId": window(120, 60),
  "GET /v1/paper/accounts/:accountId/orders": window(120, 60),
  "POST /v1/paper/accounts/:accountId/orders/create": window(20, 60),
  "POST /v1/paper/accounts/:accountId/orders/:orderId/cancel": window(20, 60),
  "POST /v1/paper/accounts/:accountId/reset": window(20, 60),
  "GET /v1/paper/accounts/:accountId/archive": window(120, 60),
  "GET /v1/paper/accounts/:accountId/export": window(20, 60),
  "GET /v1/paper/accounts/:accountId/performance": window(60, 60),
  "GET /v1/paper/accounts/:accountId/rules": window(120, 60),
  "GET /v1/paper/leaderboard": window(60, 60),
  "GET /v1/creators/rankings": window(60, 60),
  "GET /v1/market/:asset/candles": window(60, 60),
  "GET /market/discovery": window(60, 60),
  "GET /market/search": window(60, 60),
  "GET /market/projects/:projectId": window(120, 60),
  "GET /market/projects/:projectId/holders": window(120, 60),
  "GET /market/projects/:projectId/evidence": window(120, 60),
  "GET /market/projects/:projectId/quote": window(60, 60),
  "POST /market/projects/:projectId/admission": window(20, 60),
  "POST /market/projects/:projectId/delist": window(20, 60),
  "GET /intel/tokens/:mint/evidence": window(120, 60),
  "GET /intel/creators/:address/history": window(60, 60),
  "GET /intel/tokens/:mint/holders": window(120, 60),
  "GET /social/profiles/:principalId": window(120, 60),
  "POST /social/profile": window(20, 60),
  "POST /social/profile/wallet": window(20, 60),
  "GET /social/relations": window(120, 60),
  "POST /social/follows/:principalId": window(20, 60),
  "POST /social/friendships/:principalId": window(20, 60),
  "POST /social/preferences/:principalId": window(20, 60),
  "POST /social/posts": window(20, 60),
  "GET /social/posts/:postId": window(120, 60),
  "POST /social/posts/:postId/edit": window(20, 60),
  "GET /social/posts/:postId/history": window(120, 60),
  "GET /social/feed/home": window(120, 60),
  "GET /social/feed/profile/:principalId": window(120, 60),
  "GET /social/feed/asset/:assetId": window(120, 60),
  "POST /social/posts/:postId/consent": window(20, 60),
  "GET /social/posts/:postId/consents": window(120, 60),
  "POST /social/moderation/actions": window(20, 60),
  "GET /social/moderation": window(120, 60),
  "POST /social/moderation/:actionId/reversal": window(20, 60),
  "POST /social/moderation/:actionId/appeal": window(20, 60),
  "GET /social/appeals": window(120, 60),
  "GET /social/appeals/:appealId": window(120, 60),
  "POST /social/appeals/:appealId/decision": window(20, 60),
  "POST /social/rooms/create": window(20, 60),
  "GET /social/rooms/list": window(120, 60),
  "GET /social/rooms/:roomId/eligibility": window(120, 60),
  "GET /social/rooms/:roomId/memberships": window(120, 60),
  "POST /social/rooms/:roomId/memberships/:principalId": window(20, 60),
  "GET /social/rooms/:roomId/messages": window(120, 60),
  "POST /social/rooms/:roomId/messages/send": window(20, 60),
  "POST /social/rooms/:roomId/messages/:messageId/edit": window(20, 60),
  "POST /social/rooms/:roomId/messages/:messageId/deletion": window(20, 60),
  "GET /social/rooms/:roomId/events": window(120, 60),
  "GET /social/dm/conversations": window(120, 60),
  "POST /social/dm/conversations/open": window(20, 60),
  "GET /social/dm/conversations/:conversationId/messages": window(120, 60),
  "POST /social/dm/conversations/:conversationId/messages/send": window(20, 60),
  "POST /social/dm/conversations/:conversationId/messages/:messageId/edit": window(20, 60),
  "POST /social/dm/conversations/:conversationId/messages/:messageId/deletion": window(20, 60),
  "GET /social/dm/conversations/:conversationId/events": window(120, 60),
  "GET /social/dm/requests": window(120, 60),
  "POST /social/dm/requests/send": window(5, 60),
  "POST /social/dm/requests/:requestId/decision": window(5, 60),
  "POST /social/rooms/reports/send": window(20, 60),
  "GET /social/rooms/reports/:reportId": window(120, 60),
  "POST /social/rooms/moderation/actions": window(20, 60),
  "GET /social/rooms/moderation": window(120, 60),
  "POST /social/rooms/moderation/:actionId/reversal": window(20, 60),
  "POST /social/rooms/moderation/:actionId/appeal": window(20, 60),
  "GET /social/rooms/appeals": window(120, 60),
  "GET /social/rooms/appeals/:appealId": window(120, 60),
  "POST /social/rooms/appeals/:appealId/decision": window(20, 60),
  "POST /social/dm/reports/send": window(20, 60),
  "GET /social/dm/reports/:reportId": window(120, 60),
  "POST /social/dm/moderation/actions": window(20, 60),
  "GET /social/dm/moderation": window(120, 60),
  "POST /social/dm/moderation/:actionId/reversal": window(20, 60),
  "POST /social/dm/moderation/:actionId/appeal": window(20, 60),
  "GET /social/dm/appeals": window(120, 60),
  "GET /social/dm/appeals/:appealId": window(120, 60),
  "POST /social/dm/appeals/:appealId/decision": window(20, 60),
  "GET /social/rooms/:roomId": window(120, 60),
  "GET /notifications/inbox": window(120, 60),
  "POST /notifications/inbox/:notificationId/ack": window(20, 60),
  "GET /v1/webhooks/subscriptions": window(120, 60),
  "POST /v1/webhooks/subscriptions/create": window(20, 60),
  "GET /v1/webhooks/subscriptions/:subscriptionId": window(120, 60),
  "POST /v1/webhooks/subscriptions/:subscriptionId/update": window(20, 60),
  "POST /v1/webhooks/subscriptions/:subscriptionId/delete": window(20, 60),
  "GET /v1/webhooks/subscriptions/:subscriptionId/deliveries": window(120, 60),
  "GET /v1/alerts/watchlists": window(120, 60),
  "POST /v1/alerts/watchlists/create": window(20, 60),
  "GET /v1/alerts/watchlists/:watchlistId": window(120, 60),
  "POST /v1/alerts/watchlists/:watchlistId/update": window(20, 60),
  "POST /v1/alerts/watchlists/:watchlistId/delete": window(20, 60),
  "GET /v1/search": window(60, 60),
  "GET /v1/help-content": window(60, 60),
  "GET /v1/help-content/search": window(60, 60),
  "GET /v1/help-content/:slug": window(120, 60),
  "GET /v1/help-content/editor": window(60, 60),
  "GET /v1/help-content/editor/:slug": window(120, 60),
  "POST /v1/help-content/create": window(20, 60),
  "POST /v1/help-content/:slug/update": window(20, 60),
  "POST /v1/help-content/:slug/review": window(20, 60),
  "POST /v1/help-content/:slug/publish": window(20, 60),
  "POST /v1/help-content/:slug/delete": window(20, 60),
  "GET /v1/wallet-tracking": window(120, 60),
  "POST /v1/wallet-tracking/track": window(20, 60),
  "POST /v1/wallet-tracking/:trackingId/delete": window(20, 60),
  "GET /v1/wallet-tracking/:trackingId/activity": window(120, 60),
  "GET /v1/wallet-tracking/:trackingId/portfolio": window(120, 60),
  "GET /v1/wallet-tracking/:trackingId/portfolio/history": window(120, 60),
  "POST /v1/moderation/reports": window(20, 60),
  "GET /v1/moderation/queue": window(120, 60),
  "GET /v1/moderation/cases": window(120, 60),
  "POST /v1/moderation/reports/:reportId/decision": window(20, 60),
  "POST /v1/moderation/reports/:reportId/appeal": window(20, 60),
  "POST /v1/moderation/reports/:reportId/appeal-decision": window(20, 60),
  "POST /v1/moderation/escalate-overdue": window(20, 60),
  "GET /v1/creator/projects/:projectId/content": window(120, 60),
  "POST /v1/creator/projects/:projectId/drafts": window(20, 60),
  "POST /v1/creator/projects/:projectId/media": window(20, 60),
  "POST /v1/creator/projects/:projectId/submit": window(20, 60),
  "GET /v1/creator/projects/:projectId/announcements/:announcementId": window(120, 60),
  "POST /v1/creator/projects/:projectId/announcements/:announcementId/revisions": window(20, 60),
  "POST /v1/creator/projects/:projectId/announcements/:announcementId/publish": window(20, 60),
  "GET /v1/support/cases/:caseId/export": window(60, 60),
  "GET /v1/support/admin/cases/:caseId/export": window(60, 60),
  "POST /v1/support/cases/:caseId/attachments": window(20, 60),
  "POST /v1/support/admin/cases/:caseId/assignment": window(20, 60),
  "GET /v1/support/admin/queues": window(60, 60),
  "GET /v1/support/admin/sla": window(60, 60),
  "GET /v1/listing/queue": window(60, 60),
  "GET /v1/listing/requests/:requestId": window(120, 60),
  "POST /v1/listing/requests": window(20, 60),
  "POST /v1/listing/requests/:requestId/review": window(20, 60),
  "POST /v1/listing/requests/:requestId/decide": window(20, 60),
  "POST /v1/listing/requests/:requestId/remove": window(20, 60),
  "POST /v1/listing/requests/:requestId/appeal": window(20, 60),
  "POST /v1/listing/requests/:requestId/appeal-decision": window(20, 60),
  "GET /v1/listing/projects/:projectId/removal-notice": window(120, 60),
  "POST /v1/privacy/requests": window(20, 60),
  "GET /v1/privacy/requests/:requestId": window(120, 60),
  "GET /v1/privacy/requests/:requestId/bundle": window(20, 60),
  "GET /v1/privacy/admin/requests/:requestId": window(120, 60),
  "POST /v1/privacy/admin/requests/:requestId/run": window(20, 60),
  "GET /health": window(600, 60),
  "GET /tokens/:mint": window(120, 60),
  "GET /tokens/:mint/page": window(60, 60),
  "GET /tokens/:mint/candles": window(120, 60),
  "GET /metrics": window(60, 60),
  "GET /tokens/:mint/metrics": window(120, 60),
  "GET /tokens/:mint/chart.svg": window(120, 60),
  "GET /tokens/:mint/markers": window(120, 60),
  "GET /tokens/search": window(60, 60),
  "GET /trades": window(120, 60),
  "GET /launches": window(60, 60),
  "GET /wallets/:address": window(30, 60),
  "POST /orders": window(20, 60),
  "GET /orders/:requestId": window(120, 60),
});

/** An optional additional quota keyed by a trusted IP hash. */
export type IpRateLimitPolicy = Readonly<Partial<Record<string, RateLimit>>>;

export type AbuseSignalKind = "auth-failure" | "message-request-spam" | "report-flooding";

export interface AbuseSignalPolicy {
  readonly threshold: number;
  readonly windowSeconds: number;
  /** A record for moderation, not an automatic account action. */
  readonly action: "throttle" | "flag-for-review";
}

export type AbusePolicy = Readonly<Partial<Record<AbuseSignalKind, AbuseSignalPolicy>>>;

interface LimitPolicyV1 {
  readonly version: 1;
  readonly global: Readonly<RateLimit>;
  readonly unmatched: Readonly<RateLimit>;
  /** Per-peer window for CORS preflights (`OPTIONS` with `Origin` and
   * `Access-Control-Request-Method`), apart from the unmatched budget so junk
   * traffic from one peer cannot refuse another peer's preflight. */
  readonly preflight: Readonly<RateLimit>;
  /** Fixed `Access-Control-Max-Age` on an admitted preflight, so a browser reuses
   * the grant for this many seconds instead of spending the preflight window. */
  readonly preflightMaxAgeSeconds: number;
  readonly routes: Readonly<Record<string, RateLimit>>;
  readonly ipRoutes: IpRateLimitPolicy;
  readonly abuse: AbusePolicy;
}

export const LIMIT_POLICY_V1: LimitPolicyV1 = Object.freeze({
  version: 1,
  global: window(6_000, 60),
  unmatched: window(120, 60),
  // s116-preflight-quota (rev-r3-recon-fixes-independent N4): per peer, plus the
  // anonymous process-wide share. 600 s stays under every browser's own cap.
  preflight: window(120, 60),
  preflightMaxAgeSeconds: 600,
  routes,
  // TODO(policy): no approved separate per-IP quota.
  ipRoutes: Object.freeze({}),
  // TODO(policy): no approved thresholds for abuse signals.
  abuse: Object.freeze({}),
});

/**
 * The configured budget for one declared route template.
 * Malformed input is refused by `routePolicyKey`, then rethrown with its class and
 * the original as `cause`.
 * A template without an own entry (prototype names too) is a plain `Error`.
 * Both messages start "No configured limit".
 */
export function routeLimit(method: Method, path: string): Readonly<RateLimit> {
  let key: string;
  try {
    key = routePolicyKey(method, path);
  } catch (error) {
    const message = "No configured limit for route template: " + (error as Error).message;
    if (error instanceof TypeError) throw new TypeError(message, { cause: error });
    throw new RangeError(message, { cause: error });
  }
  if (!Object.hasOwn(routes, key)) throw new Error("No configured limit for route template");
  return routes[key]!;
}
