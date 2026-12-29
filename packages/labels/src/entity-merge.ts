/**
 * One entity per wallet, merged from all of Bark's label sources.
 *
 * Trade-derived labels (`labelsFromTrades`), launch-derived labels (`labelsFromLaunches`) and
 * external records (an Arkham import, a manual review) all arrive as `LabelRecord` lists. This merge
 * keeps who said what: every accepted claim stays in `considered` with its source, confidence,
 * observation time and evidence, and `sources` names each contributor once.
 *
 * Precedence is `resolve`'s, never the Arkham list order. `toArkhamRecords` sorts a wallet's entries
 * by confidence and then label text, while `resolve` breaks a confidence tie by recency first. The
 * badge a user sees and `primaryTag` both come from `resolve`, so the two cannot disagree.
 *
 * Nothing is dropped silently. A record `validateLabel` refuses goes to `rejected` with its index and
 * every reason. The `coverage` counts always add up to the input length. A wallet absent from
 * `entities` has no accepted claim; that is not a finding about it.
 */

import { KIND_TO_TAG, toArkhamRecords, type ArkhamEntityRecord, type ArkhamTag } from "./arkham.js";
import {
  resolve,
  validateLabel,
  type LabelCoverage,
  type LabelErrorCode,
  type LabelRecord,
} from "./labels.js";

/**
 * `validateLabel`'s codes plus `padded-text`: a label or source with leading or trailing whitespace.
 * `validateLabel` accepts such text, but `toArkhamRecords` refuses it, so the merge rejects it first.
 */
export type EntityMergeErrorCode = LabelErrorCode | "padded-text";

export interface EntityMergeError {
  code: EntityMergeErrorCode;
  message: string;
}

export interface RejectedLabel {
  /** Position in the input list. */
  index: number;
  /** The input value as given; undefined for a hole. */
  record: unknown;
  /** Every reason the record is unusable. Never empty. */
  errors: EntityMergeError[];
}

/** "unknown" when no clock was given: a missing clock never reads as fresh. */
export type EntityFreshness = "fresh" | "stale" | "unknown";

export interface MergedEntity {
  address: string;
  /** The strongest claim in `resolve` order. */
  best: LabelRecord;
  /** The Arkham tag of `best`, which takes precedence for this wallet. */
  primaryTag: ArkhamTag;
  /** Same-kind claims within `resolve`'s confidence band whose label differs from `best`. */
  conflicts: LabelRecord[];
  freshness: EntityFreshness;
  /** Every distinct accepted claim for this wallet, strongest first. */
  considered: LabelRecord[];
  /** Each contributing source once, in UTF-16 code-unit order. */
  sources: string[];
  /** `toArkhamRecords` applied to `considered`. */
  arkham: ArkhamEntityRecord;
}

export interface EntityMergeCoverage extends LabelCoverage {
  /** Input length, holes included. Always acceptedRows + duplicateRows + rejectedRows. */
  inputRows: number;
  /** Wallets with at least one accepted claim, which is the number of entities. */
  addresses: number;
}

export interface MergedEntityLabels {
  /** One entity per wallet, by address in UTF-16 code-unit order. */
  entities: MergedEntity[];
  /** Refused records, in input order. */
  rejected: RejectedLabel[];
  coverage: EntityMergeCoverage;
}

export interface EntityMergeOptions {
  /** Unix seconds. It enables the future-observation check and freshness. Without it, freshness is "unknown". */
  now?: number;
  /** Staleness window passed to `resolve`; its 30-day default applies when absent. */
  ttlSeconds?: number;
}

/**
 * Merges label records from any number of sources into one entity per wallet.
 *
 * Steps: each record is copied (every field read once) and checked with `validateLabel`, using
 * `options.now` when given; exact duplicates (all seven fields equal) collapse into one; the rest are
 * grouped by address; each group goes through `resolve` and then `toArkhamRecords`. A confidence or
 * observation time of -0 is stored as 0, since JSON cannot tell them apart.
 *
 * The output depends only on the records' values, never on their input order or the host locale.
 * Neither the input list nor its records are modified, and the output shares no object with them.
 *
 * @throws {TypeError} if `records` is not an array, `options` is not a plain object (arrays, Maps and
 *   class instances are not), or `now` or `ttlSeconds` is present but not a number.
 * @throws {RangeError} if `now` is not finite, or `ttlSeconds` is negative or not finite.
 */
export function mergeEntityLabels(records: readonly LabelRecord[], options: EntityMergeOptions = {}): MergedEntityLabels {
  if (!Array.isArray(records)) throw new TypeError("mergeEntityLabels: records must be an array");
  if (!isPlainObject(options)) {
    throw new TypeError("mergeEntityLabels: options must be an object; an array or a class instance is refused");
  }
  const { now, ttlSeconds } = options;
  if (now !== undefined) {
    if (typeof now !== "number") throw new TypeError("mergeEntityLabels: now must be a number");
    if (!Number.isFinite(now)) throw new RangeError("mergeEntityLabels: now must be finite");
  }
  if (ttlSeconds !== undefined) {
    if (typeof ttlSeconds !== "number") throw new TypeError("mergeEntityLabels: ttlSeconds must be a number");
    if (!Number.isFinite(ttlSeconds) || ttlSeconds < 0) {
      throw new RangeError("mergeEntityLabels: ttlSeconds must be finite and at least 0");
    }
  }

  const inputRows = records.length;
  const accepted: LabelRecord[] = [];
  const rejected: RejectedLabel[] = [];
  for (let index = 0; index < inputRows; index += 1) {
    // A hole is a missing record; `Object.hasOwn` also ignores indices inherited from Array.prototype.
    if (!Object.hasOwn(records, index)) {
      rejected.push({ index, record: undefined, errors: [{ code: "invalid-schema", message: "a hole in the list is not a label" }] });
      continue;
    }
    const value: unknown = records[index];
    const checked = checkClaim(value, now);
    if (Array.isArray(checked)) rejected.push({ index, record: value, errors: checked });
    else accepted.push(checked);
  }

  // Sorting on every field puts exact duplicates side by side and each wallet's claims in one run.
  accepted.sort(compareClaims);
  const distinct: LabelRecord[] = [];
  for (const claim of accepted) {
    const previous = distinct[distinct.length - 1];
    if (previous === undefined || compareClaims(previous, claim) !== 0) distinct.push(claim);
  }

  const entities: MergedEntity[] = [];
  for (let start = 0; start < distinct.length;) {
    const address = distinct[start]!.address;
    let end = start + 1;
    while (end < distinct.length && distinct[end]!.address === address) end += 1;
    entities.push(buildEntity(distinct.slice(start, end), address, now, ttlSeconds));
    start = end;
  }

  return {
    entities,
    rejected,
    coverage: {
      status: rejected.length > 0 ? "partial" : "no-rejections",
      inputRows,
      acceptedRows: distinct.length,
      rejectedRows: rejected.length,
      duplicateRows: accepted.length - distinct.length,
      addresses: entities.length,
    },
  };
}

/** True for an object literal or a null-prototype object. Anything else could hide a clock that is never read. */
function isPlainObject(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** The checked copy of a usable claim, or all reasons the value is unusable. */
function checkClaim(value: unknown, now: number | undefined): LabelRecord | EntityMergeError[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return validateLabel(value as LabelRecord, now);
  }
  let copy: Record<string, unknown>;
  try {
    copy = copyClaim(value as Partial<Record<keyof LabelRecord, unknown>>);
  } catch {
    return [{ code: "invalid-schema", message: "a field of the record could not be read" }];
  }
  const errors: EntityMergeError[] = validateLabel(copy as unknown as LabelRecord, now);
  for (const field of ["label", "source"] as const) {
    const text = copy[field];
    if (typeof text === "string" && text.trim() !== "" && text.trim() !== text) {
      errors.push({ code: "padded-text", message: field + " must not have leading or trailing whitespace" });
    }
  }
  return errors.length > 0 ? errors : (copy as unknown as LabelRecord);
}

/**
 * Reads each field exactly once. A getter therefore cannot pass the check with one value and
 * reach the merge with another, and later edits to the caller's object never reach the output.
 */
function copyClaim(fields: Partial<Record<keyof LabelRecord, unknown>>): Record<string, unknown> {
  const copy: Record<string, unknown> = {
    address: fields.address,
    label: fields.label,
    kind: fields.kind,
    source: fields.source,
    confidence: unsignedZero(fields.confidence),
    observedAt: unsignedZero(fields.observedAt),
  };
  const evidence = fields.evidence;
  if (evidence !== undefined) copy.evidence = evidence;
  return copy;
}

/** -0 becomes 0, so the kept copy of a duplicate pair never depends on input order. */
function unsignedZero(value: unknown): unknown {
  return value === 0 ? 0 : value;
}

function buildEntity(
  group: LabelRecord[],
  address: string,
  now: number | undefined,
  ttlSeconds: number | undefined,
): MergedEntity {
  // The ranking never reads the clock. Only `stale` does, and without a clock it becomes "unknown".
  const resolution = resolve(group, address, now ?? 0, ttlSeconds);
  // The group is non-empty and every claim in it passed validateLabel, so resolve ranks them all.
  const best = resolution.best!;
  return {
    address,
    best,
    primaryTag: KIND_TO_TAG[best.kind],
    conflicts: resolution.conflicts,
    freshness: now === undefined ? "unknown" : resolution.stale ? "stale" : "fresh",
    considered: resolution.considered,
    sources: resolution.considered
      .map((claim) => claim.source)
      .sort(codeUnitOrder)
      .filter((source, at, sorted) => at === 0 || sorted[at - 1] !== source),
    // One address with at least one claim gives exactly one Arkham entity record.
    arkham: toArkhamRecords(resolution.considered)[0]!,
  };
}

/** A total order over all seven fields: two claims compare equal only when they are exact duplicates. */
function compareClaims(a: LabelRecord, b: LabelRecord): number {
  return codeUnitOrder(a.address, b.address) ||
    codeUnitOrder(a.label, b.label) ||
    codeUnitOrder(a.kind, b.kind) ||
    codeUnitOrder(a.source, b.source) ||
    numberOrder(a.confidence, b.confidence) ||
    numberOrder(a.observedAt, b.observedAt) ||
    evidenceOrder(a.evidence, b.evidence);
}

/** UTF-16 code-unit order, the same on every host; `localeCompare` follows the runtime's ICU data and locale. */
function codeUnitOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Callers pass finite numbers only, so `<` and `>` give a total order. */
function numberOrder(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Absent evidence sorts before any string, an empty string included. */
function evidenceOrder(a: string | undefined, b: string | undefined): number {
  if (a === b) return 0;
  if (a === undefined) return -1;
  if (b === undefined) return 1;
  return codeUnitOrder(a, b);
}
