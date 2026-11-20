/**
 * Cashback at milli-basis-point precision.
 *
 * Axiom publishes Silver at 0.125% and Platinum at 0.175%, which is 12.5 and 17.5 basis points. The
 * integer-bps model in cashback.ts cannot represent those: BigInt(12.5) throws. 1 mbps is 1/1000 of a
 * basis point, so a whole fee is 1,000,000 mbps and every published rate is an exact integer.
 *
 * The integer API stays for callers that only have whole bps; this one exists for schedules that do
 * not, and the two must agree wherever the rate is whole.
 */

export const MBPS_PER_WHOLE = 1_000_000;

export interface PreciseCashbackTier {
  name: string;
  minVolumeLamports: bigint;
  /** Share of the fee returned, in milli-basis points. 25000 mbps = 2.5% = 250 bps. */
  cashbackMbps: number;
}

export interface PreciseCashbackProgram {
  tiers: PreciseCashbackTier[];
  maxCashbackMbps: number;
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
  if (!Number.isInteger(program.maxCashbackMbps) || program.maxCashbackMbps > MBPS_PER_WHOLE) {
    errors.push({ code: "max-above-whole", message: "a rebate cannot exceed the fee it refunds" });
  }
  if (program.tiers[0]!.minVolumeLamports !== 0n) {
    errors.push({ code: "first-tier-not-zero", message: "the first tier must start at zero volume" });
  }
  let previous = -1n;
  for (const tier of program.tiers) {
    if (tier.minVolumeLamports <= previous) errors.push({ code: "tiers-not-ascending", message: "tiers must ascend by volume" });
    if (!Number.isInteger(tier.cashbackMbps) || tier.cashbackMbps < 0 || tier.cashbackMbps > program.maxCashbackMbps) {
      errors.push({ code: "tier-out-of-range", message: "tier " + tier.name + " pays " + tier.cashbackMbps + " mbps, outside 0.." + program.maxCashbackMbps });
    }
    previous = tier.minVolumeLamports;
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

/** Lamports returned, floored, and never more than the fee that funded it. */
export function cashbackLamportsPrecise(feeLamports: bigint, tier: PreciseCashbackTier): bigint {
  if (feeLamports < 0n) throw new Error("fee cannot be negative");
  const rebate = (feeLamports * BigInt(tier.cashbackMbps)) / BigInt(MBPS_PER_WHOLE);
  return rebate > feeLamports ? feeLamports : rebate;
}
