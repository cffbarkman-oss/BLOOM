import type { IncomingMessage } from "node:http";
import { apiError, consume, isExhausted, rateLimitHeaders, LAUNCHPAD_MODES, IDEMPOTENCY_KEY_HEADER,
  type ErrorCode, type RouteMatch, type LaunchpadMode } from "@bark/api";
import type { IdentityProvider } from "./identity.js";
import { createDraft, parseDraftInput } from "./draft.js";
import { readLaunchpad } from "./read.js";
import type { AccountContext, LaunchpadPorts, LaunchpadResult } from "./ports.js";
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

interface Window { remaining: number; resetAt: number }

/** Separate adapter; the legacy auth/dispatch remains untouched. */
export function createLaunchpadHandler(options: LaunchpadOptions | undefined) {
  const windows = new Map<string, Window>();
  // Even if an injected store throws before persisting a reservation, this process will
  // not attempt the same uncertain key again. Durable cross-process storage is TODO(Q08).
  const uncertainKeys = new Set<string>();
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number,
    requestId: string): Promise<LaunchpadResponse> => {
    let mode: LaunchpadMode | undefined;
    const max = match.route.rateLimit.max;
    let headers = { ...rateLimitHeaders({ limit: max, remaining: max, resetAt: now + 60 }), "cache-control": "no-store" };
    const reply = (status: number, body: unknown): LaunchpadResponse => ({ status, body, headers });
    const error = (status: number, code: ErrorCode, message: string): LaunchpadResponse =>
      reply(status, { ...(mode === undefined ? {} : { mode }), ...apiError(code, message, requestId) });
    try {
      const identity = options?.identity.authenticate(req.headers.authorization, now) ?? null;
      const account = identity?.account;
      if (account && LAUNCHPAD_MODES.includes(account.mode)) mode = account.mode;

      const windowKey = JSON.stringify([identity ? "key" : "anonymous", identity?.principalId ?? null, match.route.method, match.route.path]);
      const window = windows.get(windowKey);
      const state = consume(max, window?.remaining ?? max, window?.resetAt ?? now + 60, now);
      windows.set(windowKey, state);
      headers = { ...headers, ...rateLimitHeaders(state) };
      if (isExhausted(state)) return error(429, "rate_limited", "launchpad rate limit exceeded");

      if (!options || !identity || !account || mode === undefined)
        return error(401, "unauthorized", "launchpad credential or account binding is missing or invalid");
      if (!match.route.launchpadScope || !identity.scopes.includes(match.route.launchpadScope))
        return error(403, "unauthorized", "required launchpad scope is missing");
      if (typeof account.id !== "string" || account.id.trim() === "" ||
          typeof identity.beneficiaryId !== "string" || identity.beneficiaryId.trim() === "" ||
          (account.mode === "event" && (typeof account.eventId !== "string" || account.eventId.trim() === "")))
        return error(401, "unauthorized", "launchpad account binding is invalid");
      if (match.invalidParams || (match.params.projectId !== undefined && match.params.projectId.trim() === ""))
        return error(400, "bad_request", "invalid project id");
      if (url.searchParams.getAll("mode").length !== 1 || url.searchParams.get("mode") !== mode)
        return error(400, "mode-mismatch", "one mode matching the authenticated account is required");
      const context: AccountContext = {
        account: account.mode === "event" ? { mode: account.mode, id: account.id, eventId: account.eventId }
          : { mode: account.mode, id: account.id },
        beneficiaryId: identity.beneficiaryId,
      };

      const { body, hasBody } = await readBody(req);
      if (match.route.method === "GET" && hasBody)
        throw new LaunchpadInputError("bad_request", "read routes do not accept bodies");

      if (match.route.method === "POST") {
        if ([...url.searchParams.keys()].some(key => key !== "mode"))
          throw new LaunchpadInputError("bad_request", "unexpected query field");
        if (match.route.idempotencyRequired !== true) return error(500, "internal", "mutating route has no idempotency policy");
        const keys = req.headersDistinct[IDEMPOTENCY_KEY_HEADER.toLowerCase()];
        const key = keys?.[0];
        if (keys?.length !== 1 || key === undefined || !/^[!-~]{1,128}$/.test(key) || key.includes(","))
          return error(400, "bad_request", "a single Idempotency-Key is required");
        const draft = match.route.path === "/launchpad/projects" ? parseDraftInput(body) : undefined;
        if (!draft) validateFrontierBody(match.route.path, body);
        const namespacedKey = namespace(context.account, key);
        const hash = fingerprint(match.route.path, match.params.projectId, body);
        const uncertain = () => error(409, "reconciliation-required", "an earlier outcome may be unknown; do not retry");
        if (uncertainKeys.has(namespacedKey)) return uncertain();
        try {
          const reservation = options.idempotency.begin(namespacedKey, hash);
          if (reservation.state === "pending") return uncertain();
          if (reservation.state === "conflict") return error(409, "idempotency-conflict", "key already used for a different request");
          if (reservation.state === "completed") {
            const saved = reservation.response;
            // The store is trusted to return only a prior HTTP result for this reservation;
            // never replay a mismatched mode or an unreadable result.
            if ((saved.status !== 201 && saved.status !== 501) || typeof saved.body !== "object" ||
                saved.body === null || !("mode" in saved.body) || saved.body.mode !== mode)
              throw new Error("invalid stored launchpad response");
            JSON.stringify(saved.body);
            return reply(saved.status, saved.body);
          }
          let response: LaunchpadResponse;
          if (draft !== undefined) {
            const result = await createDraft(options.ports, context, draft);
            if (!result.record || !sameAccount(identity, result) || result.record.value.status !== "observed") {
              uncertainKeys.add(namespacedKey);
              return uncertain();
            }
            response = reply(201, { mode, ...safeView(result, context) });
          } else {
            const pending = frontierPending();
            response = error(pending.status, pending.code, pending.message);
          }
          JSON.stringify(response.body);
          options.idempotency.complete(namespacedKey, hash, { status: response.status, body: response.body });
          return response;
        } catch {
          // Reservation or response storage may have failed after a draft write. Never run it again.
          uncertainKeys.add(namespacedKey);
          return uncertain();
        }
      }
      const result = await readLaunchpad(options.ports, context, match.route.path, match.params, url);
      if (!result.record || !sameAccount(identity, result)) return error(404, "not_found", "record not found");
      return reply(200, { mode, ...safeView(result, context, match.params.projectId) });
    } catch (cause) {
      if (cause instanceof LaunchpadInputError)
        return error(400, cause.code, cause.code === "secret-fields-forbidden"
          ? "private key, seed phrase and signed transaction fields are forbidden" : "invalid launchpad request");
      // Service errors may contain raw provider strings or private account associations.
      return error(500, "internal", "launchpad service failed");
    }
  };
}

function sameAccount(identity: AccountContext, result: LaunchpadResult): boolean {
  const received = result.record?.account;
  return received !== undefined && identity.account.id === received.id && identity.account.mode === received.mode &&
    (received.mode !== "event" || (identity.account.mode === "event" && identity.account.eventId === received.eventId));
}
