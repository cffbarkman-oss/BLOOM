/**
 * The backfill loop: plan, fetch, persist events, save progress, mark done, repeat.
 *
 * The provider is injected, so this runs against a test double and against a real stream client with the same
 * code. Events must be durable before their checkpoint; a crash between the two writes must only cause
 * an idempotent replay, never a missing batch. Use one writer per checkpoint and its event store.
 */

import { planBackfill, type BackfillOptions, type EventEnvelopeLike, type SlotRange } from "./backfill.js";
import { BackfillProgress } from "./backfill-progress.js";

export interface BackfillSink<T> {
  /** Commit the batch durably using canonical occurrence keys. Record conflicts and throw/reject
   * if the batch cannot establish coverage (including contradictory replay). */
  commitEvents(events: EventEnvelopeLike<T>[]): void | Promise<void>;
  /** Persist the checkpoint durably. Throw/reject on failure. */
  saveProgress(state: SlotRange[]): void | Promise<void>;
}

export interface BackfillRunResult<T = unknown> {
  /** Batches that were planned and not already covered. */
  planned: number;
  /** Batches whose events and checkpoint were successfully persisted. */
  completed: number;
  /** Events committed to the sink in this run, including any batch whose checkpoint save failed. */
  events: EventEnvelopeLike<T>[];
  /** Present when a batch failed; the failing batch is NOT marked done in memory. */
  failed?: { range: SlotRange; error: string };
}

export async function runBackfill<T>(
  gaps: SlotRange[],
  progress: BackfillProgress,
  provider: (batch: SlotRange) => Promise<EventEnvelopeLike<T>[]>,
  sink: BackfillSink<T>,
  options: BackfillOptions = {},
): Promise<BackfillRunResult<T>> {
  if (typeof sink?.commitEvents !== "function" || typeof sink?.saveProgress !== "function") {
    throw new TypeError("backfill requires commitEvents and saveProgress callbacks");
  }
  const pending = progress.remaining(planBackfill(gaps, options));
  const events: EventEnvelopeLike<T>[] = [];
  let completed = 0;
  for (const batch of pending) {
    try {
      const replayed = await provider(batch);
      await sink.commitEvents(replayed);
      // One push per event: spreading a large batch into call arguments overflows the stack after the commit.
      for (const event of replayed) events.push(event);
      const next = BackfillProgress.fromJSON(progress.toJSON());
      next.markDone(batch);
      await sink.saveProgress(next.toJSON());
      progress.markDone(batch);
      completed += 1;
    } catch (error) {
      return { planned: pending.length, completed, events, failed: { range: batch, error: error instanceof Error ? error.message : String(error) } };
    }
  }
  return { planned: pending.length, completed, events };
}
