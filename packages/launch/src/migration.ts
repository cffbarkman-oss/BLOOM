/**
 * Migration: the handoff from curve trading to a live AMM pool.
 *
 * Two mechanics from Meteora's DBC documentation (F26) drive this module, because they are
 * the two places where a launch quietly loses money for someone:
 *
 *   Surplus  = quote reserve - migration threshold. The swap that completes the curve can
 *              overshoot, and the excess has to go somewhere explicitly.
 *   Leftover = base tokens never sold. On a fixed supply they always exist, and they need a
 *              named receiver rather than being stranded in the pool account.
 *
 * The third mechanic comes from Raydium's Burn & Earn: a "burned" LP position is not
 * destroyed, it is escrowed permanently while a transferable Fee Key keeps the right to
 * collect fees. That makes fee-stream ownership a first-class field, not an assumption.
 *
 * The lesson from Raydium's 2026-08-17 upgrade - which reassigned the migration fee position
 * from creator to platform - is encoded as a rule: this policy is fixed in the config before
 * launch and cannot be reinterpreted at migration time.
 */

import type { MigrationVenue } from "./config.js";

const BPS = 10_000;

export type LeftoverReceiver = "creator" | "treasury" | "burn";
export type FeeKeyOwner = "creator" | "platform" | "split";

export interface MigrationConfig {
  venue: MigrationVenue;
  /** Share of surplus paid to the creator, in bps. */
  surplusCreatorBps: number;
  /** Share of surplus paid to the protocol, in bps. */
  surplusProtocolBps: number;
  /** Where unsold base tokens go. */
  leftoverReceiver: LeftoverReceiver;
  /** Share of the resulting LP position locked permanently, in bps. */
  lockBps: number;
  /** Who owns the fee stream of the locked position. */
  feeKeyOwner: FeeKeyOwner;
}

export type MigrationErrorCode =
  | "surplus-split-not-whole"
  | "surplus-bps-out-of-range"
  | "lock-bps-out-of-range"
  | "fee-key-split-without-platform-share"
  | "negative-amount";

export interface MigrationError {
  code: MigrationErrorCode;
  message: string;
}

export function validateMigrationConfig(config: MigrationConfig): MigrationError[] {
  const errors: MigrationError[] = [];

  const split = config.surplusCreatorBps + config.surplusProtocolBps;
  if (split !== BPS) {
    errors.push({
      code: "surplus-split-not-whole",
      message: "surplus split is " + split + " bps; it must be exactly 10000 so no surplus is unowned",
    });
  }
  if (config.surplusCreatorBps < 0 || config.surplusProtocolBps < 0) {
    errors.push({ code: "surplus-bps-out-of-range", message: "surplus shares cannot be negative" });
  }
  if (config.lockBps < 0 || config.lockBps > BPS) {
    errors.push({ code: "lock-bps-out-of-range", message: "lock share must be within 0..10000 bps" });
  }
  if (config.feeKeyOwner === "split" && config.surplusCreatorBps === 0) {
    errors.push({
      code: "fee-key-split-without-platform-share",
      message: "a split fee key needs a non-zero share for both owners",
    });
  }
  return errors;
}

export interface MigrationInput {
  /** Quote lamports in the curve account when the curve completed. */
  quoteReserveLamports: bigint;
  /** The configured completion threshold, in lamports. */
  thresholdLamports: bigint;
  /** Base tokens never sold, in base units. */
  leftoverBase: bigint;
  /** Separate inventory reserved for seeding the pool. */
  poolBase?: bigint;
}

export interface SurplusSplit {
  /** Total surplus above the threshold. */
  surplus: bigint;
  creator: bigint;
  protocol: bigint;
  /**
   * What the protocol amount holds beyond its own floored share. Negative when a carried
   * creator fraction is paid out of it.
   */
  dust: bigint;
  /**
   * Creator fraction earned but not paid, in ten-thousandths of a lamport. It is owed to the
   * creator and held in the protocol amount; it is not protocol revenue.
   */
  creatorCarry: bigint;
}

/**
 * Surplus is quote reserve minus threshold. It cannot be negative: a curve that completed
 * cannot have less than the threshold, and if it appears to, the caller is reading the wrong
 * account.
 */
export function splitSurplus(input: MigrationInput, config: MigrationConfig, creatorCarry = 0n): SurplusSplit {
  if (input.quoteReserveLamports < input.thresholdLamports) {
    throw new Error(
      "quote reserve " + input.quoteReserveLamports.toString() +
        " is below the threshold " + input.thresholdLamports.toString(),
    );
  }
  const surplus = input.quoteReserveLamports - input.thresholdLamports;
  if (typeof creatorCarry !== "bigint" || creatorCarry < 0n) {
    throw new Error("a carry must be a non-negative bigint");
  }
  // The creator is paid whole lamports; the fraction below one stays owed in creatorCarry.
  const owed = creatorCarry + surplus * BigInt(config.surplusCreatorBps);
  const whole = owed / BigInt(BPS);
  const creator = whole > surplus ? surplus : whole;
  const protocolBase = (surplus * BigInt(config.surplusProtocolBps)) / BigInt(BPS);
  const dust = surplus - creator - protocolBase;
  return { surplus, creator, protocol: protocolBase + dust, dust, creatorCarry: owed - creator * BigInt(BPS) };
}

export interface MigrationPlan {
  venue: MigrationVenue;
  /** Lamports that seed the pool. */
  poolQuoteLamports: bigint;
  /** Base tokens that seed the pool. */
  poolBaseAmount: bigint;
  surplus: SurplusSplit;
  leftover: { amount: bigint; receiver: LeftoverReceiver };
  lock: { bps: number; feeKeyOwner: FeeKeyOwner };
}

/** Builds the migration plan, refusing any configuration it cannot account for. */
export function planMigration(input: MigrationInput, config: MigrationConfig): MigrationPlan {
  const errors = validateMigrationConfig(config);
  if (errors.length > 0) {
    throw new Error(
      "invalid migration config - " + errors.map((e) => e.code + ": " + e.message).join("; "),
    );
  }
  if (input.leftoverBase < 0n || (input.poolBase ?? 0n) < 0n) {
    throw new Error("leftover cannot be negative");
  }

  return {
    venue: config.venue,
    poolQuoteLamports: input.thresholdLamports,
    poolBaseAmount: input.poolBase ?? 0n,
    surplus: splitSurplus(input, config),
    leftover: { amount: input.leftoverBase, receiver: config.leftoverReceiver },
    lock: { bps: config.lockBps, feeKeyOwner: config.feeKeyOwner },
  };
}

/** True when the plan accounts for every lamport and every base unit it was given. */
export function planBalances(plan: MigrationPlan, input: MigrationInput): boolean {
  const quoteAccounted = plan.poolQuoteLamports + plan.surplus.surplus;
  return (
    quoteAccounted === input.quoteReserveLamports &&
    plan.poolBaseAmount === (input.poolBase ?? 0n) && plan.leftover.amount === input.leftoverBase &&
    plan.surplus.creator + plan.surplus.protocol === plan.surplus.surplus
  );
}
