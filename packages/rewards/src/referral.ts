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
  /**
   * The platform's own share of this fee, floored: the part no level earns,
   * fee * (10,000 - sum of level shares) / 10,000. A programme of zero shares leaves it the whole fee.
   */
  platformShare: bigint;
  /**
   * The rounding residue: fee - total - platformShare. In ten-thousandths of a lamport it equals the
   * platform's own fraction below one lamport plus what `carry` grew by in this split (the levels'
   * fractions the platform now holds for them). From zero carries it is between 0 and the number of
   * levels. It is negative when a carried fraction comes due and is paid out of the platform's
   * share, as `SurplusSplit.dust` in @bark/launch is.
   */
  residue: bigint;
  /**
   * Not rounding dust: everything the platform keeps from this fee, platformShare + residue, which
   * is fee - total. Never negative. Kept under its old name and value for existing readers; disclose
   * rounding from `residue`.
   */
  dust: bigint;
  /**
   * Fraction each level earned but has not been paid, in ten-thousandths of a lamport, level 1
   * first. It is owed to that level, not platform revenue; pass it into the next split.
   */
  carry: bigint[];
}

function checkedCarry(carry: readonly bigint[] | undefined, levels: number): bigint[] {
  if (carry === undefined) return Array<bigint>(levels).fill(0n);
  const message = "a carry needs one non-negative bigint per level";
  if (!Array.isArray(carry) || carry.length !== levels) throw new Error(message);

  // Array callbacks skip holes. Pay only the values checked here.
  const values: bigint[] = [];
  for (let level = 0; level < levels; level++) {
    const value = Object.hasOwn(carry, level) ? carry[level] : undefined;
    if (typeof value !== "bigint" || value < 0n) throw new Error(message);
    values.push(value);
  }
  return values;
}

/**
 * Splits a fee across referral levels. Each level is paid in whole lamports and the rest stays
 * with the platform: its own floored share in `platformShare`, the rounding left over in
 * `residue`, and the two together in `dust`.
 *
 * The fraction a level earns below one lamport is not dropped: it is returned in `carry`. Pass
 * the carry into the next split and a level is paid a lamport as soon as its fractions add up
 * to one, so repeated splits pay exactly the whole lamports earned. A split made without a
 * carry pays the same amounts as before.
 */
export function splitReferral(feeLamports: bigint, program: ReferralProgram, carry?: readonly bigint[]): ReferralSplit {
  if (feeLamports < 0n) {
    throw new Error("fee cannot be negative");
  }
  const errors = validateReferralProgram(program);
  if (errors.length > 0) {
    throw new Error("invalid referral program - " + errors.map((e) => e.code + ": " + e.message).join("; "));
  }
  const carried = checkedCarry(carry, program.levelShareBps.length);
  const whole = BigInt(BPS);
  const levels: bigint[] = [];
  const remaining: bigint[] = [];
  let total = 0n;
  program.levelShareBps.forEach((share, level) => {
    const owed = carried[level]! + feeLamports * BigInt(share);
    // never pay out more than this fee; a lamport that cannot be paid now stays in the carry
    const available = feeLamports - total;
    const amount = owed / whole > available ? available : owed / whole;
    levels.push(amount);
    remaining.push(owed - amount * whole);
    total += amount;
  });
  const levelShareSum = program.levelShareBps.reduce((sum, share) => sum + share, 0);
  const platformShare = (feeLamports * (whole - BigInt(levelShareSum))) / whole;
  const dust = feeLamports - total;
  return { levels, total, platformShare, residue: dust - platformShare, dust, carry: remaining };
}
