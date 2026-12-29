import type { FileEventStore, HistoryStatus, SchedulerStatus } from "@bark/runner";
import type { OperationalHealthMetrics, PipelineHealth } from "@bark/telemetry";

type State = "ok" | "degraded" | "unknown";
type IndexerState = "ok" | "starting" | "stopped" | "failed" | "stale" | "unknown";

interface HealthOptions {
  store: FileEventStore;
  indexer: { status(): SchedulerStatus } | null;
  pipeline: { status(): PipelineHealth } | null;
  now: number; // Unix seconds, as used by the server clock.
}

const count = (value: unknown): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
const boolean = (value: unknown): boolean | null => typeof value === "boolean" ? value : null;
const time = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

function ageSeconds(now: number, atMs: number | null): number | null {
  // The server clock is whole seconds, while observations are in milliseconds.
  if (atMs === null || !Number.isFinite(now) || Math.floor(atMs / 1_000) > now) return null;
  return Math.max(0, Math.floor(now - atMs / 1_000));
}

function state(value: unknown): State {
  return value === "ok" || value === "degraded" ? value : "unknown";
}

/** Known diagnostic categories only. Custom decoder reasons/versions are not safe
 * to repeat publicly: they can be arbitrary text, even though their values are counts.
 */
const REASONS = new Set(["none", "reverted", "missing-metadata", "no-logs", "no-program-data",
  "no-trade-event", "unpriceable", "unreadable", "unreported", "decode-error"]);
const VERSIONS = new Set(["legacy", "0", "1", "unknown"]);

function categories(value: Record<string, number>, allowed: ReadonlySet<string>): Record<string, number> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const result: Record<string, number> = {};
  for (const [key, raw] of Object.entries(value)) {
    const observed = count(raw);
    if (observed === null) return null;
    const category = allowed.has(key) ? key : "other";
    const total = (result[category] ?? 0) + observed;
    if (count(total) === null) return null;
    result[category] = total;
  }
  return result;
}

function batch(value: SchedulerStatus["lastBatch"]) {
  if (value == null) return null;
  return {
    seen: count(value.seen), indexed: count(value.indexed), failed: count(value.failed),
    unclassified: count(value.unclassified), unclassifiedReasons: categories(value.unclassifiedReasons, REASONS),
    deduped: count(value.deduped), stored: count(value.stored), duplicates: count(value.duplicates),
    unverifiedMint: count(value.unverifiedMint), versions: categories(value.versions, VERSIONS),
  };
}

/** Project only the aggregate public fields, including on injected status adapters.
 * Incomplete/malformed observations are unavailable, not a fabricated empty history.
 */
function publicHistory(value: HistoryStatus): HistoryStatus | null {
  if (value == null || value.status !== "unknown" || value.finality !== "unverified" ||
      typeof value.unknownExtent !== "boolean" || typeof value.orderingUncertain !== "boolean" ||
      count(value.malformedRows) === null || count(value.conflicts) === null ||
      count(value.quarantined) === null || !Array.isArray(value.unknownIntervals)) return null;
  const unknownIntervals: HistoryStatus["unknownIntervals"] = [];
  for (const interval of value.unknownIntervals) {
    if (count(interval.from) === null || count(interval.to) === null ||
        interval.from > interval.to || interval.status !== "unknown") return null;
    unknownIntervals.push({ from: interval.from, to: interval.to, status: "unknown" });
  }
  return { status: "unknown", finality: "unverified", unknownIntervals,
    unknownExtent: value.unknownExtent, malformedRows: value.malformedRows,
    conflicts: value.conflicts, quarantined: value.quarantined, orderingUncertain: value.orderingUncertain };
}

export function coverageProblem(history: HistoryStatus | null): boolean {
  return history !== null && (history.unknownExtent || history.unknownIntervals.length > 0 ||
    history.malformedRows > 0 || history.conflicts > 0 || history.quarantined > 0);
}

/** Read the journal independently of any indexer history shown by /health. */
export function readStoreHealth(store: FileEventStore) {
  let storeState: State | "stale-unknown" = "unknown";
  let storeHistory: HistoryStatus | null = null;
  let events: number | null = null;
  let lastAppendedAt: number | null = null;
  let newestEventTime: number | null = null;
  try {
    const observed = store.healthObservation();
    if (observed.state === "stale-unknown") {
      storeState = "stale-unknown";
    } else {
      storeHistory = observed.history === null ? null : publicHistory(observed.history);
      storeState = storeHistory === null ? "unknown" : state(observed.state);
      events = count(observed.events);
      lastAppendedAt = time(observed.lastAppendedAt);
      newestEventTime = time(observed.newestEventTime);
    }
  } catch {
    storeState = "degraded";
  }
  return { storeState, storeHistory, events, lastAppendedAt, newestEventTime };
}

/** Each probe is independent. A thrown status read indicates a degraded component;
 * it never escapes to the public response as diagnostic text (AUD-084).
 */
export function healthSnapshot({ store, indexer, pipeline, now }: HealthOptions) {
  const { storeState, storeHistory, events, lastAppendedAt, newestEventTime } = readStoreHealth(store);
  let indexerState: IndexerState = "unknown";
  let indexerHistory: HistoryStatus | null = null;
  const readIndexer = () => {
    if (indexer === null) return null;
    const status = indexer.status();
    const failures = count(status.consecutiveFailures);
    const runs = count(status.runs);
    const lastObservedSuccessAt = count(status.lastSuccessAt);
    const lagSeconds = ageSeconds(now, lastObservedSuccessAt);
    const lastSuccessAt = lagSeconds === null ? null : lastObservedSuccessAt;
    const running = boolean(status.running);
    const lastError = status.lastError == null ? null : "internal";
    const window = count(status.freshnessWindowMs);
    const freshnessWindowMs = window === 0 ? null : window;
    const observed = {
      running, runs, consecutiveFailures: failures, lastSuccessAt, freshnessWindowMs,
      lagSeconds, lastError, lastBatch: batch(status.lastBatch),
      pendingTransactions: count(status.pendingTransactions),
    };
    if (status.history !== undefined) indexerHistory = publicHistory(status.history);
    if (status.loopFailed === true) indexerState = "failed";
    else if (running === false) indexerState = "stopped";
    else if ((failures !== null && failures > 0) || lastError !== null) indexerState = "failed";
    else if (running === true && failures === 0 && status.lastError === null) {
      if (runs === 0 && status.lastSuccessAt === null) indexerState = "starting";
      else if (runs !== null && runs > 0 && lastSuccessAt !== null && freshnessWindowMs !== null) {
        // Compare elapsed milliseconds, not the rounded lag exposed for display. Like lagSeconds,
        // subsecond timestamps in the current server-clock second have zero observed age.
        const ageMs = Math.max(0, now * 1_000 - lastSuccessAt);
        indexerState = ageMs <= freshnessWindowMs ? "ok" : "stale";
      }
    }
    return observed;
  };
  let indexerStatus: ReturnType<typeof readIndexer> = null;
  try { indexerStatus = readIndexer(); }
  catch { indexerState = "failed"; }

  let pipelineState: State = "unknown";
  let lagSlots: number | null = null;
  let lastCheckpointAgeSeconds: number | null = null;
  if (pipeline !== null) {
    try {
      const observed = pipeline.status();
      // No head/checkpoint inference from requested windows, event counts or wall-clock poll success.
      pipelineState = state(observed.state);
      lagSlots = count(observed.lagSlots);
      lastCheckpointAgeSeconds = ageSeconds(now, time(observed.lastCheckpointAt));
    } catch {
      pipelineState = "degraded";
      lagSlots = null;
      lastCheckpointAgeSeconds = null;
    }
  }

  const history = storeState === "stale-unknown" ? null : indexerHistory ?? storeHistory;
  const degraded = storeState === "degraded" || ["stopped", "failed", "stale"].includes(indexerState) ||
    pipelineState === "degraded" || coverageProblem(indexerHistory) || coverageProblem(storeHistory);
  const unobserved = storeState === "unknown" || storeState === "stale-unknown" ||
    (indexer !== null && ["unknown", "starting"].includes(indexerState)) ||
    (pipeline !== null && pipelineState === "unknown");
  return {
    // Reader-only is valid; configured but unobserved components must not look ready.
    // "ok" is local operational observation, not a coverage or chain freshness attestation.
    status: degraded ? "degraded" : unobserved ? "unknown" : "ok",
    events, history, lastEventAt: newestEventTime, lastAppendedAt, newestEventTime, indexer: indexerStatus,
    components: {
      store: { state: storeState },
      indexer: { state: indexerState },
      pipeline: { state: pipelineState, lagSlots, lastCheckpointAgeSeconds },
    },
  };
}

/** Reuse the same independently validated local observations as /health,
 * sampled afresh for the administrator scrape. A degraded or missing view
 * cannot look current because it retained a timestamp from a prior success.
 * A healthy but stale indexer's last successful cycle remains measurable.
 */
export function healthMetricsSnapshot(options: HealthOptions): OperationalHealthMetrics {
  const health = healthSnapshot(options);
  const storeAge = health.components.store.state === "ok" &&
    health.events !== null && health.events > 0 &&
    health.newestEventTime !== null && Number.isFinite(options.now) &&
    options.now >= health.newestEventTime
    ? options.now - health.newestEventTime : null;
  const indexerAge = ["ok", "stale"].includes(health.components.indexer.state)
    ? health.indexer?.lagSeconds ?? null : null;
  const pipeline = health.components.pipeline;
  return {
    ingestLagSlots: pipeline.state === "ok" ? pipeline.lagSlots : null,
    viewAgeSeconds: {
      "journal-events": storeAge,
      "indexer-cycle": indexerAge,
      "projection-checkpoint": pipeline.state === "ok" ? pipeline.lastCheckpointAgeSeconds : null,
    },
  };
}
