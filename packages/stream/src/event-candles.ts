/**
 * Candles from stream events.
 *
 * tradesFromEvents() turns envelopes into chart trades and drops the three things that make them safe
 * to replay: the event id, the slot and the commitment. Fed a live window plus an overlapping backfill,
 * it counts one swap twice. Fed events from a fork that the cluster later abandoned, it keeps them. Fed
 * a trade with no price, it drops the trade without a trace, and the bar then reads as complete. This
 * module is the event-aware path. Its input is observations, each an envelope plus the commitment it
 * was seen at. It applies five rules.
 *
 * - One trade, one count. Observations are grouped by canonical event id, so a legacy signature:index
 *   id and its canonical form are one event. Copies are merged with mergeReplayOccurrence: a copy may
 *   add a field that the other lacked (a transaction position or a trader) but never change one. Any
 *   disagreement refuses the whole build with ReplayConflictError, because a chart that is silently
 *   wrong in one bar is worse than a chart that says it cannot be drawn.
 * - Fork copies. A processed block can sit on a dead fork. So a processed copy in another slot than a
 *   confirmed or finalized copy of the same event is superseded by that copy and counted, never
 *   compared (the slot rule of commitment.ts). Confirmed and finalized copies must agree, slot
 *   included. Two processed copies in different slots, with nothing stronger, are refused: only a
 *   rollback notice can say which fork died.
 * - Rollback. rebuildEventCandlesAfterRollback() applies a RollbackNotice by the rule of applyRollback
 *   and rebuilds from the observations that survive it. A dropped event leaves no trace in any bar.
 *   The result names each bucket that held a removed trade, so a renderer or bar cache knows what to
 *   redraw.
 * - Unpriced trades. A trade the indexer could not price (its `price` is null because the quote asset
 *   is unknown) stays out of open, high, low, close, `trades` and both volumes. It is counted in
 *   `unpricedTrades`, its base size goes into `unpricedVolumeBase`, and the bar says
 *   `volumeComplete: false`. A bucket whose trades are all unpriced goes into `unpricedBuckets`. It
 *   is never drawn as a bar and never dropped, because trading did happen in it.
 * - Provisional bars. A bar is final only when every trade in it has been finalized. A single
 *   processed or confirmed trade, priced or not, makes the bar `provisional`, and `commitment` is
 *   then the weakest level in the bucket.
 *
 * OHLC and volume come from buildCandles in @bark/chart, so this path computes a bar as every other
 * chart path does. Volumes are exact bigint sums. Delivery order never changes the result.
 * Pure: no I/O, no clock and no network.
 *
 * Why not the dedupe window? createDedupeWindow filters a live feed as it arrives, and it keeps the
 * first sighting without comparing content. A rebuild has to compare every copy, so it uses the
 * replay merge instead.
 */

import { buildCandles, bucketStart, isInterval, type Candle, type Interval, type Trade } from "@bark/chart";
import { ReplayConflictError, type ReplayConflict } from "./backfill.js";
import { canonicalEventId, compareEvents, validateEvent, type EventEnvelope } from "./events.js";
import { mergeReplayOccurrence } from "./replay-merge.js";
import { applyRollback, type CommittedEvent, type RollbackNotice, type StreamCommitment } from "./rollback.js";
import { tradeFromEvent, type TradePayload } from "./trades.js";

/** A trade the indexer saw but could not price: its quote asset is unknown. */
export interface UnpricedTradePayload {
  price: null;
  /** Base units traded. Known even when the price is not. */
  baseSize: bigint;
  /** Units of an unknown quote asset. Never added to any quote volume. */
  quoteSize?: bigint;
  quoteMint?: string;
}

export type TradeEventPayload = TradePayload | UnpricedTradePayload;

/** A priced bar that passes assertCandles, plus what it does and does not hold. */
export interface EventCandle extends Candle {
  /** Unpriced trades in the bucket. Not in OHLC, `trades`, `volumeBase` or `volumeQuote`. */
  unpricedTrades: number;
  /** Base units of those unpriced trades. */
  unpricedVolumeBase: bigint;
  /** False when the bucket holds an unpriced trade: the volumes then cover the priced trades only. */
  volumeComplete: boolean;
  /** Weakest commitment among all trades in the bucket, priced and unpriced. */
  commitment: StreamCommitment;
  /** True unless every trade in the bucket is finalized: the bar can still change. */
  provisional: boolean;
}

/** A bucket with trades but no price. It has no bar; it is not a quiet bucket either. */
export interface UnpricedBucket {
  /** Start of the bucket, unix seconds, aligned to the interval. */
  time: number;
  unpricedTrades: number;
  unpricedVolumeBase: bigint;
  volumeComplete: false;
  commitment: StreamCommitment;
  provisional: boolean;
}

export interface EventCandleCounts {
  /** Observations passed in. */
  observations: number;
  /** Observations of events that are not trades: ignored. */
  nonTrade: number;
  /** Distinct trade events after grouping copies. */
  trades: number;
  priced: number;
  unpriced: number;
  /** Extra copies merged into a trade (retries, live plus backfill, a later commitment). */
  copies: number;
  /** Processed copies in another slot, replaced by a confirmed or a finalized copy. */
  superseded: number;
}

export interface EventCandleSeries {
  interval: Interval;
  /** Priced bars in increasing time. */
  candles: EventCandle[];
  /** Buckets whose trades are all unpriced, in increasing time. No bucket is in both lists. */
  unpricedBuckets: UnpricedBucket[];
  counts: EventCandleCounts;
}

export interface EventCandleRebuild {
  /** Bars built only from the observations that the rollback kept. */
  series: EventCandleSeries;
  /** Canonical ids of trades the rollback removed, in replay order. */
  removed: string[];
  /**
   * Canonical ids of finalized trades above the rollback slot. They are kept, but conflict with the
   * notice.
   */
  finalizedAboveSlot: string[];
  /**
   * Start times of the buckets that held a removed trade, in increasing order. Their bars changed or
   * are gone.
   */
  affectedBuckets: number[];
}

type TradeObservation = CommittedEvent<EventEnvelope<TradeEventPayload>>;

interface ResolvedTrade {
  event: EventEnvelope<TradeEventPayload>;
  commitment: StreamCommitment;
}

interface BucketFacts {
  unpricedTrades: number;
  unpricedVolumeBase: bigint;
  commitment: StreamCommitment;
}

const RANK: Readonly<Record<StreamCommitment, number>> = { processed: 0, confirmed: 1, finalized: 2 };

function isCommitment(value: unknown): value is StreamCommitment {
  return value === "processed" || value === "confirmed" || value === "finalized";
}

function weaker(a: StreamCommitment, b: StreamCommitment): StreamCommitment {
  return RANK[a] <= RANK[b] ? a : b;
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Refuses anything that is not a valid envelope observed at a known commitment. */
function checkObservations(observations: readonly TradeObservation[]): void {
  if (!Array.isArray(observations)) throw new TypeError("observations must be an array");
  for (const observed of observations) {
    if (typeof observed !== "object" || observed === null || typeof observed.event !== "object"
      || observed.event === null || typeof observed.event.signature !== "string") {
      throw new TypeError("an observation needs an event envelope");
    }
    const errors = validateEvent(observed.event);
    if (errors.length > 0) {
      throw new RangeError("invalid event " + String(observed.event.id) + " - "
        + errors.map((e) => e.code + ": " + e.message).join("; "));
    }
    if (!isCommitment(observed.commitment)) {
      throw new RangeError("unknown commitment for event " + observed.event.id + ": " + String(observed.commitment));
    }
  }
}

function checkInterval(interval: Interval): void {
  if (!isInterval(interval)) throw new RangeError("unsupported candle interval: " + String(interval));
}

/** Strongest commitment first, then replay order. Delivery order breaks only exact ties. */
function strongestFirst(a: TradeObservation, b: TradeObservation): number {
  return RANK[b.commitment] - RANK[a.commitment] || compareEvents(a.event, b.event);
}

/**
 * Folds the copies of each trade event into one, or collects why they cannot be folded.
 * Returns trades in replay order.
 */
function resolveTrades(observations: readonly TradeObservation[], counts: EventCandleCounts): ResolvedTrade[] {
  // Null-prototype records: no event id can reach Object.prototype.
  const groups: Record<string, TradeObservation[]> = Object.create(null);
  for (const observed of observations) {
    if (observed.event.kind !== "trade") {
      counts.nonTrade += 1;
      continue;
    }
    const id = canonicalEventId(observed.event);
    const group = groups[id];
    if (group === undefined) groups[id] = [observed];
    else group.push(observed);
  }

  const conflicts: ReplayConflict[] = [];
  const resolved: ResolvedTrade[] = [];
  for (const id of Object.keys(groups).sort(compareIds)) {
    const [reference, ...others] = [...groups[id]!].sort(strongestFirst);
    const commitment = reference!.commitment;
    let event: EventEnvelope<TradeEventPayload> = { ...reference!.event, id };
    let refused = false;
    for (const copy of others) {
      if (copy.commitment === "processed" && commitment !== "processed" && copy.event.slot !== event.slot) {
        counts.superseded += 1;
        continue;
      }
      const merged = mergeReplayOccurrence(event, { ...copy.event, id });
      if (merged.conflictFields.length > 0) {
        conflicts.push({ id, fields: merged.conflictFields, firstSlot: event.slot, incomingSlot: copy.event.slot });
        refused = true;
        continue;
      }
      event = merged.event;
      counts.copies += 1;
    }
    if (!refused) resolved.push({ event, commitment });
  }
  if (conflicts.length > 0) throw new ReplayConflictError(conflicts);
  return resolved.sort((a, b) => compareEvents(a.event, b.event));
}

function payloadOf(event: EventEnvelope<TradeEventPayload>): TradeEventPayload {
  const payload: unknown = event.payload;
  if (typeof payload !== "object" || payload === null) {
    throw new TypeError("trade " + event.id + " has no payload");
  }
  return payload as TradeEventPayload;
}

/** One series is one asset: trades that name different mints never share a bar. */
function checkSingleMint(trades: readonly ResolvedTrade[]): void {
  let mint: string | undefined;
  for (const { event } of trades) {
    if (event.mint === undefined) continue;
    if (mint === undefined) mint = event.mint;
    else if (event.mint !== mint) {
      throw new RangeError("cannot build one candle series from trades of different mints");
    }
  }
}

/**
 * Builds bars from observed trade events. Duplicate copies are counted once, conflicting copies are
 * refused (ReplayConflictError), unpriced trades are counted and flagged, and a bar with any
 * trade that is not finalized is provisional. Non-trade events are ignored and counted. Throws on an
 * invalid envelope, an unknown commitment, a malformed trade, mixed mints or mixed quote assets.
 * The input is not mutated.
 */
export function buildEventCandles(
  observations: readonly CommittedEvent<EventEnvelope<TradeEventPayload>>[],
  interval: Interval,
): EventCandleSeries {
  checkInterval(interval);
  checkObservations(observations);
  const counts: EventCandleCounts = {
    observations: observations.length,
    nonTrade: 0,
    trades: 0,
    priced: 0,
    unpriced: 0,
    copies: 0,
    superseded: 0,
  };
  const resolved = resolveTrades(observations, counts);
  checkSingleMint(resolved);

  const priced: Trade[] = [];
  const buckets: Record<number, BucketFacts> = Object.create(null);
  for (const { event, commitment } of resolved) {
    const payload = payloadOf(event);
    const time = bucketStart(event.blockTime, interval);
    const facts = buckets[time] ?? { unpricedTrades: 0, unpricedVolumeBase: 0n, commitment };
    facts.commitment = weaker(facts.commitment, commitment);
    if (payload.price === null) {
      if (typeof payload.baseSize !== "bigint" || payload.baseSize <= 0n) {
        throw new RangeError("unpriced trade " + event.id + " needs a positive bigint base size");
      }
      facts.unpricedTrades += 1;
      facts.unpricedVolumeBase += payload.baseSize;
      counts.unpriced += 1;
    } else {
      // tradeFromEvent refuses a missing, zero, negative or non-finite price.
      // Only an explicit null is unpriced.
      priced.push(tradeFromEvent(event as EventEnvelope<TradePayload>));
      counts.priced += 1;
    }
    buckets[time] = facts;
  }
  counts.trades = resolved.length;

  // Replay-ordered input: buildCandles keeps that order for equal timestamps.
  const drawn: Record<number, true> = Object.create(null);
  const candles: EventCandle[] = buildCandles(priced, interval).map((candle) => {
    const facts = buckets[candle.time]!;
    drawn[candle.time] = true;
    return {
      ...candle,
      unpricedTrades: facts.unpricedTrades,
      unpricedVolumeBase: facts.unpricedVolumeBase,
      volumeComplete: facts.unpricedTrades === 0,
      commitment: facts.commitment,
      provisional: facts.commitment !== "finalized",
    };
  });
  const unpricedBuckets: UnpricedBucket[] = Object.keys(buckets)
    .map(Number)
    .filter((time) => drawn[time] !== true)
    .sort((a, b) => a - b)
    .map((time) => {
      const facts = buckets[time]!;
      return {
        time,
        unpricedTrades: facts.unpricedTrades,
        unpricedVolumeBase: facts.unpricedVolumeBase,
        volumeComplete: false,
        commitment: facts.commitment,
        provisional: facts.commitment !== "finalized",
      };
    });
  return { interval, candles, unpricedBuckets, counts };
}

/**
 * Applies a rollback notice and rebuilds the bars from the observations it keeps. An observation
 * survives when it is finalized or at or below the notice slot (applyRollback's rule), so a trade
 * seen only on the abandoned fork leaves every bar, while a trade also seen below the slot or
 * finalized stays. The surviving copies are folded as in buildEventCandles, so a fork copy the
 * notice removes can no longer conflict with its replacement. Throws on a malformed notice and on
 * everything buildEventCandles throws on. The input is not mutated.
 */
export function rebuildEventCandlesAfterRollback(
  observations: readonly CommittedEvent<EventEnvelope<TradeEventPayload>>[],
  notice: RollbackNotice,
  interval: Interval,
): EventCandleRebuild {
  checkInterval(interval);
  checkObservations(observations);
  const rollback = applyRollback(observations, notice);
  const survivors = observations.filter((o) => o.commitment === "finalized" || o.event.slot <= notice.slot);
  const series = buildEventCandles(survivors, interval);
  const removedTrades = rollback.removed.filter((o) => o.event.kind === "trade");
  const removedIds: Record<string, true> = Object.create(null);
  for (const o of removedTrades) removedIds[canonicalEventId(o.event)] = true;
  // Every copy of a removed trade counts: any of them could have put it in a bar.
  const affected: Record<number, true> = Object.create(null);
  for (const o of observations) {
    if (o.event.kind === "trade" && removedIds[canonicalEventId(o.event)] === true) {
      affected[bucketStart(o.event.blockTime, interval)] = true;
    }
  }
  return {
    series,
    removed: removedTrades.map((o) => canonicalEventId(o.event)),
    finalizedAboveSlot: rollback.finalizedAboveSlot
      .filter((o) => o.event.kind === "trade")
      .map((o) => canonicalEventId(o.event)),
    affectedBuckets: Object.keys(affected).map(Number).sort((a, b) => a - b),
  };
}
