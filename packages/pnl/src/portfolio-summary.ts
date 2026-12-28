/**
 * Portfolio risk snapshot: equity drawdowns, realized PnL per period and transaction fees in one
 * deterministic record for dashboards and for API responses.
 *
 * It composes the package's own reports and adds nothing but exact bigint sums, counts and
 * selections; no floating point is used and the output depends on the input alone.
 *
 * - Drawdown: drawdownStats(equity), unchanged, and its DrawdownInputError propagates as thrown.
 *   Fewer than two equity points can show no drawdown at all, so the snapshot says
 *   maxDrawdownBps: null and episodeCount: 0 there, never a 0% figure.
 * - Realized PnL: the sum of periodReport.periods, a window from the first period's start to the
 *   last period's end. Realized PnL before or after that window is not included. The report's
 *   oversold, orderUnknown and timestampConflict flags carry over, so provisional figures stay marked.
 * - Fees: the snapshot leaves venue fees to the supplied realized PnL. Indexed walletQuoteSize
 *   amounts include them. Gross fills lack that adjustment (see grossQuote in docs/pnl.md).
 *   This period report alone cannot establish venue fee coverage. Network and priority fees are
 *   paid in lamports, outside the trade amounts themselves; the net subtracts them only when the fee
 *   summary shows every fill quoted in native SOL with 9 decimals, the unit realized PnL is then in.
 *   A complete zero needs no unit. With no fee summary the fees are unavailable, never 0.
 *
 * The fee summary should be positionFees of the position's fills inside the report window. Its wallet
 * and mint, when present, must match the period report's. A breakdown line timed outside the window is
 * refused, because realized PnL there is not counted. A summary without a breakdown is taken as the
 * caller's own statement of scope. A periodFees total spans every mint of the wallet, so it is refused
 * rather than charged to one position. A transaction that also traded another mint is counted whole
 * here (see PositionFees.sharedTransactions), which can only lower the net.
 *
 * Bad input throws: DrawdownInputError for the equity series, PortfolioRiskInputError for the rest,
 * both PnlErrors. Every input is checked before a result is returned, and nothing is modified.
 * Reporting only: not settlement, accounting, risk sign-off or advice.
 */
import { PnlError } from "./pnl.js";
import { drawdownStats, type DrawdownEpisode, type DrawdownReport, type EquityPoint } from "./drawdown.js";
import type { FeeSummary, FeeTotal } from "./fee-breakdown.js";
import { MAX_PNL_PERIODS, type PnlPeriodReport, type PnlPeriodUnit } from "./period.js";

export interface PortfolioRiskInput {
  /** Account equity over time; see drawdownStats for the rules. */
  readonly equity: readonly EquityPoint[];
  /** One position's realized PnL per period, as realizedPnlByPeriod returns it. */
  readonly periodReport: PnlPeriodReport;
  /** The same position's fees; omit it when they are not available. */
  readonly feeSummary?: FeeSummary;
}

export type PortfolioRiskInputCode =
  | "invalid-input" | "invalid-period-report" | "invalid-period" | "unbalanced-period-report"
  | "invalid-fee-summary" | "fee-scope-mismatch";

/**
 * Refused input other than the equity series. A PnlError whose `name` stays "PnlError"; `code` names
 * the broken rule and `index` is the offending period, or null when the whole value is wrong.
 */
export class PortfolioRiskInputError extends PnlError {
  constructor(public readonly code: PortfolioRiskInputCode, public readonly index: number | null, message: string) {
    super(message);
  }
}

export interface PortfolioDrawdownSummary {
  /** The status from drawdownStats; fewer than two points are "insufficient", never a zero drawdown. */
  readonly status: DrawdownReport["status"];
  /** Equity points given. */
  readonly points: number;
  /** Every drawdown, oldest first; empty unless the status is "drawdown". */
  readonly episodes: readonly DrawdownEpisode[];
  readonly episodeCount: number;
  /** Drawdowns that were back at their peak by the last point. */
  readonly recoveredCount: number;
  /** The last drawdown when equity had not recovered from it by the last point, else null. */
  readonly openDrawdown: DrawdownEpisode | null;
  /** Largest drawdown amount in equity minor units: 0n with no drawdown, null when insufficient. */
  readonly maxDrawdownAmount: bigint | null;
  /**
   * Largest drawdown as a share of its peak, in bps rounded up (drawdownStats' maxRelativeDrawdown).
   * It can be a different drawdown from the largest amount. 0n with no drawdown; null when the series
   * is insufficient or a drawdown's peak was 0 or less, and maxDrawdownBpsUnavailable then says which.
   */
  readonly maxDrawdownBps: bigint | null;
  readonly maxDrawdownBpsUnavailable: "insufficient" | "peak-not-positive" | null;
  /** Longest drawdown, peak to recovery (a lower bound if still open): 0 with none, null when insufficient. */
  readonly longestDrawdownMs: number | null;
}

/** One period picked out of the report. */
export interface PnlPeriodResult {
  readonly label: string;
  /** Unix seconds, inclusive. */
  readonly start: number;
  /** Unix seconds, exclusive. */
  readonly end: number;
  readonly realizedPnl: bigint;
}

export interface PortfolioRealizedSummary {
  readonly unit: PnlPeriodUnit;
  readonly timeZone: string;
  /** Unix seconds: the first period's start, inclusive. */
  readonly windowStart: number;
  /** Unix seconds: the last period's end, exclusive. */
  readonly windowEnd: number;
  readonly periodCount: number;
  /** Sum of the periods' realized PnL in the position's quote units; grossProfit + grossLoss. */
  readonly total: bigint;
  /** Sum of the profitable periods. */
  readonly grossProfit: bigint;
  /** Sum of the losing periods: 0n or below. */
  readonly grossLoss: bigint;
  readonly profitablePeriods: number;
  readonly losingPeriods: number;
  /** Periods at exactly 0n, periods without fills included. */
  readonly flatPeriods: number;
  /** The most profitable period, the earliest one on a tie; null when no period was profitable. */
  readonly bestPeriod: PnlPeriodResult | null;
  /** The worst losing period, the earliest on a tie; null when no period lost. */
  readonly worstPeriod: PnlPeriodResult | null;
  /** Periods the report marks oversold. */
  readonly oversoldPeriods: number;
  /** The report's own flags, for the position's whole history. */
  readonly oversold: boolean;
  readonly orderUnknown: boolean;
  readonly timestampConflict: boolean;
  /** Any flag above, or an oversold period: the figures are then incomplete or provisional. */
  readonly provisional: boolean;
}

/**
 * Realized PnL of the window less the network and priority fees, in the position's quote units; those
 * are lamports whenever a fee above 0 was subtracted.
 */
export type NetRealizedAfterFees =
  | { readonly status: "complete"; readonly amount: bigint }
  /** Some fee values are unknown; fees are never negative, so the net is at most this. */
  | { readonly status: "incomplete"; readonly atMost: bigint; readonly unknown: number }
  | { readonly status: "unavailable"; readonly reason: "fees-not-provided" | "quote-not-lamports" };

export interface PortfolioRiskSnapshot {
  readonly purpose: "reporting-only";
  readonly drawdown: PortfolioDrawdownSummary;
  readonly realized: PortfolioRealizedSummary;
  /** False when no fee summary was given: every fee figure is unavailable then, and never 0. */
  readonly feesAvailable: boolean;
  /** Network plus priority fees from the fee summary, in lamports; null when no summary was given. */
  readonly transactionFeesLamports: FeeTotal | null;
  /** Calculation policy only. The snapshot makes no separate venue fee deduction.
   * Check grossQuote at extraction before claiming full venue fee coverage. */
  readonly venueFeeTreatment: "inside-realized-pnl";
  readonly netRealizedAfterFees: NetRealizedAfterFees;
}

// The same conservative rule as in pnl.ts and fee-breakdown.ts: only the wrapped native mint is SOL.
const NATIVE_SOL_MINT = "So11111111111111111111111111111111111111112";

interface CheckedPeriod {
  readonly label: string;
  readonly start: number;
  readonly end: number;
  readonly realizedPnl: bigint;
  readonly oversold: boolean;
}

interface CheckedReport {
  readonly wallet: string;
  readonly mint: string;
  readonly timeZone: string;
  readonly unit: PnlPeriodUnit;
  readonly periods: readonly CheckedPeriod[];
  readonly oversold: boolean;
  readonly orderUnknown: boolean;
  readonly timestampConflict: boolean;
}

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function reportError(message: string): PortfolioRiskInputError {
  return new PortfolioRiskInputError("invalid-period-report", null, "period report " + message);
}

/** Reads each field once, so that a getter cannot answer the check and the sums differently. */
function checkedPeriods(value: unknown): CheckedPeriod[] {
  if (!Array.isArray(value)) throw reportError("periods must be an array");
  const count = value.length;
  if (count === 0 || count > MAX_PNL_PERIODS) {
    throw reportError("must list from 1 to " + MAX_PNL_PERIODS + " periods");
  }
  const periods: CheckedPeriod[] = [];
  for (let i = 0; i < count; i++) {
    const item: unknown = value[i];
    if (typeof item !== "object" || item === null) {
      throw new PortfolioRiskInputError("invalid-period", i, "period " + i + " must be an object");
    }
    const { label, start, end, realizedPnl, oversold } =
      item as { label?: unknown; start?: unknown; end?: unknown; realizedPnl?: unknown; oversold?: unknown };
    if (typeof label !== "string" || !isTime(start) || !isTime(end) || end < start
      || typeof realizedPnl !== "bigint" || typeof oversold !== "boolean") {
      throw new PortfolioRiskInputError("invalid-period", i, "period " + i
        + " needs a string label, a Unix-second start <= end, a bigint realizedPnl and a boolean oversold");
    }
    if (i > 0 && start !== periods[i - 1]!.end) {
      throw new PortfolioRiskInputError("invalid-period", i,
        "period " + i + " does not start where period " + (i - 1) + " ends");
    }
    periods.push({ label, start, end, realizedPnl, oversold });
  }
  return periods;
}

function checkedReport(value: unknown): CheckedReport {
  if (typeof value !== "object" || value === null) throw reportError("must be an object");
  const {
    wallet, mint, timeZone, unit, periods, realizedBefore, realizedAfter, realizedPnl,
    oversold, orderUnknown, timestampConflict,
  } = value as Record<keyof PnlPeriodReport, unknown>;
  if (typeof wallet !== "string" || typeof mint !== "string" || typeof timeZone !== "string") {
    throw reportError("needs string wallet, mint and timeZone");
  }
  if (unit !== "day" && unit !== "week" && unit !== "month") throw reportError("unit must be day, week or month");
  if (typeof realizedBefore !== "bigint" || typeof realizedAfter !== "bigint" || typeof realizedPnl !== "bigint") {
    throw reportError("needs bigint realizedBefore, realizedAfter and realizedPnl");
  }
  if (typeof oversold !== "boolean" || typeof orderUnknown !== "boolean" || typeof timestampConflict !== "boolean") {
    throw reportError("needs boolean oversold, orderUnknown and timestampConflict");
  }
  const checked = checkedPeriods(periods);
  let sum = realizedBefore + realizedAfter;
  for (const period of checked) sum += period.realizedPnl;
  if (sum !== realizedPnl) {
    // realizedPnlByPeriod guarantees this identity; a report that breaks it was altered or mis-built.
    throw new PortfolioRiskInputError("unbalanced-period-report", null,
      "period report does not balance: realizedBefore + periods + realizedAfter differs from realizedPnl");
  }
  return { wallet, mint, timeZone, unit, periods: checked, oversold, orderUnknown, timestampConflict };
}

function feeError(message: string): PortfolioRiskInputError {
  return new PortfolioRiskInputError("invalid-fee-summary", null, "fee summary " + message);
}

function checkedFeeTotal(value: unknown, component: string): FeeTotal {
  if (typeof value === "object" && value !== null) {
    const { status, amount, knownAmount, unknown } =
      value as { status?: unknown; amount?: unknown; knownAmount?: unknown; unknown?: unknown };
    if (status === "complete" && typeof amount === "bigint" && amount >= 0n) return { status, amount };
    if (status === "incomplete" && typeof knownAmount === "bigint" && knownAmount >= 0n
      && typeof unknown === "number" && Number.isSafeInteger(unknown) && unknown > 0) {
      return { status, knownAmount, unknown };
    }
  }
  throw feeError(component + " total must be complete with an amount of 0n or more,"
    + " or incomplete with a known amount of 0n or more and an unknown count above 0");
}

interface CheckedFees {
  /** Network plus priority, in lamports. */
  readonly transaction: FeeTotal;
  /** Every fill of the summary is quoted in native SOL with 9 decimals, and there is at least one. */
  readonly quotedInLamports: boolean;
}

function checkedFees(value: unknown, report: CheckedReport): CheckedFees {
  if (typeof value !== "object" || value === null) {
    throw feeError("must be an object; omit it when fees are not available");
  }
  const { network, priority, venue, wallet, mint, start, end, breakdown } = value as {
    network?: unknown; priority?: unknown; venue?: unknown;
    wallet?: unknown; mint?: unknown; start?: unknown; end?: unknown; breakdown?: unknown;
  };
  if (wallet !== undefined && wallet !== report.wallet) {
    throw new PortfolioRiskInputError("fee-scope-mismatch", null, "fee summary belongs to another wallet");
  }
  if (mint !== undefined && mint !== report.mint) {
    throw new PortfolioRiskInputError("fee-scope-mismatch", null, "fee summary belongs to another mint");
  }
  if (start !== undefined || end !== undefined) {
    throw new PortfolioRiskInputError("fee-scope-mismatch", null, "a periodFees total covers every mint of"
      + " the wallet, not this position; pass positionFees of the position's fills");
  }
  const networkTotal = checkedFeeTotal(network, "network");
  const priorityTotal = checkedFeeTotal(priority, "priority");
  if (!Array.isArray(venue)) throw feeError("venue must be an array");
  let quotedInLamports = venue.length > 0;
  for (const group of venue as unknown[]) {
    if (typeof group !== "object" || group === null) throw feeError("venue entries must be objects");
    const { quoteMint, quoteDecimals } = group as { quoteMint?: unknown; quoteDecimals?: unknown };
    if (quoteMint !== NATIVE_SOL_MINT || quoteDecimals !== 9) quotedInLamports = false;
  }
  if (breakdown !== undefined) checkFeeWindow(breakdown, report);
  return { transaction: combinedTotal(networkTotal, priorityTotal), quotedInLamports };
}

/**
 * Realized PnL covers only the report window, so a positionFees line outside it would charge fees
 * of trades the window does not count. Each line's time is read once.
 */
function checkFeeWindow(breakdown: unknown, report: CheckedReport): void {
  if (!Array.isArray(breakdown)) throw feeError("breakdown must be an array when present");
  const windowStart = report.periods[0]!.start;
  const windowEnd = report.periods[report.periods.length - 1]!.end;
  for (const line of breakdown as unknown[]) {
    if (typeof line !== "object" || line === null) throw feeError("breakdown lines must be objects");
    const { at } = line as { at?: unknown };
    if (typeof at !== "number" || !Number.isFinite(at)) throw feeError("breakdown lines need a finite at");
    if (at < windowStart || at >= windowEnd) {
      throw new PortfolioRiskInputError("fee-scope-mismatch", null, "fee summary has fills outside the period"
        + " report's window; pass positionFees of only the window's fills");
    }
  }
}

/** Adds two totals of one unit: the unknown counts add up, and the known part stays a lower bound. */
function combinedTotal(a: FeeTotal, b: FeeTotal): FeeTotal {
  const known = (a.status === "complete" ? a.amount : a.knownAmount)
    + (b.status === "complete" ? b.amount : b.knownAmount);
  const unknown = (a.status === "complete" ? 0 : a.unknown) + (b.status === "complete" ? 0 : b.unknown);
  return unknown === 0
    ? { status: "complete", amount: known }
    : { status: "incomplete", knownAmount: known, unknown };
}

function summarizeDrawdown(report: DrawdownReport): PortfolioDrawdownSummary {
  if (report.status === "insufficient") {
    return {
      status: report.status, points: report.points, episodes: [], episodeCount: 0, recoveredCount: 0,
      openDrawdown: null, maxDrawdownAmount: null, maxDrawdownBps: null,
      maxDrawdownBpsUnavailable: "insufficient", longestDrawdownMs: null,
    };
  }
  if (report.status === "no-drawdown") {
    // At least two points and none below the running peak: the drawdown is observed as exactly 0.
    return {
      status: report.status, points: report.points, episodes: [], episodeCount: 0, recoveredCount: 0,
      openDrawdown: null, maxDrawdownAmount: 0n, maxDrawdownBps: 0n,
      maxDrawdownBpsUnavailable: null, longestDrawdownMs: 0,
    };
  }
  let recoveredCount = 0;
  for (const episode of report.episodes) if (episode.recovery.status === "recovered") recoveredCount++;
  const last = report.episodes[report.episodes.length - 1]!;
  const relative = report.maxRelativeDrawdown;
  const bps = relative.status === "observed" && relative.episode.bps.status === "observed"
    ? relative.episode.bps.value : null;
  return {
    status: report.status, points: report.points, episodes: report.episodes,
    episodeCount: report.episodes.length, recoveredCount,
    openDrawdown: last.recovery.status === "not-recovered" ? last : null,
    maxDrawdownAmount: report.maxDrawdown.amount, maxDrawdownBps: bps,
    maxDrawdownBpsUnavailable: bps === null ? "peak-not-positive" : null,
    longestDrawdownMs: report.longestDrawdown.durationMs,
  };
}

function periodResult(period: CheckedPeriod): PnlPeriodResult {
  return { label: period.label, start: period.start, end: period.end, realizedPnl: period.realizedPnl };
}

function summarizeRealized(report: CheckedReport): PortfolioRealizedSummary {
  let total = 0n;
  let grossProfit = 0n;
  let grossLoss = 0n;
  let profitablePeriods = 0;
  let losingPeriods = 0;
  let flatPeriods = 0;
  let oversoldPeriods = 0;
  let best: CheckedPeriod | null = null;
  let worst: CheckedPeriod | null = null;
  for (const period of report.periods) {
    const value = period.realizedPnl;
    total += value;
    // Strict comparisons keep the earliest period on a tie.
    if (value > 0n) {
      profitablePeriods++;
      grossProfit += value;
      if (best === null || value > best.realizedPnl) best = period;
    } else if (value < 0n) {
      losingPeriods++;
      grossLoss += value;
      if (worst === null || value < worst.realizedPnl) worst = period;
    } else {
      flatPeriods++;
    }
    if (period.oversold) oversoldPeriods++;
  }
  const first = report.periods[0]!;
  const last = report.periods[report.periods.length - 1]!;
  return {
    unit: report.unit, timeZone: report.timeZone, windowStart: first.start, windowEnd: last.end,
    periodCount: report.periods.length, total, grossProfit, grossLoss,
    profitablePeriods, losingPeriods, flatPeriods,
    bestPeriod: best === null ? null : periodResult(best),
    worstPeriod: worst === null ? null : periodResult(worst),
    oversoldPeriods, oversold: report.oversold, orderUnknown: report.orderUnknown,
    timestampConflict: report.timestampConflict,
    provisional: report.oversold || report.orderUnknown || report.timestampConflict || oversoldPeriods > 0,
  };
}

function computeNetAfterFees(realized: bigint, fees: CheckedFees | null): NetRealizedAfterFees {
  if (fees === null) return { status: "unavailable", reason: "fees-not-provided" };
  const { transaction } = fees;
  // Subtracting zero is right in any unit, so a complete zero fee needs no denomination evidence.
  if (transaction.status === "complete" && transaction.amount === 0n) return { status: "complete", amount: realized };
  if (!fees.quotedInLamports) return { status: "unavailable", reason: "quote-not-lamports" };
  return transaction.status === "complete"
    ? { status: "complete", amount: realized - transaction.amount }
    : { status: "incomplete", atMost: realized - transaction.knownAmount, unknown: transaction.unknown };
}

/**
 * One snapshot of an equity curve's drawdowns, a position's realized PnL per period and its
 * transaction fees; see the module comment for what each figure means and what is refused.
 */
export function computePortfolioRiskSnapshot(input: PortfolioRiskInput): PortfolioRiskSnapshot {
  if (typeof input !== "object" || input === null) {
    throw new PortfolioRiskInputError("invalid-input", null, "input must be an object");
  }
  const { equity, periodReport, feeSummary } =
    input as { equity?: unknown; periodReport?: unknown; feeSummary?: unknown };
  const drawdown = summarizeDrawdown(drawdownStats(equity as readonly EquityPoint[]));
  const report = checkedReport(periodReport);
  const fees = feeSummary === undefined ? null : checkedFees(feeSummary, report);
  const realized = summarizeRealized(report);
  return {
    purpose: "reporting-only",
    drawdown,
    realized,
    feesAvailable: fees !== null,
    transactionFeesLamports: fees === null ? null : fees.transaction,
    venueFeeTreatment: "inside-realized-pnl",
    netRealizedAfterFees: computeNetAfterFees(realized.total, fees),
  };
}
