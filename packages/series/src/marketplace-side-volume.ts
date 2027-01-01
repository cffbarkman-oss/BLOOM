/**
 * Marketplace side volume: how much was bought and how much was sold in each time window.
 *
 * The caller passes the recorded trades, the times that its feed has read without a gap, and the windows:
 *
 *   const { windows } = marketplaceSideVolume({ trades, covered, windows: [lastHour, lastDay], quoteMint });
 *   const { buys, sells, unknownTrades } = windows[0];
 *
 * Volume is what buyers paid and what sellers got, in raw units of one quote token. The trades may be of several
 * tokens. The fills of the marketplace fill tape in `@bark/stream` fit as they are.
 *
 * Where a trade counts:
 *
 * - A window holds its start and not its end. The block time of the trade decides. Windows may overlap.
 * - The volume of a trade is unknown when its amount or its quote token is unknown, when two observations of it
 *   disagree, or when it is stale. A stale trade may be gone, because a rollback may have been missed.
 * - A trade of unknown volume or of unknown side is in neither sum. It is counted in `unknownTrades`, never as zero.
 * - A rolled-back trade did not happen, so it counts nowhere.
 * - A trade in another quote token is never added. `otherQuoteTrades` counts it.
 *
 * What a sum may say:
 *
 * - It is exact only when the whole window was read and no trade is missing from it. Otherwise it is a lower bound.
 * - A lower bound of nothing is null, because "none known" does not mean "none".
 *
 * Amounts are exact bigints, and nothing is converted to dollars. Pure: no clock, no I/O, input is not mutated.
 * Malformed input is refused with a TypeError or a RangeError that names the position.
 */
import { uncoveredMs, type ObservedRange } from "./coverage-summary.js";
import { isResampleRange, positiveSafeInteger } from "./resample.js";

/** One recorded trade. Null always means unknown. */
export interface MarketplaceSideTrade {
  /** No other trade in the input has the same one. */
  readonly id: string;
  /** Unix seconds, from the block. */
  readonly blockTime: number;
  readonly side: "buy" | "sell" | "unknown";
  readonly status: "processed" | "confirmed" | "finalized" | "stale" | "rolled-back";
  /** Raw units of `quoteMint`. */
  readonly quoteSize: bigint | null;
  /** The placeholder "unknown" of `@bark/solana` means the same as null. */
  readonly quoteMint: string | null;
  /** Two observations of this trade disagree, so nothing in it is certain or proven. */
  readonly disputed: boolean;
  /** True for a made-up trade. */
  readonly simulated: boolean;
}

export interface MarketplaceSideVolumeInput {
  /** In any order. A repeated id is refused, because the trade would count twice. */
  readonly trades: readonly MarketplaceSideTrade[];
  /**
   * The times whose every trade is in `trades`, in any order. Several blocks can share one second. So the covered
   * time ends at the block time of the newest block, and does not include that second. It begins after the last trade
   * that the host has dropped. After a rollback, it ends at the rollback until the new blocks are read.
   */
  readonly covered: readonly ObservedRange[];
  /** The times to sum, in Unix milliseconds. Each one is summed by itself. */
  readonly windows: readonly ObservedRange[];
  /** The token that the volume is counted in. */
  readonly quoteMint: string;
}

export interface MarketplaceSideFigures {
  /** False when trades can be missing from `volume`, which is then a lower bound. */
  readonly exact: boolean;
  /** Raw units of the quote token. Null means unknown, and never zero. */
  readonly volume: bigint | null;
  /** Recorded trades in `volume`. */
  readonly knownTrades: number;
  /** Recorded trades of this side whose volume is unknown. They are not in `volume`. */
  readonly unknownTrades: number;
}

/** The counts describe the recorded trades. They do not describe the market itself. */
export interface MarketplaceSideVolumeWindow {
  /** Unix milliseconds, inclusive. */
  readonly startMs: number;
  /** Exclusive. */
  readonly endMs: number;
  readonly buys: MarketplaceSideFigures;
  readonly sells: MarketplaceSideFigures;
  /** All trades left out as unknown: those of `buys` and of `sells`, and those of unknown side. */
  readonly unknownTrades: number;
  /** Trades in another quote token. */
  readonly otherQuoteTrades: number;
  /** Trades in a sum that a rollback can still remove. */
  readonly unfinalizedTrades: number;
  /** Made-up trades, in a sum or unknown. Above 0, a page has to label the window as simulated. */
  readonly simulatedTrades: number;
  /** Time in the window that the feed did not read. */
  readonly missingMs: number;
}

export interface MarketplaceSideVolumeView {
  readonly quoteMint: string;
  /** One for each window of the input, in the same order. */
  readonly windows: readonly MarketplaceSideVolumeWindow[];
}

const STATUSES = Object.freeze({ processed: true, confirmed: true, finalized: true, stale: true, "rolled-back": true });
/** `UNKNOWN_QUOTE_MINT` of `@bark/solana`, which this package does not depend on. */
const NO_MINT = "unknown";
/** The year 5138. A larger block time is in milliseconds, and no window would hold it. */
const MAX_BLOCK_TIME = 100_000_000_000;

/** A checked trade, reduced to what the sums need. */
interface Reading {
  readonly timeMs: number;
  readonly side: "buy" | "sell" | null;
  readonly volume: bigint | null;
  readonly otherQuote: boolean;
  readonly finalized: boolean;
  readonly simulated: boolean;
}

interface Sum { volume: bigint; known: number; unknown: number }

/** A copy by position, without the iterator or the methods of the value. A hole is refused. */
function list(value: unknown, what: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new TypeError(what + " must be an array");
  const source = value as readonly unknown[], { length } = source, copy: unknown[] = [];
  for (let at = 0; at < length; at += 1) {
    if (!Object.hasOwn(source, at)) throw new TypeError(what + " " + at + " is a hole in a sparse array");
    copy.push(source[at]);
  }
  return copy;
}

function fieldsOf(value: unknown, what: string): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null) throw new TypeError(what + " must be an object");
  return value as Readonly<Record<string, unknown>>;
}

function rangesOf(value: unknown, what: string): readonly ObservedRange[] {
  return list(value, what).map((range, at) => {
    const { startMs, endMs } = fieldsOf(range, what + " " + at);
    if (!isResampleRange(startMs, endMs, 1)) {
      throw new RangeError(what + " " + at + " must be a nonempty range of whole milliseconds");
    }
    return { startMs: startMs as number, endMs: endMs as number };
  });
}

/** Every trade that stands or may stand. Reads each field once. */
function readingsOf(value: unknown, quoteMint: string): readonly Reading[] {
  // Null-prototype record: no id can reach Object.prototype.
  const seen: Record<string, true> = Object.create(null);
  return list(value, "trades").flatMap((trade, at): Reading[] => {
    const what = "trade " + at;
    const { id, blockTime, side, status, quoteSize, quoteMint: mint, disputed, simulated } = fieldsOf(trade, what);
    if (typeof id !== "string" || id === "") throw new TypeError(what + " needs an id");
    if (seen[id] === true) throw new RangeError(what + " repeats the id of an earlier trade");
    seen[id] = true;
    if (!positiveSafeInteger(blockTime) || blockTime >= MAX_BLOCK_TIME) {
      throw new RangeError(what + " blockTime must be whole Unix seconds");
    }
    if (side !== "buy" && side !== "sell" && side !== "unknown") {
      throw new TypeError(what + " side must be buy, sell or unknown");
    }
    if (typeof status !== "string" || !Object.hasOwn(STATUSES, status)) throw new TypeError(what + " has an invalid status");
    if (quoteSize !== null && typeof quoteSize !== "bigint") {
      throw new TypeError(what + " quoteSize must be a bigint in raw units, or null");
    }
    if (quoteSize !== null && quoteSize < 0n) throw new RangeError(what + " quoteSize must not be negative");
    if (mint !== null && (typeof mint !== "string" || mint === "")) {
      throw new TypeError(what + " quoteMint must be a nonempty string, or null");
    }
    if (typeof disputed !== "boolean") throw new TypeError(what + " disputed must be a boolean");
    if (typeof simulated !== "boolean") throw new TypeError(what + " simulated must be a boolean");

    if (status === "rolled-back") return [];
    const mintKnown = mint !== null && mint !== NO_MINT && !disputed;
    return [{
      timeMs: blockTime * 1_000,
      side: side === "unknown" || disputed ? null : side,
      volume: mintKnown && status !== "stale" ? quoteSize : null,
      otherQuote: mintKnown && mint !== quoteMint,
      finalized: status === "finalized",
      simulated,
    }];
  });
}

function windowOf(
  trades: readonly Reading[], covered: readonly ObservedRange[], { startMs, endMs }: ObservedRange,
): MarketplaceSideVolumeWindow {
  const bought: Sum = { volume: 0n, known: 0, unknown: 0 }, sold: Sum = { ...bought };
  let unknownSide = 0, otherQuoteTrades = 0, unfinalizedTrades = 0, simulatedTrades = 0;
  for (const { timeMs, side, volume, otherQuote, finalized, simulated } of trades) {
    if (timeMs < startMs || timeMs >= endMs) continue;
    if (otherQuote) {
      otherQuoteTrades += 1;
      continue;
    }
    if (simulated) simulatedTrades += 1;
    if (side === null) {
      unknownSide += 1;
      continue;
    }
    const sum = side === "buy" ? bought : sold;
    if (volume === null) {
      sum.unknown += 1;
      continue;
    }
    sum.volume += volume;
    sum.known += 1;
    if (!finalized) unfinalizedTrades += 1;
  }

  const missingMs = uncoveredMs(covered, { startMs, endMs });
  const figures = ({ volume, known, unknown }: Sum): MarketplaceSideFigures => {
    // A trade of unknown side may belong to either sum, so it leaves both of them open.
    const exact = missingMs === 0 && unknownSide === 0 && unknown === 0;
    return { exact, volume: exact || volume > 0n ? volume : null, knownTrades: known, unknownTrades: unknown };
  };
  return {
    startMs, endMs, buys: figures(bought), sells: figures(sold),
    unknownTrades: bought.unknown + sold.unknown + unknownSide,
    otherQuoteTrades, unfinalizedTrades, simulatedTrades, missingMs,
  };
}

/** See the top of this file. */
export function marketplaceSideVolume(input: MarketplaceSideVolumeInput): MarketplaceSideVolumeView {
  const { trades, covered, windows, quoteMint } = fieldsOf(input, "input");
  if (typeof quoteMint !== "string" || quoteMint === "" || quoteMint === NO_MINT) {
    throw new TypeError("quoteMint must name the token that the volume is counted in");
  }
  const observed = rangesOf(covered, "covered");
  const readings = readingsOf(trades, quoteMint);
  return { quoteMint, windows: rangesOf(windows, "windows").map((range) => windowOf(readings, observed, range)) };
}
