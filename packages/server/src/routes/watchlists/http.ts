import { translate } from "@bark/i18n";
import type { IncomingMessage } from "node:http";
import {
  apiError, isExhausted, mapRequestError, rateLimitHeaders, WATCHLIST_ID_PATTERN,
  type ErrorCode, type RouteMatch, type MarketWatchlistDto, type MarketWatchlistDeletedDto, type MarketWatchlistListDto,
} from "@bark/api";
import { parseAuthorization, type KeyStore } from "@bark/auth";
import { CompliancePendingError, requireReconCompliance } from "@bark/compliance";
import { MarketAlertInputError, MarketAlertService, type MarketWatchlist, type MarketWatchlistInput } from "@bark/alerts";
import { keySubject, principalSubject, type ConsumeRouteWindow } from "../../rate-limit.js";
import { readBody } from "../launchpad/body.js";
import type { LaunchpadResponse } from "../launchpad/http.js";
import { LaunchpadInputError } from "../launchpad/ports.js";
import { checkKeys } from "../launchpad/read.js";

/** Host-only per-credential assignment: ordinary read does not imply watchlist write. */
export interface WatchlistPrincipalBinding {
  readonly ownerId: string;
  readonly canWrite: boolean;
}
export interface WatchlistOptions {
  readonly synthetic: true;
  readonly backend: MarketAlertService;
  readonly bind: (credentialId: string) => WatchlistPrincipalBinding | null;
}

const base = "/v1/alerts/watchlists";
const idPattern = new RegExp(WATCHLIST_ID_PATTERN, "u");
const validOwner = (id: unknown): id is string =>
  typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$(?![\s\S])/.test(id);
/** Explicit projection: new private fields can never leak from a domain row. */
function watchlist(row: MarketWatchlist): MarketWatchlistDto {
  return { synthetic: true, id: row.id, assets: row.assets.map(asset => ({chain: asset.chain, address: asset.address})),
    rules: row.rules.map(rule => ({
      id: rule.id, asset: {chain: rule.asset.chain, address: rule.asset.address},
      metric: rule.metric, sourceId: rule.sourceId, unit: rule.unit, intervalSeconds: rule.intervalSeconds,
      cooldownSeconds: rule.cooldownSeconds, condition: rule.condition.kind === "stale"
        ? {kind: "stale", staleSeconds: rule.condition.staleSeconds}
        : rule.condition.kind === "percent-change"
          ? {kind: "percent-change", direction: rule.condition.direction, threshold: rule.condition.threshold, windowSeconds: rule.condition.windowSeconds}
          : {kind: rule.condition.kind, threshold: rule.condition.threshold},
    })) };
}

export function createWatchlistHandler(keys: KeyStore | undefined, options: WatchlistOptions | undefined,
  consumeWindow: ConsumeRouteWindow, clock: () => number) {
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number, requestId: string): Promise<LaunchpadResponse> => {
    const authorization = req.headersDistinct?.authorization;
    const parsed = authorization?.length === 1 ? parseAuthorization(authorization[0]) : null;
    const verify = (at: number) => parsed?.ok ? keys?.verify(parsed.key, { now: at, requiredScope: "read" }) : undefined;
    const verified = verify(now);
    const configured = options?.synthetic === true && options.backend instanceof MarketAlertService;
    let bindingFailed = false;
    let ownerId: string | null = null;
    let canWrite = false;
    if (verified?.ok && configured) {
      try {
        const binding = options.bind(verified.key.id);
        if (binding !== null) {
          if (!validOwner(binding.ownerId)) bindingFailed = true;
          else { ownerId = binding.ownerId; canWrite = binding.canWrite === true; }
        }
      } catch { bindingFailed = true; }
    }
    const principal = ownerId !== null ? principalSubject(ownerId) : verified?.ok ? keySubject(verified.key.id) : null;
    const quota = consumeWindow(match, principal, now, req);
    const headers = { ...rateLimitHeaders(quota), "cache-control": "no-store", "referrer-policy": "no-referrer" };
    const reply = (status: number, body: unknown): LaunchpadResponse => ({
      status, body, headers: status === 401 ? { ...headers, "WWW-Authenticate": "Bearer" } : headers,
    });
    const error = (status: number, code: ErrorCode, message: string) => reply(status, apiError(code, message, requestId));
    const forbidden = () => error(403, "unauthorized", translate("error.watchlist-grant-or-access-required"));
    const unauthorized = () => error(401, "unauthorized", translate("error.watchlist-read-credential-missing-or-invalid"));
    const missing = () => error(404, "not_found", translate("error.watchlist-not-available"));
    if (isExhausted(quota)) return error(429, "rate_limited", translate("error.watchlist-rate-limit-exceeded"));
    if (!verified?.ok) return verified?.reason === "insufficient-scope" ? forbidden() : unauthorized();
    if (!configured) return error(501, "not_implemented", translate("error.synthetic-watchlist-service-is-not-configured"));
    if (bindingFailed) return reply(500, mapRequestError("internal", requestId).body);
    const write = match.route.watchlistScope === "read+watchlist-write";
    if (ownerId === null || (write && !canWrite)) return forbidden();
    try {
      // TODO(frontier: F14) Q05: private observation preferences have no approved
      // collection, retention or access policy in non-test profiles.
      requireReconCompliance("privacy");
      if (match.invalidParams || req.headersDistinct?.["idempotency-key"] !== undefined)
        throw new LaunchpadInputError("bad_request", "invalid watchlist request");
      checkKeys(url, []);
      const route = match.route.path;
      const id = match.params.watchlistId;
      if (route.includes(":watchlistId") && (id === undefined || id.length !== 36 || !idPattern.test(id)))
        throw new LaunchpadInputError("bad_request", "invalid watchlist identifier");
      const takesInput = route === base + "/create" || route === base + "/:watchlistId/update";
      // Shared strict JSON reader: refuses duplicate names, malformed encoding
      // and secret-bearing wallet fields before selecting a port.
      const { body, hasBody } = await readBody(req, true);
      if (takesInput !== hasBody) throw new LaunchpadInputError("bad_request", "invalid watchlist body");
      // The domain validates the complete closed input before any change.
      const data = body as MarketWatchlistInput;
      const currentAt = clock();
      const currentKey = verify(currentAt);
      if (!currentKey?.ok || currentKey.key.id !== verified.key.id) return unauthorized();
      const current = options.bind(currentKey.key.id);
      if (current?.ownerId !== ownerId || (write && current.canWrite !== true)) return forbidden();
      // The host grant and test profile are current after the body await; no
      // observation ingest, evaluation or dispatch occurs on HTTP.
      requireReconCompliance("privacy");
      switch (route) {
        case base: {
          const result: MarketWatchlistListDto = { synthetic: true, items: options.backend.list(ownerId).map(watchlist) };
          return reply(200, result);
        }
        case base + "/create": {
          return reply(200, watchlist(options.backend.create(ownerId, data, currentAt)));
        }
        case base + "/:watchlistId": {
          const row = options.backend.get(ownerId, id!);
          return row === null ? missing() : reply(200, watchlist(row));
        }
        case base + "/:watchlistId/update": {
          const row = options.backend.update(ownerId, id!, data, currentAt);
          return row === null ? missing() : reply(200, watchlist(row));
        }
        case base + "/:watchlistId/delete": {
          if (!options.backend.delete(ownerId, id!)) return missing();
          const result: MarketWatchlistDeletedDto = { synthetic: true, deleted: true, id: id! };
          return reply(200, result);
        }
        default: return missing();
      }
    } catch (cause) {
      if (cause instanceof CompliancePendingError) return error(501, "compliance-pending", translate("error.compliance-approval-pending"));
      const mapped = mapRequestError(cause instanceof MarketAlertInputError ? "bad_request" :
        cause instanceof LaunchpadInputError ? cause.code : "internal", requestId);
      return reply(mapped.status, mapped.body);
    }
  };
}
