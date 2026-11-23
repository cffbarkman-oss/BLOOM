/**
 * Liquidity-drop alerts from two observations.
 *
 * This is the one rug signal that needs no Solana RPC: a pair's liquidity is in the DexScreener response the
 * repository already reads, so a drop between two observations is a pure comparison. The rule is deliberately
 * dumb about causes - a migration, a withdrawal or a plain exit all look the same - and the alert says only
 * what was observed.
 */

export interface LiquidityObservation {
  /** Liquidity in USD at the earlier observation. */
  previousUsd: number;
  /** Liquidity in USD now. */
  currentUsd: number;
}

export interface LiquidityDropOptions {
  /** Minimum drop in basis points before the alert fires. Default 3000 (30%). */
  minDropBps?: number;
}

export interface LiquidityDrop {
  dropBps: number;
  triggered: boolean;
  previousUsd: number;
  currentUsd: number;
}

const BPS = 10_000;

export function liquidityDrop(
  observation: LiquidityObservation,
  options: LiquidityDropOptions = {},
): LiquidityDrop {
  const minDropBps = options.minDropBps ?? 3000;
  const { previousUsd, currentUsd } = observation;
  if (!Number.isFinite(previousUsd) || previousUsd <= 0) {
    throw new Error("previous liquidity must be a positive number");
  }
  if (!Number.isFinite(currentUsd) || currentUsd < 0) {
    throw new Error("current liquidity must be zero or more");
  }
  const dropBps = Math.max(0, Math.round(((previousUsd - currentUsd) / previousUsd) * BPS));
  return { dropBps, triggered: dropBps >= minDropBps, previousUsd, currentUsd };
}

export interface LiquidityDropAlert {
  kind: "liquidity-drop";
  mint: string;
  dropBps: number;
  previousUsd: number;
  currentUsd: number;
  message: string;
}

export function liquidityDropAlert(
  mint: string,
  observation: LiquidityObservation,
  options: LiquidityDropOptions = {},
): LiquidityDropAlert | null {
  const drop = liquidityDrop(observation, options);
  if (!drop.triggered) return null;
  return {
    kind: "liquidity-drop",
    mint,
    dropBps: drop.dropBps,
    previousUsd: drop.previousUsd,
    currentUsd: drop.currentUsd,
    message: mint + " liquidity fell " + (drop.dropBps / 100).toFixed(1) + "% (from " + Math.round(drop.previousUsd) + " to " + Math.round(drop.currentUsd) + " USD)",
  };
}

/** The deepest pair's liquidity for a mint, from a DexScreener token response. */
export function deepestLiquidityUsd(pairs: Array<{ liquidity?: { usd?: number } }>): number | null {
  let best: number | null = null;
  for (const pair of pairs) {
    const value = pair.liquidity?.usd;
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    if (best === null || value > best) best = value;
  }
  return best;
}
