/**
 * A per-chat rate limit for commands.
 *
 * A chat can send as fast as a user can type and as fast as a script can post; both look the same to a bot. The
 * limiter is a sliding one-minute window per chat, kept in memory, with the retry delay computed from the oldest
 * hit still inside the window so the answer is actionable rather than "slow down".
 */

export interface ChatRateLimiterOptions {
  /** Hits allowed per rolling minute per chat. Default 20. */
  maxPerMinute?: number;
}

export type RateDecision =
  | { ok: true; remaining: number }
  | { ok: false; retryAfterSeconds: number };

export class ChatRateLimiter {
  private readonly maxPerMinute: number;
  private readonly hits = new Map<string, number[]>();

  constructor(options: ChatRateLimiterOptions = {}) {
    this.maxPerMinute = options.maxPerMinute ?? 20;
    if (!Number.isInteger(this.maxPerMinute) || this.maxPerMinute <= 0) throw new Error("maxPerMinute must be a positive integer");
  }

  allow(chatId: string, now: number): RateDecision {
    if (chatId.length === 0) throw new Error("chatId must not be empty");
    if (!Number.isInteger(now) || now < 0) throw new Error("now must be a non-negative integer");
    const cutoff = now - 60;
    const recent = (this.hits.get(chatId) ?? []).filter((at) => at > cutoff);
    if (recent.length >= this.maxPerMinute) {
      this.hits.set(chatId, recent);
      return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil(60 - (now - (recent[0] as number)))) };
    }
    recent.push(now);
    this.hits.set(chatId, recent);
    return { ok: true, remaining: this.maxPerMinute - recent.length };
  }
}
