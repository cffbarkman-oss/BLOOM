import { spreadBps, type ChainQuote } from "./chain-prices.js";

/**
 * An alert on venue disagreement.
 *
 * The four-price read showed the same pair within 23.8 bps on one pass and 108.7 bps on another. A spread
 * that widens past a threshold is the moment a routing or execution decision changes, so it is worth
 * telling someone - but only when it crosses, not on every read above the line, for the same reason the
 * graduation alert fires on transitions.
 */

export interface SpreadAlert {
  fire: boolean;
  spreadBps: number;
  above: boolean;
  reason: string;
  text: string | null;
}

export function spreadAlert(
  quotes: ChainQuote[],
  thresholdBps: number,
  previousAbove: boolean,
): SpreadAlert {
  if (quotes.length < 2) throw new Error("a spread alert needs at least two venues");
  if (!Number.isFinite(thresholdBps) || thresholdBps <= 0) throw new Error("threshold must be positive");
  const bps = spreadBps(quotes.map((quote) => quote.price));
  const above = bps >= thresholdBps;
  if (!above) return { fire: false, spreadBps: bps, above, reason: "below threshold", text: null };
  if (previousAbove) return { fire: false, spreadBps: bps, above, reason: "still above threshold", text: null };
  const low = quotes.reduce((a, b) => (a.price <= b.price ? a : b));
  const high = quotes.reduce((a, b) => (a.price >= b.price ? a : b));
  return {
    fire: true,
    spreadBps: bps,
    above,
    reason: "crossed the threshold",
    text: "venue spread " + bps.toFixed(1) + " bps (threshold " + thresholdBps + "): " + low.venue + " " + low.price.toFixed(4) + " vs " + high.venue + " " + high.price.toFixed(4),
  };
}
