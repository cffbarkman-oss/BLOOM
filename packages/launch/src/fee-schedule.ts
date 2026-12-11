/**
 * Decaying fee schedules.
 *
 * The mechanism comes from Meteora's DBC fee scheduler (F26): a cliff fee at open that
 * decays over a number of periods, fixed / linear / exponential. Their documentation calls
 * linear "a clear anti-sniper schedule" - and that is the point. A sniper pays the same
 * price as everyone else only if the fee is flat; a decaying fee taxes the first blocks and
 * refunds the patient.
 *
 * This is deliberately a pure function over integers-in-bps so it can be tested offline and
 * reproduced on chain.
 */

import { MAX_SCHEDULE_PERIODS, type FeeSchedule } from "./config.js";

const BPS = 10_000;

function assertSchedule(schedule: FeeSchedule): void {
  const { mode, periods, cliffBps, floorBps } = schedule;
  if (!Number.isSafeInteger(periods) || periods > MAX_SCHEDULE_PERIODS || (mode === "fixed" ? periods !== 0 : periods < 1)) {
    throw new RangeError("invalid schedule period count");
  }
  if (!Number.isInteger(cliffBps) || cliffBps > BPS || !Number.isInteger(floorBps) || floorBps < 0
    || floorBps > cliffBps || (mode === "exponential" && floorBps === 0)) throw new RangeError("invalid schedule rates");
}

/** Clamps a period into the schedule's valid range. */
function clampPeriod(period: number, periods: number): number {
  if (!Number.isFinite(period) || period <= 0) return 0;
  const whole = Math.floor(period);
  return whole >= periods ? periods : whole;
}

/**
 * Fee in basis points at a given period index.
 *
 * Period 0 is the moment trading opens. At or beyond the final period the floor applies.
 * A fixed schedule ignores the period entirely.
 */
export function feeAtPeriod(schedule: FeeSchedule, period: number): number {
  const { mode, cliffBps, floorBps, periods } = schedule;

  assertSchedule(schedule);
  if (mode === "fixed" || periods === 0) {
    return cliffBps;
  }

  const p = clampPeriod(period, periods);
  const gap = cliffBps - floorBps;

  if (mode === "linear") {
    return Math.round(cliffBps - (gap * p) / periods);
  }

  // Exponential: the fee decays by a constant ratio each period so that it lands exactly on
  // the floor at the final period. Requires floorBps > 0, enforced by validation.
  const ratio = Math.pow(floorBps / cliffBps, 1 / periods);
  const value = Math.round(cliffBps * Math.pow(ratio, p));
  return Math.max(floorBps, Math.min(cliffBps, value));
}

/** True when the schedule never increases and ends at the floor. */
export function isMonotonic(schedule: FeeSchedule): boolean {
  assertSchedule(schedule);
  if (schedule.mode === "fixed") return true;
  let previous = feeAtPeriod(schedule, 0);
  for (let p = 1; p <= schedule.periods; p += 1) {
    const current = feeAtPeriod(schedule, p);
    if (current > previous) return false;
    previous = current;
  }
  return true;
}

/** The full schedule as a table, for rendering before a creator signs. */
export function scheduleTable(schedule: FeeSchedule): Array<{ period: number; feeBps: number }> {
  assertSchedule(schedule);
  const rows: Array<{ period: number; feeBps: number }> = [];
  for (let p = 0; p <= schedule.periods; p += 1) {
    rows.push({ period: p, feeBps: feeAtPeriod(schedule, p) });
  }
  return rows;
}

export { BPS };
