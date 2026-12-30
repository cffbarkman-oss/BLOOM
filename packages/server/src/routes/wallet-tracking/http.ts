import { translate } from "@bark/i18n";
import type { IncomingMessage } from "node:http";
import {
  apiError, isExhausted, mapRequestError, rateLimitHeaders,
  type ErrorCode, type RouteMatch, type WalletActivityItem, type WalletActivityPage, type PortfolioHistory, type PortfolioSnapshot,
  type WalletTrackingDeletion, type WalletTrackingInput, type WalletTrackingPage, type WalletTrackingRecord,
} from "@bark/api";
import { parseAuthorization, type KeyStore } from "@bark/auth";
import { CompliancePendingError, requireReconCompliance } from "@bark/compliance";
import { PortfolioStore, WalletTrackingInputError, WalletTrackingStore, type TrackedWallet, type WalletActivity, type PortfolioSnapshot as ObservedPortfolioSnapshot } from "@bark/wallet-tracking";
import { principalSubject, keySubject, type ConsumeRouteWindow } from "../../rate-limit.js";
import { readBody } from "../launchpad/body.js";
import type { LaunchpadResponse } from "../launchpad/http.js";
import { LaunchpadInputError } from "../launchpad/ports.js";
import { checkKeys } from "../launchpad/read.js";
import { asksForLive, createLivePortfolio, LIVE_PORTFOLIO_TYPE, type LivePortfolioSource } from "../../server-live-market-portfolio.js";

/** Host-only grant, never inferred from trade/admin authority or supplied by a request. */
export interface WalletTrackingPrincipalBinding {
  readonly userId: string;
  readonly canWrite: boolean;
}

export interface WalletTrackingOptions {
  readonly synthetic: true;
  readonly backend: WalletTrackingStore;
  /** Optional synthetic reporting model, bound to the very same tracking store. */
  readonly portfolio?: PortfolioStore;
  /** Default off. Serves the portfolio route as LIVE_PORTFOLIO_TYPE. It needs `portfolio` too, because that
   * store decides who may read: it also refuses a deleted subject. */
  readonly livePortfolio?: LivePortfolioSource;
  readonly bind: (credentialId: string) => WalletTrackingPrincipalBinding | null;
}

function userIdentifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value);
}
function badInput(): never {
  throw new LaunchpadInputError("bad_request", "invalid tracking request");
}
function trackInput(value: unknown): WalletTrackingInput {
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return badInput();
  const body = value as Record<string, unknown>;
  if (!Object.keys(body).every(key => ["address", "label", "visibility"].includes(key)) ||
      !Object.hasOwn(body, "address") || !Object.hasOwn(body, "label") ||
      typeof body.address !== "string" || typeof body.label !== "string" ||
      (Object.hasOwn(body, "visibility") && body.visibility !== "private")) return badInput();
  return { address: body.address, label: body.label, ...(body.visibility === "private" ? { visibility: "private" } : {}) };
}
function wireRecord(record: TrackedWallet): WalletTrackingRecord {
  return { synthetic: true, id: record.id, address: record.address, label: record.label,
    visibility: record.visibility, createdAt: record.createdAt };
}
function wireActivity(item: WalletActivity): WalletActivityItem {
  const p = item.provenance;
  return {
    synthetic: true, id: item.id, category: item.category, projectId: item.projectId, address: item.address,
    blockTime: item.blockTime, coverage: item.coverage,
    provenance: { eventId: p.eventId, source: p.source, programId: p.programId, chain: p.chain,
      commitment: p.commitment, slot: p.slot, observedAt: p.observedAt },
  };
}

function wirePortfolio(snapshot: ObservedPortfolioSnapshot): PortfolioSnapshot {
  return {
    synthetic: true, indicative: true, trackingId: snapshot.trackingId, address: snapshot.address, chain: snapshot.chain,
    asOf: snapshot.asOf, coverage: snapshot.coverage, quoteMint: snapshot.quoteMint, quoteDecimals: snapshot.quoteDecimals,
    totalValueBaseUnits: snapshot.totalValueBaseUnits, excludedCount: snapshot.excludedCount,
    holdings: snapshot.holdings.map(holding => ({
      synthetic: true, indicative: true, mint: holding.mint, decimals: holding.decimals,
      amountBaseUnits: holding.amountBaseUnits, observedAt: holding.observedAt, source: holding.source,
      valueBaseUnits: holding.valueBaseUnits,
      price: holding.price === "unknown" ? "unknown" : {
        synthetic: true, indicative: true, source: holding.price.source, observedAt: holding.price.observedAt,
        stale: holding.price.stale, numerator: holding.price.numerator, denominator: holding.price.denominator,
      },
    })),
  };
}

const noStore = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

export function createWalletTrackingHandler(keys: KeyStore | undefined, options: WalletTrackingOptions | undefined,
  consumeWindow: ConsumeRouteWindow, clock: () => number) {
  const live = options?.livePortfolio === undefined ? null : createLivePortfolio(options.livePortfolio, options.backend.chain);
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number, requestId: string): Promise<LaunchpadResponse> => {
    const authorization = req.headersDistinct?.authorization;
    const parsed = authorization?.length === 1 ? parseAuthorization(authorization[0]) : null;
    const verify = (at: number) => parsed?.ok ? keys?.verify(parsed.key, { now: at, requiredScope: "read" }) : undefined;
    const verified = verify(now);
    // TODO(frontier: F14): Q05/Q14 private real-data tracking scope, consent and retention unresolved.
    const configured = options?.synthetic === true && options.backend instanceof WalletTrackingStore && options.backend.enabled;
    let userId: string | null = null;
    let canWrite = false;
    let bindingFailed = false;
    if (configured && verified?.ok) {
      try {
        const binding = options.bind(verified.key.id);
        if (binding !== null) {
          if (!userIdentifier(binding.userId)) bindingFailed = true;
          else { userId = binding.userId; canWrite = binding.canWrite === true; }
        }
      } catch { bindingFailed = true; }
    }
    const principal = userId !== null ? principalSubject(userId) :
      verified?.ok ? keySubject(verified.key.id) : null;
    const quota = consumeWindow(match, principal, now, req);
    const headers = { ...rateLimitHeaders(quota), ...noStore };
    const reply = (status: number, body: unknown): LaunchpadResponse => ({
      status, body, headers: status === 401 ? { ...headers, "WWW-Authenticate": "Bearer" } : headers,
    });
    const error = (status: number, code: ErrorCode, message: string) => reply(status, apiError(code, message, requestId));
    const forbidden = () => error(403, "unauthorized", translate("error.tracking-grant-or-access-required"));
    const unauthorized = () => error(401, "unauthorized", translate("error.tracking-read-credential-missing-or-invalid"));
    const notFound = () => error(404, "not_found", translate("error.tracking-record-not-available"));
    if (isExhausted(quota)) return error(429, "rate_limited", translate("error.tracking-rate-limit-exceeded"));
    if (!verified?.ok) return verified?.reason === "insufficient-scope" ? forbidden() : unauthorized();
    if (!configured) return error(501, "not_implemented", translate("error.synthetic-tracking-service-is-not-enabled"));
    if (bindingFailed) return reply(500, mapRequestError("internal", requestId).body);
    const write = match.route.walletTrackingScope === "read+social-write";
    if (userId === null || (write && !canWrite)) return forbidden();

    try {
      if (match.invalidParams) return badInput();
      const path = match.route.path;
      const track = path === "/v1/wallet-tracking/track";
      const list = path === "/v1/wallet-tracking";
      const portfolioView = path === "/v1/wallet-tracking/:trackingId/portfolio";
      const portfolioHistory = path === "/v1/wallet-tracking/:trackingId/portfolio/history";
      const portfolioRead = portfolioView || portfolioHistory;
      const portfolio = options.portfolio;
      if (portfolioRead && (!(portfolio instanceof PortfolioStore) || portfolio.tracking !== options.backend))
        return error(501, "not_implemented", translate("error.synthetic-indicative-portfolio-service-is-not-enabled"));
      const asksLive = portfolioView && asksForLive(req.headers.accept, LIVE_PORTFOLIO_TYPE);
      // A missing live source is never answered from the synthetic model.
      if (asksLive && live === null)
        return error(501, "not_implemented", translate("error.route-specified-but-not-implemented-by-this-server"));
      const trackingId = match.params.trackingId;
      if (!track && !list && !/^[0-9a-f]{64}$/.test(trackingId ?? "")) return badInput();

      const keyValues = req.headersDistinct?.["idempotency-key"];
      const retryKey = keyValues?.[0];
      if (track && (keyValues?.length !== 1 || retryKey === undefined || !/^[!-~]{1,128}$/.test(retryKey) || retryKey.includes(",")))
        return badInput();
      if (!track && keyValues !== undefined) return badInput();

      try { decodeURIComponent(url.search); } catch { return badInput(); }
      if (!write && (!portfolioRead || asksLive) && url.searchParams.getAll("cursor").length > 1)
        throw new LaunchpadInputError("invalid_cursor", "invalid cursor");
      checkKeys(url, asksLive ? ["limit", "cursor", "resume"] : write || portfolioRead ? [] : ["limit", "cursor"]);
      const limitText = url.searchParams.get("limit");
      if (limitText !== null && (!/^[1-9][0-9]{0,2}$/.test(limitText) || Number(limitText) > 200)) return badInput();
      const cursor = url.searchParams.get("cursor") ?? undefined;
      const page = { limit: limitText === null ? 50 : Number(limitText), ...(cursor === undefined ? {} : { cursor }) };
      const resume = url.searchParams.get("resume") ?? undefined;
      if (cursor !== undefined && resume !== undefined) return badInput();

      const { body, hasBody } = await readBody(req);
      if (track !== hasBody) return badInput();
      const input = track ? trackInput(body) : undefined;
      const currentAt = clock();
      const currentKey = verify(currentAt);
      if (!currentKey?.ok || currentKey.key.id !== verified.key.id) return unauthorized();
      const binding = options.bind(currentKey.key.id);
      if (binding?.userId !== userId || (write && binding.canWrite !== true)) return forbidden();

      const backend = options.backend;
      if (track) {
        const record = backend.add(userId, input!, Math.floor(currentAt), retryKey!);
        return record === null ? notFound() : reply(200, wireRecord(record));
      }
      if (list) {
        const records = backend.list(userId, page);
        const result: WalletTrackingPage = { synthetic: true, items: records.items.map(wireRecord),
          ...(records.nextCursor === undefined ? {} : { nextCursor: records.nextCursor }) };
        return reply(200, result);
      }
      if (write) {
        // A generation cannot be reused. A repeated delete never deletes a replacement.
        if (!backend.remove(userId, trackingId!)) return notFound();
        const result: WalletTrackingDeletion = { synthetic: true, deleted: true };
        return reply(200, result);
      }
      if (portfolioRead && portfolio) {
        // Recheck the deployment gate at the actual read, after the body await.
        requireReconCompliance("privacy");
        if (asksLive && live !== null) {
          const wallet = portfolio.history(userId, trackingId!) === null ? null : backend.get(userId, trackingId!);
          if (wallet === null) return notFound();
          const response = reply(200, live(wallet, { ...page, resume }, currentAt));
          return { ...response, headers: { ...headers, "content-type": LIVE_PORTFOLIO_TYPE } };
        }
        if (portfolioView) {
          const snapshot = portfolio.view(userId, trackingId!, Math.floor(currentAt));
          return snapshot === null ? notFound() : reply(200, wirePortfolio(snapshot));
        }
        const snapshots = portfolio.history(userId, trackingId!);
        if (snapshots === null) return notFound();
        const result: PortfolioHistory = { synthetic: true, indicative: true, items: snapshots.map(wirePortfolio) };
        return reply(200, result);
      }
      const activity = backend.activity(userId, trackingId!, page);
      if (!activity) return notFound();
      const result: WalletActivityPage = {
        synthetic: true, items: activity.items.map(wireActivity), coverage: activity.coverage,
        window: activity.window === null ? null : { from: activity.window.from, to: activity.window.to },
        gaps: activity.gaps.map(gap => ({ from: gap.from, to: gap.to, status: gap.status })),
        gapsTruncated: activity.gapsTruncated, attributionCoverage: activity.attributionCoverage,
        ...(activity.nextCursor === undefined ? {} : { nextCursor: activity.nextCursor }),
      };
      return reply(200, result);
    } catch (cause) {
      if (cause instanceof CompliancePendingError) return error(501, cause.code, translate("error.compliance-approval-pending"));
      if (cause instanceof WalletTrackingInputError) {
        if (cause.code === "conflict") return error(409, "idempotency-conflict", translate("error.tracking-retry-conflict"));
        if (cause.code === "not_implemented") return error(501, "not_implemented", translate("error.synthetic-tracking-service-is-not-enabled"));
      }
      const mapped = mapRequestError(cause instanceof LaunchpadInputError ? cause.code :
        cause instanceof WalletTrackingInputError && (cause.code === "bad_request" || cause.code === "invalid_cursor") ? cause.code : "internal", requestId);
      return reply(mapped.status, mapped.body);
    }
  };
}
