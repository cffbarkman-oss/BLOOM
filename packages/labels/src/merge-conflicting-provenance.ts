/**
 * What a set of labels says once their provenance disagrees.
 *
 * One reader verified a label, another could read only a part of it, a third withdrew it. This module
 * keeps all three statements. A merge is a union of rows, and every answer is worked out from the whole
 * set. So the order of the rows, their split into batches and repeated rows cannot change an answer.
 *
 * - The weakest standing counts. A merge can lower the standing of a label but never raise it.
 * - A withdrawn label stays withdrawn, whoever asserts it again and whenever that row arrives.
 * - Nobody wins a dispute silently. Each one is listed with its reason and all its claims.
 *
 * `mergeLabelProvenance` and `FileLabelStore.provenanceFor` both answer with `walletProvenance`.
 */

import { isNetworkBoundCreatorLabel } from "./gate-creator-label-trust.js";
import {
  DEFAULT_LABEL_TTL_SECONDS,
  resolve,
  validateLabel,
  type LabelError,
  type LabelKind,
  type LabelRecord,
} from "./labels.js";

/**
 * How far the provenance of a label holds, strongest first.
 *
 * - `verified`: the caller checked the provenance. Bark never derives this from a row.
 * - `stale`: it was checked or seen too long ago.
 * - `partial`: only a part of it could be read.
 * - `unknown`: nobody checked it, or the check gave no answer.
 * - `revoked`: the label was withdrawn.
 */
export type LabelStanding = "verified" | "stale" | "partial" | "unknown" | "revoked";

/**
 * A label and what its reader says about its provenance. Without `standing` the row says nothing about
 * it. Such a label reads as `unknown`.
 *
 * In a row with the standing `revoked`, `source` and `observedAt` tell who withdrew the label and when.
 */
export interface ProvenancedLabel extends LabelRecord {
  standing?: LabelStanding;
}

/** One distinct claim, with the standing of this claim alone. */
export interface ProvenanceClaim {
  readonly claim: Readonly<LabelRecord>;
  /** `revoked` too when the same source withdrew the label at or after the time of this claim. */
  readonly standing: LabelStanding;
}

/** One label of a wallet: a kind and a text, with every claim that states it. */
export interface LabelProvenance {
  readonly kind: LabelKind;
  readonly label: string;
  /**
   * The weakest standing any row gives, so `verified` needs every claim to be verified. It is `stale`
   * at best once the newest claim is older than the TTL.
   */
  readonly standing: LabelStanding;
  /** True when the label takes part in a conflict. Its standing does not matter. */
  readonly disputed: boolean;
  /** Each contributing source once, in UTF-16 code-unit order. */
  readonly sources: readonly string[];
  /** Strongest first, in the order of `resolve`. Never empty. */
  readonly claims: readonly ProvenanceClaim[];
}

export type ProvenanceConflictReason =
  /** The label was withdrawn, but another source, or the same one later, asserts it. */
  | "revoked-and-asserted"
  /** One source gives different details for one label at one time. */
  | "same-observation-differs"
  /** Labels of one kind with different texts, within the confidence band of `resolve`. */
  | "different-labels";

export interface ProvenanceConflict {
  readonly reason: ProvenanceConflictReason;
  /** Every claim in the dispute, strongest first. At least two. */
  readonly claims: readonly ProvenanceClaim[];
}

export interface WalletProvenance {
  readonly address: string;
  /** By the rank of each label's strongest claim. Withdrawn labels are included. */
  readonly labels: readonly LabelProvenance[];
  /** By reason, as `ProvenanceConflictReason` lists them, then by the rank of the strongest claim. */
  readonly conflicts: readonly ProvenanceConflict[];
}

/** A higher number is a weaker standing. */
const WEAKNESS: Readonly<Record<LabelStanding, number>> = { verified: 0, stale: 1, partial: 2, unknown: 3, revoked: 4 };

/** The weaker of two standings. Undefined says nothing, so it changes nothing. */
function weaker(a: LabelStanding | undefined, b: LabelStanding | undefined): LabelStanding | undefined {
  if (a === undefined) return b;
  return b !== undefined && WEAKNESS[b] > WEAKNESS[a] ? b : a;
}

/**
 * Lists every reason the row is not usable, as `validateLabel` does, and checks its standing too.
 *
 * A withdrawal needs no evidence and may carry a future time. Refusing it for either would leave the
 * label standing.
 */
export function provenanceErrors(row: ProvenancedLabel, now?: number): LabelError[] {
  const standing: unknown = row.standing;
  if (standing === "revoked") {
    return validateLabel(row).filter((error) => error.code !== "high-confidence-without-evidence");
  }
  const errors = validateLabel(row, now);
  if (standing !== undefined && (typeof standing !== "string" || !Object.hasOwn(WEAKNESS, standing))) {
    errors.push({ code: "invalid-schema", message: "standing must be " + Object.keys(WEAKNESS).join(", ") + " or absent" });
  }
  return errors;
}

/** One row for a run of equal claims, with the weakest standing that any of them gives. */
export function foldRepeats(run: readonly ProvenancedLabel[]): ProvenancedLabel {
  const first = run[0]!;
  const standing = run.reduce<LabelStanding | undefined>((weakest, row) => weaker(weakest, row.standing), undefined);
  return standing === first.standing ? first : { ...first, standing: standing! };
}

/**
 * The fields that make two claims the same observation. When any other field differs, they contradict
 * each other.
 *
 * In a creator label bound to a network, the token belongs to the observation. A copied row about
 * another token is thus another observation. It cannot cast doubt on the genuine label.
 */
export function observationOf(record: LabelRecord): readonly string[] {
  const { address, label, source, observedAt, evidence } = record;
  const fields = [address, label, source, String(observedAt)];
  return evidence !== undefined && isNetworkBoundCreatorLabel(record) ? [...fields, evidence] : fields;
}

/** A claim while the wallet is judged. `resolve` ranks it by the fields it inherits. */
interface JudgedClaim extends LabelRecord {
  readonly shown: ProvenanceClaim;
  /** Number of its label within the wallet. */
  readonly name: number;
  readonly observation: readonly string[];
  /** Position in the order of `resolve`. It is set once all claims are judged. */
  rank: number;
}

/**
 * Judges the labels of one wallet at `now`. Rows about other wallets are ignored, and repeats are folded.
 * The caller has checked every row with `provenanceErrors`.
 *
 * @throws as `resolve` does for `address`, `now` and `ttlSeconds`.
 */
export function walletProvenance(
  address: string,
  rows: readonly ProvenancedLabel[],
  now: number,
  ttlSeconds: number = DEFAULT_LABEL_TTL_SECONDS,
): WalletProvenance {
  const aged = (observedAt: number): LabelStanding | undefined => (now - observedAt > ttlSeconds ? "stale" : undefined);
  const own = rows.filter((row) => row.address === address).sort(compareClaims);
  const names = splitRuns(splitRuns(own, compareClaims).map(foldRepeats), compareNames);
  const judged = names.flatMap((claims, name) =>
    splitRuns(claims, (a, b) => codeUnitOrder(a.source, b.source)).flatMap((bySource) => {
      // Observation times are never negative, so -1 means that this source withdrew nothing.
      const withdrawnAt = bySource.reduce((last, row) => (row.standing === "revoked" ? Math.max(last, row.observedAt) : last), -1);
      return bySource.map(({ standing = "unknown", ...claim }): JudgedClaim => ({
        ...claim,
        shown: Object.freeze({
          claim: Object.freeze(claimFields(claim)),
          standing: claim.observedAt <= withdrawnAt ? "revoked" : weaker(standing, aged(claim.observedAt))!,
        }),
        name,
        observation: observationOf(claim),
        rank: 0,
      }));
    }));
  const ranked = resolve(judged, address, now, ttlSeconds).considered as JudgedClaim[];
  ranked.forEach((one, rank) => { one.rank = rank; });

  /** Groups by an order. Each group is strongest first, and so are the groups by their first claims. */
  const grouped = (claims: readonly JudgedClaim[], order: (a: JudgedClaim, b: JudgedClaim) => number): JudgedClaim[][] =>
    splitRuns([...claims].sort(order), order).sort((a, b) => a[0]!.rank - b[0]!.rank);
  const isAsserted = (one: JudgedClaim): boolean => one.shown.standing !== "revoked";
  const isWithdrawn = names.map((claims) => claims.some((row) => row.standing === "revoked"));
  const byName = grouped(ranked, (a, b) => a.name - b.name);
  const asserted = ranked.filter(isAsserted);

  const disputes: Array<readonly [ProvenanceConflictReason, readonly JudgedClaim[]]> = [
    ...byName.filter((claims) => isWithdrawn[claims[0]!.name] && claims.some(isAsserted))
      .map((claims) => ["revoked-and-asserted", claims] as const),
    ...grouped(asserted, (a, b) => compareObservations(a.observation, b.observation)).filter((claims) => claims.length > 1)
      .map((claims) => ["same-observation-differs", claims] as const),
    // `resolve` sees the claims of one kind at a time, so its conflict rule covers each kind.
    ...grouped(asserted.filter((one) => !isWithdrawn[one.name]), (a, b) => codeUnitOrder(a.kind, b.kind))
      .map((claims) => [claims[0]!, ...(resolve(claims, address, now, ttlSeconds).conflicts as JudgedClaim[])])
      .filter((claims) => claims.length > 1)
      .map((claims) => ["different-labels", claims] as const),
  ];
  const disputed = names.map(() => false);
  for (const [, claims] of disputes) for (const { name } of claims) disputed[name] = true;

  const show = (claims: readonly JudgedClaim[]): readonly ProvenanceClaim[] => Object.freeze(claims.map((one) => one.shown));
  return Object.freeze({
    address,
    labels: Object.freeze(byName.map((claims): LabelProvenance => {
      const { kind, label, name } = claims[0]!;
      const newest = claims.reduce((latest, one) => Math.max(latest, one.observedAt), 0);
      return Object.freeze({
        kind,
        label,
        standing: names[name]!.reduce((weakest, row) => weaker(weakest, row.standing ?? "unknown"), aged(newest))!,
        disputed: disputed[name]!,
        sources: Object.freeze(distinctSources(claims)),
        claims: show(claims),
      });
    })),
    conflicts: Object.freeze(disputes.map(([reason, claims]) => Object.freeze({ reason, claims: show(claims) }))),
  });
}

/** The seven label fields and nothing else. Absent evidence stays absent. */
function claimFields({ address, label, kind, source, confidence, observedAt, evidence }: LabelRecord): LabelRecord {
  const claim: LabelRecord = { address, label, kind, source, confidence, observedAt };
  if (evidence !== undefined) claim.evidence = evidence;
  return claim;
}

/** Splits a sorted list into its runs of equal items. */
export function splitRuns<T>(sorted: readonly T[], compare: (a: T, b: T) => number): T[][] {
  const runs: T[][] = [];
  for (const item of sorted) {
    const run = runs[runs.length - 1];
    if (run !== undefined && compare(run[0]!, item) === 0) run.push(item);
    else runs.push([item]);
  }
  return runs;
}

/** Each source once, in UTF-16 code-unit order. */
export function distinctSources(claims: readonly LabelRecord[]): string[] {
  return claims
    .map((claim) => claim.source)
    .sort(codeUnitOrder)
    .filter((source, at, sorted) => at === 0 || sorted[at - 1] !== source);
}

/** A total order over all seven fields: two claims compare equal only when they are exact duplicates. */
export function compareClaims(a: LabelRecord, b: LabelRecord): number {
  return compareNames(a, b) ||
    codeUnitOrder(a.source, b.source) ||
    numberOrder(a.confidence, b.confidence) ||
    numberOrder(a.observedAt, b.observedAt) ||
    evidenceOrder(a.evidence, b.evidence);
}

/** Equal for two claims that state the same label: one wallet, one text and one kind. */
export function compareNames(a: LabelRecord, b: LabelRecord): number {
  return codeUnitOrder(a.address, b.address) || codeUnitOrder(a.label, b.label) || codeUnitOrder(a.kind, b.kind);
}

/** Field by field; a list that ends first sorts first. */
function compareObservations(a: readonly string[], b: readonly string[]): number {
  const shared = Math.min(a.length, b.length);
  for (let at = 0; at < shared; at += 1) {
    const order = codeUnitOrder(a[at]!, b[at]!);
    if (order !== 0) return order;
  }
  return numberOrder(a.length, b.length);
}

/** UTF-16 code-unit order, the same on every host; `localeCompare` follows the runtime's ICU data and locale. */
export function codeUnitOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Callers pass finite numbers only, so `<` and `>` give a total order. */
export function numberOrder(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Absent evidence sorts before any string, an empty string included. */
function evidenceOrder(a: string | undefined, b: string | undefined): number {
  if (a === b) return 0;
  if (a === undefined) return -1;
  if (b === undefined) return 1;
  return codeUnitOrder(a, b);
}
