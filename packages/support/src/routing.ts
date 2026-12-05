/** Synthetic local assignment metadata, independent of financial assessments.
 * A route selects a queue, not an obligation, authorization or payment.
 */
import { assertNoSecrets } from "./secrets.js";
import { timestamp } from "./validate.js";

export const ROUTING_CATEGORIES = Object.freeze(["wallet", "fees", "claims", "account", "abuse"] as const);
export type RoutingCategory = typeof ROUTING_CATEGORIES[number];
export interface RoutingRule {
  readonly category: RoutingCategory;
  /** Exact language tag, case-insensitive. Omitted means category default. */
  readonly language?: string;
  readonly queueId: string;
}
export interface SupportRoutingConfig {
  readonly synthetic: true;
  readonly queues: readonly string[];
  readonly rules: readonly RoutingRule[];
}

export type Assignment =
  | { readonly state: "assigned"; readonly queueId: string }
  | { readonly state: "unavailable" };

export interface RoutingEvent {
  readonly synthetic: true;
  readonly caseId: string;
  readonly version: number;
  readonly kind: "routed" | "reassigned";
  readonly actorId: string;
  readonly at: string;
  readonly category: RoutingCategory;
  readonly language: string;
  readonly assignment: Assignment;
  readonly previous: Assignment | null;
}

export interface RoutingSnapshot {
  readonly synthetic: true;
  readonly caseId: string;
  readonly category: RoutingCategory;
  readonly language: string;
  readonly version: number;
  readonly assignment: Assignment;
  readonly history: readonly RoutingEvent[];
}

export class RoutingError extends Error {
  override readonly name = "RoutingError";
  constructor(readonly code: "invalid" | "conflict" | "unavailable") {
    super(code === "invalid" ? "Invalid support routing data" :
      code === "conflict" ? "Support routing revision conflict" : "Support routing capacity unavailable");
  }
}

const MAX_QUEUES = 64;
const MAX_RULES = 256;
const MAX_CASES = 4096;
const MAX_HISTORY = 128;

function invalid(): never { throw new RoutingError("invalid"); }
function conflict(): never { throw new RoutingError("conflict"); }
function unavailable(): never { throw new RoutingError("unavailable"); }

function screen(value: unknown): void {
  try { assertNoSecrets(value); } catch { invalid(); }
}

function shape(value: unknown, keys: readonly string[], optional: readonly string[] = []): void {
  // The whole input is screened before any access; non-plain objects, getters
  // and proxies were rejected by the existing secret intake boundary.
  if (value === null || typeof value !== "object" || Array.isArray(value) ||
      !keys.every(key => Object.hasOwn(value, key)) ||
      Object.keys(value).some(key => !keys.includes(key) && !optional.includes(key))) invalid();
}
function identifier(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(value)) invalid();
}
function categoryLabel(value: unknown): asserts value is RoutingCategory {
  if (!ROUTING_CATEGORIES.includes(value as RoutingCategory)) invalid();
}

/** Bounded language label, not identity, locale detection or language verification. */
function languageLabel(value: unknown): string {
  if (typeof value !== "string" || value.length > 35 ||
      !/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,3}$/.test(value)) invalid();
  return value.toLowerCase();
}

function time(value: unknown): number {
  try { return timestamp(value); } catch { return invalid(); }
}

function natural(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0 || Object.is(value, -0)) invalid();
}

function assignment(value: Assignment): void {
  if (!value || typeof value !== "object") invalid();
  if (value.state === "unavailable") shape(value, ["state"]);
  else if (value.state === "assigned") {
    shape(value, ["state", "queueId"]);
    identifier(value.queueId);
  } else invalid();
}
function sameAssignment(a: Assignment, b: Assignment): boolean {
  return a.state === "unavailable" ? b.state === "unavailable" :
    b.state === "assigned" && a.queueId === b.queueId;
}

/** Reconstruct the assignment from an append-only sequence. Replay validates
 * shape, revision, identity, chronology and prior assignment. It does not
 * reinterpret historical decisions under a new routing configuration.
 */
export function replayRouting(events: readonly RoutingEvent[]): RoutingSnapshot {
  screen(events);
  if (!Array.isArray(events) || events.length === 0 || events.length > MAX_HISTORY) invalid();
  let prior: RoutingEvent | undefined;
  for (const event of events) {
    shape(event, ["synthetic", "caseId", "version", "kind", "actorId", "at", "category", "language", "assignment", "previous"]);
    if (event.synthetic !== true) invalid();
    identifier(event.caseId);
    identifier(event.actorId);
    categoryLabel(event.category);
    if (languageLabel(event.language) !== event.language) invalid();
    const now = time(event.at);
    assignment(event.assignment);
    natural(event.version);
    if (!prior) {
      if (event.version !== 1 || event.kind !== "routed" || event.previous !== null) invalid();
    } else {
      if (event.kind !== "reassigned" || event.version !== prior.version + 1 ||
          event.caseId !== prior.caseId || event.category !== prior.category || event.language !== prior.language ||
          now < time(prior.at) || event.previous === null || event.assignment.state !== "assigned") invalid();
      assignment(event.previous);
      if (!sameAssignment(prior.assignment, event.previous) || sameAssignment(prior.assignment, event.assignment)) invalid();
    }
    prior = event;
  }
  if (!prior) return invalid();
  return structuredClone({
    synthetic: true,
    caseId: prior.caseId, category: prior.category, language: prior.language,
    version: prior.version, assignment: prior.assignment, history: events,
  });
}

/** Process-local, bounded, single-writer queue metadata. The trusted host binds
 * case subjects, actors and permissions before calling this internal workspace.
 * Configuration is a local snapshot only. TODO(Q06): staffing and queue ownership.
 */
export class SupportRouting {
  private readonly queues: ReadonlySet<string>;
  private readonly rules: ReadonlyMap<string, string>;
  private readonly records = new Map<string, RoutingSnapshot>();

  constructor(config: SupportRoutingConfig) {
    screen(config);
    shape(config, ["synthetic", "queues", "rules"]);
    if (config.synthetic !== true || !Array.isArray(config.queues) || !Array.isArray(config.rules) ||
        config.queues.length > MAX_QUEUES || config.rules.length > MAX_RULES) invalid();
    const queues = new Set<string>();
    const rules = new Map<string, string>();
    for (const id of config.queues) {
      identifier(id);
      if (queues.has(id)) invalid();
      queues.add(id);
    }
    for (const rule of config.rules) {
      shape(rule, ["category", "queueId"], ["language"]);
      categoryLabel(rule.category);
      identifier(rule.queueId);
      const language = Object.hasOwn(rule, "language") ? languageLabel(rule.language) : "";
      const key = JSON.stringify([rule.category, language]);
      if (!queues.has(rule.queueId) || rules.has(key)) invalid();
      rules.set(key, rule.queueId);
    }
    this.queues = queues;
    this.rules = rules;
  }

  /** Exact language rule, then category default. Missing rules remain unavailable. */
  route(caseId: string, category: RoutingCategory, language: string, actorId: string, at: string, expectedVersion: number): RoutingSnapshot {
    screen([caseId, category, language, actorId, at, expectedVersion]);
    identifier(caseId);
    categoryLabel(category);
    language = languageLabel(language);
    identifier(actorId);
    time(at);
    natural(expectedVersion);
    if (expectedVersion !== 0 || this.records.has(caseId)) conflict();
    if (this.records.size >= MAX_CASES) unavailable();
    const queueId = this.rules.get(JSON.stringify([category, language])) ?? this.rules.get(JSON.stringify([category, ""]));
    const assignment: Assignment = queueId === undefined ? { state: "unavailable" } : { state: "assigned", queueId };
    return this.store([{ synthetic: true, caseId, version: 1, kind: "routed", actorId, at,
      category, language, assignment, previous: null }]);
  }

  /** An explicit local queue transfer, never a financial decision or escalation timer. */
  reassign(caseId: string, queueId: string, actorId: string, at: string, expectedVersion: number): RoutingSnapshot {
    screen([caseId, queueId, actorId, at, expectedVersion]);
    identifier(caseId);
    identifier(queueId);
    identifier(actorId);
    const now = time(at);
    natural(expectedVersion);
    if (!this.queues.has(queueId)) invalid();
    const record = this.records.get(caseId);
    if (!record || record.version !== expectedVersion) return conflict();
    if (record.history.length >= MAX_HISTORY) unavailable();
    if (now < time(record.history[record.history.length - 1].at) ||
        (record.assignment.state === "assigned" && record.assignment.queueId === queueId)) invalid();
    return this.store([...record.history, { synthetic: true, caseId, version: record.version + 1,
      kind: "reassigned", actorId, at, category: record.category, language: record.language,
      assignment: { state: "assigned", queueId }, previous: record.assignment }]);
  }

  get(caseId: string): RoutingSnapshot | undefined {
    screen(caseId);
    identifier(caseId);
    const record = this.records.get(caseId);
    return record ? structuredClone(record) : undefined;
  }

  queueIds(): readonly string[] {
    return [...this.queues];
  }

  all(): readonly RoutingSnapshot[] {
    return [...this.records.values()].sort((a, b) => a.caseId < b.caseId ? -1 : a.caseId > b.caseId ? 1 : 0)
      .map(record => structuredClone(record));
  }

  /** Queue membership reflects current assignment, oldest queue entry first.
   * The host decides case visibility and whether closed cases belong in its worklist.
   */
  queue(queueId: string): readonly RoutingSnapshot[] {
    screen(queueId);
    identifier(queueId);
    if (!this.queues.has(queueId)) invalid();
    return [...this.records.values()].filter(record => record.assignment.state === "assigned" && record.assignment.queueId === queueId)
      .sort((a, b) => time(a.history[a.history.length - 1].at) - time(b.history[b.history.length - 1].at) ||
        (a.caseId < b.caseId ? -1 : a.caseId > b.caseId ? 1 : 0))
      .map(record => structuredClone(record));
  }

  private store(events: readonly RoutingEvent[]): RoutingSnapshot {
    const next = replayRouting(events);
    this.records.set(next.caseId, next);
    return structuredClone(next);
  }
}
