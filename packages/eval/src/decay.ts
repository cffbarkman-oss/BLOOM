/**
 * A decay rule for launch labels, after repeated snapshots kept returning unclear.
 *
 * The binary rule (dead below 500 USD, proven above 25,000) cannot classify a launch that persists at a few
 * thousand dollars, and three captures in forty minutes promoted none of ten. This rule asks a different
 * question: how much of the first observed liquidity is left after a horizon?
 *
 * The threshold is a decision, so it is written here as one: a pool that keeps less than 20% of its initial
 * liquidity after 24 hours is labelled rug. Before the horizon it is unclear, because a dip is not a death.
 * Nothing here labels a survivor: survival needs volume evidence the binary rule already handles.
 */

export interface LiquidityObservation {
  /** USD, at capture. */
  liquidityUsd: number;
  /** Unix seconds. */
  at: number;
}

export interface DecayOptions {
  /** Fraction of initial liquidity that must remain to avoid the rug label. */
  floorRatio?: number;
  /** Hours that must pass before decay is decisive. */
  horizonHours?: number;
}

export interface DecayDecision {
  verdict: "rug" | "unclear";
  decayed: boolean;
  /** current / initial, or null when initial is zero. */
  ratio: number | null;
  /** Hours between observations, or null when their timestamps are invalid or out of order. */
  elapsedHours: number | null;
  reason: string;
}

function isValidTimestamp(at: unknown): at is number {
  return typeof at === "number" && Number.isFinite(at) && at >= 0;
}

export function decayLabel(initial: LiquidityObservation, current: LiquidityObservation, options: DecayOptions = {}): DecayDecision {
  const floorRatio = options.floorRatio ?? 0.2;
  const horizonHours = options.horizonHours ?? 24;
  if (!(floorRatio > 0 && floorRatio < 1)) throw new Error("floorRatio must be between 0 and 1");
  if (!Number.isFinite(horizonHours) || !(horizonHours > 0)) throw new Error("horizonHours must be finite and positive");
  if (!Number.isFinite(initial.liquidityUsd) || initial.liquidityUsd <= 0) throw new Error("initial liquidity must be positive");
  if (!Number.isFinite(current.liquidityUsd) || current.liquidityUsd < 0) throw new Error("current liquidity cannot be negative");
  const ratio = current.liquidityUsd / initial.liquidityUsd;
  if (!isValidTimestamp(initial.at) || !isValidTimestamp(current.at) || current.at < initial.at) {
    return { verdict: "unclear", decayed: false, ratio, elapsedHours: null, reason: "invalid observation timestamps: expected finite nonnegative Unix seconds in chronological order" };
  }
  const elapsedHours = (current.at - initial.at) / 3_600;
  if (elapsedHours < horizonHours) return { verdict: "unclear", decayed: false, ratio, elapsedHours, reason: "before the horizon: " + elapsedHours.toFixed(1) + " of " + horizonHours + " hours" };
  if (ratio < floorRatio) return { verdict: "rug", decayed: true, ratio, elapsedHours, reason: "kept " + (ratio * 100).toFixed(1) + "% of initial liquidity after " + elapsedHours.toFixed(1) + " hours" };
  return { verdict: "unclear", decayed: false, ratio, elapsedHours, reason: "kept " + (ratio * 100).toFixed(1) + "% after the horizon; survival needs volume evidence" };
}
export interface DecayCandidateRecord {
  mint: string;
  /** Unix seconds. */
  capturedAt?: number;
  liquidityUsd?: number;
}

export interface DecaySelection<T extends DecayCandidateRecord> {
  /** Records that can be evaluated: a valid capture time and a positive first-observed liquidity. */
  candidates: T[];
  /** Records with a missing or invalid capture time; their age is unknown, so they are never aged by assumption. */
  skippedUntimed: number;
  /** Records without a finite positive liquidity baseline (including missing and zero observations). */
  skippedZeroLiquidity: number;
}

export function selectDecayCandidates<T extends DecayCandidateRecord>(records: T[]): DecaySelection<T> {
  const candidates: T[] = [];
  let skippedUntimed = 0;
  let skippedZeroLiquidity = 0;
  for (const record of records) {
    if (!isValidTimestamp(record.capturedAt)) { skippedUntimed += 1; continue; }
    if (typeof record.liquidityUsd !== "number" || !Number.isFinite(record.liquidityUsd) || record.liquidityUsd <= 0) { skippedZeroLiquidity += 1; continue; }
    candidates.push(record);
  }
  return { candidates, skippedUntimed, skippedZeroLiquidity };
}
