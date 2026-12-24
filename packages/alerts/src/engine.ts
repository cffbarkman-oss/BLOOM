import type { Locale } from "@bark/i18n";
import { checkAlert, DEFAULT_FIRST_TOUCH_CAPACITY, firstTouchKey, type AlertVerdict, type AlertEvent, type AlertRule, type AlertState } from "./alerts.js";
import { deliver, type AlertChannel, type DeliveryResult, type DispatchOutcome } from "./delivery.js";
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
  /** Trusted caller preference for rendered deliveries, default English. */
  locale?: Locale;
  /** Maximum retained first-touch markers per rule. Oldest fires expire; default 100,000. */
  firstTouchCapacity?: number;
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
  /** First-touch retention, independent of event dedupe. An evicted mint may fire again. */
  firstTouch(): Readonly<Record<string, SeenStats>>;
}

/**
 * The outcome of a rule whose deliver() threw.
 *
 * deliver() reports what a channel throws, but not a message it cannot render or a channel result it
 * cannot read. What had already gone out is then unknown, so each requested channel counts as one
 * failure and none is claimed as sent.
 */
function failedDispatch(rule: AlertRule, error: unknown): DispatchOutcome {
  const reason = error instanceof Error && error.message !== "" ? error.message : "delivery failed without a reason";
  const results = rule.channels
    .filter((channel, index, all) => all.indexOf(channel) === index)
    .map(channel => ({ channel, ok: false, error: reason }));
  return { attempted: true, results, sent: 0, failed: results.length };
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
  const capacity = options.firstTouchCapacity ?? DEFAULT_FIRST_TOUCH_CAPACITY;
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw new Error("first-touch capacity must be a positive integer");
  const rules = options.rules.map(rule => ({ ...rule, source: { ...rule.source }, channels: [...rule.channels] }));
  const states = new Map<string, { seen: BoundedSeenSet; lastFiredAt?: number }>();
  for (const rule of rules) {
    if (typeof rule.id !== "string" || rule.id.trim().length === 0) throw new Error("alert rule id must be nonempty");
    if (states.has(rule.id)) throw new Error("duplicate alert rule id");
    states.set(rule.id, { seen: new BoundedSeenSet(capacity) });
  }

  return {
    state: () => Object.fromEntries([...states].map(([id, state]) => [id, {
      seen: state.seen.snapshot(),
      lastFiredAt: state.lastFiredAt === undefined ? {} : { [id]: state.lastFiredAt },
    }])),
    seen: () => seenEvents.stats(),
    firstTouch: () => Object.fromEntries([...states].map(([id, state]) => [id, state.seen.stats()])),
    async handle(event: AlertEvent, eventKey: string): Promise<EngineOutcome> {
      if (seenEvents.has(eventKey)) {
        return { eventKey, fired: [], suppressed: [], duplicate: true, sent: 0, failed: 0, outcomes: [] };
      }
      seenEvents.add(eventKey);

      const fired: string[] = [];
      const suppressed: Array<{ ruleId: string; reason: string }> = [];
      const outcomes: RuleOutcome[] = [];
      const pending: Array<{ rule: AlertRule; decision: AlertVerdict }> = [];
      let sent = 0;
      let failed = 0;

      // Commit every rule's decision before delivery can yield to another event.
      for (const rule of rules) {
        const previous = states.get(rule.id)!; // Validated, indexed rule snapshot.
        const decision = checkAlert(rule, event, previous.lastFiredAt, key => previous.seen.contains(key));
        if (!decision.fire) {
          suppressed.push({ ruleId: rule.id, reason: decision.reason });
          continue;
        }
        // state advances only for the rule that fired
        if (rule.firstTouchOnly === true) previous.seen.add(firstTouchKey(rule, event));
        previous.lastFiredAt = event.at;
        pending.push({ rule, decision });
      }

      for (const { rule, decision } of pending) {
        // This rule's state is already committed, so a throw here must not silence the rules after it.
        let outcome: DispatchOutcome;
        try {
          outcome = await deliver(decision, rule, event, options.channels, options.locale);
        } catch (error) {
          outcome = failedDispatch(rule, error);
        }
        fired.push(rule.id);
        sent += outcome.sent;
        failed += outcome.failed;
        outcomes.push({ ruleId: rule.id, reason: decision.reason, results: outcome.results });
      }

      return { eventKey, fired, suppressed, duplicate: false, sent, failed, outcomes };
    },
  };
}
