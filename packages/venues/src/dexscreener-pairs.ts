/**
 * Cross-venue snapshot from DEX Screener's pair list.
 *
 * The adapter in dexscreener.ts answers "one row per DEX" for a single token. This module answers the
 * other question - where does it trade, how deep, and how much do the venues disagree - and it does
 * not average the prices: two venues can disagree, and the spread is the data.
 */

import { asRecord, validateDexPairIdentity, validateVenuePairIdentity } from "./pair-identity.js";
import type { Observation } from "./observation.js";

export interface DexPairRow {
  venue: string;
  pairAddress: string;
  chainId: string;
  baseMint: string;
  quoteMint: string;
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
  /** Summed over pairs that carry a value: a floor if any pair lacks one. */
  liquidityUsd: number;
  volume24hUsd: number;
  /**
   * Pairs here without a usable USD liquidity, set only when there is one.
   * The pump.fun bonding-curve pairs read on 17 Dec 2026 published none.
   * When this equals `pairs`, the venue's liquidity is unknown.
   * Its `liquidityUsd` of 0 then measures nothing: show "unknown", never 0.
   */
  liquidityUnknownPairs?: number;
  /**
   * Pairs here without a usable USD 24h volume, set only when there is one.
   * When this equals `pairs`, the 24h volume is unknown: show "unknown", never 0.
   */
  volume24hUnknownPairs?: number;
}

export interface DexSpread {
  low: number;
  high: number;
  lowVenue: string;
  highVenue: string;
  ratio: number;
}

function isUsdNumber(value: unknown, positive = false): value is number {
  return typeof value === "number" && Number.isFinite(value) && (positive ? value > 0 : value >= 0);
}

export function numberOrNull(value: unknown, positive = false): number | null {
  const parsed = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return isUsdNumber(parsed, positive) ? parsed : null;
}

/**
 * A pair's USD liquidity, telling absence apart from bad data.
 * DexScreener omits `liquidity` on pairs it does not value (pump.fun curves).
 * An absent or null `liquidity` or `usd` is not published.
 * Any other value that is not a USD number is malformed.
 */
export function liquidityUsdOf(liquidity: unknown): number | "not-published" | "malformed" {
  if (liquidity === undefined || liquidity === null) return "not-published";
  const record = asRecord(liquidity);
  if (record === undefined) return "malformed";
  const usd = record.usd;
  if (usd === undefined || usd === null) return "not-published";
  return isUsdNumber(usd) ? usd : "malformed";
}

/** Shared outer-envelope guard. Only an explicit pairs:null (or empty list) means no pairs. */
export function readDexScreenerPairList(payload: unknown, allowNull = true): unknown[] {
  if (typeof payload === "object" && payload !== null && !Array.isArray(payload) && Object.hasOwn(payload, "pairs")) {
    const pairs = (payload as { pairs: unknown }).pairs;
    if (pairs === null && allowNull) return [];
    if (Array.isArray(pairs)) return pairs;
  }
  throw new Error("dex screener: expected an array or an object with a pairs array");
}

/** Parse either response shape; with a mint, retain only its Solana pairs and base-side prices. */
export function parseDexScreenerPairs(payload: unknown, mint?: string): DexPairParse {
  const list = Array.isArray(payload) ? payload : readDexScreenerPairList(payload);
  const pairs: DexPairRow[] = [];
  let skipped = 0;
  for (const entry of list) {
    const validation = validateDexPairIdentity(entry, mint === undefined ? {} : { chainId: "solana", mint });
    if (validation.status !== "valid") { skipped += 1; continue; }
    const record = entry as Record<string, unknown>;
    const { baseMint } = validation.identity;
    pairs.push({
      ...validation.identity,
      // DexScreener's USD price describes the base token, not the quote token.
      priceUsd: mint === undefined || baseMint === mint ? numberOrNull(record["priceUsd"], true) : null,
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
 * than a guess. Fewer than two priced venues means no spread - not a spread of one. Only prices for the same
 * chain and base token are comparable, even when no mint was specified during parsing.
 *
 * A venue with no valued pair has unknown liquidity, not none.
 * It sorts after all valued venues, then by volume.
 */
export function summariseDexVenues(pairs: DexPairRow[]): { venues: DexVenueSummary[]; spread: DexSpread | null } {
  const byVenue = new Map<string, DexVenueSummary>();
  const pricedVenues = new Set<string>();
  let low: DexPairRow | null = null;
  let high: DexPairRow | null = null;
  let comparable = true;
  for (const pair of pairs) {
    if (validateVenuePairIdentity(pair).status !== "valid") continue;
    const entry = byVenue.get(pair.venue) ?? { venue: pair.venue, pairs: 0, liquidityUsd: 0, volume24hUsd: 0 };
    entry.pairs += 1;
    if (isUsdNumber(pair.liquidityUsd)) entry.liquidityUsd += pair.liquidityUsd;
    else entry.liquidityUnknownPairs = (entry.liquidityUnknownPairs ?? 0) + 1;
    if (isUsdNumber(pair.volume24hUsd)) entry.volume24hUsd += pair.volume24hUsd;
    else entry.volume24hUnknownPairs = (entry.volume24hUnknownPairs ?? 0) + 1;
    if (!Number.isFinite(entry.liquidityUsd) || !Number.isFinite(entry.volume24hUsd)) {
      throw new RangeError("dex screener: venue totals must be finite");
    }
    byVenue.set(pair.venue, entry);
    if (!isUsdNumber(pair.priceUsd, true)) continue;
    pricedVenues.add(pair.venue);
    if (low !== null && (pair.chainId !== low.chainId || pair.baseMint !== low.baseMint)) comparable = false;
    if (low === null || pair.priceUsd < (low.priceUsd as number)) low = pair;
    if (high === null || pair.priceUsd > (high.priceUsd as number)
      || (pair.priceUsd === high.priceUsd && high.venue === low.venue && pair.venue !== low.venue)) high = pair;
  }
  // Unknown liquidity is not a low value: rank it after every valued venue.
  const unknownDepth = (venue: DexVenueSummary): number => venue.liquidityUnknownPairs === venue.pairs ? 1 : 0;
  const venues = [...byVenue.values()].sort((a, b) => unknownDepth(a) - unknownDepth(b)
    || b.liquidityUsd - a.liquidityUsd || b.volume24hUsd - a.volume24hUsd);
  let spread: DexSpread | null = null;
  if (comparable && pricedVenues.size >= 2 && low?.priceUsd != null && high?.priceUsd != null) {
    const ratio = high.priceUsd / low.priceUsd;
    // Both the ratio and the percentage displayed by consumers must be representable.
    if (Number.isFinite(ratio) && Number.isFinite((ratio - 1) * 100)) {
      spread = { low: low.priceUsd, high: high.priceUsd, lowVenue: low.venue, highVenue: high.venue, ratio };
    }
  }
  return { venues, spread };
}

export interface DexPairMeasurement {
  hasPair: boolean;
  liquidityUsd: number;
  volume24hUsd?: number;
}

/**
 * Strict complete evidence for capture, decay, and other liquidity observations.
 * Liquidity/volume describe the pair and may involve the requested mint on either
 * side (unlike base-specific prices). Any rejected pair makes the observation
 * unavailable: dropping a row could lower the measured maximum. Only an explicit
 * empty array, not a null/malformed envelope or a filtered list, proves empty.
 *
 * A pair with no published liquidity leaves the maximum unknown.
 * Its reason is "liquidity-not-published", not "malformed-response".
 * The pump.fun curves read on 17 Dec 2026 gave this.
 * A malformed or mismatched pair anywhere still decides the reason.
 * So a known provider gap never hides a broken response.
 */
export function measureDexScreenerPairs(
  payload: unknown, mint: string, includeVolume = true,
): Observation<DexPairMeasurement> | { status: "unavailable"; reason: "liquidity-not-published" } {
  let pairs: unknown[];
  try { pairs = readDexScreenerPairList(payload, false); }
  catch { return { status: "unavailable", reason: "malformed-response" }; }
  let liquidityUsd = 0;
  let volume24hUsd = 0;
  let unpublished = false;
  for (const pair of pairs) {
    const identity = validateDexPairIdentity(pair, { chainId: "solana", mint });
    if (identity.status !== "valid") {
      return { status: "unavailable", reason: identity.status === "mismatch" ? "mismatch" : "malformed-response" };
    }
    const row = asRecord(pair);
    const liquidity = liquidityUsdOf(row?.liquidity);
    if (liquidity === "malformed") return { status: "unavailable", reason: "malformed-response" };
    if (liquidity === "not-published") unpublished = true;
    else liquidityUsd = Math.max(liquidityUsd, liquidity);
    if (includeVolume) {
      const volume = asRecord(row?.volume)?.h24;
      if (!isUsdNumber(volume)) return { status: "unavailable", reason: "malformed-response" };
      volume24hUsd = Math.max(volume24hUsd, volume);
    }
  }
  if (unpublished) return { status: "unavailable", reason: "liquidity-not-published" };
  const value: DexPairMeasurement = { hasPair: pairs.length > 0, liquidityUsd, ...(includeVolume ? { volume24hUsd } : {}) };
  return pairs.length === 0 ? { status: "empty", value } : { status: "observed", value };
}
