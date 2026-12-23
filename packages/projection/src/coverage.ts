import { dedupe, orderEvents, slotGaps, missingSlotCount, type SlotRange } from "@bark/stream";
import { assertFixtureEvent, type Commitment, type FixtureEvent } from "./source.js";

export interface UnknownInterval extends SlotRange {
  readonly status: "unknown";
  readonly coverage: "unknown";
  readonly source: null;
  readonly observedAt: null;
  readonly evidence: null;
  readonly commitment: Commitment;
}
export interface StreamCoverage {
  readonly chain: string;
  readonly commitment: Commitment;
  /** Only the observed window, not a claim of coverage before/after it. */
  readonly window: SlotRange;
  readonly coverage: "partial";
  readonly gaps: readonly UnknownInterval[];
  readonly missingSlots: number;
}

/** Partition before deduplication: a finalized observation is not a retry of a confirmed one.
 * Use the first event per id within a chain/commitment, as @bark/stream specifies.
 * orderEvents breaks every tie down to the canonical id, which is unique within a partition, so its
 * order needs no id pre-sort. Only the same id in two partitions still ties; the stable final sort
 * then keeps partition key order (chain, then commitment), whatever the delivery order was.
 */
export function prepareReplay(input: readonly FixtureEvent[]): {
  readonly events: readonly FixtureEvent[];
  readonly streamCoverage: readonly StreamCoverage[];
} {
  if (!Array.isArray(input)) throw new Error("Expected a fixture event array");
  const buckets = new Map<string, FixtureEvent[]>();
  for (const event of input) {
    assertFixtureEvent(event);
    const key = JSON.stringify([event.chain, event.commitment]);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(event);
    else buckets.set(key, [event]);
  }
  const events: FixtureEvent[] = [];
  const streamCoverage: StreamCoverage[] = [];
  for (const key of [...buckets.keys()].sort()) {
    const ordered = orderEvents(dedupe(buckets.get(key)!)) as FixtureEvent[];
    const first = ordered[0]!;
    const gaps = slotGaps(ordered);
    streamCoverage.push({
      chain: first.chain, commitment: first.commitment,
      window: {from: first.slot, to: ordered[ordered.length - 1]!.slot},
      coverage: "partial",
      gaps: gaps.map(gap => ({...gap, status: "unknown", coverage: "unknown",
        source: null, observedAt: null, evidence: null, commitment: first.commitment})),
      // Reuse the backfill helper for missing-slot counts only. No backfill is executed.
      missingSlots: missingSlotCount(gaps),
    });
    // Spreading would pass one call argument per event and overflow the stack on a large partition.
    for (const item of ordered) events.push(item);
  }
  return { events: orderEvents(events) as FixtureEvent[], streamCoverage };
}
