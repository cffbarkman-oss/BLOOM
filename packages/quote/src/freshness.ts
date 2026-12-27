import type { Unknown } from "./types.js";

/**
 * Quote freshness guard: refuses a quote that is too old to show at consent.
 *
 * Age is checked twice, in slots (chain time) and in seconds (wall time), and both limits must
 * pass. Neither stands in for the other: slots can stall while wall time runs on, and a clock can
 * lag while the chain moves. A quote stamped after the current observation means the inputs
 * disagree, so its age is unknown rather than zero.
 *
 * Every input is supplied by the caller; this module never reads a clock or an RPC. Missing or
 * malformed evidence is "unknown", never fresh, and only a "fresh" verdict may proceed. An input
 * that is not an object at all is a caller error and throws instead.
 *
 * Age only: this does not check `QuoteExpiry.expiresAt`, the blockhash expiry
 * (`lastValidBlockHeight`), prices, fees or consent, and it has no default limits.
 */

/** When the quote was priced. */
export interface QuoteAgeStamp {
  /** Slot of the chain state the quote was priced against (for example a provider's context slot). */
  readonly quotedSlot: bigint | Unknown;
  /** Unix seconds when the quote was received, the same clock as `QuoteFreshness.quotedAt`. */
  readonly quotedAt: number | Unknown;
}

/** The caller's current observations, taken as given. */
export interface QuoteAgeNow {
  readonly slot: bigint | Unknown;
  /** Unix seconds. */
  readonly now: number | Unknown;
}

/** Inclusive maxima: an age equal to a limit passes, one more is stale. */
export interface QuoteFreshnessLimits {
  readonly maxAgeSlots: bigint;
  readonly maxAgeSeconds: number;
}

export type SlotAgeCheck =
  | { readonly state: "fresh"; readonly ageSlots: bigint; readonly maxAgeSlots: bigint }
  | {
    readonly state: "stale"; readonly reason: "slot-age-over-limit";
    readonly ageSlots: bigint; readonly maxAgeSlots: bigint;
  }
  | {
    readonly state: "unknown";
    readonly reason: "quote-slot-unknown" | "current-slot-unknown" | "quote-slot-after-current";
    readonly maxAgeSlots: bigint;
  };

export type TimeAgeCheck =
  | { readonly state: "fresh"; readonly ageSeconds: number; readonly maxAgeSeconds: number }
  | {
    readonly state: "stale"; readonly reason: "time-age-over-limit";
    readonly ageSeconds: number; readonly maxAgeSeconds: number;
  }
  | {
    readonly state: "unknown";
    readonly reason: "quote-time-unknown" | "current-time-unknown" | "quote-time-after-current";
    readonly maxAgeSeconds: number;
  };

export type QuoteFreshnessReason =
  | Extract<SlotAgeCheck, { readonly reason: string }>["reason"]
  | Extract<TimeAgeCheck, { readonly reason: string }>["reason"];

/**
 * "fresh" only when both checks are fresh. Otherwise "stale" when either age is over its limit,
 * else "unknown"; `reasons` lists every failing check, slots first.
 */
export type QuoteFreshnessVerdict =
  | {
    readonly state: "fresh";
    readonly slots: Extract<SlotAgeCheck, { readonly state: "fresh" }>;
    readonly time: Extract<TimeAgeCheck, { readonly state: "fresh" }>;
  }
  | {
    readonly state: "stale" | "unknown";
    readonly reasons: readonly QuoteFreshnessReason[];
    readonly slots: SlotAgeCheck;
    readonly time: TimeAgeCheck;
  };

const U64_MAX = 0xffff_ffff_ffff_ffffn;

function isSlot(value: unknown): value is bigint {
  return typeof value === "bigint" && value >= 0n && value <= U64_MAX;
}

function isUnixSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function requireObject(value: unknown, name: "stamp" | "current" | "limits"): void {
  if (typeof value !== "object" || value === null) {
    throw new TypeError(`quote freshness ${name} must be a non-null object`);
  }
}

function slotAge(quotedSlot: unknown, currentSlot: unknown, maxAgeSlots: bigint): SlotAgeCheck {
  if (!isSlot(quotedSlot)) return { state: "unknown", reason: "quote-slot-unknown", maxAgeSlots };
  if (!isSlot(currentSlot)) return { state: "unknown", reason: "current-slot-unknown", maxAgeSlots };
  if (quotedSlot > currentSlot) return { state: "unknown", reason: "quote-slot-after-current", maxAgeSlots };
  const ageSlots = currentSlot - quotedSlot;
  return ageSlots > maxAgeSlots
    ? { state: "stale", reason: "slot-age-over-limit", ageSlots, maxAgeSlots }
    : { state: "fresh", ageSlots, maxAgeSlots };
}

function timeAge(quotedAt: unknown, now: unknown, maxAgeSeconds: number): TimeAgeCheck {
  if (!isUnixSeconds(quotedAt)) return { state: "unknown", reason: "quote-time-unknown", maxAgeSeconds };
  if (!isUnixSeconds(now)) return { state: "unknown", reason: "current-time-unknown", maxAgeSeconds };
  if (quotedAt > now) return { state: "unknown", reason: "quote-time-after-current", maxAgeSeconds };
  const ageSeconds = now - quotedAt;
  return ageSeconds > maxAgeSeconds
    ? { state: "stale", reason: "time-age-over-limit", ageSeconds, maxAgeSeconds }
    : { state: "fresh", ageSeconds, maxAgeSeconds };
}

/**
 * Check a quote's age against both limits. Evidence problems return a typed refusal. Caller errors
 * throw instead. A non-object argument is a TypeError. An invalid limit is a RangeError, because
 * no limit can safely be assumed.
 */
export function checkQuoteFreshness(
  stamp: QuoteAgeStamp,
  current: QuoteAgeNow,
  limits: QuoteFreshnessLimits,
): QuoteFreshnessVerdict {
  requireObject(stamp, "stamp");
  requireObject(current, "current");
  requireObject(limits, "limits");
  // Each value is read once, so a getter cannot answer differently between check and use.
  const { maxAgeSlots, maxAgeSeconds } = limits;
  if (!isSlot(maxAgeSlots) || !isUnixSeconds(maxAgeSeconds)) {
    throw new RangeError("quote freshness limits must be a u64 slot count and nonnegative whole seconds");
  }
  const slots = Object.freeze(slotAge(stamp.quotedSlot, current.slot, maxAgeSlots));
  const time = Object.freeze(timeAge(stamp.quotedAt, current.now, maxAgeSeconds));
  if (slots.state === "fresh" && time.state === "fresh") return Object.freeze({ state: "fresh", slots, time });
  const reasons: QuoteFreshnessReason[] = [];
  if (slots.state !== "fresh") reasons.push(slots.reason);
  if (time.state !== "fresh") reasons.push(time.reason);
  const state = slots.state === "stale" || time.state === "stale" ? "stale" : "unknown";
  return Object.freeze({ state, reasons: Object.freeze(reasons), slots, time });
}
