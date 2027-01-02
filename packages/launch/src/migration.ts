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

// The readiness view reads this policy, so the package exports it from here. The two modules import each
// other, which is safe: neither calls the other while it loads.
export * from "./launch-migration-readiness.js";

const BPS = 10_000;

export type LeftoverReceiver = "creator" | "treasury" | "burn";
export type FeeKeyOwner = "creator" | "platform" | "split";

export interface MigrationConfig {
  venue: MigrationVenue;
  /** Share of surplus paid to the creator, in whole bps. */
  surplusCreatorBps: number;
  /** Share of surplus paid to the protocol, in whole bps. 0 is valid: the creator then takes the whole surplus. */
  surplusProtocolBps: number;
  /** Where unsold base tokens go. */
  leftoverReceiver: LeftoverReceiver;
  /** Share of the resulting LP position locked permanently, in whole bps. */
  lockBps: number;
  /** Who owns the fee stream of the locked position. A split key is refused when the creator's surplus share is 0. */
  feeKeyOwner: FeeKeyOwner;
}

export type MigrationErrorCode =
  | "venue-unknown"
  | "surplus-split-not-whole"
  | "surplus-bps-out-of-range"
  | "lock-bps-out-of-range"
  | "leftover-receiver-unknown"
  | "fee-key-owner-unknown"
  | "fee-key-split-without-platform-share"
  | "negative-amount";

export interface MigrationError {
  code: MigrationErrorCode;
  message: string;
}

/** Every venue, receiver and fee-key owner, keyed so the compiler refuses a missing or an extra one. */
const VENUES: Record<MigrationVenue, true> = { cpmm: true, "damm-v2": true, pumpswap: true };
const LEFTOVER_RECEIVERS: Record<LeftoverReceiver, true> = { creator: true, treasury: true, burn: true };
const FEE_KEY_OWNERS: Record<FeeKeyOwner, true> = { creator: true, platform: true, split: true };

function known<T extends string>(names: Record<T, true>, value: unknown): value is T {
  return typeof value === "string" && Object.hasOwn(names, value);
}

/** True for a whole number of basis points from 0 to 10000. */
function wholeBps(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= BPS;
}

/** True for an amount of lamports or base units: a bigint of zero or more. */
function isAmount(value: unknown): value is bigint {
  return typeof value === "bigint" && value >= 0n;
}

/** Refuses an amount that is not a bigint or is below zero. */
function nonNegative(value: unknown, label: string): void {
  if (!isAmount(value)) {
    throw new Error(label + " must be a non-negative bigint");
  }
}

/**
 * Lists every reason a migration policy cannot be used. An empty list means it is valid.
 *
 * Every share is a whole number of basis points. A protocol share of 0 is valid under every fee-key
 * owner, with the creator taking the whole surplus. A split fee key is refused only when the
 * creator's share is 0, as before.
 */
export function validateMigrationConfig(config: MigrationConfig): MigrationError[] {
  const errors: MigrationError[] = [];
  // A missing config has no fields, so it fails the checks below and nothing throws.
  config ??= {} as MigrationConfig;

  const split = typeof config.surplusCreatorBps === "number" && typeof config.surplusProtocolBps === "number"
    ? config.surplusCreatorBps + config.surplusProtocolBps
    : NaN;
  if (split !== BPS) {
    errors.push({
      code: "surplus-split-not-whole",
      message: "surplus split is " + split + " bps; it must be exactly 10000 so no surplus is unowned",
    });
  }
  if (!wholeBps(config.surplusCreatorBps) || !wholeBps(config.surplusProtocolBps)) {
    errors.push({
      code: "surplus-bps-out-of-range",
      message: "surplus shares must be whole numbers of basis points and cannot be negative",
    });
  }
  if (!wholeBps(config.lockBps)) {
    errors.push({ code: "lock-bps-out-of-range", message: "lock share must be a whole number within 0..10000 bps" });
  }
  // Only the creator's share is checked, as before. Checking the protocol's share too (the other
  // half of CLAUDE-money-curve-010) would refuse protocol 0 and creator 10000 under a split key,
  // the zero-fee split, which must stay valid (owner pick N6 of 8 Dec 2026; zero-fee spec row Z09).
  // Whether a split key may carry a 0 protocol share is the owner's decision.
  if (config.feeKeyOwner === "split" && config.surplusCreatorBps === 0) {
    errors.push({
      code: "fee-key-split-without-platform-share",
      message: "a split fee key needs a creator surplus share above 0 bps; a 0 bps protocol share is valid",
    });
  }
  if (!known(VENUES, config.venue)) {
    errors.push({ code: "venue-unknown", message: "migration venue must be cpmm, damm-v2 or pumpswap" });
  }
  if (!known(LEFTOVER_RECEIVERS, config.leftoverReceiver)) {
    errors.push({ code: "leftover-receiver-unknown", message: "leftover receiver must be creator, treasury or burn" });
  }
  if (!known(FEE_KEY_OWNERS, config.feeKeyOwner)) {
    errors.push({ code: "fee-key-owner-unknown", message: "fee key owner must be creator, platform or split" });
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
  /**
   * Separate inventory reserved for seeding the pool, in base units. It must be stated, as 0n when
   * the pool is seeded with none: a missing amount is refused, not read as zero.
   */
  poolBase: bigint;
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
 *
 * The two shares must be whole basis points that sum to exactly 10000. The protocol amount takes
 * whatever the creator is not paid, so a shorter split would hand it the unowned part as dust.
 */
export function splitSurplus(
  // The surplus is read from the quote side alone; the base inventory is not needed here.
  input: Pick<MigrationInput, "quoteReserveLamports" | "thresholdLamports"> & Partial<MigrationInput>,
  config: MigrationConfig,
  creatorCarry = 0n,
): SurplusSplit {
  // A negative reserve or threshold is a wrong account read: -5 over -10 would pass as a surplus of 5.
  nonNegative(input.quoteReserveLamports, "quote reserve");
  nonNegative(input.thresholdLamports, "threshold");
  if (!wholeBps(config.surplusCreatorBps) || !wholeBps(config.surplusProtocolBps)) {
    throw new Error("surplus shares must be whole numbers of basis points within 0..10000");
  }
  const split = config.surplusCreatorBps + config.surplusProtocolBps;
  if (split !== BPS) {
    throw new Error("surplus split is " + split + " bps; it must be exactly 10000 so no surplus is unowned");
  }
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
  // Every amount is stated and none is negative. A missing pool inventory is refused, not planned as zero.
  nonNegative(input.quoteReserveLamports, "quote reserve");
  nonNegative(input.thresholdLamports, "threshold");
  nonNegative(input.leftoverBase, "leftover");
  nonNegative(input.poolBase, "pool inventory");

  return {
    venue: config.venue,
    poolQuoteLamports: input.thresholdLamports,
    poolBaseAmount: input.poolBase,
    surplus: splitSurplus(input, config),
    leftover: { amount: input.leftoverBase, receiver: config.leftoverReceiver },
    lock: { bps: config.lockBps, feeKeyOwner: config.feeKeyOwner },
  };
}

/**
 * True when the plan accounts for every lamport and every base unit it was given: the pool gets
 * exactly the threshold and the stated inventory, the surplus is the rest of the reserve, and the
 * two surplus shares sum to it. An input with no stated pool inventory balances against no plan.
 *
 * Every planned amount must be a bigint of zero or more. The sums alone are not enough: a pool
 * funded above the reserve closes them with a negative surplus. The surplus `dust` is not an amount
 * that is paid, and it can be negative, so it is not checked.
 */
export function planBalances(plan: MigrationPlan, input: MigrationInput): boolean {
  const { surplus, creator, protocol, creatorCarry } = plan.surplus;
  return (
    [plan.poolQuoteLamports, plan.poolBaseAmount, plan.leftover.amount, surplus, creator, protocol, creatorCarry].every(isAmount) &&
    plan.poolQuoteLamports === input.thresholdLamports &&
    plan.poolQuoteLamports + surplus === input.quoteReserveLamports &&
    plan.poolBaseAmount === input.poolBase && plan.leftover.amount === input.leftoverBase &&
    creator + protocol === surplus
  );
}
