/**
 * The backfill loop: plan, fetch, mark done, save, repeat.
 *
 * The provider is injected, so this runs against a test double and against a real stream client with the same
 * code. State is saved after every successful batch, because a crash between batches must not lose the fact
 * that earlier ones completed - the same reason the watcher persists after each round.
 */

import { planBackfill, type BackfillOptions, type EventEnvelopeLike, type SlotRange } from "./backfill.js";
import type { BackfillProgress } from "./backfill-progress.js";

export interface BackfillRunResult<T = unknown> {
  /** Batches that were planned and not already covered. */
  planned: number;
  /** Batches successfully fetched and marked done. */
  completed: number;
  events: EventEnvelopeLike<T>[];
  /** Present when the provider failed; the failing batch is NOT marked done. */
  failed?: { range: SlotRange; error: string };
}

export async function runBackfill<T>(
  gaps: SlotRange[],
  progress: BackfillProgress,
  provider: (batch: SlotRange) => Promise<EventEnvelopeLike<T>[]>,
  save: (state: SlotRange[]) => void,
  options: BackfillOptions = {},
): Promise<BackfillRunResult<T>> {
  const pending = progress.remaining(planBackfill(gaps, options));
  const events: EventEnvelopeLike<T>[] = [];
  let completed = 0;
  for (const batch of pending) {
    try {
      const replayed = await provider(batch);
      events.push(...replayed);
      progress.markDone(batch);
      save(progress.toJSON());
      completed += 1;
    } catch (error) {
      return { planned: pending.length, completed, events, failed: { range: batch, error: error instanceof Error ? error.message : String(error) } };
    }
  }
  return { planned: pending.length, completed, events };
}
