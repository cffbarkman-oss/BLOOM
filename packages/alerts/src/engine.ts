import { emptyAlertState, evaluateAlert, type AlertDecision, type AlertEvent, type AlertRule, type AlertState } from "./alerts.js";
import { deliver, type AlertChannel, type DeliveryResult } from "./delivery.js";
import { BoundedSeenSet, type SeenStats } from "./seen-set.js";

/**
 * Many rules, one event.
 *
 * The single-rule API answers a narrow question well, but an alerting service has two problems it
 * cannot express: state is per rule, and the same event can arrive twice. Both failures are quiet -
 * one rule's first-touch marker consuming another's, or a retried event firing a second notification
 * - so the engine makes both explicit and counts them.
 */

export interface EngineOptions {
  rules: AlertRule[];
  channels: AlertChannel[];
}

export interface RuleOutcome {
  ruleId: string;
  reason: string;
  /** Empty when the rule did not fire. */
  results: DeliveryResult[];
}

export interface EngineOutcome {
  eventKey: string;
  fired: string[];
  suppressed: Array<{ ruleId: string; reason: string }>;
  /** A duplicate event key: evaluated zero times, delivered zero times. */
  duplicate: boolean;
  sent: number;
  failed: number;
  outcomes: RuleOutcome[];
}

export interface Engine {
  handle(event: AlertEvent, eventKey: string): Promise<EngineOutcome>;
  state(): Readonly<Record<string, AlertState>>;
  /** How much dedupe memory is in use, and how much has fallen out of it. */
  seen(): SeenStats;
}

/**
 * Create an engine.
 *
 * State is keyed by rule id, so one rule's first-touch marker cannot silence another's - a bug that
 * is invisible until two rules watch the same token, which is the normal case.
 *
 * Duplicate events are dropped by key before any rule sees them. A retried batch is the most common
 * way an alerting system double-notifies, and the cheapest fix is to remember the keys it has seen.
 */
export function createEngine(options: EngineOptions, seenEvents: BoundedSeenSet = new BoundedSeenSet()): Engine {
  const states: Record<string, AlertState> = {};
  for (const rule of options.rules) {
    states[rule.id] = emptyAlertState();
  }

  return {
    state: () => states,
    seen: () => seenEvents.stats(),
    async handle(event: AlertEvent, eventKey: string): Promise<EngineOutcome> {
      if (seenEvents.has(eventKey)) {
        return { eventKey, fired: [], suppressed: [], duplicate: true, sent: 0, failed: 0, outcomes: [] };
      }
      seenEvents.add(eventKey);

      const fired: string[] = [];
      const suppressed: Array<{ ruleId: string; reason: string }> = [];
      const outcomes: RuleOutcome[] = [];
      const pending: Array<{ rule: AlertRule; decision: AlertDecision }> = [];
      let sent = 0;
      let failed = 0;

      // Commit every rule's decision before delivery can yield to another event.
      for (const rule of options.rules) {
        const previous = states[rule.id] as AlertState;
        const decision: AlertDecision = evaluateAlert(rule, event, previous);
        if (!decision.fire) {
          suppressed.push({ ruleId: rule.id, reason: decision.reason });
          continue;
        }
        // state advances only for the rule that fired
        states[rule.id] = decision.state;
        pending.push({ rule, decision });
      }

      for (const { rule, decision } of pending) {
        const outcome = await deliver(decision, rule, event, options.channels);
        fired.push(rule.id);
        sent += outcome.sent;
        failed += outcome.failed;
        outcomes.push({ ruleId: rule.id, reason: decision.reason, results: outcome.results });
      }

      return { eventKey, fired, suppressed, duplicate: false, sent, failed, outcomes };
    },
  };
}
