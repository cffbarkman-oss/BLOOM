/**
 * Metrics derived from stored trades.
 *
 * The token page needs concentration and flow, and until now those had to be registered by a caller -
 * which meant the read path only worked for mints someone had already prepared. Everything here comes
 * from events the indexer already wrote, so a mint with trades has a page.
 *
 * The honest part is the attribution count. A trade with no trader field is not a wallet, and
 * pretending otherwise would turn a coverage gap into a made-up number of holders.
 */

import { analyseConcentration, type ConcentrationReport } from "./holders.js";
import { compareEvents, type EventOrderKey } from "@bark/stream";
import { denominationKey, quoteDenomination, UNKNOWN_QUOTE_MINT, type Denomination, type Denominated } from "@bark/solana";

/** The parts of an indexed event this module reads. */
export interface MetricEvent extends Partial<Omit<EventOrderKey, "id" | "kind">> {
  id: string;
  kind: string;
  mint?: string;
  blockTime: number;
  payload: unknown;
}

function isOrdinal(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Unknown or invalid optional ordinals are deterministic fallback keys only. */
function replayKey(event: MetricEvent): EventOrderKey {
  return {
    ...event, kind: "trade", slot: isOrdinal(event.slot) ? event.slot : Infinity,
    transactionIndex: isOrdinal(event.transactionIndex) ? event.transactionIndex : undefined,
    index: isOrdinal(event.index) ? event.index : undefined,
    signature: typeof event.signature === "string" && event.signature.length > 0 ? event.signature : undefined,
  };
}

function compareReplay(a: MetricEvent, b: MetricEvent): number {
  return compareEvents(replayKey(a), replayKey(b))
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** True only when the supplied chain metadata establishes a strictly earlier occurrence. */
function knownBefore(a: MetricEvent, b: MetricEvent): boolean {
  if (!isOrdinal(a.slot) || !isOrdinal(b.slot)) return false;
  if (a.slot !== b.slot) return a.slot < b.slot;
  if (isOrdinal(a.transactionIndex) && isOrdinal(b.transactionIndex)) {
    if (a.transactionIndex !== b.transactionIndex) return a.transactionIndex < b.transactionIndex;
  } else if (isOrdinal(a.transactionIndex) || isOrdinal(b.transactionIndex)) return false;
  return typeof a.signature === "string" && a.signature.length > 0 && a.signature === b.signature
    && typeof a.source === "string" && a.source.length > 0 && a.source === b.source
    && isOrdinal(a.index) && isOrdinal(b.index) && a.index < b.index;
}

/** Validate the known subsequence as well as equal-time ties: a legacy row may sit between
 * contradictory chain observations in timestamp order. */
function uncertainOrder(ordered: readonly MetricEvent[]): boolean {
  let lastKnown: MetricEvent | undefined;
  return ordered.some((event, index) => {
    if (isOrdinal(event.slot)) {
      if (lastKnown !== undefined && !knownBefore(lastKnown, event)) return true;
      lastKnown = event;
    }
    const previous = ordered[index - 1];
    return previous !== undefined && previous.blockTime === event.blockTime
      && !knownBefore(previous, event);
  });
}

/** Whether placing the row at `at` broke an order that was certain without it. */
function uncertainAt(ordered: readonly MetricEvent[], at: number): boolean {
  const row = ordered[at]!;
  const previous = ordered[at - 1];
  const next = ordered[at + 1];
  if (previous !== undefined && previous.blockTime === row.blockTime && !knownBefore(previous, row)) return true;
  if (next !== undefined && next.blockTime === row.blockTime && !knownBefore(row, next)) return true;
  if (!isOrdinal(row.slot)) return false;
  let before = at - 1;
  while (before >= 0 && !isOrdinal(ordered[before]!.slot)) before -= 1;
  if (before >= 0 && !knownBefore(ordered[before]!, row)) return true;
  let after = at + 1;
  while (after < ordered.length && !isOrdinal(ordered[after]!.slot)) after += 1;
  return after < ordered.length && !knownBefore(row, ordered[after]!);
}

interface UsablePayload {
  // Explicitly unpriced, unknown-quote observations still establish activity.
  price: number | null;
  baseSize?: bigint;
  quoteSize?: bigint;
  quoteMint?: unknown;
  quoteDecimals?: unknown;
  trader?: string;
  side?: "buy" | "sell";
}

function usablePayload(trade: MetricEvent): UsablePayload | null {
  const payload = trade.payload as Partial<UsablePayload> | undefined | null;
  if (!Number.isFinite(trade.blockTime) || trade.blockTime <= 0
    || typeof payload !== "object" || payload === null
    || (!(payload.price === null && payload.quoteMint === UNKNOWN_QUOTE_MINT)
      && (typeof payload.price !== "number" || !Number.isFinite(payload.price) || payload.price < 0))
    || (payload.baseSize !== undefined && (typeof payload.baseSize !== "bigint" || payload.baseSize < 0n))
    || (payload.quoteSize !== undefined && (typeof payload.quoteSize !== "bigint" || payload.quoteSize < 0n))
    || (payload.trader !== undefined && (typeof payload.trader !== "string" || payload.trader.length === 0))
    || (payload.side !== undefined && payload.side !== "buy" && payload.side !== "sell")) return null;
  return payload as UsablePayload;
}

type PriceRange = { open: number; last: number; high: number; low: number };

export interface QuoteMetrics extends Denomination {
  /** All usable rows with this denomination identity. */
  trades: number;
  /** Null if any trade lacks an exact nonnegative quote amount. */
  volume: Denominated | null;
  price: PriceRange;
}

export interface TokenMetrics {
  mint: string;
  /** All observed trade rows, including malformed ones. */
  trades: number;
  buys: number;
  sells: number;
  /** Compatibility scalar only when all usable rows share one known denomination. */
  volumeQuote: bigint | null;
  quoteDenomination: Denomination | null;
  /** No aggregate is computed for rows of unknown denomination. */
  quoteUnavailable: "mixed-denomination" | "unknown-denomination" | "missing-amount" | "no-trades" | null;
  unknownQuoteTrades: number;
  byQuote: QuoteMetrics[];
  /** Usable trades with and without wallet, side and both exact amounts. */
  attributed: number;
  unattributed: number;
  /** Usable price/activity observations lacking at least one amount. */
  amountIncomplete: number;
  /** Unusable rows, excluded from the other statistics. */
  malformed: number;
  uniqueTraders: number;
  /** Earliest/latest usable observation times across all quote series. */
  firstTradeAt: number | null;
  lastTradeAt: number | null;
  /** Opening/closing prices are provisional when chronology is ambiguous or contradictory. */
  orderUnknown: boolean;
  price: PriceRange | null;
  concentration: ConcentrationReport | null;
}

/** Event time, then replay order: the read-side order of every range, endpoint and tie below. */
function compareTime(a: MetricEvent, b: MetricEvent): number {
  return a.blockTime - b.blockTime || compareReplay(a, b);
}

/** Beyond this many late rows at once, one sort is cheaper than an insertion for each. */
const MAX_INSERTIONS = 256;

interface TraderNet { owner: string; amount: bigint; first: MetricEvent }
interface QuoteFold {
  denomination: Denomination; trades: number; volume: bigint | null;
  high: number; low: number; first: MetricEvent; last: MetricEvent;
}

/**
 * The metrics of one mint, kept up to date as rows are added in any order.
 *
 * `result()` equals `deriveTokenMetrics` over every row added so far, in the order they were added:
 * each total is exact (bigint or count), and what depends on chronology is decided by comparing
 * rows, not by arrival. One exception: if the first rows of two holders with equal balances tie in
 * `compareTime` (same id and ordering keys), a second result may list those two in another order than
 * one derivation over all rows would, because `result()` re-sorts the holders in place. The event
 * store never holds two rows that tie: it keeps one row per canonical event id.
 *
 * The two float sums in the concentration report (HHI, Gini) depend on every holder's share of a
 * total that each trade changes, so those are still recomputed over all holders for a new result.
 *
 * Rows are kept by reference and must not change afterwards; a caller whose row changed starts a
 * new fold. Rows cannot be removed.
 */
export class TokenMetricsFold {
  private trades = 0;
  private malformed = 0;
  private buys = 0;
  private sells = 0;
  private unknownQuoteTrades = 0;
  private unattributed = 0;
  private amountIncomplete = 0;
  private incompleteBalance = false;
  private firstTradeAt: number | null = null;
  private lastTradeAt: number | null = null;
  private readonly quotes = new Map<string, QuoteFold>();
  private readonly traders = new Map<string, TraderNet>();
  /** The same records as `traders`, left in the order of the last concentration report. */
  private readonly holders: TraderNet[] = [];
  private orderUnknown = false;
  /** Usable rows in time order, needed only to decide `orderUnknown`; dropped once it is true. */
  private ordered: MetricEvent[] = [];
  private latest: TokenMetrics | undefined;

  constructor(private readonly mint: string) {}

  add(events: readonly MetricEvent[]): void {
    const usable: MetricEvent[] = [];
    for (const event of events) {
      if (event.kind !== "trade" || event.mint !== this.mint) continue;
      this.latest = undefined;
      this.trades += 1;
      const payload = usablePayload(event);
      if (payload === null) {
        this.malformed += 1;
      } else {
        this.tally(event, payload);
        usable.push(event);
      }
    }
    if (!this.orderUnknown) this.place(usable.sort(compareTime));
  }

  private tally(trade: MetricEvent, payload: UsablePayload): void {
    const missingAmount = payload.baseSize === undefined || payload.quoteSize === undefined;
    if (missingAmount) this.amountIncomplete += 1;
    if (missingAmount || payload.trader === undefined || payload.side === undefined) this.unattributed += 1;
    const denomination = quoteDenomination(payload.quoteMint, payload.quoteDecimals);
    const key = denominationKey(denomination);
    if (key === null || payload.price === null) {
      // Keep the activity count but do not invent monetary evidence.
      this.unknownQuoteTrades += 1;
    } else {
      const quote = payload.quoteSize ?? null;
      const group = this.quotes.get(key);
      if (group === undefined) {
        this.quotes.set(key, { denomination, trades: 1, volume: quote,
          high: payload.price, low: payload.price, first: trade, last: trade });
      } else {
        group.trades += 1;
        group.volume = group.volume === null || quote === null ? null : group.volume + quote;
        group.high = Math.max(group.high, payload.price);
        group.low = Math.min(group.low, payload.price);
        // Rows that compare equal keep the order in which they were added, as a stable sort would.
        if (compareTime(trade, group.last) >= 0) group.last = trade;
        else if (compareTime(trade, group.first) < 0) group.first = trade;
      }
    }
    this.firstTradeAt = this.firstTradeAt === null ? trade.blockTime : Math.min(this.firstTradeAt, trade.blockTime);
    this.lastTradeAt = this.lastTradeAt === null ? trade.blockTime : Math.max(this.lastTradeAt, trade.blockTime);

    if (payload.side === "buy") this.buys += 1;
    if (payload.side === "sell") this.sells += 1;
    if (payload.trader !== undefined && payload.side !== undefined) {
      let trader = this.traders.get(payload.trader);
      if (trader === undefined) {
        trader = { owner: payload.trader, amount: 0n, first: trade };
        this.traders.set(payload.trader, trader);
        this.holders.push(trader);
      } else if (compareTime(trade, trader.first) < 0) trader.first = trade;
      if (payload.baseSize === undefined) {
        // Net base holdings of an attributed trader cannot be reconstructed from a
        // price-only leg. Mark the concentration unavailable rather than imputing zero.
        this.incompleteBalance = true;
      } else {
        trader.amount += payload.side === "buy" ? payload.baseSize : -payload.baseSize;
      }
    }
  }

  /** Inconsistent chain/time evidence or unestablished same-time order makes the displayed
   * endpoints provisional. A strict order between two rows also holds across any row placed
   * between them, so a later row can never settle an order that is already unknown. */
  private place(rows: readonly MetricEvent[]): void {
    const ordered = this.ordered;
    const late = ordered.length > 0 && rows.length > 0 && compareTime(ordered[ordered.length - 1]!, rows[0]!) > 0;
    if (late && rows.length > MAX_INSERTIONS) {
      this.ordered = [...ordered, ...rows].sort(compareTime);
      this.orderUnknown = uncertainOrder(this.ordered);
    } else {
      for (const row of rows) {
        let at = ordered.length;
        if (at > 0 && compareTime(ordered[at - 1]!, row) > 0) {
          let low = 0;
          while (low < at) {
            const middle = (low + at) >>> 1;
            if (compareTime(ordered[middle]!, row) <= 0) low = middle + 1;
            else at = middle;
          }
          ordered.splice(at, 0, row);
        } else ordered.push(row);
        if (uncertainAt(ordered, at)) {
          this.orderUnknown = true;
          break;
        }
      }
    }
    if (this.orderUnknown) this.ordered = [];
  }

  /** The same object until another row of this mint is added; treat it as read-only. */
  result(): TokenMetrics {
    return this.latest ??= this.report();
  }

  private concentration(): ConcentrationReport | null {
    if (this.incompleteBalance) return null;
    // Equal balances are listed by first appearance.
    this.holders.sort((a, b) => a.amount === b.amount ? compareTime(a.first, b.first) : a.amount > b.amount ? -1 : 1);
    const holders = this.holders.filter(({ amount }) => amount > 0n);
    if (holders.length === 0) return null;
    const observed = holders.reduce((sum, holder) => sum + holder.amount, 0n);
    return analyseConcentration(holders, observed, { topCuts: [1, 5, 10] });
  }

  private report(): TokenMetrics {
    const priceOf = (event: MetricEvent) => (event.payload as { price: number }).price;
    const byQuote: QuoteMetrics[] = [...this.quotes.entries()]
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([, group]) => ({
        ...group.denomination, trades: group.trades,
        volume: group.volume === null ? null : { ...group.denomination, amount: group.volume },
        price: { open: priceOf(group.first), last: priceOf(group.last), high: group.high, low: group.low },
      }));
    const single = byQuote.length === 1 && this.unknownQuoteTrades === 0 ? byQuote[0] : undefined;
    const quoteUnavailable = this.unknownQuoteTrades > 0 ? "unknown-denomination"
      : byQuote.length > 1 ? "mixed-denomination"
        : single === undefined ? "no-trades"
          : single.volume === null ? "missing-amount" : null;

    return {
      mint: this.mint,
      trades: this.trades,
      buys: this.buys,
      sells: this.sells,
      volumeQuote: single?.volume?.amount ?? null,
      quoteDenomination: single === undefined ? null : { mint: single.mint, decimals: single.decimals },
      quoteUnavailable,
      unknownQuoteTrades: this.unknownQuoteTrades,
      byQuote,
      attributed: this.trades - this.unattributed - this.malformed,
      unattributed: this.unattributed,
      amountIncomplete: this.amountIncomplete,
      malformed: this.malformed,
      uniqueTraders: this.traders.size,
      firstTradeAt: this.firstTradeAt,
      lastTradeAt: this.lastTradeAt,
      orderUnknown: this.orderUnknown,
      price: single?.price ?? null,
      concentration: this.concentration(),
    };
  }
}

/**
 * Derives metrics from events for one mint.
 *
 * Concentration is computed over **net base held per trader**, which is the only balance a trade
 * stream can honestly produce: transfers are not indexed, so this understates a holder who received
 * tokens and overstates one who moved them out. The field is named for what it measures.
 */
export function deriveTokenMetrics(events: MetricEvent[], mint: string): TokenMetrics {
  // TODO(frontier: F16): Protected CLI/legacy adapters cannot establish a missing quote
  // unit. The fold keeps the activity count of such rows and nothing monetary.
  const fold = new TokenMetricsFold(mint);
  fold.add(events);
  return fold.result();
}
