import { translate } from "@bark/i18n";
import { CompliancePendingError, requireReconCompliance } from "@bark/compliance";
/** Scoped, synthetic-only read adapter. No write, quote-computation or provider port is accepted. */
import type { IncomingMessage } from "node:http";
import {
  apiError, buildActivity, buildClaims, buildDiscovery, buildLifecycle, buildProject, buildQuote, buildStudio,
  isExhausted, LAUNCHPAD_MODES, R1_DISCOVERY_CURSOR_SCOPE, mapRequestError, rateLimitHeaders,
  type ErrorCode, type LaunchpadMode, type RouteMatch, type R1Source, type DraftSource, type LifecycleSource, type ReceiptSource, type ClaimStatusSource,
} from "@bark/api";
import { parseAuthorization, type KeyStore, type Verification } from "@bark/auth";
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

function sameAccount(left: AccountContext["account"], right: AccountContext["account"]): boolean {
  return left.id === right.id && left.mode === right.mode &&
    (left.mode !== "event" || (right.mode === "event" && left.eventId === right.eventId));
}

/** Reuse the legacy read allowlist and beneficiary filter; never consume a non-synthetic record. */
function source<T>(result: LaunchpadResult, context: AccountContext, projectId?: string, cursorScope?: string): R1Source<T> | undefined {
  const record = result.record;
  if (record === null) return undefined;
  if (record.synthetic !== true || !sameAccount(record.account, context.account)) throw new RecordNotAvailable();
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

/** `clock` is the host clock in Unix seconds. Every view reads it once its request body has ended. */
export function createR1Handler(keys: KeyStore | undefined, options: R1Options | undefined, consumeWindow: ConsumeRouteWindow,
  clock: () => number) {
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
    const refuseKey = (check: Verification | undefined): LaunchpadResponse => check?.ok === false && check.reason === "insufficient-scope"
      ? error(403, "unauthorized", translate("error.required-read-scope-is-missing"))
      : error(401, "unauthorized", translate("error.credential-missing-or-invalid"));
    const refuseBinding = (): LaunchpadResponse => error(401, "unauthorized", translate("error.account-binding-missing-or-invalid"));
    const refuseGrant = (): LaunchpadResponse => error(403, "unauthorized", translate("error.required-launchpad-scope-is-missing"));
    try {
      const authorization = req.headers.authorization;
      const parsed = parseAuthorization(authorization);
      const verify = (at: number) => parsed.ok ? keys?.verify(parsed.key, { now: at, requiredScope: "read" }) : undefined;
      const verified = verify(now);
      const state = consumeWindow(match, verified?.ok ? keySubject(verified.key.id) : null, now, req);
      headers = { ...headers, ...rateLimitHeaders(state) };
      if (isExhausted(state)) return error(429, "rate_limited", translate("error.view-rate-limit-exceeded"));
      if (!verified?.ok) return refuseKey(verified);
      const principalId = verified.key.id;
      // TODO(frontier: F14): reviewed purpose/eligibility/transport gates before any real collection.
      // No implicit fallback to existing launchpad, market, wallet or generic legacy routes.
      if (options?.synthetic !== true) return error(501, "not_implemented", translate("error.synthetic-r1-service-not-configured"));
      const identity = options.identity.authenticate(authorization, now);
      const account = identity?.account;
      if (!account || !identity || identity.principalId !== principalId ||
          !LAUNCHPAD_MODES.includes(account.mode) || typeof account.id !== "string" || account.id.trim() === "" ||
          typeof identity.beneficiaryId !== "string" || identity.beneficiaryId.trim() === "" ||
          (account.mode === "event" && (typeof account.eventId !== "string" || account.eventId.trim() === "")))
        return refuseBinding();
      mode = account.mode;
      if (!identity.scopes.includes("launchpad:read")) return refuseGrant();
      if (match.route.method !== "GET" || match.invalidParams ||
          (match.params.projectId !== undefined && match.params.projectId.trim() === ""))
        return error(400, "bad_request", translate("error.invalid-view-request"));
      if (url.searchParams.getAll("mode").length !== 1 || url.searchParams.get("mode") !== mode)
        return error(400, "mode-mismatch", translate("error.one-mode-matching-the-authenticated-account-is-required"));
      const context: AccountContext = {
        account: account.mode === "event" ? { mode: account.mode, id: account.id, eventId: account.eventId } : { mode: account.mode, id: account.id },
        beneficiaryId: identity.beneficiaryId,
      };
      const { hasBody } = await readBody(req);
      // A client can hold an empty body open while its key expires or is revoked, or while its binding or scope changes.
      // Check all of it again before the body is judged and before any view is read or built. No await may come
      // between this check and the first port call. An unreadable clock refuses the key.
      const at = Math.max(now, clock());
      const again = verify(at);
      if (!again?.ok || again.key.id !== principalId) {
        // The key no longer speaks for the account whose mode was checked above.
        mode = undefined;
        return refuseKey(again);
      }
      // `context` is the copy taken before the body, so a provider that edits its own record cannot match itself.
      const current = options.identity.authenticate(authorization, at);
      if (!current?.account || current.principalId !== principalId || current.beneficiaryId !== context.beneficiaryId ||
          !sameAccount(current.account, context.account)) {
        mode = undefined;
        return refuseBinding();
      }
      if (!current.scopes.includes("launchpad:read")) return refuseGrant();
      if (hasBody) throw new LaunchpadInputError("bad_request", "read routes do not accept bodies");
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
      if (path === "/v1/views/r1/account") return view(await readPeripheral(peripheral, context, principalId, "R1-08"));
      if (path === "/v1/views/r1/support") return view(await readPeripheral(peripheral, context, principalId, "R1-10"));
      const projectId = match.params.projectId;
      if (!projectId) throw new LaunchpadInputError("bad_request", "project is required");
      if (path === "/v1/views/r1/community/:projectId") {
        requireReconCompliance("publication");
        return view(await readPeripheral(peripheral, context, principalId, "R1-09", projectId));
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
