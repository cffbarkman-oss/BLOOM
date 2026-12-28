/**
 * PnL and fee attribution audit for one wallet: realized and unrealized PnL and every fee total,
 * added up again level by level, with Bark's 0% fee checked on every line.
 *
 * The audit runs the package's own reports on the same fills and checks that they agree. It uses
 * fillFeeBreakdown per fill, positionFees, computePosition and valuePosition per mint, and
 * periodFees and portfolio for the whole wallet.
 *
 * - Bark: BARK_FEE_BPS must be 0, as must the Bark line of every fill, position and wallet total.
 *   A fill may also state the Bark fee observed on it (`fees.bark`, in its quote units).
 *   A known 0n confirms the zero. A known amount above 0n is a charged Bark fee, and a malformed
 *   statement is invalid: both are anomalies. A stated unknown is only a gap, since the zero is then
 *   policy and not an observation.
 * - Fees: the audit adds the per-fill lines up on its own, each transaction once and venue fees per
 *   quote denomination. It compares that recount with each position total and with the wallet total.
 *   Any difference is an unbalanced attribution. Position totals repeat the network and priority fees
 *   of a transaction that traded several mints, and `repeatedAcrossPositions` states that excess.
 * - PnL: portfolio's positions, realized sum, unrealized sum and unvalued mints must match
 *   computePosition and valuePosition per mint.
 *
 * Status: "anomaly" when any check fails. "no-fills" when the wallet has no fills, so nothing was
 * checked. "incomplete" when every check passes but some figure is unknown or provisional, such as
 * an unknown fee, an unpriced holding, an oversold sell, an unknown order or an unknown Bark
 * observation. Otherwise "reconciled".
 *
 * Units: PnL figures and venue fees are in the wallet's single quote denomination (`quote`). Network
 * and priority fees are in lamports. Indexed fills reflect venue fees when walletQuoteSize
 * supplies the amount paid or received. The grossQuote count from fillsFromEvents marks the gap.
 * This audit reconciles fee totals separately. It neither adjusts PnL nor proves venue fee coverage.
 *
 * The wallet total is periodFees over [0, Number.MAX_VALUE). A fill timed at exactly Number.MAX_VALUE
 * falls outside that window, and the audit then reports the wallet total as unbalanced.
 *
 * Bad input throws PnlError: a malformed fill, fee record or price, a duplicate fill id, conflicting
 * fees in one transaction, or fills in several quote denominations. Nothing is modified, and the
 * result depends on the input alone. Reporting only: a consistency check of Bark's own reports. It is
 * not settlement, accounting, an outside audit or tax advice.
 */
import {
  BARK_FEE_BPS, fillFeeBreakdown, periodFees, positionFees,
  type FeeAmount, type FeeFill, type FeeSummary, type FeeTotal, type FeeWindow, type FillFeeBreakdown,
  type FillFees, type VenueFeeTotal,
} from "./fee-breakdown.js";
import { computePosition, PnlError, portfolio, valuePosition, type Position } from "./pnl.js";

/** A fill as positionFees takes it, whose fee record may also state the Bark fee someone observed on it. */
export interface PnlFeeAttributionFill extends FeeFill {
  readonly fees: FillFees & {
    /** The Bark fee this fill paid, in its quote units, when someone observed it. Bark charges 0. */
    readonly bark?: FeeAmount;
  };
}

/** Quote units per base unit, as valuePosition takes a price. */
export interface PnlFeeAttributionPrice {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

export interface PnlFeeAttributionInput {
  /** Every fill to consider; fills of other wallets are ignored. */
  readonly fills: readonly PnlFeeAttributionFill[];
  readonly wallet: string;
  /** Prices by mint. A held mint without one is unvalued, never valued at 0. */
  readonly prices?: Readonly<Record<string, PnlFeeAttributionPrice>>;
}

export type PnlFeeAttributionStatus = "reconciled" | "incomplete" | "no-fills" | "anomaly";

export type PnlFeeAttributionAnomalyCode =
  /** BARK_FEE_BPS, or the Bark line of a report, is not 0 bps and 0. */
  | "bark-fee-policy"
  /** A fill states a known Bark fee above 0. */
  | "bark-fee-charged"
  /** A fill states a Bark fee that is neither known as a bigint of 0n or more nor unknown with a reason. */
  | "bark-fee-invalid"
  /** A position or wallet fee total differs from the recount of its per-fill lines. */
  | "fee-attribution-unbalanced"
  /** The portfolio differs from its positions. */
  | "pnl-unbalanced";

export interface PnlFeeAttributionAnomaly {
  readonly code: PnlFeeAttributionAnomalyCode;
  /** The fill id or mint it concerns; null for the wallet as a whole. */
  readonly subject: string | null;
  readonly detail: string;
}

export type PnlFeeAttributionGapCode = "fee-unknown" | "unvalued" | "oversold" | "order-unknown" | "bark-fee-unknown";

/** A figure that the checks could not confirm in full. */
export interface PnlFeeAttributionGap {
  readonly code: PnlFeeAttributionGapCode;
  /** The mint, or for bark-fee-unknown the fill id. */
  readonly subject: string;
}

/** Fee totals as positionFees and periodFees report them. */
export interface PnlFeeAttributionFees {
  /** Distinct signatures, plus one for each fill without a signature. */
  readonly transactionCount: number;
  /** Lamports. */
  readonly network: FeeTotal;
  /** Lamports. */
  readonly priority: FeeTotal;
  /** Quote units, one entry per denomination. */
  readonly venue: readonly VenueFeeTotal[];
  /** In lamports when every venue fee is quoted in native SOL, else null. */
  readonly totalLamports: FeeTotal | null;
  readonly complete: boolean;
}

export type PnlPositionValuation =
  | { readonly status: "valued"; readonly marketValue: bigint; readonly unrealizedPnl: bigint }
  /** Base is held but no price was given, and the holding is never valued at 0. */
  | { readonly status: "unvalued" }
  /** Nothing is held, so there is no unrealized PnL to value. */
  | { readonly status: "closed" };

export interface PnlFeeAttributionPosition {
  readonly mint: string;
  readonly fillCount: number;
  readonly baseHeld: bigint;
  readonly costBasis: bigint;
  readonly realizedPnl: bigint;
  readonly valuation: PnlPositionValuation;
  readonly oversold: boolean;
  readonly orderUnknown: boolean;
  readonly fees: PnlFeeAttributionFees;
  /** Transactions of this position that also traded another mint of the same wallet. */
  readonly sharedTransactions: number;
}

export type PnlUnrealizedTotal =
  | { readonly status: "complete"; readonly amount: bigint }
  /** Only the valued positions are summed; the unvalued ones could add a gain or a loss. */
  | { readonly status: "incomplete"; readonly valuedAmount: bigint; readonly unvalued: number };

/** How Bark's 0% fee was confirmed. */
export interface PnlBarkFeeCheck {
  /** BARK_FEE_BPS as read at run time. */
  readonly bps: number;
  /** The Bark line of the wallet total. */
  readonly amount: bigint;
  /** Fills with no Bark observation, whose zero is policy. */
  readonly notStated: number;
  readonly statedZero: number;
  readonly statedUnknown: number;
  readonly statedCharged: number;
  /** Sum of the charged amounts, in the wallet's quote units. */
  readonly chargedAmount: bigint;
  readonly statedInvalid: number;
}

/** What the position totals count more than once: their sum less the wallet total. */
export interface PnlRepeatedFees {
  readonly transactions: number;
  readonly network: FeeTotal;
  readonly priority: FeeTotal;
}

export interface PnlFeeAttributionSummary {
  readonly purpose: "reporting-only";
  readonly wallet: string;
  readonly status: PnlFeeAttributionStatus;
  /** In check order: Bark, then fee attribution, then PnL. */
  readonly anomalies: readonly PnlFeeAttributionAnomaly[];
  /** Positions in mint order, then Bark observations in fill order. */
  readonly gaps: readonly PnlFeeAttributionGap[];
  readonly fillCount: number;
  /** The quote denomination of every PnL and venue figure, or null when there are no fills. */
  readonly quote: { readonly mint: string | null; readonly decimals: number | null } | null;
  readonly bark: PnlBarkFeeCheck;
  /** One per mint, in the same order as portfolio's positions. */
  readonly positions: readonly PnlFeeAttributionPosition[];
  readonly realizedPnl: bigint;
  readonly unrealizedPnl: PnlUnrealizedTotal;
  readonly unvalued: readonly string[];
  /** The wallet total, each transaction once. */
  readonly fees: PnlFeeAttributionFees;
  readonly repeatedAcrossPositions: PnlRepeatedFees;
}

// Every finite timestamp below the largest double; see the module note for the one left out.
const FULL_WINDOW: FeeWindow = { start: 0, end: Number.MAX_VALUE };

// The same conservative rule as fee-breakdown.ts: only the wrapped native mint is SOL.
const NATIVE_SOL_MINT = "So11111111111111111111111111111111111111112";

interface Tally {
  known: bigint;
  unknown: number;
}

function add(tally: Tally, value: FeeAmount): void {
  if (value.status === "known") tally.known += value.amount;
  else tally.unknown += 1;
}

function totalOf(tally: Tally): FeeTotal {
  return tally.unknown === 0
    ? { status: "complete", amount: tally.known }
    : { status: "incomplete", knownAmount: tally.known, unknown: tally.unknown };
}

function knownPart(total: FeeTotal): bigint {
  return total.status === "complete" ? total.amount : total.knownAmount;
}

function unknownPart(total: FeeTotal): number {
  return total.status === "complete" ? 0 : total.unknown;
}

function sameTotal(a: FeeTotal | null, b: FeeTotal | null): boolean {
  if (a === null || b === null) return a === b;
  return a.status === b.status && knownPart(a) === knownPart(b) && unknownPart(a) === unknownPart(b);
}

function sameVenue(a: readonly VenueFeeTotal[], b: readonly VenueFeeTotal[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((group, i) => group.quoteMint === b[i]!.quoteMint && group.quoteDecimals === b[i]!.quoteDecimals
    && group.fillCount === b[i]!.fillCount && sameTotal(group.total, b[i]!.total));
}

/** A total recounted from per-fill lines, independently of fee-breakdown's own sums. */
interface Recount extends PnlFeeAttributionFees {
  readonly fillCount: number;
}

interface QuoteGroup {
  readonly quoteMint: string | null;
  readonly quoteDecimals: number | null;
  fillCount: number;
  readonly tally: Tally;
}

/** One transaction's fee, from two of its lines. A known value wins, and two known values must agree. */
function agreed(first: FeeAmount, next: FeeAmount, component: string, signature: string): FeeAmount {
  if (first.status === "known" && next.status === "known" && first.amount !== next.amount) {
    throw new PnlError("transaction " + signature + " states two different " + component + " fees");
  }
  return first.status === "known" ? first : next;
}

function nullFirst<T extends string | number>(a: T | null, b: T | null): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return a < b ? -1 : 1;
}

function recount(lines: readonly FillFeeBreakdown[]): Recount {
  const network: Tally = { known: 0n, unknown: 0 };
  const priority: Tally = { known: 0n, unknown: 0 };
  const bySignature: Record<string, { network: FeeAmount; priority: FeeAmount } | undefined> = Object.create(null);
  const byQuote: Record<string, QuoteGroup | undefined> = Object.create(null);
  let transactionCount = 0;
  for (const line of lines) {
    if (line.signature === null) {
      // A fill without a signature is a transaction of its own.
      transactionCount += 1;
      add(network, line.network);
      add(priority, line.priority);
    } else {
      const seen = bySignature[line.signature];
      if (seen === undefined) {
        transactionCount += 1;
        bySignature[line.signature] = { network: line.network, priority: line.priority };
      } else {
        seen.network = agreed(seen.network, line.network, "network", line.signature);
        seen.priority = agreed(seen.priority, line.priority, "priority", line.signature);
      }
    }
    // The precision follows the last "|", so no mint spelling can forge another group.
    const key = (line.quoteMint === null ? "absent" : "mint:" + line.quoteMint) + "|" + (line.quoteDecimals ?? "unobserved");
    let group = byQuote[key];
    if (group === undefined) {
      group = { quoteMint: line.quoteMint, quoteDecimals: line.quoteDecimals, fillCount: 0, tally: { known: 0n, unknown: 0 } };
      byQuote[key] = group;
    }
    group.fillCount += 1;
    add(group.tally, line.venue);
  }
  for (const signature of Object.keys(bySignature)) {
    add(network, bySignature[signature]!.network);
    add(priority, bySignature[signature]!.priority);
  }
  const groups = Object.keys(byQuote).map((key) => byQuote[key]!)
    .sort((a, b) => nullFirst(a.quoteMint, b.quoteMint) || nullFirst(a.quoteDecimals, b.quoteDecimals));
  let totalLamports: FeeTotal | null = null;
  if (groups.every((group) => group.quoteMint === NATIVE_SOL_MINT && group.quoteDecimals === 9)) {
    const sum: Tally = { known: network.known + priority.known, unknown: network.unknown + priority.unknown };
    for (const group of groups) {
      sum.known += group.tally.known;
      sum.unknown += group.tally.unknown;
    }
    totalLamports = totalOf(sum);
  }
  return {
    fillCount: lines.length,
    transactionCount,
    network: totalOf(network),
    priority: totalOf(priority),
    venue: groups.map((group) => ({
      quoteMint: group.quoteMint, quoteDecimals: group.quoteDecimals, fillCount: group.fillCount, total: totalOf(group.tally),
    })),
    totalLamports,
    complete: network.unknown === 0 && priority.unknown === 0 && groups.every((group) => group.tally.unknown === 0),
  };
}

/** The first field where a reported fee total differs from the recount, or null when none does. */
function feeMismatch(reported: FeeSummary, counted: Recount): string | null {
  if (reported.fillCount !== counted.fillCount) return "fillCount";
  if (reported.transactionCount !== counted.transactionCount) return "transactionCount";
  if (!sameTotal(reported.network, counted.network)) return "network";
  if (!sameTotal(reported.priority, counted.priority)) return "priority";
  if (!sameVenue(reported.venue, counted.venue)) return "venue";
  if (!sameTotal(reported.totalLamports, counted.totalLamports)) return "totalLamports";
  if (reported.complete !== counted.complete) return "complete";
  return null;
}

function feesOf(summary: FeeSummary): PnlFeeAttributionFees {
  return {
    transactionCount: summary.transactionCount,
    network: summary.network,
    priority: summary.priority,
    venue: summary.venue,
    totalLamports: summary.totalLamports,
    complete: summary.complete,
  };
}

/** True only for a Bark line of exactly 0 bps and amount 0n. Anything else fails, a missing line included. */
function barkIsZero(line: unknown): boolean {
  if (typeof line !== "object" || line === null) return false;
  const { bps, amount } = line as { bps?: unknown; amount?: unknown };
  return bps === 0 && amount === 0n;
}

type StatedBark =
  | { readonly kind: "absent" }
  | { readonly kind: "known"; readonly amount: bigint }
  | { readonly kind: "unknown" }
  | { readonly kind: "invalid" };

/** Reads the fill's own Bark observation once. fillFeeBreakdown has already checked the fee record. */
function statedBark(fill: PnlFeeAttributionFill): StatedBark {
  const value: unknown = (fill.fees as { bark?: unknown }).bark;
  if (value === undefined) return { kind: "absent" };
  if (typeof value === "object" && value !== null) {
    const { status, amount, reason } = value as { status?: unknown; amount?: unknown; reason?: unknown };
    if (status === "known" && typeof amount === "bigint" && amount >= 0n) return { kind: "known", amount };
    if (status === "unknown" && typeof reason === "string" && reason.trim().length > 0) return { kind: "unknown" };
  }
  return { kind: "invalid" };
}

/** Copies the prices of the wallet's mints from own properties only, so that no inherited key reads as a price. */
function checkedPrices(prices: unknown, mints: readonly string[]): Record<string, PnlFeeAttributionPrice> {
  const copy: Record<string, PnlFeeAttributionPrice> = Object.create(null);
  if (prices === undefined) return copy;
  if (typeof prices !== "object" || prices === null || Array.isArray(prices)) {
    throw new PnlError("prices must be an object keyed by mint");
  }
  for (const mint of mints) {
    if (!Object.hasOwn(prices, mint)) continue;
    const price: unknown = (prices as Record<string, unknown>)[mint];
    if (price === undefined) continue;
    const { numerator, denominator } = (typeof price === "object" && price !== null ? price : {}) as
      { numerator?: unknown; denominator?: unknown };
    if (typeof numerator !== "bigint" || typeof denominator !== "bigint" || numerator < 0n || denominator <= 0n) {
      throw new PnlError("price of " + mint + " needs a bigint numerator of 0n or more and a positive bigint denominator");
    }
    copy[mint] = { numerator, denominator };
  }
  return copy;
}

function samePosition(a: Position, b: Position): boolean {
  return a.mint === b.mint && a.wallet === b.wallet && a.baseHeld === b.baseHeld && a.costBasis === b.costBasis
    && a.realizedPnl === b.realizedPnl && a.averageCost === b.averageCost && a.oversold === b.oversold
    && a.orderUnknown === b.orderUnknown;
}

/** The repeated part of one fee kind: the positions' sum less the wallet total. */
function repeatedTotal(positions: readonly FeeTotal[], wallet: FeeTotal): FeeTotal {
  let known = -knownPart(wallet);
  let unknown = -unknownPart(wallet);
  for (const total of positions) {
    known += knownPart(total);
    unknown += unknownPart(total);
  }
  return unknown === 0 ? { status: "complete", amount: known } : { status: "incomplete", knownAmount: known, unknown };
}

/**
 * Reconciles one wallet's PnL and fee reports with each other and checks Bark's 0% fee on every
 * reported line. Throws PnlError on bad input. See the module note for the checks and the statuses.
 */
export function summarizePnlFeeAttribution(input: PnlFeeAttributionInput): PnlFeeAttributionSummary {
  if (typeof input !== "object" || input === null) throw new PnlError("audit input must be an object");
  const { fills, wallet, prices } = input;
  if (typeof wallet !== "string" || wallet.length === 0) throw new PnlError("audit wallet must be a non-empty string");
  if (!Array.isArray(fills)) throw new PnlError("fills must be an array");
  // One copy, so that every report below reads the same fills.
  const all: PnlFeeAttributionFill[] = fills.slice();
  const own: PnlFeeAttributionFill[] = [];
  for (const fill of all) {
    if (typeof fill !== "object" || fill === null) throw new PnlError("fill must be an object");
    if (fill.wallet !== wallet) continue;
    if (typeof fill.mint !== "string" || fill.mint.length === 0) {
      throw new PnlError("fill " + fill.id + " mint must be a non-empty string");
    }
    own.push(fill);
  }
  const lines = own.map((fill) => fillFeeBreakdown(fill));
  const linesByMint: Record<string, FillFeeBreakdown[] | undefined> = Object.create(null);
  lines.forEach((line, i) => (linesByMint[own[i]!.mint] ??= []).push(line));
  const mints = Object.keys(linesByMint).sort();
  const priced = checkedPrices(prices, mints);

  // The package's own reports over the same fills. A refusal from any of them propagates.
  const positionReports = mints.map((mint) => positionFees(all, wallet, mint));
  const walletReport = periodFees(all, wallet, FULL_WINDOW);
  const pnl = portfolio(all, wallet, priced);
  const pnlPositions = mints.map((mint) => computePosition(all, wallet, mint));

  const anomalies: PnlFeeAttributionAnomaly[] = [];
  const flag = (code: PnlFeeAttributionAnomalyCode, subject: string | null, detail: string): void => {
    anomalies.push({ code, subject, detail });
  };

  // Bark checks: the policy constant, then every report's Bark line, and last each fill's own observation.
  const policyBps: number = BARK_FEE_BPS;
  if (policyBps !== 0) flag("bark-fee-policy", null, "BARK_FEE_BPS is " + policyBps + ", not 0");
  for (const line of lines) {
    if (!barkIsZero(line.bark)) flag("bark-fee-policy", line.fillId, "fill breakdown has a Bark line other than 0");
  }
  positionReports.forEach((report, i) => {
    if (!barkIsZero(report.bark)) flag("bark-fee-policy", mints[i]!, "position total has a Bark line other than 0");
  });
  if (!barkIsZero(walletReport.bark)) flag("bark-fee-policy", null, "wallet total has a Bark line other than 0");
  let notStated = 0;
  let statedZero = 0;
  let statedUnknown = 0;
  let statedCharged = 0;
  let chargedAmount = 0n;
  let statedInvalid = 0;
  const barkGaps: PnlFeeAttributionGap[] = [];
  for (const fill of own) {
    const stated = statedBark(fill);
    if (stated.kind === "absent") {
      notStated += 1;
    } else if (stated.kind === "unknown") {
      statedUnknown += 1;
      barkGaps.push({ code: "bark-fee-unknown", subject: fill.id });
    } else if (stated.kind === "invalid") {
      statedInvalid += 1;
      flag("bark-fee-invalid", fill.id, "stated Bark fee is malformed");
    } else if (stated.amount === 0n) {
      statedZero += 1;
    } else {
      statedCharged += 1;
      chargedAmount += stated.amount;
      flag("bark-fee-charged", fill.id, "fill states a Bark fee of " + stated.amount + "; Bark charges 0");
    }
  }

  // Fee attribution: each position total and the wallet total against the recount of their per-fill lines.
  // signatureMint maps each signature to its mint, or to "" once another mint shares it.
  // Mints are never "", so that marker cannot collide.
  const signatureMint: Record<string, string | undefined> = Object.create(null);
  lines.forEach((line, i) => {
    if (line.signature === null) return;
    const seen = signatureMint[line.signature];
    signatureMint[line.signature] = seen === undefined || seen === own[i]!.mint ? own[i]!.mint : "";
  });
  positionReports.forEach((report, i) => {
    const mint = mints[i]!;
    const mintLines = linesByMint[mint]!;
    if (report.breakdown.length !== mintLines.length
      || report.breakdown.some((line, k) => line.fillId !== mintLines[k]!.fillId)) {
      flag("fee-attribution-unbalanced", mint, "position breakdown does not list its fills in input order");
    }
    const field = feeMismatch(report, recount(mintLines));
    if (field !== null) flag("fee-attribution-unbalanced", mint, "position fee total differs from its fills on " + field);
    const counted: Record<string, true | undefined> = Object.create(null);
    let shared = 0;
    for (const line of mintLines) {
      if (line.signature === null || counted[line.signature] === true) continue;
      counted[line.signature] = true;
      if (signatureMint[line.signature] === "") shared += 1;
    }
    if (report.sharedTransactions !== shared) {
      flag("fee-attribution-unbalanced", mint, "position counts " + report.sharedTransactions
        + " shared transactions, its fills give " + shared);
    }
  });
  const walletField = feeMismatch(walletReport, recount(lines));
  if (walletField !== null) flag("fee-attribution-unbalanced", null, "wallet fee total differs from its fills on " + walletField);
  let positionTransactions = 0;
  for (const report of positionReports) positionTransactions += report.transactionCount;
  const repeatedAcrossPositions: PnlRepeatedFees = {
    transactions: positionTransactions - walletReport.transactionCount,
    network: repeatedTotal(positionReports.map((report) => report.network), walletReport.network),
    priority: repeatedTotal(positionReports.map((report) => report.priority), walletReport.priority),
  };
  if (repeatedAcrossPositions.transactions < 0
    || [repeatedAcrossPositions.network, repeatedAcrossPositions.priority]
      .some((total) => knownPart(total) < 0n || unknownPart(total) < 0)) {
    flag("fee-attribution-unbalanced", null, "position totals count less than the wallet total");
  }

  // PnL: portfolio against computePosition and valuePosition, mint by mint.
  let realized = 0n;
  let valued = 0n;
  const unvalued: string[] = [];
  const positionGaps: PnlFeeAttributionGap[] = [];
  const positions = pnlPositions.map((position, i): PnlFeeAttributionPosition => {
    const mint = mints[i]!;
    const report = positionReports[i]!;
    const listed = pnl.positions[i];
    if (listed === undefined || !samePosition(listed, position)) {
      flag("pnl-unbalanced", mint, "portfolio position differs from computePosition");
    }
    realized += position.realizedPnl;
    const price = priced[mint];
    let valuation: PnlPositionValuation;
    if (position.baseHeld === 0n) {
      valuation = { status: "closed" };
    } else if (price === undefined) {
      valuation = { status: "unvalued" };
      unvalued.push(mint);
    } else {
      const { marketValue, unrealizedPnl } = valuePosition(position, price);
      valued += unrealizedPnl;
      valuation = { status: "valued", marketValue, unrealizedPnl };
    }
    if (!report.complete) positionGaps.push({ code: "fee-unknown", subject: mint });
    if (valuation.status === "unvalued") positionGaps.push({ code: "unvalued", subject: mint });
    if (position.oversold) positionGaps.push({ code: "oversold", subject: mint });
    if (position.orderUnknown) positionGaps.push({ code: "order-unknown", subject: mint });
    return {
      mint,
      fillCount: report.fillCount,
      baseHeld: position.baseHeld,
      costBasis: position.costBasis,
      realizedPnl: position.realizedPnl,
      valuation,
      oversold: position.oversold,
      orderUnknown: position.orderUnknown,
      fees: feesOf(report),
      sharedTransactions: report.sharedTransactions,
    };
  });
  if (pnl.positions.length !== pnlPositions.length) {
    flag("pnl-unbalanced", null, "portfolio lists " + pnl.positions.length + " positions, the fills give " + pnlPositions.length);
  }
  if (pnl.realizedPnl !== realized) flag("pnl-unbalanced", null, "portfolio realized PnL differs from its positions");
  if (pnl.unrealizedPnl !== valued) flag("pnl-unbalanced", null, "portfolio unrealized PnL differs from its positions");
  if (pnl.unvalued.length !== unvalued.length || pnl.unvalued.some((mint, i) => mint !== unvalued[i])) {
    flag("pnl-unbalanced", null, "portfolio unvalued mints differ from its positions");
  }

  const gaps = [...positionGaps, ...barkGaps];
  const status: PnlFeeAttributionStatus = anomalies.length > 0 ? "anomaly"
    : lines.length === 0 ? "no-fills"
      : gaps.length > 0 ? "incomplete"
        : "reconciled";
  return {
    purpose: "reporting-only",
    wallet,
    status,
    anomalies,
    gaps,
    fillCount: lines.length,
    quote: lines.length === 0 ? null : { mint: lines[0]!.quoteMint, decimals: lines[0]!.quoteDecimals },
    bark: {
      bps: policyBps, amount: walletReport.bark.amount,
      notStated, statedZero, statedUnknown, statedCharged, chargedAmount, statedInvalid,
    },
    positions,
    realizedPnl: pnl.realizedPnl,
    unrealizedPnl: pnl.unvalued.length === 0
      ? { status: "complete", amount: pnl.unrealizedPnl }
      : { status: "incomplete", valuedAmount: pnl.unrealizedPnl, unvalued: pnl.unvalued.length },
    unvalued: pnl.unvalued,
    fees: feesOf(walletReport),
    repeatedAcrossPositions,
  };
}
