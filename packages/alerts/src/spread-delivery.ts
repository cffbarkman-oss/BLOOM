import { translate, type Locale } from "@bark/i18n";
import type { Channel } from "./alerts.js";
import type { AlertChannel, Delivery, DeliveryResult } from "./delivery.js";

/**
 * Delivering a venue-spread signal through the same adapter shape as graduation.
 *
 * The signal type is structural, so alerts and venues keep their own rules. A
 * spread alert has no mint: the subject is a pair and the venues disagreeing about it, which is why the
 * context takes a pair instead of a token.
 *
 * Input checks fail fast with a TypeError (wrong shape) or a RangeError (value outside its domain).
 * The context and the adapter list are caller configuration, so they are checked on every call:
 * a broken setup surfaces on the first quiet tick instead of on the first real alert. The signal's
 * spread and text are checked only when it fires, because only then are they rendered. Every input
 * field is read once, so the value checked is the value used.
 */

export interface SpreadSignalLike {
  fire: boolean;
  /** A distance between venue prices, so a firing signal carries a finite positive value. */
  spreadBps: number;
  above: boolean;
  reason: string;
  text: string | null;
}

export interface SpreadAlertContext {
  /** e.g. SOL/USDC. Nonempty, with no leading or trailing whitespace. */
  pair: string;
  /** Unix seconds, matching the alerts package convention: a nonnegative safe integer. */
  at: number;
  /** At least one known channel, in a dense array. The delivery keeps its own copy of it. */
  channels: Channel[];
  ruleId?: string;
  /** Locale for this wrapper. Render the structured venue signal in the same locale. */
  locale?: Locale;
}

// Record<Channel, true> and Record<Locale, true> must list every member: a new channel or locale
// breaks compilation here until it is added to them.
const KNOWN_CHANNELS: Readonly<Record<Channel, true>> = { app: true, telegram: true, discord: true, webhook: true };
const KNOWN_LOCALES: Readonly<Record<Locale, true>> = { en: true, sv: true };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isKnownChannel(value: unknown): value is Channel {
  return typeof value === "string" && Object.hasOwn(KNOWN_CHANNELS, value);
}

function isKnownLocale(value: unknown): value is Locale {
  return typeof value === "string" && Object.hasOwn(KNOWN_LOCALES, value);
}

function isTrimmedText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

interface CheckedContext {
  pair: string;
  at: number;
  channels: Channel[];
  ruleId: string;
  locale: Locale;
}

function checkContext(context: unknown): CheckedContext {
  if (!isObject(context)) throw new TypeError("spread alert context must be an object");
  const { pair, at, channels, ruleId, locale } = context;
  if (locale !== undefined && !isKnownLocale(locale)) throw new RangeError("spread alert locale is not supported");
  if (!isTrimmedText(pair)) throw new TypeError("spread alert pair must be a nonempty string without surrounding whitespace");
  if (typeof at !== "number" || !Number.isSafeInteger(at) || at < 0) {
    throw new RangeError("spread alert time must be nonnegative safe-integer unix seconds");
  }
  if (ruleId !== undefined && !isTrimmedText(ruleId)) {
    throw new TypeError("spread alert ruleId must be a nonempty string without surrounding whitespace");
  }
  if (!Array.isArray(channels)) throw new TypeError("spread alert channels must be an array");
  const length = channels.length;
  if (length === 0) throw new RangeError("spread alert channels must name at least one channel");
  // Built while checking, so the delivery holds exactly the checked values and never the caller's array.
  const copy: Channel[] = [];
  for (let index = 0; index < length; index += 1) {
    // Object.hasOwn, not `in`: a hole must not pick up a value inherited from Array.prototype.
    if (!Object.hasOwn(channels, index)) throw new TypeError("spread alert channels must not have holes");
    const channel: unknown = channels[index];
    if (!isKnownChannel(channel)) throw new RangeError("spread alert channels must be app, telegram, discord or webhook");
    copy.push(channel);
  }
  return { pair, at, channels: copy, ruleId: ruleId ?? "venue-spread", locale: locale ?? "en" };
}

function checkAdapters(adapters: unknown): AlertChannel[] {
  if (!Array.isArray(adapters)) throw new TypeError("spread delivery adapters must be an array");
  const length = adapters.length;
  const checked: AlertChannel[] = [];
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(adapters, index)) throw new TypeError("spread delivery adapters must not have holes");
    const adapter: unknown = adapters[index];
    if (!isObject(adapter) || typeof adapter.send !== "function") {
      throw new TypeError("each spread delivery adapter must be an object that has a send function");
    }
    if (!isKnownChannel(adapter.channel)) throw new RangeError("each spread delivery adapter must name a known channel");
    checked.push(adapter as unknown as AlertChannel);
  }
  return checked;
}

function prepareSpread(signal: unknown, context: unknown): { delivery: Delivery | null; locale: Locale } {
  if (!isObject(signal)) throw new TypeError("spread signal must be an object");
  const checked = checkContext(context);
  const { fire } = signal;
  if (typeof fire !== "boolean") throw new TypeError("spread signal fire must be a boolean");
  if (!fire) return { delivery: null, locale: checked.locale };
  const { spreadBps, text } = signal;
  if (typeof spreadBps !== "number" || !Number.isFinite(spreadBps) || spreadBps <= 0) {
    throw new RangeError("a firing spread signal needs a finite positive spreadBps");
  }
  if (typeof text !== "string" || text.trim().length === 0) {
    throw new TypeError(translate("alert.spread.text-required", {}, checked.locale));
  }
  const locale = checked.locale;
  return {
    locale,
    delivery: {
      ruleId: checked.ruleId,
      mint: checked.pair,
      channels: checked.channels,
      message: translate("alert.spread.delivery", {
        pair: checked.pair,
        spread: locale === "en" ? spreadBps.toFixed(1) :
          new Intl.NumberFormat(locale, { useGrouping: false, minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(spreadBps),
        text,
      }, locale),
      at: checked.at,
    },
  };
}

/** Null when the signal did not fire. Malformed input throws; it is never formatted into a message. */
export function spreadDelivery(signal: SpreadSignalLike, context: SpreadAlertContext): Delivery | null {
  return prepareSpread(signal, context).delivery;
}

export interface SpreadDispatch {
  attempted: boolean;
  /** One result per adapter that was tried, then one per requested channel that no adapter serves. */
  results: DeliveryResult[];
  sent: number;
  /** Refused or thrown sends, plus requested channels that no adapter serves. */
  failed: number;
}

export async function deliverSpread(
  signal: SpreadSignalLike,
  context: SpreadAlertContext,
  channels: AlertChannel[],
): Promise<SpreadDispatch> {
  const adapters = checkAdapters(channels);
  const { delivery, locale } = prepareSpread(signal, context);
  if (delivery === null) return { attempted: false, results: [], sent: 0, failed: 0 };
  const wanted = adapters.filter((channel) => delivery.channels.includes(channel.channel));
  if (wanted.length === 0) throw new Error(translate("alert.delivery.no-matching-channel", {}, locale));
  // Worked out before any send, because adapters are handed the requested list and could change it.
  const missing = delivery.channels.filter((requested, index, all) =>
    all.indexOf(requested) === index && !wanted.some((channel) => channel.channel === requested));
  const results: DeliveryResult[] = [];
  for (const channel of wanted) {
    try {
      results.push(await channel.send(delivery));
    } catch (error) {
      results.push({ channel: channel.channel, ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  for (const requested of missing) {
    results.push({ channel: requested, ok: false, error: translate("alert.delivery.channel-missing", {}, locale) });
  }
  const sent = results.filter((result) => result.ok).length;
  return { attempted: true, results, sent, failed: results.length - sent };
}
