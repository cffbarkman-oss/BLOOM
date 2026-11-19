import { launchPhase } from "@bark/tokenpage";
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
    "  chart only: identity, risks and concentration need config, so they are not shown",
    "  the percentage describes the stored window, not the token's life",
  );
  return lines.join(NL);
}

export interface LaunchFacts {
  targetLamports: bigint;
  raisedLamports: bigint;
  reservedReleasedBps: number;
}

export interface PageFacts {
  trades: number;
  candles: number;
  firstAt: number | null;
  lastAt: number | null;
  spanSeconds: number | null;
  lastPrice: number | null;
  /** The launch phase, when a launch config was supplied; null means not configured, not "curve". */
  phase: string | null;
  /** Facts the page would show that this command cannot know without config. */
  missing: string[];
}

/**
 * What a token page is, from a store alone.
 *
 * A page has identity, a phase, risks, concentration and a chart. From stored trades this can know
 * exactly two of those: how much activity there is, and over what window. The rest is listed as
 * missing rather than defaulted - "phase: unknown" printed is honest, "phase: curve" printed because
 * most tokens are on the curve is a fabrication with a friendly face.
 */
export function summarisePage(
  trades: Array<{ timestamp: number; price: number }>,
  candles: Array<{ time: number }>,
  launch: LaunchFacts | null = null,
): PageFacts {
  const times = trades.map((trade) => trade.timestamp).filter((time) => Number.isFinite(time));
  const firstAt = times.length === 0 ? null : Math.min(...times);
  const lastAt = times.length === 0 ? null : Math.max(...times);
  const lastPrice = trades.length === 0 ? null : (trades[trades.length - 1] as { price: number }).price;
  const missing = ["identity", "risk factors", "holder concentration", "authenticity"];
  if (launch === null) missing.unshift("launch phase");
  return {
    trades: trades.length,
    candles: candles.length,
    firstAt,
    lastAt,
    spanSeconds: firstAt === null || lastAt === null ? null : lastAt - firstAt,
    lastPrice,
    phase: launch === null ? null : launchPhase(launch),
    missing,
  };
}

export function renderPageFacts(facts: PageFacts, mint: string, store: string): string {
  const NL = String.fromCharCode(10);
  const lines = ["token " + mint, "", "  store      " + store];
  if (facts.trades === 0) {
    lines.push("  activity   no trades for this mint in this store");
  } else {
    const span = facts.spanSeconds === null ? "unknown" : facts.spanSeconds + "s between first and last trade";
    lines.push(
      "  trades     " + facts.trades,
      "  window     " + span,
      "  last price " + (facts.lastPrice as number).toPrecision(6),
    );
  }
  if (facts.phase !== null) {
    lines.push("  phase      " + facts.phase + " (from the supplied launch config)");
  }
  lines.push("", "  not shown  " + facts.missing.join(", ") + " (need config, not inferred)");
  return lines.join(NL);
}

