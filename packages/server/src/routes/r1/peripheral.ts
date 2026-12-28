import { requireReconCompliance } from "@bark/compliance";
/** The R1 peripheral reads are opt-in synthetic host bindings. No session, payment,
 * posting, moderation or support mutation port is available to these routes. */
import {
  accountView, communityView, supportView, pending,
  type R1AccountView, type R1CommunityView, type R1SupportView, type R1Source,
  type CommunitySnapshot, type R1Announcement, type R1ChatMessage, type R1CommunityEvent, type R1ModerationState,
  type R1Appeal, type R1MarkupNode, type R1PostAttribution,
  type SupportSnapshot, type R1CaseCategory, type R1CaseStatus, type R1FinancialImpact,
  type R1ReferenceKind, type R1CaseRole, type R1CaseEntryType, type R1Reconciliation, type R1PaymentState,
  type R1SupportPayment, type R1SupportCase, type R1SupportEntry,
} from "@bark/api";
import type {
  CommunityQueries, CommunityIdentity, CommunityPost, Attribution, MarkupNode,
  ModerationState, AppealRecord, CommunityEvent,
} from "@bark/community";
import type { AccountContext } from "../launchpad/ports.js";

type MaybePromise<T> = T | Promise<T>;

interface SyntheticScope extends AccountContext {
  readonly synthetic: true;
  readonly principalId: string;
  /** Snapshot observation time supplied by the host, not the HTTP request clock. */
  readonly observedAt: string;
}

export interface R1CommunityBinding extends SyntheticScope {
  readonly projectId: string;
  readonly viewer: CommunityIdentity;
  /** Host must select a fixture-only repository for the exact account/mode/event/project scope. */
  readonly queries: Pick<CommunityQueries, "announcements" | "chat" | "feed" | "ownModeration" | "ownAppeals">;
}

// These structural interfaces are satisfied by the existing support CaseRepository,
// without making the API/server depend on a new domain package or importing payment operations.
interface SupportCaseRecord {
  readonly id: string;
  readonly category: R1CaseCategory;
  readonly summary: string;
  readonly openedAt: string;
  readonly updatedAt: string;
  readonly status: R1CaseStatus;
  readonly financialImpact: R1FinancialImpact;
  readonly references: readonly { readonly kind: R1ReferenceKind }[];
  readonly reconciliations: readonly R1Reconciliation[];
  readonly corrections: readonly { readonly kind: "record-correction" | "restore-mishandled" }[];
  readonly compensations: readonly unknown[];
  readonly paymentInstructions: readonly { readonly state: R1PaymentState }[];
  readonly flags: readonly "compliance-review-required"[];
  readonly intendedNotifications: readonly unknown[];
  readonly version: number;
  readonly resolution?: { readonly summary: string };
}
interface SupportCaseHistory {
  readonly id: string;
  readonly caseId: string;
  readonly actorId: string;
  readonly role: R1CaseRole;
  readonly at: string;
  readonly type: R1CaseEntryType;
  readonly synthetic?: true;
  readonly summary?: string;
  readonly text?: string;
  readonly status?: R1CaseStatus;
  readonly financialImpact?: R1FinancialImpact;
  readonly reference?: { readonly kind: R1ReferenceKind };
  readonly observation?: R1Reconciliation;
  readonly instruction?: { readonly state: R1PaymentState };
  readonly resolution?: { readonly summary: string };
}
export interface R1SupportBinding extends SyntheticScope {
  /** Host-supplied authorized case IDs; never a route/query selector. No blanket all() read. */
  readonly caseIds: readonly string[];
  readonly repository: {
    get(caseId: string): SupportCaseRecord | undefined;
    history(caseId: string): readonly SupportCaseHistory[];
  };
}

export interface R1PeripheralPorts {
  readonly community?: (context: AccountContext, principalId: string, projectId: string) => MaybePromise<R1CommunityBinding | null>;
  readonly support?: (context: AccountContext, principalId: string) => MaybePromise<R1SupportBinding | null>;
}

const SNAPSHOT_LIMIT = 50;

function sameScope(scope: SyntheticScope | null, context: AccountContext, principalId: string): scope is SyntheticScope {
  return scope !== null && scope.synthetic === true &&
    scope.account.id === context.account.id && scope.account.mode === context.account.mode &&
    (scope.account.mode !== "event" || (context.account.mode === "event" && scope.account.eventId === context.account.eventId)) &&
    scope.beneficiaryId === context.beneficiaryId && scope.principalId === principalId &&
    typeof scope.observedAt === "string" && Number.isFinite(Date.parse(scope.observedAt));
}

function observed<T>(source: string, observedAt: string, value: T, truncated: boolean): R1Source<T> {
  return { synthetic: true, evidence: { state: "observed", source, observedAt, value, coverage: truncated ? "truncated" : "observed" } };
}

function invalid(): never { throw new Error("Invalid synthetic view source"); }
function string(value: string): string { return typeof value === "string" ? value : invalid(); }
function integer(value: number): number { return Number.isSafeInteger(value) ? value : invalid(); }
function choose<T extends string>(value: T, choices: readonly T[]): T { return choices.includes(value) ? value : invalid(); }

function markup(node: MarkupNode): R1MarkupNode {
  const text = string(node.text);
  switch (node.kind) {
    case "text":
    case "strong":
    case "emphasis":
    case "code":
      return { kind: node.kind, text };
    case "link":
      // Do not expose executable URLs. Domain queries have already replayed the
      // allowlisted post; preserve the typed label but suppress unreviewed link targets.
      return { kind: "text", text };
    default:
      return invalid();
  }
}

function attribution(attribution: Attribution): R1PostAttribution {
  // Existing posting/replay admits unknown/unavailable verification only. Do not
  // promote an accidentally supplied observed value to verified attribution.
  const common = {
    verification: { state: attribution.verification.state === "unknown" ? "unknown" as const : "unavailable" as const },
    statement: choose(attribution.statement, ["creator-statement", "user-statement"]),
    endorsement: "not-implied" as const,
  };
  return attribution.origin === "bark" ? { origin: "bark", ...common } :
    attribution.origin === "x" ? { origin: "x", ...common,
      post: { postId: string(attribution.post.postId), claimedHandle: string(attribution.post.claimedHandle) } } : invalid();
}

function postView(post: CommunityPost, projectId: string): R1Announcement | R1ChatMessage {
  if (post.projectId !== projectId) return invalid();
  const base = { id: string(post.id), projectId, content: post.content.map(markup), createdAt: integer(post.createdAt),
    attribution: attribution(post.attribution) };
  switch (post.kind) {
    case "announcement": return { ...base, kind: "announcement", authorRole: choose(post.authorRole, ["creator"]) };
    case "chat": return { ...base, kind: "chat" };
  }
}

function moderationView(moderation: ModerationState, projectId: string): R1ModerationState {
  const a = moderation.action;
  if (a.projectId !== projectId) return invalid();
  const action = {
    id: string(a.id), projectId, action: choose(a.action, ["hide", "remove", "restrict"]),
    role: choose(a.role, ["creator", "project-moderator", "bark-moderator", "independent-reviewer"]),
    ground: choose(a.ground, ["spam", "harassment", "threatening-content", "prohibited-link", "impersonation-report", "scam-report"]),
    reason: string(a.reason), createdAt: integer(a.createdAt),
  };
  if (moderation.state === "active") return { state: "active", action };
  if (moderation.state !== "reversed") return invalid();
  const r = moderation.reversal;
  return { state: "reversed", action, reversal: {
    role: choose(r.role, ["creator", "project-moderator", "bark-moderator", "independent-reviewer"]),
    reason: string(r.reason), createdAt: integer(r.createdAt),
  } };
}

function appealView(record: AppealRecord, viewer: CommunityIdentity): R1Appeal {
  const a = record.appeal;
  if (a.appellantId !== viewer.principalId) return invalid();
  const appeal = { id: string(a.id), actionId: string(a.actionId), reason: string(a.reason), createdAt: integer(a.createdAt) };
  if (record.state === "pending") return { state: "pending", appeal };
  if (record.state !== "decided") return invalid();
  return { state: "decided", appeal, decision: {
    outcome: choose(record.decision.outcome, ["upheld", "overturned"]),
    reason: string(record.decision.reason), createdAt: integer(record.decision.createdAt),
  } };
}

function eventView(event: CommunityEvent, projectId: string): R1CommunityEvent {
  if (event.projectId !== projectId) return invalid();
  const base = { id: string(event.id), projectId, sequence: integer(event.sequence), recordedAt: integer(event.recordedAt) };
  return event.kind === "community-post" ? { ...base, kind: "community-post" } :
    event.kind === "community-visibility-changed" ? { ...base, kind: "community-visibility-changed", refresh: "project-posts" } :
    invalid();
}

async function communitySnapshot(ports: R1PeripheralPorts | undefined, context: AccountContext,
    principalId: string, projectId: string): Promise<R1Source<CommunitySnapshot> | undefined> {
  const binding = await ports?.community?.(context, principalId, projectId);
  if (!binding || !sameScope(binding, context, principalId) || binding.projectId !== projectId ||
      binding.viewer.principalId !== principalId || !binding.viewer.credential.scopes.includes("read")) return undefined;
  const { queries, viewer } = binding;
  requireReconCompliance("publication");
  const options = { limit: SNAPSHOT_LIMIT };
  // All five reads are viewer-specific; never query the raw audit log or use an admin view.
  const announcements = queries.announcements(viewer, projectId, options);
  const chat = queries.chat(viewer, projectId, options);
  const moderation = queries.ownModeration(viewer, projectId, options);
  const appeals = queries.ownAppeals(viewer, projectId, options);
  const feed = queries.feed(viewer, projectId, options);
  const value: CommunitySnapshot = {
    announcements: announcements.items.map(post => {
      const dto = postView(post, projectId);
      return dto.kind === "announcement" ? dto : invalid();
    }),
    chat: chat.items.map(post => {
      const dto = postView(post, projectId);
      return dto.kind === "chat" ? dto : invalid();
    }),
    moderation: moderation.items.map(({ moderation }) => moderationView(moderation, projectId)),
    appeals: appeals.items.map(({ record }) => appealView(record, viewer)),
    feed: feed.items.map(event => eventView(event, projectId)),
  };
  return observed("community.synthetic-query", binding.observedAt, value,
    [announcements, chat, moderation, appeals, feed].some(page => page.nextCursor !== undefined));
}

function payment(source: { readonly state: R1PaymentState }): R1SupportPayment {
  // TODO(frontier: F15) Imported payment state is not authority or a settled payment.
  return { state: choose(source.state, ["proposed", "approved", "executed"]), amount: pending("F15"), settlement: pending("F4") };
}

function reconciliation(value: R1Reconciliation): R1Reconciliation {
  if (value.state === "unknown" || value.state === "unavailable") return { state: value.state };
  if (value.state !== "observed") return invalid();
  return { state: "observed", verdict: choose(value.verdict, ["matched", "mismatched", "unresolved"]) };
}

function referenceKind(kind: R1ReferenceKind): R1ReferenceKind {
  return choose(kind, ["receipt", "quote", "consent", "reconciliation", "claim", "moderation", "appeal", "project", "account", "evidence"]);
}

function impact(impact: R1FinancialImpact): R1FinancialImpact {
  return choose(impact, ["unknown", "money-related", "not-money-related"]);
}
function caseStatus(status: R1CaseStatus): R1CaseStatus {
  return choose(status, ["open", "in-progress", "waiting-on-user", "resolved"]);
}

function historyView(item: SupportCaseHistory): R1SupportEntry {
  const base = {
    id: string(item.id), role: choose(item.role, ["requester", "support-agent", "reviewer", "system"]),
    at: string(item.at), type: item.type,
  };
  switch (item.type) {
    case "opened":
      return { ...base, summary: string(item.summary!), financialImpact: impact(item.financialImpact!) };
    case "note":
      // Keep staff notes and AI drafts private.
      return base;
    case "response-recorded":
      return { ...base, summary: string(item.text!) };
    case "financial-impact-recorded":
      return { ...base, financialImpact: impact(item.financialImpact!) };
    case "reference-linked":
      return { ...base, referenceKind: referenceKind(item.reference!.kind) };
    case "reconciliation-recorded":
      return { ...base, reconciliation: reconciliation(item.observation!) };
    case "status-changed":
      return { ...base, status: caseStatus(item.status!),
        ...(item.status === "resolved" ? { summary: string(item.resolution!.summary) } : {}) };
    case "payment-instruction-recorded":
      return { ...base, payment: payment(item.instruction!) };
    case "correction-recorded":
    case "compensation-recorded":
    case "compliance-review-required":
    case "notification-intended":
      return base;
    default:
      return invalid();
  }
}

function supportCase(record: SupportCaseRecord, entries: readonly SupportCaseHistory[], caseId: string): R1SupportCase {
  return {
    id: caseId, category: choose(record.category, ["trading", "launch", "claims", "moderation", "account"]),
    summary: string(record.summary), openedAt: string(record.openedAt), updatedAt: string(record.updatedAt),
    status: caseStatus(record.status), financialImpact: impact(record.financialImpact),
    // IDs are not scope-checked links; only the linked kind can be presented safely.
    references: record.references.map(link => ({ kind: referenceKind(link.kind), state: "unavailable" })),
    reconciliations: record.reconciliations.map(reconciliation),
    corrections: record.corrections.map(correction => ({ kind: choose(correction.kind, ["record-correction", "restore-mishandled"]) })),
    compensations: record.compensations.map(() => ({ state: "recorded", amount: pending("F15") })),
    paymentInstructions: record.paymentInstructions.map(payment),
    flags: record.flags.map(flag => choose(flag, ["compliance-review-required"])),
    intendedNotifications: record.intendedNotifications.map(() => ({ state: "intended", delivery: "unknown" })),
    // The window keeps the newest entries, oldest first, because the view has no continuation.
    version: integer(record.version), history: entries.slice(-SNAPSHOT_LIMIT).map(historyView),
    historyCoverage: entries.length > SNAPSHOT_LIMIT ? "truncated" : "observed",
    ...(record.status === "resolved" ? { resolution: { summary: string(record.resolution!.summary) } } : {}),
  };
}

async function supportSnapshot(ports: R1PeripheralPorts | undefined, context: AccountContext, principalId: string):
    Promise<R1Source<SupportSnapshot> | undefined> {
  const binding = await ports?.support?.(context, principalId);
  if (!binding || !sameScope(binding, context, principalId)) return undefined;
  const items: R1SupportCase[] = [];
  let truncated = binding.caseIds.length > SNAPSHOT_LIMIT;
  const seen = new Set<string>();
  for (const caseId of binding.caseIds.slice(0, SNAPSHOT_LIMIT)) {
    if (typeof caseId !== "string" || !caseId || seen.has(caseId)) return undefined;
    seen.add(caseId);
    const record = binding.repository.get(caseId);
    const history = binding.repository.history(caseId);
    // Host scope alone is insufficient to turn an unrelated case into an authorized
    // record. This provisional requester read requires its own open entry and a
    // consistent synthetic journal; any mismatch suppresses the entire result.
    if (!record || record.id !== caseId || history[0]?.type !== "opened" || history[0].role !== "requester" ||
        history[0].actorId !== principalId || record.version !== history.length ||
        history.some(entry => entry.caseId !== caseId || entry.synthetic !== true)) return undefined;
    items.push(supportCase(record, history, caseId));
    if (history.length > SNAPSHOT_LIMIT) truncated = true;
  }
  return observed("support.synthetic-journal", binding.observedAt, { items }, truncated);
}

export async function readPeripheral(ports: R1PeripheralPorts | undefined, context: AccountContext, principalId: string,
    screen: "R1-08" | "R1-09" | "R1-10", projectId?: string): Promise<R1AccountView | R1CommunityView | R1SupportView> {
  switch (screen) {
    case "R1-08": return accountView(context.account.mode);
    case "R1-09":
      if (!projectId) return invalid();
      return communityView(context.account.mode, projectId, await communitySnapshot(ports, context, principalId, projectId));
    case "R1-10": return supportView(context.account.mode, await supportSnapshot(ports, context, principalId));
  }
}
