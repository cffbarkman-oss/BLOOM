import { translate } from "@bark/i18n";
import { CompliancePendingError, requireReconCompliance } from "@bark/compliance";
/** Scoped, synthetic-only read adapter. No write, quote-computation or provider port is accepted. */
import type { IncomingMessage } from "node:http";
import {
  apiError, buildActivity, buildClaims, buildDiscovery, buildLifecycle, buildProject, buildQuote, buildStudio,
  isExhausted, LAUNCHPAD_MODES, R1_DISCOVERY_CURSOR_SCOPE, mapRequestError, rateLimitHeaders,
  type ErrorCode, type LaunchpadMode, type RouteMatch, type R1Source, type DraftSource, type LifecycleSource, type ReceiptSource, type ClaimStatusSource,
} from "@bark/api";
import { parseAuthorization, type KeyStore } from "@bark/auth";
import { keySubject, type ConsumeRouteWindow } from "../../rate-limit.js";
import { readBody } from "../launchpad/body.js";
import type { LaunchpadResponse } from "../launchpad/http.js";
import type { IdentityProvider } from "../launchpad/identity.js";
import { LaunchpadInputError, type AccountContext, type LaunchpadPorts, type LaunchpadResult } from "../launchpad/ports.js";
import { checkKeys, discoveryQuery, pageQuery } from "../launchpad/read.js";
import { safeView } from "../launchpad/view.js";
import { readPeripheral, type R1PeripheralPorts } from "./peripheral.js";

export interface R1Options {
  /** Host attests the ports contain only synthetic fixture data, not real accounts or provider reads. */
  readonly synthetic: true;
  readonly identity: IdentityProvider;
  readonly ports: Pick<LaunchpadPorts, "readDraft" | "listDiscovery" | "readLifecycle" | "readClaimStatus" | "listReceipts">;
  readonly peripheral?: R1PeripheralPorts;
}

class RecordNotAvailable extends Error {}

/** Reuse the legacy read allowlist and beneficiary filter; never consume a non-synthetic record. */
function source<T>(result: LaunchpadResult, context: AccountContext, projectId?: string, cursorScope?: string): R1Source<T> | undefined {
  const record = result.record;
  if (record === null) return undefined;
  if (record.synthetic !== true || record.account.id !== context.account.id || record.account.mode !== context.account.mode ||
      (record.account.mode === "event" && (context.account.mode !== "event" || record.account.eventId !== context.account.eventId)))
    throw new RecordNotAvailable();
  if (result.kind === "draft" && result.record?.value.status === "observed" && result.record.value.value.id !== projectId)
    throw new RecordNotAvailable();
  // safeView is the existing controlled wire allowlist for these result kinds.
  return safeView(result, context, projectId, cursorScope) as R1Source<T>;
}

/** Optional panel failure must not hide independent observed configuration or receipts.
 * Reasons are deliberately omitted, including mismatched scope and provider exceptions.
 */
async function optionalPanel<T>(read: () => Promise<R1Source<T> | undefined>): Promise<R1Source<T> | undefined> {
  try { return await read(); }
  catch {
    return { synthetic: true, evidence: { state: "unavailable", value: null, source: null, observedAt: null, coverage: "unknown" } };
  }
}

export function createR1Handler(keys: KeyStore | undefined, options: R1Options | undefined, consumeWindow: ConsumeRouteWindow) {
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number, requestId: string): Promise<LaunchpadResponse> => {
    let mode: LaunchpadMode | undefined;
    const max = match.route.rateLimit.max;
    let headers = { ...rateLimitHeaders({ limit: max, remaining: max, resetAt: now + match.route.rateLimit.windowSeconds }), "cache-control": "no-store" };
    const reply = (status: number, body: unknown): LaunchpadResponse => ({ status, body, headers });
    const view = (body: object): LaunchpadResponse => reply(200, { ...body, synthetic: true });
    const error = (status: number, code: ErrorCode, message: string): LaunchpadResponse => ({
      ...reply(status, { ...(mode === undefined ? {} : { mode }), ...apiError(code, message, requestId) }),
      headers: status === 401 ? { ...headers, "WWW-Authenticate": "Bearer" } : headers,
    });
    try {
      const parsed = parseAuthorization(req.headers.authorization);
      const verified = parsed.ok ? keys?.verify(parsed.key, { now, requiredScope: "read" }) : undefined;
      const state = consumeWindow(match, verified?.ok ? keySubject(verified.key.id) : null, now, req);
      headers = { ...headers, ...rateLimitHeaders(state) };
      if (isExhausted(state)) return error(429, "rate_limited", translate("error.view-rate-limit-exceeded"));
      if (!verified?.ok) {
        return verified?.reason === "insufficient-scope"
          ? error(403, "unauthorized", translate("error.required-read-scope-is-missing"))
          : error(401, "unauthorized", translate("error.credential-missing-or-invalid"));
      }
      // TODO(frontier: F14): reviewed purpose/eligibility/transport gates before any real collection.
      // No implicit fallback to existing launchpad, market, wallet or generic legacy routes.
      if (options?.synthetic !== true) return error(501, "not_implemented", translate("error.synthetic-r1-service-not-configured"));
      const identity = options.identity.authenticate(req.headers.authorization, now);
      const account = identity?.account;
      if (!account || !identity || identity.principalId !== verified.key.id ||
          !LAUNCHPAD_MODES.includes(account.mode) || typeof account.id !== "string" || account.id.trim() === "" ||
          typeof identity.beneficiaryId !== "string" || identity.beneficiaryId.trim() === "" ||
          (account.mode === "event" && (typeof account.eventId !== "string" || account.eventId.trim() === "")))
        return error(401, "unauthorized", translate("error.account-binding-missing-or-invalid"));
      mode = account.mode;
      if (!identity.scopes.includes("launchpad:read")) return error(403, "unauthorized", translate("error.required-launchpad-scope-is-missing"));
      if (match.route.method !== "GET" || match.invalidParams ||
          (match.params.projectId !== undefined && match.params.projectId.trim() === ""))
        return error(400, "bad_request", translate("error.invalid-view-request"));
      if (url.searchParams.getAll("mode").length !== 1 || url.searchParams.get("mode") !== mode)
        return error(400, "mode-mismatch", translate("error.one-mode-matching-the-authenticated-account-is-required"));
      const context: AccountContext = {
        account: account.mode === "event" ? { mode: account.mode, id: account.id, eventId: account.eventId } : { mode: account.mode, id: account.id },
        beneficiaryId: identity.beneficiaryId,
      };
      if ((await readBody(req)).hasBody) throw new LaunchpadInputError("bad_request", "read routes do not accept bodies");
      const { ports, peripheral } = options;
      const path = match.route.path;
      if (path === R1_DISCOVERY_CURSOR_SCOPE) {
        const query = discoveryQuery(url, path);
        const record = await ports.listDiscovery(context, query);
        if (record?.value.status === "observed" && record.value.value.items.some(item => item.commitment !== query.commitment))
          throw new RecordNotAvailable();
        return view(buildDiscovery(mode, source({ kind: "discovery", record }, context, undefined, path), query.commitment));
      }
      const paged = path === "/v1/views/r1/activity/:projectId" || path === "/v1/views/r1/claims/:projectId";
      checkKeys(url, paged ? ["mode", "limit", "cursor"] : ["mode"]);
      const page = paged ? pageQuery(url, path) : undefined;
      if (path === "/v1/views/r1/account") return view(await readPeripheral(peripheral, context, identity.principalId, "R1-08"));
      if (path === "/v1/views/r1/support") return view(await readPeripheral(peripheral, context, identity.principalId, "R1-10"));
      const projectId = match.params.projectId;
      if (!projectId) throw new LaunchpadInputError("bad_request", "project is required");
      if (path === "/v1/views/r1/community/:projectId") {
        requireReconCompliance("publication");
        return view(await readPeripheral(peripheral, context, identity.principalId, "R1-09", projectId));
      }
      // R1-04 is a disabled review shell. No quote port or quote terms are read.
      if (path === "/v1/views/r1/quote-review/:projectId") return view(buildQuote(mode, true));

      const draft = async (): Promise<DraftSource | undefined> => {
        const record = await ports.readDraft(context, projectId);
        if (record === null) throw new RecordNotAvailable();
        return source({ kind: "draft", record }, context, projectId);
      };
      const lifecycle = async (): Promise<LifecycleSource | undefined> => source({ kind: "lifecycle", record: await ports.readLifecycle(context, projectId) }, context, projectId);
      const receipts = async (): Promise<ReceiptSource | undefined> => {
        if (!page) throw new Error("missing receipt page");
        return source({ kind: "receipts", record: await ports.listReceipts(context, projectId), page }, context, projectId, path);
      };
      switch (path) {
        case "/v1/views/r1/studio/:projectId": return view(buildStudio(mode, await draft()));
        case "/v1/views/r1/project/:projectId": return view(buildProject(mode, await draft(), await optionalPanel(lifecycle)));
        case "/v1/views/r1/lifecycle/:projectId": return view(buildLifecycle(mode, await lifecycle()));
        case "/v1/views/r1/activity/:projectId": return view(buildActivity(mode, await optionalPanel(receipts), await optionalPanel(lifecycle)));
        case "/v1/views/r1/claims/:projectId": {
          const claimStatus = async (): Promise<ClaimStatusSource | undefined> =>
            source({ kind: "claimStatus", record: await ports.readClaimStatus(context, projectId) }, context, projectId);
          return view(buildClaims(mode, await optionalPanel(claimStatus), await optionalPanel(receipts)));
        }
        default: return error(404, "not_found", translate("error.view-not-available"));
      }
    } catch (cause) {
      if (cause instanceof CompliancePendingError) return error(501, cause.code, translate("error.compliance-approval-pending"));
      if (cause instanceof RecordNotAvailable) return error(404, "not_found", translate("error.record-not-available"));
      const mapped = mapRequestError(cause instanceof LaunchpadInputError ? cause.code : "internal", requestId);
      return reply(mapped.status, { ...(mode === undefined ? {} : { mode }), ...mapped.body });
    }
  };
}
