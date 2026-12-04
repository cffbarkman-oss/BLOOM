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

export interface TokenMetrics {
  mint: string;
  /** All observed trade rows, including malformed ones. */
  trades: number;
  buys: number;
  sells: number;
  volumeQuote: bigint;
  /** Usable trades with and without wallet/side attribution. */
  attributed: number;
  unattributed: number;
  /** Unusable rows, excluded from the other statistics. */
  malformed: number;
  uniqueTraders: number;
  firstTradeAt: number | null;
  lastTradeAt: number | null;
  price: { open: number; last: number; high: number; low: number } | null;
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
  let volumeQuote = 0n;
  let unattributed = 0;
  let malformed = 0;
  let open = 0;
  let last = 0;
  let high = -Infinity;
  let low = Infinity;
  let firstTrade: MetricEvent | undefined;
  let lastTrade: MetricEvent | undefined;

  for (const trade of trades) {
    const payload = trade.payload as
      | { price?: number; baseSize?: bigint; quoteSize?: bigint; trader?: string; side?: "buy" | "sell" }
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
    const quote = payload.quoteSize ?? 0n;
    volumeQuote += quote;
    if (firstTrade === undefined || compareTrades(trade, firstTrade) < 0) {
      firstTrade = trade;
      open = payload.price;
    }
    if (lastTrade === undefined || compareTrades(trade, lastTrade) >= 0) {
      lastTrade = trade;
      last = payload.price;
    }
    if (payload.price > high) high = payload.price;
    if (payload.price < low) low = payload.price;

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

  return {
    mint,
    trades: trades.length,
    buys,
    sells,
    volumeQuote,
    attributed,
    unattributed,
    malformed,
    uniqueTraders: netByTrader.size,
    firstTradeAt: firstTrade?.blockTime ?? null,
    lastTradeAt: lastTrade?.blockTime ?? null,
    price: firstTrade === undefined ? null : { open, last, high, low },
    concentration,
  };
}
