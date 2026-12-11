/**
 * A wallet leaderboard from fills.
 *
 * The Kolscan shape - wallets ranked by PnL - is a view over positions this package already computes. The
 * ranking is deterministic (realized PnL, then volume, then address) so two exports of the same data do not
 * disagree, and a wallet whose history is incomplete is marked rather than silently ranked.
 */

import { computePosition, type Fill, type Position } from "./pnl.js";

const NATIVE_SOL_MINT = "So11111111111111111111111111111111111111112";

/** The quote identity (quoteMint, quoteDecimals) of a fill, by the same rule computePosition applies. */
function quoteIdentity(fill: Fill): string {
  const decimals = fill.quoteDecimals ?? (fill.quoteMint === NATIVE_SOL_MINT ? 9 : null);
  return (fill.quoteMint === undefined ? "absent" : "mint:" + fill.quoteMint) + "|" + (decimals ?? "unobserved");
}

export interface WalletRank {
  wallet: string;
  /** Sum of realized PnL across the mints whose position could be computed, in quote units. */
  realizedPnl: bigint;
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
  /** Maximum rows; zero or absent means every wallet. */
  limit?: number;
}

export function walletLeaderboard(fills: Fill[], options: LeaderboardOptions = {}): WalletRank[] {
  const limit = options.limit ?? 0;
  if (!Number.isInteger(limit) || limit < 0) throw new Error("limit must be a non-negative integer");
  const byWallet = new Map<string, Fill[]>();
  for (const fill of fills) {
    const list = byWallet.get(fill.wallet) ?? [];
    list.push(fill);
    byWallet.set(fill.wallet, list);
  }
  const ranks: WalletRank[] = [];
  for (const [wallet, walletFills] of byWallet) {
    const mints = [...new Set(walletFills.map((fill) => fill.mint))].sort();
    let realizedPnl = 0n;
    let volume = 0n;
    let incomplete = false;
    let countedQuote: string | undefined;
    for (const mint of mints) {
      const mintFills = walletFills.filter((fill) => fill.mint === mint);
      const quote = quoteIdentity(mintFills[0]!);
      let position: Position;
      try {
        position = computePosition(mintFills, wallet, mint);
      } catch (error) {
        // Only the mixed-denomination refusal is absorbed. Any other invalid fill fails as before.
        if (mintFills.every((fill) => quoteIdentity(fill) === quote)) throw error;
        incomplete = true;
        continue;
      }
      realizedPnl += position.realizedPnl;
      if (position.oversold || position.orderUnknown) incomplete = true;
      // A counted mint has one quote identity. A sum over two of them is not in one unit.
      if (countedQuote !== undefined && countedQuote !== quote) incomplete = true;
      countedQuote = quote;
    }
    for (const fill of walletFills) volume += fill.quoteSize;
    ranks.push({ wallet, realizedPnl, volume, trades: walletFills.length, mints: mints.length, incomplete });
  }
  ranks.sort((a, b) => {
    if (a.realizedPnl !== b.realizedPnl) return a.realizedPnl > b.realizedPnl ? -1 : 1;
    if (a.volume !== b.volume) return a.volume > b.volume ? -1 : 1;
    return a.wallet < b.wallet ? -1 : a.wallet > b.wallet ? 1 : 0;
  });
  return limit === 0 ? ranks : ranks.slice(0, limit);
}
