/**
 * Graceful shutdown.
 *
 * A server that stops accepting connections but drops in-flight responses loses work that was already
 * paid for; a scheduler that keeps indexing after the process starts closing writes into a store the
 * next process may be reading. Both are cheap to get right and expensive to discover in production.
 *
 * Order matters:
 *
 *   1. stop the indexer, so nothing new is written while the process drains
 *   2. stop accepting connections
 *   3. wait for in-flight requests to finish, up to a deadline
 *
 * The deadline is not optional. A drain that waits forever is a process that cannot be restarted,
 * which is worse than dropping one response.
 */

import type { Server } from "node:http";

export interface ShutdownOptions {
  /** The indexing loop, if this process owns one. */
  indexer?: { stop(): Promise<void> };
  /** How long to wait for in-flight requests. Defaults to 5s. */
  timeoutMs?: number;
  /** Injected for tests. */
  sleep?: (ms: number) => Promise<void>;
}

export interface ShutdownResult {
  /** True when every in-flight request finished before the deadline. */
  drained: boolean;
  waitedMs: number;
  /** True when an indexer was stopped. */
  stoppedIndexer: boolean;
}

/** inFlight() is attached to the server by createServer. */
type ServerWithInFlight = Server & { inFlight?: () => number };

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function closeGracefully(server: Server, options: ShutdownOptions = {}): Promise<ShutdownResult> {
  const timeoutMs = options.timeoutMs ?? 5_000;
  const sleep = options.sleep ?? defaultSleep;
  const startedAt = Date.now();
  let stoppedIndexer = false;

  if (options.indexer !== undefined) {
    await options.indexer.stop();
    stoppedIndexer = true;
  }

  // close() stops accepting; idle keep-alive sockets would otherwise hold the process open
  const closed = new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  server.closeIdleConnections();

  const inFlight = (server as ServerWithInFlight).inFlight;
  let drained = true;
  if (inFlight !== undefined) {
    while (inFlight() > 0) {
      if (Date.now() - startedAt >= timeoutMs) {
        drained = false;
        break;
      }
      await sleep(10);
    }
  }

  // Node close() can wait on keep-alive sockets; the deadline applies to it too
  const race = await Promise.race([
    closed.then(() => "closed" as const),
    sleep(timeoutMs).then(() => "timeout" as const),
  ]);
  if (race === "timeout") {
    // a stuck socket must not prevent a restart; the deadline wins
    server.closeAllConnections();
    drained = false;
  }

  return { drained, waitedMs: Date.now() - startedAt, stoppedIndexer };
}
