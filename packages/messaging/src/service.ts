import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { decodeCursor, encodeCursor, paginate, MAX_LIMIT, rollingBudget, type Page } from "@bark/api";
import { requireReconCompliance } from "@bark/compliance";
import {
  FileCommunityRepository, InMemoryCommunityRepository, hasRole, requireRead,
  abuseMetrics, abuseReviewExport, assessAbuse, parseAbusePolicy, pendingAbuseAppeal,
  validateAbuseAssessment, conservativeContentDecision, sanitize, validateAllowedHosts,
  type AbuseAssessment, type AbuseEvidence, type AbusePrior, type AppealRecord,
  type CommunityIdentity, type CommunityRepository, type MarkupNode,
} from "@bark/community";
import { detectSecret } from "@bark/support";
import { requireRoomCompliance, type Eligibility } from "./gates.js";
import type {
  ChannelDigest, ChannelDigestAuthor, ChannelDigestWindow, Conversation, ConversationSummary, Membership, Message, MessageEvent,
  MessageModerationPort, MessageRequest, MessageScope, MessageTarget, MessagingOptions, MessagingPageOptions, MessagingRecord,
  RequestState, Room, RoomInput,
} from "./types.js";

export class MessagingDenied extends Error {
  override readonly name = "MessagingDenied";
  constructor() { super("Messaging access denied"); }
}
export class MessagingInputError extends Error {
  override readonly name = "MessagingInputError";
  constructor() { super("Invalid messaging input"); }
}
export class MessagingConflict extends Error {
  override readonly name = "MessagingConflict";
  constructor() { super("Messaging state conflicts with request"); }
}
export class MessagingRateLimited extends Error {
  override readonly name = "MessagingRateLimited";
  constructor(readonly retryAfterSeconds: number, readonly observedAt: number) { super("Messaging rate limit exceeded"); }
}

function invalid(): never { throw new MessagingInputError(); }
function denied(): never { throw new MessagingDenied(); }
function conflict(): never { throw new MessagingConflict(); }
/** With the `u` flag the surrogate range matches only an unpaired surrogate. No
 * page cursor can name such an id. */
function id(value: unknown): asserts value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 256 ||
      /[\s\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(value)) invalid();
}
function time(value: unknown): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) invalid();
}
function positive(value: unknown): asserts value is number {
  time(value);
  if (value === 0) invalid();
}
/** The last second a JavaScript Date can show. A later clock reading is a host fault. */
const LAST_SECOND = 8_640_000_000_000;
/** Up to this retention, `at + retentionSeconds` is a safe integer for every clock reading. */
const MAX_RETENTION_SECONDS = Number.MAX_SAFE_INTEGER - LAST_SECOND;
function exact(value: unknown, keys: readonly string[]): asserts value is Record<string, unknown> {
  if (value === null || typeof value !== "object" ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      Reflect.ownKeys(value).length !== keys.length ||
      !keys.every(key => {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        return descriptor?.enumerable && "value" in descriptor;
      })) invalid();
}
function actor(identity: CommunityIdentity): string {
  try { requireRead(identity); id(identity.principalId); }
  catch { return denied(); }
  return identity.principalId;
}
function scopeCheck(scope: MessageScope): void {
  exact(scope, ["kind", "id"]); id(scope.id);
  if (scope.kind !== "room" && scope.kind !== "dm") invalid();
}
function sameScope(a: MessageScope, b: MessageScope): boolean {
  return a.kind === b.kind && a.id === b.id;
}
const pair = (a: string, b: string): readonly [string, string] => a < b ? [a, b] : [b, a];
const pairKey = (a: string, b: string): string => JSON.stringify(pair(a, b));
const membershipKey = (roomId: string, principalId: string): string => JSON.stringify([roomId, principalId]);

function sanitized(text: string, hosts: readonly string[], enforceContentPolicy = true): readonly MarkupNode[] {
  if (typeof text !== "string" || !text.trim() || text.length > 16_000 || detectSecret(text)) invalid();
  let content: readonly MarkupNode[];
  try { content = sanitize(text, hosts); } catch { return invalid(); }
  if (!content.some(node => node.text.trim()) ||
      detectSecret(content.map(node => node.text).join("")) ||
      content.some(node => detectSecret(node.text) || (node.kind === "link" && detectSecret(node.href)))) invalid();
  // Explicit local hosts are structural admission only, not assessed safety.
  // TODO(Q04): reviewed link/media admission and historical disclosure policy.
  if (enforceContentPolicy && conservativeContentDecision(content, hosts.length > 0).decision !== "allow") invalid();
  return content;
}
/** Revalidate historical accepted link hosts without granting them to new messages. */
function storedContent(original: string, content: readonly MarkupNode[]): readonly MarkupNode[] {
  if (!Array.isArray(content)) invalid();
  const hosts = content.flatMap(node => node.kind === "link" ? [new URL(node.href).hostname] : []);
  const normalized = sanitized(original, hosts, false);
  if (!isDeepStrictEqual(normalized, content)) invalid();
  return normalized;
}
function roomInput(input: RoomInput, enforceContentPolicy = true): RoomInput {
  if (!input || typeof input !== "object") invalid();
  const extra = input.kind === "group" ? [] : input.kind === "holder-gated" ? ["projectId", "assetId"] :
    input.kind === "project" || input.kind === "tier-gated" ? ["projectId"] : invalid();
  exact(input, ["kind", "title", ...extra]);
  if (typeof input.title !== "string" || input.title.trim() !== input.title || input.title.length > 120) invalid();
  // A title is plain text, not another markup surface or credential field.
  const title = sanitized(input.title, [], enforceContentPolicy);
  if (title.length !== 1 || title[0].kind !== "text" || title[0].text !== input.title || /[\r\n]/u.test(input.title)) invalid();
  if (input.kind !== "group") id(input.projectId);
  if (input.kind === "holder-gated") id(input.assetId);
  return structuredClone(input);
}

type Relation = ReturnType<MessagingOptions["relationship"]>;
/** Whether one person may invite or write to the other. A block by either side, an
 * unknown person and any answer that is not a plain yes all say no. */
function contactAllowed(relation: Relation): boolean { return relation === "friends" || relation === "others"; }

interface ContentRevision { readonly original: string; readonly content: readonly MarkupNode[] }
type GuardedWrite = Extract<MessagingRecord, { readonly abuse?: unknown }>;
type Charge = {
  readonly at: number; readonly actorId: string; readonly roomId?: string; readonly request?: boolean; readonly invite?: boolean;
  readonly messageId?: string; readonly revision?: number; readonly accountCreatedAt?: number | null;
};

interface State {
  readonly rooms: Map<string, Room>;
  readonly memberships: Map<string, Membership>;
  readonly conversations: Map<string, Conversation>;
  readonly pairConversations: Map<string, Conversation>;
  readonly requests: Map<string, MessageRequest>;
  readonly pairRequests: Map<string, MessageRequest>;
  /** Request id to the person who blocked it. Only that person is told. */
  readonly requestBlocks: Map<string, string>;
  readonly messages: Map<string, Message>;
  readonly content: Map<string, ContentRevision>;
  readonly contentHistory: Map<string, Map<number, ContentRevision>>;
  readonly events: MessageEvent[];
  readonly charges: Charge[];
  readonly abuseEvidence: Map<string, AbuseEvidence>;
  readonly abuseHolds: Map<string, string>;
  readonly abuseAppeals: Map<string, AppealRecord>;
  readonly throttleUntil: Map<string, number>;
  readonly recordIds: Set<string>;
  abuseConfigured: boolean;
  lastAt: number;
}
function getMember(s: State, roomId: string, principalId: string): Membership | undefined {
  return s.memberships.get(membershipKey(roomId, principalId));
}
function scopeMember(s: State, scope: MessageScope, principal: string): boolean {
  if (scope.kind === "room") return getMember(s, scope.id, principal)?.state === "active";
  const conversation = s.conversations.get(scope.id);
  return conversation?.participants.includes(principal) === true &&
    s.pairRequests.get(pairKey(...conversation.participants))?.state !== "blocked";
}
function messageEvent(s: State, event: MessagingRecord, message: Message, kind: MessageEvent["kind"]): void {
  s.messages.set(message.id, message);
  s.events.push({ id: event.id, messageId: message.id, revision: message.revision, state: message.state, kind, at: event.at });
}
/** Copied states share the inner history maps. A replay therefore copies such a
 * map before adding a revision. `own` holds these copies, which no other state has. */
function rememberContent(s: State, own: WeakSet<object>, message: Message, source: ContentRevision): void {
  s.content.set(message.id, source);
  let history = s.contentHistory.get(message.id);
  if (!history || !own.has(history)) {
    history = new Map(history);
    own.add(history);
    s.contentHistory.set(message.id, history);
  }
  history.set(message.revision, source);
}
function charge(s: State, r: GuardedWrite, message: Message): void {
  s.charges.push({ at: r.at, actorId: r.actorId,
    ...(message.scope.kind === "room" ? { roomId: message.scope.id, messageId: message.id, revision: message.revision,
      accountCreatedAt: r.abuse?.accountCreatedAt ?? null } : {}) });
}
function evidence(s: State, id: string, at: number, assessment: AbuseAssessment): void {
  s.abuseEvidence.set(id, { synthetic: true, id, at, assessment, appeal: "unfiled" });
}
function abuseWrite(s: State, r: GuardedWrite, message: Message): void {
  // Journal metadata is atomic with the affected revision. It cannot be
  // omitted on later room writes after guard adoption, nor introduced for DMs.
  if (s.abuseHolds.has(message.id)) invalid();
  if (!Object.hasOwn(r, "abuse")) {
    if (message.scope.kind === "room" && s.abuseConfigured) invalid();
    return;
  }
  if (message.scope.kind !== "room") invalid();
  const meta = r.abuse;
  exact(meta, ["synthetic", "accountCreatedAt", "assessment"]);
  if (meta.synthetic !== true) invalid();
  if (meta.accountCreatedAt !== null) {
    time(meta.accountCreatedAt);
    if (meta.accountCreatedAt > r.at) invalid();
  }
  validateAbuseAssessment(meta.assessment);
  if (meta.assessment.retryAfterSeconds !== null) invalid();
  s.abuseConfigured = true;
  if (meta.assessment.reasons.length > 0) {
    evidence(s, r.id, r.at, meta.assessment);
    s.abuseHolds.set(message.id, r.id);
  }
}
function throttleKey(roomId: string, actorId: string): string {
  return JSON.stringify([roomId, actorId]);
}
/** As in `storedContent`, a stored reason keeps every check except the current content policy. */
function appealReason(reason: string, enforceContentPolicy = true): void {
  if (typeof reason !== "string" || reason.length > 2000) invalid();
  sanitized(reason, [], enforceContentPolicy);
}
function validateConversation(s: State, conversation: Conversation, at: number, expected: readonly [string, string], origin: Conversation["origin"]): void {
  exact(conversation, ["id", "participants", "origin", "createdAt"]);
  id(conversation.id);
  if (conversation.createdAt !== at || conversation.origin !== origin ||
      !isDeepStrictEqual(conversation.participants, expected) || expected[0] === expected[1] ||
      s.conversations.has(conversation.id) || s.pairConversations.has(pairKey(...expected))) invalid();
  s.conversations.set(conversation.id, conversation);
  s.pairConversations.set(pairKey(...expected), conversation);
}
function requestShape(request: MessageRequest): void {
  exact(request, ["id", "senderId", "recipientId", "createdAt", "updatedAt", "state"]);
  id(request.id); id(request.senderId); id(request.recipientId);
  time(request.createdAt); time(request.updatedAt);
  if (request.senderId === request.recipientId || !["pending", "accepted", "declined", "blocked"].includes(request.state)) invalid();
}
function requestDecision(prior: MessageRequest, by: string, decision: Exclude<RequestState, "pending">): boolean {
  if (decision === "blocked") return prior.state !== "blocked" &&
    (by === prior.recipientId || (prior.state === "accepted" && by === prior.senderId));
  return prior.state === "pending" && by === prior.recipientId && (decision === "accepted" || decision === "declined");
}

function emptyState(): State {
  return {
    rooms: new Map(), memberships: new Map(), conversations: new Map(), pairConversations: new Map(),
    requests: new Map(), pairRequests: new Map(), requestBlocks: new Map(), messages: new Map(), content: new Map(), contentHistory: new Map(), events: [], charges: [],
    abuseEvidence: new Map(), abuseHolds: new Map(), abuseAppeals: new Map(), throttleUntil: new Map(), recordIds: new Set(), abuseConfigured: false, lastAt: 0,
  };
}
/** The same facts in new containers, for `replay` to extend. States may share the
 * facts, because replay replaces a fact and never edits it. The inner history
 * maps are shared as well: see `rememberContent`. */
function copyState(s: State): State {
  return {
    rooms: new Map(s.rooms), memberships: new Map(s.memberships), conversations: new Map(s.conversations), pairConversations: new Map(s.pairConversations),
    requests: new Map(s.requests), pairRequests: new Map(s.pairRequests), requestBlocks: new Map(s.requestBlocks),
    messages: new Map(s.messages), content: new Map(s.content),
    contentHistory: new Map(s.contentHistory), events: [...s.events], charges: [...s.charges],
    abuseEvidence: new Map(s.abuseEvidence), abuseHolds: new Map(s.abuseHolds), abuseAppeals: new Map(s.abuseAppeals),
    throttleUntil: new Map(s.throttleUntil), recordIds: new Set(s.recordIds), abuseConfigured: s.abuseConfigured, lastAt: s.lastAt,
  };
}
/** `state` is the replay of exactly `records`, the detached copies that the
 * repository handed out while `reader` was its reader. Not changed once
 * another call can hold it. */
interface Replayed {
  readonly state: State;
  readonly records: MessagingRecord[];
  readonly reader: () => readonly MessagingRecord[];
}
/** What one call works with: the state at `at`, and the replay it came from. */
type Snapshot = State & { readonly at: number; readonly from: Replayed };

/** Validate every historical transition, including superseded content. External
 * grants/evidence are checked at live access; replay is not proof that they
 * were authentic in the past. No raw journal returned to participants.
 * `s` is extended in place with the same checks when given; after a throw it
 * is partly updated and must be discarded. */
function replay(records: readonly MessagingRecord[], s: State = emptyState()): State {
  const own = new WeakSet<object>();
  for (const r of records) {
    id(r.id); time(r.at);
    if (r.at < s.lastAt || s.recordIds.has(r.id)) invalid();
    s.recordIds.add(r.id); s.lastAt = r.at;
    const base = ["id", "at", "kind"];
    if (r.kind !== "expired") { id(r.actorId); base.push("actorId"); }
    switch (r.kind) {
      case "room": {
        exact(r, [...base, "room"]);
        const keys = ["id", "ownerId", "createdAt", "kind", "title"];
        if (r.room?.kind !== "group") keys.push("projectId");
        if (r.room?.kind === "holder-gated") keys.push("assetId");
        exact(r.room, keys);
        const { id: roomId, ownerId, createdAt, ...input } = r.room;
        id(roomId); id(ownerId); roomInput(input, false);
        if (ownerId !== r.actorId || createdAt !== r.at || s.rooms.has(roomId)) invalid();
        s.rooms.set(roomId, r.room);
        s.memberships.set(membershipKey(roomId, ownerId),
          { roomId, principalId: ownerId, state: "active", updatedAt: r.at });
        break;
      }
      case "membership": {
        exact(r, [...base, "membership"]);
        const m = r.membership;
        exact(m, ["roomId", "principalId", "state", "updatedAt"]);
        id(m.roomId); id(m.principalId);
        const room = s.rooms.get(m.roomId), prior = getMember(s, m.roomId, m.principalId)?.state;
        if (!room || m.updatedAt !== r.at || prior === m.state ||
            (m.state === "invited" ? (r.actorId !== room.ownerId || r.actorId === m.principalId || prior === "active") :
              m.state === "active" ? (r.actorId !== m.principalId || (prior !== "invited" && r.actorId !== room.ownerId)) :
              m.state === "left" ? (!prior || (r.actorId !== m.principalId && r.actorId !== room.ownerId)) : true)) invalid();
        s.memberships.set(membershipKey(m.roomId, m.principalId), m);
        // Each invite counts, also a new one after the person left. Accepting or leaving costs nothing.
        if (m.state === "invited") s.charges.push({ at: r.at, actorId: r.actorId, invite: true });
        break;
      }
      case "conversation": {
        exact(r, [...base, "conversation"]);
        const participants = r.conversation.participants;
        if (!Array.isArray(participants) || participants.length !== 2 || !participants.includes(r.actorId)) invalid();
        id(participants[0]); id(participants[1]);
        if (s.pairRequests.get(pairKey(participants[0], participants[1]))?.state === "blocked") invalid();
        validateConversation(s, r.conversation, r.at, pair(participants[0], participants[1]), "friends");
        break;
      }
      case "request": {
        exact(r, [...base, "request"]);
        const req = r.request;
        requestShape(req);
        if (req.senderId !== r.actorId || req.state !== "pending" || req.createdAt !== r.at || req.updatedAt !== r.at ||
            s.requests.has(req.id) || s.pairRequests.has(pairKey(req.senderId, req.recipientId))) invalid();
        s.requests.set(req.id, req);
        s.pairRequests.set(pairKey(req.senderId, req.recipientId), req);
        s.charges.push({ at: r.at, actorId: r.actorId, request: true });
        break;
      }
      case "request-decision": {
        exact(r, [...base, "request", "conversation"]);
        const req = r.request;
        requestShape(req);
        const prior = s.requests.get(req.id);
        if (!prior || req.state === "pending" || !requestDecision(prior, r.actorId, req.state) ||
            !isDeepStrictEqual(req, { ...prior, state: req.state, updatedAt: r.at })) invalid();
        const k = pairKey(req.senderId, req.recipientId);
        if (req.state === "accepted") {
          const existing = s.pairConversations.get(k);
          if (!existing) {
            if (!r.conversation) invalid();
            validateConversation(s, r.conversation, r.at, pair(req.senderId, req.recipientId), "request");
          } else if (r.conversation !== null) invalid();
        } else if (r.conversation !== null) invalid();
        s.requests.set(req.id, req); s.pairRequests.set(k, req);
        if (req.state === "blocked") s.requestBlocks.set(req.id, r.actorId);
        break;
      }
      case "sent":
      case "edited": {
        exact(r, [...base, "message", "original", ...(Object.hasOwn(r, "abuse") ? ["abuse"] : [])]);
        const m = r.message;
        exact(m, ["id", "scope", "authorId", "createdAt", "updatedAt", "expiresAt", "revision", "state", "content"]);
        id(m.id); id(m.authorId); scopeCheck(m.scope); time(m.createdAt); time(m.expiresAt); positive(m.revision);
        if (m.state !== "active" || m.updatedAt !== r.at || m.authorId !== r.actorId ||
            m.expiresAt <= r.at || !scopeMember(s, m.scope, r.actorId)) invalid();
        storedContent(r.original, m.content);
        const prior = s.messages.get(m.id);
        if (r.kind === "sent") {
          if (prior || m.createdAt !== r.at || m.revision !== 1) invalid();
        } else if (!prior || prior.state !== "active" || !isDeepStrictEqual(m, {
          ...prior, revision: prior.revision + 1, updatedAt: r.at, content: m.content,
        })) invalid();
        abuseWrite(s, r, m);
        rememberContent(s, own, m, { original: r.original, content: m.content });
        messageEvent(s, r, m, r.kind); charge(s, r, m);
        break;
      }
      case "reverted": {
        exact(r, [...base, "messageId", "targetRevision", ...(Object.hasOwn(r, "abuse") ? ["abuse"] : [])]);
        id(r.messageId); positive(r.targetRevision);
        const prior = s.messages.get(r.messageId);
        if (!prior || prior.state !== "active" || prior.authorId !== r.actorId || r.at >= prior.expiresAt ||
            !scopeMember(s, prior.scope, r.actorId) || r.targetRevision >= prior.revision) invalid();
        const source = s.contentHistory.get(prior.id)?.get(r.targetRevision);
        if (!source) invalid();
        const message: Message = { ...prior, content: source.content, revision: prior.revision + 1, updatedAt: r.at };
        abuseWrite(s, r, message);
        rememberContent(s, own, message, source);
        messageEvent(s, r, message, "reverted");
        charge(s, r, message);
        break;
      }
      case "deleted":
      case "restored":
      case "expired": {
        exact(r, [...base, "messageId", ...(r.kind === "restored" && Object.hasOwn(r, "abuse") ? ["abuse"] : [])]);
        id(r.messageId);
        const prior = s.messages.get(r.messageId);
        if (!prior || prior.state === "expired") invalid();
        const revision = prior.revision + 1;
        if (r.kind === "expired") {
          if (r.at < prior.expiresAt) invalid();
          const { content: _unused, ...tombstone } = prior;
          messageEvent(s, r, { ...tombstone, revision, state: "expired", updatedAt: r.at }, "expired");
          s.content.delete(prior.id); s.contentHistory.delete(prior.id);
          break;
        }
        if (prior.authorId !== r.actorId || r.at >= prior.expiresAt ||
            (r.kind === "restored" && !scopeMember(s, prior.scope, r.actorId))) invalid();
        if (r.kind === "deleted") {
          if (prior.state !== "active") invalid();
          const { content: _unused, ...tombstone } = prior;
          messageEvent(s, r, { ...tombstone, revision, state: "deleted", updatedAt: r.at }, "deleted");
        } else {
          if (prior.state !== "deleted") invalid();
          const source = s.content.get(prior.id);
          if (!source) invalid();
          const message: Message = { ...prior, content: source.content, revision, state: "active", updatedAt: r.at };
          abuseWrite(s, r, message);
          rememberContent(s, own, message, source);
          messageEvent(s, r, message, "restored");
          charge(s, r, message);
        }
        break;
      }
      case "abuse-throttled": {
        exact(r, [...base, "roomId", "assessment"]);
        id(r.roomId);
        if (getMember(s, r.roomId, r.actorId)?.state !== "active") invalid();
        validateAbuseAssessment(r.assessment);
        const retry = r.assessment.retryAfterSeconds;
        if (retry === null) invalid();
        const key = throttleKey(r.roomId, r.actorId);
        if ((s.throttleUntil.get(key) ?? 0) > r.at) invalid();
        const until = r.at + retry; time(until);
        s.throttleUntil.set(key, until);
        s.abuseConfigured = true;
        evidence(s, r.id, r.at, r.assessment);
        break;
      }
      case "abuse-appeal": {
        exact(r, [...base, "messageId", "appeal"]);
        id(r.messageId);
        const hold = s.abuseHolds.get(r.messageId), target = s.messages.get(r.messageId);
        const prior = hold ? s.abuseEvidence.get(hold) : undefined;
        if (!hold || !prior || target?.authorId !== r.actorId) invalid();
        exact(r.appeal, ["id", "actionId", "appellantId", "reason", "createdAt"]);
        if (r.appeal.id !== r.id || r.appeal.actionId !== hold || r.appeal.appellantId !== r.actorId ||
            r.appeal.createdAt !== r.at) invalid();
        appealReason(r.appeal.reason, false);
        s.abuseEvidence.set(hold, pendingAbuseAppeal(prior));
        s.abuseAppeals.set(r.id, { state: "pending", appeal: r.appeal });
        break;
      }
      default: invalid();
    }
  }
  return s;
}

export function messagingPageScope(viewer: string, scope: MessageScope, list: "messages" | "events"): string {
  return "messaging:" + createHash("sha256").update(JSON.stringify([viewer, scope.kind, scope.id, list])).digest("hex");
}

/** The entries after the cursor. `all` is the whole list of one scope, before any
 * entry is hidden from this viewer. So a position still holds when its own entry
 * has since been hidden. A cursor that names no entry of this list restarts it.
 * `page` refuses a malformed cursor or one of another list. */
function afterCursor<T extends { readonly id: string }>(all: T[], options: MessagingPageOptions, cursorScope: string): T[] {
  const position = options.after === undefined ? null : decodeCursor(options.after, cursorScope);
  return position === null ? all : all.slice(all.findIndex(entry => entry.id === position) + 1);
}
function pageLimit(limit: number | undefined): number {
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT)) invalid();
  return limit ?? 50;
}
/** One page of `items`, which already start after the cursor. */
function page<T extends { readonly id: string }>(items: T[], options: MessagingPageOptions, cursorScope: string): Page<T> {
  if (options.after !== undefined && decodeCursor(options.after, cursorScope) === null) invalid();
  return structuredClone(paginate(items, pageLimit(options.limit), undefined, cursorScope));
}

/** Private local reference service over one append-only journal. Trusted
 * in-process host supplies the clock, repository and identity/evidence ports.
 * No network transport, credentials, payments or moderation grants inferred. */
export class MessagingService {
  private uncertain = false;
  private sweeping = false;
  private lastClock = 0;
  /** The last validated replay that the repository vouched for. Another call may
   * still hold it, so it is replaced and never changed. It holds private text:
   * a # field stays out of a serialized or logged service. */
  #kept?: Replayed;
  private readonly options: MessagingOptions;
  private readonly hosts: readonly string[];

  constructor(private readonly repository: CommunityRepository<MessagingRecord>, private readonly clock: () => number,
    options: MessagingOptions) {
    for (const k of ["retentionSeconds", "windowSeconds", "accountMax", "roomMax", "requestMax", "inviteMax"] as const) positive(options[k]);
    // A deadline that can overflow is a fault of this setting, never of a sender.
    if (options.retentionSeconds > MAX_RETENTION_SECONDS) invalid();
    if (options.requestMax >= options.accountMax || typeof options.relationship !== "function" ||
        typeof options.eligibility !== "function" || (options.moderationSnapshot !== undefined && options.moderation === undefined)) invalid();
    validateAllowedHosts(options.allowedHosts ?? []);
    this.hosts = Object.freeze([...(options.allowedHosts ?? [])]);
    for (const hook of [options.accountCreatedAt, options.moderation, options.moderationSnapshot]) if (hook !== undefined && typeof hook !== "function") invalid();
    const { captureModerationPort, ...serviceOptions } = options;
    this.options = Object.freeze({ ...serviceOptions, abuse: options.abuse === undefined ? undefined : parseAbusePolicy(options.abuse) });
    this.state(); // validate complete historical journal on reopen
    captureModerationPort?.(this.#moderationPort());
  }
  static memory(clock: () => number, options: MessagingOptions): MessagingService {
    return new MessagingService(new InMemoryCommunityRepository(() => new Date(clock() * 1000).toISOString()), clock, options);
  }
  static file(path: string, clock: () => number, options: MessagingOptions): MessagingService {
    return new MessagingService(new FileCommunityRepository(path, () => new Date(clock() * 1000).toISOString()), clock, options);
  }
  /** Conservative wait for a replayed quota refusal lacking its original delay. */
  get rateWindowSeconds(): number { return this.options.windowSeconds; }
  private reading(): number {
    // A bad clock reading is a host fault, not caller input. It must never
    // surface as MessagingInputError (HTTP 400, stored against the idempotency key).
    const at = this.clock();
    if (!Number.isSafeInteger(at) || at < 0 || at > LAST_SECOND) throw new Error("Messaging clock unavailable");
    return at;
  }
  private requireCertain(): void {
    if (this.uncertain) throw new Error("Messaging journal outcome unknown; reopen and validate");
  }
  private rawState(): State {
    this.requireCertain();
    try { return this.load().state; }
    catch { throw new Error("Invalid messaging journal"); }
  }
  /** Whether the repository can name the records that came after a known one. */
  private get incremental(): boolean { return typeof this.repository.since === "function"; }
  /** The records after `from`, or undefined when the repository does not vouch
   * that its present reader starts with exactly the records of `from`. A
   * repository without `since` vouches for nothing. So its journal is read once
   * and held against `from`, whose replay then serves the whole call. */
  private added(from: Replayed): readonly MessagingRecord[] | undefined {
    if (!this.incremental) return this.rows(from.records).slice(from.records.length);
    if (this.repository.all !== from.reader) return undefined;
    return this.repository.since?.(from.records.length, from.records.at(-1)?.id ?? "", from.reader);
  }
  private extend(from: Replayed, added: readonly MessagingRecord[]): Replayed {
    return { state: replay(added, copyState(from.state)), records: [...from.records, ...added], reader: from.reader };
  }
  /** Read the whole journal. It must still start with the records in `prefix`. */
  private rows(prefix: readonly MessagingRecord[], reader = this.repository.all): MessagingRecord[] {
    const records = [...reader.call(this.repository)];
    if (prefix.some((record, i) => !isDeepStrictEqual(records[i], record))) throw new Error("Invalid messaging journal");
    return records;
  }
  private readAll(prefix: readonly MessagingRecord[] = []): Replayed {
    const reader = this.repository.all, records = this.rows(prefix, reader);
    return { state: replay(records), records, reader };
  }
  /** The replay of the whole journal as it is now. The kept replay is only a
   * start: on every call the repository must confirm it and name what came
   * after. A refused record leaves it as it was, so it is refused again.
   * Without `since` nothing is kept, and one read is the journal as it is now. */
  private load(): Replayed {
    if (!this.incremental) return this.readAll();
    const kept = this.#kept, added = kept && this.added(kept);
    if (kept && added?.length === 0) return kept;
    return this.confirm(kept && added ? this.extend(kept, added) : this.readAll());
  }
  /** Keep `from` if the repository vouches for it, and return what is current.
   * The repository is host code, so the journal can grow inside this question
   * too, whatever it answers. So the named records are applied to the result
   * before anything is kept. If one of them is refused, the kept replay stays as
   * it was. After a refusal to answer, nothing is kept and the journal is read in
   * full, even if `from` was just read that way. It asks only once, so a busy
   * journal cannot hold a call here. */
  private confirm(from: Replayed): Replayed {
    const added = this.added(from), current = added && added.length > 0 ? this.extend(from, added) : from;
    this.#kept = added && from;
    return added ? current : this.readAll(from.records);
  }
  private base(at: number, actorId: string) { return { id: "message-event-" + randomUUID(), at, actorId }; }
  /** The last look before a write. Host code has run since `s` was read. If it
   * wrote a removal, this record must be refused, because a record behind such
   * a removal would make the whole journal invalid for good. */
  private append(s: Snapshot, record: MessagingRecord): void {
    const added = this.incremental ? undefined : this.added(s.from);
    const now = !added ? this.load() : added.length > 0 ? this.extend(s.from, added) : s.from;
    replay([record], copyState(now.state));
    if (Object.hasOwn(record, "abuse") || record.kind === "abuse-throttled" || record.kind === "abuse-appeal")
      requireReconCompliance("privacy");
    this.persist(record);
  }
  private persist(record: MessagingRecord): void {
    // The repository is host code, and an edited message shares its scope with
    // the kept state. So the repository gets a copy.
    const detached = structuredClone(record);
    try { this.repository.append(detached); }
    catch { this.uncertain = true; throw new Error("Messaging journal outcome unknown; reopen and validate"); }
  }
  private state(): Snapshot {
    const { now, at } = this.sweep();
    return { ...now.state, at, from: now };
  }
  /** Host code reached from `read` keeps its own refusal of a nested sweep. */
  private journal<T>(read: () => T): T {
    try { return read(); }
    catch (error) {
      if (error instanceof Error && error.message === "Messaging expiry already in progress") throw error;
      throw new Error("Invalid messaging journal");
    }
  }
  private exclusive<T>(run: () => T): T {
    if (this.sweeping) throw new Error("Messaging expiry already in progress");
    this.sweeping = true;
    try { return run(); } finally { this.sweeping = false; }
  }
  /** One durable record per expired message. The clock is host code that can
   * call this service or write this journal, so the journal is loaded before
   * it is read and asked again afterwards. Each expiry is read back from the
   * store and validated against one private copy of the state, so that copy
   * stays equal to a replay of the journal. A failure throws: records before
   * it stay durable, and the caller never sees the copy, nor is it kept.
   * The repository is host code too: a call it makes while records are being
   * written must not record an expiry that this sweep also records. */
  private sweep(): { readonly now: Replayed; readonly at: number; readonly expired: number } {
    this.requireCertain();
    const loaded = this.exclusive(() => this.journal(() => this.load()));
    const at = this.reading();
    this.requireCertain();
    return this.exclusive(() => {
      let now = this.journal(() => {
        const added = this.added(loaded);
        return !added ? this.readAll(loaded.records) : added.length > 0 ? this.extend(loaded, added) : loaded;
      });
      if (at < now.state.lastAt || at < this.lastClock) throw new Error("Messaging clock moved backwards");
      this.lastClock = at;
      let expired = 0, confirmed = now === loaded;
      for (;;) {
        const next = [...now.state.messages.values()].find(m => m.state !== "expired" && at >= m.expiresAt);
        if (at < now.state.lastAt || at < this.lastClock) throw new Error("Messaging clock moved backwards");
        if (!next) {
          // Without `since`, `now` is already all that the last read returned.
          if (confirmed || !this.incremental) break;
          // Records that arrive with the answer get the same two checks as all others.
          const last = now;
          now = this.journal(() => this.confirm(last));
          if (now === last) break;
          confirmed = true;
          continue;
        }
        confirmed = false;
        // Copied once. From here on `now` belongs to this sweep alone and grows in place.
        if (expired === 0) now = { ...now, state: copyState(now.state), records: [...now.records] };
        this.persist({ id: "message-event-" + randomUUID(), at, kind: "expired", messageId: next.id });
        expired += 1;
        this.journal(() => {
          const added = this.added(now);
          if (!added) { now = this.readAll(now.records); return; }
          replay(added, now.state);
          for (const record of added) now.records.push(record);
        });
        if (now.state.messages.get(next.id)?.state !== "expired") throw new Error("Invalid messaging journal");
      }
      return { now, at, expired };
    });
  }

  /** TODO(Q05): actual retention/erasure, legal hold, audit minimization and
   * backups require an approved policy. Expiration permanently suppresses
   * content in every local read/review, but raw append-only text stays private
   * in the journal, and in the records kept here in memory, until an
   * independently approved erasure design. */
  expire(): number {
    return this.sweep().expired;
  }
  private roomMetadata(s: State, roomId: string, principalId: string): Room {
    id(roomId);
    const room = s.rooms.get(roomId), membership = getMember(s, roomId, principalId);
    if (!room || (room.ownerId !== principalId && (!membership || membership.state === "left"))) return denied();
    return room;
  }
  /** Whether this person sees the room in their lists. Owners and active members
   * always do. An invited person does while the invite is allowed. */
  private roomListed(s: State, identity: CommunityIdentity, room: Room, relation = this.relations(identity)): boolean {
    const principal = identity.principalId, state = getMember(s, room.id, principal)?.state;
    return room.ownerId === principal || state === "active" || (state === "invited" && contactAllowed(relation(room.ownerId)));
  }
  /** The room for a read. A hidden invite is refused exactly like a room that does not exist. */
  private listedRoom(s: State, identity: CommunityIdentity, roomId: string): Room {
    const room = this.roomMetadata(s, roomId, identity.principalId);
    return this.roomListed(s, identity, room) ? room : denied();
  }
  private gate(room: Room, identity: CommunityIdentity, at: number): Eligibility {
    requireRoomCompliance(room);
    const eligibility = this.options.eligibility(structuredClone(room), identity, at);
    requireRoomCompliance(room);
    return eligibility;
  }
  private relationship(identity: CommunityIdentity, peerId: string) {
    if (identity.principalId === peerId) return denied();
    return this.options.relationship(identity, peerId);
  }
  /** One read asks the host once per person, so one list cannot contradict itself. */
  private relations(identity: CommunityIdentity): (peerId: string) => Relation {
    const asked = new Map<string, Relation>();
    return peerId => {
      const known = asked.get(peerId) ?? this.relationship(identity, peerId);
      asked.set(peerId, known);
      return known;
    };
  }
  private conversationAllowed(s: State, identity: CommunityIdentity, conversation: Conversation): boolean {
    if (!conversation.participants.includes(identity.principalId)) return false;
    const peer = conversation.participants.find(p => p !== identity.principalId)!;
    const relationship = this.relationship(identity, peer);
    const request = s.pairRequests.get(pairKey(identity.principalId, peer));
    return (relationship === "friends" || relationship === "others") && request?.state !== "blocked" &&
      (relationship === "friends" || request?.state === "accepted");
  }
  private scopeAccess(s: State, identity: CommunityIdentity, scope: MessageScope, at: number): void {
    scopeCheck(scope);
    if (scope.kind === "room") {
      if (s.abuseConfigured || this.options.abuse) requireReconCompliance("privacy");
      const room = s.rooms.get(scope.id);
      if (!room || getMember(s, scope.id, identity.principalId)?.state !== "active" ||
          this.gate(room, identity, at).eligible !== true) denied();
      if (s.abuseConfigured || this.options.abuse) requireReconCompliance("privacy");
    } else {
      const conversation = s.conversations.get(scope.id);
      if (!conversation || !this.conversationAllowed(s, identity, conversation)) denied();
    }
  }
  /** `scopeAccess` as an answer. Any other failure still throws, such as
   * compliance that is pending. */
  private mayRead(s: State, identity: CommunityIdentity, scope: MessageScope, at: number): boolean {
    try { this.scopeAccess(s, identity, scope, at); return true; }
    catch (error) { if (error instanceof MessagingDenied) return false; throw error; }
  }
  private messageVisible(s: State, identity: CommunityIdentity, m: Message, hidden = this.options.moderation,
    blocked = (authorId: string) => this.relationship(identity, authorId) === "blocked"): boolean {
    // A global social block also suppresses affected room messages. Unknown
    // relationship isn't a room membership grant or a fact about the author.
    return !s.abuseHolds.has(m.id) && (m.scope.kind !== "room" || m.authorId === identity.principalId || !blocked(m.authorId)) &&
      (hidden === undefined || hidden(m.id) === false);
  }
  /** Whether a message counts in the summary and the digest: active, and shown
   * to this reader by `messages`. One read asks the host once per author. */
  private counted(s: State, identity: CommunityIdentity): (m: Message) => boolean {
    const hidden = this.listModeration(), relation = this.relations(identity);
    const blocked = (authorId: string): boolean => relation(authorId) === "blocked";
    return m => m.state === "active" && this.messageVisible(s, identity, m, hidden, blocked);
  }
  private abuse(s: Snapshot, identity: CommunityIdentity, at: number, message: Message & { state: "active" }): NonNullable<GuardedWrite["abuse"]> | undefined {
    // No heuristic collection or new evidence for private DMs. Existing
    // content and moderation policy still applies to them independently.
    if (message.scope.kind !== "room") return undefined;
    const policy = this.options.abuse;
    if (!policy) {
      // Omission on reopen cannot disable an adopted guard or release a hold.
      if (s.abuseConfigured) denied();
      return undefined;
    }
    const principal = identity.principalId, roomId = message.scope.id;
    let created: number | null = null;
    try {
      const observed = this.options.accountCreatedAt?.(principal);
      if (typeof observed === "number" && Number.isSafeInteger(observed) && observed >= 0 && observed <= at)
        created = observed;
    } catch { /* No usable host evidence; remain unknown, never established. */ }
    const window = Math.max(policy.windowSeconds, policy.duplicateWindowSeconds, policy.slowModeSeconds), hidden = this.listModeration();
    const prior: AbusePrior[] = [];
    for (const charge of s.charges) {
      if (charge.roomId !== roomId || at - charge.at >= window) continue;
      const current = charge.messageId === undefined ? undefined : s.messages.get(charge.messageId);
      // Count accepted activity independently of visibility, without using
      // the text of held, blocked, deleted, expired or superseded messages.
      const content = current?.id !== message.id && current?.state === "active" &&
        current.revision === charge.revision && this.messageVisible(s, identity, current, hidden) ? current.content : null;
      prior.push({ authorId: charge.actorId, at: charge.at, accountCreatedAt: charge.accountCreatedAt ?? null, content });
    }
    const assessment = assessAbuse({ now: at, authorId: principal, accountCreatedAt: created,
      content: message.content, prior, room: true }, policy);
    if (assessment.retryAfterSeconds !== null) {
      // Coalesce observations for the same stable principal and room until
      // the recorded retry deadline. Repeated refusals cannot extend quotas
      // or amplify the moderation journal in that interval.
      if ((s.throttleUntil.get(throttleKey(roomId, principal)) ?? 0) <= at)
        this.append(s, { ...this.base(at, principal), kind: "abuse-throttled", roomId, assessment });
      throw new MessagingRateLimited(assessment.retryAfterSeconds, at);
    }
    return { synthetic: true, accountCreatedAt: created, assessment };
  }
  private budget(s: State, principalId: string, at: number, scope?: MessageScope, isRequest = false): void {
    const { windowSeconds, accountMax, roomMax, requestMax } = this.options;
    const accountTimes: number[] = [], roomTimes: number[] = [], requestTimes: number[] = [];
    // Replay the accepted-event budgets, not HTTP attempts. Account charges
    // span scopes and request charges are a subset of account charges.
    for (const charge of s.charges) {
      if (charge.invite || at - charge.at >= windowSeconds) continue;
      if (charge.actorId === principalId) {
        accountTimes.push(charge.at);
        if (isRequest && charge.request) requestTimes.push(charge.at);
      }
      if (scope?.kind === "room" && charge.roomId === scope.id) roomTimes.push(charge.at);
    }
    const budgets = [rollingBudget({ max: accountMax, windowSeconds }, accountTimes, at)];
    if (scope?.kind === "room") budgets.push(rollingBudget({ max: roomMax, windowSeconds }, roomTimes, at));
    if (isRequest) budgets.push(rollingBudget({ max: requestMax, windowSeconds }, requestTimes, at));
    const denied = budgets.filter(budget => !budget.allowed);
    if (denied.length > 0) {
      throw new MessagingRateLimited(Math.max(...denied.map(budget => budget.retryAfterSeconds)), at);
    }
  }
  /** Invites have only this budget, over all rooms of the inviter. They do not
   * count as written messages, and written messages do not count here. */
  private inviteBudget(s: State, principalId: string, at: number): void {
    const { windowSeconds, inviteMax } = this.options;
    const times = s.charges.filter(charge => charge.invite && charge.actorId === principalId).map(charge => charge.at);
    const budget = rollingBudget({ max: inviteMax, windowSeconds }, times, at);
    if (!budget.allowed) throw new MessagingRateLimited(budget.retryAfterSeconds, at);
  }
  /** Host adapter preflight before reserving an idempotency fingerprint;
   * send/edit/create still revalidate before storing any content. */
  validateMessageText(text: string): void { sanitized(text, this.hosts); }
  validateRoomInput(input: RoomInput): void { roomInput(input); }

  createRoom(identity: CommunityIdentity, input: RoomInput, roomId = "room-" + randomUUID()): Room {
    const principal = actor(identity); id(roomId);
    const data = roomInput(input), s = this.state(), at = s.at;
    if (data.kind !== "group" && !hasRole(identity, "creator", data.projectId)) denied();
    requireRoomCompliance(data);
    if (s.rooms.has(roomId)) conflict();
    const room: Room = { ...data, id: roomId, ownerId: principal, createdAt: at };
    this.append(s, { ...this.base(at, principal), kind: "room", room });
    return structuredClone(room);
  }
  setMembership(identity: CommunityIdentity, roomId: string, principalId: string, active: boolean): Membership {
    const by = actor(identity); id(principalId);
    if (typeof active !== "boolean") invalid();
    const s = this.state(), at = s.at, room = this.roomMetadata(s, roomId, by);
    if (by !== room.ownerId && by !== principalId) denied();
    const prior = getMember(s, roomId, principalId);
    let state: Membership["state"];
    if (active) {
      requireRoomCompliance(room);
      if (by === principalId) {
        if (!this.roomListed(s, identity, room) || this.gate(room, identity, at).eligible !== true) denied();
        state = "active";
      } else if (prior?.state === "active" || prior?.state === "invited") {
        // Nothing is sent, so the answer is the same before and after a block.
        state = prior.state;
      } else {
        if (!contactAllowed(this.relationship(identity, principalId))) denied();
        this.inviteBudget(s, by, at);
        state = "invited";
      }
    } else {
      if (!prior) denied();
      state = "left";
    }
    if (state === prior?.state) return structuredClone(prior);
    const membership = { roomId, principalId, state, updatedAt: at } as const;
    this.append(s, { ...this.base(at, by), kind: "membership", membership });
    return structuredClone(membership);
  }
  room(identity: CommunityIdentity, roomId: string): Room {
    actor(identity); const s = this.state();
    return structuredClone(this.listedRoom(s, identity, roomId));
  }
  rooms(identity: CommunityIdentity): readonly Room[] {
    actor(identity); const s = this.state(), relation = this.relations(identity);
    return structuredClone([...s.rooms.values()].filter(room => this.roomListed(s, identity, room, relation)));
  }
  memberships(identity: CommunityIdentity, roomId: string): readonly Membership[] {
    const principal = actor(identity), s = this.state(), room = this.listedRoom(s, identity, roomId);
    return structuredClone([...s.memberships.values()].filter(m => m.roomId === roomId &&
      (room.ownerId === principal || m.principalId === principal)));
  }
  eligibility(identity: CommunityIdentity, roomId: string): Eligibility {
    actor(identity); const s = this.state(), room = this.listedRoom(s, identity, roomId);
    return structuredClone(this.gate(room, identity, s.at));
  }
  openConversation(identity: CommunityIdentity, peerId: string, conversationId = "dm-" + randomUUID()): Conversation {
    const principal = actor(identity); id(peerId); id(conversationId);
    const s = this.state(), at = s.at, k = pairKey(principal, peerId);
    if (this.relationship(identity, peerId) !== "friends" || s.pairRequests.get(k)?.state === "blocked") denied();
    if (s.pairConversations.has(k) || s.conversations.has(conversationId)) conflict();
    const conversation = { id: conversationId, participants: pair(principal, peerId), createdAt: at, origin: "friends" } as const;
    this.append(s, { ...this.base(at, principal), kind: "conversation", conversation });
    return structuredClone(conversation);
  }
  conversations(identity: CommunityIdentity): readonly Conversation[] {
    actor(identity); const s = this.state();
    return structuredClone([...s.conversations.values()].filter(c => this.conversationAllowed(s, identity, c)));
  }
  request(identity: CommunityIdentity, peerId: string, requestId = "request-" + randomUUID()): MessageRequest {
    const principal = actor(identity); id(peerId); id(requestId);
    const s = this.state(), at = s.at, earlier = s.pairRequests.get(pairKey(principal, peerId));
    const relation = this.relationship(identity, peerId);
    // A repeat of the sender's own request conflicts before and after a social
    // block alike. Another answer would tell the sender about the block.
    const repeated = earlier?.senderId === principal && relation !== "friends";
    if ((relation !== "others" && !repeated) || earlier?.state === "blocked") denied();
    if (earlier || s.requests.has(requestId)) conflict();
    this.budget(s, principal, at, undefined, true);
    const request: MessageRequest = { id: requestId, senderId: principal, recipientId: peerId, createdAt: at, updatedAt: at, state: "pending" };
    this.append(s, { ...this.base(at, principal), kind: "request", request });
    return structuredClone(request);
  }
  requests(identity: CommunityIdentity): readonly MessageRequest[] {
    const principal = actor(identity), s = this.state(), relation = this.relations(identity);
    return structuredClone([...s.requests.values()].filter(request => {
      if (request.senderId !== principal && request.recipientId !== principal) return false;
      if (request.state === "blocked") return s.requestBlocks.get(request.id) === principal;
      // The sender's own row stays as it is: it never says that the recipient blocked them.
      return request.state !== "pending" || request.senderId === principal || contactAllowed(relation(request.senderId));
    }));
  }
  decideRequest(identity: CommunityIdentity, requestId: string, decision: Exclude<RequestState, "pending">,
    conversationId = "dm-" + randomUUID()): MessageRequest {
    const principal = actor(identity); id(requestId); id(conversationId);
    if (decision !== "accepted" && decision !== "declined" && decision !== "blocked") invalid();
    const s = this.state(), at = s.at, prior = s.requests.get(requestId);
    if (!prior || !requestDecision(prior, principal, decision)) return denied();
    const peer = prior.senderId === principal ? prior.recipientId : prior.senderId;
    if (decision === "accepted") {
      const relation = this.relationship(identity, peer);
      if (relation !== "friends" && relation !== "others") denied();
    }
    const request = { ...prior, state: decision, updatedAt: at };
    const k = pairKey(prior.senderId, prior.recipientId);
    let conversation: Conversation | null = null;
    if (decision === "accepted" && !s.pairConversations.has(k)) {
      if (s.conversations.has(conversationId)) conflict();
      conversation = { id: conversationId, participants: pair(principal, peer), createdAt: at, origin: "request" };
    }
    // Request acceptance and conversation creation are one durable record.
    this.append(s, { ...this.base(at, principal), kind: "request-decision", request, conversation });
    return structuredClone(request);
  }
  send(identity: CommunityIdentity, scope: MessageScope, text: string, messageId = "msg-" + randomUUID()): Message {
    const principal = actor(identity); id(messageId);
    const s = this.state(), at = s.at;
    this.scopeAccess(s, identity, scope, at);
    if (s.messages.has(messageId)) conflict();
    const content = sanitized(text, this.hosts), expiresAt = at + this.options.retentionSeconds;
    this.budget(s, principal, at, scope);
    const message: Message = { id: messageId, scope: structuredClone(scope), authorId: principal,
      createdAt: at, updatedAt: at, expiresAt, revision: 1, state: "active", content };
    const abuse = this.abuse(s, identity, at, message);
    this.append(s, { ...this.base(at, principal), kind: "sent", message, original: text, ...(abuse === undefined ? {} : { abuse }) });
    return structuredClone(message);
  }
  edit(identity: CommunityIdentity, scope: MessageScope, messageId: string, text: string): Message {
    const principal = actor(identity); id(messageId);
    const s = this.state(), at = s.at;
    this.scopeAccess(s, identity, scope, at);
    const prior = s.messages.get(messageId);
    if (!prior || prior.authorId !== principal || !sameScope(prior.scope, scope) || prior.state !== "active") return denied();
    if (!this.messageVisible(s, identity, prior)) denied();
    const content = sanitized(text, this.hosts); this.budget(s, principal, at, scope);
    const message: Message = { ...prior, revision: prior.revision + 1, updatedAt: at, content };
    const abuse = this.abuse(s, identity, at, message);
    this.append(s, { ...this.base(at, principal), kind: "edited", message, original: text, ...(abuse === undefined ? {} : { abuse }) });
    return structuredClone(message);
  }
  /** Undo an edit by recording a new revision referring to an earlier active
   * content revision. No historical content read, retention extension or
   * bypass of current eligibility, moderation or content policy. */
  revertEdit(identity: CommunityIdentity, scope: MessageScope, messageId: string, revision: number): Message {
    const principal = actor(identity); id(messageId); positive(revision);
    const s = this.state(), at = s.at;
    this.scopeAccess(s, identity, scope, at);
    const prior = s.messages.get(messageId);
    if (!prior || prior.authorId !== principal || !sameScope(prior.scope, scope) || prior.state !== "active" ||
        revision >= prior.revision || !this.messageVisible(s, identity, prior)) return denied();
    const source = s.contentHistory.get(messageId)?.get(revision);
    if (!source) return denied();
    const content = this.validateHistoricalContent(source);
    this.budget(s, principal, at, scope);
    const message = { ...prior, content, revision: prior.revision + 1, updatedAt: at };
    const abuse = this.abuse(s, identity, at, message);
    this.append(s, { ...this.base(at, principal), kind: "reverted", messageId, targetRevision: revision, ...(abuse === undefined ? {} : { abuse }) });
    return structuredClone(message);
  }
  private validateHistoricalContent(source: ContentRevision): readonly MarkupNode[] {
    let content: readonly MarkupNode[];
    try { content = sanitized(source.original, this.hosts); }
    catch { return denied(); }
    if (!isDeepStrictEqual(content, source.content)) return denied();
    return content;
  }
  setDeleted(identity: CommunityIdentity, scope: MessageScope, messageId: string, deleted: boolean): void {
    const principal = actor(identity); id(messageId); scopeCheck(scope);
    if (typeof deleted !== "boolean") invalid();
    const s = this.state(), at = s.at, prior = s.messages.get(messageId);
    if (!prior || prior.authorId !== principal || !sameScope(prior.scope, scope) || prior.state === "expired") return denied();
    if (deleted) {
      // Authors can withdraw their own content after losing room/DM access,
      // without reading it or disclosing any other message.
      if (prior.state === "deleted") return;
      this.append(s, { ...this.base(at, principal), kind: "deleted", messageId });
    } else {
      this.scopeAccess(s, identity, scope, at);
      if (!this.messageVisible(s, identity, prior)) denied();
      if (prior.state === "active") return;
      this.budget(s, principal, at, scope);
      // Re-apply present link policy before restoring historical content.
      const source = s.content.get(messageId);
      if (!source) denied();
      const content = this.validateHistoricalContent(source);
      const message = { ...prior, state: "active" as const, content, revision: prior.revision + 1, updatedAt: at };
      const abuse = this.abuse(s, identity, at, message);
      this.append(s, { ...this.base(at, principal), kind: "restored", messageId, ...(abuse === undefined ? {} : { abuse }) });
    }
  }
  messages(identity: CommunityIdentity, scope: MessageScope, options: MessagingPageOptions = {}): Page<Message> {
    const principal = actor(identity), s = this.state(), at = s.at;
    this.scopeAccess(s, identity, scope, at);
    const hidden = this.listModeration(), cursorScope = messagingPageScope(principal, scope, "messages");
    const all = [...s.messages.values()].reverse().filter(m => sameScope(m.scope, scope));
    const items = afterCursor(all, options, cursorScope).filter(m => this.messageVisible(s, identity, m, hidden));
    if (scope.kind === "room" && (s.abuseConfigured || this.options.abuse)) requireReconCompliance("privacy");
    return page(items, options, cursorScope);
  }
  events(identity: CommunityIdentity, scope: MessageScope, options: MessagingPageOptions = {}): Page<MessageEvent> {
    const principal = actor(identity), s = this.state(), at = s.at;
    this.scopeAccess(s, identity, scope, at);
    const hidden = this.listModeration(), cursorScope = messagingPageScope(principal, scope, "events");
    const all = s.events.slice().reverse().filter(event => {
      const m = s.messages.get(event.messageId)!;
      // Retain only the current content-free tombstone for nonactive messages.
      // Historical event positions are not available after withdrawal/expiry.
      return sameScope(m.scope, scope) && (m.state === "active" || event.revision === m.revision);
    });
    const items = afterCursor(all, options, cursorScope).filter(event => this.messageVisible(s, identity, s.messages.get(event.messageId)!, hidden));
    if (scope.kind === "room" && (s.abuseConfigured || this.options.abuse)) requireReconCompliance("privacy");
    return page(items, options, cursorScope);
  }
  /** How much of one channel this reader can see and has not read, for a badge
   * or a channel list. `readCursor` is a cursor of the `messages` list, from a
   * page or from an earlier summary. Nothing about the reader is stored. */
  conversationSummary(identity: CommunityIdentity, scope: MessageScope, readCursor?: string): ConversationSummary {
    const principal = actor(identity);
    scopeCheck(scope);
    const channel: MessageScope = { kind: scope.kind, id: scope.id }, cursorScope = messagingPageScope(principal, channel, "messages");
    const position = readCursor === undefined ? null : decodeCursor(readCursor, cursorScope);
    if (readCursor !== undefined && position === null) invalid();
    const s = this.state(), at = s.at;
    const closed: ConversationSummary = { scope: channel, observedAt: at, readable: false, visible: null, unread: null, latestVisibleAt: null, readCursor: null };
    if (!this.mayRead(s, identity, channel, at)) return closed;
    const counts = this.counted(s, identity);
    let visible = 0, unread = 0, passed = false, latestVisibleAt: number | null = null, last: string | null = null;
    for (const m of s.messages.values()) {
      if (!sameScope(m.scope, channel)) continue;
      if (counts(m)) {
        visible += 1; latestVisibleAt = m.createdAt; last = m.id;
        if (passed && m.authorId !== principal) unread += 1;
      }
      // The position holds even if its own message can no longer be seen.
      if (m.id === position) { passed = true; last = m.id; }
    }
    // The host has answered questions since the first check, so access is checked again.
    if (!this.mayRead(s, identity, channel, at)) return closed;
    return { scope: channel, observedAt: at, readable: true, visible, unread: passed ? unread : null, latestVisibleAt,
      readCursor: last === null ? null : encodeCursor(last, cursorScope) };
  }
  /** Who wrote in one channel during a time window, for a reader who may see it
   * now. It has at most `limit` authors, and no text. */
  channelDigest(identity: CommunityIdentity, scope: MessageScope, window: ChannelDigestWindow): ChannelDigest {
    actor(identity);
    scopeCheck(scope);
    if (window === null || typeof window !== "object") invalid();
    const channel: MessageScope = { kind: scope.kind, id: scope.id }, { from, to } = window, limit = pageLimit(window.limit);
    time(from); time(to);
    if (from >= to) invalid();
    const s = this.state(), at = s.at;
    this.scopeAccess(s, identity, channel, at);
    const counts = this.counted(s, identity), authors = new Map<string, ChannelDigestAuthor>();
    let messageCount = 0;
    for (const m of s.messages.values()) {
      if (m.createdAt < from || m.createdAt >= to || !sameScope(m.scope, channel) || !counts(m)) continue;
      const prior = authors.get(m.authorId);
      messageCount += 1;
      authors.set(m.authorId, { authorId: m.authorId, messages: (prior?.messages ?? 0) + 1,
        firstAt: prior?.firstAt ?? m.createdAt, latestAt: m.createdAt, latestMessageId: m.id });
    }
    // The host has answered questions since the first check, so access is checked again.
    this.scopeAccess(s, identity, channel, at);
    const ranked = [...authors.values()].sort((a, b) => b.messages - a.messages || b.latestAt - a.latestAt || (a.authorId < b.authorId ? -1 : 1));
    return { scope: channel, from, to, observedAt: at, partial: to > at || from <= at - this.options.retentionSeconds,
      messageCount, authorCount: authors.size, authors: ranked.slice(0, limit) };
  }

  /** Private synthetic staff hand-off; aggregate and review views carry only
   * closed reasons and opaque evidence IDs, never message/room/actor data. */
  abuseMetrics(identity: CommunityIdentity) {
    actor(identity);
    if (!hasRole(identity, "bark-moderator", "")) denied();
    return abuseMetrics(identity, structuredClone([...this.rawState().abuseEvidence.values()]));
  }
  abuseReviewExport(identity: CommunityIdentity) {
    actor(identity);
    if (!hasRole(identity, "bark-moderator", "")) denied();
    return abuseReviewExport(identity, structuredClone([...this.rawState().abuseEvidence.values()]));
  }

  /** The affected owner can discover and appeal a held submission without
   * obtaining room access. No automatic or reviewer decision path exists
   * for heuristic holds pending Q07; no manual moderator is impersonated. */
  ownAbuseHolds(identity: CommunityIdentity): readonly { readonly messageId: string; readonly evidence: AbuseEvidence }[] {
    const principal = actor(identity);
    requireReconCompliance("privacy");
    const s = this.rawState();
    return [...s.abuseHolds].filter(([messageId]) => s.messages.get(messageId)?.authorId === principal)
      .map(([messageId, evidenceId]) => structuredClone({ messageId, evidence: s.abuseEvidence.get(evidenceId)! }));
  }
  appealAbuse(identity: CommunityIdentity, messageId: string, reason: string): AppealRecord {
    const principal = actor(identity); id(messageId); appealReason(reason);
    requireReconCompliance("privacy");
    const s = this.state(), hold = s.abuseHolds.get(messageId);
    if (!hold || s.messages.get(messageId)?.authorId !== principal || s.abuseEvidence.get(hold)?.appeal !== "unfiled") denied();
    const base = this.base(s.at, principal);
    const appeal = { id: base.id, actionId: hold, appellantId: principal, reason, createdAt: s.at };
    this.append(s, { ...base, kind: "abuse-appeal", messageId, appeal });
    return { state: "pending", appeal };
  }
  ownAbuseAppeals(identity: CommunityIdentity): readonly AppealRecord[] {
    const principal = actor(identity);
    requireReconCompliance("privacy");
    return structuredClone([...this.rawState().abuseAppeals.values()].filter(entry => entry.appeal.appellantId === principal));
  }

  private target(s: State, messageId: string): MessageTarget | null {
    id(messageId);
    const m = s.messages.get(messageId);
    if (!m) return null;
    return {
      id: m.id, authorId: m.authorId, revision: m.revision,
      roomId: m.scope.kind === "room" ? m.scope.id : null,
      roomOwnerId: m.scope.kind === "room" ? s.rooms.get(m.scope.id)!.ownerId : null,
      conversationId: m.scope.kind === "dm" ? m.scope.id : null,
      participantIds: m.scope.kind === "dm" ? s.conversations.get(m.scope.id)!.participants : null,
    };
  }
  /** Constructor-time wiring seam for the separately authorized report/
   * moderation service. No staff read, list, generic ID lookup or export. */
  #moderationPort(): MessageModerationPort {
    return Object.freeze({
      reportTarget: (identity: CommunityIdentity, messageId: string) => {
        actor(identity); id(messageId);
        const s = this.state(), at = s.at, m = s.messages.get(messageId);
        if (!m || m.state !== "active") return null;
        if (!this.mayRead(s, identity, m.scope, at)) return null;
        const visible = this.messageVisible(s, identity, m);
        if (m.scope.kind === "room" && (s.abuseConfigured || this.options.abuse)) requireReconCompliance("privacy");
        return visible ? structuredClone(this.target(s, messageId)) : null;
      },
      lookupModerationTarget: (messageId: string) => structuredClone(this.target(this.rawState(), messageId)),
      reportedMessage: (messageId: string, revision: number) => {
        id(messageId); positive(revision);
        const s = this.state(), message = s.messages.get(messageId);
        if (message?.scope.kind === "room" && (s.abuseConfigured || this.options.abuse)) requireReconCompliance("privacy");
        return !s.abuseHolds.has(messageId) && message?.state === "active" ? this.filedRevision(s, message, revision) : null;
      },
    });
  }
  /** The revision a report was filed against, while the message is still
   * active, not held and not expired: the current message for the current
   * revision, otherwise that earlier revision's stored content and time.
   * Never a later revision and never other content in its place. */
  private filedRevision(s: State, message: Message & { readonly state: "active" }, revision: number): Message | null {
    if (revision === message.revision) return structuredClone(message);
    const source = s.contentHistory.get(message.id)?.get(revision);
    const at = s.events.find(event => event.messageId === message.id && event.revision === revision)?.at;
    return revision < message.revision && source !== undefined && at !== undefined
      ? structuredClone({ ...message, revision, updatedAt: at, content: source.content }) : null;
  }
  /** One moderation view per list request (when the host wires one), so a
   * page does not re-read the moderation journal once per message. */
  private listModeration(): ((messageId: string) => boolean) | undefined {
    if (this.options.moderationSnapshot === undefined) return this.options.moderation;
    const view = this.options.moderationSnapshot();
    if (typeof view !== "function") throw new Error("Message moderation unavailable");
    return view;
  }
}
