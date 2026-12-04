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

import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { apiError, decodeCursor, isExhausted, mapRequestError, matchRoute, paginate, rateLimitHeaders, type RequestFailureCode } from "@bark/api";
import { parseAuthorization, type KeyStore, type Scope } from "@bark/auth";
import { deriveTokenMetrics } from "@bark/market-intel";
import { computePosition, fillsFromEvents } from "@bark/pnl";
import type { OrderRecord } from "@bark/execution";
import type { Resolution as LabelResolution } from "@bark/labels";
import { buildCandles, renderCandlesSvg, INTERVAL_SECONDS, isInterval } from "@bark/chart";
import { pageFromStore, type FileEventStore, type PageInputs, type SchedulerStatus } from "@bark/runner";
import { canonicalEventId, compareEvents } from "@bark/stream";
import { renderHtmlPage, type PageHtmlView } from "@bark/tokenpage";
import { createLaunchpadHandler, type LaunchpadOptions } from "./routes/launchpad/http.js";
import { createMarketHandler, type MarketOptions } from "./routes/market/http.js";
import { readIntel, type IntelOptions } from "./routes/intel/read.js";
import { createSocialHandler, type SocialOptions } from "./routes/social/http.js";
import { createMetrics, UNMATCHED_ROUTE, type RequestRecord, type ServerMetrics } from "./metrics.js";
import { createRateLimiter } from "./rate-limit.js";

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

export interface ServerOptions {
  /** Injected account-scoped launchpad ports; no provider calls are configured by default. */
  launchpad?: LaunchpadOptions;
  /** Injected discovery, listing data and read-only route preview service; no default provider. */
  market?: MarketOptions;
  /** Private, synthetic read-only intelligence. */
  intel?: IntelOptions;
  /** Optional private, local social service and trusted principal binding. */
  social?: SocialOptions;
  store: FileEventStore;
  /**
   * Venue snapshots keyed by mint, captured by a caller. The route never calls a third party: a page
   * request must not depend on someone else's uptime.
   */
  venueSnapshots?: Map<string, { venues: import("@bark/tokenpage").VenueRow[]; spread: import("@bark/tokenpage").PageHtmlView["spread"]; capturedAt: string }>;
  /** Page inputs keyed by mint; a mint without one cannot be rendered. */
  pages?: Map<string, PageRegistration>;
  /** Override for tests; defaults to Date.now. */
  now?: () => number;
  /** Best-effort observer after response completion. Throwing or rejecting cannot fail a request. */
  sink?: (record: RequestRecord) => void;
  /** Route counters and percentile summaries; defaults to a fresh in-memory collector. */
  metrics?: ServerMetrics;
  /**
   * Issued keys. Absent means no gated route can succeed, and the 401 says so rather than pretending
   * the credential was wrong - a deployment with no keys cannot be logged into by guessing.
   */
  keys?: KeyStore;
  /**
   * The indexing loop, when one is running in this process.
   *
   * Absent means this server reads a store it does not fill - a real deployment shape (a separate
   * writer), and health says null rather than reporting a healthy pipeline it cannot see.
   */
  indexer?: { status(): SchedulerStatus };
  /**
   * Persisted orders, when this process has a store. Absent means the order route answers 501 with
   * that reason rather than 404 - "no store here" and "no such order" are different facts.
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
  venueSnapshots: Map<string, { venues: import("@bark/tokenpage").VenueRow[]; spread: import("@bark/tokenpage").PageHtmlView["spread"]; capturedAt: string }>;
  now: number;
  metrics: ServerMetrics;
  indexer: { status(): SchedulerStatus } | null;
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
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
    "x-content-type-options": "nosniff",
  });
  res.end(body);
}

/** A drawing response, with the same policy as a document: no scripts, no external loads. */
function svgResponse(res: ServerResponse, body: string, headers: Record<string, string> = {}): void {
  res.writeHead(200, {
    ...headers,
    "content-type": "image/svg+xml; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
    "x-content-type-options": "nosniff",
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

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const payload = JSON.stringify(body, replacer);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    ...headers,
  });
  res.end(payload);
}

function tooManyRequests(res: ServerResponse, requestId: string, headers: Record<string, string>): void {
  json(res, 429, apiError("rate_limited", "rate limit exceeded for this window", requestId), headers);
}

export function createServer(options: ServerOptions): Server {
  const pages = options.pages ?? new Map<string, PageRegistration>();
  const venueSnapshots = options.venueSnapshots ?? new Map();
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));
  // A process-wide safety ceiling is separate from the advertised caller/route quotas.
  // Anonymous callers share a route window; each verified key gets its own route window.
  const limiter = createRateLimiter(now());

  const metrics = options.metrics ?? createMetrics();
  const launchpad = createLaunchpadHandler(options.launchpad, limiter.consumeRoute);
  const market = createMarketHandler(options.keys, options.market, limiter.consumeRoute);
  const social = createSocialHandler(options.keys, options.social, limiter.consumeRoute);

  let inFlight = 0;

  const server = createHttpServer((req, res) => {
    inFlight += 1;
    res.on("close", () => {
      inFlight -= 1;
    });
    const startedAt = performance.now();
    const requestId = "req-" + Math.random().toString(36).slice(2, 10);
    const method = req.method ?? "GET";
    let route = UNMATCHED_ROUTE;
    let status = 200;
    let at = Date.now() / 1000;
    let headers: Record<string, string> = {};
    const fail = (code: RequestFailureCode = "internal") => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const failure = mapRequestError(code, requestId);
      json(res, failure.status, failure.body, { ...headers, "cache-control": "no-store" });
    };

    const originalWriteHead = res.writeHead.bind(res);
    res.writeHead = ((code: number, ...rest: unknown[]) => {
      status = code;
      return (originalWriteHead as unknown as (...args: unknown[]) => ServerResponse)(code, ...rest);
    }) as typeof res.writeHead;

    res.on("finish", () => {
      const record: RequestRecord = Object.freeze({
        requestId,
        method,
        route,
        status,
        durationMs: performance.now() - startedAt,
        at: at * 1000,
      });
      observe(() => metrics.record(record));
      observe(() => options.sink?.(record));
    });

    try {
      at = now();
      const globalState = limiter.consumeGlobal(at);
      if (isExhausted(globalState)) {
        tooManyRequests(res, requestId, { ...rateLimitHeaders(globalState), "cache-control": "no-store" });
        return;
      }

      let url: URL;
      try {
        url = new URL(req.url ?? "/", "http://localhost");
      } catch {
        fail("bad_request");
        return;
      }
      const match = matchRoute(method as "GET" | "POST", url.pathname);
      // Reuse the already matched route for the observer. Never parse request data again on finish.
      route = match?.route.path ?? UNMATCHED_ROUTE;

      // The specialized adapters apply their own scope checks before selecting a caller,
      // but consume the same route windows and process-wide ceiling as the legacy routes.
      if (match?.route.socialScope !== undefined) {
        void social(req, url, match, at, requestId).then((response) => {
          json(res, response.status, response.body, response.headers);
        }).catch(() => fail());
        return;
      }

      if (match?.route.marketScope !== undefined) {
        void market(req, url, match, at, requestId).then((response) => {
          json(res, response.status, response.body, response.headers);
        }).catch(() => fail());
        return;
      }

      if (match?.route.launchpadScope !== undefined) {
        // New asynchronous handlers share the existing request id, metrics and JSON response writer.
        void launchpad(req, url, match, at, requestId).then((response) => {
          json(res, response.status, response.body, response.headers);
        }).catch(() => fail());
        return;
      }

      // Verify once, before selecting the caller's quota. Rejected credentials remain anonymous.
      let keyId: string | null = null;
      let authError: string | null = null;
      if (match?.route.auth === "key") {
        if (options.keys === undefined) {
          authError = "no API keys are configured on this server, so no key can be accepted";
        } else {
          const parsed = parseAuthorization(req.headers.authorization);
          if (!parsed.ok) {
            authError = "authorization header is " + parsed.reason;
          } else {
            // writes need trade scope; reads need only read
            const requiredScope: Scope = match.route.intelScope ?? (method === "POST" ? "trade" : "read");
            const verified = options.keys.verify(parsed.key, { now: at, requiredScope });
            if (verified.ok) keyId = verified.key.id;
            else authError = "key " + verified.reason;
          }
        }
      }

      const state = limiter.consumeRoute(match, keyId, at);
      headers = { ...rateLimitHeaders(state), ...(match?.route.intelScope !== undefined ? { "cache-control": "no-store" } : {}) };
      if (isExhausted(state)) {
        tooManyRequests(res, requestId, headers);
        return;
      }
      if (match === null) {
        json(res, 404, apiError("not_found", "no route matches this request", requestId), headers);
        return;
      }

      if (authError !== null) {
        json(res, 401, apiError("unauthorized", authError, requestId), headers);
        return;
      }
      if (match.invalidParams) {
        fail("bad_request");
        return;
      }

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
        metrics,
        indexer: options.indexer ?? null,
        orders: options.orders ?? null,
        labels: options.labels ?? null,
      };
      dispatch(match.route.path, ctx, requestId, headers);
    } catch {
      fail();
    }
  });

  // graceful shutdown waits on this; see shutdown.ts
  // configurable so a test can simulate a stuck request without a second server implementation
  Object.defineProperty(server, "inFlight", { value: () => inFlight, enumerable: false, configurable: true });
  return server;
}

function dispatch(path: string, ctx: RouteContext, requestId: string, headers: Record<string, string>): void {
  const { res, url, params, store } = ctx;

  if (path === "/health") {
    const indexerStatus = ctx.indexer?.status() ?? null;
    const history = indexerStatus?.history ?? store.historyStatus();
    const knownCoverageProblem = history.unknownExtent || history.unknownIntervals.length > 0 ||
      history.malformedRows > 0 || history.conflicts > 0 || history.quarantined > 0;
    const lagSeconds =
      indexerStatus?.lastSuccessAt == null
        ? null
        : Math.max(0, Math.floor(ctx.now - indexerStatus.lastSuccessAt / 1000));
    json(
      res,
      200,
      {
        status: knownCoverageProblem || (indexerStatus !== null && indexerStatus.consecutiveFailures > 0) ? "degraded" : "ok",
        events: store.size(),
        // Successful polling and liveness are distinct from complete or canonical history.
        history,
        lastEventAt: store.lastEvent()?.blockTime ?? null,
        // null means "no indexer here", not "indexer healthy": the two must not look alike
        indexer:
          indexerStatus === null
            ? null
            : {
                running: indexerStatus.running,
                runs: indexerStatus.runs,
                consecutiveFailures: indexerStatus.consecutiveFailures,
                lastSuccessAt: indexerStatus.lastSuccessAt,
                lagSeconds,
                // Only the failure indicator is public, never the scheduler diagnostic.
                lastError: indexerStatus.lastError == null ? null : "internal",
                // the pipeline's own diagnostics, where an operator looks first
                lastBatch: indexerStatus.lastBatch,
                pendingTransactions: indexerStatus.pendingTransactions ?? null,
              },
      },
      headers,
    );
    return;
  }

  if (path === "/trades") {
    const mint = url.searchParams.get("mint") ?? undefined;
    const limitParam = Number(url.searchParams.get("limit") ?? "50");
    const cursor = url.searchParams.get("cursor") ?? undefined;
    if (url.searchParams.getAll("cursor").length > 1 ||
        (cursor !== undefined && decodeCursor(cursor, path) === null)) {
      const failure = mapRequestError("invalid_cursor", requestId);
      json(res, failure.status, failure.body, { ...headers, "cache-control": "no-store" });
      return;
    }
    const events = store
      .snapshot()
      .filter((event) => event.kind === "trade" && (mint === undefined || event.mint === mint))
      .sort((a, b) => compareEvents(b, a));
    // The display ID on a legacy row need not be unique. Page by the canonical occurrence
    // instead, retaining the original event envelope on the wire. Old raw-ID cursors are
    // stale positions and restart at the first page.
    const { items, nextCursor } = paginate(events.map(event => ({
      id: canonicalEventId(event), event,
    })), limitParam, cursor, path);
    json(res, 200, { items: items.map(item => item.event), ...(nextCursor === undefined ? {} : { nextCursor }) }, headers);
    return;
  }

  if (path === "/tokens/:mint/candles") {
    const mint = params.mint ?? "";
    const interval = url.searchParams.get("interval") ?? "1m";
    if (!isInterval(interval)) {
      json(
        res,
        400,
        apiError("bad_request", "interval must be one of " + Object.keys(INTERVAL_SECONDS).join(", "), requestId),
        headers,
      );
      return;
    }
    const candles = buildCandles(store.tradesFor(mint), interval);
    json(res, 200, { mint, interval, candles, orderingUncertain: store.orderingUncertainFor(mint) }, headers);
    return;
  }

  if (path === "/metrics") {
    // counts and percentiles, from the same collector the request sink writes to
    json(res, 200, ctx.metrics.snapshot(), headers);
    return;
  }

  if (path === "/orders/:requestId") {
    if (ctx.orders === null) {
      json(
        res,
        501,
        apiError("not_implemented", "no order store is configured on this server, so no order can be retrieved", requestId),
        headers,
      );
      return;
    }
    const record = ctx.orders.get(params.requestId ?? "");
    if (record === null) {
      json(res, 404, apiError("not_found", "no order with that request id is stored here", requestId), headers);
      return;
    }
    json(res, 200, record, headers);
    return;
  }

  if (path === "/wallets/:address") {
    const address = params.address ?? "";
    // fills come from the same events the rest of the server reads; a trade without a trader is
    // counted as unattributed rather than silently dropped
    const extraction = fillsFromEvents([...store.snapshot()], address);
    const mints = [...new Set(extraction.fills.map((fill) => fill.mint))].sort();
    const positions = mints.map((mint) => computePosition(extraction.fills, address, mint));
    const realizedPnl = positions.reduce((sum, position) => sum + position.realizedPnl, 0n);

    // labels are served only when a store exists; null means "no store", never "unlabelled"
    const labels = ctx.labels === null ? null : ctx.labels.resolveFor(address, ctx.now);
    const missing: string[] = [];
    if (labels === null) missing.push("labels (no label store on this server)");
    else if (labels.coverage?.status === "partial") missing.push("labels (partial imported data)");
    missing.push("unrealised PnL (no price source)");
    if (positions.some((position) => position.orderUnknown)) missing.push("exact PnL (unknown fill order)");
    if (extraction.malformed > 0) missing.push("exact PnL (malformed trades)");

    json(
      res,
      200,
      {
        wallet: address,
        fills: extraction.fills.length,
        // Coverage counts span all skipped indexed trades, conservatively flagging incomplete history.
        unattributedTrades: extraction.missingTrader + extraction.missingSide,
        malformedTrades: extraction.malformed,
        positions,
        realizedPnl,
        // labels are null only when no store exists; a zero unrealised figure would read as a
        // valuation nobody computed, so that field is absent and named instead
        labels,
        missing,
      },
      headers,
    );
    return;
  }

  if (path === "/launches") {
    const limitParam = Number(url.searchParams.get("limit") ?? "50");
    const limit = Number.isFinite(limitParam) ? Math.min(200, Math.max(1, Math.trunc(limitParam))) : 50;

    interface Draft {
      mint: string;
      firstTradeAt: number;
      lastTradeAt: number;
      trades: number;
      creator: string | null;
      sources: Set<string>;
    }
    const byMint = new Map<string, Draft>();
    // creators first: a launch event can arrive before the first trade, and a single pass would
    // drop it because the draft did not exist yet
    const creators = new Map<string, string>();

    for (const event of store.snapshot()) {
      if (event.mint === undefined) continue;
      if (event.kind === "trade") {
        const draft = byMint.get(event.mint) ?? {
          mint: event.mint,
          firstTradeAt: event.blockTime,
          lastTradeAt: event.blockTime,
          trades: 0,
          creator: null,
          sources: new Set<string>(),
        };
        draft.trades += 1;
        draft.sources.add(event.source);
        if (event.blockTime < draft.firstTradeAt) draft.firstTradeAt = event.blockTime;
        if (event.blockTime > draft.lastTradeAt) draft.lastTradeAt = event.blockTime;
        byMint.set(event.mint, draft);
        continue;
      }
      if (event.kind === "launch") {
        // a launch event is the only place a creator can come from; the trade stream has none
        const payload = event.payload as { creator?: string } | undefined;
        if (payload?.creator !== undefined) creators.set(event.mint, payload.creator);
      }
    }
    for (const [mint, creator] of creators) {
      const draft = byMint.get(mint);
      if (draft !== undefined) draft.creator = creator;
    }

    const launches = [...byMint.values()]
      .sort((a, b) => b.firstTradeAt - a.firstTradeAt)
      .slice(0, limit)
      .map((draft) => ({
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
        total: byMint.size,
        // named rather than omitted: a null creator means no launch event is indexed, not "no creator"
        missing: launches.some((launch) => launch.creator === null) ? ["creator (no launch event indexed)"] : [],
      },
      headers,
    );
    return;
  }

  if (path === "/tokens/search") {
    const query = (url.searchParams.get("q") ?? "").trim();
    const limitParam = Number(url.searchParams.get("limit") ?? "20");
    const limit = Number.isFinite(limitParam) ? Math.min(100, Math.max(1, Math.trunc(limitParam))) : 20;

    // search over what is indexed: a mint with trades. Identity is not in the event stream, so a
    // result names the mint and its activity rather than inventing a symbol nobody stored.
    const counts = new Map<string, { trades: number; lastTradeAt: number }>();
    for (const event of store.snapshot()) {
      if (event.kind !== "trade" || event.mint === undefined) continue;
      const entry = counts.get(event.mint) ?? { trades: 0, lastTradeAt: 0 };
      entry.trades += 1;
      if (event.blockTime > entry.lastTradeAt) entry.lastTradeAt = event.blockTime;
      counts.set(event.mint, entry);
    }
    const results = [...counts.entries()]
      .filter(([mint]) => query.length === 0 || mint.includes(query))
      .map(([mint, entry]) => ({ mint, ...entry }))
      .sort((a, b) => b.trades - a.trades || a.mint.localeCompare(b.mint))
      .slice(0, limit);
    json(res, 200, { query, results, total: counts.size }, headers);
    return;
  }

  if (path === "/tokens/:mint/metrics") {
    // derived entirely from stored events, so a mint with trades has metrics without registration
    json(res, 200, deriveTokenMetrics([...store.snapshot()], params.mint ?? ""), headers);
    return;
  }

  if (path === "/tokens/:mint/markers") {
    const mint = params.mint ?? "";
    // markers come from events that carry them, never from price heuristics: an empty array means
    // "no launch, graduation or fee-change event is stored", which is different from "no markers"
    const events = store.snapshot().filter((event) => event.mint === mint && event.kind !== "trade");
    const markers = events
      .sort(compareEvents)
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
    json(res, 200, { mint, markers, events: events.length }, headers);
    return;
  }

  if (path === "/tokens/:mint/chart.svg") {
    const mint = params.mint ?? "";
    const rawInterval = url.searchParams.get("interval") ?? "1m";
    if (!isInterval(rawInterval)) {
      json(
        res,
        400,
        apiError("bad_request", "interval must be one of " + Object.keys(INTERVAL_SECONDS).join(", "), requestId),
        headers,
      );
      return;
    }
    const limitParam = Number(url.searchParams.get("limit") ?? "90");
    const limit = Number.isFinite(limitParam) ? Math.min(500, Math.max(1, Math.trunc(limitParam))) : 90;
    const candles = buildCandles(store.tradesFor(mint), rawInterval).slice(-limit);
    const svg = renderCandlesSvg(candles, { width: 960, height: 360 });
    // previews are cached by every client in the path; a short max-age keeps a trade visible quickly
    svgResponse(res, svg, { ...headers, "cache-control": "public, max-age=30" });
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
          "no page inputs are registered for this mint; cost, launch and risk come from callers, not from stored events",
          requestId,
        ),
        headers,
      );
      return;
    }

    const riskChecked = registration.riskChecked === true;
    const missing: string[] = [];
    if (!riskChecked) missing.push("risk");
    if (registration.authenticity.warnings.length === 0 && registration.authenticity.verified !== true) {
      missing.push("authenticity");
    }

    const page = pageFromStore(
      store,
      mint,
      {
        identity: registration.identity,
        cost: registration.cost,
        risks: registration.risks ?? [],
        concentration: registration.concentration,
        flow: registration.flow,
        launch: registration.launch,
        authenticity: registration.authenticity,
        markers: registration.markers,
        interval: registration.interval,
      },
      ctx.now,
    );

    if (path === "/tokens/:mint/page") {
      const lastCandle = page.candles[page.candles.length - 1];
      const rows: PageHtmlView["facts"] = [
        { label: "candles", value: String(page.candles.length) },
        ...(lastCandle !== undefined ? [{ label: "last close", value: String(lastCandle.close) }] : []),
        { label: "phase", value: page.phase },
        { label: "holders", value: "top 10 hold " + (page.concentration.top10Bps / 100).toFixed(1) + "% of supply, HHI " + page.concentration.hhi.toFixed(3) },
        { label: "cost to trade", value: page.cost.totalLamports.toString() + " lamports" },
      ];
      const snapshot = ctx.venueSnapshots.get(mint);
      const renderedHtml = renderHtmlPage({
        mint,
        venues: snapshot?.venues,
        spread: snapshot?.spread,
        venuesCapturedAt: snapshot?.capturedAt,
        facts: rows,
        risks: page.risks,
        missing,
        svg: page.candles.length > 0 ? renderCandlesSvg(page.candles) : null,
        store: "registered page inputs",
        generatedAt: new Date(ctx.now * 1000).toISOString(),
      });
      // a document, not a script: nothing may execute and nothing may load from elsewhere
      html(res, renderedHtml, headers);
      return;
    }

    json(res, 200, { page, missing }, headers);
    return;
  }

  json(res, 501, apiError("not_implemented", "route specified but not implemented by this server", requestId), headers);
}
