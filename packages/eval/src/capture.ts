/**
 * Structured launch capture: the same binary rule as the first batches, but with the numbers in fields.
 *
 * The earlier labels carried measured liquidity only in prose, which made the decay rule unusable on them.
 * These records keep liquidityUsd, volume24hUsd and capturedAt as data, so a later observation can be compared
 * without parsing a sentence.
 */

export const RUG_LIQUIDITY_USD = 500;
export const SURVIVOR_LIQUIDITY_USD = 25_000;
export const SURVIVOR_VOLUME_USD = 25_000;

export interface LaunchObservation {
  mint: string;
  /** USD at capture; zero when no pair exists. */
  liquidityUsd: number;
  /** 24h volume in USD at capture; zero when no pair exists. */
  volume24hUsd: number;
  /** Unix seconds. */
  capturedAt: number;
  /** True when the token had at least one pair. */
  hasPair: boolean;
}

export interface LaunchClassification {
  verdict: "rug" | "survivor" | "unclear";
  reason: string;
}

export function classifyLaunch(observation: LaunchObservation): LaunchClassification {
  if (!Number.isFinite(observation.liquidityUsd) || observation.liquidityUsd < 0) throw new Error("liquidity must be a non-negative number");
  if (!Number.isFinite(observation.volume24hUsd) || observation.volume24hUsd < 0) throw new Error("volume must be a non-negative number");
  if (!observation.hasPair || observation.liquidityUsd < RUG_LIQUIDITY_USD) {
    return { verdict: "rug", reason: "no tradeable pair or liquidity " + formatUsd(observation.liquidityUsd) + " at capture" };
  }
  if (observation.liquidityUsd >= SURVIVOR_LIQUIDITY_USD && observation.volume24hUsd >= SURVIVOR_VOLUME_USD) {
    return { verdict: "survivor", reason: "liquidity " + formatUsd(observation.liquidityUsd) + " and 24h volume " + formatUsd(observation.volume24hUsd) + " at capture" };
  }
  return { verdict: "unclear", reason: "liquidity " + formatUsd(observation.liquidityUsd) + " and 24h volume " + formatUsd(observation.volume24hUsd) + " at capture - neither dead nor proven" };
}

export function formatUsd(value: number): string {
  return Math.round(value).toLocaleString("en-US") + " USD";
}

export interface StructuredLabel {
  mint: string;
  verdict: "rug" | "survivor" | "unclear";
  verifier: string;
  labelledAt: string;
  notes: string;
  evidence: string[];
  liquidityUsd: number;
  volume24hUsd: number;
  capturedAt: number;
}

export function structuredLabel(observation: LaunchObservation, verifier: string): StructuredLabel {
  const classification = classifyLaunch(observation);
  return {
    mint: observation.mint,
    verdict: classification.verdict,
    verifier,
    labelledAt: new Date(observation.capturedAt * 1_000).toISOString(),
    notes: classification.reason,
    evidence: ["https://dexscreener.com/solana/" + observation.mint],
    liquidityUsd: observation.liquidityUsd,
    volume24hUsd: observation.volume24hUsd,
    capturedAt: observation.capturedAt,
  };
}
