import { hasMoneyHistory, replayCase } from "./case.js";
import { ROUTING_CATEGORIES, type RoutingCategory } from "./routing.js";
import { assertNoSecrets } from "./secrets.js";
import type { CaseEntry } from "./types.js";
import { timestamp } from "./validate.js";

/** TODO(Q06): approved reporting window, service targets, calendar and staffing.
 * All durations are elapsed milliseconds, never promises or escalation triggers. */
export interface SlaReportPolicy {
  readonly windowMs: number;
  readonly responseTargetsMs: Readonly<Record<RoutingCategory, number>>;
  readonly resolutionTargetsMs: Readonly<Record<RoutingCategory, number>>;
}

export interface SlaMetric {
  readonly targetMs: number | null;
  readonly observedCount: number;
  readonly pendingCount: number;
  readonly breachedCount: number;
  readonly metCount: number;
  readonly unavailableCount: number;
  readonly meanElapsedMs: number | null;
}

export interface SlaCategoryReport {
  readonly category: RoutingCategory | "unrouted";
  readonly caseCount: number;
  readonly firstResponse: SlaMetric;
  readonly resolution: SlaMetric;
}

export interface SlaReport {
  readonly synthetic: true;
  readonly basis: "reporting-only";
  readonly evaluatedAt: string;
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly categories: readonly SlaCategoryReport[];
}

export interface SlaCaseHistory {
  readonly category: RoutingCategory | null;
  readonly entries: readonly CaseEntry[];
}

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function validateSlaReportPolicy(policy: SlaReportPolicy): void {
  assertNoSecrets(policy);
  if (!policy || Object.keys(policy).length !== 3 || !positive(policy.windowMs)) throw new Error("Invalid SLA policy");
  for (const targets of [policy.responseTargetsMs, policy.resolutionTargetsMs]) {
    if (!targets || Object.keys(targets).length !== ROUTING_CATEGORIES.length ||
        !ROUTING_CATEGORIES.every(category => Object.hasOwn(targets, category) && positive(targets[category]))) {
      throw new Error("Invalid SLA targets");
    }
  }
}

function validInstant(ms: number): string {
  if (!Number.isSafeInteger(ms) || !Number.isFinite(new Date(ms).valueOf())) throw new Error("SLA window exceeds clock range");
  const iso = new Date(ms).toISOString();
  timestamp(iso);
  return iso;
}

interface Row {
  readonly response: number | null;
  readonly resolution: number | null;
  readonly age: number;
}

function metric(rows: readonly Row[], field: "response" | "resolution", targetMs: number | null): SlaMetric {
  let observedCount = 0, pendingCount = 0, breachedCount = 0, metCount = 0, unavailableCount = 0;
  let elapsed = 0n;
  for (const row of rows) {
    const duration = row[field];
    if (duration !== null) {
      observedCount++;
      elapsed += BigInt(duration);
    }
    if (targetMs === null) unavailableCount++;
    else if ((duration ?? row.age) > targetMs) breachedCount++;
    else if (duration !== null) metCount++;
    else pendingCount++;
  }
  return { targetMs, observedCount, pendingCount, breachedCount, metCount, unavailableCount,
    meanElapsedMs: observedCount ? Number(elapsed / BigInt(observedCount)) : null };
}

/** A reporting-only opening cohort [windowStart, windowEnd], evaluated as of a
 * single injected instant. Current unresolved/reopened cases have no resolution
 * duration; all evidence is local synthetic record data, not service promises. */
export function supportSlaReport(histories: readonly SlaCaseHistory[], policy: SlaReportPolicy, clock: () => string): SlaReport {
  validateSlaReportPolicy(policy);
  assertNoSecrets(histories);
  if (!Array.isArray(histories)) throw new Error("Invalid SLA histories");
  const evaluatedAt = clock();
  const now = timestamp(evaluatedAt);
  const start = now - policy.windowMs;
  const windowStart = validInstant(start);
  const categories = [...ROUTING_CATEGORIES, "unrouted"] as const;
  const grouped = new Map(categories.map(category => [category, [] as Row[]]));
  const seen = new Set<string>();
  for (const history of histories as readonly SlaCaseHistory[]) {
    if (!history || typeof history !== "object" || Object.keys(history).length !== 2 ||
        !Object.hasOwn(history, "category") || !Object.hasOwn(history, "entries") ||
        !Array.isArray(history.entries)) throw new Error("Invalid SLA history");
    const { category } = history;
    const entries: readonly CaseEntry[] = history.entries;
    if (category !== null && !ROUTING_CATEGORIES.includes(category)) throw new Error("Invalid SLA category");
    if (!entries.every(entry => entry.synthetic === true)) throw new Error("Non-synthetic SLA history");
    const record = replayCase(entries);
    if (seen.has(record.id)) throw new Error("Duplicate SLA case");
    seen.add(record.id);
    const opened = timestamp(record.openedAt);
    if (timestamp(record.updatedAt) > now) throw new Error("SLA clock precedes case history");
    if (opened < start) continue;
    const first = entries.find(entry => entry.type === "response-recorded");
    const lastResolution = record.status === "resolved" && !hasMoneyHistory(entries)
      ? [...entries].reverse().find(entry => entry.type === "status-changed" && entry.status === "resolved")
      : undefined;
    grouped.get(category ?? "unrouted")!.push({ age: now - opened,
      response: first ? timestamp(first.at) - opened : null,
      resolution: lastResolution ? timestamp(lastResolution.at) - opened : null });
  }
  return {
    synthetic: true, basis: "reporting-only", evaluatedAt, windowStart, windowEnd: evaluatedAt,
    categories: categories.map(category => {
      const rows = grouped.get(category)!;
      return { category, caseCount: rows.length,
        firstResponse: metric(rows, "response", category === "unrouted" ? null : policy.responseTargetsMs[category]),
        resolution: metric(rows, "resolution", category === "unrouted" ? null : policy.resolutionTargetsMs[category]) };
    }),
  };
}
