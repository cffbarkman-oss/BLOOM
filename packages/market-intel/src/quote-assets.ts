/**
 * Recognising a stock-paired pool from its name.
 *
 * Observed on 2026-11-23: a stonkfun pool named "SC / AAPLx" and two pump.fun pools quoted in "NVDAx". The quote
 * side is what identifies the pattern, so this module parses the name rather than trusting the venue. It is a
 * naming convention, not a chain fact: a token may be a real xStock or a copy, and the caller must verify the
 * mint before treating it as the asset it claims.
 */

export interface PoolNameParts {
  base: string;
  quote: string;
  /** True when the quote symbol follows the documented xStock naming pattern. */
  stockPaired: boolean;
}

/** The observed convention: one to six capitals ending in a lowercase x, at least two characters. */
export function isStockTicker(symbol: string): boolean {
  return /^[A-Z]{1,6}x$/.test(symbol) && symbol.length >= 2;
}

export function parsePoolName(name: string): PoolNameParts | null {
  const parts = name.split(" / ");
  if (parts.length !== 2) return null;
  const base = parts[0]!.trim();
  const quote = parts[1]!.trim();
  if (base.length === 0 || quote.length === 0) return null;
  return { base, quote, stockPaired: isStockTicker(quote) };
}
