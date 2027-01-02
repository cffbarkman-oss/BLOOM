/**
 * Cashback at centi-basis-point precision.
 *
 * Every rate here is a share of the fee paid, not of the trade. 1 centiBps is 1/100 of a basis point
 * of the fee, so a whole fee is 1,000,000 centiBps. The integer-bps model in cashback.ts takes the same
 * basis in whole bps and cannot hold a fractional one (BigInt(12.5) throws); this one holds shares of
 * the fee down to 1/100 bp. The integer API stays for callers that only have whole bps, and the two
 * must agree wherever the rate is whole.
 *
 * A schedule published as a share of the trade is converted before it is used here: fee basis =
 * trade basis * 10,000 / gross fee in bps of the trade. Axiom's Silver tier, 0.125% of the trade under
 * a 1.00% gross fee, is 12.5% of the fee: 1,250 bps, or 125,000 centiBps.
 */

export const CENTI_BPS_PER_WHOLE = 1_000_000;

export interface PreciseCashbackTier {
  name: string;
  minVolumeLamports: bigint;
  /** Share of the fee returned, in centi-basis points. 25000 centiBps = 2.5% = 250 bps. */
  cashbackCentiBps: number;
}

export interface PreciseCashbackProgram {
  tiers: PreciseCashbackTier[];
  maxCashbackCentiBps: number;
}

export interface PreciseCashbackError {
  code: "no-tiers" | "first-tier-not-zero" | "tiers-not-ascending" | "tier-out-of-range" | "max-above-whole";
  message: string;
}

export function validatePreciseProgram(program: PreciseCashbackProgram): PreciseCashbackError[] {
  const errors: PreciseCashbackError[] = [];
  if (program.tiers.length === 0) {
    errors.push({ code: "no-tiers", message: "a cashback program needs at least one tier" });
    return errors;
  }
  const max = program.maxCashbackCentiBps;
  if (!Number.isInteger(max) || max < 0 || max > CENTI_BPS_PER_WHOLE) {
    errors.push({ code: "max-above-whole", message: "cashback ceiling must be an integer from 0 to " + CENTI_BPS_PER_WHOLE + " centiBps" });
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
    if (!Number.isInteger(tier.cashbackCentiBps) || tier.cashbackCentiBps < 0 || tier.cashbackCentiBps > max) {
      errors.push({ code: "tier-out-of-range", message: "tier " + tier.name + " pays " + tier.cashbackCentiBps + " centiBps, outside 0.." + max });
    }
    previousVolume = volume;
  }
  return errors;
}

export function tierForVolumePrecise(volumeLamports: bigint, program: PreciseCashbackProgram): PreciseCashbackTier {
  let selected = program.tiers[0]!;
  for (const tier of program.tiers) {
    if (volumeLamports >= tier.minVolumeLamports) selected = tier;
  }
  return selected;
}

/**
 * Lamports returned, floored, and never more than the fee that funded it. The rate is checked here,
 * as cashbackLamports checks its own, whether or not the program was validated: it must be an integer
 * from 0 to CENTI_BPS_PER_WHOLE. A negative rate would turn the rebate into a charge.
 */
export function cashbackLamportsPrecise(feeLamports: bigint, tier: PreciseCashbackTier): bigint {
  if (feeLamports < 0n) throw new Error("fee cannot be negative");
  if (!Number.isInteger(tier.cashbackCentiBps) || tier.cashbackCentiBps < 0 || tier.cashbackCentiBps > CENTI_BPS_PER_WHOLE) {
    throw new RangeError("cashback rate must be an integer from 0 to " + CENTI_BPS_PER_WHOLE + " centiBps");
  }
  const rebate = (feeLamports * BigInt(tier.cashbackCentiBps)) / BigInt(CENTI_BPS_PER_WHOLE);
  return rebate > feeLamports ? feeLamports : rebate;
}
