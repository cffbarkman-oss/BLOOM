import { check, compare, exact, type Exact } from "./exact.js";
import type { Earning } from "./session.js";

/** A reconciled Q03 earning carries the matched sheet rate and original notional. */
export interface TradeEarning extends Earning {
  readonly trade: { readonly notional: bigint; readonly creatorBps: bigint };
}

export function checkTradeEarning(trade: unknown, creator: Exact): void {
  check(trade !== null && typeof trade === "object" && "notional" in trade && "creatorBps" in trade,
    "missing creator leg basis");
  const { notional, creatorBps } = trade;
  check(typeof notional === "bigint" && notional >= 0n && typeof creatorBps === "bigint" &&
    creatorBps >= 0n && creatorBps < 10_000n &&
    compare(creator, exact(notional * creatorBps / 10_000n)) === 0n, "unmatched creator leg");
}
