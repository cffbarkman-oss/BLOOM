/**
 * Graceful shutdown.
 *
 * Begin stopping the indexer, stop accepting connections, then wait for both indexing and HTTP
 * requests to finish. Both share one deadline: a stalled provider must not keep this process
 * serving traffic indefinitely, nor leave the HTTP close with a second timeout.
 *
 * "Before the deadline" means strictly before `timeoutMs` has passed on the shutdown clock. Work
 * that ends at the deadline, or is first seen there, counts as unfinished.
 */

import type { Server } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

export interface ShutdownOptions {
  /**
   * The indexing loop, if this process owns one. Its signal aborts at the shutdown deadline. With
   * `timeoutMs` 0 it is aborted before `stop` is called.
   */
  indexer?: { stop(deadline?: AbortSignal): Promise<void> };
  /**
   * Total time to wait for the indexer and HTTP close: an integer from 0 to 2147483647. Defaults
   * to 5s. Zero forces immediate close, so nothing counts as drained or stopped.
   */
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

/**
 * inFlight() is attached to the server by createServer. Without it the drain cannot tell when it
 * is safe to close a keep-alive connection, so such a connection stays open until Node's
 * keep-alive timeout or the deadline, and the result says so.
 */
type ServerWithInFlight = Server & { inFlight?: () => number };

/**
 * Marks a server whose shutdown is running. A second call joins that shutdown. Two independent
 * shutdowns would stop the indexer twice. The earlier deadline would also force-close requests
 * the other call could report as drained.
 */
const running = Symbol("closeGracefully.running");
type JoinableServer = Server & { [running]?: Promise<ShutdownResult> };

/** How often the drain polls the in-flight count while waiting for the HTTP close. */
const DRAIN_POLL_MS = 10;

/**
 * Stops the indexer and the HTTP server within one deadline. A call made while a shutdown of
 * the same server runs returns that shutdown's result and ignores its own options. A call made
 * after it finished starts a new shutdown, for example after the server listened again.
 */
export async function closeGracefully(server: Server, options: ShutdownOptions = {}): Promise<ShutdownResult> {
  const timeoutMs = options.timeoutMs ?? 5_000;
  // Node timers clamp invalid or overflowing delays to 1ms.
  if (!Number.isInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 2 ** 31 - 1) {
    throw new RangeError("timeoutMs must be an integer between 0 and 2147483647");
  }
  const joined = (server as JoinableServer)[running];
  if (joined !== undefined) return joined;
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
  // Abort the signal as soon as the deadline is seen to have passed, so the indexer never keeps a
  // live signal after this shutdown has counted it as timed out.
  const expired = () => {
    if (!deadline.signal.aborted && now() >= deadlineAt) deadline.abort();
    return deadline.signal.aborted;
  };
  // A zero timeout has already expired, so the indexer must never start on a live signal.
  if (timeoutMs === 0) deadline.abort();
  const timedOut = timeoutMs === 0 ? Promise.resolve() : sleep(timeoutMs).then(() => {
    if (!timers.signal.aborted) deadline.abort();
  });

  const state: { drained: boolean; indexerStatus: ShutdownResult["indexerStatus"] } = {
    drained: false,
    indexerStatus: options.indexer === undefined ? "absent" : "timed-out",
  };

  let settle!: (result: ShutdownResult) => void;
  let fail!: (error: unknown) => void;
  const outcome = new Promise<ShutdownResult>((resolve, reject) => { settle = resolve; fail = reject; });
  // The first caller receives any failure itself; joiners, if any, receive it through `outcome`.
  outcome.catch(() => undefined);
  // Set right before `try`, so the `finally` below always removes it.
  Reflect.defineProperty(server, running, { value: outcome, configurable: true });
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
    let closedAll = false;
    let wake = () => {};
    const closed = new Promise<void>((resolve) => server.close(() => {
      closedAll = true;
      resolve();
      wake();
    }));
    server.closeIdleConnections();

    const inFlight = (server as ServerWithInFlight).inFlight;
    const draining = (async () => {
      if (inFlight === undefined) {
        // Without the hook, only Node's close callback shows that the last request ended.
        await closed;
      } else {
        while (!expired() && !(closedAll && inFlight() === 0)) {
          // Wake at the next poll, or as soon as the HTTP close completes.
          await new Promise<void>((resolve) => {
            wake = resolve;
            sleep(Math.max(0, Math.min(DRAIN_POLL_MS, deadlineAt - now()))).then(resolve, resolve);
          });
          // close() closed only the connections that were idle when it ran. A keep-alive
          // connection whose response ended later stays open until keepAliveTimeout. That would
          // turn every drain with a request in flight into a timeout. So close newly idle
          // connections, but only once no request is in flight. An ended response may still be
          // flushing, and closing its socket would cut it.
          if (!closedAll && !expired() && inFlight() === 0) server.closeIdleConnections();
        }
      }
      if (!expired()) state.drained = true;
    })();

    await Promise.race([Promise.all([stopping, draining]), timedOut]);
    if (!state.drained) server.closeAllConnections();

    const result: ShutdownResult = {
      drained: state.drained,
      waitedMs: Math.round(now() - startedAt),
      stoppedIndexer: state.indexerStatus === "stopped",
      indexerStatus: state.indexerStatus,
    };
    settle(result);
    return result;
  } catch (error) {
    fail(error);
    throw error;
  } finally {
    // A successful fast shutdown must not leave the deadline timer keeping the process alive.
    timers.abort();
    Reflect.deleteProperty(server, running);
  }
}
