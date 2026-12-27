/**
 * Pacing for public endpoints.
 *
 * A batch of holder scans is hundreds of requests, and the public Solana RPC throttles a host that sends them
 * quickly: on 2026-11-23 a run of about two hundred requests was answered with connection failures for both
 * curl and node. The fix is not a second endpoint; it is to send fewer requests per minute, spread them with
 * jitter, and stop when the endpoint starts refusing.
 *
 * Every input is checked before use, because a bad number fails silently otherwise. setTimeout fires after
 * 1 ms for a NaN delay or for one above 2^31 - 1 ms, which is no pacing at all. A NaN or infinite stamp never
 * leaves the budget's window, so the budget refuses every later request for good. A wrong shape (options that
 * are not an object, a random source that is not a function) throws TypeError; a value that is not a finite
 * number in range throws RangeError, and a refused call changes nothing.
 */

export interface PacingOptions {
  /** Base delay between requests. */
  baseMs: number;
  /** Extra uniform random delay, 0..jitterMs. */
  jitterMs: number;
  /** Hard cap on requests per rolling window. */
  maxPerMinute: number;
}

export const DEFAULT_PACING: PacingOptions = { baseMs: 1200, jitterMs: 400, maxPerMinute: 20 };

/** Longest delay setTimeout honours, about 24.8 days; it fires after 1 ms for any longer delay. */
const MAX_TIMER_DELAY_MS = 2_147_483_647;

function delayPartMs(name: "baseMs" | "jitterMs", value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new RangeError(`${name} must be a finite number of milliseconds`);
  if (value < 0) throw new RangeError(`${name} must not be negative`);
  return value;
}

/**
 * One delay in whole milliseconds, uniform in [baseMs, baseMs + jitterMs]. Each option is read once, and
 * random() is called once and only after the options pass; the draw must be a finite number in [0, 1].
 */
export function pacingDelayMs(options: PacingOptions, random: () => number = Math.random): number {
  if (typeof options !== "object" || options === null) throw new TypeError("options must be an object");
  const baseMs = delayPartMs("baseMs", options.baseMs);
  const jitterMs = delayPartMs("jitterMs", options.jitterMs);
  if (baseMs + jitterMs > MAX_TIMER_DELAY_MS) {
    throw new RangeError(`baseMs + jitterMs must not exceed ${MAX_TIMER_DELAY_MS} ms, the longest delay that setTimeout honours`);
  }
  if (typeof random !== "function") throw new TypeError("random must be a function");
  const draw: unknown = random();
  if (typeof draw !== "number" || !Number.isFinite(draw) || draw < 0 || draw > 1) {
    throw new RangeError("random() must return a finite number in [0, 1]");
  }
  return Math.round(baseMs + draw * jitterMs);
}

/** Sliding-window budget: at most maxPerMinute requests in any 60-second window. */
export class RateBudget {
  private readonly stamps: number[] = [];

  constructor(private readonly maxPerMinute: number) {
    if (!Number.isSafeInteger(maxPerMinute) || maxPerMinute < 1) {
      throw new RangeError("maxPerMinute must be a positive integer no larger than Number.MAX_SAFE_INTEGER");
    }
  }

  /**
   * True when a request may be sent now; a granted request is recorded immediately. nowMs must be a finite
   * number of milliseconds no further than Number.MAX_SAFE_INTEGER from zero. A NaN or infinite stamp would
   * never leave the window. Far beyond the safe range the cutoff rounds back to nowMs, and the window forgets
   * every request. A refused nowMs throws RangeError and records nothing.
   *
   * nowMs is a wall clock, so it may step backwards. A stamp ahead of nowMs is then moved back to nowMs: it
   * leaves the window at most 60 seconds after the step is seen, however large the step. Dropping it instead
   * would forget requests sent moments ago and let a full second batch through.
   */
  take(nowMs: number): boolean {
    if (!Number.isFinite(nowMs) || Math.abs(nowMs) > Number.MAX_SAFE_INTEGER) {
      throw new RangeError("nowMs must be a finite number of milliseconds no further than Number.MAX_SAFE_INTEGER from zero");
    }
    // Stamps ascend, so those ahead of the clock form a suffix and moving them keeps the order.
    for (let index = this.stamps.length - 1; index >= 0 && this.stamps[index]! > nowMs; index -= 1) this.stamps[index] = nowMs;
    const cutoff = nowMs - 60_000;
    while (this.stamps.length > 0 && this.stamps[0]! <= cutoff) this.stamps.shift();
    if (this.stamps.length >= this.maxPerMinute) return false;
    this.stamps.push(nowMs);
    return true;
  }
}

/**
 * Waits for the budget to allow one request, then grants it. A clock reading that take refuses rejects with
 * its RangeError at once, rather than corrupting the budget or waiting forever. After a backwards
 * clock step the grant comes about a minute after the first new reading at the latest.
 */
export async function acquire(budget: RateBudget, now: () => number = Date.now): Promise<void> {
  while (!budget.take(now())) {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}
