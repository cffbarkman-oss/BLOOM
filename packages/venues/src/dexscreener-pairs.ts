/**
 * Cross-venue snapshot from DEX Screener's pair list.
 *
 * The adapter in dexscreener.ts answers "one row per DEX" for a single token. This module answers the
 * other question - where does it trade, how deep, and how much do the venues disagree - and it does
 * not average the prices: two venues can disagree, and the spread is the data.
 */

export interface DexPairRow {
  venue: string;
  pairAddress: string;
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
}

export interface DexPairParse {
  pairs: DexPairRow[];
  skipped: number;
}

export interface DexVenueSummary {
  venue: string;
  pairs: number;
  liquidityUsd: number;
  volume24hUsd: number;
}

export interface DexSpread {
  low: number;
  high: number;
  lowVenue: string;
  highVenue: string;
  ratio: number;
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/** Parse either shape: an object with a pairs array, or the bare array from token-pairs. */
export function parseDexScreenerPairs(payload: unknown): DexPairParse {
  // the API answers pairs: null for a token it does not index; that is an empty list, not a bad shape
  const list = Array.isArray(payload)
    ? payload
    : typeof payload === "object" && payload !== null && "pairs" in (payload as Record<string, unknown>)
      ? Array.isArray((payload as { pairs?: unknown }).pairs)
        ? ((payload as { pairs: unknown[] }).pairs)
        : (payload as { pairs?: unknown }).pairs === null
          ? []
          : null
      : null;
  if (list === null) throw new Error("dex screener: expected an array or an object with a pairs array");
  const pairs: DexPairRow[] = [];
  let skipped = 0;
  for (const entry of list) {
    if (typeof entry !== "object" || entry === null) { skipped += 1; continue; }
    const record = entry as Record<string, unknown>;
    const venue = typeof record["dexId"] === "string" ? record["dexId"] : null;
    const pairAddress = typeof record["pairAddress"] === "string" ? record["pairAddress"] : null;
    if (venue === null || pairAddress === null) { skipped += 1; continue; }
    pairs.push({
      venue,
      pairAddress,
      priceUsd: numberOrNull(record["priceUsd"]),
      liquidityUsd: numberOrNull((record["liquidity"] as { usd?: unknown } | undefined)?.usd),
      volume24hUsd: numberOrNull((record["volume"] as { h24?: unknown } | undefined)?.h24),
    });
  }
  return { pairs, skipped };
}

/**
 * Summarise by venue and report the price spread.
 *
 * Sums cover only pairs that carry the number, so an unvalued pair leaves the total a floor rather
 * than a guess. One priced pair means no spread - not a spread of one.
 */
export function summariseDexVenues(pairs: DexPairRow[]): { venues: DexVenueSummary[]; spread: DexSpread | null } {
  const byVenue = new Map<string, DexVenueSummary>();
  let low: DexPairRow | null = null;
  let high: DexPairRow | null = null;
  for (const pair of pairs) {
    const entry = byVenue.get(pair.venue) ?? { venue: pair.venue, pairs: 0, liquidityUsd: 0, volume24hUsd: 0 };
    entry.pairs += 1;
    if (pair.liquidityUsd !== null) entry.liquidityUsd += pair.liquidityUsd;
    if (pair.volume24hUsd !== null) entry.volume24hUsd += pair.volume24hUsd;
    byVenue.set(pair.venue, entry);
    if (pair.priceUsd === null) continue;
    if (low === null || pair.priceUsd < (low.priceUsd as number)) low = pair;
    if (high === null || pair.priceUsd > (high.priceUsd as number)) high = pair;
  }
  const venues = [...byVenue.values()].sort((a, b) => b.liquidityUsd - a.liquidityUsd || b.volume24hUsd - a.volume24hUsd);
  const spread: DexSpread | null = low !== null && high !== null && low.priceUsd !== high.priceUsd
    ? { low: low.priceUsd as number, high: high.priceUsd as number, lowVenue: low.venue, highVenue: high.venue, ratio: (high.priceUsd as number) / (low.priceUsd as number) }
    : null;
  return { venues, spread };
}
