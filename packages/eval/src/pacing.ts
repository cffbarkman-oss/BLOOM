/**
 * Pacing for public endpoints.
 *
 * A batch of holder scans is hundreds of requests, and the public Solana RPC throttles a host that sends them
 * quickly: on 2026-11-23 a run of about two hundred requests was answered with connection failures for both
 * curl and node. The fix is not a second endpoint; it is to send fewer requests per minute, spread them with
 * jitter, and stop when the endpoint starts refusing.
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

export function pacingDelayMs(options: PacingOptions, random: () => number = Math.random): number {
  if (options.baseMs < 0 || options.jitterMs < 0) throw new Error("delays must not be negative");
  return Math.round(options.baseMs + random() * options.jitterMs);
}

/** Sliding-window budget: at most maxPerMinute requests in any 60-second window. */
export class RateBudget {
  private readonly stamps: number[] = [];

  constructor(private readonly maxPerMinute: number) {
    if (!Number.isInteger(maxPerMinute) || maxPerMinute < 1) throw new Error("maxPerMinute must be a positive integer");
  }

  /** True when a request may be sent now; a granted request is recorded immediately. */
  take(nowMs: number): boolean {
    const cutoff = nowMs - 60_000;
    while (this.stamps.length > 0 && this.stamps[0]! <= cutoff) this.stamps.shift();
    if (this.stamps.length >= this.maxPerMinute) return false;
    this.stamps.push(nowMs);
    return true;
  }
}

/** Waits for the budget to allow one request, then grants it. */
export async function acquire(budget: RateBudget, now: () => number = Date.now): Promise<void> {
  while (!budget.take(now())) {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}
