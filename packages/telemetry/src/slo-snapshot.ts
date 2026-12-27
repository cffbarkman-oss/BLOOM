/**
 * One SLO health snapshot from a sliding-window rate reading and the latency samples of that window.
 *
 * Inputs. `rateReading` is what a SlidingRateCounter (sliding-rate.ts) reported for the window.
 * `latencySamplesMs` are request latencies in milliseconds. `latencyBudget` bounds p50, p90 and p99
 * the way percentiles.ts does. `maxErrorRatio` is the largest error ratio the SLO allows, written as
 * a fraction: 0.01 means 1%. Without it the error ratio is reported, not judged. An empty budget
 * likewise reports latency without judging it. At least one objective must be set: a snapshot
 * that judges nothing would call every window healthy.
 *
 * Status. A breach is an observed fact, so any breach makes the snapshot "degraded", even when
 * the window is partial. Without a breach, missing evidence gives "insufficient-window":
 *
 *   partial-window       the window reaches back before the counter's startMs, into time never observed
 *   no-events            the window holds no events, so the error ratio is unavailable (null, not 0)
 *   no-latency-samples   no latency was measured, so the budget cannot be shown to hold
 *
 * Only a fully observed window with events, latency samples and no breach is "healthy". A degraded
 * snapshot still lists its evidence gaps, so a reader sees what the window lacked.
 *
 * Exactness. Latency is percentiles.ts `summarize` (nearest rank) then `breaches`: a percentile
 * above its budget breaches, and one equal to it holds. The error ratio is judged in whole basis
 * points. maxErrorRatio must be a multiple of 0.0001, so its limit L in basis points is whole. The
 * reading's errorRatioBps is ceil(errors * 10,000 / events), and for whole L that exceeds L exactly
 * when errors / events exceeds L / 10,000. No floating-point quotient decides a breach.
 * A finer limit such as 0.00005 is refused rather than rounded to a neighbour.
 *
 * Fail closed. Every input is checked before anything is judged. These all throw: a reading whose
 * counts and rates disagree, a negative or non-finite sample, a budget key such as p95Ms that
 * percentiles.ts never computes, and a malformed limit. A forged or corrupt input cannot read as
 * healthy.
 *
 * Pure. Nothing here reads a clock, a file, the network, or the process environment. Equal
 * inputs always give equal snapshots, and the inputs themselves are never changed.
 */

import { breaches, summarize, type Breach, type Budget, type Summary } from "./percentiles.js";
import {
  errorRatioBps as ceilErrorRatioBps,
  eventsPerMinute as ceilEventsPerMinute,
  type SlidingRateReading,
} from "./sliding-rate.js";

const WHOLE_BPS = 10_000;
const BUDGET_KEYS = ["p50Ms", "p90Ms", "p99Ms"] as const;

export type SloHealthStatus = "healthy" | "degraded" | "insufficient-window";

/** Missing evidence that keeps a snapshot without any breach from reading as healthy. */
export type SloEvidenceGap = "partial-window" | "no-events" | "no-latency-samples";

/** A latency percentile above its budget. */
export interface SloLatencyBreach {
  readonly kind: "latency";
  readonly metric: Breach["metric"];
  readonly budgetMs: number;
  readonly actualMs: number;
}

/** An error ratio above maxErrorRatio, with the two counts that decide it exactly. */
export interface SloErrorRatioBreach {
  readonly kind: "error-ratio";
  /** maxErrorRatio in whole basis points. */
  readonly maxErrorRatioBps: number;
  /** The reading's ratio, ceil(errors * 10,000 / events). */
  readonly errorRatioBps: number;
  readonly errors: number;
  readonly events: number;
}

export type SloBreach = SloLatencyBreach | SloErrorRatioBreach;

export interface SloHealthInput {
  /** A reading from a SlidingRateCounter; its counts and rates must agree. */
  readonly rateReading: SlidingRateReading;
  /** Latencies of the window in milliseconds, each finite and nonnegative. May be empty. */
  readonly latencySamplesMs: readonly number[];
  /** Upper bounds for p50, p90 and p99 in milliseconds. Any other key is refused. */
  readonly latencyBudget: Budget;
  /** Largest allowed error ratio, a fraction from 0 to 1 in steps of 0.0001 (one basis point). */
  readonly maxErrorRatio?: number;
}

export interface SloHealthSnapshot {
  readonly status: SloHealthStatus;
  /** Latency breaches in p50, p90, p99 order, then the error ratio. Non-empty exactly when degraded. */
  readonly breaches: readonly SloBreach[];
  /** Gaps in the order SloEvidenceGap lists them. Empty when healthy; may be non-empty when degraded. */
  readonly evidenceGaps: readonly SloEvidenceGap[];
  /** A copy of the checked reading, with its partial flag. */
  readonly rate: SlidingRateReading;
  /** Nearest-rank summary of the latency samples, or null when no sample was given. */
  readonly latency: Summary | null;
  /** The checked budget, holding only the percentiles it bounds. */
  readonly latencyBudget: Budget;
  /** maxErrorRatio in whole basis points, or null when the error ratio is not judged. */
  readonly maxErrorRatioBps: number | null;
}

function isWholeMs(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

/** Checks that the reading is one a SlidingRateCounter could report, and returns a copy of it. */
function checkRateReading(reading: SlidingRateReading): SlidingRateReading {
  if (typeof reading !== "object" || reading === null) {
    throw new TypeError("rateReading must be a sliding-rate reading");
  }
  const { kind, fromMs, toMs, coveredMs, partial, events, errors } = reading;
  if (kind !== "measured" && kind !== "no-events") {
    throw new RangeError('rateReading.kind must be "measured" or "no-events"');
  }
  if (!isWholeMs(fromMs) || !isWholeMs(toMs) || fromMs > toMs || coveredMs !== toMs - fromMs + 1) {
    throw new RangeError("rateReading must span whole milliseconds with fromMs <= toMs and coveredMs = toMs - fromMs + 1");
  }
  if (typeof partial !== "boolean") {
    throw new TypeError("rateReading.partial must be a boolean");
  }
  if (kind === "no-events") {
    if (events !== 0 || errors !== 0 || reading.eventsPerMinute !== 0 || reading.errorRatioBps !== null) {
      throw new RangeError("a no-events reading must report 0 events and 0 errors, a rate of 0 and a null error ratio");
    }
    return { kind, fromMs, toMs, coveredMs, partial, events: 0, errors: 0, eventsPerMinute: 0, errorRatioBps: null };
  }
  if (events === 0) {
    throw new RangeError("a measured reading must hold at least one event");
  }
  // Both helpers throw a RangeError unless 0 <= errors <= events <= SLIDING_RATE_MAX_EVENTS, in whole numbers.
  const ratio = ceilErrorRatioBps(errors, events);
  const perMinute = ceilEventsPerMinute(events, coveredMs);
  if (ratio === null || reading.errorRatioBps !== ratio || reading.eventsPerMinute !== perMinute) {
    throw new RangeError(
      "rateReading must report its errorRatioBps = ceil(errors * 10,000 / events) and eventsPerMinute = ceil(events * 60,000 / coveredMs)",
    );
  }
  return { kind, fromMs, toMs, coveredMs, partial, events, errors, eventsPerMinute: perMinute, errorRatioBps: ratio };
}

/** Checks that each sample is a finite, nonnegative number of milliseconds; returns a copy. */
function checkLatencySamples(list: readonly number[]): number[] {
  if (!Array.isArray(list)) {
    throw new TypeError("latencySamplesMs must be an array of milliseconds");
  }
  const copy: number[] = [];
  // An index loop, not every(): a hole in a sparse array reads as undefined and is refused.
  for (let at = 0; at < list.length; at += 1) {
    const value: unknown = list[at];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      throw new RangeError(`latencySamplesMs[${at}] must be a finite, nonnegative number of milliseconds`);
    }
    copy.push(value === 0 ? 0 : value);
  }
  return copy;
}

/** Checks the budget even when there are no samples, so a broken budget never waits for traffic. */
function checkLatencyBudget(budget: Budget): Budget {
  if (typeof budget !== "object" || budget === null || Array.isArray(budget)) {
    throw new TypeError("latencyBudget must be an object");
  }
  for (const key of Object.keys(budget)) {
    if (!(BUDGET_KEYS as readonly string[]).includes(key)) {
      throw new RangeError(`latencyBudget.${key} is never checked here: a budget bounds only p50Ms, p90Ms and p99Ms`);
    }
  }
  const checked: Budget = {};
  for (const key of BUDGET_KEYS) {
    const value: unknown = budget[key];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      throw new RangeError(`latencyBudget.${key} must be a finite, nonnegative number of milliseconds`);
    }
    checked[key] = value;
  }
  return checked;
}

/** maxErrorRatio in whole basis points, or null when the input leaves it out. */
function checkMaxErrorRatio(maxErrorRatio: number | undefined): number | null {
  if (maxErrorRatio === undefined) return null;
  if (typeof maxErrorRatio !== "number" || !(maxErrorRatio >= 0 && maxErrorRatio <= 1)) {
    throw new RangeError("maxErrorRatio must be a number from 0 to 1");
  }
  // For whole k from 0 to 10,000, k / 10,000 rounds to the same double as the decimal literal of
  // that fraction, and the product below rounds back to k. So this accepts exactly the whole-bps ratios.
  const bps = Math.round(maxErrorRatio * WHOLE_BPS);
  if (bps / WHOLE_BPS !== maxErrorRatio) {
    throw new RangeError("maxErrorRatio must be a whole number of basis points, a multiple of 0.0001");
  }
  return bps === 0 ? 0 : bps;
}

/**
 * The SLO health of one window: "degraded" on any latency or error ratio breach, otherwise
 * "insufficient-window" while evidence is missing, otherwise "healthy". Throws on malformed input.
 */
export function computeSloHealthSnapshot(input: SloHealthInput): SloHealthSnapshot {
  if (typeof input !== "object" || input === null) {
    throw new TypeError("input must be an object");
  }
  const rate = checkRateReading(input.rateReading);
  const samples = checkLatencySamples(input.latencySamplesMs);
  const latencyBudget = checkLatencyBudget(input.latencyBudget);
  const maxErrorRatioBps = checkMaxErrorRatio(input.maxErrorRatio);
  if (Object.keys(latencyBudget).length === 0 && maxErrorRatioBps === null) {
    throw new RangeError("an SLO needs an objective: a latency budget percentile or maxErrorRatio");
  }

  const latency = samples.length === 0 ? null : summarize(samples);
  const found: SloBreach[] = latency === null ? [] : breaches(latency, latencyBudget).map(
    ({ metric, budgetMs, actualMs }): SloBreach => ({ kind: "latency", metric, budgetMs, actualMs }),
  );
  if (maxErrorRatioBps !== null && rate.kind === "measured" && rate.errorRatioBps > maxErrorRatioBps) {
    found.push({
      kind: "error-ratio",
      maxErrorRatioBps,
      errorRatioBps: rate.errorRatioBps,
      errors: rate.errors,
      events: rate.events,
    });
  }

  const evidenceGaps: SloEvidenceGap[] = [];
  if (rate.partial) evidenceGaps.push("partial-window");
  if (rate.kind === "no-events") evidenceGaps.push("no-events");
  if (latency === null) evidenceGaps.push("no-latency-samples");

  const status: SloHealthStatus =
    found.length > 0 ? "degraded" : evidenceGaps.length > 0 ? "insufficient-window" : "healthy";
  return { status, breaches: found, evidenceGaps, rate, latency, latencyBudget, maxErrorRatioBps };
}
