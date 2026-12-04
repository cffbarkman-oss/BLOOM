import type { IncomingMessage } from "node:http";
import {
  apiError, decodeCursor, IDEMPOTENCY_KEY_HEADER, isExhausted, mapRequestError, rateLimitHeaders,
  type ErrorCode, type RouteMatch,
} from "@bark/api";
import { parseAuthorization, type KeyStore } from "@bark/auth";
import {
  socialFeedScope, MODERATION_GROUNDS, SocialBackend, type CommunityIdentity, type RoleGrant,
  type ProfileInput, type SocialPostInput, type SocialEditInput, type Visibility,
} from "@bark/community";
import type { ConsumeRouteWindow } from "../../rate-limit.js";
import { readBody } from "../launchpad/body.js";
import { fingerprint, type IdempotencyStore, type StoredResponse } from "../launchpad/idempotency.js";
import { LaunchpadInputError } from "../launchpad/ports.js";

/** Local trusted host assignment, never derived from a caller body or admin/trade scope.
 * TODO(Q02): production session and stable principal binding; no default host binding.
 */
export interface SocialPrincipalBinding {
  readonly principalId: string;
  readonly canWrite: boolean;
  readonly roles: readonly RoleGrant[];
}

export interface SocialOptions {
  readonly bind: (credentialId: string) => SocialPrincipalBinding | null;
  /** Composed factory instance; writes, moderation and privacy reads share the same domain. */
  readonly backend: SocialBackend;
  readonly idempotency: IdempotencyStore;
}

interface SocialResponse {
  readonly status: number;
  readonly body: unknown;
  readonly headers: Record<string, string>;
}

type Reply = (status: number, body: unknown) => SocialResponse;
type ObjectValue = Record<string, unknown>;

function badInput(): never {
  throw new LaunchpadInputError("bad_request", "invalid social request");
}

function shape(value: unknown, required: readonly string[], optional: readonly string[] = []): ObjectValue {
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype ||
      !required.every(key => Object.hasOwn(value, key)) ||
      !Object.keys(value).every(key => required.includes(key) || optional.includes(key))) return badInput();
  return value as ObjectValue;
}

function string(value: unknown): string {
  if (typeof value !== "string") return badInput();
  return value;
}

function boolean(value: unknown): boolean {
  if (typeof value !== "boolean") return badInput();
  return value;
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return badInput();
  return value.map(string);
}

function choice<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) return badInput();
  return value as T;
}

function identifier(value: unknown): string {
  if (typeof value !== "string" || !value.length || value.length > 256 ||
      /[\s/\\\u0000-\u001f\u007f]/u.test(value)) return badInput();
  return value;
}

const VISIBILITIES: readonly Visibility[] = ["public", "followers", "friends", "private"];

function profileInput(value: unknown): ProfileInput {
  const body = shape(value, ["handle", "displayName", "bio"], ["links", "privacy"]);
  const privacy = Object.hasOwn(body, "privacy") ? shape(body.privacy, [], ["visibility", "allowTranscription", "allowTranslation"]) : undefined;
  return {
    handle: string(body.handle), displayName: string(body.displayName), bio: string(body.bio),
    ...(Object.hasOwn(body, "links") ? { links: strings(body.links) } : {}),
    ...(privacy === undefined ? {} : { privacy: {
      ...(Object.hasOwn(privacy, "visibility") ? { visibility: choice(privacy.visibility, VISIBILITIES) } : {}),
      ...(Object.hasOwn(privacy, "allowTranscription") ? { allowTranscription: boolean(privacy.allowTranscription) } : {}),
      ...(Object.hasOwn(privacy, "allowTranslation") ? { allowTranslation: boolean(privacy.allowTranslation) } : {}),
    } }),
  };
}

function editInput(value: unknown): SocialEditInput {
  const body = shape(value, ["text"], ["visibility", "evidenceReferences"]);
  return { text: string(body.text),
    ...(Object.hasOwn(body, "visibility") ? { visibility: choice(body.visibility, VISIBILITIES) } : {}),
    ...(Object.hasOwn(body, "evidenceReferences") ? { evidenceReferences: strings(body.evidenceReferences) } : {}) };
}

function postInput(value: unknown): SocialPostInput {
  const body = shape(value, ["kind", "text", "link"], ["evidenceReferences", "visibility"]);
  const link = shape(body.link, ["kind", "id"]);
  return {
    ...editInput(Object.fromEntries(Object.entries(body).filter(([key]) => key !== "kind" && key !== "link"))),
    kind: choice(body.kind, ["ruff", "thesis"]),
    link: { kind: choice(link.kind, ["asset", "project"]), id: identifier(link.id) },
  };
}

function queryKeys(url: URL, allowed: readonly string[]): void {
  try { decodeURIComponent(url.search); } catch { badInput(); }
  for (const key of new Set(url.searchParams.keys()))
    if (!allowed.includes(key) || url.searchParams.getAll(key).length !== 1) badInput();
}

function feedOptions(url: URL, identity: CommunityIdentity, kind: "home" | "profile" | "asset", target: string | undefined) {
  if (url.searchParams.getAll("cursor").length > 1) throw new LaunchpadInputError("invalid_cursor", "invalid social cursor");
  queryKeys(url, ["limit", "cursor"]);
  const limit = url.searchParams.get("limit");
  const cursor = url.searchParams.get("cursor");
  if (limit !== null && (!/^[1-9][0-9]{0,2}$/.test(limit) || Number(limit) > 200)) return badInput();
  if (cursor !== null && decodeCursor(cursor, socialFeedScope(identity.principalId, kind, target)) === null)
    throw new LaunchpadInputError("invalid_cursor", "invalid social cursor");
  return { ...(limit === null ? {} : { limit: Number(limit) }), ...(cursor === null ? {} : { cursor }) };
}

interface Acknowledgement {
  readonly recorded: true;
  readonly id?: string;
}

const ACK: Acknowledgement = Object.freeze({ recorded: true });

/** Parse the exact body before reserving an idempotency key. The closure is synchronous;
 * the trusted identity and current domain rules still authorize each new mutation.
 */
function prepareMutation(options: SocialOptions, identity: CommunityIdentity, match: RouteMatch, value: unknown,
  recordId: string): () => Acknowledgement {
  const { service, moderation, consent } = options.backend;
  const { principalId, postId, actionId, appealId } = match.params;
  switch (match.route.path) {
    case "/social/profile": {
      const body = profileInput(value);
      return () => { service.upsertProfile(identity, body); return ACK; };
    }
    case "/social/profile/wallet": {
      const body = shape(value, ["walletId", "visible"]);
      const walletId = identifier(body.walletId), visible = boolean(body.visible);
      return () => { service.setWallet(identity, walletId, visible); return ACK; };
    }
    case "/social/follows/:principalId": {
      const target = identifier(principalId), enabled = boolean(shape(value, ["enabled"]).enabled);
      return () => { service.follow(identity, target, enabled); return ACK; };
    }
    case "/social/friendships/:principalId": {
      const target = identifier(principalId), action = choice(shape(value, ["action"]).action, ["request", "accept", "revoke"]);
      return () => { service.friendship(identity, target, action); return ACK; };
    }
    case "/social/preferences/:principalId": {
      const body = shape(value, ["kind", "enabled"]);
      const target = identifier(principalId), kind = choice(body.kind, ["mute", "block"]), enabled = boolean(body.enabled);
      return () => { service.preference(identity, target, kind, enabled); return ACK; };
    }
    case "/social/posts": {
      const body = postInput(value);
      return () => ({ recorded: true, id: service.publish(identity, body).id });
    }
    case "/social/posts/:postId/edit": {
      const id = identifier(postId), body = editInput(value);
      return () => { service.edit(identity, id, body); return ACK; };
    }
    case "/social/posts/:postId/consent": {
      const id = identifier(postId), granted = boolean(shape(value, ["granted"]).granted);
      return () => { consent.set(identity, id, granted); return ACK; };
    }
    case "/social/moderation/actions": {
      const body = shape(value, ["target", "action", "ground", "reason"]);
      const target = shape(body.target, ["kind", "id"]);
      const input = {
        id: recordId,
        target: { kind: choice(target.kind, ["profile", "post"]), id: identifier(target.id) },
        action: choice(body.action, ["hide", "remove"]),
        ground: choice(body.ground, MODERATION_GROUNDS), reason: string(body.reason),
      } as const;
      return () => ({ recorded: true, id: moderation.moderate(identity, input).id });
    }
    case "/social/moderation/:actionId/reversal": {
      const id = identifier(actionId), reason = string(shape(value, ["reason"]).reason);
      return () => { moderation.reverse(identity, recordId, id, reason); return ACK; };
    }
    case "/social/moderation/:actionId/appeal": {
      const id = identifier(actionId), reason = string(shape(value, ["reason"]).reason);
      return () => ({ recorded: true, id: moderation.appeal(identity, recordId, id, reason).id });
    }
    case "/social/appeals/:appealId/decision": {
      const body = shape(value, ["outcome", "reason"]);
      const id = identifier(appealId), outcome = choice(body.outcome, ["upheld", "overturned"]), reason = string(body.reason);
      return () => { moderation.decide(identity, recordId, id, outcome, reason); return ACK; };
    }
    default: return badInput();
  }
}

function query(options: SocialOptions, identity: CommunityIdentity, match: RouteMatch, url: URL,
  reply: Reply, missing: () => SocialResponse): SocialResponse {
  const { service, moderation, consent } = options.backend;
  const { principalId, postId, assetId, appealId } = match.params;
  let result: unknown;
  switch (match.route.path) {
    case "/social/feed/home": return reply(200, service.feed(identity, "home", undefined, feedOptions(url, identity, "home", undefined)));
    case "/social/feed/profile/:principalId": {
      const id = identifier(principalId);
      return reply(200, service.feed(identity, "profile", id, feedOptions(url, identity, "profile", id)));
    }
    case "/social/feed/asset/:assetId": {
      const id = identifier(assetId);
      return reply(200, service.feed(identity, "asset", id, feedOptions(url, identity, "asset", id)));
    }
  }
  queryKeys(url, []);
  switch (match.route.path) {
    case "/social/profiles/:principalId": result = service.profile(identity, identifier(principalId)); break;
    case "/social/relations": result = service.ownRelations(identity); break;
    case "/social/posts/:postId": result = service.post(identity, identifier(postId)); break;
    case "/social/posts/:postId/history": result = service.ownHistory(identity, identifier(postId)); break;
    case "/social/posts/:postId/consents": {
      const id = identifier(postId);
      result = { current: consent.current(identity, id), history: consent.history(identity, id) };
      break;
    }
    case "/social/moderation": result = moderation.ownActions(identity); break;
    case "/social/appeals": result = moderation.ownAppeals(identity); break;
    case "/social/appeals/:appealId": result = moderation.reviewCase(identity, identifier(appealId)); break;
    default: return badInput();
  }
  return result === null ? missing() : reply(200, result);
}

/** Only known domain denials that occur before a write can safely complete a key.
 * Internal/persistence failures are deliberately not diagnosed by error message.
 */
function denied(error: unknown): 400 | 403 | 409 | null {
  if (!(error instanceof Error)) return null;
  switch (error.name) {
    case "InvalidContent":
    case "SocialInputError": return 400;
    case "SocialDeniedError":
    case "SocialModerationDenied":
    case "SocialConsentDenied": return 403;
    case "SocialConflictError": return 409;
    default: return null;
  }
}

function checkAck(value: unknown, matchingIdRequired: boolean): Acknowledgement {
  const body = shape(value, matchingIdRequired ? ["recorded", "id"] : ["recorded"]);
  if (body.recorded !== true) throw new Error("invalid social acknowledgement");
  return matchingIdRequired ? { recorded: true, id: identifier(body.id) } : ACK;
}

/** Local optional synthetic/simulation service; no transport or publication capability.
 * TODO(Q08): atomic domain/idempotency transaction and production durable result storage.
 */
export function createSocialHandler(keys: KeyStore | undefined, options: SocialOptions | undefined,
  consumeWindow: ConsumeRouteWindow) {
  const uncertainKeys = new Set<string>();
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number, requestId: string): Promise<SocialResponse> => {
    const authorization = req.headersDistinct.authorization;
    const parsed = authorization?.length === 1 ? parseAuthorization(authorization[0]) : null;
    const verify = () => parsed?.ok ? keys?.verify(parsed.key, { now, requiredScope: "read" }) : undefined;
    const verified = verify();
    let binding: SocialPrincipalBinding | null = null;
    let bindingFailed = false;
    if (verified?.ok && options) {
      try { binding = options.bind(verified.key.id); } catch { bindingFailed = true; }
    }
    const quota = consumeWindow(match, binding?.principalId ?? (verified?.ok ? verified.key.id : null), now);
    const headers = { ...rateLimitHeaders(quota), "cache-control": "no-store" };
    const reply: Reply = (status, body) => ({ status, body, headers });
    const error = (status: number, code: ErrorCode, message: string) => reply(status, apiError(code, message, requestId));
    const failure = (code: Parameters<typeof mapRequestError>[0] = "internal"): SocialResponse => ({
      ...mapRequestError(code, requestId), headers,
    });
    const unauthorized = (): SocialResponse => ({
      ...error(401, "unauthorized", "social read credential required"),
      headers: { ...headers, "WWW-Authenticate": "Bearer" },
    });
    const forbidden = () => error(403, "unauthorized", "social grant or access required");
    const missing = () => error(404, "not_found", "record not found");
    const uncertain = () => error(409, "reconciliation-required", "an earlier social mutation outcome may be unknown; do not retry");
    const denial = (status: number) => status === 400 ? failure("bad_request") :
      status === 403 ? forbidden() : error(409, "bad_request", "social state conflicts with request");

    if (isExhausted(quota)) return error(429, "rate_limited", "social rate limit exceeded");
    if (!verified?.ok) return verified?.reason === "insufficient-scope" ? forbidden() : unauthorized();
    if (bindingFailed) return failure();
    if (match.invalidParams) return failure("bad_request");
    try {
      for (const value of Object.values(match.params)) identifier(value);
      const write = match.route.socialScope === "read+social-write";
      if (match.route.method === "POST" && (!write || match.route.idempotencyRequired !== true)) return failure();
      if (write) queryKeys(url, []);
      const headerValues = req.headersDistinct[IDEMPOTENCY_KEY_HEADER.toLowerCase()];
      const key = headerValues?.[0];
      if (write && (headerValues?.length !== 1 || key === undefined || !/^[!-~]{1,128}$/.test(key) || key.includes(",")))
        return error(400, "bad_request", "a single Idempotency-Key is required");
      if (!options || !(options.backend instanceof SocialBackend))
        return error(501, "not_implemented", "social service is not configured");
      if (!binding || (write && binding.canWrite !== true)) return forbidden();
      const principalId = identifier(binding.principalId);
      if (!Array.isArray(binding.roles)) return failure();
      const { body, hasBody } = await readBody(req);
      if (write !== hasBody) return failure("bad_request");

      // A grant can change while awaiting body input. Require the same principal
      // with current authorization after the await and do not retain old grants.
      const currentKey = verify();
      if (!currentKey?.ok || currentKey.key.id !== verified.key.id) return unauthorized();
      const current = options.bind(currentKey.key.id);
      if (!current || current.principalId !== principalId || (write && current.canWrite !== true) || !Array.isArray(current.roles))
        return forbidden();
      const identity: CommunityIdentity = {
        principalId,
        credential: { id: currentKey.key.id, scopes: [...currentKey.key.scopes] },
        roles: structuredClone(current.roles),
        chatProjects: [],
      };
      if (!write) return query(options, identity, match, url, reply, missing);
      if (key === undefined) return failure();
      const namespace = fingerprint("social:idempotency", principalId, key);
      const hash = fingerprint(match.route.path, JSON.stringify(match.params), body);
      const run = prepareMutation(options, identity, match, body, "social-record-" + namespace);
      const idRequired = ["/social/posts", "/social/moderation/actions", "/social/moderation/:actionId/appeal"].includes(match.route.path);
      const validatedAck = (stored: unknown): Acknowledgement => {
        const ack = checkAck(stored, idRequired);
        if (ack.id !== undefined) {
          if (match.route.path === "/social/posts") {
            if (options.backend.service.ownerOf({ kind: "post", id: ack.id }) !== principalId)
              throw new Error("social post acknowledgement owner unavailable");
          } else if (ack.id !== "social-record-" + namespace) {
            throw new Error("social record acknowledgement mismatch");
          }
        }
        return ack;
      };
      if (uncertainKeys.has(namespace)) return uncertain();
      try {
        const reservation = options.idempotency.begin(namespace, hash);
        if (reservation.state === "pending") return uncertain();
        if (reservation.state === "conflict") return error(409, "idempotency-conflict", "key already used for a different request");
        if (reservation.state === "completed") {
          const { status, body: stored } = reservation.response;
          if (status === 200) return reply(200, validatedAck(stored));
          if ([400, 403, 409].includes(status) && stored === null) return denial(status);
          throw new Error("invalid stored social acknowledgement");
        }
        let response: StoredResponse;
        try {
          response = { status: 200, body: validatedAck(run()) };
        } catch (cause) {
          const status = denied(cause);
          if (status === null) throw cause;
          response = { status, body: null };
        }
        options.idempotency.complete(namespace, hash, response);
        return response.status === 200 ? reply(200, response.body) : denial(response.status);
      } catch {
        uncertainKeys.add(namespace);
        return uncertain();
      }
    } catch (cause) {
      if (cause instanceof LaunchpadInputError) return failure(cause.code);
      const status = denied(cause);
      return status === null ? failure() : denial(status);
    }
  };
}
