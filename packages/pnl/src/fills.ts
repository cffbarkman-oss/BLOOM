/**
 * Fills from indexed events.
 *
 * PnL needs per-wallet fills, and the event contract carries trades with an optional trader and
 * side. This is the bridge: it extracts what is usable and counts what is not, because a decoder
 * that cannot attribute a trade is a coverage gap that should be visible rather than silently
 * dropping rows.
 */

import type { Fill } from "./pnl.js";

/** The subset of an event this module reads; structurally compatible with @bark/stream. */
export interface TradeEventLike {
  id: string;
  kind: string;
  blockTime: number;
  slot?: number;
  transactionIndex?: number;
  index?: number;
  signature?: string;
  source?: string;
  mint?: string;
  payload: unknown;
}

export interface ExtractionResult {
  fills: Fill[];
  /** Trades with no trader, so they cannot be attributed to a wallet. */
  missingTrader: number;
  /** Trades with no side, so they cannot be treated as a buy or a sell. */
  missingSide: number;
  /** Trades whose payload was not a usable trade, e.g. a non-positive price. */
  malformed: number;
}

/**
 * Extracts fills, optionally for one wallet.
 *
 * An event missing a trader or a side is skipped and counted. Inventing either would produce a
 * position that looks complete and is not - and PnL is the one place where a plausible wrong number
 * costs money.
 */
export function fillsFromEvents(events: TradeEventLike[], wallet?: string): ExtractionResult {
  const fills: Fill[] = [];
  let missingTrader = 0;
  let missingSide = 0;
  let malformed = 0;

  for (const event of events) {
    if (event.kind !== "trade") continue;
    const payload = event.payload as
      | { price?: number; baseSize?: bigint; quoteSize?: bigint; trader?: string; side?: "buy" | "sell" }
      | undefined;
    if (payload === undefined || event.mint === undefined) {
      malformed += 1;
      continue;
    }
    if (typeof payload.price !== "number" || !Number.isFinite(payload.price) || payload.price <= 0) {
      malformed += 1;
      continue;
    }
    if (payload.trader === undefined || payload.trader.length === 0) {
      missingTrader += 1;
      continue;
    }
    if (payload.side !== "buy" && payload.side !== "sell") {
      missingSide += 1;
      continue;
    }
    if (wallet !== undefined && payload.trader !== wallet) continue;

    fills.push({
      id: event.id,
      wallet: payload.trader,
      mint: event.mint,
      side: payload.side,
      baseSize: payload.baseSize ?? 0n,
      quoteSize: payload.quoteSize ?? 0n,
      at: event.blockTime,
      slot: event.slot,
      transactionIndex: event.transactionIndex,
      index: event.index,
      signature: event.signature,
      source: event.source,
    });
  }

  return { fills, missingTrader, missingSide, malformed };
}
