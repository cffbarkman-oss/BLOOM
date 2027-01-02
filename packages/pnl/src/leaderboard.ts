/**
 * A wallet leaderboard from fills.
 *
 * The Kolscan shape - wallets ranked by PnL - is a view over positions this package already computes. The
 * ranking is deterministic (realized PnL, then volume, then address) so two exports of the same data do not
 * disagree, and a wallet whose history is incomplete is marked rather than silently ranked. Realized PnL says
 * nothing about a losing token that was never sold, so each row also states what its open positions cost. That
 * cost never ranks. Malformed input is refused with PnlError before any ranking. The caller's array and fills
 * are never modified.
 */

import { copyFill, hasOtherQuote, IncrementalFifo, MixedQuoteError, PnlError, type Fill, type Position } from "./pnl.js";

export interface WalletRank {
  wallet: string;
  /** Sum of realized PnL across the mints whose position could be computed, in quote units. */
  realizedPnl: bigint;
  /**
   * What the tokens still held cost, in quote units: the FIFO cost basis of every open position. No price is
   * read, so this is neither a value nor an unrealized loss. 0n means no recorded cost is still open.
   *
   * Null means unknown: a mint's position was refused, or cost is open while the counted positions are quoted
   * in more than one denomination. Such a row is always incomplete. Any other incomplete row keeps the cost of
   * its recorded buys, which is provisional like realizedPnl.
   */
  openCost: bigint | null;
  /** Quote units traded, buys and sells. */
  volume: bigint;
  trades: number;
  mints: number;
  /**
   * True when the figures are provisional or not in one unit. The reasons are:
   * - a mint has incomplete holdings history (oversold) or ambiguous fill order;
   * - a mint's fills mix quote denominations, so its position is refused and adds no PnL;
   * - the counted positions are quoted in more than one denomination.
   * In the last two cases realizedPnl and volume are not amounts of any single quote asset.
   */
  incomplete: boolean;
}

export interface LeaderboardOptions {
  /** Maximum rows as a safe integer of 0 or more. Zero or absent means every wallet. */
  limit?: number;
}

/**
 * The row limit, read once. Absent means every wallet. A non-object options value, and a limit that is not a
 * safe integer of 0 or more, are refused, because past 2^53 - 1 a number no longer names one exact row count.
 */
function rowLimit(options: unknown): number {
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new PnlError("options must be an object");
  }
  const limit: unknown = (options as LeaderboardOptions).limit;
  if (limit === undefined) return 0;
  if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 0) {
    throw new PnlError("limit must be a non-negative safe integer");
  }
  return limit;
}

/**
 * The fill at index i, read once. A hole and an element that is not an object are refused, and so is a
 * wallet or a mint that is not a string, because rows are grouped and ordered by those strings and any other
 * value could compare equal to a different one and let the input order decide the ranking. A hole is any
 * index the array does not own itself, so a value inherited from a prototype never stands in for a missing
 * fill.
 */
function checkedFill(fills: readonly Fill[], i: number): Fill {
  if (!Object.hasOwn(fills, i)) throw new PnlError("fills has a hole at index " + i);
  const fill: unknown = fills[i];
  if (typeof fill !== "object" || fill === null) throw new PnlError("fill at index " + i + " is not an object");
  const { wallet, mint } = fill as Partial<Fill>;
  if (typeof wallet !== "string") throw new PnlError("fill at index " + i + " has no string wallet");
  if (typeof mint !== "string") throw new PnlError("fill at index " + i + " has no string mint");
  return copyFill(fill as Fill, wallet, mint);
}

/**
 * Wallets ranked by realized PnL, then volume, then address. Throws PnlError when fills is not an array,
 * has a hole or holds an invalid fill, when options is not an object, or when the limit is not a safe
 * integer of 0 or more. Neither argument is modified, and the same fills in any input order give the
 * same rows.
 */
export function walletLeaderboard(fills: readonly Fill[], options: LeaderboardOptions = {}): WalletRank[] {
  if (!Array.isArray(fills)) throw new PnlError("fills must be an array");
  const limit = rowLimit(options);
  const byWallet = new Map<string, Fill[]>();
  for (let i = 0; i < fills.length; i++) {
    const fill = checkedFill(fills, i);
    const list = byWallet.get(fill.wallet) ?? [];
    list.push(fill);
    byWallet.set(fill.wallet, list);
  }
  const ranks: WalletRank[] = [];
  for (const [wallet, walletFills] of byWallet) {
    const mints = [...new Set(walletFills.map((fill) => fill.mint))].sort();
    // One pass groups the wallet's fills by mint, each group in input order. The lookup has no prototype, so
    // "__proto__" and "constructor" are mints like any other.
    const byMint: Record<string, Fill[] | undefined> = Object.create(null);
    for (const fill of walletFills) (byMint[fill.mint] ??= []).push(fill);
    let realizedPnl = 0n;
    let openCost = 0n;
    let refused = false;
    let mixedUnits = false;
    let volume = 0n;
    let incomplete = false;
    let countedQuote: Fill | undefined;
    for (const mint of mints) {
      const mintFills = byMint[mint]!;
      const quote = mintFills[0]!;
      let position: Position;
      try {
        position = new IncrementalFifo(wallet, mint, mintFills).snapshot();
      } catch (error) {
        // The engine validates all amounts before it diagnoses mixed denominations.
        if (!(error instanceof MixedQuoteError)) throw error;
        refused = true;
        continue;
      }
      realizedPnl += position.realizedPnl;
      openCost += position.costBasis;
      if (position.oversold || position.orderUnknown) incomplete = true;
      // A counted mint has one quote identity. A sum over two of them is not in one unit.
      if (countedQuote !== undefined && hasOtherQuote(countedQuote, quote)) mixedUnits = true;
      countedQuote = quote;
    }
    for (const fill of walletFills) volume += fill.quoteSize;
    ranks.push({
      wallet, realizedPnl,
      // No cost basis is negative, so a zero sum is zero in every unit.
      openCost: refused || (mixedUnits && openCost !== 0n) ? null : openCost,
      volume, trades: walletFills.length, mints: mints.length,
      incomplete: incomplete || refused || mixedUnits,
    });
  }
  ranks.sort((a, b) => {
    if (a.realizedPnl !== b.realizedPnl) return a.realizedPnl > b.realizedPnl ? -1 : 1;
    if (a.volume !== b.volume) return a.volume > b.volume ? -1 : 1;
    return a.wallet < b.wallet ? -1 : a.wallet > b.wallet ? 1 : 0;
  });
  return limit === 0 ? ranks : ranks.slice(0, limit);
}
