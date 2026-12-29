import type { BackpackBasis } from "@bark/venues";
import { detectGaps as seriesGaps, detectMetric, parseSeries as seriesParse, summarize as seriesSummarize, type Sample } from "@bark/series";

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
  // When it cannot measure, the venue returns 0 and a reason. That is not a flat basis.
  const measured = basis.reason === null && isUsablePrice(basis.spotPrice) && isUsablePrice(basis.perpPrice) && Number.isFinite(basis.basisBps);
  const lines = [
    "backpack " + basis.spotSymbol + " / " + basis.perpSymbol,
    "",
    "  spot       " + priceText(basis.spotPrice),
    "  perpetual  " + priceText(basis.perpPrice),
    "  basis      " + (measured ? (basis.basisBps > 0 ? "+" : "") + basis.basisBps.toFixed(1) + " bps  (" + basis.direction + ")" : "unavailable"),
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

export interface ChainBasis {
  venueSymbol: string;
  venuePrice: number | null;
  chainPrice: number | null;
  /** (venue - chain) / chain in basis points: positive means the venue is richer. Null is unavailable. */
  bps: number | null;
  direction: "venue-premium" | "venue-discount" | "flat" | "unavailable";
  reason: string | null;
}

function isUsablePrice(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/** Two decimals from 1 up and four significant digits below 1, so a small price never prints as 0.00. */
function priceText(price: number): string {
  if (!isUsablePrice(price)) return "unavailable";
  if (price >= 1) return price.toFixed(2);
  // toPrecision alone switches to exponent notation below 0.000001. toFixed does not, but stops at 100 decimals.
  const decimals = 3 - Number(price.toExponential(3).split("e")[1]);
  return decimals <= 100 ? price.toFixed(decimals) : price.toPrecision(4);
}

function measuredBps(venuePrice: number, chainPrice: number): number | null {
  if (!isUsablePrice(venuePrice) || !isUsablePrice(chainPrice)) return null;
  const raw = ((venuePrice - chainPrice) / chainPrice) * 10_000;
  if (!Number.isFinite(raw)) return null;
  // At magnitudes beyond safe integer tenths, Number already has coarser precision.
  // Avoid overflowing an otherwise finite spread solely to round its display.
  return Math.abs(raw) <= Number.MAX_SAFE_INTEGER / 10 ? Math.round(raw * 10) / 10 : raw;
}

/**
 * Venue price against a chain quote.
 *
 * The two legs are different objects: a Backpack ticker is an order book's last trade, and a
 * Jupiter quote is a route through AMMs for a specific size, with a slippage setting attached.
 * Comparing them is a spread observation - "the venue is richer than the route" - not an
 * arbitrage, and the size is part of the claim.
 */
export function chainBasis(venueSymbol: string, venuePrice: number, chainPrice: number): ChainBasis {
  const usableVenue = isUsablePrice(venuePrice) ? venuePrice : null;
  const usableChain = isUsablePrice(chainPrice) ? chainPrice : null;
  if (usableVenue === null || usableChain === null) {
    return { venueSymbol, venuePrice: usableVenue, chainPrice: usableChain, bps: null, direction: "unavailable", reason: "one leg has no usable price" };
  }
  const bps = measuredBps(usableVenue, usableChain);
  if (bps === null) {
    return { venueSymbol, venuePrice: usableVenue, chainPrice: usableChain, bps, direction: "unavailable", reason: "spread is not representable" };
  }
  return {
    venueSymbol, venuePrice, chainPrice, bps,
    direction: bps > 0 ? "venue-premium" : bps < 0 ? "venue-discount" : "flat",
    reason: null,
  };
}

export function renderChainBasis(basis: ChainBasis, order: { solIn: number; slippageBps: number }, capturedAt: string): string {
  const lines = [
    "venue vs chain " + basis.venueSymbol,
    "",
    "  venue      " + (basis.venuePrice?.toFixed(2) ?? "unavailable") + "  (Backpack ticker)",
    "  chain      " + (basis.chainPrice?.toFixed(2) ?? "unavailable") + "  (Jupiter route, " + order.solIn + " SOL in, slippage " + order.slippageBps + " bps)",
    "  basis      " + (basis.bps === null ? "unavailable" : (basis.bps > 0 ? "+" : "") + basis.bps.toFixed(1) + " bps  (" + basis.direction + ")"),
  ];
  if (basis.reason !== null) lines.push("  note       " + basis.reason);
  lines.push(
    "",
    "  source     Backpack public ticker and Jupiter lite-api, " + capturedAt,
    "  reading    a quote is size and route dependent: this is a spread at one size, not a price",
  );
  return lines.join(String.fromCharCode(10));
}


/** Refuses to summarise a file that says it holds a different metric. */
export function metricMismatch(text: string, expected: string): string | null {
  const scan = detectMetric(text);
  if (scan.metric !== null && scan.metric !== expected) {
    return "this file is a " + scan.metric + " series, not a " + expected + " series";
  }
  if (scan.seen.length > 1) {
    return "this file mixes metrics (" + scan.seen.join(", ") + "); refusing to summarise it as " + expected;
  }
  return null;
}

/** The one place a basis line is written, so a reader and a writer cannot drift apart. */
export function basisSeriesLine(at: string, sample: { bps: number; venuePrice: number; chainPrice: number }): string {
  if (!isUsableBasis(sample)) throw new Error("basis observation unavailable");
  return JSON.stringify({ at, metric: "basis", bps: sample.bps, venuePrice: sample.venuePrice, chainPrice: sample.chainPrice, symbol: "SOL_USDC", solIn: 1, slippageBps: 50 });
}

function isUsableBasis(sample: { bps: number; venuePrice: number; chainPrice: number }): boolean {
  return measuredBps(sample.venuePrice, sample.chainPrice) !== null &&
    Number.isFinite(sample.bps) && sample.bps >= -10_000;
}

export interface BasisSample {
  at: string;
  venuePrice: number;
  chainPrice: number;
  bps: number;
}

export interface BasisSummary {
  samples: number;
  meanBps: number;
  minBps: number;
  maxBps: number;
  p50Bps: number;
  spanSeconds: number;
}

/**
 * Summarise a series of spread samples.
 *
 * A median and a range, not a favourite number: a mean over four samples is arithmetic, not
 * evidence, and the span is printed so nobody reads twenty seconds as a day.
 */
export function summarizeBasis(samples: BasisSample[]): BasisSummary | null {
  const summary = seriesSummarize(asSamples(samples), "bps");
  if (summary === null) return null;
  return {
    samples: summary.samples,
    meanBps: summary.mean,
    minBps: summary.min,
    maxBps: summary.max,
    p50Bps: summary.median,
    spanSeconds: summary.spanSeconds,
  };
}

export function renderSeriesSummary(summary: BasisSummary, outPath: string): string {
  return [
    "",
    "series " + summary.samples + " samples over " + summary.spanSeconds + "s",
    "  median  " + (summary.p50Bps > 0 ? "+" : "") + summary.p50Bps.toFixed(1) + " bps",
    "  mean    " + (summary.meanBps > 0 ? "+" : "") + summary.meanBps.toFixed(1) + " bps",
    "  range   " + summary.minBps.toFixed(1) + " .. " + summary.maxBps.toFixed(1) + " bps",
    "  raw     " + outPath + " (one JSON object per line)",
    "  reading four samples are arithmetic, not evidence; the span is printed so nobody reads it as a day",
  ].join(String.fromCharCode(10));
}


export interface ParsedSeries {
  samples: BasisSample[];
  /** Lines that were not usable samples. Counted, because a silently skipped line is a lie by omission. */
  malformed: number;
}

/** Parses a JSONL series, keeping usable samples and counting the rest. */
export function parseSeries(text: string): ParsedSeries {
  const parsed = seriesParse(text, ["venuePrice", "chainPrice", "bps"]);
  const samples = parsed.samples.map((sample) => ({
    at: sample.at,
    venuePrice: sample.values.venuePrice as number,
    chainPrice: sample.values.chainPrice as number,
    bps: sample.values.bps as number,
  })).filter(isUsableBasis);
  return {
    malformed: parsed.malformed + parsed.samples.length - samples.length,
    samples,
  };
}

const asSamples = (samples: BasisSample[]): Sample[] =>
  samples.map((sample) => ({ at: sample.at, values: { bps: sample.bps, venuePrice: sample.venuePrice, chainPrice: sample.chainPrice } }));

export interface SeriesGap {
  afterAt: string;
  beforeAt: string;
  gapSeconds: number;
}

/**
 * Samples further apart than twice the expected interval.
 *
 * A gap is not missing data - it is a period when nobody was watching, and a spread history that
 * hides those periods is worse than one that admits them.
 */
export function detectGaps(samples: BasisSample[], expectedIntervalMs = 5000): SeriesGap[] {
  return seriesGaps(asSamples(samples), expectedIntervalMs);
}

export function renderSeriesReport(input: {
  summary: BasisSummary | null;
  gaps: SeriesGap[];
  malformed: number;
  path: string;
  expectedIntervalMs: number;
}): string {
  const lines: string[] = ["series report " + input.path, ""];
  if (input.summary === null) {
    lines.push("  no usable samples (" + input.malformed + " malformed line(s))");
    return lines.join(String.fromCharCode(10));
  }
  const summary = input.summary;
  lines.push(
    "  samples   " + summary.samples + " over " + summary.spanSeconds + "s (expected every " + input.expectedIntervalMs / 1000 + "s)",
    "  median    " + (summary.p50Bps > 0 ? "+" : "") + summary.p50Bps.toFixed(1) + " bps",
    "  mean      " + (summary.meanBps > 0 ? "+" : "") + summary.meanBps.toFixed(1) + " bps",
    "  range     " + summary.minBps.toFixed(1) + " .. " + summary.maxBps.toFixed(1) + " bps",
    "  malformed " + input.malformed + " line(s)",
  );
  if (input.gaps.length === 0) {
    lines.push("  gaps      none: no interval exceeded twice the expected sampling period");
  } else {
    lines.push("  gaps      " + input.gaps.length + " (nobody was watching):");
    for (const gap of input.gaps) {
      lines.push("              " + gap.afterAt + " -> " + gap.beforeAt + "  " + gap.gapSeconds + "s");
    }
  }
  return lines.join(String.fromCharCode(10));
}

