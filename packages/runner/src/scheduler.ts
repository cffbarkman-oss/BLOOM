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

import { decodeAttemptLimit, fetchEvidence, prepareRun, unknownFetchGap, type HistoryBatch, type RunOptions, type RunResult } from "./runner.js";
import type { FileEventStore, HistoryGap, HistoryStatus } from "./store.js";
import type { DecodedTrade, RpcTransaction } from "@bark/indexer";
import type { EventSource } from "@bark/stream";
import { isDeepStrictEqual } from "node:util";
import { isProxy } from "node:util/types";
import { createLogger, newRequestId, observabilityMetrics, withRequestId } from "@bark/telemetry";

export type SchedulerBatch = HistoryBatch;

export interface SchedulerOptions extends RunOptions {
  store: FileEventStore;
  /** Fetches one batch, observing the signal when stopped. The caller owns pagination and provider
   * cancellation; this loop owns retries. Custom history fetchers must return finalized records. */
  fetchBatch: (signal: AbortSignal) => Promise<SchedulerBatch>;
  decode: (transaction: RpcTransaction) => DecodedTrade[];
  source: EventSource;
  /** Delay between successful runs. */
  intervalMs: number;
  /** Maximum age of the last successful cycle for local health. Defaults to at least 30s,
   * allowing three ordinary poll intervals. Independent of retries/backoff. */
  freshnessWindowMs?: number;
  /** Ceiling for exponential backoff after failures. Defaults to 30s or the interval, whichever is larger. */
  maxBackoffMs?: number;
  /** Injected for tests so the loop does not need real time. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Best-effort diagnostic observer receiving a fixed error message and safe errno code,
   * never the provider/write exception. Throws and async rejections do not interrupt recovery. */
  onError?: (error: unknown) => void;
}

export interface SchedulerStatus {
  running: boolean;
  runs: number;
  failures: number;
  consecutiveFailures: number;
  lastRunAt: number | null;
  lastSuccessAt: number | null;
  /** Health policy in milliseconds. Always supplied by the reference scheduler;
   * external adapters without an explicit policy cannot attest freshness. */
  freshnessWindowMs?: number;
  /** True when an unexpected fault terminated the loop, not an orderly stop. */
  loopFailed?: boolean;
  /** Current delay before the next attempt. */
  nextDelayMs: number;
  /** Bounded diagnostic category (known filesystem errno or internal), never raw exception text. */
  lastError: string | null;
  /** Optional for external status adapters; the reference scheduler always reports these. */
  pendingTransactions?: number;
  history?: HistoryStatus;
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
  /** Stop new work and request fetch cancellation. Reject if a delivered batch is unpersisted.
   * Do not write a late batch past a shutdown deadline. */
  stop(deadline?: AbortSignal): Promise<void>;
  status(): SchedulerStatus;
}

// The callback can be a legacy console logger. Preserve a bounded machine-readable
// errno classification for consumers, but never pass raw error text, stack or cause.
const safeErrno = new Set(["EISDIR", "ENOTDIR", "EACCES", "EPERM", "ENOENT", "EEXIST",
  "ENOSPC", "EIO", "EROFS", "EMFILE", "ENFILE", "EBUSY", "EINVAL", "EPIPE"]);
function diagnosticCode(error: unknown): string {
  let code = "internal";
  if (error !== null && typeof error === "object" && !isProxy(error)) {
    const descriptor = Object.getOwnPropertyDescriptor(error, "code");
    if (descriptor && "value" in descriptor && typeof descriptor.value === "string" && safeErrno.has(descriptor.value)) {
      code = descriptor.value;
    }
  }
  return code;
}

function diagnosticError(code: string): Error & { code: string } {
  const diagnostic = Object.assign(new Error("indexer operation failed"), { code });
  delete diagnostic.stack;
  return diagnostic;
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

/**
 * Reject a misconfigured scheduler before it fetches, touches the store or arms a timer.
 *
 * Without this, a bad option fails late and looks like something else: a non-function fetcher
 * is recorded as an unknown provider gap and retried forever, a non-function decoder
 * quarantines every fetched transaction as a decode error, and a bad clock or sleep ends the
 * background loop as an internal fault. Messages name the option, never its value. Values are
 * checked once, here; replacing an option after start is not supported.
 */
function checkSchedulerOptions(options: SchedulerOptions): void {
  // Check the container before reading any property of it.
  if (options === null || typeof options !== "object") {
    throw new TypeError("scheduler options must be an object");
  }
  if (options.store === null || typeof options.store !== "object") {
    throw new TypeError("store must be an object");
  }
  if (typeof options.fetchBatch !== "function") throw new TypeError("fetchBatch must be a function");
  if (typeof options.decode !== "function") throw new TypeError("decode must be a function");
  // Optional hooks: only undefined means "use the default". null is a misconfiguration.
  for (const name of ["now", "sleep", "onError"] as const) {
    if (options[name] !== undefined && typeof options[name] !== "function") {
      throw new TypeError(name + " must be a function when provided");
    }
  }
  // The source labels every gap, marker and event this loop writes. An unnamed source
  // would persist unattributable evidence.
  const source: unknown = options.source;
  if (typeof source !== "string" || source.length === 0 || source.trim() !== source) {
    throw new TypeError("source must be a non-empty string without surrounding whitespace");
  }
}

/**
 * Start the indexing loop. Invalid options throw synchronously, before any side effect.
 * A wrong type throws TypeError; an out of range timing value throws RangeError.
 */
export function startScheduler(options: SchedulerOptions): SchedulerHandle {
  checkSchedulerOptions(options);
  // Node timers outside this range are coerced to a near-immediate delay.
  const maxTimerMs = 2_147_483_647;
  const validDelay = (ms: number): boolean => Number.isSafeInteger(ms) && ms > 0 && ms <= maxTimerMs;
  if (!validDelay(options.intervalMs)) throw new RangeError("intervalMs must be a positive integer timer delay");
  const maxBackoffMs = options.maxBackoffMs ?? Math.max(30_000, options.intervalMs);
  if (!validDelay(maxBackoffMs) || maxBackoffMs < options.intervalMs) {
    throw new RangeError("maxBackoffMs must be a valid timer delay at least intervalMs");
  }
  const freshnessWindowMs = options.freshnessWindowMs === undefined
    ? Math.max(30_000, options.intervalMs * 3) : options.freshnessWindowMs;
  if (!Number.isSafeInteger(freshnessWindowMs) || freshnessWindowMs <= 0) {
    throw new RangeError("freshnessWindowMs must be a positive integer millisecond window");
  }
  const maxDecodeAttempts = decodeAttemptLimit(options);
  const controller = new AbortController();
  let stopDeadline: AbortSignal | undefined;
  const now = options.now ?? (() => Date.now());
  const logger = options.logger ?? createLogger("scheduler");
  const metrics = options.metrics ?? observabilityMetrics;
  const reportFailure = () => {
    try { void Promise.resolve(metrics.pipeline("legacy-scheduler-failed", 1, options.source)).catch(() => {}); } catch {}
    try {
      void Promise.resolve(logger.log("error", "pipeline.failure", {
        venue: options.source, stage: "legacy-scheduler-failed", count: 1, errorCode: "internal",
      })).catch(() => {});
    } catch {}
  };

  let running = true;
  let loopFailed = false;
  let runs = 0;
  let failures = 0;
  let consecutiveFailures = 0;
  let lastRunAt: number | null = null;
  let lastSuccessAt: number | null = null;
  let nextDelayMs = options.intervalMs;
  let lastError: string | null = null;
  let lastBatch: SchedulerStatus["lastBatch"] = null;
  let currentBatch: Promise<void> | null = null;
  let pendingBatch: SchedulerBatch | null = null;
  let pendingFetchGaps: HistoryGap[] = [];
  let pendingRejectedFetchGaps: HistoryGap[] = [];
  let unknownFetchFailureRecorded = false;
  let pendingMarkerRecorded = false;
  /** Listed by the fetcher and not read yet. Not a gap: the next polls may still deliver them. */
  let waitingGaps: HistoryGap[] = [];
  let waitingRecorded = true;
  /** Asks the fetcher what it learned after its last batch, or during the poll that a stop cut off. */
  let outstanding: SchedulerBatch["outstanding"];
  /** This loop wrote the marker that is on disk now. */
  let ownMarker = false;
  /** It has written one before. From then on, what the store keeps in the marker after a clear is no evidence of an earlier process. */
  let tookOver = false;
  let pendingWrite: ReturnType<typeof prepareRun> | null = null;
  let pendingResult: RunResult | null = null;
  let pendingRequestId: string | null = null;

  const pendingGaps = (): HistoryGap[] => [
    ...(pendingBatch ?? []).map((tx): HistoryGap => ({
      source: options.source,
      signature: tx.signature,
      slot: tx.slot,
      reason: "unpersisted-batch",
    })),
    ...pendingFetchGaps,
  ];
  const recordMarker = (gaps: HistoryGap[]): void => {
    if (tookOver) options.store.recordPendingBatch(gaps, true);
    else options.store.recordPendingBatch(gaps);
    tookOver = true;
    ownMarker = true;
  };
  const clearMarker = (): void => {
    if (!ownMarker) return;
    options.store.clearPendingBatch();
    ownMarker = false;
  };
  const persistPendingMarker = (): void => {
    if (pendingMarkerRecorded) return;
    const gaps = pendingGaps();
    if (gaps.length === 0) return;
    // The marker precedes decoding and writes. A reopened store sees interrupted work even
    // when the provider's recent window has already advanced. It contains no transaction body.
    recordMarker([...gaps, ...waitingGaps]);
    pendingMarkerRecorded = true;
  };
  const takeWaitingGaps = (from: unknown): void => {
    outstanding = (from as SchedulerBatch | undefined)?.outstanding ?? outstanding;
    // A poll that did not get as far as listing says nothing about the rows that waited before it.
    if ((from as SchedulerBatch | undefined)?.waitingGaps === undefined) return;
    waitingGaps = fetchEvidence(from, options.source, "waitingGaps");
    waitingRecorded = false;
  };
  /** Waiting rows stay in the marker between polls, so a stop or a crash leaves them on record. */
  const persistWaitingGaps = (): void => {
    if (waitingRecorded) return;
    if (waitingGaps.length > 0) recordMarker(waitingGaps);
    else clearMarker();
    waitingRecorded = true;
  };
  const persistRejectedFetchGaps = (): void => {
    if (pendingRejectedFetchGaps.length === 0) return;
    options.store.recordHistoryGaps(pendingRejectedFetchGaps, true);
    pendingRejectedFetchGaps = [];
  };
  /**
   * A look back can end after its batch, with rows and losses that no batch has carried, and the stop can cut off a poll
   * that has listed some. No poll follows, so ask now. False means that the deadline came first: what is missing is not known.
   */
  const takeOutstanding = async (): Promise<boolean> => {
    if (outstanding === undefined) return true;
    const deadline = stopDeadline;
    let expire!: () => void;
    // One turn later, so that an answer which is already there still counts.
    const expired = new Promise<undefined>((resolve) => { expire = () => { setImmediate(resolve, undefined); }; });
    if (deadline?.aborted) expire();
    else deadline?.addEventListener("abort", expire, { once: true });
    const evidence = await Promise.race([expired, Promise.resolve().then(outstanding)
      .catch((): Pick<SchedulerBatch, "historyGaps" | "waitingGaps"> => ({ historyGaps: [{ slot: null, reason: "fetch-unavailable" }] }))]);
    deadline?.removeEventListener("abort", expire);
    if (evidence === undefined) return false;
    pendingRejectedFetchGaps = pendingRejectedFetchGaps.concat(fetchEvidence(evidence, options.source));
    const now = evidence.waitingGaps === undefined ? waitingGaps : fetchEvidence(evidence, options.source, "waitingGaps");
    if (!isDeepStrictEqual(now, waitingGaps)) {
      waitingGaps = now;
      waitingRecorded = false;
      // The marker of a batch that could not be written has to name these rows too.
      pendingMarkerRecorded = false;
    }
    return true;
  };

  const status = (): SchedulerStatus => ({
    running,
    runs,
    failures,
    consecutiveFailures,
    lastRunAt,
    lastSuccessAt,
    freshnessWindowMs,
    loopFailed,
    nextDelayMs,
    lastError,
    pendingTransactions: pendingBatch?.length ?? 0,
    history: options.store.historyStatus([...pendingGaps(), ...pendingRejectedFetchGaps, ...waitingGaps]),
    lastBatch,
  });

  const loop = async (): Promise<void> => {
    while (running) {
      const proceed = await withRequestId(pendingRequestId ??= newRequestId(), async () => {
        const startedAt = now();
        try {
          // Do not request new history until the currently known gap evidence is written.
          persistRejectedFetchGaps();
          if (pendingBatch === null) persistWaitingGaps();
          // A fetcher may only deliver a transaction once. Retain the batch and its evidence until
          // preparation and persistence succeed. A failed append retries writes, not decoding.
          if (pendingBatch === null) {
            try {
              pendingBatch = await options.fetchBatch(controller.signal);
            } catch (error) {
              pendingRejectedFetchGaps = fetchEvidence(error, options.source);
              takeWaitingGaps(error);
              // A cancelled poll is no failure, but it may have listed some rows. stop() asks for them and writes them.
              if (!controller.signal.aborted) {
                if (pendingRejectedFetchGaps.length === 0 && !unknownFetchFailureRecorded) {
                  pendingRejectedFetchGaps.push(unknownFetchGap(options.source));
                  unknownFetchFailureRecorded = true;
                }
                try {
                  persistRejectedFetchGaps();
                  persistWaitingGaps();
                } catch {
                  // Retain gap evidence and retry before another poll. Keep the original fetch
                  // failure for the current diagnostic; a subsequent write failure is reported.
                }
              }
              throw error;
            }
            unknownFetchFailureRecorded = false;
            pendingFetchGaps = fetchEvidence(pendingBatch, options.source);
            takeWaitingGaps(pendingBatch);
          }
          const batch = pendingBatch;
          if (stopDeadline?.aborted) {
            // Do not write late work (including diagnostics) past the shutdown deadline.
            // Retain its identity in status and reject stop instead of claiming it was persisted.
            return false;
          }
          persistPendingMarker();
          if (batch.length > 0 || pendingFetchGaps.length > 0) {
            const write = pendingWrite ??= prepareRun(options.store, batch, options.source, options.decode, {
              maxDecodeAttempts, logger: options.logger, metrics: options.metrics,
            });
            pendingResult ??= write();
          }
          // Only take the batch out of the marker after successful event and gap persistence.
          if (pendingMarkerRecorded) waitingRecorded = false;
          persistWaitingGaps();
          if (pendingResult !== null) {
            const result = pendingResult;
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
          pendingResult = null;
          pendingFetchGaps = [];
          pendingMarkerRecorded = false;
          pendingRequestId = null;
          runs += 1;
          consecutiveFailures = 0;
          nextDelayMs = options.intervalMs;
          lastRunAt = startedAt;
          lastSuccessAt = now();
          lastError = null;
        } catch (error) {
          // Cancellation requested by stop is expected, not a provider failure.
          if (controller.signal.aborted && (error === controller.signal.reason ||
            (error instanceof Error && error.name === "AbortError"))) return false;
          failures += 1;
          consecutiveFailures += 1;
          lastRunAt = startedAt;
          const code = diagnosticCode(error);
          lastError = code;
          nextDelayMs = Math.min(options.intervalMs * 2 ** consecutiveFailures, maxBackoffMs);
          reportFailure();
          // Diagnostics are observers, not part of the retry loop. Handle both a synchronous
          // throw and a rejected async observer without waiting for diagnostic delivery.
          try {
            void Promise.resolve(options.onError?.(diagnosticError(code))).catch(() => {});
          } catch {
            // Keep the provider/write failure and its backoff, even if reporting it fails.
          }
        }
        return true;
      });
      if (!proceed || !running) break;
      await sleepUntilStopped(nextDelayMs, controller.signal, options.sleep);
    }
  };

  currentBatch = loop().catch((error: unknown) => {
    // an unexpected throw outside the try is a bug in this loop, not a provider outage
    lastError = diagnosticCode(error);
    running = false;
    loopFailed = true;
    withRequestId(pendingRequestId ?? newRequestId(), reportFailure);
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
      const complete = await takeOutstanding();
      if (!stopDeadline?.aborted) {
        try {
          persistRejectedFetchGaps();
          persistPendingMarker();
          if (pendingGaps().length === 0) persistWaitingGaps();
        } catch {
          // A store failure must not turn lost pending work into a successful shutdown.
          // Keep it in memory status even if the diagnostic cannot be persisted.
          throw new Error("indexer stopped with unpersisted history evidence");
        }
      }
      if (!complete || pendingGaps().length > 0 || pendingRejectedFetchGaps.length > 0 || (!waitingRecorded && waitingGaps.length > 0)) {
        throw new Error("indexer stopped with unpersisted history");
      }
    },
  };
}
