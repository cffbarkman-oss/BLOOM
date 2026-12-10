/**
 * @bark/chart - the data contract behind every chart surface.
 *
 * Candles come from trades, never from a price feed, so volume cannot be invented. Markers come
 * from the launch configuration, so a displayed fee change or reserve release cannot disagree with
 * what was signed. The terminal, the token page and the embeddable widget all read this contract.
 */

export * from "./candles.js";
export * from "./svg.js";
export * from "./markers.js";
