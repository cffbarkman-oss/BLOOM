import type { IncomingMessage } from "node:http";
import {
  apiError, consume, isExhausted, rateLimitHeaders, IDEMPOTENCY_KEY_HEADER,
  type ErrorCode, type RouteMatch,
} from "@bark/api";
import { parseAuthorization, type KeyStore } from "@bark/auth";
import type { MarketService, MarketSort, RouteQuoteRequest, DelistReason } from "@bark/market";
import { readBody } from "../launchpad/body.js";
import { fingerprint, type IdempotencyStore } from "../launchpad/idempotency.js";
import { LaunchpadInputError } from "../launchpad/ports.js";

/** Only explicit read/data administration ports; no venue, signer or transaction capability. */
export interface MarketOptions {
  readonly service: Pick<MarketService, "search" | "discovery" | "project" | "holders" | "evidence" | "quote" | "review" | "delist">;
  readonly idempotency: IdempotencyStore;
}

export interface MarketResponse {
  readonly status: number;
  readonly body: unknown;
  readonly headers: Record<string, string>;
}

interface Window { readonly remaining: number; readonly resetAt: number }

function badInput(): never {
  throw new LaunchpadInputError("bad_request", "invalid market request");
}

const SORTS: readonly MarketSort[] = ["recency", "volume", "holders", "graduationProgress"];
const DELIST_REASONS: readonly DelistReason[] = ["owner-request", "listing-policy", "source-unavailable", "administrative"];

/** Validate scoped query keys, duplicates and encoded input without echoing caller values. */
function queryKeys(url: URL, allowed: readonly string[]): void {
  try { decodeURIComponent(url.search); } catch { badInput(); }
  for (const key of new Set(url.searchParams.keys()))
    if (!allowed.includes(key) || url.searchParams.getAll(key).length !== 1) badInput();
}

function listingQuery(url: URL, search: boolean): { query: string; sort?: MarketSort; limit?: number } {
  queryKeys(url, search ? ["q", "sort", "limit"] : ["sort", "limit"]);
  const query = (url.searchParams.get("q") ?? "").trim();
  const sort = url.searchParams.get("sort");
  const limitText = url.searchParams.get("limit");
  if (query.length > 128 || /[\u0000-\u001f\u007f]/.test(query) ||
      (sort !== null && !SORTS.includes(sort as MarketSort)) ||
      (limitText !== null && (!/^[1-9][0-9]{0,2}$/.test(limitText) || Number(limitText) > 200)))
    return badInput();
  return { query, sort: sort === null ? undefined : sort as MarketSort,
    limit: limitText === null ? undefined : Number(limitText) };
}

function identifier(value: string | null | undefined): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128 &&
    !/[\s/\\\u0000-\u001f\u007f]/.test(value);
}

function quoteRequest(url: URL): RouteQuoteRequest {
  queryKeys(url, ["inputMint", "outputMint", "amount", "network"]);
  const inputMint = url.searchParams.get("inputMint");
  const outputMint = url.searchParams.get("outputMint");
  const amount = url.searchParams.get("amount");
  const network = url.searchParams.get("network") ?? "simulation";
  if (!identifier(inputMint) || !identifier(outputMint) || inputMint === outputMint ||
      amount === null || !/^[1-9][0-9]{0,127}$/.test(amount) ||
      (network !== "simulation" && network !== "devnet" && network !== "localnet"))
    return badInput();
  return { inputMint, outputMint, amount: BigInt(amount), network };
}

function delistReason(value: unknown): DelistReason {
  if (typeof value !== "object" || value === null || Array.isArray(value) ||
      Object.keys(value).length !== 1 || !Object.hasOwn(value, "reason")) return badInput();
  const { reason } = value as { reason: unknown };
  if (typeof reason !== "string" || !DELIST_REASONS.includes(reason as DelistReason)) return badInput();
  return reason as DelistReason;
}

/** Serialize exact bigint units and refuse disallowed field names, including on
 * injected responses or idempotency replays. The domain service owns DTO selection.
 */
function checkedBody(body: unknown): unknown {
  return JSON.parse(JSON.stringify(body, (key, value: unknown) => {
    if (["safe", "verified", "trusted"].includes(key.normalize("NFKC").toLowerCase()))
      throw new Error("market response contains a disallowed field");
    if (typeof value === "number" && !Number.isFinite(value))
      throw new Error("market response contains a non-finite number");
    return typeof value === "bigint" ? value.toString() : value;
  })) as unknown;
}

/** Isolated listing/discovery adapter. The legacy POST trade gate does not apply here. */
export function createMarketHandler(keys: KeyStore | undefined, options: MarketOptions | undefined) {
  const windows = new Map<string, Window>();
  // A reservation or completion failure can leave a changed listing state.
  // Do not run the same uncertain key again during this process. TODO(Q08): durable store.
  const uncertainKeys = new Set<string>();
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number,
    requestId: string): Promise<MarketResponse> => {
    const max = match.route.rateLimit.max;
    const admin = match.route.marketScope === "admin";
    const parsed = admin ? parseAuthorization(req.headers.authorization) : null;
    const identity = parsed?.ok ? keys?.verify(parsed.key, { now, requiredScope: "admin" }) : undefined;
    const principalId = identity?.ok ? identity.key.id : null;
    const windowKey = JSON.stringify([principalId, match.route.method, match.route.path]);
    const window = windows.get(windowKey);
    const state = consume(max, window?.remaining ?? max, window?.resetAt ?? now + 60, now);
    windows.set(windowKey, state);
    const headers = { ...rateLimitHeaders(state), "cache-control": "no-store" };
    const error = (status: number, code: ErrorCode, message: string): MarketResponse => ({
      status, body: apiError(code, message, requestId), headers,
    });
    if (isExhausted(state)) return error(429, "rate_limited", "market rate limit exceeded");
    if (admin && (!identity?.ok || principalId === null || principalId.trim() === ""))
      return identity?.ok === false && identity.reason === "insufficient-scope"
        ? error(403, "unauthorized", "admin scope required")
        : error(401, "unauthorized", "market credential is missing or invalid");
    const projectId = match.params.projectId;
    if (match.invalidParams || (projectId !== undefined && !identifier(projectId)))
      return error(400, "bad_request", "invalid project id");
    const reply = (status: number, body: unknown): MarketResponse => ({ status, body: checkedBody(body), headers });
    const missing = () => error(404, "not_found", "record not found");
    const unconfigured = () => error(501, "not_implemented", "market service is not configured");
    try {
      if (match.route.method === "POST") {
        if (!admin || principalId === null || projectId === undefined || match.route.idempotencyRequired !== true)
          return error(500, "internal", "invalid listing administration policy");
        const headerValues = req.headersDistinct[IDEMPOTENCY_KEY_HEADER.toLowerCase()];
        const key = headerValues?.[0];
        if (headerValues?.length !== 1 || key === undefined || !/^[!-~]{1,128}$/.test(key) || key.includes(","))
          return error(400, "bad_request", "a single Idempotency-Key is required");
        queryKeys(url, []);
        const { body } = await readBody(req);
        const path = match.route.path;
        let reason: DelistReason | undefined;
        if (path === "/market/projects/:projectId/admission") {
          if (typeof body !== "object" || body === null || Array.isArray(body) || Object.keys(body).length !== 0)
            return badInput();
        } else if (path === "/market/projects/:projectId/delist") {
          reason = delistReason(body);
        } else {
          return error(500, "internal", "invalid listing administration route");
        }
        if (!options) return unconfigured();
        // The marketplace namespace differs from all launchpad account namespaces.
        // Store neither the raw API credential nor raw idempotency header.
        const namespace = fingerprint("market:idempotency", principalId, key);
        const hash = fingerprint(path, projectId, body);
        const uncertain = () => error(409, "reconciliation-required", "an earlier listing outcome may be unknown; do not retry");
        if (uncertainKeys.has(namespace)) return uncertain();
        try {
          const reservation = options.idempotency.begin(namespace, hash);
          if (reservation.state === "pending") return uncertain();
          if (reservation.state === "conflict") return error(409, "idempotency-conflict", "key already used for a different request");
          if (reservation.state === "completed") {
            if (![200, 404, 409].includes(reservation.response.status)) throw new Error("invalid stored listing response");
            return reply(reservation.response.status, reservation.response.body);
          }
          let response: MarketResponse;
          try {
            const at = new Date(now * 1000).toISOString();
            const result = reason === undefined
              ? await options.service.review(projectId, principalId, at)
              : await options.service.delist(projectId, reason, principalId, at);
            response = result === null ? missing() : reply(200, result);
          } catch (cause) {
            if (!(cause instanceof Error) || cause.name !== "ListingConflictError") throw cause;
            response = error(409, "bad_request", "listing state conflicts with requested change");
          }
          options.idempotency.complete(namespace, hash, { status: response.status, body: response.body });
          return response;
        } catch {
          uncertainKeys.add(namespace);
          return uncertain();
        }
      }

      const { hasBody } = await readBody(req);
      if (hasBody) return badInput();
      if (match.route.path === "/market/search" || match.route.path === "/market/discovery") {
        const search = match.route.path === "/market/search";
        const { query, sort, limit } = listingQuery(url, search);
        if (!options) return unconfigured();
        return reply(200, search ? await options.service.search(query, sort, limit)
          : await options.service.discovery(sort, limit));
      }
      if (projectId === undefined) return badInput();
      if (match.route.path === "/market/projects/:projectId/quote") {
        const request = quoteRequest(url);
        if (!options) return unconfigured();
        const result = await options.service.quote(projectId, request);
        return result === null ? missing() : reply(200, result);
      }
      queryKeys(url, []);
      if (!options) return unconfigured();
      const service = options.service;
      let result: unknown;
      switch (match.route.path) {
        case "/market/projects/:projectId": result = await service.project(projectId); break;
        case "/market/projects/:projectId/holders": result = await service.holders(projectId); break;
        case "/market/projects/:projectId/evidence": result = await service.evidence(projectId, now); break;
        default: return error(500, "internal", "invalid market read route");
      }
      return result === null ? missing() : reply(200, result);
    } catch (cause) {
      if (cause instanceof LaunchpadInputError || (cause instanceof Error && cause.name === "MarketInputError"))
        return error(400, cause instanceof LaunchpadInputError ? cause.code : "bad_request", "invalid market request");
      // Never echo raw provider data, credentials or input values.
      return error(500, "internal", "market service failed");
    }
  };
}
