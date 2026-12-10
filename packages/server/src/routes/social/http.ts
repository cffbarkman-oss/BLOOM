import { translate } from "@bark/i18n";
import { CompliancePendingError, requireReconCompliance } from "@bark/compliance";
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
import { assertNoSecrets, MessagingBackend, MessagingRateLimited, messagingPageScope, requireRoomCompliance, type MessageScope, type RoomInput } from "@bark/messaging";
import { principalSubject, keySubject, type ConsumeRouteWindow } from "../../rate-limit.js";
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
  /** Explicit, host-bound chat grants, not inferred from subscription status. */
  readonly chatProjects?: readonly string[];
}

export interface SocialOptions {
  readonly bind: (credentialId: string) => SocialPrincipalBinding | null;
  /** Composed factory instance; writes, moderation and privacy reads share the same domain. */
  readonly backend: SocialBackend;
  /** Optional messaging composition tied to exactly this social relationship source. */
  readonly messaging?: MessagingBackend;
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


/** Validate authored text before reserving any idempotency key. In particular
 * suspicious raw text never reaches an idempotency reservation. The domain
 * rechecks the detector and link sanitizer before journal append.
 */
function messageText(value: unknown): string {
  const text = string(value);
  assertNoSecrets(text);
  return text;
}

function roomInput(value: unknown): RoomInput {
  const candidate = shape(value, ["kind", "title"], ["projectId", "assetId"]);
  const kind = choice(candidate.kind, ["group", "project", "holder-gated", "tier-gated"]);
  switch (kind) {
    case "group": {
      const body = shape(candidate, ["kind", "title"]);
      return { kind, title: messageText(body.title) };
    }
    case "holder-gated": {
      const body = shape(candidate, ["kind", "title", "projectId", "assetId"]);
      return { kind, title: messageText(body.title), projectId: identifier(body.projectId), assetId: identifier(body.assetId) };
    }
    default: {
      const body = shape(candidate, ["kind", "title", "projectId"]);
      return { kind, title: messageText(body.title), projectId: identifier(body.projectId) };
    }
  }
}

function isMessagingRoute(path: string): boolean {
  return path.startsWith("/social/rooms/") || path.startsWith("/social/dm/");
}

function messageKind(match: RouteMatch): MessageScope["kind"] {
  return match.route.path.startsWith("/social/rooms/") ? "room" : "dm";
}

function messageScope(match: RouteMatch): MessageScope {
  const kind = messageKind(match);
  const id = identifier(kind === "room" ? match.params.roomId : match.params.conversationId);
  return { kind, id };
}

function messageSuffix(match: RouteMatch): string {
  return match.route.path.replace(/^\/social\/(?:rooms|dm)/, "");
}

function messagingIdRequired(path: string): boolean {
  return path.endsWith("/create") || path.endsWith("/open") ||
    path.endsWith("/requests/send") || path.endsWith("/messages/send") ||
    path.endsWith("/reports/send") || path.endsWith("/moderation/actions") || path.endsWith("/appeal");
}

function prepareMessagingMutation(backend: MessagingBackend, identity: CommunityIdentity, match: RouteMatch,
  value: unknown, recordId: string): () => Acknowledgement {
  const { service, moderation } = backend;
  const { principalId, roomId, requestId, messageId, actionId, appealId } = match.params;
  switch (match.route.path) {
    case "/social/rooms/create": {
      const input = roomInput(value);
      service.validateRoomInput(input);
      requireRoomCompliance(input);
      return () => ({ recorded: true, id: service.createRoom(identity, input, recordId).id });
    }
    case "/social/rooms/:roomId/memberships/:principalId": {
      const room = identifier(roomId), member = identifier(principalId);
      const active = boolean(shape(value, ["active"]).active);
      if (active) requireRoomCompliance(service.room(identity, room));
      return () => { service.setMembership(identity, room, member, active); return ACK; };
    }
    case "/social/dm/conversations/open": {
      const peer = identifier(shape(value, ["peerId"]).peerId);
      return () => ({ recorded: true, id: service.openConversation(identity, peer, recordId).id });
    }
    case "/social/dm/requests/send": {
      const peer = identifier(shape(value, ["peerId"]).peerId);
      return () => ({ recorded: true, id: service.request(identity, peer, recordId).id });
    }
    case "/social/dm/requests/:requestId/decision": {
      const id = identifier(requestId);
      const decision = choice(shape(value, ["decision"]).decision, ["accepted", "declined", "blocked"]);
      return () => { service.decideRequest(identity, id, decision, recordId); return ACK; };
    }
    case "/social/rooms/:roomId/messages/send":
    case "/social/dm/conversations/:conversationId/messages/send": {
      const scope = messageScope(match), text = messageText(shape(value, ["text"]).text);
      service.validateMessageText(text);
      if (scope.kind === "room") requireRoomCompliance(service.room(identity, scope.id));
      return () => ({ recorded: true, id: service.send(identity, scope, text, recordId).id });
    }
    case "/social/rooms/:roomId/messages/:messageId/edit":
    case "/social/dm/conversations/:conversationId/messages/:messageId/edit": {
      const scope = messageScope(match), id = identifier(messageId);
      const candidate = shape(value, [], ["text", "restoreRevision"]);
      if (Object.hasOwn(candidate, "restoreRevision")) {
        const revision = shape(candidate, ["restoreRevision"]).restoreRevision;
        if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1) return badInput();
        if (scope.kind === "room") requireRoomCompliance(service.room(identity, scope.id));
        return () => { service.revertEdit(identity, scope, id, revision); return ACK; };
      }
      const text = messageText(shape(candidate, ["text"]).text);
      service.validateMessageText(text);
      if (scope.kind === "room") requireRoomCompliance(service.room(identity, scope.id));
      return () => { service.edit(identity, scope, id, text); return ACK; };
    }
    case "/social/rooms/:roomId/messages/:messageId/deletion":
    case "/social/dm/conversations/:conversationId/messages/:messageId/deletion": {
      const scope = messageScope(match), id = identifier(messageId);
      const deleted = boolean(shape(value, ["deleted"]).deleted);
      if (!deleted && scope.kind === "room") requireRoomCompliance(service.room(identity, scope.id));
      return () => { service.setDeleted(identity, scope, id, deleted); return ACK; };
    }
  }
  const kind = messageKind(match);
  switch (messageSuffix(match)) {
    case "/reports/send": {
      const body = shape(value, ["messageId", "ground", "reason"]);
      const id = identifier(body.messageId), ground = choice(body.ground, MODERATION_GROUNDS), reason = messageText(body.reason);
      return () => ({ recorded: true, id: moderation.report(identity, recordId, id, ground, reason, kind).id });
    }
    case "/moderation/actions": {
      const body = shape(value, ["messageId", "ground", "reason", "action"], ["reportId"]);
      const id = identifier(body.messageId), ground = choice(body.ground, MODERATION_GROUNDS), reason = messageText(body.reason);
      const action = choice(body.action, ["hide", "remove"]);
      const reported = Object.hasOwn(body, "reportId") ? identifier(body.reportId) : undefined;
      return () => ({ recorded: true, id: moderation.moderate(identity, recordId, id, ground, reason, reported, action, kind).id });
    }
    case "/moderation/:actionId/reversal": {
      const id = identifier(actionId), reason = messageText(shape(value, ["reason"]).reason);
      return () => { moderation.reverse(identity, recordId, id, reason, kind); return ACK; };
    }
    case "/moderation/:actionId/appeal": {
      const id = identifier(actionId), reason = messageText(shape(value, ["reason"]).reason);
      return () => ({ recorded: true, id: moderation.appeal(identity, recordId, id, reason, kind).id });
    }
    case "/appeals/:appealId/decision": {
      const body = shape(value, ["outcome", "reason"]);
      const id = identifier(appealId), outcome = choice(body.outcome, ["upheld", "overturned"]), reason = messageText(body.reason);
      return () => { moderation.decide(identity, recordId, id, outcome, reason, kind); return ACK; };
    }
    default: return badInput();
  }
}

function messagingPage(url: URL, viewer: string, scope: MessageScope, list: "messages" | "events") {
  if (url.searchParams.getAll("cursor").length > 1) throw new LaunchpadInputError("invalid_cursor", "invalid messaging cursor");
  queryKeys(url, ["limit", "cursor"]);
  const limit = url.searchParams.get("limit"), cursor = url.searchParams.get("cursor");
  if (limit !== null && (!/^[1-9][0-9]{0,2}$/.test(limit) || Number(limit) > 200)) return badInput();
  if (cursor !== null && decodeCursor(cursor, messagingPageScope(viewer, scope, list)) === null)
    throw new LaunchpadInputError("invalid_cursor", "invalid messaging cursor");
  return { ...(limit === null ? {} : { limit: Number(limit) }), ...(cursor === null ? {} : { after: cursor }) };
}

function messagingQuery(backend: MessagingBackend, identity: CommunityIdentity, match: RouteMatch, url: URL): unknown {
  const { service, moderation } = backend;
  const { roomId, reportId, appealId } = match.params;
  switch (match.route.path) {
    case "/social/rooms/:roomId/messages":
    case "/social/dm/conversations/:conversationId/messages": {
      const scope = messageScope(match);
      const input = messagingPage(url, identity.principalId, scope, "messages");
      if (scope.kind === "room") requireRoomCompliance(service.room(identity, scope.id));
      return service.messages(identity, scope, input);
    }
    case "/social/rooms/:roomId/events":
    case "/social/dm/conversations/:conversationId/events": {
      const scope = messageScope(match);
      const input = messagingPage(url, identity.principalId, scope, "events");
      if (scope.kind === "room") requireRoomCompliance(service.room(identity, scope.id));
      return service.events(identity, scope, input);
    }
  }
  queryKeys(url, []);
  switch (match.route.path) {
    case "/social/rooms/list": return service.rooms(identity);
    case "/social/rooms/:roomId": return service.room(identity, identifier(roomId));
    case "/social/rooms/:roomId/eligibility": {
      const id = identifier(roomId);
      requireRoomCompliance(service.room(identity, id));
      return service.eligibility(identity, id);
    }
    case "/social/rooms/:roomId/memberships": return service.memberships(identity, identifier(roomId));
    case "/social/dm/conversations": return service.conversations(identity);
    case "/social/dm/requests": return service.requests(identity);
  }
  const kind = messageKind(match);
  switch (messageSuffix(match)) {
    case "/reports/:reportId": return moderation.reviewReport(identity, identifier(reportId), kind);
    case "/moderation": return moderation.ownActions(identity, kind);
    case "/appeals": return moderation.ownAppeals(identity, kind);
    case "/appeals/:appealId": return moderation.reviewCase(identity, identifier(appealId), kind);
    default: return badInput();
  }
}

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
      // Missing visibility can inherit a published profile. Do not replay a
      // publication on that ambiguous input without approval.
      if (body.privacy?.visibility !== "private" &&
          (body.privacy?.visibility !== undefined ||
           (service.ownerOf({ kind: "profile", id: identity.principalId }) !== null &&
            service.profile(identity, identity.principalId)?.privacy.visibility !== "private")))
        requireReconCompliance("publication");
      return () => { service.upsertProfile(identity, body); return ACK; };
    }
    case "/social/profile/wallet": {
      const body = shape(value, ["walletId", "visible"]);
      const walletId = identifier(body.walletId), visible = boolean(body.visible);
      if (visible && service.profile(identity, identity.principalId)?.privacy.visibility !== "private")
        requireReconCompliance("publication");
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
      requireReconCompliance("publication");
      return () => ({ recorded: true, id: service.publish(identity, body).id });
    }
    case "/social/posts/:postId/edit": {
      const id = identifier(postId), body = editInput(value);
      requireReconCompliance("publication");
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
    case "/social/feed/home": {
      const input = feedOptions(url, identity, "home", undefined);
      requireReconCompliance("publication");
      return reply(200, service.feed(identity, "home", undefined, input));
    }
    case "/social/feed/profile/:principalId": {
      const id = identifier(principalId);
      const input = feedOptions(url, identity, "profile", id);
      requireReconCompliance("publication");
      return reply(200, service.feed(identity, "profile", id, input));
    }
    case "/social/feed/asset/:assetId": {
      const id = identifier(assetId);
      const input = feedOptions(url, identity, "asset", id);
      requireReconCompliance("publication");
      return reply(200, service.feed(identity, "asset", id, input));
    }
  }
  queryKeys(url, []);
  switch (match.route.path) {
    case "/social/profiles/:principalId": {
      const id = identifier(principalId);
      result = service.profile(identity, id);
      if (result !== null && id !== identity.principalId) requireReconCompliance("publication");
      break;
    }
    case "/social/relations": result = service.ownRelations(identity); break;
    case "/social/posts/:postId": {
      const id = identifier(postId);
      result = service.post(identity, id);
      if (result !== null && service.ownerOf({ kind: "post", id }) !== identity.principalId) requireReconCompliance("publication");
      break;
    }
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
function denied(error: unknown): 400 | 403 | 409 | 429 | null {
  if (!(error instanceof Error)) return null;
  switch (error.name) {
    case "InvalidContent":
    case "SecretInputError":
    case "MessagingInputError":
    case "SocialInputError": return 400;
    case "SocialDeniedError":
    case "SocialModerationDenied":
    case "MessagingDenied":
    case "MessageModerationDenied":
    case "SocialConsentDenied": return 403;
    case "MessagingConflict":
    case "SocialConflictError": return 409;
    case "MessagingRateLimited": return 429;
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
  consumeWindow: ConsumeRouteWindow, clock: () => number) {
  const uncertainKeys = new Set<string>();
  return async (req: IncomingMessage, url: URL, match: RouteMatch, now: number, requestId: string): Promise<SocialResponse> => {
    const authorization = req.headersDistinct.authorization;
    const parsed = authorization?.length === 1 ? parseAuthorization(authorization[0]) : null;
    const verify = (at: number) => parsed?.ok ? keys?.verify(parsed.key, { now: at, requiredScope: "read" }) : undefined;
    const verified = verify(now);
    let binding: SocialPrincipalBinding | null = null;
    let principalId: string | null = null;
    let bindingFailed = false;
    if (verified?.ok && options) {
      try {
        binding = options.bind(verified.key.id);
        if (binding !== null) principalId = identifier(binding.principalId);
      } catch { bindingFailed = true; }
    }
    // Charge the matched route's configured window before awaiting input or
    // reserving a mutation. Stable principal budgets survive key rotation;
    // the verified-but-unbound fallback is a different identity namespace.
    const quotaSubject = principalId !== null ? principalSubject(principalId) :
      verified?.ok ? keySubject(verified.key.id) : null;
    const quota = consumeWindow(match, quotaSubject, now, req);
    const headers = { ...rateLimitHeaders(quota), "cache-control": "no-store" };
    const reply: Reply = (status, body) => ({ status, body, headers });
    const error = (status: number, code: ErrorCode, message: string) => reply(status, apiError(code, message, requestId));
    const failure = (code: Parameters<typeof mapRequestError>[0] = "internal"): SocialResponse => ({
      ...mapRequestError(code, requestId), headers,
    });
    const unauthorized = (): SocialResponse => ({
      ...error(401, "unauthorized", translate("error.social-read-credential-required")),
      headers: { ...headers, "WWW-Authenticate": "Bearer" },
    });
    const forbidden = () => error(403, "unauthorized", translate("error.social-grant-or-access-required"));
    const missing = () => error(404, "not_found", translate("error.record-not-found"));
    const uncertain = () => error(409, "reconciliation-required", translate("error.an-earlier-social-mutation-outcome-may-be-unknown-do-not-retry"));
    const denial = (status: number, retryAt?: number): SocialResponse => {
      if (status === 400) return failure("bad_request");
      if (status === 403) return forbidden();
      if (status !== 429) return error(409, "bad_request", translate("error.social-state-conflicts-with-request"));
      // A stored rejection stays a rejection on exact replay. The delay is
      // advice for a new attempt, not an instruction to re-execute that key.
      const fallback = options?.messaging?.service.rateWindowSeconds;
      if (retryAt === undefined && fallback === undefined) return failure();
      if (retryAt !== undefined && (!Number.isSafeInteger(retryAt) || retryAt < 0)) return failure();
      const currentAt = clock();
      if (!Number.isSafeInteger(currentAt) || currentAt < 0) return failure();
      const responseAt = Math.max(now, currentAt);
      const domainWait = retryAt === undefined ? fallback! : Math.max(1, retryAt - responseAt);
      const routeWait = quota.remaining === 0 ? quota.resetAt - responseAt : 0;
      const response = error(429, "rate_limited", translate("error.message-budget-exceeded"));
      return { ...response, headers: { ...headers, "Retry-After": String(Math.max(1, domainWait, routeWait)) } };
    };
    const retryTime = (cause: unknown): number | undefined => {
      if (!(cause instanceof MessagingRateLimited)) return undefined;
      // Domain admission happens after body ingestion, on its own current
      // clock. The request start time is not the denial's observation time.
      const retryAt = cause.observedAt + cause.retryAfterSeconds;
      return Number.isSafeInteger(retryAt) ? retryAt : undefined;
    };

    if (isExhausted(quota)) return error(429, "rate_limited", translate("error.social-rate-limit-exceeded"));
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
        return error(400, "bad_request", translate("error.a-single-idempotency-key-is-required"));
      if (!options || !(options.backend instanceof SocialBackend))
        return error(501, "not_implemented", translate("error.social-service-is-not-configured"));
      const messagingRoute = isMessagingRoute(match.route.path);
      const messaging = options.messaging;
      if (messagingRoute && (!(messaging instanceof MessagingBackend) || messaging.social !== options.backend))
        return error(501, "not_implemented", translate("error.messaging-service-is-not-configured"));
      if (!binding || principalId === null || (write && binding.canWrite !== true)) return forbidden();
      if (!Array.isArray(binding.roles)) return failure();
      const { body, hasBody } = await readBody(req);
      if (write !== hasBody) return failure("bad_request");

      // A grant can change while awaiting body input. Require the same principal
      // with current authorization after the await and do not retain old grants.
      // Read the injected clock again: a key that expired during the upload is
      // refused (never earlier than the request start; a bad reading fails closed).
      const currentKey = verify(Math.max(now, clock()));
      if (!currentKey?.ok || currentKey.key.id !== verified.key.id) return unauthorized();
      const current = options.bind(currentKey.key.id);
      if (!current || current.principalId !== principalId || (write && current.canWrite !== true) || !Array.isArray(current.roles))
        return forbidden();
      const identity: CommunityIdentity = {
        principalId,
        credential: { id: currentKey.key.id, scopes: [...currentKey.key.scopes] },
        roles: structuredClone(current.roles),
        chatProjects: messagingRoute && current.chatProjects !== undefined
          ? strings(current.chatProjects).map(identifier) : [],
      };
      if (!write) {
        if (!messagingRoute) return query(options, identity, match, url, reply, missing);
        const result = messagingQuery(messaging!, identity, match, url);
        return result === null ? missing() : reply(200, result);
      }
      if (key === undefined) return failure();
      const namespace = fingerprint("social:idempotency", principalId, key);
      const recordId = "social-record-" + namespace;
      const run = messagingRoute
        ? prepareMessagingMutation(messaging!, identity, match, body, recordId)
        : prepareMutation(options, identity, match, body, recordId);
      const hash = fingerprint(match.route.path, JSON.stringify(match.params), body);
      const idRequired = messagingRoute ? messagingIdRequired(match.route.path) : ["/social/posts", "/social/moderation/actions", "/social/moderation/:actionId/appeal"].includes(match.route.path);
      const validatedAck = (stored: unknown): Acknowledgement => {
        const ack = checkAck(stored, idRequired);
        if (ack.id !== undefined) {
          if (match.route.path === "/social/posts") {
            if (options.backend.service.ownerOf({ kind: "post", id: ack.id }) !== principalId)
              throw new Error("social post acknowledgement owner unavailable");
          } else if (ack.id !== recordId) {
            throw new Error("social record acknowledgement mismatch");
          }
        }
        return ack;
      };
      if (uncertainKeys.has(namespace)) return uncertain();
      try {
        const reservation = options.idempotency.begin(namespace, hash);
        if (reservation.state === "pending") return uncertain();
        if (reservation.state === "conflict") return error(409, "idempotency-conflict", translate("error.key-already-used-for-a-different-request"));
        if (reservation.state === "completed") {
          const { status, body: stored } = reservation.response;
          if (status === 200) return reply(200, validatedAck(stored));
          if ([400, 403, 409, 429].includes(status) && stored === null) return denial(status, reservation.response.retryAt);
          throw new Error("invalid stored social acknowledgement");
        }
        let response: StoredResponse;
        try {
          response = { status: 200, body: validatedAck(run()) };
        } catch (cause) {
          const status = denied(cause);
          if (status === null) throw cause;
          const retryAt = retryTime(cause);
          response = { status, body: null, ...(retryAt === undefined ? {} : { retryAt }) };
        }
        options.idempotency.complete(namespace, hash, response);
        return response.status === 200 ? reply(200, response.body) : denial(response.status, response.retryAt);
      } catch (cause) {
        uncertainKeys.add(namespace);
        if (cause instanceof CompliancePendingError) throw cause;
        return uncertain();
      }
    } catch (cause) {
      if (cause instanceof CompliancePendingError) return error(501, cause.code, translate("error.compliance-approval-pending"));
      if (cause instanceof LaunchpadInputError) return failure(cause.code);
      const status = denied(cause);
      return status === null ? failure() : denial(status, retryTime(cause));
    }
  };
}
