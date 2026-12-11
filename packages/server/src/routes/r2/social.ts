import { requireReconCompliance } from "@bark/compliance";
/** R2 project/community, profile and own moderation reads. Visibility is owned
 * by the existing query services. This adapter accepts no write or bulk audit port. */
import {
  buildR2Community, buildR2Moderation, buildR2Profile, missingSocialFact, observedSocialFact, socialTimestamp,
  type LaunchpadMode, type RouteMatch, type R1MarkupNode, type R2Announcement, type R2Discussion, type R2CommunityEvent,
  type R2ModerationAppeal, type R2ModerationCases, type R2ModerationState, type R2Participation,
  type R2Preferences, type R2ProfileIdentity, type R2SocialAttribution, type R2SocialFact, type R2Subscription,
} from "@bark/api";
import {
  sanitize, type AppealRecord, type Attribution, type CommunityIdentity, type CommunityEvent, type CommunityPost, type CommunityQueries,
  type MarkupNode, type ModerationState, type PreferenceStore, type Reputation,
  type SocialModerationService, type SocialModerationState, type SocialService, type SubscriptionStatus,
} from "@bark/community";
import { assertNoSecrets } from "@bark/messaging";
import { R2ReadError } from "./errors.js";

type MaybePromise<T> = T | Promise<T>;

export interface R2SocialBinding {
  readonly synthetic: true;
  readonly credentialId: string;
  readonly mode: LaunchpadMode;
  /** Event mode must be bound to one selected synthetic event by the trusted host.
   * An event identifier never comes from the route or query. */
  readonly eventId?: string;
  readonly viewer: CommunityIdentity;
  /** Explicit approved project/profile read scope, additional to domain visibility. */
  readonly projectIds: readonly string[];
  readonly profileIds: readonly string[];
  /** Snapshot observation time from the selected data source, not HTTP composition time. */
  readonly observedAt: number;
  readonly community?: Pick<CommunityQueries, "announcements" | "chat" | "feed" | "ownModeration" | "ownAppeals">;
  readonly preferences?: Pick<PreferenceStore, "get">;
  readonly social?: {
    readonly service: Pick<SocialService, "profile" | "ownRelations">;
    readonly moderation: Pick<SocialModerationService, "ownActions" | "ownAppeals">;
  };
  /** Independent local fixture records; only called for an allowed visible profile.
   * The performance reference type is intentionally not an accepted read source. */
  readonly observations?: (viewer: CommunityIdentity, targetId: string) =>
    MaybePromise<{ readonly reputation?: Reputation; readonly subscription?: SubscriptionStatus } | null>;
}

export interface R2SocialPorts {
  /** Trusted host selects one exact viewer/mode/event scope and fixture-only stores. */
  readonly bind: (credentialId: string, mode: LaunchpadMode) => MaybePromise<R2SocialBinding | null>;
}

const LIMIT = 50;
function invalid(): never { throw new Error("invalid synthetic social source"); }

function isId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 256 &&
    !/[\s/\\\u0000-\u001f\u007f]/u.test(value);
}
function id(value: unknown): string {
  if (!isId(value)) return invalid();
  assertNoSecrets(value);
  return value;
}
function inputId(value: unknown): string {
  if (!isId(value)) throw new R2ReadError("bad_request");
  try { assertNoSecrets(value); } catch { throw new R2ReadError("bad_request"); }
  return value;
}
function text(value: unknown): string {
  if (typeof value !== "string") return invalid();
  assertNoSecrets(value);
  // Treat displayed strings as inert text. The domain has already selected sanitized typed markup.
  sanitize(value);
  return value;
}
function choice<const T extends string>(value: T, choices: readonly T[]): T {
  return choices.includes(value) ? value : invalid();
}
function markup(node: MarkupNode): R1MarkupNode {
  const label = text(node.text);
  switch (node.kind) {
    case "text": case "strong": case "emphasis": case "code": return { kind: node.kind, text: label };
    // No executable href, media or private link transport is approved.
    case "link": return { kind: "text", text: label };
    default: return invalid();
  }
}
function attribution(source: Attribution): R2SocialAttribution {
  const common = {
    verification: { state: source.verification.state === "unknown" ? "unknown" as const : "unavailable" as const },
    endorsement: "not-implied" as const,
    statement: choice(source.statement, ["creator-statement", "user-statement"]),
  };
  if (source.origin === "bark") return { origin: "bark", ...common };
  if (source.origin === "x" && /^[1-9][0-9]{0,31}$/.test(source.post.postId) &&
      /^[A-Za-z0-9_]{1,15}$/.test(source.post.claimedHandle)) {
    return { origin: "x", ...common, post: { postId: source.post.postId, claimedHandle: source.post.claimedHandle } };
  }
  return invalid();
}
/** Existing domain query generates this exact local hash ID. It is not a
 * user-entered opaque value, provider key or transaction signature. */
function queryId(value: string, kind: "post" | "community-event"): string {
  return new RegExp("^" + kind + "-[0-9a-f]{64}$").test(value) ? value : invalid();
}
function postView(source: CommunityPost, projectId: string): R2Announcement | R2Discussion {
  if (source.projectId !== projectId) return invalid();
  const base = { id: queryId(source.id, "post"), projectId, content: source.content.map(markup), createdAt: socialTimestamp(source.createdAt),
    attribution: attribution(source.attribution) };
  switch (source.kind) {
    case "announcement": return { ...base, kind: "announcement", authorRole: choice(source.authorRole, ["creator"]) };
    case "chat": return { ...base, kind: "chat" };
    default: return invalid();
  }
}

function eventView(source: CommunityEvent, projectId: string): R2CommunityEvent {
  if (source.projectId !== projectId || source.source !== "bark") return invalid();
  const base = { id: queryId(source.id, "community-event"), projectId, sequence: socialTimestamp(source.sequence), recordedAt: socialTimestamp(source.recordedAt) };
  if (source.kind === "community-post") return { ...base, kind: "community-post" };
  if (source.kind === "community-visibility-changed") return { ...base, kind: "community-visibility-changed", refresh: "project-posts" };
  return invalid();
}

async function panel<T>(read: () => MaybePromise<R2SocialFact<T>>): Promise<R2SocialFact<T>> {
  try { return await read(); }
  catch { return missingSocialFact(); }
}

function bound(binding: R2SocialBinding | null, credentialId: string, mode: LaunchpadMode): binding is R2SocialBinding {
  return binding !== null && binding.synthetic === true && binding.credentialId === credentialId &&
    binding.mode === mode && (mode === "event" ? isId(binding.eventId) : binding.eventId === undefined) &&
    binding.viewer.credential.id === credentialId && binding.viewer.credential.scopes.includes("read") &&
    isId(binding.viewer.principalId) && Array.isArray(binding.projectIds) && Array.isArray(binding.profileIds) &&
    binding.projectIds.every(isId) && binding.profileIds.every(isId) &&
    Number.isSafeInteger(binding.observedAt) && binding.observedAt >= 0;
}

async function communityView(binding: R2SocialBinding, projectId: string) {
  if (!binding.projectIds.includes(projectId)) throw new R2ReadError("not_found");
  const queries = binding.community;
  if (!queries) throw new R2ReadError("not_implemented");
  requireReconCompliance("publication");
  const announcements = await panel(() => {
    const page = queries.announcements(binding.viewer, projectId, { limit: LIMIT });
    if (page.items.length > LIMIT) return invalid();
    return observedSocialFact(page.items.map(post => {
      const dto = postView(post, projectId);
      return dto.kind === "announcement" ? dto : invalid();
    }), "community.synthetic-query", binding.observedAt, page.nextCursor !== undefined);
  });
  const discussion = await panel(() => {
    const page = queries.chat(binding.viewer, projectId, { limit: LIMIT });
    if (page.items.length > LIMIT) return invalid();
    return observedSocialFact(page.items.map(post => {
      const dto = postView(post, projectId);
      return dto.kind === "chat" ? dto : invalid();
    }), "community.synthetic-query", binding.observedAt, page.nextCursor !== undefined);
  });
  const feed = await panel(() => {
    const page = queries.feed(binding.viewer, projectId, { limit: LIMIT });
    if (page.items.length > LIMIT) return invalid();
    return observedSocialFact(page.items.map(event => eventView(event, projectId)), "community.synthetic-query", binding.observedAt,
      page.nextCursor !== undefined);
  });
  return buildR2Community(binding.mode, projectId, announcements, discussion, feed);
}

function preferences(value: { readonly muted: readonly string[]; readonly blocked: readonly string[] },
  source: "community.synthetic-preferences" | "social.synthetic-preferences", at: number, viewerId: string): R2SocialFact<R2Preferences> {
  const selected = (values: readonly string[]) => values.slice(0, LIMIT).map(target => target === viewerId ? invalid() : id(target));
  return observedSocialFact({ muted: selected(value.muted), blocked: selected(value.blocked) }, source, at,
    value.muted.length > LIMIT || value.blocked.length > LIMIT);
}

function reputation(value: Reputation | undefined, target: string): R2SocialFact<R2Participation> {
  if (!value) return missingSocialFact("unknown");
  if (value.principalId !== target || value.kind !== "reputation" || value.meaning !== "community-participation-only-not-safety") return invalid();
  const fact = value.observation;
  if (fact.state !== "observed") return missingSocialFact(choice(fact.state, ["unknown", "unavailable"]));
  return observedSocialFact({ meaning: value.meaning, evidenceReference: id(fact.evidenceReference),
    participationReference: id(fact.participationReference) }, "community.synthetic-reputation", fact.observedAt);
}

function subscription(value: SubscriptionStatus | undefined, target: string): R2SocialFact<R2Subscription> {
  if (!value) return missingSocialFact("unknown");
  if (value.principalId !== target || value.kind !== "subscription-status") return invalid();
  const fact = value.observation;
  if (fact.state !== "observed") return missingSocialFact(choice(fact.state, ["unknown", "unavailable"]));
  return observedSocialFact({ status: choice(fact.status, ["subscribed", "not-subscribed"]), evidenceReference: id(fact.evidenceReference) },
    "community.synthetic-subscription", fact.observedAt);
}

async function profileView(binding: R2SocialBinding, target: string) {
  const { viewer, social, observedAt, mode } = binding;
  const own = viewer.principalId === target;
  if (!own && !binding.profileIds.includes(target)) throw new R2ReadError("not_found");
  if (!social) throw new R2ReadError("not_implemented");
  const identity = await panel<R2ProfileIdentity>(() => {
    const profile = social.service.profile(viewer, target);
    // Missing and hidden share the same response; never expose the reason for absence.
    if (profile === null) return missingSocialFact();
    if (profile.id !== target) return invalid();
    return observedSocialFact({ handle: text(profile.handle), displayName: text(profile.displayName), bio: profile.bio.map(markup) },
      "social.synthetic-profile", observedAt);
  });
  // Owner-only preference reads; no "does somebody else mute me" endpoint.
  const communityPreferences = own && binding.preferences
    ? await panel(() => preferences(binding.preferences!.get(viewer), "community.synthetic-preferences", observedAt, viewer.principalId))
    : missingSocialFact<R2Preferences>();
  const socialPreferences = own
    ? await panel(() => preferences(social.service.ownRelations(viewer), "social.synthetic-preferences", observedAt, viewer.principalId))
    : missingSocialFact<R2Preferences>();
  let reputationFact = missingSocialFact<R2Participation>("unknown");
  let subscriptionFact = missingSocialFact<R2Subscription>("unknown");
  if (identity.state === "observed" && binding.observations) {
    try {
      const observations = await binding.observations(viewer, target);
      reputationFact = await panel(() => reputation(observations?.reputation, target));
      subscriptionFact = await panel(() => subscription(observations?.subscription, target));
    } catch {
      reputationFact = missingSocialFact();
      subscriptionFact = missingSocialFact();
    }
  }
  return buildR2Profile(mode, own, { identity, communityPreferences, socialPreferences,
    reputation: reputationFact, subscription: subscriptionFact });
}

function actionView(source: ModerationState | SocialModerationState): R2ModerationState {
  const a = source.action;
  const action = { id: id(a.id), action: choice(a.action, ["hide", "remove", "restrict"]),
    targetClass: choice(a.target.kind, ["post", "participant", "profile"]),
    role: choice(a.role, ["creator", "project-moderator", "bark-moderator", "independent-reviewer"]),
    ground: choice(a.ground, ["spam", "harassment", "threatening-content", "prohibited-link", "impersonation-report", "scam-report"]),
    reason: text(a.reason), createdAt: socialTimestamp(a.createdAt) };
  if (source.state === "active") return { state: "active", action };
  if (source.state !== "reversed") return invalid();
  return { state: "reversed", action, reversal: {
    role: choice(source.reversal.role, ["creator", "project-moderator", "bark-moderator", "independent-reviewer"]),
    reason: text(source.reversal.reason), createdAt: socialTimestamp(source.reversal.createdAt),
  } };
}

function appealView(source: AppealRecord, viewer: CommunityIdentity): R2ModerationAppeal {
  if (source.appeal.appellantId !== viewer.principalId) return invalid();
  const appeal = { id: id(source.appeal.id), actionId: id(source.appeal.actionId), reason: text(source.appeal.reason),
    createdAt: socialTimestamp(source.appeal.createdAt) };
  if (source.state === "pending") return { state: "pending", appeal };
  if (source.state !== "decided") return invalid();
  return { state: "decided", appeal, decision: { outcome: choice(source.decision.outcome, ["upheld", "overturned"]),
    reason: text(source.decision.reason), createdAt: socialTimestamp(source.decision.createdAt) } };
}

async function moderationView(binding: R2SocialBinding, projectId: string | null) {
  const { viewer, social, community, mode, observedAt } = binding;
  if (projectId !== null && !binding.projectIds.includes(projectId)) throw new R2ReadError("not_found");
  if (!social && !(projectId && community)) throw new R2ReadError("not_implemented");
  const socialCases = social ? await panel<R2ModerationCases>(() => {
    const actions = social.moderation.ownActions(viewer);
    const appeals = social.moderation.ownAppeals(viewer);
    const selected = {
      actions: actions.slice(-LIMIT).reverse().map(entry => entry.action.affectedId === viewer.principalId ? actionView(entry) : invalid()),
      appeals: appeals.slice(-LIMIT).reverse().map(entry => appealView(entry, viewer)),
    };
    return observedSocialFact(selected, "social.synthetic-moderation", observedAt, actions.length > LIMIT || appeals.length > LIMIT);
  }) : missingSocialFact<R2ModerationCases>();
  const communityCases = community && projectId !== null ? await panel<R2ModerationCases>(() => {
    const actions = community.ownModeration(viewer, projectId, { limit: LIMIT });
    const appeals = community.ownAppeals(viewer, projectId, { limit: LIMIT });
    if (actions.items.length > LIMIT || appeals.items.length > LIMIT) return invalid();
    return observedSocialFact({
      actions: actions.items.map(({ id, moderation }) => {
        const action = moderation.action;
        if (action.projectId !== projectId || action.id !== id ||
            (action.target.kind === "participant" && action.target.principalId !== viewer.principalId)) return invalid();
        // Post ownership is checked in the existing ownModeration query before projection.
        return actionView(moderation);
      }),
      appeals: appeals.items.map(({ id, record }) => record.appeal.id === id ? appealView(record, viewer) : invalid()),
    }, "community.synthetic-moderation", observedAt, actions.nextCursor !== undefined || appeals.nextCursor !== undefined);
  }) : missingSocialFact<R2ModerationCases>();
  return buildR2Moderation(mode, projectId, communityCases, socialCases);
}

export async function readSocial(options: R2SocialPorts | undefined, url: URL, match: RouteMatch,
  _now: number, mode: LaunchpadMode, credentialId: string) {
  const path = match.route.path;
  const moderation = path === "/v1/views/r2/moderation";
  const keys = moderation ? ["mode", "projectId"] : ["mode"];
  try { decodeURIComponent(url.search); } catch { throw new R2ReadError("bad_request"); }
  if (match.invalidParams || match.route.method !== "GET" ||
      [...new Set(url.searchParams.keys())].some(key => !keys.includes(key) || url.searchParams.getAll(key).length !== 1))
    throw new R2ReadError("bad_request");
  if (url.searchParams.get("mode") !== mode) throw new R2ReadError("mode-mismatch");
  const projectId = moderation ? url.searchParams.get("projectId") : null;
  if (projectId !== null) inputId(projectId);
  const target = moderation ? null : inputId(path.endsWith("/:projectId") ? match.params.projectId : match.params.principalId);
  if (!options) throw new R2ReadError("not_implemented");
  const binding = await options.bind(credentialId, mode);
  if (!bound(binding, credentialId, mode)) throw new R2ReadError("unauthorized");
  switch (path) {
    case "/v1/views/r2/community/:projectId": return communityView(binding, target!);
    case "/v1/views/r2/profile/:principalId":
      if (!binding.profileIds.includes(target!) && target !== binding.viewer.principalId) throw new R2ReadError("not_found");
      if (target !== binding.viewer.principalId) requireReconCompliance("publication");
      return profileView(binding, target!);
    case "/v1/views/r2/moderation": return moderationView(binding, projectId);
    default: throw new R2ReadError("not_found");
  }
}
