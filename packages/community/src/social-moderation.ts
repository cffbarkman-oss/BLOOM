import { hasRole, requireRead, type ReviewerAssignment } from "./moderation.js";
import {
  assertId, assertReason, assertTime, ModerationProjection,
  type ActionState, type ModerationMutation,
} from "./moderation-rules.js";
import type { CommunityRepository } from "./repository.js";
import type { SocialTarget, SocialVisibility } from "./social-types.js";
import { MODERATION_GROUNDS } from "./types.js";
import type { Appeal, AppealDecision, AppealRecord, CommunityIdentity, ModerationGround } from "./types.js";

/** Global social actions do not create a project room authorization, even
 * when a post links to the creator's project. Moderator grants are host-only. */
export interface SocialModerationInput {
  readonly id: string;
  readonly target: SocialTarget;
  readonly action: "hide" | "remove";
  readonly ground: ModerationGround;
  readonly reason: string;
}

export interface SocialModerationAction extends SocialModerationInput {
  readonly actorId: string;
  /** Immutable owner at decision; resolved from the domain, not the request. */
  readonly affectedId: string;
  readonly role: "bark-moderator";
  readonly createdAt: number;
}

export type SocialModerationState = ActionState<SocialModerationAction>;
export type SocialModerationRecord = ModerationMutation<SocialModerationAction>;

export interface SocialModerationSnapshot {
  readonly actions: ReadonlyMap<string, SocialModerationState>;
  readonly appeals: ReadonlyMap<string, AppealRecord>;
}

export class SocialModerationDenied extends Error {
  override readonly name = "SocialModerationDenied";
  constructor() { super("Social moderation request denied"); }
}

type OwnerLookup = (target: SocialTarget) => string | null;

/** A dedicated social assignment port, not a project-room assignment table.
 * TODO(Q06): real reviewer roster, conflict/assignment process and escalation. */
const SOCIAL_SCOPE = "social";
const noReviewer: ReviewerAssignment = { isAssigned: () => false };

function assertShape(value: unknown, keys: readonly string[]): void {
  if (!value || typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      Reflect.ownKeys(value).length !== keys.length || !keys.every(key => {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        return descriptor?.enumerable && "value" in descriptor;
      })) throw new Error("Invalid social moderation shape");
}

const inputFields = ["id", "target", "action", "ground", "reason"];
function assertTarget(target: SocialTarget): void {
  assertShape(target, ["kind", "id"]);
  if (target.kind !== "profile" && target.kind !== "post") throw new Error("Unknown social moderation target");
  assertId(target.id);
}

function assertInputFields(input: SocialModerationInput): void {
  assertId(input.id); assertReason(input.reason);
  assertTarget(input.target);
  if ((input.action !== "hide" && input.action !== "remove") || !MODERATION_GROUNDS.includes(input.ground)) {
    throw new Error("Invalid social moderation action or ground");
  }
}

function assertActionFields(action: SocialModerationAction): void {
  assertShape(action, [...inputFields, "actorId", "affectedId", "role", "createdAt"]);
  assertInputFields(action);
  assertId(action.actorId); assertId(action.affectedId); assertTime(action.createdAt);
  if (action.role !== "bark-moderator" ||
      (action.target.kind === "profile" && action.target.id !== action.affectedId)) {
    throw new Error("Invalid social moderation actor or target owner");
  }
}

/** The journal payloads are stricter than its generic storage envelope.
 * Never silently discard an invalid historical event or extra field. */
function assertRecord(record: SocialModerationRecord): number {
  if (!record || typeof record !== "object") throw new Error("Invalid social moderation record");
  const id = Object.getOwnPropertyDescriptor(record, "id");
  const kind = Object.getOwnPropertyDescriptor(record, "kind");
  if (!id?.enumerable || !("value" in id) || !kind?.enumerable || !("value" in kind)) {
    throw new Error("Invalid social moderation record");
  }
  assertId(record.id);
  switch (record.kind) {
    case "moderation":
      assertShape(record, ["id", "kind", "action"]);
      assertActionFields(record.action);
      return record.action.createdAt;
    case "reversal":
      assertShape(record, ["id", "kind", "actionId", "reversal"]);
      assertId(record.actionId);
      assertShape(record.reversal, ["actorId", "role", "reason", "createdAt"]);
      if (record.reversal.role !== "bark-moderator") throw new Error("Invalid social reversal role");
      assertTime(record.reversal.createdAt);
      return record.reversal.createdAt;
    case "appeal":
      assertShape(record, ["id", "kind", "appeal"]);
      assertShape(record.appeal, ["id", "actionId", "appellantId", "reason", "createdAt"]);
      assertId(record.appeal.actionId); assertId(record.appeal.appellantId); assertTime(record.appeal.createdAt);
      return record.appeal.createdAt;
    case "appeal-decision":
      assertShape(record, ["id", "kind", "appealId", "decision"]);
      assertId(record.appealId);
      assertShape(record.decision, ["reviewerId", "outcome", "reason", "createdAt"]);
      assertTime(record.decision.createdAt);
      return record.decision.createdAt;
    default: throw new Error("Unknown social moderation journal record");
  }
}

/** Pure replay, using a trusted lookup of immutable target ownership. A
 * corrupt action/target history invalidates reads rather than lifting a hide.
 * As with community moderation, replay is not proof of historic role grants. */
export function replaySocialModeration(records: readonly SocialModerationRecord[], ownerOf: OwnerLookup): SocialModerationSnapshot {
  const projection = new ModerationProjection<SocialModerationAction>(action => {
    if (ownerOf(action.target) !== action.affectedId) throw new Error("Invalid social moderation target owner");
  }, action => action.affectedId);
  const ids = new Set<string>();
  let lastAt = 0;
  for (const record of records) {
    const at = assertRecord(record);
    if (at < lastAt) throw new Error("Social moderation clock moved backwards");
    lastAt = at;
    if (ids.has(record.id)) throw new Error("Duplicate social moderation journal record");
    ids.add(record.id);
    projection.apply(record);
  }
  return { actions: projection.actions, appeals: projection.appeals };
}

/** Neither target kind contains a colon, so two targets never share a key. */
function targetKey(target: SocialTarget): string {
  return target.kind + ":" + target.id;
}

function requireIdentity(identity: CommunityIdentity): void {
  try { requireRead(identity); }
  catch { throw new SocialModerationDenied(); }
}

function hasGlobalRole(identity: CommunityIdentity, role: "bark-moderator" | "independent-reviewer"): boolean {
  return Array.isArray(identity.roles) && hasRole(identity, role, SOCIAL_SCOPE) &&
    identity.roles.some(grant => grant.role === role && !("projectId" in grant));
}

function requireModerator(identity: CommunityIdentity): void {
  requireIdentity(identity);
  if (!hasGlobalRole(identity, "bark-moderator")) throw new SocialModerationDenied();
}

/** Local, synchronous, single-writer service. Only trusted hosts may supply
 * repositories, role/assignment grants, timestamps and target-owner lookups.
 * Hidden originals and arbitrary audit records are not public DTOs. */
export class SocialModerationService implements SocialVisibility {
  private writeUncertain = false;

  constructor(
    private readonly repository: CommunityRepository<SocialModerationRecord>,
    private readonly ownerOf: OwnerLookup,
    private readonly clock: () => number,
    private readonly reviewers: ReviewerAssignment = noReviewer,
  ) {
    // Refuse corrupt stored journals, including superseded moderation state.
    this.snapshot();
  }

  private assertReadable(): void {
    // A failed write may have partially persisted. A fresh repository and
    // validated service reopen, not stale in-memory history, resolve it.
    if (this.writeUncertain) throw new Error("Social moderation outcome unknown; reopen and validate the journal");
  }

  private snapshot(): SocialModerationSnapshot {
    this.assertReadable();
    return replaySocialModeration(this.repository.all(), this.ownerOf);
  }

  private append(record: SocialModerationRecord): void {
    this.assertReadable();
    const prior = this.repository.all();
    // Stored corruption is an internal failure, not an ordinary user denial.
    replaySocialModeration(prior, this.ownerOf);
    try { replaySocialModeration([...prior, record], this.ownerOf); }
    catch { throw new SocialModerationDenied(); }
    // Persist first. Refuse further reads as well as writes after an
    // ambiguous append: a hide might be durable without our acknowledgment.
    try { this.repository.append(record); }
    catch (error) { this.writeUncertain = true; throw error; }
  }

  isHidden(target: SocialTarget): boolean {
    assertTarget(target);
    return this.view().isHidden(target);
  }

  /** The targets hidden now, from one read of the journal. */
  view(): SocialVisibility {
    const hidden = new Set<string>();
    for (const { state, action } of this.snapshot().actions.values()) {
      if (state === "active") hidden.add(targetKey(action.target));
    }
    return { isHidden: target => { assertTarget(target); return hidden.has(targetKey(target)); } };
  }

  moderate(identity: CommunityIdentity, input: SocialModerationInput): SocialModerationAction {
    requireModerator(identity);
    try { assertShape(input, inputFields); assertInputFields(input); }
    catch { throw new SocialModerationDenied(); }
    const affectedId = this.ownerOf(input.target);
    if (affectedId === null) throw new SocialModerationDenied();
    const action: SocialModerationAction = {
      id: input.id, target: { kind: input.target.kind, id: input.target.id }, action: input.action,
      ground: input.ground, reason: input.reason, actorId: identity.principalId, affectedId,
      role: "bark-moderator", createdAt: this.clock(),
    };
    this.append({ id: action.id, kind: "moderation", action });
    return structuredClone(action);
  }

  reverse(identity: CommunityIdentity, id: string, actionId: string, reason: string): void {
    requireModerator(identity);
    this.append({ id, kind: "reversal", actionId, reversal: {
      actorId: identity.principalId, role: "bark-moderator", reason, createdAt: this.clock(),
    } });
  }

  appeal(identity: CommunityIdentity, id: string, actionId: string, reason: string): Appeal {
    requireIdentity(identity);
    const appeal: Appeal = { id, actionId, reason, appellantId: identity.principalId, createdAt: this.clock() };
    this.append({ id, kind: "appeal", appeal });
    return structuredClone(appeal);
  }

  ownActions(identity: CommunityIdentity): readonly SocialModerationState[] {
    requireIdentity(identity);
    return [...this.snapshot().actions.values()].filter(({ action }) => action.affectedId === identity.principalId);
  }

  ownAppeals(identity: CommunityIdentity): readonly AppealRecord[] {
    requireIdentity(identity);
    return [...this.snapshot().appeals.values()].filter(({ appeal }) => appeal.appellantId === identity.principalId);
  }

  /** Review case metadata only; no raw content, profile/wallet associations,
   * unrelated cases or role grants. A dedicated host must assign each case. */
  reviewCase(identity: CommunityIdentity, appealId: string): { readonly appeal: Appeal; readonly action: SocialModerationAction } {
    requireIdentity(identity);
    if (!hasGlobalRole(identity, "independent-reviewer") ||
        identity.roles.some(grant => grant.role !== "independent-reviewer")) throw new SocialModerationDenied();
    const state = this.snapshot();
    const pending = state.appeals.get(appealId);
    if (pending?.state !== "pending") throw new SocialModerationDenied();
    const active = state.actions.get(pending.appeal.actionId);
    if (active?.state !== "active" || identity.principalId === active.action.actorId ||
        identity.principalId === pending.appeal.appellantId ||
        this.reviewers.isAssigned(identity.principalId, SOCIAL_SCOPE, appealId) !== true) {
      throw new SocialModerationDenied();
    }
    return { appeal: pending.appeal, action: active.action };
  }

  decide(identity: CommunityIdentity, id: string, appealId: string, outcome: AppealDecision["outcome"], reason: string): AppealDecision {
    this.reviewCase(identity, appealId);
    const decision: AppealDecision = { reviewerId: identity.principalId, outcome, reason, createdAt: this.clock() };
    this.append({ id, kind: "appeal-decision", appealId, decision });
    return structuredClone(decision);
  }
}
