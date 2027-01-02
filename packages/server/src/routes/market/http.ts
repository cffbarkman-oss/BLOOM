import { translate } from "@bark/i18n";
import { localizeStoredError } from "../../localized-error.js";
import { CompliancePendingError, requireReconCompliance } from "@bark/compliance";
import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import {
  apiError, isExhausted, mapRequestError, rateLimitHeaders, IDEMPOTENCY_KEY_HEADER,
  MARKET_CANDLE_PATH, MARKET_CANDLE_DISCLOSURE, MARKET_CANDLE_MAX_BUCKETS, MARKET_CANDLE_IDENTIFIER_PATTERN,
  decodeCursor, encodeCursor, DEFAULT_LIMIT, MAX_CURSOR_LENGTH, MAX_LIMIT,
  type ErrorCode, type RouteMatch,
} from "@bark/api";
import { parseAuthorization, type KeyStore, type Verification } from "@bark/auth";
import { createFieldNameCheck, type MarketService, type MarketSort, type RouteQuoteRequest, type DelistReason, type MarketInterval,
  type MarketCandleQuery, type MarketCandleResult, type ObservedCandle } from "@bark/market";
import { isInterval, INTERVAL_SECONDS } from "@bark/chart";
import { readBody } from "../launchpad/body.js";
import { fingerprint, type IdempotencyStore } from "../launchpad/idempotency.js";
import { LaunchpadInputError } from "../launchpad/ports.js";
import { keySubject, type ConsumeRouteWindow } from "../../rate-limit.js";
import {
  asksForLive, createLiveMarket, LIVE_MARKET_TYPE, type LiveMarketSource, type LiveMarketVersion, type LivePosition,
} from "../../server-live-market-portfolio.js";

/** Only explicit read/data administration ports; no venue, signer or transaction capability. */
export interface MarketOptions {
  readonly service: Pick<MarketService, "search" | "discovery" | "project" | "holders" | "evidence" | "quote" | "review" | "delist"> & Partial<Pick<MarketService, "listingWorkflow" | "candles">>;
  readonly idempotency: IdempotencyStore;
  /** Default off. Serves GET /market/discovery as LIVE_MARKET_TYPE; the plain JSON never reads it. */
  readonly live?: LiveMarketSource;
}

export interface MarketResponse {
  readonly status: number;
  readonly body: unknown;
  readonly headers: Record<string, string>;
}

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

function listingQuery(url: URL, own: readonly string[]): { query: string; sort?: MarketSort; limit?: number } {
  queryKeys(url, [...own, "sort", "limit"]);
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

/** The live list takes at most one position: a page of a snapshot, or the snapshot to continue from. */
function liveQuery(url: URL): LivePosition & { readonly sort: MarketSort } {
  const { sort = "recency", limit = DEFAULT_LIMIT } = listingQuery(url, ["cursor", "resume"]);
  const [cursor, resume] = [url.searchParams.get("cursor") ?? undefined, url.searchParams.get("resume") ?? undefined];
  return cursor !== undefined && resume !== undefined ? badInput() : { sort, limit, cursor, resume };
}

function identifier(value: string | null | undefined): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128 &&
    !/[\s/\\\u0000-\u001f\u007f]/.test(value);
}

const candleIdentifier = new RegExp(MARKET_CANDLE_IDENTIFIER_PATTERN, "u");
function candleId(value: string | null | undefined): value is string {
  return identifier(value) && candleIdentifier.test(value);
}

function exactSecond(value: string | null): number {
  if (value === null || !/^(0|[1-9][0-9]{0,15})$/.test(value)) return badInput();
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && String(parsed) === value ? parsed : badInput();
}

function candleQuery(url: URL, address: string | undefined) {
  queryKeys(url, ["chain", "interval", "commitment", "from", "to", "limit", "cursor"]);
  const chain = url.searchParams.get("chain");
  const intervalValue = url.searchParams.get("interval");
  const commitment = url.searchParams.get("commitment");
  if (!candleId(chain) || !candleId(address) ||
      (intervalValue !== "1s" && !isInterval(intervalValue)) ||
      (commitment !== "confirmed" && commitment !== "finalized")) return badInput();
  const interval: MarketInterval = intervalValue;
  const width = intervalValue === "1s" ? 1 : INTERVAL_SECONDS[intervalValue];
  const from = exactSecond(url.searchParams.get("from"));
  const to = exactSecond(url.searchParams.get("to"));
  if (from % width !== 0 || to % width !== 0 || to <= from || (to - from) / width > MARKET_CANDLE_MAX_BUCKETS)
    return badInput();
  const limitText = url.searchParams.get("limit");
  const limit = limitText === null ? DEFAULT_LIMIT : exactSecond(limitText);
  if (limit < 1 || limit > MAX_LIMIT) return badInput();
  const cursor = url.searchParams.get("cursor");
  if (cursor !== null && (cursor.length === 0 || cursor.length > MAX_CURSOR_LENGTH ||
      !/^[A-Za-z0-9_-]+$/.test(cursor))) throw new LaunchpadInputError("invalid_cursor", "invalid cursor");
  const request: MarketCandleQuery = { interval, commitment, from, to };
  return { asset: { chain, address }, request, width, limit, cursor };
}

type CandleRatio = ObservedCandle["priceRatios"]["open"];
/** One validated row as the cursor scope hashes it: amounts as text, keys in code-unit order. */
function scopeRow(row: ObservedCandle) {
  const ratio = (value: CandleRatio) =>
    value === null ? null : { denominator: value.denominator, numerator: value.numerator };
  const { close, high, low, open } = row.priceRatios;
  return {
    close: row.close, coverage: row.coverage, finality: row.finality, high: row.high, low: row.low, open: row.open,
    orderingUncertain: row.orderingUncertain,
    priceRatios: { close: ratio(close), high: ratio(high), low: ratio(low), open: ratio(open) },
    priceRounding: row.priceRounding, priceStatus: row.priceStatus, quoteMint: row.quoteMint, status: row.status,
    time: row.time, trades: row.trades, volumeBase: units(row.volumeBase), volumeQuote: units(row.volumeQuote),
  };
}
function units(value: bigint | null): string | null {
  return value === null ? null : value.toString();
}

/** Select only declared display fields from the current host-bound read model. */
function candleDto(row: ObservedCandle | ReturnType<typeof scopeRow>) {
  const ratio = (value: CandleRatio) =>
    value === null ? null : { numerator: value.numerator, denominator: value.denominator };
  return {
    time: row.time, open: row.open, high: row.high, low: row.low, close: row.close,
    volumeBase: row.volumeBase, volumeQuote: row.volumeQuote, quoteMint: row.quoteMint, trades: row.trades,
    status: row.status, coverage: row.coverage, finality: row.finality, orderingUncertain: row.orderingUncertain,
    priceStatus: row.priceStatus, priceRounding: row.priceRounding,
    priceRatios: { open: ratio(row.priceRatios.open), high: ratio(row.priceRatios.high),
      low: ratio(row.priceRatios.low), close: ratio(row.priceRatios.close) },
  };
}

function validUnits(value: unknown): value is bigint {
  return typeof value === "bigint" && value >= 0n;
}
const positiveInteger = /^[1-9][0-9]*$/;
const exactPrice = /^([1-9][0-9]*(\.[0-9]+)?|0\.[0-9]*[1-9][0-9]*)$/;
const PRICE_FIELDS = ["open", "high", "low", "close"] as const;
function validPricePair(value: string | null, ratio: ObservedCandle["priceRatios"]["open"]): boolean {
  if (value === null) return ratio === null;
  return typeof value === "string" && exactPrice.test(value) && value.trim() === value && ratio !== null &&
    typeof ratio?.numerator === "string" && positiveInteger.test(ratio.numerator) && ratio.numerator.trim() === ratio.numerator &&
    typeof ratio?.denominator === "string" && positiveInteger.test(ratio.denominator) && ratio.denominator.trim() === ratio.denominator;
}

function validateCandle(row: ObservedCandle, time: number, commitment: MarketCandleQuery["commitment"], address: string): void {
  const fail = () => { throw new Error("invalid market candle observation"); };
  if (row.time !== time || !Number.isSafeInteger(row.trades) ||
      typeof row.orderingUncertain !== "boolean") return fail();
  const noPrices = PRICE_FIELDS.every(field => row[field] === null && row.priceRatios?.[field] === null);
  if (row.status === "no-observations") {
    if (!noPrices || row.volumeBase !== null || row.volumeQuote !== null || row.quoteMint !== null ||
        row.coverage !== "unknown" || row.finality !== "unknown" || row.trades !== 0 ||
        row.orderingUncertain || row.priceStatus !== "no-observations" || row.priceRounding !== "unavailable") return fail();
    return;
  }
  if (row.status !== "observed" || row.coverage !== "partial" || row.trades <= 0 || !validUnits(row.volumeBase) ||
      row.finality !== (commitment === "finalized" ? "finalized" : "provisional")) return fail();
  if (row.priceStatus === "unknown-denomination" || row.priceStatus === "mixed-denomination") {
    if (row.volumeQuote !== null || row.quoteMint !== null || !noPrices || row.priceRounding !== "unavailable") return fail();
    return;
  }
  if (typeof row.quoteMint !== "string" || row.quoteMint.length === 0 || row.quoteMint.length > 512 || row.quoteMint.trim() !== row.quoteMint ||
      /[\u0000-\u001f\u007f]/.test(row.quoteMint) || row.quoteMint === address ||
      !validUnits(row.volumeQuote)) return fail();
  if (row.priceStatus === "invalid-amount") {
    if (!noPrices || row.priceRounding !== "unavailable") return fail();
    return;
  }
  if (row.priceStatus !== "observed" || row.volumeBase === 0n || row.volumeQuote === 0n ||
      (row.priceRounding !== "exact" && row.priceRounding !== "rounded") || row.high === null || row.low === null ||
      (!row.orderingUncertain && (row.open === null || row.close === null)) ||
      !PRICE_FIELDS.every(field => validPricePair(row[field], row.priceRatios?.[field]))) return fail();
}

/** The same hash as `fingerprint("market:candles:v1", asset.address, checkedBody({ ...base, candles }))`.
 * Cursors already handed out depend on that. The call would copy and sort every row. Here each literal has its keys
 * in code-unit order already, and validation has settled every value. A new key must keep that order, and it ends
 * all open cursors. */
function candleScope(base: MarketCandleQuery & Omit<MarketCandleResult, "candles"> &
  Pick<MarketCandleResult["stats"], "asset">, candles: readonly ReturnType<typeof scopeRow>[]): string {
  const { commitment, disclosure, from, interval, stats, synthetic, to } = base;
  const asset = { address: base.asset.address, chain: base.asset.chain };
  return createHash("sha256").update(JSON.stringify(["market:candles:v1", asset.address, {
    asset, candles, commitment, disclosure, from, interval,
    stats: { asset, coverage: stats.coverage, disclosure: stats.disclosure, finality: stats.finality, from: stats.from,
      to: stats.to, trades: stats.trades, usd: stats.usd, volumeBase: units(stats.volumeBase) },
    synthetic, to,
  }])).digest("hex");
}

/** The continuation identifies the last bucket in the same immutable observed
 * result. Content-addressing detects late updates or commitment upgrades even
 * before the prior page's position; no partial page is silently reinterpreted. */
async function candlePage(service: NonNullable<MarketOptions["service"]["candles"]>, input: ReturnType<typeof candleQuery>) {
  const { asset, request, width, limit, cursor } = input;
  const { from, to } = request;
  const result = await service(asset, request);
  if (result === null) return null;
  const { candles: rows, stats } = result;
  if (!Array.isArray(rows) || rows.length !== (to - from) / width)
    throw new Error("inconsistent market candle range");
  for (let i = 0; i < rows.length; i++) validateCandle(rows[i]!, from + i * width, request.commitment, asset.address);
  if (result.synthetic !== true || result.disclosure !== MARKET_CANDLE_DISCLOSURE ||
      stats.asset.chain !== asset.chain || stats.asset.address !== asset.address ||
      stats.from !== Math.max(0, to - 86_400) || stats.to !== to ||
      stats.disclosure !== MARKET_CANDLE_DISCLOSURE || stats.usd !== "unavailable" ||
      !Number.isSafeInteger(stats.trades) || stats.trades < 0 ||
      (stats.trades === 0 ? stats.volumeBase !== null || stats.finality !== "unknown" || stats.coverage !== "unknown"
        : !validUnits(stats.volumeBase) || stats.coverage !== "partial" ||
          stats.finality !== (request.commitment === "finalized" ? "finalized" : "provisional")))
    throw new Error("inconsistent market candle snapshot");
  const base = { synthetic: true as const, disclosure: MARKET_CANDLE_DISCLOSURE, asset, ...request,
    stats: { asset, from: stats.from, to: stats.to, volumeBase: stats.volumeBase, trades: stats.trades,
      finality: stats.finality, coverage: stats.coverage, usd: stats.usd, disclosure: stats.disclosure } };
  // The only page: there is no cursor to check and none to hand out, so nothing needs the scope.
  if (cursor === null && rows.length <= limit) return { ...base, candles: rows.map(candleDto), nextCursor: null };
  // The page is copied from the hashed rows, so it always shows what its cursor stands for.
  const candles = rows.map(scopeRow);
  const scope = candleScope(base, candles);
  let start = 0;
  if (cursor !== null) {
    const position = decodeCursor(cursor, scope);
    const index = position === null ? -1 : candles.findIndex(row => String(row.time) === position);
    if (index < 0 || index === candles.length - 1) throw new LaunchpadInputError("invalid_cursor", "invalid cursor");
    start = index + 1;
  }
  const items = candles.slice(start, start + limit);
  const nextCursor = start + items.length < candles.length ? encodeCursor(String(items.at(-1)!.time), scope) : null;
  return { ...base, candles: items.map(candleDto), nextCursor };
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
 * The marketplace package owns the name rule. It judges each passing name only once in a body.
 */
function checkedBody(body: unknown): unknown {
  const disallowed = createFieldNameCheck();
  return JSON.parse(JSON.stringify(body, function (this: unknown, key, value: unknown) {
    // The keys of a list are only 0, 1, 2 and so on. They are no field names, so the check never sees them.
    if (!Array.isArray(this) && disallowed(key)) throw new Error("market response contains a disallowed field");
    if (typeof value === "number" && !Number.isFinite(value))
      throw new Error("market response contains a non-finite number");
    return typeof value === "bigint" ? value.toString() : value;
  })) as unknown;
}

/** Isolated listing/discovery adapter. The legacy POST trade gate does not apply here.
 * `clock` is the host clock in Unix seconds. An admin write reads it once its body has arrived. */
export function createMarketHandler(keys: KeyStore | undefined, options: MarketOptions | undefined,
  consumeWindow: ConsumeRouteWindow, clock: () => number) {
  // A reservation or completion failure can leave a changed listing state.
  // Do not run the same uncertain key again during this process. TODO(Q08): durable store.
  const uncertainKeys = new Set<string>();
  // Public marketplace lists that a client may still page through or continue from. Bounded; gone with the process.
  const liveVersions = new Map<string, LiveMarketVersion>();
  const live = options?.live === undefined ? null : createLiveMarket(options.live, liveVersions);
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number,
    requestId: string): Promise<MarketResponse> => {
    const admin = match.route.marketScope === "admin";
    const parsed = admin ? parseAuthorization(req.headers.authorization) : null;
    const identity = adminKey(keys, parsed, now);
    const principalId = identity?.ok ? identity.key.id : null;
    const state = consumeWindow(match, principalId === null ? null : keySubject(principalId), now, req);
    const headers = { ...rateLimitHeaders(state), "cache-control": "no-store" };
    const error = (status: number, code: ErrorCode, message: string): MarketResponse => ({
      status, body: apiError(code, message, requestId), headers,
    });
    const failure = (code: Parameters<typeof mapRequestError>[0] = "internal"): MarketResponse => ({
      ...mapRequestError(code, requestId), headers,
    });
    if (isExhausted(state)) return error(429, "rate_limited", translate("error.market-rate-limit-exceeded"));
    if (admin && (!identity?.ok || principalId === null || principalId.trim() === "")) return adminRefusal(identity, error);
    const projectId = match.params.projectId;
    if (match.invalidParams || (projectId !== undefined && !identifier(projectId)))
      return error(400, "bad_request", translate("error.invalid-project-id"));
    const reply = (status: number, body: unknown): MarketResponse => ({ status, body: checkedBody(body), headers });
    const missing = () => error(404, "not_found", translate("error.record-not-found"));
    const unconfigured = () => error(501, "not_implemented", translate("error.market-service-is-not-configured"));
    try {
      if (match.route.method === "POST") {
        if (!admin || principalId === null || projectId === undefined || match.route.idempotencyRequired !== true)
          return failure();
        const headerValues = req.headersDistinct[IDEMPOTENCY_KEY_HEADER.toLowerCase()];
        const key = headerValues?.[0];
        if (headerValues?.length !== 1 || key === undefined || !/^[!-~]{1,128}$/.test(key) || key.includes(","))
          return error(400, "bad_request", translate("error.a-single-idempotency-key-is-required"));
        queryKeys(url, []);
        const { body } = await readBody(req);
        // The key can expire, be revoked or lose its scope while the body arrives. Verify it again before
        // the body is judged or any receipt, reservation or listing is touched. No await may come between
        // this check and the listing call. An unreadable clock refuses the key.
        const current = adminKey(keys, parsed, Math.max(now, clock()));
        if (!current?.ok || current.key.id !== principalId) return adminRefusal(current, error);
        const path = match.route.path;
        let reason: DelistReason | undefined;
        if (path === "/market/projects/:projectId/admission") {
          if (typeof body !== "object" || body === null || Array.isArray(body) || Object.keys(body).length !== 0)
            return badInput();
        } else if (path === "/market/projects/:projectId/delist") {
          reason = delistReason(body);
        } else {
          return failure();
        }
        if (!options) return unconfigured();
        // Policy denial precedes reservation and stored receipt lookup.
        requireReconCompliance("listing");
        // The marketplace namespace differs from all launchpad account namespaces.
        // Store neither the raw API credential nor raw idempotency header.
        const namespace = fingerprint("market:idempotency", principalId, key);
        const hash = fingerprint(path, projectId, body);
        const uncertain = () => error(409, "reconciliation-required", translate("error.an-earlier-listing-outcome-may-be-unknown-do-not-retry"));
        // Keep stored idempotent errors canonical English; only presentation
        // varies. The old correlation id and the exact denial survive replay.
        const localizeListingResult = (status: number, body: unknown) => status === 404
          ? localizeStoredError(body, "not_found", translate("error.record-not-found", {}, "en"), translate("error.record-not-found"))
          : status === 409 ? localizeStoredError(body, "bad_request", translate("error.listing-state-conflicts-with-requested-change", {}, "en"),
            translate("error.listing-state-conflicts-with-requested-change")) : body;
        if (uncertainKeys.has(namespace)) return uncertain();
        try {
          const reservation = options.idempotency.begin(namespace, hash);
          if (reservation.state === "pending") return uncertain();
          if (reservation.state === "conflict") return error(409, "idempotency-conflict", translate("error.key-already-used-for-a-different-request"));
          if (reservation.state === "completed") {
            requireReconCompliance("listing");
            if (![200, 404, 409].includes(reservation.response.status)) throw new Error("invalid stored listing response");
            return reply(reservation.response.status, localizeListingResult(reservation.response.status, reservation.response.body));
          }
          let response: MarketResponse;
          try {
            const at = new Date(now * 1000).toISOString();
            requireReconCompliance("listing");
            const result = reason === undefined
              ? await options.service.review(projectId, principalId, at)
              : await options.service.delist(projectId, reason, principalId, at);
            response = result === null ? error(404, "not_found", translate("error.record-not-found", {}, "en")) : reply(200, result);
          } catch (cause) {
            if (!(cause instanceof Error) || cause.name !== "ListingConflictError") throw cause;
            response = error(409, "bad_request", translate("error.listing-state-conflicts-with-requested-change", {}, "en"));
          }
          options.idempotency.complete(namespace, hash, { status: response.status, body: response.body });
          requireReconCompliance("listing");
          return { ...response, body: localizeListingResult(response.status, response.body) };
        } catch (cause) {
          uncertainKeys.add(namespace);
          if (cause instanceof CompliancePendingError) throw cause;
          return uncertain();
        }
      }

      const { hasBody } = await readBody(req);
      if (hasBody) return badInput();
      if (match.route.path === MARKET_CANDLE_PATH) {
        const input = candleQuery(url, match.params.asset);
        const service = options?.service;
        if (!service?.candles) return unconfigured();
        const result = await candlePage(service.candles.bind(service), input);
        return result === null ? missing() : reply(200, result);
      }
      if (match.route.path === "/market/search" || match.route.path === "/market/discovery") {
        const search = match.route.path === "/market/search";
        const position = !search && asksForLive(req.headers.accept, LIVE_MARKET_TYPE) ? liveQuery(url) : null;
        const { query, sort, limit } = position === null ? listingQuery(url, search ? ["q"] : []) : { ...position, query: "" };
        // A missing live source is never answered from the other service.
        if (!options || (position !== null && live === null)) return unconfigured();
        requireReconCompliance("promotion");
        const result = position !== null && live !== null ? live(position, now)
          : search ? await options.service.search(query, sort, limit)
          : await options.service.discovery(sort, limit);
        requireReconCompliance("promotion");
        const response = reply(200, result);
        return position === null ? response : { ...response, headers: { ...headers, "content-type": LIVE_MARKET_TYPE } };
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
        default: return failure();
      }
      return result === null ? missing() : reply(200, result);
    } catch (cause) {
      if (cause instanceof CompliancePendingError) return error(501, cause.code, translate("error.compliance-approval-pending"));
      if (cause instanceof LaunchpadInputError || (cause instanceof Error && cause.name === "MarketInputError"))
        return failure(cause instanceof LaunchpadInputError ? cause.code : "bad_request");
      // Never echo raw provider data, credentials or input values.
      return failure();
    }
  };
}

/** Admin-scope key verification at `at`. The handler runs it at request start
 * and again on the host clock after the request body has been awaited. */
function adminKey(keys: KeyStore | undefined, parsed: ReturnType<typeof parseAuthorization> | null,
  at: number): Verification | undefined {
  return parsed?.ok ? keys?.verify(parsed.key, { now: at, requiredScope: "admin" }) : undefined;
}

/** The same refusal for a missing, invalid, expired or under-scoped admin key,
 * whether it is found before or after the body is read. */
function adminRefusal(result: Verification | undefined,
  error: (status: number, code: ErrorCode, message: string) => MarketResponse): MarketResponse {
  return result?.ok === false && result.reason === "insufficient-scope"
    ? error(403, "unauthorized", translate("error.admin-scope-required"))
    : error(401, "unauthorized", translate("error.market-credential-is-missing-or-invalid"));
}
