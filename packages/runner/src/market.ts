/**
 * Market snapshots from stored events.
 *
 * tick() needs a price and a last event. The temptation is to fetch a price from a feed and call it
 * done - but a feed is a different source of truth from the trades Bark already stores, and two
 * sources for one number is how a keeper fires on a price the chart never showed.
 *
 * So the snapshot is derived from what was indexed: the last trade's price, and the most recent
 * graduation event. When there is no trade, there is no price - the field stays absent rather than
 * borrowing one from somewhere else.
 */

import { compareEvents, type EventEnvelope } from "@bark/stream";
import type { FileEventStore } from "./store.js";

export interface MarketSnapshot {
  /**
   * The mint this snapshot was built for (CLAUDE-execution-003). Every field below was read from
   * that mint's stored events only, and the keeper refuses an order for any other mint.
   */
  mint: string;
  /** Price of the last stored trade in replay order, absent when there is none. */
  price?: number;
  priceObservedAt?: number;
  priceSlot?: number;
  migrationSupport: "unsupported";
  lastEvent?: { kind: "migration" | "graduation"; at: number };
  now: number;
}

/**
 * Builds a snapshot for one mint.
 *
 * The event is only reported when it happened at or before now: a stored event with a future block
 * time is a clock problem, and passing it to the keeper would let an order fire on something that
 * has not happened yet.
 *
 * The snapshot carries the mint it was asked for, so the keeper can refuse to apply it to an order
 * for a different mint. An empty mint yields a snapshot the keeper refuses for every order.
 */
export function marketFromStore(store: FileEventStore, mint: string, now: number): MarketSnapshot {
  const events = store.all();
  const trades = events
    .filter((event) => event.kind === "trade" && event.mint === mint && event.blockTime <= now)
    .sort(compareEvents);

  const snapshot: MarketSnapshot = { mint, now, migrationSupport: "unsupported" };

  const lastTrade = trades[trades.length - 1];
  if (lastTrade !== undefined) {
    const payload = lastTrade.payload as { price?: number };
    if (typeof payload.price === "number" && Number.isFinite(payload.price) && payload.price > 0) {
      snapshot.price = payload.price;
      snapshot.priceObservedAt = lastTrade.blockTime;
      snapshot.priceSlot = lastTrade.slot;
    }
  }

  const graduation = latestEventOf(events, mint, "graduation", now);
  if (graduation !== null) {
    snapshot.lastEvent = { kind: "graduation", at: graduation.blockTime };
  }

  return snapshot;
}

function latestEventOf(
  events: EventEnvelope[],
  mint: string,
  kind: "graduation",
  now: number,
): EventEnvelope | null {
  let latest: EventEnvelope | null = null;
  for (const event of events) {
    if (event.kind !== kind) continue;
    if (!mint || event.mint !== mint) continue;
    if (event.blockTime > now) continue;
    if (latest === null || event.blockTime > latest.blockTime) latest = event;
  }
  return latest;
}
