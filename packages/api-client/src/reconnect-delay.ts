/** Reconnect timing for a long-lived read. Pure: no timer, clock or network.
 *
 * Every wait is a floor plus a random share of its own window. The floor is what the server
 * asked for; the window keeps many clients that lost the same server from returning together. */

/** setTimeout turns a longer delay into one millisecond; `longestTimeoutMs` in index.ts is the same limit. */
const longestDelayMs = 2_147_483_647;

export const RECONNECT = Object.freeze({
  baseMs: 1_000,
  capMs: 30_000,
  /** A stream that lasted this long was healthy. */
  healthyMs: 30_000,
  /** First window when the server never sent `retry:`. */
  unknownMs: 5_000,
  /** Spread for waits that many clients share. */
  spreadMs: 10_000,
});

/** An absent, non-finite, zero or negative wait asks for nothing. */
const positive = (value: number | undefined): number =>
  value !== undefined && Number.isFinite(value) && value > 0 ? value : 0;

/** A broken random source waits the full window. */
const share = (random: () => number): number => {
  const drawn = random();
  return drawn >= 0 && drawn < 1 ? drawn : 1;
};

const delay = (floorMs: number, windowMs: number, random: () => number): number =>
  Math.min(longestDelayMs, Math.ceil(floorMs + share(random) * windowMs));

export interface ReconnectInput {
  /** Attempts in a row without a healthy stream; see `failuresAfter`. */
  readonly failures: number;
  /** The last SSE `retry:` value, in milliseconds. */
  readonly serverRetryMs?: number | undefined;
  /** `Retry-After` of a 429 or 503, in seconds. */
  readonly retryAfterSeconds?: number | undefined;
}

/** Whole milliseconds to wait before the next connection attempt. Never below `retry:` or
 * `Retry-After`, up to the longest delay that setTimeout honours. */
export function reconnectDelayMs(input: ReconnectInput, random: () => number = Math.random): number {
  const failures = Number.isSafeInteger(input.failures) && input.failures > 0 ? input.failures : 0;
  const retryMs = positive(input.serverRetryMs);
  const afterMs = positive(input.retryAfterSeconds) * 1_000;
  const grown = Math.min(RECONNECT.capMs, RECONNECT.baseMs * 2 ** Math.min(failures, 5));
  const windowMs = afterMs > 0 ? Math.max(RECONNECT.spreadMs, grown)
    : failures === 0 && retryMs === 0 ? RECONNECT.unknownMs : grown;
  return delay(Math.max(retryMs, afterMs), windowMs, random);
}

/** The failure count after a stream or an attempt ended; an attempt that never opened streamed
 * for 0 ms. A planned `bye` is not a failure. Only a healthy stream resets the count. */
export function failuresAfter(failures: number, ended: { readonly streamedMs: number; readonly planned: boolean }): number {
  if (ended.streamedMs >= RECONNECT.healthyMs) return 0;
  return ended.planned ? failures : failures + 1;
}

/** Whole milliseconds to wait before re-reading `/trades`. The first read of a page load is
 * immediate unless it was rate limited. */
export function catchUpDelayMs(first: boolean, retryAfterSeconds?: number, random: () => number = Math.random): number {
  const afterMs = positive(retryAfterSeconds) * 1_000;
  return first && afterMs === 0 ? 0 : delay(afterMs, RECONNECT.spreadMs, random);
}
