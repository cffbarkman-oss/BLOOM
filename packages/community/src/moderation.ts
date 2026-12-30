import { isDeepStrictEqual } from "node:util";
import { pendingAbuseAppeal, validateAbuseEvidence, type AbuseEvidence } from "./abuse.js";
import { requireReconCompliance } from "@bark/compliance";
import { sanitize } from "./sanitize.js";
import { activeAction, assertId, assertReason, assertTime, ModerationProjection } from "./moderation-rules.js";
export { assertTime } from "./moderation-rules.js";
import type { CommunityRepository } from "./repository.js";
import { MODERATION_GROUNDS, validXPost } from "./types.js";
import type {
  Appeal, AppealDecision, AppealRecord, Attribution, CommunityIdentity, CommunityPost, CommunityRecord,
  ModerationAction, ModerationRole, ModerationState, PostKind,
} from "./types.js";

type Action = ModerationAction["action"];
type Target = PostKind | "participant";
type Permission = `${Action}:${Target}`;
const projectPermissions = Object.freeze(["hide:chat", "remove:chat", "restrict:participant"] as const);

/** Preferred least-privilege scaffold, not a finalized moderation policy. */
export const MODERATION_PERMISSIONS: Readonly<Record<ModerationRole, readonly Permission[]>> = Object.freeze({
  creator: projectPermissions,
  "project-moderator": projectPermissions,
  "bark-moderator": Object.freeze(["hide:announcement", "remove:announcement", ...projectPermissions] as const),
  "independent-reviewer": Object.freeze([]),
});

export const POST_PERMISSIONS = Object.freeze({
  announcement: "own-project-creator",
  chat: "explicit-project-chat-grant",
} as const);

export function requireRead(identity: CommunityIdentity): void {
  if (typeof identity.principalId !== "string" || !identity.principalId.trim() || identity.principalId.length > 256 ||
      typeof identity.credential?.id !== "string" || !identity.credential.id.trim() ||
      !Array.isArray(identity.credential.scopes) || !identity.credential.scopes.includes("read")) throw new Error("Community read scope required");
}

export function hasRole(identity: CommunityIdentity, role: ModerationRole, projectId: string): boolean {
  return identity.roles.some(grant => grant.role === role &&
    ("projectId" in grant ? grant.projectId === projectId : role === "bark-moderator" || role === "independent-reviewer"));
}

export function canPublish(identity: CommunityIdentity, kind: PostKind, projectId: string): boolean {
  requireRead(identity);
  return kind === "announcement"
    ? hasRole(identity, "creator", projectId)
    : kind === "chat" && identity.chatProjects.includes(projectId);
}

export function permitsModeration(role: ModerationRole, action: Action, target: Target): boolean {
  return Object.hasOwn(MODERATION_PERMISSIONS, role) &&
    MODERATION_PERMISSIONS[role].includes(`${action}:${target}`);
}

export interface CommunityState {
  readonly posts: ReadonlyMap<string, CommunityPost>;
  readonly actions: ReadonlyMap<string, ModerationState>;
  readonly appeals: ReadonlyMap<string, AppealRecord>;
  readonly abuseHolds: ReadonlyMap<string, AbuseEvidence>;
  readonly abuseEvidence: ReadonlyMap<string, AbuseEvidence>;
  readonly abuseAppeals: ReadonlyMap<string, AppealRecord>;
}

function targetDetails(posts: ReadonlyMap<string, CommunityPost>, action: ModerationAction): { kind: Target; affected: string } {
  if (action.action === "restrict") {
    if (action.target.kind !== "participant") throw new Error("Restriction must target participant");
    assertId(action.target.principalId);
    return { kind: "participant", affected: action.target.principalId };
  }
  if ((action.action !== "hide" && action.action !== "remove") || action.target.kind !== "post") {
    throw new Error("Invalid moderation target");
  }
  const post = posts.get(action.target.postId);
  if (!post || post.projectId !== action.projectId) throw new Error("Post not found in project");
  return { kind: post.kind, affected: post.authorId };
}

function validateAction(posts: ReadonlyMap<string, CommunityPost>, action: ModerationAction): void {
  assertId(action.id); assertId(action.projectId); assertId(action.actorId);
  assertTime(action.createdAt); assertReason(action.reason);
  if (!MODERATION_GROUNDS.includes(action.ground)) throw new Error("Unknown moderation ground");
  const target = targetDetails(posts, action);
  if (!permitsModeration(action.role, action.action, target.kind)) throw new Error("Role cannot moderate target");
}

/** Validate stored post shape, including the original against its typed content.
 * This is structural consistency, not a proof of historic authorization or Q04 safety.
 * The recorded link hostnames are used only to reparse historic accepted links. */
function validatePost(record: Extract<CommunityRecord, { kind: "post" }>): void {
  const { post, original } = record;
  if (post.id !== record.id || (post.kind !== "announcement" && post.kind !== "chat")) throw new Error("Invalid post envelope");
  assertId(post.projectId); assertId(post.authorId); assertTime(post.createdAt);
  if (typeof original !== "string" || !original.trim() || original.length > 16_000 || !Array.isArray(post.content)) {
    throw new Error("Invalid post original");
  }
  const hosts = post.content.flatMap(node => node.kind === "link" ? [new URL(node.href).hostname] : []);
  const content = sanitize(original, hosts);
  if (!content.some(node => node.text.trim()) || !isDeepStrictEqual(content, post.content)) throw new Error("Stored content mismatch");
  const { attribution } = post;
  if ((attribution.statement !== "creator-statement" && attribution.statement !== "user-statement") ||
      (post.kind === "announcement" && attribution.statement !== "creator-statement") ||
      (attribution.verification.state !== "unknown" && attribution.verification.state !== "unavailable")) {
    throw new Error("Unsubstantiated attribution");
  }
  const fields = {
    statement: attribution.statement, verification: { state: attribution.verification.state },
    endorsement: "not-implied" as const,
  };
  let source: Attribution;
  if (attribution.origin === "bark") source = { origin: "bark", ...fields };
  else if (attribution.origin === "x" && validXPost(attribution.post)) {
    source = { origin: "x", ...fields, post: { postId: attribution.post.postId, claimedHandle: attribution.post.claimedHandle } };
  } else throw new Error("Invalid stored origin");
  const common = { id: post.id, projectId: post.projectId, authorId: post.authorId, createdAt: post.createdAt, content, attribution: source };
  const canonical: CommunityPost = post.kind === "announcement" ? { ...common, kind: "announcement", authorRole: "creator" } : { ...common, kind: "chat" };
  if (!isDeepStrictEqual(canonical, post)) throw new Error("Invalid stored post shape");
}

/** Pure projection. Each active action is independent; reversing one never lifts another. */
export function replayCommunity(records: readonly CommunityRecord[]): CommunityState {
  const posts = new Map<string, CommunityPost>();
  const abuseHolds = new Map<string, AbuseEvidence>(), abuseEvidence = new Map<string, AbuseEvidence>();
  const abuseAppeals = new Map<string, AppealRecord>();
  const moderation = new ModerationProjection<ModerationAction>(
    action => validateAction(posts, action), action => targetDetails(posts, action).affected);
  const ids = new Set<string>();
  let abuseConfigured = false;
  for (const record of records) {
    assertId(record.id);
    if (ids.has(record.id)) throw new Error("Duplicate journal record");
    ids.add(record.id);
    switch (record.kind) {
      case "post":
        validatePost(record);
        if (abuseConfigured && !Object.hasOwn(record, "abuseAccount")) throw new Error("Synthetic abuse configuration required");
        if (Object.hasOwn(record, "abuseAccount")) {
          abuseConfigured = true;
          const account = record.abuseAccount;
          const keys = ["abuseAccount", "id", "kind", "original", "post", ...(Object.hasOwn(record, "abuse") ? ["abuse"] : [])].sort();
          if (!isDeepStrictEqual(Object.keys(record).sort(), keys)) throw new Error("Invalid abuse record");
          if (!account || account.synthetic !== true ||
              !isDeepStrictEqual(Object.keys(account).sort(), ["createdAt", "synthetic"])) throw new Error("Invalid abuse account");
          const createdAt = account.createdAt;
          if (createdAt !== null) {
            if (createdAt === undefined) throw new Error("Invalid abuse account timestamp");
            assertTime(createdAt);
            if (createdAt > record.post.createdAt) throw new Error("Invalid abuse account timestamp");
          }
        }
        if (Object.hasOwn(record, "abuse")) {
          validateAbuseEvidence(record.abuse);
          if (!Object.hasOwn(record, "abuseAccount") || record.abuse.id !== record.id ||
              record.abuse.at !== record.post.createdAt || record.abuse.appeal !== "unfiled" ||
              record.abuse.assessment.retryAfterSeconds !== null) throw new Error("Invalid post abuse hold");
          abuseHolds.set(record.id, structuredClone(record.abuse));
          abuseEvidence.set(record.id, structuredClone(record.abuse));
        }
        posts.set(record.id, structuredClone(record.post));
        break;
      case "abuse-denied":
        abuseConfigured = true;
        assertId(record.projectId); assertId(record.actorId); validateAbuseEvidence(record.abuse);
        if (record.abuse.id !== record.id || record.abuse.appeal !== "unfiled" ||
            !isDeepStrictEqual(Object.keys(record).sort(), ["abuse", "actorId", "id", "kind", "projectId"])) throw new Error("Invalid abuse denial");
        abuseEvidence.set(record.id, structuredClone(record.abuse));
        break;
      case "abuse-appeal": {
        const appeal = record.appeal, hold = abuseHolds.get(appeal.actionId);
        if (record.synthetic !== true || !hold || record.id !== appeal.id || posts.get(appeal.actionId)?.authorId !== appeal.appellantId ||
            !isDeepStrictEqual(Object.keys(record).sort(), ["appeal", "id", "kind", "synthetic"]) ||
            !isDeepStrictEqual(Object.keys(appeal).sort(), ["actionId", "appellantId", "createdAt", "id", "reason"])) throw new Error("Invalid abuse appeal");
        assertId(appeal.id); assertReason(appeal.reason); assertTime(appeal.createdAt);
        if (appeal.createdAt < hold.at) throw new Error("Invalid abuse appeal timestamp");
        const pending = pendingAbuseAppeal(hold);
        abuseHolds.set(hold.id, pending); abuseEvidence.set(hold.id, pending);
        abuseAppeals.set(appeal.id, { state: "pending", appeal: structuredClone(appeal) });
        break;
      }
      case "moderation":
      case "reversal":
      case "appeal":
      case "appeal-decision":
        moderation.apply(record);
        break;
      default: throw new Error("Unknown community journal record");
    }
  }
  return { posts, actions: moderation.actions, appeals: moderation.appeals, abuseHolds, abuseEvidence, abuseAppeals };
}

/** A moderator's active hide or removal of this post. A heuristic hold does not count here. */
export function isRemoved(state: CommunityState, post: CommunityPost): boolean {
  return [...state.actions.values()].some(entry => entry.state === "active" &&
    entry.action.projectId === post.projectId &&
    entry.action.target.kind === "post" && entry.action.target.postId === post.id);
}

export function isVisible(state: CommunityState, post: CommunityPost): boolean {
  return !state.abuseHolds.has(post.id) && !isRemoved(state, post);
}

/** With a role, only the restrictions that a moderator placed in that role count. */
export function isRestricted(state: CommunityState, projectId: string, principalId: string, role?: ModerationRole): boolean {
  return [...state.actions.values()].some(entry => entry.state === "active" &&
    (role === undefined || entry.action.role === role) &&
    entry.action.projectId === projectId && entry.action.target.kind === "participant" &&
    entry.action.target.principalId === principalId);
}

/** TODO(Q06): reviewer roster, assignment, conflict checks and escalation. Deny until injected. */
export interface ReviewerAssignment {
  isAssigned(reviewerId: string, projectId: string, appealId: string): boolean;
}
/** TODO(Q06): escalation criteria and routing are undecided. No implementation
 * or automatic escalation; a future trusted host supplies this port. */
export interface AppealEscalation {
  request(appealId: string, projectId: string, reason: string): { state: "unavailable" | "pending"; reference: string | null };
}
const noReviewer: ReviewerAssignment = { isAssigned: () => false };

type ActionInput = ModerationAction extends infer T ? T extends ModerationAction ? Omit<T, "actorId" | "createdAt"> : never : never;

export class ModerationService {
  constructor(
    private readonly repository: CommunityRepository<CommunityRecord>,
    private readonly clock: () => number,
    private readonly reviewers: ReviewerAssignment = noReviewer,
  ) {}

  private append(record: CommunityRecord): void {
    // Validate the entire proposed log before committing one atomic journal entry.
    replayCommunity([...this.repository.all(), record]);
    this.repository.append(record);
  }

  moderate(identity: CommunityIdentity, input: ActionInput): ModerationAction {
    requireRead(identity);
    if (!hasRole(identity, input.role, input.projectId)) throw new Error("Moderation role not granted for project");
    const common = {
      id: input.id, projectId: input.projectId, role: input.role, ground: input.ground, reason: input.reason,
      actorId: identity.principalId, createdAt: this.clock(),
    };
    let action: ModerationAction;
    if (input.action === "restrict" && input.target.kind === "participant") {
      action = { ...common, action: input.action, target: { kind: "participant", principalId: input.target.principalId } };
    } else if ((input.action === "hide" || input.action === "remove") && input.target.kind === "post") {
      action = { ...common, action: input.action, target: { kind: "post", postId: input.target.postId } };
    } else throw new Error("Invalid moderation target");
    this.append({ id: action.id, kind: "moderation", action });
    return action;
  }

  reverse(identity: CommunityIdentity, id: string, actionId: string, role: ModerationRole, reason: string): void {
    requireRead(identity);
    const action = activeAction(replayCommunity(this.repository.all()).actions, actionId);
    if (!hasRole(identity, role, action.projectId)) throw new Error("Reversal role not granted for project");
    this.append({ id, kind: "reversal", actionId, reversal: {
      actorId: identity.principalId, role, reason, createdAt: this.clock(),
    } });
  }

  appeal(identity: CommunityIdentity, id: string, actionId: string, reason: string): Appeal {
    requireRead(identity);
    const appeal: Appeal = { id, actionId, appellantId: identity.principalId, reason, createdAt: this.clock() };
    this.append({ id, kind: "appeal", appeal });
    return appeal;
  }

  /** Synthetic heuristic holds are not human moderation actions. Preserve
   * the existing pending appeal shape without manufacturing a reviewer or
   * permitting a release under the unresolved Q07 policy. */
  appealAbuse(identity: CommunityIdentity, id: string, postId: string, reason: string): Appeal {
    requireRead(identity);
    requireReconCompliance("privacy");
    const appeal: Appeal = { id, actionId: postId, appellantId: identity.principalId, reason, createdAt: this.clock() };
    this.append({ id, kind: "abuse-appeal", synthetic: true, appeal });
    return appeal;
  }

  /** Pending case material is available only to the assigned reviewer who may decide it. */
  reviewCase(identity: CommunityIdentity, appealId: string): {
    readonly appeal: Appeal; readonly action: ModerationAction;
    readonly original: Extract<CommunityRecord, { kind: "post" }> | null;
  } {
    requireRead(identity);
    const state = replayCommunity(this.repository.all());
    const pending = state.appeals.get(appealId);
    if (pending?.state !== "pending") throw new Error("Pending appeal required");
    const action = activeAction(state.actions, pending.appeal.actionId);
    if (!hasRole(identity, "independent-reviewer", action.projectId) ||
        hasRole(identity, "creator", action.projectId) || hasRole(identity, "project-moderator", action.projectId) ||
        hasRole(identity, "bark-moderator", action.projectId) ||
        !this.reviewers.isAssigned(identity.principalId, action.projectId, appealId)) {
      throw new Error("Assigned independent reviewer required");
    }
    if (identity.principalId === action.actorId || identity.principalId === pending.appeal.appellantId) {
      throw new Error("Independent reviewer required");
    }
    const original = action.target.kind === "post" ? this.repository.get(action.target.postId) : undefined;
    if (action.target.kind === "post" && original?.kind !== "post") throw new Error("Original unavailable");
    return { appeal: pending.appeal, action, original: original?.kind === "post" ? original : null };
  }

  decide(identity: CommunityIdentity, id: string, appealId: string, outcome: AppealDecision["outcome"], reason: string): AppealDecision {
    this.reviewCase(identity, appealId);
    const decision: AppealDecision = { reviewerId: identity.principalId, outcome, reason, createdAt: this.clock() };
    this.append({ id, kind: "appeal-decision", appealId, decision });
    return decision;
  }
}
