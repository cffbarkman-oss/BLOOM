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

/**
 * Values that wait for a later answer, grouped by key.
 *
 * Bounded like the seen-set. Above `capacity` values, the group that has waited longest leaves whole.
 * The caller gets back what left, and `stats` counts it.
 */
export class BoundedHold<T> {
  private readonly groups = new Map<string, readonly T[]>();
  private size = 0;
  private evicted = 0;

  constructor(private readonly capacity: number) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) {
      throw new Error("a hold needs a positive integer capacity, got " + String(capacity));
    }
  }

  get(key: string): readonly T[] {
    return this.groups.get(key) ?? [];
  }

  /** Replaces one group; an empty one is forgotten. Returns the values that had to leave to make room. */
  set(key: string, values: readonly T[]): readonly T[] {
    this.replace(key, values);
    const left: T[] = [];
    for (const [oldest, group] of this.groups) {
      if (this.size <= this.capacity) break;
      this.replace(oldest, []);
      left.push(...group);
    }
    this.evicted += left.length;
    return left;
  }

  /** Takes out every value that `leaves` accepts, in the order their groups arrived. */
  take(leaves: (value: T) => boolean): readonly T[] {
    const taken: T[] = [];
    for (const [key, group] of this.groups) {
      const kept = group.filter(value => !leaves(value));
      if (kept.length === group.length) continue;
      taken.push(...group.filter(leaves));
      this.replace(key, kept);
    }
    return taken;
  }

  stats(): SeenStats {
    return { size: this.size, capacity: this.capacity, evictions: this.evicted };
  }

  private replace(key: string, values: readonly T[]): void {
    this.size += values.length - this.get(key).length;
    if (values.length === 0) this.groups.delete(key);
    else this.groups.set(key, values);
  }
}
