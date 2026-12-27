/** Per-mint discovery facts for `/launches` and `/tokens/search`, kept up to date as the store accepts
 * changes, so that a read does not rescan the journal or copy every mint to serve one page. */
import type { EventEnvelope, EventSource } from "@bark/stream";
import type { TradeObservationSummary } from "./store.js";

/** Positions are indexes into the store's accepted events. They, not arrival or event time, decide
 * the order of rows and sources and which launch is the last one, also after a late enrichment. */
interface Row extends Omit<TradeObservationSummary, "creator" | "sources"> {
  position: number;
  /** One entry per source, at its first position. There are only a few sources. */
  sources: { source: EventSource; position: number }[];
}

/** Following one late fact costs a scan of the event references; past this many, a rebuild is cheaper. */
const MAX_LATE_FACTS = 64;
/** Placing one moved row costs a scan of the order; past this many at once, a fresh sort is cheaper. */
const MAX_MOVED_ROWS = 16;

const newestFirst = (a: Row, b: Row): number =>
  b.firstTradeAt - a.firstTradeAt || (a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0);
/** Position last: a locale may call two different mints equal, and those stay in append order. */
const mostTraded = (a: Row, b: Row): number =>
  b.trades - a.trades || a.mint.localeCompare(b.mint) || a.position - b.position;

function insert(rows: Row[], row: Row, compare: (a: Row, b: Row) => number): void {
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (compare(rows[mid]!, row) < 0) lo = mid + 1;
    else hi = mid;
  }
  rows.splice(lo, 0, row);
}

/** The payload is not validated here; an absent creator is not an observation of one. */
function creatorOf(event: EventEnvelope): string | undefined {
  return (event.payload as { creator?: string } | undefined)?.creator;
}

function counted(event: EventEnvelope): boolean {
  return event.mint !== undefined &&
    (event.kind === "trade" || (event.kind === "launch" && creatorOf(event) !== undefined));
}

/** Facts of one exact event view. `add` and `replace` answer false when they cannot follow a change
 * exactly; the index is then spent and the store must build a new one from its events. */
export class TradeObservationIndex {
  private readonly rows = new Map<string, Row>();
  /** Includes launches of mints without trades: a first trade may still follow. */
  private readonly creators = new Map<string, { creator: string; position: number }>();
  private order: Row[] | undefined;
  /** Rows that are new to `order` or whose place in it changed since it was last read. */
  private readonly moved = new Set<Row>();
  private late = 0;
  /** A typed append can retain a malformed trade. Times that are not numbers have no order, so such
   * a view is always rebuilt in append order. */
  private irregular = false;

  constructor(events: readonly EventEnvelope[]) {
    events.forEach((event, position) => { this.add(event, position); });
  }

  /** Regular facts may be added in any order of position. */
  add(event: EventEnvelope, position: number): boolean {
    if (!counted(event)) return true;
    const mint = event.mint!;
    if (event.kind === "launch") {
      const known = this.creators.get(mint);
      if (known === undefined || known.position < position) {
        this.creators.set(mint, { creator: creatorOf(event)!, position });
      }
      return true;
    }
    const time = event.blockTime;
    if (typeof mint !== "string" || !Number.isFinite(time)) this.irregular = true;
    let row = this.rows.get(mint);
    if (row === undefined) {
      row = { mint, trades: 0, firstTradeAt: time, lastTradeAt: time, searchLastTradeAt: 0, position,
        sources: [{ source: event.source, position }] };
      this.rows.set(mint, row);
      if (this.order !== undefined) this.moved.add(row);
    }
    row.trades++;
    if (time < row.firstTradeAt) {
      row.firstTradeAt = time;
      if (this.order !== undefined) this.moved.add(row);
    }
    if (time > row.lastTradeAt) row.lastTradeAt = time;
    if (time > row.searchLastTradeAt) row.searchLastTradeAt = time;
    if (position < row.position) row.position = position;
    const seen = row.sources.find(({ source }) => source === event.source);
    if (seen === undefined) row.sources.push({ source: event.source, position });
    else if (position < seen.position) seen.position = position;
    return !this.irregular;
  }

  /** Follow an enrichment of an accepted event. New evidence is added at the event's own position;
   * evidence that was already counted and changed cannot be taken back out. */
  replace(before: EventEnvelope, after: EventEnvelope, position: () => number): boolean {
    if (!counted(before)) return !counted(after) || (++this.late <= MAX_LATE_FACTS && this.add(after, position()));
    return before.mint === after.mint && before.kind === after.kind && (before.kind === "trade"
      ? before.blockTime === after.blockTime && before.source === after.source
      : creatorOf(before) === creatorOf(after));
  }

  /** Every mint, in the append order of its first trade. */
  all(): TradeObservationSummary[] {
    return this.detach(this.appendOrder());
  }

  /** Newest first trade first, then mint in code-unit order. Resumes after `after`; an unknown mint
   * starts at the top, as `paginate` does. */
  newest(limit: number, after?: string): { items: TradeObservationSummary[]; total: number } {
    let order = this.order;
    if (order === undefined || this.moved.size > MAX_MOVED_ROWS) {
      this.order = order = this.appendOrder().sort(newestFirst);
    } else {
      // Take all moved rows out first: only the others are still in order.
      for (const row of this.moved) {
        const at = order.indexOf(row);
        if (at >= 0) order.splice(at, 1);
      }
      for (const row of this.moved) insert(order, row, newestFirst);
    }
    this.moved.clear();
    const resume = after === undefined ? undefined : this.rows.get(after);
    const start = resume === undefined ? 0 : order.indexOf(resume) + 1;
    return { items: this.detach(order.slice(start, start + limit)), total: this.rows.size };
  }

  /** The `limit` most traded mints that contain `query`, then mint in locale order. One pass that keeps
   * only the best rows seen so far, so the other matches are neither copied nor sorted. */
  search(query: string, limit: number): { items: TradeObservationSummary[]; total: number } {
    const best: Row[] = [];
    for (const row of this.rows.values()) {
      if (query.length > 0 && !row.mint.includes(query)) continue;
      if (best.length >= limit && mostTraded(row, best[best.length - 1]!) > 0) continue;
      insert(best, row, mostTraded);
      if (best.length > limit) best.pop();
    }
    return { items: this.detach(best), total: this.rows.size };
  }

  private appendOrder(): Row[] {
    return [...this.rows.values()].sort((a, b) => a.position - b.position);
  }

  /** Copies: callers may edit what they get. The clone also covers a creator that is not a string. */
  private detach(rows: readonly Row[]): TradeObservationSummary[] {
    return structuredClone(rows.map(({ mint, trades, firstTradeAt, lastTradeAt, searchLastTradeAt, sources }) => ({
      mint, trades, firstTradeAt, lastTradeAt, searchLastTradeAt,
      creator: this.creators.get(mint)?.creator ?? null,
      sources: [...sources].sort((a, b) => a.position - b.position).map(({ source }) => source),
    })));
  }
}
