import assert from "node:assert/strict";
import { test } from "node:test";
import { type ProductAnalyticsRecord, type ProductEvent } from "../src/product-events.js";
import {
  NO_TARGET_SET, PRODUCT_ANALYTICS_METRICS, countProductAnalyticsMetrics,
  type ProductAnalyticsMetricSource, type ProductAnalyticsWindow,
} from "../src/product-metrics.js";

const WINDOW = Object.freeze({
  startHour: "2026-12-05T09:00:00.000Z",
  endHour: "2026-12-05T11:00:00.000Z",
});

function record(event: ProductEvent, hour: string = WINDOW.startHour): ProductAnalyticsRecord {
  return { synthetic: true, schemaVersion: 1, hour, ...event };
}
function source(records: readonly unknown[], completeWindow: ProductAnalyticsWindow | null = WINDOW): ProductAnalyticsMetricSource {
  return { synthetic: true, records, completeWindow };
}

test("product metric definitions enumerate the closed observation vocabulary, each with no target set", () => {
  const definitions = PRODUCT_ANALYTICS_METRICS;
  assert.equal(NO_TARGET_SET, "no target set");
  assert.ok(!JSON.stringify(definitions).includes("TODO"));
  assert.deepEqual(definitions.map(metric => metric.name), [
    "page_view.home", "page_view.launch", "page_view.market", "page_view.claims", "page_view.support",
    "screen_view.home", "screen_view.launch", "screen_view.market", "screen_view.claims", "screen_view.support",
    "launch.started", "launch.details_viewed", "launch.review_viewed",
    "trade_intent.started", "trade_intent.review_viewed", "claim_view", "support.opened", "support.request_started",
  ]);
  assert.equal(new Set(definitions.map(metric => metric.name)).size, definitions.length);
  assert.ok(Object.isFrozen(definitions));
  for (const metric of definitions) {
    assert.equal(metric.target, "no target set");
    assert.deepEqual(Object.keys(metric), ["name", "denominator", "window", "source", "target"]);
    assert.equal(metric.denominator, "accepted_product_events");
    assert.equal(metric.window, "explicit_utc_hour_half_open");
    assert.ok(Object.isFrozen(metric));
    assert.ok(Object.isFrozen(metric.source));
  }
  const observed = countProductAnalyticsMetrics(source(definitions.map(metric => record(metric.source))), WINDOW);
  assert.ok(observed);
  assert.equal(observed.denominatorCount, definitions.length);
  assert.deepEqual(observed.counts, definitions.map(metric => ({ name: metric.name, count: 1 })));
});

test("product counts use a half-open UTC window and count observations rather than unique users or conversions", () => {
  const walletHash = "wallet:v1:" + "d".repeat(64);
  const duplicate: ProductAnalyticsRecord = { ...record({ kind: "launch", step: "started" }), walletHash };
  const observed = countProductAnalyticsMetrics(source([
    record({ kind: "support", step: "opened" }, "2026-12-05T08:00:00.000Z"),
    duplicate,
    duplicate,
    record({ kind: "launch", step: "review_viewed" }, "2026-12-05T10:00:00.000Z"),
    record({ kind: "claim_view" }, "2026-12-05T10:00:00.000Z"),
    record({ kind: "claim_view" }, WINDOW.endHour),
  ]), WINDOW);
  assert.ok(observed);
  assert.deepEqual(observed.window, WINDOW);
  assert.equal(observed.denominatorCount, 4);
  assert.deepEqual(observed.counts.filter(metric => metric.count !== 0), [
    { name: "launch.started", count: 2 },
    { name: "launch.review_viewed", count: 1 },
    { name: "claim_view", count: 1 },
  ]);
  assert.equal(observed.counts.reduce((total, metric) => total + metric.count, 0), observed.denominatorCount);
  assert.ok(!JSON.stringify(observed).includes(walletHash));
  assert.deepEqual(Object.keys(observed).sort(), ["counts", "denominatorCount", "window"]);
  assert.ok(Object.isFrozen(observed) && Object.isFrozen(observed.window) && Object.isFrozen(observed.counts));
  assert.ok(observed.counts.every(metric => Object.isFrozen(metric)));
});

test("product metrics distinguish a known empty complete synthetic selection from missing or partial coverage", () => {
  const empty = countProductAnalyticsMetrics(source([]), WINDOW);
  assert.ok(empty);
  assert.equal(empty.denominatorCount, 0);
  assert.ok(empty.counts.every(metric => metric.count === 0));
  assert.equal(countProductAnalyticsMetrics(null, WINDOW), null);
  assert.equal(countProductAnalyticsMetrics(source([], null), WINDOW), null);
  assert.equal(countProductAnalyticsMetrics(source([], {
    startHour: "2026-12-05T10:00:00.000Z", endHour: WINDOW.endHour,
  }), WINDOW), null);
  assert.equal(countProductAnalyticsMetrics(source([], {
    startHour: WINDOW.startHour, endHour: "2026-12-05T10:00:00.000Z",
  }), WINDOW), null);
  assert.ok(countProductAnalyticsMetrics(source([], {
    startHour: "2026-12-05T08:00:00.000Z", endHour: "2026-12-05T12:00:00.000Z",
  }), WINDOW));
});

test("product metrics refuse invalid or non-canonical windows instead of normalizing them", () => {
  const invalid: readonly unknown[] = [
    null,
    {},
    { ...WINDOW, startHour: WINDOW.endHour },
    { ...WINDOW, endHour: "2026-12-05T08:00:00.000Z" },
    { ...WINDOW, startHour: "2026-12-05T09:00:00Z" },
    { ...WINDOW, startHour: "2026-12-05T09:10:00.000Z" },
    { ...WINDOW, startHour: "2026-12-05T09:00:00.000+00:00" },
    { ...WINDOW, startHour: "2026-02-30T09:00:00.000Z" },
    { ...WINDOW, extra: "synthetic unexpected field" },
  ];
  for (const bounds of invalid) {
    assert.equal(countProductAnalyticsMetrics(source([]), bounds as ProductAnalyticsWindow), null);
    assert.equal(countProductAnalyticsMetrics(source([], bounds as ProductAnalyticsWindow), WINDOW), null);
  }
});

test("one corrupt, unqualified or extended product event withholds the whole metric selection", () => {
  const valid = record({ kind: "claim_view" });
  for (const invalid of [
    null,
    { ...valid, schemaVersion: 2 },
    { ...valid, synthetic: false },
    { ...valid, walletAddress: "1".repeat(32) },
    { ...valid, amount: 1n },
    { ...valid, kind: "unknown" },
    { ...valid, hour: "2026-12-05T06:00:00.000Z", page: "something invalid outside requested window" },
  ]) {
    assert.equal(countProductAnalyticsMetrics(source([valid, invalid]), WINDOW), null);
  }
  assert.equal(countProductAnalyticsMetrics({
    ...source([]), synthetic: false,
  } as unknown as ProductAnalyticsMetricSource, WINDOW), null);
});

test("product aggregation rejects opaque, accessor-bearing or sparse selections without invoking user code", () => {
  const valid = record({ kind: "claim_view" });
  let called = false;
  const getter = () => { called = true; throw new Error("synthetic accessor"); };
  const invalidRows: unknown[] = [
    Array(3),
    Object.defineProperty([valid], "0", { get: getter }),
    Object.assign([valid], { extra: true }),
    Object.defineProperty([valid], "0", { enumerable: false }),
    Object.defineProperty({ ...valid }, "kind", { get: getter }),
    new Proxy([valid], { ownKeys: getter }),
  ];
  const revoked = Proxy.revocable([], {});
  revoked.revoke();
  invalidRows.push(revoked.proxy);
  for (const records of invalidRows) {
    assert.equal(countProductAnalyticsMetrics(source(records as readonly unknown[]), WINDOW), null);
  }
  assert.equal(countProductAnalyticsMetrics(Object.defineProperty(source([]), "records", { get: getter }), WINDOW), null);
  assert.equal(countProductAnalyticsMetrics(source([]), Object.defineProperty({ ...WINDOW }, "startHour", { get: getter })), null);
  assert.equal(called, false);
});
