import { translate } from "@bark/i18n";
import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import {
  apiError, decodeCursor, isExhausted, mapRequestError, paginate, rateLimitHeaders,
  type ErrorCode, type NotificationAcknowledgement, type NotificationInboxItem, type NotificationInboxPage, type RouteMatch,
} from "@bark/api";
import { parseAuthorization, type KeyStore } from "@bark/auth";
import { NotificationEngine, notificationCategoryAllows, notificationReadView, type LabelledNotification } from "@bark/notify";
import { principalSubject, keySubject, type ConsumeRouteWindow } from "../../rate-limit.js";
import { readBody } from "../launchpad/body.js";
import type { LaunchpadResponse } from "../launchpad/http.js";
import { LaunchpadInputError } from "../launchpad/ports.js";
import { checkKeys } from "../launchpad/read.js";

/** Trusted host-only assignment. A read credential never implies a write grant. */
export interface NotificationPrincipalBinding {
  readonly userId: string;
  readonly canWrite: boolean;
}

/** No service or user binding is inferred from the legacy key store. */
export interface NotificationOptions {
  readonly synthetic: true;
  readonly backend: NotificationEngine;
  readonly bind: (credentialId: string) => NotificationPrincipalBinding | null;
}

function userIdentifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value);
}

/** Cursors are scoped positions, not authorization; omit the host's raw principal identifier. */
function inboxScope(userId: string): string {
  return "notifications:inbox:" + createHash("sha256").update(userId, "utf8").digest("hex");
}

function wireItem({ item, read }: LabelledNotification): NotificationInboxItem {
  return {
    synthetic: true, id: item.id, category: item.category, title: item.title, body: item.body,
    href: item.href, createdAt: item.createdAt, acknowledgedAt: item.acknowledgedAt, read,
    ...(item.alert === undefined ? {} : { alert: item.alert }),
  };
}

export function createNotificationHandler(keys: KeyStore | undefined, options: NotificationOptions | undefined,
  consumeWindow: ConsumeRouteWindow, clock: () => number) {
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number, requestId: string): Promise<LaunchpadResponse> => {
    const authorization = req.headersDistinct?.authorization;
    const parsed = authorization?.length === 1 ? parseAuthorization(authorization[0]) : null;
    const verify = (at: number) => parsed?.ok ? keys?.verify(parsed.key, { now: at, requiredScope: "read" }) : undefined;
    const verified = verify(now);
    let bindingFailed = false;
    let userId: string | null = null;
    let canWrite = false;
    // TODO(frontier: F14): Q05 real-purpose private inbox access, retention and identity policy.
    const configured = options?.synthetic === true && options.backend instanceof NotificationEngine;
    if (verified?.ok && configured) {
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
    const headers = { ...rateLimitHeaders(quota), "cache-control": "no-store" };
    const reply = (status: number, body: unknown): LaunchpadResponse => ({
      status, body, headers: status === 401 ? { ...headers, "WWW-Authenticate": "Bearer" } : headers,
    });
    const error = (status: number, code: ErrorCode, message: string) => reply(status, apiError(code, message, requestId));
    const forbidden = () => error(403, "unauthorized", translate("error.notification-grant-or-access-required"));
    const unauthorized = () => error(401, "unauthorized", translate("error.notification-read-credential-missing-or-invalid"));
    if (isExhausted(quota)) return error(429, "rate_limited", translate("error.notification-rate-limit-exceeded"));
    if (!verified?.ok) return verified?.reason === "insufficient-scope" ? forbidden() : unauthorized();
    if (!configured) return error(501, "not_implemented", translate("error.synthetic-notification-service-is-not-configured"));
    if (bindingFailed) return reply(500, mapRequestError("internal", requestId).body);
    const write = match.route.notifyScope === "read+social-write";
    if (userId === null || (write && !canWrite)) return forbidden();
    try {
      if (match.invalidParams) throw new LaunchpadInputError("bad_request", "invalid identifier");
      if (write && req.headersDistinct?.["idempotency-key"] !== undefined)
        throw new LaunchpadInputError("bad_request", "unexpected retry key");
      if (write && !/^[0-9a-f]{64}$/.test(match.params.notificationId ?? ""))
        throw new LaunchpadInputError("bad_request", "invalid identifier");
      try { decodeURIComponent(url.search); } catch { throw new LaunchpadInputError("bad_request", "invalid query"); }
      if (!write && url.searchParams.getAll("cursor").length > 1)
        throw new LaunchpadInputError("invalid_cursor", "invalid cursor");
      checkKeys(url, write ? [] : ["limit", "cursor"]);
      const limitText = url.searchParams.get("limit");
      if (limitText !== null && (!/^[1-9][0-9]{0,2}$/.test(limitText) || Number(limitText) > 200))
        throw new LaunchpadInputError("bad_request", "invalid limit");
      const scope = inboxScope(userId);
      const cursor = url.searchParams.get("cursor") ?? undefined;
      if (cursor !== undefined && decodeCursor(cursor, scope) === null)
        throw new LaunchpadInputError("invalid_cursor", "invalid cursor");
      // Acknowledgement is bodyless, keyed by the owned notification. No arbitrary
      // author, recipient, text, delivery settings or write timestamp is accepted.
      if ((await readBody(req)).hasBody) throw new LaunchpadInputError("bad_request", "unexpected body");

      const currentAt = clock();
      const currentKey = verify(currentAt);
      if (!currentKey?.ok || currentKey.key.id !== verified.key.id) return unauthorized();
      const current = options.bind(currentKey.key.id);
      if (current?.userId !== userId || (write && current.canWrite !== true)) return forbidden();

      if (!write) {
        // Retained copy is subject to the current publication guard before
        // counting, paging and serialization, independent of its earlier visibility.
        const inbox = options.backend.readNotifications(userId, Math.floor(currentAt));
        const { coverage, unread, items } = notificationReadView(
          inbox.items.filter(({ item }) => notificationCategoryAllows(item.category)), inbox.coverage);
        const page: NotificationInboxPage = { synthetic: true, coverage, unread,
          ...paginate(items.map(wireItem), limitText === null ? 50 : Number(limitText), cursor, scope) };
        return reply(200, page);
      }
      // A receipt must not restore or acknowledge a withdrawn publication.
      // Keep unavailable and refused inbox rows indistinguishable.
      const id = match.params.notificationId!;
      const visible = options.backend.listInbox(userId, Math.floor(currentAt))
        .some(item => item.id === id && notificationCategoryAllows(item.category));
      if (!visible) return error(404, "not_found", translate("error.notification-not-available"));
      const item = options.backend.ackInbox(userId, id, Math.floor(currentAt));
      if (item === undefined || !notificationCategoryAllows(item.category)) return error(404, "not_found", translate("error.notification-not-available"));
      if (item.acknowledgedAt === null) return reply(500, mapRequestError("internal", requestId).body);
      const result: NotificationAcknowledgement = {
        synthetic: true, acknowledged: true, id: item.id, acknowledgedAt: item.acknowledgedAt,
      };
      return reply(200, result);
    } catch (cause) {
      const mapped = mapRequestError(cause instanceof LaunchpadInputError ? cause.code : "internal", requestId);
      return reply(mapped.status, mapped.body);
    }
  };
}
