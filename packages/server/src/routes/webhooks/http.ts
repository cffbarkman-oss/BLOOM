import { translate } from "@bark/i18n";
import type { IncomingMessage } from "node:http";
import {
  apiError, isExhausted, mapRequestError, rateLimitHeaders, WEBHOOK_SUBSCRIPTION_ID_PATTERN,
  type ErrorCode, type RouteMatch, type WebhookCreatedDto, type WebhookDeletedDto,
  type WebhookDeliveryLogDto, type WebhookDeliveryLogsDto, type WebhookScopeDto,
  type WebhookSubscriptionDto, type WebhookSubscriptionInput, type WebhookSubscriptionListDto,
} from "@bark/api";
import { parseAuthorization, type KeyStore } from "@bark/auth";
import { CompliancePendingError, requireReconCompliance } from "@bark/compliance";
import { WebhookInputError, WebhookService, type DeliveryLog, type WebhookSubscription } from "@bark/webhooks";
import { keySubject, principalSubject, type ConsumeRouteWindow } from "../../rate-limit.js";
import { readBody } from "../launchpad/body.js";
import type { LaunchpadResponse } from "../launchpad/http.js";
import { LaunchpadInputError } from "../launchpad/ports.js";
import { checkKeys } from "../launchpad/read.js";

/** Host-only per-credential assignment: ordinary read does not imply webhook write. */
export interface WebhookPrincipalBinding {
  readonly ownerId: string;
  readonly canWrite: boolean;
}
export interface WebhookOptions {
  readonly synthetic: true;
  readonly backend: WebhookService;
  readonly bind: (credentialId: string) => WebhookPrincipalBinding | null;
}

const base = "/v1/webhooks/subscriptions";
const idPattern = new RegExp(WEBHOOK_SUBSCRIPTION_ID_PATTERN, "u");
const validOwner = (id: unknown): id is string =>
  typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(id);
const scopes: ReadonlySet<string> = new Set<WebhookScopeDto>(["project.observed", "listing.status.changed", "alert.fired"]);

function input(value: unknown): WebhookSubscriptionInput {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new LaunchpadInputError("bad_request", "invalid subscription input");
  const row = value as Record<string, unknown>;
  if (Object.keys(row).length !== 2 || !Object.hasOwn(row, "url") || !Object.hasOwn(row, "scopes") ||
      typeof row.url !== "string" || !Array.isArray(row.scopes) || row.scopes.length < 1 || row.scopes.length > scopes.size ||
      !row.scopes.every((scope: unknown) => typeof scope === "string" && scopes.has(scope)) ||
      new Set(row.scopes).size !== row.scopes.length)
    throw new LaunchpadInputError("bad_request", "invalid subscription input");
  return { url: row.url, scopes: row.scopes as WebhookScopeDto[] };
}

/** Explicit projections; internal secret digests, ownership, errors, payloads
 * and response content can never accidentally become part of the HTTP contract. */
function subscription(row: WebhookSubscription): WebhookSubscriptionDto {
  return { synthetic: true, id: row.id, url: row.url, scopes: [...row.scopes] };
}
function log(row: DeliveryLog): WebhookDeliveryLogDto {
  return { synthetic: true, deliveryId: row.deliveryId, eventId: row.eventId, kind: row.kind,
    attempt: row.attempt, at: row.at, outcome: row.outcome, ...(row.status === undefined ? {} : { status: row.status }) };
}

export function createWebhookHandler(keys: KeyStore | undefined, options: WebhookOptions | undefined,
  consumeWindow: ConsumeRouteWindow, clock: () => number) {
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number, requestId: string): Promise<LaunchpadResponse> => {
    const authorization = req.headersDistinct?.authorization;
    const parsed = authorization?.length === 1 ? parseAuthorization(authorization[0]) : null;
    const verify = (at: number) => parsed?.ok ? keys?.verify(parsed.key, { now: at, requiredScope: "read" }) : undefined;
    const verified = verify(now);
    const configured = options?.synthetic === true && options.backend instanceof WebhookService;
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
    const forbidden = () => error(403, "unauthorized", translate("error.webhook-grant-or-access-required"));
    const unauthorized = () => error(401, "unauthorized", translate("error.webhook-read-credential-missing-or-invalid"));
    const missing = () => error(404, "not_found", translate("error.webhook-subscription-not-available"));
    if (isExhausted(quota)) return error(429, "rate_limited", translate("error.webhook-rate-limit-exceeded"));
    if (!verified?.ok) return verified?.reason === "insufficient-scope" ? forbidden() : unauthorized();
    if (!configured) return error(501, "not_implemented", translate("error.synthetic-webhook-service-is-not-configured"));
    if (bindingFailed) return reply(500, mapRequestError("internal", requestId).body);
    const write = match.route.webhookScope === "read+webhook-write";
    if (ownerId === null || (write && !canWrite)) return forbidden();
    try {
      // TODO(frontier: F14) Q05: no approved outbound publication scope or
      // recipient authorization policy in non-test profiles.
      requireReconCompliance("publication");
      if (match.invalidParams || req.headersDistinct?.["idempotency-key"] !== undefined)
        throw new LaunchpadInputError("bad_request", "invalid webhook request");
      checkKeys(url, []);
      const route = match.route.path;
      const id = match.params.subscriptionId;
      if (route.includes(":subscriptionId") && (id === undefined || id.length !== 36 || !idPattern.test(id)))
        throw new LaunchpadInputError("bad_request", "invalid subscription identifier");
      const takesInput = route === base + "/create" || route === base + "/:subscriptionId/update";
      // Shared strict JSON reader: refuses duplicate names, malformed encoding
      // and secret-bearing wallet fields before selecting a port.
      const { body, hasBody } = await readBody(req, true);
      if (takesInput !== hasBody) throw new LaunchpadInputError("bad_request", "invalid webhook body");
      const data = takesInput ? input(body) : undefined;
      const currentKey = verify(clock());
      if (!currentKey?.ok || currentKey.key.id !== verified.key.id) return unauthorized();
      const current = options.bind(currentKey.key.id);
      if (current?.ownerId !== ownerId || (write && current.canWrite !== true)) return forbidden();
      // The host grant and test profile are current after the body await; no
      // event enqueue, delivery attempt or destination lookup occurs on HTTP.
      requireReconCompliance("publication");
      switch (route) {
        case base: {
          const result: WebhookSubscriptionListDto = { synthetic: true, items: options.backend.list(ownerId).map(subscription) };
          return reply(200, result);
        }
        case base + "/create": {
          const created = options.backend.create(ownerId, data!);
          const result: WebhookCreatedDto = { synthetic: true, subscription: subscription(created.subscription), secret: created.secret };
          return reply(200, result);
        }
        case base + "/:subscriptionId": {
          const row = options.backend.get(ownerId, id!);
          return row === null ? missing() : reply(200, subscription(row));
        }
        case base + "/:subscriptionId/update": {
          const row = options.backend.update(ownerId, id!, data!);
          return row === null ? missing() : reply(200, subscription(row));
        }
        case base + "/:subscriptionId/delete": {
          if (!options.backend.delete(ownerId, id!)) return missing();
          const result: WebhookDeletedDto = { synthetic: true, deleted: true, id: id! };
          return reply(200, result);
        }
        case base + "/:subscriptionId/deliveries": {
          const rows = options.backend.logs(ownerId, id!);
          if (rows === null) return missing();
          const result: WebhookDeliveryLogsDto = { synthetic: true, items: rows.map(log) };
          return reply(200, result);
        }
        default: return missing();
      }
    } catch (cause) {
      if (cause instanceof CompliancePendingError) return error(501, "compliance-pending", translate("error.compliance-approval-pending"));
      const mapped = mapRequestError(cause instanceof WebhookInputError ? "bad_request" :
        cause instanceof LaunchpadInputError ? cause.code : "internal", requestId);
      return reply(mapped.status, mapped.body);
    }
  };
}
