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

/** The replay partition of an event, and of the stream coverage made from it. */
export const partitionKey = ({chain, commitment}: {readonly chain: string; readonly commitment: Commitment}): string =>
  JSON.stringify([chain, commitment]);

/** Coverage of one whole partition. Takes its events deduplicated and in replay order. */
export function streamCoverageOf(ordered: readonly FixtureEvent[]): StreamCoverage {
  const first = ordered[0]!;
  const gaps = slotGaps(ordered as FixtureEvent[]);
  return {
    chain: first.chain, commitment: first.commitment,
    window: {from: first.slot, to: ordered[ordered.length - 1]!.slot},
    coverage: "partial",
    gaps: gaps.map(gap => ({...gap, status: "unknown", coverage: "unknown",
      source: null, observedAt: null, evidence: null, commitment: first.commitment})),
    // Reuse the backfill helper for missing-slot counts only. No backfill is executed.
    missingSlots: missingSlotCount(gaps),
  };
}

/** How much of the wanted data was observed. "complete" always needs a stated extent to be complete for. */
export type DataCoverage = "complete" | "partial" | "unknown";
export interface WindowCoverage {
  readonly coverage: DataCoverage;
  /** Slots without any observation. Null when there is no stream to count them in. */
  readonly missingSlots: number | null;
}

/** Measure streams against one requested slot window, each stream once: all rows of a page share a few.
 * "complete" means that every requested slot holds an observation. It says nothing about further events
 * in those slots. A stream that never reaches the window is "unknown" for it. Without a window only the
 * observed extent is there to look at, and that never proves completeness: "partial" at best. */
export function windowCoverageReader(window?: SlotRange): (stream: StreamCoverage | null) => WindowCoverage {
  const requested = window === undefined ? null : {from: window.from, to: window.to};
  const requestedSlots = requested === null ? null : missingSlotCount([requested]); // Refuses an invalid range.
  const measured = new Map<StreamCoverage, WindowCoverage>();
  const measure = (stream: StreamCoverage): WindowCoverage => {
    if (requested === null) return {coverage: "partial", missingSlots: stream.missingSlots};
    const unobserved = [{from: 0, to: stream.window.from - 1}, ...stream.gaps,
      {from: stream.window.to + 1, to: Number.MAX_SAFE_INTEGER}]
      .map(({from, to}) => ({from: Math.max(from, requested.from), to: Math.min(to, requested.to)}))
      .filter(({from, to}) => from <= to);
    const missingSlots = missingSlotCount(unobserved);
    return {coverage: missingSlots === 0 ? "complete" : missingSlots === requestedSlots ? "unknown" : "partial", missingSlots};
  };
  return stream => {
    if (stream === null) return {coverage: "unknown", missingSlots: null};
    const known = measured.get(stream);
    if (known) return known;
    const coverage = measure(stream);
    measured.set(stream, coverage);
    return coverage;
  };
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
    const key = partitionKey(event);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(event);
    else buckets.set(key, [event]);
  }
  const events: FixtureEvent[] = [];
  const streamCoverage: StreamCoverage[] = [];
  for (const key of [...buckets.keys()].sort()) {
    const ordered = orderEvents(dedupe(buckets.get(key)!)) as FixtureEvent[];
    streamCoverage.push(streamCoverageOf(ordered));
    // Spreading would pass one call argument per event and overflow the stack on a large partition.
    for (const item of ordered) events.push(item);
  }
  return { events: orderEvents(events) as FixtureEvent[], streamCoverage };
}
