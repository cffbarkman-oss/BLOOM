import { translate } from "@bark/i18n";
import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import {
  apiError, decodeCursor, isExhausted, mapRequestError, paginate, rateLimitHeaders,
  type ErrorCode, type RouteMatch, type SearchPage, type SearchResultItem,
} from "@bark/api";
import { parseAuthorization, type KeyStore } from "@bark/auth";
import {
  MAX_QUERY_LENGTH, RANKING_VERSION, SearchIndex, searchDocumentAllows, type SearchAudience, type SearchHit, type SearchSources,
} from "@bark/search";
import { principalSubject, keySubject, type ConsumeRouteWindow } from "../../rate-limit.js";
import { readBody } from "../launchpad/body.js";
import type { LaunchpadResponse } from "../launchpad/http.js";
import { LaunchpadInputError } from "../launchpad/ports.js";
import { checkKeys } from "../launchpad/read.js";
import { asksForLive } from "../../server-live-market-portfolio.js";
import { createLiveSearch, LIVE_SEARCH_TYPE, liveSearchRequest, type LiveSearchSource } from "../../server-live-search.js";

/** A read key alone is not sufficient. Only the trusted host may bind a current audience. */
export interface SearchOptions {
  readonly synthetic: true;
  readonly backend: SearchIndex;
  /** When listing operations are enabled, the host must derive bind audiences
   * from these current sources sharing the authoritative listing workflow. */
  readonly sources?: Pick<SearchSources, "listingWorkflow" | "listingAllows">;
  readonly bind: (credentialId: string) => SearchAudience | null;
  /** Default off. Serves this route as LIVE_SEARCH_TYPE. The plain JSON never reads it. `bind` still says who the
   * viewer is, and `live.canView` which live tokens that viewer may see. */
  readonly live?: LiveSearchSource;
}

function boundAudience(value: SearchAudience | null): value is SearchAudience & { viewerId: string } {
  return value !== null && typeof value?.viewerId === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value.viewerId) && typeof value.canView === "function";
}

/** The position is list-scoped by actual query and bound viewer. Keep both raw values off the
 * cursor; the case-sensitive query also distinguishes exact-address lookups. A cursor grants
 * no visibility. A fresh result set is built for every read, even when continuing a page. */
function cursorScope(viewerId: string, q: string): string {
  const scope = createHash("sha256").update(JSON.stringify([viewerId, q, RANKING_VERSION])).digest("hex");
  return "search:" + scope;
}

function wireItem(item: SearchHit): SearchResultItem {
  return {
    id: item.id, kind: item.kind, subjectId: item.subjectId, title: item.title,
    ...(item.handle === undefined ? {} : { handle: item.handle }),
    ticker: item.ticker, address: item.address, label: item.label,
    components: {
      verifiedMatch: item.components.verifiedMatch, exactAddress: item.components.exactAddress,
      textMatch: item.components.textMatch, recency: item.components.recency, barkLaunched: item.components.barkLaunched,
    },
  };
}

/** Reads and checks the query of the plain form. */
function plainSearchRequest(url: URL, viewerId: string) {
  checkKeys(url, ["q", "cursor", "limit"]);
  const q = url.searchParams.get("q");
  if (q === null || q.trim().length === 0 || q.length > MAX_QUERY_LENGTH)
    throw new LaunchpadInputError("bad_request", "invalid query");
  const limitText = url.searchParams.get("limit");
  if (limitText !== null && (!/^[1-9][0-9]{0,2}$/.test(limitText) || Number(limitText) > 200))
    throw new LaunchpadInputError("bad_request", "invalid limit");
  const scope = cursorScope(viewerId, q);
  const cursor = url.searchParams.get("cursor") ?? undefined;
  if (cursor !== undefined && decodeCursor(cursor, scope) === null)
    throw new LaunchpadInputError("invalid_cursor", "invalid cursor");
  return { q, limit: limitText === null ? 50 : Number(limitText), scope, cursor };
}

const noStore = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

export function createSearchHandler(keys: KeyStore | undefined, options: SearchOptions | undefined,
  consumeWindow: ConsumeRouteWindow, clock: () => number) {
  const live = options?.live === undefined ? null : createLiveSearch(options.live);
  // A token that the listing workflow removes must leave the live form as well.
  if (live !== null && options?.live?.listingWorkflow !== options?.sources?.listingWorkflow)
    throw new Error("The live and the plain search must share a listing workflow");
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number, requestId: string): Promise<LaunchpadResponse> => {
    const authorization = req.headersDistinct?.authorization;
    const parsed = authorization?.length === 1 ? parseAuthorization(authorization[0]) : null;
    const verify = (at: number) => parsed?.ok ? keys?.verify(parsed.key, { now: at, requiredScope: "read" }) : undefined;
    const verified = verify(now);
    // TODO(frontier: F14): Q05 real-purpose search discovery policy, consent, identity and data retention.
    const configured = options?.synthetic === true && options.backend instanceof SearchIndex;
    let viewerId: string | null = null;
    let bindingFailed = false;
    if (configured && verified?.ok) {
      try {
        const binding = options.bind(verified.key.id);
        if (boundAudience(binding)) viewerId = binding.viewerId;
      } catch { bindingFailed = true; }
    }
    const principal = viewerId !== null ? principalSubject(viewerId) :
      verified?.ok ? keySubject(verified.key.id) : null;
    const quota = consumeWindow(match, principal, now, req);
    const headers = { ...rateLimitHeaders(quota), ...noStore };
    const reply = (status: number, body: unknown): LaunchpadResponse => ({
      status, body, headers: status === 401 ? { ...headers, "WWW-Authenticate": "Bearer" } : headers,
    });
    const error = (status: number, code: ErrorCode, message: string) => reply(status, apiError(code, message, requestId));
    const forbidden = () => error(403, "unauthorized", translate("error.search-read-grant-required"));
    const unauthorized = () => error(401, "unauthorized", translate("error.search-read-credential-missing-or-invalid"));
    if (isExhausted(quota)) return error(429, "rate_limited", translate("error.search-rate-limit-exceeded"));
    if (!verified?.ok) return verified?.reason === "insufficient-scope" ? forbidden() : unauthorized();
    if (!configured) return error(501, "not_implemented", translate("error.synthetic-search-service-is-not-configured"));
    if (bindingFailed) return reply(500, mapRequestError("internal", requestId).body);
    if (viewerId === null) return forbidden();
    const liveSearch = asksForLive(req.headers.accept, LIVE_SEARCH_TYPE) ? live : undefined;
    // A missing live source is never answered from the synthetic index.
    if (liveSearch === null) return error(501, "not_implemented", translate("error.route-specified-but-not-implemented-by-this-server"));
    try {
      if (match.invalidParams || req.headersDistinct?.["idempotency-key"] !== undefined)
        throw new LaunchpadInputError("bad_request", "invalid search request");
      try { decodeURIComponent(url.search); } catch { throw new LaunchpadInputError("bad_request", "invalid query"); }
      if (url.searchParams.getAll("cursor").length > 1)
        throw new LaunchpadInputError("invalid_cursor", "invalid cursor");
      const request = liveSearch === undefined ? { ...plainSearchRequest(url, viewerId), search: undefined }
        : { filters: liveSearchRequest(url), search: liveSearch };
      if ((await readBody(req)).hasBody) throw new LaunchpadInputError("bad_request", "unexpected body");

      const at = clock();
      const current = verify(at);
      if (!current?.ok || current.key.id !== verified.key.id) return unauthorized();
      const audience = options.bind(current.key.id);
      if (!boundAudience(audience) || audience.viewerId !== viewerId) return forbidden();
      if (request.search !== undefined)
        return { ...reply(200, request.search(request.filters, viewerId, at)), headers: { ...headers, "content-type": LIVE_SEARCH_TYPE } };

      // Current listing authority is intersected before ranking, suggestions
      // and counts, even when a host-bound audience has retained stale rows.
      const sources = options.sources;
      const effectiveAudience: SearchAudience = {
        viewerId: audience.viewerId,
        // Current compliance category is checked per candidate before ranking,
        // not inferred from the query or a previously granted visibility.
        canView: doc => searchDocumentAllows(doc) &&
          (sources?.listingWorkflow === undefined || sources.listingAllows(doc) === true) && audience.canView(doc) === true,
      };
      const results = options.backend.search(request.q, effectiveAudience);
      const page: SearchPage = {
        synthetic: true, rankingVersion: results.rankingVersion, total: results.total, suggestions: results.suggestions,
        ...paginate(results.items.map(wireItem), request.limit, request.cursor, request.scope),
      };
      return reply(200, page);
    } catch (cause) {
      const mapped = mapRequestError(cause instanceof LaunchpadInputError ? cause.code :
        cause instanceof RangeError ? "bad_request" : "internal", requestId);
      return reply(mapped.status, mapped.body);
    }
  };
}
