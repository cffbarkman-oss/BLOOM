/**
 * The sells of one market, as rows for a marketplace page.
 *
 * The input is one reading of a marketplace fill tape (`tape.fills(maxAgeMs, gaps)` in @bark/stream). The tape knows how
 * each trade stands. This module picks the fills of one market and repeats what the tape says about them. A label
 * can get weaker here, never stronger.
 *
 * - Side. A row is a known sell, or a fill whose side is unknown. Such a fill may be a sell. So it is listed, and it
 *   says "unknown". A known buy is never listed.
 * - Filled. Partial stays partial and unknown stays unknown. Full needs a landed trade that completed its order.
 * - Finality. It is the status of this very fill. Only "finalized" is final. A rolled-back sell did not happen.
 * - Dispute. Two observations of the transaction disagree. The side and every amount then read unknown, whatever the
 *   first one said. That includes a disputed buy, because the other observation may call it a sell.
 * - Market. A fill of another market is left out. One that lacks its token or the pool that was asked for is counted,
 *   not listed. A pool alone does not tell which of its two tokens was sold.
 *
 * A reading gets old. A host that keeps one passes it again with a new `freshness`, from the tape itself or from
 * `ageLiveTapeFreshness`. Once that is stale, every row that is not final reads stale as well. When it names a gap in
 * the feed, that holds for the rows up to the end of the gap.
 *
 * Null always means unknown, never zero. Nothing is fetched, kept, signed or sent here. No row names a wallet.
 */

import {
  eventId, type LiveTapeFreshness, type LiveTapeNetwork, type MarketplaceFill, type MarketplaceFills, type MarketplaceFillStatus,
} from "@bark/stream";

/** The market that a page shows. On another network, the same mint is a different market. */
export interface MarketplaceSellMarket {
  readonly network: LiveTapeNetwork;
  readonly mint: string;
  /** The address of one curve or pool. Without it, the rows cover every market of the token on the tape. */
  readonly pool?: string;
}

/** One trade of an order, not the sum of the order. Amounts are exact, in raw units. */
export interface MarketplaceSellRow extends Pick<MarketplaceFill, "id" | "signature" | "slot" | "index" | "blockTime" |
  "source" | "pool" | "filled" | "quoteSize" | "quoteMint" | "quoteDecimals" | "remainingBaseSize" |
  "remainingQuoteSize" | "disputed" | "layout" | "simulated"> {
  /** That of the market. In a disputed row, only the first observation is sure to name it. */
  readonly mint: string;
  /** Count a row as a sell only when it says "sell". */
  readonly side: "sell" | "unknown";
  /** For a rolled-back row, the amounts say what was undone. Null only in a disputed row. */
  readonly baseSize: bigint | null;
  readonly finality: MarketplaceFillStatus;
}

export interface MarketplaceSellRows {
  readonly market: { readonly network: LiveTapeNetwork; readonly mint: string; readonly pool: string | null };
  /** Of the tape, at the time of the reading. */
  readonly revision: number;
  /** The tape as a whole, with all its markets. Show it with the rows. Unless it is live or empty, a sell may be missing. */
  readonly tape: Pick<LiveTapeFreshness, "label" | "ageMs" | "gapEnd">;
  /** Newest first, in the order of the tape. */
  readonly rows: readonly MarketplaceSellRow[];
  /** Fills that may be sells of this market, but do not name their market. Above zero, the list may lack a sell. */
  readonly unknownMarketFills: number;
}

const NETWORKS = ["devnet", "localnet", "synthetic"] as const;
/** Under these labels, the tape still vouches for rows that are not final. */
const CURRENT = ["live", "partial", "awaiting", "rolled-back"] as const;
const LABELS = [...CURRENT, "stale", "empty", "unknown"] as const;
const SIDES = ["buy", "sell", "unknown"] as const;
const FILLED = ["partial", "full", "unknown"] as const;
const LANDED = ["processed", "confirmed", "finalized"] as const;
const STATUSES = [...LANDED, "stale", "rolled-back"] as const;
const LAYOUTS = ["extended-unknown", null] as const;
const NO_AMOUNTS = {
  baseSize: null, quoteSize: null, quoteMint: null, quoteDecimals: null, remainingBaseSize: null, remainingQuoteSize: null,
} as const;

const oneOf = <T>(known: readonly T[], value: unknown): value is T => known.some(each => each === value);
const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null;
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isName = (value: unknown): value is string => typeof value === "string" && value !== "";
const isNameOrNull = (value: unknown): value is string | null => value === null || isName(value);
const isUnitsOrNull = (value: unknown): value is bigint | null => value === null || (typeof value === "bigint" && value >= 0n);

/** Takes a detached value, so a field that was checked cannot change afterwards. */
function checkedFill(value: unknown): MarketplaceFill {
  if (!isObject(value)) throw new TypeError("A marketplace fill must be an object");
  const { id, signature, source, index, slot, blockTime, mint, pool, side, filled, status, baseSize, quoteSize, quoteMint,
    quoteDecimals, remainingBaseSize, remainingQuoteSize, disputed, layout, simulated } = value;
  const isPlaced = isName(signature) && isName(source) && isCount(index) && isCount(slot) && isCount(blockTime) &&
    id === eventId(signature, index, source as MarketplaceFill["source"], "trade") && isNameOrNull(mint) && isNameOrNull(pool);
  const isLabelled = oneOf(SIDES, side) && oneOf(FILLED, filled) && oneOf(STATUSES, status) && oneOf(LAYOUTS, layout) &&
    typeof disputed === "boolean" && typeof simulated === "boolean";
  // The tape takes no trade without a base amount.
  const isSized = typeof baseSize === "bigint" && baseSize > 0n && isUnitsOrNull(quoteSize) && isNameOrNull(quoteMint) &&
    (quoteDecimals === null || (isCount(quoteDecimals) && quoteDecimals <= 255)) &&
    isUnitsOrNull(remainingBaseSize) && isUnitsOrNull(remainingQuoteSize);
  if (!isPlaced || !isLabelled || !isSized) throw new TypeError("A marketplace fill has a missing or malformed field");
  return value as unknown as MarketplaceFill;
}

/** The label belongs to the fills only when both have the same revision. */
function tapeOf(freshness: unknown, revision: number): MarketplaceSellRows["tape"] {
  if (!isObject(freshness)) throw new TypeError("A marketplace reading needs the freshness of its tape");
  const { label, ageMs, gapEnd, revision: described } = freshness;
  const isAge = ageMs === null || (typeof ageMs === "number" && Number.isFinite(ageMs) && ageMs >= 0);
  if (!oneOf(LABELS, label) || !isAge || !(gapEnd === null || gapEnd === "open" || isCount(gapEnd)) || !isCount(described)) {
    throw new TypeError("The freshness of a marketplace tape is malformed");
  }
  return Object.freeze(described === revision ? { label, ageMs, gapEnd } : { label: "stale", ageMs: null, gapEnd: "open" });
}

/** Null when the fill does not say enough to tell. */
function isOfMarket({ mint, pool }: MarketplaceFill, market: MarketplaceSellRows["market"]): boolean | null {
  if ((mint !== null && mint !== market.mint) || (market.pool !== null && pool !== null && pool !== market.pool)) return false;
  return mint === null || (market.pool !== null && pool === null) ? null : true;
}

/** No rollback undoes a finalized trade, so it outlives a tape that stopped. For any other, the tape may have missed
 * one. It is then not current, or a gap in its feed ends at that slot or later. */
function finalityOf({ status, slot }: MarketplaceFill, { label, gapEnd }: MarketplaceSellRows["tape"]): MarketplaceFillStatus {
  const isCovered = oneOf(CURRENT, label) && (gapEnd === null || (gapEnd !== "open" && slot > gapEnd));
  return (status === "processed" || status === "confirmed") && !isCovered ? "stale" : status;
}

function filledOf(fill: MarketplaceFill, finality: MarketplaceFillStatus): MarketplaceFill["filled"] {
  const { filled, disputed, remainingBaseSize: base, remainingQuoteSize: quote } = fill;
  if (filled === "partial" || (base !== null && base > 0n) || (quote !== null && quote > 0n)) return "partial";
  const isComplete = filled === "full" && (base !== null || quote !== null) && !disputed && oneOf(LANDED, finality);
  return isComplete ? "full" : "unknown";
}

function sellRow(fill: MarketplaceFill, tape: MarketplaceSellRows["tape"], market: MarketplaceSellRows["market"]): MarketplaceSellRow {
  const { id, signature, slot, index, blockTime, source, pool, disputed, layout, simulated } = fill;
  const { baseSize, quoteSize, quoteMint, quoteDecimals, remainingBaseSize, remainingQuoteSize } = fill;
  const { network, mint } = market;
  const finality = finalityOf(fill, tape);
  return Object.freeze({
    id, signature, slot, index, blockTime, source, mint, pool, disputed, layout, finality, filled: filledOf(fill, finality),
    side: fill.side === "sell" && !disputed ? "sell" : "unknown", simulated: simulated || network === "synthetic",
    ...(disputed ? NO_AMOUNTS : { baseSize, quoteSize, quoteMint, quoteDecimals, remainingBaseSize, remainingQuoteSize }),
  });
}

/**
 * The recorded sells of one market, each with the labels of the tape. It throws, and gives no rows at all, when the
 * reading is malformed, lists one fill twice or is of another network than the market. Mainnet is refused.
 */
export function marketplaceSellRows(reading: MarketplaceFills, market: MarketplaceSellMarket): MarketplaceSellRows {
  const { network, mint, pool = null } = market;
  if (!oneOf(NETWORKS, network)) throw new TypeError("Marketplace sell rows are for devnet, localnet or synthetic trades only");
  if (!isName(mint) || !isNameOrNull(pool)) throw new TypeError("A market needs its mint, and a pool address if it names one");
  // A copy reads every field once. It also drops getters, prototypes and iterators of the caller.
  const read: unknown = structuredClone(reading);
  if (!isObject(read) || !isCount(read.revision) || !Array.isArray(read.fills)) throw new TypeError("A marketplace reading is malformed");
  if (read.network !== network) throw new Error("The marketplace reading is of another network");
  const { revision } = read;
  const wanted = Object.freeze({ network, mint, pool });
  const tape = tapeOf(read.freshness, revision);

  // Array.from also visits the holes of a sparse list. Each of them is refused, not skipped.
  const fills = Array.from(read.fills as readonly unknown[], checkedFill);
  const seen: Record<string, true> = Object.create(null);
  for (const { id } of fills) {
    if (seen[id] === true) throw new Error("A marketplace reading lists one fill twice");
    seen[id] = true;
  }
  const possible = fills.filter(({ side, disputed }) => side !== "buy" || disputed);
  const rows = possible.filter(fill => isOfMarket(fill, wanted) === true).reverse().map(fill => sellRow(fill, tape, wanted));
  return Object.freeze({
    market: wanted, revision, tape, rows: Object.freeze(rows),
    unknownMarketFills: possible.filter(fill => isOfMarket(fill, wanted) === null).length,
  });
}
