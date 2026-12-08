import { translate } from "@bark/i18n";
import type { IncomingMessage } from "node:http";
import {
  apiError, HELP_CONTENT_LOCALE_PATTERN, HELP_CONTENT_SLUG_PATTERN, isExhausted, mapRequestError,
  rateLimitHeaders, type ErrorCode, type HelpContentDeletedDto, type HelpContentDto, type HelpContentEditorialListDto,
  type HelpContentListDto, type HelpContentRevisionDto, type HelpContentSearchDto, type RouteDef, type RouteMatch,
} from "@bark/api";
import { parseAuthorization, type KeyStore } from "@bark/auth";
import { HelpContentError, HelpContentStore, type HelpContentActor, type HelpContentRevision } from "@bark/community";
import { CompliancePendingError, requireReconCompliance } from "@bark/compliance";
import { MAX_QUERY_LENGTH, searchHelpContent } from "@bark/search";
import { keySubject, principalSubject, type ConsumeRouteWindow } from "../../rate-limit.js";
import { readBody } from "../launchpad/body.js";
import type { LaunchpadResponse } from "../launchpad/http.js";
import { LaunchpadInputError } from "../launchpad/ports.js";
import { checkKeys } from "../launchpad/read.js";

/** The host, never the request, binds a current author, reviewer or reader. */
export interface HelpContentOptions {
  readonly synthetic: true;
  readonly backend: HelpContentStore;
  readonly bind: (credentialId: string) => HelpContentActor | null;
}

const base = "/v1/help-content";
const noStore = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
const slugPattern = new RegExp(HELP_CONTENT_SLUG_PATTERN);
const localePattern = new RegExp(HELP_CONTENT_LOCALE_PATTERN);
const principalPattern = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$(?![\s\S])/;

function snapshot(binding: HelpContentActor | null): HelpContentActor | null {
  if (!binding || typeof binding.id !== "string" || !principalPattern.test(binding.id) ||
      (binding.role !== "author" && binding.role !== "reviewer" && binding.role !== "reader")) return null;
  return { id: binding.id, role: binding.role };
}

function roleAllows(actor: HelpContentActor, scope: RouteDef["helpContentScope"]): boolean {
  switch (scope) {
    case "read+help-reader": return true;
    case "read+help-author": return actor.role === "author";
    case "read+help-reviewer": return actor.role === "reviewer";
    case "read+help-editor": return actor.role === "author" || actor.role === "reviewer";
    default: return false;
  }
}
function invalid(): never {
  throw new LaunchpadInputError("bad_request", "invalid help content request");
}
function closed(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).length !== fields.length || fields.some(field => !Object.hasOwn(value, field))) return invalid();
  return value as Record<string, unknown>;
}
function slugValue(value: unknown): string {
  if (typeof value !== "string" || value.length > 80 || !slugPattern.test(value)) return invalid();
  return value;
}
function localeValue(value: unknown): string {
  if (typeof value !== "string" || value.length > 12 || !localePattern.test(value)) return invalid();
  // Syntax alone permits aliases and structurally plausible invalid language tags.
  try { if (Intl.getCanonicalLocales(value)[0] !== value) return invalid(); } catch { return invalid(); }
  return value;
}
function textValue(value: unknown, max: number): string {
  if (typeof value !== "string" || value.length < 1 || value.length > max) return invalid();
  return value;
}
function expectedVersion(value: unknown): number {
  if (typeof value !== "number" || value < 1 || !Number.isSafeInteger(value)) return invalid();
  return value;
}
function readerView(actor: HelpContentActor): HelpContentActor { return { id: actor.id, role: "reader" }; }

/** Explicit projection keeps editorial IDs/history out of the reader response. */
function published(row: HelpContentRevision): HelpContentDto {
  if (row.synthetic !== true || row.status !== "published" || row.reviewerId === null || row.reviewerId === row.authorId)
    throw new Error("invalid published help revision");
  return { synthetic: true, slug: row.slug, locale: row.locale, kind: row.kind, title: row.title,
    body: row.body, version: row.version, status: "published" };
}
function editorial(row: HelpContentRevision): HelpContentRevisionDto {
  return { synthetic: true, slug: row.slug, locale: row.locale, kind: row.kind, title: row.title,
    body: row.body, version: row.version, status: row.status, authorId: row.authorId, reviewerId: row.reviewerId };
}
export function createHelpContentHandler(keys: KeyStore | undefined, options: HelpContentOptions | undefined,
  consumeWindow: ConsumeRouteWindow, clock: () => number) {
  const configured = options?.synthetic === true && options.backend instanceof HelpContentStore && typeof options.bind === "function";
  const backend = configured ? options.backend : null;
  const bind = configured ? options.bind.bind(options) : null;
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number, requestId: string): Promise<LaunchpadResponse> => {
    const auth = req.headersDistinct?.authorization;
    const parsed = auth?.length === 1 ? parseAuthorization(auth[0]) : null;
    const verify = (at: number) => parsed?.ok ? keys?.verify(parsed.key, { now: at, requiredScope: "read" }) : undefined;
    const verified = verify(now);
    let actor: HelpContentActor | null = null;
    let bindingFailed = false;
    if (bind !== null && verified?.ok) {
      try { actor = snapshot(bind(verified.key.id)); } catch { bindingFailed = true; }
    }
    const quota = consumeWindow(match, actor !== null ? principalSubject(actor.id) :
      verified?.ok ? keySubject(verified.key.id) : null, now, req);
    const headers = { ...rateLimitHeaders(quota), ...noStore };
    const reply = (status: number, body: unknown): LaunchpadResponse => ({
      status, body, headers: status === 401 ? { ...headers, "WWW-Authenticate": "Bearer" } : headers,
    });
    const error = (status: number, code: ErrorCode, message: string) => reply(status, apiError(code, message, requestId));
    const forbidden = () => error(403, "unauthorized", translate("error.help-content-role-or-access-required"));
    const unauthorized = () => error(401, "unauthorized", translate("error.help-content-read-credential-missing-or-invalid"));
    const missing = () => error(404, "not_found", translate("error.help-content-not-available"));
    if (isExhausted(quota)) return error(429, "rate_limited", translate("error.help-content-rate-limit-exceeded"));
    if (!verified?.ok) return verified?.reason === "insufficient-scope" ? forbidden() : unauthorized();
    if (backend === null || bind === null) return error(501, "not_implemented", translate("error.synthetic-help-content-service-is-not-configured"));
    if (bindingFailed) return reply(500, mapRequestError("internal", requestId).body);
    if (actor === null || !roleAllows(actor, match.route.helpContentScope)) return forbidden();

    try {
      if (match.invalidParams || req.headersDistinct?.["idempotency-key"] !== undefined) return invalid();
      try { decodeURIComponent(url.search); } catch { return invalid(); }
      const route = match.route.path;
      const write = match.route.method === "POST";
      checkKeys(url, write ? [] : route === base + "/search" ? ["locale", "q"] : ["locale"]);
      const { body, hasBody } = await readBody(req, true);
      if (write !== hasBody) return invalid();
      const current = verify(clock());
      if (!current?.ok) return current?.reason === "insufficient-scope" ? forbidden() : unauthorized();
      if (current.key.id !== verified.key.id) return unauthorized();
      const currentActor = snapshot(bind(current.key.id));
      if (currentActor === null || currentActor.id !== actor.id || currentActor.role !== actor.role ||
          !roleAllows(currentActor, match.route.helpContentScope)) return forbidden();

      // Q05: no approved help publication or editorial operating policy outside
      // the isolated synthetic workflow. Recheck after body ingestion, before
      // any lookup/effect, including retries and previously published rows.
      // TODO(frontier: F14): approved copy, audience, retention and review policy.
      requireReconCompliance("publication");

      if (!write) {
        const locale = localeValue(url.searchParams.get("locale"));
        switch (route) {
          case base: {
            const result: HelpContentListDto = { synthetic: true, items: backend.list(readerView(currentActor), locale).map(published) };
            return reply(200, result);
          }
          case base + "/search": {
            const q = textValue(url.searchParams.get("q"), MAX_QUERY_LENGTH);
            const result = searchHelpContent(backend, locale, q);
            const page: HelpContentSearchDto = { synthetic: true, items: result.items.map(published), total: result.total,
              suggestions: [...result.suggestions], rankingVersion: result.rankingVersion };
            return reply(200, page);
          }
          case base + "/:slug":
            return reply(200, published(backend.get(readerView(currentActor), { slug: slugValue(match.params.slug), locale })));
          case base + "/editor": {
            const result: HelpContentEditorialListDto = { synthetic: true, items: backend.list(currentActor, locale)
              .filter(row => currentActor.role === "reviewer" || row.authorId === currentActor.id).map(editorial) };
            return reply(200, result);
          }
          case base + "/editor/:slug": {
            const result: HelpContentEditorialListDto = { synthetic: true,
              items: backend.history(currentActor, { slug: slugValue(match.params.slug), locale }).map(editorial) };
            return reply(200, result);
          }
          default: return missing();
        }
      }

      if (route === base + "/create") {
        const data = closed(body, ["slug", "locale", "kind", "title", "body"]);
        if (data.kind !== "article" && data.kind !== "checklist") return invalid();
        const row = backend.create(currentActor, { slug: slugValue(data.slug), locale: localeValue(data.locale), kind: data.kind,
          title: textValue(data.title, 512), body: textValue(data.body, 4096) });
        return reply(200, editorial(row));
      }
      const slug = slugValue(match.params.slug);
      const update = route === base + "/:slug/update";
      const data = closed(body, update ? ["locale", "expectedVersion", "title", "body"] : ["locale", "expectedVersion"]);
      const key = { slug, locale: localeValue(data.locale) };
      const version = expectedVersion(data.expectedVersion);
      switch (route) {
        case base + "/:slug/update":
          return reply(200, editorial(backend.edit(currentActor, key, version, {
            title: textValue(data.title, 512), body: textValue(data.body, 4096),
          })));
        case base + "/:slug/review":
          return reply(200, editorial(backend.submit(currentActor, key, version)));
        case base + "/:slug/publish":
          return reply(200, editorial(backend.publish(currentActor, key, version)));
        case base + "/:slug/delete": {
          const row = backend.delete(currentActor, key, version);
          const result: HelpContentDeletedDto = { synthetic: true, deleted: true, slug: row.slug, locale: row.locale, version: row.version };
          return reply(200, result);
        }
        default: return missing();
      }
    } catch (cause) {
      if (cause instanceof CompliancePendingError) return error(501, "compliance-pending", translate("error.compliance-approval-pending"));
      if (cause instanceof HelpContentError) {
        if (cause.code === "conflict") return error(409, "idempotency-conflict", translate("error.help-content-version-or-state-conflict"));
        if (cause.code === "unauthorized") return forbidden();
        if (cause.code === "not_found") return missing();
        if (cause.code === "bad_request") return reply(400, mapRequestError("bad_request", requestId).body);
      }
      const mapped = mapRequestError(cause instanceof LaunchpadInputError ? cause.code :
        cause instanceof RangeError ? "bad_request" : "internal", requestId);
      return reply(mapped.status, mapped.body);
    }
  };
}
