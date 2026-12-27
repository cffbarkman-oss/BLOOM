import { orderAlertText, orderFinalEvent, type OrderAlertText, type OrderFinalAlertSource,
  type OrderFinalNotificationEvent } from "./order-final-sources.js";
import type { OrderOwnerBinding } from "./order-sources.js";
import { isNotificationTime, nextNotificationTime, parsePreference } from "./preferences.js";
import { NOTIFICATION_CHANNELS, ORDER_NOTIFICATION_CATEGORY, type NotificationCategory, type NotificationChannel,
  type OrderNotificationCategory, type Preference } from "./types.js";

/**
 * Routing preview for the first-party order alerts O1 "Transaction finalized" and O2 "Transaction
 * failed on chain" (owner decision 6 Dec #14, Q14 A; alerts SPEC 2.1 and 3.1). For one order
 * record it answers three things: would the owner be told, on which channels, and from when.
 *
 * Finality comes from orderFinalEvent only. A landed record gives O1, a failed one O2. A pending
 * record gives nothing, and so does any other state, whatever its history note says ("confirmed,
 * awaiting finality" included). The recipient is the account that the host bound to the order and
 * to its API key. No wallet field is read. The preview carries the event, its fixed copy and
 * per-channel timing. It never carries an amount, a token, a payer, a slot, a signature, error
 * text, a history note or the API key.
 *
 * Timing comes from nextNotificationTime: quiet hours and a daily digest defer delivery, exactly
 * as the engine schedules every other category. This is a preview. Nothing is sent, stored or
 * queued. The engine does not admit the orders category yet (types.ts). Every external channel
 * stays disabled, so an external route reads "external-disabled", never delivered.
 */

/** An orders-category preference: the engine's Preference fields with the orders category. */
export interface OrderRoutingPreference extends Omit<Preference, "category"> {
  readonly category: OrderNotificationCategory;
}

/** The order owner's saved order-alert preferences, exactly as the trusted host loads them. At most
 * one row per channel. A channel with no row is not opted in: a missing preference is not permission. */
export interface OrderRoutingSettings {
  readonly synthetic: true;
  /** The account these preferences belong to. It must be the owner the host bound to the order. */
  readonly ownerId: string;
  readonly preferences: readonly OrderRoutingPreference[];
}

/** Why a channel gets no route. */
export type OrderChannelSkip = "no-preference" | "disabled";

/** What deferred a channel's delivery past `now`, in schedule order. */
export type OrderRoutingDeferral = "digest" | "quiet-hours";

/** One channel's route. `notBefore` is the exact earliest delivery instant in Unix seconds. */
export interface OrderChannelRoute {
  readonly channel: NotificationChannel;
  /** "in-app" is the private order-alert view; every external channel stays a disabled intent. */
  readonly delivery: "in-app" | "external-disabled" | null;
  readonly skipped: OrderChannelSkip | null;
  readonly notBefore: number | null;
  /** notBefore minus now, so 0 means immediate. */
  readonly deferredSeconds: number | null;
  readonly deferredBy: readonly OrderRoutingDeferral[];
}

/** Why a record produces no route. */
export type OrderRoutingRefusal =
  /** The binding does not name this order, its API key and a valid owner. */
  | "unbound-owner"
  /** The record is not finalized: pending, processed, confirmed or any other non-final state. */
  | "not-final"
  /** The record says landed or failed, but its fields disagree. It is not called final (SPEC H1). */
  | "inconsistent-record"
  /** The preferences belong to another account than the order owner. The event is withheld. */
  | "preferences-not-owner"
  /** The owner opted in to no channel for order alerts. */
  | "no-enabled-channel";

export interface OrderFinalRoutingPreview {
  readonly synthetic: true;
  readonly outcome: "routed" | "none";
  /** Null exactly when routed. */
  readonly refusal: OrderRoutingRefusal | null;
  /** The O1 or O2 event, or null. */
  readonly event: OrderFinalNotificationEvent | null;
  /** The fixed copy, devnet label and order link, or null with no event. */
  readonly text: OrderAlertText | null;
  /** The single host-bound owner, or null with no event. */
  readonly recipientId: string | null;
  /** One route per channel in NOTIFICATION_CHANNELS order, or none when there is no event. */
  readonly routes: readonly OrderChannelRoute[];
}

/**
 * parsePreference admits only the engine's categories, and the orders category is not one yet.
 * Timing reads channel, enabled, digest and quiet hours; the category is only checked to be a
 * member. So the orders category is checked here. The schedule then runs with this stand-in, which
 * changes no instant. The test suite proves that every category gives the same instant.
 */
const TIMING_CATEGORY: NotificationCategory = "lifecycle";
const PREFERENCE_KEYS: readonly string[] = ["category", "channel", "enabled", "quietHours", "digest", "digestAt", "digestTimeZone"];
const FINAL_STATES: readonly string[] = ["landed", "failed"];

const validId = (value: unknown): value is string => typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value);

/** The owner rule of orderFinalEvent, repeated only to name the refusal. */
function ownerBound(record: OrderFinalAlertSource, owner: OrderOwnerBinding): boolean {
  if (!record || typeof record !== "object" || !owner || typeof owner !== "object" || owner.synthetic !== true) return false;
  return validId(record.requestId) && owner.requestId === record.requestId && typeof record.principal === "string" &&
    record.principal !== "" && owner.principal === record.principal && validId(owner.ownerId);
}

/** One read of a caller-owned orders preference, checked as parsePreference checks its own
 * input: a plain object with only known, enumerable data keys. The result is the engine
 * preference that schedules it. Anything else throws. */
function checkOrderPreference(value: unknown): Preference {
  let carrier: Record<string, unknown> | undefined;
  try {
    if (value !== null && typeof value === "object" && !Array.isArray(value) && Object.getOwnPropertySymbols(value).length === 0) {
      const prototype = Object.getPrototypeOf(value);
      const descriptors: Record<string, PropertyDescriptor> = Object.getOwnPropertyDescriptors(value);
      const keys = Object.keys(descriptors);
      if ((prototype === Object.prototype || prototype === null) && keys.every(name => PREFERENCE_KEYS.includes(name) &&
          descriptors[name].enumerable === true && "value" in descriptors[name]) &&
          descriptors.category?.value === ORDER_NOTIFICATION_CATEGORY) {
        carrier = Object.fromEntries(keys.map(name => [name, descriptors[name].value]));
        carrier.category = TIMING_CATEGORY;
      }
    }
  } catch {
    carrier = undefined;
  }
  if (carrier === undefined) throw new Error("Invalid order routing preference");
  return parsePreference(carrier);
}

/** The checked preference per channel. Undefined marks a channel with no saved row. */
function checkSettings(settings: OrderRoutingSettings): { readonly ownerId: unknown; readonly byChannel: readonly (Preference | undefined)[] } {
  if (!settings || typeof settings !== "object" || settings.synthetic !== true) throw new Error("Invalid order routing settings");
  const ownerId = settings.ownerId;
  const list = settings.preferences;
  if (!Array.isArray(list) || list.length > NOTIFICATION_CHANNELS.length) throw new Error("Invalid order routing settings");
  const checked = Array.from(list, checkOrderPreference);
  const byChannel = NOTIFICATION_CHANNELS.map(channel => {
    const matches = checked.filter(preference => preference.channel === channel);
    if (matches.length > 1) throw new Error("Duplicate order routing preference");
    return matches[0];
  });
  return { ownerId, byChannel };
}

/** The exact delivery instant of one enabled preference, and what deferred it, if anything. */
function computeRoute(channel: NotificationChannel, preference: Preference | undefined, now: number): OrderChannelRoute {
  const delivery = channel === "in-app" ? "in-app" as const : "external-disabled" as const;
  if (preference === undefined || !preference.enabled) {
    return Object.freeze({ channel, delivery: null, skipped: preference === undefined ? "no-preference" : "disabled",
      notBefore: null, deferredSeconds: null, deferredBy: Object.freeze([]) });
  }
  const notBefore = nextNotificationTime(preference, now);
  // The same schedule without quiet hours isolates the digest slot, so each cause is named exactly.
  const { quietHours, ...withoutQuiet } = preference;
  const digestSlot = quietHours === undefined ? notBefore : nextNotificationTime(withoutQuiet, now);
  const deferredBy: OrderRoutingDeferral[] = [];
  if (digestSlot > now) deferredBy.push("digest");
  if (notBefore > digestSlot) deferredBy.push("quiet-hours");
  return Object.freeze({ channel, delivery, skipped: null, notBefore, deferredSeconds: notBefore - now,
    deferredBy: Object.freeze(deferredBy) });
}

function refused(refusal: OrderRoutingRefusal, event: OrderFinalNotificationEvent | null = null): OrderFinalRoutingPreview {
  return Object.freeze({ synthetic: true, outcome: "none", refusal, event, text: event === null ? null : orderAlertText(event),
    recipientId: event === null ? null : event.recipientIds[0], routes: Object.freeze([]) });
}

/**
 * Preview how the finality alert of an order record would reach its owner at `now` (Unix seconds).
 *
 * Checks run in this order: owner binding, finality, record consistency, preference owner, opted-in
 * channels. Input that cannot be read at all throws instead: a malformed clock, a clock before the
 * finality observation, or any malformed, duplicate or non-orders preference. Doubtful input is never
 * turned into a route.
 */
export function previewOrderFinalRouting(record: OrderFinalAlertSource, owner: OrderOwnerBinding,
  settings: OrderRoutingSettings, now: number): OrderFinalRoutingPreview {
  if (!isNotificationTime(now)) throw new Error("Invalid notification clock");
  const { ownerId, byChannel } = checkSettings(settings);
  if (!ownerBound(record, owner)) return refused("unbound-owner");
  if (!FINAL_STATES.includes(record.state)) return refused("not-final");
  const event = orderFinalEvent(record, owner);
  if (event === null) return refused("inconsistent-record");
  if (event.observedAt > now) throw new Error("Invalid notification clock");
  const recipientId = event.recipientIds[0];
  if (ownerId !== recipientId) return refused("preferences-not-owner");
  if (!byChannel.some(preference => preference?.enabled === true)) return refused("no-enabled-channel", event);
  const routes = NOTIFICATION_CHANNELS.map((channel, position) => computeRoute(channel, byChannel[position], now));
  return Object.freeze({ synthetic: true, outcome: "routed", refusal: null, event, text: orderAlertText(event),
    recipientId, routes: Object.freeze(routes) });
}
