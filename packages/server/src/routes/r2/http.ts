import { translate } from "@bark/i18n";
import { CompliancePendingError } from "@bark/compliance";
import type { IncomingMessage } from "node:http";
import { apiError, isExhausted, LAUNCHPAD_MODES, mapRequestError, rateLimitHeaders, R2_DEFAULT_FLAGS,
  WIRE_ROUTES, type ErrorCode, type LaunchpadMode, type R2Flags, type RouteMatch } from "@bark/api";
import { parseAuthorization, type KeyStore, type Verification } from "@bark/auth";
import { keySubject, type ConsumeRouteWindow } from "../../rate-limit.js";
import { readBody } from "../launchpad/body.js";
import type { LaunchpadResponse } from "../launchpad/http.js";
import { LaunchpadInputError } from "../launchpad/ports.js";
import { checkKeys } from "../launchpad/read.js";
import { R2ReadError } from "./errors.js";
import { readMarket, type R2MarketPorts } from "./market.js";
import { readSocial, type R2SocialPorts } from "./social.js";
import { readPaper, type R2PaperPorts } from "./paper.js";
import { readEmbed, readLiveWatchlists, readWatchlist, type R2EmbedPorts, type R2WatchlistPorts } from "./conditional.js";
import { asksForLive } from "../../server-live-market-portfolio.js";
import { createLiveWatchlists, LIVE_WATCHLIST_TYPE } from "../../server-live-watchlist.js";

export interface R2Options {
  /** Explicit local fixture-only capability. No implicit reuse of legacy or live-service ports. */
  readonly synthetic: true;
  readonly market?: R2MarketPorts;
  readonly social?: R2SocialPorts;
  readonly paper?: R2PaperPorts;
  readonly watchlist?: R2WatchlistPorts;
  readonly embed?: R2EmbedPorts;
  /** TODO(Q14): default off; enabling a fixture does not approve actual rollout. */
  readonly flags?: R2Flags;
}

const identifier = (value: string) => value.length > 0 && value.length <= 128 &&
  !/[\s/\\\u0000-\u001f\u007f]/.test(value) && value !== "." && value !== "..";

export function createR2Handler(keys: KeyStore | undefined, options: R2Options | undefined, consumeWindow: ConsumeRouteWindow) {
  const liveSource = options?.watchlist?.live;
  const live = liveSource === undefined ? undefined : createLiveWatchlists(liveSource);
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number, requestId: string): Promise<LaunchpadResponse> => {
    const scope = match.route.r2Scope!;
    const parsed = parseAuthorization(req.headers.authorization);
    const verify = (at: number) => parsed.ok ? keys?.verify(parsed.key, { now: at, requiredScope: scope }) : undefined;
    const verified = verify(now);
    const window = consumeWindow(match, verified?.ok ? keySubject(verified.key.id) : null, now, req);
    const headers = { ...rateLimitHeaders(window), "cache-control": "no-store" };
    const reply = (status: number, body: unknown): LaunchpadResponse => ({ status, body,
      headers: status === 401 ? { ...headers, "WWW-Authenticate": "Bearer" } : headers });
    const error = (status: number, code: ErrorCode, message: string) => reply(status, apiError(code, message, requestId));
    if (isExhausted(window)) return error(429, "rate_limited", translate("error.view-rate-limit-exceeded"));
    const refused = (key: Verification | undefined) => key?.ok === false && key.reason === "insufficient-scope"
      ? error(403, "unauthorized", translate("error.required-scope-missing"))
      : error(401, "unauthorized", translate("error.credential-missing-or-invalid"));
    if (!verified?.ok) return refused(verified);
    // TODO(frontier: F14): real-purpose data, provider admission and public feature approval.
    if (options?.synthetic !== true) return error(501, "not_implemented", translate("error.synthetic-r2-service-not-configured"));
    try {
      const path = match.route.path;
      if (match.route.method !== "GET" || match.invalidParams || !Object.values(match.params).every(identifier))
        throw new R2ReadError("bad_request");
      try { decodeURIComponent(url.search); } catch { throw new R2ReadError("bad_request"); }
      checkKeys(url, Object.keys(WIRE_ROUTES[path]?.query ?? {}));
      const mode = url.searchParams.get("mode") as LaunchpadMode;
      if (!LAUNCHPAD_MODES.includes(mode)) throw new R2ReadError("bad_request");
      if ((await readBody(req)).hasBody) throw new R2ReadError("bad_request");
      const principalId = verified.key.id;
      switch (path) {
        case "/v1/views/r2/marketplace":
        case "/v1/views/r2/terminal/:projectId":
        case "/v1/views/r2/intelligence/:projectId":
        case "/v1/views/r2/listing-ops/:projectId":
          return reply(200, await readMarket(options.market, url, match, now, mode));
        case "/v1/views/r2/community/:projectId":
        case "/v1/views/r2/profile/:principalId":
        case "/v1/views/r2/moderation":
          return reply(200, await readSocial(options.social, url, match, now, mode, principalId));
        case "/v1/views/r2/paper/account":
        case "/v1/views/r2/paper/trade":
          return reply(200, await readPaper(options.paper, url, match, now, mode, principalId));
        case "/v1/views/r2/watchlist":
          if ((options.flags?.watchlistAlerts ?? R2_DEFAULT_FLAGS.watchlistAlerts) !== true)
            throw new R2ReadError("not_implemented");
          if (asksForLive(req.headers.accept, LIVE_WATCHLIST_TYPE)) {
            // A missing live source is never answered from the synthetic view.
            if (live === undefined || liveSource === undefined) throw new R2ReadError("not_implemented");
            // The key can be revoked or expire while the request is still arriving. Nothing is awaited after this check.
            const at = Math.floor(Math.max(now, liveSource.clock()));
            const current = verify(at);
            if (!current?.ok || current.key.id !== principalId) return refused(current);
            const body = readLiveWatchlists(options.watchlist, live, mode, principalId, at);
            return { ...reply(200, body), headers: { ...headers, "content-type": LIVE_WATCHLIST_TYPE } };
          }
          return reply(200, readWatchlist(options.watchlist, mode, principalId));
        case "/v1/views/r2/embed/:projectId":
          if ((options.flags?.embed ?? R2_DEFAULT_FLAGS.embed) !== true) throw new R2ReadError("not_implemented");
          return reply(200, readEmbed(options.embed, mode, principalId, match.params.projectId!, req.headers.origin, now));
        default: throw new R2ReadError("not_found");
      }
    } catch (cause) {
      if (cause instanceof CompliancePendingError) return error(501, cause.code, translate("error.compliance-approval-pending"));
      if (cause instanceof R2ReadError) {
        switch (cause.code) {
          case "not_implemented": return error(501, cause.code, translate("error.view-capability-not-configured"));
          case "not_found": return error(404, cause.code, translate("error.record-not-available"));
          case "unauthorized": return error(403, cause.code, translate("error.view-grant-missing-or-invalid"));
          case "mode-mismatch": return error(400, cause.code, translate("error.mode-does-not-match-view-binding"));
          case "bad_request": return error(400, cause.code, translate("error.invalid-view-request"));
        }
      }
      const mapped = mapRequestError(cause instanceof LaunchpadInputError ? cause.code : "internal", requestId);
      return reply(mapped.status, mapped.body);
    }
  };
}
