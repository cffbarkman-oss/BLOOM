/**
 * Per-route latency SLO audit over bounded histograms.
 *
 * Inputs. Each part is one histogram (histogram.ts) and the route it timed. A process with several
 * workers or time slices hands in one part per worker and slice. Every route goes through
 * `routeLabel` (observability.ts): a path outside the API route table, or a value that is not a
 * string, is audited as "<unmatched>", never under a label the caller made up. Parts with the same
 * label are merged with `mergeLatencyHistograms`, and the routes come out sorted by label in
 * code-unit order. Merging is associative and commutative: part order never changes the result.
 *
 * Bounds, not guesses. A histogram keeps counts per bucket, not samples, so it cannot tell where
 * inside a bucket the true percentile lies. For p50, p90, p95 and p99 this reports the 1-based
 * nearest rank from `nearestRank` (the rule `percentile()` uses) and the interval [lowUs, highUs]
 * of the bucket holding that rank, clipped to the exact minimum and maximum. If t is what
 * `percentile()` returns for the raw samples, then lowUs <= t <= highUs, always. The interval shrinks
 * to a single value below 256 microseconds, at rank 1 (the minimum) and at the last rank (the maximum).
 * So p99 of a route with fewer than 100 samples is its exact maximum.
 *
 * Verdicts. A threshold is a whole number of microseconds. As in `breaches()`, a percentile above
 * its threshold breaches and a percentile equal to it holds:
 *
 *   within         highUs <= threshold, so the true percentile cannot exceed it
 *   breached       lowUs > threshold, so the true percentile exceeds it
 *   indeterminate  the bucket straddles the threshold and the histogram cannot decide
 *
 * A verdict never contradicts the raw samples. An undecided check is reported as indeterminate, never
 * as within: missing precision is not a met objective.
 *
 * Status. A route is "breached" when any check breaches, else "indeterminate" when any check is
 * undecided, else "met". A route with no samples is "no-samples", because no traffic proves no
 * objective. The audit status is the worst route status, ranked from worst as breached, indeterminate,
 * no-samples, met. An audit without any part is "no-samples".
 *
 * Fail closed. The budget is checked before the parts, so a broken budget fails with no traffic too.
 * These all throw: a budget that is not a plain object, a budget key other than p50Us, p90Us, p95Us
 * and p99Us, a threshold that is not a nonnegative safe integer, a budget that bounds nothing, and a
 * parts list that is not a dense array of objects. So do the errors of `mergeLatencyHistograms`: a
 * histogram it did not make, and a route whose merged total would pass Number.MAX_SAFE_INTEGER
 * samples. Each route is merged on its own, so that cap applies per route.
 *
 * Pure. Nothing here reads a clock, a file, the network or the process environment. The parts and
 * their histograms are never changed. Equal inputs always give equal summaries.
 */

import { mergeLatencyHistograms, type LatencyBucket, type LatencyHistogram } from "./histogram.js";
import { routeLabel } from "./observability.js";
import { nearestRank } from "./percentiles.js";

export type LatencySloMetric = "p50" | "p90" | "p95" | "p99";

/** Each percentile this audit bounds, with its budget key. */
const OBJECTIVES = [
  { metric: "p50", p: 50, key: "p50Us" },
  { metric: "p90", p: 90, key: "p90Us" },
  { metric: "p95", p: 95, key: "p95Us" },
  { metric: "p99", p: 99, key: "p99Us" },
] as const;
const BUDGET_KEYS: readonly string[] = OBJECTIVES.map(({ key }) => key);

/** Upper bounds in whole microseconds. A percentile left out is not judged. */
export interface LatencySloBudget {
  readonly p50Us?: number;
  readonly p90Us?: number;
  readonly p95Us?: number;
  readonly p99Us?: number;
}

export interface LatencySloPart {
  /** The route as timed. Anything outside the API route table is audited as "<unmatched>". */
  readonly route: string;
  /** A histogram made by createLatencyHistogram or mergeLatencyHistograms. It is not changed. */
  readonly histogram: LatencyHistogram;
}

export interface TelemetryLatencySloInput {
  readonly parts: readonly LatencySloPart[];
  readonly budget: LatencySloBudget;
}

/** Where the exact nearest-rank percentile lies. Equal bounds mean it is known exactly. */
export interface LatencySloPercentile {
  readonly metric: LatencySloMetric;
  /** 1-based nearest rank among the route's samples. */
  readonly rank: number;
  readonly lowUs: number;
  readonly highUs: number;
}

export type LatencySloVerdict = "within" | "breached" | "indeterminate";

/** One budgeted percentile judged against its threshold. */
export interface LatencySloCheck {
  readonly metric: LatencySloMetric;
  readonly thresholdUs: number;
  readonly verdict: LatencySloVerdict;
  readonly lowUs: number;
  readonly highUs: number;
}

export type LatencySloStatus = "met" | "breached" | "indeterminate" | "no-samples";

export interface LatencySloRoute {
  /** A route path from the API route table, or "<unmatched>". */
  readonly route: string;
  /** How many parts were merged into this route. */
  readonly parts: number;
  readonly count: number;
  /** Exact smallest sample, or null without samples: no samples is not a zero latency. */
  readonly minUs: number | null;
  /** Exact largest sample, or null without samples. */
  readonly maxUs: number | null;
  /** p50, p90, p95 and p99 in that order. Empty without samples. */
  readonly percentiles: readonly LatencySloPercentile[];
  /** One check per budgeted percentile, in the same order. Empty without samples. */
  readonly checks: readonly LatencySloCheck[];
  readonly status: LatencySloStatus;
}

export interface TelemetryLatencySloSummary {
  /** The worst route status, or "no-samples" when no part was given. */
  readonly status: LatencySloStatus;
  /** The checked budget, holding only the percentiles it bounds. */
  readonly budget: LatencySloBudget;
  /** One entry per route label, sorted by label. */
  readonly routes: readonly LatencySloRoute[];
}

/** Statuses from worst to best. */
const WORST_FIRST: readonly LatencySloStatus[] = ["breached", "indeterminate", "no-samples", "met"];
const STATUS_OF_VERDICT = { within: "met", breached: "breached", indeterminate: "indeterminate" } as const;

interface LabeledPart {
  readonly route: string;
  readonly histogram: LatencyHistogram;
  readonly at: number;
}

function checkBudget(budget: LatencySloBudget): LatencySloBudget {
  if (typeof budget !== "object" || budget === null || Array.isArray(budget)) {
    throw new TypeError("budget must be an object");
  }
  // Inherited thresholds and Map entries are not own keys. Refused, not dropped: "met" would hide them.
  const prototype: unknown = Object.getPrototypeOf(budget);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("budget must be a plain object, not a Map, a class instance or an object inheriting thresholds");
  }
  // Reflect.ownKeys, not Object.keys, because a symbol or non-enumerable key would be dropped unseen.
  const keys = Reflect.ownKeys(budget);
  for (const key of keys) {
    if (typeof key !== "string" || !BUDGET_KEYS.includes(key)) {
      throw new RangeError(`budget.${String(key)} is never checked here: a budget bounds only p50Us, p90Us, p95Us and p99Us`);
    }
  }
  const checked: { -readonly [K in keyof LatencySloBudget]: number } = {};
  for (const { key } of OBJECTIVES) {
    // Only the budget's own keys count; an inherited value is not part of it.
    if (!keys.includes(key)) continue;
    const value: unknown = budget[key];
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || (value as number) < 0) {
      throw new RangeError(`budget.${key} must be a nonnegative safe integer of microseconds`);
    }
    // -0 passes the check above; store it as 0.
    checked[key] = value === 0 ? 0 : (value as number);
  }
  if (Object.keys(checked).length === 0) {
    throw new RangeError("a latency SLO needs at least one budgeted percentile");
  }
  return checked;
}

/** Labels every part and sorts by label, keeping input order within a label. */
function labelParts(parts: readonly LatencySloPart[]): LabeledPart[] {
  if (!Array.isArray(parts)) {
    throw new TypeError("parts must be an array of route histograms");
  }
  const labeled: LabeledPart[] = [];
  // An index loop, not for-of: a hole is refused, not read as undefined.
  for (let at = 0; at < parts.length; at += 1) {
    if (!(at in parts)) throw new RangeError(`parts[${at}] is a hole: a sparse array of parts is refused`);
    const part: unknown = parts[at];
    if (typeof part !== "object" || part === null) {
      throw new TypeError(`parts[${at}] must be an object with a route and a histogram`);
    }
    const { route, histogram } = part as LatencySloPart;
    labeled.push({ route: routeLabel(route), histogram, at });
  }
  return labeled.sort((a, b) => (a.route < b.route ? -1 : a.route > b.route ? 1 : a.at - b.at));
}

/** The bucket holding the nearest rank of p, clipped to the exact extremes. */
function boundAt(
  filled: readonly LatencyBucket[],
  count: number,
  minUs: number,
  maxUs: number,
  metric: LatencySloMetric,
  p: number,
): LatencySloPercentile {
  const rank = nearestRank(p, count);
  if (rank === 1) return { metric, rank, lowUs: minUs, highUs: minUs };
  if (rank === count) return { metric, rank, lowUs: maxUs, highUs: maxUs };
  // Counts are integers and total at most Number.MAX_SAFE_INTEGER, so this running sum is exact.
  let seen = 0;
  for (const bucket of filled) {
    seen += bucket.count;
    if (seen >= rank) {
      return { metric, rank, lowUs: Math.max(bucket.lowUs, minUs), highUs: Math.min(bucket.highUs, maxUs) };
    }
  }
  throw new Error("histogram buckets do not add up to its count");
}

function verdictOf(lowUs: number, highUs: number, thresholdUs: number): LatencySloVerdict {
  if (highUs <= thresholdUs) return "within";
  if (lowUs > thresholdUs) return "breached";
  return "indeterminate";
}

function worstOf(found: readonly LatencySloStatus[]): LatencySloStatus {
  return WORST_FIRST.find(status => found.includes(status)) ?? "no-samples";
}

function auditRoute(route: string, histograms: readonly LatencyHistogram[], budget: LatencySloBudget): LatencySloRoute {
  const merged = mergeLatencyHistograms(histograms);
  const { count, minUs, maxUs } = merged;
  const parts = histograms.length;
  if (minUs === null || maxUs === null) {
    return { route, parts, count, minUs: null, maxUs: null, percentiles: [], checks: [], status: "no-samples" };
  }
  const filled = merged.buckets();
  const percentiles = OBJECTIVES.map(({ metric, p }) => boundAt(filled, count, minUs, maxUs, metric, p));
  const checks: LatencySloCheck[] = [];
  for (const [at, { key }] of OBJECTIVES.entries()) {
    const thresholdUs = budget[key];
    if (thresholdUs === undefined) continue;
    const { metric, lowUs, highUs } = percentiles[at]!;
    checks.push({ metric, thresholdUs, verdict: verdictOf(lowUs, highUs, thresholdUs), lowUs, highUs });
  }
  const status = worstOf(checks.map(({ verdict }) => STATUS_OF_VERDICT[verdict]));
  return { route, parts, count, minUs, maxUs, percentiles, checks, status };
}

/**
 * Merges the parts per route label, bounds p50, p90, p95 and p99 of each route, and judges every
 * budgeted percentile. Throws on malformed input.
 */
export function summarizeTelemetryLatencySlo(input: TelemetryLatencySloInput): TelemetryLatencySloSummary {
  if (typeof input !== "object" || input === null) {
    throw new TypeError("input must be an object with parts and a budget");
  }
  const budget = checkBudget(input.budget);
  const labeled = labelParts(input.parts);
  const routes: LatencySloRoute[] = [];
  for (let start = 0; start < labeled.length; ) {
    const route = labeled[start]!.route;
    let end = start + 1;
    while (end < labeled.length && labeled[end]!.route === route) end += 1;
    routes.push(auditRoute(route, labeled.slice(start, end).map(({ histogram }) => histogram), budget));
    start = end;
  }
  return { status: worstOf(routes.map(({ status }) => status)), budget, routes };
}
