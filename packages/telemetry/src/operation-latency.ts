/**
 * Latency of named in-process operations: which step made a request or order slow.
 *
 * Labels. Operation and outcome each come from a fixed list. Any other value is refused and counted.
 * It is never stored or printed, so no provider, URL, mint or user can become a label. Failures have
 * their own outcome. Fast errors therefore cannot flatter the percentiles of successful work.
 *
 * Samples. Durations round up to whole microseconds, so a slow one is never understated.
 * Each series keeps one bounded histogram (histogram.ts) for percentiles, plus cumulative counts at
 * fixed bounds for the text exposition. An instance takes about 750 KiB: 16 histograms of 47 KiB.
 * That does not grow with the number of samples. Each sum is exact below 2^53 microseconds, about
 * 285 years of measured time.
 *
 * Failure. Timing never breaks the operation it times. A clock that throws, runs backwards or
 * returns anything but a finite number costs one refused sample and nothing else.
 */

import { createLatencyHistogram, type LatencySummary } from "./histogram.js";

/** Every operation that can be a label. The list is closed: callers cannot add to it. */
export const LATENCY_OPERATIONS = Object.freeze([
  "source-fetch", "decode", "store-append", "rpc-read", "quote", "simulate", "submit", "confirm",
] as const);
export type LatencyOperation = typeof LATENCY_OPERATIONS[number];
/** Every outcome that can be a label. */
export const LATENCY_OUTCOMES = Object.freeze(["ok", "error"] as const);
export type LatencyOutcome = typeof LATENCY_OUTCOMES[number];

const METRIC = "bark_operation_duration_seconds";
const REFUSED = "bark_operation_duration_refused_total";
/** Inclusive upper bounds of the exposed buckets, in microseconds: 250 us to 30 s. */
const boundsUs = [250, 500, 1_000, 2_500, 5_000, 10_000, 25_000, 50_000, 100_000, 250_000,
  500_000, 1_000_000, 2_500_000, 5_000_000, 10_000_000, 30_000_000] as const;

export interface OperationLatency {
  /** Starts a monotonic timer. The returned function records once and never throws. */
  start(operation: LatencyOperation): (outcome: LatencyOutcome) => void;
  /** Count, exact min and max, and p50/p95/p99 since creation. Null before the first sample. */
  summary(operation: LatencyOperation, outcome: LatencyOutcome): LatencySummary | null;
  /** Prometheus text. A series appears with its first sample: absence is not an observed zero. */
  exposition(): string;
}

/** `now` is a monotonic clock in milliseconds. Tests can inject their own. */
export function createOperationLatency(now: () => number = () => performance.now()): OperationLatency {
  let refused = 0;
  const series = LATENCY_OPERATIONS.flatMap(operation => LATENCY_OUTCOMES.map(outcome => ({
    operation, outcome, sumUs: 0, bins: boundsUs.map(() => 0), histogram: createLatencyHistogram(),
  })));
  const find = (operation: string, outcome: string) =>
    series.find(row => row.operation === operation && row.outcome === outcome);
  /** NaN for a broken clock, which makes the sample refused below. */
  const read = (): number => {
    try {
      const at: unknown = now();
      return typeof at === "number" ? at : Number.NaN;
    } catch {
      return Number.NaN;
    }
  };
  return {
    start(operation) {
      const startedAt = read();
      let open = true;
      return outcome => {
        if (!open) return;
        open = false;
        const elapsedMs = read() - startedAt;
        // Round up: a slow sample is never understated.
        const us = Math.ceil(elapsedMs * 1_000);
        const row = find(operation, outcome);
        // The sign is checked before rounding: a step back of under 1 us rounds up to -0, not below 0.
        if (row === undefined || !(elapsedMs >= 0) || !Number.isSafeInteger(us)) { refused += 1; return; }
        row.histogram.record(us);
        row.sumUs += us;
        for (let i = 0; i < boundsUs.length; i += 1) {
          if (us <= boundsUs[i]!) row.bins[i] = row.bins[i]! + 1;
        }
      };
    },
    summary(operation, outcome) {
      const row = find(operation, outcome);
      return row === undefined || row.histogram.count === 0 ? null : row.histogram.summary();
    },
    exposition() {
      const lines = ["# HELP " + METRIC + " Duration of a named operation in seconds.", "# TYPE " + METRIC + " histogram"];
      for (const row of series) {
        if (row.histogram.count === 0) continue;
        const labels = `operation="${row.operation}",outcome="${row.outcome}"`;
        boundsUs.forEach((bound, i) => lines.push(`${METRIC}_bucket{${labels},le="${bound / 1_000_000}"} ${row.bins[i]!}`));
        lines.push(`${METRIC}_bucket{${labels},le="+Inf"} ${row.histogram.count}`,
          `${METRIC}_sum{${labels}} ${row.sumUs / 1_000_000}`, `${METRIC}_count{${labels}} ${row.histogram.count}`);
      }
      lines.push("# HELP " + REFUSED + " Samples refused for an invalid clock or label.", "# TYPE " + REFUSED + " counter", REFUSED + " " + refused);
      return lines.join("\n") + "\n";
    },
  };
}
