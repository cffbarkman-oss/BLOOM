import { consume, type RateLimitState, type RouteMatch } from "@bark/api";

/** One process-wide ceiling and shared caller/route windows for every HTTP adapter. */
export function createRateLimiter(now: number) {
  const globalLimit = 6_000;
  const fallbackLimit = { max: 120, windowSeconds: 60 };
  let globalState: RateLimitState = { limit: globalLimit, remaining: globalLimit, resetAt: now + 60 };
  const windows = new Map<string, RateLimitState>();

  return {
    consumeGlobal(at: number): RateLimitState {
      if (at >= globalState.resetAt) {
        // Retain only live windows; the global ceiling bounds new entries per minute.
        for (const [id, window] of windows) {
          if (window.resetAt <= at) windows.delete(id);
        }
      }
      globalState = consume(globalLimit, globalState.remaining, globalState.resetAt, at);
      return globalState;
    },
    consumeRoute(match: RouteMatch | null, principalId: string | null, at: number): RateLimitState {
      const policy = match?.route.rateLimit ?? fallbackLimit;
      // Never index by raw URL, route parameters or presented credentials.
      const windowId = JSON.stringify([match?.route.method ?? null, match?.route.path ?? null, principalId]);
      const window = windows.get(windowId);
      const state = consume(
        policy.max,
        window?.remaining ?? policy.max,
        window?.resetAt ?? at,
        at,
        policy.windowSeconds,
      );
      windows.set(windowId, state);
      return state;
    },
  };
}

export type ConsumeRouteWindow = ReturnType<typeof createRateLimiter>["consumeRoute"];
