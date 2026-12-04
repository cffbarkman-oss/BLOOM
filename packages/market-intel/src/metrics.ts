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
import { denominationKey, quoteDenomination, type Denomination, type Denominated } from "@bark/solana";

/** The parts of an indexed event this module reads. */
export interface MetricEvent extends Partial<Omit<EventOrderKey, "id" | "kind">> {
  id: string;
  kind: string;
  mint?: string;
  blockTime: number;
  payload: unknown;
}

/** Match candle ordering: block time first, then replay order for equal timestamps. */
function compareTrades(a: MetricEvent, b: MetricEvent): number {
  if (a.blockTime !== b.blockTime) return a.blockTime - b.blockTime;
  // Lightweight records may lack a valid slot; sort unknown slots after known ones, as in
  // historical alert replay. Invalid optional ordinals must not poison the comparator.
  const slot = (event: MetricEvent): number =>
    typeof event.slot === "number" && Number.isSafeInteger(event.slot) && event.slot >= 0 ? event.slot : Infinity;
  return compareEvents(
    { ...a, kind: "trade", slot: slot(a) },
    { ...b, kind: "trade", slot: slot(b) },
  );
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
  /** Usable trades with and without wallet/side attribution. */
  attributed: number;
  unattributed: number;
  /** Unusable rows, excluded from the other statistics. */
  malformed: number;
  uniqueTraders: number;
  firstTradeAt: number | null;
  lastTradeAt: number | null;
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
  const netByTrader = new Map<string, bigint>();
  let buys = 0;
  let sells = 0;
  const quotes = new Map<string, {
    denomination: Denomination; trades: number; volume: bigint | null;
    first: MetricEvent; last: MetricEvent; price: PriceRange;
  }>();
  let unknownQuoteTrades = 0;
  let unattributed = 0;
  let malformed = 0;
  let firstTrade: MetricEvent | undefined;
  let lastTrade: MetricEvent | undefined;

  for (const trade of trades) {
    const payload = trade.payload as
      | { price?: number; baseSize?: bigint; quoteSize?: bigint; quoteMint?: unknown; quoteDecimals?: unknown; trader?: string; side?: "buy" | "sell" }
      | undefined | null;
    if (!Number.isFinite(trade.blockTime) || trade.blockTime <= 0
      || typeof payload !== "object" || payload === null
      || typeof payload.price !== "number" || !Number.isFinite(payload.price)
      || (payload.baseSize !== undefined && typeof payload.baseSize !== "bigint")
      || (payload.quoteSize !== undefined && typeof payload.quoteSize !== "bigint")
      || (payload.trader !== undefined && (typeof payload.trader !== "string" || payload.trader.length === 0))
      || (payload.side !== undefined && payload.side !== "buy" && payload.side !== "sell")) {
      malformed += 1;
      continue;
    }

    const size = payload.baseSize ?? 0n;
    const denomination = quoteDenomination(payload.quoteMint, payload.quoteDecimals);
    const key = denominationKey(denomination);
    if (key === null) {
      // TODO(frontier: F16): Protected CLI/legacy adapters cannot establish the
      // missing unit. Keep the activity count but do not invent monetary evidence.
      unknownQuoteTrades += 1;
    } else {
      const quote = typeof payload.quoteSize === "bigint" && payload.quoteSize >= 0n ? payload.quoteSize : null;
      const group = quotes.get(key);
      if (group === undefined) {
        quotes.set(key, { denomination, trades: 1, volume: quote, first: trade, last: trade,
          price: { open: payload.price, last: payload.price, high: payload.price, low: payload.price } });
      } else {
        group.trades += 1;
        group.volume = group.volume === null || quote === null ? null : group.volume + quote;
        if (compareTrades(trade, group.first) < 0) {
          group.first = trade;
          group.price.open = payload.price;
        }
        if (compareTrades(trade, group.last) >= 0) {
          group.last = trade;
          group.price.last = payload.price;
        }
        group.price.high = Math.max(group.price.high, payload.price);
        group.price.low = Math.min(group.price.low, payload.price);
      }
    }
    if (firstTrade === undefined || compareTrades(trade, firstTrade) < 0) {
      firstTrade = trade;
    }
    if (lastTrade === undefined || compareTrades(trade, lastTrade) >= 0) {
      lastTrade = trade;
    }

    if (payload.side === "buy") {
      buys += 1;
      if (payload.trader !== undefined) netByTrader.set(payload.trader, (netByTrader.get(payload.trader) ?? 0n) + size);
    } else if (payload.side === "sell") {
      sells += 1;
      if (payload.trader !== undefined) netByTrader.set(payload.trader, (netByTrader.get(payload.trader) ?? 0n) - size);
    } else {
      unattributed += 1;
      continue;
    }

    if (payload.trader === undefined) unattributed += 1;
  }

  const attributed = trades.length - unattributed - malformed;
  const holders = [...netByTrader.entries()]
    .filter(([, amount]) => amount > 0n)
    .map(([owner, amount]) => ({ owner, amount }));

  const observed = holders.reduce((sum, holder) => sum + holder.amount, 0n);
  const concentration = holders.length === 0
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
    malformed,
    uniqueTraders: netByTrader.size,
    firstTradeAt: firstTrade?.blockTime ?? null,
    lastTradeAt: lastTrade?.blockTime ?? null,
    price: single?.price ?? null,
    concentration,
  };
}
