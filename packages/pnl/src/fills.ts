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
  /** Trades whose payload was not usable, e.g. a non-positive price or missing amounts. */
  malformed: number;
  /** Trades excluded from totals because their cost/amount evidence was unknown or invalid.
   * This is a subset of malformed, not an additional trade count. */
  unknownCost: number;
  /** Returned fills using gross quoteSize without wallet evidence.
   * Always reported by fillsFromEvents. Older batch accumulators may omit it. */
  grossQuote?: number;
}

/**
 * Extracts fills, optionally for one wallet.
 *
 * An event missing a trader, side or amount is skipped and counted. Inventing these would produce a
 * position that looks complete and is not - and PnL is the one place where a plausible wrong number
 * costs money.
 */
export function fillsFromEvents(events: TradeEventLike[], wallet?: string): Required<ExtractionResult> {
  const fills: Fill[] = [];
  let missingTrader = 0;
  let missingSide = 0;
  let malformed = 0;
  let unknownCost = 0;
  let grossQuote = 0;

  for (const event of events) {
    if (typeof event !== "object" || event === null || typeof event.kind !== "string") {
      malformed += 1;
      continue;
    }
    if (event.kind !== "trade") continue;
    if (typeof event.payload !== "object" || event.payload === null || Array.isArray(event.payload)) {
      malformed += 1;
      unknownCost += 1;
      continue;
    }
    const payload = event.payload as Record<string, unknown>;
    // Classify missing/invalid amount evidence before other malformed fields: absence is not zero.
    // An explicitly unknown quote identity likewise cannot enter the legacy single-unit report.
    if (typeof payload.baseSize !== "bigint" || payload.baseSize <= 0n
      || typeof payload.quoteSize !== "bigint" || payload.quoteSize < 0n
      || payload.quoteMint === "unknown") {
      malformed += 1;
      unknownCost += 1;
      continue;
    }
    // Only absence permits the gross fallback. Even an explicit undefined is malformed.
    let walletQuoteSize: string | undefined;
    if (Object.hasOwn(payload, "walletQuoteSize")) {
      const amount = payload.walletQuoteSize;
      if (typeof amount !== "string" || !/^(0|[1-9]\d*)$/.test(amount)) {
        malformed += 1;
        unknownCost += 1;
        continue;
      }
      walletQuoteSize = amount;
    }
    if (typeof event.mint !== "string" || event.mint.trim().length === 0
      || !Number.isFinite(event.blockTime) || event.blockTime <= 0) {
      malformed += 1;
      continue;
    }
    if (typeof payload.price !== "number" || !Number.isFinite(payload.price) || payload.price <= 0) {
      malformed += 1;
      continue;
    }
    if (typeof payload.trader !== "string" || payload.trader.length === 0) {
      missingTrader += 1;
      continue;
    }
    if (payload.side !== "buy" && payload.side !== "sell") {
      missingSide += 1;
      continue;
    }
    // Preserve the supplied evidence, never promote an unlabelled quote to SOL.
    // Denomination-aware report grouping remains a separate F16 boundary.
    const quoteMint = payload.quoteMint;
    const quoteDecimals = payload.quoteDecimals;
    if ((quoteMint !== undefined && (typeof quoteMint !== "string" ||
          quoteMint.trim() !== quoteMint || quoteMint.length === 0))
      || (quoteDecimals !== undefined && quoteDecimals !== null &&
          (typeof quoteDecimals !== "number" || !Number.isInteger(quoteDecimals)
            || quoteDecimals < 0 || quoteDecimals > 255))) {
      malformed += 1;
      continue;
    }
    if (wallet !== undefined && payload.trader !== wallet) continue;

    if (walletQuoteSize === undefined) grossQuote += 1;
    fills.push({
      id: event.id,
      wallet: payload.trader,
      mint: event.mint,
      side: payload.side,
      baseSize: payload.baseSize,
      quoteSize: walletQuoteSize === undefined ? payload.quoteSize : BigInt(walletQuoteSize),
      ...(quoteMint === undefined ? {} : { quoteMint }),
      ...(quoteDecimals === undefined ? {} : { quoteDecimals }),
      at: event.blockTime,
      slot: event.slot,
      transactionIndex: event.transactionIndex,
      index: event.index,
      signature: event.signature,
      source: event.source,
    });
  }

  return { fills, missingTrader, missingSide, malformed, unknownCost, grossQuote };
}
