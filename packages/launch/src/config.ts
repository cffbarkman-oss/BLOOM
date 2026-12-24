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
  | "supply-invalid"
  | "on-curve-out-of-range"
  | "target-too-small"
  | "target-invalid"
  | "fee-bps-invalid"
  | "fee-bps-negative"
  | "fee-bps-sum-too-high"
  | "schedule-mode-unknown"
  | "schedule-cliff-out-of-range"
  | "schedule-floor-above-cliff"
  | "schedule-periods-invalid"
  | "schedule-exponential-needs-floor"
  | "migration-venue-unknown"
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

/** SPL token supply and lamports are u64 on chain, so no transaction can carry a larger amount. */
const U64_MAX = 18_446_744_073_709_551_615n;

/** Every schedule mode and every venue, keyed so the compiler refuses a missing or an extra one. */
const SCHEDULE_MODES: Record<FeeScheduleMode, true> = { fixed: true, linear: true, exponential: true };
const MIGRATION_VENUES: Record<MigrationVenue, true> = { cpmm: true, "damm-v2": true, pumpswap: true };

/**
 * Lists every reason a configuration cannot be launched. An empty list means it is valid.
 *
 * Amounts must be bigints that fit in a u64 and every rate, share and count a whole number: a NaN, a
 * fraction, a value of the wrong type or an unknown mode or venue is a named reason here, not an
 * error at the point of payment. A fee rate of 0 is a whole number and stays valid. The one rate that
 * must be above 0 is the floor of an exponential schedule, as before: a linear or fixed schedule
 * states 0%.
 */
export function validateLaunchConfig(config: LaunchConfig): ConfigError[] {
  const errors: ConfigError[] = [];

  if (typeof config.totalSupply !== "bigint") {
    errors.push({ code: "supply-invalid", message: "total supply must be a bigint in base units" });
  } else if (config.totalSupply <= 0n) {
    errors.push({ code: "supply-zero", message: "total supply must be positive" });
  } else if (config.totalSupply > U64_MAX) {
    errors.push({ code: "supply-invalid", message: "total supply must fit in a u64" });
  }
  if (!Number.isSafeInteger(config.onCurveBps) || config.onCurveBps < BOUNDS.minOnCurveBps || config.onCurveBps > BOUNDS.maxOnCurveBps) {
    errors.push({
      code: "on-curve-out-of-range",
      message:
        "on-curve share must be a whole number between " + BOUNDS.minOnCurveBps + " and " +
        BOUNDS.maxOnCurveBps + " bps, got " + String(config.onCurveBps),
    });
  }
  if (typeof config.targetLamports !== "bigint") {
    errors.push({ code: "target-invalid", message: "target must be a bigint in lamports" });
  } else if (config.targetLamports < BOUNDS.minTargetLamports) {
    errors.push({
      code: "target-too-small",
      message: "target must be at least " + BOUNDS.minTargetLamports.toString() + " lamports",
    });
  } else if (config.targetLamports > U64_MAX) {
    errors.push({ code: "target-invalid", message: "target must fit in a u64" });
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
  // Summed only when every rate is a whole number: anything else is named above, and adding a
  // bigint to a number would throw.
  const total = fees.every(Number.isSafeInteger) ? fees.reduce((sum, bps) => sum + bps, 0) : 0;
  if (total > BOUNDS.maxTotalFeeBps) {
    errors.push({
      code: "fee-bps-sum-too-high",
      message: "combined fees are " + total + " bps, above the " + BOUNDS.maxTotalFeeBps + " bps ceiling",
    });
  }

  // A schedule that is not an object has no fields, so it fails the checks below and nothing throws.
  const { mode, cliffBps, floorBps, periods } =
    (typeof config.feeSchedule === "object" && config.feeSchedule !== null ? config.feeSchedule : {}) as FeeSchedule;
  if (typeof mode !== "string" || !Object.hasOwn(SCHEDULE_MODES, mode)) {
    errors.push({ code: "schedule-mode-unknown", message: "fee schedule mode must be fixed, linear or exponential" });
  }
  if (!Number.isInteger(cliffBps) || cliffBps < 0 || cliffBps > BPS) {
    errors.push({ code: "schedule-cliff-out-of-range", message: "cliff fee must be within 0..10000 bps" });
  }
  if (!Number.isInteger(floorBps) || floorBps < 0 || floorBps > cliffBps) {
    errors.push({
      code: "schedule-floor-above-cliff",
      message: "floor fee must be between 0 and the cliff fee",
    });
  }
  if (mode !== "fixed" && (!Number.isSafeInteger(periods) || periods < 1 || periods > MAX_SCHEDULE_PERIODS)) {
    errors.push({ code: "schedule-periods-invalid", message: "a decaying schedule needs at least one period" });
  }
  if (mode === "fixed" && periods !== 0) {
    errors.push({ code: "schedule-periods-invalid", message: "a fixed schedule must declare zero periods" });
  }
  if (mode === "exponential" && floorBps === 0) {
    errors.push({
      code: "schedule-exponential-needs-floor",
      message: "an exponential decay needs a non-zero floor to converge on; use linear for a zero floor",
    });
  }

  if (typeof config.migration !== "string" || !Object.hasOwn(MIGRATION_VENUES, config.migration)) {
    errors.push({ code: "migration-venue-unknown", message: "migration venue must be cpmm, damm-v2 or pumpswap" });
  }

  if (config.reserved !== undefined) {
    // The two shares are added only when both are numbers; validateReserved names anything else.
    const reservedBps = config.reserved === null ? undefined : config.reserved.reservedBps;
    const shares = typeof config.onCurveBps === "number" && typeof reservedBps === "number" ? config.onCurveBps + reservedBps : NaN;
    if (shares > BPS) {
      errors.push({
        code: "reserved-overflows-supply",
        message: "on-curve share and reserved share total " + shares + " bps, above the whole supply",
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
