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

/**
 * Derives metrics from events for one mint.
 *
 * Concentration is computed over **net base held per trader**, which is the only balance a trade
 * stream can honestly produce: transfers are not indexed, so this understates a holder who received
 * tokens and overstates one who moved them out. The field is named for what it measures.
 */
export function deriveTokenMetrics(events: MetricEvent[], mint: string): TokenMetrics {
  const trades = events.filter((event) => event.kind === "trade" && event.mint === mint);
  const usable = trades.flatMap(trade => {
    const payload = usablePayload(trade);
    return payload === null ? [] : [{ trade, payload }];
  });
  // The read-side range describes event time, as do the observed time extrema.
  // Chain metadata breaks same-time ties; inconsistent chain/time evidence or
  // unestablished same-time order makes the displayed endpoints provisional.
  usable.sort((a, b) => a.trade.blockTime - b.trade.blockTime || compareReplay(a.trade, b.trade));
  const orderUnknown = uncertainOrder(usable.map(({ trade }) => trade));
  const netByTrader = new Map<string, bigint>();
  const traders = new Set<string>();
  let buys = 0;
  let sells = 0;
  const quotes = new Map<string, {
    denomination: Denomination; trades: number; volume: bigint | null;
    price: PriceRange;
  }>();
  let unknownQuoteTrades = 0;
  let unattributed = 0;
  let amountIncomplete = 0;
  const malformed = trades.length - usable.length;
  let incompleteBalance = false;
  let firstTradeAt: number | null = null;
  let lastTradeAt: number | null = null;

  for (const { trade, payload } of usable) {
    const missingAmount = payload.baseSize === undefined || payload.quoteSize === undefined;
    if (missingAmount) amountIncomplete += 1;
    if (missingAmount || payload.trader === undefined || payload.side === undefined) unattributed += 1;
    const denomination = quoteDenomination(payload.quoteMint, payload.quoteDecimals);
    const key = denominationKey(denomination);
    if (key === null || payload.price === null) {
      // TODO(frontier: F16): Protected CLI/legacy adapters cannot establish the
      // missing unit. Keep the activity count but do not invent monetary evidence.
      unknownQuoteTrades += 1;
    } else {
      const quote = payload.quoteSize ?? null;
      const group = quotes.get(key);
      if (group === undefined) {
        quotes.set(key, { denomination, trades: 1, volume: quote,
          price: { open: payload.price, last: payload.price, high: payload.price, low: payload.price } });
      } else {
        group.trades += 1;
        group.volume = group.volume === null || quote === null ? null : group.volume + quote;
        group.price.last = payload.price;
        group.price.high = Math.max(group.price.high, payload.price);
        group.price.low = Math.min(group.price.low, payload.price);
      }
    }
    firstTradeAt = firstTradeAt === null ? trade.blockTime : Math.min(firstTradeAt, trade.blockTime);
    lastTradeAt = lastTradeAt === null ? trade.blockTime : Math.max(lastTradeAt, trade.blockTime);

    if (payload.side === "buy") buys += 1;
    if (payload.side === "sell") sells += 1;
    if (payload.trader !== undefined && payload.side !== undefined) {
      traders.add(payload.trader);
      if (payload.baseSize === undefined) {
        // Net base holdings of an attributed trader cannot be reconstructed from a
        // price-only leg. Mark the concentration unavailable rather than imputing zero.
        incompleteBalance = true;
      } else {
        const size = payload.side === "buy" ? payload.baseSize : -payload.baseSize;
        netByTrader.set(payload.trader, (netByTrader.get(payload.trader) ?? 0n) + size);
      }
    }
  }

  const attributed = trades.length - unattributed - malformed;
  const holders = [...netByTrader.entries()]
    .filter(([, amount]) => amount > 0n)
    .map(([owner, amount]) => ({ owner, amount }));

  const observed = holders.reduce((sum, holder) => sum + holder.amount, 0n);
  const concentration = holders.length === 0 || incompleteBalance
    ? null
    : analyseConcentration(holders, observed, { topCuts: [1, 5, 10] });

  const byQuote: QuoteMetrics[] = [...quotes.entries()]
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([, group]) => ({
      ...group.denomination, trades: group.trades,
      volume: group.volume === null ? null : { ...group.denomination, amount: group.volume },
      price: group.price,
    }));
  const single = byQuote.length === 1 && unknownQuoteTrades === 0 ? byQuote[0] : undefined;
  const quoteUnavailable = unknownQuoteTrades > 0 ? "unknown-denomination"
    : byQuote.length > 1 ? "mixed-denomination"
      : single === undefined ? "no-trades"
        : single.volume === null ? "missing-amount" : null;

  return {
    mint,
    trades: trades.length,
    buys,
    sells,
    volumeQuote: single?.volume?.amount ?? null,
    quoteDenomination: single === undefined ? null : { mint: single.mint, decimals: single.decimals },
    quoteUnavailable,
    unknownQuoteTrades,
    byQuote,
    attributed,
    unattributed,
    amountIncomplete,
    malformed,
    uniqueTraders: traders.size,
    firstTradeAt,
    lastTradeAt,
    orderUnknown,
    price: single?.price ?? null,
    concentration,
  };
}
