import type { DexSpread, DexVenueSummary } from "@bark/venues";

const NL = String.fromCharCode(10);
const WHERE = "renderVenueSpread: ";
const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * C0 and C1 controls (Unicode Cc) and the bidirectional controls. Either kind can rewrite or reorder
 * what a terminal shows, so printed names and typed pair text must hold neither.
 */
const CONTROL_CHARACTER = /[\p{Cc}\p{Bidi_Control}]/u;

// Each refusal names the field, never the value: a rejected value may itself hold a control character.
function objectAt(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(WHERE + field + " must be an object");
  }
  return value as Record<string, unknown>;
}

function textAt(value: unknown, field: string): string {
  if (typeof value !== "string") throw new TypeError(WHERE + field + " must be a string");
  if (value.trim().length === 0) throw new RangeError(WHERE + field + " must not be empty");
  if (CONTROL_CHARACTER.test(value)) throw new RangeError(WHERE + field + " must not hold a control character");
  return value;
}

function countAt(value: unknown, field: string): number {
  if (typeof value !== "number") throw new TypeError(WHERE + field + " must be a number");
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(WHERE + field + " must be a nonnegative safe integer");
  return value;
}

function usdAt(value: unknown, field: string): number {
  if (typeof value !== "number") throw new TypeError(WHERE + field + " must be a number");
  if (!Number.isFinite(value) || value < 0) throw new RangeError(WHERE + field + " must be a finite number >= 0");
  return value;
}

function priceAt(value: unknown, field: string): number {
  if (typeof value !== "number") throw new TypeError(WHERE + field + " must be a number");
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(WHERE + field + " must be a finite number > 0");
  return value;
}

/** How many of a venue's pairs lack a figure. Only undefined means none do: a null is malformed. */
function unknownPairsAt(value: unknown, pairs: number, field: string): number {
  if (value === undefined) return 0;
  const unknown = countAt(value, field);
  if (unknown > pairs) throw new RangeError(WHERE + field + " must not exceed pairs");
  return unknown;
}

function venueAt(list: unknown[], at: number): Required<DexVenueSummary> {
  const field = "venues[" + at + "]";
  // A hole is not a venue row, so it is refused by index.
  if (!Object.hasOwn(list, at)) throw new TypeError(WHERE + field + " is a hole; venues must not be sparse");
  const venue = objectAt(list[at], field);
  const name = textAt(venue.venue, field + ".venue");
  const pairs = countAt(venue.pairs, field + ".pairs");
  return {
    venue: name,
    pairs,
    liquidityUsd: usdAt(venue.liquidityUsd, field + ".liquidityUsd"),
    volume24hUsd: usdAt(venue.volume24hUsd, field + ".volume24hUsd"),
    liquidityUnknownPairs: unknownPairsAt(venue.liquidityUnknownPairs, pairs, field + ".liquidityUnknownPairs"),
    volume24hUnknownPairs: unknownPairsAt(venue.volume24hUnknownPairs, pairs, field + ".volume24hUnknownPairs"),
  };
}

function spreadAt(value: unknown): DexSpread {
  const spread = objectAt(value, "spread");
  const low = priceAt(spread.low, "spread.low");
  const high = priceAt(spread.high, "spread.high");
  if (low > high) throw new RangeError(WHERE + "spread.low must not exceed spread.high");
  const ratio = spread.ratio;
  if (typeof ratio !== "number") throw new TypeError(WHERE + "spread.ratio must be a number");
  if (!Number.isFinite(ratio) || ratio < 1) throw new RangeError(WHERE + "spread.ratio must be a finite number >= 1");
  // A finite ratio near Number.MAX_VALUE can still overflow as a percentage.
  if (!Number.isFinite((ratio - 1) * 100)) throw new RangeError(WHERE + "spread.ratio is too large to print as a percentage");
  return {
    low,
    high,
    lowVenue: textAt(spread.lowVenue, "spread.lowVenue"),
    highVenue: textAt(spread.highVenue, "spread.highVenue"),
    ratio,
  };
}

/** Whole US dollars; adding 0 turns -0 into 0, so a zero total never prints as "-0". */
function usdText(value: number): string {
  return (Math.round(value) + 0).toLocaleString("en-US");
}

/**
 * A venue total that never prints a missing figure as a measured one.
 *
 * With some pairs unknown the total is a lower bound, so it is rounded down: ">= 101" for 100.6 would
 * claim more than was measured. Its leading space keeps a wide floor apart from the column before it.
 */
function totalText(total: number, unknown: number, pairs: number): string {
  if (unknown === 0) return usdText(total);
  return unknown === pairs ? "unknown" : " >= " + usdText(Math.floor(total));
}

/**
 * The cross-venue view, as text.
 *
 * The spread is printed with both venues so a reader can check it. A venue total covers only the pairs
 * that publish the figure: it prints as ">= N" when some do not and as "unknown" when none does,
 * because a floor and a total are different claims.
 *
 * Every field is checked before anything is rendered. A wrong type throws TypeError and a value out
 * of range throws RangeError, so the view never shows NaN, Infinity, a blank venue or a control
 * character in place of a measurement.
 */
export function renderVenueSpread(input: {
  mint: string;
  venues: DexVenueSummary[];
  spread: DexSpread | null;
  pairs: number;
  unpriced: number;
  capturedAt: string;
}): string {
  const given = objectAt(input as unknown, "input");
  const mint = textAt(given.mint, "mint");
  const capturedAt = textAt(given.capturedAt, "capturedAt");
  const pairs = countAt(given.pairs, "pairs");
  const unpriced = countAt(given.unpriced, "unpriced");
  if (unpriced > pairs) throw new RangeError(WHERE + "unpriced must not exceed pairs");
  if (!Array.isArray(given.venues)) throw new TypeError(WHERE + "venues must be an array");
  const list: unknown[] = given.venues;
  const venues: Required<DexVenueSummary>[] = [];
  for (let at = 0; at < list.length; at += 1) venues.push(venueAt(list, at));
  const spread = given.spread === null ? null : spreadAt(given.spread);

  const lines: string[] = [];
  lines.push("venues " + mint);
  lines.push("");
  lines.push("  " + "venue".padEnd(12) + "pairs".padStart(6) + "liquidity usd".padStart(18) + "volume 24h".padStart(16));
  for (const venue of venues) {
    lines.push(
      "  " + venue.venue.padEnd(12) +
      String(venue.pairs).padStart(6) +
      totalText(venue.liquidityUsd, venue.liquidityUnknownPairs, venue.pairs).padStart(18) +
      totalText(venue.volume24hUsd, venue.volume24hUnknownPairs, venue.pairs).padStart(16),
    );
  }
  lines.push("");
  if (spread !== null) {
    const pct = (spread.ratio - 1) * 100;
    lines.push(
      "  spread    " + pct.toFixed(2) + "% between " + spread.lowVenue + " (low " + spread.low + ") and " +
      spread.highVenue + " (high " + spread.high + ")",
    );
    lines.push("  note      the spread is reported, not averaged: one price would hide both ends");
  } else if (venues.length < 2 || pairs - unpriced < 2) {
    lines.push("  spread    not measurable: fewer than two venues quoted a price");
  } else {
    // Pair-level coverage alone does not establish distinct comparable venues or
    // a representable ratio. Do not claim a specific missing-data reason.
    lines.push("  spread    not measurable: no comparable finite spread (venue coverage, identity or numeric limit)");
  }
  lines.push("  coverage  " + pairs + " pair(s), " + unpriced + " without a price");
  lines.push("", "  captured  " + capturedAt);
  return lines.join(NL);
}

/**
 * A Solana address is base58 and 32 to 44 characters; a symbol is short and usually alphanumeric.
 * Anything that is not a string primitive is not a mint, so the answer is false rather than a throw.
 */
export function looksLikeMint(value: unknown): boolean {
  return typeof value === "string" && BASE58_ADDRESS.test(value.trim());
}

/**
 * "SOL/USDC" -> "SOL"; a bare symbol stays itself.
 *
 * Whitespace around the pair and the base is dropped, as before. Any other control character
 * throws RangeError instead of being stripped: deleting it would silently turn what was typed into
 * a different lookup key. A value that is not a string throws TypeError.
 */
export function baseSymbolOf(pair: string): string {
  if (typeof pair !== "string") throw new TypeError("baseSymbolOf: the pair must be a string");
  const text = pair.trim();
  if (CONTROL_CHARACTER.test(text)) throw new RangeError("baseSymbolOf: the pair must not hold a control character");
  const [base] = text.split("/");
  return (base ?? text).trim();
}
