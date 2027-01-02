import type { Unknown } from "./types.js";

/**
 * The greatest age a quote can have when its timestamp comes from another clock.
 *
 * Local time minus a source's timestamp is off by the difference between their clocks. Say the source
 * runs 400 ms fast. An 800 ms old quote then looks 400 ms old and passes a 500 ms limit.
 *
 * Every request to the source bounds that difference. The source read its clock between the sending of
 * that request and the arrival of the answer. So with offset = source clock - local clock:
 *
 *   sourceAtMs - receivedAtMs  <=  offset  <=  sourceAtMs - sentAtMs
 *
 * All samples see the same offset, so it lies where all their intervals overlap. The upper end of that
 * overlap gives the age:
 *
 *   worstCaseAgeMs = nowMs - quoteSourceAtMs + offsetMaxMs
 *
 * It exceeds the true age by the shortest outbound delay among the samples. Slow and missing answers
 * can raise it but never lower it.
 *
 * This holds under four conditions, which the caller has to ensure:
 *
 *   one local clock   `sentAtMs`, `receivedAtMs` and `nowMs` are readings of a single clock.
 *   live readings     A sample carries the source's clock as read for that very request. A cached time,
 *                     such as the quote's own timestamp, makes the source look slow. The quote then
 *                     looks too young.
 *   steady offset     The offset stays the same from the oldest sample until `nowMs`, and from the
 *                     quote on if that is older. Clocks drift, so keep `maxSampleAgeMs` short.
 *                     Take samples before and after the quote, so that a step near it falls between
 *                     them. A step may still hide inside the round trips around it. The age is then
 *                     too low, by at most one of those round trips.
 *   exact readings    Round `sentAtMs` down. Round `receivedAtMs` and `nowMs` up. A source that
 *                     truncates its time still makes the age too low by less than one unit of its
 *                     clock. That is almost a second for a source that reports whole seconds only.
 *
 * Pure: no network, clock or stored state, and no default limit. Bad evidence is data and gives
 * "unknown". A bad limit is a caller error. It throws a RangeError, even without evidence.
 *
 * Not checked here: whether the source is honest about its clock, and whether the age is acceptable.
 */

/** One request to the source. All times are whole Unix milliseconds. Seconds are refused. */
export interface ClockSample {
  /** Local clock, just before the request was sent. */
  readonly sentAtMs: number;
  /** The source's own clock, read while it answered this request. */
  readonly sourceAtMs: number;
  /** Local clock, just after the answer arrived. */
  readonly receivedAtMs: number;
}

export interface QuoteAgeEvidence {
  /** In any order. A sample without three usable times has no interval, so it is left out. */
  readonly samples: readonly ClockSample[];
  /** When the quote was priced, by the source's clock. */
  readonly quoteSourceAtMs: number | Unknown;
  /** The local clock now. */
  readonly nowMs: number | Unknown;
}

/** Both are positive whole numbers. There is no default for either. */
export interface ClockSampleLimits {
  /** Fewer usable samples than this give "unknown". One alone cannot show that the source clock was set. */
  readonly minSamples: number;
  /** Inclusive, and counted from `sentAtMs`. An older sample is left out. */
  readonly maxSampleAgeMs: number;
}

/**
 * Why there is no age. The first reason that applies, in this order:
 *
 *   quote-time-unknown         `quoteSourceAtMs` is not in Unix milliseconds
 *   current-time-unknown       `nowMs` is not in Unix milliseconds
 *   clock-step                 the intervals have no common offset, or an answer arrives before its
 *                              request or after `nowMs`. A clock was set, or a reading is wrong.
 *   samples-too-old            there were enough samples, but too few of those are recent
 *   too-few-samples            there were never enough samples
 *   quote-time-after-current   even the greatest offset puts the quote after `nowMs`
 */
export type QuoteAgeUnknownReason =
  | "quote-time-unknown" | "current-time-unknown" | "clock-step" | "samples-too-old" | "too-few-samples"
  | "quote-time-after-current";

/** Only "bounded" may proceed, and only if `worstCaseAgeMs` is within the caller's own limit. */
export type QuoteAgeBound =
  | {
    readonly status: "bounded";
    /** The quote is at most this old. Never negative. */
    readonly worstCaseAgeMs: number;
    /** Source clock minus local clock. Positive if the source runs fast. */
    readonly offsetMinMs: number;
    readonly offsetMaxMs: number;
    /** How many samples gave these bounds. */
    readonly samplesUsed: number;
  }
  | { readonly status: "unknown"; readonly reason: QuoteAgeUnknownReason; readonly worstCaseAgeMs: Unknown };

/**
 * 9999-12-31T23:59:59Z in Unix seconds is 253_402_300_799. Every time in seconds therefore lies below
 * this range. Present-day microseconds lie above it. Times in the wrong unit could shrink the age.
 */
const FIRST_UNIX_MS = 253_402_300_800;
const LAST_UNIX_MS = 253_402_300_799_999;

function isUnixMs(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= FIRST_UNIX_MS && value <= LAST_UNIX_MS;
}

/** 0 is refused, because it is the usual unset value. */
function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** One read of one field. A primitive or missing container gives undefined, which no check accepts. */
function field(container: unknown, key: string): unknown {
  return typeof container === "object" && container !== null ? Reflect.get(container, key) : undefined;
}

function unknown(reason: QuoteAgeUnknownReason): QuoteAgeBound {
  return Object.freeze({ status: "unknown", reason, worstCaseAgeMs: "unknown" });
}

/**
 * Bound the age of one quote. The result is frozen and depends only on the two arguments. The order of
 * the samples never matters. An error from caller code, such as a getter, propagates unchanged.
 */
export function boundQuoteAge(evidence: QuoteAgeEvidence, limits: ClockSampleLimits): QuoteAgeBound {
  const minSamples = field(limits, "minSamples");
  const maxSampleAgeMs = field(limits, "maxSampleAgeMs");
  if (!isPositiveInteger(minSamples)) throw new RangeError("clock sample limit minSamples must be a positive integer");
  if (!isPositiveInteger(maxSampleAgeMs)) {
    throw new RangeError("clock sample limit maxSampleAgeMs must be a positive integer");
  }

  const quoteSourceAtMs = field(evidence, "quoteSourceAtMs");
  const nowMs = field(evidence, "nowMs");
  const samples = field(evidence, "samples");
  if (!isUnixMs(quoteSourceAtMs)) return unknown("quote-time-unknown");
  if (!isUnixMs(nowMs)) return unknown("current-time-unknown");

  let samplesUsed = 0;
  let samplesTooOld = 0;
  let answeredAfterNow = false;
  let offsetMinMs = -Infinity;
  let offsetMaxMs = Infinity;
  for (const sample of Array.isArray(samples) ? samples : []) {
    const sentAtMs = field(sample, "sentAtMs");
    const sourceAtMs = field(sample, "sourceAtMs");
    const receivedAtMs = field(sample, "receivedAtMs");
    if (!isUnixMs(sentAtMs) || !isUnixMs(sourceAtMs) || !isUnixMs(receivedAtMs)) continue;
    if (receivedAtMs > nowMs) answeredAfterNow = true;
    else if (nowMs - sentAtMs > maxSampleAgeMs) samplesTooOld += 1;
    else {
      // Unix milliseconds are safe integers in one narrow range, so every difference is exact.
      samplesUsed += 1;
      offsetMinMs = Math.max(offsetMinMs, sourceAtMs - receivedAtMs);
      offsetMaxMs = Math.min(offsetMaxMs, sourceAtMs - sentAtMs);
    }
  }

  // An answer before its request has an empty interval, so this finds it too.
  if (answeredAfterNow || offsetMinMs > offsetMaxMs) return unknown("clock-step");
  if (samplesUsed < minSamples) {
    return unknown(samplesUsed + samplesTooOld < minSamples ? "too-few-samples" : "samples-too-old");
  }
  const worstCaseAgeMs = nowMs - quoteSourceAtMs + offsetMaxMs;
  if (worstCaseAgeMs < 0) return unknown("quote-time-after-current");
  return Object.freeze({ status: "bounded", worstCaseAgeMs, offsetMinMs, offsetMaxMs, samplesUsed });
}
