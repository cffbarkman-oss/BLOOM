/**
 * A bounded set of event keys.
 *
 * The engine needs to remember which events it has already evaluated, or a retried batch notifies
 * twice. Remembering them forever is a memory leak with a friendly name; dropping them silently is
 * a correctness bug with a friendly name. This does neither: it keeps the most recent keys up to a
 * stated capacity and counts every eviction, so the trade-off is visible.
 *
 * The consequence is stated rather than hidden: once a key is evicted, a very late duplicate of that
 * event can fire again. The size of the window is the caller's choice, and the count of evictions is
 * how they find out it was too small.
 */

export interface SeenStats {
  size: number;
  capacity: number;
  evictions: number;
}

export class BoundedSeenSet {
  private readonly keys = new Map<string, true>();
  private evicted = 0;

  constructor(private readonly capacity = 100_000) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new Error("a seen-set needs a positive integer capacity, got " + String(capacity));
    }
  }

  /** True when the key is present; refreshes its recency, because a re-seen key is a recent one. */
  has(key: string): boolean {
    if (!this.keys.has(key)) return false;
    this.keys.delete(key);
    this.keys.set(key, true);
    return true;
  }

  /** Membership without refreshing retention order (used by first-touch history). */
  contains(key: string): boolean {
    return this.keys.has(key);
  }

  /** An owned snapshot; callers cannot mutate the indexed membership. */
  snapshot(): Record<string, true> {
    return Object.fromEntries(this.keys);
  }

  /** Adds a key, evicting the least recently used when at capacity. */
  add(key: string): void {
    if (this.keys.has(key)) {
      this.keys.delete(key);
      this.keys.set(key, true);
      return;
    }
    while (this.keys.size >= this.capacity) {
      const oldest = this.keys.keys().next();
      if (oldest.done === true) break;
      this.keys.delete(oldest.value);
      this.evicted += 1;
    }
    this.keys.set(key, true);
  }

  stats(): SeenStats {
    return { size: this.keys.size, capacity: this.capacity, evictions: this.evicted };
  }
}
