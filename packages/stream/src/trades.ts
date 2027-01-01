/**
 * The bridge from indexer events to the chart contract.
 *
 * A trade event carries base and quote amounts in different shapes depending on the venue: pump.fun
 * reports raw quote and token units, a pool swap reports its own accounting. This module is the
 * single place that normalises them, so a chart cannot show a price computed two different ways.
 */

import type { Trade } from "@bark/chart";
import { orderEvents, type EventEnvelope } from "./events.js";

/**
 * The largest quote precision a trade may declare. SOL uses 9 and USDC uses 6; no quote asset that Bark charts
 * goes past 18. A larger value means a decoder or storage fault, so it is refused, never used to scale a volume.
 */
const MAX_QUOTE_DECIMALS = 18;

/** The payload a trade event must carry for a chart to consume it. */
export interface TradePayload {
  /** Raw quote units per base unit, already normalised by the venue decoder. */
  price: number;
  /** Base units traded, as a positive bigint to avoid float drift. */
  baseSize: bigint;
  /** Raw quote units traded (lamports for SOL), as a non-negative bigint. */
  quoteSize: bigint;
  /** Explicit quote token mint, absent for legacy or implicit-quote sources. */
  quoteMint?: string;
  /** Independently supplied quote precision, an integer from 0 to 18; absent/null when unknown. */
  quoteDecimals?: number | null;
  /** The wallet that traded, when the venue exposes it. Absent means unknown, not zero. */
  trader?: string;
  /** Which side the trader took. Absent means the decoder could not determine it. */
  side?: "buy" | "sell";
  /**
   * What the order still wanted after this trade, in raw units. Set the one that the order was sized in: base for
   * "sell 100 tokens", quote for "buy for 1 SOL". Zero means that this trade completed the order. Absent means
   * unknown, never complete.
   */
  remainingBaseSize?: bigint;
  remainingQuoteSize?: bigint;
}

function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

function typeName(value: unknown): string {
  return value === null ? "null" : typeof value;
}

/**
 * Converts a trade event into the chart contract, refusing anything else.
 *
 * Nothing is coerced. A non-object event or payload, or any field with the wrong type, is refused with a
 * TypeError. A field of the right type outside its domain throws a RangeError, except that the older price and
 * base-size refusals stay plain Errors with their original messages. The domains are: base size a positive
 * bigint, quote size a non-negative bigint, blockTime a non-negative safe integer of unix seconds, and quote
 * precision, when declared (neither undefined nor null), an integer from 0 to 18. Each field is read once and
 * the trade is built from exactly the values that passed, so a getter cannot swap a value between the check
 * and the result.
 */
export function tradeFromEvent(event: EventEnvelope<TradePayload>): Trade {
  if (!isObject(event)) throw new TypeError("a trade event must be an object, got " + typeName(event));
  const { id, kind, blockTime, payload } = event;
  if (kind !== "trade") {
    throw new Error("event " + String(id) + " is a " + String(kind) + ", not a trade");
  }
  const label = "trade " + String(id);
  if (!isObject(payload)) throw new TypeError(label + " needs a payload object, got " + typeName(payload));
  const { price, baseSize, quoteSize, quoteMint, quoteDecimals } = payload;
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error(label + " has a non-positive price");
  }
  if (typeof baseSize !== "bigint") throw new TypeError(label + " base size must be a bigint, got " + typeName(baseSize));
  if (baseSize <= 0n) {
    throw new Error(label + " has a non-positive base size");
  }
  if (typeof quoteSize !== "bigint") throw new TypeError(label + " quote size must be a bigint, got " + typeName(quoteSize));
  if (quoteSize < 0n) throw new RangeError(label + " has a negative quote size");
  if (typeof blockTime !== "number") throw new TypeError(label + " blockTime must be a number, got " + typeName(blockTime));
  if (!Number.isSafeInteger(blockTime) || blockTime < 0) {
    throw new RangeError(label + " blockTime must be a non-negative safe integer of unix seconds");
  }
  if (quoteDecimals !== undefined && quoteDecimals !== null) {
    if (typeof quoteDecimals !== "number") {
      throw new TypeError(label + " quote decimals must be a number, got " + typeName(quoteDecimals));
    }
    if (!Number.isInteger(quoteDecimals) || quoteDecimals < 0 || quoteDecimals > MAX_QUOTE_DECIMALS) {
      throw new RangeError(label + " quote decimals must be an integer from 0 to " + MAX_QUOTE_DECIMALS);
    }
  }
  return {
    timestamp: blockTime,
    price,
    baseSize,
    quoteSize,
    ...(quoteMint === undefined ? {} : { quoteMint }),
    ...(quoteDecimals === undefined ? {} : { quoteDecimals }),
  };
}

/** True only for a payload object that says its price is unknown (`price: null`). */
function isUnpriced(payload: unknown): boolean {
  return isObject(payload) && (payload as { price?: unknown }).price === null;
}

/**
 * Converts a batch in replay order, dropping non-trade events rather than failing the whole batch.
 * Unpriced trades (`price: null`, which the indexer emits when the quote is unknown) are skipped,
 * not converted: they carry no chart price. A caller gets the skipped count as the number of
 * trade events passed in minus the number of trades returned. Any other invalid trade, such as a
 * non-positive price or base size, or a trade event with no payload object, still fails the batch
 * through tradeFromEvent.
 *
 * `events` must be a real, dense array of event objects. A non-array (including an iterable such as a Set,
 * or an array-like object), a hole, or an element that is not an object fails the whole batch with a
 * TypeError before that element's kind or payload is read; none of them is skipped as "not a trade".
 * Each element is read once, and the caller's array is never sorted or changed.
 */
export function tradesFromEvents(events: EventEnvelope<TradePayload>[]): Trade[] {
  if (!Array.isArray(events)) throw new TypeError("trade events must be an array, got " + typeName(events));
  const length = events.length;
  const priced: EventEnvelope<TradePayload>[] = [];
  for (let index = 0; index < length; index += 1) {
    // Check Object.hasOwn, not `index in events`, because a hole that Array.prototype fills is still a hole.
    if (!Object.hasOwn(events, index)) {
      throw new TypeError("trade events must not be sparse (hole at index " + index + ")");
    }
    const element: unknown = events[index];
    if (!isObject(element)) {
      throw new TypeError("trade event at index " + index + " must be an object, got " + typeName(element));
    }
    const event = element as EventEnvelope<TradePayload>;
    if (event.kind === "trade" && !isUnpriced(event.payload)) priced.push(event);
  }
  return orderEvents(priced).map(tradeFromEvent);
}

/** What one swap did, exactly as its decoder reported it, for a surface that lists single trades. */
export interface TradeFacts {
  /** Which side the trader took. Absent means the decoder could not determine it. */
  side?: "buy" | "sell";
  /** As in TradePayload. Null, never 0, means the quote asset is unknown and there is no price. */
  price: number | null;
  baseSize: bigint;
  /** Absent only on an unpriced trade whose quote amount is unknown. */
  quoteSize?: bigint;
  quoteMint?: string;
  /** Absent when unknown. */
  quoteDecimals?: number;
  trader?: string;
  /** The decoder met bytes past the layout it knows, so the venue program may have changed. */
  layout?: "extended-unknown";
  /** As in TradePayload. */
  remainingBaseSize?: bigint;
  remainingQuoteSize?: bigint;
  /** The payload carries a synthetic marker: no such trade happened on a chain. */
  synthetic?: true;
}

function checkRemaining(name: string, value: unknown): asserts value is bigint | undefined {
  if (value === undefined) return;
  if (typeof value !== "bigint") throw new TypeError(name + " must be a bigint, got " + typeName(value));
  if (value < 0n) throw new RangeError(name + " must not be negative");
}

/**
 * Reads the facts of one trade event, priced or unpriced, and refuses anything else.
 *
 * A chart needs only price and size, so tradeFromEvent drops the side and the trader, and this keeps them. Every
 * field that both return passes the same checks, because they run in tradeFromEvent. An unpriced trade
 * (`price: null`) may also lack its quote size. Each field is read once. Nothing refers to the event afterwards.
 */
export function tradeFactsFromEvent(event: EventEnvelope): TradeFacts {
  if (!isObject(event)) throw new TypeError("a trade event must be an object, got " + typeName(event));
  const { id, kind, blockTime, payload } = event;
  const label = "trade " + String(id);
  if (!isObject(payload)) throw new TypeError(label + " needs a payload object, got " + typeName(payload));
  const {
    side, price, baseSize, quoteSize, quoteMint, quoteDecimals, trader, layout, remainingBaseSize, remainingQuoteSize,
    synthetic,
  } = payload as { [field in keyof TradeFacts]: unknown };
  if (side !== undefined && side !== "buy" && side !== "sell") throw new RangeError(label + " side must be buy or sell");
  if (quoteMint !== undefined && typeof quoteMint !== "string") throw new TypeError(label + " quote mint must be a string");
  if (trader !== undefined && typeof trader !== "string") throw new TypeError(label + " trader must be a string");
  if (layout !== undefined && layout !== "extended-unknown") throw new RangeError(label + " has an unknown layout flag");
  checkRemaining(label + " remaining base size", remainingBaseSize);
  checkRemaining(label + " remaining quote size", remainingQuoteSize);
  const unpriced = price === null;
  const quoteUnknown = unpriced && quoteSize === undefined;
  // The stand-ins only let an unpriced trade through the shared checks. They never reach the result.
  const checked = tradeFromEvent({
    id, kind, blockTime,
    payload: { price: unpriced ? 1 : price, baseSize, quoteSize: quoteUnknown ? 0n : quoteSize, quoteDecimals },
  } as EventEnvelope<TradePayload>);
  return {
    ...(side === undefined ? {} : { side }),
    price: unpriced ? null : checked.price,
    baseSize: checked.baseSize,
    ...(quoteUnknown ? {} : { quoteSize: checked.quoteSize }),
    ...(quoteMint === undefined ? {} : { quoteMint }),
    ...(checked.quoteDecimals === undefined || checked.quoteDecimals === null ? {} : { quoteDecimals: checked.quoteDecimals }),
    ...(trader === undefined ? {} : { trader }),
    ...(layout === undefined ? {} : { layout }),
    ...(remainingBaseSize === undefined ? {} : { remainingBaseSize }),
    ...(remainingQuoteSize === undefined ? {} : { remainingQuoteSize }),
    // Only an absent marker or an explicit false says that the trade is real.
    ...(synthetic === undefined || synthetic === false ? {} : { synthetic: true }),
  };
}
