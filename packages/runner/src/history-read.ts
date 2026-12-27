/** Read-only indexes for the legacy HTTP history paths. Build from accepted journal rows
 * on load/refresh and maintain on acknowledged append, not on each history request. */
import { bucketStart, buildCandles, INTERVAL_SECONDS, isInterval, type Candle, type Interval, type Trade } from "@bark/chart";
import { canonicalEventId, compareEvents, transactionPosition, type EventEnvelope, type TradePayload } from "@bark/stream";
import { PageIdentityMismatch } from "@bark/tokenpage";

/** Maximum number of indexed rows/candles copied and composed for one history request. */
export const MAX_HISTORY_ITEMS = 500;

export interface HistoryPage<T> {
  items: T[];
  /** Exclusive position; absent when this direction of indexed history is exhausted. */
  nextPosition?: string;
  total: number;
  /** Retained view; refresh could not establish current observations. The index itself sets it on
   * a candle page whose accepted rows are not all rebuilt into candles yet (see `prepare`). */
  stale?: true;
}

export interface CandleHistoryPage extends HistoryPage<Candle> {
  orderingUncertain: boolean;
  /** Mint trades with an unknown quote price (`price: null`), excluded from every candle.
   * Not part of `total`; zero means none were observed, not that the history is complete. */
  unpricedTrades: number;
}

type IntervalSeries = {
  byBucket: Map<number, EventEnvelope[]>;
  candles: Candle[];
  dirty: Set<number>;
  invalid: Set<number>;
};
type MintTrades = {
  rows: EventEnvelope[];
  series: Map<Interval, IntervalSeries>;
  orderingUncertain: number;
  subjectMismatch: number;
  invalidTrades: number;
  unpricedTrades: number;
  denominations: Map<string, number>;
};

const intervals = Object.keys(INTERVAL_SECONDS) as Interval[];

/** Why a mint has no single chartable series. The thrown error keeps the message
 * "chart history unavailable" and carries `name: "ChartHistoryUnavailable"`,
 * `code: "chart-history-unavailable"` and this `reason`, so a caller can answer
 * "chart unavailable for this mint" instead of a server fault. */
type ChartUnavailableReason = "invalid-history" | "mixed-denominations" | "unpriced-only";

function chartUnavailable(reason: ChartUnavailableReason): Error & { code: "chart-history-unavailable"; reason: ChartUnavailableReason } {
  return Object.assign(new Error("chart history unavailable"),
    { name: "ChartHistoryUnavailable", code: "chart-history-unavailable" as const, reason });
}

/** The indexer emits `price: null` when the quote is unknown; such a row is unpriced, not malformed. */
function unpriced(row: EventEnvelope): boolean {
  const payload = row.payload as { price?: unknown } | null | undefined;
  return typeof payload === "object" && payload !== null && payload.price === null;
}

function chartTrade(row: EventEnvelope): Trade {
  const payload = row.payload as TradePayload | { price: null };
  if (payload.price === null) throw new Error("trade has an unknown quote price");
  // Retain exact supplied precision/mint evidence (null precision and absent precision are
  // both unknown in the existing candle contract). Malformed denominations are unavailable.
  if ((payload.quoteMint !== undefined && typeof payload.quoteMint !== "string") ||
      (payload.quoteDecimals != null && (!Number.isInteger(payload.quoteDecimals) ||
        payload.quoteDecimals < 0 || payload.quoteDecimals > 255))) throw new Error("invalid chart denomination");
  return {
    timestamp: row.blockTime, price: payload.price, baseSize: payload.baseSize, quoteSize: payload.quoteSize,
    ...(payload.quoteMint === undefined ? {} : { quoteMint: payload.quoteMint }),
    ...(payload.quoteDecimals === undefined ? {} : { quoteDecimals: payload.quoteDecimals }),
  };
}

function lowerBound<T>(items: readonly T[], target: T, compare: (a: T, b: T) => number): number {
  let lo = 0, hi = items.length;
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (compare(items[mid]!, target) < 0) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The candle `buildCandles` gives for one bucket, from the candles of the next finer interval.
 * Buckets nest and trades sort by time, so the first of those holds the open and the last the close;
 * volumes are exact bigint sums. Undefined, meaning rebuild from the trades, unless they add up to
 * `count` trades in one quote denomination. That compares the number of trades, not which ones: a row
 * must leave the index through `remove` before it changes, or its minute and these candles stay wrong. */
function fromFiner(finer: readonly Candle[], interval: Interval, time: number, count: number): Candle | undefined {
  if (!Number.isSafeInteger(time)) return undefined;
  let candle: Candle | undefined;
  for (let i = lowerBound(finer, { time } as Candle, (a, b) => a.time - b.time); i < finer.length; i += 1) {
    const next = finer[i]!;
    if (!Number.isSafeInteger(next.time)) return undefined;
    if (bucketStart(next.time, interval) !== time) break;
    if (candle === undefined) {
      candle = { ...next, time };
      continue;
    }
    if (next.quoteMint !== candle.quoteMint ||
        (next.quoteDecimals ?? null) !== (candle.quoteDecimals ?? null)) return undefined;
    candle.high = Math.max(candle.high, next.high);
    candle.low = Math.min(candle.low, next.low);
    candle.close = next.close;
    candle.volumeBase += next.volumeBase;
    candle.volumeQuote += next.volumeQuote;
    candle.trades += next.trades;
  }
  return candle?.trades === count ? candle : undefined;
}

function pageLimit(limit: number): number {
  return Number.isFinite(limit) ? Math.max(1, Math.min(MAX_HISTORY_ITEMS, Math.floor(limit))) : MAX_HISTORY_ITEMS;
}

function mintTrades(only: readonly Interval[]): MintTrades {
  return {
    rows: [], series: new Map(only.map(interval => [interval, {
      byBucket: new Map(), candles: [], dirty: new Set(), invalid: new Set(),
    }])), orderingUncertain: 0, subjectMismatch: 0, invalidTrades: 0, unpricedTrades: 0, denominations: new Map(),
  };
}

/** References internal rows only until the bounded result is detached at the read boundary.
 * The writer removes an enriched occurrence before mutating its indexed order metadata. */
export class HistoryReadIndex {
  private readonly trades: EventEnvelope[] = [];
  private readonly byMint = new Map<string, MintTrades>();
  private readonly markers = new Map<string, EventEnvelope[]>();

  /** `only` is for an index that serves one read: a candle page needs just its own interval.
   * With `mints`, only those are indexed by mint, and any other once adopt() is called for it. */
  constructor(events: readonly EventEnvelope[] = [], private readonly only: readonly Interval[] = intervals,
    private readonly mints?: ReadonlySet<string>) {
    for (const event of events) this.add(event, false);
    this.trades.sort(compareEvents);
    for (const data of this.byMint.values()) {
      data.rows.sort(compareEvents);
      for (const series of data.series.values()) {
        for (const rows of series.byBucket.values()) rows.sort(compareEvents);
      }
    }
    for (const rows of this.markers.values()) rows.sort(compareEvents);
    if (only !== intervals) for (const data of this.byMint.values()) this.chartAll(data);
    this.prepare(this.byMint.keys());
  }

  /** For an index that serves one read: all candles from one pass over the trades. buildCandles keeps
   * the replay order inside each bucket, so this gives what prepare() gives one bucket at a time. If
   * it refuses any trade, the buckets stay dirty and prepare() judges each of them. */
  private chartAll(data: MintTrades): void {
    if (data.invalidTrades > 0 || data.denominations.size !== 1) return;
    const trades = data.rows.filter(row => !unpriced(row)).map(chartTrade);
    try {
      for (const [interval, series] of data.series) {
        const candles = buildCandles(trades, interval);
        if (candles.length !== series.dirty.size) return;
        series.candles = candles;
        series.dirty.clear();
      }
    } catch { /* prepare() finds the buckets that are at fault */ }
  }

  /** Batch loading pushes unsorted references; a writer inserts into an existing index. */
  add(event: EventEnvelope, sorted = true): void {
    const insert = (rows: EventEnvelope[]) => {
      if (!sorted || rows.length === 0 || compareEvents(rows[rows.length - 1]!, event) <= 0) rows.push(event);
      else rows.splice(lowerBound(rows, event, compareEvents), 0, event);
    };
    if (event.kind === "trade") {
      insert(this.trades);
      if (event.mint !== undefined) {
        let bucket = this.byMint.get(event.mint);
        if (bucket === undefined && (this.mints === undefined || this.mints.has(event.mint))) {
          bucket = mintTrades(this.only);
          this.byMint.set(event.mint, bucket);
        }
        if (bucket !== undefined) {
          insert(bucket.rows);
          this.adjustTrade(bucket, event, 1, insert);
        }
      }
    } else if (event.mint !== undefined) {
      let rows = this.markers.get(event.mint);
      if (rows === undefined) this.markers.set(event.mint, rows = []);
      insert(rows);
    }
  }

  /** Index one mint from all its trades, in place of anything held for it. */
  adopt(mint: string, trades: readonly EventEnvelope[]): void {
    const data = mintTrades(this.only);
    this.byMint.set(mint, data);
    for (const event of [...trades].sort(compareEvents)) {
      data.rows.push(event);
      this.adjustTrade(data, event, 1, rows => { rows.push(event); });
    }
    this.prepare([mint]);
  }

  remove(event: EventEnvelope): void {
    const remove = (rows: EventEnvelope[]) => {
      const i = lowerBound(rows, event, compareEvents);
      if (rows[i] === event) rows.splice(i, 1);
    };
    if (event.kind === "trade") {
      remove(this.trades);
      if (event.mint !== undefined) {
        const bucket = this.byMint.get(event.mint);
        if (bucket !== undefined) {
          remove(bucket.rows);
          this.adjustTrade(bucket, event, -1, remove);
        }
      }
    } else if (event.mint !== undefined) {
      remove(this.markers.get(event.mint) ?? []);
    }
  }

  /** Track mint-wide evidence without scanning older windows at request time. Maintain
   * per-interval replay-ordered buckets; only dirty buckets need candle recomputation. */
  private adjustTrade(data: MintTrades, event: EventEnvelope, delta: 1 | -1, modify: (rows: EventEnvelope[]) => void): void {
    if (transactionPosition(event) === "unknown-position") data.orderingUncertain += delta;
    if ("chain" in event && event.chain !== undefined && event.chain !== "solana") data.subjectMismatch += delta;
    // Exclude and count unpriced rows: they establish activity but have no chart price.
    if (unpriced(event)) {
      data.unpricedTrades += delta;
      return;
    }
    let trade: Trade;
    try {
      trade = chartTrade(event);
      // All interval bucket starts have the same finite nonnegative time precondition.
      bucketStart(trade.timestamp, "1m");
    } catch {
      data.invalidTrades += delta;
      return;
    }
    const denomination = JSON.stringify([trade.quoteMint ?? null, trade.quoteDecimals ?? null]);
    const count = (data.denominations.get(denomination) ?? 0) + delta;
    if (count === 0) data.denominations.delete(denomination);
    else data.denominations.set(denomination, count);

    for (const [interval, series] of data.series) {
      const time = bucketStart(trade.timestamp, interval);
      const rows = series.byBucket.get(time);
      if (rows !== undefined) modify(rows);
      else if (delta > 0) series.byBucket.set(time, [event]); // most buckets hold one: no spare room
      if (rows?.length === 0) series.byBucket.delete(time);
      series.dirty.add(time);
    }
  }

  /** Preaggregate only changed buckets: a minute from its trades, a coarser bucket from finer
   * candles (`fromFiner`), else from its trades. Every returned candle is complete within the
   * accepted journal view; no HTTP window cuts through a bucket or computes its own OHLC. */
  prepare(mints: Iterable<string>): void {
    for (const mint of mints) {
      const data = this.byMint.get(mint);
      if (data === undefined) continue;
      // From fine to coarse, so each interval reads finished candles of the one before it.
      let finer: readonly Candle[] | undefined;
      for (const [interval, series] of data.series) {
        for (const time of [...series.dirty].sort((a, b) => a - b)) {
          const index = lowerBound(series.candles, { time } as Candle, (a, b) => a.time - b.time);
          if (series.candles[index]?.time === time) series.candles.splice(index, 1);
          const rows = series.byBucket.get(time);
          series.invalid.delete(time);
          if (rows === undefined) continue;
          const merged = finer && fromFiner(finer, interval, time, rows.length);
          if (merged !== undefined) {
            series.candles.splice(index, 0, merged);
            continue;
          }
          try {
            const candles = buildCandles(rows.map(chartTrade), interval);
            if (candles.length !== 1 || candles[0]!.time !== time) throw new Error("invalid chart bucket");
            series.candles.splice(index, 0, candles[0]!);
          } catch {
            // An invalid bucket must not appear as omitted/no trade. Keep chart availability
            // separate from event retention, as with the previous build-on-read path.
            series.invalid.add(time);
          }
        }
        series.dirty.clear();
        finer = series.candles;
      }
    }
  }

  /** A position that is not one of `rows` (unknown, copied or from another view) is no cursor:
   * the read restarts at its first page. `nextPosition` is set only while rows remain. */
  private eventPage(rows: EventEnvelope[], limit: number, position: EventEnvelope | undefined, reverse: boolean): HistoryPage<EventEnvelope> {
    const index = position === undefined ? -1 : lowerBound(rows, position, compareEvents);
    const found = index >= 0 && rows[index] === position;
    const size = pageLimit(limit);
    const end = reverse ? (found ? index : rows.length) : Math.min(rows.length, (found ? index + 1 : 0) + size);
    const start = reverse ? Math.max(0, end - size) : (found ? index + 1 : 0);
    const items = structuredClone(rows.slice(start, end));
    if (reverse) items.reverse();
    const last = items.at(-1);
    const more = reverse ? start > 0 : end < rows.length;
    return { items, total: rows.length, ...(more && last !== undefined ? { nextPosition: canonicalEventId(last) } : {}) };
  }

  tradePage(mint: string | undefined, limit: number, position?: EventEnvelope): HistoryPage<EventEnvelope> {
    return this.eventPage(mint === undefined ? this.trades : this.byMint.get(mint)?.rows ?? [], limit, position, true);
  }

  markerPage(mint: string, limit: number, position?: EventEnvelope): HistoryPage<EventEnvelope> {
    return this.eventPage(this.markers.get(mint) ?? [], limit, position, false);
  }

  candlePage(mint: string, interval: Interval, limit: number, position?: string, pageSubject = false): CandleHistoryPage {
    const data = this.byMint.get(mint);
    if (pageSubject && (data?.subjectMismatch ?? 0) > 0) throw new PageIdentityMismatch();
    if (!isInterval(interval)) throw new Error("unsupported candle interval");
    const series = data?.series.get(interval);
    if (data !== undefined) {
      if (data.invalidTrades > 0 || series === undefined || series.invalid.size > 0) throw chartUnavailable("invalid-history");
      // Never merge quote denominations into one price series (per-denomination charts are a later design).
      if (data.denominations.size > 1) throw chartUnavailable("mixed-denominations");
      // Observed trades with no priced row: an empty candle list would read as "no trades".
      if (data.unpricedTrades > 0 && data.denominations.size === 0) throw chartUnavailable("unpriced-only");
    }
    const rows = series?.candles ?? [];
    // Candle starts are stable positions in one mint/interval list. Stale positions restart.
    const time = Number(position);
    let lo = 0, hi = rows.length;
    while (lo < hi) {
      const mid = lo + Math.floor((hi - lo) / 2);
      if (rows[mid]!.time < time) lo = mid + 1;
      else hi = mid;
    }
    const found = position !== undefined && rows[lo] !== undefined && String(rows[lo]!.time) === position;
    const end = found ? lo : rows.length;
    const start = Math.max(0, end - pageLimit(limit));
    const items = structuredClone(rows.slice(start, end));
    return {
      items, total: rows.length, orderingUncertain: (data?.orderingUncertain ?? 0) > 0,
      unpricedTrades: data?.unpricedTrades ?? 0,
      // Without this, accepted trades awaiting a rebuild would read as "no trades" or as current candles.
      ...(series !== undefined && series.dirty.size > 0 ? { stale: true as const } : {}),
      ...(start > 0 && items[0] !== undefined ? { nextPosition: String(items[0].time) } : {}),
    };
  }
}
