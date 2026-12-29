/**
 * Display model for one Hyperliquid perpetual: candles, mark price and order book levels.
 *
 * It only shapes public market data. Nothing here opens a connection, reads an account or can place,
 * change or cancel an order.
 *
 *   - Prices and sizes stay the decimal strings of the venue, digit for digit. No float is made.
 *   - What is not known carries no number. So a surface cannot draw it as zero or as the last price.
 *   - A series or a book that contradicts itself is refused as a whole, as `assertCandles` does.
 *
 * Quiet intervals need care. This was seen on the public testnet on 29 Dec 2026: between two trades,
 * the venue fills them with flat candles at the previous close, with a trade count of zero.
 * After the last trade it sends nothing until somebody trades again. Neither case has a price of its
 * own. The first is "no-trades" here, and the second is "missing", like any other candle that never
 * arrived.
 *
 * Candle times are Unix seconds, as everywhere in this package. Names that end in `Ms` are Unix
 * milliseconds. Everything here is pure and deterministic, and inputs are not changed.
 */

import type { BarClosure } from "./bar-closure.js";
import { MAX_BAR_SLOTS } from "./bar-identity.js";
import { bucketStart, INTERVAL_SECONDS, type Interval } from "./candles.js";

export interface PerpCandleWindow {
  coin: string;
  interval: Interval;
  /** Start of the first bucket to show. */
  from: number;
  /** When the candles arrived. The window ends with the bucket that holds this time. */
  asOf: number;
}

/** One bucket of the window. A "forming" bar has not ended, so its values can change. */
export type PerpCandleSlot = { time: number; bar: BarClosure } & PerpCandleReading;

export type PerpCandleReading =
  /** `volume` is in the coin, not in dollars. */
  | { status: "observed"; open: string; high: string; low: string; close: string; volume: string; trades: number }
  /** The venue reports that nothing traded. */
  | { status: "no-trades" }
  /** No candle arrived. That does not say whether something traded. */
  | { status: "missing" };

/**
 * empty: the book arrived, and nobody quotes on either side.
 * missing: nothing arrived, or the venue has no value.
 * The other reasons are those of the market data client.
 */
export type PerpUnknownReason = "empty" | "missing" | "stale" | "clock-skew" | "delisted" | "not-listed";

/** The `HyperliquidMark` of the read-only client in `@bark/api-client`. */
export type PerpMarkInput =
  | { readonly state: "observed"; readonly coin: string; readonly price: string; readonly receivedAtMs: number }
  | { readonly state: "unknown"; readonly coin: string; readonly reason: PerpUnknownReason };

export type PerpMarkView =
  | { status: "observed"; price: string; receivedAtMs: number }
  | { status: "unknown"; reason: PerpUnknownReason };

export interface PerpBookLevel {
  readonly price: string;
  /** In the coin, not in dollars. */
  readonly size: string;
  /** Number of resting orders at this price. */
  readonly orders: number;
}

/** The `HyperliquidBook` of the read-only client in `@bark/api-client`. */
export type PerpBookInput =
  | {
    readonly state: "observed"; readonly coin: string; readonly venueTimeMs: number;
    readonly bids: readonly PerpBookLevel[]; readonly asks: readonly PerpBookLevel[];
  }
  | { readonly state: "unknown"; readonly coin: string; readonly reason: PerpUnknownReason };

export type PerpBookView =
  /** Best price first. An empty side means that nobody quotes there, so its best price is unknown. */
  | { status: "observed"; venueTimeMs: number; bids: PerpBookLevel[]; asks: PerpBookLevel[] }
  | { status: "unknown"; reason: PerpUnknownReason };

/** How far the venue's clock may run ahead of the caller's. Two clocks never agree exactly. */
const AHEAD_SECONDS = 2;

/** Refuses spot (`PURR/USDC`, `@107`), outcome (`#10`) and builder (`dex:COIN`) markets. */
function checkedCoin(coin: unknown): string {
  if (typeof coin !== "string" || !/^[A-Za-z0-9]+$/.test(coin)) {
    throw new Error("expected a Hyperliquid perpetual coin name");
  }
  return coin;
}

function fields(value: unknown, what: string): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null) throw new Error(what + " must be an object");
  return value as Readonly<Record<string, unknown>>;
}

function whole(value: unknown, least: number, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < least) {
    throw new Error(what + " must be a safe integer of at least " + least);
  }
  return value;
}

/** A plain decimal string: no sign, exponent, space or leading zero. */
function decimal(value: unknown, what: string): string {
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value)) {
    throw new Error(what + " must be a plain decimal string");
  }
  return value;
}

const isZero = (value: string): boolean => !/[1-9]/.test(value);

function positive(value: unknown, what: string): string {
  const text = decimal(value, what);
  if (isZero(text)) throw new Error(what + " must be above zero");
  return text;
}

/** Whether `left` < `right`, exactly. Floats would merge two prices that lie close together. */
function isBelow(left: string, right: string): boolean {
  const [leftWhole = "", leftPart = ""] = left.split(".");
  const [rightWhole = "", rightPart = ""] = right.split(".");
  if (leftWhole.length !== rightWhole.length) return leftWhole.length < rightWhole.length;
  // With the decimal points aligned, digits sort like numbers. The zeros make 7.5 equal to 7.50.
  return leftWhole + leftPart.padEnd(rightPart.length, "0") < rightWhole + rightPart;
}

function readCandle(value: unknown, coin: string, interval: Interval): { time: number; reading: PerpCandleReading } {
  const { t, T, s, i, o, h, l, c, v, n } = fields(value, "candle");
  if (s !== coin || i !== interval) throw new Error("candle is for another coin or interval");
  const openMs = whole(t, 0, "candle open time");
  const sizeMs = INTERVAL_SECONDS[interval] * 1000;
  if (openMs % sizeMs !== 0 || T !== openMs + sizeMs - 1) throw new Error("candle does not span one interval");
  const time = openMs / 1000;

  const trades = whole(n, 0, "candle trade count");
  const volume = decimal(v, "candle volume");
  if (isZero(volume) !== (trades === 0)) throw new Error("candle volume contradicts its trade count at " + time);
  if (trades === 0) return { time, reading: { status: "no-trades" } };

  const open = positive(o, "candle open"), high = positive(h, "candle high");
  const low = positive(l, "candle low"), close = positive(c, "candle close");
  if ([open, close].some((price) => isBelow(price, low) || isBelow(high, price))) {
    throw new Error("candle open or close is outside its range at " + time);
  }
  return { time, reading: { status: "observed", open, high, low, close, volume, trades } };
}

/**
 * One slot per bucket from `from` to `asOf`, oldest first. No candle is made up: a bucket without one
 * is "missing". `candles` is the unchecked JSON of the venue: a `candleSnapshot` response, or `candle`
 * messages merged by their open time. It holds one candle per bucket, oldest first. Use null when
 * nothing arrived. Candles before `from` are checked and left out.
 *
 * When a new bucket starts, its first candle can arrive while the caller's clock still shows the old
 * one. So a candle that opens up to 2 seconds after `asOf` adds its bucket. A later one is refused.
 */
export function perpCandleSlots(candles: unknown, window: PerpCandleWindow): PerpCandleSlot[] {
  const { interval } = window;
  const coin = checkedCoin(window.coin);
  const from = whole(window.from, 0, "window start");
  const asOf = whole(window.asOf, from, "as-of time");
  if (bucketStart(from, interval) !== from) {
    throw new Error("window start must be aligned to the " + interval + " interval");
  }
  if (candles !== null && candles !== undefined && !Array.isArray(candles)) throw new Error("candles must be an array");

  const arrived = [...(candles ?? []) as readonly unknown[]].map((candle) => readCandle(candle, coin, interval));
  arrived.forEach(({ time }, at) => {
    if (at > 0 && time <= arrived[at - 1]!.time) throw new Error("candles must be strictly increasing in time");
  });
  const newest = arrived.at(-1)?.time ?? 0;
  if (newest > asOf + AHEAD_SECONDS) throw new Error("candle at " + newest + " is after the as-of time " + asOf);

  const size = INTERVAL_SECONDS[interval];
  const last = Math.max(bucketStart(asOf, interval), newest);
  if ((last - from) / size + 1 > MAX_BAR_SLOTS) throw new Error("candle window exceeds " + MAX_BAR_SLOTS + " slots");

  const shown = arrived.filter(({ time }) => time >= from);
  const slots: PerpCandleSlot[] = [];
  let next = 0;
  for (let time = from; time <= last; time += size) {
    const candle = shown[next];
    const bar = time + size > asOf ? "forming" : "closed";
    if (candle?.time === time) {
      slots.push({ time, bar, ...candle.reading });
      next += 1;
    } else {
      slots.push({ time, bar, status: "missing" });
    }
  }
  return slots;
}

/** Refuses data of another market, and a state that is neither observed nor unknown. */
function assertReading(input: PerpMarkInput | PerpBookInput, coin: string, what: string): void {
  if (input.coin !== checkedCoin(coin)) throw new Error(what + " is for another coin");
  if (input.state !== "observed" && input.state !== "unknown") throw new Error(what + " has no known state");
}

/** The mark price line. Use null when nothing arrived. */
export function perpMarkView(coin: string, mark: PerpMarkInput | null | undefined): PerpMarkView {
  if (mark === null || mark === undefined) return { status: "unknown", reason: "missing" };
  assertReading(mark, coin, "mark");
  if (mark.state === "unknown") return { status: "unknown", reason: mark.reason };
  return {
    status: "observed",
    price: positive(mark.price, "mark price"),
    receivedAtMs: whole(mark.receivedAtMs, 1, "mark arrival time"),
  };
}

function bookSide(levels: unknown, what: "bid" | "ask"): PerpBookLevel[] {
  if (!Array.isArray(levels)) throw new Error("book " + what + "s must be an array");
  const side = [...levels as readonly unknown[]].map((level): PerpBookLevel => {
    const { price, size, orders } = fields(level, what + " level");
    return {
      price: positive(price, what + " price"),
      size: positive(size, what + " size"),
      orders: whole(orders, 1, what + " order count"),
    };
  });
  side.forEach(({ price }, at) => {
    if (at === 0) return;
    const better = side[at - 1]!.price;
    if (!(what === "bid" ? isBelow(price, better) : isBelow(better, price))) {
      throw new Error("book " + what + "s must be ordered from the best price");
    }
  });
  return side;
}

/** The levels of a book ladder. A book with no level at all is unknown. Use null when nothing arrived. */
export function perpBookView(coin: string, book: PerpBookInput | null | undefined): PerpBookView {
  if (book === null || book === undefined) return { status: "unknown", reason: "missing" };
  assertReading(book, coin, "book");
  if (book.state === "unknown") return { status: "unknown", reason: book.reason };
  const venueTimeMs = whole(book.venueTimeMs, 1, "book time");
  const bids = bookSide(book.bids, "bid"), asks = bookSide(book.asks, "ask");
  const bid = bids[0], ask = asks[0];
  if (bid === undefined && ask === undefined) return { status: "unknown", reason: "empty" };
  if (bid !== undefined && ask !== undefined && !isBelow(bid.price, ask.price)) throw new Error("book is crossed");
  return { status: "observed", venueTimeMs, bids, asks };
}
