/**
 * A scheduler for the reference indexer.
 *
 * runOnce indexes one batch when someone calls it. That is enough for a test and useless for a
 * deployment: the store only grows when a human or a cron job pokes it. This is the loop.
 *
 * Three properties worth stating, because a loop that lacks any of them is a loop that will page
 * someone at 3am:
 *
 * 1. **Backoff on failure, with a ceiling.** A provider outage should not turn into a request every
 *    200ms, and it should not silently stop either.
 * 2. **Status that distinguishes running from healthy.** A scheduler that is looping and failing and
 *    a scheduler that is idle look identical from the outside unless the status says so.
 * 3. **Stop that waits.** Stopping while a batch is in flight must not write a half batch, and must
 *    not return before the write finished.
 */

import { prepareRun } from "./runner.js";
import type { FileEventStore } from "./store.js";
import type { DecodedTrade, RpcTransaction } from "@bark/indexer";
import type { EventSource } from "@bark/stream";

export interface SchedulerOptions {
  store: FileEventStore;
  /** Fetches one batch, observing the signal when stopped. The caller owns pagination and provider
   * cancellation; this loop owns retries. */
  fetchBatch: (signal: AbortSignal) => Promise<RpcTransaction[]>;
  decode: (transaction: RpcTransaction) => DecodedTrade[];
  source: EventSource;
  /** Delay between successful runs. */
  intervalMs: number;
  /** Ceiling for exponential backoff after failures. Defaults to 30s or the interval, whichever is larger. */
  maxBackoffMs?: number;
  /** Injected for tests so the loop does not need real time. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Best-effort diagnostic observer. Throws and async rejections do not interrupt recovery. */
  onError?: (error: unknown) => void;
}

export interface SchedulerStatus {
  running: boolean;
  runs: number;
  failures: number;
  consecutiveFailures: number;
  lastRunAt: number | null;
  lastSuccessAt: number | null;
  /** Current delay before the next attempt. */
  nextDelayMs: number;
  lastError: string | null;
  /**
   * Counts from the most recent successful batch.
   *
   * The pipeline already computes these and the loop used to discard them, which made the
   * diagnostics invisible exactly where an operator looks first.
   */
  lastBatch: {
    seen: number;
    indexed: number;
    failed: number;
    unclassified: number;
    unclassifiedReasons: Record<string, number>;
    deduped: number;
    stored: number;
    duplicates: number;
    unverifiedMint: number;
    versions: Record<string, number>;
  } | null;
}

export interface SchedulerHandle {
  /** Stop new work and request fetch cancellation. Do not write a late batch past a shutdown deadline. */
  stop(deadline?: AbortSignal): Promise<void>;
  status(): SchedulerStatus;
}

async function sleepUntilStopped(ms: number, signal: AbortSignal, sleep?: SchedulerOptions["sleep"]): Promise<void> {
  if (signal.aborted) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wake!: () => void;
  const stopped = new Promise<void>((resolve) => {
    wake = resolve;
    signal.addEventListener("abort", wake, { once: true });
  });
  try {
    const delay = sleep === undefined
      ? new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); })
      : sleep(ms);
    await Promise.race([stopped, delay]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", wake);
  }
}

export function startScheduler(options: SchedulerOptions): SchedulerHandle {
  // Node timers outside this range are coerced to a near-immediate delay.
  const maxTimerMs = 2_147_483_647;
  const validDelay = (ms: number): boolean => Number.isSafeInteger(ms) && ms > 0 && ms <= maxTimerMs;
  if (!validDelay(options.intervalMs)) throw new RangeError("intervalMs must be a positive integer timer delay");
  const maxBackoffMs = options.maxBackoffMs ?? Math.max(30_000, options.intervalMs);
  if (!validDelay(maxBackoffMs) || maxBackoffMs < options.intervalMs) {
    throw new RangeError("maxBackoffMs must be a valid timer delay at least intervalMs");
  }
  const controller = new AbortController();
  let stopDeadline: AbortSignal | undefined;
  const now = options.now ?? (() => Date.now());

  let running = true;
  let runs = 0;
  let failures = 0;
  let consecutiveFailures = 0;
  let lastRunAt: number | null = null;
  let lastSuccessAt: number | null = null;
  let nextDelayMs = options.intervalMs;
  let lastError: string | null = null;
  let lastBatch: SchedulerStatus["lastBatch"] = null;
  let currentBatch: Promise<void> | null = null;
  let pendingBatch: RpcTransaction[] | null = null;
  let pendingWrite: ReturnType<typeof prepareRun> | null = null;

  const status = (): SchedulerStatus => ({
    running,
    runs,
    failures,
    consecutiveFailures,
    lastRunAt,
    lastSuccessAt,
    nextDelayMs,
    lastError,
    lastBatch,
  });

  const loop = async (): Promise<void> => {
    while (running) {
      const startedAt = now();
      try {
        // A fetcher may only deliver a transaction once. Retain the batch until preparation
        // and persistence succeed. A failed append retries the prepared writes, not decoding.
        const batch = pendingBatch ??= await options.fetchBatch(controller.signal);
        if (stopDeadline?.aborted) {
          pendingBatch = null;
          pendingWrite = null;
          break;
        }
        if (batch.length > 0) {
          const write = pendingWrite ??= prepareRun(options.store, batch, options.source, options.decode);
          const result = write();
          lastBatch = {
            seen: result.stats.seen,
            indexed: result.stats.indexed,
            failed: result.stats.failed,
            unclassified: result.stats.unclassified,
            unclassifiedReasons: result.stats.unclassifiedReasons,
            deduped: result.stats.deduped,
            stored: result.stats.stored,
            duplicates: result.stats.duplicates,
            unverifiedMint: result.stats.unverifiedMint,
            versions: result.stats.versions,
          };
        }
        pendingBatch = null;
        pendingWrite = null;
        runs += 1;
        consecutiveFailures = 0;
        nextDelayMs = options.intervalMs;
        lastRunAt = startedAt;
        lastSuccessAt = now();
        lastError = null;
      } catch (error) {
        // Cancellation requested by stop is expected, not a provider failure.
        if (controller.signal.aborted && (error === controller.signal.reason ||
          (error instanceof Error && error.name === "AbortError"))) break;
        failures += 1;
        consecutiveFailures += 1;
        lastRunAt = startedAt;
        lastError = error instanceof Error ? error.message : String(error);
        nextDelayMs = Math.min(options.intervalMs * 2 ** consecutiveFailures, maxBackoffMs);
        // Diagnostics are observers, not part of the retry loop. Handle both a synchronous
        // throw and a rejected async observer without waiting for diagnostic delivery.
        try {
          void Promise.resolve(options.onError?.(error)).catch(() => {});
        } catch {
          // Keep the provider/write failure and its backoff, even if reporting it fails.
        }
      }
      if (!running) break;
      await sleepUntilStopped(nextDelayMs, controller.signal, options.sleep);
    }
  };

  currentBatch = loop().catch((error: unknown) => {
    // an unexpected throw outside the try is a bug in this loop, not a provider outage
    lastError = error instanceof Error ? error.message : String(error);
    running = false;
  });

  return {
    status,
    async stop(deadline?: AbortSignal): Promise<void> {
      if (deadline !== undefined) {
        stopDeadline = stopDeadline === undefined ? deadline : AbortSignal.any([stopDeadline, deadline]);
      }
      running = false;
      controller.abort();
      // awaiting the loop lets an in-flight batch finish writing before stop resolves
      await currentBatch;
    },
  };
}
