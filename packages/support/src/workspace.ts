import { createHash } from "node:crypto";
import { isProxy } from "node:util/types";
import { describeAttachment, type AttachmentMetadata } from "./attachments.js";
import { replayCase, type CaseRepository } from "./case.js";
import { exportCase, type CaseExport, type SupportRetentionPolicy } from "./export.js";
import { launchCaseNextStep, type LaunchCaseView } from "./launch-case-next-step.js";
import { RoutingError, SupportRouting, type RoutingCategory, type RoutingSnapshot, type SupportRoutingConfig } from "./routing.js";
import { assertNoSecrets } from "./secrets.js";
import { supportSlaReport, validateSlaReportPolicy, type SlaReport, type SlaReportPolicy } from "./sla-report.js";
import { timestamp } from "./validate.js";
import type { CaseEntry } from "./types.js";

export interface SupportPrincipal {
  readonly principalId: string;
  readonly role: "requester" | "admin";
}

export interface SupportWorkspaceConfig {
  readonly synthetic: true;
  readonly routing: SupportRoutingConfig;
  readonly sla: SlaReportPolicy;
  readonly retention: SupportRetentionPolicy;
}

export class SupportWorkspaceError extends Error {
  override readonly name = "SupportWorkspaceError";
  constructor(readonly code: "denied" | "invalid" | "conflict" | "unavailable") {
    super("Support workspace " + code);
  }
}
function fail(code: SupportWorkspaceError["code"]): never {
  throw new SupportWorkspaceError(code);
}
function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(value);
}
function plain(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || isProxy(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) ||
      Reflect.ownKeys(value).length !== keys.length || !keys.every(key => {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        return descriptor?.enumerable && "value" in descriptor;
      })) return fail("invalid");
  return value as Record<string, unknown>;
}
function version(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || Object.is(value, -0)) return fail("invalid");
  return value;
}
function checkPrincipal(principal: SupportPrincipal, admin = false): void {
  const value = plain(principal, ["principalId", "role"]);
  if (!identifier(value.principalId) || (value.role !== "requester" && value.role !== "admin") ||
      (admin && value.role !== "admin")) fail("denied");
  try { assertNoSecrets(value); } catch { fail("denied"); }
}

export type AttachedMetadata = AttachmentMetadata & { readonly version: number };
export interface SupportQueues {
  readonly synthetic: true;
  readonly queues: readonly { readonly queueId: string; readonly cases: readonly RoutingSnapshot[] }[];
  readonly unassigned: readonly RoutingSnapshot[];
}

// Bind process-local sidecars to the immutable opening identity. A broken
// host repository that replaces a case ID must not disclose old sidecars.
function openingBinding(history: readonly CaseEntry[]): string {
  const opening = history[0];
  if (opening.type !== "opened") fail("unavailable");
  return createHash("sha256").update(JSON.stringify([opening.caseId, opening.id,
    opening.actorId, opening.subjectId, opening.at])).digest("hex");
}

const MAX_CASES = 500;
const MAX_ENTRIES = 500;
const MAX_ATTACHMENTS = 20;

/** Trusted-host synthetic workspace. Routing and metadata are process-local,
 * separate from the append-only case journal; no content bytes, payment port,
 * identity provider, scheduling or external delivery. */
export class SupportWorkspace {
  readonly synthetic = true as const;
  private readonly routing: SupportRouting;
  private readonly policy: SupportWorkspaceConfig;
  private readonly bindings = new Map<string, string>();
  private readonly attachments = new Map<string, AttachmentMetadata[]>();

  constructor(private readonly repository: CaseRepository, config: SupportWorkspaceConfig, private readonly clock: () => string) {
    try {
      assertNoSecrets(config);
      plain(config, ["synthetic", "routing", "sla", "retention"]);
      if (config.synthetic !== true) fail("invalid");
      plain(config.retention, ["retentionMs", "deletion"]);
      if (config.retention.deletion !== "frontier-pending" ||
          (config.retention.retentionMs !== null && (!Number.isSafeInteger(config.retention.retentionMs) ||
            config.retention.retentionMs <= 0))) fail("invalid");
      validateSlaReportPolicy(config.sla);
      this.routing = new SupportRouting(config.routing);
      this.policy = structuredClone(config);
    } catch { fail("invalid"); }
  }

  private history(caseId: string, principal?: SupportPrincipal): readonly CaseEntry[] {
    if (!identifier(caseId)) fail("invalid");
    try { assertNoSecrets(caseId); } catch { fail("invalid"); }
    let history: readonly CaseEntry[];
    try { history = this.repository.history(caseId); }
    catch { return fail("unavailable"); }
    if (!Array.isArray(history) || history.length === 0) fail("denied");
    if (history.length > MAX_ENTRIES) fail("unavailable");
    let record;
    try { record = replayCase(history); } catch { return fail("unavailable"); }
    const first = history[0];
    if (record.id !== caseId || !history.every(entry => entry.synthetic === true) ||
        first.type !== "opened" || first.role !== "requester") fail("denied");
    if (principal?.role === "requester" && first.actorId !== principal.principalId) fail("denied");
    const bound = this.bindings.get(caseId);
    if (bound !== undefined && bound !== openingBinding(history)) fail("unavailable");
    return history;
  }

  private now(history: readonly CaseEntry[] = []): string {
    try {
      const at = this.clock();
      if (history.length && timestamp(at) < timestamp(history[history.length - 1].at)) fail("unavailable");
      timestamp(at);
      return at;
    } catch { return fail("unavailable"); }
  }

  exportCase(principal: SupportPrincipal, caseId: string): CaseExport {
    checkPrincipal(principal);
    const history = this.history(caseId, principal);
    try {
      return exportCase(history, principal, this.attachments.get(caseId) ?? [], this.policy.retention, this.now(history));
    } catch { return fail("unavailable"); }
  }

  /** What the owner's launch case waits for, and the next step. Read-only. An admin is denied, and so is
   * another requester. A case that is not about a launch is `invalid`. */
  launchNextStep(principal: SupportPrincipal, caseId: string): LaunchCaseView {
    checkPrincipal(principal);
    if (principal.role !== "requester") fail("denied");
    const history = this.history(caseId, principal);
    const result = launchCaseNextStep(history, principal.principalId, this.now(history));
    if (result.status === "shown") return result.view;
    return fail(result.reason === "not-owner" ? "denied" : result.reason === "not-launch-case" ? "invalid" : "unavailable");
  }

  attach(principal: SupportPrincipal, caseId: string, input: unknown): AttachedMetadata {
    checkPrincipal(principal);
    if (principal.role !== "requester") fail("denied");
    const history = this.history(caseId, principal);
    this.now(history);
    const payload = plain(input, ["mimeType", "content", "expectedVersion"]);
    const expected = version(payload.expectedVersion);
    const rows = this.attachments.get(caseId) ?? [];
    if (rows.length !== expected) fail("conflict");
    if (rows.length >= MAX_ATTACHMENTS || (!this.attachments.has(caseId) && this.attachments.size >= MAX_CASES)) fail("unavailable");
    let metadata: AttachmentMetadata;
    try { metadata = describeAttachment({ mimeType: payload.mimeType, content: payload.content }); }
    catch { return fail("invalid"); }
    if (rows.some(row => row.sha256 === metadata.sha256)) fail("conflict");
    const next = [...rows, metadata];
    this.attachments.set(caseId, next);
    this.bindings.set(caseId, openingBinding(history));
    return { ...structuredClone(metadata), version: next.length };
  }

  assign(principal: SupportPrincipal, caseId: string, input: unknown): RoutingSnapshot {
    checkPrincipal(principal, true);
    const history = this.history(caseId);
    const at = this.now(history);
    try { assertNoSecrets(input); } catch { fail("invalid"); }
    const existing = this.routing.get(caseId);
    if (existing && existing.history.length >= MAX_ENTRIES) fail("unavailable");
    if (!existing && this.routing.all().length >= MAX_CASES) fail("unavailable");
    // Routing state has its own compare-and-set version.
    const kind = (input as { kind?: unknown } | null)?.kind;
    if (kind === "route") {
      const body = plain(input, ["kind", "category", "language", "expectedVersion"]);
      if (version(body.expectedVersion) !== (existing?.version ?? 0) || existing) fail("conflict");
      if (typeof body.language !== "string" || typeof body.category !== "string") fail("invalid");
      try {
        const routed = this.routing.route(caseId, body.category as RoutingCategory, body.language, principal.principalId, at, 0);
        this.bindings.set(caseId, openingBinding(history));
        return routed;
      }
      catch (error) { return fail(error instanceof RoutingError ? error.code : "invalid"); }
    }
    if (kind === "reassign") {
      const body = plain(input, ["kind", "queueId", "expectedVersion"]);
      const expected = version(body.expectedVersion);
      if (!existing || existing.version !== expected) fail("conflict");
      if (typeof body.queueId !== "string") fail("invalid");
      try { return this.routing.reassign(caseId, body.queueId, principal.principalId, at, expected); }
      catch (error) { return fail(error instanceof RoutingError ? error.code : "invalid"); }
    }
    return fail("invalid");
  }

  queues(principal: SupportPrincipal): SupportQueues {
    checkPrincipal(principal, true);
    const all = this.routing.all();
    const now = this.now();
    for (const assignment of all) {
      const history = this.history(assignment.caseId);
      if (timestamp(now) < timestamp(history[history.length - 1].at) ||
          timestamp(now) < timestamp(assignment.history[assignment.history.length - 1].at)) fail("unavailable");
    }
    return { synthetic: true, queues: this.routing.queueIds().map(queueId => ({
      queueId, cases: this.routing.queue(queueId),
    })), unassigned: all.filter(row => row.assignment.state === "unavailable") };
  }

  sla(principal: SupportPrincipal): SlaReport {
    checkPrincipal(principal, true);
    try {
      const records = this.repository.all();
      if (records.length > MAX_CASES) fail("unavailable");
      const now = this.now();
      return supportSlaReport(records.map(record => {
        const entries = this.history(record.id);
        const routing = this.routing.get(record.id);
        if (routing && timestamp(routing.history[routing.history.length - 1].at) > timestamp(now)) fail("unavailable");
        return { category: routing?.category ?? null, entries };
      }), this.policy.sla, () => now);
    } catch { return fail("unavailable"); }
  }
}
