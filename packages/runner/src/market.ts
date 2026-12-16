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
 *
 * A price is only meaningful with its quote asset, venue and pool (exec-02, H1), so the snapshot
 * carries those of the trade it used, and the keeper decides a price-dependent order only on a
 * price from the order's own quote mint, venue and pool.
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
  /**
   * The quote asset (`payload.quoteMint`), venue (the event's `source`) and pool of the trade the
   * price came from (exec-02, H1). Set only with a price, and each only when the stored trade
   * names it: an absent label is unknown, and the keeper never matches an order to it.
   */
  quoteMint?: string;
  venue?: string;
  pool?: string;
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
 *
 * The price comes with the quote asset, venue and pool of its trade (exec-02). With `quote`, only
 * trades from that quote mint, venue and pool are read, so an order's own market can be priced
 * while other pools of the mint trade; a trade that does not name all three never matches. This
 * selects the pool the caller names (the order's own) and ranks or merges no pools.
 */
export function marketFromStore(
  store: FileEventStore,
  mint: string,
  now: number,
  quote?: { quoteMint: string; venue: string; pool: string },
): MarketSnapshot {
  const events = store.all();
  const trades = events
    .filter((event) => event.kind === "trade" && event.mint === mint && event.blockTime <= now &&
      (quote === undefined || tradeIsFrom(event, quote)))
    .sort(compareEvents);

  const snapshot: MarketSnapshot = { mint, now, migrationSupport: "unsupported" };

  const lastTrade = trades[trades.length - 1];
  if (lastTrade !== undefined) {
    const payload = lastTrade.payload as { price?: number; quoteMint?: unknown };
    if (typeof payload.price === "number" && Number.isFinite(payload.price) && payload.price > 0) {
      snapshot.price = payload.price;
      snapshot.priceObservedAt = lastTrade.blockTime;
      snapshot.priceSlot = lastTrade.slot;
      const quoteMint = named(payload.quoteMint);
      const venue = named(lastTrade.source);
      const pool = named(lastTrade.pool);
      if (quoteMint !== undefined) snapshot.quoteMint = quoteMint;
      if (venue !== undefined) snapshot.venue = venue;
      if (pool !== undefined) snapshot.pool = pool;
    }
  }

  const graduation = latestEventOf(events, mint, "graduation", now);
  if (graduation !== null) {
    snapshot.lastEvent = { kind: "graduation", at: graduation.blockTime };
  }

  return snapshot;
}

/**
 * A label a stored event really names: a non-empty string other than "unknown", which is how the
 * indexer stores a quote asset it could not identify (`DecodedTrade` in @bark/indexer).
 */
function named(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" && value !== "unknown" ? value : undefined;
}

/**
 * True when a stored trade names the quote mint, venue and pool of `quote`, all three. A binding an
 * untyped caller passes as something else (null, a string) names nothing, so it matches no trade.
 */
function tradeIsFrom(event: EventEnvelope, quote: { quoteMint: string; venue: string; pool: string }): boolean {
  const same = (seen: unknown, wanted: unknown): boolean => named(seen) !== undefined && named(seen) === named(wanted);
  const payload = event.payload as { quoteMint?: unknown } | null;
  const wanted = quote as { quoteMint?: unknown; venue?: unknown; pool?: unknown } | null;
  return same(payload?.quoteMint, wanted?.quoteMint) && same(event.source, wanted?.venue) && same(event.pool, wanted?.pool);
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
