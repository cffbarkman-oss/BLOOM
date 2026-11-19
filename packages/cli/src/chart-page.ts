import type { Candle } from "@bark/chart";

const NL = String.fromCharCode(10);

export interface CandleSummary {
  candles: number;
  firstClose: number | null;
  lastClose: number | null;
  high: number | null;
  low: number | null;
  /** Change from first to last close, as a fraction; null with fewer than two candles. */
  change: number | null;
}

/**
 * What the chart is showing, in one line of numbers.
 *
 * Deliberately not a "performance" metric: a first-to-last change over whatever window the store
 * happens to hold is a description of the data, not a claim about the token.
 */
export function summariseCandles(candles: Candle[]): CandleSummary {
  if (candles.length === 0) {
    return { candles: 0, firstClose: null, lastClose: null, high: null, low: null, change: null };
  }
  const first = candles[0] as Candle;
  const last = candles[candles.length - 1] as Candle;
  const high = Math.max(...candles.map((candle) => candle.high));
  const low = Math.min(...candles.map((candle) => candle.low));
  return {
    candles: candles.length,
    firstClose: first.close,
    lastClose: last.close,
    high,
    low,
    change: candles.length < 2 || first.close === 0 ? null : (last.close - first.close) / first.close,
  };
}

export function renderCandleSummary(summary: CandleSummary, mint: string, store: string): string {
  const lines = ["token chart " + mint, "", "  store      " + store];
  if (summary.candles === 0) {
    lines.push("  no trades   nothing to draw for this mint in this store");
    return lines.join(NL);
  }
  lines.push(
    "  candles    " + summary.candles,
    "  close      " + (summary.firstClose as number).toPrecision(6) + " -> " + (summary.lastClose as number).toPrecision(6) +
      (summary.change === null ? " (change needs two candles)" : " (" + (summary.change * 100).toFixed(1) + "% over this window)"),
    "  range      " + (summary.low as number).toPrecision(6) + " .. " + (summary.high as number).toPrecision(6),
    "",
    "  chart only: identity, risks, concentration and launch state need config, so they are not shown",
    "  the percentage describes the stored window, not the token's life",
  );
  return lines.join(NL);
}
