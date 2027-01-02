/** Read state that survives a restart.
 *
 * Within one process NotificationEngine remembers every event it took in, so a
 * redelivery never touches a notice. A new process starts empty. Without a saved
 * copy it would show a redelivered event as unread again.
 *
 * The host keeps one saved copy per user:
 * - `engine.saveNotifications` makes it. Save after every change, and before an
 *   acknowledgement is confirmed to its owner. Load before the first save, or that
 *   save replaces a copy nobody has read.
 * - `engine.loadNotifications` takes it back, together with what the host knows
 *   about it. Set the user's preferences first.
 * - `engine.readNotifications` lists the inbox with a label on every notice.
 *
 * A copy holds no preferences, so loading one never brings back an old choice.
 * This module only checks and labels. It keeps nothing and does no input or output. */
import { isNotificationTime, record, validId } from "./preferences.js";
import { LIFECYCLE_ALERT_KINDS, NOTIFICATION_CATEGORIES, type InboxItem, type LifecycleAlertKind, type NotificationCategory } from "./types.js";

/** "unread" is a claim: the owner has not acknowledged this notice, in this
 * process or an earlier one. Where that is not known, the label is "unknown". */
export type NotificationReadLabel = "read" | "unread" | "unknown";

/** How much of one user's history the engine knows, from best to worst.
 * - complete: every live event that was ever taken in for this user is known.
 * - partial: the last copy was loaded, but some of it could not be read.
 * - stale: only an older copy was loaded. Later acknowledgements may be missing.
 * - unknown: no copy was loaded.
 * A gap closes by itself once everything that could be missing has expired. */
export const NOTIFICATION_READ_COVERAGE = Object.freeze(["complete", "partial", "stale", "unknown"] as const);
export type NotificationReadCoverage = typeof NOTIFICATION_READ_COVERAGE[number];
export function worseCoverage(a: NotificationReadCoverage, b: NotificationReadCoverage): NotificationReadCoverage {
  return NOTIFICATION_READ_COVERAGE.indexOf(a) > NOTIFICATION_READ_COVERAGE.indexOf(b) ? a : b;
}

/** One in-app notice. `item` is exactly what listInbox returns. */
export interface SavedNotice {
  readonly item: InboxItem;
  /** The notice is pending, and not listed, before this time. */
  readonly notBefore: number;
  readonly read: NotificationReadLabel;
}

/** One event that was taken in for the user. Without a notice (no opt-in,
 * suppressed, cancelled or withdrawn) it stays refused when it is redelivered. */
export interface SavedNotificationEvent {
  readonly eventId: string;
  readonly category: NotificationCategory;
  /** The event's alert kind. Left out if it had none, as in every copy from before alert kinds. */
  readonly alert?: LifecycleAlertKind;
  readonly subjectId: string;
  readonly observedAt: number;
  readonly notice: SavedNotice | null;
}

/** Plain JSON data for the host's own store. It includes pending notices, so it
 * is never a client response. */
export interface SavedNotifications {
  readonly synthetic: true;
  readonly version: 1;
  readonly userId: string;
  readonly savedAt: number;
  readonly coverage: NotificationReadCoverage;
  /** Each event taken in and observed at or after this time is listed. */
  readonly completeFrom: number;
  readonly events: readonly SavedNotificationEvent[];
}

/** What the host's store answered for one user. Only the host can tell the last
 * copy from an older one, such as a backup or a lagging replica.
 * `saved: null` states that nothing was ever saved for this user. A store that
 * did not answer is "unavailable", never null. */
export type SavedNotificationsReading =
  | { readonly status: "current"; readonly saved: SavedNotifications | null }
  | { readonly status: "stale"; readonly saved: SavedNotifications }
  | { readonly status: "unavailable" };

export interface NotificationLoadReport {
  readonly synthetic: true;
  /** What the engine knows about this user after the call. */
  readonly coverage: NotificationReadCoverage;
  /** Notices of the copy that are in the inbox now, pending ones included. */
  readonly loaded: number;
  /** Notices left out: pending without a current opt-in, or access is gone. */
  readonly withheld: number;
  /** Entries that could not be read or contradict a known event. */
  readonly refused: number;
}

export interface LabelledNotification { readonly item: InboxItem; readonly read: NotificationReadLabel }

export interface NotificationReadView {
  readonly synthetic: true;
  readonly coverage: NotificationReadCoverage;
  /** Exact number of unread notices, or null while anything is unknown. So an
   * empty inbox after a failed load never reads as "nothing new". */
  readonly unread: number | null;
  /** The notices of listInbox, in the same order. */
  readonly items: readonly LabelledNotification[];
}

export function notificationReadView(items: readonly LabelledNotification[], coverage: NotificationReadCoverage): NotificationReadView {
  const known = coverage === "complete" && items.every(({ read }) => read !== "unknown");
  return Object.freeze({ synthetic: true, coverage, unread: known ? items.filter(({ read }) => read === "unread").length : null,
    items: Object.freeze([...items]) });
}

/** A checked copy, detached from the host's objects. */
export interface ReadableNotifications {
  /** Whether this is the last copy that was saved. */
  readonly current: boolean;
  readonly savedAt: number;
  readonly coverage: NotificationReadCoverage;
  readonly completeFrom: number;
  /** Sorted by event ID, each ID once. */
  readonly events: readonly SavedNotificationEvent[];
  readonly refused: number;
}

/** The alert kind as a field. Without a kind there is no field, as before alert kinds. */
export function alertField(alert: LifecycleAlertKind | undefined): { readonly alert?: LifecycleAlertKind } {
  return alert === undefined ? {} : { alert };
}

/** The most entries that an engine can hold for one user. */
const MAX_SAVED_EVENTS = 100_000;
const MAX_TEXT = 4096;

function isText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_TEXT;
}
/** A path on this site. Another host ("//host", "/\host") is refused. */
function isInternalPath(value: unknown): value is string {
  return isText(value) && /^\/(?!\/)[^\s\\]*$/.test(value);
}

/** The values of a caller-owned array, each read once under its own index. A
 * hole or a getter gives undefined, and every entry check refuses that. */
function valuesOf(value: unknown): readonly unknown[] | undefined {
  try {
    if (!Array.isArray(value)) return undefined;
    const length: unknown = Object.getOwnPropertyDescriptor(value, "length")?.value;
    if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 0 || length > MAX_SAVED_EVENTS) return undefined;
    return Array.from({ length }, (_, position): unknown => Object.getOwnPropertyDescriptor(value, position)?.value);
  } catch {
    return undefined;
  }
}

function savedNotice(value: unknown, category: NotificationCategory, alert: LifecycleAlertKind | undefined, id: string, observedAt: number,
  savedAt: number): SavedNotice | undefined {
  const fields = record(value, ["item", "notBefore", "read"]);
  const item = record(fields?.item, ["synthetic", "id", "category", "alert", "title", "body", "href", "createdAt", "acknowledgedAt"]);
  if (!fields || !item || item.synthetic !== true || item.id !== id || item.category !== category || item.alert !== alert ||
    !isText(item.title) || !isText(item.body) || !isInternalPath(item.href) ||
    !isNotificationTime(item.createdAt) || item.createdAt < observedAt || item.createdAt > savedAt ||
    !isNotificationTime(fields.notBefore) || fields.notBefore < item.createdAt) return undefined;
  const { title, body, href, createdAt, acknowledgedAt } = item;
  const { notBefore, read } = fields;
  const named = { synthetic: true as const, id, category, ...alertField(alert) };
  // The label and the acknowledgement time must agree. A missing time is not "unread".
  if (acknowledgedAt === null) {
    if (read !== "unread" && read !== "unknown") return undefined;
    return Object.freeze({ item: Object.freeze({ ...named, title, body, href, createdAt, acknowledgedAt }), notBefore, read });
  }
  if (read !== "read" || !isNotificationTime(acknowledgedAt) || acknowledgedAt < notBefore || acknowledgedAt > savedAt) return undefined;
  return Object.freeze({ item: Object.freeze({ ...named, title, body, href, createdAt, acknowledgedAt }), notBefore, read });
}

function savedEvent(value: unknown, savedAt: number, noticeId: (eventId: string) => string): SavedNotificationEvent | undefined {
  const fields = record(value, ["eventId", "category", "alert", "subjectId", "observedAt", "notice"]);
  const category = NOTIFICATION_CATEGORIES.find(name => name === fields?.category);
  const alert = LIFECYCLE_ALERT_KINDS.find(kind => kind === fields?.alert);
  // An unknown kind, or one outside lifecycle, must not load as a neutral notice.
  if (!fields || category === undefined || fields.alert !== alert || (alert !== undefined && category !== "lifecycle") ||
    !validId(fields.eventId) || !validId(fields.subjectId) ||
    !isNotificationTime(fields.observedAt) || fields.observedAt > savedAt) return undefined;
  const { eventId, subjectId, observedAt } = fields;
  const notice = fields.notice === null ? null : savedNotice(fields.notice, category, alert, noticeId(eventId), observedAt, savedAt);
  return notice === undefined ? undefined : Object.freeze({ eventId, category, ...alertField(alert), subjectId, observedAt, notice });
}

/** Check the host's answer. Undefined means that nothing in it can be used: the
 * store did not answer, or the copy is unreadable, from another version, from the
 * future, or another user's. A bad entry is refused alone and counted.
 * `noticeId` binds each notice to its user and event. */
export function readSavedNotifications(userId: string, reading: unknown, nowSeconds: number,
  noticeId: (eventId: string) => string): ReadableNotifications | undefined {
  const answer = record(reading, ["status", "saved"]);
  if (answer?.status !== "current" && answer?.status !== "stale") return undefined;
  const current = answer.status === "current";
  if (current && answer.saved === null) {
    return Object.freeze({ current, savedAt: nowSeconds, coverage: "complete", completeFrom: 0, events: Object.freeze([]), refused: 0 });
  }
  const saved = record(answer.saved, ["synthetic", "version", "userId", "savedAt", "coverage", "completeFrom", "events"]);
  const listed = valuesOf(saved?.events);
  const coverage = NOTIFICATION_READ_COVERAGE.find(name => name === saved?.coverage);
  if (!saved || !listed || coverage === undefined || saved.synthetic !== true || saved.version !== 1 || saved.userId !== userId ||
    !isNotificationTime(saved.savedAt) || saved.savedAt > nowSeconds ||
    !isNotificationTime(saved.completeFrom) || saved.completeFrom > saved.savedAt + 1) return undefined;
  const { savedAt, completeFrom } = saved;
  const readable = listed.map(value => savedEvent(value, savedAt, noticeId)).filter(event => event !== undefined)
    .sort((a, b) => a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0);
  // An event that is listed twice contradicts itself. Neither entry counts.
  const events = readable.filter(({ eventId }, position) =>
    eventId !== readable[position - 1]?.eventId && eventId !== readable[position + 1]?.eventId);
  return Object.freeze({ current, savedAt, coverage, completeFrom, events: Object.freeze(events), refused: listed.length - events.length });
}
