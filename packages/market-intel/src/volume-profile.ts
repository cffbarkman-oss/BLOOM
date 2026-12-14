/**
 * Volume profile: traded volume by price bin over one time window.
 *
 * A trade's price here is its own exact execution ratio, the quote amount over the base amount as
 * the decoder reported them, kept as a fraction in lowest terms. The decoder's floating `price`
 * field is not read: the bin a trade lands in follows from its exact amounts, so every machine puts
 * it in the same bin. Bin bounds are exact fractions too: the range from the lowest to the highest
 * placed price is split into equal-width bins.
 *
 * Prices are in raw units (quote atomic units per base atomic unit). The profile carries its quote
 * asset; the base mint's decimals are not known to this module, so a display scales prices by
 * 10^(baseDecimals - quoteDecimals) itself.
 *
 * Every trade row of the mint in the window is accounted for: placed in a bin, or counted under the
 * reason it was left out. Dust (at or below the caller's base-unit threshold, which has no default)
 * is left out on purpose, so a one-unit trade at an absurd price cannot stretch the range over the
 * real volume. A row without both exact amounts, with an unestablished quote asset, with an unusable
 * payload or without a usable time might belong in any bin, so it makes the profile partial: every
 * bin is then a lower bound. A window in which no trade could be placed carries no profile at all;
 * an empty window is unavailable, never a flat profile of zeros.
 *
 * Volume is counted as recorded. Self-matched or wash trades are real on-chain volume and are not
 * judged here; transfers are not trades and add nothing.
 */

import { denominationKey, quoteDenomination, type Denomination } from "@bark/solana";
import type { MetricEvent } from "./metrics.js";

/** Largest bin count a profile accepts. */
export const MAX_VOLUME_PROFILE_BINS = 1_000;

/** An exact nonnegative price: raw quote units per raw base unit, in lowest terms. */
export interface VolumeProfilePrice {
  numerator: bigint;
  /** Always positive. */
  denominator: bigint;
}

/** One measure split by the side the trader took; total includes the unknown side. */
export interface VolumeProfileSplit<T> {
  buy: T;
  sell: T;
  /** The decoder could not establish the side. */
  unknownSide: T;
  total: T;
}

export interface VolumeProfileBin {
  /** Inclusive lower bound. */
  low: VolumeProfilePrice;
  /** Exclusive upper bound, except in the last bin, which includes it. */
  high: VolumeProfilePrice;
  /** Base units traded. */
  base: VolumeProfileSplit<bigint>;
  /** Raw quote units traded, in the profile's quote asset. */
  quote: VolumeProfileSplit<bigint>;
  trades: VolumeProfileSplit<number>;
  /** Ids of the trades placed here, by block time, then id. */
  tradeIds: string[];
}

export interface VolumeProfilePointOfControl {
  /** The lowest-priced bin carrying the most base volume. */
  bin: number;
  /** Every bin carrying that same base volume, ascending; more than one means the maximum is shared. */
  tiedBins: number[];
  /** Base units in each of those bins. */
  base: bigint;
}

export interface VolumeProfileHistogram {
  /** Lowest and highest placed price. */
  low: VolumeProfilePrice;
  high: VolumeProfilePrice;
  /** binCount equal-width bins, lowest price first, or one bin when every placed trade has the same price. */
  bins: VolumeProfileBin[];
  /** Measured on base volume. */
  pointOfControl: VolumeProfilePointOfControl;
  /** Totals over the placed trades. */
  base: VolumeProfileSplit<bigint>;
  quote: VolumeProfileSplit<bigint>;
  trades: VolumeProfileSplit<number>;
  /** Block times of the earliest and latest placed trade. */
  firstTradeAt: number;
  lastTradeAt: number;
}

export interface VolumeProfileCoverage {
  /** Distinct trade rows of the mint whose block time is in the window, usable or not. */
  inWindow: number;
  /** Placed in a bin. */
  placed: number;
  /** Base amount at or below the dust threshold; left out on purpose. */
  dust: number;
  /** No exact base or quote amount, so no exact price. */
  missingAmount: number;
  /** Quote asset not established, so the trade cannot share the price axis. */
  unknownDenomination: number;
  /** An established quote asset other than the requested one; left out on purpose. */
  otherDenomination: number;
  /** Unusable row: missing id, payload not an object, amounts not nonnegative bigints, or an invalid side. */
  malformed: number;
  /** Trade rows of the mint anywhere in the input without a usable block time: any of them may belong to the window. */
  untimed: number;
  /** Repeats of a trade id of the mint already seen anywhere in the input, with identical content; left out. */
  duplicates: number;
}

/** observed: every row in the window is placed or left out on purpose. partial: every bin is a lower bound. */
export type VolumeProfileStatus = "observed" | "partial" | "unavailable";
export type VolumeProfileUnavailable =
  /** No trade row of the mint in the window, and none without a usable time. */
  | "no-trades"
  /** Rows that may belong to the window exist, but none could be placed. */
  | "no-placeable-trades"
  /** Placeable trades in more than one quote asset, and no quote asset was requested. */
  | "mixed-denomination"
  /** One trade id of the mint carries two different contents somewhere in the input, so its time and amounts are not established. */
  | "conflicting-occurrence";

export interface VolumeProfileWindow {
  /** Inclusive, Unix seconds. */
  start: number;
  /** Exclusive, Unix seconds. */
  end: number;
}

export interface VolumeProfileOptions {
  /** Matched against each trade's block time. */
  window: VolumeProfileWindow;
  /** Equal-width price bins between the lowest and highest placed price, 1 to MAX_VOLUME_PROFILE_BINS. */
  binCount: number;
  /**
   * Inclusive dust ceiling in base units: a trade moving this many base units or fewer is left out.
   * 0n keeps every trade with a positive base amount. Required.
   */
  dustThreshold: bigint;
  /** Quote asset of the profile. Without it every placeable trade must share one established quote asset. */
  quote?: Denomination;
}

export interface VolumeProfile {
  mint: string;
  window: VolumeProfileWindow;
  binCount: number;
  dustThreshold: bigint;
  status: VolumeProfileStatus;
  /** Why the window carries no profile; null unless status is unavailable. */
  reason: VolumeProfileUnavailable | null;
  /** The requested quote asset, else the one every placed trade shares; null when neither is established. */
  quote: Denomination | null;
  coverage: VolumeProfileCoverage;
  /** Null when unavailable: no volume was measured, which is not the same as none. */
  histogram: VolumeProfileHistogram | null;
}

interface PlacedTrade {
  id: string;
  at: number;
  side: "buy" | "sell" | undefined;
  base: bigint;
  quote: bigint;
  price: VolumeProfilePrice;
}

type LeftOut = "dust" | "missingAmount" | "unknownDenomination" | "otherDenomination" | "malformed";

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

function reduced(numerator: bigint, denominator: bigint): VolumeProfilePrice {
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

function less(a: VolumeProfilePrice, b: VolumeProfilePrice): boolean {
  return a.numerator * b.denominator < b.numerator * a.denominator;
}

/** binCount is a checked integer of at most MAX_VOLUME_PROFILE_BINS. */
function countUnits(count: number): bigint {
  let units = 0n;
  for (let i = 0; i < count; i += 1) units += 1n;
  return units;
}

function emptyAmounts(): VolumeProfileSplit<bigint> {
  return { buy: 0n, sell: 0n, unknownSide: 0n, total: 0n };
}

function emptyCounts(): VolumeProfileSplit<number> {
  return { buy: 0, sell: 0, unknownSide: 0, total: 0 };
}

function sideOf(side: PlacedTrade["side"]): "buy" | "sell" | "unknownSide" {
  return side ?? "unknownSide";
}

/**
 * Every field this module reads, so a replayed id can be told apart from a conflicting one. An object
 * in a field is never a usable value, and it may not convert to text, so only its type is compared.
 */
function occurrenceOf(event: MetricEvent): string {
  const payload = typeof event.payload === "object" && event.payload !== null
    ? event.payload as Record<string, unknown> : {};
  return [event.blockTime, typeof event.payload, payload.baseSize, payload.quoteSize, payload.quoteMint,
    payload.quoteDecimals, payload.side]
    .map(value => value === null ? "null"
      : typeof value === "object" || typeof value === "function" ? typeof value : typeof value + ":" + String(value))
    .join("|");
}

function classify(
  event: MetricEvent,
  dust: bigint,
  requested: string | null,
): LeftOut | { trade: PlacedTrade; denomination: Denomination; key: string } {
  const payload = event.payload as Record<string, unknown> | null | undefined;
  if (typeof event.id !== "string" || event.id === "" || typeof payload !== "object" || payload === null) return "malformed";
  const { baseSize, quoteSize, side } = payload;
  if ((baseSize !== undefined && (typeof baseSize !== "bigint" || baseSize < 0n))
    || (quoteSize !== undefined && (typeof quoteSize !== "bigint" || quoteSize < 0n))
    || (side !== undefined && side !== "buy" && side !== "sell")) return "malformed";
  // A zero base amount has no price; it is always at or below the nonnegative threshold.
  if (baseSize !== undefined && baseSize <= dust) return "dust";
  if (baseSize === undefined || quoteSize === undefined) return "missingAmount";
  const denomination = quoteDenomination(payload.quoteMint, payload.quoteDecimals);
  const key = denominationKey(denomination);
  if (key === null) return "unknownDenomination";
  if (requested !== null && key !== requested) return "otherDenomination";
  return {
    trade: { id: event.id, at: event.blockTime, side, base: baseSize, quote: quoteSize, price: reduced(quoteSize, baseSize) },
    denomination,
    key,
  };
}

function histogramOf(placed: PlacedTrade[], binCount: number): VolumeProfileHistogram {
  placed.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  let low = placed[0]!.price;
  let high = low;
  for (const trade of placed) {
    if (less(trade.price, low)) low = trade.price;
    if (less(high, trade.price)) high = trade.price;
  }
  const flat = !less(low, high);
  const count = flat ? 1 : binCount;
  const units = countUnits(count);
  // Bound k is low + k * (high - low) / count, over the common denominator count * low.d * high.d.
  const step = high.numerator * low.denominator - low.numerator * high.denominator;
  const origin = low.numerator * units * high.denominator;
  const scale = units * low.denominator * high.denominator;
  const bins: VolumeProfileBin[] = [];
  let k = 0n;
  let lower = reduced(origin, scale);
  for (let bin = 0; bin < count; bin += 1) {
    k += 1n;
    const upper = bin === count - 1 ? high : reduced(origin + k * step, scale);
    bins.push({
      low: { ...lower }, high: { ...upper },
      base: emptyAmounts(), quote: emptyAmounts(), trades: emptyCounts(), tradeIds: [],
    });
    lower = upper;
  }

  const base = emptyAmounts();
  const quote = emptyAmounts();
  const trades = emptyCounts();
  for (const trade of placed) {
    // floor(count * (price - low) / (high - low)); the highest price belongs to the last bin.
    let at = 0;
    if (!flat) {
      const offset = trade.price.numerator * low.denominator - low.numerator * trade.price.denominator;
      const position = units * offset * high.denominator / (trade.price.denominator * step);
      at = Math.min(Number(position), count - 1);
    }
    const target = bins[at]!;
    const side = sideOf(trade.side);
    for (const split of [target.base, base]) { split[side] += trade.base; split.total += trade.base; }
    for (const split of [target.quote, quote]) { split[side] += trade.quote; split.total += trade.quote; }
    for (const split of [target.trades, trades]) { split[side] += 1; split.total += 1; }
    target.tradeIds.push(trade.id);
  }

  let most = -1n;
  let tiedBins: number[] = [];
  bins.forEach((bin, at) => {
    if (bin.base.total > most) { most = bin.base.total; tiedBins = [at]; }
    else if (bin.base.total === most) tiedBins.push(at);
  });
  return {
    low: { ...low },
    high: { ...high },
    bins,
    pointOfControl: { bin: tiedBins[0]!, tiedBins, base: most },
    base,
    quote,
    trades,
    firstTradeAt: placed[0]!.at,
    lastTradeAt: placed[placed.length - 1]!.at,
  };
}

/**
 * Volume profile of one mint's trades over one window.
 *
 * Invalid options are rejected; unusable trade rows are counted, never placed. The input is not
 * modified, and the output does not depend on its order.
 */
export function buildVolumeProfile(
  events: readonly MetricEvent[],
  mint: string,
  options: VolumeProfileOptions,
): VolumeProfile {
  if (!Array.isArray(events)) throw new TypeError("trade events must be an array");
  if (typeof mint !== "string" || mint.trim() === "") throw new TypeError("mint must be a nonempty string");
  const start = options?.window?.start;
  const end = options?.window?.end;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) {
    throw new RangeError("window must be integer Unix seconds with 0 <= start < end");
  }
  const binCount = options.binCount;
  if (!Number.isInteger(binCount) || binCount < 1 || binCount > MAX_VOLUME_PROFILE_BINS) {
    throw new RangeError("binCount must be an integer from 1 to " + MAX_VOLUME_PROFILE_BINS);
  }
  const dust = options.dustThreshold;
  if (typeof dust !== "bigint" || dust < 0n) throw new RangeError("dust threshold must be explicit nonnegative bigint base units");
  const asked = options.quote;
  if (asked !== undefined && (typeof asked !== "object" || asked === null || denominationKey(asked) === null)) {
    throw new RangeError("requested quote asset must be an established denomination");
  }
  const requested = asked === undefined ? null : denominationKey(asked);

  const coverage: VolumeProfileCoverage = {
    inWindow: 0, placed: 0, dust: 0, missingAmount: 0, unknownDenomination: 0,
    otherDenomination: 0, malformed: 0, untimed: 0, duplicates: 0,
  };
  const seen: Record<string, string> = Object.create(null);
  const quotes: Record<string, Denomination> = Object.create(null);
  const placed: PlacedTrade[] = [];
  let conflict = false;
  for (const event of events) {
    if (typeof event !== "object" || event === null || event.kind !== "trade" || event.mint !== mint) continue;
    if (typeof event.id === "string" && event.id !== "") {
      const occurrence = occurrenceOf(event);
      const known = seen[event.id];
      if (known !== undefined) {
        if (known === occurrence) coverage.duplicates += 1;
        else conflict = true;
        continue;
      }
      seen[event.id] = occurrence;
    }
    if (typeof event.blockTime !== "number" || !Number.isFinite(event.blockTime) || event.blockTime <= 0) {
      coverage.untimed += 1;
      continue;
    }
    if (event.blockTime < start || event.blockTime >= end) continue;
    coverage.inWindow += 1;
    const outcome = classify(event, dust, requested);
    if (typeof outcome === "string") {
      coverage[outcome] += 1;
      continue;
    }
    coverage.placed += 1;
    quotes[outcome.key] = outcome.denomination;
    placed.push(outcome.trade);
  }

  const established = Object.keys(quotes);
  const single = established.length === 1 ? quotes[established[0]!]! : null;
  const quote = asked !== undefined
    ? { mint: asked.mint, decimals: asked.decimals }
    : single === null ? null : { mint: single.mint, decimals: single.decimals };
  const reason: VolumeProfileUnavailable | null = conflict ? "conflicting-occurrence"
    : established.length > 1 ? "mixed-denomination"
      : placed.length === 0 ? (coverage.inWindow === 0 && coverage.untimed === 0 ? "no-trades" : "no-placeable-trades")
        : null;
  const gaps = coverage.missingAmount + coverage.unknownDenomination + coverage.malformed + coverage.untimed;
  return {
    mint,
    window: { start, end },
    binCount,
    dustThreshold: dust,
    status: reason !== null ? "unavailable" : gaps > 0 ? "partial" : "observed",
    reason,
    quote: reason === "mixed-denomination" ? null : quote,
    coverage,
    histogram: reason !== null ? null : histogramOf(placed, binCount),
  };
}
