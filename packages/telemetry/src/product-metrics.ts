import { isProxy } from "node:util/types";
import { type ProductEvent, isProductAnalyticsHour, validateProductAnalyticsRecord } from "./product-events.js";

/**
 * Candidate observation counts, NOT a launch scorecard. The denominator is
 * the number of accepted synthetic event records in the same source/window,
 * not the number of people, sessions, eligible users or exposures.
 */
type MetricSource = ProductEvent;

function metricName(source: MetricSource): string {
  switch (source.kind) {
    case "page_view": return "page_view." + source.page;
    case "screen_view": return "screen_view." + source.screen;
    case "claim_view": return "claim_view";
    case "launch":
    case "trade_intent":
    case "support": return source.kind + "." + source.step;
  }
}

/** O6 (9 Dec 2026): targets wait for the first alpha cohort's real numbers. */
export const NO_TARGET_SET = "no target set";

export interface ProductAnalyticsMetricDefinition {
  readonly name: string;
  readonly denominator: "accepted_product_events";
  readonly window: "explicit_utc_hour_half_open";
  /** Closed selector over accepted product analytics records; no derived joins. */
  readonly source: Readonly<MetricSource>;
  readonly target: typeof NO_TARGET_SET;
}

const sources: readonly MetricSource[] = [
  { kind: "page_view", page: "home" },
  { kind: "page_view", page: "launch" },
  { kind: "page_view", page: "market" },
  { kind: "page_view", page: "claims" },
  { kind: "page_view", page: "support" },
  { kind: "screen_view", screen: "home" },
  { kind: "screen_view", screen: "launch" },
  { kind: "screen_view", screen: "market" },
  { kind: "screen_view", screen: "claims" },
  { kind: "screen_view", screen: "support" },
  { kind: "launch", step: "started" },
  { kind: "launch", step: "details_viewed" },
  { kind: "launch", step: "review_viewed" },
  { kind: "trade_intent", step: "started" },
  { kind: "trade_intent", step: "review_viewed" },
  { kind: "claim_view" },
  { kind: "support", step: "opened" },
  { kind: "support", step: "request_started" },
];

/** Q11 is answered, but O6 sets no goal, benchmark, threshold or conversion ratio. */
export const PRODUCT_ANALYTICS_METRICS: readonly ProductAnalyticsMetricDefinition[] = Object.freeze(sources.map(source =>
  Object.freeze({
    name: metricName(source),
    denominator: "accepted_product_events",
    window: "explicit_utc_hour_half_open",
    source: Object.freeze(source),
    target: NO_TARGET_SET,
  } as const)));

export interface ProductAnalyticsWindow {
  /** Canonical UTC hour; included. */
  readonly startHour: string;
  /** Canonical UTC hour; excluded. */
  readonly endHour: string;
}

/** Trusted local source selection. A coverage assertion means this selection
 * contains all accepted records from the source for that interval. It does
 * NOT prove complete product instrumentation, durable delivery or activity
 * from users who did not consent. If coverage cannot be attested, use null.
 */
export interface ProductAnalyticsMetricSource {
  readonly synthetic: true;
  readonly records: readonly unknown[];
  readonly completeWindow: ProductAnalyticsWindow | null;
}

export interface ProductAnalyticsCounts {
  readonly window: ProductAnalyticsWindow;
  readonly denominatorCount: number;
  readonly counts: readonly Readonly<{ name: string; count: number }>[];
}

function plainFields(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || isProxy(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.length !== keys.length || !ownKeys.every(key => typeof key === "string" && keys.includes(key))) return null;
  const fields: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) return null;
    fields[key] = descriptor.value;
  }
  return fields;
}

function parseWindow(value: unknown): ProductAnalyticsWindow | null {
  const bounds = plainFields(value, ["startHour", "endHour"]);
  if (!bounds || !isProductAnalyticsHour(bounds.startHour) || !isProductAnalyticsHour(bounds.endHour) ||
      bounds.startHour >= bounds.endHour) return null;
  return Object.freeze({ startHour: bounds.startHour, endHour: bounds.endHour });
}

/**
 * Report absolute event counts for a caller-selected [startHour, endHour).
 * Each accepted row is an observation, including repeats. Never deduplicate
 * or link wallets/users, and never emit a ratio or financial measure. An
 * observed empty selection gives zero counts ONLY with explicit full coverage;
 * malformed, unavailable or incomplete inputs yield null, not zeros.
 */
export function countProductAnalyticsMetrics(
  source: ProductAnalyticsMetricSource | null,
  window: ProductAnalyticsWindow,
): ProductAnalyticsCounts | null {
  const bounds = parseWindow(window);
  const snapshot = plainFields(source, ["synthetic", "records", "completeWindow"]);
  if (!bounds || !snapshot || snapshot.synthetic !== true) return null;
  const coverage = parseWindow(snapshot.completeWindow);
  if (!coverage || coverage.startHour > bounds.startHour || coverage.endHour < bounds.endHour) return null;
  const rows = snapshot.records;
  if (isProxy(rows) || !Array.isArray(rows) || Object.getPrototypeOf(rows) !== Array.prototype ||
      Reflect.ownKeys(rows).length !== rows.length + 1) return null;

  const counts = PRODUCT_ANALYTICS_METRICS.map(() => 0);
  let denominatorCount = 0;
  for (let i = 0; i < rows.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(rows, String(i));
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) return null;
    const row = validateProductAnalyticsRecord(descriptor.value);
    if (!row) return null;
    if (row.hour < bounds.startHour || row.hour >= bounds.endHour) continue;
    const name = metricName(row);
    const index = PRODUCT_ANALYTICS_METRICS.findIndex(metric => metric.name === name);
    if (index < 0) return null;
    counts[index]! += 1;
    denominatorCount += 1;
  }
  return Object.freeze({
    window: bounds,
    denominatorCount,
    counts: Object.freeze(PRODUCT_ANALYTICS_METRICS.map((metric, index) =>
      Object.freeze({ name: metric.name, count: counts[index]! }))),
  });
}
