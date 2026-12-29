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
  /**
   * The drop rounded to a whole basis point, exact halves up, for display. Zero for a rise.
   * `triggered` is decided before this rounding.
   */
  dropBps: number;
  /** The drop reached the threshold. Never true unless liquidity fell, even when the threshold is zero. */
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

/**
 * A finite nonnegative number as digits * 10^exponent.
 *
 * It is the shortest decimal that names the number: 1000.1 is 10001 tenths, not the binary value beside it.
 */
function decimalOf(value: number): { digits: bigint; exponent: number } {
  // Without an argument toExponential keeps every digit the number needs, as in "1.0001e+3".
  const [mantissa, power] = value.toExponential().split("e") as [string, string];
  const [whole, fraction = ""] = mantissa.split(".") as [string, string?];
  return { digits: BigInt(whole + fraction), exponent: Number(power) - fraction.length };
}

/**
 * (previous - current) / previous in basis points, rounded half up in integers.
 *
 * Both amounts are scaled by one power of ten, which the ratio cancels. Dividing doubles puts some exact
 * halves just under the half. It gave 7887 for 800 to 169 USD, where the exact value is 7887.5.
 */
function roundedDropBps(previousUsd: number, currentUsd: number): number {
  const previous = decimalOf(previousUsd);
  const current = decimalOf(currentUsd);
  const unit = Math.min(previous.exponent, current.exponent);
  const before = previous.digits * 10n ** BigInt(previous.exponent - unit);
  const lost = before - current.digits * 10n ** BigInt(current.exponent - unit);
  return Number((lost * 20_000n + before) / (before * 2n));
}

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
  // A rise or a flat reading is not a drop, and a zero threshold must not make it one.
  const fell = currentUsd < previousUsd;
  const dropBps = fell ? roundedDropBps(previousUsd, currentUsd) : 0;
  // Cross-multiplied, so the loss itself is compared and never a rounded or divided figure.
  const triggered = fell && previousUsd - currentUsd >= previousUsd * ((minDropBps - ROUNDING_BPS) / BPS);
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
