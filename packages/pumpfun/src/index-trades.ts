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
import { NATIVE_SOL_MINT, UNKNOWN_QUOTE_MINT, PublicKey } from "@bark/solana";
import type { UnknownTail } from "./layout.js";

interface TradeIdentity {
  mint: string;
  /**
   * The trade's bonding-curve account, base58. The event does not carry it, so toIndexableTrade never
   * sets it; the transaction decoder adds it only when the transaction's own account list shows it,
   * and leaves it absent otherwise (exec-02 binds a price to its pool, and an absent pool binds nothing).
   */
  pool?: string;
  baseSize: bigint;
  trader: string;
  side: "buy" | "sell";
  /** Forward-only observation metadata, not layout qualification. */
  layout?: "extended-unknown";
  prefixLayout?: "v2";
  unknownTail?: UnknownTail;
}

export type IndexableTrade = TradeIdentity & (
  /** Raw quote units per base unit, with explicit denomination. */
  { price: number; quoteSize: bigint; quoteMint: string }
  /** Unknown quote identity is an activity observation, never a price. An
   * absent amount means the decoder did not supply independently usable evidence. */
  | { price: null; quoteMint: typeof UNKNOWN_QUOTE_MINT; quoteSize?: bigint }
);

export class TradeIndexError extends Error {
  public override readonly name = "TradeIndexError";
}

export function toIndexableTrade(event: TradeEvent): IndexableTrade {
  if (typeof event.tokenAmount !== "bigint" || event.tokenAmount <= 0n) {
    throw new TradeIndexError("trade moved no tokens; it cannot be priced");
  }
  const identity: TradeIdentity = {
    mint: event.mint.toBase58(),
    baseSize: event.tokenAmount,
    trader: event.user.toBase58(),
    side: event.isBuy ? "buy" : "sell",
    ...(event.layout === "extended-unknown" ? {
      layout: event.layout, prefixLayout: event.prefixLayout, unknownTail: event.unknownTail,
    } : {}),
  };
  // The decoded historical layout and the explicit v2 zero-mint sentinel
  // establish native SOL. A missing v2 field is not that sentinel.
  const quoteMint = event.layout === "v1" || event.quoteMint === null
    ? NATIVE_SOL_MINT
    : event.quoteMint instanceof PublicKey ? event.quoteMint.toBase58() : UNKNOWN_QUOTE_MINT;
  const quoteSize = event.layout === "v1" || event.quoteMint === null
    ? event.solAmount : event.quoteAmount;
  if (quoteMint === UNKNOWN_QUOTE_MINT) {
    return { ...identity, quoteMint, price: null,
      ...(typeof quoteSize === "bigint" && quoteSize >= 0n ? { quoteSize } : {}) };
  }
  if (typeof quoteSize !== "bigint" || quoteSize <= 0n) {
    throw new TradeIndexError("trade moved no quote; it cannot be priced");
  }
  const price = Number(quoteSize) / Number(event.tokenAmount);
  if (!Number.isFinite(price) || price <= 0) {
    throw new TradeIndexError("trade price is not a finite positive number");
  }
  return {
    ...identity,
    price,
    quoteSize,
    quoteMint,
  };
}
