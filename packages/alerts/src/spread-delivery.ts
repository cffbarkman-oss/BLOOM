import { translate, type Locale } from "@bark/i18n";
import type { Channel } from "./alerts.js";
import type { AlertChannel, Delivery, DeliveryResult } from "./delivery.js";

/**
 * Delivering a venue-spread signal through the same adapter shape as graduation.
 *
 * The signal type is structural, so alerts and venues keep their own rules. A
 * spread alert has no mint: the subject is a pair and the venues disagreeing about it, which is why the
 * context takes a pair instead of a token.
 */

export interface SpreadSignalLike {
  fire: boolean;
  spreadBps: number;
  above: boolean;
  reason: string;
  text: string | null;
}

export interface SpreadAlertContext {
  /** e.g. SOL/USDC. */
  pair: string;
  /** Unix seconds, matching the alerts package convention. */
  at: number;
  channels: Channel[];
  ruleId?: string;
  /** Locale for this wrapper. Render the structured venue signal in the same locale. */
  locale?: Locale;
}

export function spreadDelivery(signal: SpreadSignalLike, context: SpreadAlertContext): Delivery | null {
  if (!signal.fire) return null;
  const locale = context.locale ?? "en";
  if (signal.text === null) throw new Error(translate("alert.spread.text-required", {}, locale));
  return {
    ruleId: context.ruleId ?? "venue-spread",
    mint: context.pair,
    channels: context.channels,
    message: translate("alert.spread.delivery", {
      pair: context.pair,
      spread: locale === "en" ? signal.spreadBps.toFixed(1) :
        new Intl.NumberFormat(locale, { useGrouping: false, minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(signal.spreadBps),
      text: signal.text,
    }, locale),
    at: context.at,
  };
}

export interface SpreadDispatch {
  attempted: boolean;
  results: DeliveryResult[];
  sent: number;
  failed: number;
}

export async function deliverSpread(
  signal: SpreadSignalLike,
  context: SpreadAlertContext,
  channels: AlertChannel[],
): Promise<SpreadDispatch> {
  const delivery = spreadDelivery(signal, context);
  if (delivery === null) return { attempted: false, results: [], sent: 0, failed: 0 };
  const wanted = channels.filter((channel) => context.channels.includes(channel.channel));
  if (wanted.length === 0) throw new Error(translate("alert.delivery.no-matching-channel", {}, context.locale ?? "en"));
  const results: DeliveryResult[] = [];
  for (const channel of wanted) {
    try {
      results.push(await channel.send(delivery));
    } catch (error) {
      results.push({ channel: channel.channel, ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  const sent = results.filter((result) => result.ok).length;
  return { attempted: true, results, sent, failed: results.length - sent };
}
