/**
 * Candles of one Hyperliquid perpetual that stay current: the public history, joined with the live
 * candle and trade channels.
 *
 * Read only. The caller injects a reader for the venue's public `info` endpoint and forwards the
 * messages of its own WebSocket. The session can only ask for candles and subscribe to two public
 * channels, so an order or an account read cannot be expressed. The caller also picks the network and
 * must label testnet data.
 *
 * The sources overlap, and these rules keep a trade from being counted twice. The public testnet
 * followed them on 30 Dec 2026, in 144 live candles and over 1,100 trades:
 *
 * - A candle of the venue covers every trade of its interval so far. The field `n` is their number, so
 *   the candle with more trades replaces the other one. Candles are never added up.
 * - A trade arrives just before its candle does. When every trade since the start of an interval was
 *   seen, they add up to that candle, and are shown until it arrives.
 * - The live channels only speak when somebody trades, so a loss is silent. After each subscription,
 *   and after each long silence, the history is read again from where the live data stopped.
 * - An interval without a candle stays "missing". Between two trades, the history fills quiet intervals
 *   with empty candles. So once a later trade shows such a hole, the history is asked for it, once.
 * - Two candles of the venue that cannot both be true are a contradiction, and nothing here can tell which one
 *   is wrong. The later one is refused, and the history is asked for that interval. If it contradicts the held
 *   candle too, reads fail until the next connection, which forgets all candles and reads every bar again.
 *
 * Prices and sizes stay the exact decimal strings of the venue.
 *
 * The caller must ping at least every 10 seconds, because a quiet market sends nothing by itself. Without the
 * pongs, it looks like a dead connection after `maxSilenceMs`.
 *
 * Known limits: the clock must be right to about a second. When the venue silently drops a subscription
 * but keeps the connection, this looks like a quiet market. A message that comes over two seconds late is
 * only noticed after a silence above `maxSilenceMs`. Spot, outcome and builder-deployed markets (`dex:COIN`)
 * are refused.
 */

import type { HyperliquidFundingReply } from "./hl-funding-trends.js";
import { isResampleRange, resampleGrid } from "./resample.js";

const MINUTE_MS = 60_000, HOUR_MS = 60 * MINUTE_MS, DAY_MS = 24 * HOUR_MS;

/** All intervals of the venue, in milliseconds. They are aligned to the Unix epoch, so a week starts on a
 * Thursday. "1M" is 30 days, not a calendar month. */
export const HYPERLIQUID_CANDLE_INTERVALS = Object.freeze({
  "1m": MINUTE_MS, "3m": 3 * MINUTE_MS, "5m": 5 * MINUTE_MS, "15m": 15 * MINUTE_MS, "30m": 30 * MINUTE_MS,
  "1h": HOUR_MS, "2h": 2 * HOUR_MS, "4h": 4 * HOUR_MS, "8h": 8 * HOUR_MS, "12h": 12 * HOUR_MS,
  "1d": DAY_MS, "3d": 3 * DAY_MS, "1w": 7 * DAY_MS, "1M": 30 * DAY_MS,
});
export type HyperliquidCandleInterval = keyof typeof HYPERLIQUID_CANDLE_INTERVALS;

/** The venue keeps no more than this per interval, and sends them all in one answer. */
export const HYPERLIQUID_CANDLE_MAX_BARS = 5_000;

export interface HyperliquidCandleRequest {
  readonly type: "candleSnapshot";
  /** Both times are inclusive. */
  readonly req: {
    readonly coin: string; readonly interval: HyperliquidCandleInterval;
    readonly startTime: number; readonly endTime: number;
  };
}

/** Sends the request as the JSON body. It rejects when the request fails or `signal` aborts. The reader for
 * funding can be the same function. */
export type HyperliquidCandleReader =
  (request: HyperliquidCandleRequest, signal: AbortSignal) => Promise<HyperliquidFundingReply>;

/** Everything that a session sends on a WebSocket. */
export interface HyperliquidCandleSubscription {
  readonly method: "subscribe";
  readonly subscription:
    | { readonly type: "candle"; readonly coin: string; readonly interval: HyperliquidCandleInterval }
    | { readonly type: "trades"; readonly coin: string };
}

export interface HyperliquidCandleOptions {
  readonly read: HyperliquidCandleReader;
  /** Must be listed. For an unknown coin, the venue drops the whole WebSocket connection. */
  readonly coin: string;
  readonly interval: HyperliquidCandleInterval;
  /** Intervals to show, from 1 to {@link HYPERLIQUID_CANDLE_MAX_BARS}. Default: 500. */
  readonly bars?: number;
  /** Called after each change, when `view` already answers with it. Time alone also changes a view, for
   * example to "stale", and causes no call. So a screen must read on a timer too. Must not throw. */
  readonly changed?: () => void;
  /** After a longer silence, a connection is "stale", and the next message leads to another read of the
   * history. Default: 15 seconds. The caller must ping at least every 10 seconds. That leaves 5 seconds
   * for the pong of a quiet market. */
  readonly maxSilenceMs?: number;
  readonly nowMs?: () => number;
  /** Runs a function later, and returns a function that cancels this. Default: `setTimeout`. */
  readonly schedule?: (run: () => void, delayMs: number) => () => void;
}

/**
 * live: subscribed, and joined to the history without a gap.
 * catching-up: subscribed, but trades since the last connection or during a long silence can still be missing.
 * The history is read soon.
 * stale: nothing arrived for a while, but the connection was not reported as lost.
 * disconnected: there is no connection, or the venue has not confirmed both subscriptions yet.
 * failed: like catching-up, but the history could not be read, or it kept contradicting the candles held here.
 * Nothing is tried until the next connection. After a contradiction, that one starts without the old candles.
 */
export type HyperliquidCandleStatus = "live" | "catching-up" | "stale" | "disconnected" | "failed" | "closed";

export interface HyperliquidCandleProblem {
  /** answer-behind: the history lacks trades that had arrived before the request.
   * push-refused: a live message was malformed or contradicts an earlier one.
   * clock-skew: the venue sent a time that lies in the future of this clock. */
  readonly kind: "read-failed" | "read-timeout" | "answer-refused" | "answer-behind" | "push-refused" | "clock-skew";
  /** Names the field and never repeats its content. */
  readonly detail: string;
}

export type HyperliquidCandleReading =
  | {
    readonly status: "observed";
    readonly open: string; readonly high: string; readonly low: string; readonly close: string;
    /** In the coin, not in dollars. */
    readonly volume: string;
    readonly trades: number;
    /** trades: added up from single trades, because the candle of the venue has not caught up yet. */
    readonly source: "venue" | "trades";
  }
  /** The venue reports that nothing traded. */
  | { readonly status: "no-trades" }
  /** No candle arrived. That does not say whether something traded. */
  | { readonly status: "missing" };

export type HyperliquidCandleSlot = {
  readonly openMs: number;
  /** forming: its values can still change. */
  readonly bar: "forming" | "closed";
  /** False when trades can be missing: the connection was down, or the history is not read yet. */
  readonly covered: boolean;
} & HyperliquidCandleReading;

export interface HyperliquidCandleView {
  readonly coin: string;
  readonly interval: HyperliquidCandleInterval;
  readonly status: HyperliquidCandleStatus;
  /** Every trade that the venue reports for this time is included. Null until the history was read. */
  readonly covered: { readonly fromMs: number; readonly toMs: number } | null;
  /** What went wrong last. Null again after the next successful read. */
  readonly problem: HyperliquidCandleProblem | null;
  /** One per interval, from old to new. The last one holds the current time. */
  readonly slots: readonly HyperliquidCandleSlot[];
}

export interface HyperliquidCandleConnection {
  /** Takes every message of the connection as decoded JSON. This includes pongs and messages for others,
   * because each one shows that the connection is alive. */
  receive(message: unknown): void;
  /** Call this when the connection has ended. */
  lost(): void;
}

export interface HyperliquidCandleHistory {
  /** Call this for each new WebSocket once it is open. It subscribes, and replaces the connection before. Ping at
   * least every 10 seconds. After a contradiction, every candle is "missing" until the history was read again. */
  connect(send: (message: HyperliquidCandleSubscription) => void): HyperliquidCandleConnection;
  view(): HyperliquidCandleView;
  /** Ends the session for good. The WebSocket belongs to the caller and stays open. */
  close(): void;
}

/** How long a trade may take to reach the history and the live channels. Measured: below half a second. */
const SETTLE_MS = 2_000;
/** How far a time may lie ahead of this clock, because two clocks never agree exactly. */
const AHEAD_MS = 2_000;
/** The pause before a read. It is longer than `SETTLE_MS`, so the answer includes what made the read necessary. */
const READ_DELAY_MS = 2_500;
const READ_TIMEOUT_MS = 30_000;
/** One read costs up to 104 of the 1,200 points that the venue grants an IP address per minute. */
const READS_PER_MINUTE = 10;
/** In a row, over about five minutes. */
const MAX_FAILURES = 8;
/** A ping every 10 seconds, and half of that again for a slow pong. */
const MAX_SILENCE_MS = 15_000;
/** The most trades in one message, and at one moment. Real messages had at most 30 trades. */
const MAX_TRADES = 2_000;
/** Longer than any real value. It keeps the maths cheap for hostile input. */
const MAX_TEXT_LENGTH = 40;

/** A candle that is kept. All prices are "0" when it has no trades. */
interface Candle {
  readonly openMs: number;
  readonly open: string; readonly high: string; readonly low: string; readonly close: string;
  readonly volume: string;
  readonly trades: number;
  readonly source: "venue" | "trades";
}

interface Trade { readonly id: string; readonly timeMs: number; readonly price: string; readonly size: string }

/** The trades of one connection. */
interface Tape {
  /** No trade from here on is missing. A message can lack trades from the moment of its first one, so this
   * begins a millisecond after that. */
  fromMs: number;
  newestMs: number;
  /** The trades at `newestMs`, to notice one that is sent twice. */
  ids: string[];
  /** The interval of the newest trade, if all of its trades were seen. */
  sum: Candle | undefined;
}

interface Link {
  /** Whether the venue has confirmed each subscription. */
  candle: boolean;
  trades: boolean;
  /** Since then, nothing has cast doubt on the live data. */
  sureSinceMs: number;
  heardAtMs: number;
  /** Whether the history was read since `sureSinceMs`, so that no trade is missing between the two. */
  joined: boolean;
  tape: Tape | undefined;
}

class Refusal extends Error {
  constructor(readonly kind: HyperliquidCandleProblem["kind"], detail: string) { super(detail); }
}
const refused = (detail: string): Refusal => new Refusal("answer-refused", detail);

function record(value: unknown, what: string): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw refused(what);
  return value as Readonly<Record<string, unknown>>;
}

/** A copy by position, without the iterator or the methods of the value. */
function list(value: unknown, most: number, what: string): readonly unknown[] {
  if (!Array.isArray(value)) throw refused(what);
  const source = value as readonly unknown[], { length } = source;
  if (!isWhole(length, 0, most)) throw refused(what + " count");
  return Array.from({ length }, (_, at) => source[at]);
}

function isWhole(value: unknown, least: number, most = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= least && value <= most;
}

function whole(value: unknown, least: number, what: string): number {
  if (!isWhole(value, least)) throw refused(what);
  return value;
}

/** No sign, exponent, space or leading zero. */
function amount(value: unknown, what: string): string {
  if (typeof value !== "string" || value.length > MAX_TEXT_LENGTH || !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value)) {
    throw refused(what);
  }
  return value;
}
const isZero = (value: string): boolean => !/[1-9]/.test(value);

function positive(value: unknown, what: string): string {
  const text = amount(value, what);
  if (isZero(text)) throw refused(what);
  return text;
}

const placesOf = (value: string): number => value.split(".")[1]?.length ?? 0;

/** The value as a whole number of the smallest unit with this many decimals. */
function unitsOf(value: string, places: number): bigint {
  const [digits = "", part = ""] = value.split(".");
  return BigInt(digits + part.padEnd(places, "0"));
}

/** Negative when `left` is smaller, and zero when both are equal, such as 7.5 and 7.50. */
function compare(left: string, right: string): number {
  const places = Math.max(placesOf(left), placesOf(right)), a = unitsOf(left, places), b = unitsOf(right, places);
  return a < b ? -1 : a > b ? 1 : 0;
}

function sumOf(left: string, right: string): string {
  const places = Math.max(placesOf(left), placesOf(right));
  const digits = (unitsOf(left, places) + unitsOf(right, places)).toString().padStart(places + 1, "0");
  return places === 0 ? digits : digits.slice(0, -places) + "." + digits.slice(-places);
}

/** Whether two candles of the venue for one interval cannot both be true. The later one can only add trades. */
function contradict(one: Candle, other: Candle): boolean {
  // An empty candle has no price, so nothing can contradict it.
  if (one.trades === 0 || other.trades === 0) return false;
  const [older, newer] = one.trades <= other.trades ? [one, other] : [other, one];
  const [open, high, low, close, volume] = (["open", "high", "low", "close", "volume"] as const)
    .map((field) => compare(older[field], newer[field])) as [number, number, number, number, number];
  if (open !== 0) return true;
  return older.trades === newer.trades ? high !== 0 || low !== 0 || close !== 0 || volume !== 0
    : high > 0 || low < 0 || volume >= 0;
}

/** The candle after one more trade. */
function grown(candle: Candle | undefined, openMs: number, { price, size }: Trade): Candle {
  if (candle === undefined) {
    return { openMs, open: price, high: price, low: price, close: price, volume: size, trades: 1, source: "trades" };
  }
  return {
    ...candle, close: price, volume: sumOf(candle.volume, size), trades: candle.trades + 1,
    high: compare(price, candle.high) > 0 ? price : candle.high,
    low: compare(price, candle.low) < 0 ? price : candle.low,
  };
}

/** Starts to read the history on the next turn, also without a connection. Runs until `close()`. */
export function createHyperliquidCandleHistory(options: HyperliquidCandleOptions): HyperliquidCandleHistory {
  const {
    read, coin, interval, bars = 500, changed, maxSilenceMs = MAX_SILENCE_MS, nowMs = Date.now,
    schedule = (run, delayMs) => { const timer = setTimeout(run, delayMs); return () => { clearTimeout(timer); }; },
  } = options;
  if (typeof read !== "function" || typeof nowMs !== "function" || typeof schedule !== "function"
    || (changed !== undefined && typeof changed !== "function")) throw new TypeError("expected a reader and functions");
  if (typeof coin !== "string" || !/^[A-Za-z0-9]+$/.test(coin)) throw new TypeError("expected a perpetual coin name");
  if (typeof interval !== "string" || !Object.hasOwn(HYPERLIQUID_CANDLE_INTERVALS, interval)) {
    throw new TypeError("expected an interval of the venue");
  }
  if (!isWhole(bars, 1, HYPERLIQUID_CANDLE_MAX_BARS)) {
    throw new TypeError("expected 1 to " + HYPERLIQUID_CANDLE_MAX_BARS + " bars");
  }
  if (!isWhole(maxSilenceMs, 1)) throw new TypeError("expected a silence limit in whole milliseconds");

  const sizeMs = HYPERLIQUID_CANDLE_INTERVALS[interval];
  const openOf = (atMs: number): number => atMs - atMs % sizeMs;
  const clock = (): number => {
    const atMs = nowMs();
    if (!isWhole(atMs, 1)) throw new TypeError("the clock must give whole Unix milliseconds");
    return atMs;
  };

  /** By open time. */
  const held = Object.create(null) as Record<number, Candle>;
  let newestMs: number | undefined;
  /** Older candles were deleted, and are not taken again. */
  let heldFromMs = 0;
  /** The history was asked for every interval before this one, or the venue has sent its candle. */
  let askedToMs = 0;
  /** What is covered without the current connection. */
  let covered: { readonly fromMs: number; readonly toMs: number } | undefined;
  let link: Link | undefined;
  let reading: AbortController | undefined;
  /** The next read, or the time limit of the current one. */
  let timer: { readonly dueMs: number; readonly cancel: () => void } | undefined;
  /** When the last reads began. */
  let begun: readonly number[] = [];
  let failures = 0;
  let problem: HyperliquidCandleProblem | null = null;
  /** The oldest interval whose held candle the venue has contradicted. It stays when the history agrees with that
   * candle later, because others can be wrong too. */
  let contradictedMs: number | undefined;
  let closed = false;

  const subscribed = (): boolean => link !== undefined && link.candle && link.trades;
  const coveredNow = (): typeof covered => covered !== undefined && link?.joined === true
    ? { fromMs: covered.fromMs, toMs: Math.max(covered.toMs, link.heardAtMs - SETTLE_MS) } : covered;
  /** The first and the last interval to show. A new one can begin at the venue a moment before it does here. */
  const rangeAt = (atMs: number): { readonly firstMs: number; readonly lastMs: number } => {
    const lastMs = Math.max(openOf(atMs), newestMs ?? 0);
    return { firstMs: lastMs - (bars - 1) * sizeMs, lastMs };
  };
  const created = rangeAt(clock());
  if (!isResampleRange(created.firstMs, created.lastMs + sizeMs, sizeMs)) throw new TypeError("the bars reach back before 1970");

  /** Always the last step, because the caller may call back into the session. */
  const notify = (): void => {
    // A mistake of the caller must surface, but it must not stop the session.
    try { changed?.(); } catch (error) { queueMicrotask(() => { throw error; }); }
  };

  /** Keeps the candle that includes more trades. `settled`: the venue has had time to include them all. */
  const keep = (candle: Candle, settled = false): void => {
    const { openMs, trades, source } = candle, known = held[openMs];
    if (openMs < heldFromMs) return;
    const confirms = known?.source === "trades" && source === "venue" && (settled || trades === known.trades);
    if (known === undefined || trades > known.trades || confirms) held[openMs] = candle;
    newestMs = Math.max(newestMs ?? 0, openMs);
  };
  /** Counts back from the newest candle and not from the clock. So a jump of the clock deletes nothing. */
  const trim = (): void => {
    const firstMs = (newestMs ?? 0) - (bars - 1) * sizeMs;
    if (firstMs <= heldFromMs) return;
    heldFromMs = firstMs;
    for (const openMs of Object.keys(held).map(Number)) if (openMs < firstMs) delete held[openMs];
  };

  /** Refuses a candle that contradicts the held one. */
  const agree = (candle: Candle): void => {
    const { openMs } = candle, known = held[openMs];
    if (known?.source !== "venue" || !contradict(known, candle)) return;
    contradictedMs = Math.min(contradictedMs ?? openMs, openMs);
    throw refused("candle contradicts an earlier one");
  };

  /** A checked candle, or undefined when it belongs to another market or interval. */
  const candleOf = (value: unknown, atMs: number): Candle | undefined => {
    const { t, T, s, i, o, h, l, c, v, n } = record(value, "candle");
    if (typeof s !== "string" || typeof i !== "string") throw refused("candle market");
    if (s !== coin || i !== interval) return undefined;
    const openMs = whole(t, 0, "candle open time");
    if (openMs % sizeMs !== 0 || T !== openMs + sizeMs - 1) throw refused("candle time span");
    if (openMs > atMs + AHEAD_MS) throw new Refusal("clock-skew", "candle open time");
    const trades = whole(n, 0, "candle trade count"), volume = amount(v, "candle volume");
    if (isZero(volume) !== (trades === 0)) throw refused("candle volume and trade count");
    if (trades === 0) return { openMs, open: "0", high: "0", low: "0", close: "0", volume, trades, source: "venue" };
    const open = positive(o, "candle open"), high = positive(h, "candle high");
    const low = positive(l, "candle low"), close = positive(c, "candle close");
    if ([open, close].some((price) => compare(price, low) < 0 || compare(price, high) > 0)) throw refused("candle range");
    return { openMs, open, high, low, close, volume, trades, source: "venue" };
  };
  const tradeOf = (value: unknown, atMs: number): Trade | undefined => {
    const { coin: traded, px, sz, time, tid } = record(value, "trade");
    if (typeof traded !== "string") throw refused("trade market");
    if (traded !== coin) return undefined;
    const timeMs = whole(time, 1, "trade time"), number = whole(tid, 0, "trade number");
    if (timeMs > atMs + AHEAD_MS) throw new Refusal("clock-skew", "trade time");
    return { id: timeMs + "-" + number, timeMs, price: positive(px, "trade price"), size: positive(sz, "trade size") };
  };

  /** From now on, trades can be missing until the history is read again. */
  const doubt = (at: Link, atMs: number): void => {
    covered = coveredNow();
    // Measured by a clock that ran ahead and was set back. Then only a new read can tell.
    if (covered !== undefined && covered.toMs > atMs) covered = undefined;
    at.joined = false;
    at.sureSinceMs = atMs;
    at.tape = undefined;
  };

  const takeCandles = (data: unknown, atMs: number): boolean => {
    const values = Array.isArray(data) ? list(data, HYPERLIQUID_CANDLE_MAX_BARS, "candles") : [data];
    const candles = values.map((value) => candleOf(value, atMs)).filter((candle) => candle !== undefined);
    for (const candle of candles) {
      agree(candle);
      keep(candle);
    }
    return candles.length > 0;
  };
  const takeTrade = (at: Link, trade: Trade): void => {
    const { id, timeMs } = trade, openMs = openOf(timeMs);
    const tape = at.tape ??= { fromMs: timeMs + 1, newestMs: timeMs, ids: [], sum: undefined };
    if (timeMs < tape.newestMs || (timeMs === tape.newestMs && tape.ids.length >= MAX_TRADES)) {
      // It could be new or a repeat. So the sum starts again with a later interval, and until then the venue's
      // own candles do the work.
      at.tape = { fromMs: tape.newestMs + 1, newestMs: tape.newestMs, ids: [], sum: undefined };
      return;
    }
    if (timeMs > tape.newestMs) tape.ids = [];
    if (tape.ids.includes(id)) return;
    tape.ids.push(id);
    tape.newestMs = timeMs;
    const sum = tape.sum?.openMs === openMs ? tape.sum : undefined;
    tape.sum = sum !== undefined || openMs >= tape.fromMs ? grown(sum, openMs, trade) : undefined;
    if (tape.sum !== undefined) keep(tape.sum);
  };
  const takeTrades = (at: Link, data: unknown, atMs: number): boolean => {
    const trades = list(data, MAX_TRADES, "trades").map((value) => tradeOf(value, atMs)).filter((trade) => trade !== undefined);
    // The venue sends the oldest first. Before it confirms the subscription, nothing says that they are complete.
    if (at.trades) for (const trade of trades) takeTrade(at, trade);
    return trades.length > 0;
  };
  const takeAnswer = (at: Link, data: unknown, atMs: number): boolean => {
    const { method, subscription } = record(data, "subscription answer");
    const { type, coin: answered, interval: length } = record(subscription, "subscription");
    if (answered !== coin || (type !== "trades" && (type !== "candle" || length !== interval))) return false;
    at[type] = method === "subscribe";
    doubt(at, atMs);
    failures = 0;
    return true;
  };
  /** Returns whether something changed. */
  const take = (at: Link, message: unknown, atMs: number): boolean => {
    const { channel, data } = record(message, "message");
    if (channel === "subscriptionResponse") return takeAnswer(at, data, atMs);
    if (channel === "candle") return takeCandles(data, atMs);
    return channel === "trades" && takeTrades(at, data, atMs);
  };

  /** Where the next read has to start, or undefined when nothing is missing. */
  const wantedFrom = (atMs: number): number | undefined => {
    const { firstMs } = rangeAt(atMs);
    askedToMs = Math.max(askedToMs, firstMs);
    if (covered === undefined) return firstMs;
    if (!subscribed()) return undefined;
    // Behind the newest candle, a hole or a sum of trades needs the word of the venue.
    while (newestMs !== undefined && askedToMs < newestMs && held[askedToMs]?.source === "venue") askedToMs += sizeMs;
    const hole = newestMs !== undefined && askedToMs < newestMs ? askedToMs : undefined;
    const seam = link?.joined === true ? undefined : openOf(Math.min(covered.toMs, contradictedMs ?? Infinity));
    if (hole === undefined && seam === undefined) return undefined;
    return Math.max(firstMs, Math.min(hole ?? Infinity, seam ?? Infinity));
  };
  const plan = (): void => {
    if (closed || reading !== undefined || failures > MAX_FAILURES) return;
    const atMs = clock();
    if (wantedFrom(atMs) === undefined) return;
    const quotaMs = begun.length < READS_PER_MINUTE ? 0 : begun[0]! + MINUTE_MS - atMs;
    const dueMs = atMs + Math.min(MINUTE_MS, Math.max(READ_DELAY_MS * 2 ** failures, quotaMs));
    if (timer !== undefined && timer.dueMs <= dueMs) return;
    timer?.cancel();
    timer = { dueMs, cancel: schedule(start, dueMs - atMs) };
  };
  const start = (): void => {
    timer = undefined;
    if (closed || reading !== undefined) return;
    const sentMs = clock(), fromMs = wantedFrom(sentMs);
    if (fromMs !== undefined) void load(fromMs, sentMs);
  };

  /** Checks the whole answer before it changes anything. `before` was the newest candle at the time of the request. */
  const merge = (reply: unknown, fromMs: number, sentMs: number, lastMs: number, before: Candle | undefined): void => {
    const { body, receivedAtMs } = record(reply, "reply"), atMs = clock();
    // An older answer, such as one from a cache, says nothing about the time since then.
    if (whole(receivedAtMs, 1, "arrival time") < sentMs) throw new Refusal("answer-behind", "arrival time");
    const candles = list(body, HYPERLIQUID_CANDLE_MAX_BARS, "candle history").map((value) => {
      const candle = candleOf(value, atMs);
      if (candle === undefined) throw refused("a candle for another market");
      if (candle.openMs < fromMs || candle.openMs > lastMs) throw refused("a candle outside the requested time");
      agree(candle);
      return candle;
    });
    candles.forEach(({ openMs }, at) => {
      if (at > 0 && openMs <= candles[at - 1]!.openMs) throw refused("candles out of order");
    });
    for (const candle of candles) keep(candle, candle.openMs + sizeMs <= sentMs - SETTLE_MS);
    trim();
    if (before !== undefined && before.openMs >= fromMs) {
      const again = candles.find(({ openMs }) => openMs === before.openMs);
      if (again === undefined || (before.source === "venue" && again.trades < before.trades)) {
        throw new Refusal("answer-behind", "newest candle");
      }
    }
    // An answer that starts later leaves the intervals before it open. Its candles can even reveal a hole there.
    const openMs = held[askedToMs]?.source === "venue" ? askedToMs + sizeMs : askedToMs;
    if (fromMs <= openMs) askedToMs = Math.max(askedToMs, candles.at(-1)?.openMs ?? fromMs);
    const reached = coveredNow(), toMs = sentMs - SETTLE_MS;
    covered = reached !== undefined && fromMs <= reached.toMs
      ? { fromMs: reached.fromMs, toMs: Math.max(reached.toMs, toMs) } : { fromMs, toMs };
    if (link !== undefined && subscribed() && link.sureSinceMs <= toMs) link.joined = true;
  };
  const finish = (at: AbortController, failure?: Refusal): void => {
    if (reading !== at) return;
    reading = undefined;
    timer?.cancel();
    timer = undefined;
    failures = failure === undefined ? 0 : failures + 1;
    problem = failure === undefined ? null : { kind: failure.kind, detail: failure.message };
    plan();
    notify();
  };
  const load = async (fromMs: number, sentMs: number): Promise<void> => {
    const at = reading = new AbortController(), { lastMs } = rangeAt(sentMs);
    const before = newestMs === undefined ? undefined : held[newestMs];
    begun = [...begun.slice(1 - READS_PER_MINUTE), sentMs];
    timer = {
      dueMs: sentMs + READ_TIMEOUT_MS,
      cancel: schedule(() => {
        finish(at, new Refusal("read-timeout", "the reader did not answer"));
        at.abort();
      }, READ_TIMEOUT_MS),
    };
    try {
      const reply = await read({ type: "candleSnapshot", req: { coin, interval, startTime: fromMs, endTime: lastMs + sizeMs - 1 } }, at.signal);
      if (reading !== at) return;
      merge(reply, fromMs, sentMs, lastMs, before);
      finish(at);
    } catch (error) {
      finish(at, error instanceof Refusal ? error : new Refusal("read-failed", "the reader rejected"));
    }
  };
  timer = { dueMs: 0, cancel: schedule(start, 0) };

  /** Starts over like a new session. The request limit stays, and so does the problem until a read succeeds. */
  const forget = (): void => {
    for (const openMs of Object.keys(held).map(Number)) delete held[openMs];
    newestMs = covered = contradictedMs = undefined;
    heldFromMs = askedToMs = failures = 0;
    // A read under way began where the forgotten candles ended. Its answer would hide that the rest is missing.
    const old = reading;
    reading = undefined;
    timer?.cancel();
    timer = undefined;
    // At once, because the history needs no confirmed connection.
    plan();
    // The last step, because the reader may call back.
    old?.abort();
  };

  /** Whether nothing arrived for too long. A clock that was set back cannot tell, so it counts as well. */
  const isSilent = (at: Link, atMs: number): boolean => {
    const silentMs = atMs - at.heardAtMs;
    return silentMs < -AHEAD_MS || silentMs > maxSilenceMs;
  };
  const statusAt = (atMs: number): HyperliquidCandleStatus => {
    if (closed) return "closed";
    if (link === undefined || !subscribed()) return "disconnected";
    if (!link.joined) return failures > MAX_FAILURES ? "failed" : "catching-up";
    return isSilent(link, atMs) ? "stale" : "live";
  };
  const readingOf = (candle: Candle | undefined): HyperliquidCandleReading => {
    if (candle === undefined) return { status: "missing" };
    if (candle.trades === 0) return { status: "no-trades" };
    const { open, high, low, close, volume, trades, source } = candle;
    return { status: "observed", open, high, low, close, volume, trades, source };
  };

  return {
    connect(send) {
      if (typeof send !== "function") throw new TypeError("expected a function that sends a message");
      const atMs = clock();
      const at: Link = { candle: false, trades: false, sureSinceMs: atMs, heardAtMs: atMs, joined: false, tape: undefined };
      const lost = (): void => {
        if (link !== at) return;
        covered = coveredNow();
        link = undefined;
        notify();
      };
      if (!closed && contradictedMs !== undefined) forget();
      if (!closed) {
        covered = coveredNow();
        link = at;
        try {
          send({ method: "subscribe", subscription: { type: "candle", coin, interval } });
          send({ method: "subscribe", subscription: { type: "trades", coin } });
        } catch { lost(); }
        if (link === at) notify();
      }
      return {
        lost,
        receive(message) {
          if (link !== at) return;
          const receivedMs = clock(), wasStale = statusAt(receivedMs) === "stale";
          // The message can be older than the silence. So it proves nothing about the trades in between.
          if (isSilent(at, receivedMs)) doubt(at, receivedMs);
          let news = true;
          try {
            news = take(at, message, receivedMs) || wasStale;
          } catch (error) {
            // It could have been for this market, so its trades can be missing.
            const { kind, message: detail } = error instanceof Refusal ? error : refused("message");
            problem = { kind: kind === "answer-refused" ? "push-refused" : kind, detail };
            doubt(at, receivedMs);
          }
          at.heardAtMs = receivedMs;
          trim();
          plan();
          if (news) notify();
        },
      };
    },
    view() {
      const atMs = clock(), status = statusAt(atMs), live = status === "live", reached = coveredNow();
      const { firstMs, lastMs } = rangeAt(atMs), { bucketCount } = resampleGrid(firstMs, lastMs + sizeMs, sizeMs);
      const slots = Array.from({ length: bucketCount }, (_, at): HyperliquidCandleSlot => {
        const openMs = firstMs + at * sizeMs, endMs = openMs + sizeMs;
        const known = reached !== undefined && openMs >= reached.fromMs, settled = known && endMs <= reached.toMs;
        return {
          openMs,
          // While live, an interval stays open until its last trades have had the time to arrive.
          bar: (live ? settled : endMs <= atMs) ? "closed" : "forming",
          covered: settled || (known && live),
          ...readingOf(held[openMs]),
        };
      });
      return { coin, interval, status, covered: reached ?? null, problem, slots };
    },
    close() {
      if (closed) return;
      covered = coveredNow();
      closed = true;
      link = undefined;
      timer?.cancel();
      timer = undefined;
      reading?.abort();
      reading = undefined;
      notify();
    },
  };
}
