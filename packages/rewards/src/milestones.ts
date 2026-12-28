/**
 * Milestone creator fees.
 *
 * Raydium's LaunchLab pays creators a flat platform-set rate in two phases (F25); Meteora makes
 * the creator share configurable per launch (F26). Neither rewards a creator for the thing that
 * actually matters to buyers: the token surviving past its first week.
 *
 * This models a milestone schedule instead - the creator's share rises as cumulative volume
 * crosses thresholds, capped, with every step visible before launch. The property that makes it
 * safe to promise: the schedule is a pure function of public volume, so a creator can verify
 * their own earnings from chain data and a buyer can see what the creator is being paid.
 */

const BPS = 10_000;

export interface Milestone {
  /** Cumulative volume at which this rate begins, in lamports. */
  minVolumeLamports: bigint;
  /** Creator share from this point on, in basis points of each trade. */
  creatorFeeBps: number;
}

export interface CreatorFeeSchedule {
  milestones: Milestone[];
  /** Hard ceiling on any milestone rate. */
  maxCreatorFeeBps: number;
}

export type MilestoneErrorCode =
  | "no-milestones"
  | "first-milestone-not-zero"
  | "milestones-not-ascending"
  | "rate-out-of-range"
  | "rate-decreases"
  | "ceiling-too-high";

export interface MilestoneError {
  code: MilestoneErrorCode;
  message: string;
}

/** A creator should never take more than 10% of a trade, whatever the milestone. */
export const MAX_CREATOR_FEE_BPS = 1_000;

export function validateCreatorFeeSchedule(schedule: CreatorFeeSchedule): MilestoneError[] {
  const errors: MilestoneError[] = [];
  if (schedule.milestones.length === 0) {
    errors.push({ code: "no-milestones", message: "a milestone schedule needs at least one milestone" });
    return errors;
  }
  if (!Number.isInteger(schedule.maxCreatorFeeBps) || schedule.maxCreatorFeeBps < 0 || schedule.maxCreatorFeeBps > MAX_CREATOR_FEE_BPS) {
    errors.push({
      code: "ceiling-too-high",
      message: "creator fee ceiling must be an integer from 0 to " + MAX_CREATOR_FEE_BPS + " bps",
    });
  }
  if (schedule.milestones[0]!.minVolumeLamports !== 0n) {
    errors.push({ code: "first-milestone-not-zero", message: "the schedule must define a rate from zero volume" });
  }

  let previousVolume = -1n;
  let previousRate = -1;
  for (const [i, milestone] of schedule.milestones.entries()) {
    // NaN and Infinity compare as if they ascended, and 1.5 lamports do not exist.
    // The first step is already held to exactly 0n above, so it keeps its single error.
    if ((i > 0 && typeof milestone.minVolumeLamports !== "bigint") || milestone.minVolumeLamports <= previousVolume) {
      errors.push({ code: "milestones-not-ascending", message: "milestones must ascend by whole lamports of volume" });
    }
    if (!Number.isInteger(milestone.creatorFeeBps) || milestone.creatorFeeBps < 0 || milestone.creatorFeeBps > schedule.maxCreatorFeeBps) {
      errors.push({
        code: "rate-out-of-range",
        message: "rate " + milestone.creatorFeeBps + " bps must be an integer from 0 to " + schedule.maxCreatorFeeBps,
      });
    }
    if (milestone.creatorFeeBps < previousRate) {
      errors.push({
        code: "rate-decreases",
        message: "a milestone may not cut the creator rate; reached milestones stay earned",
      });
    }
    previousVolume = milestone.minVolumeLamports;
    previousRate = milestone.creatorFeeBps;
  }
  return errors;
}

/** The creator rate that applies at a given cumulative volume. */
export function creatorFeeBpsAt(volumeLamports: bigint, schedule: CreatorFeeSchedule): number {
  const errors = validateCreatorFeeSchedule(schedule);
  if (errors.length > 0) {
    throw new Error("invalid creator fee schedule - " + errors.map((e) => e.code + ": " + e.message).join("; "));
  }
  let rate = schedule.milestones[0]!.creatorFeeBps;
  for (const milestone of schedule.milestones) {
    if (volumeLamports >= milestone.minVolumeLamports) {
      rate = milestone.creatorFeeBps;
    }
  }
  return rate;
}

/** The next milestone the volume has not yet reached, or null when all are earned. */
export function nextMilestone(volumeLamports: bigint, schedule: CreatorFeeSchedule): Milestone | null {
  for (const milestone of schedule.milestones) {
    if (milestone.minVolumeLamports > volumeLamports) {
      return milestone;
    }
  }
  return null;
}

/** Renders the schedule for display before a creator signs. */
export function milestoneTable(schedule: CreatorFeeSchedule): Array<{ fromVolumeLamports: bigint; creatorFeeBps: number }> {
  return schedule.milestones.map((m) => ({
    fromVolumeLamports: m.minVolumeLamports,
    creatorFeeBps: m.creatorFeeBps,
  }));
}

export { BPS as MILESTONE_BPS };
