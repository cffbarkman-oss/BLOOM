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
 * percentiles.ts never computes, and a malformed limit. A budget must be a plain object. A limit in
 * a Map, under a symbol or on a prototype would never be applied, so it is refused, not dropped.
 * A forged or corrupt input cannot read as healthy.
 *
 * Collected readings. `judgeCollectedSloHealth` turns what a process collected into one status for
 * an operator view. It takes the rate reading and one latency reading for each event the counter
 * counted, stamped with the same time. A reading from before the window proves nothing about it and is
 * left out. Each of these keeps the status from being "healthy":
 *
 *   invalid-latency      a reading in the window has no usable latency, or no usable time to place it by
 *   unmatched-latency    the window holds more or fewer latency readings than counted events
 *   later-latency        a reading is newer than the window, so the rate reading is out of date
 *
 * It needs both objectives, since one status speaks for both. It never throws. Input it cannot judge
 * gives "unknown" and the reason.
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
  /** Upper bounds for p50, p90 and p99 in milliseconds, in a plain object. Any other key is refused. */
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

/** One counted event's latency, as collected. */
export interface CollectedLatencyReading {
  /** The time given to the rate counter for the same event, in whole milliseconds. */
  readonly atMs: number;
  /** Milliseconds, or null when no duration could be established. Null is never read as 0. */
  readonly latencyMs: number | null;
}

export interface CollectedSloInput {
  /** The counter's reading of the window to judge. */
  readonly rateReading: SlidingRateReading;
  /** One reading for each event the counter counted, in any order. Older ones may still be listed. */
  readonly latencyReadings: readonly CollectedLatencyReading[];
  /** As in SloHealthInput, and it must bound at least one percentile. */
  readonly latencyBudget: Budget;
  /** As in SloHealthInput, but required. A limit of 1 tolerates every error, and says so. */
  readonly maxErrorRatio: number;
}

/** Why collected readings cannot show a healthy window; the file header explains each. */
export type SloCollectionGap = "invalid-latency" | "unmatched-latency" | "later-latency";

/** Where each collected latency reading went. The four counts add up to the readings given. */
export interface CollectedLatencyCounts {
  /** In the window with a usable latency. These are the samples behind the percentiles. */
  readonly measured: number;
  /** In the window without a usable latency, or with no usable time to place it by. */
  readonly invalid: number;
  /** Older than the window, and left out. */
  readonly earlier: number;
  /** Newer than the window. */
  readonly later: number;
}

/** Collected readings that could be judged. */
export interface CollectedSloJudgement extends Omit<SloHealthSnapshot, "evidenceGaps"> {
  /** The snapshot's gaps, then the collection gaps in the order SloCollectionGap lists them. */
  readonly evidenceGaps: readonly (SloEvidenceGap | SloCollectionGap)[];
  readonly latencyReadings: CollectedLatencyCounts;
}

/** Collected readings that could not be judged. It holds no figure, since none can be trusted. */
export interface CollectedSloRefusal {
  readonly status: "unknown";
  /** Which check failed, for the operator. */
  readonly refusal: string;
}

export type CollectedSloHealth = CollectedSloJudgement | CollectedSloRefusal;

function isWholeMs(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isLatencyMs(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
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
    if (!isLatencyMs(value)) {
      throw new RangeError(`latencySamplesMs[${at}] must be a finite, nonnegative number of milliseconds`);
    }
    copy.push(value === 0 ? 0 : value);
  }
  return copy;
}

/**
 * Checks the budget even when there are no samples, so a broken budget never waits for traffic.
 * Refuses any budget holding a limit that would not be applied, since `breaches` sees only the copy
 * made here.
 */
function checkLatencyBudget(budget: Budget): Budget {
  if (typeof budget !== "object" || budget === null || Array.isArray(budget)) {
    throw new TypeError("latencyBudget must be an object");
  }
  // Neither a Map entry nor an inherited limit shows up among the own keys checked below.
  const prototype: unknown = Object.getPrototypeOf(budget);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("latencyBudget must be a plain object, not a Map, a class instance or an object inheriting limits");
  }
  // Reflect.ownKeys, not Object.keys, because a symbol or non-enumerable key would be dropped unseen.
  for (const key of Reflect.ownKeys(budget)) {
    if (!BUDGET_KEYS.some((known) => key === known)) {
      throw new RangeError(`latencyBudget.${String(key)} is never checked here: a budget bounds only p50Ms, p90Ms and p99Ms`);
    }
  }
  const checked: Budget = {};
  for (const key of BUDGET_KEYS) {
    const value: unknown = budget[key];
    if (value === undefined) continue;
    if (!isLatencyMs(value)) {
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

/** Splits collected latency readings by the window the rate reading covers. */
function placeLatencyReadings(
  list: readonly CollectedLatencyReading[],
  { fromMs, toMs }: SlidingRateReading,
): { latencySamplesMs: number[]; counts: CollectedLatencyCounts } {
  if (!Array.isArray(list)) {
    throw new TypeError("latencyReadings must be an array of collected latency readings");
  }
  const latencySamplesMs: number[] = [];
  let invalid = 0;
  let earlier = 0;
  let later = 0;
  // An index loop, not for-each: a hole in a sparse array is a lost measurement and counts as one.
  for (let at = 0; at < list.length; at += 1) {
    const reading: unknown = list[at];
    const { atMs, latencyMs }: { atMs?: unknown; latencyMs?: unknown } =
      typeof reading === "object" && reading !== null ? reading : {};
    // Without a usable time it may belong to this window, so it counts against this window.
    if (!isWholeMs(atMs)) invalid += 1;
    else if (atMs < fromMs) earlier += 1;
    else if (atMs > toMs) later += 1;
    else if (!isLatencyMs(latencyMs)) invalid += 1;
    else latencySamplesMs.push(latencyMs);
  }
  return { latencySamplesMs, counts: { measured: latencySamplesMs.length, invalid, earlier, later } };
}

/**
 * One health status for an operator view, from a rate reading and the latencies collected beside it.
 * "healthy" needs a healthy snapshot and a usable latency for every counted event. A breach among
 * the usable readings is always "degraded", whatever else is missing. Input that cannot be judged is
 * "unknown", with the reason. Never throws, and leaves its input unchanged.
 */
export function judgeCollectedSloHealth(input: CollectedSloInput): CollectedSloHealth {
  try {
    if (typeof input !== "object" || input === null) {
      throw new TypeError("input must be an object");
    }
    // The same copy of the reading places the latencies and is then judged.
    const rateReading = checkRateReading(input.rateReading);
    const { latencySamplesMs, counts } = placeLatencyReadings(input.latencyReadings, rateReading);
    const { latencyBudget, maxErrorRatio } = input;
    const snapshot = computeSloHealthSnapshot({ rateReading, latencySamplesMs, latencyBudget, maxErrorRatio });
    if (snapshot.maxErrorRatioBps === null || Object.keys(snapshot.latencyBudget).length === 0) {
      throw new RangeError("collected readings need both objectives: a latency budget percentile and maxErrorRatio");
    }
    const gaps: SloCollectionGap[] = [];
    if (counts.invalid > 0) gaps.push("invalid-latency");
    if (counts.measured + counts.invalid !== rateReading.events) gaps.push("unmatched-latency");
    if (counts.later > 0) gaps.push("later-latency");
    return {
      ...snapshot,
      status: snapshot.status === "healthy" && gaps.length > 0 ? "insufficient-window" : snapshot.status,
      evidenceGaps: [...snapshot.evidenceGaps, ...gaps],
      latencyReadings: counts,
    };
  } catch (error) {
    return { status: "unknown", refusal: error instanceof Error ? error.message : "the input could not be read" };
  }
}
