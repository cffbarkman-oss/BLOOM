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

/** Nearest-rank percentile on a sorted copy; no interpolation, so the number is an observed value. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) throw new Error("cannot take a percentile of no values");
  if (p <= 0 || p > 100) throw new Error("percentile must be within 0..100");
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))]!;
}

export function summarize(values: number[]): Summary {
  if (values.length === 0) throw new Error("cannot summarize no values");
  return {
    count: values.length,
    min: Math.min(...values),
    p50: percentile(values, 50),
    p90: percentile(values, 90),
    p99: percentile(values, 99),
    max: Math.max(...values),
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

/** Which percentiles exceed their budget. Empty means the budget holds. */
export function breaches(summary: Summary, budget: Budget): Breach[] {
  const found: Breach[] = [];
  if (budget.p50Ms !== undefined && summary.p50 > budget.p50Ms) {
    found.push({ metric: "p50", budgetMs: budget.p50Ms, actualMs: summary.p50 });
  }
  if (budget.p90Ms !== undefined && summary.p90 > budget.p90Ms) {
    found.push({ metric: "p90", budgetMs: budget.p90Ms, actualMs: summary.p90 });
  }
  if (budget.p99Ms !== undefined && summary.p99 > budget.p99Ms) {
    found.push({ metric: "p99", budgetMs: budget.p99Ms, actualMs: summary.p99 });
  }
  return found;
}
