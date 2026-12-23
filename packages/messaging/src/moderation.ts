import { randomUUID } from "node:crypto";
import {
  assertId, assertReason, assertTime, MODERATION_GROUNDS, ModerationProjection,
  requireRead, sanitize,
  type ActionState, type Appeal, type AppealDecision, type AppealRecord,
  type CommunityIdentity, type CommunityRepository, type ModerationGround,
  type ModerationMutation, type ReviewerAssignment,
} from "@bark/community";
import { detectSecret } from "@bark/support";
import type { Message, MessageScope, MessageTarget, MessageModerationPort } from "./types.js";

export interface MessageReport {
  readonly id: string;
  readonly messageId: string;
  readonly revision: number;
  readonly reporterId: string;
  readonly ground: ModerationGround;
  readonly reason: string;
  readonly createdAt: number;
}

export interface MessageModerationAction {
  readonly id: string;
  readonly messageId: string;
  readonly revision: number;
  readonly scope: MessageScope;
  readonly actorId: string;
  readonly affectedId: string;
  readonly role: "creator" | "bark-moderator";
  readonly action: "hide" | "remove";
  readonly reportId: string | null;
  readonly ground: ModerationGround;
  readonly reason: string;
  readonly createdAt: number;
}

export type MessageModerationState = ActionState<MessageModerationAction>;
export type MessageModerationRecord = ModerationMutation<MessageModerationAction>
  | { readonly id: string; readonly kind: "report"; readonly report: MessageReport }
  | { readonly id: string; readonly kind: "report-read"; readonly reportId: string; readonly actorId: string; readonly createdAt: number };

export class MessageModerationDenied extends Error {
  override readonly name = "MessageModerationDenied";
  constructor() { super("Message moderation request denied"); }
}

const noReviewer: ReviewerAssignment = { isAssigned: () => false };
type Lookup = MessageModerationPort["lookupModerationTarget"];
type ScopeKind = MessageScope["kind"];

function denied(): never { throw new MessageModerationDenied(); }

/** An own data field, or undefined: never a prototype value or an accessor. */
function own(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  const field = Object.getOwnPropertyDescriptor(value, key);
  return field !== undefined && Object.hasOwn(field, "value") ? field.value : undefined;
}

/** The caller, read once from own fields only. An inherited or polluted role
 * is not a grant, and an accessor cannot show one principal to a check and
 * another to the audit record. */
interface Caller { readonly id: string; readonly roles: readonly unknown[] }

function requireIdentity(identity: CommunityIdentity): Caller {
  try {
    const id = own(identity, "principalId"), credential = own(identity, "credential"), roles = own(identity, "roles");
    requireRead({ principalId: id, credential: { id: own(credential, "id"), scopes: own(credential, "scopes") } } as CommunityIdentity);
    // Conflict and ownership checks compare ids exactly, so a padded id would
    // read as an uninvolved person and as a separate actor in the journal.
    if (typeof id !== "string" || id !== id.trim()) return denied();
    return { id, roles: Array.isArray(roles) ? Array.from(roles) : [] };
  } catch { return denied(); }
}

function hasShape(value: unknown, keys: readonly string[]): boolean {
  return typeof value === "object" && value !== null && [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
    Reflect.ownKeys(value).length === keys.length && keys.every(key => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return descriptor?.enumerable === true && Object.hasOwn(descriptor, "value");
    });
}

function assertShape(value: unknown, keys: readonly string[]): void {
  if (!hasShape(value, keys)) throw new Error("Invalid message moderation shape");
}

/** A global staff grant is exactly `{ role }`. One more field of any name is a
 * narrower grant this service cannot check, so it is not read as a wider one. */
function globalGrant(grant: unknown, role: "bark-moderator" | "independent-reviewer"): boolean {
  return hasShape(grant, ["role"]) && own(grant, "role") === role;
}

function globalRole(who: Caller, role: "bark-moderator" | "independent-reviewer"): boolean {
  return who.roles.some(grant => globalGrant(grant, role));
}

/** Staff who wrote the message or filed the report are a party to the case.
 * As in the shared moderation workspace, they take no staff step in it: the
 * author would read who reported them and could lift the action without appeal. */
function isParty(who: Caller, affectedId: string, report: MessageReport | undefined): boolean {
  return who.id === affectedId || who.id === report?.reporterId;
}

function assertRevision(revision: number): void {
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error("Invalid message revision");
}

function assertText(reason: string): void {
  assertReason(reason);
  // Plain reason strings are data only. Do not admit links here, nor store
  // credential-shaped text; the detector is conservative, not complete.
  if (detectSecret(reason)) throw new Error("Invalid moderation reason");
  const nodes = sanitize(reason);
  if (detectSecret(nodes.map(node => node.text).join(""))) throw new Error("Invalid moderation reason");
}

function assertGround(ground: ModerationGround): void {
  if (!MODERATION_GROUNDS.includes(ground)) throw new Error("Unknown moderation ground");
}

/** Exactly one scope together with the people in it. A target with an unknown
 * room owner or DM participant is refused here, because the authority and
 * independence checks below would read that gap as "no conflict". */
function scopeOf(target: MessageTarget): MessageScope {
  const { roomId, roomOwnerId, conversationId, participantIds } = target;
  const named = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
  if (named(roomId) && named(roomOwnerId) && conversationId === null && participantIds === null) return { kind: "room", id: roomId };
  if (named(conversationId) && roomId === null && roomOwnerId === null && Array.isArray(participantIds) &&
      participantIds.length === 2 && named(participantIds[0]) && named(participantIds[1]) &&
      participantIds.includes(target.authorId)) return { kind: "dm", id: conversationId };
  throw new Error("Invalid message target scope");
}

function checkScope(target: MessageTarget, expected?: ScopeKind): void {
  if (expected !== undefined && expected !== scopeOf(target).kind) denied();
}

function reportTarget(lookup: Lookup, report: MessageReport): MessageTarget {
  const target = lookup(report.messageId);
  if (!target || target.id !== report.messageId || report.revision > target.revision ||
      (scopeOf(target).kind === "dm" && !target.participantIds?.includes(report.reporterId))) {
    throw new Error("Invalid report message or participant");
  }
  return target;
}

function assertReport(record: Extract<MessageModerationRecord, { kind: "report" }>, lookup: Lookup): void {
  assertShape(record, ["id", "kind", "report"]);
  const report = record.report;
  assertShape(report, ["id", "messageId", "revision", "reporterId", "ground", "reason", "createdAt"]);
  if (report.id !== record.id) throw new Error("Report id mismatch");
  assertId(report.id); assertId(report.messageId); assertId(report.reporterId);
  assertRevision(report.revision); assertTime(report.createdAt); assertGround(report.ground); assertText(report.reason);
  reportTarget(lookup, report);
}

function validateAction(action: MessageModerationAction, lookup: Lookup, reports: ReadonlyMap<string, MessageReport>): void {
  assertShape(action, [
    "id", "messageId", "revision", "scope", "actorId", "affectedId", "role", "action",
    "reportId", "ground", "reason", "createdAt",
  ]);
  assertId(action.id); assertId(action.messageId); assertId(action.actorId); assertId(action.affectedId);
  assertRevision(action.revision); assertTime(action.createdAt); assertGround(action.ground); assertText(action.reason);
  assertShape(action.scope, ["kind", "id"]);
  const target = lookup(action.messageId);
  if (!target || target.id !== action.messageId || target.authorId !== action.affectedId || action.revision > target.revision ||
      (action.action !== "hide" && action.action !== "remove")) throw new Error("Invalid message moderation target");
  const scope = scopeOf(target);
  if (scope.kind !== action.scope.kind || scope.id !== action.scope.id) throw new Error("Invalid message moderation scope");
  if (action.role === "creator" && scope.kind === "room" &&
      target.roomOwnerId === action.actorId && action.reportId === null) return;
  if (action.role !== "bark-moderator" || action.reportId === null) throw new Error("Message moderation authority required");
  const report = reports.get(action.reportId);
  // A decision on the filed revision may hide a later revision of the same
  // message; the report keeps the filed revision, the action the current one.
  if (!report || report.messageId !== action.messageId || report.revision > action.revision ||
      report.ground !== action.ground || report.createdAt > action.createdAt) {
    throw new Error("Matching report required");
  }
}

/** Besides the wave-1 actor/appellant distinction, a reviewer must not own the
 * affected room, participate in the DM, or be the original reporter. The
 * assignment port owns further conflict/assignment checks (TODO(Q06)). */
function independent(reviewerId: string, action: MessageModerationAction, lookup: Lookup,
  reports: ReadonlyMap<string, MessageReport>): boolean {
  const target = lookup(action.messageId);
  return target !== null && reviewerId !== target.roomOwnerId && !target.participantIds?.includes(reviewerId) &&
    (action.reportId === null || reviewerId !== reports.get(action.reportId)?.reporterId);
}

function assertMutation(record: ModerationMutation<MessageModerationAction>, lookup: Lookup,
  projection: ModerationProjection<MessageModerationAction>, reports: ReadonlyMap<string, MessageReport>): number {
  switch (record.kind) {
    case "moderation":
      assertShape(record, ["id", "kind", "action"]);
      // Validate before projection clones it; reject malformed nested records.
      validateAction(record.action, lookup, reports);
      return record.action.createdAt;
    case "reversal": {
      assertShape(record, ["id", "kind", "actionId", "reversal"]);
      assertId(record.actionId);
      assertShape(record.reversal, ["actorId", "role", "reason", "createdAt"]);
      const { actorId, role, reason, createdAt } = record.reversal;
      assertId(actorId); assertText(reason); assertTime(createdAt);
      if (role !== "bark-moderator" && role !== "creator") throw new Error("Invalid reversal role");
      return createdAt;
    }
    case "appeal":
      assertShape(record, ["id", "kind", "appeal"]);
      assertShape(record.appeal, ["id", "actionId", "appellantId", "reason", "createdAt"]);
      assertId(record.appeal.id); assertId(record.appeal.actionId); assertId(record.appeal.appellantId);
      assertText(record.appeal.reason); assertTime(record.appeal.createdAt);
      return record.appeal.createdAt;
    case "appeal-decision": {
      assertShape(record, ["id", "kind", "appealId", "decision"]);
      assertId(record.appealId);
      assertShape(record.decision, ["reviewerId", "outcome", "reason", "createdAt"]);
      assertId(record.decision.reviewerId); assertText(record.decision.reason); assertTime(record.decision.createdAt);
      const pending = projection.appeals.get(record.appealId);
      const action = pending && projection.actions.get(pending.appeal.actionId)?.action;
      if (!action || !independent(record.decision.reviewerId, action, lookup, reports)) {
        throw new Error("Independent message reviewer required");
      }
      return record.decision.createdAt;
    }
    default: throw new Error("Unknown message moderation record");
  }
}

/** True when an independent reviewer already overturned this same decision: the
 * same message revision, ground and report (none for a room owner). Repeating
 * it would undo the appeal. A new report, a later revision or another ground is
 * a new decision, which can be appealed again. */
function alreadyOverturned(state: Snapshot, target: MessageTarget, ground: ModerationGround, reportId: string | null): boolean {
  return [...state.appeals.values()].some(entry => {
    const prior = entry.state === "decided" && entry.decision.outcome === "overturned"
      ? state.actions.get(entry.appeal.actionId)?.action : undefined;
    return prior !== undefined && prior.messageId === target.id && prior.revision === target.revision &&
      prior.ground === ground && prior.reportId === reportId;
  });
}

interface Snapshot {
  readonly reports: ReadonlyMap<string, MessageReport>;
  readonly actions: ReadonlyMap<string, MessageModerationState>;
  readonly appeals: ReadonlyMap<string, AppealRecord>;
}

/** Replays historical report metadata, including reports later made
 * unavailable by edit, deletion or expiry. No original content is copied into
 * the moderation journal. Historical role and room membership grants are a
 * trusted-host responsibility; replay does not re-qualify them. The staff
 * conflict and repeated-decision rules are also checked only on a new request,
 * so a journal written before those rules still opens. */
function replay(records: readonly MessageModerationRecord[], lookup: Lookup): Snapshot {
  const reports = new Map<string, MessageReport>();
  const projection = new ModerationProjection<MessageModerationAction>(
    action => validateAction(action, lookup, reports), action => action.affectedId);
  const ids = new Set<string>();
  let lastAt = 0;
  for (const record of records) {
    if (!record || typeof record !== "object") throw new Error("Invalid message moderation record");
    const id = Object.getOwnPropertyDescriptor(record, "id"), kind = Object.getOwnPropertyDescriptor(record, "kind");
    if (!id?.enumerable || !("value" in id) || !kind?.enumerable || !("value" in kind)) {
      throw new Error("Invalid message moderation record");
    }
    assertId(record.id);
    if (ids.has(record.id)) throw new Error("Duplicate message moderation record");
    ids.add(record.id);
    let at: number;
    if (record.kind === "report") {
      assertReport(record, lookup);
      reports.set(record.id, structuredClone(record.report));
      at = record.report.createdAt;
    } else if (record.kind === "report-read") {
      assertShape(record, ["id", "kind", "reportId", "actorId", "createdAt"]);
      assertId(record.reportId); assertId(record.actorId); assertTime(record.createdAt);
      const report = reports.get(record.reportId);
      if (!report || record.createdAt < report.createdAt) throw new Error("Unrecorded report access");
      at = record.createdAt;
    } else {
      at = assertMutation(record, lookup, projection, reports);
      projection.apply(record);
    }
    if (at < lastAt) throw new Error("Message moderation clock moved backwards");
    lastAt = at;
  }
  return { reports, actions: projection.actions, appeals: projection.appeals };
}

/** Active hides by message, for list reads. Same outcome as the projection in
 * `replay` for a journal that `replay` accepted: an action is active until a
 * reversal or an overturning appeal decision. No report validation and no
 * target lookup run here. Function-local lookup records only; nothing is kept. */
function activeHides(records: readonly MessageModerationRecord[]): (messageId: string) => boolean {
  const hiddenBy: Record<string, string> = Object.create(null);
  const appealed: Record<string, string> = Object.create(null);
  for (const record of records) {
    if (record.kind === "moderation") hiddenBy[record.action.id] = record.action.messageId;
    else if (record.kind === "reversal") delete hiddenBy[record.actionId];
    else if (record.kind === "appeal") appealed[record.appeal.id] = record.appeal.actionId;
    else if (record.kind === "appeal-decision" && record.decision.outcome === "overturned") {
      delete hiddenBy[appealed[record.appealId]];
    }
  }
  const hidden: Record<string, true> = Object.create(null);
  for (const messageId of Object.values(hiddenBy)) hidden[messageId] = true;
  return messageId => hidden[messageId] === true;
}

/** Local trusted-host, single writer. No public journal or bulk report read.
 * Global moderator content requests are by report id, role-checked and
 * audited before the matching revision is returned. Authors can inspect
 * only actions and appeals affecting their own messages. Staff take no step
 * in a case about their own message or their own report, and nobody repeats
 * a decision that an independent reviewer overturned on the same facts.
 */
export class MessageModerationService {
  private uncertain = false;

  constructor(
    private readonly repository: CommunityRepository<MessageModerationRecord>,
    private readonly port: MessageModerationPort,
    private readonly clock: () => number,
    private readonly reviewers: ReviewerAssignment = noReviewer,
  ) { this.snapshot(); }

  private lookup = (id: string) => this.port.lookupModerationTarget(id);

  private journal(): readonly MessageModerationRecord[] {
    if (this.uncertain) throw new Error("Message moderation outcome unknown; reopen and validate journal");
    return this.repository.all();
  }

  private snapshot(): Snapshot {
    return replay(this.journal(), this.lookup);
  }

  private append(record: MessageModerationRecord): void {
    this.snapshot();
    // The record id is the idempotency key, so a padded copy is not a new one.
    if (typeof record.id !== "string" || record.id !== record.id.trim()) denied();
    try { replay([...this.repository.all(), record], this.lookup); }
    catch { denied(); }
    try { this.repository.append(record); }
    catch (error) { this.uncertain = true; throw error; }
  }

  private matchingContent(report: MessageReport, target: MessageTarget, state: Snapshot): Message | null {
    // A defensive target/revision binding also guards accidental misrouting in
    // a trusted port. Only the filed revision is returned, never the current
    // content or some other message in its place. An earlier revision stays
    // readable only while the report is undecided, so an edit cannot defeat a
    // pending report; a decided case continues through metadata-only appeal.
    if (report.revision > target.revision) return null;
    if (report.revision < target.revision &&
        [...state.actions.values()].some(entry => entry.action.reportId === report.id)) return null;
    const message = this.port.reportedMessage(report.messageId, report.revision);
    const now = this.clock();
    assertTime(now);
    const scope = scopeOf(target);
    return message?.state === "active" && message.id === report.messageId &&
      message.authorId === target.authorId && message.revision === report.revision &&
      message.scope.kind === scope.kind && message.scope.id === scope.id &&
      Number.isSafeInteger(message.expiresAt) && message.expiresAt > now
      ? message : null;
  }

  /** Trusted projection port only, not a client metadata query. */
  isHidden(messageId: string): boolean {
    return this.hiddenMessages()(messageId);
  }

  /** Trusted projection port only: one view of active hides for a whole list
   * request. The constructor and every append replay and validate the full
   * journal (local single writer), so this read path does not validate
   * reports again or look up message targets. */
  hiddenMessages(): (messageId: string) => boolean {
    return activeHides(this.journal());
  }

  report(identity: CommunityIdentity, id: string, messageId: string, ground: ModerationGround, reason: string,
    expected?: ScopeKind): MessageReport {
    const who = requireIdentity(identity);
    const target = this.port.reportTarget(identity, messageId);
    if (!target || target.id !== messageId) denied();
    checkScope(target, expected);
    const report: MessageReport = {
      id, messageId, reporterId: who.id, revision: target.revision, ground, reason, createdAt: this.clock(),
    };
    this.append({ id, kind: "report", report });
    return structuredClone(report);
  }

  reviewReport(identity: CommunityIdentity, reportId: string, expected?: ScopeKind):
    { readonly report: MessageReport; readonly message: Message | null } {
    const who = requireIdentity(identity);
    if (!globalRole(who, "bark-moderator")) denied();
    const state = this.snapshot(), report = state.reports.get(reportId);
    if (!report) denied();
    const target = reportTarget(this.lookup, report);
    checkScope(target, expected);
    if (isParty(who, target.authorId, report)) denied();
    // Record attempted inspection even if the revision has become unavailable.
    // No content (past or present) is duplicated in this audit entry.
    this.append({
      id: "message-report-read-" + randomUUID(), kind: "report-read", reportId, actorId: who.id,
      createdAt: this.clock(),
    });
    const message = this.matchingContent(report, target, state);
    return structuredClone({ report, message });
  }

  moderate(identity: CommunityIdentity, id: string, messageId: string, ground: ModerationGround, reason: string,
    reportId?: string, action: "hide" | "remove" = "hide", expected?: ScopeKind): MessageModerationAction {
    const who = requireIdentity(identity);
    const state = this.snapshot();
    const target = this.lookup(messageId);
    if (!target || target.id !== messageId) denied();
    checkScope(target, expected);
    const scope = scopeOf(target);
    // A room owner is not global staff. No DM authority follows from ownership.
    let role: MessageModerationAction["role"];
    let matchedReport: string | null;
    if (scope.kind === "room" && target.roomOwnerId === who.id && reportId === undefined) {
      role = "creator";
      matchedReport = null;
    } else {
      if (!globalRole(who, "bark-moderator") || reportId === undefined) denied();
      const report = state.reports.get(reportId);
      // The filed revision must still be reviewable; a later edit does not void
      // the report, and the action hides the message at its current revision.
      if (!report || report.messageId !== messageId || report.revision > target.revision || report.ground !== ground ||
          isParty(who, target.authorId, report) || !this.matchingContent(report, target, state)) denied();
      role = "bark-moderator";
      matchedReport = report.id;
    }
    if (alreadyOverturned(state, target, ground, matchedReport)) denied();
    const entry: MessageModerationAction = {
      id, messageId, revision: target.revision, scope, actorId: who.id, affectedId: target.authorId,
      role, action, reportId: matchedReport, ground, reason, createdAt: this.clock(),
    };
    this.append({ id, kind: "moderation", action: entry });
    return structuredClone(entry);
  }

  reverse(identity: CommunityIdentity, id: string, actionId: string, reason: string, expected?: ScopeKind): void {
    const who = requireIdentity(identity);
    const state = this.snapshot(), active = state.actions.get(actionId);
    if (active?.state !== "active" || (expected !== undefined && active.action.scope.kind !== expected)) denied();
    const target = this.lookup(active.action.messageId);
    if (!target) denied();
    const report = active.action.reportId === null ? undefined : state.reports.get(active.action.reportId);
    let role: "bark-moderator" | "creator";
    if (globalRole(who, "bark-moderator") && !isParty(who, active.action.affectedId, report)) role = "bark-moderator";
    else if (active.action.scope.kind === "room" && active.action.role === "creator" &&
      active.action.actorId === who.id && target.roomOwnerId === who.id) role = "creator";
    else return denied();
    this.append({ id, kind: "reversal", actionId, reversal: {
      actorId: who.id, role, reason, createdAt: this.clock(),
    } });
  }

  appeal(identity: CommunityIdentity, id: string, actionId: string, reason: string, expected?: ScopeKind): Appeal {
    const who = requireIdentity(identity);
    const active = this.snapshot().actions.get(actionId);
    if (active?.state !== "active" || (expected !== undefined && active.action.scope.kind !== expected)) denied();
    const appeal: Appeal = { id, actionId, appellantId: who.id, reason, createdAt: this.clock() };
    this.append({ id, kind: "appeal", appeal });
    return structuredClone(appeal);
  }

  ownActions(identity: CommunityIdentity, expected?: ScopeKind): readonly MessageModerationState[] {
    const who = requireIdentity(identity);
    return [...this.snapshot().actions.values()].filter(({ action }) =>
      action.affectedId === who.id && (expected === undefined || action.scope.kind === expected));
  }

  ownAppeals(identity: CommunityIdentity, expected?: ScopeKind): readonly AppealRecord[] {
    const who = requireIdentity(identity);
    const state = this.snapshot();
    return [...state.appeals.values()].filter(({ appeal }) =>
      appeal.appellantId === who.id &&
      (expected === undefined || state.actions.get(appeal.actionId)?.action.scope.kind === expected));
  }

  reviewCase(identity: CommunityIdentity, appealId: string, expected?: ScopeKind):
    { readonly appeal: Appeal; readonly action: MessageModerationAction } {
    const who = requireIdentity(identity);
    if (!globalRole(who, "independent-reviewer") || !who.roles.every(grant => globalGrant(grant, "independent-reviewer"))) denied();
    const state = this.snapshot();
    const pending = state.appeals.get(appealId);
    const active = pending && state.actions.get(pending.appeal.actionId);
    if (pending?.state !== "pending" || active?.state !== "active" ||
        (expected !== undefined && active.action.scope.kind !== expected) ||
        who.id === active.action.actorId || who.id === pending.appeal.appellantId ||
        !independent(who.id, active.action, this.lookup, state.reports) ||
        this.reviewers.isAssigned(who.id, "messaging:" + active.action.scope.kind + ":" + active.action.scope.id, appealId) !== true) {
      denied();
    }
    // Case metadata only. Independent reviewer status is not a content grant.
    return { appeal: pending.appeal, action: active.action };
  }

  decide(identity: CommunityIdentity, id: string, appealId: string, outcome: AppealDecision["outcome"],
    reason: string, expected?: ScopeKind): AppealDecision {
    const who = requireIdentity(identity);
    this.reviewCase(identity, appealId, expected);
    const decision: AppealDecision = { reviewerId: who.id, outcome, reason, createdAt: this.clock() };
    this.append({ id, kind: "appeal-decision", appealId, decision });
    return structuredClone(decision);
  }
}
