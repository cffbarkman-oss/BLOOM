/**
 * From a decoded pump.fun trade to an indexable one.
 *
 * The event payload already carries everything attribution needs: the user field says who traded
 * and isBuy says which side. That was worth checking rather than assuming - the alternative was a
 * research detour into account ordering, and the answer was sitting in the decoder the whole time.
 *
 * The only judgement here is the price. It is expressed in raw quote units per base unit, because
 * that is the unit the reserves use; converting to "per whole token" needs the mint's decimals,
 * which belongs to the caller and not to this function. Guessing it would make every chart on a
 * 6-decimal token silently wrong.
 */

import type { TradeEvent } from "./events.js";

export interface IndexableTrade {
  mint: string;
  /** Raw quote units per base unit. */
  price: number;
  baseSize: bigint;
  /** Lamports for SOL quotes, raw token units otherwise. */
  quoteSize: bigint;
  /** Explicit token quote mint; absent for SOL-quoted curves. */
  quoteMint?: string;
  trader: string;
  side: "buy" | "sell";
}

export class TradeIndexError extends Error {
  public override readonly name = "TradeIndexError";
}

export function toIndexableTrade(event: TradeEvent): IndexableTrade {
  const quoteMint = event.layout === "v2" ? event.quoteMint : null;
  const quoteSize = event.layout === "v2" && quoteMint != null ? event.quoteAmount : event.solAmount;
  if (event.tokenAmount <= 0n) {
    throw new TradeIndexError("trade moved no tokens; it cannot be priced");
  }
  if (quoteSize <= 0n) {
    throw new TradeIndexError("trade moved no quote; it cannot be priced");
  }
  const price = Number(quoteSize) / Number(event.tokenAmount);
  if (!Number.isFinite(price) || price <= 0) {
    throw new TradeIndexError("trade price is not a finite positive number");
  }
  return {
    mint: event.mint.toBase58(),
    price,
    baseSize: event.tokenAmount,
    quoteSize,
    ...(quoteMint != null ? { quoteMint: quoteMint.toBase58() } : {}),
    trader: event.user.toBase58(),
    side: event.isBuy ? "buy" : "sell",
  };
}
