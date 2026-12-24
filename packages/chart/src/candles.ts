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
    if (!Number.isFinite(trade.price) || trade.price <= 0) {
      throw new Error("trade price must be a positive finite number");
    }
    if (typeof trade.baseSize !== "bigint" || trade.baseSize < 0n ||
        typeof trade.quoteSize !== "bigint" || trade.quoteSize < 0n) {
      throw new Error("trade sizes must be nonnegative bigints");
    }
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

/**
 * Merges two candle series that may come from different sources.
 *
 * Where both sources cover a bucket the volumes are summed and the prices are reconciled by
 * ordering on time - the merge cannot recover a true OHLC if the two sources disagree about
 * ordering, so this is for combining complementary sources (one for early history, one for live),
 * not for reconciling conflicting feeds.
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
    merged.set(candle.time, {
      time: candle.time,
      open: existing.open,
      high: Math.max(existing.high, candle.high),
      low: Math.min(existing.low, candle.low),
      close: candle.close,
      volumeBase: existing.volumeBase + candle.volumeBase,
      volumeQuote: existing.volumeQuote + candle.volumeQuote,
      ...(candle.quoteMint === undefined ? {} : { quoteMint: candle.quoteMint }),
      ...(candle.quoteDecimals === undefined ? {} : { quoteDecimals: candle.quoteDecimals }),
      trades: existing.trades + candle.trades,
    });
  }
  return [...merged.values()].sort((a, b) => a.time - b.time);
}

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
