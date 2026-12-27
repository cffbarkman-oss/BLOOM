/**
 * When a poll holds back from the provider.
 */
import type { FetchLike } from "./fetcher.js";

const MAX_PAUSE_MS = 3_600_000;

export interface Pause {
  active(): boolean;
  /** It went wrong: pause, twice as long as last time if that pause ended only recently. */
  fail(): void;
}

/** Remembers that a provider cannot do something, so that it is not tried on every poll. */
export function createPause(firstMs: number): Pause {
  let length = 0;
  let until = -Infinity;
  return {
    active: () => performance.now() < until,
    fail() {
      const now = performance.now();
      if (now >= until) length = now < until + length ? Math.min(MAX_PAUSE_MS, 2 * length) : firstMs;
      until = now + length;
    },
  };
}

/** Under 8 requests per second. The smallest plans allow 10. */
const PACE_MS = 130;

const BURST = 8;

/** Refusals this close together belong to one burst. Polls are further apart. */
const ONE_BURST_MS = 2_000;

/** A second refused burst this soon is a provider that counts. */
const AGAIN_MS = 60_000;

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
}

/**
 * Pass requests through untouched until the provider refuses two bursts with 429 within a minute. Then
 * start them one per PACE_MS for a while: a provider that counts per second refuses the same burst every
 * time, and several requests of it. One 429 in a burst is chance, however often it happens, and changes
 * nothing, because spacing makes a full page take longer. A refusal when requests came no faster than
 * that is an outage, and waiting between them would not help.
 * So a refusal of a spaced request does not make the spacing last longer either.
 */
export function paceAfterRefusal(fetchImpl: FetchLike): FetchLike {
  const pause = createPause(60_000);
  let lastDispatchedAt = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waiting: Array<{
    signal?: AbortSignal;
    onAbort?: () => void;
    run: () => void;
  }> = [];
  let starts: number[] = [];
  let refusedAt = -Infinity;
  let firstAt = -Infinity;
  let inThisBurst = 0;

  const partOfBurst = (startedAt: number): boolean => {
    for (let i = 0; i + BURST - 1 < starts.length; i += 1) {
      const from = starts[i]!;
      const to = starts[i + BURST - 1]!;
      if (to - from < (BURST - 1) * PACE_MS && startedAt >= from && startedAt <= to) return true;
    }
    return false;
  };

  const refused = () => {
    const now = performance.now();
    if (now - firstAt >= ONE_BURST_MS) {
      firstAt = now;
      inThisBurst = 0;
    }
    inThisBurst += 1;
    // The second 429 makes it a refused burst. The first may be chance, and later ones add nothing.
    if (inThisBurst !== 2) return;
    // Right after a time of spacing, one refused burst is enough.
    if (now - Math.max(refusedAt, lastDispatchedAt + PACE_MS) < AGAIN_MS) pause.fail();
    refusedAt = now;
  };

  const send: FetchLike = (url, init) => {
    const startedAt = performance.now();
    starts.push(startedAt);
    if (starts.length > BURST * 4) starts = starts.slice(-BURST * 2);
    const answer = fetchImpl(url, init);
    Promise.resolve(answer).then((response) => {
      if (response.status === 429 && partOfBurst(startedAt)) refused();
    }, () => {});
    return answer;
  };

  const dispatchOne = () => {
    timer = undefined;
    if (waiting.length === 0) return;
    const next = waiting.shift()!;
    if (next.signal && next.onAbort) next.signal.removeEventListener("abort", next.onAbort);
    lastDispatchedAt = performance.now();
    next.run();
    if (waiting.length > 0) {
      timer = setTimeout(dispatchOne, PACE_MS);
    }
  };

  const pump = () => {
    if (timer !== undefined || waiting.length === 0) return;
    const wait = Math.max(0, lastDispatchedAt + PACE_MS - performance.now());
    timer = setTimeout(dispatchOne, wait);
  };

  return (url, init) => {
    if (!pause.active()) return send(url, init);
    if (init.signal?.aborted) return Promise.reject(abortError(init.signal));
    return new Promise<Awaited<ReturnType<FetchLike>>>((resolve, reject) => {
      const entry: {
        signal?: AbortSignal;
        onAbort?: () => void;
        run: () => void;
      } = {
        signal: init.signal,
        run: () => {
          if (init.signal?.aborted) {
            reject(abortError(init.signal));
            return;
          }
          try {
            Promise.resolve(fetchImpl(url, init)).then(resolve, reject);
          } catch (error) {
            reject(error);
          }
        },
      };
      if (init.signal) {
        const onAbort = () => {
          const idx = waiting.indexOf(entry);
          if (idx >= 0) waiting.splice(idx, 1);
          init.signal?.removeEventListener("abort", onAbort);
          if (waiting.length === 0 && timer !== undefined) {
            clearTimeout(timer);
            timer = undefined;
          }
          reject(abortError(init.signal!));
        };
        entry.onAbort = onAbort;
        init.signal.addEventListener("abort", onAbort, { once: true });
      }
      waiting.push(entry);
      pump();
    });
  };
}
