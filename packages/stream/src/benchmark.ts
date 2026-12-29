/**
 * Lag and throughput for an event stream.
 *
 * A market-data feed is judged by two numbers a provider will not publish: how many events per second it
 * delivers, and how old each event already was when it arrived. This computes both from arrival samples,
 * with the definition written down because "lag" otherwise means three different things.
 *
 * lag = receivedAt - eventTime. Negative lag means the two clocks disagree or the event was stamped ahead
 * of the wall clock; those samples are counted separately rather than folded into a percentile.
 *
 * `scoreFeeds` puts several feeds side by side on lag, gaps and clock skew.
 */

import type { GapCounts } from "./gaps.js";

export interface ArrivalSample {
  /** Timestamp carried by the event itself, ms. */
  eventTimeMs: number;
  /** Local receive time, ms. */
  receivedAtMs: number;
}

export interface StreamBenchmark {
  count: number;
  durationMs: number;
  /** Null when every sample arrived at one instant: no time passed, so no rate was measured. */
  eventsPerSecond: number | null;
  /** Median lag, ms. Null means no sample with non-negative lag: nothing was measured. A real 0 stays 0. */
  lagP50Ms: number | null;
  /** 95th percentile lag, ms. Null means no sample with non-negative lag. */
  lagP95Ms: number | null;
  /** Largest lag, ms. Null means no sample with non-negative lag. */
  lagMaxMs: number | null;
  /** Samples whose lag was negative. */
  clockSkewCount: number;
  /** Largest gap between consecutive receipts, ms. */
  maxGapMs: number;
}

/** Nearest-rank percentile of an ascending list, or null when the list is empty. */
function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] as number;
}

/**
 * Checks every sample before any metric is computed and returns a copy of the checked values.
 * Without this, a NaN timestamp flows through silently: NaN fails both `lag < 0` and `lag >= 0`, so it
 * drops out of every count, or the duration becomes NaN. A hole in a sparse array would crash the sort.
 * Each element and timestamp is read once. A getter or proxy therefore cannot pass the check with one
 * value and feed the metrics another.
 */
function checkedSamples(samples: unknown): ArrivalSample[] {
  if (!Array.isArray(samples)) throw new TypeError("samples must be an array of arrival samples");
  const length = samples.length;
  if (length === 0) throw new Error("a benchmark needs at least one sample");
  const checked: ArrivalSample[] = [];
  for (let position = 0; position < length; position += 1) {
    if (!(position in samples)) throw new TypeError("sample " + position + " is missing (sparse array)");
    const sample: unknown = samples[position];
    if (typeof sample !== "object" || sample === null) throw new TypeError("sample " + position + " must be an object");
    const { eventTimeMs, receivedAtMs } = sample as Record<string, unknown>;
    if (typeof eventTimeMs !== "number" || !Number.isFinite(eventTimeMs)) {
      throw new RangeError("sample " + position + ": eventTimeMs must be a finite number");
    }
    if (typeof receivedAtMs !== "number" || !Number.isFinite(receivedAtMs)) {
      throw new RangeError("sample " + position + ": receivedAtMs must be a finite number");
    }
    checked.push({ eventTimeMs, receivedAtMs });
  }
  return checked;
}

/**
 * Summarises arrival samples. Throws TypeError when `samples` is not an array, is sparse or holds a
 * non-object, Error when it is empty, and RangeError when a timestamp is not a finite number. The
 * caller's array and its samples are never modified. When every sample is skewed, the three lag figures
 * are null, so a broken clock cannot read as a feed with no delay.
 */
export function summarizeStream(samples: ArrivalSample[]): StreamBenchmark {
  const ordered = checkedSamples(samples).sort((a, b) => a.receivedAtMs - b.receivedAtMs);
  const first = ordered[0]!.receivedAtMs;
  const last = ordered[ordered.length - 1]!.receivedAtMs;
  const durationMs = last - first;
  const lags = ordered.map((sample) => sample.receivedAtMs - sample.eventTimeMs);
  const clockSkewCount = lags.filter((lag) => lag < 0).length;
  const nonNegative = lags.filter((lag) => lag >= 0).sort((a, b) => a - b);
  let maxGapMs = 0;
  for (let index = 1; index < ordered.length; index += 1) {
    maxGapMs = Math.max(maxGapMs, (ordered[index]!.receivedAtMs) - (ordered[index - 1]!.receivedAtMs));
  }
  return {
    count: ordered.length,
    durationMs,
    eventsPerSecond: durationMs === 0 ? null : ((ordered.length - 1) / durationMs) * 1_000,
    lagP50Ms: percentile(nonNegative, 50),
    lagP95Ms: percentile(nonNegative, 95),
    lagMaxMs: nonNegative.length === 0 ? null : (nonNegative[nonNegative.length - 1] as number),
    clockSkewCount,
    maxGapMs,
  };
}

export class ThroughputMeter {
  private readonly samples: ArrivalSample[] = [];

  record(eventTimeMs: number, receivedAtMs: number): void {
    if (!Number.isFinite(eventTimeMs) || !Number.isFinite(receivedAtMs)) throw new Error("timestamps must be finite");
    this.samples.push({ eventTimeMs, receivedAtMs });
  }

  get size(): number {
    return this.samples.length;
  }

  summary(): StreamBenchmark {
    return summarizeStream(this.samples);
  }
}

/** What one feed delivered. Feeds are only comparable over the same market, window and kind of gap tracking. */
export interface FeedMeasurement {
  /** Names the feed; unique in one scorecard. */
  source: string;
  /** `summarizeStream` of its arrivals, or null when nothing arrived. */
  benchmark: StreamBenchmark | null;
  /** `GapDetector.counts(source)`, or null when its gaps were not tracked. */
  gaps: Pick<GapCounts, "observations" | "detected" | "duplicates" | "late"> | null;
}

/** The compared figures and the evidence behind them. Null means not measured, never zero. Lower is better. */
export interface FeedFigures {
  /** Arrival samples behind the lag and skew figures. Not compared: a quiet feed is not a bad one. */
  samples: number;
  /** 95th percentile lag of the samples that are not skewed, ms. */
  lagP95Ms: number | null;
  /**
   * Detected gaps per observation that could reveal one: all after the first, without duplicates and late arrivals.
   * A feed therefore gains nothing by repeating numbered messages. Repeats without a sequence number look new and count.
   */
  gapRate: number | null;
  /** Share of samples stamped ahead of their receipt, from 0 to 1 inclusive. */
  skewShare: number | null;
}

export type FeedRefusal =
  /** No sample has a usable lag. */
  | "lag-unknown"
  /** More than half of the samples are skewed, so the lag of the others proves little. */
  | "mostly-skewed"
  /** Gaps were not tracked, or no observation could have revealed one. */
  | "gaps-unknown";

export interface RankedFeed {
  source: string;
  /** 1 is best, without shared ranks. */
  rank: number;
  figures: { [Figure in keyof FeedFigures]: number };
  /** Place per figure among the ranked feeds. Equal figures share a place, so a tie stays visible. */
  places: { lag: number; gaps: number; skew: number };
}

export interface RefusedFeed {
  source: string;
  /** Every reason that applies, in the order `FeedRefusal` lists them. */
  refusals: FeedRefusal[];
  figures: FeedFigures;
}

export interface FeedScorecard {
  /** Best first. */
  ranked: RankedFeed[];
  /** Feeds without the evidence for a rank, by name. A refusal is not a bad score. */
  refused: RefusedFeed[];
}

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

/** Reads each field once, so a getter cannot pass a check with one value and be scored on another. */
function checkedFeed(feed: unknown, position: number): { source: string; figures: FeedFigures; refusals: FeedRefusal[] } {
  if (typeof feed !== "object" || feed === null) throw new TypeError("feed " + position + " must be an object");
  const { source, benchmark, gaps } = feed as Record<string, unknown>;
  if (typeof source !== "string" || source.length === 0) throw new TypeError("feed " + position + " needs a named source");
  const where = 'feed "' + source + '": ';
  const figures: FeedFigures = { samples: 0, lagP95Ms: null, gapRate: null, skewShare: null };
  const refusals: FeedRefusal[] = [];

  if (benchmark !== null) {
    if (typeof benchmark !== "object") throw new TypeError(where + "benchmark must be a stream benchmark or null");
    const { count, clockSkewCount, lagP95Ms } = benchmark as Record<string, unknown>;
    if (!isCount(count) || count === 0) throw new RangeError(where + "count must be a positive safe integer");
    if (!isCount(clockSkewCount) || clockSkewCount > count) throw new RangeError(where + "clockSkewCount must be a count of its samples");
    if (lagP95Ms !== null && (typeof lagP95Ms !== "number" || !Number.isFinite(lagP95Ms) || lagP95Ms < 0)) {
      throw new RangeError(where + "lagP95Ms must be null or a finite nonnegative lag");
    }
    if (lagP95Ms !== null && clockSkewCount === count) throw new RangeError(where + "has a lag although every sample is skewed");
    figures.samples = count;
    figures.lagP95Ms = lagP95Ms;
    figures.skewShare = clockSkewCount / count;
  }
  if (figures.lagP95Ms === null) refusals.push("lag-unknown");
  if (figures.skewShare !== null && figures.skewShare > 0.5) refusals.push("mostly-skewed");

  if (gaps !== null) {
    if (typeof gaps !== "object") throw new TypeError(where + "gaps must be gap counts or null");
    const { observations, detected, duplicates, late } = gaps as Record<string, unknown>;
    if (!isCount(observations) || !isCount(detected) || !isCount(duplicates) || !isCount(late)) {
      throw new RangeError(where + "gap counts must be nonnegative safe integers");
    }
    const revealing = Math.max(0, observations - 1) - duplicates - late;
    if (detected > revealing) throw new RangeError(where + "has more gaps than observations that could reveal one");
    if (revealing > 0) figures.gapRate = detected / revealing;
  }
  if (figures.gapRate === null) refusals.push("gaps-unknown");
  return { source, figures, refusals };
}

/** 1 plus the number of strictly better values, so equal values share a place. */
function placeOf(value: number, all: readonly number[]): number {
  return 1 + all.filter((other) => other < value).length;
}

/**
 * Compares feeds on lag, gaps and clock skew. A feed is ranked only when all three were measured and at most
 * half of its samples are skewed; otherwise it is listed under `refused` with its reasons.
 *
 * Milliseconds, gaps and skew have no common unit, so no weighted score is invented. Each feed takes a place per
 * figure and the lowest sum of places wins. Equal sums go to the better lag place, then the better gap place, and
 * last to the first name in code unit order. Places are relative: adding or removing a feed can change the order of others.
 *
 * Throws TypeError or RangeError for a malformed or inconsistent feed and Error for a repeated source, because a
 * scorecard over bad figures would still look like a result. The input is never modified and its order never matters.
 */
export function scoreFeeds(feeds: readonly FeedMeasurement[]): FeedScorecard {
  if (!Array.isArray(feeds)) throw new TypeError("feeds must be an array of feed measurements");
  // Array.from visits holes too, so a hole is refused like a missing feed.
  const checked = Array.from(feeds as readonly unknown[], checkedFeed);
  // Name order first. The sort below is stable and keeps it for feeds with equal places.
  checked.sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : 0));
  for (let at = 1; at < checked.length; at += 1) {
    if (checked[at]!.source === checked[at - 1]!.source) {
      throw new Error('feed "' + checked[at]!.source + '" is listed more than once');
    }
  }
  const refused = checked.filter((feed) => feed.refusals.length > 0)
    .map(({ source, refusals, figures }) => ({ source, refusals, figures }));
  // No refusal means that every figure is a number.
  const rankable = checked.filter((feed) => feed.refusals.length === 0)
    .map(({ source, figures }) => ({ source, figures: figures as RankedFeed["figures"] }));
  const lags = rankable.map((feed) => feed.figures.lagP95Ms);
  const gapRates = rankable.map((feed) => feed.figures.gapRate);
  const skewShares = rankable.map((feed) => feed.figures.skewShare);
  const placed = rankable.map(({ source, figures }) => {
    const places = {
      lag: placeOf(figures.lagP95Ms, lags),
      gaps: placeOf(figures.gapRate, gapRates),
      skew: placeOf(figures.skewShare, skewShares),
    };
    return { source, figures, places, sum: places.lag + places.gaps + places.skew };
  });
  placed.sort((a, b) => a.sum - b.sum || a.places.lag - b.places.lag || a.places.gaps - b.places.gaps);
  return {
    ranked: placed.map(({ source, figures, places }, at) => ({ source, rank: at + 1, figures, places })),
    refused,
  };
}
