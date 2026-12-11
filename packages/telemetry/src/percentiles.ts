/**
 * Percentiles and budgets.
 *
 * Averages hide the only thing that matters: the slow tail. A product with a 120ms median and a
 * four second p99 feels broken to the users who matter most - the ones refreshing during a launch.
 * Every summary here reports the tail, and every budget is checked against it.
 */

export interface Summary {
  count: number;
  min: number;
  p50: number;
  p90: number;
  p99: number;
  max: number;
}

function sortedSamples(values: number[]): number[] {
  const sorted = [...values];
  if (!sorted.every(Number.isFinite)) throw new Error("samples must be finite");
  return sorted.sort((a, b) => a - b);
}

function nearestRank(sorted: number[], p: number): number {
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))]!;
}

/** Nearest-rank percentile on a sorted copy; no interpolation, so the number is an observed value. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) throw new Error("cannot take a percentile of no values");
  if (!Number.isFinite(p) || p <= 0 || p > 100) {
    throw new Error("percentile must be finite and within 0..100");
  }
  return nearestRank(sortedSamples(values), p);
}

export function summarize(values: number[]): Summary {
  if (values.length === 0) throw new Error("cannot summarize no values");
  const sorted = sortedSamples(values);
  return {
    count: sorted.length,
    min: sorted[0]!,
    p50: nearestRank(sorted, 50),
    p90: nearestRank(sorted, 90),
    p99: nearestRank(sorted, 99),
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

/** Which percentiles exceed their budget. Invalid inputs throw; empty means the budget holds. */
export function breaches(summary: Summary, budget: Budget): Breach[] {
  const stats = [summary.min, summary.p50, summary.p90, summary.p99, summary.max];
  if (
    !Number.isSafeInteger(summary.count) || summary.count <= 0 ||
    !stats.every((value, index) => Number.isFinite(value) && (index === 0 || value >= stats[index - 1]!))
  ) {
    throw new Error("summary must have a positive integer count and finite, ordered values");
  }
  const found: Breach[] = [];
  for (const metric of ["p50", "p90", "p99"] as const) {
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
