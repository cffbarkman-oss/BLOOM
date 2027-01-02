/**
 * The HTTP surface.
 *
 * @bark/api defined ten routes as a table. This serves the ones the file store can actually answer,
 * and returns 501 with a reason for the ones it cannot. That distinction is the entire point: a
 * route that returns an empty object looks implemented, and an empty object is indistinguishable
 * from "no data" to every client.
 *
 * Auth routes answer 401 rather than 501, because they are specified and gated, not missing.
 */

import { currentLocale, negotiateLocale, translate, withLocale, type Locale } from "@bark/i18n";
import { createServer as createHttpServer, IncomingMessage, type Server, type ServerResponse } from "node:http";
import { apiError, clampLimit, decodeCursor, encodeCursor, isExhausted, LIMIT_POLICY_V1, mapRequestError, paginate, rateLimitHeaders, type ErrorCode, type RequestFailureCode } from "@bark/api";
import { parseAuthorization, type KeyStore, type Scope, type VerifyFailure } from "@bark/auth";
import { deriveTokenMetrics, TokenMetricsFold } from "@bark/market-intel";
import { computePosition, fillsFromEvents, type ExtractionResult } from "@bark/pnl";
import type { OrderRecord } from "@bark/execution";
import type { Resolution as LabelResolution } from "@bark/labels";
import { renderCandlesSvg, INTERVAL_SECONDS, isInterval } from "@bark/chart";
import { MAX_HISTORY_ITEMS, type FileEventStore, type PageInputs, type SchedulerStatus } from "@bark/runner";
import { assertPageSubject, composeTokenPage, PageIdentityMismatch, renderHtmlPage, type PageHtmlView, type PageSubject, type TokenPage } from "@bark/tokenpage";
import { createLaunchpadHandler, type LaunchpadOptions } from "./routes/launchpad/http.js";
import { createR1Handler, type R1Options } from "./routes/r1/http.js";
import { createR2Handler, type R2Options } from "./routes/r2/http.js";
import { createMarketHandler, type MarketOptions } from "./routes/market/http.js";
import { readIntel, type IntelOptions } from "./routes/intel/read.js";
import { createSocialHandler, type SocialOptions } from "./routes/social/http.js";
import { createSearchHandler, type SearchOptions } from "./routes/search/http.js";
import { createNotificationHandler, type NotificationOptions } from "./routes/notify/http.js";
import { createWatchlistHandler, type WatchlistOptions } from "./routes/watchlists/http.js";
import { createWebhookHandler, type WebhookOptions } from "./routes/webhooks/http.js";
import { createModerationHandler, type ModerationOptions } from "./routes/moderation/http.js";
import { createCreatorHandler, type CreatorOptions } from "./routes/creator/http.js";
import { createHelpContentHandler, type HelpContentOptions } from "./routes/help-content/http.js";
import { createRankingHandler, type RankingOptions } from "./routes/rankings/http.js";
import { createPaperHandler, type PaperRecordsOptions } from "./routes/paper/http.js";
import { createListingHandler, type ListingWorkflowOptions } from "./routes/listing/http.js";
import { createSupportHandler, type SupportOptions } from "./routes/support/http.js";
import { createPrivacyHandler, type PrivacyOptions } from "./routes/privacy/http.js";
import { createWalletTrackingHandler, type WalletTrackingOptions } from "./routes/wallet-tracking/http.js";
import { createMetrics, UNMATCHED_ROUTE, type RequestRecord, type ServerMetrics } from "./metrics.js";
import { createRateLimiter, keySubject, type RateLimiterOptions } from "./rate-limit.js";
import { createLogger, newRequestId, currentRequestId, withRequestId, observabilityMetrics,
  renderOperationalHealthMetrics,
  type Logger, type ObservabilityMetrics, type PipelineHealth } from "@bark/telemetry";
import { coverageProblem, healthMetricsSnapshot, healthSnapshot, readStoreHealth } from "./health.js";
import { createHttpSecurity, type HttpSecurityOptions } from "./http-security.js";
import { resolveHttpMethod } from "./http-methods.js";
import { bodyLimitExceeded, declaredBodyTooLarge, hasFramedBody, markRequestExpired, resolveHttpLimits, setBodyLimit, type HttpLimits, type HttpLimitsOptions } from "./http-limits.js";
import { orderRepresentation, streamTradeStatus, takeStreamPlace, TRADE_STATUS_TYPE, tradeStatus } from "./server-trade-status.js";
import type { Duplex } from "node:stream";

export { TRADE_STATUS_TYPE, type TradeStatus, type TradeStatusName, type TradeStatusReason } from "./server-trade-status.js";

/**
 * What a caller must supply for a token page, plus whether risk was actually checked.
 *
 * riskChecked exists because an empty risk list means two different things: "checked, nothing
 * found" and "never checked". Conflating them turns an unrun check into an implicit all-clear,
 * which is the single most dangerous default a trading product can have.
 */
export interface PageRegistration extends Omit<PageInputs, "risks"> {
  risks?: PageInputs["risks"];
  riskChecked?: boolean;
}

/** A snapshot must independently identify its subject; a map key is not evidence of identity. */
export interface PageVenueSnapshot extends PageSubject {
  venues: import("@bark/tokenpage").VenueRow[];
  spread: PageHtmlView["spread"];
  capturedAt: string;
}

export interface ServerOptions {
  /** Injected account-scoped launchpad ports; no provider calls are configured by default. */
  launchpad?: LaunchpadOptions;
  /** Explicit synthetic-only release-one view service, never automatically wired to live ports. */
  r1?: R1Options;
  /** Synthetic-only release-two views; optional flags default off. */
  r2?: R2Options;
  /** Injected discovery, listing data and read-only route preview service; no default provider. */
  market?: MarketOptions;
  /** Private, synthetic read-only intelligence. */
  intel?: IntelOptions;
  /** Optional private, local social service and trusted principal binding. */
  social?: SocialOptions;
  /** Explicit synthetic-only private notification inbox and host binding. */
  notifications?: NotificationOptions;
  /** Default-off synthetic webhook subscription and logs; no delivery worker is started. */
  webhooks?: WebhookOptions;
  /** Default-off synthetic private watchlists and rules. No source or sender is enabled. */
  watchlists?: WatchlistOptions;
  /** Explicit synthetic-only search service and current host audience binding. */
  search?: SearchOptions;
  /** Default-off synthetic private address tracking; no wallet capability. */
  walletTracking?: WalletTrackingOptions;
  /** Explicit synthetic moderation workspace sharing the configured SocialBackend. */
  moderation?: ModerationOptions;
  /** Default-off synthetic creator content, without a launch effect port. */
  creator?: CreatorOptions;
  /** Default-off synthetic support metadata and reporting only. */
  support?: SupportOptions;
  /** Default-off synthetic listing workflow with explicit roles and publication grants. */
  listing?: ListingWorkflowOptions;
  /** Default-off synthetic help content with explicit editorial roles. */
  helpContent?: HelpContentOptions;
  /** Default-off synthetic reporting-only ranking reads. */
  rankings?: RankingOptions;
  /** Default-off synthetic paper records; no HTTP quote or fill capability. */
  paperRecords?: PaperRecordsOptions;
  /** Default-off synthetic private rights requests; no live store or policy inferred. */
  privacy?: PrivacyOptions;
  /** Optional local quota storage and explicit observational abuse policy. */
  rateLimits?: RateLimiterOptions;
  /** Explicit TLS termination and exact browser-origin policy; no CORS grants by default. */
  httpSecurity?: HttpSecurityOptions;
  /** Optional bounded, synchronous host lookup of a verified user's stored locale.
   * This is a local preference lookup, not a new network or authentication port.
   * Never derive a user identity from request-provided claims; absence/failure falls
   * back to the language header. This lookup confers no authentication or grant. */
  localePreference?: (req: IncomingMessage) => string | null | undefined;
  /** Finite transport bounds; overrides may only tighten the defaults. */
  httpLimits?: HttpLimitsOptions;
  store: FileEventStore;
  /**
   * Venue snapshots keyed by mint, captured by a caller. The route never calls a third party: a page
   * request must not depend on someone else's uptime.
   */
  venueSnapshots?: Map<string, PageVenueSnapshot>;
  /** Page inputs keyed by mint; a mint without one cannot be rendered. */
  pages?: Map<string, PageRegistration>;
  /** Override for tests; defaults to Date.now. */
  now?: () => number;
  /** Best-effort observer after response completion. Throwing or rejecting cannot fail a request. */
  sink?: (record: RequestRecord) => void;
  /** Legacy process-local route counts and percentile snapshots (not exposed on HTTP). */
  metrics?: ServerMetrics;
  /** Structured log sink. By default a local JSON logger; no vendor connection. */
  logger?: Logger;
  /** Shared Prometheus collector; defaults to the process-local registry. */
  observability?: ObservabilityMetrics;
  /**
   * Issued keys. Absent means no gated route can succeed, and the 401 says so rather than pretending
   * the credential was wrong - a deployment with no keys cannot be logged into by guessing.
   */
  keys?: KeyStore;
  /**
   * The indexing loop, when one is running in this process.
   *
   * Absent means this server reads a store it does not fill - a real deployment shape (a separate
   * writer). Store reads check for changes on disk; health says null rather than reporting
   * a healthy indexer it cannot observe. An injected adapter must report its freshness policy
   * before its successful cycle can be reported as current.
   */
  indexer?: { status(): SchedulerStatus };
  /** Optional projection health observer. Absence or missing observations are unknown. */
  pipeline?: { status(): PipelineHealth };
  /**
   * Persisted orders, when this process has a store. Absent means the order route answers 501 with
   * that reason rather than 404 - "no store here" and "no such order" are different facts.
   * The route also serves trade progress from this port, as a snapshot or a stream (server-trade-status.ts).
   * An open stream calls get() twice a second, so it must be a cheap local read.
   */
  orders?: { get(requestId: string): OrderRecord | null };
  /**
   * A label store, when this process has one. Absent means the wallet route reports
   * "no label store" rather than an empty label list, which would read as "this wallet is unlabelled".
   */
  labels?: { resolveFor(address: string, now: number, ttlSeconds?: number): LabelResolution };
}

interface RouteContext {
  orders: { get(requestId: string): OrderRecord | null } | null;
  labels: { resolveFor(address: string, now: number, ttlSeconds?: number): LabelResolution } | null;
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  params: Record<string, string>;
  store: FileEventStore;
  pages: Map<string, PageRegistration>;
  venueSnapshots: Map<string, PageVenueSnapshot>;
  now: number;
  observability: ObservabilityMetrics;
  metricsEnabled: boolean;
  indexer: { status(): SchedulerStatus } | null;
  pipeline: { status(): PipelineHealth } | null;
  streams: {
    /** Open trade-status streams by key id, over the whole server. */
    readonly open: Map<string, number>;
    readonly limits: HttpLimits;
    /** Whether the credential of this request would still pass now. */
    readonly authorized: () => boolean;
    readonly closing: () => boolean;
    /** The response is under way; the time it stays open is not a request latency. */
    readonly answered: () => void;
  };
}

/** Bigints become strings: JSON has no integer wide enough for lamports. */
function replacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

/**
 * A document response, with the security headers attached in one place.
 *
 * Nothing executes and nothing loads from elsewhere; a page that only ever needs inline styles and
 * inline svg can say so in its policy. Keeping this in one function is what lets the route table
 * declare a response type instead of the handler remembering a header.
 */
function html(res: ServerResponse, body: string, headers: Record<string, string> = {}): void {
  res.writeHead(200, {
    ...headers,
    "content-type": "text/html; charset=utf-8",
  });
  res.end(body);
}

/** A drawing response, with the same policy as a document: no scripts, no external loads. */
function svgResponse(res: ServerResponse, body: string, headers: Record<string, string> = {}): void {
  res.writeHead(200, {
    ...headers,
    "content-type": "image/svg+xml; charset=utf-8",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

/** Metrics and log sinks are independent, best-effort diagnostics, never part of dispatch. */
function observe(observer: () => unknown): void {
  try {
    void Promise.resolve(observer()).catch(() => undefined);
  } catch {
    // Neither observer failure nor its potentially sensitive details belong on the HTTP surface.
  }
}

const ERROR_CODES: ReadonlySet<string> = new Set<ErrorCode>([
  "bad_request", "unauthorized", "not_found", "rate_limited", "invalid_cursor",
  "upstream_unavailable", "not_implemented", "mode-mismatch", "identity-mismatch", "secret-fields-forbidden",
  "frontier-pending", "idempotency-conflict", "reconciliation-required", "internal",
]);
const responseErrors = new WeakMap<ServerResponse, string>();

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const payload = JSON.stringify(body, replacer);
  if (status >= 400) {
    // Only known public codes, never error.message, a provider reason or a response body.
    observe(() => {
      const code: unknown = JSON.parse(payload)?.error?.code;
      responseErrors.set(res, typeof code === "string" && ERROR_CODES.has(code) ? code : "unknown");
    });
  }
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    ...headers,
    // All authentication denials, including specialized adapter replies, use
    // the same non-sensitive HTTP challenge.
    ...(status === 401 ? { "WWW-Authenticate": "Bearer" } : {}),
  });
  res.end(payload);
}

function tooManyRequests(res: ServerResponse, requestId: string, headers: Record<string, string>): void {
  json(res, 429, apiError("rate_limited", translate("error.rate-limit-exceeded-for-this-window"), requestId), headers);
}

/** Distinguish missing headers from ambiguous repeated values. */
function singleHeader(req: IncomingMessage, name: string): string | undefined | null {
  const distinct = req.headersDistinct?.[name];
  if (distinct !== undefined) return distinct.length === 1 ? distinct[0] : null;
  const value = req.headers[name];
  return typeof value === "string" || value === undefined ? value : null;
}

function authReason(reason: VerifyFailure): string {
  switch (reason) {
    case "missing": return translate("error.auth-reason-missing");
    case "malformed": return translate("error.auth-reason-malformed");
    case "unknown": return translate("error.auth-reason-unknown");
    case "expired": return translate("error.auth-reason-expired");
    case "insufficient-scope": return translate("error.auth-reason-insufficient-scope");
  }
}

function requestLocale(req: IncomingMessage, lookup: ServerOptions["localePreference"]): Locale {
  let preference: string | null | undefined;
  try { preference = lookup?.(req); } catch { /* preference unavailable */ }
  return negotiateLocale(preference, req.headers["accept-language"]);
}

export function createServer(options: ServerOptions): Server {
  const security = createHttpSecurity(options.httpSecurity);
  const limits = resolveHttpLimits(options.httpLimits);
  const pages = options.pages ?? new Map<string, PageRegistration>();
  const venueSnapshots = options.venueSnapshots ?? new Map();
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));
  // A process-wide safety ceiling is separate from the advertised caller/route quotas.
  // Anonymous callers share a route window; each verified key gets its own route window.
  const limiter = createRateLimiter(now(), options.rateLimits);

  const metrics = options.metrics ?? createMetrics();
  const logger = options.logger ?? createLogger("server");
  const observability = options.observability ?? observabilityMetrics;
  // Exact opt-in, read at construction. Nothing exposes the scrape by default.
  const metricsEnabled = process.env.BARK_METRICS_ENABLED === "1";
  const launchpad = createLaunchpadHandler(options.launchpad, limiter.consumeRoute, now);
  const r1 = createR1Handler(options.keys, options.r1, limiter.consumeRoute, now);
  const r2 = createR2Handler(options.keys, options.r2, limiter.consumeRoute);
  // Listing removals must be read from the same authoritative workspace by
  // every configured marketplace/search projection.
  if (options.listing?.synthetic === true &&
      ((options.market !== undefined && options.market.service.listingWorkflow !== options.listing.workflow) ||
       (options.market?.live !== undefined && options.market.live.service.listingWorkflow !== options.listing.workflow) ||
       (options.r2?.synthetic === true && options.r2.market !== undefined &&
        options.r2.market.service.listingWorkflow !== options.listing.workflow) ||
       (options.search?.synthetic === true && (options.search.sources?.listingWorkflow !== options.listing.workflow ||
        typeof options.search.sources?.listingAllows !== "function"))))
    throw new Error("Listing operations and market/search routes must share a workflow");
  const helpContent = createHelpContentHandler(options.keys, options.helpContent, limiter.consumeRoute, now);
  const rankings = createRankingHandler(options.keys, options.rankings, limiter.consumeRoute, now);
  const paper = createPaperHandler(options.keys, options.paperRecords, limiter.consumeRoute, now);
  const listing = createListingHandler(options.keys, options.listing, limiter.consumeRoute, now);
  const market = createMarketHandler(options.keys, options.market, limiter.consumeRoute, now);
  const social = createSocialHandler(options.keys, options.social, limiter.consumeRoute, now);
  const search = createSearchHandler(options.keys, options.search, limiter.consumeRoute, now);
  // Never route workspace effects into a separate social projection.
  if (options.social && options.moderation && options.social.backend !== options.moderation.backend)
    throw new Error("Moderation and social routes must share a backend");
  const moderation = createModerationHandler(options.keys, options.moderation, limiter.consumeRoute, now);
  // Creator scheduling, social posting and moderation routes must not split
  // the active moderation workspace (including when moderation HTTP is off).
  if (options.creator?.synthetic === true &&
      ((options.moderation?.synthetic === true && options.moderation.backend.workspace !== undefined &&
        options.creator.announcements.moderation !== options.moderation.backend.workspace) ||
       (options.social?.backend.workspace !== undefined &&
        options.creator.announcements.moderation !== options.social.backend.workspace)))
    throw new Error("Creator announcements and moderation routes must share a workspace");
  const creator = createCreatorHandler(options.keys, options.creator, limiter.consumeRoute, now);
  const support = createSupportHandler(options.keys, options.support, limiter.consumeRoute, now);
  const privacy = createPrivacyHandler(options.keys, options.privacy, limiter.consumeRoute, now);
  const walletTracking = createWalletTrackingHandler(options.keys, options.walletTracking, limiter.consumeRoute, now);
  const notifications = createNotificationHandler(options.keys, options.notifications, limiter.consumeRoute, now);
  const watchlists = createWatchlistHandler(options.keys, options.watchlists, limiter.consumeRoute, now);
  const webhooks = createWebhookHandler(options.keys, options.webhooks, limiter.consumeRoute, now);

  let inFlight = 0;
  const openStreams = new Map<string, number>();
  let listened = false;

  // For each connection, how to release every request that still counts in `inFlight`. It also
  // keeps parser-level errors from being written in the middle of a response.
  const activeSockets = new WeakMap<Duplex, Set<() => void>>();
  const closingSockets = new WeakSet<Duplex>();
  // Closing because of a 429: the rest of the input is thrown away, and the 429 arrives whole.
  const limitedSockets = new WeakSet<Duplex>();
  const server = createHttpServer({
    maxHeaderSize: limits.headerBytes,
    headersTimeout: limits.headersTimeoutMs,
    requestTimeout: limits.requestTimeoutMs,
    keepAliveTimeout: limits.keepAliveTimeoutMs,
    connectionsCheckingInterval: Math.min(1000, limits.headersTimeoutMs, limits.requestTimeoutMs),
    insecureHTTPParser: false,
  }, (req, res) => withLocale(requestLocale(req, options.localePreference), () => withRequestId(newRequestId(), () => {
    const locale = currentLocale();
    const socket = req instanceof IncomingMessage ? req.socket : undefined;
    // A prior terminal response owns this transport until it closes. Do not
    // dispatch another application request or interleave another response.
    if (socket && closingSockets.has(socket)) {
      res.shouldKeepAlive = false;
      return;
    }
    let active = socket && activeSockets.get(socket);
    if (socket && !active) {
      const releases = active = new Set<() => void>();
      activeSockets.set(socket, releases);
      // On Node 22 an answer that is still queued when the connection closes gets no "close" event.
      // Without this, its request would count as in flight for ever.
      socket.once("close", () => { for (const release of releases) release(); });
    }
    setBodyLimit(req, limits.bodyBytes);
    const origin = singleHeader(req, "origin") ?? undefined;
    const commonHeaders = security.headers(origin);
    if (req.method === "OPTIONS") commonHeaders.vary = "Origin, Access-Control-Request-Method, Access-Control-Request-Headers";
    inFlight += 1;
    const startedAt = performance.now();
    const requestId = currentRequestId()!;
    // The HTTP method is also untrusted input. Keep only methods in our route table.
    const method = req.method === "GET" || req.method === "POST" ? req.method : "<other>";
    let route = UNMATCHED_ROUTE;
    let status = 200;
    let started = false;
    let finished = false;
    let sentHeaders = false;
    let answeredMs: number | undefined;
    let at = Date.now() / 1000;
    let headers: Record<string, string> = {};
    const start = () => {
      if (started) return;
      started = true;
      observe(() => logger.log("info", "request.start", { method, route }));
    };
    const responseClosed = () => finished || res.destroyed || res.writableEnded;
    const transportFailure = (statusCode: number, message: string, extra: Record<string, string> = {}) => {
      if (responseClosed()) return;
      json(res, statusCode, apiError("bad_request", message, requestId),
        { ...headers, ...extra, "cache-control": "no-store", connection: "close" });
    };
    const reply = (response: { status: number; body: unknown; headers: Record<string, string> }) => {
      if (responseClosed()) return;
      if (bodyLimitExceeded(req)) {
        transportFailure(413, translate("error.request-body-too-large"), response.headers);
        return;
      }
      json(res, response.status, response.body, response.headers);
    };
    const fail = (code: RequestFailureCode = "internal") => {
      if (responseClosed()) return;
      if (bodyLimitExceeded(req)) { transportFailure(413, translate("error.request-body-too-large")); return; }
      start();
      if (res.headersSent) {
        responseErrors.set(res, code);
        res.destroy();
        return;
      }
      const failure = mapRequestError(code, requestId);
      json(res, failure.status, failure.body, { ...headers, "cache-control": "no-store" });
    };

    const originalWriteHead = res.writeHead.bind(res);
    res.writeHead = ((code: number, ...rest: unknown[]) => {
      start();
      status = code;
      const index = typeof rest[0] === "string" ? 1 : 0;
      const provided = rest[index];
      // Any early response to an incomplete framed body closes the transport
      // rather than leaving Node to drain input the handler declined to read.
      // Bodyless requests may still be inside the parser callback; preserve
      // their ordinary keep-alive behavior. A 429 always ends the connection, so a client
      // over its budget cannot make the server refuse a long queue request by request.
      const mustClose = code === 429 || bodyLimitExceeded(req) ||
        (socket !== undefined && !req.complete && hasFramedBody(req));
      if (mustClose) res.shouldKeepAlive = false;
      const enforced = { ...commonHeaders, "x-request-id": requestId,
        // A stored preference can differ even for identical language headers.
        // Do not share an error across users or negotiated locales.
        ...(code >= 400 ? { "content-language": locale,
          vary: commonHeaders.vary + ", Accept-Language", "cache-control": "no-store" } : {}),
        ...(mustClose ? { connection: "close" } : {}) };
      const keys = new Set(Object.keys(enforced));
      keys.add("strict-transport-security");
      const isPolicyHeader = (name: string) => keys.has(name.toLowerCase()) || name.toLowerCase().startsWith("access-control-");
      if (Array.isArray(provided)) {
        const filtered: unknown[] = [];
        for (let i = 0; i < provided.length; i += 2) {
          if (!isPolicyHeader(String(provided[i]))) filtered.push(provided[i], provided[i + 1]);
        }
        rest[index] = [...filtered, ...Object.entries(enforced).flat()];
      } else {
        const filtered = Object.fromEntries(Object.entries((provided as Record<string, unknown> | undefined) ?? {})
          .filter(([name]) => !isPolicyHeader(name)));
        rest[index] = { ...filtered, ...enforced };
      }
      if (socket && (mustClose || (!Array.isArray(provided) && Object.entries((provided as Record<string, unknown> | undefined) ?? {})
        .some(([name, value]) => name.toLowerCase() === "connection" && value === "close")))) closingSockets.add(socket);
      if (socket && code === 429 && !limitedSockets.has(socket)) {
        limitedSockets.add(socket);
        closeAfterAnswer(socket, limits.keepAliveTimeoutMs, limits.requestTimeoutMs);
      }
      sentHeaders = true;
      return (originalWriteHead as unknown as (...args: unknown[]) => ServerResponse)(code, ...rest);
    }) as typeof res.writeHead;

    const end = (outcome: "finished" | "aborted") => withRequestId(requestId, () => {
      if (finished) return;
      finished = true;
      start();
      const durationMs = performance.now() - startedAt;
      const errorCode = responseErrors.get(res) ?? (outcome === "aborted" ? "aborted" : status >= 400 ? "unknown" : null);
      observe(() => logger.log(status >= 500 ? "error" : status >= 400 || outcome === "aborted" ? "warn" : "info",
        "request.end", { method, route, status: sentHeaders ? status : null, durationMs, errorCode, outcome }));
      // Aborts have observed duration but no completed HTTP status.
      // A stream counts with the time to its answer, so its open time cannot distort route latency.
      const latencyMs = answeredMs ?? durationMs;
      observe(() => observability.request(route, outcome === "finished" ? status : Number.NaN, latencyMs));
      // Preserve legacy completion-observer semantics.
      if (outcome === "aborted") return;
      const record: RequestRecord = Object.freeze({
        requestId,
        method,
        route,
        status,
        durationMs: latencyMs,
        at: at * 1000,
      });
      observe(() => limiter.completed(req, status, now));
      observe(() => metrics.record(record));
      observe(() => options.sink?.(record));
    });
    // Absolute response deadline, independent of data progress or host clock.
    // Async read ports may still finish later; never write a second response.
    const deadline = setTimeout(() => {
      if (responseClosed()) return;
      markRequestExpired(req);
      if (res.headersSent) res.destroy();
      else transportFailure(408, translate("error.request-timed-out"));
    }, limits.requestTimeoutMs);
    deadline.unref?.();
    res.on("finish", () => { clearTimeout(deadline); end("finished"); });
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      active?.delete(release);
      clearTimeout(deadline);
      if (!finished) markRequestExpired(req);
      inFlight -= 1;
      end("aborted");
    };
    active?.add(release);
    res.on("close", release);

    try {
      at = now();
      // Every admission path below goes through consumeRoute, which checks the per-peer cap,
      // then the caller's route bucket, then the caller class's process-wide share. A refused
      // request spends no wider bucket, and anonymous traffic cannot spend verified callers' share.
      let url: URL;
      try {
        url = new URL(req.url ?? "/", "http://localhost");
      } catch {
        const state = limiter.consumeRoute(null, null, at, req);
        headers = { ...rateLimitHeaders(state), "cache-control": "no-store" };
        if (isExhausted(state)) tooManyRequests(res, requestId, headers);
        else fail("bad_request");
        return;
      }
      const { match, allow } = resolveHttpMethod(req.method, url.pathname);
      // Rejected transports never invoke an adapter or consume authenticated identity.
      // A CORS preflight (one Origin and one Access-Control-Request-Method) spends its peer's
      // own preflight window; other OPTIONS and transport rejects share the unmatched budget.
      if (declaredBodyTooLarge(req) || req.headers.expect !== undefined || req.method === "OPTIONS") {
        const requestedMethod = singleHeader(req, "access-control-request-method");
        const requestedHeaders = singleHeader(req, "access-control-request-headers");
        const state = req.method === "OPTIONS" && origin !== undefined && requestedMethod != null
          ? limiter.consumePreflight(at, req) : limiter.consumeRoute(null, null, at, req);
        headers = { ...rateLimitHeaders(state), "cache-control": "no-store" };
        if (isExhausted(state)) { tooManyRequests(res, requestId, headers); return; }
        if (declaredBodyTooLarge(req)) { transportFailure(413, translate("error.request-body-too-large")); return; }
        if (req.headers.expect !== undefined) { transportFailure(417, translate("error.request-expectation-not-supported")); return; }
        const preflightMatch = requestedMethod != null ? resolveHttpMethod(requestedMethod, url.pathname).match : null;
        const preflight = requestedHeaders !== null && !hasFramedBody(req) && preflightMatch !== null &&
          !preflightMatch.invalidParams
          ? security.preflight(origin, requestedMethod ?? undefined, requestedHeaders, allow)
          : null;
        if (preflight !== null) {
          // Only an admitted grant is cacheable; refusals and 429s carry no Max-Age.
          Object.assign(commonHeaders, preflight,
            { "access-control-max-age": String(LIMIT_POLICY_V1.preflightMaxAgeSeconds) });
          res.writeHead(204, headers);
          res.end();
        } else if (allow.length === 0) {
          json(res, 404, apiError("not_found", translate("error.no-route-matches-this-request"), requestId), headers);
        } else if (preflightMatch === null) {
          json(res, 405, apiError("bad_request", translate("error.method-not-allowed"), requestId), { ...headers, allow: allow.join(", "), "cache-control": "no-store" });
        } else {
          transportFailure(403, translate("error.cross-origin-preflight-not-allowed"));
        }
        return;
      }
      // Reuse the already matched route for the observer. Never parse request data again on finish.
      route = match?.route.path ?? UNMATCHED_ROUTE;
      start();

      // The specialized adapters apply their own scope checks before selecting a caller,
      // but consume the same route windows and process-wide ceiling as the legacy routes.
      if (match?.route.privacyScope !== undefined) {
        void privacy(req, url, match, at, requestId).then((response) => {
          reply(response);
        }).catch(() => fail());
        return;
      }

      if (match?.route.helpContentScope !== undefined) {
        void helpContent(req, url, match, at, requestId).then((response) => {
          reply(response);
        }).catch(() => fail());
        return;
      }

      if (match?.route.rankingScope !== undefined) {
        void rankings(req, url, match, at, requestId).then((response) => {
          reply(response);
        }).catch(() => fail());
        return;
      }

      if (match?.route.paperScope !== undefined) {
        void paper(req, url, match, at, requestId).then((response) => {
          reply(response);
        }).catch(() => fail());
        return;
      }

      if (match?.route.listingScope !== undefined) {
        void listing(req, url, match, at, requestId).then((response) => {
          reply(response);
        }).catch(() => fail());
        return;
      }

      if (match?.route.supportScope !== undefined) {
        void support(req, url, match, at, requestId).then((response) => {
          reply(response);
        }).catch(() => fail());
        return;
      }

      if (match?.route.creatorScope !== undefined) {
        void creator(req, url, match, at, requestId).then((response) => {
          reply(response);
        }).catch(() => fail());
        return;
      }

      if (match?.route.moderationScope !== undefined) {
        void moderation(req, url, match, at, requestId).then((response) => {
          reply(response);
        }).catch(() => fail());
        return;
      }

      if (match?.route.walletTrackingScope !== undefined) {
        void walletTracking(req, url, match, at, requestId).then((response) => {
          reply(response);
        }).catch(() => fail());
        return;
      }

      if (match?.route.searchScope !== undefined) {
        void search(req, url, match, at, requestId).then((response) => {
          reply(response);
        }).catch(() => fail());
        return;
      }

      if (match?.route.watchlistScope !== undefined) {
        void watchlists(req, url, match, at, requestId).then((response) => {
          reply(response);
        }).catch(() => fail());
        return;
      }

      if (match?.route.webhookScope !== undefined) {
        void webhooks(req, url, match, at, requestId).then((response) => {
          reply(response);
        }).catch(() => fail());
        return;
      }

      if (match?.route.notifyScope !== undefined) {
        void notifications(req, url, match, at, requestId).then((response) => {
          reply(response);
        }).catch(() => fail());
        return;
      }

      if (match?.route.socialScope !== undefined) {
        void social(req, url, match, at, requestId).then((response) => {
          reply(response);
        }).catch(() => fail());
        return;
      }

      if (match?.route.marketScope !== undefined) {
        void market(req, url, match, at, requestId).then((response) => {
          reply(response);
        }).catch(() => fail());
        return;
      }

      if (match?.route.r2Scope !== undefined) {
        void r2(req, url, match, at, requestId).then((response) => {
          reply(response);
        }).catch(() => fail());
        return;
      }

      if (match?.route.r1Scope !== undefined) {
        void r1(req, url, match, at, requestId).then((response) => {
          reply(response);
        }).catch(() => fail());
        return;
      }

      if (match?.route.launchpadScope !== undefined) {
        // New asynchronous handlers share the existing request id, metrics and JSON response writer.
        void launchpad(req, url, match, at, requestId).then((response) => {
          reply(response);
        }).catch(() => fail());
        return;
      }

      // Verify once, before selecting the caller's quota. Rejected credentials remain anonymous.
      let keyId: string | null = null;
      let authorized = () => false;
      let authError: string | null = null;
      let authStatus = 401;
      if (match?.route.auth === "key") {
        if (options.keys === undefined) {
          authError = translate("error.api-keys-unconfigured");
        } else {
          const parsed = parseAuthorization(req.headers.authorization);
          if (!parsed.ok) {
            authError = translate("error.authorization-header", { reason: authReason(parsed.reason) });
          } else {
            // writes need trade scope; reads need only read
            const requiredScope: Scope = match.route.requiredScope ?? match.route.intelScope ?? (method === "POST" ? "trade" : "read");
            const keys = options.keys;
            const verified = keys.verify(parsed.key, { now: at, requiredScope });
            if (verified.ok) {
              keyId = verified.key.id;
              authorized = () => {
                const again = keys.verify(parsed.key, { now: now(), requiredScope });
                return again.ok && again.key.id === keyId;
              };
            } else {
              authError = translate("error.key-verification", { reason: authReason(verified.reason) });
              // A valid key without the explicit administrative grant is forbidden.
              if (match.route.requiredScope === "admin" && verified.reason === "insufficient-scope") authStatus = 403;
            }
          }
        }
      }

      const state = limiter.consumeRoute(match, keyId === null ? null : keySubject(keyId), at, req);
      headers = { ...rateLimitHeaders(state), ...(match?.route.intelScope !== undefined ||
        match?.route.requiredScope === "admin" ? { "cache-control": "no-store" } : {}) };
      if (isExhausted(state)) {
        tooManyRequests(res, requestId, headers);
        return;
      }
      if (match === null) {
        if (allow.length > 0) {
          json(res, 405, apiError("bad_request", translate("error.method-not-allowed"), requestId),
            { ...headers, allow: allow.join(", "), "cache-control": "no-store" });
        } else {
          json(res, 404, apiError("not_found", translate("error.no-route-matches-this-request"), requestId), headers);
        }
        return;
      }

      if (authError !== null) {
        json(res, authStatus, apiError("unauthorized", authError, requestId), headers);
        return;
      }
      if (match.invalidParams) {
        fail("bad_request");
        return;
      }

      // The legacy read-only dispatcher does not parse bodies. Refuse framed
      // bodies instead of accepting unbounded input on these routes.
      if (hasFramedBody(req)) { transportFailure(400, translate("error.unexpected-request-body")); return; }

      if (match.route.intelScope !== undefined) {
        const result = readIntel(options.intel, url, match, at, requestId);
        json(res, result.status, result.body, { ...headers, "cache-control": "no-store" });
        return;
      }

      const ctx: RouteContext = {
        req,
        res,
        url,
        params: match.params,
        store: options.store,
        pages,
        venueSnapshots,
        now: at,
        observability,
        metricsEnabled,
        indexer: options.indexer ?? null,
        pipeline: options.pipeline ?? null,
        orders: options.orders ?? null,
        labels: options.labels ?? null,
        streams: { open: openStreams, limits, authorized, closing: () => listened && !server.listening,
          answered: () => { answeredMs = performance.now() - startedAt; } },
      };
      dispatch(match.route.path, ctx, requestId, headers, keyId);
    } catch {
      fail();
    }
  })));

  server.on("listening", () => { listened = true; });
  server.setTimeout(limits.idleTimeoutMs);
  // Never silently truncate headers at the count boundary. The parser's finite
  // byte ceiling bounds the list and permits duplicate-header validation.
  server.maxHeadersCount = 0;

  // Suppress Node's automatic interim 100 response. Unsupported Expect values
  // go through the same quota, error-envelope and security-header boundary.
  server.on("checkContinue", (req, res) => server.emit("request", req, res));
  server.on("checkExpectation", (req, res) => server.emit("request", req, res));

  // Parser-level failures have no trustworthy request/origin. Use a fixed
  // public envelope, common security headers and closure, never raw parser
  // bytes or exception details. Do not interleave with an active response.
  server.on("clientError", (error, socket) => {
    // What follows a 429 is never read as a request, so a parse error in it must not cut the 429 off.
    // closeAfterAnswer ends this connection. After a transport error it is destroyed already.
    if (limitedSockets.has(socket)) return;
    if (socket.destroyed || !socket.writable || closingSockets.has(socket) || (activeSockets.get(socket)?.size ?? 0) > 0 ||
        (error as NodeJS.ErrnoException).code === "ECONNRESET") {
      socket.destroy();
      return;
    }
    closingSockets.add(socket);
    const code = (error as NodeJS.ErrnoException).code;
    const status = code === "HPE_HEADER_OVERFLOW" ? 431 : code === "ERR_HTTP_REQUEST_TIMEOUT" ? 408 : 400;
    const message = status === 431 ? translate("error.request-headers-too-large", {}, "en")
      : status === 408 ? translate("error.request-timed-out", {}, "en") : translate("error.invalid-request", {}, "en");
    const requestId = newRequestId();
    const body = JSON.stringify(apiError("bad_request", message, requestId));
    const fields = { ...security.headers(), "x-request-id": requestId, connection: "close",
      "cache-control": "no-store", "content-type": "application/json; charset=utf-8",
      "content-language": "en", "content-length": String(Buffer.byteLength(body)) };
    socket.end(`HTTP/1.1 ${status} ${status === 431 ? "Request Header Fields Too Large" : status === 408 ? "Request Timeout" : "Bad Request"}\r\n` +
      Object.entries(fields).map(([name, value]) => name + ": " + value).join("\r\n") + "\r\n\r\n" + body);
  });

  // graceful shutdown waits on this; see shutdown.ts
  // configurable so a test can simulate a stuck request without a second server implementation
  Object.defineProperty(server, "inFlight", { value: () => inFlight, enumerable: false, configurable: true });
  return server;
}

/**
 * Makes the answer under way the last one of its connection, and lets the client read all of it.
 *
 * Node destroys the socket once it has written a last answer. If the client is still sending, the
 * kernel then resets the connection, and a reset can discard an answer that the client has not read yet.
 * So the server only ends its own side, and throws away what still arrives until the client ends too or
 * `lingerMs` has passed. That input never reaches the HTTP parser: none of it is handled, and it costs
 * no request objects.
 *
 * If the client reads nothing, the last answer never leaves. The idle timeout does not help, because all
 * input restarts it. So the connection ends after `answerMs + lingerMs` in any case. An answer in front
 * can take the whole of `answerMs`, and the last one then still has its linger time.
 *
 * A request that was already under way behind this answer gets no answer, as behind every other closing
 * answer here. RFC 9112 (section 9.6) warns clients that pipeline about this.
 */
function closeAfterAnswer(socket: IncomingMessage["socket"], lingerMs: number, answerMs: number): void {
  const destroyAfter = (ms: number): void => {
    const timer = setTimeout(() => { socket.destroy(); }, ms);
    timer.unref();
    socket.once("close", () => { clearTimeout(timer); });
  };
  destroyAfter(answerMs + lingerMs);
  const discard = (): void => {
    // Node holds the input back while answers wait to be sent. It resumes the socket itself later.
    if (socket.isPaused()) return;
    socket.off("resume", discard);
    socket.removeAllListeners("data");
    socket.on("data", () => {});
  };
  // Take the input over right after a "resume", when the socket is known to be reading. Node's parser
  // reads the handle directly, and a handle taken over while it is stopped would never start again.
  socket.on("resume", discard);
  socket.pause();
  socket.resume();
  // Node's HTTP server calls this once the last answer is written.
  socket.destroySoon = () => {
    socket.end();
    destroyAfter(lingerMs);
  };
}

/** Parse one route-scoped position. Unknown positions in a well-formed cursor restart
 * at the latest (or first, for markers) page, as with existing trade cursors. */
function historyPosition(url: URL, scope: string, res: ServerResponse, requestId: string, headers: Record<string, string>):
  { position?: string } | null {
  const values = url.searchParams.getAll("cursor");
  if (values.length === 0) return {};
  const position = values.length === 1 ? decodeCursor(values[0]!, scope) : null;
  if (position !== null) return { position };
  const failure = mapRequestError("invalid_cursor", requestId);
  json(res, failure.status, failure.body, { ...headers, "cache-control": "no-store" });
  return null;
}

type HistoryContinuation = { partial?: true; nextCursor?: string; stale?: true };
function historyContinuation(nextPosition: string | undefined, scope: string, stale?: true): HistoryContinuation {
  return {
    ...(nextPosition === undefined ? {} : { partial: true, nextCursor: encodeCursor(nextPosition, scope) }),
    ...(stale ? { stale } : {}),
  };
}

function historyHeaders(continuation: HistoryContinuation): Record<string, string> {
  const headers: Record<string, string> = {};
  if (continuation.nextCursor !== undefined) {
    headers["x-bark-history-partial"] = "true";
    headers["x-bark-history-cursor"] = continuation.nextCursor;
  }
  if (continuation.stale) headers["x-bark-history-stale"] = "true";
  if (continuation.nextCursor !== undefined || continuation.stale) headers["cache-control"] = "no-store";
  return headers;
}

/** Whether the store now serves a retained view that refresh could not confirm as current.
 * A one-item marker window for no mint refreshes the view and copies nothing. */
function viewMayBeStale(store: FileEventStore): boolean {
  return store.markerHistoryPage("", 1).stale === true;
}

/** One function for every request: the store recognises a kept fold by it. */
const createTokenMetrics = (mint: string): TokenMetricsFold => new TokenMetricsFold(mint);

/** The same stale marker as the history routes, for routes whose body has no `stale` field. */
function staleViewHeaders(stale: boolean): Record<string, string> {
  return stale ? { "x-bark-history-stale": "true", "cache-control": "no-store" } : {};
}

type CandleWindow = ReturnType<FileEventStore["candleHistoryPage"]>;
type ChartUnavailableReason = "invalid-history" | "mixed-denominations" | "unpriced-only";
type ChartRead = { window: CandleWindow; unavailable?: undefined } |
  { window?: undefined; unavailable: ChartUnavailableReason; stale: boolean };
const CHART_UNAVAILABLE_MISSING: Readonly<Record<ChartUnavailableReason, string>> = {
  "invalid-history": "chart (stored trade history for this mint is invalid)",
  "mixed-denominations": "chart (trades in more than one quote denomination; not merged into one series)",
  "unpriced-only": "chart (no trade with a known price is stored)",
};

/** One candle window, or the runner's typed "no single chartable series for this mint"
 * condition (`code: "chart-history-unavailable"`). Any other failure is not absorbed. */
function readChart(store: FileEventStore, mint: string, interval: Parameters<FileEventStore["candleHistoryPage"]>[1],
  limit: number, position: string | undefined, pageSubject = false): ChartRead {
  try {
    return { window: store.candleHistoryPage(mint, interval, limit, position, pageSubject) };
  } catch (error) {
    const { code, reason } = (typeof error === "object" && error !== null ? error : {}) as { code?: unknown; reason?: unknown };
    if (code !== "chart-history-unavailable") throw error;
    const known = typeof reason === "string" && Object.hasOwn(CHART_UNAVAILABLE_MISSING, reason);
    return { unavailable: known ? reason as ChartUnavailableReason : "invalid-history", stale: viewMayBeStale(store) };
  }
}

/** The chart alone is unavailable: answer as other routes answer an unavailable record, not 500. */
function chartUnavailable(res: ServerResponse, requestId: string, headers: Record<string, string>,
  chart: { unavailable: ChartUnavailableReason; stale: boolean }): void {
  json(res, 404, apiError("not_found", translate("error.record-not-available"), requestId),
    { ...headers, "x-bark-chart-unavailable": chart.unavailable, ...staleViewHeaders(chart.stale), "cache-control": "no-store" });
}

/** Trades with an unknown price are excluded from every candle; say how many. */
function unpricedHeaders(window: CandleWindow): Record<string, string> {
  return window.unpricedTrades > 0 ? { "x-bark-history-unpriced-trades": String(window.unpricedTrades) } : {};
}

/** `principal` is the id of the API key this request verified with, or null when it verified none. */
function dispatch(path: string, ctx: RouteContext, requestId: string, headers: Record<string, string>,
  principal: string | null): void {
  const { res, url, params, store } = ctx;

  if (path === "/health") {
    json(res, 200, healthSnapshot({ store, indexer: ctx.indexer, pipeline: ctx.pipeline, now: ctx.now }),
      { ...headers, "cache-control": "no-store" });
    return;
  }

  if (path === "/trades") {
    const mint = url.searchParams.get("mint") ?? undefined;
    const limitParam = Number(url.searchParams.get("limit") ?? "50");
    const cursor = historyPosition(url, path, res, requestId, headers);
    if (cursor === null) return;
    // Preserve the existing canonical occurrence cursor and replay order, using a stored
    // ordered index instead of copying/sorting the full journal before applying the limit.
    const { items, nextPosition, stale } = store.tradeHistoryPage(mint, clampLimit(limitParam), cursor.position);
    const continuation = historyContinuation(nextPosition, path, stale);
    json(res, 200, { items, ...continuation }, { ...headers, ...historyHeaders(continuation) });
    return;
  }

  if (path === "/tokens/:mint/candles") {
    const mint = params.mint ?? "";
    const interval = url.searchParams.get("interval") ?? "1m";
    if (!isInterval(interval)) {
      json(
        res,
        400,
        apiError("bad_request", translate("error.invalid-interval", { intervals: Object.keys(INTERVAL_SECONDS).join(", ") }), requestId),
        headers,
      );
      return;
    }
    const scope = JSON.stringify([path, mint, interval]);
    const cursor = historyPosition(url, scope, res, requestId, headers);
    if (cursor === null) return;
    const limit = Number(url.searchParams.get("limit") ?? MAX_HISTORY_ITEMS);
    const chart = readChart(store, mint, interval, limit, cursor.position);
    if (chart.window === undefined) { chartUnavailable(res, requestId, headers, chart); return; }
    const { items: candles, orderingUncertain, nextPosition, stale } = chart.window;
    const continuation = historyContinuation(nextPosition, scope, stale);
    json(res, 200, { mint, interval, candles, orderingUncertain, ...continuation },
      { ...headers, ...unpricedHeaders(chart.window), ...historyHeaders(continuation) });
    return;
  }

  if (path === "/metrics") {
    if (!ctx.metricsEnabled) {
      json(res, 404, apiError("not_found", translate("error.metrics-are-disabled"), requestId), headers);
      return;
    }
    const payload = ctx.observability.exposition() + renderOperationalHealthMetrics(
      healthMetricsSnapshot({ store, indexer: ctx.indexer, pipeline: ctx.pipeline, now: ctx.now }));
    res.writeHead(200, { ...headers, "content-type": "text/plain; version=0.0.4; charset=utf-8",
      "content-length": Buffer.byteLength(payload), "cache-control": "no-store",
      "x-content-type-options": "nosniff" });
    res.end(payload);
    return;
  }

  if (path === "/orders/:requestId") {
    if (ctx.orders === null) {
      json(
        res,
        501,
        apiError("not_implemented", translate("error.order-store-unconfigured"), requestId),
        headers,
      );
      return;
    }
    const orders = ctx.orders;
    // An order answers only to the key that created it. Another key's order, an order bound to no
    // key (principal null: stored before the binding existed, or registered without a key) and an
    // unknown id all get this one answer, so a caller cannot learn which ids exist
    // (CLAUDE-server-api-008, owner pick P11 of 9 Dec 2026).
    const ownOrder = (): OrderRecord | null => {
      const found = orders.get(params.requestId ?? "");
      const owner = found === null ? null : found.principal;
      return typeof owner !== "string" || owner === "" || owner !== principal ? null : found;
    };
    const record = ownOrder();
    if (record === null || principal === null) {
      json(res, 404, apiError("not_found", translate("error.order-not-found"), requestId), { ...headers, "cache-control": "no-store" });
      return;
    }
    const representation = orderRepresentation(ctx.req.headers.accept);
    if (representation === "snapshot") {
      json(res, 200, tradeStatus(record),
        { ...headers, "content-type": TRADE_STATUS_TYPE, "content-language": "en", "cache-control": "no-store" });
      return;
    }
    if (representation === "stream") {
      const { open, limits, authorized, closing, answered } = ctx.streams;
      const release = takeStreamPlace(open, principal);
      if (release === null) {
        tooManyRequests(res, requestId, { ...headers, "Retry-After": "5", "cache-control": "no-store" });
        return;
      }
      streamTradeStatus({ res, headers, first: tradeStatus(record), closing, limits, release,
        // Every read repeats the key check and the ownership check, so a revoked key gets nothing more.
        read: () => {
          const current = authorized() ? ownOrder() : null;
          return current === null ? null : tradeStatus(current);
        } });
      answered();
      return;
    }
    // An order record changes as the order progresses; never serve it from a cache. The body is a
    // closed view of the record, not the stored object (CLAUDE-server-api-008).
    json(res, 200, orderView(record), { ...headers, "cache-control": "no-store" });
    return;
  }

  if (path === "/wallets/:address") {
    const address = params.address ?? "";
    // fills come from the same events the rest of the server reads; a trade without a trader is
    // counted as unattributed rather than silently dropped. The counts cover every event, so every
    // event is read; each is judged on its own, so the batches add up to one read of the whole store.
    const extraction: Required<ExtractionResult> = {
      fills: [], missingTrader: 0, missingSide: 0, malformed: 0, unknownCost: 0, grossQuote: 0,
    };
    store.snapshotBatches((events) => {
      const batch = fillsFromEvents(events, address);
      for (const fill of batch.fills) extraction.fills.push(fill);
      extraction.missingTrader += batch.missingTrader;
      extraction.missingSide += batch.missingSide;
      extraction.malformed += batch.malformed;
      extraction.unknownCost += batch.unknownCost;
      extraction.grossQuote += batch.grossQuote;
    });
    const { storeState, storeHistory } = readStoreHealth(store);
    // Keep the stale marker even if the coverage probe failed.
    const stale = storeState === "stale-unknown" || (storeHistory === null && viewMayBeStale(store));
    // One pass groups the fills by mint; each group keeps the extraction order.
    const fillsByMint = new Map<string, typeof extraction.fills>();
    for (const fill of extraction.fills) {
      const group = fillsByMint.get(fill.mint);
      if (group === undefined) fillsByMint.set(fill.mint, [fill]);
      else group.push(fill);
    }
    const mints = [...fillsByMint.keys()].sort();
    // Quote amounts add up only inside one quote identity (quoteMint, quoteDecimals), by the rule
    // computePosition applies: an absent mint is its own identity and the native mint establishes 9.
    // The caller is told the same pair. There null means the trades never said, and never means SOL.
    const quoteOf = (fill: { quoteMint?: string; quoteDecimals?: number | null }) => ({
      mint: fill.quoteMint ?? null,
      decimals: fill.quoteDecimals ?? (fill.quoteMint === "So11111111111111111111111111111111111111112" ? 9 : null),
    });
    type Quote = ReturnType<typeof quoteOf>;
    // The precision is the text after the last "|", so no mint spelling can forge another identity.
    const identityOf = (quote: Quote): string =>
      (quote.mint === null ? "absent" : "mint:" + quote.mint) + "|" + (quote.decimals ?? "unobserved");
    const positions: (ReturnType<typeof computePosition> & { quote: Quote })[] = [];
    // One total per quote identity, in order of first appearance.
    const totals = new Map<string, { quote: Quote; positions: number; realizedPnl: bigint }>();
    let mixedQuoteMint = false;
    for (const mint of mints) {
      const mintFills = fillsByMint.get(mint)!;
      const quote = quoteOf(mintFills[0]!);
      const identity = identityOf(quote);
      let position: ReturnType<typeof computePosition>;
      try {
        position = computePosition(mintFills, address, mint);
      } catch (error) {
        // A mint traded against two quote assets has no PnL in any unit. It is left out and named
        // below, so one such mint cannot fail the request. Any other failure is not absorbed.
        if (mintFills.every((fill) => identityOf(quoteOf(fill)) === identity)) throw error;
        mixedQuoteMint = true;
        continue;
      }
      positions.push({ ...position, quote });
      const total = totals.get(identity);
      if (total === undefined) totals.set(identity, { quote, positions: 1, realizedPnl: position.realizedPnl });
      else {
        total.positions += 1;
        total.realizedPnl += position.realizedPnl;
      }
    }
    // The older single total stays on the wire. Across quote assets it is not in one unit; see `missing`.
    const realizedPnl = positions.reduce((sum, position) => sum + position.realizedPnl, 0n);

    // labels are served only when a store exists; null means "no store", never "unlabelled"
    const labels = ctx.labels === null ? null : ctx.labels.resolveFor(address, ctx.now);
    const missing: string[] = [];
    if (labels === null) missing.push("labels (no label store on this server)");
    else if (labels.coverage?.status === "partial") missing.push("labels (partial imported data)");
    missing.push("unrealised PnL (no price source)");
    if (positions.some((position) => position.orderUnknown)) missing.push("exact PnL (unknown fill order)");
    if (mixedQuoteMint) missing.push("exact PnL (mixed quote denominations)");
    if (positions.some((position) => position.oversold)) missing.push("exact PnL (sells exceed recorded buys)");
    if (totals.size > 1) missing.push("total PnL (positions in more than one quote denomination; not in a single unit)");
    if (extraction.malformed > 0) missing.push("exact PnL (malformed trades)");
    if (extraction.unknownCost > 0) missing.push("exact PnL (unknown trade costs excluded)");
    if (extraction.grossQuote > 0) missing.push("exact PnL (venue fees not included)");
    if (storeHistory === null) missing.push("exact PnL and holdings (trade history unknown)");
    else if (storeState === "degraded" || coverageProblem(storeHistory)) missing.push("exact PnL and holdings (trade history has known gaps)");
    if (stale) missing.push("history (last verified view; freshness unknown)");

    json(
      res,
      200,
      {
        wallet: address,
        fills: extraction.fills.length,
        // Coverage counts span all skipped indexed trades, conservatively flagging incomplete history.
        unattributedTrades: extraction.missingTrader + extraction.missingSide,
        malformedTrades: extraction.malformed,
        unknownCostTrades: extraction.unknownCost,
        positions,
        realizedPnl,
        realizedPnlByQuote: [...totals.values()],
        // labels are null only when no store exists; a zero unrealised figure would read as a
        // valuation nobody computed, so that field is absent and named instead
        labels,
        missing,
      },
      { ...headers, ...staleViewHeaders(stale) },
    );
    return;
  }

  if (path === "/launches") {
    const limitParam = Number(url.searchParams.get("limit") ?? "50");
    // First-trade observations do not establish a launch lifecycle or status.
    if (url.searchParams.has("status")) {
      json(res, 400, apiError("bad_request", translate("error.launch-status-filtering-is-unavailable"), requestId),
        { ...headers, "cache-control": "no-store" });
      return;
    }
    const cursor = url.searchParams.get("cursor") ?? undefined;
    const after = cursor === undefined ? undefined : decodeCursor(cursor, path);
    if (url.searchParams.getAll("cursor").length > 1 || after === null) {
      const failure = mapRequestError("invalid_cursor", requestId);
      json(res, failure.status, failure.body, { ...headers, "cache-control": "no-store" });
      return;
    }

    // The store keeps the ordered discovery facts of the current accepted event view and copies only
    // this page, plus the one row that tells paginate that more follow. Refresh and replay are owned
    // by the store, not the HTTP process.
    const observed = store.newestTradeObservations(clampLimit(limitParam) + 1, after);
    const stale = viewMayBeStale(store);
    const { items, nextCursor } = paginate(observed.items.map(draft => ({ id: draft.mint, draft })), limitParam, undefined, path);
    const launches = items
      .map(({ draft }) => ({
        mint: draft.mint,
        firstTradeAt: draft.firstTradeAt,
        lastTradeAt: draft.lastTradeAt,
        trades: draft.trades,
        creator: draft.creator,
        sources: [...draft.sources].sort(),
      }));

    json(
      res,
      200,
      {
        launches,
        total: observed.total,
        ...(nextCursor === undefined ? {} : { nextCursor }),
        // named rather than omitted: a null creator means no launch event is indexed, not "no creator"
        missing: launches.some((launch) => launch.creator === null) ? ["creator (no launch event indexed)"] : [],
      },
      // The body keeps its retained facts unchanged (pinned by read-store-performance); the
      // stale marker is the header, as on the history routes.
      { ...headers, ...staleViewHeaders(stale) },
    );
    return;
  }

  if (path === "/tokens/search") {
    const query = (url.searchParams.get("q") ?? "").trim();
    const limitParam = Number(url.searchParams.get("limit") ?? "20");
    const limit = Number.isFinite(limitParam) ? Math.min(100, Math.max(1, Math.trunc(limitParam))) : 20;

    // search over what is indexed: a mint with trades. Identity is not in the event stream, so a
    // result names the mint and its activity rather than inventing a symbol nobody stored.
    const { items, total } = store.searchTradeObservations(query, limit);
    const stale = viewMayBeStale(store);
    const results = items.map(({ mint, trades, searchLastTradeAt }) => ({ mint, trades, lastTradeAt: searchLastTradeAt }));
    json(res, 200, { query, results, total }, { ...headers, ...staleViewHeaders(stale) });
    return;
  }

  if (path === "/tokens/:mint/metrics") {
    // derived entirely from stored events, so a mint with trades has metrics without registration
    const mint = params.mint ?? "";
    const { fold, trades } = store.tradeFoldFor(mint, createTokenMetrics);
    const metrics = fold === undefined ? deriveTokenMetrics(trades, mint) : fold.result();
    json(res, 200, metrics, { ...headers, ...staleViewHeaders(viewMayBeStale(store)) });
    return;
  }

  if (path === "/tokens/:mint/markers") {
    const mint = params.mint ?? "";
    // markers come from events that carry them, never from price heuristics: an empty array means
    // "no launch, graduation or fee-change event is stored", which is different from "no markers"
    const scope = JSON.stringify([path, mint]);
    const cursor = historyPosition(url, scope, res, requestId, headers);
    if (cursor === null) return;
    const limit = Number(url.searchParams.get("limit") ?? MAX_HISTORY_ITEMS);
    const { items, total, nextPosition, stale } = store.markerHistoryPage(mint, limit, cursor.position);
    const markers = items
      .map((event) => {
        const payload = event.payload as { label?: string; amount?: string } | undefined;
        return {
          time: event.blockTime,
          kind: event.kind,
          label: payload?.label ?? event.kind,
          ...(payload?.amount === undefined ? {} : { amount: payload.amount }),
          source: event.source,
        };
      });
    const continuation = historyContinuation(nextPosition, scope, stale);
    json(res, 200, { mint, markers, events: total, ...continuation }, { ...headers, ...historyHeaders(continuation) });
    return;
  }

  if (path === "/tokens/:mint/chart.svg") {
    const mint = params.mint ?? "";
    const rawInterval = url.searchParams.get("interval") ?? "1m";
    if (!isInterval(rawInterval)) {
      json(
        res,
        400,
        apiError("bad_request", translate("error.invalid-interval", { intervals: Object.keys(INTERVAL_SECONDS).join(", ") }), requestId),
        headers,
      );
      return;
    }
    const limitParam = Number(url.searchParams.get("limit") ?? "90");
    const limit = Number.isFinite(limitParam) ? Math.min(500, Math.max(1, Math.trunc(limitParam))) : 90;
    const scope = JSON.stringify([path, mint, rawInterval]);
    const cursor = historyPosition(url, scope, res, requestId, headers);
    if (cursor === null) return;
    const chart = readChart(store, mint, rawInterval, limit, cursor.position);
    if (chart.window === undefined) { chartUnavailable(res, requestId, headers, chart); return; }
    const { items: candles, nextPosition, stale } = chart.window;
    const continuation = historyContinuation(nextPosition, scope, stale);
    const svg = renderCandlesSvg(candles, { width: 960, height: 360 });
    // Complete previews retain the short cache lifetime; a partial window explicitly carries
    // its continuation and is not an implicitly complete or indefinitely cached result.
    svgResponse(res, svg, { ...headers, "cache-control": "public, max-age=30", ...unpricedHeaders(chart.window),
      ...historyHeaders(continuation) });
    return;
  }

  if (path === "/tokens/:mint" || path === "/tokens/:mint/page") {
    const mint = params.mint ?? "";
    const registration = ctx.pages.get(mint);
    if (registration === undefined) {
      json(
        res,
        404,
        apiError(
          "not_found",
          translate("error.page-inputs-unregistered"),
          requestId,
        ),
        headers,
      );
      return;
    }

    const snapshot = ctx.venueSnapshots.get(mint);
    let page: TokenPage;
    let continuation: HistoryContinuation = {};
    let historicalWindow = false;
    let chartMissing: string | null = null;
    try {
      // Both representations reject an inconsistent local registration or snapshot before
      // assembling any facts, even when that representation would not display venue data.
      if (registration === null || typeof registration !== "object") throw new PageIdentityMismatch();
      assertPageSubject({ mint, chain: "solana" }, registration.identity, snapshot);
      const scope = JSON.stringify([path, mint, registration.interval ?? "1m"]);
      const cursor = historyPosition(url, scope, res, requestId, headers);
      if (cursor === null) return;
      // The registered inputs and stored candles compose as in the runner's pageFromHistory, but
      // an unavailable chart keeps every other panel: the page carries no candles and names why.
      const subject: PageSubject = { mint, chain: "solana" };
      assertPageSubject(subject, registration.identity);
      const chart = readChart(store, mint, registration.interval ?? "1m",
        Number(url.searchParams.get("limit") ?? MAX_HISTORY_ITEMS), cursor.position, true);
      page = composeTokenPage({
        identity: registration.identity, tradeSubject: subject, candles: chart.window?.items ?? [],
        markers: registration.markers ?? [], cost: registration.cost, risks: registration.risks ?? [],
        concentration: registration.concentration, flow: registration.flow, launch: registration.launch,
        authenticity: registration.authenticity, now: ctx.now,
      });
      if (chart.window === undefined) {
        chartMissing = CHART_UNAVAILABLE_MISSING[chart.unavailable];
        continuation = chart.stale ? { stale: true } : {};
      } else {
        if (chart.window.unpricedTrades > 0) chartMissing = "chart (trades with an unknown price excluded: " + chart.window.unpricedTrades + ")";
        continuation = historyContinuation(chart.window.nextPosition, scope, chart.window.stale);
      }
      historicalWindow = cursor.position !== undefined || continuation.partial === true;
    } catch (error) {
      if (!(error instanceof PageIdentityMismatch)) throw error;
      json(res, 409, apiError("identity-mismatch", translate("error.page-inputs-do-not-identify-the-same-solana-mint"), requestId), headers);
      return;
    }

    const riskChecked = registration.riskChecked === true;
    const missing: string[] = [];
    if (!riskChecked) missing.push("risk");
    if (historicalWindow) missing.push("history (bounded window)");
    if (continuation.stale) missing.push("history (last verified view; freshness unknown)");
    if (chartMissing !== null) missing.push(chartMissing);
    if (registration.authenticity.warnings.length === 0 && registration.authenticity.verified !== true) {
      missing.push("authenticity");
    }

    if (path === "/tokens/:mint/page") {
      const lastCandle = page.candles[page.candles.length - 1];
      const rows: PageHtmlView["facts"] = [
        { label: "candles", value: String(page.candles.length) },
        ...(lastCandle !== undefined ? [{ label: "last close", value: String(lastCandle.close) }] : []),
        { label: "phase", value: page.phase },
        { label: "holders", value: "top 10 hold " + (page.concentration.top10Bps / 100).toFixed(1) + "% of supply, HHI " + page.concentration.hhi.toFixed(3) },
        { label: "cost to trade", value: page.cost.totalLamports.toString() + " lamports" },
      ];
      const renderedHtml = renderHtmlPage({
        mint,
        venues: snapshot?.venues,
        spread: snapshot?.spread,
        venuesCapturedAt: snapshot?.capturedAt,
        facts: rows,
        risks: page.risks,
        authenticity: page.authenticity,
        missing,
        svg: page.candles.length > 0 ? renderCandlesSvg(page.candles) : null,
        store: "registered page inputs",
        generatedAt: new Date(ctx.now * 1000).toISOString(),
      });
      // a document, not a script: nothing may execute and nothing may load from elsewhere
      html(res, renderedHtml, { ...headers, ...historyHeaders(continuation) });
      return;
    }

    json(res, 200, { page, missing, ...continuation }, { ...headers, ...historyHeaders(continuation) });
    return;
  }

  json(res, 501, apiError("not_implemented", translate("error.route-specified-but-not-implemented-by-this-server"), requestId), headers);
}

/**
 * What the order route shows of a stored order: the documented fields only, and a bounded error code
 * in place of the stored upstream error object. A rejected step's note is the sender's reason text,
 * so that note is left out as well (CLAUDE-server-api-008). The principal is a key id and is never
 * shown: the route has already matched it against the caller's key.
 */
function orderView(record: OrderRecord) {
  const error = record.error === null ? null
    : record.state === "failed" ? "transaction-reverted"
    : record.state === "rejected" ? "sender-rejected"
    : record.state === "pending" ? "provisional-error"
    : "upstream-error";
  return {
    requestId: record.requestId,
    state: record.state,
    signature: record.signature,
    slot: record.slot,
    error,
    lastValidBlockHeight: record.lastValidBlockHeight,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    history: record.history.map(({ state, at, note }) =>
      note === undefined || state === "rejected" ? { state, at } : { state, at, note }),
  };
}
