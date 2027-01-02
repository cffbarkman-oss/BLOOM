import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { pendingAbuseAppeal, validateAbuseEvidence, type AbuseEvidence } from "./abuse.js";
import { requireReconCompliance } from "@bark/compliance";
import { sanitize } from "./sanitize.js";
import { activeAction, assertId, assertReason, assertTime, ModerationProjection, type ModerationMutation } from "./moderation-rules.js";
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

/** What a project's feed tells of one record: a post came, or the visibility of some post changed.
 * For the second it names no post and no actor. */
export interface ProjectChange {
  /** Local opaque id; not a transaction signature. */
  readonly id: string;
  /** Position among the public changes of the project. The first has 1. */
  readonly sequence: number;
  readonly recordedAt: number;
  /** The post that came, or null for a change of visibility. */
  readonly postId: string | null;
}

/** The public changes of one project, oldest first, and the same ones by id. */
interface ProjectChanges {
  readonly inOrder: ProjectChange[];
  readonly byId: Map<string, ProjectChange>;
}

/** Everything that the records read so far amount to. Only a change that `judge` returned alters it. */
interface Replay {
  /** By id, in journal order. */
  readonly records: Map<string, CommunityRecord>;
  readonly posts: Map<string, CommunityPost>;
  readonly actions: Map<string, ModerationState>;
  readonly appeals: Map<string, AppealRecord>;
  readonly abuseHolds: Map<string, AbuseEvidence>;
  readonly abuseEvidence: Map<string, AbuseEvidence>;
  readonly abuseAppeals: Map<string, AppealRecord>;
  /** By project. A project without a public change has no entry. */
  readonly changes: Map<string, ProjectChanges>;
  /** By post: the ids of its active hides and removals. */
  readonly removals: Map<string, Set<string>>;
  abuseConfigured: boolean;
  lastId: string;
}

function emptyReplay(): Replay {
  return { records: new Map(), posts: new Map(), actions: new Map(), appeals: new Map(), abuseHolds: new Map(),
    abuseEvidence: new Map(), abuseAppeals: new Map(), changes: new Map(), removals: new Map(), abuseConfigured: false, lastId: "" };
}

/** Freezes a value that this module made or copied, with everything in it. */
function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
}

/** The shared moderation rules, applied to the one action and appeal that this record can touch. */
function ruling(replay: Replay, record: ModerationMutation<ModerationAction>): ModerationProjection<ModerationAction> {
  const { posts, actions, appeals } = replay;
  const rules = new ModerationProjection<ModerationAction>(
    action => validateAction(posts, action), action => targetDetails(posts, action).affected);
  const actionId = record.kind === "reversal" ? record.actionId : record.kind === "appeal" ? record.appeal.actionId :
    record.kind === "appeal-decision" ? appeals.get(record.appealId)?.appeal.actionId : undefined;
  const entry = actionId === undefined ? undefined : actions.get(actionId);
  if (entry) {
    rules.actions.set(entry.action.id, entry);
    // An action has at most one appeal.
    for (const filed of appeals.values()) {
      if (filed.appeal.actionId === actionId) { rules.appeals.set(filed.appeal.id, filed); break; }
    }
  }
  rules.apply(record);
  return rules;
}

/** The public change that the next record makes, if any. No later record alters it: a hold comes with
 * its post, an action keeps its project and target, and a decision names its outcome. */
function publicChange(replay: Replay, record: CommunityRecord): { readonly projectId: string; readonly change: ProjectChange } | undefined {
  const { actions, appeals, changes } = replay;
  const seen = (projectId: string, recordedAt: number, postId: string | null) => ({ projectId, change: Object.freeze({
    id: "community-event-" + createHash("sha256").update(JSON.stringify([projectId, record.id])).digest("hex"),
    sequence: (changes.get(projectId)?.inOrder.length ?? 0) + 1, recordedAt, postId,
  }) });
  const visibility = (action: ModerationAction | undefined, recordedAt: number) =>
    action?.target.kind === "post" ? seen(action.projectId, recordedAt, null) : undefined;
  switch (record.kind) {
    case "post": return record.abuse ? undefined : seen(record.post.projectId, record.post.createdAt, record.id);
    case "moderation": return visibility(record.action, record.action.createdAt);
    case "reversal": return visibility(actions.get(record.actionId)?.action, record.reversal.createdAt);
    case "appeal-decision": {
      const actionId = appeals.get(record.appealId)?.appeal.actionId;
      return actionId !== undefined && record.decision.outcome === "overturned"
        ? visibility(actions.get(actionId)?.action, record.decision.createdAt) : undefined;
    }
    case "appeal": case "abuse-denied": case "abuse-appeal": return undefined;
  }
}

/** Holds the next record against the replay and returns the change that it makes. A record passes
 * every check before anything changes, so a refused one leaves the replay exactly as it was. */
function judge(replay: Replay, record: CommunityRecord): () => void {
  const { records, posts, actions, appeals, abuseHolds, abuseEvidence, abuseAppeals, changes, removals } = replay;
  assertId(record.id);
  if (records.has(record.id)) throw new Error("Duplicate journal record");
  const onceTaken = (change: () => void) => () => {
    const shown = publicChange(replay, record);
    change();
    if (shown) {
      const project: ProjectChanges = changes.get(shown.projectId) ?? { inOrder: [], byId: new Map() };
      project.inOrder.push(shown.change);
      project.byId.set(shown.change.id, shown.change);
      changes.set(shown.projectId, project);
    }
    records.set(record.id, record);
    replay.lastId = record.id;
  };
  switch (record.kind) {
    case "post":
      validatePost(record);
      if (replay.abuseConfigured && !Object.hasOwn(record, "abuseAccount")) throw new Error("Synthetic abuse configuration required");
      if (Object.hasOwn(record, "abuseAccount")) {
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
      }
      return onceTaken(() => {
        posts.set(record.id, record.post);
        if (record.abuseAccount) replay.abuseConfigured = true;
        if (record.abuse) { abuseHolds.set(record.id, record.abuse); abuseEvidence.set(record.id, record.abuse); }
      });
    case "abuse-denied":
      assertId(record.projectId); assertId(record.actorId); validateAbuseEvidence(record.abuse);
      if (record.abuse.id !== record.id || record.abuse.appeal !== "unfiled" ||
          !isDeepStrictEqual(Object.keys(record).sort(), ["abuse", "actorId", "id", "kind", "projectId"])) throw new Error("Invalid abuse denial");
      return onceTaken(() => {
        replay.abuseConfigured = true;
        abuseEvidence.set(record.id, record.abuse);
      });
    case "abuse-appeal": {
      const appeal = record.appeal, hold = abuseHolds.get(appeal.actionId);
      if (record.synthetic !== true || !hold || record.id !== appeal.id || posts.get(appeal.actionId)?.authorId !== appeal.appellantId ||
          !isDeepStrictEqual(Object.keys(record).sort(), ["appeal", "id", "kind", "synthetic"]) ||
          !isDeepStrictEqual(Object.keys(appeal).sort(), ["actionId", "appellantId", "createdAt", "id", "reason"])) throw new Error("Invalid abuse appeal");
      assertId(appeal.id); assertReason(appeal.reason); assertTime(appeal.createdAt);
      if (appeal.createdAt < hold.at) throw new Error("Invalid abuse appeal timestamp");
      const pending = frozen(pendingAbuseAppeal(hold));
      return onceTaken(() => {
        abuseHolds.set(hold.id, pending); abuseEvidence.set(hold.id, pending);
        abuseAppeals.set(appeal.id, Object.freeze({ state: "pending", appeal }));
      });
    }
    case "moderation":
    case "reversal":
    case "appeal":
    case "appeal-decision": {
      const rules = ruling(replay, record);
      return onceTaken(() => {
        for (const [id, entry] of rules.actions) {
          actions.set(id, frozen(entry));
          const { target } = entry.action;
          if (target.kind !== "post") continue;
          const active = removals.get(target.postId) ?? new Set();
          if (entry.state === "active") active.add(id); else active.delete(id);
          removals.set(target.postId, active);
        }
        for (const [id, entry] of rules.appeals) appeals.set(id, frozen(entry));
      });
    }
    default: throw new Error("Unknown community journal record");
  }
}

/** Pure projection. Each active action is independent; reversing one never lifts another. */
export function replayCommunity(records: readonly CommunityRecord[]): CommunityState {
  const replay = emptyReplay();
  for (const record of records) judge(replay, record)();
  const { posts, actions, appeals, abuseHolds, abuseEvidence, abuseAppeals } = replay;
  return structuredClone({ posts, actions, appeals, abuseHolds, abuseEvidence, abuseAppeals });
}

/** One replay for each journal, whichever services read it. It goes when the journal object goes. */
const kept = new WeakMap<CommunityRepository<CommunityRecord>, Replay>();

/** Takes in copies of the next records, in order. The journal's host cannot reach what is kept. */
function extend(replay: Replay, records: readonly CommunityRecord[]): void {
  for (const record of records) judge(replay, frozen(structuredClone(record)))();
}

/** The replay of the whole journal as it is now. The kept one is only a start: on every call the
 * journal must confirm that it ends where that replay ended, and name the records behind it.
 * Without that, nothing is kept and every record is read again. */
function current(repository: CommunityRepository<CommunityRecord>): Replay {
  const reader = repository.all; // the one used is the one vouched for
  const added = (from: Replay) => repository.since?.(from.records.size, from.lastId, reader);
  let replay = kept.get(repository), news = replay && added(replay);
  if (!replay || !news) {
    kept.delete(repository);
    replay = emptyReplay();
    extend(replay, reader.call(repository));
    news = added(replay);
    if (news) kept.set(repository, replay);
  }
  if (news) extend(replay, news);
  return replay;
}

/** The journal at one moment. The maps and the list belong to the caller; the values are frozen. */
export interface CommunitySnapshot {
  readonly state: CommunityState;
  /** In journal order. Records hold private originals, so they stay out of the state. */
  readonly records: readonly CommunityRecord[];
}

/** What a replay of the whole journal gives now, without reading again what was read before. */
export function currentCommunity(repository: CommunityRepository<CommunityRecord>): CommunitySnapshot {
  const { records, posts, actions, appeals, abuseHolds, abuseEvidence, abuseAppeals } = current(repository);
  return { records: [...records.values()], state: {
    posts: new Map(posts), actions: new Map(actions), appeals: new Map(appeals),
    abuseHolds: new Map(abuseHolds), abuseEvidence: new Map(abuseEvidence), abuseAppeals: new Map(abuseAppeals),
  } };
}

/** What the feed of one project reads. It never looks at the records of another project. It hands out
 * functions and frozen values only. Use it at once: a later write can change what the functions answer. */
export interface ProjectFeed {
  /** How many public changes the project has. The newest one has this sequence number. */
  size(): number;
  change(sequence: number): ProjectChange | undefined;
  /** Finds changes of this project only. */
  find(id: string): ProjectChange | undefined;
  /** A post of this project that is neither held nor hidden nor removed: the rule of `isVisible`.
   * The caller checks what the viewer muted or blocked, and whether publication is approved. */
  visiblePost(postId: string): CommunityPost | undefined;
}

export function projectFeed(repository: CommunityRepository<CommunityRecord>, projectId: string): ProjectFeed {
  const { posts, abuseHolds, changes, removals } = current(repository), project = changes.get(projectId);
  return {
    size: () => project?.inOrder.length ?? 0,
    change: sequence => project?.inOrder[sequence - 1],
    find: id => project?.byId.get(id),
    visiblePost: postId => {
      const post = posts.get(postId);
      return post?.projectId === projectId && !abuseHolds.has(postId) && !removals.get(postId)?.size ? post : undefined;
    },
  };
}

/** Refuses a record that does not fit the journal as it is now. Otherwise returns its write, to be
 * done at once. It asks for no role: the calling service does that. The record counts only when the
 * journal names it. A write that throws has an unknown outcome, so nothing is kept and the next call
 * reads the whole journal. */
export function admitRecord(repository: CommunityRepository<CommunityRecord>, record: CommunityRecord): () => void {
  judge(current(repository), record);
  return () => {
    try { repository.append(record); }
    catch (error) { kept.delete(repository); throw error; }
  };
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

  private append(record: CommunityRecord): void { admitRecord(this.repository, record)(); }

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
    const action = activeAction(current(this.repository).actions, actionId);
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
    const state = current(this.repository);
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
    return { ...structuredClone({ appeal: pending.appeal, action }), original: original?.kind === "post" ? original : null };
  }

  decide(identity: CommunityIdentity, id: string, appealId: string, outcome: AppealDecision["outcome"], reason: string): AppealDecision {
    this.reviewCase(identity, appealId);
    const decision: AppealDecision = { reviewerId: identity.principalId, outcome, reason, createdAt: this.clock() };
    this.append({ id, kind: "appeal-decision", appealId, decision });
    return decision;
  }
}
