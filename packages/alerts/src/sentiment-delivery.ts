/**
 * Delivering a sentiment alert through the shared channel layer.
 *
 * Same contract as the liquidity and graduation adapters: a null alert means nothing to send, and the message
 * is the alert's own so what a user reads is what the rule computed.
 */

import type { Channel } from "./alerts.js";
import type { Delivery } from "./delivery.js";
import type { SentimentAlert } from "./sentiment-alert.js";

export interface SentimentAlertContext {
  channels: Channel[];
  /** Unix seconds, matching the alerts package convention. */
  at: number;
  ruleId?: string;
}

export function sentimentDelivery(alert: SentimentAlert | null, context: SentimentAlertContext): Delivery | null {
  if (alert === null) return null;
  return {
    ruleId: context.ruleId ?? "kol-sentiment",
    mint: alert.mint,
    channels: context.channels,
    message: alert.message,
    at: context.at,
  };
}
