/**
 * PnL card reconciliation: checks that the figures behind a PnL card view agree with each other and
 * with the fills they come from, to the last integer unit.
 *
 * A card view of one wallet combines four separately computed reports: positionFees for each mint it
 * traded, periodFees for one window, drawdownStats for its equity series and renderPnlCard for its
 * portfolio. They are often computed at different times, so one can be stale or altered while the
 * others are right. This helper re-derives every figure from the source inputs and lists each
 * disagreement as an issue instead of trusting any one report.
 *
 * Checks, all in exact integer and bigint maths:
 * - Per fill: a position's breakdown is fillFeeBreakdown of the wallet's fills of that mint, in input
 *   order, with Bark at 0 bps and 0.
 * - Position: each total conserves its own lines. Network and priority fees count each transaction
 *   once (a known value wins, and unknown is never 0); venue fees add per quote denomination;
 *   totalLamports exists only when every venue fee is in native SOL. These sums are written here
 *   independently of fee-breakdown.ts, so they check its arithmetic as well as the caller's copy.
 * - Period: the same conservation over the wallet's lines inside the window, across all of its mints.
 *   Over the same fills, the positions' venue fees add up to the period's exactly. A transaction that
 *   traded two mints counts in both positions but once in the period, so their network and priority
 *   fees can add up to more than the period's, never less.
 * - Coverage: exactly one fee position and one card position for each mint the wallet traded.
 * - Drawdown: the report equals drawdownStats(equity) field for field, and it keeps every bound on
 *   its own: amount = peak - trough, trough below the peak and after it, bps = ceil(amount * 10,000 /
 *   peak) only for a positive peak, recovery at or above the peak after the trough, only the last
 *   drawdown open, drawdowns in time order without overlap, and the largest, longest and
 *   largest-ratio selections earliest on a tie. A trough at or above its peak, or times running
 *   backwards, is an inversion.
 * - Card: two renders of its portfolio are identical and equal the SVG shown; each card position is
 *   computePosition of the fills; realized PnL is their exact sum; unvalued mints are held mints,
 *   each named once; and the wallet's fills share the one quote denomination a card can show.
 *
 * Not checked: the card's unrealized figure. It depends on prices that this helper is never given.
 *
 * Refused input throws, as the source functions do. A PnlError covers malformed fills, a repeated
 * fill id, one transaction stating two different known fees, a bad window, and a card or position
 * list of the wrong type. A DrawdownInputError covers a bad equity series. The renderer throws its
 * own errors for card text or sizes it cannot print. A report that merely disagrees never throws:
 * it becomes an issue. "consistent" means no disagreement was found. It does not mean the fees are
 * complete (see feesComplete) or that there was no drawdown.
 *
 * Reporting only: an internal consistency check, not settlement, accounting reconciliation, risk
 * sign-off or advice.
 */
import { PnlError, computePosition, type Fill, type Portfolio, type Position } from "./pnl.js";
import {
  BARK_FEE_BPS, fillFeeBreakdown,
  type FeeAmount, type FeeFill, type FeeSummary, type FeeTotal, type FeeWindow, type FillFeeBreakdown,
  type PeriodFees, type PositionFees, type VenueFeeTotal,
} from "./fee-breakdown.js";
import { drawdownStats, type DrawdownReport, type EquityPoint } from "./drawdown.js";
import { renderPnlCard, type PnlCardOptions } from "./card.js";

/** What the card view showed, as rendered. */
export interface PnlCardView {
  readonly portfolio: Portfolio;
  /** The options the SVG was rendered with; when omitted, the renderer's defaults apply. */
  readonly options?: PnlCardOptions;
  readonly svg: string;
}

export interface PnlCardMetricsInput {
  readonly wallet: string;
  /** Every fill the figures come from. Other wallets' fills are ignored, as positionFees does. */
  readonly fills: readonly FeeFill[];
  /** The window of the period fee total. */
  readonly window: FeeWindow;
  /** positionFees(fills, wallet, mint) for each mint the wallet traded, given in any order. */
  readonly positions: readonly PositionFees[];
  /** periodFees(fills, wallet, window). */
  readonly period: PeriodFees;
  /** The equity series behind the drawdown figures. */
  readonly equity: readonly EquityPoint[];
  /** drawdownStats(equity), as shown. */
  readonly drawdown: DrawdownReport;
  readonly card: PnlCardView;
}

export type PnlCardIssueCode =
  /** A report is for another wallet, mint or window. */
  | "scope-mismatch"
  /** A mint the wallet traded has no report. */
  | "position-missing"
  /** A report names a mint the wallet did not trade, or names none. */
  | "position-unexpected"
  /** Two reports for one mint, so its figures would show twice. */
  | "position-duplicate"
  /** A position's per-fill lines differ from fillFeeBreakdown of the fills. */
  | "breakdown-mismatch"
  /** A position or period figure does not conserve its per-fill lines. */
  | "fee-total-mismatch"
  /** The drawdown report differs from drawdownStats(equity). */
  | "drawdown-mismatch"
  /** A trough at or above its peak, or drawdown times that run backwards. */
  | "drawdown-inversion"
  /** A drawdown figure that its own peak, trough and times do not give. */
  | "drawdown-bound"
  /** A card position differs from computePosition of the fills. */
  | "card-position-mismatch"
  /** A card total that its positions or fills do not give. */
  | "card-total-mismatch"
  /** The SVG shown is not renderPnlCard of the portfolio and options. */
  | "card-render-mismatch"
  /** Two renders of the same portfolio and options differ. */
  | "card-nondeterministic";

export interface PnlCardIssue {
  readonly code: PnlCardIssueCode;
  /** "fee position <mint>", "fee position #<n>", "period", "drawdown", "card" or "card position <mint>". */
  readonly subject: string;
  /** The field or path that disagrees, e.g. "network", "breakdown[1].venue" or "svg line 6". */
  readonly field: string;
  /** The re-derived value, printed deterministically (bigints end in "n"). */
  readonly expected: string;
  readonly actual: string;
}

export interface PnlCardReconciliation {
  readonly purpose: "reporting-only";
  /** "consistent" only when there is no issue. It never states that every fee is known. */
  readonly status: "consistent" | "inconsistent";
  readonly wallet: string;
  /** The wallet's fills, all checked, inside the window or not. */
  readonly fillCount: number;
  /** The mints the wallet traded, sorted. Each needs one fee position and one card position. */
  readonly mints: readonly string[];
  /** True only when every fee in every position and in the period is known. */
  readonly feesComplete: boolean;
  /** drawdownStats(equity).status, re-derived: "insufficient" is never a zero drawdown. */
  readonly drawdownStatus: DrawdownReport["status"];
  /** Every disagreement, in check order: fee positions, period, drawdown, card. */
  readonly issues: readonly PnlCardIssue[];
}

const NATIVE_SOL_MINT = "So11111111111111111111111111111111111111112";
const BPS = 10_000n;
// Deeper than any report here; a cyclic claimed value stops at this depth as a mismatch.
const MAX_DEPTH = 8;
// An issue's text shows this many items of a list, then counts the rest.
const SHOWN_ITEMS = 6;

type CodeFor = (topField: string) => PnlCardIssueCode;

interface WalletLine {
  readonly mint: string;
  readonly line: FillFeeBreakdown;
}

interface Sum {
  known: bigint;
  unknown: number;
}

interface TransactionFees {
  network: FeeAmount;
  priority: FeeAmount;
}

interface VenueGroup {
  readonly quoteMint: string | null;
  readonly quoteDecimals: number | null;
  fillCount: number;
  readonly sum: Sum;
}

interface EpisodeFigures {
  readonly peakAtMs: number;
  readonly peakEquity: bigint;
  readonly troughAtMs: number;
  readonly troughEquity: bigint;
  readonly amount: bigint;
  readonly bps: unknown;
  readonly declineMs: number;
  readonly durationMs: number;
  readonly recovery: Readonly<Record<string, unknown>>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

/** Exact equality of plain data, key order aside. `expected` leads the walk, which MAX_DEPTH bounds. */
function sameData(expected: unknown, actual: unknown, depth = 0): boolean {
  if (depth > MAX_DEPTH) return false;
  if (typeof expected !== "object" || expected === null) return expected === actual;
  if (typeof actual !== "object" || actual === null) return false;
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) return false;
    for (let i = 0; i < expected.length; i++) {
      if (!sameData(expected[i], actual[i], depth + 1)) return false;
    }
    return true;
  }
  if (Array.isArray(actual)) return false;
  const want = expected as Readonly<Record<string, unknown>>;
  const got = actual as Readonly<Record<string, unknown>>;
  const keys = Object.keys(want);
  if (Object.keys(got).length !== keys.length) return false;
  for (const key of keys) {
    if (!hasOwn(got, key) || !sameData(want[key], got[key], depth + 1)) return false;
  }
  return true;
}

/** A short, deterministic text of a value for an issue; it never calls a value's own toString. */
function describe(value: unknown, depth = 0): string {
  if (typeof value === "bigint") return value.toString() + "n";
  if (typeof value === "string") return "\"" + value + "\"";
  if (typeof value === "number" || typeof value === "boolean" || value === null || value === undefined) {
    return String(value);
  }
  if (typeof value !== "object") return typeof value;
  if (depth >= 4) return Array.isArray(value) ? "[...]" : "{...}";
  if (Array.isArray(value)) {
    const shown = value.slice(0, SHOWN_ITEMS).map((item) => describe(item, depth + 1));
    if (value.length > SHOWN_ITEMS) shown.push("... " + (value.length - SHOWN_ITEMS) + " more");
    return "[" + shown.join(", ") + "]";
  }
  const fields = value as Readonly<Record<string, unknown>>;
  return "{" + Object.keys(fields).map((key) => key + ": " + describe(fields[key], depth + 1)).join(", ") + "}";
}

function note(
  out: PnlCardIssue[], code: PnlCardIssueCode, subject: string, field: string, expected: string, actual: string,
): void {
  out.push({ code, subject, field, expected, actual });
}

/**
 * Compares a claimed report with the re-derived one, one issue per differing field. List fields are
 * compared item by item, and items that are records field by field, so the issue names the exact line.
 */
function diffRecord(
  out: PnlCardIssue[], subject: string, path: string, top: string | null, want: object, got: unknown,
  codeFor: CodeFor,
): void {
  if (!isRecord(got)) {
    note(out, codeFor(top ?? ""), subject, path === "" ? "(report)" : path,
      path === "" ? "an object" : describe(want), describe(got));
    return;
  }
  const fields = want as Readonly<Record<string, unknown>>;
  for (const key of Object.keys(fields)) {
    const field = path === "" ? key : path + "." + key;
    const owner = top ?? key;
    const expected = fields[key];
    if (!hasOwn(got, key)) {
      note(out, codeFor(owner), subject, field, describe(expected), "absent");
      continue;
    }
    const actual = got[key];
    if (Array.isArray(expected)) diffList(out, subject, field, owner, expected, actual, codeFor);
    else if (!sameData(expected, actual)) note(out, codeFor(owner), subject, field, describe(expected), describe(actual));
  }
  for (const key of Object.keys(got)) {
    if (!hasOwn(fields, key)) {
      note(out, codeFor(top ?? key), subject, path === "" ? key : path + "." + key, "absent", describe(got[key]));
    }
  }
}

function diffList(
  out: PnlCardIssue[], subject: string, field: string, owner: string, want: readonly unknown[], got: unknown,
  codeFor: CodeFor,
): void {
  if (!Array.isArray(got)) {
    note(out, codeFor(owner), subject, field, describe(want), describe(got));
    return;
  }
  if (got.length !== want.length) {
    note(out, codeFor(owner), subject, field + ".length", String(want.length), String(got.length));
  }
  const common = Math.min(want.length, got.length);
  for (let i = 0; i < common; i++) {
    const item = want[i];
    const path = field + "[" + i + "]";
    if (isRecord(item)) diffRecord(out, subject, path, owner, item, got[i], codeFor);
    else if (!sameData(item, got[i])) note(out, codeFor(owner), subject, path, describe(item), describe(got[i]));
  }
}

// ---- Fees: per fill, per position, per period ----

/** Two fills of one transaction may leave a fee unknown, but two known values must agree. */
function mergeKnown(current: FeeAmount, next: FeeAmount, component: string, signature: string): FeeAmount {
  if (current.status === "known" && next.status === "known" && current.amount !== next.amount) {
    throw new PnlError("transaction " + signature + " states two different known " + component + " fees: "
      + current.amount + " and " + next.amount);
  }
  return current.status === "known" ? current : next;
}

/**
 * The wallet's fills as fee lines, in input order. Every wallet fill is checked, as periodFees does.
 * A fill id may appear once per wallet, and a transaction's known fees must agree across all its
 * fills.
 */
function walletFeeLines(fills: unknown, wallet: string): WalletLine[] {
  if (!Array.isArray(fills)) throw new PnlError("fills must be an array");
  const lines: WalletLine[] = [];
  const seenIds: Record<string, true | undefined> = Object.create(null);
  const bySignature: Record<string, TransactionFees | undefined> = Object.create(null);
  for (const fill of fills as readonly unknown[]) {
    if (typeof fill !== "object" || fill === null) throw new PnlError("fill must be an object");
    const { wallet: owner, mint } = fill as { wallet?: unknown; mint?: unknown };
    if (owner !== wallet) continue;
    const line = fillFeeBreakdown(fill as FeeFill);
    if (typeof mint !== "string" || mint.length === 0) {
      throw new PnlError("fill " + line.fillId + " mint must be a non-empty string");
    }
    if (seenIds[line.fillId] === true) {
      throw new PnlError("fill " + line.fillId + " appears more than once; its fees would be counted twice");
    }
    seenIds[line.fillId] = true;
    if (line.signature !== null) {
      const seen = bySignature[line.signature];
      if (seen === undefined) {
        bySignature[line.signature] = { network: line.network, priority: line.priority };
      } else {
        seen.network = mergeKnown(seen.network, line.network, "network", line.signature);
        seen.priority = mergeKnown(seen.priority, line.priority, "priority", line.signature);
      }
    }
    lines.push({ mint, line });
  }
  return lines;
}

function add(sum: Sum, fee: FeeAmount): void {
  if (fee.status === "known") sum.known += fee.amount;
  else sum.unknown += 1;
}

function feeTotal(sum: Sum): FeeTotal {
  return sum.unknown === 0
    ? { status: "complete", amount: sum.known }
    : { status: "incomplete", knownAmount: sum.known, unknown: sum.unknown };
}

function nullFirst<T>(a: T | null, b: T | null, order: (x: T, y: T) => number): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return order(a, b);
}

function compareQuote(a: VenueGroup, b: VenueGroup): number {
  return nullFirst(a.quoteMint, b.quoteMint, (x, y) => (x < y ? -1 : x > y ? 1 : 0))
    || nullFirst(a.quoteDecimals, b.quoteDecimals, (x, y) => x - y);
}

/** Venue fee groups of the lines, one per quote denomination, in report order. */
function venueGroups(lines: readonly FillFeeBreakdown[]): VenueGroup[] {
  const groups: VenueGroup[] = [];
  for (const line of lines) {
    let group = groups.find((candidate) =>
      candidate.quoteMint === line.quoteMint && candidate.quoteDecimals === line.quoteDecimals);
    if (group === undefined) {
      group = {
        quoteMint: line.quoteMint, quoteDecimals: line.quoteDecimals, fillCount: 0, sum: { known: 0n, unknown: 0 },
      };
      groups.push(group);
    }
    group.fillCount += 1;
    add(group.sum, line.venue);
  }
  return groups.sort(compareQuote);
}

/**
 * The fee summary the lines conserve, derived here, independently of fee-breakdown.ts. Each
 * transaction is one signature, or one unsigned line, and a known value stated by any of its lines in
 * scope wins.
 */
function conservedSummary(lines: readonly FillFeeBreakdown[]): FeeSummary {
  const network: Sum = { known: 0n, unknown: 0 };
  const priority: Sum = { known: 0n, unknown: 0 };
  const signed: Record<string, TransactionFees | undefined> = Object.create(null);
  let transactionCount = 0;
  for (const line of lines) {
    if (line.signature === null) {
      transactionCount += 1;
      add(network, line.network);
      add(priority, line.priority);
      continue;
    }
    const seen = signed[line.signature];
    if (seen === undefined) {
      transactionCount += 1;
      signed[line.signature] = { network: line.network, priority: line.priority };
    } else {
      // The wallet-wide check already refused two different known values.
      if (seen.network.status === "unknown") seen.network = line.network;
      if (seen.priority.status === "unknown") seen.priority = line.priority;
    }
  }
  for (const signature of Object.keys(signed)) {
    add(network, signed[signature]!.network);
    add(priority, signed[signature]!.priority);
  }
  const groups = venueGroups(lines);
  const venue = groups.map((group): VenueFeeTotal => ({
    quoteMint: group.quoteMint,
    quoteDecimals: group.quoteDecimals,
    fillCount: group.fillCount,
    total: feeTotal(group.sum),
  }));
  let totalLamports: FeeTotal | null = null;
  if (groups.every((group) => group.quoteMint === NATIVE_SOL_MINT && group.quoteDecimals === 9)) {
    const all: Sum = { known: network.known + priority.known, unknown: network.unknown + priority.unknown };
    for (const group of groups) {
      all.known += group.sum.known;
      all.unknown += group.sum.unknown;
    }
    totalLamports = feeTotal(all);
  }
  return {
    fillCount: lines.length,
    transactionCount,
    network: feeTotal(network),
    priority: feeTotal(priority),
    venue,
    bark: { bps: BARK_FEE_BPS, amount: 0n },
    totalLamports,
    complete: network.unknown === 0 && priority.unknown === 0
      && groups.every((group) => group.sum.unknown === 0),
  };
}

/** Counts the position's transactions that also hold the wallet's fills of another mint. */
function sharedWithOtherMints(
  own: readonly FillFeeBreakdown[], mint: string, mintsBySignature: Readonly<Record<string, readonly string[] | undefined>>,
): number {
  const counted: Record<string, true | undefined> = Object.create(null);
  let shared = 0;
  for (const line of own) {
    if (line.signature === null || counted[line.signature] === true) continue;
    counted[line.signature] = true;
    if ((mintsBySignature[line.signature] ?? []).some((other) => other !== mint)) shared += 1;
  }
  return shared;
}

function checkedWindow(window: unknown): FeeWindow {
  if (typeof window !== "object" || window === null) throw new PnlError("window must be an object");
  const { start, end } = window as { start?: unknown; end?: unknown };
  if (typeof start !== "number" || typeof end !== "number" || !Number.isFinite(start) || !Number.isFinite(end)
    || start >= end) {
    throw new PnlError("fee window needs finite numbers, start < end (unix seconds)");
  }
  return { start, end };
}

const positionCode: CodeFor = (field) =>
  field === "wallet" || field === "mint" ? "scope-mismatch"
    : field === "breakdown" ? "breakdown-mismatch" : "fee-total-mismatch";

const periodCode: CodeFor = (field) =>
  field === "wallet" || field === "start" || field === "end" ? "scope-mismatch" : "fee-total-mismatch";

/** Pairs claimed reports with the traded mints: one each, none missing, none extra. */
function matchByMint(
  out: PnlCardIssue[], kind: string, claimed: readonly unknown[], mints: readonly string[],
  compare: (subject: string, mint: string, report: unknown) => void,
): void {
  const traded: Record<string, true | undefined> = Object.create(null);
  for (const mint of mints) traded[mint] = true;
  const matched: Record<string, true | undefined> = Object.create(null);
  for (let i = 0; i < claimed.length; i++) {
    const report = claimed[i];
    const mint = isRecord(report) ? report.mint : undefined;
    if (typeof mint !== "string" || traded[mint] !== true) {
      note(out, "position-unexpected", kind + " #" + i, "mint", "a mint the wallet traded", describe(mint));
      continue;
    }
    if (matched[mint] === true) {
      note(out, "position-duplicate", kind + " " + mint, "mint", "one report", "another at #" + i);
      continue;
    }
    matched[mint] = true;
    compare(kind + " " + mint, mint, report);
  }
  for (const mint of mints) {
    if (matched[mint] !== true) note(out, "position-missing", kind + " " + mint, "mint", "one report", "none");
  }
}

// ---- Drawdown bounds, checked on the claimed report alone ----

function readEpisode(value: unknown): EpisodeFigures | null {
  if (!isRecord(value)) return null;
  const { peakAtMs, peakEquity, troughAtMs, troughEquity, amount, bps, declineMs, durationMs, recovery } = value;
  if (typeof peakAtMs !== "number" || typeof troughAtMs !== "number" || typeof declineMs !== "number"
    || typeof durationMs !== "number" || typeof peakEquity !== "bigint" || typeof troughEquity !== "bigint"
    || typeof amount !== "bigint" || !isRecord(recovery)) {
    return null;
  }
  return { peakAtMs, peakEquity, troughAtMs, troughEquity, amount, bps, declineMs, durationMs, recovery };
}

/** Checks one drawdown and returns when it ended: its recovery, or the last point while open. */
function checkEpisode(
  out: PnlCardIssue[], path: string, episode: EpisodeFigures, isLast: boolean, notBefore: number, lastAtMs: number,
): number {
  const bound = (field: string, expected: string, actual: unknown): void =>
    note(out, "drawdown-bound", "drawdown", path + "." + field, expected, describe(actual));
  const inversion = (field: string, expected: string, actual: unknown): void =>
    note(out, "drawdown-inversion", "drawdown", path + "." + field, expected, describe(actual));
  const { peakAtMs, peakEquity, troughAtMs, troughEquity, amount, recovery } = episode;

  if (peakAtMs < notBefore) inversion("peakAtMs", "at or after " + notBefore + ", where the drawdown before ended", peakAtMs);
  if (troughEquity >= peakEquity) inversion("troughEquity", "below the peak " + describe(peakEquity), troughEquity);
  if (troughAtMs <= peakAtMs) inversion("troughAtMs", "after the peak at " + peakAtMs, troughAtMs);
  if (troughAtMs > lastAtMs) bound("troughAtMs", "at or before the last point at " + lastAtMs, troughAtMs);
  const derived = peakEquity - troughEquity;
  if (amount !== derived) bound("amount", describe(derived) + " (peak - trough)", amount);
  if (episode.declineMs !== troughAtMs - peakAtMs) bound("declineMs", String(troughAtMs - peakAtMs), episode.declineMs);
  if (peakEquity <= 0n) {
    if (!sameData({ status: "unavailable", reason: "peak-not-positive" }, episode.bps)) {
      bound("bps", "unavailable: the peak is not above 0", episode.bps);
    }
  } else if (derived > 0n) {
    const ceil = (derived * BPS + peakEquity - 1n) / peakEquity;
    if (!sameData({ status: "observed", value: ceil, rounding: "ceil" }, episode.bps)) {
      bound("bps", "observed " + describe(ceil) + ", rounded up", episode.bps);
    }
  }

  const status = recovery.status;
  if (status === "recovered") {
    const { atMs, equity, troughToRecoveryMs } = recovery;
    if (typeof atMs !== "number" || typeof equity !== "bigint") {
      bound("recovery", "a recovery time and equity", recovery);
      return lastAtMs;
    }
    if (atMs <= troughAtMs) inversion("recovery.atMs", "after the trough at " + troughAtMs, atMs);
    if (atMs > lastAtMs) bound("recovery.atMs", "at or before the last point at " + lastAtMs, atMs);
    if (equity < peakEquity) bound("recovery.equity", "at or above the peak " + describe(peakEquity), equity);
    if (troughToRecoveryMs !== atMs - troughAtMs) bound("recovery.troughToRecoveryMs", String(atMs - troughAtMs), troughToRecoveryMs);
    if (episode.durationMs !== atMs - peakAtMs) bound("durationMs", String(atMs - peakAtMs), episode.durationMs);
    return atMs;
  }
  if (status === "not-recovered") {
    if (!isLast) bound("recovery.status", "recovered: only the last drawdown can be open", status);
    if (recovery.asOfMs !== lastAtMs) bound("recovery.asOfMs", String(lastAtMs), recovery.asOfMs);
    if (episode.durationMs !== lastAtMs - peakAtMs) bound("durationMs", String(lastAtMs - peakAtMs), episode.durationMs);
    return lastAtMs;
  }
  bound("recovery.status", "recovered or not-recovered", status);
  return lastAtMs;
}

/** The earliest position whose figure beats every earlier one; drawdownStats selects the same way. */
function earliestBest(figures: readonly EpisodeFigures[], beats: (a: EpisodeFigures, b: EpisodeFigures) => boolean): number {
  let best = 0;
  for (let i = 1; i < figures.length; i++) if (beats(figures[i]!, figures[best]!)) best = i;
  return best;
}

function whichEpisode(episodes: readonly unknown[], value: unknown): string {
  for (let i = 0; i < episodes.length; i++) if (sameData(episodes[i], value)) return "episodes[" + i + "]";
  return "not one of the episodes";
}

function checkSelections(
  out: PnlCardIssue[], report: Readonly<Record<string, unknown>>, episodes: readonly unknown[], figures: readonly EpisodeFigures[],
): void {
  const largest = earliestBest(figures, (a, b) => a.amount > b.amount);
  if (!sameData(episodes[largest], report.maxDrawdown)) {
    note(out, "drawdown-bound", "drawdown", "maxDrawdown", "episodes[" + largest + "] (largest amount, earliest on a tie)",
      whichEpisode(episodes, report.maxDrawdown));
  }
  const longest = earliestBest(figures, (a, b) => a.durationMs > b.durationMs);
  if (!sameData(episodes[longest], report.longestDrawdown)) {
    note(out, "drawdown-bound", "drawdown", "longestDrawdown", "episodes[" + longest + "] (longest, earliest on a tie)",
      whichEpisode(episodes, report.longestDrawdown));
  }
  const unrated = figures.filter((figure) => figure.peakEquity <= 0n).length;
  if (unrated > 0) {
    const expected = { status: "unavailable", reason: "peak-not-positive", unratedEpisodes: unrated };
    if (!sameData(expected, report.maxRelativeDrawdown)) {
      note(out, "drawdown-bound", "drawdown", "maxRelativeDrawdown", describe(expected), describe(report.maxRelativeDrawdown));
    }
    return;
  }
  // a.amount / a.peak > b.amount / b.peak, exactly: both peaks are above 0 here.
  const ratio = earliestBest(figures, (a, b) => a.amount * b.peakEquity > b.amount * a.peakEquity);
  const claimed = report.maxRelativeDrawdown;
  if (!sameData({ status: "observed", episode: episodes[ratio] }, claimed)) {
    const observed = isRecord(claimed) && claimed.status === "observed";
    note(out, "drawdown-bound", "drawdown", "maxRelativeDrawdown",
      "observed episodes[" + ratio + "] (largest share of its peak, earliest on a tie)",
      observed ? whichEpisode(episodes, claimed.episode) : describe(claimed));
  }
}

function checkDrawdownBounds(out: PnlCardIssue[], report: unknown): void {
  if (!isRecord(report) || report.status !== "drawdown") return;
  const { episodes, firstAtMs, lastAtMs } = report;
  if (!Array.isArray(episodes) || episodes.length === 0 || typeof firstAtMs !== "number" || typeof lastAtMs !== "number") {
    note(out, "drawdown-bound", "drawdown", "episodes", "at least one drawdown between numeric first and last points",
      describe(episodes));
    return;
  }
  const figures: EpisodeFigures[] = [];
  let notBefore = firstAtMs;
  for (let i = 0; i < episodes.length; i++) {
    const episode = readEpisode(episodes[i]);
    if (episode === null) {
      note(out, "drawdown-bound", "drawdown", "episodes[" + i + "]", "integer equity and amount, numeric times, a recovery",
        describe(episodes[i]));
      continue;
    }
    notBefore = checkEpisode(out, "episodes[" + i + "]", episode, i === episodes.length - 1, notBefore, lastAtMs);
    figures.push(episode);
  }
  if (figures.length === episodes.length) checkSelections(out, report, episodes, figures);
}

// ---- Card ----

function firstDifferentLine(expected: string, actual: string): { line: number; expected: string; actual: string } {
  const want = expected.split("\n");
  const got = actual.split("\n");
  let i = 0;
  while (i < want.length && i < got.length && want[i] === got[i]) i++;
  return {
    line: i + 1,
    expected: i < want.length ? describe(want[i]) : "(no line)",
    actual: i < got.length ? describe(got[i]) : "(no line)",
  };
}

function checkCard(
  out: PnlCardIssue[], card: unknown, wallet: string, fills: readonly FeeFill[], lines: readonly WalletLine[],
  mints: readonly string[],
): void {
  if (!isRecord(card)) throw new PnlError("card must be an object with the portfolio, options and svg");
  const { portfolio, options, svg } = card;
  if (!isRecord(portfolio)) throw new PnlError("card portfolio must be an object");
  if (options !== undefined && !isRecord(options)) throw new PnlError("card options must be an object when given");
  // The renderer refuses what it cannot print. That refusal is the card's own, so it propagates.
  const rendered = renderPnlCard(portfolio as unknown as Portfolio, options as PnlCardOptions | undefined);
  const again = renderPnlCard(portfolio as unknown as Portfolio, options as PnlCardOptions | undefined);
  if (again !== rendered) {
    const diff = firstDifferentLine(rendered, again);
    note(out, "card-nondeterministic", "card", "svg line " + diff.line, diff.expected, diff.actual);
  }
  if (typeof svg !== "string") {
    note(out, "card-render-mismatch", "card", "svg", "the rendered SVG text", describe(svg));
  } else if (svg !== rendered) {
    const diff = firstDifferentLine(rendered, svg);
    note(out, "card-render-mismatch", "card", "svg line " + diff.line, diff.expected, diff.actual);
  }
  if (portfolio.wallet !== wallet) note(out, "scope-mismatch", "card", "wallet", describe(wallet), describe(portfolio.wallet));

  // A card shows one unit, so the wallet's fills must share one quote denomination, as portfolio() requires.
  const denominations = venueGroups(lines.map((entry) => entry.line)).length;
  if (denominations > 1) {
    note(out, "card-total-mismatch", "card", "quote denomination", "one quote denomination", denominations + " denominations");
  }

  const fifoFills: Fill[] = fills.slice();
  const recomputed: Record<string, Position | undefined> = Object.create(null);
  let realized = 0n;
  for (const mint of mints) {
    const position = computePosition(fifoFills, wallet, mint);
    recomputed[mint] = position;
    realized += position.realizedPnl;
  }
  const positions = portfolio.positions;
  if (Array.isArray(positions)) {
    matchByMint(out, "card position", positions, mints, (subject, mint, report) =>
      diffRecord(out, subject, "", null, recomputed[mint]!, report, () => "card-position-mismatch"));
  } else {
    note(out, "card-position-mismatch", "card", "positions", "an array of positions", describe(positions));
  }
  if (portfolio.realizedPnl !== realized) {
    note(out, "card-total-mismatch", "card", "realizedPnl", describe(realized) + " (sum of the positions)",
      describe(portfolio.realizedPnl));
  }
  const unvalued = portfolio.unvalued;
  if (!Array.isArray(unvalued)) {
    note(out, "card-total-mismatch", "card", "unvalued", "an array of held mints", describe(unvalued));
    return;
  }
  const named: Record<string, true | undefined> = Object.create(null);
  for (let i = 0; i < unvalued.length; i++) {
    const mint: unknown = unvalued[i];
    const held = typeof mint === "string" && (recomputed[mint]?.baseHeld ?? 0n) > 0n;
    if (!held || named[mint] === true) {
      note(out, "card-total-mismatch", "card", "unvalued[" + i + "]", "a held mint, named once", describe(mint));
    } else {
      named[mint] = true;
    }
  }
}

/**
 * Reconciles one wallet's PnL card figures with each other and with their fills; see the module
 * comment for every check. Throws on refused input; returns every disagreement as an issue. The input
 * is not modified, and the same input always gives the same result.
 */
export function reconcilePnlCardMetrics(input: PnlCardMetricsInput): PnlCardReconciliation {
  if (typeof input !== "object" || input === null) throw new PnlError("reconciliation input must be an object");
  const { wallet, fills, window, positions, period, equity, drawdown, card } = input;
  if (typeof wallet !== "string" || wallet.length === 0) throw new PnlError("wallet must be a non-empty string");
  const lines = walletFeeLines(fills, wallet);
  const { start, end } = checkedWindow(window);
  if (!Array.isArray(positions)) throw new PnlError("positions must be an array of positionFees reports");
  const recomputedDrawdown = drawdownStats(equity);

  const mintsBySignature: Record<string, string[] | undefined> = Object.create(null);
  const mintSet: Record<string, true | undefined> = Object.create(null);
  const mints: string[] = [];
  for (const { mint, line } of lines) {
    if (mintSet[mint] !== true) {
      mintSet[mint] = true;
      mints.push(mint);
    }
    if (line.signature !== null) (mintsBySignature[line.signature] ??= []).push(mint);
  }
  mints.sort();

  const out: PnlCardIssue[] = [];
  let feesComplete = true;
  const expectedPositions: Record<string, PositionFees | undefined> = Object.create(null);
  for (const mint of mints) {
    const own = lines.filter((entry) => entry.mint === mint).map((entry) => entry.line);
    const summary = conservedSummary(own);
    feesComplete &&= summary.complete;
    expectedPositions[mint] = {
      wallet, mint, ...summary, breakdown: own, sharedTransactions: sharedWithOtherMints(own, mint, mintsBySignature),
    };
  }
  matchByMint(out, "fee position", positions as readonly unknown[], mints, (subject, mint, report) =>
    diffRecord(out, subject, "", null, expectedPositions[mint]!, report, positionCode));

  const inWindow = lines.map((entry) => entry.line).filter((line) => line.at >= start && line.at < end);
  const periodSummary = conservedSummary(inWindow);
  feesComplete &&= periodSummary.complete;
  const expectedPeriod: PeriodFees = { wallet, start, end, ...periodSummary };
  diffRecord(out, "period", "", null, expectedPeriod, period, periodCode);

  diffRecord(out, "drawdown", "", null, recomputedDrawdown, drawdown, () => "drawdown-mismatch");
  checkDrawdownBounds(out, drawdown);

  checkCard(out, card, wallet, fills, lines, mints);

  return {
    purpose: "reporting-only",
    status: out.length === 0 ? "consistent" : "inconsistent",
    wallet,
    fillCount: lines.length,
    mints,
    feesComplete,
    drawdownStatus: recomputedDrawdown.status,
    issues: out,
  };
}
