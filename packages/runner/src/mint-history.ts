/** The HTTP history indexes of one accepted view, built per mint when they are worth keeping. A busy
 * mint is indexed at load and on append; any other mint on its first read, and only the most
 * recently read of those are kept. HistoryReadIndex alone still decides what a mint's page holds. */
import type { Interval } from "@bark/chart";
import { canonicalEventId, compareEvents, type EventEnvelope } from "@bark/stream";
import { HistoryReadIndex, MAX_HISTORY_ITEMS, type CandleHistoryPage, type HistoryPage } from "./history-read.js";

/** From this many trades on, no request waits for a mint's index to be built. */
export const BUSY_MINT_TRADES = 256;
/** Anonymous readers choose the mint, so the number of indexes kept for other mints is fixed. */
export const MAX_QUIET_INDEXES = 64;

/** What the store itself keeps per mint. It is maintained without this module, so a kept index that
 * missed a change disagrees with it and is built again. */
export interface MintRows {
  readonly events: readonly EventEnvelope[];
  /** Trades per mint in append order, including rows that are not valid and enter no index. */
  readonly tradesByMint: ReadonlyMap<string, readonly EventEnvelope[]>;
  /** How often a trade already listed for the mint was changed in place. */
  readonly tradeRewrites: ReadonlyMap<string, number>;
}

/** An index with the row count and the rewrites it has followed. */
interface KeptIndex { index: HistoryReadIndex; trades: number; rewrites: number }

export class MintHistoryIndex {
  private readonly trades: EventEnvelope[] = [];
  /** Trades added since the last settle(). */
  private readonly added: EventEnvelope[] = [];
  /** Holds no trades, so it also gives the answer for a mint without any. */
  private readonly markers = new HistoryReadIndex();
  private readonly busy = new Map<string, KeptIndex>();
  private readonly quiet = new Map<string, KeptIndex>();

  /** `view` is one read from the journal: all its rows are valid. */
  constructor(private readonly valid: (event: EventEnvelope) => boolean, view?: MintRows) {
    if (view === undefined) return;
    for (const event of view.events) {
      if (event.kind === "trade") this.trades.push(event);
      else this.markers.add(event);
    }
    this.trades.sort(compareEvents);
    // The mints that are busy at load share one index: an append then touches less memory.
    const busy = [...view.tradesByMint].filter(([, rows]) => rows.length >= BUSY_MINT_TRADES);
    const index = new HistoryReadIndex(busy.flatMap(([, rows]) => rows));
    for (const [mint, rows] of busy) this.busy.set(mint, { index, trades: rows.length, rewrites: view.tradeRewrites.get(mint) ?? 0 });
  }

  /** First place in the list over all mints that does not sort before the event. */
  private place(event: EventEnvelope): number {
    let lo = 0, hi = this.trades.length;
    if (hi > 0 && compareEvents(this.trades[hi - 1]!, event) < 0) return hi;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (compareEvents(this.trades[mid]!, event) < 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private kept(mint: string | undefined): KeptIndex | undefined {
    return mint === undefined ? undefined : this.busy.get(mint) ?? this.quiet.get(mint);
  }

  /** After the store has listed a valid event. It is in the pages once prepare() has run. */
  add(event: EventEnvelope): void {
    if (event.kind === "trade") this.added.push(event);
    else this.markers.add(event);
  }

  /** Put the added trades in place, oldest first: then most of them go at the end of every list. */
  private settle(): void {
    for (const event of this.added.sort(compareEvents)) {
      const at = this.place(event);
      if (at === this.trades.length) this.trades.push(event);
      else this.trades.splice(at, 0, event);
      const kept = this.kept(event.mint);
      if (kept === undefined) continue;
      kept.index.add(event);
      kept.trades++;
    }
    this.added.length = 0;
  }

  /** Before the store changes a valid event in place; add() follows if it is still valid. */
  remove(event: EventEnvelope): void {
    if (event.kind !== "trade") return this.markers.remove(event);
    this.settle();
    const at = this.place(event);
    if (this.trades[at] === event) this.trades.splice(at, 1);
    const kept = this.kept(event.mint);
    if (kept === undefined) return;
    kept.index.remove(event);
    kept.trades--;
    kept.rewrites++;
  }

  /** After a batch: refresh the kept indexes it touched and index the mints that became busy. */
  prepare(view: MintRows, mints: Iterable<string>): void {
    this.settle();
    for (const mint of mints) {
      this.kept(mint)?.index.prepare([mint]);
      if (!this.busy.has(mint) && (view.tradesByMint.get(mint)?.length ?? 0) >= BUSY_MINT_TRADES) this.of(view, mint);
    }
  }

  /** The mint's index: the kept one if it has followed every change to the store's rows, else a new one. */
  private of(view: MintRows, mint: string): HistoryReadIndex {
    const rows = view.tradesByMint.get(mint);
    if (rows === undefined) return this.markers;
    const rewrites = view.tradeRewrites.get(mint) ?? 0;
    let kept = this.kept(mint);
    if (kept === undefined || kept.trades !== rows.length || kept.rewrites !== rewrites) {
      kept = { index: new HistoryReadIndex(rows.filter(this.valid)), trades: rows.length, rewrites };
    }
    this.busy.delete(mint);
    this.quiet.delete(mint); // back in as the most recent
    (rows.length >= BUSY_MINT_TRADES ? this.busy : this.quiet).set(mint, kept);
    if (this.quiet.size > MAX_QUIET_INDEXES) this.quiet.delete(this.quiet.keys().next().value!);
    return kept.index;
  }

  /** Newest first. Over all mints a position that is not listed starts at the top, as for one mint. */
  tradePage(view: MintRows, mint: string | undefined, limit: number, position?: EventEnvelope): HistoryPage<EventEnvelope> {
    if (mint !== undefined) return this.of(view, mint).tradePage(mint, limit, position);
    const at = position === undefined ? -1 : this.place(position);
    const end = at >= 0 && this.trades[at] === position ? at : this.trades.length;
    const size = Number.isFinite(limit) ? Math.max(1, Math.min(MAX_HISTORY_ITEMS, Math.floor(limit))) : MAX_HISTORY_ITEMS;
    const start = Math.max(0, end - size);
    const items = structuredClone(this.trades.slice(start, end)).reverse();
    const last = items.at(-1);
    return { items, total: this.trades.length, ...(start > 0 && last !== undefined ? { nextPosition: canonicalEventId(last) } : {}) };
  }

  markerPage(mint: string, limit: number, position?: EventEnvelope): HistoryPage<EventEnvelope> {
    return this.markers.markerPage(mint, limit, position);
  }

  candlePage(view: MintRows, mint: string, interval: Interval, limit: number, position?: string, pageSubject = false): CandleHistoryPage {
    return this.of(view, mint).candlePage(mint, interval, limit, position, pageSubject);
  }
}
