/**
 * Fees paid: a breakdown per fill, with totals per position and per period.
 *
 * Users should see what they paid in fees. Each fill states its own fee components and this module
 * adds them up in integer base units, never filling a gap. A component nobody observed stays unknown,
 * and every total it reaches is marked incomplete: an incomplete total carries only the known part as
 * `knownAmount` (a lower bound, since fees are not negative) and never an `amount`, so a partial sum
 * cannot be read as the whole fee.
 *
 * Components of one fill:
 * - network: the transaction's base (signature) fee, in lamports.
 * - priority: the transaction's priority fee (compute unit price times limit), in lamports.
 * - venue: the venue's trading fee this fill paid (LP, protocol and creator shares together), in the
 *   fill's own quote units. A venue fee charged in another asset is passed as unknown: nothing is
 *   converted here.
 * - bark: always 0 bps and 0. Bark charges no fee (owner zero-fee policy); the line is stated by
 *   policy, not observed, and no input can set it.
 *
 * Network and priority fees belong to a transaction, not to a fill. Fills that share a signature are
 * one transaction, whose fees are counted once; a known fee therefore needs the fill's signature.
 * Amounts are what the fill's wallet paid; a fee another account paid for it is the caller's to leave
 * out or state as unknown.
 *
 * Reporting only: not settlement, accounting, reconciliation or tax advice.
 */
import { PnlError, type Fill } from "./pnl.js";

/** One fee component of one fill, in integer base units. Unknown is never 0. */
export type FeeAmount =
  | { readonly status: "known"; readonly amount: bigint }
  | { readonly status: "unknown"; readonly reason: string };

/** The observed fees of one fill. */
export interface FillFees {
  /** The transaction's base fee in lamports; the same for every fill of that transaction. */
  readonly network: FeeAmount;
  /** The transaction's priority fee in lamports; the same for every fill of that transaction. */
  readonly priority: FeeAmount;
  /** This fill's venue trading fee, in the fill's quote units. */
  readonly venue: FeeAmount;
}

export interface FeeFill extends Fill {
  readonly fees: FillFees;
}

/** Bark's fee in basis points: zero, by owner policy. */
export const BARK_FEE_BPS = 0;

/** Bark's line in every breakdown and total. */
export interface BarkFee {
  readonly bps: typeof BARK_FEE_BPS;
  readonly amount: 0n;
}

export interface FillFeeBreakdown {
  readonly fillId: string;
  /** The fill's transaction, or null when the fill carries no signature. */
  readonly signature: string | null;
  /** Unix seconds. */
  readonly at: number;
  /** The venue fee's denomination; null mint means the fill's quote was not labelled. */
  readonly quoteMint: string | null;
  /** Null when not observed; the native SOL mint establishes 9. */
  readonly quoteDecimals: number | null;
  /** The whole transaction's fees, not a share of them. */
  readonly network: FeeAmount;
  readonly priority: FeeAmount;
  readonly venue: FeeAmount;
  readonly bark: BarkFee;
}

/**
 * A sum of one kind of fee. `unknown` counts the values that could not be added: transactions for
 * network and priority fees, fills for venue fees, both for a combined total.
 */
export type FeeTotal =
  | { readonly status: "complete"; readonly amount: bigint }
  | { readonly status: "incomplete"; readonly knownAmount: bigint; readonly unknown: number };

/** Venue fees of the fills quoted in one denomination. */
export interface VenueFeeTotal {
  readonly quoteMint: string | null;
  readonly quoteDecimals: number | null;
  readonly fillCount: number;
  readonly total: FeeTotal;
}

export interface FeeSummary {
  readonly fillCount: number;
  /** Distinct signatures, plus one for each fill without a signature. */
  readonly transactionCount: number;
  /** Lamports, each transaction once. */
  readonly network: FeeTotal;
  /** Lamports, each transaction once. */
  readonly priority: FeeTotal;
  /** One entry per quote denomination, ordered by mint (unlabelled first), then decimals. */
  readonly venue: readonly VenueFeeTotal[];
  readonly bark: BarkFee;
  /**
   * Every component together, in lamports, when every venue fee is quoted in native SOL. Null when a
   * venue fee is in another asset or an unlabelled one: there is then no single total.
   */
  readonly totalLamports: FeeTotal | null;
  /** True only when no fee value in scope is unknown. */
  readonly complete: boolean;
}

export interface PositionFees extends FeeSummary {
  readonly wallet: string;
  readonly mint: string;
  /** One line per fill of the position, in input order. */
  readonly breakdown: readonly FillFeeBreakdown[];
  /**
   * Transactions counted here that also hold this wallet's fills of another mint. Their network and
   * priority fees appear in each such position, so position totals can add up to more than the
   * wallet paid; a period total counts each transaction once.
   */
  readonly sharedTransactions: number;
}

/** Unix seconds, start included and end excluded. */
export interface FeeWindow {
  readonly start: number;
  readonly end: number;
}

export interface PeriodFees extends FeeSummary {
  readonly wallet: string;
  readonly start: number;
  readonly end: number;
}

// The same conservative rule as pnl.ts: only the wrapped native mint implies a precision, and an
// unlabelled quote is never promoted to SOL.
const NATIVE_SOL_MINT = "So11111111111111111111111111111111111111112";

function noBarkFee(): BarkFee {
  return { bps: BARK_FEE_BPS, amount: 0n };
}

function checkedAmount(value: unknown, component: string, id: string): FeeAmount {
  if (typeof value === "object" && value !== null) {
    const candidate = value as { status?: unknown; amount?: unknown; reason?: unknown };
    if (candidate.status === "known" && typeof candidate.amount === "bigint") {
      if (candidate.amount < 0n) {
        throw new PnlError("fill " + id + " has a negative " + component + " fee; a rebate is not a fee");
      }
      return { status: "known", amount: candidate.amount };
    }
    if (candidate.status === "unknown" && typeof candidate.reason === "string"
      && candidate.reason.trim().length > 0) {
      return { status: "unknown", reason: candidate.reason };
    }
  }
  throw new PnlError("fill " + id + " " + component
    + " fee must be known with a bigint amount, or unknown with a reason");
}

function signatureOf(fill: Fill): string | null {
  if (fill.signature === undefined || fill.signature === "") return null;
  if (typeof fill.signature !== "string") throw new PnlError("fill " + fill.id + " signature must be a string");
  return fill.signature;
}

/**
 * Checks one fill and returns its fee lines. Throws PnlError on a malformed fill or fee record, on an
 * unknown quote denomination, and on a known network or priority fee without a signature.
 */
export function fillFeeBreakdown(fill: FeeFill): FillFeeBreakdown {
  if (typeof fill !== "object" || fill === null) throw new PnlError("fill must be an object");
  const id = fill.id;
  if (typeof id !== "string" || id.length === 0) throw new PnlError("fill id must be a non-empty string");
  if (typeof fill.at !== "number" || !Number.isFinite(fill.at) || fill.at < 0) {
    throw new PnlError("fill " + id + " timestamp must be a finite nonnegative number");
  }
  const signature = signatureOf(fill);
  const quoteMint = fill.quoteMint ?? null;
  if (quoteMint !== null && (typeof quoteMint !== "string" || quoteMint.length === 0
    || quoteMint.trim() !== quoteMint)) {
    throw new PnlError("fill " + id + " quote mint must be a non-empty trimmed string");
  }
  if (quoteMint === "unknown") throw new PnlError("fill " + id + " has an unknown quote denomination");
  const quoteDecimals = fill.quoteDecimals ?? (quoteMint === NATIVE_SOL_MINT ? 9 : null);
  if (quoteDecimals !== null
    && (!Number.isInteger(quoteDecimals) || quoteDecimals < 0 || quoteDecimals > 255)) {
    throw new PnlError("fill " + id + " quote decimals must be an integer from 0 to 255");
  }
  if (quoteMint === NATIVE_SOL_MINT && quoteDecimals !== 9) {
    throw new PnlError("fill " + id + " is quoted in native SOL, which has 9 decimals");
  }
  const fees = fill.fees as unknown;
  if (typeof fees !== "object" || fees === null) throw new PnlError("fill " + id + " has no fee record");
  const stated = fees as { network?: unknown; priority?: unknown; venue?: unknown };
  const network = checkedAmount(stated.network, "network", id);
  const priority = checkedAmount(stated.priority, "priority", id);
  const venue = checkedAmount(stated.venue, "venue", id);
  if (signature === null && (network.status === "known" || priority.status === "known")) {
    throw new PnlError("fill " + id + " states a known transaction fee without a signature,"
      + " so its transaction cannot be counted once");
  }
  return { fillId: id, signature, at: fill.at, quoteMint, quoteDecimals, network, priority, venue, bark: noBarkFee() };
}

interface Tally {
  known: bigint;
  unknown: number;
}

function count(tally: Tally, value: FeeAmount): void {
  if (value.status === "known") tally.known += value.amount;
  else tally.unknown += 1;
}

function totalOf(tally: Tally): FeeTotal {
  return tally.unknown === 0
    ? { status: "complete", amount: tally.known }
    : { status: "incomplete", knownAmount: tally.known, unknown: tally.unknown };
}

/** One transaction's fee as stated by two of its fills: a known value wins; two known values must agree. */
function sameTransaction(current: FeeAmount, next: FeeAmount, component: string, signature: string): FeeAmount {
  if (current.status === "known" && next.status === "known" && current.amount !== next.amount) {
    throw new PnlError("transaction " + signature + " has conflicting " + component + " fees: "
      + current.amount + " and " + next.amount);
  }
  return current.status === "known" ? current : next;
}

function textOrder(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return a < b ? -1 : 1;
}

function decimalsOrder(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return a - b;
}

interface VenueGroup {
  quoteMint: string | null;
  quoteDecimals: number | null;
  fillCount: number;
  tally: Tally;
}

function summarize(lines: readonly FillFeeBreakdown[]): FeeSummary {
  const seenIds: Record<string, true | undefined> = Object.create(null);
  const bySignature: Record<string, { network: FeeAmount; priority: FeeAmount } | undefined> = Object.create(null);
  const byQuote: Record<string, VenueGroup | undefined> = Object.create(null);
  const network: Tally = { known: 0n, unknown: 0 };
  const priority: Tally = { known: 0n, unknown: 0 };
  let transactionCount = 0;

  for (const line of lines) {
    if (seenIds[line.fillId] === true) {
      throw new PnlError("fill " + line.fillId + " appears more than once; its fees would be counted twice");
    }
    seenIds[line.fillId] = true;

    if (line.signature === null) {
      // Only unknown transaction fees reach here (fillFeeBreakdown refuses known ones), so an
      // unsigned fill can add to the unknown count but never to a known sum.
      transactionCount += 1;
      count(network, line.network);
      count(priority, line.priority);
    } else {
      const transaction = bySignature[line.signature];
      if (transaction === undefined) {
        bySignature[line.signature] = { network: line.network, priority: line.priority };
      } else {
        transaction.network = sameTransaction(transaction.network, line.network, "network", line.signature);
        transaction.priority = sameTransaction(transaction.priority, line.priority, "priority", line.signature);
      }
    }

    // The precision is the text after the last "|", so no mint spelling can forge another group.
    const key = (line.quoteMint === null ? "absent" : "mint:" + line.quoteMint) + "|" + (line.quoteDecimals ?? "unobserved");
    let group = byQuote[key];
    if (group === undefined) {
      group = { quoteMint: line.quoteMint, quoteDecimals: line.quoteDecimals, fillCount: 0, tally: { known: 0n, unknown: 0 } };
      byQuote[key] = group;
    }
    group.fillCount += 1;
    count(group.tally, line.venue);
  }

  for (const signature of Object.keys(bySignature)) {
    const transaction = bySignature[signature]!;
    transactionCount += 1;
    count(network, transaction.network);
    count(priority, transaction.priority);
  }

  const groups = Object.keys(byQuote).map((key) => byQuote[key]!)
    .sort((a, b) => textOrder(a.quoteMint, b.quoteMint) || decimalsOrder(a.quoteDecimals, b.quoteDecimals));
  const venue = groups.map((group): VenueFeeTotal => ({
    quoteMint: group.quoteMint,
    quoteDecimals: group.quoteDecimals,
    fillCount: group.fillCount,
    total: totalOf(group.tally),
  }));

  let totalLamports: FeeTotal | null = null;
  if (groups.every((group) => group.quoteMint === NATIVE_SOL_MINT && group.quoteDecimals === 9)) {
    const all: Tally = { known: network.known + priority.known, unknown: network.unknown + priority.unknown };
    for (const group of groups) {
      all.known += group.tally.known;
      all.unknown += group.tally.unknown;
    }
    totalLamports = totalOf(all);
  }

  return {
    fillCount: lines.length,
    transactionCount,
    network: totalOf(network),
    priority: totalOf(priority),
    venue,
    bark: noBarkFee(),
    totalLamports,
    complete: network.unknown === 0 && priority.unknown === 0 && groups.every((group) => group.tally.unknown === 0),
  };
}

function walletFills(fills: readonly FeeFill[], wallet: string): FeeFill[] {
  if (!Array.isArray(fills)) throw new PnlError("fills must be an array");
  return fills.filter((fill) => {
    if (typeof fill !== "object" || fill === null) throw new PnlError("fill must be an object");
    return fill.wallet === wallet;
  });
}

/**
 * Fees of one wallet's position in one mint, over every fill given. Throws PnlError on a malformed
 * fill, a fill id that appears twice, or a transaction whose fills state different known fees.
 */
export function positionFees(fills: readonly FeeFill[], wallet: string, mint: string): PositionFees {
  const own = walletFills(fills, wallet);
  const breakdown = own.filter((fill) => fill.mint === mint).map(fillFeeBreakdown);
  const summary = summarize(breakdown);

  const sharedSeen: Record<string, boolean | undefined> = Object.create(null);
  for (const line of breakdown) if (line.signature !== null) sharedSeen[line.signature] = false;
  let sharedTransactions = 0;
  for (const fill of own) {
    if (fill.mint === mint) continue;
    const signature = signatureOf(fill);
    if (signature !== null && sharedSeen[signature] === false) {
      sharedSeen[signature] = true;
      sharedTransactions += 1;
    }
  }

  return { wallet, mint, ...summary, breakdown, sharedTransactions };
}

/**
 * Fees one wallet paid in a window, across all of its positions; each transaction counts once.
 * Every fill of the wallet is checked, inside the window or not, so a malformed fill is refused
 * rather than silently falling outside. Throws PnlError as positionFees does, and on a window that
 * is not finite or not increasing.
 */
export function periodFees(fills: readonly FeeFill[], wallet: string, window: FeeWindow): PeriodFees {
  if (typeof window !== "object" || window === null
    || typeof window.start !== "number" || typeof window.end !== "number"
    || !Number.isFinite(window.start) || !Number.isFinite(window.end) || window.start >= window.end) {
    throw new PnlError("fee window needs finite numbers, start < end (unix seconds)");
  }
  const { start, end } = window;
  const lines = walletFills(fills, wallet).map(fillFeeBreakdown).filter((line) => line.at >= start && line.at < end);
  return { wallet, start, end, ...summarize(lines) };
}
