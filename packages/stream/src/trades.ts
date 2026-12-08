/**
 * The bridge from indexer events to the chart contract.
 *
 * A trade event carries base and quote amounts in different shapes depending on the venue: pump.fun
 * reports raw quote and token units, a pool swap reports its own accounting. This module is the
 * single place that normalises them, so a chart cannot show a price computed two different ways.
 */

import type { Trade } from "@bark/chart";
import { orderEvents, type EventEnvelope } from "./events.js";

/** The payload a trade event must carry for a chart to consume it. */
export interface TradePayload {
  /** Raw quote units per base unit, already normalised by the venue decoder. */
  price: number;
  /** Base units traded, as a bigint to avoid float drift. */
  baseSize: bigint;
  /** Raw quote units traded (lamports for SOL). */
  quoteSize: bigint;
  /** Explicit quote token mint, absent for legacy or implicit-quote sources. */
  quoteMint?: string;
  /** Independently supplied quote precision, absent/null when unknown. */
  quoteDecimals?: number | null;
  /** The wallet that traded, when the venue exposes it. Absent means unknown, not zero. */
  trader?: string;
  /** Which side the trader took. Absent means the decoder could not determine it. */
  side?: "buy" | "sell";
}

/** Converts a trade event into the chart contract, refusing anything else. */
export function tradeFromEvent(event: EventEnvelope<TradePayload>): Trade {
  if (event.kind !== "trade") {
    throw new Error("event " + event.id + " is a " + event.kind + ", not a trade");
  }
  if (!Number.isFinite(event.payload.price) || event.payload.price <= 0) {
    throw new Error("trade " + event.id + " has a non-positive price");
  }
  if (event.payload.baseSize <= 0n) {
    throw new Error("trade " + event.id + " has a non-positive base size");
  }
  return {
    timestamp: event.blockTime,
    price: event.payload.price,
    baseSize: event.payload.baseSize,
    quoteSize: event.payload.quoteSize,
    ...(event.payload.quoteMint === undefined ? {} : { quoteMint: event.payload.quoteMint }),
    ...(event.payload.quoteDecimals === undefined ? {} : { quoteDecimals: event.payload.quoteDecimals }),
  };
}

/**
 * Converts a batch in replay order, dropping non-trade events rather than failing the whole batch.
 * Unpriced trades (`price: null`, which the indexer emits when the quote is unknown) are skipped,
 * not converted: they carry no chart price. A caller gets the skipped count as the number of
 * trade events passed in minus the number of trades returned. Any other invalid trade, such as a
 * non-positive price or base size, still fails the batch through tradeFromEvent.
 */
export function tradesFromEvents(events: EventEnvelope<TradePayload>[]): Trade[] {
  return orderEvents(events.filter((e) => e.kind === "trade" && (e.payload as { price: number | null }).price !== null))
    .map(tradeFromEvent);
}
