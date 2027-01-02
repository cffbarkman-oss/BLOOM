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
 *
 * A row may also say how far its provenance holds (`ProvenancedLabel`). A claim keeps that standing in
 * every list. A withdrawn label gives no badge and no export entry: all rows that state it go to
 * `rejected` as `revoked-label`. `mergeLabelProvenance` shows those too, with every dispute and the
 * standing of each label.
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
import {
  codeUnitOrder,
  compareClaims,
  compareNames,
  distinctSources,
  foldRepeats,
  numberOrder,
  provenanceErrors,
  splitRuns,
  walletProvenance,
  type ProvenancedLabel,
  type WalletProvenance,
} from "./merge-conflicting-provenance.js";

/**
 * `validateLabel`'s codes plus two of the merge:
 * - `padded-text`: a label or source with leading or trailing whitespace. `validateLabel` accepts such
 *   text, but `toArkhamRecords` refuses it, so the merge rejects it first. A withdrawal is exempt: it
 *   makes no export entry, and `FileLabelStore.revoke` accepts it.
 * - `revoked-label`: a row in the list withdraws this label. None of its rows can make a badge.
 */
export type EntityMergeErrorCode = LabelErrorCode | "padded-text" | "revoked-label";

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

/**
 * "unknown" when no clock was given: a missing clock never reads as fresh. Nor does a best claim whose
 * own standing is stale, partial or unknown.
 */
export type EntityFreshness = "fresh" | "stale" | "unknown";

export interface MergedEntity {
  address: string;
  /** The strongest claim in `resolve` order, with the standing its rows give, if any. */
  best: ProvenancedLabel;
  /** The Arkham tag of `best`, which takes precedence for this wallet. */
  primaryTag: ArkhamTag;
  /** Same-kind claims within `resolve`'s confidence band whose label differs from `best`. */
  conflicts: ProvenancedLabel[];
  freshness: EntityFreshness;
  /** Every distinct accepted claim for this wallet, strongest first. */
  considered: ProvenancedLabel[];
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

/** `EntityMergeOptions` with a clock, since a label of unknown age cannot count as verified. */
export interface ProvenanceMergeOptions extends EntityMergeOptions {
  now: number;
}

export interface MergedLabelProvenance {
  /** One entry per wallet, by address in UTF-16 code-unit order. */
  readonly wallets: readonly WalletProvenance[];
  /**
   * Every distinct accepted row, withdrawals included, with the weakest standing that its copies give.
   * To merge two results, merge their `rows`: the answer is the one that all of the input gives at once.
   * Refused rows are not in it, so keep `rejected` as well.
   */
  readonly rows: ReadonlyArray<Readonly<ProvenancedLabel>>;
  /** Refused rows, in input order. */
  readonly rejected: readonly RejectedLabel[];
  readonly coverage: Readonly<EntityMergeCoverage>;
}

/** One accepted claim and the input rows behind it. */
export interface ExplainedClaim {
  /** Equal to the claim in the entity's `considered`, confidence included. */
  readonly claim: Readonly<ProvenancedLabel>;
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
  claim: ProvenancedLabel;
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
 * Copies of one claim can give different standings; the weakest one is kept. A label that any row
 * withdraws is refused with all of its claims.
 *
 * The output depends only on the records' values, never on their input order or the host locale.
 * Neither the input list nor its records are modified, and the output shares no object with them.
 *
 * @throws {TypeError} if `records` is not an array, `options` is not a plain object (arrays, Maps and
 *   class instances are not), or `now` or `ttlSeconds` is present but not a number.
 * @throws {RangeError} if `now` is not finite, or `ttlSeconds` is negative or not finite.
 */
export function mergeEntityLabels(records: readonly ProvenancedLabel[], options: EntityMergeOptions = {}): MergedEntityLabels {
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
export function explainEntityLabels(records: readonly ProvenancedLabel[], options: EntityMergeOptions = {}): ExplainedEntityLabels {
  const { merged, groups } = mergeClaims("explainEntityLabels", records, options);
  return { ...merged, explanations: Object.freeze(merged.entities.map((entity, at) => explainEntity(entity, groups[at]!))) };
}

/**
 * Merges label rows and keeps each disagreement about their provenance visible.
 *
 * Each wallet lists its labels with the weakest standing any row gives, and each conflict with its
 * reason and claims. A withdrawn label stays listed as `revoked`, even when another row asserts it.
 *
 * Rows are read and checked as in `mergeEntityLabels`, with one difference. A withdrawal counts even
 * without evidence or with a future time. The order of the rows only shows in the positions that
 * `rejected` names.
 *
 * A malformed withdrawal is refused like any other row, so it withdraws nothing. `coverage.status` is
 * then "partial". Read `rejected` before you rely on `verified`.
 *
 * Bark verifies nothing here. `verified` is the caller's own word, and one weaker row takes it away.
 *
 * @throws as `mergeEntityLabels` does, and {TypeError} without `options.now`.
 */
export function mergeLabelProvenance(
  records: readonly ProvenancedLabel[],
  options: ProvenanceMergeOptions,
): MergedLabelProvenance {
  const { now, ttlSeconds } = readOptions("mergeLabelProvenance", records, options);
  if (now === undefined) throw new TypeError("mergeLabelProvenance: now must be a number");
  const { distinct, rejected, given } = readClaims(records, now);
  const wallets = splitRuns(distinct, (a, b) => codeUnitOrder(a.claim.address, b.claim.address)).map((group) =>
    walletProvenance(group[0]!.claim.address, group.map((sourced) => sourced.claim), now, ttlSeconds));
  return Object.freeze({
    wallets: Object.freeze(wallets),
    rows: Object.freeze(distinct.map(({ claim }) => Object.freeze(claim))),
    rejected: Object.freeze(rejected),
    coverage: Object.freeze(coverageOf(given.length, distinct, rejected, wallets.length)),
  });
}

/** The merge itself. `groups` holds the sourced claims of each entity, sorted by `compareClaims`. */
function mergeClaims(
  caller: string,
  records: readonly ProvenancedLabel[],
  options: EntityMergeOptions,
): { merged: MergedEntityLabels; groups: SourcedClaim[][] } {
  const { now, ttlSeconds } = readOptions(caller, records, options);
  const { distinct, rejected, given } = readClaims(records, now);

  // A withdrawn label leaves with all of its claims. Otherwise the same text would return as the badge
  // through another source or a later row.
  const kept: SourcedClaim[] = [];
  for (const claims of splitRuns(distinct, (a, b) => compareNames(a.claim, b.claim))) {
    if (!claims.some(({ claim }) => claim.standing === "revoked")) {
      for (const sourced of claims) kept.push(sourced);
      continue;
    }
    for (const index of claims.flatMap(({ rows }) => rows)) {
      rejected.push({ index, record: given[index], errors: [{ code: "revoked-label", message: "a row in the list withdraws this label" }] });
    }
  }
  rejected.sort((a, b) => a.index - b.index);

  const groups = splitRuns(kept, (a, b) => codeUnitOrder(a.claim.address, b.claim.address));
  const entities = groups.map((group) =>
    buildEntity(group.map((sourced) => sourced.claim), group[0]!.claim.address, now, ttlSeconds));
  return { merged: { entities, rejected, coverage: coverageOf(given.length, kept, rejected, entities.length) }, groups };
}

/** Checks the arguments and reads each option once. No record is read before this returns. */
function readOptions(caller: string, records: unknown, options: EntityMergeOptions): EntityMergeOptions {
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
  return { now, ttlSeconds };
}

/**
 * Reads every row once. `distinct` holds each accepted claim once, withdrawals included, sorted by
 * `compareClaims`. `given` holds the value at each input position.
 */
function readClaims(
  records: readonly ProvenancedLabel[],
  now: number | undefined,
): { distinct: SourcedClaim[]; rejected: RejectedLabel[]; given: unknown[] } {
  const inputRows = records.length;
  const given: unknown[] = [];
  const accepted: SourcedClaim[] = [];
  const rejected: RejectedLabel[] = [];
  for (let index = 0; index < inputRows; index += 1) {
    // A hole is a missing record; `Object.hasOwn` also ignores indices inherited from Array.prototype.
    if (!Object.hasOwn(records, index)) {
      given.push(undefined);
      rejected.push({ index, record: undefined, errors: [{ code: "invalid-schema", message: "a hole in the list is not a label" }] });
      continue;
    }
    const value: unknown = records[index];
    given.push(value);
    const checked = checkClaim(value, now);
    if (Array.isArray(checked)) rejected.push({ index, record: value, errors: checked });
    else accepted.push({ claim: checked, rows: [index] });
  }

  // Sorting on every field puts exact duplicates side by side and each wallet's claims in one run.
  // The sort is stable, so the positions within a run of duplicates stay ascending.
  accepted.sort((a, b) => compareClaims(a.claim, b.claim));
  const distinct = splitRuns(accepted, (a, b) => compareClaims(a.claim, b.claim)).map((run) => (run.length === 1
    ? run[0]!
    : { claim: foldRepeats(run.map((sourced) => sourced.claim)), rows: run.flatMap((sourced) => sourced.rows) }));
  return { distinct, rejected, given };
}

/** Counts every input row once: as the first of its claim, as a repeat of it, or as refused. */
function coverageOf(
  inputRows: number,
  claims: readonly SourcedClaim[],
  rejected: readonly RejectedLabel[],
  addresses: number,
): EntityMergeCoverage {
  return {
    status: rejected.length > 0 ? "partial" : "no-rejections",
    inputRows,
    acceptedRows: claims.length,
    rejectedRows: rejected.length,
    duplicateRows: claims.reduce((repeats, { rows }) => repeats + rows.length - 1, 0),
    addresses,
  };
}

/** True for an object literal or a null-prototype object. Anything else could hide a clock that is never read. */
function isPlainObject(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** The checked copy of a usable claim, or all reasons the value is unusable. */
function checkClaim(value: unknown, now: number | undefined): ProvenancedLabel | EntityMergeError[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return validateLabel(value as LabelRecord, now);
  }
  let copy: Record<string, unknown>;
  try {
    copy = copyClaim(value as Partial<Record<keyof ProvenancedLabel, unknown>>);
  } catch {
    return [{ code: "invalid-schema", message: "a field of the record could not be read" }];
  }
  const errors: EntityMergeError[] = provenanceErrors(copy as unknown as ProvenancedLabel, now);
  // A withdrawal never reaches `toArkhamRecords`. Refusing it here would leave the label standing.
  for (const field of copy.standing === "revoked" ? [] : ["label", "source"] as const) {
    const text = copy[field];
    if (typeof text === "string" && text.trim() !== "" && text.trim() !== text) {
      errors.push({ code: "padded-text", message: field + " must not have leading or trailing whitespace" });
    }
  }
  return errors.length > 0 ? errors : (copy as unknown as ProvenancedLabel);
}

/**
 * Reads each field exactly once. A getter therefore cannot pass the check with one value and
 * reach the merge with another, and later edits to the caller's object never reach the output.
 */
function copyClaim(fields: Partial<Record<keyof ProvenancedLabel, unknown>>): Record<string, unknown> {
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
  const standing = fields.standing;
  if (standing !== undefined) copy.standing = standing;
  return copy;
}

/** -0 becomes 0, so the kept copy of a duplicate pair never depends on input order. */
function unsignedZero(value: unknown): unknown {
  return value === 0 ? 0 : value;
}

function buildEntity(
  group: ProvenancedLabel[],
  address: string,
  now: number | undefined,
  ttlSeconds: number | undefined,
): MergedEntity {
  // The ranking never reads the clock. Only `stale` does, and without a clock it becomes "unknown".
  const resolution = resolve(group, address, now ?? 0, ttlSeconds);
  // The group is non-empty and every claim in it passed validateLabel, so resolve ranks them all.
  const best: ProvenancedLabel = resolution.best!;
  return {
    address,
    best,
    primaryTag: KIND_TO_TAG[best.kind],
    conflicts: resolution.conflicts,
    freshness: freshnessOf(best, now !== undefined && resolution.stale, now !== undefined),
    considered: resolution.considered,
    sources: distinctSources(resolution.considered),
    // One address with at least one claim gives exactly one Arkham entity record.
    arkham: toArkhamRecords(resolution.considered)[0]!,
  };
}

/** "fresh" needs a clock and an age within the TTL. A standing weaker than verified rules it out. */
function freshnessOf({ standing }: ProvenancedLabel, pastTtl: boolean, hasClock: boolean): EntityFreshness {
  if (pastTtl || standing === "stale") return "stale";
  return hasClock && (standing === undefined || standing === "verified") ? "fresh" : "unknown";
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
