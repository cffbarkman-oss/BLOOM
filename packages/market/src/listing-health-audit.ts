/**
 * Read-only health audit over a whole listing registry. It joins three views per project:
 *
 * - the current record, through summarizeListingRecords;
 * - the retained revisions, through summarizeListingHistory;
 * - the Bark-only admission policy, evaluated again on the origin subject the host supplies.
 *
 * A listing is admissible only when all three are present, unambiguous, free of anomalies
 * and in agreement, the policy admits the subject, and the record is still listed.
 * Everything else gets at least one blocker. Absent evidence is a gap, never a pass.
 *
 * Each blocker has one kind, and the kinds stay apart in the report status:
 * - "contradiction": the inputs are malformed, ambiguous or disagree with each other;
 * - "gap": something needed for the decision was not supplied;
 * - "policy": the inputs agree, and the listing is not an admitted one.
 *
 * Malformed entries are reported and never repaired or dropped. Only an input that is not
 * a set of three arrays throws TypeError. The audit does no I/O, reads no clock and never
 * modifies its input. "admitted" is a listing decision, not a statement about any token.
 */
import { isDeepStrictEqual } from "node:util";
import type { ProjectId } from "@bark/project";
import { barkOnlyAdmission, type AdmissionDecision, type AdmissionReason, type AdmissionState, type AdmissionSubject } from "./admission.js";
import type { ListingHistory, ListingRecord, ListingStatus } from "./listing.js";
import {
  LISTING_ANOMALY_CODES, LISTING_ORIGINS, LISTING_STATUSES, summarizeListingHistory, summarizeListingRecords,
  type ListingAnomaly, type ListingAnomalyCode, type ListingAuditSummary, type ListingHistoryAudit, type ListingOrigin,
} from "./listing-report.js";

export type ListingBlockerKind = "contradiction" | "gap" | "policy";

/** Every admission blocker with its kind. The key order is the report order. */
export const LISTING_BLOCKER_KINDS = Object.freeze({
  /** The current record has at least one record-local anomaly. */
  "record-anomaly": "contradiction",
  /** More than one record carries this id, so none of them is authoritative. */
  "duplicate-record": "contradiction",
  /** The record status is pending, refused, delisted or not recognized. */
  "not-listed": "policy",
  "history-missing": "gap",
  "duplicate-history": "contradiction",
  /** The history entry has no revision list to read. */
  "history-malformed": "contradiction",
  "history-anomaly": "contradiction",
  /** The history's own current record differs from the registry record. */
  "history-record-mismatch": "contradiction",
  "subject-missing": "gap",
  /** More than one subject carries this id, so the policy is applied to none. */
  "duplicate-subject": "contradiction",
  /** The policy cannot be applied to the subject as supplied. */
  "subject-malformed": "contradiction",
  /** The recorded origin state differs from the subject's. */
  "origin-state-mismatch": "contradiction",
  /** Launch origin is unknown or unavailable. */
  "policy-pending": "policy",
  /** The observed origin is external, so Bark-only admission refuses it. */
  "policy-refused": "policy",
  /** The recorded state or reason is not what the policy decides for the subject. */
  "policy-decision-mismatch": "contradiction",
  /** Same state and reason, but resting on other evidence references. */
  "policy-evidence-mismatch": "contradiction",
} as const satisfies Record<string, ListingBlockerKind>);
export type ListingAdmissionBlocker = keyof typeof LISTING_BLOCKER_KINDS;
export const LISTING_ADMISSION_BLOCKERS: readonly ListingAdmissionBlocker[] =
  Object.freeze(Object.keys(LISTING_BLOCKER_KINDS) as ListingAdmissionBlocker[]);

export interface MarketListingHealthInput {
  /** Current registry records, one per project. */
  readonly records: readonly ListingRecord[];
  /** Retained revisions, one entry per project, in any order. */
  readonly histories: readonly ListingHistory[];
  /** Origin subjects for the policy, one per project, in any order. */
  readonly subjects: readonly AdmissionSubject[];
}

/** Worst finding first: "flagged" (contradiction), "incomplete" (gap), "blocked" (policy).
 * "admitted" means that every listing is admissible. "empty" means nothing was supplied,
 * so nothing was audited.
 */
export type MarketListingHealthStatus = "empty" | "flagged" | "incomplete" | "blocked" | "admitted";

export interface ListingPolicyOutcome {
  readonly state: AdmissionState;
  readonly reason: AdmissionReason;
  /** Fact behind the decision: unknown and unavailable stay distinct. */
  readonly origin: ListingOrigin;
}

export interface MarketListingHealthRow {
  /** Position in the supplied records. */
  readonly position: number;
  readonly id: ProjectId | null;
  /** The recorded status, or null when it is not recognized. */
  readonly status: ListingStatus | null;
  /** The policy applied again to the one supplied subject; null when it could not be. */
  readonly policy: ListingPolicyOutcome | null;
  readonly admissible: boolean;
  /** In LISTING_ADMISSION_BLOCKERS order; empty exactly when admissible. */
  readonly blockers: readonly ListingAdmissionBlocker[];
}

export interface ListingHistoryAnomaly extends ListingAnomaly {
  /** Position in the supplied histories; `position` is the revision within that history. */
  readonly history: number;
}

/** A history or subject that no supplied record accounts for. */
export interface UnmatchedListingInput {
  readonly source: "history" | "subject";
  readonly position: number;
  readonly id: ProjectId | null;
}

export interface MarketListingHealthReport {
  readonly status: MarketListingHealthStatus;
  readonly total: number;
  readonly admissible: number;
  readonly blocked: number;
  /** Status, reason and origin tallies plus anomalies of the current records. */
  readonly records: ListingAuditSummary;
  readonly histories: {
    readonly total: number;
    /** Entries without a readable revision list. They add nothing to the other figures. */
    readonly malformed: number;
    readonly revisions: number;
    readonly admissions: number;
    readonly delists: number;
    readonly originChanges: number;
    readonly anomalies: readonly ListingHistoryAnomaly[];
  };
  /** Policy outcomes over the records. The four figures add up to `total`. */
  readonly byPolicyState: Readonly<Record<AdmissionState | "unevaluated", number>>;
  /** Kept per source: a broken current record is normally also its history's last
   * revision, so a sum would count one defect twice.
   */
  readonly anomaliesByCode: {
    readonly records: Readonly<Record<ListingAnomalyCode, number>>;
    readonly histories: Readonly<Record<ListingAnomalyCode, number>>;
  };
  /** Number of records held back by each blocker. One record can count under several. */
  readonly blockersByCode: Readonly<Record<ListingAdmissionBlocker, number>>;
  /** One row per record, in input order. */
  readonly listings: readonly MarketListingHealthRow[];
  readonly unmatched: readonly UnmatchedListingInput[];
}

type Loose = Record<string, unknown>;

interface HistoryEntry {
  readonly id: ProjectId | null;
  readonly record: unknown;
  /** Null when the entry has no revision list. */
  readonly audit: ListingHistoryAudit | null;
}

interface SubjectEntry {
  readonly id: ProjectId | null;
  /** Null when the policy cannot be applied to the subject. */
  readonly outcome: { readonly origin: ListingOrigin; readonly decision: AdmissionDecision } | null;
}

function looseOf(value: unknown): Loose {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Loose : {};
}

function idFrom(value: unknown): ProjectId | null {
  return typeof value === "string" ? value : null;
}

/** A dense copy, so a hole in a sparse array is audited as a bad entry. */
function denseList(value: unknown, label: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new TypeError(`${label} must be an array`);
  return Array.from(value as readonly unknown[]);
}

function zeroTally<T extends string>(keys: readonly T[]): Record<T, number> {
  return Object.fromEntries(keys.map(key => [key, 0])) as Record<T, number>;
}

function tallyCodes(anomalies: readonly ListingAnomaly[]): Record<ListingAnomalyCode, number> {
  const tally = zeroTally(LISTING_ANOMALY_CODES);
  for (const { code } of anomalies) tally[code]++;
  return tally;
}

function auditHistory(value: unknown): HistoryEntry {
  const { record, history } = looseOf(value);
  if (!Array.isArray(history)) return { id: idFrom(looseOf(record).id), record, audit: null };
  const audit = summarizeListingHistory({ record, history: Array.from(history as readonly unknown[]) } as ListingHistory);
  return { id: audit.id, record, audit };
}

function applyPolicy(value: unknown): SubjectEntry {
  const subject = looseOf(value);
  const id = idFrom(subject.projectId);
  const origin = LISTING_ORIGINS.find(state => state === looseOf(subject.origin).status);
  if (id === null || origin === undefined) return { id, outcome: null };
  try {
    return { id, outcome: { origin, decision: barkOnlyAdmission.evaluate(subject as unknown as AdmissionSubject) } };
  } catch {
    // The policy refuses unknown origin values and malformed evidence by throwing.
    return { id, outcome: null };
  }
}

/** Entries grouped by id. The null prototype keeps ids such as "__proto__" ordinary keys. */
function groupById<T extends { readonly id: ProjectId | null }>(entries: readonly T[]): Record<string, T[]> {
  const groups: Record<string, T[]> = Object.create(null);
  for (const entry of entries) if (entry.id !== null) (groups[entry.id] ??= []).push(entry);
  return groups;
}

/** Audit a listing registry against its history and the Bark-only policy. */
export function summarizeMarketListingHealth(input: MarketListingHealthInput): MarketListingHealthReport {
  const { records, histories, subjects } = looseOf(input);
  const recordList = denseList(records, "Listing records");
  const historyEntries = denseList(histories, "Listing histories").map(auditHistory);
  const subjectEntries = denseList(subjects, "Admission subjects").map(applyPolicy);

  const recordSummary = summarizeListingRecords(recordList as readonly ListingRecord[]);
  const recordEntries = recordList.map(value => ({ id: idFrom(looseOf(value).id) }));
  const recordsById = groupById(recordEntries);
  const historiesById = groupById(historyEntries);
  const subjectsById = groupById(subjectEntries);
  const anomalous = recordList.map(() => false);
  for (const { position } of recordSummary.anomalies) if (position !== null) anomalous[position] = true;

  const byPolicyState = zeroTally<AdmissionState | "unevaluated">(["admitted", "pending", "refused", "unevaluated"]);
  const blockersByCode = zeroTally(LISTING_ADMISSION_BLOCKERS);

  const listings = recordList.map((value, position): MarketListingHealthRow => {
    const record = looseOf(value);
    const id = recordEntries[position].id;
    const ownHistories = id === null ? [] : historiesById[id] ?? [];
    const ownSubjects = id === null ? [] : subjectsById[id] ?? [];
    const outcome = ownSubjects.length === 1 ? ownSubjects[0].outcome : null;
    const status = LISTING_STATUSES.find(known => known === record.status) ?? null;
    const held: Partial<Record<ListingAdmissionBlocker, boolean>> = {
      "record-anomaly": anomalous[position],
      "duplicate-record": id !== null && recordsById[id].length > 1,
      "not-listed": status !== "listed",
      "history-missing": ownHistories.length === 0,
      "duplicate-history": ownHistories.length > 1,
      "history-malformed": ownHistories.some(entry => entry.audit === null),
      "history-anomaly": ownHistories.some(entry => entry.audit !== null && entry.audit.anomalies.length > 0),
      "history-record-mismatch": ownHistories.some(entry => !isDeepStrictEqual(entry.record, value)),
      "subject-missing": ownSubjects.length === 0,
      "duplicate-subject": ownSubjects.length > 1,
      "subject-malformed": ownSubjects.some(entry => entry.outcome === null),
    };
    if (outcome !== null) {
      const { origin, decision } = outcome;
      const recorded = looseOf(record.admission);
      const sameDecision = recorded.state === decision.state && recorded.reason === decision.reason;
      held["origin-state-mismatch"] = record.originState !== origin;
      held["policy-pending"] = decision.state === "pending";
      held["policy-refused"] = decision.state === "refused";
      held["policy-decision-mismatch"] = !sameDecision;
      held["policy-evidence-mismatch"] = sameDecision &&
        !isDeepStrictEqual(recorded.evidenceReferences, decision.evidenceReferences);
    }
    const blockers = LISTING_ADMISSION_BLOCKERS.filter(code => held[code] === true);
    for (const code of blockers) blockersByCode[code]++;
    byPolicyState[outcome?.decision.state ?? "unevaluated"]++;
    return {
      position, id, status,
      policy: outcome === null ? null
        : { state: outcome.decision.state, reason: outcome.decision.reason, origin: outcome.origin },
      admissible: blockers.length === 0,
      blockers,
    };
  });

  const historyTotals = { total: historyEntries.length, malformed: 0, revisions: 0, admissions: 0, delists: 0, originChanges: 0 };
  const historyAnomalies: ListingHistoryAnomaly[] = [];
  historyEntries.forEach(({ audit }, history) => {
    if (audit === null) {
      historyTotals.malformed++;
      return;
    }
    historyTotals.revisions += audit.revisions;
    historyTotals.admissions += audit.admissions;
    historyTotals.delists += audit.delists;
    historyTotals.originChanges += audit.originChanges;
    for (const anomaly of audit.anomalies) historyAnomalies.push({ history, ...anomaly });
  });

  const unmatchedIn = (source: UnmatchedListingInput["source"], entries: readonly { readonly id: ProjectId | null }[]) =>
    entries.flatMap(({ id }, position): UnmatchedListingInput[] =>
      id !== null && Object.hasOwn(recordsById, id) ? [] : [{ source, position, id }]);
  const unmatched = [...unmatchedIn("history", historyEntries), ...unmatchedIn("subject", subjectEntries)];

  const heldByKind = (kind: ListingBlockerKind) =>
    LISTING_ADMISSION_BLOCKERS.some(code => LISTING_BLOCKER_KINDS[code] === kind && blockersByCode[code] > 0);
  // Unmatched entries have no row, so their own defects are looked at directly.
  const flagged = heldByKind("contradiction") || historyTotals.malformed > 0 || historyAnomalies.length > 0 ||
    subjectEntries.some(entry => entry.outcome === null) ||
    [historiesById, subjectsById].some(groups => Object.values(groups).some(group => group.length > 1));
  const status: MarketListingHealthStatus =
    recordList.length + historyEntries.length + subjectEntries.length === 0 ? "empty"
      : flagged ? "flagged"
        : heldByKind("gap") || unmatched.length > 0 ? "incomplete"
          : heldByKind("policy") ? "blocked" : "admitted";
  const admissible = listings.filter(row => row.admissible).length;

  return {
    status,
    total: listings.length,
    admissible,
    blocked: listings.length - admissible,
    records: recordSummary,
    histories: { ...historyTotals, anomalies: historyAnomalies },
    byPolicyState,
    anomaliesByCode: { records: tallyCodes(recordSummary.anomalies), histories: tallyCodes(historyAnomalies) },
    blockersByCode,
    listings,
    unmatched,
  };
}
