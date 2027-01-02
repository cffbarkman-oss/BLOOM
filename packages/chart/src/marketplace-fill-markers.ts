/**
 * Buy and sell markers for a market chart, made from the fills that a marketplace tape recorded.
 *
 * `marketplaceFillMarkers` is a pure function. Its `recorded` input is what `createMarketplaceFillTape(...).fills(...)`
 * of `@bark/stream` returns. That package depends on this one, so these types are structural. Call it again after
 * each read of the tape, and replace all markers.
 *
 * A fill gets a marker only when everything that the marker says is known:
 *
 *   - Market. Any fill of another mint, quote token or pool is left out silently.
 *   - Side. A buy never looks like a sell. An unknown side gets neither.
 *   - Price. The height is the exact ratio of the two traded amounts, rounded once, as for the bars of
 *     `createLiveMarketChartSession`. The stated price only tells that there is one. Without a price, without one of
 *     the amounts, with an amount of zero or with an unnamed quote token there is no height. It is never drawn at zero.
 *   - No doubt. Two observations can disagree. Or the decoder met bytes that it does not know.
 *
 * `withheld` lists each fill that gets no marker although it is, or may be, of this market. It gives the reason.
 * `unknown` counts those where something is not known. A rolled-back fill did not happen on the current fork, which
 * is known.
 *
 * Each marker carries the status of its own fill. On a stale, empty or unknown tape only finalized ones keep it, because
 * a rollback may have been missed. This covers a page that ages the tape's label by itself between two reads.
 *
 * The tape holds only the newest trades it saw. So a candle without a marker proves nothing.
 *
 * Nothing is read, kept, signed or sent here. The fills name no trader, so no marker does.
 */

import { bucketStart, isInterval, type Candle, type Interval } from "./candles.js";
import type { LiveChartCommitment, LiveChartMarket, LiveChartNetwork } from "./live-market-chart-session.js";
import type { ObservedMarker } from "./markers.js";
import { ratioToNearestNumber } from "./observed-samples.js";
import { MAX_MARKER_EVENTS } from "./trade-graduation-markers.js";

/** The label of the whole tape. It describes the feed, not this market. */
export type MarketplaceTapeLabel = "live" | "partial" | "stale" | "awaiting" | "rolled-back" | "empty" | "unknown";

/** How a fill with a marker stands. Only finalized is final. */
export type MarketplaceFillMarkerStatus = LiveChartCommitment | "stale";

/** One recorded fill. `MarketplaceFill` of `@bark/stream` satisfies it. Null means unknown, never zero. */
export interface RecordedMarketplaceFill {
  /** Unique in the list. */
  readonly id: string;
  readonly signature: string;
  readonly slot: number;
  /** Unix seconds from the block. */
  readonly blockTime: number | null;
  readonly mint: string | null;
  readonly pool: string | null;
  readonly side: "buy" | "sell" | "unknown";
  readonly status: MarketplaceFillMarkerStatus | "rolled-back";
  /** Raw units. */
  readonly baseSize: bigint | null;
  readonly quoteSize: bigint | null;
  readonly quoteMint: string | null;
  readonly price: number | null;
  /** Two observations of the transaction disagree. */
  readonly disputed: boolean;
  /** Set when the decoder met unknown bytes. The venue program may have changed. */
  readonly layout: "extended-unknown" | null;
  /** True for made-up trades. */
  readonly simulated: boolean;
}

/** One read of the tape. `MarketplaceFills` of `@bark/stream` satisfies it. */
export interface RecordedMarketplaceFills {
  readonly network: LiveChartNetwork;
  readonly freshness: { readonly label: MarketplaceTapeLabel };
  /** At most MAX_MARKER_EVENTS. */
  readonly fills: readonly RecordedMarketplaceFill[];
}

export interface MarketplaceFillMarkerInput {
  /** The network of the chart. Fills of another network are refused. */
  readonly network: LiveChartNetwork;
  /** As the chart shows it. Without a pool, all pools of the pair share the chart. */
  readonly market: Pick<LiveChartMarket, "mint" | "quoteMint" | "pool">;
  readonly interval: Interval;
  /** The candles on the chart, in any order. At most MAX_MARKER_EVENTS. */
  readonly candles: readonly Pick<Candle, "time">[];
  readonly recorded: RecordedMarketplaceFills;
}

/** One fill on the chart. Its `id` finds the rest of it on the tape's list. */
export interface MarketplaceFillMarker extends Omit<ObservedMarker, "evidence"> {
  readonly kind: "buy" | "sell";
  /** Unix seconds from the block. */
  readonly time: number;
  /** Raw quote units per raw base unit, like the prices of a candle. Always above zero. */
  readonly price: number;
  readonly baseSize: bigint;
  readonly quoteSize: bigint;
  readonly status: MarketplaceFillMarkerStatus;
  readonly simulated: boolean;
  /** The side, the status, and "simulated" for a made-up trade. */
  readonly label: string;
}

/**
 * Why a fill has no marker. The first one that applies is given.
 * rolled-back: its block was abandoned.
 * unknown-mint, unknown-pool: it may be of this market. The fill does not say.
 * disputed, unknown-layout: what it says may be wrong.
 */
export type MarketplaceFillWithheldReason =
  | "rolled-back" | "unknown-mint" | "unknown-pool" | "disputed" | "unknown-layout" | "unknown-side" | "unknown-price"
  | "unknown-time";

export interface WithheldMarketplaceFill {
  readonly id: string;
  readonly reason: MarketplaceFillWithheldReason;
}

export interface MarketplaceFillMarkers {
  readonly network: LiveChartNetwork;
  readonly mint: string;
  readonly interval: Interval;
  /** Show it with the markers. Unless it is live, fills may be missing. */
  readonly tape: MarketplaceTapeLabel;
  /** Oldest first. Within one second and slot, in the order of the tape. */
  readonly markers: readonly MarketplaceFillMarker[];
  readonly withheld: readonly WithheldMarketplaceFill[];
  /** How many of `withheld` lack a known fact. All but the rolled-back ones. */
  readonly unknown: number;
}

const NETWORKS = ["devnet", "localnet", "synthetic"] as const;
/** Under these labels a fill may still be current. Where it is not, the tape gave it the status "stale". */
const CURRENT_LABELS = ["live", "partial", "awaiting", "rolled-back"] as const;
const TAPE_LABELS = [...CURRENT_LABELS, "stale", "empty", "unknown"] as const;
const SIDES = ["buy", "sell", "unknown"] as const;
const STATUSES = ["processed", "confirmed", "finalized", "stale", "rolled-back"] as const;
/** SPL token amounts are unsigned 64-bit integers. */
const MAX_AMOUNT = 2n ** 64n - 1n;
/** Longer than any event id. */
const MAX_NAME_LENGTH = 256;

function fields(value: unknown, what: string): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null) throw new TypeError(what + " must be an object");
  return value as Readonly<Record<string, unknown>>;
}

/** A copy of the list. Its length is read once and bounded. Its iterator is not used. */
function listOf(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new TypeError(what + " must be an array");
  const given = value as readonly unknown[];
  const count = given.length;
  if (count > MAX_MARKER_EVENTS) throw new RangeError(what + " must hold at most " + MAX_MARKER_EVENTS + " entries");
  return Array.from({ length: count }, (_, at) => given[at]);
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], what: string): T {
  const found = allowed.find((each) => each === value);
  if (found === undefined) throw new RangeError(what + " must be one of " + allowed.join(", "));
  return found;
}

function named(value: unknown, what: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_NAME_LENGTH) {
    throw new RangeError(what + " must be a string of 1 to " + MAX_NAME_LENGTH + " characters");
  }
  return value;
}

function flag(value: unknown, what: string): boolean {
  if (typeof value !== "boolean") throw new TypeError(what + " must be a boolean");
  return value;
}

function isWhole(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Null for a value that the fill leaves open. */
function optional<T>(value: unknown, what: string, read: (value: unknown, what: string) => T): T | null {
  return value === undefined || value === null ? null : read(value, what);
}

/** Null for a number that measures nothing: zero, negative or not finite at all. Any other type is refused. */
function measured(value: unknown, what: string): number | null {
  if (typeof value !== "number") throw new TypeError(what + " must be a number, or null when it is unknown");
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** The same for raw units. No token account can hold more than MAX_AMOUNT. */
function rawUnits(value: unknown, what: string): bigint | null {
  if (typeof value !== "bigint") throw new TypeError(what + " must be a bigint, or null when it is unknown");
  return value > 0n && value <= MAX_AMOUNT ? value : null;
}

/** The buckets that have a candle. */
function candleStarts(candles: unknown, interval: Interval): Readonly<Record<number, true>> {
  const starts: Record<number, true> = Object.create(null) as Record<number, true>;
  for (const candle of listOf(candles, "candles")) {
    const { time } = fields(candle, "candle");
    if (!isWhole(time) || bucketStart(time, interval) !== time) {
      throw new RangeError("a candle does not start on the chart's interval");
    }
    starts[time] = true;
  }
  return starts;
}

/**
 * Places the recorded fills of one market on its chart. Throws TypeError or RangeError when the input is malformed, or
 * when the network is not devnet, localnet or synthetic. A fill that only leaves something open is withheld instead.
 * The result is frozen.
 */
export function marketplaceFillMarkers(input: MarketplaceFillMarkerInput): MarketplaceFillMarkers {
  const { network: givenNetwork, market, interval, candles, recorded } = input;
  const network = oneOf(givenNetwork, NETWORKS, "chart network");
  const { mint: givenMint, quoteMint: givenQuote, pool: givenPool } = fields(market, "chart market");
  const mint = named(givenMint, "chart mint");
  const quoteMint = named(givenQuote, "chart quote mint");
  const pool = optional(givenPool, "chart pool", named);
  if (!isInterval(interval)) throw new RangeError("unsupported candle interval");
  const starts = candleStarts(candles, interval);
  const { network: source, freshness, fills } = fields(recorded, "recorded fills");
  if (source !== network) throw new RangeError("the recorded fills are from another network than the chart");
  const tape = oneOf(fields(freshness, "tape freshness")["label"], TAPE_LABELS, "tape label");
  const current = CURRENT_LABELS.some((each) => each === tape);

  const markers: MarketplaceFillMarker[] = [];
  const withheld: WithheldMarketplaceFill[] = [];
  const seen: Record<string, true> = Object.create(null) as Record<string, true>;
  listOf(fills, "recorded fills").forEach((fill, at) => {
    const what = "fill " + at;
    // Each field is read only once below, so a marker shows the checked values.
    const given = fields(fill, what);
    const id = named(given["id"], what + " id");
    if (seen[id] === true) throw new RangeError(what + " has the id of an earlier fill");
    seen[id] = true;
    const fillMint = optional(given["mint"], what + " mint", named);
    const fillQuote = optional(given["quoteMint"], what + " quote mint", named);
    const fillPool = optional(given["pool"], what + " pool", named);
    if ((fillMint ?? mint) !== mint || (fillQuote ?? quoteMint) !== quoteMint || (pool !== null && (fillPool ?? pool) !== pool)) {
      return;
    }

    const signature = named(given["signature"], what + " signature");
    const slot = given["slot"];
    if (!isWhole(slot)) throw new RangeError(what + " slot must be a nonnegative safe integer");
    const side = oneOf(given["side"], SIDES, what + " side");
    const status = oneOf(given["status"], STATUSES, what + " status");
    const disputed = flag(given["disputed"], what + " disputed");
    const simulated = flag(given["simulated"], what + " simulated") || network === "synthetic";
    const time = optional(given["blockTime"], what + " block time", measured);
    const baseSize = optional(given["baseSize"], what + " base size", rawUnits);
    const quoteSize = optional(given["quoteSize"], what + " quote size", rawUnits);
    const priced = optional(given["price"], what + " price", measured) !== null && fillQuote !== null;
    const withhold = (reason: MarketplaceFillWithheldReason): void => { withheld.push(Object.freeze({ id, reason })); };

    if (status === "rolled-back") withhold("rolled-back");
    else if (fillMint === null) withhold("unknown-mint");
    else if (pool !== null && fillPool === null) withhold("unknown-pool");
    else if (disputed) withhold("disputed");
    else if (given["layout"] !== null) withhold("unknown-layout");
    else if (side === "unknown") withhold("unknown-side");
    else if (!priced || baseSize === null || quoteSize === null) withhold("unknown-price");
    else if (!isWhole(time)) withhold("unknown-time");
    else {
      const candleTime = bucketStart(time, interval);
      const shown = current || status === "finalized" ? status : "stale";
      markers.push(Object.freeze({
        id, network, mint, signature, slot, candleTime, hasCandle: starts[candleTime] === true, kind: side, time,
        price: ratioToNearestNumber(quoteSize, baseSize), baseSize, quoteSize, status: shown, simulated,
        label: side + ", " + shown + (simulated ? ", simulated" : ""),
      }));
    }
  });

  return Object.freeze({
    network, mint, interval, tape,
    markers: Object.freeze(markers.sort((a, b) => a.time - b.time || a.slot - b.slot)),
    withheld: Object.freeze(withheld),
    unknown: withheld.filter(({ reason }) => reason !== "rolled-back").length,
  });
}
