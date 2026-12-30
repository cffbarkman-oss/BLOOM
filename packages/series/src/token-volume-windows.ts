/**
 * Trading volume, trade counts and the balance of buys and sells of one token, for the last 5 minutes, the last
 * hour and the last 24 hours.
 *
 * The caller passes what its feed delivered, and which time that feed has read without a gap:
 *
 *   const { windows } = tokenVolumeWindows({ updates, covered, nowMs: Date.now(), maxAgeMs: 30_000 });
 *   const { status, total, buys, sells, buyShareBps } = windows["1h"];
 *
 * Which trades count:
 *
 * - A window holds its start and not its end. The block time of a trade decides.
 * - A trade counts once, however often it was delivered. Its strongest copy counts: finalized, then confirmed,
 *   then processed. Between two processed copies from different blocks, the newer block counts.
 * - A rollback removes the trades above its slot that were delivered before it, unless they are finalized. A late
 *   copy from the same block stays removed. A stronger one, or one from another block, counts again.
 * - Two equally strong copies that contradict each other prove neither amount. Such a disputed trade is left out.
 *   Its windows are then not live.
 *
 * What a window may say:
 *
 * - A window ends where the feed has read to. If that is more than `maxAgeMs` ago, it ends now, and the time
 *   since then is missing. So an old feed never passes old trades off as the last 5 minutes.
 * - Only a live window is complete. In every other window, trades can be missing. Its sums are then lower bounds,
 *   and a sum of nothing is null, because "none seen" does not mean "none".
 * - A difference or a share is no bound at all when trades are missing. So the balance is null then.
 *
 * Amounts are exact bigints in raw units, and nothing is converted to dollars.
 *
 * Pure: no clock, no I/O, input is not mutated. A view describes the moment `nowMs` and does not age by itself, so
 * a host reads again on a timer, also when no trade arrives. Malformed input is refused with a TypeError or a
 * RangeError that names the position.
 */
import { uncoveredMs, type ObservedRange } from "./coverage-summary.js";
import { isResampleRange, positiveSafeInteger } from "./resample.js";

/** The windows and their lengths in milliseconds. */
export const TOKEN_VOLUME_WINDOWS = Object.freeze({ "5m": 300_000, "1h": 3_600_000, "24h": 86_400_000 });
export type TokenVolumeWindowName = keyof typeof TOKEN_VOLUME_WINDOWS;

/** One delivery of a trade. */
export interface TokenVolumeTrade {
  readonly kind: "trade";
  /** The same for every copy of a trade, and for no other trade. Take the signature and the position inside it. */
  readonly id: string;
  readonly slot: number;
  /** Unix seconds, from the block. */
  readonly blockTime: number;
  readonly commitment: "processed" | "confirmed" | "finalized";
  /** What the trader did. Leave it out when the decoder could not tell. */
  readonly side?: "buy" | "sell";
  /** Raw units of the token. */
  readonly baseSize: bigint;
  /** Raw units of what the token was traded against. Leave it out when unknown. */
  readonly quoteSize?: bigint;
  /** Leave it out when unknown. The placeholder "unknown" of `@bark/solana` means the same. */
  readonly quoteMint?: string;
}

/** The cluster left the fork above this slot. The slot stays. */
export interface TokenVolumeRollback {
  readonly kind: "rollback";
  readonly slot: number;
}

export type TokenVolumeUpdate = TokenVolumeTrade | TokenVolumeRollback;

export interface TokenVolumeInput {
  /** All about one token, in the order of arrival. The order matters only between a trade and a rollback. */
  readonly updates: readonly TokenVolumeUpdate[];
  /**
   * The times whose every trade is in `updates`, in any order. Several blocks can share one second. So the covered
   * time ends at the block time of the newest block, and does not include that second. After a rollback, it ends
   * at the rollback until the new blocks are read.
   */
  readonly covered: readonly ObservedRange[];
  readonly nowMs: number;
  /** How far `nowMs` and the end of the covered time may lie apart in a live window. */
  readonly maxAgeMs: number;
}

/**
 * live: every trade of the window counts.
 * stale: the feed stopped too long ago, or its time is much too far ahead of `nowMs`. The newest trades can be missing.
 * partial: the feed is up to date, but part of the window was not read, or a trade is disputed.
 * unknown: nothing in the window was read, and no trade in it is known. All figures are null.
 */
export type TokenVolumeStatus = "live" | "stale" | "partial" | "unknown";

/** Null means unknown, and never zero. */
export interface TokenVolumeFigures {
  /** False when trades can be missing. Every number here is then a lower bound. */
  readonly exact: boolean;
  readonly trades: number | null;
  /** Raw units of the token. */
  readonly base: bigint | null;
  /** Raw units of `quoteMint` of the window. Also null when the trades have no common quote mint. */
  readonly quote: bigint | null;
}

/** Counts of what was seen, to explain a status. They do not describe the market itself. */
export interface TokenVolumeEvidence {
  /** Time in the window that the feed did not read. */
  readonly missingMs: number;
  /** Trades left out, because equally strong copies contradict each other. */
  readonly disputedTrades: number;
  /** Counted trades that are neither in `buys` nor in `sells`. Above 0, both are only lower bounds. */
  readonly unknownSideTrades: number;
  /** Counted trades that a rollback can still remove. */
  readonly unfinalizedTrades: number;
}

export interface TokenVolumeWindow {
  /** Unix milliseconds, inclusive. */
  readonly startMs: number;
  /** Exclusive. */
  readonly endMs: number;
  readonly status: TokenVolumeStatus;
  readonly total: TokenVolumeFigures;
  readonly buys: TokenVolumeFigures;
  readonly sells: TokenVolumeFigures;
  /** The common quote mint of all counted trades. Null when there is none, or if one is not known. */
  readonly quoteMint: string | null;
  /** `buys.base - sells.base`. Null unless both are exact. */
  readonly netBase: bigint | null;
  /** `buys.base` as a share of buys and sells, in basis points, rounded down. Null as above, or without volume. */
  readonly buyShareBps: number | null;
  readonly evidence: TokenVolumeEvidence;
}

export interface TokenVolumeView {
  /** The newest end of the covered time, or null when nothing was covered. */
  readonly coveredToMs: number | null;
  readonly windows: Readonly<Record<TokenVolumeWindowName, TokenVolumeWindow>>;
}

const RANKS = Object.freeze({ processed: 0, confirmed: 1, finalized: 2 });
/** `UNKNOWN_QUOTE_MINT` of `@bark/solana`, which this package does not depend on. */
const NO_MINT = "unknown";

/** One copy of a trade, or several that say the same. */
interface Sighting {
  readonly slot: number;
  readonly rank: number;
  /** Both ends are the block time, unless copies disagree about it. */
  readonly firstMs: number;
  readonly lastMs: number;
  readonly side: "buy" | "sell" | undefined;
  readonly base: bigint;
  readonly quote: bigint | undefined;
  readonly quoteMint: string | undefined;
  readonly disputed: boolean;
}

/** A sighting as it was delivered. */
interface Delivery { readonly id: string; readonly sighting: Sighting }

interface Sum { trades: number; base: bigint; quote: bigint }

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

function slotOf(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(what + " slot must be a nonnegative safe integer");
  }
  return value;
}

function amountOf(value: unknown, what: string): bigint {
  if (typeof value !== "bigint") throw new TypeError(what + " must be a bigint in raw units");
  if (value < 0n) throw new RangeError(what + " must not be negative");
  return value;
}

/** Reads each field once. */
function rangeOf(value: unknown, what: string): ObservedRange {
  const { startMs, endMs } = fieldsOf(value, what);
  if (!isResampleRange(startMs, endMs, 1)) throw new RangeError(what + " must be a nonempty range of whole milliseconds");
  return { startMs: startMs as number, endMs: endMs as number };
}

/** Reads each field once. Gives a delivery, or the slot of a rollback. */
function updateOf(value: unknown, what: string, latestMs: number): Delivery | number {
  const { kind, id, slot, blockTime, commitment, side, baseSize, quoteSize, quoteMint } = fieldsOf(value, what);
  if (kind === "rollback") return slotOf(slot, what);
  if (kind !== "trade") throw new TypeError(what + " must be a trade or a rollback");
  if (typeof id !== "string" || id === "") throw new TypeError(what + " needs an id");
  if (!positiveSafeInteger(blockTime)) throw new RangeError(what + " blockTime must be whole Unix seconds");
  const timeMs = blockTime * 1_000;
  if (timeMs > latestMs) throw new RangeError(what + " blockTime lies in the future");
  if (typeof commitment !== "string" || !Object.hasOwn(RANKS, commitment)) {
    throw new TypeError(what + " has an unknown commitment");
  }
  if (side !== undefined && side !== "buy" && side !== "sell") throw new TypeError(what + " side must be buy or sell");
  if (quoteMint !== undefined && (typeof quoteMint !== "string" || quoteMint === "")) {
    throw new TypeError(what + " quoteMint must be a nonempty string");
  }
  return {
    id,
    sighting: {
      slot: slotOf(slot, what), rank: RANKS[commitment as keyof typeof RANKS], firstMs: timeMs, lastMs: timeMs, side,
      base: amountOf(baseSize, what + " baseSize"),
      quote: quoteSize === undefined ? undefined : amountOf(quoteSize, what + " quoteSize"),
      quoteMint: quoteMint === NO_MINT ? undefined : quoteMint,
      disputed: false,
    },
  };
}

/** Whether two values are both known and differ. */
function contradict<T>(one: T | undefined, other: T | undefined): boolean {
  return one !== undefined && other !== undefined && one !== other;
}

/** Two equally strong copies as one. It keeps what only one of them knows. */
function joined(one: Sighting, other: Sighting): Sighting {
  return {
    ...one,
    firstMs: Math.min(one.firstMs, other.firstMs), lastMs: Math.max(one.lastMs, other.lastMs),
    side: one.side ?? other.side, quote: one.quote ?? other.quote, quoteMint: one.quoteMint ?? other.quoteMint,
    disputed: one.disputed || one.slot !== other.slot || one.firstMs !== other.firstMs || one.base !== other.base
      || contradict(one.side, other.side) || contradict(one.quote, other.quote)
      || contradict(one.quoteMint, other.quoteMint),
  };
}

/** Above 0 when the first copy counts instead of the other. 0 when they are equally strong. */
function strength(one: Sighting, other: Sighting): number {
  // A processed block can lie on a fork that dies, so two of them do not contradict each other.
  return one.rank - other.rank || (one.rank === RANKS.processed ? one.slot - other.slot : 0);
}

/** One sighting for each trade that stands, in no particular order. */
function standingTrades(deliveries: readonly (Delivery | number)[]): Sighting[] {
  const standing: Record<string, Sighting> = Object.create(null);
  /** The strongest rank that a rollback took from a trade, by its id and then the slot. */
  const lost: Record<string, Record<number, number>> = Object.create(null);

  const kept: Delivery[] = [];
  // From the newest to the oldest, so `floor` is the lowest slot of all rollbacks that came after a delivery.
  let floor = Number.POSITIVE_INFINITY;
  for (let at = deliveries.length - 1; at >= 0; at -= 1) {
    const delivery = deliveries[at]!;
    if (typeof delivery === "number") {
      floor = Math.min(floor, delivery);
      continue;
    }
    const { id, sighting: { slot, rank } } = delivery;
    if (rank === RANKS.finalized || slot <= floor) {
      kept.push(delivery);
      continue;
    }
    const slots = lost[id] ??= Object.create(null) as Record<number, number>;
    slots[slot] = Math.max(slots[slot] ?? rank, rank);
  }

  for (const { id, sighting } of kept) {
    if (sighting.rank <= (lost[id]?.[sighting.slot] ?? -1)) continue;
    const before = standing[id];
    const order = before === undefined ? 1 : strength(sighting, before);
    if (order > 0) standing[id] = sighting;
    else if (order === 0) standing[id] = joined(before!, sighting);
  }
  return Object.values(standing);
}

/** A sum of nothing only counts when nothing can be missing. */
function known<T extends number | bigint>(value: T, exact: boolean): T | null {
  return exact || value > 0 ? value : null;
}

function windowOf(
  trades: readonly Sighting[], covered: readonly ObservedRange[], startMs: number, endMs: number, stale: boolean,
): TokenVolumeWindow {
  const all: Sum = { trades: 0, base: 0n, quote: 0n };
  const bought: Sum = { ...all }, sold: Sum = { ...all };
  let disputedTrades = 0, unknownSideTrades = 0, unfinalizedTrades = 0;
  let quoteMint: string | undefined, quoteKnown = true;
  for (const { firstMs, lastMs, rank, side, base, quote, quoteMint: mint, disputed } of trades) {
    if (firstMs >= endMs || lastMs < startMs) continue;
    if (disputed) {
      disputedTrades += 1;
      continue;
    }
    if (side === undefined) unknownSideTrades += 1;
    if (rank !== RANKS.finalized) unfinalizedTrades += 1;
    quoteMint ??= mint;
    if (quote === undefined || mint === undefined || mint !== quoteMint) quoteKnown = false;
    for (const sum of side === undefined ? [all] : [all, side === "buy" ? bought : sold]) {
      sum.trades += 1;
      sum.base += base;
      sum.quote += quote ?? 0n;
    }
  }

  const missingMs = uncoveredMs(covered, { startMs, endMs });
  const live = !stale && missingMs === 0 && disputedTrades === 0;
  const unseen = missingMs === endMs - startMs && all.trades === 0;
  const figures = (sum: Sum, exact: boolean): TokenVolumeFigures => ({
    exact, trades: known(sum.trades, exact), base: known(sum.base, exact), quote: quoteKnown ? known(sum.quote, exact) : null,
  });
  const sided = live && unknownSideTrades === 0, both = bought.base + sold.base;
  return {
    startMs, endMs,
    status: live ? "live" : unseen ? "unknown" : stale ? "stale" : "partial",
    total: figures(all, live), buys: figures(bought, sided), sells: figures(sold, sided),
    quoteMint: quoteKnown ? quoteMint ?? null : null,
    netBase: sided ? bought.base - sold.base : null,
    buyShareBps: sided && both > 0n ? Number(bought.base * 10_000n / both) : null,
    evidence: { missingMs, disputedTrades, unknownSideTrades, unfinalizedTrades },
  };
}

/** See the top of this file. */
export function tokenVolumeWindows(input: TokenVolumeInput): TokenVolumeView {
  const { updates, covered, nowMs, maxAgeMs } = fieldsOf(input, "input");
  if (!positiveSafeInteger(nowMs)) throw new RangeError("nowMs must be whole Unix milliseconds");
  if (!positiveSafeInteger(maxAgeMs)) throw new RangeError("maxAgeMs must be a positive number of whole milliseconds");

  const ranges = list(covered, "covered").map((range, at) => rangeOf(range, "covered " + at));
  const coveredToMs = ranges.reduce<number | null>((most, { endMs }) => Math.max(most ?? 0, endMs), null);
  // Two clocks may differ, but not by a day. This refuses milliseconds passed as seconds, which no window would hold.
  const latestMs = Math.max(nowMs, coveredToMs ?? 0) + TOKEN_VOLUME_WINDOWS["24h"];
  const trades = standingTrades(list(updates, "updates").map((update, at) => updateOf(update, "update " + at, latestMs)));

  const stale = coveredToMs !== null && Math.abs(nowMs - coveredToMs) > maxAgeMs;
  const endMs = coveredToMs === null || stale ? nowMs : coveredToMs;
  const last = (name: TokenVolumeWindowName): TokenVolumeWindow =>
    windowOf(trades, ranges, endMs - TOKEN_VOLUME_WINDOWS[name], endMs, stale);
  return { coveredToMs, windows: { "5m": last("5m"), "1h": last("1h"), "24h": last("24h") } };
}
