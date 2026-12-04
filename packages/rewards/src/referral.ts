/**
 * Multi-level referral splits.
 *
 * BONKbot pays a flat 30% revenue share across three levels (F30); Trojan runs five layers and
 * starts its "Honors" at 27.5% (F30). Both are fee-sharing schemes dressed as growth programs,
 * and both carry the same risk: a payout obligation that outlives the revenue funding it.
 *
 * Bark's rule is therefore explicit and enforced: the total referral share has a hard ceiling
 * below the platform fee, and three levels is the maximum the program will model.
 */

const BPS = 10_000;

export interface ReferralProgram {
  /** Share paid at each level, in bps of the fee, level 1 first. */
  levelShareBps: number[];
  /** Hard ceiling on the sum of all levels. */
  maxTotalBps: number;
}

export type ReferralErrorCode =
  | "no-levels"
  | "too-many-levels"
  | "level-share-invalid"
  | "total-exceeds-ceiling"
  | "ceiling-too-high";

export interface ReferralError {
  code: ReferralErrorCode;
  message: string;
}

/** Three levels, as BONKbot uses; more than that is recruitment, not referral. */
export const MAX_LEVELS = 3;

export function validateReferralProgram(program: ReferralProgram): ReferralError[] {
  const errors: ReferralError[] = [];
  if (program.levelShareBps.length === 0) {
    errors.push({ code: "no-levels", message: "a referral program needs at least one level" });
    return errors;
  }
  if (program.levelShareBps.length > MAX_LEVELS) {
    errors.push({
      code: "too-many-levels",
      message: "at most " + MAX_LEVELS + " levels are modelled; deeper chains pay people for recruiting",
    });
  }
  if (!Number.isInteger(program.maxTotalBps) || program.maxTotalBps < 0 || program.maxTotalBps >= BPS) {
    errors.push({ code: "ceiling-too-high", message: "the referral ceiling must be a nonnegative integer below the whole fee" });
  }
  for (const share of program.levelShareBps) {
    if (!Number.isInteger(share) || share < 0) {
      errors.push({ code: "level-share-invalid", message: "level shares must be nonnegative integers" });
    }
  }
  const total = program.levelShareBps.reduce((sum, share) => sum + share, 0);
  if (total > program.maxTotalBps) {
    errors.push({
      code: "total-exceeds-ceiling",
      message: "levels sum to " + total + " bps, above the ceiling " + program.maxTotalBps,
    });
  }
  return errors;
}

export interface ReferralSplit {
  /** Lamports owed at each level, level 1 first. */
  levels: bigint[];
  /** Total owed to referrers. */
  total: bigint;
  /** Rounding remainder that stays with the platform. */
  dust: bigint;
}

/** Splits a fee across referral levels. Floors each level; dust stays with the platform. */
export function splitReferral(feeLamports: bigint, program: ReferralProgram): ReferralSplit {
  if (feeLamports < 0n) {
    throw new Error("fee cannot be negative");
  }
  const errors = validateReferralProgram(program);
  if (errors.length > 0) {
    throw new Error("invalid referral program - " + errors.map((e) => e.code + ": " + e.message).join("; "));
  }
  const levels = program.levelShareBps.map((share) => (feeLamports * BigInt(share)) / BigInt(BPS));
  const total = levels.reduce((sum, amount) => sum + amount, 0n);
  return { levels, total, dust: feeLamports - total };
}
