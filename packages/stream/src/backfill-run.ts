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
  /** Persist the whole checkpoint durably, in place of the stored one and everything appended to it. Throw/reject on failure. */
  saveProgress(state: SlotRange[]): void | Promise<void>;
  /**
   * Optional: durably append one finished range to the stored checkpoint. Throw/reject on failure. Without it,
   * every batch rewrites the whole checkpoint. A fragmented backfill then costs its batches times its ranges.
   *
   * To restore, pass the saved ranges and then the appended ones to `BackfillProgress.fromJSON`. Coverage is their
   * union, so a sink may store the new checkpoint first and drop the appended ranges in a second write: after a
   * crash between the two, a range found in both places counts once. Never drop them first. Leave out an entry
   * that a crash cut short; its batch is then fetched again.
   */
  appendProgress?(done: SlotRange): void | Promise<void>;
}

/** A checkpoint this small is cheap to rewrite, but replacing it is still dearer than an append. */
const MIN_APPENDS_BETWEEN_SAVES = 64;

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
  if (sink.appendProgress !== undefined && typeof sink.appendProgress !== "function") {
    throw new TypeError("backfill appendProgress must be a callback when it is present");
  }
  const pending = progress.remaining(planBackfill(gaps, options));
  const events: EventEnvelopeLike<T>[] = [];
  let completed = 0;
  // Each batch makes one checkpoint write. The first of a run is always the whole checkpoint: it replaces whatever an
  // earlier run or format left behind, even an entry that was cut short. The next whole one waits for as many appends
  // as the checkpoint has ranges, so both the entries written and the entries to restore stay linear.
  let appendsLeft = 0;
  for (const batch of pending) {
    try {
      const replayed = await provider(batch);
      await sink.commitEvents(replayed);
      // One push per event: spreading a large batch into call arguments overflows the stack after the commit.
      for (const event of replayed) events.push(event);
      if (sink.appendProgress !== undefined && appendsLeft > 0) {
        await sink.appendProgress({ from: batch.from, to: batch.to });
        appendsLeft -= 1;
      } else {
        const next = progress.toJSONWith(batch);
        appendsLeft = Math.max(MIN_APPENDS_BETWEEN_SAVES, next.length);
        await sink.saveProgress(next);
      }
      progress.markDone(batch);
      completed += 1;
    } catch (error) {
      return { planned: pending.length, completed, events, failed: { range: batch, error: error instanceof Error ? error.message : String(error) } };
    }
  }
  return { planned: pending.length, completed, events };
}
