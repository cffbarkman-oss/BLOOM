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

export type Channel = "app" | "telegram" | "discord" | "webhook";

export type AlertSource =
  | { kind: "wallet"; address: string }
  | { kind: "token"; mint: string }
  /** Reserved: filter expressions over trending criteria, as Cielo offers. */
  | { kind: "trending"; filter: string };

export interface AlertRule {
  id: string;
  source: AlertSource;
  /** Minimum quote size, in lamports, for the event to count. */
  minQuote?: bigint;
  /** Fire once per token rather than on every matching trade. */
  firstTouchOnly?: boolean;
  /** Minimum seconds between fires for this rule. */
  throttleSeconds?: number;
  channels: Channel[];
}

export interface AlertEvent {
  wallet?: string;
  mint: string;
  quoteSize: bigint;
  at: number;
}

export interface AlertState {
  /** Tokens already alerted on, for firstTouchOnly rules. */
  seen: Record<string, true>;
  /** Last fire time per rule id. */
  lastFiredAt: Record<string, number>;
}

export interface AlertDecision {
  fire: boolean;
  reason: string;
  state: AlertState;
}

export function emptyAlertState(): AlertState {
  return { seen: {}, lastFiredAt: {} };
}

/**
 * Decides whether one event fires one rule.
 *
 * Order matters: source, then value, then throttle, then first-touch. The cheapest and most
 * selective checks run first, and the state is only mutated when a fire actually happens - so a
 * throttled event does not consume the first-touch marker for a token nobody was told about.
 */
export function evaluateAlert(rule: AlertRule, event: AlertEvent, state: AlertState): AlertDecision {
  if (rule.channels.length === 0) {
    return { fire: false, reason: "no delivery channel configured", state };
  }

  if (rule.source.kind === "wallet") {
    if (event.wallet === undefined || event.wallet !== rule.source.address) {
      return { fire: false, reason: "event is from another wallet", state };
    }
  } else if (rule.source.kind === "token") {
    if (event.mint !== rule.source.mint) {
      return { fire: false, reason: "event is for another token", state };
    }
  } else {
    return {
      fire: false,
      reason: "trending filters are specified but not implemented; they need an index of criteria",
      state,
    };
  }

  if (rule.minQuote !== undefined && event.quoteSize < rule.minQuote) {
    return { fire: false, reason: "below the value threshold", state };
  }

  const last = state.lastFiredAt[rule.id];
  if (rule.throttleSeconds !== undefined && last !== undefined && event.at - last < rule.throttleSeconds) {
    return { fire: false, reason: "throttled", state };
  }

  const touchKey = rule.id + ":" + event.mint;
  if (rule.firstTouchOnly === true && state.seen[touchKey] === true) {
    return { fire: false, reason: "already alerted on this token", state };
  }

  const nextState: AlertState = {
    seen: rule.firstTouchOnly === true ? { ...state.seen, [touchKey]: true } : state.seen,
    lastFiredAt: { ...state.lastFiredAt, [rule.id]: event.at },
  };
  return { fire: true, reason: "matched", state: nextState };
}
