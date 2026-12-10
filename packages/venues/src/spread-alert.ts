import { translate, type Locale } from "@bark/i18n";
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
  locale: Locale = "en",
): SpreadAlert {
  if (quotes.length < 2) throw new Error(translate("alert.spread.two-venues-required", {}, locale));
  if (!Number.isFinite(thresholdBps) || thresholdBps <= 0) throw new Error(translate("alert.spread.positive-threshold-required", {}, locale));
  const bps = spreadBps(quotes.map((quote) => quote.price));
  const above = bps >= thresholdBps;
  if (!above) return { fire: false, spreadBps: bps, above, reason: translate("alert.spread.below-threshold", {}, locale), text: null };
  if (previousAbove) return { fire: false, spreadBps: bps, above, reason: translate("alert.spread.still-above", {}, locale), text: null };
  const low = quotes.reduce((a, b) => (a.price <= b.price ? a : b));
  const high = quotes.reduce((a, b) => (a.price >= b.price ? a : b));
  return {
    fire: true,
    spreadBps: bps,
    above,
    reason: translate("alert.spread.crossed-threshold", {}, locale),
    text: translate("alert.spread.observation", {
      spread: locale === "en" ? bps.toFixed(1) :
        new Intl.NumberFormat(locale, { useGrouping: false, minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(bps),
      threshold: String(thresholdBps), lowVenue: low.venue, highVenue: high.venue,
      lowPrice: locale === "en" ? low.price.toFixed(4) :
        new Intl.NumberFormat(locale, { useGrouping: false, minimumFractionDigits: 4, maximumFractionDigits: 4 }).format(low.price),
      highPrice: locale === "en" ? high.price.toFixed(4) :
        new Intl.NumberFormat(locale, { useGrouping: false, minimumFractionDigits: 4, maximumFractionDigits: 4 }).format(high.price),
    }, locale),
  };
}
