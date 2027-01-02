import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { clampLimit, decodeCursor, paginate } from "@bark/api";
import { CompliancePendingError, reconCompliance, requireReconCompliance } from "@bark/compliance";
import type { Page } from "@bark/api";
import { assertTime, requireRead } from "./moderation.js";
import { assertReason } from "./moderation-rules.js";
import { assessAbuse, parseAbusePolicy, validateAbuseAssessment, abuseMetrics, abuseReviewExport,
  pendingAbuseAppeal, type AbuseAssessment, type AbuseEvidence, type AbusePolicy, type AbusePrior } from "./abuse.js";
import { comparableText, conservativeContentDecision } from "./policy.js";
import type { PageOptions } from "./queries.js";
import { FileCommunityRepository, InMemoryCommunityRepository } from "./repository.js";
import type { CommunityRepository } from "./repository.js";
import { allowedHttpsUrl, InvalidContent, sanitize, validateAllowedHosts } from "./sanitize.js";
import type { Appeal, AppealRecord, CommunityIdentity, MarkupNode } from "./types.js";
import type { Follow, Friendship, FriendshipAction, Post, PrivacySettings, Profile, ProfileData, ProfileInput, SocialEditInput,
  SocialFeedKind, SocialLink, SocialPostInput, SocialRecord, SocialTarget, SocialVisibility, Visibility } from "./social-types.js";

export class SocialInputError extends Error { override readonly name = "SocialInputError"; }
export class SocialDeniedError extends Error { override readonly name = "SocialDeniedError"; }
export class SocialConflictError extends Error { override readonly name = "SocialConflictError"; }

const privateSettings: PrivacySettings = Object.freeze({
  visibility: "private", allowTranscription: false, allowTranslation: false,
});
const visibilities: readonly Visibility[] = ["public", "followers", "friends", "private"];
const defaults: SocialVisibility = { isHidden: () => false };
type Preference = Extract<SocialRecord, { kind: "preference" }>;
type Hold = { readonly postId: string; readonly authorId: string; readonly evidence: AbuseEvidence };

/** The lists that each post is on: all posts, its author's and its link's. An edit
 * can change neither author nor link, so a post keeps its place in all three. */
type PostList = "all" | "author" | "link";
interface PostEntry {
  readonly revisions: readonly Post[];
  /** On each list, the id of the post first published just before this one. */
  readonly older: Readonly<Record<PostList, string | undefined>>;
}

/** Read-only: a caller may still hold one state while the service moves on to the next. */
interface State {
  readonly ids: ReadonlySet<string>;
  readonly lastId: string;
  readonly profiles: ReadonlyMap<string, ProfileData>;
  /** The owner of each handle in use now. A profile has one handle, so a rename frees the old one. */
  readonly handles: ReadonlyMap<string, string>;
  readonly wallets: ReadonlyMap<string, Extract<SocialRecord, { kind: "wallet" }>>;
  readonly follows: ReadonlyMap<string, Follow>;
  readonly friendships: ReadonlyMap<string, Friendship>;
  /** Every pair that was ever friends. A revoked or renewed request does not tell. */
  readonly onceFriends: ReadonlySet<string>;
  readonly preferences: ReadonlyMap<string, Preference>;
  readonly posts: ReadonlyMap<string, PostEntry>;
  /** The newest post id on each list, by list key. PostEntry.older leads on from there. */
  readonly newest: ReadonlyMap<string, string>;
  readonly holds: ReadonlyMap<string, Hold>;
  readonly abuseAppeals: ReadonlyMap<string, AppealRecord>;
  readonly guarded: boolean;
  readonly lastAt: number;
}

function invalid(): never { throw new SocialInputError("Invalid social input"); }
function denied(): never { throw new SocialDeniedError("Social operation not allowed"); }
function conflict(): never { throw new SocialConflictError("Social state conflicts with requested change"); }

function fields(value: unknown, required: readonly string[], optional: readonly string[] = []): asserts value is Record<string, unknown> {
  if (typeof value !== "object" || value === null ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      !required.every(key => Object.hasOwn(value, key))) invalid();
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || ![...required, ...optional].includes(key) || !descriptor?.enumerable || !("value" in descriptor)) invalid();
  }
}

function identifier(value: unknown): asserts value is string {
  if (typeof value !== "string" || !value.trim() || value !== value.trim() ||
      value.length > 256 || /[\u0000-\u001f\u007f-\u009f\s]/u.test(value)) invalid();
}

function bool(value: unknown): asserts value is boolean { if (typeof value !== "boolean") invalid(); }
function time(value: unknown): asserts value is number {
  if (!Number.isSafeInteger(value) || typeof value !== "number" || value < 0) invalid();
}
function visibility(value: unknown): asserts value is Visibility {
  if (!visibilities.includes(value as Visibility)) invalid();
}
function text(value: unknown, length: number, empty = false): asserts value is string {
  if (typeof value !== "string" || value.length > length || (!empty && !value.trim())) invalid();
}
function strings(input: unknown, max: number, validator: (value: unknown) => void): string[] {
  if (!Array.isArray(input) || input.length > max || Reflect.ownKeys(input).length !== input.length + 1) return invalid();
  const values: string[] = [];
  for (let i = 0; i < input.length; i++) {
    const desc = Object.getOwnPropertyDescriptor(input, String(i));
    if (!desc?.enumerable || !("value" in desc)) return invalid();
    validator(desc.value);
    values.push(desc.value as string);
  }
  if (new Set(values).size !== values.length) return invalid();
  return values;
}

function markup(value: string, hosts: readonly string[], enforcePolicy = true) {
  try {
    const content = sanitize(value, hosts);
    // TODO(Q04): no production link/identity policy approved. The existing
    // conservative content decision applies by default. Explicit local host
    // allowlists admit structural links only, never a destination safety claim.
    if (enforcePolicy && conservativeContentDecision(content, hosts.length > 0).decision !== "allow") invalid();
    return content;
  } catch (error) { if (error instanceof InvalidContent) return invalid(); throw error; }
}

function urls(value: unknown, hosts: readonly string[]): string[] {
  const raw = strings(value, 10, item => text(item, 2048));
  try {
    const normalized = raw.map(item => allowedHttpsUrl(item, hosts));
    if (new Set(normalized).size !== normalized.length) return invalid();
    return normalized;
  } catch (error) { if (error instanceof InvalidContent) return invalid(); throw error; }
}

/** Historical hosts are only for validating the shape of stored sanitized
 * content. A journal is not an allowlist or evidence of current policy. */
function historicalHosts(content: ProfileData["bio"], links: readonly string[] = []): string[] {
  return [...new Set([...links, ...content.flatMap(node => node.kind === "link" ? [node.href] : [])]
    .map(link => new URL(link).hostname))];
}

function linksAllowed(links: readonly string[], hosts: readonly string[]): boolean {
  try { return links.every(link => allowedHttpsUrl(link, hosts) === link); }
  catch (error) { if (error instanceof InvalidContent) return false; throw error; }
}

function contentAllowed(content: ProfileData["bio"], hosts: readonly string[]): boolean {
  return conservativeContentDecision(content, hosts.length > 0).decision === "allow" &&
    linksAllowed(content.flatMap(node => node.kind === "link" ? [node.href] : []), hosts);
}

// TODO(Q04): approved Unicode identity presentation and impersonation
// review. Printable ASCII is the conservative local presentation default;
// even a valid display name is neither unique nor identity evidence.
function displayNameAllowed(name: string): boolean {
  return /^[\x20-\x7e]+$/.test(name) &&
    conservativeContentDecision([{ kind: "text", text: name }]).decision === "allow";
}

function profileData(ownerId: string, input: ProfileInput, hosts: readonly string[], previous?: ProfileData, enforcePolicy = true): ProfileData {
  identifier(ownerId);
  fields(input, ["handle", "displayName", "bio"], ["links", "privacy"]);
  const { handle, displayName, bio } = input;
  if (typeof handle !== "string" || !/^[A-Za-z0-9_]{1,32}$/.test(handle)) invalid();
  text(displayName, 80);
  if (/[\r\n\t]/u.test(displayName) || (enforcePolicy && !displayNameAllowed(displayName))) invalid();
  markup(displayName, [], enforcePolicy); // plain text, not rendered as markup
  text(bio, 2000, true);
  const base = previous?.privacy ?? privateSettings;
  const candidate = input.privacy;
  if (candidate !== undefined) {
    fields(candidate, [], ["visibility", "allowTranscription", "allowTranslation"]);
    if (Object.hasOwn(candidate, "visibility")) visibility(candidate.visibility);
    if (Object.hasOwn(candidate, "allowTranscription")) bool(candidate.allowTranscription);
    if (Object.hasOwn(candidate, "allowTranslation")) bool(candidate.allowTranslation);
  }
  const privacy = { ...base, ...candidate };
  const links = urls(input.links === undefined ? previous?.links ?? [] : input.links, hosts);
  return { id: ownerId, handle: handle.toLowerCase(), displayName, bio: markup(bio, hosts, enforcePolicy), links, privacy };
}

/** Does this save show nobody anything new? That is all a restricted account may save. Part of a bio can
 * say something else than the whole, so a bio stays or goes. Links may go one by one. Followers and friends
 * are two separate groups, so neither is the smaller audience. The processing settings show nothing to anyone. */
function showsNothingNew(stored: ProfileData | undefined, next: ProfileData): boolean {
  if (!stored || next.handle !== stored.handle || next.displayName !== stored.displayName) return false;
  const was = stored.privacy.visibility, now = next.privacy.visibility;
  return (next.bio.length === 0 || isDeepStrictEqual(next.bio, stored.bio)) &&
    next.links.every(link => stored.links.includes(link)) &&
    (now === was || was === "public" || now === "private");
}

function linked(value: unknown): SocialLink {
  fields(value, ["kind", "id"]);
  if (value.kind !== "asset" && value.kind !== "project") invalid();
  identifier(value.id);
  return { kind: value.kind, id: value.id };
}

function refs(input: unknown): string[] { return strings(input, 32, identifier); }
function postData(authorId: string, id: string, input: SocialPostInput, at: number, hosts: readonly string[], enforcePolicy = true): Post {
  identifier(id); identifier(authorId); time(at);
  fields(input, ["kind", "text", "link"], ["evidenceReferences", "visibility"]);
  if (input.kind !== "ruff" && input.kind !== "thesis") invalid();
  const shown = input.visibility === undefined ? "private" : input.visibility;
  visibility(shown);
  text(input.text, input.kind === "ruff" ? 2000 : 16_000);
  const content = markup(input.text, hosts, enforcePolicy);
  if (!content.some(node => node.text.trim())) invalid();
  return {
    id, authorId, kind: input.kind, link: linked(input.link), evidenceReferences: refs(input.evidenceReferences === undefined ? [] : input.evidenceReferences),
    createdAt: at, updatedAt: at, revision: 1, content, visibility: shown,
    statement: input.kind === "thesis" ? "author-opinion" : "user-statement",
    verification: { state: "unknown" }, endorsement: "not-implied",
  };
}

function editData(previous: Post, input: SocialEditInput, at: number, hosts: readonly string[], enforcePolicy = true): Post {
  fields(input, ["text"], ["visibility", "evidenceReferences"]);
  const base = postData(previous.authorId, previous.id, {
    kind: previous.kind, link: previous.link, text: input.text,
    evidenceReferences: input.evidenceReferences === undefined ? previous.evidenceReferences : input.evidenceReferences,
    visibility: input.visibility === undefined ? previous.visibility : input.visibility,
  }, at, hosts, enforcePolicy);
  if (!Number.isSafeInteger(previous.revision + 1) || at < previous.updatedAt) invalid();
  return { ...base, createdAt: previous.createdAt, revision: previous.revision + 1 };
}

const directed = (left: string, right: string) => JSON.stringify([left, right]);
const pair = (left: string, right: string) => JSON.stringify([left, right].sort());
const preferenceKey = (owner: string, target: string, kind: Preference["preference"]) => JSON.stringify([owner, target, kind]);
const follows = (s: State, follower: string, target: string) => s.follows.get(directed(follower, target))?.enabled === true;
const friendship = (s: State, left: string, right: string) => s.friendships.get(pair(left, right));
const blocked = (s: State, left: string, right: string) =>
  s.preferences.get(preferenceKey(left, right, "block"))?.enabled === true ||
  s.preferences.get(preferenceKey(right, left, "block"))?.enabled === true;
const muted = (s: State, viewer: string, target: string) => s.preferences.get(preferenceKey(viewer, target, "mute"))?.enabled === true;
const current = (s: State, postId: string) => s.posts.get(postId)?.revisions.at(-1);
/** What a reader sees of a post, as a key. Two posts have the same key if they show the same words.
 * Where a link leads does not count: another address must not bring hidden words back. */
const shownText = (post: Post) => comparableText(post.content.map(node => node.text).join(""));
/** Could a feed ever have listed this post for the viewer? That takes a relation and a
 * visibility on record, each from any time. A held revision was never listed, and it is
 * always the last one. What is hidden, muted, blocked or private now changes nothing. */
function everListed(s: State, viewer: string, { revisions }: PostEntry, home: boolean): boolean {
  const { id, authorId } = revisions[0]!, followed = s.follows.has(directed(viewer, authorId));
  return (!home || followed) && (s.holds.has(id) ? revisions.slice(0, -1) : revisions).some(({ visibility }) =>
    viewer === authorId || visibility === "public" || (visibility === "followers" && followed) ||
    (visibility === "friends" && s.onceFriends.has(pair(viewer, authorId))));
}
/** List keys. The kind is part of a key: an author, an asset and a project may share one id. */
const everyPost = "all";
const byAuthor = (id: string) => JSON.stringify(["author", id]);
const onLink = ({ kind, id }: SocialLink) => JSON.stringify([kind, id]);
/** Does another profile use this handle now? Handles are stored in lower case. */
function handleTaken(s: State, { id, handle }: ProfileData): boolean {
  const owner = s.handles.get(handle);
  return owner !== undefined && owner !== id;
}
function relationTarget(s: State, actor: string, target: string): void {
  identifier(actor); identifier(target);
  if (actor === target) invalid();
  if (!s.profiles.has(actor) || !s.profiles.has(target)) denied();
}

function transitionFriendship(s: State, actor: string, target: string, action: FriendshipAction, at: number): Friendship {
  relationTarget(s, actor, target);
  if (action !== "request" && action !== "accept" && action !== "revoke") invalid();
  const existing = friendship(s, actor, target);
  if (action !== "revoke" && blocked(s, actor, target)) denied();
  if (action === "request") {
    if (existing && existing.state !== "revoked") {
      if (existing.state === "pending" && existing.requesterId === actor) return existing;
      conflict();
    }
    return { requesterId: actor, recipientId: target, state: "pending", updatedAt: at };
  }
  if (!existing) return conflict();
  if (action === "accept") {
    if (existing.recipientId !== actor) denied();
    if (existing.state === "accepted") return existing;
    if (existing.state !== "pending") conflict();
    return { ...existing, state: "accepted", updatedAt: at };
  }
  return existing.state === "revoked" ? existing : { ...existing, state: "revoked", updatedAt: at };
}

/** Pure replay validates every entry (including superseded revisions), exact DTO
 * shape, cross-record identity/state transitions and sanitizer consistency.
 * A valid local journal is not evidence of external identity or authorization.
 * `from`, the replay of every earlier record, is copied and never changed:
 * entries are replaced, not edited, so copying the containers is enough. */
function replay(records: readonly SocialRecord[], from?: State): State {
  const state = {
    ids: new Set(from?.ids), lastId: from?.lastId ?? "",
    profiles: new Map(from?.profiles), handles: new Map(from?.handles),
    wallets: new Map(from?.wallets), follows: new Map(from?.follows),
    friendships: new Map(from?.friendships), onceFriends: new Set(from?.onceFriends), preferences: new Map(from?.preferences),
    posts: new Map(from?.posts), newest: new Map(from?.newest),
    holds: new Map(from?.holds), abuseAppeals: new Map(from?.abuseAppeals), guarded: from?.guarded ?? false, lastAt: from?.lastAt ?? 0,
  };
  for (const record of records) {
    identifier(record.id); time(record.at);
    if (state.ids.has(record.id) || record.at < state.lastAt) invalid();
    state.ids.add(record.id); state.lastId = record.id; state.lastAt = record.at;
    const base = { id: record.id, at: record.at };
    let canonical: SocialRecord;
    switch (record.kind) {
      case "profile": {
        const p = record.profile, previous = state.profiles.get(p.id);
        const data = profileData(p.id, {
          handle: p.handle, displayName: p.displayName, bio: record.originalBio, links: p.links, privacy: p.privacy,
        }, historicalHosts(p.bio, p.links), previous, false);
        if (handleTaken(state, data)) conflict();
        canonical = { ...base, kind: "profile", profile: data, originalBio: record.originalBio };
        state.profiles.set(p.id, data);
        if (previous) state.handles.delete(previous.handle);
        state.handles.set(data.handle, p.id);
        break;
      }
      case "wallet": {
        const { ownerId, walletId, visible } = record;
        identifier(ownerId); identifier(walletId); bool(visible);
        if (!state.profiles.has(ownerId)) denied();
        canonical = { ...base, kind: "wallet", ownerId, walletId, visible };
        state.wallets.set(directed(ownerId, walletId), canonical);
        break;
      }
      case "follow": {
        const { followerId, targetId, enabled, updatedAt } = record.follow;
        relationTarget(state, followerId, targetId); bool(enabled);
        if (enabled && blocked(state, followerId, targetId)) denied();
        if (updatedAt !== record.at) invalid();
        const follow = { followerId, targetId, enabled, updatedAt };
        canonical = { ...base, kind: "follow", follow };
        state.follows.set(directed(followerId, targetId), follow);
        break;
      }
      case "friendship": {
        const { actorId, targetId, action } = record;
        const next = transitionFriendship(state, actorId, targetId, action, record.at);
        // Idempotent request/accept/revoke never appends a redundant transition.
        if (next === friendship(state, actorId, targetId)) invalid();
        canonical = { ...base, kind: "friendship", actorId, targetId, action, friendship: next };
        state.friendships.set(pair(actorId, targetId), next);
        if (next.state === "accepted") state.onceFriends.add(pair(actorId, targetId));
        break;
      }
      case "preference": {
        const { ownerId, targetId, preference, enabled } = record;
        relationTarget(state, ownerId, targetId);
        if (preference !== "block" && preference !== "mute") invalid();
        bool(enabled);
        canonical = { ...base, kind: "preference", ownerId, targetId, preference, enabled };
        state.preferences.set(preferenceKey(ownerId, targetId, preference), canonical);
        break;
      }
      case "post": {
        const { post, original } = record;
        if (!state.profiles.has(post.authorId) || state.holds.has(post.id)) denied();
        const entry = state.posts.get(post.id), prior = entry?.revisions.at(-1);
        const hosts = historicalHosts(post.content);
        const next = prior ? editData(prior, { text: original, evidenceReferences: post.evidenceReferences, visibility: post.visibility }, record.at, hosts, false)
          : postData(post.authorId, post.id, { kind: post.kind, text: original, link: post.link,
            evidenceReferences: post.evidenceReferences, visibility: post.visibility }, record.at, hosts, false);
        canonical = { ...base, kind: "post", post: next, original };
        if (Object.hasOwn(record, "abuse")) {
          const assessment = record.abuse;
          validateAbuseAssessment(assessment);
          // Room-only rate reasons cannot occur on a social thread. Even
          // clean assessments mark adoption of the guard in this journal.
          if (assessment.retryAfterSeconds !== null) invalid();
          canonical = { ...canonical, abuse: assessment };
          state.guarded = true;
          if (assessment.reasons.length) state.holds.set(post.id, { postId: post.id, authorId: post.authorId,
            evidence: { synthetic: true, id: record.id, at: record.at, assessment, appeal: "unfiled" } });
        } else if (state.guarded) invalid();
        if (entry) state.posts.set(post.id, { ...entry, revisions: [...entry.revisions, next] });
        else {
          const author = byAuthor(next.authorId), link = onLink(next.link);
          state.posts.set(post.id, { revisions: [next],
            older: { all: state.newest.get(everyPost), author: state.newest.get(author), link: state.newest.get(link) } });
          for (const key of [everyPost, author, link]) state.newest.set(key, post.id);
        }
        break;
      }
      case "abuse-appeal": {
        const { appeal } = record;
        fields(appeal, ["id", "actionId", "appellantId", "reason", "createdAt"]);
        identifier(appeal.id); identifier(appeal.actionId); identifier(appeal.appellantId);
        assertReason(appeal.reason); assertTime(appeal.createdAt);
        const held = [...state.holds.values()].find(item => item.evidence.id === appeal.actionId);
        if (!held || record.id !== appeal.id || appeal.createdAt !== record.at ||
            appeal.createdAt < held.evidence.at || held.authorId !== appeal.appellantId ||
            held.evidence.appeal !== "unfiled") denied();
        const evidence = pendingAbuseAppeal(held.evidence);
        state.holds.set(held.postId, { ...held, evidence });
        state.abuseAppeals.set(appeal.id, { state: "pending", appeal });
        canonical = { ...base, kind: "abuse-appeal", synthetic: true, appeal };
        break;
      }
      default: return invalid();
    }
    if (!isDeepStrictEqual(record, canonical)) invalid();
  }
  return state;
}

export interface SocialOptions {
  /** Local synthetic structurally allowed hosts. No link safety or reputation verdict. */
  readonly allowedHosts?: readonly string[];
  readonly moderation?: SocialVisibility;
  /** Explicit synthetic, host-owned parameters; Q04/Q07 policy remains pending. */
  readonly abuse?: AbusePolicy;
}

/** Opaque list scope ties cursors to a principal and feed namespace, not a snapshot. */
export function socialFeedScope(viewerId: string, kind: SocialFeedKind, targetId?: string): string {
  return "social:" + createHash("sha256").update(JSON.stringify([viewerId, kind, targetId ?? null])).digest("hex");
}

/** Local single-writer only. Trusted host must provide stable principals; no
 * session binding, network publication, external evidence verification or wallet authority. */
export class SocialService {
  private readonly hosts: readonly string[];
  private readonly moderation: SocialVisibility;
  private readonly abuse?: AbusePolicy;
  private writeFailed = false;
  private kept?: State;
  constructor(private readonly repository: CommunityRepository<SocialRecord>, private readonly clock: () => number, options: SocialOptions = {}) {
    const hosts = options.allowedHosts ?? [];
    validateAllowedHosts(hosts);
    this.hosts = Object.freeze([...hosts]);
    this.moderation = options.moderation ?? defaults;
    this.abuse = options.abuse === undefined ? undefined : parseAbusePolicy(options.abuse);
    this.state(); // refuse malformed historical state before serving reads
  }

  static memory(clock: () => number, options?: SocialOptions): SocialService {
    return new SocialService(new InMemoryCommunityRepository(() => new Date(clock() * 1000).toISOString()), clock, options);
  }

  static file(path: string, clock: () => number, options?: SocialOptions): SocialService {
    return new SocialService(new FileCommunityRepository(path, () => new Date(clock() * 1000).toISOString()), clock, options);
  }

  private state(): State {
    if (this.writeFailed) throw new Error("Social journal write failed; reopen and validate before reads or writes");
    try { return this.load(); }
    catch (error) { throw new Error("Invalid social journal", { cause: error }); }
  }
  /** The replay of the whole journal as it is now. The kept replay is only a
   * start: on every call the journal must confirm it ends where that replay
   * ended, and names what came after. Without that, everything is replayed.
   * A refused record leaves the kept replay as it was, so it is refused again. */
  private load(): State {
    const kept = this.kept, reader = this.repository.all; // the one used is the one vouched for
    const since = (s: State) => this.repository.since?.(s.ids.size, s.lastId, reader);
    const added = kept && since(kept);
    const s = !added ? replay(reader.call(this.repository)) : added.length ? replay(added, kept) : kept;
    if (added ?? since(s)) this.kept = s;
    return s;
  }
  private actor(identity: CommunityIdentity): string {
    try { requireRead(identity); identifier(identity.principalId); }
    catch { return denied(); }
    return identity.principalId;
  }
  private base(s: State): { id: string; at: number } {
    const at = this.clock(); time(at);
    if (at < s.lastAt) conflict();
    return { id: "social-event-" + randomUUID(), at };
  }
  private append(record: SocialRecord, publication = false): void {
    replay([record], this.load());
    // A current policy check must precede the effect even after the journal
    // adapter has run. A refusal is not an uncertain append acknowledgment.
    if (publication) requireReconCompliance("publication");
    try { this.repository.append(record); }
    catch (error) {
      // A failed append may have committed (including a privacy revocation).
      // Never continue serving stale private decisions from this instance.
      this.writeFailed = true;
      throw error;
    }
  }
  private view(s: State, p: ProfileData, viewer: string): Profile {
    const privacy = viewer === p.id ? p.privacy : { visibility: p.privacy.visibility };
    const moderationLabels = this.labels({ kind: "profile", id: p.id });
    return structuredClone({ ...p, privacy, wallets: [...s.wallets.values()].filter(item => item.ownerId === p.id && item.visible)
      .map(item => ({ walletId: item.walletId, association: "user-statement" as const })),
      ...(moderationLabels.length ? { moderationLabels } : {}) });
  }
  /** One read of moderation, for a call that asks about a whole list. A port
   * without views is asked live. An incomplete view is refused: without its
   * answer, a removed post would read as "not removed". */
  private moderationView(): SocialVisibility {
    const view = this.moderation.view?.();
    if (!view) return this.moderation;
    if ((this.moderation.isRemovedFromListings && !view.isRemovedFromListings) || (this.moderation.labels && !view.labels)) {
      throw new Error("Social moderation view is incomplete");
    }
    return view;
  }
  private labels(target: SocialTarget, moderation = this.moderation) {
    return (moderation.labels?.(target) ?? []).map(ground => ({ ground, status: "reported-not-verified" as const }));
  }
  private postView(post: Post, moderation = this.moderation): Post {
    const moderationLabels = this.labels({ kind: "post", id: post.id }, moderation);
    return structuredClone({ ...post, ...(moderationLabels.length ? { moderationLabels } : {}) });
  }
  private excluded(s: State, viewer: string, owner: string): boolean {
    return blocked(s, viewer, owner) || muted(s, viewer, owner);
  }
  private visible(s: State, viewer: string, owner: string, shown: Visibility, moderation = this.moderation): boolean {
    if (this.excluded(s, viewer, owner) || moderation.isHidden({ kind: "profile", id: owner }) !== false) return false;
    return viewer === owner || shown === "public" ||
      (shown === "followers" && follows(s, viewer, owner)) ||
      (shown === "friends" && friendship(s, viewer, owner)?.state === "accepted");
  }
  private postVisible(s: State, viewer: string, post: Post, moderation = this.moderation): boolean {
    // Historic structurally valid records remain replayable. Policy-held
    // revisions, like moderated revisions, cannot appear in a normal view.
    return !s.holds.has(post.id) && this.visible(s, viewer, post.authorId, post.visibility, moderation) && moderation.isHidden({ kind: "post", id: post.id }) === false &&
      contentAllowed(post.content, this.hosts);
  }
  private assess(s: State, post: Post): AbuseAssessment | undefined {
    if (!this.abuse) {
      if (s.guarded) return denied();
      return undefined;
    }
    const policy = this.abuse;
    const horizon = Math.max(policy.windowSeconds, policy.duplicateWindowSeconds);
    // The whole thread, not only its newest posts: an edit can make an old post recent.
    const recent: Post[] = [];
    for (let id = s.newest.get(onLink(post.link)); id !== undefined;) {
      const { revisions, older } = s.posts.get(id)!, other = revisions.at(-1)!;
      if (other.id !== post.id && post.updatedAt - other.updatedAt < horizon) recent.push(other);
      id = older.link;
    }
    // One view for the whole thread, taken at the first question. A thread that
    // raises none reads no moderation, as before.
    let view: SocialVisibility | undefined;
    const moderation: SocialVisibility = { isHidden: target => (view ??= this.moderationView()).isHidden(target) };
    const prior: AbusePrior[] = recent.reverse().filter(other => this.postVisible(s, post.authorId, other, moderation))
      .map(other => ({ authorId: other.authorId, at: other.updatedAt, content: other.content, accountCreatedAt: null }));
    return assessAbuse({ now: post.updatedAt, authorId: post.authorId, accountCreatedAt: null,
      prior, content: post.content, room: false }, policy);
  }
  /** A hide covers every text that its post has had, and holds until it is reversed or overturned. Until
   * then the author cannot show such a text in the same thread again, in another post or by an edit.
   * Moderation is asked only about posts with this text. An unknown answer refuses, like a hide. A
   * heuristic hold is no hide: nothing can lift one, and the guard assesses each repeat anew. */
  private refuseHiddenText(s: State, post: Post): void {
    const text = shownText(post), thread = onLink(post.link);
    let view: SocialVisibility | undefined;
    for (let id = s.newest.get(byAuthor(post.authorId)); id !== undefined;) {
      const { revisions, older } = s.posts.get(id)!;
      // Its own hide stays in force whatever an edit says, so a hidden post may still be edited.
      if (id !== post.id && onLink(revisions[0]!.link) === thread && revisions.some(revision => shownText(revision) === text) &&
          (view ??= this.moderationView()).isHidden({ kind: "post", id }) !== false) {
        throw new SocialDeniedError("Moderation hides a post with this text");
      }
      id = older.author;
    }
  }
  /** Posts, edits and profiles share this one answer, asked live at each write. A port without this
   * question restricts nobody. With it, only a clear "no" lets the account write. */
  private restricted(principalId: string): boolean {
    return this.moderation.isPostingRestricted !== undefined && this.moderation.isPostingRestricted(principalId) !== false;
  }
  private evidence(s: State): AbuseEvidence[] {
    return [...s.holds.values()].map(item => item.evidence);
  }
  /** Trusted moderation queue, not a public feed or an automatic verdict. */
  abuseMetrics(identity: CommunityIdentity) {
    return abuseMetrics(identity, this.evidence(this.state()));
  }
  abuseReviewExport(identity: CommunityIdentity) {
    return abuseReviewExport(identity, this.evidence(this.state()));
  }
  /** Only the affected owner can access their hold references and appeal state. */
  ownAbuseHolds(identity: CommunityIdentity): readonly { readonly postId: string; readonly evidence: AbuseEvidence }[] {
    const owner = this.actor(identity);
    requireReconCompliance("privacy");
    return structuredClone([...this.state().holds.values()].filter(item => item.authorId === owner)
      .map(({ postId, evidence }) => ({ postId, evidence })));
  }
  ownAbuseAppeals(identity: CommunityIdentity): readonly AppealRecord[] {
    const owner = this.actor(identity);
    requireReconCompliance("privacy");
    return structuredClone([...this.state().abuseAppeals.values()].filter(item => item.appeal.appellantId === owner));
  }
  /** Q07: only pending intake; do not manufacture a moderator action,
   * reviewer assignment, adjudication or release of a heuristic hold. */
  appealAbuse(identity: CommunityIdentity, id: string, holdId: string, reason: string): AppealRecord {
    const owner = this.actor(identity);
    requireReconCompliance("privacy");
    identifier(id); identifier(holdId); assertReason(reason);
    const s = this.state(), base = this.base(s);
    const held = [...s.holds.values()].find(item => item.evidence.id === holdId);
    if (!held || held.authorId !== owner || held.evidence.appeal !== "unfiled") return denied();
    const appeal: Appeal = { id, actionId: holdId, appellantId: owner, reason, createdAt: base.at };
    this.append({ id, at: base.at, kind: "abuse-appeal", synthetic: true, appeal });
    return { state: "pending", appeal };
  }
  upsertProfile(identity: CommunityIdentity, input: ProfileInput): Profile {
    const owner = this.actor(identity), s = this.state(), stored = s.profiles.get(owner);
    const profile = profileData(owner, input, this.hosts, stored);
    // Showing less never needs an answer from moderation, so nothing there can keep a profile public.
    if (!showsNothingNew(stored, profile) && this.restricted(owner)) denied();
    // Private owner metadata remains accessible; audience-facing copy has
    // no approved Q05 channel. Allow withdrawal to private visibility.
    if (profile.privacy.visibility !== "private") requireReconCompliance("publication");
    if (handleTaken(s, profile)) conflict();
    if (!isDeepStrictEqual(profile, stored)) {
      this.append({ ...this.base(s), kind: "profile", profile, originalBio: input.bio }, profile.privacy.visibility !== "private");
    }
    return this.view(this.state(), profile, owner);
  }

  profile(identity: CommunityIdentity, principalId: string): Profile | null {
    const viewer = this.actor(identity); identifier(principalId);
    const s = this.state(), p = s.profiles.get(principalId);
    if (!p || !this.visible(s, viewer, principalId, p.privacy.visibility) || !displayNameAllowed(p.displayName) ||
      !contentAllowed(p.bio, this.hosts) || !linksAllowed(p.links, this.hosts)) return null;
    // Preserve the existing not-found/invisible distinction. A legitimate
    // owner read is not publication of that owner's copy to a third party.
    if (viewer !== principalId) requireReconCompliance("publication");
    const result = this.view(s, p, viewer);
    if (viewer !== principalId) requireReconCompliance("publication");
    return result;
  }

  /** Listing reads are narrower than direct access (including for the owner).
   * Search rechecks these current grants before returning any cached row. */
  listedProfile(identity: CommunityIdentity, principalId: string): Profile | null {
    try {
      const profile = this.profile(identity, principalId);
      return profile && this.moderation.isRemovedFromListings?.({ kind: "profile", id: principalId }) !== true &&
        reconCompliance("publication").state === "allow" ? profile : null;
    } catch (error) {
      if (error instanceof CompliancePendingError) return null;
      throw error;
    }
  }

  /** A self-declared display association only. No keys, signing, proof or wallet lookup. */
  setWallet(identity: CommunityIdentity, walletId: string, visible: boolean): void {
    const ownerId = this.actor(identity), s = this.state();
    identifier(walletId); bool(visible);
    const profile = s.profiles.get(ownerId);
    if (!profile) return denied();
    const publication = visible && profile.privacy.visibility !== "private";
    if (publication) requireReconCompliance("publication");
    if (s.wallets.get(directed(ownerId, walletId))?.visible === visible) return;
    // The reference is the owner's own text on the profile, so a restricted account can only take it off.
    if (visible && this.restricted(ownerId)) denied();
    this.append({ ...this.base(s), kind: "wallet", ownerId, walletId, visible }, publication);
  }

  follow(identity: CommunityIdentity, targetId: string, enabled: boolean): void {
    const followerId = this.actor(identity), s = this.state();
    relationTarget(s, followerId, targetId); bool(enabled);
    if (enabled && blocked(s, followerId, targetId)) denied();
    if ((s.follows.get(directed(followerId, targetId))?.enabled ?? false) === enabled) return;
    const base = this.base(s);
    this.append({ ...base, kind: "follow", follow: { followerId, targetId, enabled, updatedAt: base.at } });
  }

  friendship(identity: CommunityIdentity, targetId: string, action: FriendshipAction): Friendship {
    const actorId = this.actor(identity), s = this.state(), base = this.base(s);
    const next = transitionFriendship(s, actorId, targetId, action, base.at);
    if (next !== friendship(s, actorId, targetId)) {
      this.append({ ...base, kind: "friendship", actorId, targetId, action, friendship: next });
    }
    return structuredClone(next);
  }

  preference(identity: CommunityIdentity, targetId: string, kind: "mute" | "block", enabled: boolean): void {
    const ownerId = this.actor(identity), s = this.state();
    relationTarget(s, ownerId, targetId); bool(enabled);
    if (kind !== "mute" && kind !== "block") invalid();
    if ((s.preferences.get(preferenceKey(ownerId, targetId, kind))?.enabled ?? false) === enabled) return;
    this.append({ ...this.base(s), kind: "preference", ownerId, targetId, preference: kind, enabled });
  }

  /** Trusted messaging composition only; never a general principal lookup route.
   * Expose neither relationship initiator nor block direction. An unavailable
   * social journal throws, so a messaging caller cannot infer permission. */
  relationshipForMessaging(identity: CommunityIdentity, targetId: string): {
    readonly known: boolean; readonly friends: boolean; readonly blocked: boolean;
  } {
    const actor = this.actor(identity);
    identifier(targetId);
    const s = this.state();
    const known = actor !== targetId && s.profiles.has(actor) && s.profiles.has(targetId);
    const isBlocked = known && blocked(s, actor, targetId);
    return { known, blocked: isBlocked, friends: known && !isBlocked &&
      friendship(s, actor, targetId)?.state === "accepted" };
  }

  ownRelations(identity: CommunityIdentity): { following: readonly Follow[]; friendships: readonly Friendship[]; muted: readonly string[]; blocked: readonly string[] } {
    const actor = this.actor(identity), s = this.state();
    return structuredClone({
      following: [...s.follows.values()].filter(f => f.followerId === actor && f.enabled && !blocked(s, actor, f.targetId)),
      friendships: [...s.friendships.values()].filter(f => (f.requesterId === actor || f.recipientId === actor) &&
        f.state !== "revoked" && !blocked(s, f.requesterId, f.recipientId)),
      muted: [...s.preferences.values()].filter(p => p.ownerId === actor && p.preference === "mute" && p.enabled).map(p => p.targetId),
      blocked: [...s.preferences.values()].filter(p => p.ownerId === actor && p.preference === "block" && p.enabled).map(p => p.targetId),
    });
  }

  publish(identity: CommunityIdentity, input: SocialPostInput): Post {
    const authorId = this.actor(identity), s = this.state(), base = this.base(s);
    if (!s.profiles.has(authorId) || this.restricted(authorId)) denied();
    const post = postData(authorId, "social-post-" + randomUUID(), input, base.at, this.hosts);
    requireReconCompliance("publication");
    const abuse = this.assess(s, post);
    this.refuseHiddenText(s, post);
    this.append({ ...base, kind: "post", post, original: input.text, ...(abuse ? { abuse } : {}) }, true);
    return structuredClone(post);
  }

  edit(identity: CommunityIdentity, postId: string, input: SocialEditInput): Post {
    const authorId = this.actor(identity), s = this.state();
    identifier(postId);
    const previous = current(s, postId);
    if (!previous || previous.authorId !== authorId || s.holds.has(postId) || this.restricted(authorId)) return denied();
    const base = this.base(s);
    const post = editData(previous, input, base.at, this.hosts);
    requireReconCompliance("publication");
    const abuse = this.assess(s, post);
    // An author can always take a post back to private. With its text unchanged, that shows nothing new.
    if (post.visibility !== "private" || shownText(post) !== shownText(previous)) this.refuseHiddenText(s, post);
    this.append({ ...base, kind: "post", post, original: input.text, ...(abuse ? { abuse } : {}) }, true);
    return structuredClone(post);
  }

  post(identity: CommunityIdentity, postId: string): Post | null {
    const viewer = this.actor(identity); identifier(postId);
    const s = this.state(), post = current(s, postId);
    if (!post || !this.postVisible(s, viewer, post)) return null;
    if (viewer !== post.authorId) requireReconCompliance("publication");
    const result = this.postView(post);
    if (viewer !== post.authorId) requireReconCompliance("publication");
    return result;
  }

  listedPost(identity: CommunityIdentity, postId: string): Post | null {
    try {
      const post = this.post(identity, postId);
      return post && this.moderation.isRemovedFromListings?.({ kind: "post", id: postId }) !== true &&
        this.moderation.isRemovedFromListings?.({ kind: "profile", id: post.authorId }) !== true &&
        reconCompliance("publication").state === "allow" ? post : null;
    } catch (error) {
      if (error instanceof CompliancePendingError) return null;
      throw error;
    }
  }

  ownHistory(identity: CommunityIdentity, postId: string): readonly Post[] {
    const viewer = this.actor(identity); identifier(postId);
    const history = this.state().posts.get(postId)?.revisions;
    if (!history || history[0]?.authorId !== viewer) return denied();
    return structuredClone(history);
  }

  feed(identity: CommunityIdentity, kind: SocialFeedKind, targetId?: string, options: PageOptions = {}): Page<Post> {
    const viewer = this.actor(identity);
    if (kind === "home") { if (targetId !== undefined) invalid(); }
    else if (kind === "profile" || kind === "asset") identifier(targetId);
    else invalid();
    const scope = socialFeedScope(viewer, kind, targetId);
    const { cursor } = options, limit = options.limit ?? 50;
    const last = cursor === undefined ? undefined : decodeCursor(cursor, scope);
    if (last === null) invalid();
    const s = this.state();
    // The walk and the page items read this one view. It ends with the call.
    const moderation = this.moderationView();
    // Stable newest-created order (append ordinal breaks equal timestamps); edits
    // do not reorder old posts. A profile or asset feed walks only its own list.
    const [list, key] = kind === "home" ? ["all", everyPost] as const :
      kind === "profile" ? ["author", byAuthor(targetId!)] as const : ["link", onLink({ kind: "asset", id: targetId! })] as const;
    const onList = ({ authorId, link }: Post) => kind === "home" ||
      (kind === "profile" ? authorId === targetId : link.kind === "asset" && link.id === targetId);
    const listed = (post: Post) => onList(post) && (kind !== "home" || follows(s, viewer, post.authorId)) &&
      reconCompliance("publication").state === "allow" &&
      this.postVisible(s, viewer, post, moderation) &&
      moderation.isRemovedFromListings?.({ kind: "profile", id: post.authorId }) !== true &&
      moderation.isRemovedFromListings?.({ kind: "post", id: post.id }) !== true;
    // The page starts right behind its cursor's post, also when this feed no longer
    // shows that post. So nothing repeats, nothing is skipped, and the page does not
    // tell that the post was hidden. Cursors are not signed: anyone can write one for
    // an id they know. If this feed can never have listed that post for this viewer,
    // the page starts at the newest post, as it does for an unknown id.
    const from = last === undefined ? undefined : s.posts.get(last);
    let next = from && onList(from.revisions[0]!) && everListed(s, viewer, from, kind === "home") ? from.older[list] : s.newest.get(key);
    // Walk only as far as this page needs: its own posts and one more, which
    // tells paginate() that a next page exists.
    const found: Post[] = [], enough = clampLimit(limit) + 1;
    while (next !== undefined && found.length < enough) {
      const { revisions, older } = s.posts.get(next)!, post = revisions.at(-1)!;
      if (listed(post)) found.push(post);
      next = older[list];
    }
    const page = paginate(found, limit, undefined, scope);
    const items = page.items.map(post => this.postView(post, moderation));
    // Host projection callbacks cannot restore an earlier permitted view.
    return reconCompliance("publication").state === "allow" ? { ...page, items } :
      paginate([], limit, undefined, scope);
  }

  /** Trusted host only: independent of visibility, so an appeal can identify its affected author. */
  ownerOf(target: SocialTarget): string | null {
    identifier(target.id);
    const s = this.state();
    if (target.kind === "profile") return s.profiles.get(target.id)?.id ?? null;
    if (target.kind === "post") return current(s, target.id)?.authorId ?? null;
    return invalid();
  }

  /** Trusted moderation composition only. No new raw-content or DM route. */
  moderationContent(target: SocialTarget): readonly MarkupNode[] | null {
    identifier(target.id);
    const s = this.state();
    if (target.kind === "profile") return structuredClone(s.profiles.get(target.id)?.bio ?? null);
    // The heuristic queue's evidence does not grant a new raw-content
    // inspection or extend an earlier manual report to a held revision.
    if (target.kind === "post") return s.holds.has(target.id) ? null : structuredClone(current(s, target.id)?.content ?? null);
    return invalid();
  }

  /** Trusted host only, not a read DTO. Consent must bind the exact current revision. */
  currentPost(postId: string): Post | null {
    identifier(postId);
    const post = current(this.state(), postId);
    return post ? structuredClone(post) : null;
  }
}
