/** Read-only social presentation contracts. The existing viewer-specific query
 * services select visibility; these DTOs do not confer publication or moderation rights. */
import type { LaunchpadMode } from "../../launchpad.js";
import type { R1MarkupNode, R1ModerationGround, R1ModerationRole } from "../r1/community.js";
import { array, choices, literal, nil, nullable, obj, query, ref, str, union, type WireRoute, type WireSchema } from "../../wire-schema.js";
import { pending, pendingSchema, r2Envelope, r2EnvelopeSchema, r2ModeQuery, unavailable, unavailableSchema, wholeSeconds } from "./common.js";

const stamp = { ...str, pattern: "^(0|[1-9][0-9]*)$", description: "Exact Unix seconds, serialized as an integer string." } as const;
const sources = ["community.synthetic-query", "community.synthetic-preferences", "social.synthetic-profile",
  "social.synthetic-preferences", "community.synthetic-moderation", "social.synthetic-moderation",
  "community.synthetic-reputation", "community.synthetic-subscription"] as const;
type Source = typeof sources[number];
type MissingFact = { readonly state: "unknown" | "unavailable"; readonly value: null; readonly observedAt: null;
  readonly source: null; readonly coverage: "unknown"; readonly confidence: null };
export type R2SocialFact<T> = MissingFact | {
  readonly state: "observed"; readonly value: T; readonly observedAt: string; readonly source: Source;
  readonly coverage: "observed" | "truncated"; readonly confidence: null;
};

export function missingSocialFact<T>(state: "unknown" | "unavailable" = "unavailable"): R2SocialFact<T> {
  return { state, value: null, observedAt: null, source: null, coverage: "unknown", confidence: null };
}

/** Unix seconds for a wire time field. A fraction is floored, as in the other R2 views, so the record
 * keeps its time. Throws for an unusable time. Times only: a counter must not be rounded. */
export function socialTimestamp(value: number): string {
  const seconds = wholeSeconds(value);
  if (seconds === null) throw new Error("Invalid synthetic social observation time");
  return BigInt(seconds).toString();
}

/** Snapshot time is explicitly supplied by the scoped host, not a composition clock.
 * Query observations are not confidence assessments of the underlying statements. */
export function observedSocialFact<T>(value: T, source: Source, observedAt: number, truncated = false): R2SocialFact<T> {
  return { state: "observed", value, source, observedAt: socialTimestamp(observedAt),
    coverage: truncated ? "truncated" : "observed", confidence: null };
}

function factSchema(value: WireSchema): WireSchema {
  return union(obj({ state: choices("unknown", "unavailable"), value: nil, source: nil, observedAt: nil,
    coverage: literal("unknown"), confidence: nil }),
  obj({ state: literal("observed"), value, source: choices(...sources), observedAt: stamp,
    coverage: choices("observed", "truncated"), confidence: nil }));
}

export type R2SocialAttribution =
  | { readonly origin: "bark"; readonly verification: { readonly state: "unknown" | "unavailable" };
      readonly statement: "creator-statement" | "user-statement"; readonly endorsement: "not-implied" }
  | { readonly origin: "x"; readonly verification: { readonly state: "unknown" | "unavailable" };
      readonly statement: "creator-statement" | "user-statement"; readonly endorsement: "not-implied";
      readonly post: { readonly postId: string; readonly claimedHandle: string } };

type PostBase = {
  readonly id: string; readonly projectId: string; readonly content: readonly R1MarkupNode[];
  readonly createdAt: string; readonly attribution: R2SocialAttribution;
};
export type R2Announcement = PostBase & { readonly kind: "announcement"; readonly authorRole: "creator" };
export type R2Discussion = PostBase & { readonly kind: "chat" };
/** Pull metadata only. Visibility invalidation requires a new scoped snapshot;
 * it never publishes a hidden original, participant or moderation reason. */
export type R2CommunityEvent = {
  readonly id: string; readonly projectId: string; readonly sequence: string; readonly recordedAt: string;
} & ({ readonly kind: "community-post" } |
  { readonly kind: "community-visibility-changed"; readonly refresh: "project-posts" });

function completeEmpty<T>(fact: R2SocialFact<readonly T[]>): boolean {
  return fact.state === "observed" && fact.coverage === "observed" && fact.value.length === 0;
}

export function buildR2Community(mode: LaunchpadMode, projectId: string,
  announcements: R2SocialFact<readonly R2Announcement[]> = missingSocialFact(),
  discussion: R2SocialFact<readonly R2Discussion[]> = missingSocialFact(),
  feed: R2SocialFact<readonly R2CommunityEvent[]> = missingSocialFact()) {
  return r2Envelope("R2-05", mode, completeEmpty(announcements) && completeEmpty(discussion) ? "empty" : "partial", {
    projectId, announcements, discussion, feed,
    authorAttribution: unavailable("no-approved-display-author"),
    continuation: unavailable("no-reviewed-private-cursor-transport"),
    freshnessPolicy: unavailable("no-qualified-freshness-policy"),
    posting: unavailable("no-reviewed-posting-transport"),
    report: unavailable("no-reviewed-report-transport"),
    // TODO(frontier: F14): Synthetic scoped reads only; real identity and content transport not approved.
    eligibility: pending("F14"),
  });
}

export interface R2ProfileIdentity {
  readonly handle: string;
  readonly displayName: string;
  readonly bio: readonly R1MarkupNode[];
}
export interface R2Preferences {
  readonly muted: readonly string[];
  readonly blocked: readonly string[];
}
export interface R2Participation {
  readonly meaning: "community-participation-only-not-safety";
  readonly evidenceReference: string;
  readonly participationReference: string;
}
export interface R2Subscription {
  readonly status: "subscribed" | "not-subscribed";
  readonly evidenceReference: string;
}
export interface R2ProfileFacts {
  readonly identity?: R2SocialFact<R2ProfileIdentity>;
  readonly reputation?: R2SocialFact<R2Participation>;
  readonly subscription?: R2SocialFact<R2Subscription>;
  /** Kept distinct: project/community preferences and social feed preferences are different stores. */
  readonly communityPreferences?: R2SocialFact<R2Preferences>;
  readonly socialPreferences?: R2SocialFact<R2Preferences>;
}

function emptyPreferences(fact: R2SocialFact<R2Preferences>): boolean {
  return fact.state === "observed" && fact.coverage === "observed" && !fact.value.muted.length && !fact.value.blocked.length;
}

export function buildR2Profile(mode: LaunchpadMode, own: boolean, facts: R2ProfileFacts = {}) {
  const identity = facts.identity ?? missingSocialFact<R2ProfileIdentity>("unknown");
  // Missing/withheld identity cannot cause publication of another person's observations.
  const reputation = identity.state === "observed" ? facts.reputation ?? missingSocialFact<R2Participation>("unknown") : missingSocialFact<R2Participation>();
  const subscription = identity.state === "observed" ? facts.subscription ?? missingSocialFact<R2Subscription>("unknown") : missingSocialFact<R2Subscription>();
  const communityPreferences = own ? facts.communityPreferences ?? missingSocialFact<R2Preferences>() : missingSocialFact<R2Preferences>();
  const socialPreferences = own ? facts.socialPreferences ?? missingSocialFact<R2Preferences>() : missingSocialFact<R2Preferences>();
  // Empty describes only the owner-visible preferences, not the person or their moderation history.
  return r2Envelope("R2-06", mode, identity.state === "observed" && emptyPreferences(communityPreferences) && emptyPreferences(socialPreferences) ? "empty" : "partial", {
    audience: own ? "own" as const : "visible" as const,
    identity, reputation, subscription, communityPreferences, socialPreferences,
    // The domain's report reference isn't independent verification. Never insert fictional PnL here.
    performance: unavailable("no-independently-qualified-performance"),
    preferenceMutation: unavailable("read-only-view"),
    authority: unavailable("subscription-is-not-authority"),
    eligibility: pending("F14"),
  });
}

export interface R2ModerationAction {
  readonly id: string;
  readonly action: "hide" | "remove" | "restrict";
  readonly targetClass: "post" | "participant" | "profile";
  readonly role: R1ModerationRole;
  readonly ground: R1ModerationGround;
  readonly reason: string;
  readonly createdAt: string;
}
export type R2ModerationState =
  | { readonly state: "active"; readonly action: R2ModerationAction }
  | { readonly state: "reversed"; readonly action: R2ModerationAction;
      readonly reversal: { readonly role: R1ModerationRole; readonly reason: string; readonly createdAt: string } };
type Appeal = { readonly id: string; readonly actionId: string; readonly reason: string; readonly createdAt: string };
export type R2ModerationAppeal =
  | { readonly state: "pending"; readonly appeal: Appeal }
  | { readonly state: "decided"; readonly appeal: Appeal;
    readonly decision: { readonly outcome: "upheld" | "overturned"; readonly reason: string; readonly createdAt: string } };
export interface R2ModerationCases {
  readonly actions: readonly R2ModerationState[];
  readonly appeals: readonly R2ModerationAppeal[];
}

function emptyCases(fact: R2SocialFact<R2ModerationCases>): boolean {
  return fact.state === "observed" && fact.coverage === "observed" && !fact.value.actions.length && !fact.value.appeals.length;
}

export function buildR2Moderation(mode: LaunchpadMode, projectId: string | null,
  community: R2SocialFact<R2ModerationCases> = missingSocialFact(),
  social: R2SocialFact<R2ModerationCases> = missingSocialFact()) {
  return r2Envelope("R2-07", mode, emptyCases(social) && (projectId === null || emptyCases(community)) ? "empty" : "partial", {
    audience: "affected-only" as const, projectId, community: projectId === null ? missingSocialFact<R2ModerationCases>() : community, social,
    audit: unavailable("no-bulk-audit"),
    reviewerQueue: unavailable("no-approved-assignment-list"),
    support: unavailable("no-reviewed-support-link"),
    continuation: unavailable("no-reviewed-private-cursor-transport"),
    decisions: unavailable("read-only-view"),
    eligibility: pending("F14"),
  });
}

export type R2CommunityView = ReturnType<typeof buildR2Community>;
export type R2ProfileView = ReturnType<typeof buildR2Profile>;
export type R2ModerationView = ReturnType<typeof buildR2Moderation>;

const node = obj({ kind: choices("text", "strong", "emphasis", "code"), text: str });
const attributionBase = { verification: obj({ state: choices("unknown", "unavailable") }),
  statement: choices("creator-statement", "user-statement"), endorsement: literal("not-implied") };
const attribution = union(obj({ origin: literal("bark"), ...attributionBase }),
  obj({ origin: literal("x"), ...attributionBase, post: obj({ postId: str, claimedHandle: str }) }));
const post = { id: str, projectId: str, content: array(node), createdAt: stamp, attribution };
const eventBase = { id: str, projectId: str, sequence: stamp, recordedAt: stamp };
const preferences = obj({ muted: array(str), blocked: array(str) });
const role = choices("creator", "project-moderator", "bark-moderator", "independent-reviewer");
const ground = choices("spam", "harassment", "threatening-content", "prohibited-link", "impersonation-report", "scam-report");
const action = obj({ id: str, action: choices("hide", "remove", "restrict"), targetClass: choices("post", "participant", "profile"),
  role, ground, reason: str, createdAt: stamp });
const moderation = union(obj({ state: literal("active"), action }),
  obj({ state: literal("reversed"), action, reversal: obj({ role, reason: str, createdAt: stamp }) }));
const appeal = obj({ id: str, actionId: str, reason: str, createdAt: stamp });
const appeals = union(obj({ state: literal("pending"), appeal }),
  obj({ state: literal("decided"), appeal, decision: obj({ outcome: choices("upheld", "overturned"), reason: str, createdAt: stamp }) }));
const cases = factSchema(obj({ actions: array(moderation), appeals: array(appeals) }));

export const socialSchemas = {
  R2Community: r2EnvelopeSchema("R2-05", obj({
    projectId: str, announcements: factSchema(array(obj({ ...post, kind: literal("announcement"), authorRole: literal("creator") }))),
    discussion: factSchema(array(obj({ ...post, kind: literal("chat") }))),
    feed: factSchema(array(union(obj({ ...eventBase, kind: literal("community-post") }),
      obj({ ...eventBase, kind: literal("community-visibility-changed"), refresh: literal("project-posts") })))),
    authorAttribution: unavailableSchema, continuation: unavailableSchema, freshnessPolicy: unavailableSchema,
    posting: unavailableSchema, report: unavailableSchema, eligibility: pendingSchema("F14"),
  })),
  R2Profile: r2EnvelopeSchema("R2-06", obj({
    audience: choices("own", "visible"), identity: factSchema(obj({ handle: str, displayName: str, bio: array(node) })),
    reputation: factSchema(obj({ meaning: literal("community-participation-only-not-safety"), evidenceReference: str, participationReference: str })),
    subscription: factSchema(obj({ status: choices("subscribed", "not-subscribed"), evidenceReference: str })),
    communityPreferences: factSchema(preferences), socialPreferences: factSchema(preferences),
    performance: unavailableSchema, preferenceMutation: unavailableSchema, authority: unavailableSchema, eligibility: pendingSchema("F14"),
  })),
  R2Moderation: r2EnvelopeSchema("R2-07", obj({
    audience: literal("affected-only"), projectId: nullable(str), community: cases, social: cases, audit: unavailableSchema,
    reviewerQueue: unavailableSchema, support: unavailableSchema, continuation: unavailableSchema, decisions: unavailableSchema,
    eligibility: pendingSchema("F14"),
  })),
};

export const socialWire: Record<string, WireRoute> = {
  "/v1/views/r2/community/:projectId": { query: r2ModeQuery, response: ref("R2Community") },
  "/v1/views/r2/profile/:principalId": { query: r2ModeQuery, response: ref("R2Profile") },
  "/v1/views/r2/moderation": { query: { ...r2ModeQuery, projectId: query({ ...str, minLength: 1, maxLength: 256 }) }, response: ref("R2Moderation") },
};
