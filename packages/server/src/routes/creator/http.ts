import { translate } from "@bark/i18n";
import { CompliancePendingError, requireReconCompliance } from "@bark/compliance";
import type { IncomingMessage } from "node:http";
import { apiError, isExhausted, mapRequestError, rateLimitHeaders, type ErrorCode, type RouteMatch,
  type CreatorDraftVersion, type CreatorMediaRecord, type CreatorLaunchRequest, type CreatorContentSnapshotDto,
  type CreatorAnnouncementSnapshot } from "@bark/api";
import { parseAuthorization, type KeyStore } from "@bark/auth";
import { AnnouncementScheduler, CreatorContent, CreatorContentError, type DraftVersion, type LaunchRequest,
  type MediaRecord } from "@bark/community";
import { principalSubject, keySubject, type ConsumeRouteWindow } from "../../rate-limit.js";
import { readBody } from "../launchpad/body.js";
import type { LaunchpadResponse } from "../launchpad/http.js";
import { LaunchpadInputError } from "../launchpad/ports.js";
import { checkKeys } from "../launchpad/read.js";

/** Host-only binding; a credential never grants project ownership on its own. */
export interface CreatorPrincipalBinding {
  readonly principalId: string;
  readonly canWrite: boolean;
}
export interface CreatorOptions {
  readonly synthetic: true;
  readonly content: CreatorContent;
  readonly announcements: AnnouncementScheduler;
  readonly bind: (credentialId: string) => CreatorPrincipalBinding | null;
}
function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(value);
}
function binding(value: CreatorPrincipalBinding | null, write: boolean): CreatorPrincipalBinding | null {
  if (value === null || typeof value !== "object" || !identifier(value.principalId) ||
      typeof value.canWrite !== "boolean" || (write && value.canWrite !== true)) return null;
  return { principalId: value.principalId, canWrite: value.canWrite };
}
function badInput(): never {
  throw new LaunchpadInputError("bad_request", "invalid creator content request");
}

/** Transport-owned projections; host-only bindings, internal retry keys and any
 * extra storage fields never become wire properties. Records remain synthetic. */
function draft(row: DraftVersion): CreatorDraftVersion {
  const { name, ticker, description, links, mediaIds } = row.metadata;
  return { synthetic: true as const, projectId: row.projectId, version: row.version, createdAt: row.createdAt,
    metadata: { name, ticker, description, links: links.map(link => ({ label: link.label, url: link.url })), mediaIds: [...mediaIds] },
    validation: { status: row.validation.status, policy: row.validation.policy, issues: row.validation.issues.map(issue => ({
      field: issue.field, code: issue.code, ...(issue.index === undefined ? {} : { index: issue.index }),
    })) } };
}
function media(row: MediaRecord): CreatorMediaRecord {
  return { synthetic: true as const, id: row.id, sha256: row.sha256, mimeType: row.mimeType, sizeBytes: row.sizeBytes };
}
function request(row: LaunchRequest): CreatorLaunchRequest {
  return { synthetic: true as const, id: row.id, projectId: row.projectId, draftVersion: row.draftVersion,
    createdAt: row.createdAt, status: row.status };
}
function snapshot(row: ReturnType<CreatorContent["read"]>): CreatorContentSnapshotDto {
  return { synthetic: true as const, projectId: row.projectId, drafts: row.drafts.map(draft),
    media: row.media.map(media), launchRequests: row.launchRequests.map(request) };
}
function announcement(row: ReturnType<AnnouncementScheduler["read"]>): CreatorAnnouncementSnapshot {
  return { synthetic: true as const, projectId: row.projectId, announcementId: row.announcementId,
    moderationTargetId: row.moderationTargetId, status: row.status, admission: row.admission,
    revisions: row.revisions.map(revision => ({ version: revision.version, createdAt: revision.createdAt,
      text: revision.text, publishAt: revision.publishAt })),
    publication: row.publication === null ? null : { version: row.publication.version, publishedAt: row.publication.publishedAt } };
}
const noStore = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

export function createCreatorHandler(keys: KeyStore | undefined, options: CreatorOptions | undefined,
  consumeWindow: ConsumeRouteWindow, clock: () => number) {
  const configured = options?.synthetic === true && options.content instanceof CreatorContent &&
    options.announcements instanceof AnnouncementScheduler && options.announcements.content === options.content &&
    typeof options.bind === "function"
    ? { content: options.content, announcements: options.announcements, bind: options.bind.bind(options) }
    : null;
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number, requestId: string): Promise<LaunchpadResponse> => {
    const authorization = req.headersDistinct?.authorization;
    const parsed = authorization?.length === 1 ? parseAuthorization(authorization[0]) : null;
    const verify = (at: number) => parsed?.ok ? keys?.verify(parsed.key, { now: at, requiredScope: "read" }) : undefined;
    const verified = verify(now);
    let bound: CreatorPrincipalBinding | null = null;
    let bindingFailed = false;
    if (configured && verified?.ok) {
      try { bound = binding(configured.bind(verified.key.id), false); }
      catch { bindingFailed = true; }
    }
    const principal = bound ? principalSubject(bound.principalId) :
      verified?.ok ? keySubject(verified.key.id) : null;
    const quota = consumeWindow(match, principal, now, req);
    const headers = { ...rateLimitHeaders(quota), ...noStore };
    const reply = (status: number, body: unknown): LaunchpadResponse => ({
      status, body, headers: status === 401 ? { ...headers, "WWW-Authenticate": "Bearer" } : headers,
    });
    const error = (status: number, code: ErrorCode, message: string) => reply(status, apiError(code, message, requestId));
    const unauthorized = () => error(401, "unauthorized", translate("error.creator-read-credential-missing-or-invalid"));
    const forbidden = () => error(403, "unauthorized", translate("error.creator-grant-or-project-access-required"));
    if (isExhausted(quota)) return error(429, "rate_limited", translate("error.creator-rate-limit-exceeded"));
    if (!verified?.ok) return verified?.reason === "insufficient-scope" ? forbidden() : unauthorized();
    if (!configured) return error(501, "not_implemented", translate("error.synthetic-creator-content-service-is-not-enabled"));
    if (bindingFailed) return reply(500, mapRequestError("internal", requestId).body);
    const write = match.route.method === "POST";
    if (!bound || match.route.creatorScope !== (write ? "read+creator-write" : "read+creator") ||
        (write && bound.canWrite !== true)) return forbidden();

    try {
      const { projectId, announcementId } = match.params;
      if (match.invalidParams || !identifier(projectId) ||
          (announcementId !== undefined && !identifier(announcementId))) return badInput();
      try { decodeURIComponent(url.search); } catch { return badInput(); }
      checkKeys(url, []);
      const retryKeys = req.headersDistinct?.["idempotency-key"];
      const retryKey = retryKeys?.[0];
      if (write) {
        if (retryKeys?.length !== 1 || retryKey === undefined || !/^[!-~]{1,128}$/.test(retryKey) || retryKey.includes(",")) return badInput();
      } else if (retryKeys !== undefined) return badInput();

      // No owner or role can be supplied by the JSON body. Domain methods validate
      // closed payloads and recheck current project ownership, including replays.
      const { body, hasBody } = await readBody(req, true);
      if (hasBody !== write) return badInput();
      const currentKey = verify(clock());
      if (!currentKey?.ok) return currentKey?.reason === "insufficient-scope" ? forbidden() : unauthorized();
      if (currentKey.key.id !== verified.key.id) return unauthorized();
      const current = binding(configured.bind(currentKey.key.id), write);
      if (!current || current.principalId !== bound.principalId) return forbidden();
      const owner = current.principalId;
      const { content, announcements } = configured;
      switch (match.route.path) {
        case "/v1/creator/projects/:projectId/content":
          return reply(200, snapshot(content.read(owner, projectId)));
        case "/v1/creator/projects/:projectId/drafts":
          return reply(200, draft(content.saveDraft(owner, projectId, retryKey!, body)));
        case "/v1/creator/projects/:projectId/media":
          return reply(200, media(content.addMedia(owner, projectId, retryKey!, body)));
        case "/v1/creator/projects/:projectId/submit":
          // A pending request is only a content-side record; no effect port exists.
          return reply(200, request(content.submit(owner, projectId, retryKey!, body)));
        case "/v1/creator/projects/:projectId/announcements/:announcementId":
          return reply(200, announcement(announcements.read(owner, projectId, announcementId!)));
        case "/v1/creator/projects/:projectId/announcements/:announcementId/revisions":
          return reply(200, announcement(announcements.save(owner, projectId, announcementId!, retryKey!, body)));
        case "/v1/creator/projects/:projectId/announcements/:announcementId/publish":
          // Recheck before the scheduler receives even an idempotent publish.
          content.assertOwner(owner, projectId);
          requireReconCompliance("publication");
          return reply(200, announcement(announcements.publish(owner, projectId, announcementId!, retryKey!, body)));
        default: return badInput();
      }
    } catch (cause) {
      if (cause instanceof CompliancePendingError) return error(501, cause.code, translate("error.compliance-approval-pending"));
      if (cause instanceof CreatorContentError) {
        if (cause.code === "denied") return forbidden();
        if (cause.code === "invalid") return error(400, "bad_request", translate("error.invalid-creator-content-request"));
        if (cause.code === "conflict") return error(409, "idempotency-conflict", translate("error.creator-content-revision-or-retry-conflict"));
        if (cause.code === "unavailable") return error(501, "not_implemented", translate("error.creator-content-action-unavailable"));
      }
      const mapped = mapRequestError(cause instanceof LaunchpadInputError ? cause.code : "internal", requestId);
      return reply(mapped.status, mapped.body);
    }
  };
}
