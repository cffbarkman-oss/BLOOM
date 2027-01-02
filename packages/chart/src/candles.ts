/**
 * Candles.
 *
 * One contract for every chart surface - the terminal, the token page, and the embeddable widget -
 * so that three renderers cannot disagree about what a minute means. Everything is derived from
 * trades: no surface is allowed to invent an OHLC bar from a price feed, because a price feed has
 * no volume and a chart without volume is decoration.
 */

export type Interval = "1m" | "5m" | "15m" | "1h" | "4h" | "1d";

/** Frozen, because every chart surface and `isInterval` read this one table. */
export const INTERVAL_SECONDS: Readonly<Record<Interval, number>> = Object.freeze({
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "1h": 3_600,
  "4h": 14_400,
  "1d": 86_400,
});

export function isInterval(value: unknown): value is Interval {
  return typeof value === "string" && Object.hasOwn(INTERVAL_SECONDS, value);
}

export interface Trade {
  /** Unix seconds. */
  timestamp: number;
  /** Raw quote units per base unit, as a float for display. */
  price: number;
  baseSize: bigint;
  /** Raw quote units traded (lamports for SOL). */
  quoteSize: bigint;
  /** Explicit quote token mint, absent for legacy or implicit-quote sources. */
  quoteMint?: string;
  /** Independently supplied quote precision, absent/null when unknown. */
  quoteDecimals?: number | null;
}

/**
 * A trade with the identity that its source gave it, such as a canonical event id. Two trades can
 * share every other field: swaps in one second may have the same price and size. So only an equal id
 * makes two deliveries one trade.
 */
export interface IdentifiedTrade extends Trade {
  id: string;
}

/** What a chart learns after it has built its bars. Both lists are required, so a misspelt one is refused. */
export interface TradeCorrections {
  /**
   * Trades that arrived late, arrived again or came back changed, in arrival order. A trade
   * with a known id replaces the stored one: the last version wins. An identical copy changes nothing.
   */
  trades: readonly IdentifiedTrade[];
  /** Ids a reorganisation dropped. An id that `trades` also holds was included again: it stays. */
  removed: readonly string[];
}

export interface Candle {
  /** Start of the bucket, unix seconds, aligned to the interval. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volumeBase: bigint;
  /** Volume in raw quote units. */
  volumeQuote: bigint;
  /** Same denomination as the trades used to build the candle. */
  quoteMint?: string;
  quoteDecimals?: number | null;
  trades: number;
}

/** Floor a timestamp to the start of its interval bucket. */
export function bucketStart(unixSeconds: number, interval: Interval): number {
  if (!isInterval(interval)) throw new Error("unsupported candle interval");
  if (!Number.isFinite(unixSeconds) || unixSeconds < 0) {
    throw new Error("timestamp must be a finite nonnegative number");
  }
  const size = INTERVAL_SECONDS[interval];
  // Subtract the remainder to avoid overflow when rounding large finite timestamps.
  return unixSeconds - (unixSeconds % size);
}

/** Incomparable quote amounts and prices must not share a chart series. */
function assertSingleQuoteMint(entries: readonly { quoteMint?: string; quoteDecimals?: number | null }[]): void {
  const quoteMint = entries[0]?.quoteMint;
  const quoteDecimals = entries[0]?.quoteDecimals ?? null;
  if (entries.some((entry) => entry.quoteMint !== quoteMint)) {
    throw new Error("cannot combine different quote mints in one candle series");
  }
  if (entries.some((entry) => (entry.quoteDecimals ?? null) !== quoteDecimals
    || (entry.quoteDecimals !== undefined && entry.quoteDecimals !== null &&
        (!Number.isInteger(entry.quoteDecimals) || entry.quoteDecimals < 0 || entry.quoteDecimals > 255)))) {
    throw new Error("incompatible quote precision in candle series");
  }
}

function assertTrade(trade: Trade): void {
  if (!Number.isFinite(trade.price) || trade.price <= 0) {
    throw new Error("trade price must be a positive finite number");
  }
  if (typeof trade.baseSize !== "bigint" || trade.baseSize < 0n ||
      typeof trade.quoteSize !== "bigint" || trade.quoteSize < 0n) {
    throw new Error("trade sizes must be nonnegative bigints");
  }
  if (!Number.isFinite(trade.timestamp) || trade.timestamp < 0) {
    throw new Error("timestamp must be a finite nonnegative number");
  }
}

/**
 * Builds candles from trades, sorted and bucketed. Trades may arrive unsorted.
 * Equal timestamps retain input order; event-backed callers provide replay-ordered trades.
 * If the source did not establish transaction positions, same-slot open/close may be uncertain.
 *
 * Buckets with no trades produce no candle. That is deliberate: a synthetic empty bar would draw
 * liquidity that did not exist, which is the chart equivalent of inventing volume.
 */
export function buildCandles(trades: Trade[], interval: Interval): Candle[] {
  if (!isInterval(interval)) throw new Error("unsupported candle interval");
  assertSingleQuoteMint(trades);
  const buckets = new Map<number, Candle>();

  for (const trade of [...trades].sort((a, b) => a.timestamp - b.timestamp)) {
    assertTrade(trade);
    const time = bucketStart(trade.timestamp, interval);
    const existing = buckets.get(time);
    if (existing === undefined) {
      buckets.set(time, {
        time,
        open: trade.price,
        high: trade.price,
        low: trade.price,
        close: trade.price,
        volumeBase: trade.baseSize,
        volumeQuote: trade.quoteSize,
        ...(trade.quoteMint === undefined ? {} : { quoteMint: trade.quoteMint }),
        ...(trade.quoteDecimals === undefined ? {} : { quoteDecimals: trade.quoteDecimals }),
        trades: 1,
      });
      continue;
    }
    existing.high = Math.max(existing.high, trade.price);
    existing.low = Math.min(existing.low, trade.price);
    existing.close = trade.price;
    existing.volumeBase += trade.baseSize;
    existing.volumeQuote += trade.quoteSize;
    existing.trades += 1;
  }

  return [...buckets.values()].sort((a, b) => a.time - b.time);
}

function assertTradeId(id: unknown): void {
  if (typeof id !== "string" || id.length === 0) throw new Error("trade id must be a nonempty string");
}

/** Whether two copies of one trade say the same. An absent quote precision and null both mean unknown. */
function sameTrade(left: IdentifiedTrade, right: IdentifiedTrade): boolean {
  return left.timestamp === right.timestamp
    && left.price === right.price
    && left.baseSize === right.baseSize
    && left.quoteSize === right.quoteSize
    && left.quoteMint === right.quoteMint
    && (left.quoteDecimals ?? null) === (right.quoteDecimals ?? null);
}

/**
 * Applies corrections to a trade history and returns the corrected history in time order, as copies.
 *
 * Trades with equal timestamps keep their order in `history`. A replaced trade keeps the place of the
 * trade it replaces, and a new one comes after them, as `buildCandles` places a trade that arrives
 * last. A removed id that the history does not hold is ignored: a notice may name a trade this chart
 * never had. Refused: a history that holds one id twice, because its bars counted that trade twice,
 * and a correction in another quote mint or precision. The inputs are not changed.
 */
export function correctTrades(
  history: readonly IdentifiedTrade[],
  corrections: TradeCorrections,
): IdentifiedTrade[] {
  if (!Array.isArray(history)) throw new Error("trade history must be an array");
  if (typeof corrections !== "object" || corrections === null ||
      !Array.isArray(corrections.trades) || !Array.isArray(corrections.removed)) {
    throw new Error("trade corrections must have a trades list and a removed list");
  }
  for (const trade of [...history, ...corrections.trades]) {
    if (typeof trade !== "object" || trade === null) throw new Error("trade must be an object");
    assertTradeId(trade.id);
    assertTrade(trade);
  }
  assertSingleQuoteMint([...history, ...corrections.trades]);

  // A key keeps its place in a Map when its value is replaced later.
  const byId = new Map<string, IdentifiedTrade>();
  for (const trade of history) {
    if (byId.has(trade.id)) throw new Error("trade history holds trade " + trade.id + " twice");
    byId.set(trade.id, { ...trade });
  }
  const included = new Set(corrections.trades.map((trade) => trade.id));
  for (const id of corrections.removed) {
    assertTradeId(id);
    if (!included.has(id)) byId.delete(id);
  }
  for (const trade of corrections.trades) {
    const known = byId.get(trade.id);
    if (known === undefined || !sameTrade(known, trade)) byId.set(trade.id, { ...trade });
  }
  return [...byId.values()].sort((a, b) => a.timestamp - b.timestamp);
}

/** Whether two candles are the same bar. An absent quote precision and null both mean unknown. */
export function sameCandle(left: Candle, right: Candle): boolean {
  return left.time === right.time
    && left.open === right.open
    && left.high === right.high
    && left.low === right.low
    && left.close === right.close
    && left.volumeBase === right.volumeBase
    && left.volumeQuote === right.volumeQuote
    && left.trades === right.trades
    && left.quoteMint === right.quoteMint
    && (left.quoteDecimals ?? null) === (right.quoteDecimals ?? null);
}

/**
 * Merges two candle series that may come from different sources.
 *
 * Where both sources cover a bucket the volumes are summed and the prices are reconciled by
 * ordering on time - the merge cannot recover a true OHLC if the two sources disagree about
 * ordering, so this is for combining complementary sources (one for early history, one for live),
 * not for reconciling conflicting feeds.
 *
 * Trade counts are summed too. If one source reports no count for a shared bucket, the total is
 * unknown and the merged candle carries none.
 */
export function mergeCandles(left: Candle[], right: Candle[]): Candle[] {
  const candles = [...left, ...right];
  assertSingleQuoteMint(candles);
  const merged = new Map<number, Candle>();
  for (const candle of candles) {
    assertCandle(candle);
    const existing = merged.get(candle.time);
    if (existing === undefined) {
      merged.set(candle.time, { ...candle });
      continue;
    }
    const counted = existing.trades !== undefined && candle.trades !== undefined;
    const sum = {
      time: candle.time,
      open: existing.open,
      high: Math.max(existing.high, candle.high),
      low: Math.min(existing.low, candle.low),
      close: candle.close,
      volumeBase: existing.volumeBase + candle.volumeBase,
      volumeQuote: existing.volumeQuote + candle.volumeQuote,
      ...(candle.quoteMint === undefined ? {} : { quoteMint: candle.quoteMint }),
      ...(candle.quoteDecimals === undefined ? {} : { quoteDecimals: candle.quoteDecimals }),
      ...(counted ? { trades: existing.trades + candle.trades } : {}),
    } as Candle;
    // Two valid counts can add up past the safe integers, where the total is no longer exact.
    assertCandle(sum);
    merged.set(candle.time, sum);
  }
  return [...merged.values()].sort((a, b) => a.time - b.time);
}

/**
 * The one rule for a bar. A trade count may be absent, because an untyped source may not report one.
 * A present count must be a nonnegative safe integer. NaN never equals itself, so a bar with that
 * count would conflict with its own copy.
 */
function assertCandle(candle: Candle): void {
  if (!Number.isFinite(candle.time) || candle.time < 0) {
    throw new Error("candle time must be a finite nonnegative number");
  }
  if (candle.high < candle.low) {
    throw new Error("candle high is below its low at " + candle.time);
  }
  if (candle.open < candle.low || candle.open > candle.high) {
    throw new Error("candle open is outside its range at " + candle.time);
  }
  if (candle.close < candle.low || candle.close > candle.high) {
    throw new Error("candle close is outside its range at " + candle.time);
  }
  if ([candle.open, candle.high, candle.low, candle.close].some((price) => !Number.isFinite(price) || price <= 0)) {
    throw new Error("candle prices must be positive finite numbers");
  }
  if (typeof candle.volumeBase !== "bigint" || candle.volumeBase < 0n ||
      typeof candle.volumeQuote !== "bigint" || candle.volumeQuote < 0n) {
    throw new Error("candle volumes must be nonnegative bigints");
  }
  if (candle.trades !== undefined && (!Number.isSafeInteger(candle.trades) || candle.trades < 0)) {
    throw new Error("bar at " + candle.time + " trade count must be a nonnegative safe integer");
  }
}

/** Throws if a series is out of order or internally inconsistent, before it reaches a renderer. */
export function assertCandles(candles: Candle[]): void {
  assertSingleQuoteMint(candles);
  let previous = -1;
  for (const candle of candles) {
    assertCandle(candle);
    if (candle.time <= previous) {
      throw new Error("candles must be strictly increasing in time");
    }
    previous = candle.time;
  }
}
