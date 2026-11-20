import type { Channel } from "./alerts.js";
import type { AlertChannel, Delivery, DeliveryResult } from "./delivery.js";

/**
 * Delivering a graduation signal from the venues package.
 *
 * The signal type is structural rather than imported, so alerts keeps zero dependencies and there is no
 * cycle between the package that reads pools and the package that sends messages. The shape is the
 * contract; the venues package already returns exactly these fields.
 */

export interface GraduationSignalLike {
  fire: boolean;
  state: "open" | "imminent" | "eligible";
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
}

/** Null when the signal did not fire: nothing to send is different from sending nothing successfully. */
export function graduationDelivery(signal: GraduationSignalLike, context: GraduationAlertContext): Delivery | null {
  if (!signal.fire) return null;
  if (signal.text === null) throw new Error("a firing graduation signal must carry text");
  const ruleId = context.ruleId ?? "launchlab-graduation";
  return {
    ruleId,
    mint: context.mint,
    channels: context.channels,
    message: "LaunchLab " + signal.state + ": " + signal.text + " (pool " + context.pool.slice(0, 8) + "...)",
    at: context.at,
  };
}

export interface GraduationDispatch {
  attempted: boolean;
  results: DeliveryResult[];
  sent: number;
  failed: number;
}

export async function deliverGraduation(
  signal: GraduationSignalLike,
  context: GraduationAlertContext,
  channels: AlertChannel[],
): Promise<GraduationDispatch> {
  const delivery = graduationDelivery(signal, context);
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
