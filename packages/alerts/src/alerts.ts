/**
 * Alerts over the event stream.
 *
 * The two products that document alerts (F56) show they are **filters over transactions**, not
 * conditions over prices: Cielo's feed shows everything a wallet does and alert settings decide
 * which of those also buzzes a phone; Axiom skips the push entirely and shows buys in-app.
 *
 * That distinction - feed versus push - is the design. An alert is a rule that promotes an event
 * from the feed to a channel, and the rule needs three things this module provides: a source match,
 * a predicate, and a throttle so a busy wallet does not become a denial of service.
 */

import { isSolanaAddress } from "./telegram-commands.js";

export type Channel = "app" | "telegram" | "discord" | "webhook";

export type AlertSource =
  | { kind: "wallet"; address: string }
  | { kind: "token"; mint: string }
  /** Reserved: filter expressions over trending criteria, as Cielo offers. */
  | { kind: "trending"; filter: string };

export interface AlertRule {
  id: string;
  source: AlertSource;
  /** Optional private metadata referring to a watchlist in the host's bound
   * account/mode/event scope. It is not an event predicate or authorization;
   * the host must validate the scoped reference. Delivery omits this metadata.
   */
  watchlistId?: string;
  /** Minimum quote size in the declared mint's exact base units. */
  minQuote?: bigint;
  quoteMint?: string;
  quoteDecimals?: number;
  /** Fire once per token within the retained first-touch history, rather than on every matching trade. */
  firstTouchOnly?: boolean;
  /** Minimum seconds between fires for this rule. */
  throttleSeconds?: number;
  channels: Channel[];
}

export interface AlertEvent {
  wallet?: string;
  mint: string;
  quoteSize: bigint;
  quoteMint?: string;
  quoteDecimals?: number;
  at: number;
}

export interface AlertState {
  /** Retained tokens already alerted on, for firstTouchOnly rules. */
  seen: Record<string, true>;
  /** Last fire time per rule id. */
  lastFiredAt: Record<string, number>;
}

export interface AlertVerdict {
  fire: boolean;
  reason: string;
}

export interface AlertDecision extends AlertVerdict {
  state: AlertState;
}

export const DEFAULT_FIRST_TOUCH_CAPACITY = 100_000;

export function emptyAlertState(): AlertState {
  return { seen: {}, lastFiredAt: {} };
}

export function firstTouchKey(rule: AlertRule, event: AlertEvent): string {
  return rule.id + ":" + event.mint;
}

function hasKnownQuote(value: { quoteMint?: string; quoteDecimals?: number }): boolean {
  const { quoteMint, quoteDecimals } = value;
  return typeof quoteMint === "string" && quoteMint.length >= 32 && quoteMint.length <= 44 && isSolanaAddress(quoteMint)
    && typeof quoteDecimals === "number" && Number.isInteger(quoteDecimals) && quoteDecimals >= 0 && quoteDecimals <= 255
    && (quoteMint !== "So11111111111111111111111111111111111111112" || quoteDecimals === 9);
}

/**
 * Pure predicate, shared by the snapshot API and the indexed, bounded engine.
 * Source, value, throttle, then first-touch: a throttled event does not consume
 * the first-touch marker for a token nobody was told about.
 */
export function checkAlert(
  rule: AlertRule,
  event: AlertEvent,
  last: number | undefined,
  hasTouch: (key: string) => boolean,
): AlertVerdict {
  if (rule.channels.length === 0) {
    return { fire: false, reason: "no delivery channel configured" };
  }

  if (rule.source.kind === "wallet") {
    if (event.wallet === undefined || event.wallet !== rule.source.address) {
      return { fire: false, reason: "event is from another wallet" };
    }
  } else if (rule.source.kind === "token") {
    if (event.mint !== rule.source.mint) {
      return { fire: false, reason: "event is for another token" };
    }
  } else {
    return {
      fire: false,
      reason: "trending filters are specified but not implemented; they need an index of criteria",
    };
  }

  if (rule.minQuote !== undefined) {
    if (!hasKnownQuote(rule) || !hasKnownQuote(event)) return { fire: false, reason: "quote denomination unavailable" };
    if (rule.quoteMint !== event.quoteMint || rule.quoteDecimals !== event.quoteDecimals) {
      return { fire: false, reason: "incompatible quote denomination" };
    }
    if (event.quoteSize < rule.minQuote) return { fire: false, reason: "below the value threshold" };
  }

  if (rule.throttleSeconds !== undefined && last !== undefined && event.at - last < rule.throttleSeconds) {
    return { fire: false, reason: "throttled" };
  }

  if (rule.firstTouchOnly === true && hasTouch(firstTouchKey(rule, event))) {
    return { fire: false, reason: "already alerted on this token" };
  }

  return { fire: true, reason: "matched" };
}

/**
 * Standalone value-state API. The oldest first-touch markers are forgotten at the
 * configured bound; use createEngine for indexed membership and eviction statistics.
 */
export function evaluateAlert(rule: AlertRule, event: AlertEvent, state: AlertState, firstTouchCapacity = DEFAULT_FIRST_TOUCH_CAPACITY): AlertDecision {
  if (!Number.isSafeInteger(firstTouchCapacity) || firstTouchCapacity < 1) throw new Error("first-touch capacity must be a positive integer");
  const verdict = checkAlert(rule, event, state.lastFiredAt[rule.id], key => state.seen[key] === true);
  if (!verdict.fire) return { ...verdict, state };
  let seen = state.seen;
  if (rule.firstTouchOnly === true) {
    seen = { ...seen, [firstTouchKey(rule, event)]: true };
    const keys = Object.keys(seen);
    for (const expired of keys.slice(0, Math.max(0, keys.length - firstTouchCapacity))) delete seen[expired];
  }
  const nextState: AlertState = {
    seen,
    lastFiredAt: { ...state.lastFiredAt, [rule.id]: event.at },
  };
  return { ...verdict, state: nextState };
}
