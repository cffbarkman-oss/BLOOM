/**
 * @bark/chart - the data contract behind every chart surface.
 *
 * Candles come from trades, never from a price feed, so volume cannot be invented. Markers come
 * from the launch configuration, so a displayed fee change or reserve release cannot disagree with
 * what was signed. The terminal, the token page and the embeddable widget all read this contract.
 *
 * The chart modules below derive views from those candles (bar identity, percent scale, studies,
 * synthetic views, comparisons) or carry user state drawn over them (annotations, drawings). Each
 * keeps unknown and unavailable distinct from a value and never reads missing input as zero.
 */

export * from "./candles.js";
export * from "./svg.js";
export * from "./markers.js";
export * from "./bar-identity.js";
export * from "./percent-scale.js";
export * from "./studies.js";
export * from "./synthetic-views.js";
export * from "./compare.js";
export * from "./compare-summary.js";
export * from "./annotations.js";
export * from "./drawings.js";
