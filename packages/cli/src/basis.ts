import type { BackpackBasis } from "@bark/venues";

const NL = String.fromCharCode(10);

/**
 * Parse a pair written the way a person writes it: SOL/USDC, SOL-USDC, SOL_USDC.
 *
 * Rejecting bad input loudly matters here because the alternative is defaulting to a pair the
 * user did not ask for, and then showing a confident number about the wrong market.
 */
export function parsePair(input: string): { base: string; quote: string } {
  const parts = input.trim().toUpperCase().split(/[\/_-]/).filter((part) => part.length > 0);
  if (parts.length !== 2) {
    throw new Error("a pair looks like SOL/USDC, got: " + input);
  }
  const [base, quote] = parts as [string, string];
  if (!/^[A-Z0-9]{2,10}$/.test(base) || !/^[A-Z0-9]{2,10}$/.test(quote) || base === quote) {
    throw new Error("not a pair: " + input);
  }
  return { base, quote };
}

/**
 * Render the basis with the two labels that must never be dropped: where the numbers came from,
 * and what the comparison is not. A number without its source is a rumour with more digits.
 */
export function renderBasis(basis: BackpackBasis, capturedAt: string): string {
  const lines = [
    "backpack " + basis.spotSymbol + " / " + basis.perpSymbol,
    "",
    "  spot       " + basis.spotPrice.toFixed(2),
    "  perpetual  " + basis.perpPrice.toFixed(2),
    "  basis      " + (basis.basisBps > 0 ? "+" : "") + basis.basisBps.toFixed(1) + " bps  (" + basis.direction + ")",
  ];
  if (basis.reason !== null) {
    lines.push("  note       " + basis.reason);
  }
  lines.push(
    "",
    "  source     Backpack Exchange public ticker, " + capturedAt,
    "  reading    both legs are one venue's marks: a funding signal, not an arbitrage",
  );
  return lines.join(NL);
}
