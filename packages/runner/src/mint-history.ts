/** The HTTP history of one accepted view. One HistoryReadIndex holds the list of all trades, the
 * markers and the busy mints, maintained at load and on append as every mint used to be. For any
 * other mint each read indexes its few trades, for the one interval it asks for, and keeps nothing. */
import { isInterval, type Interval } from "@bark/chart";
import type { EventEnvelope } from "@bark/stream";
import { HistoryReadIndex, type CandleHistoryPage, type HistoryPage } from "./history-read.js";

/** From this many trades on a mint stays indexed. Measured: at 64 a read below it costs about 0.1 ms
 * more than a kept index does; a higher limit saves little more memory and shows in the p99. */
export const BUSY_MINT_TRADES = 64;

/** What the store itself keeps per mint. It is maintained without this module, so an index that
 * missed a change disagrees with it and is built again. */
export interface MintRows {
  readonly events: readonly EventEnvelope[];
  /** Trades per mint in append order, including rows that are not valid and enter no index. */
  readonly tradesByMint: ReadonlyMap<string, readonly EventEnvelope[]>;
  /** How often a trade already listed for the mint was changed in place. */
  readonly tradeRewrites: ReadonlyMap<string, number>;
  /** Zero only while every listed row is valid. */
  readonly invalidRows: number;
}

export class MintHistoryIndex {
  private readonly index: HistoryReadIndex;
  /** Per busy mint, how many of its listed trades and rewrites the index has followed. An invalid
   * trade counts too: it is listed, and leaving it out of the index is right. */
  private readonly busy = new Map<string, { trades: number; rewrites: number }>();

  /** `view` is one read from the journal: all its rows are valid. */
  constructor(private readonly valid: (event: EventEnvelope) => boolean, view?: MintRows) {
    for (const [mint, rows] of view?.tradesByMint ?? []) {
      if (rows.length >= BUSY_MINT_TRADES) this.busy.set(mint, { trades: rows.length, rewrites: view!.tradeRewrites.get(mint) ?? 0 });
    }
    this.index = new HistoryReadIndex(view?.events, undefined, new Set(this.busy.keys()));
  }

  /** The counts of the event's mint, if it is a trade of a busy one. */
  private followed(event: EventEnvelope): { trades: number; rewrites: number } | undefined {
    return event.kind === "trade" && event.mint !== undefined ? this.busy.get(event.mint) : undefined;
  }

  /** After the store has listed an event. Only a valid one may enter the index. */
  add(event: EventEnvelope, valid = true): void {
    if (valid) this.index.add(event);
    const followed = this.followed(event);
    if (followed !== undefined) followed.trades++;
  }

  /** Before the store changes a listed event in place; add() follows. */
  remove(event: EventEnvelope, valid = true): void {
    if (valid) this.index.remove(event);
    const followed = this.followed(event);
    if (followed === undefined) return;
    followed.trades--;
    followed.rewrites++;
  }

  /** After a batch: refresh the busy mints it touched and index those that became busy. */
  prepare(view: MintRows, mints: ReadonlySet<string>): void {
    this.index.prepare(mints);
    for (const mint of mints) {
      if (!this.busy.has(mint) && (view.tradesByMint.get(mint)?.length ?? 0) >= BUSY_MINT_TRADES) this.of(view, mint, []);
    }
  }

  /** An index with the mint's trades: the kept one only if it has followed every change to them. */
  private of(view: MintRows, mint: string, only: readonly Interval[]): HistoryReadIndex {
    const rows = view.tradesByMint.get(mint) ?? [], rewrites = view.tradeRewrites.get(mint) ?? 0;
    const followed = this.busy.get(mint);
    if (followed?.trades === rows.length && followed.rewrites === rewrites) return this.index;
    const valid = view.invalidRows === 0 ? rows : rows.filter(this.valid);
    if (rows.length < BUSY_MINT_TRADES) return new HistoryReadIndex(valid, only);
    this.index.adopt(mint, valid);
    this.busy.set(mint, { trades: rows.length, rewrites });
    return this.index;
  }

  tradePage(view: MintRows, mint: string | undefined, limit: number, position?: EventEnvelope): HistoryPage<EventEnvelope> {
    return (mint === undefined ? this.index : this.of(view, mint, [])).tradePage(mint, limit, position);
  }

  markerPage(mint: string, limit: number, position?: EventEnvelope): HistoryPage<EventEnvelope> {
    return this.index.markerPage(mint, limit, position);
  }

  candlePage(view: MintRows, mint: string, interval: Interval, limit: number, position?: string, pageSubject = false): CandleHistoryPage {
    return this.of(view, mint, isInterval(interval) ? [interval] : []).candlePage(mint, interval, limit, position, pageSubject);
  }
}
