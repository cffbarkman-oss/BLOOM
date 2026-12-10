import { translate } from "@bark/i18n";
import type { IncomingMessage } from "node:http";
import { apiError, isExhausted, mapRequestError, rateLimitHeaders, type ErrorCode, type RouteMatch,
  type SupportAssignment, type SupportAttachmentMetadata, type SupportAttachmentRecord,
  type SupportCaseExport, type SupportQueueSnapshot, type SupportRoutingSnapshot,
  type SupportSlaMetric, type SupportSlaReport } from "@bark/api";
import { parseAuthorization, type KeyStore } from "@bark/auth";
import { principalSubject, keySubject, type ConsumeRouteWindow } from "../../rate-limit.js";
import { readBody } from "../launchpad/body.js";
import type { LaunchpadResponse } from "../launchpad/http.js";
import { LaunchpadInputError } from "../launchpad/ports.js";
import { checkKeys } from "../launchpad/read.js";

/** Host-only, current principal/grants. Ordinary admin or trade keys do not confer these grants. */
export interface SupportPrincipalBinding {
  readonly principalId: string;
  readonly isAdmin: boolean;
  readonly canWrite: boolean;
}
interface SupportBoundPrincipal {
  readonly principalId: string;
  readonly role: "requester" | "admin";
}
/** Structural port: the server has no dependency on payment or case mutation APIs.
 * The configured support workspace independently checks requester ownership, admin scope,
 * synthetic provenance, version conflicts and attachment screening.
 */
export interface SupportService {
  readonly synthetic: true;
  exportCase(principal: SupportBoundPrincipal, caseId: string): SupportCaseExport;
  attach(principal: SupportBoundPrincipal, caseId: string, input: unknown): SupportAttachmentRecord;
  assign(principal: SupportBoundPrincipal, caseId: string, input: unknown): SupportRoutingSnapshot;
  queues(principal: SupportBoundPrincipal): SupportQueueSnapshot;
  sla(principal: SupportBoundPrincipal): SupportSlaReport;
}
export interface SupportOptions {
  readonly synthetic: true;
  readonly workspace: SupportService;
  readonly bind: (credentialId: string) => SupportPrincipalBinding | null;
}
const noStore = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(value);
}
function binding(value: SupportPrincipalBinding | null): SupportPrincipalBinding | null {
  if (!value || typeof value !== "object" || !identifier(value.principalId) ||
      typeof value.isAdmin !== "boolean" || typeof value.canWrite !== "boolean") return null;
  return { principalId: value.principalId, isAdmin: value.isAdmin, canWrite: value.canWrite };
}
function badInput(): never {
  throw new LaunchpadInputError("bad_request", "invalid support request");
}
function synthetic(row: { readonly synthetic: true }): void {
  if (row.synthetic !== true) throw new Error("Synthetic support record required");
}
/** Select only transport DTO fields; do not expose arbitrary extension fields on host objects. */
function assignment(row: SupportAssignment): SupportAssignment {
  if (row.state === "unavailable") return { state: "unavailable" };
  if (row.state !== "assigned" || !identifier(row.queueId)) throw new Error("Invalid assignment");
  return { state: "assigned", queueId: row.queueId };
}
function routing(row: SupportRoutingSnapshot): SupportRoutingSnapshot {
  synthetic(row);
  return { synthetic: true, caseId: row.caseId, category: row.category, language: row.language, version: row.version,
    assignment: assignment(row.assignment), history: row.history.map(event => {
      synthetic(event);
      return { synthetic: true, caseId: event.caseId, version: event.version, kind: event.kind, actorId: event.actorId,
        at: event.at, category: event.category, language: event.language, assignment: assignment(event.assignment),
        previous: event.previous === null ? null : assignment(event.previous) };
    }) };
}
function attachment(row: SupportAttachmentMetadata): SupportAttachmentMetadata {
  synthetic(row);
  return { synthetic: true, sha256: row.sha256, sizeBytes: row.sizeBytes, mimeType: row.mimeType };
}
function caseExport(row: SupportCaseExport, caseId: string, audience: SupportBoundPrincipal["role"]): SupportCaseExport {
  synthetic(row);
  if (row.caseId !== caseId || row.audience !== audience) throw new Error("Mismatched support export");
  return { synthetic: true, caseId, audience, category: row.category, status: row.status, openedAt: row.openedAt,
    updatedAt: row.updatedAt, financialImpact: row.financialImpact,
    history: row.history.map(event => ({ type: event.type, at: event.at, role: event.role })),
    attachments: row.attachments.map(attachment), retention: { basis: row.retention.basis, deletion: row.retention.deletion,
      state: row.retention.state, dueAt: row.retention.dueAt, evaluatedAt: row.retention.evaluatedAt } };
}
function queues(row: SupportQueueSnapshot): SupportQueueSnapshot {
  synthetic(row);
  return { synthetic: true, queues: row.queues.map(queue => ({ queueId: queue.queueId, cases: queue.cases.map(routing) })),
    unassigned: row.unassigned.map(routing) };
}
function metric(row: SupportSlaMetric): SupportSlaMetric {
  return { targetMs: row.targetMs, observedCount: row.observedCount, pendingCount: row.pendingCount,
    breachedCount: row.breachedCount, metCount: row.metCount, unavailableCount: row.unavailableCount,
    meanElapsedMs: row.meanElapsedMs };
}
function report(row: SupportSlaReport): SupportSlaReport {
  synthetic(row);
  return { synthetic: true, basis: row.basis, evaluatedAt: row.evaluatedAt, windowStart: row.windowStart, windowEnd: row.windowEnd,
    categories: row.categories.map(category => ({ category: category.category, caseCount: category.caseCount,
      firstResponse: metric(category.firstResponse), resolution: metric(category.resolution) })) };
}
export function createSupportHandler(keys: KeyStore | undefined, options: SupportOptions | undefined,
  consumeWindow: ConsumeRouteWindow, clock: () => number) {
  const configured = options?.synthetic === true && options.workspace?.synthetic === true &&
    ["exportCase", "attach", "assign", "queues", "sla"].every(key => typeof (options.workspace as unknown as Record<string, unknown>)[key] === "function") &&
    typeof options.bind === "function" ? { workspace: options.workspace, bind: options.bind.bind(options) } : null;
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number, requestId: string): Promise<LaunchpadResponse> => {
    const authorization = req.headersDistinct?.authorization;
    const parsed = authorization?.length === 1 ? parseAuthorization(authorization[0]) : null;
    const verify = (at: number) => parsed?.ok ? keys?.verify(parsed.key, { now: at, requiredScope: "read" }) : undefined;
    const verified = verify(now);
    let bound: SupportPrincipalBinding | null = null;
    let bindingFailed = false;
    if (configured && verified?.ok) {
      try { bound = binding(configured.bind(verified.key.id)); }
      catch { bindingFailed = true; }
    }
    const identity = bound ? principalSubject(bound.principalId) :
      verified?.ok ? keySubject(verified.key.id) : null;
    const quota = consumeWindow(match, identity, now, req);
    const headers = { ...rateLimitHeaders(quota), ...noStore };
    const reply = (status: number, body: unknown): LaunchpadResponse =>
      ({ status, body, headers: status === 401 ? { ...headers, "WWW-Authenticate": "Bearer" } : headers });
    const error = (status: number, code: ErrorCode, message: string) => reply(status, apiError(code, message, requestId));
    const unauthorized = () => error(401, "unauthorized", translate("error.support-read-credential-missing-or-invalid"));
    const denied = () => error(403, "unauthorized", translate("error.support-grant-or-case-access-required"));
    if (isExhausted(quota)) return error(429, "rate_limited", translate("error.support-rate-limit-exceeded"));
    if (!verified?.ok) return verified?.reason === "insufficient-scope" ? denied() : unauthorized();
    if (!configured) return error(501, "not_implemented", translate("error.synthetic-support-workspace-is-not-enabled"));
    if (bindingFailed) return reply(500, mapRequestError("internal", requestId).body);
    const write = match.route.method === "POST";
    const admin = match.route.supportScope === "read+support-admin" || match.route.supportScope === "read+support-admin-write";
    const allowed = (value: SupportPrincipalBinding | null): value is SupportPrincipalBinding =>
      value !== null && (!admin || value.isAdmin) && (!write || value.canWrite);
    if (!allowed(bound)) return denied();

    try {
      const { caseId } = match.params;
      if (match.invalidParams || (match.route.path.includes(":caseId") && !identifier(caseId))) return badInput();
      try { decodeURIComponent(url.search); } catch { return badInput(); }
      checkKeys(url, []);
      // Expected version gives a one-winner mutation; no retry-key promise is advertised.
      if (req.headersDistinct?.["idempotency-key"] !== undefined) return badInput();
      const { body, hasBody } = await readBody(req, true);
      if (hasBody !== write) return badInput();

      const currentKey = verify(clock());
      if (!currentKey?.ok) return currentKey?.reason === "insufficient-scope" ? denied() : unauthorized();
      if (currentKey.key.id !== verified.key.id) return unauthorized();
      const current = binding(configured.bind(currentKey.key.id));
      if (!allowed(current) || current.principalId !== bound.principalId) return denied();
      const principal = { principalId: current.principalId, role: admin ? "admin" : "requester" } as const;
      const workspace = configured.workspace;
      switch (match.route.path) {
        case "/v1/support/cases/:caseId/export":
        case "/v1/support/admin/cases/:caseId/export":
          return reply(200, caseExport(workspace.exportCase(principal, caseId!), caseId!, principal.role));
        case "/v1/support/cases/:caseId/attachments": {
          const row = workspace.attach(principal, caseId!, body);
          return reply(200, { ...attachment(row), version: row.version });
        }
        case "/v1/support/admin/cases/:caseId/assignment": {
          const row = workspace.assign(principal, caseId!, body);
          if (row.caseId !== caseId) throw new Error("Mismatched support routing record");
          return reply(200, routing(row));
        }
        case "/v1/support/admin/queues": return reply(200, queues(workspace.queues(principal)));
        case "/v1/support/admin/sla": return reply(200, report(workspace.sla(principal)));
        default: return badInput();
      }
    } catch (cause) {
      // Never reflect domain errors, input content, parser messages or causes.
      if (cause instanceof Error && cause.name === "SupportWorkspaceError" && "code" in cause) {
        if (cause.code === "denied") return denied();
        if (cause.code === "invalid") return error(400, "bad_request", translate("error.invalid-support-request"));
        if (cause.code === "conflict" && write) return error(409, "idempotency-conflict", translate("error.support-version-conflict"));
        if (cause.code === "unavailable") return error(501, "not_implemented", translate("error.support-action-unavailable"));
      }
      const mapped = mapRequestError(cause instanceof LaunchpadInputError ? cause.code : "internal", requestId);
      return reply(mapped.status, mapped.body);
    }
  };
}
