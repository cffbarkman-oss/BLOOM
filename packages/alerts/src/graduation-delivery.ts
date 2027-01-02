import { translate, type Locale } from "@bark/i18n";
import type { Channel } from "./alerts.js";
import type { AlertChannel, Delivery, DeliveryResult } from "./delivery.js";

/**
 * Delivering a graduation signal from the venues package.
 *
 * The signal type is structural rather than imported, so there is no
 * cycle between the package that reads pools and the package that sends messages. The shape is the
 * contract; the venues package already returns exactly these fields.
 */

export interface GraduationSignalLike {
  fire: boolean;
  state: "open" | "imminent" | "eligible" | "migrated";
  text: string | null;
  reason: string;
}

export interface GraduationAlertContext {
  /** The LaunchLab pool account. */
  pool: string;
  /** The token mint the pool trades. */
  mint: string;
  /** Unix seconds, matching the alerts package convention. */
  at: number;
  channels: Channel[];
  ruleId?: string;
  /** Locale for this wrapper. Render the structured venue signal in the same locale. */
  locale?: Locale;
}

/** Null when the signal did not fire: nothing to send is different from sending nothing successfully. */
export function graduationDelivery(signal: GraduationSignalLike, context: GraduationAlertContext): Delivery | null {
  if (!Object.hasOwn(signal, "fire") || signal.fire !== true || !Object.hasOwn(signal, "state")) return null;
  const band = signal.state;
  if (band !== "imminent" && band !== "eligible") return null;
  const locale = context.locale ?? "en";
  const text = Object.hasOwn(signal, "text") ? signal.text : null;
  if (typeof text !== "string") throw new Error(translate("alert.graduation.text-required", {}, locale));
  const ruleId = context.ruleId ?? "launchlab-graduation";
  const state = band === "imminent" ? translate("alert.graduation.imminent", {}, locale)
    : translate("alert.graduation.eligible", {}, locale);
  return {
    ruleId,
    mint: context.mint,
    channels: context.channels,
    message: translate("alert.graduation.delivery", { state, text, pool: context.pool.slice(0, 8) }, locale),
    at: context.at,
  };
}

export interface GraduationDispatch {
  attempted: boolean;
  /** One result per adapter that was tried, then one per requested channel that no adapter serves. */
  results: DeliveryResult[];
  sent: number;
  /** Refused or thrown sends, plus requested channels that no adapter serves. */
  failed: number;
}

export async function deliverGraduation(
  signal: GraduationSignalLike,
  context: GraduationAlertContext,
  channels: AlertChannel[],
): Promise<GraduationDispatch> {
  const delivery = graduationDelivery(signal, context);
  if (delivery === null) return { attempted: false, results: [], sent: 0, failed: 0 };
  const locale = context.locale ?? "en";
  const wanted = channels.filter((channel) => context.channels.includes(channel.channel));
  if (wanted.length === 0) throw new Error(translate("alert.delivery.no-matching-channel", {}, locale));
  // Worked out before any send, because adapters are handed the requested list and could change it.
  const missing = context.channels.filter((requested, index, all) =>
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
