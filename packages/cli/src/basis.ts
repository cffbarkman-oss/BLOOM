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

export interface ChainBasis {
  venueSymbol: string;
  venuePrice: number;
  chainPrice: number;
  /** (venue - chain) / chain in basis points: positive means the venue is richer. */
  bps: number;
  direction: "venue-premium" | "venue-discount" | "flat";
  reason: string | null;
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
  if (!(venuePrice > 0) || !(chainPrice > 0)) {
    return { venueSymbol, venuePrice, chainPrice, bps: 0, direction: "flat", reason: "one leg has no usable price" };
  }
  const bps = Math.round(((venuePrice - chainPrice) / chainPrice) * 10_000 * 10) / 10;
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
    "  venue      " + basis.venuePrice.toFixed(2) + "  (Backpack ticker)",
    "  chain      " + basis.chainPrice.toFixed(2) + "  (Jupiter route, " + order.solIn + " SOL in, slippage " + order.slippageBps + " bps)",
    "  basis      " + (basis.bps > 0 ? "+" : "") + basis.bps.toFixed(1) + " bps  (" + basis.direction + ")",
  ];
  if (basis.reason !== null) lines.push("  note       " + basis.reason);
  lines.push(
    "",
    "  source     Backpack public ticker and Jupiter lite-api, " + capturedAt,
    "  reading    a quote is size and route dependent: this is a spread at one size, not a price",
  );
  return lines.join(String.fromCharCode(10));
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
  if (samples.length === 0) return null;
  const values = samples.map((sample) => sample.bps).sort((a, b) => a - b);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const mid = Math.floor(values.length / 2);
  const p50 = values.length % 2 === 0 ? ((values[mid - 1] as number) + (values[mid] as number)) / 2 : (values[mid] as number);
  const first = Date.parse(samples[0]?.at ?? "");
  const last = Date.parse(samples[samples.length - 1]?.at ?? "");
  return {
    samples: samples.length,
    meanBps: Math.round(mean * 10) / 10,
    minBps: values[0] as number,
    maxBps: values[values.length - 1] as number,
    p50Bps: Math.round(p50 * 10) / 10,
    spanSeconds: Number.isFinite(first) && Number.isFinite(last) ? Math.round((last - first) / 1000) : 0,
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
  const samples: BasisSample[] = [];
  let malformed = 0;
  for (const line of text.split(String.fromCharCode(10))) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    try {
      const record = JSON.parse(trimmed) as Partial<BasisSample>;
      const at = typeof record.at === "string" ? Date.parse(record.at) : Number.NaN;
      const usable =
        typeof record.at === "string" &&
        Number.isFinite(at) &&
        typeof record.venuePrice === "number" && Number.isFinite(record.venuePrice) &&
        typeof record.chainPrice === "number" && Number.isFinite(record.chainPrice) &&
        typeof record.bps === "number" && Number.isFinite(record.bps);
      if (!usable) {
        malformed += 1;
        continue;
      }
      samples.push({ at: record.at as string, venuePrice: record.venuePrice as number, chainPrice: record.chainPrice as number, bps: record.bps as number });
    } catch {
      malformed += 1;
    }
  }
  samples.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { samples, malformed };
}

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
  const gaps: SeriesGap[] = [];
  for (let index = 1; index < samples.length; index += 1) {
    const previous = samples[index - 1] as BasisSample;
    const current = samples[index] as BasisSample;
    const deltaMs = Date.parse(current.at) - Date.parse(previous.at);
    if (deltaMs > expectedIntervalMs * 2) {
      gaps.push({ afterAt: previous.at, beforeAt: current.at, gapSeconds: Math.round(deltaMs / 1000) });
    }
  }
  return gaps;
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

