/**
 * A wallet leaderboard from fills.
 *
 * The Kolscan shape - wallets ranked by PnL - is a view over positions this package already computes. The
 * ranking is deterministic (realized PnL, then volume, then address) so two exports of the same data do not
 * disagree, and a wallet whose history is incomplete is marked rather than silently ranked.
 */

import { computePosition, type Fill } from "./pnl.js";

export interface WalletRank {
  wallet: string;
  /** Sum of realized PnL across mints, in quote units. */
  realizedPnl: bigint;
  /** Quote units traded, buys and sells. */
  volume: bigint;
  trades: number;
  mints: number;
  /** True when any mint has incomplete holdings history or ambiguous fill order, so PnL is provisional. */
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
    for (const mint of mints) {
      const position = computePosition(walletFills, wallet, mint);
      realizedPnl += position.realizedPnl;
      if (position.oversold || position.orderUnknown) incomplete = true;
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
