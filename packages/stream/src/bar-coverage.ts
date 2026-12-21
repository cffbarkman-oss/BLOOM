/**
 * Per-bucket stream coverage for chart bars (plan-03 chart-data-bar-coverage).
 *
 * barSlots (@bark/chart) says whether a bucket has a bar. It cannot say whether the stream read that
 * bucket at all, so a bucket inside a dropped stretch of slots looks like a quiet market. This module
 * lays the stream's open gaps over those buckets and gives each bucket a coverage label:
 *
 *   - "stream-gap": the bucket lies in the time span of a gap that has a recorded block time
 *     at both edges. A backfill of the gap's slots settles it.
 *   - "unbounded-gap": the bucket lies inside a gap that is open on one side (the host does not know
 *     where it starts or ends) or that has no recorded block time on one side. The span runs to the
 *     window edge on that side, because nothing says where it stops.
 *   - "no-open-gap": no reported gap reaches the bucket. This is not proof the bucket is complete: the
 *     gap detector reports what it can see, and a quiet source looks like a quiet market.
 *
 * Rules:
 *
 *   - Gaps are slot ranges and bars are time buckets. A gap is placed in time only through block
 *     times the host recorded (SlotTime anchors, for example its EventEnvelopes). Its first slot is no
 *     earlier than the block time of the nearest recorded slot at or before it, and its last slot no
 *     later than that of the nearest recorded slot at or after it. Slot times are never interpolated
 *     or estimated from a nominal slot length, so a long gap between two far-apart anchors marks the
 *     whole stretch between them. A recorded slot inside a gap (a late event) neither closes nor
 *     shrinks it: only a backfill does.
 *   - Filled slots clear: the ranges a backfill durably covered are removed from the gaps before
 *     anything else. A bucket that only a filled gap reached goes back to reading "no-open-gap".
 *   - An observed bar keeps its data unchanged and carries its bucket's coverage. A missing bucket
 *     stays missing: no price, volume or bar is filled in.
 *   - Where spans of both kinds reach one bucket, "unbounded-gap" wins: the less certain label is the
 *     one a bucket in both can honestly carry.
 *
 * Anchors must agree with Solana's clock, which does not move backwards along a fork: one block time
 * per slot, and block times that never decrease in slot order. Anchors that contradict it (mixed
 * forks or corrupt data) are refused rather than used to place gaps in time.
 *
 * Pure and deterministic, with no I/O and no clock.
 */

import { barSlots, bucketStart, INTERVAL_SECONDS, type BarSeries, type BarSlot } from "@bark/chart";
import type { SlotRange } from "./backfill.js";
import { normalizeSlotRanges, validateSlotRange } from "./slot-ranges.js";

export type BarCoverage = "no-open-gap" | "stream-gap" | "unbounded-gap";

/** A recorded slot and its block time in unix seconds, the clock bars use. An EventEnvelope fits as is. */
export interface SlotTime {
  slot: number;
  blockTime: number;
}

/**
 * A stretch of unread slots, inclusive. A null `from` says every slot up to `to` is unread (for
 * instance, history from before the stream started). A null `to` says every slot from `from` on is
 * unread (for instance, a source that dropped and has sent nothing since). A plain SlotRange,
 * such as an entry of GapDetector.openRanges(source), satisfies it as is.
 */
export interface CoverageGap {
  from: number | null;
  to: number | null;
}

export interface StreamCoverage {
  /**
   * Unread slots of the series' source, for example GapDetector.openRanges(source). Not openGaps():
   * its records keep their ranges as detected, so a partly filled gap would still show whole.
   */
  gaps: readonly CoverageGap[];
  /** Slots that a backfill durably covered, such as BackfillProgress.toJSON(). Every gap loses them first. */
  filled?: readonly SlotRange[];
  /** Recorded slots with their block times: the only input that places a gap in time at all. */
  anchors: readonly SlotTime[];
}

/** One run of unread slots placed in time. */
export interface GapTimeSpan {
  coverage: "stream-gap" | "unbounded-gap";
  /** The run's unread slots after filled ranges are removed; null on an open side. */
  slots: CoverageGap;
  /** Earliest block time a slot in the run can carry, inclusive; null when nothing bounds it. */
  from: number | null;
  /** Latest block time a slot in the run can carry, inclusive; null when nothing bounds it. */
  to: number | null;
}

/** A barSlots slot with the coverage of its bucket. */
export type CoveredBarSlot = BarSlot & { coverage: BarCoverage };

const LAST_SLOT = Number.MAX_SAFE_INTEGER;

interface UnreadRun extends SlotRange {
  openStart: boolean;
  openEnd: boolean;
}

interface AnchorIndex {
  slots: number[];
  times: number[];
}

function isOrdinal(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function checkSide(value: unknown, side: "from" | "to"): asserts value is number | null {
  if (value === null) return;
  if (value === undefined) throw new TypeError("coverage gap needs " + side + " (null for an open side)");
  if (!isOrdinal(value)) throw new RangeError("coverage gap " + side + " must be a nonnegative safe integer slot");
}

/** Sorted, de-duplicated anchors; refuses a slot with two block times or a block time that goes backwards. */
function indexAnchors(anchors: readonly SlotTime[]): AnchorIndex {
  if (!Array.isArray(anchors)) throw new TypeError("coverage anchors must be an array");
  for (const anchor of anchors) {
    if (typeof anchor !== "object" || anchor === null) throw new TypeError("coverage anchor must be an object");
    if (!isOrdinal(anchor.slot)) throw new RangeError("anchor slot must be a nonnegative safe integer");
    if (!isOrdinal(anchor.blockTime)) throw new RangeError("anchor blockTime must be nonnegative whole unix seconds");
  }
  const sorted = [...anchors].sort((a, b) => a.slot - b.slot);
  const index: AnchorIndex = { slots: [], times: [] };
  for (const { slot, blockTime } of sorted) {
    const last = index.slots.length - 1;
    if (last >= 0 && index.slots[last] === slot) {
      if (index.times[last] !== blockTime) throw new RangeError("anchor slot " + slot + " has two block times");
      continue;
    }
    if (last >= 0 && blockTime < index.times[last]!) {
      throw new RangeError("anchor slot " + slot + " has an earlier block time than slot " + index.slots[last]);
    }
    index.slots.push(slot);
    index.times.push(blockTime);
  }
  return index;
}

/** Block time of the nearest anchor at or before `slot`, or null when none is recorded. */
function timeAtOrBefore(index: AnchorIndex, slot: number): number | null {
  let low = 0;
  let high = index.slots.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (index.slots[mid]! <= slot) low = mid + 1;
    else high = mid;
  }
  return low === 0 ? null : index.times[low - 1]!;
}

/** Block time of the nearest anchor at or after `slot`, or null when none is recorded. */
function timeAtOrAfter(index: AnchorIndex, slot: number): number | null {
  let low = 0;
  let high = index.slots.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (index.slots[mid]! < slot) low = mid + 1;
    else high = mid;
  }
  return low === index.slots.length ? null : index.times[low]!;
}

/**
 * The gaps merged into disjoint runs, with the filled ranges removed. An open side stays open until a
 * fill covers its sentinel.
 */
function unreadRuns(gaps: readonly CoverageGap[], filled: readonly SlotRange[]): UnreadRun[] {
  if (!Array.isArray(gaps)) throw new TypeError("coverage gaps must be an array");
  if (!Array.isArray(filled)) throw new TypeError("coverage filled must be an array of slot ranges");
  let openStart = false;
  let openEnd = false;
  const ranges: SlotRange[] = [];
  for (const gap of gaps) {
    if (typeof gap !== "object" || gap === null) throw new TypeError("coverage gap must be an object");
    checkSide(gap.from, "from");
    checkSide(gap.to, "to");
    if (gap.from === null && gap.to === null) throw new RangeError("coverage gap must name at least one slot");
    const range = { from: gap.from ?? 0, to: gap.to ?? LAST_SLOT };
    validateSlotRange(range);
    if (gap.from === null) openStart = true;
    if (gap.to === null) openEnd = true;
    ranges.push(range);
  }
  const holes = normalizeSlotRanges([...filled]);
  const runs: UnreadRun[] = [];
  for (const range of normalizeSlotRanges(ranges)) {
    let from = range.from;
    for (const hole of holes) {
      if (hole.to < from || hole.from > range.to) continue;
      if (hole.from > from) runs.push({ from, to: hole.from - 1, openStart: false, openEnd: false });
      from = hole.to + 1;
      if (from > range.to) break;
    }
    if (from <= range.to) runs.push({ from, to: range.to, openStart: false, openEnd: false });
  }
  // Only the first run can still start at slot 0 and so keep an open start, and only the last can still
  // end at the sentinel and keep an open end. A fill that reaches a sentinel turns that side into a known slot.
  const first = runs[0];
  if (openStart && first !== undefined && first.from === 0) first.openStart = true;
  const last = runs[runs.length - 1];
  if (openEnd && last !== undefined && last.to === LAST_SLOT) last.openEnd = true;
  return runs;
}

/**
 * The open gaps as runs of unread slots placed in time, in slot order. A run is "stream-gap" when a
 * recorded block time bounds both of its sides and "unbounded-gap" otherwise; an unbounded side is null.
 * Inputs are not changed.
 */
export function gapTimeSpans(coverage: StreamCoverage): GapTimeSpan[] {
  if (typeof coverage !== "object" || coverage === null) throw new TypeError("stream coverage must be an object");
  const index = indexAnchors(coverage.anchors);
  return unreadRuns(coverage.gaps, coverage.filled ?? []).map((run) => {
    const from = run.openStart ? null : timeAtOrBefore(index, run.from);
    const to = run.openEnd ? null : timeAtOrAfter(index, run.to);
    return {
      coverage: from !== null && to !== null ? "stream-gap" : "unbounded-gap",
      slots: { from: run.openStart ? null : run.from, to: run.openEnd ? null : run.to },
      from,
      to,
    };
  });
}

/**
 * barSlots(series, from, to) with each bucket's stream coverage. A bucket is in a gap when any block
 * time the gap's span allows falls inside it, so the buckets holding a gap's edge anchors are marked
 * too: a slot of the gap can share their second. Observed bars are copied unchanged; nothing is
 * interpolated. Window rules and errors are barSlots's.
 */
export function barSlotsWithCoverage(
  series: BarSeries, from: number, to: number, coverage: StreamCoverage,
): CoveredBarSlot[] {
  const slots = barSlots(series, from, to);
  const spans = gapTimeSpans(coverage);
  const interval = series.identity.interval;
  const size = INTERVAL_SECONDS[interval];
  const count = slots.length;
  // Difference arrays hold +1 at the first bucket of a span and -1 just after its last. A running sum
  // then counts the spans of each kind that reach each bucket, in a single pass however many spans there are.
  const streamDelta = new Array<number>(count + 1).fill(0);
  const unboundedDelta = new Array<number>(count + 1).fill(0);
  for (const span of spans) {
    const first = span.from === null ? 0 : Math.max(0, (bucketStart(span.from, interval) - from) / size);
    const last = span.to === null ? count - 1 : Math.min(count - 1, (bucketStart(span.to, interval) - from) / size);
    if (first > last) continue;
    const delta = span.coverage === "unbounded-gap" ? unboundedDelta : streamDelta;
    delta[first]! += 1;
    delta[last + 1]! -= 1;
  }
  let inStream = 0;
  let inUnbounded = 0;
  return slots.map((slot, i) => {
    inStream += streamDelta[i]!;
    inUnbounded += unboundedDelta[i]!;
    const label: BarCoverage = inUnbounded > 0 ? "unbounded-gap" : inStream > 0 ? "stream-gap" : "no-open-gap";
    return { ...slot, coverage: label };
  });
}
