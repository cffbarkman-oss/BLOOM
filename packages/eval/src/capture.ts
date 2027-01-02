/**
 * Structured launch capture: the same binary rule as the first batches, but with the numbers in fields.
 *
 * The earlier labels carried measured liquidity only in prose, which made the decay rule unusable on them.
 * These records keep liquidityUsd, volume24hUsd and capturedAt as data, so a later observation can be compared
 * without parsing a sentence.
 */

import { replayCaptureRecords, type CaptureRecord, type CaptureReplay } from "./replay-capture-records.js";
import { isObservationTime, isUnitMint } from "./units.js";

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

export interface LaunchReplay {
  capture: CaptureReplay;
  /** One label per observation, by mint and then by capture time. Empty for a partial, truncated or
   * corrupt capture. For an unframed one the labels are there, but nothing shows that they are all of them. */
  labels: StructuredLabel[];
}

function isUsd(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** Reads a LaunchObservation, or the measurements that a StructuredLabel keeps. */
function launchObservation(record: CaptureRecord): LaunchObservation | null {
  const { mint, liquidityUsd, volume24hUsd, capturedAt } = record;
  if (!isUnitMint(mint) || !isUsd(liquidityUsd) || !isUsd(volume24hUsd) || !isObservationTime(capturedAt)) return null;
  const traded = liquidityUsd > 0 || volume24hUsd > 0;
  // A structured label drops hasPair. Its label does not depend on it: both numbers are zero without a pair.
  const hasPair = record.hasPair === undefined ? traded : record.hasPair;
  if (typeof hasPair !== "boolean" || (traded && !hasPair)) return null;
  return { mint, liquidityUsd, volume24hUsd, capturedAt, hasPair };
}

/**
 * Label every launch in a market capture again, from the recorded numbers alone.
 *
 * The same capture always gives the same labels. Nothing here reads a clock, a provider or a recorded verdict.
 * A repeated observation counts once. Two different observations of one mint at one time contradict each
 * other, so the capture is corrupt and labels nothing.
 */
export function replayLaunchCapture(text: string, verifier: string): LaunchReplay {
  const observations: { launch: LaunchObservation; line: number }[] = [];
  const capture = replayCaptureRecords(text, (record, line) => {
    const launch = launchObservation(record);
    if (launch === null) return "not a launch observation";
    observations.push({ launch, line });
    return null;
  });
  // The sort is stable, so the file's first copy of an observation is kept.
  observations.sort(({ launch: a }, { launch: b }) =>
    a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : a.capturedAt - b.capturedAt);

  const labels: StructuredLabel[] = [];
  let conflicts = 0;
  let conflictLine = Number.POSITIVE_INFINITY;
  let kept: LaunchObservation | undefined;
  for (const { launch, line } of observations) {
    if (kept === undefined || kept.mint !== launch.mint || kept.capturedAt !== launch.capturedAt) {
      kept = launch;
      labels.push(structuredLabel(launch, verifier));
    } else if (kept.liquidityUsd !== launch.liquidityUsd || kept.volume24hUsd !== launch.volume24hUsd || kept.hasPair !== launch.hasPair) {
      conflicts += 1;
      conflictLine = Math.min(conflictLine, line);
    }
  }
  if (conflicts > 0) {
    const reason = capture.status === "corrupt" ? capture.reason : "line " + conflictLine + ": a conflicting observation";
    return {
      capture: { ...capture, status: "corrupt", records: capture.records - conflicts, refused: capture.refused + conflicts, reason },
      labels: [],
    };
  }
  return { capture, labels: capture.status === "complete" || capture.status === "unframed" ? labels : [] };
}
