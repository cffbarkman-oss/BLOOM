/** The limit on the wait for headers, and on each silence in the body. Other commands allow 15 s for a whole answer. */
export const QUIET_MS = 30_000;

interface Dispatcher { dispatch(options: object, handler: object): boolean }

/**
 * GET as fetch does, but give up on a silent server after QUIET_MS instead of fetch's own five minutes.
 *
 * This sets fetch's two existing limits, so a failure reads exactly as it always has. The first is the whole
 * wait for headers, also when they arrive line by line. The second is the longest gap between two pieces of
 * the body, counted on the raw connection: a body that keeps moving is never cut, also when it is compressed
 * and nothing can be decoded yet.
 *
 * Not for a command that measures the server (`lag`): there a very late answer is the evidence.
 */
export function fetchUnlessQuiet(url: string, fields: Record<string, string> = {}): Promise<Response> {
  // Node loads fetch, and with it the connection pool, on first use. Headers is part of it, so this comes first.
  const headers = new Headers(fields);
  // Without a pool to wrap, fetch keeps its own limits.
  const pool = (globalThis as Record<symbol, unknown>)[Symbol.for("undici.globalDispatcher.1")] as Dispatcher | undefined;
  if (typeof pool?.dispatch !== "function") return fetch(url, { headers });
  const dispatcher: Dispatcher = {
    dispatch: (options, handler) => pool.dispatch({ ...options, headersTimeout: QUIET_MS, bodyTimeout: QUIET_MS }, handler),
  };
  return fetch(url, { headers, dispatcher } as unknown as RequestInit);
}
