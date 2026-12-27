import { isDeepStrictEqual } from "node:util";
import { isWalletAddress, WalletTrackingInputError } from "./store.js";
import type { TrackingChain } from "./types.js";

type Unknown = "unknown";

/** One finalized fill the host attributes to a tracked address. An
 * observation only: not a balance, a transfer, a cost of record or a
 * settlement. Quote amounts are as observed; nothing is added for a fee. */
export interface WalletStatsFill {
  readonly synthetic: true;
  /** Occurrence identifier; a repeated identifier must repeat the same fill. */
  readonly id: string;
  readonly chain: TrackingChain;
  readonly address: string;
  readonly mint: string;
  /** Source-recorded direction, never inferred from sizes or prices. */
  readonly side: "buy" | "sell" | Unknown;
  /** Base units bought or sold. */
  readonly baseUnits: bigint;
  /** Quote base units paid (buy) or received (sell). Unknown when the price
   * or the amount was not observed; it is never read as zero. */
  readonly quoteUnits: bigint | Unknown;
  /** Denomination of quoteUnits. Unknown leaves the amount in no unit. */
  readonly quoteMint: string | Unknown;
  /** Source block time in integer Unix seconds. */
  readonly blockTime: number;
  readonly slot: number;
  /** Position within the slot; unknown leaves order inside the slot unknown. */
  readonly transactionIndex: number | Unknown;
  /** Occurrence order inside the transaction, from one decoder. */
  readonly eventIndex: number | Unknown;
}

export interface WalletStatsOptions {
  readonly chain: TrackingChain;
  /** The one denomination PnL is reported in. Nothing is converted. */
  readonly quoteMint: string;
}

/** Why a figure is unknown:
 * - side-unknown: a fill's direction was not observed;
 * - order-unknown: fills of one mint share a slot without an observed order;
 * - sells-exceed-buys: observed sells exceed observed buys, so earlier history is missing;
 * - quote-unknown: a price, quote amount or quote denomination was not observed. */
export type WalletStatsUnknownReason = "order-unknown" | "quote-unknown" | "sells-exceed-buys" | "side-unknown";

/** Statistics of observed fills: not a rating, signal, ranking or
 * recommendation, and not tax or accounting figures. */
export interface WalletStatsFigures {
  readonly fills: number;
  /** Fills with an observed sell side. Each one closes FIFO lots. */
  readonly sells: number;
  /** Positions whose realized PnL is above zero. */
  readonly wins: number;
  readonly losses: number;
  /** Zero realized PnL: not a win, but part of the win rate denominator. */
  readonly breakeven: number;
  /** Positions with an unknown outcome, plus sells matched to no position
   * and fills whose side is unknown (each may close a position of its own,
   * so this can exceed the positions it stands for). */
  readonly unknownOutcomes: number;
  /** Exact, unreduced: wins over wins + losses + breakeven, so the
   * denominator is the sample. One outcome per position, so selling a
   * position in parts changes nothing and a known rate's denominator is
   * positions. Unknown with no positions or any unknown outcome. */
  readonly winRate: { readonly numerator: number; readonly denominator: number } | Unknown;
  /** Each position's hold is the base-unit-weighted age of the FIFO lots
   * its sells closed; this is their mean, one weight per position, in whole
   * seconds rounded down at each step. Open lots do not count. Unknown with
   * no positions or any unknown lot matching. */
  readonly averageHoldSeconds: number | Unknown;
  /** Integer quote base units, FIFO cost released pro rata (rounded down,
   * the last slice of a lot takes the remainder). Unknown with no positions
   * or any unknown outcome; never a partial sum. */
  readonly realizedPnlQuoteUnits: string | Unknown;
  /** Separate positions behind the sells, one outcome each: per mint, a
   * position opens with a buy at zero observed open base and ends when the
   * open base returns to zero, so one buy sold in twenty parts is one
   * position. Its outcome is the summed realized PnL of its sells; any
   * unknown sell leaves it unknown. Only positions with a sell matched
   * before any unknown order, side or history count. A still-open position
   * with such a sell counts with what it realized so far, unless a later
   * fill past that point may be a sell, which leaves its outcome unknown. */
  readonly positions: number;
  /** Fewer positions than minimumSample, however many sells: the sells of
   * one position are not independent outcomes. */
  readonly smallSample: boolean;
  /** Sorted, distinct causes of the unknown figures above. */
  readonly unknownReasons: readonly WalletStatsUnknownReason[];
}

export interface WalletMintStats extends WalletStatsFigures {
  readonly mint: string;
}

export interface WalletStats extends WalletStatsFigures {
  readonly synthetic: true;
  readonly address: string;
  readonly chain: TrackingChain;
  readonly quoteMint: string;
  /** Observed fills are never complete wallet history: transfers, airdrops
   * and fills outside the source window are not seen. Unknown with no fills. */
  readonly coverage: "partial" | Unknown;
  /** Block times of the first and last observed fill, not a source window. */
  readonly span: { readonly first: number; readonly last: number } | null;
  readonly minimumSample: number;
  /** Per-mint figures, sorted by mint, so known mints stay visible when the
   * wallet figures are unknown. */
  readonly mints: readonly WalletMintStats[];
}

interface Lot {
  base: bigint;
  cost: bigint | Unknown;
  readonly at: number;
}
/** One position: the summed realized PnL of its sells and the
 * base-unit-weighted age of all base they closed. */
interface Outcome {
  readonly pnl: bigint | Unknown;
  readonly hold: bigint | Unknown;
}
interface MintOutcomes {
  readonly sells: number;
  readonly outcomes: readonly Outcome[];
  /** Sells matched to no position, plus fills whose side is unknown. */
  readonly unmatched: number;
  readonly reasons: readonly WalletStatsUnknownReason[];
}

const MAX_TIME = 253402041599;
const MAX_MAGNITUDE = 10n ** 128n - 1n;
const MAX_FILLS = 100000;
/** Below twenty separate positions, one more position moves a rate over
 * positions by over five points; more sells of one position do not help. */
const MINIMUM_SAMPLE = 20;
const UNKNOWN_OUTCOME: Outcome = Object.freeze({ pnl: "unknown", hold: "unknown" });
const fillKeys = ["synthetic", "id", "chain", "address", "mint", "side", "baseUnits", "quoteUnits", "quoteMint",
  "blockTime", "slot", "transactionIndex", "eventIndex"] as const;
const optionKeys = ["chain", "quoteMint"] as const;

function fail(message: string): never {
  throw new WalletTrackingInputError("bad_request", message);
}
function plain(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
}
function exactKeys(value: object, allowed: readonly string[]): boolean {
  const keys = Reflect.ownKeys(value);
  return keys.length === allowed.length && keys.every(key => typeof key === "string" && allowed.includes(key));
}
function ordinal(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function chainName(value: unknown): value is TrackingChain {
  return value === "solana-localnet" || value === "solana-devnet";
}
function occurrence(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/.test(value);
}
function magnitude(value: unknown, min: bigint): value is bigint {
  return typeof value === "bigint" && value >= min && value <= MAX_MAGNITUDE;
}
function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
function byNumber(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
function rank(value: number | Unknown): number {
  return value === "unknown" ? Infinity : value;
}
/** Chain order, unknown positions last, then the identifier: a total order
 * for reproducible output, not evidence of chronology (see ordered). */
function chainOrder(a: WalletStatsFill, b: WalletStatsFill): number {
  return byNumber(a.slot, b.slot) || byNumber(rank(a.transactionIndex), rank(b.transactionIndex)) ||
    byNumber(rank(a.eventIndex), rank(b.eventIndex)) || byText(a.id, b.id);
}
/** Whether the chain proves a precedes b, for neighbours in chainOrder. */
function ordered(a: WalletStatsFill, b: WalletStatsFill): boolean {
  if (a.slot !== b.slot) return true;
  if (a.transactionIndex === "unknown" || b.transactionIndex === "unknown") return false;
  if (a.transactionIndex !== b.transactionIndex) return true;
  return a.eventIndex !== "unknown" && b.eventIndex !== "unknown" && a.eventIndex !== b.eventIndex;
}
/** The exact bigint of a checked nonnegative safe integer, from its binary digits. */
function exact(value: number): bigint {
  let result = 0n;
  let digit = 1n;
  for (let rest = value; rest > 0; rest = Math.floor(rest / 2)) {
    if (rest % 2 === 1) result += digit;
    digit *= 2n;
  }
  return result;
}

/** Copies each field once, so the checked values are the values used. */
function checkedFill(fill: unknown, address: string, options: WalletStatsOptions): WalletStatsFill {
  if (!plain(fill) || !exactKeys(fill, fillKeys)) fail("Invalid wallet stats fill");
  const copy = {
    synthetic: fill.synthetic, id: fill.id, chain: fill.chain, address: fill.address, mint: fill.mint,
    side: fill.side, baseUnits: fill.baseUnits, quoteUnits: fill.quoteUnits, quoteMint: fill.quoteMint,
    blockTime: fill.blockTime, slot: fill.slot, transactionIndex: fill.transactionIndex, eventIndex: fill.eventIndex,
  };
  if (copy.synthetic !== true || !occurrence(copy.id) || copy.chain !== options.chain ||
      copy.address !== address || !isWalletAddress(copy.mint) ||
      (copy.side !== "buy" && copy.side !== "sell" && copy.side !== "unknown") ||
      !magnitude(copy.baseUnits, 1n) || (copy.quoteUnits !== "unknown" && !magnitude(copy.quoteUnits, 0n)) ||
      !ordinal(copy.blockTime) || copy.blockTime > MAX_TIME || !ordinal(copy.slot) ||
      (copy.transactionIndex !== "unknown" && !ordinal(copy.transactionIndex)) ||
      (copy.eventIndex !== "unknown" && !ordinal(copy.eventIndex))) fail("Invalid wallet stats fill");
  // A known other denomination is refused rather than netted as if it were
  // the report's: quote amounts in two assets are not one number.
  if (copy.quoteMint !== "unknown" && copy.quoteMint !== options.quoteMint) {
    fail("Wallet stats fill is quoted in another denomination");
  }
  return Object.freeze(copy as WalletStatsFill);
}

/** FIFO lot matching for one mint's fills in chainOrder, one outcome per
 * position. Matching is known only before the first fill of an unordered
 * slot and before the first fill with an unknown side; later sells are
 * matched to no position, and a position still open there has an unknown
 * outcome when a later fill may be a sell. A sell beyond the observed buys
 * shows earlier history is missing, so no sell of the mint is matched and no
 * position of it counts. A position ends when no lot is left open. */
function closeMint(run: readonly WalletStatsFill[]): MintOutcomes {
  let orderBreak = run.length;
  let groupStart = 0;
  for (let i = 1; i < run.length; i++) {
    if (run[i]!.slot !== run[i - 1]!.slot) groupStart = i;
    else if (!ordered(run[i - 1]!, run[i]!)) {
      orderBreak = groupStart;
      break;
    }
  }
  let sideBreak = run.length;
  for (let i = run.length - 1; i >= 0; i--) {
    if (run[i]!.side === "unknown") sideBreak = i;
  }
  const limit = Math.min(orderBreak, sideBreak);
  const sells = run.filter(fill => fill.side === "sell").length;
  const reasons: WalletStatsUnknownReason[] = [];
  // Every unknown side is at or past sideBreak, so at or past the limit.
  let unmatched = 0;
  let unknownSide = 0;
  for (let i = limit; i < run.length; i++) {
    const side = run[i]!.side;
    if (side === "buy") continue;
    unmatched++;
    if (side === "unknown") unknownSide++;
    else if (i >= orderBreak) reasons.push("order-unknown");
  }
  if (unknownSide > 0) reasons.push("side-unknown");
  const lots: Lot[] = [];
  let head = 0;
  const outcomes: Outcome[] = [];
  // The open position so far: summed PnL, closed base and its weighted age.
  let pnl: bigint | Unknown = 0n;
  let closed = 0n;
  let weighted = 0n;
  for (let i = 0; i < limit; i++) {
    const fill = run[i]!;
    const quote = fill.quoteMint === "unknown" ? "unknown" : fill.quoteUnits;
    if (fill.side === "buy") {
      lots.push({ base: fill.baseUnits, cost: quote, at: fill.blockTime });
      continue;
    }
    let remaining = fill.baseUnits;
    let cost: bigint | Unknown = 0n;
    while (remaining > 0n && head < lots.length) {
      const lot = lots[head]!;
      const take = remaining < lot.base ? remaining : lot.base;
      if (lot.cost === "unknown") {
        cost = "unknown";
      } else {
        // The last slice of a lot takes the remainder, so no quote unit is lost to rounding.
        const released = take === lot.base ? lot.cost : lot.cost * take / lot.base;
        lot.cost = lot.cost - released;
        if (cost !== "unknown") cost += released;
      }
      weighted += take * exact(fill.blockTime - lot.at);
      lot.base -= take;
      remaining -= take;
      if (lot.base === 0n) head++;
    }
    if (remaining > 0n) {
      reasons.push("sells-exceed-buys");
      return { sells, outcomes: [], unmatched: sells + unknownSide, reasons };
    }
    const realized = quote === "unknown" || cost === "unknown" ? "unknown" : quote - cost;
    if (realized === "unknown") reasons.push("quote-unknown");
    pnl = pnl === "unknown" || realized === "unknown" ? "unknown" : pnl + realized;
    closed += fill.baseUnits;
    // Every lot holds at least one base unit, so no open lot means zero open base.
    if (head === lots.length) {
      outcomes.push(Object.freeze({ pnl, hold: weighted / closed }));
      pnl = 0n;
      closed = 0n;
      weighted = 0n;
    }
  }
  // Every sell closes at least one base unit, so closed base means a sell.
  if (closed > 0n) outcomes.push(unmatched > 0 ? UNKNOWN_OUTCOME : Object.freeze({ pnl, hold: weighted / closed }));
  return { sells, outcomes, unmatched, reasons };
}

function figures(fills: number, sells: number, outcomes: readonly Outcome[], unmatched: number,
  reasons: readonly WalletStatsUnknownReason[]): WalletStatsFigures {
  let wins = 0;
  let losses = 0;
  let breakeven = 0;
  let unknownPnl = 0;
  let unknownHold = 0;
  let realized = 0n;
  let held = 0n;
  let count = 0n;
  for (const outcome of outcomes) {
    count += 1n;
    if (outcome.pnl === "unknown") unknownPnl++;
    else {
      realized += outcome.pnl;
      if (outcome.pnl > 0n) wins++;
      else if (outcome.pnl < 0n) losses++;
      else breakeven++;
    }
    if (outcome.hold === "unknown") unknownHold++;
    else held += outcome.hold;
  }
  const unknownOutcomes = unknownPnl + unmatched;
  const outcomesKnown = outcomes.length > 0 && unknownOutcomes === 0;
  const holdsKnown = outcomes.length > 0 && unknownHold === 0 && unmatched === 0;
  const distinct = [...reasons].sort().filter((reason, i, all) => i === 0 || all[i - 1] !== reason);
  return {
    fills, sells, wins, losses, breakeven, unknownOutcomes,
    winRate: outcomesKnown ? Object.freeze({ numerator: wins, denominator: wins + losses + breakeven }) : "unknown",
    averageHoldSeconds: holdsKnown ? Number(held / count) : "unknown",
    realizedPnlQuoteUnits: outcomesKnown ? realized.toString() : "unknown",
    positions: outcomes.length,
    smallSample: outcomes.length < MINIMUM_SAMPLE,
    unknownReasons: Object.freeze(distinct),
  };
}

/** Win rate, average hold and realized PnL of one address from the observed
 * fills the host supplies, in integer units with FIFO lots per mint and one
 * outcome per position, however many sells close it. Pure
 * and read-only: no access decision (the host binds the caller's own tracked
 * wallet), nothing fetched, retained, signed or sent. Output does not depend
 * on input order; an identical repeated fill counts once, a conflicting one
 * is refused, as are fills of another address, chain or quote denomination
 * and block times that contradict slot order. */
export function walletStats(address: string, fills: readonly WalletStatsFill[],
  options: WalletStatsOptions): WalletStats {
  if (!isWalletAddress(address)) fail("Invalid wallet stats address");
  if (!plain(options) || !exactKeys(options, optionKeys)) fail("Invalid wallet stats options");
  // Read once, so checked values are the ones reported.
  const settings: WalletStatsOptions = { chain: options.chain, quoteMint: options.quoteMint };
  if (!chainName(settings.chain) || !isWalletAddress(settings.quoteMint)) fail("Invalid wallet stats options");
  if (!Array.isArray(fills) || fills.length > MAX_FILLS) fail("Invalid wallet stats fills");
  const checked: WalletStatsFill[] = [];
  // Indexed reads, so a hole in a sparse array is refused, not skipped.
  for (let i = 0; i < fills.length; i++) checked.push(checkedFill(fills[i], address, settings));
  checked.sort((a, b) => byText(a.id, b.id));
  const unique = checked.filter((fill, i) => {
    if (i === 0 || checked[i - 1]!.id !== fill.id) return true;
    if (!isDeepStrictEqual(checked[i - 1], fill)) fail("Conflicting wallet stats fill");
    return false;
  });
  const sorted = [...unique].sort((a, b) => byNumber(a.slot, b.slot));
  for (let i = 1; i < sorted.length; i++) {
    const before = sorted[i - 1]!;
    const after = sorted[i]!;
    if (after.slot === before.slot ? after.blockTime !== before.blockTime : after.blockTime < before.blockTime) {
      fail("Wallet stats fill block times contradict slot order");
    }
  }
  const span = sorted.length === 0 ? null :
    Object.freeze({ first: sorted[0]!.blockTime, last: sorted[sorted.length - 1]!.blockTime });
  sorted.sort((a, b) => byText(a.mint, b.mint) || chainOrder(a, b));
  const mints: WalletMintStats[] = [];
  const outcomes: Outcome[] = [];
  const reasons: WalletStatsUnknownReason[] = [];
  let sells = 0;
  let unmatched = 0;
  for (let start = 0; start < sorted.length;) {
    let end = start + 1;
    while (end < sorted.length && sorted[end]!.mint === sorted[start]!.mint) end++;
    const run = sorted.slice(start, end);
    const matched = closeMint(run);
    mints.push(Object.freeze({ mint: run[0]!.mint,
      ...figures(run.length, matched.sells, matched.outcomes, matched.unmatched, matched.reasons) }));
    // One at a time: a long run spread into call arguments overflows the stack.
    for (const outcome of matched.outcomes) outcomes.push(outcome);
    for (const reason of matched.reasons) reasons.push(reason);
    sells += matched.sells;
    unmatched += matched.unmatched;
    start = end;
  }
  return Object.freeze({
    synthetic: true, address, chain: settings.chain, quoteMint: settings.quoteMint,
    coverage: unique.length === 0 ? "unknown" : "partial", span, minimumSample: MINIMUM_SAMPLE,
    ...figures(unique.length, sells, outcomes, unmatched, reasons), mints: Object.freeze(mints),
  });
}
