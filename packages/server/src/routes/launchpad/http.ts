import { translate } from "@bark/i18n";
import { localizeStoredError } from "../../localized-error.js";
import type { IncomingMessage } from "node:http";
import type { AccountReference } from "@bark/project";
import { apiError, isExhausted, mapRequestError, rateLimitHeaders, LAUNCHPAD_MODES, IDEMPOTENCY_KEY_HEADER,
  type ErrorCode, type RouteMatch, type LaunchpadMode } from "@bark/api";
import type { IdentityProvider, LaunchpadIdentity } from "./identity.js";
import { principalSubject, type ConsumeRouteWindow } from "../../rate-limit.js";
import { createDraft, parseDraftInput } from "./draft.js";
import { readLaunchpad } from "./read.js";
import type { AccountContext, LaunchpadPorts } from "./ports.js";
import { fingerprint, namespace, type IdempotencyStore } from "./idempotency.js";
import { readBody } from "./body.js";
import { safeView } from "./view.js";
import { frontierPending, validateFrontierBody } from "./frontier.js";
import { LaunchpadInputError } from "./ports.js";

export interface LaunchpadOptions {
  readonly identity: IdentityProvider;
  readonly ports: LaunchpadPorts;
  readonly idempotency: IdempotencyStore;
}

export interface LaunchpadResponse {
  readonly status: number;
  readonly body: unknown;
  readonly headers: Record<string, string>;
}

/** Separate adapter; the legacy auth/dispatch remains untouched.
 * `clock` is the host clock in Unix seconds. A write reads it once its body has arrived. */
export function createLaunchpadHandler(options: LaunchpadOptions | undefined, consumeWindow: ConsumeRouteWindow,
  clock: () => number) {
  // Even if an injected store throws before persisting a reservation, this process will
  // not attempt the same uncertain key again. Durable cross-process storage is TODO(Q08).
  const uncertainKeys = new Set<string>();
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number,
    requestId: string): Promise<LaunchpadResponse> => {
    let mode: LaunchpadMode | undefined;
    const max = match.route.rateLimit.max;
    let headers = { ...rateLimitHeaders({ limit: max, remaining: max, resetAt: now + match.route.rateLimit.windowSeconds }), "cache-control": "no-store" };
    const reply = (status: number, body: unknown): LaunchpadResponse => ({ status, body, headers });
    const error = (status: number, code: ErrorCode, message: string): LaunchpadResponse =>
      reply(status, { ...(mode === undefined ? {} : { mode }), ...apiError(code, message, requestId) });
    const failure = (code: Parameters<typeof mapRequestError>[0] = "internal"): LaunchpadResponse => {
      const mapped = mapRequestError(code, requestId);
      return reply(mapped.status, { ...(mode === undefined ? {} : { mode }), ...mapped.body });
    };
    try {
      const identity = options?.identity.authenticate(req.headers.authorization, now) ?? null;
      const account = identity?.account;
      if (account && LAUNCHPAD_MODES.includes(account.mode)) mode = account.mode;

      const state = consumeWindow(match, identity ? principalSubject(identity.principalId) : null, now, req);
      headers = { ...headers, ...rateLimitHeaders(state) };
      if (isExhausted(state)) return error(429, "rate_limited", translate("error.launchpad-rate-limit-exceeded"));

      if (!options || !identity || !account || mode === undefined)
        return error(401, "unauthorized", translate("error.launchpad-credential-or-account-binding-is-missing-or-invalid"));
      const scope = match.route.launchpadScope;
      if (!scope || !identity.scopes.includes(scope))
        return error(403, "unauthorized", translate("error.required-launchpad-scope-is-missing"));
      if (typeof account.id !== "string" || account.id.trim() === "" ||
          typeof identity.beneficiaryId !== "string" || identity.beneficiaryId.trim() === "" ||
          (account.mode === "event" && (typeof account.eventId !== "string" || account.eventId.trim() === "")))
        return error(401, "unauthorized", translate("error.launchpad-account-binding-is-invalid"));
      if (match.invalidParams || (match.params.projectId !== undefined && match.params.projectId.trim() === ""))
        return error(400, "bad_request", translate("error.invalid-project-id"));
      if (url.searchParams.getAll("mode").length !== 1 || url.searchParams.get("mode") !== mode)
        return error(400, "mode-mismatch", translate("error.one-mode-matching-the-authenticated-account-is-required"));
      const context: AccountContext = {
        account: account.mode === "event" ? { mode: account.mode, id: account.id, eventId: account.eventId }
          : { mode: account.mode, id: account.id },
        beneficiaryId: identity.beneficiaryId,
      };
      const principalId = identity.principalId;

      const { body, hasBody } = await readBody(req);
      if (match.route.method === "GET" && hasBody)
        throw new LaunchpadInputError("bad_request", "read routes do not accept bodies");

      if (match.route.method === "POST") {
        // While the body arrives, the key can expire or be revoked, and its account binding or scope can change.
        // Check all of it again before the body is judged and before any receipt, reservation or port is touched.
        // No await may come between this check and the port call. An unreadable clock refuses the key.
        const at = Math.max(now, clock());
        const current = Number.isSafeInteger(at) ? options.identity.authenticate(req.headers.authorization, at) : null;
        if (!sameBinding(principalId, context, current)) {
          // The key no longer speaks for the account whose mode was checked above.
          mode = undefined;
          return error(401, "unauthorized", translate("error.launchpad-credential-or-account-binding-is-missing-or-invalid"));
        }
        if (!current.scopes.includes(scope))
          return error(403, "unauthorized", translate("error.required-launchpad-scope-is-missing"));
        if ([...url.searchParams.keys()].some(key => key !== "mode"))
          throw new LaunchpadInputError("bad_request", "unexpected query field");
        if (match.route.idempotencyRequired !== true) return failure();
        const keys = req.headersDistinct[IDEMPOTENCY_KEY_HEADER.toLowerCase()];
        const key = keys?.[0];
        if (keys?.length !== 1 || key === undefined || !/^[!-~]{1,128}$/.test(key) || key.includes(","))
          return error(400, "bad_request", translate("error.a-single-idempotency-key-is-required"));
        const draft = match.route.path === "/launchpad/projects" ? parseDraftInput(body) : undefined;
        if (!draft) validateFrontierBody(match.route.path, body);
        const namespacedKey = namespace(context.account, key);
        const hash = fingerprint(match.route.path, match.params.projectId, body);
        const uncertain = () => error(409, "reconciliation-required", translate("error.an-earlier-outcome-may-be-unknown-do-not-retry"));
        const localizePending = (body: unknown) => localizeStoredError(body, "frontier-pending",
          frontierPending(match.route.path, "en").message, frontierPending(match.route.path).message);
        if (uncertainKeys.has(namespacedKey)) return uncertain();
        try {
          const reservation = options.idempotency.begin(namespacedKey, hash);
          if (reservation.state === "pending") return uncertain();
          if (reservation.state === "conflict") return error(409, "idempotency-conflict", translate("error.key-already-used-for-a-different-request"));
          if (reservation.state === "completed") {
            const saved = reservation.response;
            // The store is trusted to return only a prior HTTP result for this reservation;
            // never replay a mismatched mode or an unreadable result.
            if ((saved.status !== 201 && saved.status !== 501) || typeof saved.body !== "object" ||
                saved.body === null || !("mode" in saved.body) || saved.body.mode !== mode)
              throw new Error("invalid stored launchpad response");
            JSON.stringify(saved.body);
            return reply(saved.status, saved.status === 501 ? localizePending(saved.body) : saved.body);
          }
          let response: LaunchpadResponse;
          if (draft !== undefined) {
            const result = await createDraft(options.ports, context, draft);
            if (!result.record || !sameAccount(context, result.record.account) || result.record.value.status !== "observed") {
              uncertainKeys.add(namespacedKey);
              return uncertain();
            }
            response = reply(201, { mode, ...safeView(result, context) });
          } else {
            const pending = frontierPending(match.route.path, "en");
            response = error(pending.status, pending.code, pending.message);
          }
          JSON.stringify(response.body);
          options.idempotency.complete(namespacedKey, hash, { status: response.status, body: response.body });
          return response.status === 501 ? reply(response.status, localizePending(response.body)) : response;
        } catch {
          // Reservation or response storage may have failed after a draft write. Never run it again.
          uncertainKeys.add(namespacedKey);
          return uncertain();
        }
      }
      const result = await readLaunchpad(options.ports, context, match.route.path, match.params, url);
      if (!result.record || !sameAccount(context, result.record.account)) return error(404, "not_found", translate("error.record-not-found"));
      return reply(200, { mode, ...safeView(result, context, match.params.projectId) });
    } catch (cause) {
      if (cause instanceof LaunchpadInputError)
        return failure(cause.code);
      // Service errors may contain raw provider strings or private account associations.
      return failure();
    }
  };
}

function sameAccount({ account }: AccountContext, received: AccountReference | undefined): boolean {
  return received !== undefined && account.id === received.id && account.mode === received.mode &&
    (received.mode !== "event" || (account.mode === "event" && account.eventId === received.eventId));
}

/** `context` is the copy taken before the body, so a provider that edits its own record cannot match itself. */
function sameBinding(principalId: string, context: AccountContext,
  current: LaunchpadIdentity | null | undefined): current is LaunchpadIdentity {
  return !!current && current.principalId === principalId && current.beneficiaryId === context.beneficiaryId &&
    sameAccount(context, current.account);
}
