/**
 * Realized PnL per calendar day, ISO week or month, in the user's IANA time zone.
 *
 * Reporting only, from the same FIFO results as computePosition: a period's figure is the realized
 * PnL of the fills before its end minus that of the fills before its start. FIFO realizes a sell
 * from the fills before it, so the difference is the realized PnL of the sells inside the period,
 * with pnl.ts's rounding, and the periods always add up to the position's realized PnL.
 *
 * Periods are half-open instant intervals [start, end) that tile the timeline. A local day starts
 * at the first instant whose wall clock reads that date: local midnight, its first occurrence when
 * a fall-back repeats it, or the end of a spring-forward gap that skips it. A fall-back that steps
 * back over midnight (America/St_Johns at 00:01 until 2011) shows the previous date again for an
 * hour; that hour stays in the new day's period. A day the zone skipped entirely (Pacific/Apia,
 * 30 December 2011) is listed with start equal to end. Weeks are ISO 8601 weeks (Monday first) and
 * months are calendar months, both made of those local days. The process time zone is never read.
 */

import { PnlError, computePosition, type Fill, type Lot } from "./pnl.js";

export type PnlPeriodUnit = "day" | "week" | "month";

export interface PnlPeriodOptions {
  /** IANA zone name of the user, e.g. "Europe/Stockholm". There is no default zone. */
  timeZone: string;
  unit: PnlPeriodUnit;
  /** Unix seconds; the first period listed is the one that contains this instant. */
  from: number;
  /** Unix seconds, exclusive; the last period listed is the one that contains to - 1. */
  to: number;
}

export interface PnlPeriod {
  /** Local label: "2026-03-29" for a day, "2026-W13" for an ISO week, "2026-03" for a month. */
  label: string;
  /** Unix seconds, inclusive: the start of the period's first local day. */
  start: number;
  /** Unix seconds, exclusive: the start of the next period. */
  end: number;
  /** Fills of the position with start <= at < end. Zero marks an empty period; it is still listed. */
  fills: number;
  /** Realized PnL of the sells in this period, in quote units; 0n when there were none. */
  realizedPnl: bigint;
  /**
   * A sell in this period exceeded the recorded holdings, so the history before it is incomplete.
   * Every period with such a sell is marked, not only the first. With orderUnknown or
   * timestampConflict the two ends of a period can come from different FIFO orders; a period whose
   * unmatched sold base then differs between its ends in either direction is marked as well.
   */
  oversold: boolean;
}

export interface PnlPeriodReport {
  wallet: string;
  mint: string;
  /** The zone as Intl resolved it, e.g. "Europe/Stockholm". */
  timeZone: string;
  unit: PnlPeriodUnit;
  /** Every period from the one containing `from` to the one containing `to - 1`, oldest first. */
  periods: PnlPeriod[];
  /** Realized PnL of sells before the first period. */
  realizedBefore: bigint;
  /** Realized PnL of sells at or after the end of the last period. */
  realizedAfter: bigint;
  /** computePosition's realized PnL: always realizedBefore + the periods' sum + realizedAfter. */
  realizedPnl: bigint;
  /** computePosition's oversold flag for the whole history. */
  oversold: boolean;
  /** A FIFO result this report used has an unknown order (Position.orderUnknown): figures are provisional. */
  orderUnknown: boolean;
  /**
   * A fill's timestamp puts it in a different period from what its slot order implies, so which period
   * a sell's result belongs to is not established and the period figures are provisional. The total
   * still reconciles.
   */
  timestampConflict: boolean;
}

/** Bounds a report: daily periods for about 27 years. */
export const MAX_PNL_PERIODS = 10_000;
/** Keeps labels within four-digit Gregorian years, as @bark/notify does. */
export const MAX_PNL_PERIOD_TIME = 253402041599;

const DAY = 86_400;
const DAY_MS = DAY * 1000;
/** Every offset since 1970 lies within -12h..+14h, so local midnight is within 36 hours of UTC midnight. */
const WINDOW = 36 * 3600;

interface ZoneClock {
  timeZone: string;
  /** First instant of a local day, the day given as days since 1970-01-01. */
  dayStart(day: number): number;
  /** The local day whose interval [dayStart(day), dayStart(day + 1)) contains the instant. */
  dayOf(instant: number): number;
}

function zoneClock(timeZone: unknown): ZoneClock {
  if (typeof timeZone !== "string" || timeZone.length > 128 || !/^[A-Za-z][A-Za-z0-9_+\/-]*$/.test(timeZone)) {
    throw new PnlError("time zone must be an IANA zone name");
  }
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", { timeZone, calendar: "gregory", numberingSystem: "latn",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
      hourCycle: "h23" });
  } catch {
    throw new PnlError("unknown time zone " + timeZone);
  }

  /** The local wall clock at an instant, as seconds of a UTC calendar. */
  function wallClock(instant: number): number {
    let year = 0, month = 0, date = 0, hour = 0, minute = 0, second = 0;
    for (const part of formatter.formatToParts(new Date(instant * 1000))) {
      const value = Number(part.value);
      if (part.type === "year") year = value;
      else if (part.type === "month") month = value;
      else if (part.type === "day") date = value;
      else if (part.type === "hour") hour = value;
      else if (part.type === "minute") minute = value;
      else if (part.type === "second") second = value;
    }
    return Date.UTC(year, month - 1, date, hour, minute, second) / 1000;
  }

  const starts: Record<number, number | undefined> = Object.create(null);

  /**
   * The first instant whose wall clock is at or after the day's midnight. Each offset in force
   * around midnight gives one candidate instant, kept when the wall clock there reads midnight
   * exactly; the earliest wins, which is the first occurrence in a fall-back. No candidate means a
   * forward jump skipped midnight, and the day starts at that jump. This holds while the offset
   * changes at most once in the 72 hours around a midnight, as in every zone's data since 1970.
   */
  function dayStart(day: number): number {
    const known = starts[day];
    if (known !== undefined) return known;
    const midnight = day * DAY;
    let first: number | undefined;
    for (const probe of [midnight - WINDOW, midnight, midnight + WINDOW]) {
      const candidate = midnight - (wallClock(probe) - probe);
      if ((first === undefined || candidate < first) && wallClock(candidate) === midnight) first = candidate;
    }
    if (first === undefined) {
      // wallClock(before) < midnight <= wallClock(after), with one forward jump in between.
      let before = midnight - WINDOW;
      let after = midnight + WINDOW;
      while (after - before > 1) {
        const middle = Math.floor((before + after) / 2);
        if (wallClock(middle) >= midnight) after = middle;
        else before = middle;
      }
      first = after;
    }
    starts[day] = first;
    return first;
  }

  function dayOf(instant: number): number {
    // The local date's day starts at or before the instant by definition. A fall-back after
    // midnight shows the previous date again in an hour that the new day already owns.
    let day = Math.floor(wallClock(instant) / DAY);
    while (dayStart(day + 1) <= instant) day += 1;
    return day;
  }

  return { timeZone: formatter.resolvedOptions().timeZone, dayStart, dayOf };
}

function calendarDay(year: number, month: number, date: number): number {
  return Date.UTC(year, month - 1, date) / DAY_MS;
}

function calendarDate(day: number): { year: number; month: number; date: number } {
  const value = new Date(day * DAY_MS);
  return { year: value.getUTCFullYear(), month: value.getUTCMonth() + 1, date: value.getUTCDate() };
}

function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

/** The first local day of the period that contains a local day. */
function firstDayOf(unit: PnlPeriodUnit, day: number): number {
  if (unit === "day") return day;
  // 1970-01-01 was a Thursday, so (day + 3) mod 7 counts days since Monday.
  if (unit === "week") return day - (((day + 3) % 7) + 7) % 7;
  const { year, month } = calendarDate(day);
  return calendarDay(year, month, 1);
}

function nextFirstDay(unit: PnlPeriodUnit, first: number): number {
  if (unit === "day") return first + 1;
  if (unit === "week") return first + 7;
  const { year, month } = calendarDate(first);
  return calendarDay(year, month + 1, 1);
}

function periodLabel(unit: PnlPeriodUnit, first: number): string {
  if (unit === "week") {
    // An ISO week belongs to the year that holds its Thursday.
    const thursday = first + 3;
    const { year } = calendarDate(thursday);
    const week = Math.floor((thursday - calendarDay(year, 1, 1)) / 7) + 1;
    return String(year).padStart(4, "0") + "-W" + twoDigits(week);
  }
  const { year, month, date } = calendarDate(first);
  const yearMonth = String(year).padStart(4, "0") + "-" + twoDigits(month);
  return unit === "month" ? yearMonth : yearMonth + "-" + twoDigits(date);
}

// computePosition's sort order and lot matching, repeated because pnl.ts exports neither its comparator nor
// the open lots. period.test.ts compares every boundary with computePosition, so a rule changed in only one
// of the two files fails there.

function isOrdinal(value: number | undefined): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0;
}

function hasSlot(fill: Fill): boolean {
  return isOrdinal(fill.slot);
}

function compareOrdinal(a: number | undefined, b: number | undefined): number {
  const left = isOrdinal(a) ? a : Infinity;
  const right = isOrdinal(b) ? b : Infinity;
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareSize(a: bigint, b: bigint): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Chain position; slotless fills sort last. */
function compareChainOrder(a: Fill, b: Fill): number {
  return compareOrdinal(a.slot, b.slot)
    || (hasSlot(a) ? compareOrdinal(a.transactionIndex, b.transactionIndex) || compareOrdinal(a.index, b.index) : 0);
}

/** The reproducible tie break for fills whose order the chain position leaves open. */
function compareProvisional(a: Fill, b: Fill): number {
  return compareOrdinal(a.reportSequence, b.reportSequence)
    || (a.side === b.side ? 0 : a.side === "buy" ? -1 : 1)
    || compareSize(a.baseSize, b.baseSize)
    || compareSize(a.quoteSize, b.quoteSize);
}

/** What FIFO made of the fills before one instant. */
interface Boundary {
  /** Number of fills with at < the instant. */
  fills: number;
  realizedPnl: bigint;
  /** Base that sells took beyond the recorded holdings. */
  unmatchedBase: bigint;
}

/**
 * The position's FIFO result just before each instant: at every one, what computePosition gives for the
 * fills with at < instant alone. `byChain` holds the validated fills in chain order, slotless fills last;
 * `instants` must not decrease.
 *
 * The fills are sorted once and each instant only adds the fills since the one before it. FIFO starts over
 * in two cases, because the order of fills it already took has changed:
 * - The first slotless fill arrives. computePosition orders a history by chain position while every fill in
 *   it has a slot, and by time otherwise. Slotless fills never leave, so this happens at most once.
 * - A fill arrives that precedes a fill already taken on the chain. Its timestamp contradicts its slot, so the
 *   report sets timestampConflict. This happens at most once per instant.
 *
 * `unknownPairs` is true when two neighbours in one of the chain orders used have no established order.
 * Orders by time are not checked: each is the start of the whole history's order, so whatever is unknown in
 * one is unknown in computePosition's result for the whole history as well.
 */
function sweepBoundaries(byChain: Fill[], instants: number[]): { boundaries: Boundary[]; unknownPairs: boolean } {
  // Fills are named by rank, their position in byChain. byTime lists the ranks by timestamp, then rank.
  const byTime = byChain.map((_, rank) => rank).sort((a, b) => byChain[a]!.at - byChain[b]!.at || a - b);
  let unknownPairs = false;
  let slotOrder = true;
  /** Number of fills taken; in slot order, nextRank follows the last of them. */
  let taken = 0;
  let nextRank = 0;
  let lots: Lot[] = [];
  /** Index of the oldest lot still open. */
  let firstOpen = 0;
  let realizedPnl = 0n;
  let unmatchedBase = 0n;
  let previous: Fill | undefined;

  function startOver(): void {
    taken = 0;
    nextRank = 0;
    lots = [];
    firstOpen = 0;
    realizedPnl = 0n;
    unmatchedBase = 0n;
    previous = undefined;
  }

  function take(fill: Fill): void {
    taken += 1;
    // For two slotted fills computePosition's flag is exactly whether their order is established.
    if (slotOrder && previous !== undefined) {
      unknownPairs ||= computePosition([previous, fill], fill.wallet, fill.mint).orderUnknown;
    }
    previous = fill;

    if (fill.side === "buy") {
      lots.push({ baseSize: fill.baseSize, quoteCost: fill.quoteSize });
      return;
    }
    let remaining = fill.baseSize;
    while (remaining > 0n && firstOpen < lots.length) {
      const lot = lots[firstOpen]!;
      const matched = remaining < lot.baseSize ? remaining : lot.baseSize;
      // Pro rata and floored, from what the lot has left, so the slice that empties it takes the exact rest.
      const cost = (lot.quoteCost * matched) / lot.baseSize;
      realizedPnl -= cost;
      lot.baseSize -= matched;
      lot.quoteCost -= cost;
      remaining -= matched;
      if (lot.baseSize === 0n) firstOpen += 1;
    }
    // Proceeds are floored once per fill and credited only for the matched base.
    realizedPnl += (fill.quoteSize * (fill.baseSize - remaining)) / fill.baseSize;
    unmatchedBase += remaining;
  }

  let count = 0;
  const boundaries = instants.map((instant): Boundary => {
    let slotless = false;
    let precedes = false;
    while (count < byTime.length && byChain[byTime[count]!]!.at < instant) {
      const rank = byTime[count]!;
      if (!hasSlot(byChain[rank]!)) slotless = true;
      if (rank < nextRank) precedes = true;
      count += 1;
    }
    if (slotOrder && (slotless || precedes)) {
      startOver();
      slotOrder = !slotless;
    }
    while (taken < count) {
      if (!slotOrder) {
        take(byChain[byTime[taken]!]!);
        continue;
      }
      const fill = byChain[nextRank]!;
      nextRank += 1;
      if (fill.at < instant) take(fill);
    }
    return { fills: count, realizedPnl, unmatchedBase };
  });
  return { boundaries, unknownPairs };
}

/**
 * Buckets the realized PnL of one wallet's position in one mint into local calendar periods.
 *
 * Fills are validated by computePosition, whose errors (mixed quote denominations, unknown amounts,
 * bad timestamps) propagate unchanged. Options are checked here and refused with a PnlError.
 */
export function realizedPnlByPeriod(fills: Fill[], wallet: string, mint: string, options: PnlPeriodOptions): PnlPeriodReport {
  const unit = options?.unit;
  if (unit !== "day" && unit !== "week" && unit !== "month") {
    throw new PnlError("period unit must be day, week or month");
  }
  const clock = zoneClock(options.timeZone);
  const { from, to } = options;
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || from >= to || to > MAX_PNL_PERIOD_TIME) {
    throw new PnlError("period range must be whole Unix seconds with 0 <= from < to <= " + MAX_PNL_PERIOD_TIME);
  }

  const periods: PnlPeriod[] = [];
  let first = firstDayOf(unit, clock.dayOf(from));
  for (let start = clock.dayStart(first); start < to;) {
    if (periods.length === MAX_PNL_PERIODS) {
      throw new PnlError("period range spans more than " + MAX_PNL_PERIODS + " periods");
    }
    const next = nextFirstDay(unit, first);
    const end = clock.dayStart(next);
    periods.push({ label: periodLabel(unit, first), start, end, fills: 0, realizedPnl: 0n, oversold: false });
    first = next;
    start = end;
  }

  const whole = computePosition(fills, wallet, mint);
  const byChain = fills.filter((fill) => fill.wallet === wallet && fill.mint === mint)
    .sort((a, b) => compareChainOrder(a, b) || compareProvisional(a, b));
  // The periods tile the timeline, so each one's end is the next one's start.
  const edges = [...periods.map((period) => period.start), periods[periods.length - 1]!.end];
  const { boundaries, unknownPairs } = sweepBoundaries(byChain, edges);
  periods.forEach((period, index) => {
    const opening = boundaries[index]!;
    const closing = boundaries[index + 1]!;
    period.fills = closing.fills - opening.fills;
    period.realizedPnl = closing.realizedPnl - opening.realizedPnl;
    // Exact per period, also after an earlier oversold period; computePosition's flag only says
    // whether any sell before the instant was oversold.
    period.oversold = closing.unmatchedBase !== opening.unmatchedBase;
  });

  // The prefixes are FIFO prefixes only if no fill sorts into an earlier period than a fill before it
  // in slot order. Fills in one slot share a block, so they must also share a period.
  function periodOf(at: number): number {
    let low = 0;
    let high = edges.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (edges[middle]! <= at) low = middle + 1;
      else high = middle;
    }
    return low;
  }
  const slotted = byChain.filter(hasSlot);
  const timestampConflict = slotted.some((fill, index) => {
    if (index === 0) return false;
    const previous = slotted[index - 1]!;
    const earlier = periodOf(previous.at);
    const later = periodOf(fill.at);
    return previous.slot === fill.slot ? earlier !== later : earlier > later;
  });

  const realizedBefore = boundaries[0]!.realizedPnl;
  const realizedAfter = whole.realizedPnl - boundaries[boundaries.length - 1]!.realizedPnl;
  return {
    wallet,
    mint,
    timeZone: clock.timeZone,
    unit,
    periods,
    realizedBefore,
    realizedAfter,
    realizedPnl: whole.realizedPnl,
    oversold: whole.oversold,
    orderUnknown: whole.orderUnknown || unknownPairs,
    timestampConflict,
  };
}
