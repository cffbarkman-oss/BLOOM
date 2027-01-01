/** One pass of the market alert loop: read each closed bucket once, let
 * MarketAlertService judge the readings, and hand every alert to the
 * NotificationEngine. Both services keep their own data. This module keeps
 * nothing. So the host passes the last report to the next cycle.
 * It has no timer, no network access and no price of its own. */
import {
  MarketAlertInputError, MarketAlertService, type MarketAlertFire, type MarketAlertMetric, type MarketAlertObservation,
  type MarketAlertRatio, type MarketAlertRuleInput,
} from "@bark/alerts";
import { NotificationEngine } from "./engine.js";
import { boundedInteger, isNotificationTime, listValues, record } from "./preferences.js";

/** One closed bucket of one series. `closedAt` is its end, which is exclusive. */
export type MarketAlertBucket = Omit<MarketAlertObservation, "value" | "sourceHref">;

/** Answers for exactly the bucket it is asked about, from data that the host already
 * holds. MarketService.alertObservation has this form. `value: null` says that the
 * bucket has no known value. A null answer says that there is no source for it. */
export type MarketAlertObserver = (bucket: MarketAlertBucket, now: number) => MarketAlertObservation | null;

/** One alert: the observed value and its time, `fire.observedAt`. A stale rule fires
 * because a value did not come. Its value is null and its time is the missed deadline. */
export interface MarketCycleAlert {
  readonly fire: MarketAlertFire;
  readonly value: MarketAlertRatio | null;
}

/** What one cycle did. It names owners, so it is for the host only. */
export interface MarketAlertCycle {
  readonly synthetic: true;
  readonly at: number;
  /** Buckets that end later counted as open. */
  readonly closedThrough: number;
  /** "complete" only if every due bucket was read and every alert was handed over. */
  readonly status: "complete" | "incomplete";
  /** Distinct series that the owners' rules need. Rules on the same series share its reads. */
  readonly series: number;
  /** Buckets asked for. */
  readonly reads: number;
  /** Series with a failed read: the observer threw, or its answer was not a valid one for that bucket. */
  readonly failed: number;
  /** Series without a failed read that have no observer, or whose observer has no source for them. */
  readonly missing: number;
  /** Other series that were too far behind. Their oldest buckets were left out for good. */
  readonly late: number;
  /** Series whose last reading in this cycle has no known value. This is neither zero nor a failure. */
  readonly unknown: number;
  /** What fired in this cycle, once per owner and crossing. */
  readonly alerts: readonly MarketCycleAlert[];
  /** Alerts that the notification engine did not take. The next cycle offers them again. */
  readonly undelivered: readonly MarketAlertFire[];
  /** The end of the last bucket read, by series. The next cycle goes on from there. */
  readonly readThrough: Readonly<Record<string, number>>;
}

export interface MarketAlertCycleInput {
  readonly alerts: MarketAlertService;
  /** Must be bound to the same `alerts`. */
  readonly notifications: NotificationEngine;
  /** One observer per metric. A metric without one is counted as missing. */
  readonly observers: Readonly<Partial<Record<MarketAlertMetric, MarketAlertObserver>>>;
  /** Every owner with a watchlist. The service cannot list them itself. */
  readonly ownerIds: readonly string[];
  readonly now: number;
  /** How far the host's data is settled, for example the last finalized block time.
   * Without it a bucket counts as settled when it ends. The first reading of a
   * bucket is final. A host whose data arrives late must therefore set this. */
  readonly closedThrough?: number;
  /** The last report, also one that was stored as JSON. Without it a cycle reads only the newest closed buckets. */
  readonly previous?: Pick<MarketAlertCycle, "closedThrough" | "undelivered" | "readThrough"> | null;
}

/** How many buckets of one series a cycle reads at most, the newest ones. */
export const MAX_CYCLE_BUCKETS = 120;
const METRICS = ["price", "volume", "holders", "liquidity"] as const;

type Series = Pick<MarketAlertRuleInput, "asset" | "metric" | "sourceId" | "unit" | "intervalSeconds">;
/** Unambiguous, since the alert service admits no blank in any of these fields. */
function seriesKey({ asset, metric, sourceId, unit, intervalSeconds }: Series): string {
  return [asset.chain, asset.address, metric, sourceId, unit, intervalSeconds].join(" ");
}

function invalid(what: string): never { throw new Error(`Invalid market alert cycle ${what}`); }

/** The answer as an observation of this very bucket, each field read once. Null
 * if it is about anything else. The alert service checks the value and the link. */
function observationFor(bucket: MarketAlertBucket, answer: unknown): MarketAlertObservation | null {
  const given = record(answer, ["synthetic", "asset", "metric", "sourceId", "unit", "intervalSeconds", "closedAt", "value", "sourceHref"]);
  const asset = record(given?.asset, ["chain", "address"]);
  if (!given || !asset || given.synthetic !== true || asset.chain !== bucket.asset.chain || asset.address !== bucket.asset.address ||
    given.metric !== bucket.metric || given.sourceId !== bucket.sourceId || given.unit !== bucket.unit ||
    given.intervalSeconds !== bucket.intervalSeconds || given.closedAt !== bucket.closedAt) return null;
  const value = given.value === null ? null : record(given.value, ["numerator", "denominator"]);
  if (value === undefined) return null;
  return { ...bucket, value: value && Object.freeze({ ...value }) as unknown as MarketAlertRatio, sourceHref: given.sourceHref as string };
}

/** Ask for one bucket. No rule sees the answer yet. */
function ask(observe: MarketAlertObserver, bucket: MarketAlertBucket, now: number): MarketAlertObservation | "failed" | "missing" {
  try {
    const answer: unknown = observe(bucket, now);
    return answer === null ? "missing" : observationFor(bucket, answer) ?? "failed";
  } catch { return "failed"; }
}

/** Let the rules judge one reading. Null if the service refuses it. Then no rule has changed. */
function judge(alerts: MarketAlertService, observation: MarketAlertObservation, now: number): readonly MarketAlertFire[] | null {
  try { return alerts.ingest(observation, now); }
  catch (error) {
    if (error instanceof MarketAlertInputError) return null;
    throw error;
  }
}

/** An owner may have the same rule in two watchlists. That is still one crossing. */
function oncePerCrossing(alerts: MarketAlertService, fires: readonly MarketAlertFire[]): readonly MarketAlertFire[] {
  const crossings = fires.map(({ ownerId, watchlistId, ruleId, observedAt }) => {
    const rule = alerts.get(ownerId, watchlistId)?.rules.find(({ id }) => id === ruleId);
    return rule ? [ownerId, observedAt, seriesKey(rule), ...Object.values(rule.condition)].join(" ") : ruleId;
  });
  return fires.filter((_, position) => crossings.indexOf(crossings[position]!) === position);
}

/** Run one cycle. Invalid input throws before anything is read.
 * A series goes on after the last bucket that was read, in order. So a late cycle
 * misses no crossing, and a failed read is tried again until a later bucket of
 * that series is read. Reading a bucket twice changes nothing.
 * The newest bucket is asked for first. A source that is down or absent then
 * costs one call, and its older buckets wait for the next cycle. */
export function runMarketAlertCycle(input: MarketAlertCycleInput): MarketAlertCycle {
  const { alerts, notifications, now, closedThrough = now, previous } = input;
  if (!(alerts instanceof MarketAlertService) || !(notifications instanceof NotificationEngine)) invalid("services");
  if (!isNotificationTime(now) || !boundedInteger(closedThrough, 0, now)) invalid("clock");
  const observers = record(input.observers, METRICS);
  if (!observers || Object.values(observers).some(observer => observer !== undefined && typeof observer !== "function")) invalid("observers");
  const owners = listValues(input.ownerIds) ?? invalid("owners");
  const last = previous ? { closedThrough: previous.closedThrough, undelivered: listValues(previous.undelivered), readThrough: previous.readThrough } : null;
  if (last && (!boundedInteger(last.closedThrough, 0, now) || !last.undelivered || typeof last.readThrough !== "object" || !last.readThrough)) {
    invalid("previous report");
  }
  const lastEnd = (time: number, interval: number): number => time - time % interval;
  const startOf = ({ intervalSeconds }: Series, key: string): number => {
    // A series that is new since the last cycle starts there. A first cycle starts with the newest bucket.
    if (!last) return Math.max(0, lastEnd(closedThrough, intervalSeconds) - intervalSeconds);
    const mark = Object.getOwnPropertyDescriptor(last.readThrough, key);
    if (!mark) return lastEnd(last.closedThrough, intervalSeconds);
    const through: unknown = mark.value;
    // A damaged mark must not skip buckets in silence.
    return boundedInteger(through, 0, now) && through % intervalSeconds === 0 ? through : invalid("previous report");
  };

  // The service refuses a bad owner ID. For a deleted owner it has no lists.
  const wanted = owners.flatMap(ownerId => alerts.list(ownerId as string)).flatMap(list => list.rules)
    .map(rule => ({ key: seriesKey(rule), rule })).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    .filter(({ key }, position, sorted) => key !== sorted[position - 1]?.key)
    .map(({ key, rule }) => ({ key, rule, start: startOf(rule, key) }));
  // This also refuses a clock that runs backwards.
  notifications.prune(now);

  const fired: MarketCycleAlert[] = [];
  const undelivered: MarketAlertFire[] = [];
  const deliver = (fire: MarketAlertFire): void => {
    try {
      // An engine that is not bound to this alert service would drop the alert in silence.
      if (notifications.marketAlertOccurrence(fire.ownerId, fire.ruleId, fire.observedAt, fire.eventId)) {
        notifications.ingestMarketAlert(fire, now);
        return;
      }
    } catch { /* The engine is full and stored nothing. */ }
    undelivered.push(fire);
  };
  const announce = (fires: readonly MarketAlertFire[], value: MarketAlertRatio | null): void => {
    for (const fire of oncePerCrossing(alerts, fires)) {
      fired.push(Object.freeze({ fire, value }));
      deliver(fire);
    }
  };
  for (const waiting of last?.undelivered ?? []) {
    // Only the service's own current alert goes out. A deleted rule or owner has none.
    const { ownerId, ruleId, observedAt, eventId } = (waiting ?? {}) as MarketAlertFire;
    const fire = alerts.getOccurrence(ownerId, ruleId, observedAt, eventId);
    if (fire) deliver(fire);
  }

  let reads = 0, failed = 0, missing = 0, late = 0, unknown = 0;
  const readThrough = wanted.map(({ key, rule, start }): readonly [string, number] => {
    const { asset, metric, sourceId, unit, intervalSeconds } = rule;
    const newest = lastEnd(closedThrough, intervalSeconds);
    const observe = observers[metric] as MarketAlertObserver | undefined;
    if (!observe) missing++;
    if (!observe || newest <= start) return [key, start];
    const read = (closedAt: number): ReturnType<typeof ask> => {
      reads++;
      return ask(observe, Object.freeze({ synthetic: true, asset, metric, sourceId, unit, intervalSeconds, closedAt }), now);
    };
    const head = read(newest);
    if (typeof head === "string") {
      if (head === "failed") failed++;
      else missing++;
      return [key, start];
    }
    const first = Math.max(start + intervalSeconds, newest - (MAX_CYCLE_BUCKETS - 1) * intervalSeconds);
    let through = start, value: MarketAlertRatio | null | undefined, anyFailed = false, anyMissing = false;
    for (let closedAt = first; closedAt <= newest; closedAt += intervalSeconds) {
      const reading = closedAt === newest ? head : read(closedAt);
      const fires = typeof reading === "string" ? null : judge(alerts, reading, now);
      if (typeof reading === "string" || !fires) {
        if (reading === "missing") anyMissing = true;
        else anyFailed = true;
        continue;
      }
      through = closedAt;
      value = reading.value;
      announce(fires, value);
    }
    if (anyFailed) failed++;
    else if (anyMissing) missing++;
    else if (first > start + intervalSeconds) late++;
    if (value === null) unknown++;
    return [key, through];
  });
  // After the readings, so data that has just come in is not called stale.
  announce(alerts.tick(now), null);

  return Object.freeze({
    synthetic: true, at: now, closedThrough,
    status: failed + missing + late + undelivered.length === 0 ? "complete" : "incomplete",
    series: wanted.length, reads, failed, missing, late, unknown, alerts: Object.freeze(fired),
    undelivered: Object.freeze(undelivered), readThrough: Object.freeze(Object.fromEntries(readThrough)),
  });
}
