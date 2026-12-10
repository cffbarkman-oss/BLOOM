import type { AbuseEvidence } from "./abuse.js";
import type { ApiKey } from "@bark/auth";
import type { ProjectId } from "@bark/project";

/** Trusted host binding, never a DTO supplied by a posting client. The stable
 * principal id is independent of credential rotation. TODO(Q02): session binding. */
export interface CommunityIdentity {
  readonly credential: Pick<ApiKey, "id" | "scopes">;
  readonly principalId: string;
  readonly chatProjects: readonly ProjectId[];
  readonly roles: readonly RoleGrant[];
}

export type ModerationRole = "creator" | "project-moderator" | "bark-moderator" | "independent-reviewer";
export type RoleGrant =
  | { readonly role: "creator" | "project-moderator"; readonly projectId: ProjectId }
  | { readonly role: "bark-moderator" | "independent-reviewer" };

export type VerificationState =
  | { readonly state: "unknown" | "unavailable" }
  | { readonly state: "observed"; readonly evidenceReference: string; readonly observedAt: number };

/** Observed evidence is evidence of attribution, not an identity or safety verdict. */
export interface XPost {
  readonly postId: string;
  readonly claimedHandle: string;
}

export function validXPost(post: unknown): post is XPost {
  if (!post || typeof post !== "object" ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(post)) ||
      Reflect.ownKeys(post).length !== 2) return false;
  const id = Object.getOwnPropertyDescriptor(post, "postId");
  const handle = Object.getOwnPropertyDescriptor(post, "claimedHandle");
  if (!id?.enumerable || !("value" in id) || !handle?.enumerable || !("value" in handle)) return false;
  return typeof id.value === "string" && /^[1-9][0-9]{0,31}$/.test(id.value) &&
    typeof handle.value === "string" && /^[A-Za-z0-9_]{1,15}$/.test(handle.value);
}

export type Attribution =
  | { readonly origin: "bark"; readonly verification: VerificationState; readonly statement: "creator-statement" | "user-statement"; readonly endorsement: "not-implied" }
  | { readonly origin: "x"; readonly verification: VerificationState; readonly statement: "creator-statement" | "user-statement"; readonly endorsement: "not-implied"; readonly post: XPost };

export type MarkupNode =
  | { readonly kind: "text" | "strong" | "emphasis" | "code"; readonly text: string }
  | { readonly kind: "link"; readonly text: string; readonly href: string };

interface PostBase {
  readonly id: string;
  readonly projectId: ProjectId;
  /** Bark submitting principal, not the claimed external author. */
  readonly authorId: string;
  /** Unix seconds from the local trusted clock. */
  readonly createdAt: number;
  readonly content: readonly MarkupNode[];
  readonly attribution: Attribution;
}

export interface Announcement extends PostBase {
  readonly kind: "announcement";
  readonly authorRole: "creator";
}

export interface ChatMessage extends PostBase {
  readonly kind: "chat";
}

export type CommunityPost = Announcement | ChatMessage;
export type PostKind = CommunityPost["kind"];

export const MODERATION_GROUNDS = Object.freeze([
  "spam", "harassment", "threatening-content", "prohibited-link", "impersonation-report", "scam-report",
] as const);
export type ModerationGround = typeof MODERATION_GROUNDS[number];

export type ModerationTarget =
  | { readonly kind: "post"; readonly postId: string }
  | { readonly kind: "participant"; readonly principalId: string };

interface ActionBase {
  readonly id: string;
  readonly projectId: ProjectId;
  readonly actorId: string;
  readonly role: ModerationRole;
  readonly ground: ModerationGround;
  readonly reason: string;
  readonly createdAt: number;
}

export type ModerationAction = ActionBase & (
  | { readonly action: "hide" | "remove"; readonly target: Extract<ModerationTarget, { kind: "post" }> }
  | { readonly action: "restrict"; readonly target: Extract<ModerationTarget, { kind: "participant" }> }
);

export interface Reversal {
  readonly actorId: string;
  readonly role: ModerationRole;
  readonly reason: string;
  readonly createdAt: number;
}

export type ModerationState =
  | { readonly state: "active"; readonly action: ModerationAction }
  | { readonly state: "reversed"; readonly action: ModerationAction; readonly reversal: Reversal };

export interface Appeal {
  readonly id: string;
  readonly actionId: string;
  readonly appellantId: string;
  readonly reason: string;
  readonly createdAt: number;
}

export interface AppealDecision {
  readonly reviewerId: string;
  readonly outcome: "upheld" | "overturned";
  readonly reason: string;
  readonly createdAt: number;
}

export type AppealRecord =
  | { readonly state: "pending"; readonly appeal: Appeal }
  | { readonly state: "decided"; readonly appeal: Appeal; readonly decision: AppealDecision };

/** Audit entries retain original source text, not exposed by public read models. */
export type CommunityRecord =
  | { readonly id: string; readonly kind: "post"; readonly post: CommunityPost; readonly original: string;
      /** Host-configured synthetic assessment; absent on historical records. */
      readonly abuseAccount?: { readonly synthetic: true; readonly createdAt: number | null }; readonly abuse?: AbuseEvidence }
  | { readonly id: string; readonly kind: "abuse-denied"; readonly projectId: string; readonly actorId: string; readonly abuse: AbuseEvidence }
  | { readonly id: string; readonly kind: "abuse-appeal"; readonly synthetic: true; readonly appeal: Appeal }
  | { readonly id: string; readonly kind: "moderation"; readonly action: ModerationAction }
  | { readonly id: string; readonly kind: "reversal"; readonly actionId: string; readonly reversal: Reversal }
  | { readonly id: string; readonly kind: "appeal"; readonly appeal: Appeal }
  | { readonly id: string; readonly kind: "appeal-decision"; readonly appealId: string; readonly decision: AppealDecision };
