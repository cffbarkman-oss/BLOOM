import type { LaunchpadMode } from "../../launchpad.js";
import { launchpadEvidence } from "../../wire-launchpad.js";
import { array, choices, int, literal, obj, str, union } from "../../wire-schema.js";
import { pending, pendingSchema, r1Envelope, r1EnvelopeSchema, unavailable, unavailableSchema, type R1Envelope, type R1Source } from "./common.js";

/** Until link transport is reviewed, a link is represented by inert text only. */
export type R1MarkupNode = { readonly kind: "text" | "strong" | "emphasis" | "code"; readonly text: string };

type AttributionBase = {
  readonly verification: { readonly state: "unknown" | "unavailable" };
  readonly statement: "creator-statement" | "user-statement";
  readonly endorsement: "not-implied";
};

export type R1PostAttribution = AttributionBase & (
  | { readonly origin: "bark" }
  | { readonly origin: "x"; readonly post: { readonly postId: string; readonly claimedHandle: string } }
);

interface PostBase {
  readonly id: string;
  readonly projectId: string;
  readonly content: readonly R1MarkupNode[];
  readonly createdAt: number;
  readonly attribution: R1PostAttribution;
}
export type R1Announcement = PostBase & { readonly kind: "announcement"; readonly authorRole: "creator" };
export type R1ChatMessage = PostBase & { readonly kind: "chat" };

export type R1ModerationRole = "creator" | "project-moderator" | "bark-moderator" | "independent-reviewer";
export type R1ModerationGround = "spam" | "harassment" | "threatening-content" | "prohibited-link" | "impersonation-report" | "scam-report";
type ModerationAction = {
  readonly id: string;
  readonly projectId: string;
  readonly action: "hide" | "remove" | "restrict";
  readonly role: R1ModerationRole;
  readonly ground: R1ModerationGround;
  readonly reason: string;
  readonly createdAt: number;
};
export type R1ModerationState =
  | { readonly state: "active"; readonly action: ModerationAction }
  | { readonly state: "reversed"; readonly action: ModerationAction;
      readonly reversal: { readonly role: R1ModerationRole; readonly reason: string; readonly createdAt: number } };

type Appeal = { readonly id: string; readonly actionId: string; readonly reason: string; readonly createdAt: number };
export type R1Appeal =
  | { readonly state: "pending"; readonly appeal: Appeal }
  | { readonly state: "decided"; readonly appeal: Appeal;
      readonly decision: { readonly outcome: "upheld" | "overturned"; readonly reason: string; readonly createdAt: number } };

/** Metadata only: a visibility marker invalidates the current snapshot. It never restores a post. */
export type R1CommunityEvent = {
  readonly id: string;
  readonly projectId: string;
  readonly sequence: number;
  readonly recordedAt: number;
} & (
  | { readonly kind: "community-post" }
  | { readonly kind: "community-visibility-changed"; readonly refresh: "project-posts" }
);

export interface CommunitySnapshot {
  readonly announcements: readonly R1Announcement[];
  readonly chat: readonly R1ChatMessage[];
  readonly moderation: readonly R1ModerationState[];
  readonly appeals: readonly R1Appeal[];
  readonly feed: readonly R1CommunityEvent[];
}

const missingSnapshot: R1Source<CommunitySnapshot> = {
  evidence: { state: "unavailable", value: null, source: null, observedAt: null, coverage: "unknown" },
};

function communityData(projectId: string, snapshot: R1Source<CommunitySnapshot>) {
  return {
    projectId, snapshot,
    authorAttribution: unavailable("no-approved-public-author"),
    permissions: unavailable("no-reviewed-posting-transport"),
    continuation: unavailable("no-reviewed-private-cursor-transport"),
    unread: unavailable("no-unread-state"),
    report: unavailable("no-reviewed-report-transport"),
    reputation: unavailable("not-qualified"),
    performance: unavailable("not-qualified"),
    subscription: unavailable("not-qualified"),
    // TODO(frontier: F14) Do not expose real data through synthetic community transport.
    eligibility: pending("F14"),
  };
}
export type R1CommunityView = R1Envelope<"R1-09", ReturnType<typeof communityData>>;

export function communityView(mode: LaunchpadMode, projectId: string, source?: R1Source<CommunitySnapshot>): R1CommunityView {
  // Only explicitly synthetic scoped snapshot reads may produce visible text.
  const snapshot = source?.synthetic === true ? source : missingSnapshot;
  const evidence = snapshot.evidence;
  // Empty describes the visible scoped query only; withheld content is not counted.
  const empty = evidence.state === "observed" && evidence.coverage === "observed" &&
    [evidence.value.announcements, evidence.value.chat, evidence.value.moderation, evidence.value.appeals, evidence.value.feed]
      .every(items => items.length === 0);
  return r1Envelope("R1-09", mode, empty ? "empty" : "partial", communityData(projectId, snapshot), snapshot.synthetic);
}

const node = obj({ kind: choices("text", "strong", "emphasis", "code"), text: str });
const attributionBase = {
  verification: obj({ state: choices("unknown", "unavailable") }),
  statement: choices("creator-statement", "user-statement"), endorsement: literal("not-implied"),
};
const attribution = union(obj({ origin: literal("bark"), ...attributionBase }),
  obj({ origin: literal("x"), ...attributionBase, post: obj({ postId: str, claimedHandle: str }) }));
const postBase = { id: str, projectId: str, content: array(node), createdAt: int, attribution };
const role = choices("creator", "project-moderator", "bark-moderator", "independent-reviewer");
const ground = choices("spam", "harassment", "threatening-content", "prohibited-link", "impersonation-report", "scam-report");
const moderationAction = obj({ id: str, projectId: str, action: choices("hide", "remove", "restrict"),
  role, ground, reason: str, createdAt: int });
const moderation = union(obj({ state: literal("active"), action: moderationAction }),
  obj({ state: literal("reversed"), action: moderationAction, reversal: obj({ role, reason: str, createdAt: int }) }));
const appeal = obj({ id: str, actionId: str, reason: str, createdAt: int });
const appeals = union(obj({ state: literal("pending"), appeal }),
  obj({ state: literal("decided"), appeal, decision: obj({ outcome: choices("upheld", "overturned"), reason: str, createdAt: int }) }));
const eventBase = { id: str, projectId: str, sequence: int, recordedAt: int };
const snapshot = obj({
  announcements: array(obj({ ...postBase, kind: literal("announcement"), authorRole: literal("creator") })),
  chat: array(obj({ ...postBase, kind: literal("chat") })),
  moderation: array(moderation), appeals: array(appeals),
  feed: array(union(obj({ ...eventBase, kind: literal("community-post") }),
    obj({ ...eventBase, kind: literal("community-visibility-changed"), refresh: literal("project-posts") }))),
});

export const communitySchema = r1EnvelopeSchema("R1-09", obj({
    projectId: str, snapshot: obj({ evidence: launchpadEvidence(snapshot), synthetic: literal(true) }, ["synthetic"]),
    authorAttribution: unavailableSchema, permissions: unavailableSchema, continuation: unavailableSchema,
    unread: unavailableSchema, report: unavailableSchema, reputation: unavailableSchema, performance: unavailableSchema,
    subscription: unavailableSchema, eligibility: pendingSchema("F14"),
  }));
