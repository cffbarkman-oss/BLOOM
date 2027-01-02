import { createHash } from "node:crypto";
import { hasRole, requireRead, type ReviewerAssignment } from "./moderation.js";
import { conservativeContentDecision } from "./policy.js";
import { sanitize } from "./sanitize.js";
import type { CommunityRepository } from "./repository.js";
import type { SocialVisibility } from "./social-types.js";
import { MODERATION_GROUNDS, type CommunityIdentity, type MarkupNode, type ModerationGround } from "./types.js";

export type ModerationWorkspaceIdentity = CommunityIdentity;
export type ModerationWorkspaceTarget = { [K in "profile" | "post" | "token" | "launch"]: { readonly kind: K; readonly id: string } }["profile" | "post" | "token" | "launch"];
export const POLICY_AREAS = Object.freeze(["community", "identity", "link-safety", "launch-conduct"] as const);
export type PolicyArea = typeof POLICY_AREAS[number];
export type Severity = "low" | "medium" | "high";
export type WorkspaceAction = "hide" | "label" | "restrict-posting" | "remove-from-listing" | "escalated";
export const POLICY_PENDING = "escalated: policy-pending (Q04)" as const;
export const MODERATION_WORKSPACE_POLICY_VERSION = "conservative-Q04-local-v1";
export interface ReportInput {
  readonly id: string;
  readonly target: ModerationWorkspaceTarget;
  readonly reasonCode: ModerationGround;
  readonly policyArea: PolicyArea;
  readonly severity: Severity;
  readonly evidenceRefs: readonly string[];
}
export interface QueueFilter {
  readonly policyArea?: PolicyArea;
  readonly severity?: Severity;
}
export interface DecisionInput {
  readonly reportId: string;
  readonly id: string;
  readonly action: WorkspaceAction;
  readonly reason: string;
}
export interface AppealInput {
  readonly reportId: string;
  readonly id: string;
  readonly reason: string;
}
export interface AppealReviewInput extends AppealInput {
  readonly outcome: "upheld" | "overturned";
}
export interface WorkspaceDecision extends Omit<DecisionInput, "action"> {
  readonly action: Exclude<WorkspaceAction, "escalated"> | typeof POLICY_PENDING;
  readonly policyVersion: typeof MODERATION_WORKSPACE_POLICY_VERSION;
  readonly reviewerId: string;
  readonly createdAt: number;
}
export interface WorkspaceAppealReview extends Omit<AppealReviewInput, "reportId"> {
  readonly reviewerId: string;
  readonly createdAt: number;
}
export interface WorkspaceAppeal extends AppealInput {
  readonly createdAt: number;
  readonly review: WorkspaceAppealReview | null;
}
export interface ModerationCase {
  readonly synthetic: true;
  readonly report: Omit<ReportInput, "evidenceRefs"> & {
    readonly createdAt: number;
    readonly dueAt: number;
    readonly evidenceCount: number;
  };
  readonly status: "queued" | "escalated" | "decided" | "appeal-pending" | "appeal-upheld" | "appeal-overturned";
  readonly overdue: boolean;
  readonly decision: WorkspaceDecision | null;
  readonly appeal: WorkspaceAppeal | null;
}
export interface ModerationWorkspaceOptions {
  readonly synthetic: true;
  readonly clock: () => number;
  /** Host must already authorize target access; do not probe arbitrary private ids. */
  readonly canReport: (identity: CommunityIdentity, target: ModerationWorkspaceTarget) => boolean;
  readonly ownerOf: (target: ModerationWorkspaceTarget) => string | null;
  /** Trusted structural content only; no evidence fetch or private message inspection. */
  readonly contentOf?: (target: ModerationWorkspaceTarget) => readonly MarkupNode[] | null;
  readonly reviewers?: ReviewerAssignment;
  /** TODO(Q06): explicit locally configured report deadlines; no product SLA promise. */
  readonly slaSeconds: Readonly<Record<Severity, number>>;
}

export class ModerationWorkspaceError extends Error {
  override readonly name = "ModerationWorkspaceError";
  constructor(readonly code: "invalid" | "denied" | "conflict" | "unavailable") {
    super("Moderation workspace " + code);
  }
}
function invalid(): never { throw new ModerationWorkspaceError("invalid"); }
function denied(): never { throw new ModerationWorkspaceError("denied"); }
function conflict(): never { throw new ModerationWorkspaceError("conflict"); }
function unavailable(): never { throw new ModerationWorkspaceError("unavailable"); }

type ReportEvent = ReportInput & {
  readonly kind: "report";
  readonly reporterId: string;
  readonly affectedId: string;
  readonly createdAt: number;
  readonly dueAt: number;
};
type DecisionEvent = WorkspaceDecision & {
  readonly kind: "decision";
  readonly requestedAction: WorkspaceAction;
  readonly admission: "allow" | "hold" | "deny" | "unavailable";
  readonly authority: "bark-moderator";
};
type AppealEvent = AppealInput & {
  readonly kind: "appeal";
  readonly appellantId: string;
  readonly createdAt: number;
};
type ReviewEvent = WorkspaceAppealReview & {
  readonly kind: "appeal-review";
  readonly reportId: string;
  readonly authority: "independent-reviewer";
};
type EscalationEvent = {
  readonly kind: "sla-escalation";
  readonly reportId: string;
  readonly id: string;
  readonly createdAt: number;
  readonly actorId: string;
  readonly authority: "admin" | "bark-moderator";
};

export type ModerationAuditEvent = ReportEvent | DecisionEvent | AppealEvent | ReviewEvent | EscalationEvent;
export interface ModerationAuditEntry {
  readonly synthetic: true;
  readonly id: string;
  readonly sequence: number;
  readonly previousHash: string;
  readonly hash: string;
  readonly event: ModerationAuditEvent;
}
export interface AuditCheckpoint {
  readonly count: number;
  readonly head: string;
}
const GENESIS = "0".repeat(64);
const severities = ["low", "medium", "high"] as const;
const targetKinds = ["profile", "post", "token", "launch"] as const;
const actions = ["hide", "label", "restrict-posting", "remove-from-listing", "escalated"] as const;

function shape(value: unknown, fields: readonly string[], optional: readonly string[] = []): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      !fields.every(key => Object.hasOwn(value, key)) ||
      !Reflect.ownKeys(value).every(key => {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        return typeof key === "string" && (fields.includes(key) || optional.includes(key)) &&
          descriptor?.enumerable && "value" in descriptor;
      })) invalid();
}
function identifier(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(value)) invalid();
}
function clockTime(value: unknown): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) invalid();
}
function choice<T extends string>(value: unknown, values: readonly T[]): asserts value is T {
  if (typeof value !== "string" || !values.includes(value as T)) invalid();
}
/** `enforceContentPolicy` is off only for stored reasons, which were admitted under the
 * policy of their time. A stricter one must not make an intact journal unreadable. */
function reason(value: unknown, enforceContentPolicy: boolean): asserts value is string {
  // Existing structural content policy also applies to human-entered reasons.
  // No full classifier, markup, live links, or externally fetched evidence.
  if (typeof value !== "string" || value.length > 2000 || !value.trim() ||
      /[<>\u0000-\u001f\u007f]/u.test(value) ||
      (enforceContentPolicy && conservativeContentDecision([{ kind: "text", text: value }]).decision !== "allow")) invalid();
  try { sanitize(value); } catch { invalid(); }
}
function target(value: unknown): asserts value is ModerationWorkspaceTarget {
  shape(value, ["kind", "id"]);
  choice(value.kind, targetKinds);
  identifier(value.id);
}
function evidence(value: unknown): asserts value is readonly string[] {
  if (!Array.isArray(value) || value.length > 32 || Reflect.ownKeys(value).length !== value.length + 1) invalid();
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor?.enumerable || !("value" in descriptor)) invalid();
    identifier(descriptor.value);
  }
  if (new Set(value).size !== value.length) invalid();
}
function reportInput(input: unknown): asserts input is ReportInput {
  shape(input, ["id", "target", "reasonCode", "policyArea", "severity", "evidenceRefs"]);
  identifier(input.id); target(input.target); choice(input.reasonCode, MODERATION_GROUNDS);
  choice(input.policyArea, POLICY_AREAS); evidence(input.evidenceRefs);
}
function decisionInput(input: unknown, enforceContentPolicy = true): asserts input is DecisionInput {
  shape(input, ["id", "reportId", "action", "reason"]);
  identifier(input.id); identifier(input.reportId); choice(input.action, actions); reason(input.reason, enforceContentPolicy);
}
function appealInput(input: unknown, review = false, enforceContentPolicy = true): void {
  shape(input, ["id", "reportId", "reason", ...(review ? ["outcome"] : [])]);
  identifier(input.id); identifier(input.reportId); reason(input.reason, enforceContentPolicy);
  if (review) choice(input.outcome, ["upheld", "overturned"]);
}
/** No target kind contains a colon, so two targets never share a key. */
function targetKey(target: ModerationWorkspaceTarget): string {
  return target.kind + ":" + target.id;
}
function financial(target: ModerationWorkspaceTarget): boolean {
  return target.kind === "token" || target.kind === "launch";
}
function effectiveAction(target: ModerationWorkspaceTarget, action: WorkspaceAction): WorkspaceDecision["action"] {
  // TODO(frontier: F14): Q04/Q05 token/launch takedown and listing policy, legal scope and independent qualification.
  // No market, trading, launch or financial side effect.
  if (financial(target) || action === "escalated") return POLICY_PENDING;
  if (action === "restrict-posting" && target.kind !== "profile") invalid();
  return action;
}

/** Stable encoding over validated, closed plain JSON objects. Property order is
 * not a semantic difference; every stored event field participates in the digest. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ":" + canonical((value as Record<string, unknown>)[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}
function digest(value: Omit<ModerationAuditEntry, "hash">): string {
  return createHash("sha256").update("bark-moderation-workspace-v1\n").update(canonical(value)).digest("hex");
}
function validateHash(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) invalid();
}
function reportFields(event: ReportEvent): ReportInput {
  return {
    id: event.id, target: event.target, reasonCode: event.reasonCode, policyArea: event.policyArea,
    severity: event.severity, evidenceRefs: event.evidenceRefs,
  };
}
function decisionFields(event: DecisionEvent): WorkspaceDecision {
  return {
    id: event.id, reportId: event.reportId, action: event.action, reason: event.reason,
    reviewerId: event.reviewerId, policyVersion: event.policyVersion, createdAt: event.createdAt,
  };
}
function reviewFields(event: ReviewEvent): WorkspaceAppealReview {
  return {
    id: event.id, outcome: event.outcome, reason: event.reason,
    reviewerId: event.reviewerId, createdAt: event.createdAt,
  };
}
interface CaseState {
  readonly report: ReportEvent;
  readonly escalation?: EscalationEvent;
  readonly decision?: DecisionEvent;
  readonly appeal?: AppealEvent;
  readonly review?: ReviewEvent;
}
/** The decided cases that no appeal overturned, by target key, in report order. */
type InForce = ReadonlyMap<string, readonly CaseState[]>;
/** Everything that the entries read so far amount to. Only `advance` changes it. Each case,
 * event and checkpoint in it is replaced and never changed, so one taken earlier stays as it was. */
interface Replayed {
  readonly events: Map<string, ModerationAuditEvent>;
  readonly cases: Map<string, CaseState>;
  checkpoint: AuditCheckpoint;
  lastId: string;
  lastAt: number;
  /** Grouped from the cases when first asked for, and dropped by the next entry. */
  inForce: InForce | undefined;
}
/** Each reported ground once, in report order. */
function grounds(items: readonly CaseState[]): readonly ModerationGround[] {
  return [...new Set(items.map(item => item.report.reasonCode))];
}
function hasConflict(item: CaseState, principal: string): boolean {
  return principal === item.report.reporterId || principal === item.report.affectedId;
}
function escalationId(reportId: string): string {
  return "sla:" + createHash("sha256").update(reportId).digest("hex");
}
/** A new event meets the current content policy as well. A stored one meets every other rule. */
function validateEvent(event: ModerationAuditEvent, enforceContentPolicy = true): void {
  if (!event || typeof event !== "object") invalid();
  const kind = Object.getOwnPropertyDescriptor(event, "kind");
  if (!kind?.enumerable || !("value" in kind)) invalid();
  const base = ["id", "kind", "createdAt"];
  switch (event.kind) {
    case "report":
      shape(event, [...base, "target", "reasonCode", "policyArea", "severity", "evidenceRefs", "reporterId", "affectedId", "dueAt"]);
      reportInput(reportFields(event)); identifier(event.reporterId); identifier(event.affectedId); clockTime(event.dueAt);
      if (event.dueAt <= event.createdAt ||
          (event.target.kind === "profile" && event.target.id !== event.affectedId)) invalid();
      break;
    case "decision":
      shape(event, [...base, "reportId", "action", "reason", "reviewerId", "policyVersion", "requestedAction", "admission", "authority"]);
      decisionInput({ id: event.id, reportId: event.reportId, action: event.requestedAction, reason: event.reason }, enforceContentPolicy);
      identifier(event.reviewerId); choice(event.action, ["hide", "label", "restrict-posting", "remove-from-listing", POLICY_PENDING]);
      choice(event.admission, ["allow", "hold", "deny", "unavailable"]);
      if (event.authority !== "bark-moderator") invalid();
      if (event.policyVersion !== MODERATION_WORKSPACE_POLICY_VERSION) invalid();
      break;
    case "appeal":
      shape(event, [...base, "reportId", "appellantId", "reason"]);
      appealInput({ id: event.id, reportId: event.reportId, reason: event.reason }, false, enforceContentPolicy);
      identifier(event.appellantId);
      break;
    case "appeal-review":
      shape(event, [...base, "reportId", "reviewerId", "reason", "outcome", "authority"]);
      appealInput({ id: event.id, reportId: event.reportId, reason: event.reason, outcome: event.outcome }, true, enforceContentPolicy);
      identifier(event.reviewerId);
      if (event.authority !== "independent-reviewer") invalid();
      break;
    case "sla-escalation":
      shape(event, [...base, "reportId", "actorId", "authority"]);
      identifier(event.reportId); identifier(event.actorId); choice(event.authority, ["admin", "bark-moderator"]);
      if (event.id !== escalationId(event.reportId)) invalid();
      break;
    default: invalid();
  }
  identifier(event.id); clockTime(event.createdAt);
  // Timer event namespace is reserved, including on replay.
  if (event.kind !== "sla-escalation" && event.id.startsWith("sla:")) invalid();
}

/** The case as `event` leaves it, or a refusal. The case before it stays as it was. */
function nextCase(cases: ReadonlyMap<string, CaseState>, event: ModerationAuditEvent): CaseState {
  if (event.kind === "report") return { report: event };
  const item = cases.get(event.reportId);
  if (!item) return invalid();
  switch (event.kind) {
    case "decision":
      if (item.decision || hasConflict(item, event.reviewerId) ||
          effectiveAction(item.report.target, event.requestedAction) !== event.action ||
          (financial(item.report.target) && event.admission !== "unavailable")) invalid();
      return { ...item, decision: event };
    case "appeal":
      if (!item.decision || item.appeal || event.appellantId !== item.report.affectedId) invalid();
      return { ...item, appeal: event };
    case "appeal-review":
      if (!item.appeal || !item.decision || item.review || hasConflict(item, event.reviewerId) ||
          event.reviewerId === item.decision.reviewerId || event.reviewerId === item.appeal.appellantId) invalid();
      return { ...item, review: event };
    case "sla-escalation":
      if (item.escalation || item.decision || event.createdAt < item.report.dueAt || hasConflict(item, event.actorId)) invalid();
      return { ...item, escalation: event };
  }
}

/** A frozen copy of a validated event. Only a report holds objects of its own. The event may
 * still belong to the journal's host, and the host is asked about the target in the copy. */
function detached(event: ModerationAuditEvent): ModerationAuditEvent {
  return Object.freeze(event.kind !== "report" ? { ...event } :
    { ...event, target: Object.freeze({ ...event.target }), evidenceRefs: Object.freeze([...event.evidenceRefs]) });
}

/** Takes in the next entries, in order. An entry has passed every check before it changes
 * anything. So a refused entry leaves the replay exactly as it was. */
function advance(state: Replayed, entries: readonly ModerationAuditEntry[]): Replayed {
  if (!Array.isArray(entries)) invalid();
  for (const entry of entries as readonly ModerationAuditEntry[]) {
    shape(entry, ["synthetic", "id", "sequence", "previousHash", "hash", "event"]);
    const { synthetic, id, sequence, previousHash, hash } = entry, { count, head } = state.checkpoint;
    if (synthetic !== true || sequence !== count + 1 || previousHash !== head) invalid();
    validateHash(hash);
    validateEvent(entry.event, false);
    const event = detached(entry.event);
    if (id !== event.id || state.events.has(id) || event.createdAt < state.lastAt) invalid();
    if (digest({ synthetic, id, sequence, previousHash, event }) !== hash) invalid();
    const item = nextCase(state.cases, event);
    state.events.set(id, event);
    state.cases.set(item.report.id, item);
    state.checkpoint = { count: sequence, head: hash };
    state.lastId = id;
    state.lastAt = event.createdAt;
    state.inForce = undefined;
  }
  return state;
}
function replay(entries: readonly ModerationAuditEntry[]): Replayed {
  return advance({ events: new Map(), cases: new Map(), checkpoint: { count: 0, head: GENESIS }, lastId: "", lastAt: 0,
    inForce: undefined }, entries);
}

/** Validates chain and every transition. A valid prefix alone is not proof of
 * completeness or authenticity; compare to a separately trusted checkpoint. */
export function verifyModerationAudit(entries: readonly ModerationAuditEntry[], expected?: AuditCheckpoint): AuditCheckpoint {
  const { checkpoint } = replay(entries);
  if (expected !== undefined) {
    shape(expected, ["count", "head"]); clockTime(expected.count); validateHash(expected.head);
    if (expected.count !== checkpoint.count || expected.head !== checkpoint.head) invalid();
  }
  return checkpoint;
}

function principal(identity: CommunityIdentity): string {
  try { requireRead(identity); identifier(identity.principalId); } catch { return denied(); }
  return identity.principalId;
}
function globalRole(identity: CommunityIdentity, role: "bark-moderator" | "independent-reviewer"): boolean {
  return Array.isArray(identity.roles) && hasRole(identity, role, "moderation-workspace") &&
    identity.roles.some(grant => grant.role === role && !("projectId" in grant));
}
function staff(identity: CommunityIdentity): "admin" | "bark-moderator" | null {
  if (identity.credential.scopes.includes("admin")) return "admin";
  return globalRole(identity, "bark-moderator") ? "bark-moderator" : null;
}
function publicCase(item: CaseState, now: number): ModerationCase {
  const r = item.report;
  const decision = item.decision;
  const appeal = item.appeal;
  const review = item.review;
  // The reporter's identity and opaque evidence refs are confined to the
  // private journal, even for staff/independent reviewer/affected owner.
  return structuredClone({
    synthetic: true,
    report: {
      id: r.id, target: r.target, reasonCode: r.reasonCode, policyArea: r.policyArea, severity: r.severity,
      createdAt: r.createdAt, dueAt: r.dueAt, evidenceCount: r.evidenceRefs.length,
    },
    status: review ? review.outcome === "upheld" ? "appeal-upheld" : "appeal-overturned" :
      appeal ? "appeal-pending" : decision ? decision.action === POLICY_PENDING ? "escalated" : "decided" :
      item.escalation ? "escalated" : "queued",
    overdue: !decision && now >= r.dueAt,
    decision: decision ? decisionFields(decision) : null,
    appeal: appeal ? {
      id: appeal.id, reportId: appeal.reportId, reason: appeal.reason, createdAt: appeal.createdAt,
      review: review ? reviewFields(review) : null,
    } : null,
  } satisfies ModerationCase);
}

/** Synthetic-only, single writer. Every mutation is one journal append,
 * including an appeal overturn (which atomically stops that action's effect).
 * Audit heads are not signatures, external timestamps or historic role proof. */
export class ModerationWorkspace {
  private readonly slaSeconds: Readonly<Record<Severity, number>>;
  private uncertain = false;
  /** The replay that the journal last vouched for. It names reporters and evidence: a # field
   * stays out of a logged or serialized service. */
  #kept?: Replayed;
  /** How far this service has read, also in a journal that vouches for nothing. */
  #seen: AuditCheckpoint = { count: 0, head: GENESIS };
  constructor(
    private readonly repository: CommunityRepository<ModerationAuditEntry>,
    private readonly options: ModerationWorkspaceOptions,
  ) {
    // TODO(frontier: F14): approved real-data purpose, confidentiality and retention policy before release.
    if (options.synthetic !== true || typeof options.clock !== "function" ||
        typeof options.canReport !== "function" || typeof options.ownerOf !== "function") unavailable();
    shape(options.slaSeconds, severities);
    for (const seconds of Object.values(options.slaSeconds)) {
      clockTime(seconds);
      if (seconds === 0) invalid();
    }
    this.slaSeconds = Object.freeze({ ...options.slaSeconds });
    this.state();
  }
  private state(): Replayed {
    if (this.uncertain) unavailable();
    try { return this.load(); } catch { return unavailable(); }
  }
  /** The replay of the whole journal as it is now. The kept one is only a start: on every call
   * the journal must confirm that it ends where that replay ended, and name what came after.
   * Without that, nothing is kept and every entry is read again. */
  private load(): Replayed {
    const reader = this.repository.all; // the one used is the one vouched for
    const added = (from: Replayed) => this.repository.since?.(from.checkpoint.count, from.lastId, reader);
    let state = this.#kept, news = state && added(state);
    if (!state || !news) {
      this.#kept = undefined;
      const entries = reader.call(this.repository), { count, head } = this.#seen;
      state = replay(entries);
      // An entry can only be added. A journal that lost or replaced one may have lost a hide with it.
      if (count > 0 && entries[count - 1]?.hash !== head) invalid();
      news = added(state);
      if (news) this.#kept = state;
    }
    if (news) advance(state, news);
    this.#seen = state.checkpoint;
    return state;
  }
  private now(state: Replayed): number {
    const now = this.options.clock();
    clockTime(now);
    if (now < state.lastAt) unavailable();
    return now;
  }
  /** Records one event and returns its case as the journal then has it. Host code has run since
   * the caller looked, so the event must fit the journal as it is now. An entry behind one that
   * it does not know would make the whole journal invalid for good. */
  private append(event: ModerationAuditEvent): CaseState {
    validateEvent(event);
    const { events, cases, checkpoint, lastAt } = this.state();
    if (events.has(event.id)) conflict();
    if (event.createdAt < lastAt) unavailable();
    // The caller has checked this step itself. So a refusal here means that the case has moved on.
    try { nextCase(cases, event); } catch { conflict(); }
    const fields = {
      synthetic: true as const, id: event.id, sequence: checkpoint.count + 1,
      previousHash: checkpoint.head, event: structuredClone(event),
    };
    const entry: ModerationAuditEntry = { ...fields, hash: digest(fields) };
    try { this.repository.append(entry); }
    catch { this.uncertain = true; unavailable(); }
    const stored = this.state(), item = stored.cases.get(event.kind === "report" ? event.id : event.reportId);
    // Accepted, yet not in the journal: as unknown an outcome as a failed write.
    if (!item || !stored.events.has(event.id)) { this.uncertain = true; return unavailable(); }
    return item;
  }
  private lookup(state: Replayed, reportId: string): CaseState {
    const item = state.cases.get(reportId);
    if (!item) return denied();
    return item;
  }
  private assertOwner(item: CaseState): void {
    if (this.options.ownerOf(item.report.target) !== item.report.affectedId) denied();
  }
  private independent(identity: CommunityIdentity, item: CaseState): boolean {
    const actor = identity.principalId;
    // TODO(Q06): roster and operational conflict process. No default assignments.
    return !!item.appeal && !!item.decision && !hasConflict(item, actor) &&
      actor !== item.decision.reviewerId && actor !== item.appeal.appellantId &&
      staff(identity) === null && globalRole(identity, "independent-reviewer") &&
      identity.roles.every(grant => grant.role === "independent-reviewer" && !("projectId" in grant)) &&
      this.options.reviewers?.isAssigned(actor, "moderation-workspace", item.appeal.id) === true;
  }
  report(identity: CommunityIdentity, input: ReportInput): { id: string } {
    const actor = principal(identity);
    reportInput(input);
    // Check authorization before lookup; retries also must retain current access.
    if (this.options.canReport(identity, input.target) !== true) denied();
    const affectedId = this.options.ownerOf(input.target);
    if (affectedId === null) denied();
    identifier(affectedId);
    const state = this.state();
    const prior = state.events.get(input.id);
    if (prior) {
      if (prior.kind !== "report" || prior.reporterId !== actor || prior.affectedId !== affectedId ||
          canonical(reportFields(prior)) !== canonical(input)) conflict();
      return { id: input.id };
    }
    const createdAt = this.now(state);
    const dueAt = createdAt + this.slaSeconds[input.severity];
    clockTime(dueAt);
    this.append({ ...structuredClone(input), kind: "report", reporterId: actor, affectedId, createdAt, dueAt });
    return { id: input.id };
  }
  queue(identity: CommunityIdentity, filter: QueueFilter = {}): readonly ModerationCase[] {
    principal(identity);
    shape(filter, [], ["policyArea", "severity"]);
    if (Object.hasOwn(filter, "policyArea")) choice(filter.policyArea, POLICY_AREAS);
    if (Object.hasOwn(filter, "severity")) choice(filter.severity, severities);
    const authority = staff(identity);
    if (!authority && !globalRole(identity, "independent-reviewer")) denied();
    const state = this.state();
    const now = this.now(state);
    return [...state.cases.values()]
      .filter(item => (authority ? !hasConflict(item, identity.principalId) : this.independent(identity, item)) &&
        (filter.policyArea === undefined || item.report.policyArea === filter.policyArea) &&
        (filter.severity === undefined || item.report.severity === filter.severity))
      .map(item => publicCase(item, now));
  }
  cases(identity: CommunityIdentity): readonly ModerationCase[] {
    const actor = principal(identity);
    const state = this.state();
    const now = this.now(state);
    return [...state.cases.values()].filter(item => item.decision && item.report.affectedId === actor &&
      this.options.ownerOf(item.report.target) === actor).map(item => publicCase(item, now));
  }
  decide(identity: CommunityIdentity, input: DecisionInput): ModerationCase {
    const actor = principal(identity);
    const authority = "bark-moderator" as const;
    if (!globalRole(identity, authority)) return denied();
    decisionInput(input);
    const state = this.state();
    const item = this.lookup(state, input.reportId);
    if (hasConflict(item, actor)) denied();
    this.assertOwner(item);
    const now = this.now(state);
    const prior = state.events.get(input.id);
    if (prior) {
      if (prior.kind !== "decision" || prior.reviewerId !== actor || prior.reportId !== input.reportId ||
          prior.requestedAction !== input.action || prior.reason !== input.reason) conflict();
      return publicCase(item, now);
    }
    if (item.decision) conflict();
    const action = effectiveAction(item.report.target, input.action);
    // Structural admission only. This cannot infer abuse or identity safety,
    // and no report automatically selects or executes an action.
    const content = financial(item.report.target) ? null : this.options.contentOf?.(item.report.target) ?? null;
    const admission = content === null ? "unavailable" : conservativeContentDecision(content).decision;
    return publicCase(this.append({
      ...input, kind: "decision", requestedAction: input.action, action, authority, admission,
      reviewerId: actor, policyVersion: MODERATION_WORKSPACE_POLICY_VERSION, createdAt: now,
    }), now);
  }
  appeal(identity: CommunityIdentity, input: AppealInput): { id: string } {
    const actor = principal(identity);
    appealInput(input);
    const state = this.state();
    const item = this.lookup(state, input.reportId);
    if (item.report.affectedId !== actor || !item.decision) denied();
    this.assertOwner(item);
    const prior = state.events.get(input.id);
    if (prior) {
      if (prior.kind !== "appeal" || prior.appellantId !== actor || prior.reportId !== input.reportId || prior.reason !== input.reason) conflict();
      return { id: input.id };
    }
    if (item.appeal) conflict();
    this.append({ ...input, kind: "appeal", appellantId: actor, createdAt: this.now(state) });
    return { id: input.id };
  }
  reviewAppeal(identity: CommunityIdentity, input: AppealReviewInput): ModerationCase {
    const actor = principal(identity);
    appealInput(input, true);
    const state = this.state();
    const item = this.lookup(state, input.reportId);
    if (!this.independent(identity, item)) denied();
    this.assertOwner(item);
    const now = this.now(state);
    const prior = state.events.get(input.id);
    if (prior) {
      if (prior.kind !== "appeal-review" || prior.reviewerId !== actor || prior.reportId !== input.reportId ||
          prior.outcome !== input.outcome || prior.reason !== input.reason) conflict();
      return publicCase(item, now);
    }
    if (item.review) conflict();
    return publicCase(this.append({ ...input, kind: "appeal-review", reviewerId: actor, authority: "independent-reviewer", createdAt: now }), now);
  }
  escalateOverdue(identity: CommunityIdentity): number {
    const actor = principal(identity);
    const authority = staff(identity);
    if (!authority) return denied();
    const state = this.state();
    const now = this.now(state);
    const due = [...state.cases.values()].filter(item =>
      !item.escalation && !item.decision && item.report.dueAt <= now && !hasConflict(item, actor));
    for (const { report } of due) {
      this.append({ kind: "sla-escalation", id: escalationId(report.id), reportId: report.id,
        createdAt: now, actorId: actor, authority });
    }
    return due.length;
  }
  private inForce(): InForce {
    const state = this.state();
    if (state.inForce) return state.inForce;
    const byTarget = new Map<string, CaseState[]>();
    for (const item of state.cases.values()) {
      if (!item.decision || item.review?.outcome === "overturned") continue;
      const key = targetKey(item.report.target), others = byTarget.get(key);
      if (others) others.push(item);
      else byTarget.set(key, [item]);
    }
    return state.inForce = byTarget;
  }
  /** Reads the journal, unless the caller brings the cases from its own read. */
  private active(target: ModerationWorkspaceTarget, action: WorkspaceDecision["action"], inForce?: InForce): readonly CaseState[] {
    if (financial(target)) return [];
    const items = ((inForce ?? this.inForce()).get(targetKey(target)) ?? []).filter(item => item.decision?.action === action);
    if (items.some(item => this.options.ownerOf(item.report.target) !== item.report.affectedId)) unavailable();
    return items;
  }
  isHidden(target: ModerationWorkspaceTarget): boolean {
    return this.active(target, "hide").length > 0;
  }
  isRemovedFromListings(target: ModerationWorkspaceTarget): boolean {
    return this.active(target, "remove-from-listing").length > 0;
  }
  isPostingRestricted(principalId: string): boolean {
    return this.active({ kind: "profile", id: principalId }, "restrict-posting").length > 0;
  }
  /** Neutral reported grounds, not verified safety or misconduct findings. */
  labels(target: ModerationWorkspaceTarget): readonly ModerationGround[] {
    return grounds(this.active(target, "label"));
  }
  /** The visibility effects now, from one read of the journal. As in the live
   * reads, a case whose owner no longer matches refuses only its own target. */
  view(): Required<Pick<SocialVisibility, "isHidden" | "isRemovedFromListings" | "labels">> {
    const inForce = this.inForce();
    return {
      isHidden: target => this.active(target, "hide", inForce).length > 0,
      isRemovedFromListings: target => this.active(target, "remove-from-listing", inForce).length > 0,
      labels: target => grounds(this.active(target, "label", inForce)),
    };
  }
  auditCheckpoint(): AuditCheckpoint {
    return { ...this.state().checkpoint };
  }
}
