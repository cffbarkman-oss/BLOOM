import assert from "node:assert/strict";
import test from "node:test";
import { MarketAlertService, type MarketAlertCondition, type MarketAlertMetric, type MarketAlertObservation, type MarketAlertRuleInput } from "@bark/alerts";
import {
  MAX_CYCLE_BUCKETS, NotificationEngine, runMarketAlertCycle, type MarketAlertBucket, type MarketAlertCycle, type MarketAlertCycleInput,
  type MarketAlertObserver,
} from "../src/index.js";

const asset = { chain: "synthetic-chain", address: "synthetic-token" };
const other = { chain: "synthetic-chain", address: "other-token" };
const UNITS = { price: "quote:synthetic-quote-per-base-unit", volume: "base-units", holders: "holders", liquidity: "usd-observed" } as const;
const SOURCES = { price: "market-candles-finalized", volume: "market-candles-finalized", holders: "market-holders:synthetic",
  liquidity: "market-liquidity:synthetic" } as const;
const above = (threshold: string): MarketAlertCondition => ({ kind: "above", threshold });
const rule = (condition: MarketAlertCondition, metric: MarketAlertMetric = "price", of = asset): MarketAlertRuleInput =>
  ({ asset: of, metric, sourceId: SOURCES[metric], unit: UNITS[metric], intervalSeconds: 60, cooldownSeconds: 0, condition });
const key = (metric: MarketAlertMetric = "price", of = asset): string =>
  `${of.chain} ${of.address} ${metric} ${SOURCES[metric]} ${UNITS[metric]} 60`;

/** What a host's read model answers for one bucket. */
function answer(bucket: MarketAlertBucket, numerator: string | null): MarketAlertObservation {
  const { asset: { address, chain }, closedAt, metric } = bucket;
  return { ...bucket, value: numerator === null ? null : { numerator, denominator: "1" },
    sourceHref: metric === "price" || metric === "volume"
      ? `/v1/market/${address}/candles?chain=${chain}&interval=1m&commitment=finalized&from=${closedAt - 60}&to=${closedAt}`
      : `/market/projects/synthetic-project${metric === "holders" ? "/holders" : ""}` };
}
/** Close values by bucket end. A bucket that is not listed has no known value. */
type Closes = Readonly<Record<number, string | null>>;

function fixture(maxEntries = 100) {
  const alerts = new MarketAlertService({ synthetic: true });
  const notifications = new NotificationEngine({ synthetic: true, retentionSeconds: 100000, dedupeWindowSeconds: 0, maxEntries }, undefined, alerts);
  const asked: number[] = [];
  const watch = (owner: string, ...rules: readonly MarketAlertRuleInput[]) => {
    notifications.setPreference(owner, { category: "market-alert", channel: "in-app", enabled: true });
    return alerts.create(owner, { assets: [asset, other], rules });
  };
  const from = (closes: Closes): MarketAlertObserver => bucket => {
    asked.push(bucket.closedAt);
    return answer(bucket, closes[bucket.closedAt] ?? null);
  };
  const cycle = (now: number, price: MarketAlertObserver | undefined, more: Partial<MarketAlertCycleInput> = {}): MarketAlertCycle =>
    runMarketAlertCycle({ alerts, notifications, observers: { price }, ownerIds: ["user-a", "user-b"], now, ...more });
  const items = (owner: string, now: number): number => notifications.listInbox(owner, now).length;
  /** The buckets asked for since the last call. */
  const reads = (): readonly number[] => asked.splice(0);
  return { alerts, notifications, watch, from, cycle, items, reads };
}
const counts = ({ status, series, reads, failed, missing, late, unknown }: MarketAlertCycle) =>
  ({ status, series, reads, failed, missing, late, unknown });
const COMPLETE = { status: "complete", series: 1, reads: 1, failed: 0, missing: 0, late: 0, unknown: 0 };

test("one crossing gives one item to each of two owners with one read", () => {
  const { watch, from, cycle, items, reads, notifications } = fixture();
  watch("user-a", rule(above("10")));
  watch("user-b", rule(above("10")), rule(above("50")));
  const price = from({ 60: "9", 120: "11" });
  const first = cycle(60, price);
  assert.deepEqual(first.alerts, []);
  assert.deepEqual(reads(), [60]);
  const second = cycle(120, price, { previous: first });
  assert.deepEqual(reads(), [120]);
  assert.deepEqual(counts(second), COMPLETE);
  assert.deepEqual([items("user-a", 120), items("user-b", 120)], [1, 1]);
  assert.deepEqual(second.alerts.map(({ fire, value }) => [fire.ownerId, fire.observedAt, value]),
    [["user-a", 120, { numerator: "11", denominator: "1" }], ["user-b", 120, { numerator: "11", denominator: "1" }]]);
  // Beside the service's own firing, an alert has the observed value and nothing else.
  assert.deepEqual(second.alerts.map(alert => Object.keys(alert)), [["fire", "value"], ["fire", "value"]]);
  assert.equal(notifications.listInbox("user-a", 120)[0]!.href, second.alerts[0]!.fire.sourceHref);
});

test("the same bucket twice adds nothing", () => {
  const { watch, from, cycle, items, reads } = fixture();
  watch("user-a", rule(above("10")));
  const first = cycle(60, from({ 60: "9" }));
  const second = cycle(120, from({ 120: "11" }), { previous: first });
  assert.equal(second.alerts.length, 1);
  reads();
  // With the last report the bucket is not even read. Without it, a changed value alters nothing.
  const again = cycle(121, from({ 120: "12" }), { previous: second });
  assert.deepEqual(reads(), []);
  assert.deepEqual(counts(again), { ...COMPLETE, reads: 0 });
  const forgotten = cycle(122, from({ 120: "3" }));
  assert.deepEqual(reads(), [120]);
  assert.deepEqual([again.alerts, forgotten.alerts], [[], []]);
  assert.equal(items("user-a", 122), 1);
});

test("an open bucket is never read", () => {
  const { watch, from, cycle, items, reads } = fixture();
  watch("user-a", rule(above("10")));
  const price = from({ 60: "9", 120: "11" });
  const first = cycle(119, price);
  assert.deepEqual(reads(), [60]);
  // The bucket has ended, but the host's data is settled only up to 119.
  const waiting = cycle(150, price, { previous: first, closedThrough: 119 });
  assert.deepEqual(reads(), []);
  assert.equal(items("user-a", 150), 0);
  const settled = cycle(151, price, { previous: waiting, closedThrough: 120 });
  assert.deepEqual(reads(), [120]);
  assert.deepEqual(settled.alerts.map(({ fire }) => fire.observedAt), [120]);
  // Settled data that moves back never moves a mark back.
  const back = cycle(180, price, { previous: settled, closedThrough: 60 });
  assert.deepEqual([reads(), back.readThrough], [[], { [key()]: 120 }]);
  // Before the first bucket has closed there is nothing to read.
  assert.deepEqual(fixture().cycle(59, price).alerts, []);
  const young = fixture();
  young.watch("user-a", rule(above("10")));
  assert.deepEqual(counts(young.cycle(59, young.from({}))), { ...COMPLETE, reads: 0 });
  assert.deepEqual(young.reads(), []);
});

test("a stale rule fires once through the tick", () => {
  const { watch, from, cycle, items } = fixture();
  watch("user-a", rule({ kind: "stale", staleSeconds: 90 }));
  let last = cycle(60, from({ 60: "9" }));
  // No reading since 60, so the deadline is 150.
  last = cycle(149, from({}), { previous: last });
  assert.deepEqual(last.alerts, []);
  last = cycle(150, from({}), { previous: last });
  assert.deepEqual(last.alerts.map(({ fire, value }) => [fire.observedAt, value]), [[150, null]]);
  assert.match(last.alerts[0]!.fire.message, /stale/);
  for (const now of [151, 200, 400]) {
    last = cycle(now, from({}), { previous: last });
    assert.deepEqual(last.alerts, [], String(now));
  }
  assert.equal(items("user-a", 400), 1);
  // A cycle long after the deadline calls nothing stale when its own reading is fresh now.
  last = cycle(420, from({ 420: "9" }), { previous: last });
  last = cycle(600, from({ 600: "9" }), { previous: last });
  assert.deepEqual(last.alerts, []);
  last = cycle(700, from({}), { previous: last });
  assert.deepEqual(last.alerts.map(({ fire }) => fire.observedAt), [690]);
});

test("an observer that throws is counted and the others still run", () => {
  const { watch, from, cycle, items } = fixture();
  watch("user-a", rule(above("10"), "holders"), rule(above("10")), rule(above("10"), "volume"));
  const broken: MarketAlertObserver = () => { throw new Error("synthetic outage"); };
  const last = cycle(60, from({ 60: "9" }), { observers: { price: from({ 60: "9" }), holders: broken, volume: from({ 60: "9" }) } });
  assert.deepEqual(counts(last), { ...COMPLETE, status: "incomplete", series: 3, reads: 3, failed: 1 });
  // Now holders fail, and nobody serves the volume.
  const next = cycle(120, undefined, { previous: last, observers: { price: from({ 120: "11" }), holders: broken } });
  assert.deepEqual(counts(next), { ...COMPLETE, status: "incomplete", series: 3, reads: 2, failed: 1, missing: 1 });
  assert.equal(next.alerts.length, 1);
  assert.equal(items("user-a", 120), 1);
  // An observer without a source for the series is missing too, also when no bucket is due.
  const none = cycle(121, undefined, { previous: next, observers: { price: () => null, holders: () => null } });
  assert.deepEqual(counts(none), { ...COMPLETE, status: "incomplete", series: 3, reads: 1, missing: 2 });
});

test("null observations fire no price rule and are never zero", () => {
  const { watch, from, cycle, items } = fixture();
  watch("user-a", rule({ kind: "below", threshold: "5" }), rule(above("10")),
    rule({ kind: "percent-change", direction: "decrease", threshold: "10", windowSeconds: 60 }));
  let last = cycle(60, from({ 60: "9" }));
  // A zero here would cross below 5 and fall by all of the price.
  last = cycle(120, from({ 120: null }), { previous: last });
  assert.deepEqual(counts(last), { ...COMPLETE, unknown: 1 });
  assert.deepEqual(last.alerts, []);
  // From a zero, 11 would cross above 10.
  last = cycle(180, from({ 180: "11" }), { previous: last });
  assert.deepEqual(last.alerts, []);
  assert.deepEqual(counts(last), COMPLETE);
  assert.equal(items("user-a", 180), 0);
});

test("a deleted owner gets nothing", () => {
  const { alerts, watch, from, cycle, items, reads } = fixture();
  watch("user-a", rule(above("10")), rule(above("10"), "price", other));
  watch("user-b", rule(above("10")));
  const price = from({ 60: "9", 120: "11" });
  const first = cycle(60, price);
  assert.equal(first.series, 2);
  reads();
  alerts.privacyPort().tombstone("user-a");
  const second = cycle(120, price, { previous: first });
  // The series that only the deleted owner watched is not read any more.
  assert.deepEqual([second.series, reads()], [1, [120]]);
  assert.deepEqual(second.alerts.map(({ fire }) => fire.ownerId), ["user-b"]);
  assert.deepEqual([items("user-a", 120), items("user-b", 120)], [0, 1]);
  assert.deepEqual(Object.keys(second.readThrough), [key()]);
});

test("a late cycle reads every missed bucket in order", () => {
  const { watch, from, cycle, items, reads } = fixture();
  watch("user-a", rule(above("10")));
  const closes = { 60: "9", 120: "11", 180: "9", 240: "9" };
  const first = cycle(60, from(closes));
  reads();
  // The price crossed at 120 and was back below long before this cycle.
  const late = cycle(290, from(closes), { previous: JSON.parse(JSON.stringify(first)) as MarketAlertCycle });
  assert.deepEqual(reads(), [240, 120, 180]);
  assert.deepEqual(late.alerts.map(({ fire, value }) => [fire.observedAt, value?.numerator]), [[120, "11"]]);
  assert.deepEqual(counts(late), { ...COMPLETE, reads: 3 });
  assert.equal(items("user-a", 290), 1);
});

test("a failed read is tried again until a later one works", () => {
  const { watch, from, cycle, reads } = fixture();
  watch("user-a", rule(above("10")));
  const closes = { 60: "9", 120: "9", 180: "11", 240: "9", 300: "9", 360: "11" };
  let last = cycle(60, from(closes));
  const down: MarketAlertObserver = () => { throw new Error("synthetic outage"); };
  // One call per cycle during the outage, whatever the backlog. The mark stays.
  for (const now of [120, 180, 240]) {
    last = cycle(now, down, { previous: last });
    assert.deepEqual([last.failed, last.reads, last.status, last.readThrough], [1, 1, "incomplete", { [key()]: 60 }]);
  }
  reads();
  last = cycle(245, from(closes), { previous: last });
  assert.deepEqual(reads(), [240, 120, 180]);
  assert.deepEqual([last.status, last.alerts.map(({ fire }) => fire.observedAt)], ["complete", [180]]);
  // One bad bucket cannot hold up the series for ever. It is counted, and the next one is read.
  const good = from(closes);
  const gap = cycle(360, (bucket, now) => { if (bucket.closedAt === 300) throw new Error("bad bucket"); return good(bucket, now); }, { previous: last });
  assert.deepEqual([gap.failed, gap.status, gap.readThrough], [1, "incomplete", { [key()]: 360 }]);
  // Without the reading at 300 nobody knows when the price crossed.
  assert.deepEqual(gap.alerts, []);
  assert.equal(cycle(361, good, { previous: gap }).status, "complete");
});

test("a source that is absent for one bucket counts as missing", () => {
  const { watch, from, cycle } = fixture();
  watch("user-a", rule(above("10")));
  const good = from({ 60: "9", 120: "9", 180: "9", 240: "9" });
  const first = cycle(60, good);
  const gap = cycle(180, (bucket, now) => bucket.closedAt === 120 ? null : good(bucket, now), { previous: first });
  assert.deepEqual([gap.missing, gap.failed, gap.status, gap.readThrough], [1, 0, "incomplete", { [key()]: 180 }]);
});

test("a series that is too far behind reads the newest buckets and says so", () => {
  const { watch, from, cycle, reads } = fixture();
  watch("user-a", rule(above("10")));
  const first = cycle(60, from({ 60: "9" }));
  const full = cycle(60 + MAX_CYCLE_BUCKETS * 60, from({}), { previous: first });
  assert.deepEqual([full.reads, full.late, full.status], [MAX_CYCLE_BUCKETS, 0, "complete"]);
  reads();
  const now = 60 + (MAX_CYCLE_BUCKETS + 1) * 60;
  const late = cycle(now, from({}), { previous: { ...full, readThrough: first.readThrough } });
  assert.deepEqual(counts(late), { ...COMPLETE, status: "incomplete", reads: MAX_CYCLE_BUCKETS, late: 1, unknown: 1 });
  assert.equal(Math.min(...reads()), 180);
  assert.equal(cycle(now, from({}), { previous: late }).status, "complete");
});

test("a series that is new since the last cycle starts where that cycle ended", () => {
  const { watch, from, cycle, reads } = fixture();
  watch("user-a", rule(above("10")));
  const closes = { 60: "9", 120: "9", 180: "11", 240: "9" };
  const first = cycle(60, from(closes));
  watch("user-b", rule(above("10"), "price", other));
  reads();
  const next = cycle(240, from(closes), { previous: first });
  assert.deepEqual(reads(), [240, 120, 180, 240, 120, 180]);
  assert.deepEqual(next.alerts.map(({ fire }) => [fire.ownerId, fire.observedAt]), [["user-b", 180], ["user-a", 180]]);
  assert.deepEqual(next.readThrough, { [key("price", other)]: 240, [key()]: 240 });
});

test("an answer about anything but the bucket asked for is a failed read", () => {
  const { watch, from, cycle, items } = fixture();
  watch("user-a", rule(above("10")));
  let last = cycle(60, from({ 60: "9" }));
  const changes: readonly ((good: MarketAlertObservation) => unknown)[] = [
    good => ({ ...good, asset: other }), good => ({ ...good, asset: { ...asset, chain: "other-chain" } }),
    good => answer({ ...good, closedAt: 60 }, "11"), good => ({ ...good, metric: "volume" }), good => ({ ...good, unit: "quote:other-per-base-unit" }),
    good => ({ ...good, sourceId: "market-candles-confirmed" }), good => ({ ...good, intervalSeconds: 1 }), good => ({ ...good, synthetic: false }),
    good => ({ ...good, extra: true }), good => ({ ...good, sourceHref: "https://untrusted.invalid" }),
    good => ({ ...good, value: { numerator: "0", denominator: "1" } }), good => ({ ...good, value: { numerator: 11, denominator: 1 } }),
    good => ({ ...good, value: 11 }), good => ({ ...good, value: undefined }), good => Object.defineProperty({ ...good }, "value", { enumerable: true, get: () => good.value }),
    good => Promise.resolve(good), () => undefined, () => 11,
    // Refused for its link. It must not count as a reading without a value.
    good => ({ ...good, value: null, sourceHref: "" }),
  ];
  for (const [position, change] of changes.entries()) {
    last = cycle(120, bucket => change(answer(bucket, "11")) as MarketAlertObservation, { previous: last });
    assert.deepEqual(counts(last), { ...COMPLETE, status: "incomplete", failed: 1 }, String(position));
    assert.deepEqual([last.alerts, last.readThrough], [[], { [key()]: 60 }], String(position));
  }
  // None of them has sealed the bucket, so the true reading still counts.
  assert.equal(cycle(120, from({ 120: "11" }), { previous: last }).alerts.length, 1);
  assert.equal(items("user-a", 120), 1);
});

test("an older reading never passes for the bucket asked for", () => {
  const { watch, cycle } = fixture();
  watch("user-a", rule(above("10"), "liquidity"));
  // The link of a liquidity reading has no time in it, so only closedAt tells them apart.
  const first = cycle(60, undefined, { observers: { liquidity: bucket => answer(bucket, "9") } });
  assert.deepEqual(first.readThrough, { [key("liquidity")]: 60 });
  const old = cycle(120, undefined, { previous: first, observers: { liquidity: bucket => answer({ ...bucket, closedAt: 60 }, "11") } });
  assert.deepEqual([old.failed, old.status, old.alerts, old.readThrough], [1, "incomplete", [], first.readThrough]);
});

test("a refused newest bucket leaves the mark at the last bucket that was read", () => {
  const { watch, from, cycle } = fixture();
  watch("user-a", rule(above("10")));
  const first = cycle(60, from({ 60: "9" }));
  // The service refuses a price of zero.
  const refused = cycle(240, from({ 120: "9", 180: "9", 240: "0" }), { previous: first });
  assert.deepEqual([refused.failed, refused.status, refused.readThrough], [1, "incomplete", { [key()]: 180 }]);
  const next = cycle(241, from({ 240: "11" }), { previous: refused });
  assert.deepEqual([next.status, next.alerts.map(({ fire }) => fire.observedAt)], ["complete", [240]]);
});

test("the same rule in two watchlists gives one item, another threshold its own", () => {
  const { watch, from, cycle, items } = fixture();
  const stale = rule({ kind: "stale", staleSeconds: 60 });
  watch("user-a", rule(above("10")), stale);
  watch("user-a", rule(above("10")), stale);
  watch("user-b", rule(above("10")), rule(above("10.5")));
  const first = cycle(60, from({ 60: "9" }));
  const second = cycle(120, from({ 120: "11" }), { previous: first });
  assert.deepEqual(second.alerts.map(({ fire }) => fire.ownerId), ["user-a", "user-b", "user-b"]);
  assert.deepEqual([items("user-a", 120), items("user-b", 120)], [1, 2]);
  assert.equal(cycle(180, from({}), { previous: second }).alerts.length, 1);
  assert.equal(items("user-a", 180), 2);
});

test("an alert that the full engine refuses is kept and delivered once later", () => {
  const { alerts, notifications, watch, from, cycle, items } = fixture(2);
  watch("user-a", rule(above("10")));
  watch("user-b", rule(above("10")));
  const launch = (eventId: string, observedAt: number, now: number): void => {
    notifications.ingest({ synthetic: true, kind: "launch", eventId, subjectId: "synthetic-project", observedAt, recipientIds: ["user-c"] }, now);
  };
  // Two old events fill the engine. They expire at 100130.
  launch("old-1", 130, 100000);
  launch("old-2", 130, 100000);
  const price = from({ 99960: "9", 100020: "11" });
  const first = cycle(100000, price);
  const refused = cycle(100020, price, { previous: first });
  assert.deepEqual([refused.status, refused.failed, refused.alerts.length], ["incomplete", 0, 2]);
  assert.deepEqual(refused.undelivered, refused.alerts.map(({ fire }) => fire));
  assert.equal(items("user-a", 100020), 0);
  const still = cycle(100021, price, { previous: refused });
  assert.deepEqual([still.status, still.alerts, still.undelivered.length], ["incomplete", [], 2]);
  // By now there is room, but user-b is deleted. A forged entry finds no alert of the service.
  alerts.privacyPort().tombstone("user-b");
  const stored = JSON.parse(JSON.stringify(still)) as MarketAlertCycle;
  const forged = [null, 7, {}, { ...still.undelivered[0]!, ownerId: "user-c" }, { ...still.undelivered[0]!, observedAt: 100021 }];
  const delivered = cycle(100130, price, { previous: { ...stored, undelivered: [...stored.undelivered, ...forged as unknown as typeof stored.undelivered] } });
  assert.deepEqual([delivered.undelivered, items("user-a", 100130), items("user-b", 100130)], [[], 1, 0]);
  cycle(100131, price, { previous: still });
  assert.equal(items("user-a", 100131), 1);
});

test("an engine without the alert service leaves every alert undelivered", () => {
  const { watch, from, cycle } = fixture();
  watch("user-a", rule(above("10")));
  const notifications = new NotificationEngine({ synthetic: true, retentionSeconds: 600, dedupeWindowSeconds: 0, maxEntries: 100 });
  const first = cycle(60, from({ 60: "9" }), { notifications });
  const second = cycle(120, from({ 120: "11" }), { notifications, previous: first });
  assert.deepEqual([second.status, second.undelivered.length], ["incomplete", 1]);
});

test("invalid input throws before anything is read", () => {
  const { alerts, notifications, watch, from, cycle, reads } = fixture();
  watch("user-a", rule(above("10")));
  const price = from({ 60: "9", 120: "9" });
  const first = cycle(119, price);
  reads();
  const bad: readonly (readonly [string, object, RegExp])[] = [
    ["owner", { ownerIds: ["user-a", "bad id"] }, /market alert/], ["owners", { ownerIds: "user-a" }, /owners/],
    ["foreign service", { alerts: { list: () => [] } }, /services/], ["foreign engine", { notifications: {} }, /services/],
    ["observer", { observers: { price: 7 } }, /observers/], ["no observers", { observers: null }, /observers/],
    ["unknown metric", { observers: { prices: price } }, /observers/],
    ["observer getter", { observers: { get price() { return price; } } }, /observers/],
    ["fractional clock", { now: 120.5 }, /clock/], ["clock moved back", { now: 118 }, /clock/],
    ["settled in the future", { closedThrough: 121 }, /clock/], ["settled unknown", { closedThrough: null }, /clock/],
    ["report from the future", { previous: { ...first, closedThrough: 121 } }, /previous/],
    ["report without marks", { previous: { ...first, readThrough: null } }, /previous/],
    ["report without alerts", { previous: { ...first, undelivered: null } }, /previous/],
    ...[61, -60, 180, "60", null, undefined].map(mark =>
      [`mark ${mark}`, { previous: { ...first, readThrough: { [key()]: mark } } }, /previous/] as const),
  ];
  for (const [name, change, message] of bad) {
    assert.throws(() => runMarketAlertCycle({ alerts, notifications, observers: { price }, ownerIds: ["user-a"], now: 120, ...change } as MarketAlertCycleInput),
      message, name);
    assert.deepEqual(reads(), [], name);
  }
  assert.equal(cycle(120, price, { previous: first }).status, "complete");
});

test("an error that no reading caused ends the cycle", () => {
  const { alerts, watch, from, cycle } = fixture();
  watch("user-a", rule(above("10")));
  // For example a withdrawn approval. It must not pass for a broken observer.
  alerts.ingest = () => { throw new Error("synthetic approval withdrawn"); };
  assert.throws(() => cycle(60, from({ 60: "9" })), /approval withdrawn/);
});
