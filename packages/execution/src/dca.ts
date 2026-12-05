/**
 * DCA: splitting a quote amount into equal time-spaced tranches.
 *
 * The arithmetic is integer on purpose. A total that does not divide evenly puts the remainder in the last tranche,
 * so the tranches sum exactly to the total and nothing is lost to rounding. The planner computes a schedule; it
 * does not schedule or send.
 */

export interface DcaSchedule {
  /** Total quote amount to spend, in quote units. */
  totalQuote: bigint;
  /** Number of tranches, 1..100. */
  tranches: number;
  /** Seconds between tranches, at least 60. */
  intervalSeconds: number;
  /** Unix seconds of the first tranche. */
  startedAt: number;
}

export interface DcaTranche {
  index: number;
  at: number;
  quote: bigint;
}

export interface DcaPlan {
  totalQuote: bigint;
  tranches: DcaTranche[];
}

export function planDca(schedule: DcaSchedule): DcaPlan {
  if (schedule.totalQuote <= 0n) throw new Error("totalQuote must be positive");
  if (!Number.isInteger(schedule.tranches) || schedule.tranches < 1 || schedule.tranches > 100) throw new Error("tranches must be an integer between 1 and 100");
  if (!Number.isInteger(schedule.intervalSeconds) || schedule.intervalSeconds < 60) throw new Error("interval must be at least 60 seconds");
  if (!Number.isInteger(schedule.startedAt) || schedule.startedAt < 0) throw new Error("startedAt must be a non-negative integer");
  const each = schedule.totalQuote / BigInt(schedule.tranches);
  if (each === 0n) throw new Error("each tranche requires at least one base unit");
  const remainder = schedule.totalQuote - each * BigInt(schedule.tranches);
  const tranches: DcaTranche[] = [];
  for (let index = 0; index < schedule.tranches; index += 1) {
    const isLast = index === schedule.tranches - 1;
    tranches.push({
      index,
      at: schedule.startedAt + index * schedule.intervalSeconds,
      quote: isLast ? each + remainder : each,
    });
  }
  return { totalQuote: schedule.totalQuote, tranches };
}

export function dueTranches(plan: DcaPlan, now: number): DcaTranche[] {
  if (!Number.isInteger(now) || now < 0) throw new Error("now must be a non-negative integer");
  return plan.tranches.filter((tranche) => tranche.at <= now);
}
