import { isProxy } from "node:util/types";
import { NO_TARGET_SET } from "./product-metrics.js";

/**
 * Private-alpha measures M01-M16, recorded with no target set (owner pick O6).
 *
 * Definitions follow docs/bark/product/alpha-metrics/README.md section 2.
 * Waves and roles follow docs/bark/product/private-alpha/DRAFT-Q11-Q16.md
 * (A6, A7, A9 and A37-A39). Nothing here collects, stores or reads data.
 * Collection waits for the Q05 legal basis. Until then, reports say
 * `collecting: false` and take synthetic input only.
 */

export type AlphaWave = 1 | 2 | 3;
export type AlphaRole = "experienced_trader" | "beginner" | "creator" | "community_organizer";
export type AlphaMetricId =
  | "M01" | "M02" | "M03" | "M04" | "M05" | "M06" | "M07" | "M08"
  | "M09" | "M10" | "M11" | "M12" | "M13" | "M14" | "M15" | "M16";

/** Stores and meters the measures read (spec section 2.2). Nothing is collected yet. */
export type AlphaMetricSource =
  | "invite_records" | "waitlist_records" | "product_events" | "facilitator_notes" | "quiz_answers"
  | "session_linkage" | "defect_tracker" | "support_records" | "incident_log" | "survey_answers"
  | "survey_exposures" | "pro_interest_records" | "ai_meter" | "provider_prices" | "provider_invoices"
  | "data_call_counters";

/** The states of docs/evidence.md. A missing value is null, never 0. */
export type AlphaEvidence = "observed" | "unknown" | "unavailable";

export interface AlphaWavePlan {
  readonly wave: AlphaWave;
  /** Cumulative unique participants once the wave is full. */
  readonly participants: number;
}

/** A6: waves of 15, 30 and 60 people. Counts are cumulative and unique. */
export const ALPHA_WAVES: readonly AlphaWavePlan[] = Object.freeze([
  Object.freeze({ wave: 1, participants: 15 }),
  Object.freeze({ wave: 2, participants: 30 }),
  Object.freeze({ wave: 3, participants: 60 }),
]);

export interface AlphaRolePlan {
  readonly role: AlphaRole;
  /** People with this role in the full cohort. */
  readonly cohort: number;
}

/** A7: the approved pilot mix of 60. A9: each participant has one role. */
export const ALPHA_ROLES: readonly AlphaRolePlan[] = Object.freeze([
  Object.freeze({ role: "experienced_trader", cohort: 30 }),
  Object.freeze({ role: "beginner", cohort: 15 }),
  Object.freeze({ role: "creator", cohort: 10 }),
  Object.freeze({ role: "community_organizer", cohort: 5 }),
]);

export interface AlphaMetricDefinition {
  readonly id: AlphaMetricId;
  readonly name: string;
  readonly unit: string;
  readonly denominator: string;
  /** Every source must be observed for the measure to be observed. */
  readonly sources: readonly AlphaMetricSource[];
  /** A term the spec has not defined yet. While set, the measure is unavailable. */
  readonly undefinedTerm: string | null;
  readonly target: typeof NO_TARGET_SET;
}

function metric(id: AlphaMetricId, name: string, unit: string, denominator: string,
  sources: readonly AlphaMetricSource[], undefinedTerm: string | null = null): AlphaMetricDefinition {
  return Object.freeze({ id, name, unit, denominator, sources: Object.freeze([...sources]), undefinedTerm, target: NO_TARGET_SET });
}

/** Spec section 2 table, rows M01-M16. No row carries a target (O6, A38). */
export const ALPHA_METRICS: readonly AlphaMetricDefinition[] = Object.freeze([
  metric("M01", "Invitations sent, used, expired", "count, per wave and role", "invitations sent", ["invite_records"]),
  metric("M02", "Waitlist size and wait time", "count; days from join to invite",
    "none: size at the snapshot; wait is a per-person median", ["waitlist_records"]),
  metric("M03", "Critical-journey starts and completions", "count per journey; completion as a ratio of starts",
    "journey starts as accepted events; repeats count, not people", ["product_events"]),
  metric("M04", "Unaided completion", "journeys completed without facilitator help / journeys attempted, per journey",
    "journeys attempted, as observed by a facilitator", ["facilitator_notes"]),
  metric("M05", "Scenario comprehension", "correct / asked, per question, per wave",
    "scenario questions asked", ["quiz_answers"]),
  metric("M06", "Return use within 14 days", "returning participants / participants with a first session",
    "consented participants with a first session", ["session_linkage"], "useful session"),
  metric("M07", "Defects by severity", "count by severity (S1-S4) per wave", "none: an absolute count", ["defect_tracker"]),
  metric("M08", "Support cases by category", "count per category per wave", "none: an absolute count", ["support_records"]),
  metric("M09", "Incidents by level", "count by level (S1/S2)", "none: an absolute count", ["incident_log"]),
  metric("M10", "Willingness-to-pay answers by arm", "count per answer per arm; share of arm respondents",
    "respondents in that arm, by wave of first exposure", ["survey_answers"]),
  metric("M11", "Pro interest opt-ins by arm", "count per arm; share of arm participants who reached screen 4",
    "arm participants who reached screen 4, from exposure rows", ["pro_interest_records", "survey_exposures"]),
  metric("M12", "AI cost per active user per month", "USD in total; USD per consented active user: median and p90",
    "consented active users in the month", ["ai_meter", "provider_prices"]),
  metric("M13", "Data cost per active user per month", "USD in total; USD per consented active user: median and p90",
    "consented active users in the month", ["provider_invoices", "data_call_counters"]),
  metric("M14", "AI calls per active user per week", "count in total; per consented active user: median and p90",
    "consented active users in the ISO week", ["ai_meter"]),
  metric("M15", "Cost per research session", "USD per session, per calendar month",
    "research sessions by consented active users in the month",
    ["ai_meter", "provider_prices", "provider_invoices", "data_call_counters"], "research session"),
  metric("M16", "Feature usage: views per surface", "count per surface per wave; share of accepted view events",
    "accepted view events in the wave, not people", ["product_events"]),
]);

/** Every source a measure reads, in first-use order. */
export const ALPHA_METRIC_SOURCES: readonly AlphaMetricSource[] = Object.freeze(ALPHA_METRICS
  .flatMap(definition => definition.sources)
  .filter((source, position, all) => all.indexOf(source) === position));

/** Spec section 2 and A39 exclude these as measures of success. */
export const ALPHA_METRICS_EXCLUDED: readonly string[] = Object.freeze([
  "trading frequency",
  "trade volume as a success measure",
  "participant profit",
  "leaderboards",
  "rankings by money made",
]);

export interface AlphaCellRef {
  readonly wave: AlphaWave;
  readonly role: AlphaRole;
}

export interface AlphaParticipantCount extends AlphaCellRef {
  /** Cumulative unique participants with this role by this wave (A6, A29). */
  readonly count: number;
}

/** Access records (A23, A31), which need no analytics consent. */
export type AlphaParticipantsInput =
  | { readonly state: "unknown" | "unavailable" }
  | { readonly state: "observed"; readonly cells: readonly AlphaParticipantCount[] };

/** An observed source lists the cells it attests. Any cell it leaves out is unknown, not 0. */
export type AlphaSourceInput =
  | { readonly source: AlphaMetricSource; readonly state: "unknown" | "unavailable" }
  | { readonly source: AlphaMetricSource; readonly state: "observed"; readonly cells: readonly AlphaCellRef[] };

export interface AlphaMetricsInput {
  readonly synthetic: true;
  /** Null when the access records cannot be supplied. */
  readonly participants: AlphaParticipantsInput | null;
  /** A source left out is unavailable. */
  readonly sources: readonly AlphaSourceInput[];
}

export type AlphaCount =
  | { readonly state: "observed"; readonly count: number }
  | { readonly state: "unknown" | "unavailable"; readonly count: null };

export interface AlphaSourceEvidence {
  readonly source: AlphaMetricSource;
  readonly state: AlphaEvidence;
}

export interface AlphaMetricCell {
  readonly id: AlphaMetricId;
  readonly target: typeof NO_TARGET_SET;
  /**
   * The weakest source state: unavailable, then unknown, then observed.
   * The figure itself comes from the stores once Q05 allows collection.
   */
  readonly state: AlphaEvidence;
  readonly sources: readonly AlphaSourceEvidence[];
  readonly undefinedTerm: string | null;
}

export interface AlphaRoleReport {
  readonly role: AlphaRole;
  readonly participants: AlphaCount;
  /** One cell per measure, in ALPHA_METRICS order. */
  readonly metrics: readonly AlphaMetricCell[];
}

export interface AlphaWaveReport {
  readonly wave: AlphaWave;
  /** Planned cumulative participants (A6). */
  readonly planned: number;
  /** Observed only when all four roles are observed. */
  readonly participants: AlphaCount;
  readonly roles: readonly AlphaRoleReport[];
}

export interface AlphaMetricsReport {
  readonly synthetic: true;
  /** No collection or storage of real data until Q05 is answered. */
  readonly collecting: false;
  readonly excluded: readonly string[];
  readonly waves: readonly AlphaWaveReport[];
}

function plainFields(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || isProxy(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.length !== keys.length || !ownKeys.every(key => typeof key === "string" && keys.includes(key))) return null;
  const fields: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) return null;
    fields[key] = descriptor.value;
  }
  return fields;
}

/** A copy of a dense plain array, or null for proxies, holes, accessors or extra keys. */
function plainList(value: unknown): unknown[] | null {
  if (isProxy(value) || !Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
      Reflect.ownKeys(value).length !== value.length + 1) return null;
  const copy: unknown[] = [];
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) return null;
    copy.push(descriptor.value);
  }
  return copy;
}

function waveOf(value: unknown): AlphaWave | null {
  return value === 1 || value === 2 || value === 3 ? value : null;
}

function roleOf(value: unknown): AlphaRole | null {
  return ALPHA_ROLES.find(plan => plan.role === value)?.role ?? null;
}

function sourceOf(value: unknown): AlphaMetricSource | null {
  return ALPHA_METRIC_SOURCES.find(source => source === value) ?? null;
}

/** A non-negative safe integer; -0 is refused rather than rewritten. */
function countOf(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && !Object.is(value, -0) ? value : null;
}

function cellOf(fields: Record<string, unknown>): AlphaCellRef | null {
  const wave = waveOf(fields.wave);
  const role = roleOf(fields.role);
  return wave === null || role === null ? null : Object.freeze({ wave, role });
}

function sameCell(a: AlphaCellRef, b: AlphaCellRef): boolean {
  return a.wave === b.wave && a.role === b.role;
}

function coveredCells(value: unknown): readonly AlphaCellRef[] | null {
  const list = plainList(value);
  if (!list) return null;
  const cells: AlphaCellRef[] = [];
  for (const item of list) {
    const fields = plainFields(item, ["wave", "role"]);
    const cell = fields && cellOf(fields);
    if (!cell || cells.some(seen => sameCell(seen, cell))) return null;
    cells.push(cell);
  }
  return Object.freeze(cells);
}

/** A6 and A29: counts never fall from one wave to the next and fit the wave size. */
function participantCells(value: unknown): readonly AlphaParticipantCount[] | null {
  const list = plainList(value);
  if (!list) return null;
  const cells: AlphaParticipantCount[] = [];
  for (const item of list) {
    const fields = plainFields(item, ["wave", "role", "count"]);
    const cell = fields && cellOf(fields);
    const count = fields && countOf(fields.count);
    if (!cell || count === null || cells.some(seen => sameCell(seen, cell))) return null;
    cells.push(Object.freeze({ wave: cell.wave, role: cell.role, count }));
  }
  for (const plan of ALPHA_WAVES) {
    const total = cells.reduce((sum, cell) => cell.wave === plan.wave ? sum + cell.count : sum, 0);
    if (total > plan.participants) return null;
  }
  const falls = cells.some(later => cells.some(earlier =>
    earlier.role === later.role && earlier.wave < later.wave && earlier.count > later.count));
  return falls ? null : Object.freeze(cells);
}

function participantsInput(value: unknown): AlphaParticipantsInput | null {
  if (value === null) return Object.freeze({ state: "unavailable" });
  const observed = plainFields(value, ["state", "cells"]);
  if (observed) {
    const cells = participantCells(observed.cells);
    return observed.state === "observed" && cells ? Object.freeze({ state: "observed", cells }) : null;
  }
  const missing = plainFields(value, ["state"]);
  return missing && (missing.state === "unknown" || missing.state === "unavailable")
    ? Object.freeze({ state: missing.state }) : null;
}

function sourceInput(value: unknown): AlphaSourceInput | null {
  const observed = plainFields(value, ["source", "state", "cells"]);
  if (observed) {
    const source = sourceOf(observed.source);
    const cells = coveredCells(observed.cells);
    return source && observed.state === "observed" && cells ? Object.freeze({ source, state: "observed", cells }) : null;
  }
  const missing = plainFields(value, ["source", "state"]);
  const source = missing && sourceOf(missing.source);
  return missing && source && (missing.state === "unknown" || missing.state === "unavailable")
    ? Object.freeze({ source, state: missing.state }) : null;
}

function sourceInputs(value: unknown): readonly AlphaSourceInput[] | null {
  const list = plainList(value);
  if (!list) return null;
  const supplied: AlphaSourceInput[] = [];
  for (const item of list) {
    const input = sourceInput(item);
    if (!input || supplied.some(seen => seen.source === input.source)) return null;
    supplied.push(input);
  }
  return Object.freeze(supplied);
}

function missingOf(states: readonly AlphaEvidence[]): "unknown" | "unavailable" {
  return states.includes("unavailable") ? "unavailable" : "unknown";
}

function sourceEvidence(supplied: readonly AlphaSourceInput[], source: AlphaMetricSource, at: AlphaCellRef): AlphaEvidence {
  const input = supplied.find(candidate => candidate.source === source);
  if (!input) return "unavailable";
  if (input.state !== "observed") return input.state;
  return input.cells.some(cell => sameCell(cell, at)) ? "observed" : "unknown";
}

function metricCell(definition: AlphaMetricDefinition, supplied: readonly AlphaSourceInput[], at: AlphaCellRef): AlphaMetricCell {
  const evidence = Object.freeze(definition.sources.map(source =>
    Object.freeze({ source, state: sourceEvidence(supplied, source, at) })));
  const states = evidence.map(item => item.state);
  const state: AlphaEvidence = definition.undefinedTerm !== null ? "unavailable"
    : states.every(value => value === "observed") ? "observed" : missingOf(states);
  return Object.freeze({ id: definition.id, target: definition.target, state, sources: evidence, undefinedTerm: definition.undefinedTerm });
}

function participantCount(participants: AlphaParticipantsInput, at: AlphaCellRef): AlphaCount {
  if (participants.state !== "observed") return Object.freeze({ state: participants.state, count: null });
  const cell = participants.cells.find(candidate => sameCell(candidate, at));
  return cell ? Object.freeze({ state: "observed", count: cell.count }) : Object.freeze({ state: "unknown", count: null });
}

function waveReport(plan: AlphaWavePlan, participants: AlphaParticipantsInput, supplied: readonly AlphaSourceInput[]): AlphaWaveReport {
  const roles = Object.freeze(ALPHA_ROLES.map(({ role }): AlphaRoleReport => {
    const at = { wave: plan.wave, role };
    return Object.freeze({
      role,
      participants: participantCount(participants, at),
      metrics: Object.freeze(ALPHA_METRICS.map(definition => metricCell(definition, supplied, at))),
    });
  }));
  const counts = roles.map(report => report.participants);
  let total = 0;
  for (const count of counts) {
    if (count.state !== "observed") {
      const missing = missingOf(counts.map(item => item.state));
      return Object.freeze({ wave: plan.wave, planned: plan.participants, participants: Object.freeze({ state: missing, count: null }), roles });
    }
    total += count.count;
  }
  return Object.freeze({ wave: plan.wave, planned: plan.participants, participants: Object.freeze({ state: "observed", count: total }), roles });
}

/**
 * Report each measure per wave and role, beside the participant counts.
 * A missing source gives unknown or unavailable, never 0.
 * Only an attested cell is observed, and a genuine zero must be stated.
 * Malformed, non-synthetic or unlisted input returns null: no partial report.
 * Trading frequency and profit are not inputs and cannot become measures.
 */
export function reportAlphaMetrics(input: AlphaMetricsInput): AlphaMetricsReport | null {
  const fields = plainFields(input, ["synthetic", "participants", "sources"]);
  if (!fields || fields.synthetic !== true) return null;
  const participants = participantsInput(fields.participants);
  const supplied = sourceInputs(fields.sources);
  if (!participants || !supplied) return null;
  return Object.freeze({
    synthetic: true,
    collecting: false,
    excluded: ALPHA_METRICS_EXCLUDED,
    waves: Object.freeze(ALPHA_WAVES.map(plan => waveReport(plan, participants, supplied))),
  });
}
