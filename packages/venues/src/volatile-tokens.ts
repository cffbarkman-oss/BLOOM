/**
 * Choosing which mints are worth watching.
 *
 * A watchlist costs one request per mint per round, so it should hold tokens where liquidity is most likely
 * to move: high 24h volume relative to the liquidity backing it. The function is pure and takes already
 * aggregated rows - one per mint - because a mint can trade on several venues and the caller decides how to
 * combine them.
 */

export interface TokenLiquidityRow {
  mint: string;
  liquidityUsd: number;
  volume24hUsd: number;
}

export interface VolatileOptions {
  /** Rows below this liquidity are excluded: a thin pair moves for reasons that are not a rug. */
  minLiquidityUsd?: number;
  limit?: number;
}

export interface VolatileToken extends TokenLiquidityRow {
  /** 24h volume divided by liquidity; higher means the pair turns over faster. */
  turnover: number;
}

export function selectVolatileTokens(rows: TokenLiquidityRow[], options: VolatileOptions = {}): VolatileToken[] {
  const minLiquidityUsd = options.minLiquidityUsd ?? 5000;
  const limit = options.limit ?? 10;
  if (!Number.isInteger(limit) || limit < 0) throw new Error("limit must be a non-negative integer");
  const best = new Map<string, TokenLiquidityRow>();
  for (const row of rows) {
    if (!Number.isFinite(row.liquidityUsd) || row.liquidityUsd < minLiquidityUsd) continue;
    if (!Number.isFinite(row.volume24hUsd) || row.volume24hUsd < 0) continue;
    const existing = best.get(row.mint);
    if (existing === undefined || row.liquidityUsd > existing.liquidityUsd) best.set(row.mint, row);
  }
  const selected = [...best.values()].map((row) => ({ ...row, turnover: row.volume24hUsd / row.liquidityUsd }));
  selected.sort((a, b) => (a.turnover === b.turnover ? 0 : a.turnover > b.turnover ? -1 : 1));
  return selected.slice(0, limit);
}
