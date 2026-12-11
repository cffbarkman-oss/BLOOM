import { NOTIFICATION_CATEGORIES, NOTIFICATION_CHANNELS, type NotificationConfig, type Preference } from "./types.js";

// Stay within the four-digit Gregorian year range, with room to schedule a
// digest across the end of a day (Intl works with millisecond instants).
export const MAX_NOTIFICATION_TIME = 253402041599;
const MINUTE = 60;
const DAY = 86400;

export function isNotificationTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_NOTIFICATION_TIME;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
function onlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every(key => keys.includes(key));
}
function boundedInteger(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

/** No implicit duration or live-data enablement. */
export function parseNotificationConfig(value: unknown): NotificationConfig {
  if (!record(value) || !onlyKeys(value, ["synthetic", "retentionSeconds", "dedupeWindowSeconds", "maxEntries"]) ||
    value.synthetic !== true || !boundedInteger(value.retentionSeconds, 1, MAX_NOTIFICATION_TIME) ||
    !boundedInteger(value.dedupeWindowSeconds, 0, value.retentionSeconds) || !boundedInteger(value.maxEntries, 1, 100000)) {
    throw new Error("Invalid synthetic notification configuration");
  }
  return Object.freeze({ synthetic: true, retentionSeconds: value.retentionSeconds,
    dedupeWindowSeconds: value.dedupeWindowSeconds, maxEntries: value.maxEntries });
}

function civilMinute(value: unknown): number {
  if (typeof value !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new Error("Invalid notification civil time");
  }
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
}
function civilFormatter(zone: unknown): Intl.DateTimeFormat {
  if (typeof zone !== "string" || zone.length > 128 || !/^[A-Za-z][A-Za-z0-9_+\/-]*$/.test(zone)) {
    throw new Error("Invalid notification time zone");
  }
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: zone, calendar: "gregory", numberingSystem: "latn",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  } catch {
    throw new Error("Invalid notification time zone");
  }
}

/** Validate and detach caller-owned configuration before storing it. */
export function parsePreference(value: unknown): Preference {
  if (!record(value) || !onlyKeys(value, ["category", "channel", "enabled", "quietHours", "digest", "digestAt", "digestTimeZone"]) ||
    !NOTIFICATION_CATEGORIES.some(category => category === value.category) ||
    !NOTIFICATION_CHANNELS.some(channel => channel === value.channel) || typeof value.enabled !== "boolean" ||
    (value.digest !== undefined && value.digest !== "immediate" && value.digest !== "daily")) {
    throw new Error("Invalid notification preference");
  }
  let quietHours: Preference["quietHours"];
  if (value.quietHours !== undefined) {
    const hours = value.quietHours;
    if (!record(hours) || !onlyKeys(hours, ["timeZone", "start", "end"]) ||
      civilMinute(hours.start) === civilMinute(hours.end)) throw new Error("Invalid notification quiet hours");
    civilFormatter(hours.timeZone);
    quietHours = Object.freeze({ timeZone: hours.timeZone as string, start: hours.start as string, end: hours.end as string });
  }
  if (value.digest === "daily") {
    civilFormatter(value.digestTimeZone);
    civilMinute(value.digestAt);
  } else if (value.digestAt !== undefined || value.digestTimeZone !== undefined) {
    throw new Error("Unexpected notification digest time");
  }
  return Object.freeze({ category: value.category as Preference["category"], channel: value.channel as Preference["channel"],
    enabled: value.enabled, digest: value.digest ?? "immediate", ...(quietHours ? { quietHours } : {}),
    ...(value.digest === "daily" ? { digestAt: value.digestAt as string, digestTimeZone: value.digestTimeZone as string } : {}) });
}

interface CivilTime { readonly day: number; readonly minute: number }
function civilAt(formatter: Intl.DateTimeFormat, unixSeconds: number): CivilTime {
  const parts = new Map(formatter.formatToParts(new Date(unixSeconds * 1000)).map(part => [part.type, part.value]));
  return { day: Date.UTC(Number(parts.get("year")), Number(parts.get("month")) - 1, Number(parts.get("day"))) / 1000,
    minute: Number(parts.get("hour")) * 60 + Number(parts.get("minute")) };
}

/** Find the first physical instant at the recurring civil slot. In a fall-back
 * overlap the earlier occurrence owns the day's single slot. In a spring-forward
 * gap use the first valid minute after the skipped time; in a skipped civil day
 * there is no slot. Sample neighboring offsets (including both DST offsets),
 * then scan only the bounded transition interval when the time has no match. */
function civilSlot(formatter: Intl.DateTimeFormat, day: number, minute: number, occurrence: "first" | "last" = "first"): number | undefined {
  const nominal = day + minute * MINUTE;
  const candidates = new Set<number>();
  for (let hour = -36; hour <= 36; hour += 12) {
    const probe = nominal + hour * 3600;
    const local = civilAt(formatter, probe);
    const offset = local.day + local.minute * MINUTE - probe;
    candidates.add(nominal - offset);
  }
  const instants = [...candidates].sort((a, b) => a - b);
  for (const instant of occurrence === "first" ? instants : [...instants].reverse()) {
    const local = civilAt(formatter, instant);
    if (local.day === day && local.minute === minute) return instant;
  }
  for (let instant = instants[0]; instant <= instants[instants.length - 1]; instant += MINUTE) {
    const local = civilAt(formatter, instant);
    if (local.day === day && local.minute >= minute) return instant;
  }
  return undefined;
}

function nextDigest(formatter: Intl.DateTimeFormat, minute: number, now: number): number {
  const current = civilAt(formatter, now);
  for (let days = 0; days < 3; days++) {
    const slot = civilSlot(formatter, current.day + days * DAY, minute);
    if (slot !== undefined && slot >= now) return slot;
  }
  throw new Error("Notification digest slot unavailable");
}

/** A quiet interval spans actual instants from the day's first start to the
 * last end. A DST overlap cannot temporarily make an item available before
 * the second occurrence of a repeated end. Skipped end days are deferred to
 * the next available civil end. */
function quietEnd(formatter: Intl.DateTimeFormat, start: number, end: number, due: number): number | undefined {
  const { day } = civilAt(formatter, due);
  let result: number | undefined;
  // Include the day before a skipped civil day as well as overnight windows.
  for (let offset = -2; offset <= 0; offset++) {
    const startDay = day + offset * DAY;
    const from = civilSlot(formatter, startDay, start, "first");
    if (from === undefined || due < from) continue;
    const endDay = startDay + (start > end ? DAY : 0);
    let until = civilSlot(formatter, endDay, end, "last");
    if (until === undefined) until = civilSlot(formatter, endDay + DAY, end, "last");
    if (until === undefined) throw new Error("Notification quiet-hours end unavailable");
    if (due < until) result = Math.max(result ?? until, until);
  }
  return result;
}

/** The earliest eligible local delivery instant (in integer Unix seconds).
 * Delays, never sends. Quiet-hour folds/gaps are evaluated from real instants,
 * not today's offset or process TZ. Once an inbox item is visible it stays so. */
export function nextNotificationTime(preference: Preference, now: number): number {
  if (!isNotificationTime(now)) throw new Error("Invalid notification clock");
  const checked = parsePreference(preference);
  if (!checked.enabled) throw new Error("Disabled notification preference");
  let due = checked.digest === "daily"
    ? nextDigest(civilFormatter(checked.digestTimeZone), civilMinute(checked.digestAt), now) : now;
  if (checked.quietHours) {
    const formatter = civilFormatter(checked.quietHours.timeZone);
    const start = civilMinute(checked.quietHours.start), end = civilMinute(checked.quietHours.end);
    for (let i = 0; i < 4; i++) {
      const endOfQuiet = quietEnd(formatter, start, end, due);
      if (endOfQuiet === undefined) return due;
      due = endOfQuiet;
    }
    throw new Error("Notification quiet-hours slot unavailable");
  }
  return due;
}
