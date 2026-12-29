import type { Delivery } from "./delivery.js";

/**
 * Per-user quiet hours.
 *
 * A quiet window is a stretch of the user's own wall clock (an IANA time zone such as
 * Europe/Stockholm, not a UTC offset) during which non-urgent alerts wait. Waiting is the point:
 * an alert that fires at 03:00 is held and released when the window ends, never dropped. Urgent
 * classes are an explicit allowlist the user configures; a class nobody listed is not urgent.
 *
 * Release happens at the first instant, at or after the alert, whose local time lies outside the
 * window. That rule keeps daylight-saving days honest:
 * - spring forward: a 22:00-07:00 window on the short night still releases at 07:00 local, one hour
 *   earlier in UTC than the day before; a window ending inside the skipped hour (02:30 in Stockholm)
 *   releases at the transition, because that wall time never happens;
 * - fall back: the repeated hour is still quiet, so a 01:00-03:00 window releases at the second
 *   03:00 (standard time), not after a fixed 120 minutes.
 *
 * Released alerts reuse the rule throttle (`AlertRule.throttleSeconds`): a night of held alerts for
 * one rule leaves at the rule's pace, not as one burst at 07:00. A throttle that pushes a release
 * into the next quiet window waits for that window to end too. Nothing is dropped.
 *
 * Every release time is one that `releaseDue` accepts. An alert held past QUIET_HOURS_MAX_SECONDS could
 * never come due, so it is refused with that reason given.
 *
 * This module produces delivery records only. It sends nothing, keeps no state between calls and
 * reads no clock: the caller passes the times. Unknown inputs are refused per record with a reason,
 * never guessed; a policy the host cannot apply (unknown zone, bad minutes) throws.
 */

/** Minutes in a day; quiet-window bounds are minutes after local midnight. */
export const MINUTES_PER_DAY = 1440;

/** Latest delivery and release time accepted, in Unix seconds (9999-12-31T23:59:59Z). */
export const QUIET_HOURS_MAX_SECONDS = 253_402_300_799;

const RELEASE_OUT_OF_RANGE = "release time out of range";

export interface QuietHoursPolicy {
  /** IANA time zone of the user, e.g. "Europe/Stockholm". */
  timeZone: string;
  /** Local wall-clock minute the window starts (inclusive), 0..1439. */
  startMinute: number;
  /** Local wall-clock minute the window ends (exclusive), 0..1439. A start after the end crosses midnight. */
  endMinute: number;
  /** Alert classes delivered even inside the window. Default: none. */
  urgentClasses?: readonly string[];
}

export interface QuietCandidate {
  delivery: Delivery;
  /** The host's class for this alert, matched exactly against `urgentClasses`. */
  alertClass: string;
  /** The rule's `throttleSeconds`; releases of one rule id are spaced at least this far apart. */
  throttleSeconds?: number;
}

export type QuietDeferral = "quiet-hours" | "throttle";

export type QuietRecord =
  | {
    status: "scheduled";
    delivery: Delivery;
    alertClass: string;
    urgent: boolean;
    /**
     * Unix seconds at which the delivery may go out; equal to `delivery.at` when nothing held it.
     * Never past QUIET_HOURS_MAX_SECONDS.
     */
    deliverAt: number;
    /** Seconds between `delivery.at` and `deliverAt`. */
    heldSeconds: number;
    /** Why it waits, in the order applied; empty when delivered at once. */
    deferredBy: QuietDeferral[];
  }
  | {
    status: "refused";
    /** The delivery exactly as given, which may itself be the malformed part. */
    delivery: unknown;
    alertClass: unknown;
    /** Never scheduled, never silently lost: the host decides what to do with it. */
    reason: string;
  };

export interface QuietRelease {
  /** Scheduled records with `deliverAt <= now`, by `deliverAt` then input order. */
  due: Extract<QuietRecord, { status: "scheduled" }>[];
  /** Scheduled records still held, by `deliverAt` then input order. */
  waiting: Extract<QuietRecord, { status: "scheduled" }>[];
}

export interface QuietHours {
  /** The policy as applied, with the zone in the runtime's canonical spelling. */
  readonly policy: Readonly<Required<QuietHoursPolicy>>;
  /** True when the local wall clock at `at` (Unix seconds) is inside the quiet window. */
  isQuiet(at: number): boolean;
  /**
   * The first instant at or after `at` that is outside the quiet window (`at` itself when outside).
   * Throws a RangeError when that is past QUIET_HOURS_MAX_SECONDS.
   */
  nextOpen(at: number): number;
  /** Local wall clock at `at`, `YYYY-MM-DDTHH:MM:SS`, for records and tests. */
  localTime(at: number): string;
  /** One record per candidate, in input order. Inputs are not mutated. */
  schedule(candidates: readonly QuietCandidate[]): QuietRecord[];
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function isMinute(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < MINUTES_PER_DAY;
}

function isKnownSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= QUIET_HOURS_MAX_SECONDS;
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, "0");
}

/**
 * Build a user's quiet hours. Throws on a policy that cannot be applied, because a misconfigured
 * window would otherwise hold or release alerts at times the user never chose.
 */
export function createQuietHours(policy: QuietHoursPolicy): QuietHours {
  if (typeof policy !== "object" || policy === null) throw new Error("quiet hours need a policy object");
  if (typeof policy.timeZone !== "string" || policy.timeZone.trim().length === 0) {
    throw new Error("quiet hours need an IANA time zone");
  }
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: policy.timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    throw new Error("unknown time zone: " + policy.timeZone);
  }
  if (!isMinute(policy.startMinute) || !isMinute(policy.endMinute)) {
    throw new Error("quiet window minutes must be integers from 0 to 1439");
  }
  if (policy.startMinute === policy.endMinute) {
    throw new Error("quiet window start and end must differ");
  }
  const urgentList = policy.urgentClasses ?? [];
  if (!Array.isArray(urgentList) || urgentList.some(value => typeof value !== "string" || value.length === 0)) {
    throw new Error("urgent classes must be nonempty strings");
  }
  const applied: Readonly<Required<QuietHoursPolicy>> = Object.freeze({
    timeZone: formatter.resolvedOptions().timeZone,
    startMinute: policy.startMinute,
    endMinute: policy.endMinute,
    urgentClasses: Object.freeze([...urgentList]),
  });
  const { startMinute, endMinute } = applied;

  const wall = (at: number): WallClock => {
    const out: WallClock = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
    for (const part of formatter.formatToParts(new Date(at * 1000))) {
      if (part.type === "year" || part.type === "month" || part.type === "day" || part.type === "hour"
        || part.type === "minute" || part.type === "second") {
        out[part.type] = Number(part.value);
      }
    }
    if (out.hour === 24) out.hour = 0;
    return out;
  };
  /** Seconds the zone is ahead of UTC at `at`. */
  const offsetAt = (at: number): number => {
    const clock = wall(at);
    return Date.UTC(clock.year, clock.month - 1, clock.day, clock.hour, clock.minute, clock.second) / 1000 - at;
  };
  const inWindow = (minuteOfDay: number): boolean => startMinute < endMinute
    ? minuteOfDay >= startMinute && minuteOfDay < endMinute
    : minuteOfDay >= startMinute || minuteOfDay < endMinute;
  const quietAt = (at: number): boolean => {
    const clock = wall(at);
    return inWindow(clock.hour * 60 + clock.minute);
  };
  const requireSeconds = (at: number): void => {
    if (!isKnownSeconds(at)) throw new Error("time must be whole Unix seconds from 0 to " + QUIET_HOURS_MAX_SECONDS);
  };

  /** The first instant outside the window, which can be past the accepted range. `at` itself must be in range. */
  const firstOpen = (at: number): number => {
    let cursor = at;
    // Each step either lands on the local end of the window or on a zone transition; real zones
    // change offset at most twice in a window shorter than a day, so four steps always suffice.
    for (let step = 0; step < 4; step += 1) {
      const clock = wall(cursor);
      const minuteOfDay = clock.hour * 60 + clock.minute;
      if (!inWindow(minuteOfDay)) return cursor;
      const target = cursor + ((endMinute - minuteOfDay + MINUTES_PER_DAY) % MINUTES_PER_DAY) * 60 - clock.second;
      const before = offsetAt(cursor);
      if (offsetAt(target) === before) return target;
      // The offset changed on the way: find the first second on the new offset and look again there.
      let low = cursor;
      let high = target;
      while (high - low > 1) {
        const middle = low + Math.floor((high - low) / 2);
        if (offsetAt(middle) === before) low = middle;
        else high = middle;
      }
      cursor = high;
    }
    throw new Error("quiet window did not end within four zone transitions in " + applied.timeZone);
  };

  return {
    policy: applied,
    isQuiet(at) {
      requireSeconds(at);
      return quietAt(at);
    },
    nextOpen(at) {
      requireSeconds(at);
      const open = firstOpen(at);
      if (!isKnownSeconds(open)) {
        throw new RangeError(RELEASE_OUT_OF_RANGE + ": the quiet window ends after " + QUIET_HOURS_MAX_SECONDS);
      }
      return open;
    },
    localTime(at) {
      requireSeconds(at);
      const clock = wall(at);
      return pad(clock.year, 4) + "-" + pad(clock.month, 2) + "-" + pad(clock.day, 2) + "T"
        + pad(clock.hour, 2) + ":" + pad(clock.minute, 2) + ":" + pad(clock.second, 2);
    },
    schedule(candidates) {
      if (!Array.isArray(candidates)) throw new Error("quiet hours schedule needs an array of candidates");
      const refusal = (candidate: QuietCandidate): string | undefined => {
        if (typeof candidate !== "object" || candidate === null) return "candidate unavailable";
        const { delivery, alertClass, throttleSeconds } = candidate;
        if (typeof delivery !== "object" || delivery === null) return "delivery unavailable";
        if (typeof delivery.ruleId !== "string" || delivery.ruleId.length === 0) return "rule id unavailable";
        if (!Array.isArray(delivery.channels)) return "delivery channels unavailable";
        if (!isKnownSeconds(delivery.at)) return "delivery time unavailable";
        if (typeof alertClass !== "string" || alertClass.length === 0) return "alert class unavailable";
        if (throttleSeconds !== undefined && !(Number.isSafeInteger(throttleSeconds) && throttleSeconds >= 0)) {
          return "throttle must be whole nonnegative seconds";
        }
        return undefined;
      };
      // Throttle in time order, so a later alert never jumps ahead of an earlier one of the same rule.
      const order = candidates.map((_, position) => position);
      const timeOf = (position: number): number => {
        const at = (candidates[position] as QuietCandidate | null | undefined)?.delivery?.at;
        return isKnownSeconds(at) ? at : 0;
      };
      order.sort((left, right) => timeOf(left) - timeOf(right) || left - right);
      const lastByRule: Record<string, number | undefined> = Object.create(null) as Record<string, number | undefined>;
      const out: QuietRecord[] = [];
      for (const position of order) {
        const candidate = candidates[position] as QuietCandidate;
        const reason = refusal(candidate);
        if (reason !== undefined) {
          const given = typeof candidate === "object" && candidate !== null;
          out[position] = { status: "refused", delivery: given ? candidate.delivery : undefined, alertClass: given ? candidate.alertClass : undefined, reason };
          continue;
        }
        const { delivery, alertClass } = candidate;
        const urgent = applied.urgentClasses.includes(alertClass);
        const deferredBy: QuietDeferral[] = [];
        let deliverAt = delivery.at;
        const previous = lastByRule[delivery.ruleId];
        const throttle = candidate.throttleSeconds ?? 0;
        if (urgent) {
          // Urgent alerts bypass the window; the engine already throttled them at fire time.
        } else {
          const open = firstOpen(deliverAt);
          if (open > deliverAt) deferredBy.push("quiet-hours");
          deliverAt = open;
          if (previous !== undefined && throttle > 0 && deliverAt - previous < throttle) {
            deferredBy.push("throttle");
            const paced = previous + throttle;
            deliverAt = isKnownSeconds(paced) ? firstOpen(paced) : paced;
            if (deliverAt > paced && !deferredBy.includes("quiet-hours")) deferredBy.push("quiet-hours");
          }
        }
        // Refused before the pace moves: an alert that never leaves must not delay the next one.
        if (!isKnownSeconds(deliverAt)) {
          out[position] = { status: "refused", delivery, alertClass, reason: RELEASE_OUT_OF_RANGE };
          continue;
        }
        lastByRule[delivery.ruleId] = previous === undefined ? deliverAt : Math.max(previous, deliverAt);
        out[position] = {
          status: "scheduled",
          delivery: { ...delivery, channels: [...delivery.channels] },
          alertClass,
          urgent,
          deliverAt,
          heldSeconds: deliverAt - delivery.at,
          deferredBy,
        };
      }
      return out;
    },
  };
}

/**
 * Split scheduled records into those due at `now` and those still held. Refused records are
 * neither; the caller already has them from `schedule`.
 */
export function releaseDue(scheduled: readonly QuietRecord[], now: number): QuietRelease {
  if (!isKnownSeconds(now)) throw new Error("release time must be whole Unix seconds from 0 to " + QUIET_HOURS_MAX_SECONDS);
  const ready = scheduled
    .map((entry, position) => ({ entry, position }))
    .filter((pair): pair is { entry: Extract<QuietRecord, { status: "scheduled" }>; position: number } => pair.entry.status === "scheduled")
    .sort((left, right) => left.entry.deliverAt - right.entry.deliverAt || left.position - right.position);
  return {
    due: ready.filter(pair => pair.entry.deliverAt <= now).map(pair => pair.entry),
    waiting: ready.filter(pair => pair.entry.deliverAt > now).map(pair => pair.entry),
  };
}
