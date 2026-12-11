/**
 * Launch configuration.
 *
 * Derived from two documented competitors: Raydium LaunchLab exposes supply-on-curve,
 * target, curve percentage, vesting, creator fee and post-migration policy (F25), and
 * Meteora DBC adds configurable multi-segment curves and a decaying fee schedule (F26).
 *
 * This module defines the minimum surface Bark needs, with bounds chosen so that every
 * configuration a creator can submit is either provably safe or rejected with a reason.
 */

export const LAMPORTS_PER_SOL = 1_000_000_000n;

export type FeeScheduleMode = "fixed" | "linear" | "exponential";
export type MigrationVenue = "cpmm" | "damm-v2" | "pumpswap";

/** Computational limit on materialized schedule rows. */
export const MAX_SCHEDULE_PERIODS = 100_000;

export interface FeeSchedule {
  /** How the fee decays after launch. */
  mode: FeeScheduleMode;
  /** Fee at the first period, in basis points. */
  cliffBps: number;
  /** Fee at and after the final period, in basis points. */
  floorBps: number;
  /** Number of decay steps. Must be at least 1 unless mode is fixed. */
  periods: number;
}

import { validateReserved, type ReservedSupply } from "./reserved.js";

export interface LaunchConfig {
  /** Total token supply in base units. */
  totalSupply: bigint;
  /** Share of supply sold on the curve, in basis points. */
  onCurveBps: number;
  /** Quote (lamports) to raise before graduation. */
  targetLamports: bigint;
  /** Protocol take, in basis points of every trade. */
  protocolFeeBps: number;
  /** Creator take, in basis points of every trade. */
  creatorFeeBps: number;
  /** Referrer take, in basis points of every trade. */
  referralFeeBps: number;
  feeSchedule: FeeSchedule;
  migration: MigrationVenue;
  /** Optional reserved supply released in stages after launch. */
  reserved?: ReservedSupply;
}

export type ConfigErrorCode =
  | "supply-zero"
  | "on-curve-out-of-range"
  | "target-too-small"
  | "fee-bps-invalid"
  | "fee-bps-negative"
  | "fee-bps-sum-too-high"
  | "schedule-cliff-out-of-range"
  | "schedule-floor-above-cliff"
  | "schedule-periods-invalid"
  | "schedule-exponential-needs-floor"
  | "reserved-overflows-supply"
  | "reserved-invalid";

export interface ConfigError {
  code: ConfigErrorCode;
  message: string;
}

/** Bounds chosen from the market and stated explicitly so they can be argued with. */
export const BOUNDS = {
  /** Below 10% the curve cannot price discovery; above 90% there is no float. */
  minOnCurveBps: 1_000,
  maxOnCurveBps: 9_000,
  /** Raydium's configurable floor is 24 SOL; matching it keeps launches comparable. */
  minTargetLamports: 24n * LAMPORTS_PER_SOL,
  /** A single trade may not fund dozens of recipients; 10% is the hard ceiling. */
  maxTotalFeeBps: 1_000,
  maxFeeBps: 500,
} as const;

const BPS = 10_000;

export function validateLaunchConfig(config: LaunchConfig): ConfigError[] {
  const errors: ConfigError[] = [];

  if (config.totalSupply <= 0n) {
    errors.push({ code: "supply-zero", message: "total supply must be positive" });
  }
  if (config.onCurveBps < BOUNDS.minOnCurveBps || config.onCurveBps > BOUNDS.maxOnCurveBps) {
    errors.push({
      code: "on-curve-out-of-range",
      message:
        "on-curve share must be between " + BOUNDS.minOnCurveBps + " and " +
        BOUNDS.maxOnCurveBps + " bps, got " + config.onCurveBps,
    });
  }
  if (config.targetLamports < BOUNDS.minTargetLamports) {
    errors.push({
      code: "target-too-small",
      message: "target must be at least " + BOUNDS.minTargetLamports.toString() + " lamports",
    });
  }

  const fees = [config.protocolFeeBps, config.creatorFeeBps, config.referralFeeBps];
  if (!fees.every(Number.isSafeInteger)) {
    errors.push({ code: "fee-bps-invalid", message: "fee rates must be integer basis points" });
  }
  if (fees.some((bps) => bps < 0)) {
    errors.push({ code: "fee-bps-negative", message: "fee rates cannot be negative" });
  }
  if (fees.some((bps) => bps > BOUNDS.maxFeeBps)) {
    errors.push({
      code: "fee-bps-sum-too-high",
      message: "no single fee may exceed " + BOUNDS.maxFeeBps + " bps",
    });
  }
  const total = fees.reduce((sum, bps) => sum + bps, 0);
  if (total > BOUNDS.maxTotalFeeBps) {
    errors.push({
      code: "fee-bps-sum-too-high",
      message: "combined fees are " + total + " bps, above the " + BOUNDS.maxTotalFeeBps + " bps ceiling",
    });
  }

  const { cliffBps, floorBps, periods } = config.feeSchedule;
  if (!Number.isInteger(cliffBps) || cliffBps < 0 || cliffBps > BPS) {
    errors.push({ code: "schedule-cliff-out-of-range", message: "cliff fee must be within 0..10000 bps" });
  }
  if (!Number.isInteger(floorBps) || floorBps < 0 || floorBps > cliffBps) {
    errors.push({
      code: "schedule-floor-above-cliff",
      message: "floor fee must be between 0 and the cliff fee",
    });
  }
  if (config.feeSchedule.mode !== "fixed" && (!Number.isSafeInteger(periods) || periods < 1 || periods > MAX_SCHEDULE_PERIODS)) {
    errors.push({ code: "schedule-periods-invalid", message: "a decaying schedule needs at least one period" });
  }
  if (config.feeSchedule.mode === "fixed" && periods !== 0) {
    errors.push({ code: "schedule-periods-invalid", message: "a fixed schedule must declare zero periods" });
  }
  if (config.feeSchedule.mode === "exponential" && floorBps === 0) {
    errors.push({
      code: "schedule-exponential-needs-floor",
      message: "an exponential decay needs a non-zero floor to converge on; use linear for a zero floor",
    });
  }

  if (config.reserved !== undefined) {
    if (config.onCurveBps + config.reserved.reservedBps > BPS) {
      errors.push({
        code: "reserved-overflows-supply",
        message:
          "on-curve share and reserved share total " +
          (config.onCurveBps + config.reserved.reservedBps) +
          " bps, above the whole supply",
      });
    }
    const reservedErrors = validateReserved(config.reserved);
    if (reservedErrors.length > 0) {
      errors.push({
        code: "reserved-invalid",
        message: reservedErrors.map((e) => e.code).join(", "),
      });
    }
  }

  return errors;
}

/** Throws unless the configuration is valid, so callers cannot ignore the reasons. */
export function assertLaunchConfig(config: LaunchConfig): void {
  const errors = validateLaunchConfig(config);
  if (errors.length > 0) {
    const detail = errors.map((e) => e.code + ": " + e.message).join("; ");
    throw new Error("invalid launch config - " + detail);
  }
}
