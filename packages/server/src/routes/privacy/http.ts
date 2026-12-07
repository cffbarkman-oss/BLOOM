import { translate } from "@bark/i18n";
import type { IncomingMessage } from "node:http";
import {
  apiError, isExhausted, mapRequestError, rateLimitHeaders, type ErrorCode,
  type PrivacyBundleDto, type PrivacyRequestDto, type PrivacyRequestInput, type RouteMatch,
} from "@bark/api";
import { parseAuthorization, type KeyStore } from "@bark/auth";
import { CompliancePendingError, requireReconCompliance, PrivacyRequests, type PrivacyRequestRecord } from "@bark/compliance";
import { principalSubject, keySubject, type ConsumeRouteWindow } from "../../rate-limit.js";
import { readBody } from "../launchpad/body.js";
import type { LaunchpadResponse } from "../launchpad/http.js";
import { LaunchpadInputError } from "../launchpad/ports.js";
import { checkKeys } from "../launchpad/read.js";

/** Host-bound rights principals must be explicitly designated; API keys are not subject IDs.
 * A privacy reviewer can observe metadata only, and needs a separate grant to execute a job. */
export type PrivacyPrincipalBinding =
  | { readonly role: "owner"; readonly principalId: string; readonly canWrite: boolean }
  | { readonly role: "reviewer"; readonly principalId: string; readonly canRun: boolean };

export interface PrivacyOptions {
  readonly synthetic: true;
  readonly backend: PrivacyRequests;
  readonly bind: (credentialId: string) => PrivacyPrincipalBinding | null;
}

const noStore = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(value);
}
function badInput(): never {
  throw new LaunchpadInputError("bad_request", "invalid privacy request");
}
function bound(value: PrivacyPrincipalBinding | null): PrivacyPrincipalBinding | null {
  if (value === null || typeof value !== "object" || !identifier(value.principalId)) return null;
  if (value.role === "owner" && typeof value.canWrite === "boolean")
    return { role: value.role, principalId: value.principalId, canWrite: value.canWrite };
  if (value.role === "reviewer" && typeof value.canRun === "boolean")
    return { role: value.role, principalId: value.principalId, canRun: value.canRun };
  return null;
}
function createInput(body: unknown): PrivacyRequestInput {
  if (body === null || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).length !== 1 || !Object.hasOwn(body, "kind")) return badInput();
  const kind = (body as Record<string, unknown>).kind;
  if (kind !== "export" && kind !== "delete") return badInput();
  return { kind };
}
function exactTime(value: number): bigint {
  const seconds = Math.floor(value);
  if (!Number.isSafeInteger(seconds) || seconds < 0) throw new Error("Invalid privacy clock");
  return BigInt(seconds);
}

/** Status transport is intentionally minimized, including on the staff route.
 * Request IDs are opaque locators, never credentials; no subject or source data
 * is present in the DTO. Store progress reasons are closed domain codes. */
function wireRequest(row: PrivacyRequestRecord, expectedId?: string, owner?: string): PrivacyRequestDto {
  if (row.synthetic !== true || !identifier(row.id) ||
      (expectedId !== undefined && row.id !== expectedId) ||
      (owner !== undefined && row.subject !== owner)) throw new Error("Mismatched privacy request");
  return { synthetic: true, id: row.id, kind: row.kind, status: row.status,
    createdAt: row.createdAt.toString(), updatedAt: row.updatedAt.toString(),
    stores: row.stores.map(entry => ({ storeId: entry.storeId, status: entry.status,
      ...(entry.reason === undefined ? {} : { reason: entry.reason }) })) };
}

export function createPrivacyHandler(keys: KeyStore | undefined, options: PrivacyOptions | undefined,
  consumeWindow: ConsumeRouteWindow, clock: () => number) {
  const configured = options?.synthetic === true && options.backend instanceof PrivacyRequests &&
    options.backend.synthetic === true && typeof options.bind === "function"
    ? { backend: options.backend, bind: options.bind.bind(options) } : null;
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number, requestId: string): Promise<LaunchpadResponse> => {
    const scope = match.route.privacyScope;
    const admin = scope === "admin+privacy-review" || scope === "admin+privacy-run";
    const authorization = req.headersDistinct?.authorization;
    const parsed = authorization?.length === 1 ? parseAuthorization(authorization[0]) : null;
    const verify = (at: number) => parsed?.ok
      ? keys?.verify(parsed.key, { now: at, requiredScope: admin ? "admin" : "read" }) : undefined;
    const verified = verify(now);
    let actor: PrivacyPrincipalBinding | null = null;
    let bindingFailed = false;
    if (configured && verified?.ok) {
      try { actor = bound(configured.bind(verified.key.id)); }
      catch { bindingFailed = true; }
    }
    const identity = actor ? principalSubject(actor.principalId) :
      verified?.ok ? keySubject(verified.key.id) : null;
    const quota = consumeWindow(match, identity, now, req);
    const headers = { ...rateLimitHeaders(quota), ...noStore };
    const reply = (status: number, body: unknown): LaunchpadResponse => ({
      status, body, headers: status === 401 ? { ...headers, "WWW-Authenticate": "Bearer" } : headers,
    });
    const error = (status: number, code: ErrorCode, message: string) => reply(status, apiError(code, message, requestId));
    const denied = () => error(403, "unauthorized", translate("error.privacy-grant-required"));
    const unauthorized = () => error(401, "unauthorized", translate("error.privacy-credential-missing-or-invalid"));
    const notFound = () => error(404, "not_found", translate("error.privacy-record-unavailable"));
    const allowed = (binding: PrivacyPrincipalBinding | null): binding is PrivacyPrincipalBinding => {
      switch (scope) {
        case "read+privacy-owner": return binding?.role === "owner";
        case "read+privacy-owner-write": return binding?.role === "owner" && binding.canWrite;
        case "admin+privacy-review": return binding?.role === "reviewer";
        case "admin+privacy-run": return binding?.role === "reviewer" && binding.canRun;
        default: return false;
      }
    };
    if (isExhausted(quota)) return error(429, "rate_limited", translate("error.privacy-rate-limit-exceeded"));
    if (!verified?.ok) return verified?.reason === "insufficient-scope" ? denied() : unauthorized();
    // TODO(frontier: F14): real identity assurance, approved Q05 rights/retention and restore qualification before enabling live requests.
    if (!configured) return error(501, "not_implemented", translate("error.synthetic-privacy-service-is-not-configured"));
    if (bindingFailed) return reply(500, mapRequestError("internal", requestId).body);
    if (!allowed(actor)) return denied();

    try {
      const { requestId: id } = match.params;
      if (match.invalidParams || (match.route.path.includes(":requestId") && !identifier(id))) return badInput();
      try { decodeURIComponent(url.search); } catch { return badInput(); }
      checkKeys(url, []);
      // Active requests coalesce in the backend; no arbitrary retry key or caller-supplied identity.
      if (req.headersDistinct?.["idempotency-key"] !== undefined) return badInput();
      const { body, hasBody } = await readBody(req, true);
      const create = match.route.path === "/v1/privacy/requests";
      if (create !== hasBody) return badInput();
      const input = create ? createInput(body) : null;

      const at = clock();
      const currentKey = verify(at);
      if (!currentKey?.ok) return currentKey?.reason === "insufficient-scope" ? denied() : unauthorized();
      if (currentKey.key.id !== verified.key.id) return unauthorized();
      const current = bound(configured.bind(currentKey.key.id));
      if (!allowed(current) || current.role !== actor.role || current.principalId !== actor.principalId) return denied();
      const time = exactTime(at);
      const backend = configured.backend;
      switch (match.route.path) {
        case "/v1/privacy/requests":
          if (input === null || current.role !== "owner") return badInput();
          requireReconCompliance("privacy");
          return reply(200, wireRequest(backend.create(current.principalId, input.kind, time), undefined, current.principalId));
        case "/v1/privacy/requests/:requestId": {
          const record = backend.get(current.principalId, id!);
          return record === null ? notFound() : reply(200, wireRequest(record, id, current.principalId));
        }
        case "/v1/privacy/requests/:requestId/bundle": {
          requireReconCompliance("privacy");
          const record = backend.get(current.principalId, id!);
          if (record === null || record.kind !== "export" || record.status !== "complete") return notFound();
          wireRequest(record, id, current.principalId);
          const bundle: PrivacyBundleDto | null = backend.bundle(current.principalId, id!, time);
          if (bundle === null) return notFound();
          if (bundle.synthetic !== true || bundle.schemaVersion !== 1 || bundle.manifest.requestId !== id)
            throw new Error("Mismatched privacy bundle");
          // Only the backend's redacted, manifest-bound bundle is accepted here.
          return reply(200, bundle);
        }
        case "/v1/privacy/admin/requests/:requestId": {
          const record = backend.getAdmin(id!);
          return record === null ? notFound() : reply(200, wireRequest(record, id));
        }
        case "/v1/privacy/admin/requests/:requestId/run": {
          requireReconCompliance("privacy");
          const record = backend.run(id!, time);
          return record === null ? notFound() : reply(200, wireRequest(record, id));
        }
        default: return badInput();
      }
    } catch (cause) {
      // Never expose the input, subject, adapter errors or private record details.
      if (cause instanceof CompliancePendingError) return error(501, cause.code, translate("error.compliance-approval-pending"));
      const mapped = mapRequestError(cause instanceof LaunchpadInputError ? cause.code : "internal", requestId);
      return reply(mapped.status, mapped.body);
    }
  };
}
