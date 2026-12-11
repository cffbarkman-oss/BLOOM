import { translate } from "@bark/i18n";
import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import {
  apiError, decodeCursor, isExhausted, mapRequestError, paginate, rateLimitHeaders,
  type ErrorCode, type ModerationCaseDto, type ModerationCasePage, type ModerationDecisionInput,
  type ModerationReportInput, type ModerationAppealReviewInput, type RouteMatch,
} from "@bark/api";
import { parseAuthorization, type KeyStore } from "@bark/auth";
import {
  MODERATION_GROUNDS, POLICY_AREAS, ModerationWorkspaceError, SocialBackend,
  type CommunityIdentity, type ModerationCase, type RoleGrant,
} from "@bark/community";
import { principalSubject, keySubject, type ConsumeRouteWindow } from "../../rate-limit.js";
import { readBody } from "../launchpad/body.js";
import type { LaunchpadResponse } from "../launchpad/http.js";
import { LaunchpadInputError } from "../launchpad/ports.js";
import { checkKeys } from "../launchpad/read.js";

/** Host-only stable principal, independent of credential rotation. No caller roles. */
export interface ModerationPrincipalBinding {
  readonly principalId: string;
  readonly canWrite: boolean;
  readonly roles: readonly RoleGrant[];
}
export interface ModerationOptions {
  readonly synthetic: true;
  readonly backend: SocialBackend;
  readonly bind: (credentialId: string) => ModerationPrincipalBinding | null;
}

function badInput(): never {
  throw new LaunchpadInputError("bad_request", "invalid moderation request");
}
function shape(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype ||
      Object.keys(value).length !== fields.length || !fields.every(key => Object.hasOwn(value, key))) return badInput();
  return value as Record<string, unknown>;
}
function string(value: unknown): string {
  return typeof value === "string" ? value : badInput();
}
function identifier(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(value)) return badInput();
  return value;
}
function choice<T extends string>(value: unknown, allowed: readonly T[]): T {
  return typeof value === "string" && allowed.includes(value as T) ? value as T : badInput();
}
function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(string) : badInput();
}
function reportInput(value: unknown): ModerationReportInput {
  const body = shape(value, ["target", "reasonCode", "policyArea", "severity", "evidenceRefs"]);
  const target = shape(body.target, ["kind", "id"]);
  return {
    target: { kind: choice(target.kind, ["profile", "post", "token", "launch"]), id: identifier(target.id) },
    reasonCode: choice(body.reasonCode, MODERATION_GROUNDS),
    policyArea: choice(body.policyArea, POLICY_AREAS),
    severity: choice(body.severity, ["low", "medium", "high"]), evidenceRefs: strings(body.evidenceRefs),
  };
}
function decisionInput(value: unknown): ModerationDecisionInput {
  const body = shape(value, ["action", "reason"]);
  return { action: choice(body.action, ["hide", "label", "restrict-posting", "remove-from-listing", "escalated"]), reason: string(body.reason) };
}
function reviewInput(value: unknown): ModerationAppealReviewInput {
  const body = shape(value, ["outcome", "reason"]);
  return { outcome: choice(body.outcome, ["upheld", "overturned"]), reason: string(body.reason) };
}
function globalRole(binding: ModerationPrincipalBinding, role: "bark-moderator" | "independent-reviewer"): boolean {
  return binding.roles.some(grant => grant.role === role && !("projectId" in grant));
}
function bound(binding: ModerationPrincipalBinding | null): binding is ModerationPrincipalBinding {
  return binding !== null && typeof binding === "object" &&
    typeof binding.principalId === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(binding.principalId) &&
    Array.isArray(binding.roles) && binding.roles.every(role => role !== null && typeof role === "object");
}

/** Explicit output allowlist: private evidence references, reporter identity,
 * audit hashes and affected-owner lookups never become HTTP response fields. */
function wireCase(row: ModerationCase): ModerationCaseDto {
  const r = row.report;
  const d = row.decision;
  const a = row.appeal;
  const review = a?.review;
  return {
    synthetic: true,
    report: { id: r.id, target: { kind: r.target.kind, id: r.target.id }, reasonCode: r.reasonCode,
      policyArea: r.policyArea, severity: r.severity, createdAt: r.createdAt, dueAt: r.dueAt, evidenceCount: r.evidenceCount },
    status: row.status, overdue: row.overdue,
    decision: d === null ? null : { id: d.id, reportId: d.reportId, action: d.action, policyVersion: d.policyVersion,
      reviewerId: d.reviewerId, reason: d.reason, createdAt: d.createdAt },
    appeal: a === null ? null : { id: a.id, reportId: a.reportId, reason: a.reason, createdAt: a.createdAt,
      review: !review ? null : { id: review.id, reviewerId: review.reviewerId, outcome: review.outcome,
        reason: review.reason, createdAt: review.createdAt } },
  };
}

const noStore = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

export function createModerationHandler(keys: KeyStore | undefined, options: ModerationOptions | undefined,
  consumeWindow: ConsumeRouteWindow, clock: () => number) {
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number, requestId: string): Promise<LaunchpadResponse> => {
    const authorization = req.headersDistinct?.authorization;
    const parsed = authorization?.length === 1 ? parseAuthorization(authorization[0]) : null;
    const verify = (at: number) => parsed?.ok ? keys?.verify(parsed.key, { now: at, requiredScope: "read" }) : undefined;
    const verified = verify(now);
    const configured = options?.synthetic === true && options.backend instanceof SocialBackend && options.backend.workspace !== undefined;
    const workspace = configured ? options.backend.workspace : undefined;
    let binding: ModerationPrincipalBinding | null = null;
    let bindingFailed = false;
    if (configured && verified?.ok) {
      try {
        const found = options.bind(verified.key.id);
        if (found !== null && !bound(found)) bindingFailed = true;
        else if (found) binding = structuredClone(found);
      } catch { bindingFailed = true; }
    }
    const principal = binding !== null ? principalSubject(binding.principalId) :
      verified?.ok ? keySubject(verified.key.id) : null;
    const quota = consumeWindow(match, principal, now, req);
    const headers = { ...rateLimitHeaders(quota), ...noStore };
    const reply = (status: number, body: unknown): LaunchpadResponse => ({
      status, body, headers: status === 401 ? { ...headers, "WWW-Authenticate": "Bearer" } : headers,
    });
    const error = (status: number, code: ErrorCode, message: string) => reply(status, apiError(code, message, requestId));
    const unauthorized = () => error(401, "unauthorized", translate("error.moderation-read-credential-missing-or-invalid"));
    const forbidden = () => error(403, "unauthorized", translate("error.moderation-grant-or-access-required"));
    if (isExhausted(quota)) return error(429, "rate_limited", translate("error.moderation-rate-limit-exceeded"));
    if (!verified?.ok) return verified?.reason === "insufficient-scope" ? forbidden() : unauthorized();
    if (!configured || !workspace) return error(501, "not_implemented", translate("error.synthetic-moderation-service-is-not-enabled"));
    if (bindingFailed) return reply(500, mapRequestError("internal", requestId).body);
    const write = match.route.method === "POST";
    const allowed = (value: ModerationPrincipalBinding | null, scopes: readonly string[]): value is ModerationPrincipalBinding => {
      if (!bound(value) || (write && value.canWrite !== true)) return false;
      const staff = scopes.includes("admin") || globalRole(value, "bark-moderator");
      switch (match.route.moderationScope) {
        case "read+moderation-queue": return staff || globalRole(value, "independent-reviewer");
        case "read+moderation-staff": return staff;
        case "read+moderation-decision": return globalRole(value, "bark-moderator");
        case "read+appeal-review": return !staff && globalRole(value, "independent-reviewer") &&
          value.roles.every(grant => grant.role === "independent-reviewer" && !("projectId" in grant));
        case "read+reporter-write":
        case "read+moderation-own": return true;
        default: return false;
      }
    };
    if (!allowed(binding, verified.key.scopes)) return forbidden();

    try {
      if (match.invalidParams) return badInput();
      const path = match.route.path;
      const queue = path === "/v1/moderation/queue";
      const own = path === "/v1/moderation/cases";
      const sweep = path === "/v1/moderation/escalate-overdue";
      const reportId = match.params.reportId === undefined ? undefined : identifier(match.params.reportId);
      const keyValues = req.headersDistinct?.["idempotency-key"];
      const retryKey = keyValues?.[0];
      if (match.route.idempotencyRequired) {
        if (keyValues?.length !== 1 || retryKey === undefined || !/^[!-~]{1,128}$/.test(retryKey) || retryKey.includes(",")) return badInput();
      } else if (keyValues !== undefined) return badInput();
      try { decodeURIComponent(url.search); } catch { return badInput(); }
      if (!write && url.searchParams.getAll("cursor").length > 1)
        throw new LaunchpadInputError("invalid_cursor", "invalid cursor");
      checkKeys(url, queue ? ["policyArea", "severity", "limit", "cursor"] : own ? ["limit", "cursor"] : []);
      const limitText = url.searchParams.get("limit");
      if (limitText !== null && (!/^[1-9][0-9]{0,2}$/.test(limitText) || Number(limitText) > 200)) return badInput();
      const areaText = url.searchParams.get("policyArea");
      const area = areaText === null ? null : choice(areaText, POLICY_AREAS);
      const severityText = url.searchParams.get("severity");
      const severity = severityText === null ? undefined : choice(severityText, ["low", "medium", "high"]);
      const cursor = url.searchParams.get("cursor") ?? undefined;
      const scope = createHash("sha256").update(JSON.stringify(["moderation", binding.principalId, path, area, severity ?? null])).digest("hex");

      const { body, hasBody } = await readBody(req);
      if ((write && !sweep) !== hasBody) return badInput();
      const currentKey = verify(clock());
      if (!currentKey?.ok) return currentKey?.reason === "insufficient-scope" ? forbidden() : unauthorized();
      if (currentKey.key.id !== verified.key.id) return unauthorized();
      const current = options.bind(currentKey.key.id);
      if (!allowed(current, currentKey.key.scopes) || current.principalId !== binding.principalId) return forbidden();
      const identity: CommunityIdentity = {
        credential: { id: currentKey.key.id, scopes: [...currentKey.key.scopes] }, principalId: current.principalId,
        chatProjects: [], roles: structuredClone(current.roles),
      };

      if (queue || own) {
        if (cursor !== undefined && decodeCursor(cursor, scope) === null)
          throw new LaunchpadInputError("invalid_cursor", "invalid cursor");
        const rows = queue ? workspace.queue(identity, { ...(area === null ? {} : { policyArea: area }),
          ...(severity === undefined ? {} : { severity }) }) : workspace.cases(identity);
        const page = paginate(rows.map(row => ({ id: row.report.id, row: wireCase(row) })), limitText === null ? 50 : Number(limitText), cursor, scope);
        const result: ModerationCasePage = { synthetic: true, items: page.items.map(row => row.row),
          ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }) };
        return reply(200, result);
      }
      if (sweep) {
        workspace.escalateOverdue(identity);
        return reply(200, { synthetic: true, recorded: true });
      }

      // A principal-scoped retry key is shared by all workspace mutations;
      // compare the event payload in the journal rather than retaining response data.
      const id = createHash("sha256").update(JSON.stringify(["moderation-workspace", identity.principalId, retryKey!])).digest("hex");
      switch (path) {
        case "/v1/moderation/reports": {
          const result = workspace.report(identity, { id, ...reportInput(body) });
          return reply(200, { synthetic: true, id: result.id });
        }
        case "/v1/moderation/reports/:reportId/decision":
          return reply(200, wireCase(workspace.decide(identity, { reportId: reportId!, id, ...decisionInput(body) })));
        case "/v1/moderation/reports/:reportId/appeal": {
          const result = workspace.appeal(identity, { reportId: reportId!, id, reason: string(shape(body, ["reason"]).reason) });
          return reply(200, { synthetic: true, id: result.id });
        }
        case "/v1/moderation/reports/:reportId/appeal-decision":
          return reply(200, wireCase(workspace.reviewAppeal(identity, { reportId: reportId!, id, ...reviewInput(body) })));
        default: return badInput();
      }
    } catch (cause) {
      if (cause instanceof ModerationWorkspaceError) {
        if (cause.code === "denied") return forbidden();
        if (cause.code === "invalid") return error(400, "bad_request", translate("error.invalid-moderation-request"));
        if (cause.code === "conflict") return error(409, "idempotency-conflict", translate("error.moderation-retry-conflict"));
        if (cause.code === "unavailable") return error(501, "not_implemented", translate("error.moderation-action-unavailable"));
      }
      const mapped = mapRequestError(cause instanceof LaunchpadInputError ? cause.code : "internal", requestId);
      return reply(mapped.status, mapped.body);
    }
  };
}
