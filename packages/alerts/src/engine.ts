import type { Locale } from "@bark/i18n";
import { checkAlert, DEFAULT_FIRST_TOUCH_CAPACITY, firstTouchKey, type AlertVerdict, type AlertEvent, type AlertRule, type AlertState, type Channel } from "./alerts.js";
import { deliver, type AlertChannel, type DeliveryResult, type DispatchOutcome } from "./delivery.js";
import type { LiveAlertDelivery, LiveAlertInput, LiveAlertMemory, LiveAlertStep, LiveMarketAlerts } from "./gate-live-alert-rollback.js";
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

export interface LiveAlertEngineOptions {
  /** From `createLiveMarketAlerts`. This engine must be its only user. */
  alerts: LiveMarketAlerts;
  channels: AlertChannel[];
  /**
   * Stores the memory, and must be durable once it resolves. `sending` holds the alerts that go out next, if they are
   * still recent. A host that stores them too can tell after a crash which alerts may be lost.
   */
  save(memory: LiveAlertMemory, sending: readonly LiveAlertDelivery[]): void | Promise<void>;
  /** For delivery errors, default English. */
  locale?: Locale;
  /** The time in Unix seconds, default the wall clock. It is read for each batch and again before each send. */
  clock?: () => number;
}

/** An alert that one or more of its channels did not get, because it was too old or its age was unknown. */
export interface LiveAlertExpiry {
  /** The alert as its rule decided it, but with a `message` that says it was not sent. */
  readonly delivery: LiveAlertDelivery;
  /** The channels that did not get it. Any other channel of the rule is in `dispatched`. */
  readonly channels: readonly Channel[];
  /** Its age in seconds when it was held back. Null means unknown: the clock gave no usable time. */
  readonly ageSeconds: number | null;
}

export interface LiveAlertEngineOutcome {
  /** One per input, in order: what the rules decided. What became of an alert is in `dispatched` and `expired`. */
  steps: LiveAlertStep[];
  /** What went to the channels, with their answers. It can start with alerts whose earlier save had failed. */
  dispatched: Array<{ delivery: LiveAlertDelivery; results: DeliveryResult[] }>;
  /** What was no longer recent when its turn came. It counts as neither sent nor failed, and no later call sends it. */
  expired: LiveAlertExpiry[];
  sent: number;
  failed: number;
}

export interface LiveAlertEngine {
  /**
   * Take a batch, such as one commit of a live feed. `now` is Unix seconds. The batch is judged at the later of `now`
   * and the clock when it runs, which can be long after the call. It rejects when `save` fails, or when that time is
   * unknown, and nothing of the batch has gone out then. Give the batch again: its alerts are kept, and those still
   * recent go out after the next save that works.
   */
  handle(inputs: readonly LiveAlertInput[], now: number): Promise<LiveAlertEngineOutcome>;
}

/** The record of an alert that was held back. Its own message can call the price current, so it gets another one. */
function expiredAlert(delivery: LiveAlertDelivery, channels: readonly Channel[], age: number, maxAge: number): LiveAlertExpiry {
  const ageSeconds = Number.isFinite(age) ? age : null;
  const message = "Not sent to " + channels.join(", ") + ". This alert is about " + delivery.mint + " at " + new Date(delivery.at * 1000).toISOString()
    + (ageSeconds === null ? ", and its age is unknown because the clock gave no time."
      : ", " + String(ageSeconds) + " seconds before its turn to go out. The limit is " + String(maxAge) + " seconds.");
  return { delivery: { ...delivery, message }, channels, ageSeconds };
}

/**
 * Live alerts, from observation to channel.
 *
 * An alert goes out only after the memory that knows about it is stored. So a replay after a restart cannot send
 * it again. The price is the other case: a crash between the save and the send loses the alert. Batches run
 * one after another, so an older memory never replaces a newer one.
 *
 * An alert goes out only while its event is recent by the limit that `alerts` has. A failed save or a slow channel can
 * hold it back for longer. Then it is listed as expired and is never sent, and its rule stays as if it had gone out.
 */
export function createLiveAlertEngine({
  alerts, channels, save, locale, clock = () => Math.floor(Date.now() / 1000),
}: LiveAlertEngineOptions): LiveAlertEngine {
  const { maxAgeSeconds: maxAge } = alerts;
  let unsent: readonly LiveAlertDelivery[] = [];
  let unsaved = false;
  let last: Promise<unknown> = Promise.resolve();

  const store = async (): Promise<void> => {
    if (!unsaved) return;
    await save(alerts.memory(), unsent);
    unsaved = false;
  };
  const run = async (inputs: readonly LiveAlertInput[], now: number): Promise<LiveAlertEngineOutcome> => {
    // While saving fails, take nothing new. Otherwise the kept alerts could grow without a bound.
    await store();
    const start = Math.max(now, clock());
    if (!Number.isSafeInteger(start)) throw new RangeError("now and the clock must be in Unix seconds");
    const steps: LiveAlertStep[] = [];
    for (const input of inputs) {
      const step = alerts.apply(input, start);
      steps.push(step);
      unsent = [...unsent, ...step.deliveries];
      unsaved ||= step.status === "evaluated";
    }
    await store();

    /** The age now, or NaN when the clock cannot tell. A clock that went back does not make an alert younger. */
    const ageOf = (at: number): number => {
      try { return Math.max(start, clock()) - at; } catch { return Number.NaN; }
    };
    const outcome: LiveAlertEngineOutcome = { steps, dispatched: [], expired: [], sent: 0, failed: 0 };
    const sending = unsent;
    unsent = [];
    for (const delivery of sending) {
      const { ruleId: id, mint, at } = delivery;
      const rule: AlertRule = { id, source: { kind: "token", mint }, channels: delivery.channels };
      let age = ageOf(at);
      if (!(age <= maxAge)) { // Also true for NaN.
        outcome.expired.push(expiredAlert(delivery, rule.channels, age, maxAge));
        continue;
      }
      const heldBack: DeliveryResult[] = [];
      // deliver() supplies the loop over the channels and its accounts. The record that goes out is this one.
      const adapters = channels.map((adapter): AlertChannel => {
        const { channel } = adapter;
        return { channel, async send() {
          // The channel before this one can have been slow. Once an alert is too old, it stays so for the rest of them.
          if (age <= maxAge) age = ageOf(at);
          if (age <= maxAge) return adapter.send(delivery);
          const held = { channel, ok: false, error: "expired" };
          heldBack.push(held);
          return held;
        } };
      });
      let result: DispatchOutcome;
      try {
        result = await deliver({ fire: true }, rule, { mint, quoteSize: 0n, at }, adapters, locale);
      } catch (error) {
        const asked = rule.channels.filter(channel => !heldBack.some(held => held.channel === channel));
        result = failedDispatch({ ...rule, channels: asked }, error);
      }
      const results = result.results.filter(entry => !heldBack.includes(entry));
      if (results.length > 0) outcome.dispatched.push({ delivery, results });
      if (heldBack.length > 0) outcome.expired.push(expiredAlert(delivery, heldBack.map(held => held.channel), age, maxAge));
      outcome.sent += result.sent;
      outcome.failed += results.length - result.sent;
    }
    return outcome;
  };

  return {
    handle(inputs, now) {
      const batch = [...inputs];
      const turn = last.then(() => run(batch, now));
      last = turn.catch(() => undefined);
      return turn;
    },
  };
}
