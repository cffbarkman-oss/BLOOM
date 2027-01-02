import { NOTIFICATION_CATEGORIES, NOTIFICATION_CHANNELS, type NotificationConfig, type Preference, type SocialShare } from "./types.js";

// Stay within the four-digit Gregorian year range, with room to schedule a
// digest across the end of a day (Intl works with millisecond instants).
export const MAX_NOTIFICATION_TIME = 253402041599;
const MINUTE = 60;
const DAY = 86400;

/** Integer Unix seconds in [0, MAX_NOTIFICATION_TIME]. Negative zero is
 * refused: it is not Object.is-equal to 0. */
export function isNotificationTime(value: unknown): value is number {
  return boundedInteger(value, 0, MAX_NOTIFICATION_TIME);
}
/** A user, event or subject ID. */
export function validId(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(id);
}

/** Take one snapshot of a caller-owned plain object. Only enumerable,
 * string-keyed data properties from the allowed list qualify. Symbol keys,
 * hidden (non-enumerable) keys, getters and setters are refused, as is any
 * object whose inspection throws (for example a revoked Proxy). Every later
 * check and the stored copy read the snapshot, never the caller's object, so
 * a getter or Proxy cannot pass validation with one value and be stored with
 * another. */
export function record(value: unknown, allowed: readonly string[]): Readonly<Record<string, unknown>> | undefined {
  try {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
    const prototype = Object.getPrototypeOf(value);
    if ((prototype !== Object.prototype && prototype !== null) || Object.getOwnPropertySymbols(value).length > 0 ||
      Object.getOwnPropertyNames(value).length !== Object.keys(value).length) return undefined;
    // A Proxy may answer each trap differently, so re-check every key from
    // one descriptor read and keep only the values that read returned.
    const descriptors: Record<PropertyKey, PropertyDescriptor> = Object.getOwnPropertyDescriptors(value);
    const fields: Record<string, unknown> = Object.create(null);
    for (const key of Reflect.ownKeys(descriptors)) {
      const descriptor = descriptors[key];
      if (typeof key !== "string" || !allowed.includes(key) || descriptor.enumerable !== true ||
        !("value" in descriptor)) return undefined;
      fields[key] = descriptor.value;
    }
    return fields;
  } catch {
    return undefined;
  }
}
export function boundedInteger(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && !Object.is(value, -0) && value >= min && value <= max;
}
/** The values of a caller-owned array, each read once by index, never through its
 * iterator or methods. A hole or a getter gives undefined, never a valid ID. */
export function listValues(value: unknown, limit = 2 ** 32 - 1): readonly unknown[] | undefined {
  try {
    const length: unknown = Array.isArray(value) ? value.length : undefined;
    if (!boundedInteger(length, 0, limit)) return undefined;
    return Array.from({ length }, (_, position): unknown => Object.getOwnPropertyDescriptor(value, position)?.value);
  } catch {
    return undefined;
  }
}

/** No implicit duration or live-data enablement. */
export function parseNotificationConfig(value: unknown): NotificationConfig {
  const fields = record(value, ["synthetic", "retentionSeconds", "dedupeWindowSeconds", "maxEntries", "social"]);
  if (!fields || fields.synthetic !== true || !boundedInteger(fields.retentionSeconds, 1, MAX_NOTIFICATION_TIME) ||
    !boundedInteger(fields.dedupeWindowSeconds, 0, fields.retentionSeconds) || !boundedInteger(fields.maxEntries, 1, 100000)) {
    throw new Error("Invalid synthetic notification configuration");
  }
  const plain = { synthetic: true as const, retentionSeconds: fields.retentionSeconds,
    dedupeWindowSeconds: fields.dedupeWindowSeconds, maxEntries: fields.maxEntries };
  if (fields.social === undefined) return Object.freeze(plain);
  const social = record(fields.social, ["maxEntries", "maxEntriesPerActor"]);
  // A share of the whole store would reserve nothing. A share of 0 takes in no social notice.
  if (!social || !boundedInteger(social.maxEntries, 0, plain.maxEntries - 1) ||
    !boundedInteger(social.maxEntriesPerActor, Math.min(1, social.maxEntries), social.maxEntries)) {
    throw new Error("Invalid synthetic notification configuration");
  }
  return Object.freeze({ ...plain, social: Object.freeze({ maxEntries: social.maxEntries, maxEntriesPerActor: social.maxEntriesPerActor }) });
}

/** The social limits in force. A configuration from before the share existed
 * still reserves half of every store for the other notices. */
export function socialShareOf({ maxEntries, social }: NotificationConfig): SocialShare {
  const half = Math.floor(maxEntries / 2);
  return social ?? { maxEntries: half, maxEntriesPerActor: Math.ceil(half / 2) };
}

function civilMinute(value: unknown): number {
  if (typeof value !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new Error("Invalid notification civil time");
  }
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
}
/** More than the canonical zones Intl lists (418 on Node 22), so real use seldom
 * evicts. Intl ignores case in zone names, so one zone has many accepted
 * spellings and only a cap bounds what callers can make the process keep. */
const MAX_CIVIL_FORMATTERS = 512;
/** Building a formatter costs far more than using one, and one schedule check
 * needs it two or more times. Keyed by the caller's exact spelling, least
 * recently used first. Holds zone names that Intl accepted, never a refused
 * name and never who asked. A formatter is immutable and stays in this module. */
const civilFormatters = new Map<string, Intl.DateTimeFormat>();

/** An IANA zone name only: no offset strings ("+01:00"), no padding and no
 * relative path segments. ICU's unknown-zone sentinel and the tzdata
 * "Factory" zone are refused even where Intl accepts them, because they
 * would turn an unknown zone into UTC-like civil time. */
function civilFormatter(zone: unknown): Intl.DateTimeFormat {
  if (typeof zone !== "string" || zone.length > 128 || !/^[A-Za-z][A-Za-z0-9_+\/-]*$/.test(zone) ||
    /^(?:etc\/unknown|factory)$/i.test(zone)) {
    throw new Error("Invalid notification time zone");
  }
  let formatter = civilFormatters.get(zone);
  if (formatter !== undefined) {
    civilFormatters.delete(zone);
  } else {
    try {
      formatter = new Intl.DateTimeFormat("en-GB", { timeZone: zone, calendar: "gregory", numberingSystem: "latn",
        year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    } catch {
      throw new Error("Invalid notification time zone");
    }
    if (civilFormatters.size >= MAX_CIVIL_FORMATTERS) {
      civilFormatters.delete(civilFormatters.keys().next().value as string);
    }
  }
  civilFormatters.set(zone, formatter);
  return formatter;
}

/** Validate and detach caller-owned configuration before storing it.
 * Category, channel and digest must equal a closed value exactly (no padding,
 * case change or boxed string). Every field is read once, from the snapshot. */
export function parsePreference(value: unknown): Preference {
  const fields = record(value, ["category", "channel", "enabled", "quietHours", "digest", "digestAt", "digestTimeZone"]);
  const category = NOTIFICATION_CATEGORIES.find(name => name === fields?.category);
  const channel = NOTIFICATION_CHANNELS.find(name => name === fields?.channel);
  if (!fields || category === undefined || channel === undefined || typeof fields.enabled !== "boolean" ||
    (fields.digest !== undefined && fields.digest !== "immediate" && fields.digest !== "daily")) {
    throw new Error("Invalid notification preference");
  }
  let quietHours: Preference["quietHours"];
  if (fields.quietHours !== undefined) {
    const hours = record(fields.quietHours, ["timeZone", "start", "end"]);
    if (!hours || civilMinute(hours.start) === civilMinute(hours.end)) throw new Error("Invalid notification quiet hours");
    civilFormatter(hours.timeZone);
    quietHours = Object.freeze({ timeZone: hours.timeZone as string, start: hours.start as string, end: hours.end as string });
  }
  if (fields.digest === "daily") {
    civilFormatter(fields.digestTimeZone);
    civilMinute(fields.digestAt);
  } else if (fields.digestAt !== undefined || fields.digestTimeZone !== undefined) {
    throw new Error("Unexpected notification digest time");
  }
  return Object.freeze({ category, channel, enabled: fields.enabled, digest: fields.digest ?? "immediate",
    ...(quietHours ? { quietHours } : {}),
    ...(fields.digest === "daily" ? { digestAt: fields.digestAt as string, digestTimeZone: fields.digestTimeZone as string } : {}) });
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
