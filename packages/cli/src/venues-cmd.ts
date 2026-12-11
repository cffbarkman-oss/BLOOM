import type { DexSpread, DexVenueSummary } from "@bark/venues";

const NL = String.fromCharCode(10);

/**
 * The cross-venue view, as text.
 *
 * The spread is printed with both venues so a reader can check it; the totals are printed with the
 * note that they cover only priced pairs, because a floor and a total are different claims.
 */
export function renderVenueSpread(input: {
  mint: string;
  venues: DexVenueSummary[];
  spread: DexSpread | null;
  pairs: number;
  unpriced: number;
  capturedAt: string;
}): string {
  const lines: string[] = [];
  lines.push("venues " + input.mint);
  lines.push("");
  lines.push("  " + "venue".padEnd(12) + "pairs".padStart(6) + "liquidity usd".padStart(18) + "volume 24h".padStart(16));
  for (const venue of input.venues) {
    lines.push(
      "  " + venue.venue.padEnd(12) +
      String(venue.pairs).padStart(6) +
      Math.round(venue.liquidityUsd).toLocaleString("en-US").padStart(18) +
      Math.round(venue.volume24hUsd).toLocaleString("en-US").padStart(16),
    );
  }
  lines.push("");
  if (input.spread !== null) {
    const pct = (input.spread.ratio - 1) * 100;
    lines.push(
      "  spread    " + pct.toFixed(2) + "% between " + input.spread.lowVenue + " (low " + input.spread.low + ") and " +
      input.spread.highVenue + " (high " + input.spread.high + ")",
    );
    lines.push("  note      the spread is reported, not averaged: one price would hide both ends");
  } else if (input.venues.length < 2 || input.pairs - input.unpriced < 2) {
    lines.push("  spread    not measurable: fewer than two venues quoted a price");
  } else {
    // Pair-level coverage alone does not establish distinct comparable venues or
    // a representable ratio. Do not claim a specific missing-data reason.
    lines.push("  spread    not measurable: no comparable finite spread (venue coverage, identity or numeric limit)");
  }
  lines.push("  coverage  " + input.pairs + " pair(s), " + input.unpriced + " without a price");
  lines.push("", "  captured  " + input.capturedAt);
  return lines.join(NL);
}

/** A Solana address is base58 and 32-44 characters; a symbol is short and usually alphanumeric. */
export function looksLikeMint(value: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value.trim());
}

/** "SOL/USDC" -> "SOL"; a bare symbol stays itself. */
export function baseSymbolOf(pair: string): string {
  const [base] = pair.split("/");
  return (base ?? pair).trim();
}

