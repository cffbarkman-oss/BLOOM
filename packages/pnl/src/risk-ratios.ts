/**
 * Risk-adjusted return figures from per-period returns: the mean, the sample standard deviation, the
 * downside deviation against a target, and both the Sharpe and the Sortino ratio.
 *
 * Input is one return per period in integer basis points (bigint), for example the periods of a
 * realizedPnlByPeriod report once the caller has turned each period's PnL into bps of the capital at
 * risk. null marks a period whose return is unknown. The order of the periods changes no figure.
 * All maths is exact bigint arithmetic, with no floating point, so nothing drifts at any size. Each figure
 * is rounded once, from its exact value, to a fixed-point integer at RISK_RATIO_SCALE (1,000): a value
 * of 1_234n reads 1.234, which is a ratio of 1.234 or, for the figures in bps, 1.234 bps.
 *
 * Definitions, for n periods with returns r_1 .. r_n in bps:
 * - mean = (r_1 + ... + r_n) / n.
 * - sample standard deviation s = sqrt(sum of (r_i - mean)^2 / (n - 1)).
 * - downside deviation d = sqrt(sum of min(0, r_i - T)^2 / n), for a target T in bps per period
 *   (default 0). Every period counts in n; a period at or above the target adds 0.
 * - Sharpe = (mean - f) / s, with f the risk-free return in bps per period (default 0).
 * - Sortino = (mean - T) / d.
 * - With periodsPerYear k (365 for days, 52 for weeks or 12 for months, say), both ratios are
 *   multiplied by sqrt(k) before their one rounding. Without it they are per-period ratios.
 *
 * Rounding is conservative and stated on every figure: the mean and both ratios round down (floor), and
 * both deviations round up (ceil). A return or ratio is never overstated and a deviation is never
 * understated, so a negative figure never shows as 0, nor does a deviation above 0.
 *
 * A figure is reported only when it exists. Otherwise the result says why, and it is never a 0:
 * - insufficient: fewer than two periods. One period has no dispersion.
 * - unavailable: a period's return is unknown (null). Figures from the known periods alone could hide a
 *   loss, so none is reported.
 * - undefined-ratio: the deviation is exactly 0, so the ratio is not a finite number. For Sharpe every
 *   return is equal. For Sortino no period is below the target, which is no evidence that the series
 *   cannot fall below it. Never Infinity, NaN or 0.
 *
 * Bad input throws a RiskRatioInputError before any result. Reporting only: not investment advice, a
 * risk sign-off, settlement or accounting.
 */
import { PnlError } from "./pnl.js";

/** Fixed-point scale of every figure here: a value of 1_234n reads 1.234 (or 1.234 bps). */
export const RISK_RATIO_SCALE = 1_000n;

/** One period's return in integer basis points, or null when it is unknown. Never pass 0n for unknown. */
export type PeriodReturnBps = bigint | null;

export type RiskRatioInputCode =
  | "invalid-returns" | "invalid-return" | "invalid-options"
  | "invalid-target" | "invalid-risk-free" | "invalid-periods-per-year";

/**
 * Refused input. A PnlError, and `name` stays "PnlError" (the package's error family); `code` names
 * the broken rule, and `index` the offending period (null when the series or an option is wrong).
 */
export class RiskRatioInputError extends PnlError {
  constructor(public readonly code: RiskRatioInputCode, public readonly index: number | null, message: string) {
    super(message);
  }
}

/** Why a figure is not reported. It is never reported as 0 instead. */
export type NoRiskFigure =
  | {
    readonly purpose: "reporting-only";
    readonly status: "insufficient";
    readonly reason: "no-periods" | "single-period";
    readonly periods: 0 | 1;
  }
  | {
    readonly purpose: "reporting-only";
    readonly status: "unavailable";
    readonly reason: "unknown-return";
    readonly periods: number;
    /** Periods whose return is null; at least 1. */
    readonly unknownPeriods: number;
  };

export type MeanReturnResult =
  | NoRiskFigure
  | {
    readonly purpose: "reporting-only";
    readonly status: "observed";
    /** The mean return per period in bps, times `scale`, rounded down. */
    readonly value: bigint;
    readonly scale: typeof RISK_RATIO_SCALE;
    readonly rounding: "floor";
    readonly periods: number;
  };

export type StandardDeviationResult =
  | NoRiskFigure
  | {
    readonly purpose: "reporting-only";
    readonly status: "observed";
    /** The sample standard deviation in bps, times `scale`, rounded up; 0 only when every return is equal. */
    readonly value: bigint;
    readonly scale: typeof RISK_RATIO_SCALE;
    readonly rounding: "ceil";
    readonly periods: number;
  };

export type DownsideDeviationResult =
  | NoRiskFigure
  | {
    readonly purpose: "reporting-only";
    readonly status: "observed";
    /** The downside deviation in bps, times `scale`, rounded up; 0 only when no period is below the target. */
    readonly value: bigint;
    readonly scale: typeof RISK_RATIO_SCALE;
    readonly rounding: "ceil";
    readonly periods: number;
    readonly targetBps: bigint;
    /** Periods whose return is below the target; at or above it adds nothing. */
    readonly periodsBelowTarget: number;
  };

export type SharpeRatioResult =
  | NoRiskFigure
  | {
    readonly purpose: "reporting-only";
    readonly status: "observed";
    /** The Sharpe ratio times `scale`, rounded down: 1_234n is 1.234. */
    readonly value: bigint;
    readonly scale: typeof RISK_RATIO_SCALE;
    readonly rounding: "floor";
    readonly periods: number;
    /** The risk-free return per period in bps that was taken from the mean. */
    readonly riskFreeBps: bigint;
    /** The annualisation applied, or null for a per-period ratio. */
    readonly periodsPerYear: bigint | null;
  }
  | {
    readonly purpose: "reporting-only";
    readonly status: "undefined-ratio";
    /** Every return is equal, so the standard deviation is 0 and the ratio has no finite value. */
    readonly reason: "zero-deviation";
    readonly periods: number;
    readonly riskFreeBps: bigint;
    readonly periodsPerYear: bigint | null;
  };

export type SortinoRatioResult =
  | NoRiskFigure
  | {
    readonly purpose: "reporting-only";
    readonly status: "observed";
    /** The Sortino ratio times `scale`, rounded down: 1_234n is 1.234. */
    readonly value: bigint;
    readonly scale: typeof RISK_RATIO_SCALE;
    readonly rounding: "floor";
    readonly periods: number;
    /** The target return per period in bps, used by the mean and by the downside deviation. */
    readonly targetBps: bigint;
    /** The annualisation applied, or null for a per-period ratio. */
    readonly periodsPerYear: bigint | null;
  }
  | {
    readonly purpose: "reporting-only";
    readonly status: "undefined-ratio";
    /**
     * No period is below the target, so the downside deviation is 0 and the ratio has no finite value.
     * That is a property of these periods, not evidence that the series has no downside risk.
     */
    readonly reason: "no-downside";
    readonly periods: number;
    readonly targetBps: bigint;
    readonly periodsPerYear: bigint | null;
  };

export interface DownsideDeviationOptions {
  /** Target return per period in bps; 0n when absent. */
  readonly targetBps?: bigint;
}

export interface SharpeRatioOptions {
  /** Risk-free return per period in bps, taken from the mean; 0n when absent. */
  readonly riskFreeBps?: bigint;
  /** Periods per year, 1n or more: the ratio is multiplied by its square root. Absent or null: per period. */
  readonly periodsPerYear?: bigint | null;
}

export interface SortinoRatioOptions {
  /** Target return per period in bps, for the mean and the downside deviation; 0n when absent. */
  readonly targetBps?: bigint;
  /** Periods per year, 1n or more: the ratio is multiplied by its square root. Absent or null: per period. */
  readonly periodsPerYear?: bigint | null;
}

type OptionName = "targetBps" | "riskFreeBps" | "periodsPerYear";

interface RatioInputs {
  readonly targetBps: bigint;
  readonly riskFreeBps: bigint;
  readonly periodsPerYear: bigint | null;
}

interface Series {
  readonly periods: number;
  /** Every return that is not null, in input order. */
  readonly known: readonly bigint[];
  readonly unknownPeriods: number;
}

interface Sums {
  /** n, the number of periods. */
  readonly count: bigint;
  /** r_1 + ... + r_n. */
  readonly sum: bigint;
  /** n * (r_1^2 + ... + r_n^2) - sum^2, which is n times the sum of (r_i - mean)^2; never negative. */
  readonly squaredDeviationsTimesN: bigint;
}

const SCALE_SQUARED = RISK_RATIO_SCALE * RISK_RATIO_SCALE;
const DOWNSIDE_KEYS: readonly OptionName[] = ["targetBps"];
const SHARPE_KEYS: readonly OptionName[] = ["riskFreeBps", "periodsPerYear"];
const SORTINO_KEYS: readonly OptionName[] = ["targetBps", "periodsPerYear"];

/** Reads the array and each of its elements once, so a getter cannot answer the check and the maths differently. */
function inputReturns(returnsBps: unknown): Series {
  if (!Array.isArray(returnsBps)) {
    throw new RiskRatioInputError("invalid-returns", null, "period returns must be an array");
  }
  const periods = returnsBps.length;
  const known: bigint[] = [];
  let unknownPeriods = 0;
  for (let i = 0; i < periods; i++) {
    const value: unknown = returnsBps[i];
    if (value === null) {
      unknownPeriods++;
    } else if (typeof value === "bigint") {
      known.push(value);
    } else {
      throw new RiskRatioInputError("invalid-return", i,
        "period return " + i + " must be a bigint of basis points, or null when unknown");
    }
  }
  return { periods, known, unknownPeriods };
}

/**
 * Reads each option once and from own properties only, so a polluted Object.prototype cannot supply one.
 * A key the function does not take is refused: a misspelt or misplaced option (a target given to
 * sharpeRatio, say) never falls back to a default without a word.
 */
function inputOptions(options: unknown, allowed: readonly OptionName[], caller: string): RatioInputs {
  let target: unknown;
  let riskFree: unknown;
  let perYear: unknown;
  if (options !== undefined) {
    const prototype: unknown = typeof options === "object" && options !== null ? Object.getPrototypeOf(options) : undefined;
    if (prototype !== Object.prototype && prototype !== null) {
      throw new RiskRatioInputError("invalid-options", null, caller + " options must be a plain object");
    }
    const own = options as { readonly [key in OptionName]?: unknown };
    for (const key of Reflect.ownKeys(own)) {
      if (typeof key !== "string" || !allowed.includes(key as OptionName)) {
        throw new RiskRatioInputError("invalid-options", null,
          caller + " does not take the option " + String(key) + "; it takes " + allowed.join(" and "));
      }
    }
    if (Object.hasOwn(own, "targetBps")) target = own.targetBps;
    if (Object.hasOwn(own, "riskFreeBps")) riskFree = own.riskFreeBps;
    if (Object.hasOwn(own, "periodsPerYear")) perYear = own.periodsPerYear;
  }
  const targetBps = target === undefined ? 0n : target;
  if (typeof targetBps !== "bigint") {
    throw new RiskRatioInputError("invalid-target", null, "targetBps must be a bigint of basis points per period");
  }
  const riskFreeBps = riskFree === undefined ? 0n : riskFree;
  if (typeof riskFreeBps !== "bigint") {
    throw new RiskRatioInputError("invalid-risk-free", null, "riskFreeBps must be a bigint of basis points per period");
  }
  const periodsPerYear = perYear === undefined ? null : perYear;
  if (periodsPerYear !== null && (typeof periodsPerYear !== "bigint" || periodsPerYear < 1n)) {
    throw new RiskRatioInputError("invalid-periods-per-year", null,
      "periodsPerYear must be a bigint of 1 or more, or null for per-period ratios");
  }
  return { targetBps, riskFreeBps, periodsPerYear };
}

/** The reason no figure exists, or null when every figure can be computed. Too few periods comes first. */
function noFigure(series: Series): NoRiskFigure | null {
  if (series.periods === 0) return { purpose: "reporting-only", status: "insufficient", reason: "no-periods", periods: 0 };
  if (series.periods === 1) return { purpose: "reporting-only", status: "insufficient", reason: "single-period", periods: 1 };
  if (series.unknownPeriods > 0) {
    return {
      purpose: "reporting-only", status: "unavailable", reason: "unknown-return",
      periods: series.periods, unknownPeriods: series.unknownPeriods,
    };
  }
  return null;
}

function sums(known: readonly bigint[]): Sums {
  let count = 0n;
  let sum = 0n;
  let squares = 0n;
  for (const value of known) {
    count++;
    sum += value;
    squares += value * value;
  }
  return { count, sum, squaredDeviationsTimesN: count * squares - sum * sum };
}

/** Periods below the target, and the sum of (target - r_i)^2 over them. */
function shortfall(known: readonly bigint[], targetBps: bigint): { below: number; squares: bigint } {
  let below = 0;
  let squares = 0n;
  for (const value of known) {
    if (value < targetBps) {
      below++;
      squares += (targetBps - value) * (targetBps - value);
    }
  }
  return { below, squares };
}

/** floor(a / b) for b > 0; bigint division alone truncates toward zero. */
function floorDiv(a: bigint, b: bigint): bigint {
  const quotient = a / b;
  return a % b !== 0n && a < 0n ? quotient - 1n : quotient;
}

/** ceil(a / b) for b > 0. */
function ceilDiv(a: bigint, b: bigint): bigint {
  const quotient = a / b;
  return a % b !== 0n && a > 0n ? quotient + 1n : quotient;
}

/** floor(sqrt(value)) for value >= 0: Newton's method from a power of two above the root, all in bigint. */
function floorSqrt(value: bigint): bigint {
  if (value < 2n) return value;
  let halfBits = 0n;
  for (let rest = value; rest > 0n; rest >>= 2n) halfBits++;
  let root = 1n << halfBits;
  for (;;) {
    const next = (root + value / root) >> 1n;
    if (next >= root) return root;
    root = next;
  }
}

/** ceil(sqrt(value)) for value >= 0. */
function ceilSqrt(value: bigint): bigint {
  const root = floorSqrt(value);
  return root * root === value ? root : root + 1n;
}

/**
 * The ratio with the sign of `numerator` whose square is numerator^2 * factor / divisor, rounded down,
 * for factor >= 0 and divisor > 0. floor(sqrt(x)) is floor(sqrt(floor(x))) and ceil(sqrt(x)) is
 * ceil(sqrt(ceil(x))), so one integer square root gives the exact rounding.
 */
function flooredRatio(numerator: bigint, factor: bigint, divisor: bigint): bigint {
  const square = numerator * numerator * factor;
  return numerator < 0n ? -ceilSqrt(ceilDiv(square, divisor)) : floorSqrt(square / divisor);
}

/**
 * The mean return per period in bps, rounded down to thousandths of a bp. Fewer than two periods are
 * insufficient and any null period makes it unavailable. Throws RiskRatioInputError on bad input.
 */
export function meanReturn(returnsBps: readonly PeriodReturnBps[]): MeanReturnResult {
  const series = inputReturns(returnsBps);
  const missing = noFigure(series);
  if (missing !== null) return missing;
  const { count, sum } = sums(series.known);
  return {
    purpose: "reporting-only", status: "observed", value: floorDiv(sum * RISK_RATIO_SCALE, count),
    scale: RISK_RATIO_SCALE, rounding: "floor", periods: series.periods,
  };
}

/**
 * The sample standard deviation (n - 1 in the denominator), rounded up to thousandths of a bp. Equal
 * returns give exactly 0. Same states and refusals as meanReturn.
 */
export function sampleStandardDeviation(returnsBps: readonly PeriodReturnBps[]): StandardDeviationResult {
  const series = inputReturns(returnsBps);
  const missing = noFigure(series);
  if (missing !== null) return missing;
  const { count, squaredDeviationsTimesN } = sums(series.known);
  // s^2 = (squaredDeviationsTimesN / n) / (n - 1).
  return {
    purpose: "reporting-only", status: "observed",
    value: ceilSqrt(ceilDiv(SCALE_SQUARED * squaredDeviationsTimesN, count * (count - 1n))),
    scale: RISK_RATIO_SCALE, rounding: "ceil", periods: series.periods,
  };
}

/**
 * The downside deviation against `targetBps` (default 0n) over all n periods, rounded up to thousandths
 * of a basis point. It is exactly 0 when no period is below the target; periodsBelowTarget says how many were.
 * Same states and refusals as meanReturn; an option other than targetBps is refused too.
 */
export function downsideDeviation(
  returnsBps: readonly PeriodReturnBps[], options?: DownsideDeviationOptions,
): DownsideDeviationResult {
  const series = inputReturns(returnsBps);
  const { targetBps } = inputOptions(options, DOWNSIDE_KEYS, "downsideDeviation");
  const missing = noFigure(series);
  if (missing !== null) return missing;
  const { count } = sums(series.known);
  const { below, squares } = shortfall(series.known, targetBps);
  return {
    purpose: "reporting-only", status: "observed", value: ceilSqrt(ceilDiv(SCALE_SQUARED * squares, count)),
    scale: RISK_RATIO_SCALE, rounding: "ceil", periods: series.periods, targetBps, periodsBelowTarget: below,
  };
}

/**
 * The Sharpe ratio, (mean - riskFreeBps) / s, times sqrt(periodsPerYear) when given, rounded down to
 * thousandths. Equal returns give "undefined-ratio", never Infinity or NaN.
 * Same states and refusals as meanReturn; options other than riskFreeBps and periodsPerYear are refused.
 */
export function sharpeRatio(returnsBps: readonly PeriodReturnBps[], options?: SharpeRatioOptions): SharpeRatioResult {
  const series = inputReturns(returnsBps);
  const { riskFreeBps, periodsPerYear } = inputOptions(options, SHARPE_KEYS, "sharpeRatio");
  const missing = noFigure(series);
  if (missing !== null) return missing;
  const { count, sum, squaredDeviationsTimesN } = sums(series.known);
  if (squaredDeviationsTimesN === 0n) {
    return {
      purpose: "reporting-only", status: "undefined-ratio", reason: "zero-deviation",
      periods: series.periods, riskFreeBps, periodsPerYear,
    };
  }
  // (mean - f)^2 / s^2 = ((sum - n f) / n)^2 * n (n - 1) / squaredDeviationsTimesN
  //                    = (sum - n f)^2 * (n - 1) / (n * squaredDeviationsTimesN), times k when annualised.
  const value = flooredRatio(sum - count * riskFreeBps,
    SCALE_SQUARED * (periodsPerYear ?? 1n) * (count - 1n), count * squaredDeviationsTimesN);
  return {
    purpose: "reporting-only", status: "observed", value, scale: RISK_RATIO_SCALE, rounding: "floor",
    periods: series.periods, riskFreeBps, periodsPerYear,
  };
}

/**
 * The Sortino ratio, (mean - targetBps) / d, times sqrt(periodsPerYear) when given, rounded down to
 * thousandths. No period below the target gives "undefined-ratio", never Infinity or NaN.
 * Same states and refusals as meanReturn; options other than targetBps and periodsPerYear are refused.
 */
export function sortinoRatio(returnsBps: readonly PeriodReturnBps[], options?: SortinoRatioOptions): SortinoRatioResult {
  const series = inputReturns(returnsBps);
  const { targetBps, periodsPerYear } = inputOptions(options, SORTINO_KEYS, "sortinoRatio");
  const missing = noFigure(series);
  if (missing !== null) return missing;
  const { count, sum } = sums(series.known);
  const { squares } = shortfall(series.known, targetBps);
  if (squares === 0n) {
    return {
      purpose: "reporting-only", status: "undefined-ratio", reason: "no-downside",
      periods: series.periods, targetBps, periodsPerYear,
    };
  }
  // (mean - T)^2 / d^2 = ((sum - n T) / n)^2 * n / squares = (sum - n T)^2 / (n * squares), times k when annualised.
  const value = flooredRatio(sum - count * targetBps, SCALE_SQUARED * (periodsPerYear ?? 1n), count * squares);
  return {
    purpose: "reporting-only", status: "observed", value, scale: RISK_RATIO_SCALE, rounding: "floor",
    periods: series.periods, targetBps, periodsPerYear,
  };
}
