import { ROUTES } from "@bark/api";

/** The only label vocabularies used in the process registry. In particular, a caller
 * cannot register a new route, venue, source, user or store name at runtime. */
const routes = new Set(ROUTES.map(route => route.path));
export const UNMATCHED = "<unmatched>";
export const PIPELINE_STAGES = Object.freeze([
  "source", "decoded", "quarantined", "unknown-program", "disabled-program",
  "deduplicated", "persisted", "checkpointed", "projected", "failed",
  "legacy-source", "legacy-decoded", "legacy-quarantined", "legacy-deduplicated", "legacy-persisted", "legacy-failed", "legacy-scheduler-failed",
] as const);
export const VENUES = Object.freeze([
  "pumpfun", "pumpswap", "meteora-dbc", "meteora-damm-v2", "raydium-launchlab", "raydium-cpmm",
  "bags", "raydium", "meteora", "bark",
] as const);
export const STORES = Object.freeze(["event", "label", "pipeline"] as const);
export const STORE_EVENTS = Object.freeze(["write-failed", "read-failed", "poisoned", "recovered"] as const);
const buckets = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10] as const;

/** The sample names (including histogram members) emitted by this registry. */
export const OBSERVABILITY_METRICS = Object.freeze({
  requests: "bark_http_requests_total",
  duration: "bark_http_request_duration_seconds",
  durationBucket: "bark_http_request_duration_seconds_bucket",
  durationSum: "bark_http_request_duration_seconds_sum",
  durationCount: "bark_http_request_duration_seconds_count",
  pipeline: "bark_pipeline_events_total",
  store: "bark_store_events_total",
  ingestLagSlots: "bark_ingest_lag_slots",
  viewAgeSeconds: "bark_view_freshness_age_seconds",
} as const);

/** Operational views with an explicit local recency observation, not product
 * field freshness limits, remote tip freshness, or settlement completeness. */
export const FRESHNESS_VIEWS = Object.freeze(["journal-events", "indexer-cycle", "projection-checkpoint"] as const);
export type FreshnessView = typeof FRESHNESS_VIEWS[number];

export interface OperationalHealthMetrics {
  readonly ingestLagSlots: number | null;
  readonly viewAgeSeconds: Readonly<Record<FreshnessView, number | null>>;
}

export function routeLabel(route: unknown): string {
  return typeof route === "string" && routes.has(route) ? route : UNMATCHED;
}
function label(value: unknown, allowed: readonly string[]): string {
  return typeof value === "string" && allowed.includes(value) ? value : "unknown";
}

export interface PipelineHealth {
  /** Local operational observation, never chain completeness, safety or finality. */
  state: "ok" | "degraded" | "unknown";
  lagSlots: number | null;
  /** Unix milliseconds of an observed durable checkpoint advance. */
  lastCheckpointAt: number | null;
}

export interface ObservabilityMetrics {
  request(route: string, status: number, durationMs: number): void;
  pipeline(stage: string, count: number, venue?: string): void;
  store(store: string, event: string): void;
  exposition(): string;
}
type Histogram = { count: bigint; sum: number; bins: bigint[] };
const increment = (map: Map<string, bigint>, key: string, amount = 1n) => {
  map.set(key, (map.get(key) ?? 0n) + amount);
};
const quote = (value: string): string => '"' + value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n") + '"';
const pair = (a: string, b: string): string => JSON.stringify([a, b]);
const entries = <T>(map: Map<string, T>) => [...map].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
function emitPairCounters(lines: string[], metric: string, first: string, second: string, map: Map<string, bigint>) {
  for (const [key, value] of entries(map)) {
    const [a, b] = JSON.parse(key) as [string, string];
    lines.push(`${metric}{${first}=${quote(a)},${second}=${quote(b)}} ${value}`);
  }
}

/** A fresh scrape's gauges; deliberately not retained in the lifetime registry.
 * Numeric observations are finite and nonnegative. Absence is not observed zero.
 * A caller cannot supply an arbitrary metric name or view. As with the
 * other server metrics, the host's scrape target identifies source provenance.
 */
export function renderOperationalHealthMetrics(health: OperationalHealthMetrics): string {
  const metric = OBSERVABILITY_METRICS;
  const lines = [
    "# HELP " + metric.ingestLagSlots + " Latest observed matching source tip to acknowledged checkpoint distance in slots.",
    "# TYPE " + metric.ingestLagSlots + " gauge",
  ];
  if (Number.isSafeInteger(health.ingestLagSlots) && health.ingestLagSlots! >= 0) {
    lines.push(`${metric.ingestLagSlots} ${health.ingestLagSlots}`);
  }
  lines.push("# HELP " + metric.viewAgeSeconds + " Age in seconds of a locally observed view timestamp.",
    "# TYPE " + metric.viewAgeSeconds + " gauge");
  for (const view of FRESHNESS_VIEWS) {
    const age = health.viewAgeSeconds[view];
    if (typeof age === "number" && Number.isFinite(age) && age >= 0) {
      lines.push(`${metric.viewAgeSeconds}{view=${quote(view)}} ${age}`);
    }
  }
  return lines.join("\n") + "\n";
}

/** Lifetime process counters and fixed cumulative histogram buckets. Only encountered
 * series are emitted (absence is not an observed zero). No samples or arbitrary labels
 * are retained. Invalid measurements are ignored. */
export function createObservabilityMetrics(): ObservabilityMetrics {
  const requests = new Map<string, bigint>();
  const durations = new Map<string, Histogram>();
  const stages = new Map<string, bigint>();
  const stores = new Map<string, bigint>();
  return {
    request(route, status, durationMs) {
      const name = routeLabel(route);
      const statusClass = Number.isInteger(status) && status >= 100 && status <= 599 ? Math.floor(status / 100) + "xx" : "unknown";
      increment(requests, pair(name, statusClass));
      if (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > Number.MAX_SAFE_INTEGER) return;
      let histogram = durations.get(name);
      if (!histogram) {
        histogram = { count: 0n, sum: 0, bins: buckets.map(() => 0n) };
        durations.set(name, histogram);
      }
      const seconds = durationMs / 1000;
      histogram.count += 1n;
      histogram.sum += seconds;
      for (let i = 0; i < buckets.length; i++) {
        if (seconds <= buckets[i]!) histogram.bins[i] = histogram.bins[i]! + 1n;
      }
    },
    pipeline(stage, count, venue) {
      if (!Number.isSafeInteger(count) || count < 0) return;
      increment(stages, pair(label(stage, PIPELINE_STAGES), venue === undefined ? "all" : label(venue, VENUES)), BigInt(count));
    },
    store(store, event) {
      increment(stores, pair(label(store, STORES), label(event, STORE_EVENTS)));
    },
    exposition() {
      const metric = OBSERVABILITY_METRICS;
      const lines = [
        "# HELP " + metric.requests + " Completed or aborted HTTP requests by route and status class.",
        "# TYPE " + metric.requests + " counter",
      ];
      emitPairCounters(lines, metric.requests, "route", "status_class", requests);
      lines.push("# HELP " + metric.duration + " HTTP request duration in seconds.", "# TYPE " + metric.duration + " histogram");
      for (const [route, histogram] of entries(durations)) {
        const labels = "route=" + quote(route);
        for (let i = 0; i < buckets.length; i++) {
          lines.push(`${metric.durationBucket}{${labels},le=${quote(String(buckets[i]!))}} ${histogram.bins[i]!}`);
        }
        lines.push(`${metric.durationBucket}{${labels},le="+Inf"} ${histogram.count}`,
          `${metric.durationSum}{${labels}} ${histogram.sum}`,
          `${metric.durationCount}{${labels}} ${histogram.count}`);
      }
      lines.push("# HELP " + metric.pipeline + " Pipeline stage observations (not unique chain events).", "# TYPE " + metric.pipeline + " counter");
      emitPairCounters(lines, metric.pipeline, "stage", "venue", stages);
      lines.push("# HELP " + metric.store + " Local store diagnostic events.", "# TYPE " + metric.store + " counter");
      emitPairCounters(lines, metric.store, "store", "event", stores);
      return lines.join("\n") + "\n";
    },
  };
}

/** One shared registry per process by default. Tests/hosts can inject an isolated one. */
export const observabilityMetrics = createObservabilityMetrics();
