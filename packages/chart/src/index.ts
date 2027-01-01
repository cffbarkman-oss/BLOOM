/**
 * @bark/chart - the data contract behind every chart surface.
 *
 * Candles come from trades, never from a price feed, so volume cannot be invented. Markers come
 * from the launch configuration, so a displayed fee change or reserve release cannot disagree with
 * what was signed. The terminal, the token page and the embeddable widget all read this contract.
 * Markers of the viewer's own trades and of a verified graduation come from observed chain events.
 * The Hyperliquid views are apart from this. They shape candles, marks and books that the venue reports.
 *
 * The chart modules below derive views from those candles (bar identity, percent scale, studies,
 * synthetic views, comparisons) or carry user state drawn over them (annotations, drawings). Each
 * keeps unknown and unavailable distinct from a value and never reads missing input as zero.
 */

import { assertCandles, type Candle } from "./candles.js";
import { renderCandlesSvg as drawCandlesSvg, type RenderOptions } from "./svg.js";

export * from "./candles.js";
export { formatPrice, formatTime, isStaticChartSvg, type ChartWindow, type RenderOptions } from "./svg.js";
export * from "./markers.js";
export * from "./trade-graduation-markers.js";
export * from "./bar-identity.js";
export * from "./percent-scale.js";
export * from "./studies.js";
export * from "./bar-closure.js";
export * from "./observed-samples.js";
export * from "./synthetic-views.js";
export * from "./compare.js";
export * from "./compare-summary.js";
export * from "./annotations.js";
export * from "./drawings.js";
export * from "./live-market-chart-session.js";
export * from "./hyperliquid-perp-view.js";

/**
 * Renders candles to an SVG string (see svg.ts). This is the only renderer the package exposes, and it
 * draws no series that `assertCandles` refuses: a broken series would otherwise be drawn confidently.
 */
export function renderCandlesSvg(candles: Candle[], options: RenderOptions = {}): string {
  assertCandles(candles);
  return drawCandlesSvg(candles, options);
}
