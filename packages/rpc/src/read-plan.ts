/**
 * What a poll may ask of the provider: which rows it reads how, and when it holds back.
 */
import type { FetchLike } from "./fetcher.js";

/** Rows of one slot. */
export interface SlotRows<Row> { slot: number; rows: Row[] }

/** Newest slot first. The rows of a slot keep their order. */
export function groupBySlot<Row extends { slot: number }>(rows: Iterable<Row>): Array<SlotRows<Row>> {
  const groups = new Map<number, SlotRows<Row>>();
  for (const row of rows) {
    const group = groups.get(row.slot);
    if (group === undefined) groups.set(row.slot, { slot: row.slot, rows: [row] });
    else group.rows.push(row);
  }
  return [...groups.values()].sort((a, b) => b.slot - a.slot);
}

/** Requests to read these rows singly: one each, and one per slot for the positions. */
export const singlesCost = (rows: ReadonlyArray<{ slot: number }>): number =>
  rows.length + new Set(rows.map((row) => row.slot)).size;

/**
 * The slots to read as whole blocks, newest first, so that everything fits in `budget` requests.
 *
 * Read singly, a slot costs one request per row and one for the positions. Whole, it costs one, but
 * megabytes. So a block is only planned when single reads do not fit, and then for the fullest slots.
 */
export function planBlocks<Row>(groups: ReadonlyArray<SlotRows<Row>>, budget: number): Array<SlotRows<Row>> {
  let cost = groups.reduce((sum, group) => sum + group.rows.length + 1, 0);
  const whole = new Set<SlotRows<Row>>();
  for (const group of [...groups].sort((a, b) => b.rows.length - a.rows.length)) {
    if (cost <= budget) break;
    whole.add(group);
    cost -= group.rows.length;
  }
  return groups.filter((group) => whole.has(group)).slice(0, budget);
}

/** The newest rows whose single reads and positions fit in `budget` requests. */
export function planSingles<Row>(groups: ReadonlyArray<SlotRows<Row>>, budget: number): Row[] {
  const rows: Row[] = [];
  let left = budget;
  for (const group of groups) {
    const fits = Math.min(group.rows.length, left - 1);
    if (fits < 1) break;
    rows.push(...group.rows.slice(-fits));
    left -= fits + 1;
  }
  return rows;
}

const MAX_PAUSE_MS = 3_600_000;

export interface Pause {
  active(): boolean;
  /** It went wrong: pause, twice as long as last time if that pause ended only recently. */
  fail(): void;
  /** It worked: a failure from now on is probably brief. */
  worked(): void;
}

/** Remembers that a provider cannot do something, so that it is not tried on every poll. */
export function createPause(firstMs: number, afterWorkingMs = firstMs): Pause {
  let shortest = firstMs;
  let length = 0;
  let until = -Infinity;
  return {
    active: () => performance.now() < until,
    fail() {
      const now = performance.now();
      if (now >= until) length = now < until + length ? Math.min(MAX_PAUSE_MS, 2 * length) : shortest;
      until = now + length;
    },
    worked() {
      shortest = afterWorkingMs;
      length = 0;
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
 *
 * `unsent` ends a request that still waits for its turn, and is looked at right before each one starts. It does nothing to one that was sent.
 */
export function paceAfterRefusal(fetchImpl: FetchLike): (...request: [...Parameters<FetchLike>, unsent?: AbortSignal]) => ReturnType<FetchLike> {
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

  return (url, init, unsent) => {
    if (unsent?.aborted) return Promise.reject(abortError(unsent));
    if (!pause.active()) return send(url, init);
    const signal = init.signal === undefined ? unsent : unsent === undefined ? init.signal : AbortSignal.any([init.signal, unsent]);
    if (signal?.aborted) return Promise.reject(abortError(signal));
    return new Promise<Awaited<ReturnType<FetchLike>>>((resolve, reject) => {
      const entry: {
        signal?: AbortSignal;
        onAbort?: () => void;
        run: () => void;
      } = {
        signal,
        run: () => {
          if (signal?.aborted) {
            reject(abortError(signal));
            return;
          }
          try {
            Promise.resolve(fetchImpl(url, init)).then(resolve, reject);
          } catch (error) {
            reject(error);
          }
        },
      };
      if (signal) {
        const onAbort = () => {
          const idx = waiting.indexOf(entry);
          if (idx >= 0) waiting.splice(idx, 1);
          signal.removeEventListener("abort", onAbort);
          if (waiting.length === 0 && timer !== undefined) {
            clearTimeout(timer);
            timer = undefined;
          }
          reject(abortError(signal));
        };
        entry.onAbort = onAbort;
        signal.addEventListener("abort", onAbort, { once: true });
      }
      waiting.push(entry);
      pump();
    });
  };
}
