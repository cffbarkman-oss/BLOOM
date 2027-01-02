import type { OrderChannelRoute, OrderChannelSkip, OrderRoutingDeferral, OrderRoutingSettings } from "./order-routing-preview.js";
import { ORDER_ALERT_TEST_LABEL, orderAlertOwner, type OrderAlertSource, type OrderOwnerBinding } from "./order-sources.js";
import { isNotificationTime, nextNotificationTime, parsePreference } from "./preferences.js";
import { NOTIFICATION_CHANNELS, ORDER_NOTIFICATION_CATEGORY, type NotificationCategory, type NotificationChannel,
  type Preference } from "./types.js";

/**
 * Routing preview for a devnet marketplace buy or sell ticket: the step before an order exists.
 * For one ticket it answers whether the owner would be told that the ticket is ready to review,
 * on which channels and from when, or why not.
 *
 * A ticket is not a trade. No outcome here means that anything was bought or sold. The copy says
 * so too. Finality belongs to previewOrderFinalRouting, which reads an order record.
 *
 * The recipient is the account that the host bound to the ticket at order entry, as decided by
 * orderAlertOwner for every order alert. The owner's order-alert preferences apply, because a
 * ticket is the recipient's own order. No wallet, token or amount is read or shown.
 *
 * A quote lives for a short time, so timing matters twice. The quote must be fresh now, and it
 * must still be fresh when a channel would deliver. Quiet hours or a digest that outlast the quote
 * leave that channel without a route, as the engine drops a delivery that is due after its expiry.
 *
 * This is a preview. Nothing is sent, stored or queued. Nothing is signed or submitted. Every
 * external channel stays a disabled intent.
 */

export type MarketTradeSide = "buy" | "sell";

/** What the host knows about a ticket's venue quote. */
export interface MarketTradeQuote {
  /** Only an observed quote can be fresh. */
  readonly state: "observed" | "unknown" | "unavailable";
  /** Integer Unix seconds when the host observed the quote, or null when unknown. */
  readonly quotedAt: number | null;
  /** Integer Unix seconds reported by the venue, or null when it reported none. Never a default.
   * The quote is no longer fresh at this instant. */
  readonly expiresAt: number | null;
}

/** The fields of a marketplace ticket that the preview reads. A host ticket may carry more, such as
 * mints and amounts. They are never read. */
export interface MarketTradeTicket {
  /** The request ID that the order will carry, and that the owner binding names. */
  readonly requestId: string;
  /** The API key that opened the ticket. With no key (null) there is no owner to tell. */
  readonly principal: string | null;
  readonly network: "devnet";
  readonly side: MarketTradeSide;
  /** Exactly zero. Venue quotes state it as 0 and the order-entry fee preview as 0n. */
  readonly barkFeeBps: 0 | 0n;
  /** Null or absent while the ticket has no quote. */
  readonly quote?: MarketTradeQuote | null;
}

/** Why the quote is not fresh. The preview then calls it unknown. */
export type MarketTradeQuoteRefusal =
  | "quote-missing"
  /** The host does not know the quote, or its fields are malformed or disagree. */
  | "quote-unknown"
  /** The host could not read the quote. */
  | "quote-unavailable"
  | "quote-expired";

/** Why a ticket gives no marketplace notice at all, before or after its order. */
export type MarketTradeTicketRefusal =
  /** The binding does not name this ticket, its API key and a valid owner. */
  | "unbound-owner"
  /** The preferences belong to another account than the ticket owner. */
  | "preferences-not-owner"
  /** The ticket is not a devnet ticket. */
  | "network-not-devnet"
  /** The side is neither buy nor sell. It is never read as one of them. */
  | "unknown-side"
  | "bark-fee-not-zero"
  /** The Bark fee is missing or is not a number. It is never assumed to be zero. */
  | "bark-fee-unknown";

/** Why a ticket produces no route. */
export type MarketTradeRefusal =
  | MarketTradeTicketRefusal
  | MarketTradeQuoteRefusal
  /** The owner opted in to no channel for order alerts. */
  | "no-enabled-channel"
  /** Every opted-in channel would deliver at or after the quote's expiry. */
  | "quote-expires-before-delivery";

/** One channel's route, as in the order preview. A channel may also be skipped because the quote
 * expires at or before its delivery instant. */
export interface MarketTradeChannelRoute extends Omit<OrderChannelRoute, "skipped"> {
  readonly skipped: OrderChannelSkip | "quote-expires-first" | null;
}

export interface MarketTradeNoticeText {
  readonly title: string;
  readonly body: string;
  readonly label: string;
}

export interface MarketTradeNoticePreview {
  readonly synthetic: true;
  readonly outcome: "routed" | "none";
  /** Null exactly when routed. */
  readonly refusal: MarketTradeRefusal | null;
  /** Null when the ticket was refused before its quote was read. The next two fields follow it. */
  readonly side: MarketTradeSide | null;
  /** The checked Bark fee. Null means that no zero fee was established, never that it is free. */
  readonly barkFeeBps: 0 | null;
  /** An expired, missing or unavailable quote is unknown. `refusal` says which it was. */
  readonly quote: "fresh" | "unknown" | null;
  /** The fixed copy and the devnet label, or null without a fresh quote. */
  readonly text: MarketTradeNoticeText | null;
  /** The single host-bound owner, or null without a fresh quote. */
  readonly recipientId: string | null;
  /** One route per channel in NOTIFICATION_CHANNELS order, or none when nothing is routed. */
  readonly routes: readonly MarketTradeChannelRoute[];
}

const notice = (side: MarketTradeSide, title: string, nothingDone: string): MarketTradeNoticeText => Object.freeze({
  title, label: ORDER_ALERT_TEST_LABEL,
  body: `Your ${side} quote is fresh. ${nothingDone} Review the ticket before the quote expires. ` +
    "Bark adds no fee. Venue and network fees still apply.",
});

/** Fixed English copy with no value from the ticket. It carries no link: a ticket has no view yet. */
export const MARKET_TRADE_NOTICE_COPY: Readonly<Record<MarketTradeSide, MarketTradeNoticeText>> = Object.freeze({
  buy: notice("buy", "Buy ticket ready to review", "Nothing has been bought."),
  sell: notice("sell", "Sell ticket ready to review", "Nothing has been sold."),
});

/** parsePreference admits only the engine's categories. The orders category is not one yet. The
 * schedule never reads the category, so this stand-in cannot change any instant. */
const TIMING_CATEGORY: NotificationCategory = "lifecycle";

/** Checks one saved orders preference with the engine's own parser. Only the category is replaced,
 * on a copy built from the row's property descriptors. So a getter, a hidden key or an unknown key
 * still reaches parsePreference and fails there. */
function orderPreference(row: unknown): Preference {
  let copy: unknown;
  try {
    const descriptors: Record<string, PropertyDescriptor> = Object.getOwnPropertyDescriptors(row as object);
    const category = descriptors.category;
    if (category !== undefined && Object.hasOwn(category, "value") && category.value === ORDER_NOTIFICATION_CATEGORY) {
      copy = Object.create(Object.getPrototypeOf(row), { ...descriptors, category: { ...category, value: TIMING_CATEGORY } });
    }
  } catch {
    copy = undefined;
  }
  if (copy === undefined) throw new Error("Invalid order routing preference");
  return parsePreference(copy);
}

/** The settings' account, and one checked preference per channel. Undefined marks a channel with
 * no saved row: a missing preference is not permission. */
function checkSettings(settings: OrderRoutingSettings): { readonly ownerId: unknown; readonly byChannel: readonly (Preference | undefined)[] } {
  if (!settings || typeof settings !== "object" || settings.synthetic !== true) throw new Error("Invalid order routing settings");
  const { ownerId, preferences } = settings;
  if (!Array.isArray(preferences) || preferences.length > NOTIFICATION_CHANNELS.length) throw new Error("Invalid order routing settings");
  const checked = Array.from(preferences, orderPreference);
  const byChannel = NOTIFICATION_CHANNELS.map(channel => {
    const [preference, duplicate] = checked.filter(candidate => candidate.channel === channel);
    if (duplicate !== undefined) throw new Error("Duplicate order routing preference");
    return preference;
  });
  return { ownerId, byChannel };
}

/** Null for a Bark fee of exactly zero. Package-internal, for the receipt preview. */
export function feeRefusal(fee: unknown): "bark-fee-not-zero" | "bark-fee-unknown" | null {
  if (fee === 0 || fee === 0n) return null;
  return typeof fee === "bigint" || Number.isFinite(fee) ? "bark-fee-not-zero" : "bark-fee-unknown";
}

/** The expiry of a quote that is fresh at `now`, or why it is not fresh. */
function quoteExpiry(quote: MarketTradeQuote | null | undefined, now: number): number | MarketTradeQuoteRefusal {
  if (quote === null || quote === undefined) return "quote-missing";
  const { state, quotedAt, expiresAt } = quote;
  if (state === "unavailable") return "quote-unavailable";
  if (state !== "observed" || !isNotificationTime(quotedAt) || !isNotificationTime(expiresAt) ||
      quotedAt > now || expiresAt <= quotedAt) return "quote-unknown";
  return now < expiresAt ? expiresAt : "quote-expired";
}

function skippedRoute<S extends string>(channel: NotificationChannel, skipped: S):
  Omit<OrderChannelRoute, "skipped"> & { readonly skipped: S } {
  return Object.freeze({ channel, delivery: null, skipped, notBefore: null, deferredSeconds: null, deferredBy: Object.freeze([]) });
}

function channelRoute(channel: NotificationChannel, preference: Preference | undefined, now: number): OrderChannelRoute {
  if (preference === undefined) return skippedRoute(channel, "no-preference");
  if (!preference.enabled) return skippedRoute(channel, "disabled");
  const notBefore = nextNotificationTime(preference, now);
  // The same schedule without quiet hours isolates the digest slot, so each cause is named exactly.
  const { quietHours, ...withoutQuiet } = preference;
  const digestSlot = quietHours === undefined ? notBefore : nextNotificationTime(withoutQuiet, now);
  const deferredBy: OrderRoutingDeferral[] = [];
  if (digestSlot > now) deferredBy.push("digest");
  if (notBefore > digestSlot) deferredBy.push("quiet-hours");
  return Object.freeze({ channel, delivery: channel === "in-app" ? "in-app" : "external-disabled", skipped: null, notBefore,
    deferredSeconds: notBefore - now, deferredBy: Object.freeze(deferredBy) });
}

/** One route per channel, on the schedule of previewOrderFinalRouting. The test suites hold the two
 * to the same instants. Package-internal, for the receipt preview. */
export function channelRoutes(byChannel: CheckedMarketTrade["byChannel"], now: number): readonly OrderChannelRoute[] {
  return Object.freeze(NOTIFICATION_CHANNELS.map((channel, position) => channelRoute(channel, byChannel[position], now)));
}

/** What both marketplace notices read from a ticket and from its owner's settings. */
export interface CheckedMarketTrade {
  readonly side: MarketTradeSide;
  /** The single host-bound owner. */
  readonly recipientId: string;
  /** In NOTIFICATION_CHANNELS order. Undefined marks a channel with no saved row. */
  readonly byChannel: readonly (Preference | undefined)[];
}

/** The checks that every marketplace notice shares, in this order: owner binding, preference owner,
 * network, side, Bark fee. The first that fails is the refusal. Package-internal. */
export function checkMarketTrade(ticket: Omit<MarketTradeTicket, "quote">, owner: OrderOwnerBinding,
  settings: OrderRoutingSettings, now: number): CheckedMarketTrade | MarketTradeTicketRefusal {
  if (!isNotificationTime(now)) throw new Error("Invalid notification clock");
  const { ownerId, byChannel } = checkSettings(settings);
  if (!ticket) return "unbound-owner";
  // One read per field: what is checked is what is shown.
  const { requestId, principal, network, side, barkFeeBps } = ticket;
  // orderAlertOwner reads only these two fields of a record.
  const recipientId = orderAlertOwner({ requestId, principal } as OrderAlertSource, owner);
  if (recipientId === null) return "unbound-owner";
  if (ownerId !== recipientId) return "preferences-not-owner";
  if (network !== "devnet") return "network-not-devnet";
  if (side !== "buy" && side !== "sell") return "unknown-side";
  return feeRefusal(barkFeeBps) ?? { side, recipientId, byChannel };
}

function none(refusal: MarketTradeRefusal, known: Partial<MarketTradeNoticePreview> = {}): MarketTradeNoticePreview {
  return Object.freeze({ synthetic: true, side: null, barkFeeBps: null, quote: null, text: null, recipientId: null, ...known,
    outcome: "none", refusal, routes: Object.freeze([]) });
}

/**
 * Preview whether a marketplace ticket's owner would be told at `now` (Unix seconds) that the
 * ticket is ready to review.
 *
 * Checks run in this order: owner binding, preference owner, network, side, Bark fee, quote,
 * opted-in channels, delivery before the quote expires. The first that fails is the refusal, so a
 * preview for the wrong account says nothing about the ticket. A malformed clock or malformed,
 * duplicate or non-orders preferences throw instead, as in previewOrderFinalRouting.
 */
export function previewMarketTradeNotice(ticket: MarketTradeTicket, owner: OrderOwnerBinding,
  settings: OrderRoutingSettings, now: number): MarketTradeNoticePreview {
  const trade = checkMarketTrade(ticket, owner, settings, now);
  if (typeof trade === "string") return none(trade);
  const { side, recipientId, byChannel } = trade;
  const expiresAt = quoteExpiry(ticket.quote, now);
  if (typeof expiresAt === "string") return none(expiresAt, { side, barkFeeBps: 0, quote: "unknown" });
  const ready = { side, barkFeeBps: 0, quote: "fresh", text: MARKET_TRADE_NOTICE_COPY[side], recipientId } as const;
  if (!byChannel.some(preference => preference?.enabled === true)) return none("no-enabled-channel", ready);
  const routes = channelRoutes(byChannel, now).map((route): MarketTradeChannelRoute =>
    route.notBefore !== null && route.notBefore >= expiresAt ? skippedRoute(route.channel, "quote-expires-first") : route);
  if (routes.every(route => route.delivery === null)) return none("quote-expires-before-delivery", ready);
  return Object.freeze({ synthetic: true, outcome: "routed", refusal: null, ...ready, routes: Object.freeze(routes) });
}
