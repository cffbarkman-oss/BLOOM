/**
 * Decaying fee schedules.
 *
 * The mechanism comes from Meteora's DBC fee scheduler (F26): a cliff fee at open that
 * decays over a number of periods, fixed / linear / exponential. Their documentation calls
 * linear "a clear anti-sniper schedule" - and that is the point. A sniper pays the same
 * price as everyone else only if the fee is flat; a decaying fee taxes the first blocks and
 * refunds the patient.
 *
 * This is deliberately a pure function over integers-in-bps so it can be tested offline.
 *
 * It is a preview, and it is computed in floating point: the linear branch divides and rounds
 * doubles, and the exponential branch uses Math.pow and Math.round. A program that works in
 * integers will not reproduce the exponential branch bit for bit at every period, so the preview
 * is not the on-chain definition of the schedule. Exact integer arithmetic gives a different
 * whole-bps value at some periods: with a cliff of 9004 bps, a floor of 6520 bps and 100000
 * periods, period 69460 previews 7196 bps here (measured on Node 22) and the exactly rounded value
 * is 7195. Moving a previewed rate is a change to disclosed rates and needs its own decision, so
 * the arithmetic and every value it gives are left exactly as they were.
 *
 * The mode must be one of the three known modes. Any other mode is refused; it used to be read as
 * exponential.
 */

import { MAX_SCHEDULE_PERIODS, type FeeSchedule, type FeeScheduleMode } from "./config.js";

const BPS = 10_000;

/** Every schedule mode, keyed so the compiler refuses a missing or an extra one. */
const MODES: Record<FeeScheduleMode, true> = { fixed: true, linear: true, exponential: true };

/**
 * Refuses an invalid schedule and returns a plain copy of the fields it checked.
 *
 * Each field is read once and callers compute from the copy. The values previewed are therefore
 * the values that passed. A missing schedule has no mode, so it is refused as an unknown mode.
 */
function assertSchedule(schedule: FeeSchedule): FeeSchedule {
  const { mode, periods, cliffBps, floorBps } = (schedule ?? {}) as FeeSchedule;
  if (typeof mode !== "string" || !Object.hasOwn(MODES, mode)) {
    throw new RangeError("unknown schedule mode: it must be fixed, linear or exponential");
  }
  if (!Number.isSafeInteger(periods) || periods > MAX_SCHEDULE_PERIODS || (mode === "fixed" ? periods !== 0 : periods < 1)) {
    throw new RangeError("invalid schedule period count");
  }
  if (!Number.isInteger(cliffBps) || cliffBps > BPS || !Number.isInteger(floorBps) || floorBps < 0
    || floorBps > cliffBps || (mode === "exponential" && floorBps === 0)) throw new RangeError("invalid schedule rates");
  return { mode, cliffBps, floorBps, periods };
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
  const { mode, cliffBps, floorBps, periods } = assertSchedule(schedule);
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

/**
 * True when the fee never increases and ends at the floor.
 *
 * A fixed schedule holds its cliff fee whatever its floor says, so it is always monotonic.
 */
export function isMonotonic(schedule: FeeSchedule): boolean {
  const checked = assertSchedule(schedule);
  if (checked.mode === "fixed") return true;
  let previous = feeAtPeriod(checked, 0);
  for (let p = 1; p <= checked.periods; p += 1) {
    const current = feeAtPeriod(checked, p);
    if (current > previous) return false;
    previous = current;
  }
  return previous === checked.floorBps;
}

/** The full schedule as a table, for rendering before a creator signs. */
export function scheduleTable(schedule: FeeSchedule): Array<{ period: number; feeBps: number }> {
  const checked = assertSchedule(schedule);
  const rows: Array<{ period: number; feeBps: number }> = [];
  for (let p = 0; p <= checked.periods; p += 1) {
    rows.push({ period: p, feeBps: feeAtPeriod(checked, p) });
  }
  return rows;
}

export { BPS };
