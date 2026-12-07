/** Host-injected synthetic ranking reads; no mutation, no production
 * publication authority and no caller-supplied ranking inputs. */
import { translate } from "@bark/i18n";
import type { IncomingMessage } from "node:http";
import { apiError, CREATOR_RANKING_PUBLIC_ID_PATTERN, PAPER_RANKING_HANDLE_PATTERN, isExhausted, mapRequestError,
  rateLimitHeaders, type CreatorRankingsDto, type ErrorCode, type PaperLeaderboardDto, type PaperRankingPeriod,
  type RouteMatch } from "@bark/api";
import { parseAuthorization, type KeyStore } from "@bark/auth";
import { creatorRankings, type CreatorRankingSource, type CreatorRankingResult } from "@bark/community";
import { CompliancePendingError, requireReconCompliance } from "@bark/compliance";
import { SyntheticPaperLeaderboard, type PaperLeaderboardResult } from "@bark/paper";
import { keySubject, principalSubject, type ConsumeRouteWindow } from "../../rate-limit.js";
import { readBody } from "../launchpad/body.js";
import type { LaunchpadResponse } from "../launchpad/http.js";
import { LaunchpadInputError } from "../launchpad/ports.js";
import { checkKeys } from "../launchpad/read.js";

export interface RankingOptions {
  readonly synthetic: true;
  /** A current, stable host-bound read principal (not a row identity). */
  readonly bind: (credentialId: string) => string | null;
  readonly paper?: SyntheticPaperLeaderboard;
  /** Supplies a fresh synthetic public-observation snapshot, never a precomputed rank. */
  readonly creator?: CreatorRankingSource;
}

const noStore = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
const handlePattern = new RegExp(PAPER_RANKING_HANDLE_PATTERN);
const publicIdPattern = new RegExp(CREATOR_RANKING_PUBLIC_ID_PATTERN);
const statements = "Simulated results only; not live or verified performance." as const;
function principalId(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value) ? value : null;
}
function badInput(): never {
  throw new LaunchpadInputError("bad_request", "invalid ranking request");
}
function integer(value: unknown, minimum = 0): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && !Object.is(value, -0) && value >= minimum;
}
function periodValue(value: unknown): PaperRankingPeriod {
  if (value === "day" || value === "week" || value === "all-time") return value;
  return badInput();
}

/** Select only public rank fields; never forward host objects or private flags. */
function paperDto(result: PaperLeaderboardResult, period: PaperRankingPeriod, nowMs: number): PaperLeaderboardDto {
  if (result.synthetic !== true || result.simulated !== true || result.mode !== "paper" ||
      result.simulator !== "reference-naive" || result.statement !== statements || result.metric !== "distinct-completed-paper-trades" ||
      result.period !== period || result.minimumTrades !== 3 || !integer(result.startsAtMs) ||
      result.endsAtMs !== nowMs || result.startsAtMs > result.endsAtMs)
    throw new Error("invalid synthetic paper ranking");
  return {
    synthetic: true, simulated: true, mode: "paper", simulator: "reference-naive", statement: statements,
    metric: "distinct-completed-paper-trades", period, startsAtMs: result.startsAtMs,
    endsAtMs: result.endsAtMs, minimumTrades: 3,
    rows: result.rows.map(row => {
      if (row.synthetic !== true || row.simulated !== true || typeof row.handle !== "string" ||
          !handlePattern.test(row.handle) || !integer(row.rank, 1) || !integer(row.completedTrades, 3))
        throw new Error("invalid synthetic paper ranking row");
      return { synthetic: true, simulated: true, handle: row.handle, rank: row.rank, completedTrades: row.completedTrades };
    }),
  };
}

function creatorDto(result: CreatorRankingResult, nowMs: number): CreatorRankingsDto {
  if (result.synthetic !== true || result.observed !== true) throw new Error("invalid creator ranking evidence");
  if (result.status === "unavailable") {
    if (result.startsAtMs !== null || result.endsAtMs !== null || result.rows.length !== 0)
      throw new Error("unexpected unavailable creator ranking");
    return { synthetic: true, observed: true, status: "unavailable", startsAtMs: null, endsAtMs: null, rows: [] };
  }
  if (result.status !== "ranked" || !integer(result.startsAtMs) || !integer(result.endsAtMs) ||
      result.endsAtMs <= result.startsAtMs)
    throw new Error("invalid creator ranking window");
  // The snapshot's internally consistent dates still must not claim future
  // observations relative to the trusted host clock.
  if (result.endsAtMs > nowMs)
    return { synthetic: true, observed: true, status: "unavailable", startsAtMs: null, endsAtMs: null, rows: [] };
  return {
    synthetic: true, observed: true, status: "ranked", startsAtMs: result.startsAtMs, endsAtMs: result.endsAtMs,
    rows: result.rows.map(row => {
      if (row.synthetic !== true || row.observed !== true || typeof row.creatorPublicId !== "string" ||
          !publicIdPattern.test(row.creatorPublicId) || !integer(row.rank, 1) || !integer(row.projectsLaunched, 1) ||
          !integer(row.holderGrowth, Number.MIN_SAFE_INTEGER) || row.moderationStatus !== "no-active-restriction")
        throw new Error("invalid creator ranking row");
      return { synthetic: true, observed: true, creatorPublicId: row.creatorPublicId, rank: row.rank,
        projectsLaunched: row.projectsLaunched, holderGrowth: row.holderGrowth, moderationStatus: "no-active-restriction" };
    }),
  };
}

export function createRankingHandler(keys: KeyStore | undefined, options: RankingOptions | undefined,
  consumeWindow: ConsumeRouteWindow, clock: () => number) {
  const configured = options?.synthetic === true && typeof options.bind === "function";
  const bind = configured ? options.bind.bind(options) : null;
  const paper = configured && options.paper instanceof SyntheticPaperLeaderboard ? options.paper : null;
  const creator = configured && typeof options.creator === "function" ? options.creator.bind(options) : null;

  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number, requestId: string): Promise<LaunchpadResponse> => {
    const authorization = req.headersDistinct?.authorization;
    const parsed = authorization?.length === 1 ? parseAuthorization(authorization[0]) : null;
    const verify = (at: number) => parsed?.ok ? keys?.verify(parsed.key, { now: at, requiredScope: "read" }) : undefined;
    const verified = verify(now);
    const isPaper = match.route.path === "/v1/paper/leaderboard";
    const enabled = bind !== null && (isPaper ? paper !== null : creator !== null);
    let principal: string | null = null;
    let bindingFailed = false;
    if (enabled && verified?.ok) {
      try { principal = principalId(bind(verified.key.id)); }
      catch { bindingFailed = true; }
    }
    const quota = consumeWindow(match, principal !== null ? principalSubject(principal) :
      verified?.ok ? keySubject(verified.key.id) : null, now, req);
    const headers = { ...rateLimitHeaders(quota), ...noStore };
    const reply = (status: number, body: unknown): LaunchpadResponse => ({
      status, body, headers: status === 401 ? { ...headers, "WWW-Authenticate": "Bearer" } : headers,
    });
    const error = (status: number, code: ErrorCode, message: string) => reply(status, apiError(code, message, requestId));
    const unauthorized = () => error(401, "unauthorized", translate("error.ranking-read-credential-missing-or-invalid"));
    const forbidden = () => error(403, "unauthorized", translate("error.ranking-read-grant-required"));
    if (isExhausted(quota)) return error(429, "rate_limited", translate("error.ranking-read-rate-limit-exceeded"));
    if (!verified?.ok) return verified?.reason === "insufficient-scope" ? forbidden() : unauthorized();
    if (!enabled) return error(501, "not_implemented", translate("error.synthetic-ranking-service-is-not-enabled"));
    if (bindingFailed) return reply(500, mapRequestError("internal", requestId).body);
    if (principal === null || match.route.rankingScope !== "read") return forbidden();

    try {
      if (match.invalidParams || match.route.method !== "GET" ||
          (match.route.path !== "/v1/creators/rankings" && !isPaper) ||
          req.headersDistinct?.["idempotency-key"] !== undefined) return badInput();
      try { decodeURIComponent(url.search); } catch { return badInput(); }
      checkKeys(url, isPaper ? ["period"] : []);
      const period = isPaper ? periodValue(url.searchParams.get("period")) : null;
      const { hasBody } = await readBody(req);
      if (hasBody) return badInput();
      const currentAt = clock();
      const current = verify(currentAt);
      if (!current?.ok) return current?.reason === "insufficient-scope" ? forbidden() : unauthorized();
      if (current.key.id !== verified.key.id) return unauthorized();
      if (principalId(bind(current.key.id)) !== principal) return forbidden();
      // TODO(frontier: F14): privacy/publication and approved paper
      // competition rules remain unassigned, independent of the read grant.
      requireReconCompliance("publication");
      const nowMs = Math.floor(currentAt * 1000);
      if (!integer(nowMs)) throw new Error("invalid synthetic ranking clock");
      if (period !== null && paper !== null)
        return reply(200, paperDto(paper.list(period, nowMs), period, nowMs));
      if (creator !== null) return reply(200, creatorDto(creatorRankings(creator()), nowMs));
      return badInput();
    } catch (cause) {
      if (cause instanceof CompliancePendingError) return error(501, cause.code, translate("error.compliance-approval-pending"));
      const mapped = mapRequestError(cause instanceof LaunchpadInputError ? cause.code : "internal", requestId);
      return reply(mapped.status, mapped.body);
    }
  };
}
