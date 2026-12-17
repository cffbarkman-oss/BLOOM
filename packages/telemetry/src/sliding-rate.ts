/**
 * Sliding-window event rate and error ratio in fixed memory.
 *
 * RPC budgets, alert delivery and API health need "requests and errors per minute" over a recent
 * window. A list of timestamps grows with the traffic. This counter keeps a ring of N buckets
 * instead, each bucketMs wide, held in two Float64Arrays allocated once (16 bytes per bucket).
 * Recording allocates nothing and a read allocates only its result, so memory is the same after
 * any number of events.
 *
 * Time. The caller passes each time in whole milliseconds, as a nonnegative safe integer. The counter
 * never reads a clock, so a test can replay traffic exactly. A time t names the millisecond
 * [t, t + 1). The counter observes from startMs on. A window reaching back before startMs is
 * flagged `partial`: the time before startMs was never observed, which is not the same as quiet.
 *
 * Buckets. Bucket k holds the half-open interval [k * bucketMs, (k + 1) * bucketMs): its first
 * millisecond is included and the first millisecond of bucket k + 1 is not. The window is the N
 * buckets that end with the latest time's bucket. When the latest time enters a new bucket,
 * every bucket that leaves the window is cleared, on record and on read alike. An event at t counts
 * until the latest time reaches (floor(t / bucketMs) + N) * bucketMs. That keeps it in the window for
 * at least (N - 1) * bucketMs + 1 and at most N * bucketMs milliseconds.
 *
 * Late times. A time may lie up to one bucket width (bucketMs) before the latest time seen, so
 * events stamped by concurrent handlers still land in their own bucket. A time further back, or a
 * time before startMs, throws and changes nothing, because counting it would put it in the wrong
 * window. A read never moves the latest time back; it reports the window up to the latest time seen.
 *
 * Rates. Over the observed part of the window, fromMs to toMs inclusive (coveredMs milliseconds):
 *
 *   eventsPerMinute = ceil(events * 60,000 / coveredMs)
 *   errorRatioBps   = ceil(errors * 10,000 / events), or null when there are no events
 *
 * Both values round up. The reported r and the exact x satisfy x <= r < x + 1, so r is 0 only when
 * x is. For a whole-number limit L, x <= L exactly when r <= L, and x > L exactly when r > L. A
 * budget or alert threshold compared with r therefore decides as it would on the exact value. A
 * window with no events has its own result, kind "no-events": a rate of 0 over coveredMs observed
 * milliseconds and an error ratio of null (unavailable, not 0).
 *
 * Exactness. Counts are whole numbers, and the arithmetic is exact while a window holds at most
 * SLIDING_RATE_MAX_EVENTS events, the largest count for which events * 60,000 is a safe integer.
 * Above that, a read throws instead of returning a rounded number.
 */

const MINUTE_MS = 60_000;
const WHOLE_BPS = 10_000;

/** Largest bucket count: two Float64Arrays of this length take 1 MiB. */
export const SLIDING_RATE_MAX_BUCKETS = 65_536;
/** Most events one window may hold for exact arithmetic: floor((2^53 - 1) / 60,000). */
export const SLIDING_RATE_MAX_EVENTS = 150_119_987_579;

export type SlidingRateOutcome = "ok" | "error";

export interface SlidingRateOptions {
  /** Bucket width in whole milliseconds, at least 1. */
  readonly bucketMs: number;
  /** Buckets in the window, from 2 to SLIDING_RATE_MAX_BUCKETS. The window spans bucketMs * bucketCount. */
  readonly bucketCount: number;
  /** First observed millisecond. Earlier times are refused, and windows reaching before it are partial. */
  readonly startMs: number;
}

/** The observed part of the window a reading describes. */
export interface SlidingRateSpan {
  /** First observed millisecond, included: the start of the oldest bucket, or startMs if later. */
  readonly fromMs: number;
  /** Latest millisecond seen, included. A read up to one bucket in the past does not move it back. */
  readonly toMs: number;
  /** toMs - fromMs + 1: whole milliseconds observed, at least 1. Rates are taken over this span. */
  readonly coveredMs: number;
  /** True while the window reaches back before startMs, so some of the window was never observed. */
  readonly partial: boolean;
}

/** No events in the observed span. The rate is an observed 0; the error ratio is unavailable. */
export interface SlidingRateNoEvents extends SlidingRateSpan {
  readonly kind: "no-events";
  readonly events: 0;
  readonly errors: 0;
  readonly eventsPerMinute: 0;
  readonly errorRatioBps: null;
}

/** At least one event in the observed span. */
export interface SlidingRateMeasured extends SlidingRateSpan {
  readonly kind: "measured";
  /** Events recorded in the window, at least 1. */
  readonly events: number;
  /** Of those, the events recorded as "error". */
  readonly errors: number;
  /** ceil(events * 60,000 / coveredMs), at least 1. */
  readonly eventsPerMinute: number;
  /** ceil(errors * 10,000 / events), from 0 to 10,000. */
  readonly errorRatioBps: number;
}

export type SlidingRateReading = SlidingRateNoEvents | SlidingRateMeasured;

export interface SlidingRateCounter {
  /** Counts one event at atMs. Throws, changing nothing, on a bad outcome or a refused time. */
  record(atMs: number, outcome: SlidingRateOutcome): void;
  /** Moves time forward to atMs, which may lie up to one bucket back, and reports the window. */
  read(atMs: number): SlidingRateReading;
}

/** ceil(p / d) for safe integers p >= 0 and d >= 1. The remainder of two doubles is exact. */
function ceilDiv(p: number, d: number): number {
  const rest = p % d;
  return (p - rest) / d + (rest === 0 ? 0 : 1);
}

function checkedEvents(events: number): void {
  if (!Number.isSafeInteger(events) || events < 0 || events > SLIDING_RATE_MAX_EVENTS) {
    throw new RangeError("events must be a whole number from 0 to " + SLIDING_RATE_MAX_EVENTS);
  }
}

/**
 * Integer events per minute over coveredMs observed milliseconds, rounded up: ceil(events * 60,000 /
 * coveredMs). Throws unless events is a whole number up to SLIDING_RATE_MAX_EVENTS and coveredMs is
 * a positive safe integer.
 */
export function eventsPerMinute(events: number, coveredMs: number): number {
  checkedEvents(events);
  if (!Number.isSafeInteger(coveredMs) || coveredMs < 1) {
    throw new RangeError("coveredMs must be a positive safe integer");
  }
  return ceilDiv(events * MINUTE_MS, coveredMs);
}

/**
 * Error ratio in basis points, rounded up: ceil(errors * 10,000 / events). Null when there are no
 * events: no evidence is not a zero error ratio. Throws unless events is a whole number up to
 * SLIDING_RATE_MAX_EVENTS and errors a whole number from 0 to events.
 */
export function errorRatioBps(errors: number, events: number): number | null {
  checkedEvents(events);
  if (!Number.isSafeInteger(errors) || errors < 0 || errors > events) {
    throw new RangeError("errors must be a whole number from 0 to events");
  }
  return events === 0 ? null : ceilDiv(errors * WHOLE_BPS, events);
}

function wholeMs(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(name + " must be a nonnegative safe integer of milliseconds");
  }
  // -0 passes the check above; use 0 so no reported time is -0.
  return value === 0 ? 0 : value;
}

/** An empty counter whose window starts observing at options.startMs. */
export function createSlidingRateCounter(options: SlidingRateOptions): SlidingRateCounter {
  const { bucketMs, bucketCount } = options;
  if (!Number.isSafeInteger(bucketMs) || bucketMs < 1) {
    throw new RangeError("bucketMs must be a positive safe integer");
  }
  if (!Number.isSafeInteger(bucketCount) || bucketCount < 2 || bucketCount > SLIDING_RATE_MAX_BUCKETS) {
    throw new RangeError("bucketCount must be a whole number from 2 to " + SLIDING_RATE_MAX_BUCKETS);
  }
  if (!Number.isSafeInteger(bucketMs * bucketCount)) {
    throw new RangeError("the window (bucketMs * bucketCount) must be a safe integer number of milliseconds");
  }
  const startMs = wholeMs(options.startMs, "startMs");
  // Bucket number b lives in slot b % bucketCount. Slots hold the window's buckets, numbers head - N + 1 through head.
  const eventCounts = new Float64Array(bucketCount);
  const errorCounts = new Float64Array(bucketCount);
  // Exact division: at - at % bucketMs is a multiple of bucketMs.
  const bucketOf = (at: number): number => (at - (at % bucketMs)) / bucketMs;
  let latest = startMs;
  let head = bucketOf(startMs);
  let windowEvents = 0;
  let windowErrors = 0;

  /** Checks a time against startMs and the one-bucket allowance, moves time forward and returns the time's bucket. */
  function admit(value: number): number {
    const at = wholeMs(value, "atMs");
    if (at < startMs) {
      throw new RangeError(`atMs ${at} is before the counter's startMs ${startMs}`);
    }
    if (at < latest - bucketMs) {
      throw new RangeError(`atMs ${at} is more than one bucket (${bucketMs} ms) before the latest time ${latest}`);
    }
    const bucket = bucketOf(at);
    if (bucket - head >= bucketCount) {
      eventCounts.fill(0);
      errorCounts.fill(0);
      windowEvents = 0;
      windowErrors = 0;
    } else {
      // Bucket head + i takes the slot of head + i - N, which has just left the window.
      for (let next = head + 1; next <= bucket; next += 1) {
        const slot = next % bucketCount;
        windowEvents -= eventCounts[slot]!;
        windowErrors -= errorCounts[slot]!;
        eventCounts[slot] = 0;
        errorCounts[slot] = 0;
      }
    }
    if (at > latest) latest = at;
    if (bucket > head) head = bucket;
    return bucket;
  }

  return {
    record(atMs, outcome) {
      if (outcome !== "ok" && outcome !== "error") {
        throw new RangeError('outcome must be "ok" or "error"');
      }
      const slot = admit(atMs) % bucketCount;
      eventCounts[slot] = eventCounts[slot]! + 1;
      windowEvents += 1;
      if (outcome === "error") {
        errorCounts[slot] = errorCounts[slot]! + 1;
        windowErrors += 1;
      }
    },
    read(atMs) {
      admit(atMs);
      const windowStartMs = (head - bucketCount + 1) * bucketMs;
      const fromMs = Math.max(startMs, windowStartMs);
      const coveredMs = latest - fromMs + 1;
      const partial = startMs > windowStartMs;
      const ratio = errorRatioBps(windowErrors, windowEvents);
      if (ratio === null) {
        return {
          kind: "no-events",
          fromMs,
          toMs: latest,
          coveredMs,
          partial,
          events: 0,
          errors: 0,
          eventsPerMinute: 0,
          errorRatioBps: null,
        };
      }
      return {
        kind: "measured",
        fromMs,
        toMs: latest,
        coveredMs,
        partial,
        events: windowEvents,
        errors: windowErrors,
        eventsPerMinute: eventsPerMinute(windowEvents, coveredMs),
        errorRatioBps: ratio,
      };
    },
  };
}
