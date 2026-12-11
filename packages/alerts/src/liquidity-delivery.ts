/**
 * Delivering a liquidity-drop alert through the existing channel layer.
 *
 * Same shape as graduationDelivery: a null alert means there is nothing to send, which is different from
 * sending nothing successfully. The message is the alert's own, so what a user reads is what the rule saw.
 */

import type { Channel } from "./alerts.js";
import type { Delivery } from "./delivery.js";
import type { LiquidityDropAlert } from "./liquidity-drop.js";

export interface LiquidityAlertContext {
  channels: Channel[];
  /** Unix seconds, matching the alerts package convention. */
  at: number;
  ruleId?: string;
}

export function liquidityDelivery(alert: LiquidityDropAlert | null, context: LiquidityAlertContext): Delivery | null {
  if (alert === null) return null;
  return {
    ruleId: context.ruleId ?? "liquidity-drop",
    mint: alert.mint,
    channels: context.channels,
    message: alert.message,
    at: context.at,
  };
}
