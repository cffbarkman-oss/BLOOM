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

/** The parts of an indexed event this module reads. */
export interface MetricEvent {
  id: string;
  kind: string;
  mint?: string;
  blockTime: number;
  payload: unknown;
}

export interface TokenMetrics {
  mint: string;
  trades: number;
  buys: number;
  sells: number;
  volumeQuote: bigint;
  /** Traders with a wallet field, and trades without one. */
  attributed: number;
  unattributed: number;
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
  let open = 0;
  let last = 0;
  let high = -Infinity;
  let low = Infinity;
  let firstAt: number | null = null;
  let lastAt: number | null = null;

  for (const trade of trades) {
    const payload = trade.payload as
      | { price?: number; baseSize?: bigint; quoteSize?: bigint; trader?: string; side?: "buy" | "sell" }
      | undefined;
    if (payload === undefined || typeof payload.price !== "number") continue;

    const size = payload.baseSize ?? 0n;
    const quote = payload.quoteSize ?? 0n;
    volumeQuote += quote;
    if (firstAt === null || trade.blockTime < firstAt) firstAt = trade.blockTime;
    if (lastAt === null || trade.blockTime > lastAt) lastAt = trade.blockTime;

    if (open === 0) open = payload.price;
    last = payload.price;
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

  const attributed = trades.length - unattributed;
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
    uniqueTraders: netByTrader.size,
    firstTradeAt: firstAt,
    lastTradeAt: lastAt,
    price: trades.length === 0 ? null : { open, last, high, low },
    concentration,
  };
}
