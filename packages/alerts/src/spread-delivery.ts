import type { Channel } from "./alerts.js";
import type { AlertChannel, Delivery, DeliveryResult } from "./delivery.js";

/**
 * Delivering a venue-spread signal through the same adapter shape as graduation.
 *
 * The signal type is structural, so alerts keeps zero dependencies and venues keeps its own rules. A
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
}

export function spreadDelivery(signal: SpreadSignalLike, context: SpreadAlertContext): Delivery | null {
  if (!signal.fire) return null;
  if (signal.text === null) throw new Error("a firing spread signal must carry text");
  return {
    ruleId: context.ruleId ?? "venue-spread",
    mint: context.pair,
    channels: context.channels,
    message: context.pair + " " + signal.spreadBps.toFixed(1) + " bps across venues: " + signal.text,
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
  if (wanted.length === 0) throw new Error("no configured channel matches the requested channels");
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
