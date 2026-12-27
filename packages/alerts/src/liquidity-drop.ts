import { translate, type Locale } from "@bark/i18n";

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
  /** Minimum drop in basis points before the alert fires, 0..10000. Default 3000 (30%). */
  minDropBps?: number;
  /** Trusted display preference; does not affect drop evaluation. */
  locale?: Locale;
}

export interface LiquidityDrop {
  /** The drop rounded to a whole basis point, for display. `triggered` is decided before this rounding. */
  dropBps: number;
  triggered: boolean;
  previousUsd: number;
  currentUsd: number;
}

const BPS = 10_000;

/**
 * Allowance for binary rounding, a billionth of a basis point.
 *
 * Doubles cannot hold most cent amounts, so a drop of exactly the threshold can compute as just under it:
 * 1000.10 to 700.07 USD is exactly 30%. On a baseline of a billion USD this is a hundredth of a cent.
 */
const ROUNDING_BPS = 1e-9;

export function liquidityDrop(
  observation: LiquidityObservation,
  options: LiquidityDropOptions = {},
): LiquidityDrop {
  const minDropBps = options.minDropBps ?? 3000;
  // NaN compares false with everything, so an unchecked NaN threshold would silence even a full drain.
  if (!Number.isFinite(minDropBps) || minDropBps < 0 || minDropBps > BPS) {
    throw new RangeError("minDropBps must be a finite number within 0..10000");
  }
  const { previousUsd, currentUsd } = observation;
  if (!Number.isFinite(previousUsd) || previousUsd <= 0) {
    throw new Error("previous liquidity must be a positive number");
  }
  if (!Number.isFinite(currentUsd) || currentUsd < 0) {
    throw new Error("current liquidity must be zero or more");
  }
  const dropBps = Math.max(0, Math.round(((previousUsd - currentUsd) / previousUsd) * BPS));
  // Cross-multiplied, so the loss itself is compared and never a rounded or divided figure. A rise is a loss of zero.
  const lostUsd = Math.max(0, previousUsd - currentUsd);
  const triggered = lostUsd >= previousUsd * ((minDropBps - ROUNDING_BPS) / BPS);
  return { dropBps, triggered, previousUsd, currentUsd };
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
  const locale = options.locale ?? "en";
  return {
    kind: "liquidity-drop",
    mint,
    dropBps: drop.dropBps,
    previousUsd: drop.previousUsd,
    currentUsd: drop.currentUsd,
    message: translate("alert.liquidity.drop", {
      mint, drop: locale === "en" ? (drop.dropBps / 100).toFixed(1) :
        new Intl.NumberFormat(locale, { useGrouping: false, minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(drop.dropBps / 100),
      previous: String(Math.round(drop.previousUsd)), current: String(Math.round(drop.currentUsd)),
    }, locale),
  };
}

/** The deepest pair's liquidity for a mint, from a DexScreener token response. A negative figure is malformed and ignored. */
export function deepestLiquidityUsd(pairs: Array<{ liquidity?: { usd?: number } }>): number | null {
  let best: number | null = null;
  for (const pair of pairs) {
    const value = pair.liquidity?.usd;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) continue;
    if (best === null || value > best) best = value;
  }
  return best;
}
