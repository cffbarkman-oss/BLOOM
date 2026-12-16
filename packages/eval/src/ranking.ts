/**
 * Ranking metrics for ranked alerts: precision@k, recall@k and average precision.
 *
 * Detectors rank tokens. A ranking metric that breaks score ties silently (by input order, by id,
 * or worse, by label) reports a number the detector did not earn: two runs that only reorder the
 * input give different results, and a tie broken label-first is label leakage. This module never
 * picks one order for tied scores. Every metric reports:
 *
 * - `value`: the exact expected value over all orderings of tied items, each equally likely
 *   (McSherry and Najork, "Computing information retrieval performance measures efficiently in
 *   the presence of tied scores", ECIR 2008);
 * - `worstTieOrder` / `bestTieOrder`: the lowest and highest value that any order of tied items
 *   can give (negatives first or positives first inside each tie group).
 *
 * Only the order of scores is used. Scores need not lie in 0..1 but must be finite; higher means
 * ranked earlier. Labels follow {@link Labeled}: 1 = the thing happened (positive), 0 = it did not.
 * Optional timestamps are not read; temporal splits stay the caller's job (see split.ts), and a
 * ranking measured on rows the detector was tuned on measures nothing.
 *
 * Small samples are flagged, not hidden. Precision@k and recall@k carry a nominal 95% Wilson score
 * interval; with ties its low end comes from the worst tie order and its high end from the best,
 * so the interval covers every tie order. Average precision has no simple interval and gets none.
 * `smallSample` is set when the denominator (items considered, or positives) is below
 * `minSupport` (default 30, the same floor evaluate() warns at). These intervals are conditional
 * on the scored sample: they do not correct for sampling bias, dependence or label error.
 *
 * Floating tolerance: counts are exact integers; rates are IEEE doubles. Expected precision@k and
 * recall@k are one division of an exact rational count (rounding at most a few ulps). Expected
 * average precision sums O(n) doubles in a fixed order; tests compare it with exact rationals at
 * an absolute tolerance of 1e-12.
 */

import type { HoldoutInterval } from "./holdout-metrics.js";
import type { Labeled } from "./metrics.js";
import { isUnitMint } from "./units.js";

export interface RankingOptions {
  /** A denominator below this sets `smallSample`. Positive safe integer, default 30. */
  minSupport?: number;
}

/** A zero denominator is unmeasured (`null`), not a zero rate. */
export interface RankingRate {
  /** Expected value over uniformly random orders of tied items. */
  value: number | null;
  /** Lowest value any order of tied items gives (negatives first inside each tie group). */
  worstTieOrder: number | null;
  /** Highest value any order of tied items gives (positives first inside each tie group). */
  bestTieOrder: number | null;
  /** Nominal 95% Wilson interval spanning all tie orders; null for average precision or no denominator. */
  interval: HoldoutInterval | null;
  /** The denominator: items considered for precision@k, positives for recall@k and AP. */
  support: number;
  /** True when `support` is below `minSupport`; the number is noise at this size. */
  smallSample: boolean;
}

export interface RankingAtK {
  /** The cutoff asked for. */
  k: number;
  /** Items actually considered: min(k, ranked items). */
  considered: number;
  /** The ranking had fewer than k items. Precision divides by `considered`, not by k. */
  truncated: boolean;
  /** The cutoff splits a group of tied scores, so the top-k set depends on tie order. */
  tieAtCutoff: boolean;
  precision: RankingRate;
  recall: RankingRate;
}

export interface RankingMetrics {
  items: number;
  positives: number;
  /** Groups of two or more items sharing one score. */
  tieGroups: number;
  /** Items that share their score with at least one other item. */
  tiedItems: number;
  atK: RankingAtK[];
  averagePrecision: RankingRate;
}

interface TieGroup {
  /** Items ranked before this group. */
  before: number;
  /** Positives ranked before this group. */
  positivesBefore: number;
  size: number;
  positives: number;
}

const Z_95 = 1.959963984540054;
const DEFAULT_MIN_SUPPORT = 30;

function wilson(successes: number, total: number): HoldoutInterval {
  const p = successes / total;
  const z2 = Z_95 * Z_95;
  const scale = 1 + z2 / total;
  const centre = (p + z2 / (2 * total)) / scale;
  const radius = Z_95 * Math.sqrt(p * (1 - p) / total + z2 / (4 * total * total)) / scale;
  return {
    low: successes === 0 ? 0 : Math.max(0, centre - radius),
    high: successes === total ? 1 : Math.min(1, centre + radius),
  };
}

function minSupportOf(options: RankingOptions): number {
  const minSupport = options.minSupport ?? DEFAULT_MIN_SUPPORT;
  if (!Number.isSafeInteger(minSupport) || minSupport < 1) {
    throw new Error("minSupport must be a positive safe integer");
  }
  return minSupport;
}

function requireCutoff(k: number): void {
  if (!Number.isSafeInteger(k) || k < 1) throw new Error("k must be a positive safe integer, got " + String(k));
}

/**
 * Validate and group. Ids are mint identities (units.ts) and must be unique: a token listed twice
 * would count its outcome twice. Labels must be exactly 0 or 1; scores must be finite.
 */
function tieGroups(items: readonly Labeled[]): { groups: TieGroup[]; positives: number } {
  if (!Array.isArray(items)) throw new Error("ranked items must be an array");
  const seen: Record<string, true | undefined> = Object.create(null);
  for (const item of items) {
    if (!isUnitMint(item?.id)) throw new Error("every ranked item needs a nonempty id without whitespace");
    if (seen[item.id]) throw new Error("duplicate ranked id: " + item.id);
    seen[item.id] = true;
    if (item.label !== 0 && item.label !== 1) throw new Error("label must be 0 or 1, got " + String(item.label));
    if (typeof item.score !== "number" || !Number.isFinite(item.score)) {
      throw new Error("ranked score must be a finite number, got " + String(item.score));
    }
  }
  // Order only by score; the order inside a tie group is never used.
  const sorted = items.map(item => ({ score: item.score, label: item.label })).sort((a, b) => b.score - a.score);
  const groups: TieGroup[] = [];
  let before = 0;
  let positivesBefore = 0;
  for (let index = 0; index < sorted.length;) {
    let end = index;
    let positives = 0;
    while (end < sorted.length && sorted[end]!.score === sorted[index]!.score) {
      positives += sorted[end]!.label;
      end += 1;
    }
    const size = end - index;
    groups.push({ before, positivesBefore, size, positives });
    before += size;
    positivesBefore += positives;
    index = end;
  }
  return { groups, positives: positivesBefore };
}

function rate(
  expected: number, worst: number, best: number, support: number, minSupport: number, withInterval: boolean,
): RankingRate {
  if (support === 0) {
    return { value: null, worstTieOrder: null, bestTieOrder: null, interval: null, support, smallSample: true };
  }
  return {
    value: expected / support,
    worstTieOrder: worst / support,
    bestTieOrder: best / support,
    interval: withInterval ? { low: wilson(worst, support).low, high: wilson(best, support).high } : null,
    support,
    smallSample: support < minSupport,
  };
}

function atCutoff(groups: TieGroup[], positives: number, items: number, k: number, minSupport: number): RankingAtK {
  const considered = Math.min(k, items);
  let full = 0;
  let expected = 0;
  let worst = 0;
  let best = 0;
  let tieAtCutoff = false;
  for (const group of groups) {
    if (group.before + group.size <= considered) {
      full += group.positives;
    } else if (group.before < considered) {
      // Only this group can straddle the cutoff: `slots` of its `size` places fall inside.
      const slots = considered - group.before;
      tieAtCutoff = true;
      expected = slots * group.positives / group.size;
      worst = Math.max(0, slots - (group.size - group.positives));
      best = Math.min(slots, group.positives);
      break;
    } else {
      break;
    }
  }
  return {
    k,
    considered,
    truncated: considered < k,
    tieAtCutoff,
    precision: rate(full + expected, full + worst, full + best, considered, minSupport, true),
    recall: rate(full + expected, full + worst, full + best, positives, minSupport, true),
  };
}

function averagePrecisionOf(groups: TieGroup[], positives: number, minSupport: number): RankingRate {
  let expected = 0;
  let worst = 0;
  let best = 0;
  for (const { before, positivesBefore, size, positives: m } of groups) {
    if (m === 0) continue;
    // Best order: the m positives take places before+1..before+m.
    // Worst order: they take the last m places of the group.
    for (let j = 1; j <= m; j += 1) {
      best += (positivesBefore + j) / (before + j);
      worst += (positivesBefore + j) / (before + size - m + j);
    }
    if (size === 1) {
      expected += (positivesBefore + 1) / (before + 1);
      continue;
    }
    // A positive lands at place before+t with t uniform on 1..size; given t, the expected number
    // of the other m-1 positives among the t-1 places ahead of it is (t-1)(m-1)/(size-1).
    let sum = 0;
    for (let t = 1; t <= size; t += 1) {
      sum += (positivesBefore + 1 + (t - 1) * (m - 1) / (size - 1)) / (before + t);
    }
    expected += m * sum / size;
  }
  return rate(expected, worst, best, positives, minSupport, false);
}

/** Precision among the top min(k, n) ranked items. */
export function precisionAtK(items: readonly Labeled[], k: number, options: RankingOptions = {}): RankingRate {
  return rankingMetrics(items, [k], options).atK[0]!.precision;
}

/** Share of all positives found in the top min(k, n) ranked items. */
export function recallAtK(items: readonly Labeled[], k: number, options: RankingOptions = {}): RankingRate {
  return rankingMetrics(items, [k], options).atK[0]!.recall;
}

/** Average precision over the full ranking: the mean, over positives, of precision at each positive's place. */
export function averagePrecision(items: readonly Labeled[], options: RankingOptions = {}): RankingRate {
  return rankingMetrics(items, [], options).averagePrecision;
}

/**
 * All ranking metrics in one pass. `ks` are reported in the order given. The input is not mutated
 * and its order does not change any result.
 */
export function rankingMetrics(items: readonly Labeled[], ks: readonly number[], options: RankingOptions = {}): RankingMetrics {
  const minSupport = minSupportOf(options);
  if (!Array.isArray(ks)) throw new Error("ks must be an array of cutoffs");
  for (const k of ks) requireCutoff(k);
  const { groups, positives } = tieGroups(items);
  const tied = groups.filter(group => group.size > 1);
  return {
    items: items.length,
    positives,
    tieGroups: tied.length,
    tiedItems: tied.reduce((total, group) => total + group.size, 0),
    atK: ks.map(k => atCutoff(groups, positives, items.length, k, minSupport)),
    averagePrecision: averagePrecisionOf(groups, positives, minSupport),
  };
}
