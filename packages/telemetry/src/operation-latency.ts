/**
 * Latency of named in-process operations: which step made a request or order slow.
 *
 * Labels. Operation and outcome each come from a fixed list. Any other value is refused and counted.
 * It is never stored or printed, so no provider, URL, mint or user can become a label. Failures have
 * their own outcome. Fast errors therefore cannot flatter the percentiles of successful work.
 * `unknown` is a third outcome: the result could not be established. It is not a kind of error.
 *
 * Samples. Durations round up to whole microseconds, so a slow one is never understated.
 * Each series keeps one bounded histogram (histogram.ts) for percentiles, plus cumulative counts at
 * fixed bounds for the text exposition. An instance takes about 1.1 MiB: 24 histograms of 47 KiB.
 * That does not grow with the number of samples. Each sum is exact below 2^53 microseconds, about
 * 285 years of measured time.
 *
 * Open timers. A timer that never stops records no sample, so `inFlight()` is where a hung operation
 * shows. Each operation keeps its open timers in a linked list, oldest first, of at most 1,024
 * entries. Timers beyond that are only counted, so abandoned ones cannot grow memory without limit.
 * The exposition does not include them.
 *
 * Failure. Timing never breaks the operation it times. A clock that throws or returns anything but a
 * finite number costs one refused sample, makes open ages unknown, and does nothing else. When a
 * reading is lower than the one before it, the time between them is unknown. Every timer open across
 * that step has an unknown age, and its sample is refused even if the clock has since caught up.
 */

import { createLatencyHistogram, type LatencySummary } from "./histogram.js";

/** Every operation that can be a label. The list is closed: callers cannot add to it. */
export const LATENCY_OPERATIONS = Object.freeze([
  "source-fetch", "decode", "store-append", "rpc-read", "quote", "simulate", "submit", "confirm",
] as const);
export type LatencyOperation = typeof LATENCY_OPERATIONS[number];
/**
 * Every outcome that can be a label. `unknown` means the result could not be established, and the
 * work may have succeeded: a confirmation that never arrived, for example. Never report it as `error`.
 */
export const LATENCY_OUTCOMES = Object.freeze(["ok", "error", "unknown"] as const);
export type LatencyOutcome = typeof LATENCY_OUTCOMES[number];

const METRIC = "bark_operation_duration_seconds";
const REFUSED = "bark_operation_duration_refused_total";
/** Inclusive upper bounds of the exposed buckets, in microseconds: 250 us to 120 s. */
const boundsUs = [250, 500, 1_000, 2_500, 5_000, 10_000, 25_000, 50_000, 100_000, 250_000,
  500_000, 1_000_000, 2_500_000, 5_000_000, 10_000_000, 30_000_000, 60_000_000, 120_000_000] as const;
/** Open timers kept per operation. Any more are counted without their start. */
const MAX_TRACKED = 1_024;

/** One open timer in its operation's list. */
interface OpenTimer {
  readonly startedAt: number;
  /** How often the clock had stepped back when this timer started. */
  readonly stepsBack: number;
  older: OpenTimer | null;
  newer: OpenTimer | null;
}

export interface OperationLatency {
  /**
   * Starts a monotonic timer. The returned function records once and never throws. It returns the
   * recorded milliseconds, or null after a refused sample and on a repeated call.
   */
  start(operation: LatencyOperation): (outcome: LatencyOutcome) => number | null;
  /** Count, exact min and max, and p50/p95/p99 since creation. Null before the first sample. */
  summary(operation: LatencyOperation, outcome: LatencyOutcome): LatencySummary | null;
  /**
   * Timers started and not yet stopped. Null for an unknown operation.
   * `oldestMs` is the age of the oldest one. It is null, never 0, when no timer is open or that age
   * cannot be known: the clock is unusable or ran backwards, or only untracked timers are left open.
   */
  inFlight(operation: LatencyOperation): { open: number; oldestMs: number | null } | null;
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
  const openTimers = LATENCY_OPERATIONS.map(operation => ({
    operation, open: 0, tracked: 0, oldest: null as OpenTimer | null, newest: null as OpenTimer | null,
  }));
  const findTimers = (operation: string) => openTimers.find(list => list.operation === operation);
  let lastReadMs = Number.NEGATIVE_INFINITY;
  let stepsBack = 0;
  /** NaN for a broken clock. Below, that refuses the sample and leaves the age unknown. */
  const read = (): number => {
    try {
      const at: unknown = now();
      if (typeof at !== "number") return Number.NaN;
      if (Number.isFinite(at)) {
        if (at < lastReadMs) stepsBack += 1;
        lastReadMs = at;
      }
      return at;
    } catch {
      return Number.NaN;
    }
  };
  /** Counts a started timer and returns its list entry, or null when it is only counted. */
  const track = (list: typeof openTimers[number], startedAt: number): OpenTimer | null => {
    // While an untracked timer is open, later ones stay untracked too. Every tracked timer is then
    // older than every untracked one, so the head of the list is always the oldest of them all.
    const tracked = list.tracked === list.open && list.tracked < MAX_TRACKED;
    list.open += 1;
    if (!tracked) return null;
    const timer: OpenTimer = { startedAt, stepsBack, older: list.newest, newer: null };
    if (list.newest === null) list.oldest = timer; else list.newest.newer = timer;
    list.newest = timer;
    list.tracked += 1;
    return timer;
  };
  const untrack = (list: typeof openTimers[number], timer: OpenTimer | null): void => {
    list.open -= 1;
    if (timer === null) return;
    if (timer.older === null) list.oldest = timer.newer; else timer.older.newer = timer.newer;
    if (timer.newer === null) list.newest = timer.older; else timer.newer.older = timer.older;
    // A caller may hold on to a stopped timer. It must not keep its old neighbours in memory.
    timer.older = null;
    timer.newer = null;
    list.tracked -= 1;
  };
  return {
    start(operation) {
      const startedAt = read();
      const stepsBackAtStart = stepsBack;
      const list = findTimers(operation);
      const timer = list === undefined ? null : track(list, startedAt);
      let open = true;
      return outcome => {
        if (!open) return null;
        open = false;
        // Closed before anything can refuse the sample: a stopped timer is never left open.
        if (list !== undefined) untrack(list, timer);
        const elapsedMs = read() - startedAt;
        // Round up: a slow sample is never understated.
        const us = Math.ceil(elapsedMs * 1_000);
        const row = find(operation, outcome);
        // As in inFlight(): after a step back the length is unknown, even where the difference looks valid.
        // Without one it is never negative, so nothing below 0 rounds up to a 0 us sample.
        if (row === undefined || stepsBack !== stepsBackAtStart || !Number.isSafeInteger(us)) { refused += 1; return null; }
        row.histogram.record(us);
        row.sumUs += us;
        for (let i = 0; i < boundsUs.length; i += 1) {
          if (us <= boundsUs[i]!) row.bins[i] = row.bins[i]! + 1;
        }
        return us / 1_000;
      };
    },
    summary(operation, outcome) {
      const row = find(operation, outcome);
      return row === undefined || row.histogram.count === 0 ? null : row.histogram.summary();
    },
    inFlight(operation) {
      const list = findTimers(operation);
      if (list === undefined) return null;
      const { open, oldest } = list;
      if (oldest === null) return { open, oldestMs: null };
      const ageMs = read() - oldest.startedAt;
      // Without a step back since its start, an age between two finite readings is never negative.
      return { open, oldestMs: oldest.stepsBack === stepsBack && Number.isFinite(ageMs) ? ageMs : null };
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
