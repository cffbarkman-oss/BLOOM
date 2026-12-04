/**
 * Graceful shutdown.
 *
 * Begin stopping the indexer, stop accepting connections, then wait for both indexing and HTTP
 * requests to finish. Both share one deadline: a stalled provider must not keep this process
 * serving traffic indefinitely, nor leave the HTTP close with a second timeout.
 */

import type { Server } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

export interface ShutdownOptions {
  /** The indexing loop, if this process owns one. The signal aborts at the shutdown deadline. */
  indexer?: { stop(deadline?: AbortSignal): Promise<void> };
  /** Total time to wait for the indexer and HTTP close. Defaults to 5s. Zero forces immediate close. */
  timeoutMs?: number;
  /** Injected for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Monotonic clock in milliseconds, injected for tests. */
  now?: () => number;
}

export interface ShutdownResult {
  /** True when HTTP close and every in-flight request finished before the deadline. */
  drained: boolean;
  waitedMs: number;
  /** True when an indexer was stopped before the deadline. */
  stoppedIndexer: boolean;
  /** Indexer outcome, independent of the HTTP drain outcome. */
  indexerStatus: "absent" | "stopped" | "timed-out" | "failed";
}

/** inFlight() is attached to the server by createServer. */
type ServerWithInFlight = Server & { inFlight?: () => number };

export async function closeGracefully(server: Server, options: ShutdownOptions = {}): Promise<ShutdownResult> {
  const timeoutMs = options.timeoutMs ?? 5_000;
  // Node timers clamp invalid or overflowing delays to 1ms.
  if (!Number.isInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 2 ** 31 - 1) {
    throw new RangeError("timeoutMs must be an integer between 0 and 2147483647");
  }

  const now = options.now ?? (() => performance.now());
  const startedAt = now();
  const deadlineAt = startedAt + timeoutMs;
  const deadline = new AbortController();
  const timers = new AbortController();
  const sleep = options.sleep ?? (async (ms: number) => {
    try {
      await delay(ms, undefined, { signal: timers.signal });
    } catch (error) {
      if (!timers.signal.aborted) throw error;
    }
  });
  const expired = () => deadline.signal.aborted || now() >= deadlineAt;
  const timedOut = sleep(timeoutMs).then(() => {
    if (!timers.signal.aborted) deadline.abort();
  });

  const state: { drained: boolean; indexerStatus: ShutdownResult["indexerStatus"] } = {
    drained: false,
    indexerStatus: options.indexer === undefined ? "absent" : "timed-out",
  };

  try {
    const stopping = (async () => {
      if (options.indexer === undefined) return;
      try {
        await options.indexer.stop(deadline.signal);
        if (!expired()) state.indexerStatus = "stopped";
      } catch {
        if (!expired()) state.indexerStatus = "failed";
      }
    })();

    // Stop accepting connections immediately, even if the indexer is stuck.
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeIdleConnections();

    const draining = closed.then(async () => {
      const inFlight = (server as ServerWithInFlight).inFlight;
      while (!expired() && inFlight !== undefined && inFlight() > 0) {
        await sleep(Math.max(0, Math.min(10, deadlineAt - now())));
      }
      if (!expired()) state.drained = true;
    });

    await Promise.race([Promise.all([stopping, draining]), timedOut]);
    if (expired()) deadline.abort();
    if (!state.drained) server.closeAllConnections();

    return {
      drained: state.drained,
      waitedMs: Math.round(now() - startedAt),
      stoppedIndexer: state.indexerStatus === "stopped",
      indexerStatus: state.indexerStatus,
    };
  } finally {
    // A successful fast shutdown must not leave the deadline timer keeping the process alive.
    timers.abort();
  }
}
