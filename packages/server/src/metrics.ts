/**
 * Request records and route metrics.
 *
 * A server that "works" and a server that can be measured are different things. Without a record
 * per request, the latency instrumentation from round 31 has nothing to instrument: it can describe
 * an order lifecycle but not the product's own responsiveness.
 *
 * Two levels, deliberately separate:
 *
 *   record  - one immutable line per request, ready for a log
 *   metrics - counts and percentile summaries per route, in memory, for a dashboard
 *
 * The record is the durable thing. The metrics are a convenience that a real deployment would
 * replace with a metrics backend, and they are kept small on purpose.
 */

import { ROUTES } from "@bark/api";
import { summarize, routeLabel, type Summary } from "@bark/telemetry";

export const UNMATCHED_ROUTE = "<unmatched>";

export interface RequestRecord {
  requestId: string;
  method: string;
  /** Registered route template when matched, UNMATCHED_ROUTE when not. */
  route: string;
  status: number;
  durationMs: number;
  /** Unix milliseconds. */
  at: number;
}

export interface RouteMetrics {
  count: number;
  errors: number;
  latency: Summary;
}

export interface MetricsSnapshot {
  total: number;
  errors: number;
  byRoute: Record<string, RouteMetrics>;
}

export interface ServerMetrics {
  record(record: RequestRecord): void;
  snapshot(): MetricsSnapshot;
}

/**
 * Keeps a bounded ring of durations per registered route, plus one unmatched bucket.
 *
 * Bounded because an unbounded array in a long-running server is a memory leak with a nice name,
 * and because p99 over the last few thousand requests is the useful number anyway.
 */
export function createMetrics(maxSamplesPerRoute = 2_000): ServerMetrics {
  const templates = new Set(ROUTES.map((route) => route.path));
  const counts = new Map<string, { count: number; errors: number; durations: number[] }>();

  return {
    record(record: RequestRecord): void {
      const route = templates.has(record.route) ? record.route : UNMATCHED_ROUTE;
      const entry = counts.get(route) ?? { count: 0, errors: 0, durations: [] };
      entry.count += 1;
      if (record.status >= 400) entry.errors += 1;
      entry.durations.push(record.durationMs);
      if (entry.durations.length > maxSamplesPerRoute) entry.durations.shift();
      counts.set(route, entry);
    },

    snapshot(): MetricsSnapshot {
      const byRoute: Record<string, RouteMetrics> = {};
      let total = 0;
      let errors = 0;
      for (const [route, entry] of counts) {
        total += entry.count;
        errors += entry.errors;
        byRoute[route] = {
          count: entry.count,
          errors: entry.errors,
          latency: summarize(entry.durations),
        };
      }
      return { total, errors, byRoute };
    },
  };
}

/** Legacy one-line formatting helper (new logging uses the telemetry JSON logger).
 * Even direct callers cannot echo a request target, arbitrary method or textual id.
 */
export function formatRecord(record: RequestRecord): string {
  const requestId = typeof record.requestId === "string" && /^req-(?:[0-9]{1,8}|[0-9a-f]{24})$/.test(record.requestId)
    ? record.requestId : "<unknown>";
  const method = record.method === "GET" || record.method === "POST" ? record.method : "<other>";
  const status = Number.isInteger(record.status) && record.status >= 100 && record.status <= 599 ? record.status : "<unknown>";
  const duration = Number.isFinite(record.durationMs) && record.durationMs >= 0 ? Math.round(record.durationMs) : "<unknown>";
  const at = Number.isFinite(record.at) && record.at >= 0 ? record.at : "<unknown>";
  return (
    "req=" + requestId +
    " method=" + method +
    " route=" + routeLabel(record.route) +
    " status=" + status +
    " ms=" + duration +
    " at=" + at
  );
}
