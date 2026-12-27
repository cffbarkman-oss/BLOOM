/**
 * Percentiles and budgets.
 *
 * Averages hide the only thing that matters: the slow tail. A product with a 120ms median and a
 * four second p99 feels broken to the users who matter most - the ones refreshing during a launch.
 * Every summary here reports the tail, and every budget is checked against it.
 *
 * Rank rule. The p-th percentile of n samples is the sample at 1-based rank ceil(p * n / 100), with p
 * read as the decimal it prints as (99.9 means 999/10, not the binary double nearest it). The rank is
 * computed in exact integer arithmetic. The float form Math.ceil((p / 100) * n) drifts by one rank
 * whenever rounding crosses an integer: (14 / 100) * 100 is 14.000000000000002, so p14 of 1..100 was
 * 15, p99.9 of 1,000 samples was the maximum, and p99 of 2^53 - 1 samples sat one rank below the tail.
 * `nearestRank` is the one place that rule lives; the bounded histogram in histogram.ts uses it too.
 */

export interface Summary {
  count: number;
  min: number;
  p50: number;
  p90: number;
  p99: number;
  max: number;
}

/**
 * `String(p)` for a finite p in (0, 100] is its shortest round-trip decimal: "14", "99.9", or
 * "1.5e-7" once p is below 1e-6. Never a sign, never a positive exponent.
 */
const PRINTED_PERCENTILE = /^(\d+)(?:\.(\d+))?(?:e-(\d+))?$/;

/**
 * 1-based nearest rank of percentile p among `count` samples: exactly ceil(p * count / 100), so
 * always within 1..count. p counts as the decimal it prints as. Throws when count is not a
 * nonnegative safe integer, when it is 0, or when p is not finite and within (0, 100].
 */
export function nearestRank(p: number, count: number): number {
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new Error("sample count must be a nonnegative safe integer");
  }
  if (count === 0) throw new Error("cannot take a percentile of no values");
  if (!Number.isFinite(p) || p <= 0 || p > 100) {
    throw new Error("percentile must be finite and within 0..100");
  }
  const printed = PRINTED_PERCENTILE.exec(String(p));
  // Unreachable for a number that passed the range check; fail closed rather than guess a rank.
  if (printed === null) throw new Error("percentile has no plain decimal form");
  const [, whole, fraction = "", exponent = "0"] = printed;
  // p = (whole and fraction digits) / 10^(fraction length + exponent), and the rank is the
  // ceiling of p * count / 100.
  const numerator = BigInt(whole + fraction) * BigInt(count);
  const denominator = 10n ** (BigInt(fraction.length + 2) + BigInt(exponent));
  return Number((numerator + denominator - 1n) / denominator);
}

/** Only a real array passes: a string, Set or typed array here is a caller bug. */
function sampleArray(values: number[]): number[] {
  if (!Array.isArray(values)) throw new Error("samples must be an array of numbers");
  return values;
}

function sortedSamples(values: number[]): number[] {
  const sorted = [...values];
  if (!sorted.every(Number.isFinite)) throw new Error("samples must be finite");
  return sorted.sort((a, b) => a - b);
}

/** Nearest-rank percentile on a sorted copy; no interpolation, so the number is an observed value. */
export function percentile(values: number[], p: number): number {
  const rank = nearestRank(p, sampleArray(values).length);
  return sortedSamples(values)[rank - 1]!;
}

export function summarize(values: number[]): Summary {
  if (sampleArray(values).length === 0) throw new Error("cannot summarize no values");
  const sorted = sortedSamples(values);
  const at = (p: number) => sorted[nearestRank(p, sorted.length) - 1]!;
  return {
    count: sorted.length,
    min: sorted[0]!,
    p50: at(50),
    p90: at(90),
    p99: at(99),
    max: sorted[sorted.length - 1]!,
  };
}

export interface Budget {
  p50Ms?: number;
  p90Ms?: number;
  p99Ms?: number;
}

export interface Breach {
  metric: "p50" | "p90" | "p99";
  budgetMs: number;
  actualMs: number;
}

/** The percentiles a budget can bound, in the order breaches are reported. */
const BUDGET_METRICS = ["p50", "p90", "p99"] as const;

/**
 * Refuses a budget that `breaches` would not check in full. A key such as p95Ms bounds nothing here,
 * and neither does a Map entry or an inherited p95Ms, which no own key gives away. Ignored, each would
 * come back as an empty list, which reads as "within budget".
 */
function checkBudgetShape(budget: Budget): void {
  const prototype: unknown = typeof budget === "object" && budget !== null ? Object.getPrototypeOf(budget) : undefined;
  if (prototype !== Object.prototype && prototype !== null) throw new Error("budget must be a plain object");
  // Reflect.ownKeys, not Object.keys: a symbol or non-enumerable key would go unchecked just the same.
  for (const key of Reflect.ownKeys(budget)) {
    if (!BUDGET_METRICS.some((metric) => key === `${metric}Ms`)) {
      throw new Error(`budget.${String(key)} is never checked here: a budget bounds only p50Ms, p90Ms and p99Ms`);
    }
  }
}

/**
 * Which percentiles exceed their budget. Invalid inputs throw, a budget key other than p50Ms, p90Ms
 * and p99Ms included. Empty means every percentile the budget bounds holds; `{}` bounds none.
 */
export function breaches(summary: Summary, budget: Budget): Breach[] {
  checkBudgetShape(budget);
  const stats = [summary.min, summary.p50, summary.p90, summary.p99, summary.max];
  if (
    !Number.isSafeInteger(summary.count) || summary.count <= 0 ||
    !stats.every((value, index) => Number.isFinite(value) && (index === 0 || value >= stats[index - 1]!))
  ) {
    throw new Error("summary must have a positive integer count and finite, ordered values");
  }
  const found: Breach[] = [];
  for (const metric of BUDGET_METRICS) {
    const budgetMs = budget[`${metric}Ms`];
    if (budgetMs === undefined) continue;
    if (!Number.isFinite(budgetMs) || budgetMs < 0) {
      throw new Error(`budget for ${metric} must be finite and nonnegative`);
    }
    const actualMs = summary[metric];
    if (actualMs > budgetMs) found.push({ metric, budgetMs, actualMs });
  }
  return found;
}
