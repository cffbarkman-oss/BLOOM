import type { FileEventStore, HistoryStatus, SchedulerStatus } from "@bark/runner";
import type { PipelineHealth } from "@bark/telemetry";

type State = "ok" | "degraded" | "unknown";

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

function coverageProblem(history: HistoryStatus | null): boolean {
  return history !== null && (history.unknownExtent || history.unknownIntervals.length > 0 ||
    history.malformedRows > 0 || history.conflicts > 0 || history.quarantined > 0);
}

/** Each probe is independent. A thrown status read indicates a degraded component;
 * it never escapes to the public response as diagnostic text (AUD-084).
 */
export function healthSnapshot({ store, indexer, pipeline, now }: HealthOptions) {
  let storeState: State = "unknown";
  let storeHistory: HistoryStatus | null = null;
  let events: number | null = null;
  let lastEventAt: number | null = null;
  try {
    const history = store.historyStatus();
    storeHistory = publicHistory(history);
    storeState = storeHistory === null ? "unknown" : state(store.healthState(storeHistory));
    events = count(store.size());
    lastEventAt = time(store.lastEvent()?.blockTime);
  } catch {
    storeState = "degraded";
  }

  let indexerState: State = "unknown";
  let indexerHistory: HistoryStatus | null = null;
  const readIndexer = () => {
    if (indexer === null) return null;
    const status = indexer.status();
    const failures = count(status.consecutiveFailures);
    const lastObservedSuccessAt = time(status.lastSuccessAt);
    const lagSeconds = ageSeconds(now, lastObservedSuccessAt);
    const lastSuccessAt = lagSeconds === null ? null : lastObservedSuccessAt;
    const running = boolean(status.running);
    const lastError = status.lastError == null ? null : "internal";
    const observed = {
      running, runs: count(status.runs), consecutiveFailures: failures, lastSuccessAt,
      lagSeconds, lastError, lastBatch: batch(status.lastBatch),
      pendingTransactions: count(status.pendingTransactions),
    };
    if (status.history !== undefined) indexerHistory = publicHistory(status.history);
    indexerState = running === false || (failures !== null && failures > 0) || lastError !== null ? "degraded"
      : failures === 0 && lastSuccessAt !== null && running === true ? "ok" : "unknown";
    return observed;
  };
  let indexerStatus: ReturnType<typeof readIndexer> = null;
  try { indexerStatus = readIndexer(); }
  catch { indexerState = "degraded"; }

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

  const history = indexerHistory ?? storeHistory;
  const degraded = storeState === "degraded" || indexerState === "degraded" ||
    pipelineState === "degraded" || coverageProblem(history) || coverageProblem(storeHistory);
  const unobserved = storeState === "unknown" || (indexer !== null && indexerState === "unknown") ||
    (pipeline !== null && pipelineState === "unknown");
  return {
    // Reader-only is valid; configured but unobserved components must not look ready.
    // "ok" is local operational observation, not a coverage or freshness attestation.
    status: degraded ? "degraded" : unobserved ? "unknown" : "ok",
    events, history, lastEventAt, indexer: indexerStatus,
    components: {
      store: { state: storeState },
      indexer: { state: indexerState },
      pipeline: { state: pipelineState, lagSlots, lastCheckpointAgeSeconds },
    },
  };
}
