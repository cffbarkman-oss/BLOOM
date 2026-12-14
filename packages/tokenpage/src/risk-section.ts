/**
 * The risk section of the token page view-model.
 *
 * The token page spec (docs/TOKEN_PAGE_SPEC.md section 4.4) asks for independent, named risk flags,
 * never a combined score, and for every flag to be stated on its own as observed, unknown or
 * unavailable. This module turns plain risk facts into that section. It is pure: every fact is
 * passed in, nothing is fetched, nothing is inferred, and the output is a value a renderer can draw
 * without deciding anything.
 *
 * The three states keep their meaning from the spec and from @bark/evidence:
 * - observed: a check ran and answered. The condition was found (present) or not found (absent).
 *   An absent condition is one observation about one flag; it is not a statement that the token is
 *   safe, and the section never says so.
 * - unknown: a check ran but the fact could not be resolved from the data it had.
 * - unavailable: no check could be made (no source, no method, not integrated).
 *
 * Unknown and unavailable rows are always kept as rows. They are never dropped, never counted as
 * observed and never sorted below an observed absence, so a missing answer cannot read as a clean
 * one.
 */

import type { Severity } from "./page.js";

export type RiskFactStatus = "observed" | "unknown" | "unavailable";

interface RiskFactBase {
  /** Stable identifier of the check, unique within one section. */
  id: string;
  /** What the check is about, for example "Mint authority". */
  label: string;
}

/** A check that ran and found the risk condition. */
export interface ObservedPresentRiskFact extends RiskFactBase {
  state: "observed";
  present: true;
  severity: Severity;
  /** One sentence a user can act on, never a score. */
  sentence: string;
  source: string;
  /** Unix seconds of the observation. */
  observedAt: number;
  /** Optional link or reference to the evidence behind the fact. */
  evidence?: string;
}

/** A check that ran and did not find the risk condition. This is not a safety verdict. */
export interface ObservedAbsentRiskFact extends RiskFactBase {
  state: "observed";
  present: false;
  /** One factual sentence, for example "mint authority revoked". */
  sentence: string;
  source: string;
  /** Unix seconds of the observation. */
  observedAt: number;
  evidence?: string;
}

/** A check that ran but could not resolve the fact. */
export interface UnknownRiskFact extends RiskFactBase {
  state: "unknown";
  /** Why the fact could not be resolved. */
  reason: string;
  source: string;
  /** Unix seconds of the attempt. */
  observedAt: number;
}

/** No check could be made for this flag. */
export interface UnavailableRiskFact extends RiskFactBase {
  state: "unavailable";
  /** Why no check could be made, for example "analysis not integrated". */
  reason: string;
}

export type RiskFact = ObservedPresentRiskFact | ObservedAbsentRiskFact | UnknownRiskFact | UnavailableRiskFact;

export interface RiskSectionRow {
  readonly id: string;
  readonly label: string;
  readonly state: RiskFactStatus;
  /** "present" or "absent" for observed rows; null when nothing was observed. */
  readonly finding: "present" | "absent" | null;
  /** Severity of a present finding; null on every other row. */
  readonly severity: Severity | null;
  /** The observed sentence, or the reason an unknown or unavailable row has no answer. */
  readonly text: string;
  /** Null only for unavailable rows, where no source was consulted. */
  readonly source: string | null;
  /** Null only for unavailable rows. */
  readonly observedAt: number | null;
  readonly evidence: string | null;
}

/**
 * Counts over the supplied flags only. "complete" means every supplied flag was observed; it says
 * nothing about flags nobody checked and never means the token has no risk.
 */
export interface RiskSectionCoverage {
  readonly total: number;
  readonly observed: number;
  readonly present: number;
  readonly absent: number;
  readonly unknown: number;
  readonly unavailable: number;
  /** "empty" when no facts were supplied: that is missing evidence, not an all-clear. */
  readonly summary: "complete" | "partial" | "none-observed" | "empty";
}

export interface RiskSection {
  /**
   * Present findings by severity (high, medium, low), then unknown, then unavailable, then observed
   * absences. Ties are ordered by id, so the same facts give the same section in any input order.
   */
  readonly rows: readonly RiskSectionRow[];
  /** The most severe present finding, or null when none was observed (which is not "no risk"). */
  readonly highest: RiskSectionRow | null;
  readonly coverage: RiskSectionCoverage;
}

const SEVERITY_RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
const GROUP_PRESENT = 0;
const GROUP_UNKNOWN = 3;
const GROUP_UNAVAILABLE = 4;
const GROUP_ABSENT = 5;

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** Messages name the fact by position and field only; rejected input is never echoed. */
function fail(index: number, message: string): never {
  throw new TypeError("risk fact " + String(index) + ": " + message);
}

function requireText(record: Record<string, unknown>, field: string, index: number): string {
  const value = record[field];
  if (!nonEmptyString(value)) fail(index, field + " must be a non-empty string");
  return value;
}

function requireObservedAt(record: Record<string, unknown>, index: number): number {
  const value = record.observedAt;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    fail(index, "observedAt must be a nonnegative integer of unix seconds");
  }
  return value;
}

function optionalEvidence(record: Record<string, unknown>, index: number): string | null {
  if (record.evidence === undefined) return null;
  return requireText(record, "evidence", index);
}

function toRow(fact: unknown, index: number): { row: RiskSectionRow; group: number } {
  if (typeof fact !== "object" || fact === null || Array.isArray(fact)) fail(index, "must be an object");
  const record = fact as Record<string, unknown>;
  const id = requireText(record, "id", index);
  const label = requireText(record, "label", index);

  switch (record.state) {
    case "observed": {
      const sentence = requireText(record, "sentence", index);
      const source = requireText(record, "source", index);
      const observedAt = requireObservedAt(record, index);
      const evidence = optionalEvidence(record, index);
      if (record.present === true) {
        const severity: unknown = record.severity;
        if (typeof severity !== "string" || !Object.hasOwn(SEVERITY_RANK, severity)) {
          fail(index, "a present finding needs a severity of low, medium or high");
        }
        const rated = severity as Severity;
        return {
          row: { id, label, state: "observed", finding: "present", severity: rated, text: sentence, source, observedAt, evidence },
          group: GROUP_PRESENT + SEVERITY_RANK[rated],
        };
      }
      if (record.present === false) {
        if (record.severity !== undefined) fail(index, "an absent finding carries no severity");
        return {
          row: { id, label, state: "observed", finding: "absent", severity: null, text: sentence, source, observedAt, evidence },
          group: GROUP_ABSENT,
        };
      }
      return fail(index, "an observed fact needs present set to true or false");
    }
    case "unknown": {
      const reason = requireText(record, "reason", index);
      const source = requireText(record, "source", index);
      const observedAt = requireObservedAt(record, index);
      return {
        row: { id, label, state: "unknown", finding: null, severity: null, text: reason, source, observedAt, evidence: null },
        group: GROUP_UNKNOWN,
      };
    }
    case "unavailable": {
      const reason = requireText(record, "reason", index);
      return {
        row: { id, label, state: "unavailable", finding: null, severity: null, text: reason, source: null, observedAt: null, evidence: null },
        group: GROUP_UNAVAILABLE,
      };
    }
    default:
      return fail(index, "state must be observed, unknown or unavailable");
  }
}

function summarize(total: number, observed: number): RiskSectionCoverage["summary"] {
  if (total === 0) return "empty";
  if (observed === total) return "complete";
  if (observed === 0) return "none-observed";
  return "partial";
}

/**
 * Build the risk section from plain facts. Malformed facts and duplicate ids are refused rather than
 * dropped or coerced, because either would change what the section claims was checked.
 */
export function buildRiskSection(facts: readonly RiskFact[]): RiskSection {
  if (!Array.isArray(facts)) throw new TypeError("risk facts must be an array");
  const entries = facts.map((fact, index) => toRow(fact, index));

  // A section holds a handful of flags, so a pairwise scan is enough and keeps the builder free of
  // collection state.
  entries.forEach((entry, index) => {
    if (entries.slice(0, index).some((earlier) => earlier.row.id === entry.row.id)) fail(index, "id repeats an earlier fact");
  });

  entries.sort((a, b) => a.group - b.group || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0));
  const rows = entries.map((entry) => entry.row);

  let present = 0;
  let absent = 0;
  let unknown = 0;
  let unavailable = 0;
  for (const row of rows) {
    if (row.finding === "present") present += 1;
    else if (row.finding === "absent") absent += 1;
    else if (row.state === "unknown") unknown += 1;
    else unavailable += 1;
  }
  const observed = present + absent;

  return {
    rows,
    highest: rows[0]?.finding === "present" ? rows[0] : null,
    coverage: { total: rows.length, observed, present, absent, unknown, unavailable, summary: summarize(rows.length, observed) },
  };
}
