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
 *
 * `explainEntityLabels` runs the same merge and adds its history per wallet: which input rows state
 * each claim, which claims share a label, what decided the badge, and which labels disagree.
 */

import { KIND_TO_TAG, toArkhamRecords, type ArkhamEntityRecord, type ArkhamTag } from "./arkham.js";
import {
  resolve,
  validateLabel,
  type LabelCoverage,
  type LabelErrorCode,
  type LabelKind,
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

/** One accepted claim and the input rows behind it. */
export interface ExplainedClaim {
  /** Equal to the claim in the entity's `considered`, confidence included. */
  readonly claim: Readonly<LabelRecord>;
  /** Every input position that states this claim, ascending. Several mean that exact duplicates merged. */
  readonly rows: readonly number[];
}

/** One entry of the entity's `arkham.labels`, with the claims that merged into it. */
export interface ExplainedLabel {
  readonly label: string;
  readonly kind: LabelKind;
  readonly tag: ArkhamTag;
  /** The highest confidence among `claims`. Agreement between sources never raises it. */
  readonly confidence: number;
  /** Each contributing source once, in UTF-16 code-unit order. */
  readonly sources: readonly string[];
  /** The claims with this label and kind, strongest first. Never empty. */
  readonly claims: readonly ExplainedClaim[];
}

/** Claims of one kind that name the wallet differently. The conflict rule is the one `resolve` applies. */
export interface ExplainedConflict {
  readonly kind: LabelKind;
  /** The strongest claim of this kind. */
  readonly strongest: ExplainedClaim;
  /** Claims of this kind with another label within the confidence band, strongest first. Never empty. */
  readonly rivals: readonly ExplainedClaim[];
}

export interface EntityExplanation {
  readonly address: string;
  /** The claim behind the badge, equal to the entity's `best`. */
  readonly best: ExplainedClaim;
  /** The first field, in `resolve` order, that puts `best` ahead of the runner-up. "only-claim" without one. */
  readonly decidedBy: (typeof RANKING_FIELDS)[number] | "only-claim";
  /** One node per entry of the entity's `arkham.labels`, order included. */
  readonly labels: readonly ExplainedLabel[];
  /**
   * Every kind whose claims disagree, ordered by the rank of its strongest claim. The entity's own
   * `conflicts` covers only the kind of `best`; a dispute within any other kind shows up only here.
   */
  readonly conflicts: readonly ExplainedConflict[];
}

export interface ExplainedEntityLabels extends MergedEntityLabels {
  /** One explanation per entity, in the same order. Deeply frozen, with its own copy of each claim. */
  explanations: readonly EntityExplanation[];
}

/** The fields by which `resolve` ranks the claims of one wallet, first to last. */
const RANKING_FIELDS = ["confidence", "observedAt", "source", "label", "kind", "evidence"] as const;

/** A distinct accepted claim and every input position that states it. Positions ascend. */
interface SourcedClaim {
  claim: LabelRecord;
  rows: number[];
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
  return mergeClaims("mergeEntityLabels", records, options).merged;
}

/**
 * `mergeEntityLabels` plus the history of each entity: input rows, then distinct claims, then labels.
 *
 * `entities`, `rejected` and `coverage` equal what `mergeEntityLabels` returns for the same arguments,
 * and each record field is still read once. The explanation only reports. It changes no confidence,
 * ranks nothing anew and fetches nothing.
 *
 * Input positions in `rows` follow the input order; everything else depends only on the records'
 * values. A refused row reaches no explanation: `rejected` holds it with its reasons, and
 * `coverage.status` is then "partial". An empty `conflicts` says only that no accepted claims disagree
 * within the confidence band.
 *
 * @throws as `mergeEntityLabels` does.
 */
export function explainEntityLabels(records: readonly LabelRecord[], options: EntityMergeOptions = {}): ExplainedEntityLabels {
  const { merged, groups } = mergeClaims("explainEntityLabels", records, options);
  return { ...merged, explanations: Object.freeze(merged.entities.map((entity, at) => explainEntity(entity, groups[at]!))) };
}

/** The merge itself. `groups` holds the sourced claims of each entity, sorted by `compareClaims`. */
function mergeClaims(
  caller: string,
  records: readonly LabelRecord[],
  options: EntityMergeOptions,
): { merged: MergedEntityLabels; groups: SourcedClaim[][] } {
  if (!Array.isArray(records)) throw new TypeError(caller + ": records must be an array");
  if (!isPlainObject(options)) {
    throw new TypeError(caller + ": options must be an object; an array or a class instance is refused");
  }
  const { now, ttlSeconds } = options;
  if (now !== undefined) {
    if (typeof now !== "number") throw new TypeError(caller + ": now must be a number");
    if (!Number.isFinite(now)) throw new RangeError(caller + ": now must be finite");
  }
  if (ttlSeconds !== undefined) {
    if (typeof ttlSeconds !== "number") throw new TypeError(caller + ": ttlSeconds must be a number");
    if (!Number.isFinite(ttlSeconds) || ttlSeconds < 0) {
      throw new RangeError(caller + ": ttlSeconds must be finite and at least 0");
    }
  }

  const inputRows = records.length;
  const accepted: SourcedClaim[] = [];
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
    else accepted.push({ claim: checked, rows: [index] });
  }

  // Sorting on every field puts exact duplicates side by side and each wallet's claims in one run.
  // The sort is stable, so the positions within a run of duplicates stay ascending.
  accepted.sort((a, b) => compareClaims(a.claim, b.claim));
  const distinct = splitRuns(accepted, (a, b) => compareClaims(a.claim, b.claim))
    .map((run) => (run.length === 1 ? run[0]! : { claim: run[0]!.claim, rows: run.flatMap((sourced) => sourced.rows) }));
  const groups = splitRuns(distinct, (a, b) => codeUnitOrder(a.claim.address, b.claim.address));
  const entities = groups.map((group) =>
    buildEntity(group.map((sourced) => sourced.claim), group[0]!.claim.address, now, ttlSeconds));

  return {
    merged: {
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
    },
    groups,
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
    sources: distinctSources(resolution.considered),
    // One address with at least one claim gives exactly one Arkham entity record.
    arkham: toArkhamRecords(resolution.considered)[0]!,
  };
}

/** Explains one entity from its own claims. `group` is what the entity was built from. */
function explainEntity(entity: MergedEntity, group: readonly SourcedClaim[]): EntityExplanation {
  const known: ExplainedClaim[] = group.map(({ claim, rows }) =>
    Object.freeze({ claim: Object.freeze({ ...claim }), rows: Object.freeze([...rows]) }));
  const explained = (claim: LabelRecord): ExplainedClaim => known[positionOf(known, claim)]!;
  const ranked = entity.considered.map(explained);
  const best = ranked[0]!;
  const runnerUp = ranked[1];

  // Both sorts below are stable, so every run keeps its claims strongest first.
  const byLabel = (a: ExplainedClaim, b: ExplainedClaim): number =>
    codeUnitOrder(a.claim.label, b.claim.label) || codeUnitOrder(a.claim.kind, b.claim.kind);
  const labels = splitRuns([...ranked].sort(byLabel), byLabel).map((claims): ExplainedLabel => {
    const { label, kind, confidence } = claims[0]!.claim;
    const sources = distinctSources(claims.map(({ claim }) => claim));
    return Object.freeze({
      label, kind, tag: KIND_TO_TAG[kind], confidence, sources: Object.freeze(sources), claims: Object.freeze(claims),
    });
  });
  // The entry order of `toArkhamRecords`: confidence descending, then label, then tag.
  labels.sort((a, b) => numberOrder(b.confidence, a.confidence) || codeUnitOrder(a.label, b.label) || codeUnitOrder(a.tag, b.tag));

  // `resolve` sees the claims of one kind at a time, so its conflict rule covers each kind.
  const byKind = (a: ExplainedClaim, b: ExplainedClaim): number => codeUnitOrder(a.claim.kind, b.claim.kind);
  const conflicts = splitRuns([...ranked].sort(byKind), byKind)
    .sort((a, b) => ranked.indexOf(a[0]!) - ranked.indexOf(b[0]!))
    .map((claims): ExplainedConflict => {
      const rivals = resolve(claims.map(({ claim }) => claim), entity.address, 0).conflicts.map(explained);
      return Object.freeze({ kind: claims[0]!.claim.kind, strongest: claims[0]!, rivals: Object.freeze(rivals) });
    })
    .filter((conflict) => conflict.rivals.length > 0);

  return Object.freeze({
    address: entity.address,
    best,
    // Two distinct claims of one wallet always differ in one of these fields.
    decidedBy: runnerUp === undefined ? "only-claim"
      : RANKING_FIELDS.find((field) => best.claim[field] !== runnerUp.claim[field])!,
    labels: Object.freeze(labels),
    conflicts: Object.freeze(conflicts),
  });
}

/** Binary search for a claim that `sorted`, in `compareClaims` order without duplicates, does contain. */
function positionOf(sorted: readonly ExplainedClaim[], claim: LabelRecord): number {
  let low = 0;
  let high = sorted.length - 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (compareClaims(sorted[middle]!.claim, claim) < 0) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Splits a sorted list into its runs of equal items. */
function splitRuns<T>(sorted: readonly T[], compare: (a: T, b: T) => number): T[][] {
  const runs: T[][] = [];
  for (const item of sorted) {
    const run = runs[runs.length - 1];
    if (run !== undefined && compare(run[0]!, item) === 0) run.push(item);
    else runs.push([item]);
  }
  return runs;
}

/** Each source once, in UTF-16 code-unit order. */
function distinctSources(claims: readonly LabelRecord[]): string[] {
  return claims
    .map((claim) => claim.source)
    .sort(codeUnitOrder)
    .filter((source, at, sorted) => at === 0 || sorted[at - 1] !== source);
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
