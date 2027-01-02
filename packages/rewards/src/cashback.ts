/**
 * Volume-tiered cashback.
 *
 * Shape taken from BONKbot's published table (F29): 13 tiers from Iron at 5% to Platinum III at
 * 25%, selected by trailing volume. Axiom does the same with 7 tiers and a multiplier (F35).
 *
 * The invariant that matters for Bark: a rebate can never exceed the fee that funded it. Products
 * that get this wrong are paying users to trade, which is a growth strategy until it is a
 * solvency event.
 */

const BPS = 10_000;

export interface CashbackTier {
  name: string;
  /** Trailing volume at which this tier begins, in lamports. */
  minVolumeLamports: bigint;
  /** Share of fees returned, in basis points. */
  cashbackBps: number;
}

export interface CashbackProgram {
  tiers: CashbackTier[];
  /** Hard ceiling on any tier, in basis points of the fee paid. */
  maxCashbackBps: number;
}

export type CashbackErrorCode =
  | "no-tiers"
  | "first-tier-not-zero"
  | "tiers-not-ascending"
  | "tier-rate-out-of-range"
  | "max-above-whole";

export interface CashbackError {
  code: CashbackErrorCode;
  message: string;
}

export function validateCashbackProgram(program: CashbackProgram): CashbackError[] {
  const errors: CashbackError[] = [];
  if (program.tiers.length === 0) {
    errors.push({ code: "no-tiers", message: "a cashback program needs at least one tier" });
    return errors;
  }
  if (!Number.isInteger(program.maxCashbackBps) || program.maxCashbackBps < 0 || program.maxCashbackBps > BPS) {
    errors.push({ code: "max-above-whole", message: "the cashback ceiling must be an integer from 0 to " + BPS + " bps" });
  }
  if (program.tiers[0]!.minVolumeLamports !== 0n) {
    errors.push({ code: "first-tier-not-zero", message: "the first tier must start at zero volume" });
  }
  let previousVolume = -1n;
  for (const [i, tier] of program.tiers.entries()) {
    const volume = tier.minVolumeLamports;
    // The opening tier already requires 0n. Never coerce either threshold.
    const outOfOrder = typeof volume === "bigint" && typeof previousVolume === "bigint" && volume <= previousVolume;
    if ((i > 0 && typeof volume !== "bigint") || outOfOrder) {
      errors.push({ code: "tiers-not-ascending", message: "tiers must ascend by whole lamports of volume" });
    }
    if (!Number.isInteger(tier.cashbackBps) || tier.cashbackBps < 0 || tier.cashbackBps > program.maxCashbackBps) {
      errors.push({
        code: "tier-rate-out-of-range",
        message: "tier " + tier.name + " pays " + tier.cashbackBps + " bps; expected an integer from 0 to " + program.maxCashbackBps,
      });
    }
    previousVolume = volume;
  }
  return errors;
}

/** The highest tier whose threshold the volume has reached. */
export function tierForVolume(volumeLamports: bigint, program: CashbackProgram): CashbackTier {
  let selected = program.tiers[0]!;
  for (const tier of program.tiers) {
    if (volumeLamports >= tier.minVolumeLamports) {
      selected = tier;
    }
  }
  return selected;
}

/** Lamports returned to the trader for a fee they paid at their current tier. */
export function cashbackLamports(feeLamports: bigint, tier: CashbackTier): bigint {
  if (feeLamports < 0n) {
    throw new Error("fee cannot be negative");
  }
  if (!Number.isInteger(tier.cashbackBps) || tier.cashbackBps < 0 || tier.cashbackBps > BPS) {
    throw new RangeError("cashback rate must be an integer from 0 to " + BPS + " bps");
  }
  const rebate = (feeLamports * BigInt(tier.cashbackBps)) / BigInt(BPS);
  return rebate > feeLamports ? feeLamports : rebate;
}
