import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { PnlError, computePosition, type Fill } from "../src/pnl.js";
import {
  MAX_PNL_PERIODS, MAX_PNL_PERIOD_TIME, realizedPnlByPeriod, type PnlPeriodOptions, type PnlPeriodReport,
} from "../src/period.js";

const WALLET = "wallet-1";
const MINT = "mint-1";
const HOUR = 3600;

/** Unix seconds of an ISO instant. */
function at(iso: string): number {
  return Date.parse(iso) / 1000;
}

function fill(id: string, side: "buy" | "sell", baseSize: bigint, quoteSize: bigint, when: string, extra: Partial<Fill> = {}): Fill {
  return { id, wallet: WALLET, mint: MINT, side, baseSize, quoteSize, at: at(when), ...extra };
}

function report(fills: Fill[], timeZone: string, unit: PnlPeriodOptions["unit"], from: string, to: string) {
  return realizedPnlByPeriod(fills, WALLET, MINT, { timeZone, unit, from: at(from), to: at(to) });
}

function iso(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

/** label, start, end, fills, realized: one compact row per period. */
function rows(fills: Fill[], timeZone: string, unit: PnlPeriodOptions["unit"], from: string, to: string) {
  return report(fills, timeZone, unit, from, to).periods
    .map((period) => [period.label, iso(period.start), iso(period.end), period.fills, period.realizedPnl]);
}

describe("realized PnL by local calendar period", () => {
  test("UTC days split FIFO results and list empty days explicitly", () => {
    const fills = [
      fill("b1", "buy", 3n, 10n, "2026-01-01T10:00:00Z"),
      // Pro-rata cost floor(10 * 1 / 3) = 3, so 5 - 3 = 2 realized.
      fill("s1", "sell", 1n, 5n, "2026-01-03T09:00:00Z"),
      // The last slice takes the remaining cost 7, so 10 - 7 = 3 realized.
      fill("s2", "sell", 2n, 10n, "2026-01-04T23:59:59Z"),
      { ...fill("x1", "sell", 1n, 99n, "2026-01-02T12:00:00Z"), wallet: "wallet-2" },
      { ...fill("x2", "sell", 1n, 99n, "2026-01-02T12:00:00Z"), mint: "mint-2" },
    ];
    const result = report(fills, "UTC", "day", "2026-01-01T00:00:00Z", "2026-01-05T00:00:00Z");
    assert.deepEqual(result.periods.map((period) => [period.label, iso(period.start), iso(period.end), period.fills,
      period.realizedPnl, period.oversold]), [
      ["2026-01-01", "2026-01-01T00:00:00.000Z", "2026-01-02T00:00:00.000Z", 1, 0n, false],
      ["2026-01-02", "2026-01-02T00:00:00.000Z", "2026-01-03T00:00:00.000Z", 0, 0n, false],
      ["2026-01-03", "2026-01-03T00:00:00.000Z", "2026-01-04T00:00:00.000Z", 1, 2n, false],
      ["2026-01-04", "2026-01-04T00:00:00.000Z", "2026-01-05T00:00:00.000Z", 1, 3n, false],
    ]);
    assert.equal(result.realizedPnl, computePosition(fills, WALLET, MINT).realizedPnl);
    assert.deepEqual([result.wallet, result.mint, result.timeZone, result.unit], [WALLET, MINT, "UTC", "day"]);
    assert.deepEqual([result.realizedBefore, result.realizedAfter, result.realizedPnl], [0n, 0n, 5n]);
    assert.deepEqual([result.oversold, result.orderUnknown, result.timestampConflict], [false, false, false]);
  });

  test("a local day starts at local midnight, inclusive", () => {
    const fills = [
      fill("b1", "buy", 2n, 10n, "2026-01-14T12:00:00Z"),
      fill("s1", "sell", 1n, 7n, "2026-01-14T22:59:59Z"), // 23:59:59 on 14 January in Stockholm
      fill("s2", "sell", 1n, 9n, "2026-01-14T23:00:00Z"), // 00:00:00 on 15 January in Stockholm
    ];
    assert.deepEqual(rows(fills, "Europe/Stockholm", "day", "2026-01-14T00:00:00Z", "2026-01-16T00:00:00Z"), [
      ["2026-01-14", "2026-01-13T23:00:00.000Z", "2026-01-14T23:00:00.000Z", 2, 2n],
      ["2026-01-15", "2026-01-14T23:00:00.000Z", "2026-01-15T23:00:00.000Z", 1, 4n],
      ["2026-01-16", "2026-01-15T23:00:00.000Z", "2026-01-16T23:00:00.000Z", 0, 0n],
    ]);
    // The same fills in UTC fall on one day; the zone, not the process, decides.
    assert.deepEqual(rows(fills, "UTC", "day", "2026-01-14T00:00:00Z", "2026-01-15T00:00:00Z"), [
      ["2026-01-14", "2026-01-14T00:00:00.000Z", "2026-01-15T00:00:00.000Z", 3, 6n],
    ]);
    // Zone names are matched without case, and the report carries the resolved name.
    const lower = report(fills, "europe/stockholm", "day", "2026-01-14T00:00:00Z", "2026-01-16T00:00:00Z");
    assert.equal(lower.timeZone, "Europe/Stockholm");
    assert.deepEqual(lower.periods, report(fills, "Europe/Stockholm", "day", "2026-01-14T00:00:00Z",
      "2026-01-16T00:00:00Z").periods);
  });

  test("Stockholm DST days last 23 and 25 hours", () => {
    const spring = [
      fill("b1", "buy", 4n, 40n, "2026-03-28T22:59:59Z"), // 23:59:59 CET on 28 March
      fill("s1", "sell", 1n, 11n, "2026-03-29T00:59:59Z"), // 01:59:59 CET, just before the gap
      fill("s2", "sell", 1n, 12n, "2026-03-29T01:00:00Z"), // 03:00:00 CEST, just after it
      fill("s3", "sell", 1n, 13n, "2026-03-29T21:59:59Z"), // 23:59:59 CEST on 29 March
      fill("s4", "sell", 1n, 14n, "2026-03-29T22:00:00Z"), // 00:00:00 CEST on 30 March
    ];
    assert.deepEqual(rows(spring, "Europe/Stockholm", "day", "2026-03-28T12:00:00Z", "2026-03-30T12:00:00Z"), [
      ["2026-03-28", "2026-03-27T23:00:00.000Z", "2026-03-28T23:00:00.000Z", 1, 0n],
      ["2026-03-29", "2026-03-28T23:00:00.000Z", "2026-03-29T22:00:00.000Z", 3, 6n],
      ["2026-03-30", "2026-03-29T22:00:00.000Z", "2026-03-30T22:00:00.000Z", 1, 4n],
    ]);
    const autumn = [
      fill("b1", "buy", 2n, 20n, "2026-10-24T21:59:59Z"), // 23:59:59 CEST on 24 October
      fill("s1", "sell", 1n, 15n, "2026-10-25T00:30:00Z"), // 02:30 CEST, first pass
      fill("s2", "sell", 1n, 17n, "2026-10-25T01:30:00Z"), // 02:30 CET, the repeated hour
      fill("b2", "buy", 1n, 1n, "2026-10-25T23:00:00Z"), // 00:00:00 CET on 26 October
    ];
    const result = report(autumn, "Europe/Stockholm", "day", "2026-10-24T12:00:00Z", "2026-10-26T12:00:00Z");
    assert.deepEqual(result.periods.map((period) => [period.label, (period.end - period.start) / HOUR, period.fills,
      period.realizedPnl]), [["2026-10-24", 24, 1, 0n], ["2026-10-25", 25, 2, 12n], ["2026-10-26", 24, 1, 0n]]);
    assert.equal(iso(result.periods[1]!.start), "2026-10-24T22:00:00.000Z");
  });

  test("a day whose midnight is skipped starts after the gap", () => {
    // Sao Paulo moved from 00:00 -03 to 01:00 -02 on 4 November 2018.
    const fills = [
      fill("b1", "buy", 2n, 10n, "2018-11-03T12:00:00Z"),
      fill("s1", "sell", 1n, 8n, "2018-11-04T02:59:59Z"), // 23:59:59 -03 on 3 November
      fill("s2", "sell", 1n, 6n, "2018-11-04T03:00:00Z"), // 01:00:00 -02 on 4 November
    ];
    assert.deepEqual(rows(fills, "America/Sao_Paulo", "day", "2018-11-03T12:00:00Z", "2018-11-05T12:00:00Z"), [
      ["2018-11-03", "2018-11-03T03:00:00.000Z", "2018-11-04T03:00:00.000Z", 2, 3n],
      ["2018-11-04", "2018-11-04T03:00:00.000Z", "2018-11-05T02:00:00.000Z", 1, 1n],
      ["2018-11-05", "2018-11-05T02:00:00.000Z", "2018-11-06T02:00:00.000Z", 0, 0n],
    ]);
  });

  test("a fall-back at midnight keeps the repeated hour in the earlier day", () => {
    // Sao Paulo moved from 24:00 -02 back to 23:00 -03 at the end of 16 February 2019.
    const fills = [
      fill("b1", "buy", 3n, 30n, "2019-02-16T12:00:00Z"),
      fill("s1", "sell", 1n, 11n, "2019-02-17T01:30:00Z"), // 23:30 -02 on 16 February
      fill("s2", "sell", 1n, 12n, "2019-02-17T02:30:00Z"), // 23:30 -03 on 16 February, again
      fill("s3", "sell", 1n, 13n, "2019-02-17T03:00:00Z"), // 00:00 -03 on 17 February
    ];
    assert.deepEqual(rows(fills, "America/Sao_Paulo", "day", "2019-02-16T12:00:00Z", "2019-02-17T12:00:00Z"), [
      ["2019-02-16", "2019-02-16T02:00:00.000Z", "2019-02-17T03:00:00.000Z", 3, 3n],
      ["2019-02-17", "2019-02-17T03:00:00.000Z", "2019-02-18T03:00:00.000Z", 1, 3n],
    ]);
  });

  test("a fall-back after midnight leaves the repeated hour in the new day", () => {
    // St. John's moved from 00:01 NDT on 7 November 2010 back to 23:01 NST on 6 November.
    const fills = [
      fill("b1", "buy", 3n, 30n, "2010-11-06T12:00:00Z"),
      fill("s1", "sell", 1n, 11n, "2010-11-07T02:29:59Z"), // 23:59:59 NDT on 6 November
      fill("s2", "sell", 1n, 12n, "2010-11-07T02:30:30Z"), // 00:00:30 NDT on 7 November
      fill("s3", "sell", 1n, 13n, "2010-11-07T03:00:00Z"), // 23:30:00 NST on 6 November, after 7 November began
    ];
    assert.deepEqual(rows(fills, "America/St_Johns", "day", "2010-11-06T12:00:00Z", "2010-11-07T12:00:00Z"), [
      ["2010-11-06", "2010-11-06T02:30:00.000Z", "2010-11-07T02:30:00.000Z", 2, 1n],
      ["2010-11-07", "2010-11-07T02:30:00.000Z", "2010-11-08T03:30:00.000Z", 2, 5n],
    ]);
    // A range that starts inside the repeated hour starts with 7 November too.
    assert.equal(report(fills, "America/St_Johns", "day", "2010-11-07T03:00:00Z", "2010-11-07T04:00:00Z")
      .periods[0]!.label, "2010-11-07");
  });

  test("a skipped local day is listed with an empty interval", () => {
    // Samoa jumped from the end of 29 December 2011 (-10) to 31 December (+14).
    const fills = [
      fill("b1", "buy", 2n, 10n, "2011-12-29T12:00:00Z"),
      fill("s1", "sell", 1n, 9n, "2011-12-30T09:59:59Z"), // 23:59:59 on 29 December
      fill("s2", "sell", 1n, 7n, "2011-12-30T10:00:00Z"), // 00:00:00 on 31 December
    ];
    const result = report(fills, "Pacific/Apia", "day", "2011-12-29T12:00:00Z", "2011-12-31T09:00:00Z");
    assert.deepEqual(result.periods.map((period) => [period.label, iso(period.start), iso(period.end), period.fills,
      period.realizedPnl]), [
      ["2011-12-29", "2011-12-29T10:00:00.000Z", "2011-12-30T10:00:00.000Z", 2, 4n],
      ["2011-12-30", "2011-12-30T10:00:00.000Z", "2011-12-30T10:00:00.000Z", 0, 0n],
      ["2011-12-31", "2011-12-30T10:00:00.000Z", "2011-12-31T10:00:00.000Z", 1, 2n],
    ]);
    // A range that starts at the jump begins on 31 December, never on the skipped day.
    assert.equal(report(fills, "Pacific/Apia", "day", "2011-12-30T10:00:00Z", "2011-12-30T11:00:00Z")
      .periods[0]!.label, "2011-12-31");
  });

  test("ISO weeks start on a local Monday and keep week 53", () => {
    const fills = [
      fill("b1", "buy", 2n, 10n, "2026-12-21T12:00:00Z"),
      fill("s1", "sell", 1n, 8n, "2027-01-03T22:59:59Z"), // Sunday 23:59:59 in Stockholm
      fill("s2", "sell", 1n, 9n, "2027-01-03T23:00:00Z"), // Monday 00:00:00 in Stockholm
    ];
    assert.deepEqual(rows(fills, "Europe/Stockholm", "week", "2026-12-20T12:00:00Z", "2027-01-12T12:00:00Z"), [
      ["2026-W51", "2026-12-13T23:00:00.000Z", "2026-12-20T23:00:00.000Z", 0, 0n],
      ["2026-W52", "2026-12-20T23:00:00.000Z", "2026-12-27T23:00:00.000Z", 1, 0n],
      ["2026-W53", "2026-12-27T23:00:00.000Z", "2027-01-03T23:00:00.000Z", 1, 3n],
      ["2027-W01", "2027-01-03T23:00:00.000Z", "2027-01-10T23:00:00.000Z", 1, 4n],
      ["2027-W02", "2027-01-10T23:00:00.000Z", "2027-01-17T23:00:00.000Z", 0, 0n],
    ]);
    const spring = report([], "Europe/Stockholm", "week", "2026-03-24T12:00:00Z", "2026-03-31T12:00:00Z").periods;
    assert.deepEqual(spring.map((period) => [period.label, (period.end - period.start) / HOUR]),
      [["2026-W13", 167], ["2026-W14", 168]]);
  });

  test("months follow local month boundaries across DST", () => {
    const fills = [
      fill("b1", "buy", 2n, 10n, "2026-02-10T12:00:00Z"),
      fill("s1", "sell", 1n, 8n, "2026-03-31T21:59:59Z"), // 23:59:59 CEST on 31 March
      fill("s2", "sell", 1n, 9n, "2026-03-31T22:00:00Z"), // 00:00:00 CEST on 1 April
    ];
    const result = report(fills, "Europe/Stockholm", "month", "2026-02-15T00:00:00Z", "2026-11-01T00:00:00Z");
    assert.deepEqual(result.periods.map((period) => [period.label, (period.end - period.start) / HOUR, period.fills,
      period.realizedPnl]), [
      ["2026-02", 672, 1, 0n], ["2026-03", 743, 1, 3n], ["2026-04", 720, 1, 4n], ["2026-05", 744, 0, 0n],
      ["2026-06", 720, 0, 0n], ["2026-07", 744, 0, 0n], ["2026-08", 744, 0, 0n], ["2026-09", 720, 0, 0n],
      ["2026-10", 745, 0, 0n], ["2026-11", 720, 0, 0n],
    ]);
  });

  test("periods plus the realized PnL outside them add up to computePosition", () => {
    const fills = [
      fill("b1", "buy", 10n, 100n, "2026-05-01T08:00:00Z"),
      fill("s1", "sell", 2n, 30n, "2026-05-02T08:00:00Z"), // before the range: 10
      fill("s2", "sell", 3n, 20n, "2026-05-04T08:00:00Z"), // inside: -10
      fill("s3", "sell", 1n, 40n, "2026-05-05T20:00:00Z"), // after `to`, inside the last listed day: 30
      fill("s4", "sell", 4n, 41n, "2026-05-07T08:00:00Z"), // after the last listed day: 1
    ];
    const result = report(fills, "UTC", "day", "2026-05-03T00:00:00Z", "2026-05-05T12:00:00Z");
    assert.deepEqual(result.periods.map((period) => [period.label, period.fills, period.realizedPnl]),
      [["2026-05-03", 0, 0n], ["2026-05-04", 1, -10n], ["2026-05-05", 1, 30n]]);
    assert.deepEqual([result.realizedBefore, result.realizedAfter], [10n, 1n]);
    const inside = result.periods.reduce((sum, period) => sum + period.realizedPnl, 0n);
    assert.equal(result.realizedBefore + inside + result.realizedAfter, result.realizedPnl);
    assert.equal(result.realizedPnl, computePosition(fills, WALLET, MINT).realizedPnl);
  });

  test("oversold sells on several days mark each of those days", () => {
    // Holdings that predate the recorded history: each sell is oversold until the buys cover it.
    const fills = [
      fill("s1", "sell", 2n, 10n, "2026-06-02T12:00:00Z"), // nothing held: 2 unmatched
      fill("s2", "sell", 3n, 9n, "2026-06-03T12:00:00Z"), // nothing held: 3 unmatched
      fill("b1", "buy", 1n, 4n, "2026-06-04T01:00:00Z"),
      // One held: 1 of 5 matched, floor(30 * 1 / 5) - 4 = 2 realized, 4 unmatched.
      fill("s3", "sell", 5n, 30n, "2026-06-04T12:00:00Z"),
      fill("b2", "buy", 2n, 6n, "2026-06-08T01:00:00Z"),
      // Covered: floor(6 * 1 / 2) = 3 cost, so 5 - 3 = 2 realized.
      fill("s4", "sell", 1n, 5n, "2026-06-08T12:00:00Z"),
    ];
    const days = report(fills, "UTC", "day", "2026-06-01T00:00:00Z", "2026-06-09T00:00:00Z");
    assert.deepEqual(days.periods.map((period) => [period.label, period.fills, period.realizedPnl, period.oversold]), [
      ["2026-06-01", 0, 0n, false], ["2026-06-02", 1, 0n, true], ["2026-06-03", 1, 0n, true],
      ["2026-06-04", 2, 2n, true], ["2026-06-05", 0, 0n, false], ["2026-06-06", 0, 0n, false],
      ["2026-06-07", 0, 0n, false], ["2026-06-08", 2, 2n, false],
    ]);
    assert.equal(days.oversold, true);
    // 1 June 2026 is a Monday: the first week holds the oversold sells, the second only the covered one.
    const weeks = report(fills, "UTC", "week", "2026-06-01T00:00:00Z", "2026-06-15T00:00:00Z");
    assert.deepEqual(weeks.periods.map((period) => [period.label, period.fills, period.realizedPnl, period.oversold]),
      [["2026-W23", 4, 2n, true], ["2026-W24", 2, 2n, false]]);
    // A range that starts after the oversold sells marks none of its periods.
    const later = report(fills, "UTC", "day", "2026-06-05T00:00:00Z", "2026-06-09T00:00:00Z");
    assert.deepEqual(later.periods.map((period) => period.oversold), [false, false, false, false]);
    assert.deepEqual([later.realizedBefore, later.oversold], [2n, true]);
  });

  test("unknown order and slot-timestamp conflicts are flagged", () => {
    // Two slotless fills with one timestamp have no established order.
    const tied = [fill("b1", "buy", 1n, 4n, "2026-07-01T12:00:00Z"), fill("s1", "sell", 1n, 6n, "2026-07-01T12:00:00Z")];
    assert.equal(report(tied, "UTC", "day", "2026-07-01T00:00:00Z", "2026-07-02T00:00:00Z").orderUnknown, true);

    // Slot order says buy then sell; the timestamps put the sell a day before the buy.
    const crossed = [
      fill("b1", "buy", 1n, 4n, "2026-07-02T12:00:00Z", { slot: 10, transactionIndex: 0 }),
      fill("s1", "sell", 1n, 6n, "2026-07-01T12:00:00Z", { slot: 11, transactionIndex: 0 }),
    ];
    const result = report(crossed, "UTC", "day", "2026-07-01T00:00:00Z", "2026-07-03T00:00:00Z");
    assert.equal(result.timestampConflict, true);
    assert.equal(result.orderUnknown, false);
    // By timestamp the first day's sell is oversold; by slot order it is covered, so the second
    // day's two ends disagree as well. Both days are marked, though the whole history is not oversold.
    assert.deepEqual(result.periods.map((period) => period.oversold), [true, true]);
    assert.equal(result.oversold, false);
    assert.equal(result.realizedPnl, 2n);
    assert.equal(result.realizedBefore + result.periods[0]!.realizedPnl + result.periods[1]!.realizedPnl
      + result.realizedAfter, 2n);
    // The same inversion inside one period changes no period figure, so it is not flagged.
    const inOneDay = report(crossed, "UTC", "week", "2026-07-01T00:00:00Z", "2026-07-03T00:00:00Z");
    assert.equal(inOneDay.timestampConflict, false);
    assert.deepEqual(inOneDay.periods.map((period) => [period.label, period.realizedPnl]), [["2026-W27", 2n]]);
    // Fills of one slot split across two periods are flagged as well.
    const split = [
      fill("b1", "buy", 1n, 4n, "2026-07-01T23:59:59Z", { slot: 12, transactionIndex: 0 }),
      fill("s1", "sell", 1n, 6n, "2026-07-02T00:00:00Z", { slot: 12, transactionIndex: 1 }),
    ];
    assert.equal(report(split, "UTC", "day", "2026-07-01T00:00:00Z", "2026-07-03T00:00:00Z").timestampConflict, true);
  });

  test("bad options are refused with a PnlError", () => {
    const fills = [fill("b1", "buy", 1n, 4n, "2026-01-01T12:00:00Z")];
    const good: PnlPeriodOptions = { timeZone: "UTC", unit: "day", from: 0, to: 86_400 };
    const refuse = (options: unknown, message: RegExp) => assert.throws(
      () => realizedPnlByPeriod(fills, WALLET, MINT, options as PnlPeriodOptions),
      (error: unknown) => error instanceof PnlError && message.test(error.message));
    for (const timeZone of ["", "+01:00", "../UTC", "Europe/Stockholm ", 42, undefined]) {
      refuse({ ...good, timeZone }, /IANA zone name/);
    }
    refuse({ ...good, timeZone: "Mars/Olympus" }, /unknown time zone/);
    for (const unit of ["year", "Day", undefined]) refuse({ ...good, unit }, /day, week or month/);
    refuse(undefined, /day, week or month/);
    for (const [from, to] of [[5, 5], [6, 5], [-1, 5], [0.5, 5], [0, Number.NaN], [0, MAX_PNL_PERIOD_TIME + 1]]) {
      refuse({ ...good, from, to }, /0 <= from < to/);
    }
    // Exactly the limit is accepted; one more period is refused.
    assert.equal(realizedPnlByPeriod(fills, WALLET, MINT, { ...good, to: MAX_PNL_PERIODS * 86_400 }).periods.length,
      MAX_PNL_PERIODS);
    refuse({ ...good, to: MAX_PNL_PERIODS * 86_400 + 1 }, /more than 10000 periods/);
    // Fill errors from computePosition pass through unchanged.
    const mixed = [{ ...fills[0]!, quoteMint: "quote-1" }, { ...fills[0]!, id: "b2", quoteMint: "quote-2" }];
    assert.throws(() => realizedPnlByPeriod(mixed, WALLET, MINT, good), /mixed quote denominations/);
  });

  test("random Stockholm fills match a per-sell FIFO oracle", () => {
    // Deterministic Park-Miller generator; the oracle realizes each sell from the fills before it and
    // labels it by the local date Intl gives for its own instant (Stockholm never repeats a date).
    let seed = 20261214;
    const next = (bound: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % bound;
    };
    const start = at("2026-03-20T00:00:00Z");
    const fills: Fill[] = [];
    let when = start;
    for (let index = 0; index < 400; index += 1) {
      when += next(6 * HOUR);
      const side = index % 3 === 0 || next(2) === 0 ? "buy" : "sell";
      fills.push({ id: "f" + index, wallet: WALLET, mint: MINT, side, baseSize: 1n + BigInt(next(50)),
        quoteSize: BigInt(next(1000)), at: when, slot: index, transactionIndex: 0 });
    }
    const localDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Stockholm", year: "numeric",
      month: "2-digit", day: "2-digit" });
    const expected: Record<string, bigint | undefined> = {};
    let previous = 0n;
    for (let index = 0; index < fills.length; index += 1) {
      const realized = computePosition(fills.slice(0, index + 1), WALLET, MINT).realizedPnl;
      const label = localDate.format(new Date(fills[index]!.at * 1000));
      expected[label] = (expected[label] ?? 0n) + realized - previous;
      previous = realized;
    }
    const result = realizedPnlByPeriod(fills, WALLET, MINT,
      { timeZone: "Europe/Stockholm", unit: "day", from: start, to: when + 1 });
    assert.ok(result.periods.some((period) => period.label === "2026-03-29"));
    for (const period of result.periods) assert.equal(period.realizedPnl, expected[period.label] ?? 0n, period.label);
    assert.deepEqual([result.realizedBefore, result.realizedAfter, result.timestampConflict], [0n, 0n, false]);
    assert.equal(result.realizedPnl, previous);
  });
});

const DAY = 24 * HOUR;

/** Deterministic Park-Miller generator: whole numbers in [0, bound). */
function generator(seed: number): (bound: number) => number {
  let state = seed;
  return (bound) => {
    state = (state * 48271) % 2147483647;
    return state % bound;
  };
}

/**
 * The report rebuilt the slow way: computePosition from scratch on the fills before every boundary, and a
 * comparison of every two slotted fills. Only the period layout (label, start, end) is taken as given.
 */
function replayed(fills: Fill[], options: PnlPeriodOptions,
  layout: PnlPeriodReport = realizedPnlByPeriod([], WALLET, MINT, options)): PnlPeriodReport {
  const own = fills.filter((entry) => entry.wallet === WALLET && entry.mint === MINT);
  const whole = computePosition(own, WALLET, MINT);
  let orderUnknown = whole.orderUnknown;
  const before = (instant: number) => {
    const prefix = own.filter((entry) => entry.at < instant);
    const position = computePosition(prefix, WALLET, MINT);
    orderUnknown ||= position.orderUnknown;
    const net = prefix.reduce((sum, entry) => sum + (entry.side === "buy" ? entry.baseSize : -entry.baseSize), 0n);
    return { fills: prefix.length, realizedPnl: position.realizedPnl, unmatched: position.baseHeld - net };
  };
  const periods = layout.periods.map(({ label, start, end }) => {
    const opening = before(start);
    const closing = before(end);
    return { label, start, end, fills: closing.fills - opening.fills,
      realizedPnl: closing.realizedPnl - opening.realizedPnl, oversold: closing.unmatched !== opening.unmatched };
  });
  const last = periods[periods.length - 1]!;
  const edges = [...periods.map((period) => period.start), last.end];
  const periodOf = (instant: number) => edges.filter((edge) => edge <= instant).length;
  const slotted = own.filter((entry) => Number.isSafeInteger(entry.slot) && entry.slot! >= 0);
  const timestampConflict = slotted.some((a) => slotted.some((b) => a.slot === b.slot
    ? periodOf(a.at) !== periodOf(b.at)
    : a.slot! < b.slot! && periodOf(a.at) > periodOf(b.at)));
  return {
    wallet: WALLET, mint: MINT, timeZone: layout.timeZone, unit: layout.unit, periods,
    realizedBefore: before(periods[0]!.start).realizedPnl,
    realizedAfter: whole.realizedPnl - before(last.end).realizedPnl,
    realizedPnl: whole.realizedPnl, oversold: whole.oversold, orderUnknown, timestampConflict,
  };
}

/** Copies of the fills whose base amounts count how often they are read. */
function counted(fills: Fill[]): { fills: Fill[]; reads: () => number } {
  let reads = 0;
  return {
    fills: fills.map((entry) => ({ ...entry, get baseSize() { reads += 1; return entry.baseSize; } })),
    reads: () => reads,
  };
}

describe("one FIFO sweep across all period boundaries", () => {
  test("a fill on a boundary instant belongs to the period that starts there", () => {
    const fills = [
      fill("b1", "buy", 7n, 100n, "2026-03-28T22:59:59Z"), // the last second of 28 March in Stockholm
      fill("s1", "sell", 2n, 40n, "2026-03-28T23:00:00Z"), // the first instant of 29 March: 40 - 28 = 12
      fill("s2", "sell", 2n, 40n, "2026-03-29T21:59:59Z"), // its last second: 40 - floor(72 * 2 / 5) = 12
      { ...fill("s3", "sell", 1n, 20n, "2026-03-29T21:59:59Z"), at: at("2026-03-29T22:00:00Z") - 0.25 }, // 20 - 14 = 6
      fill("s4", "sell", 1n, 20n, "2026-03-29T22:00:00Z"), // the first instant of 30 March: 20 - 15 = 5
      fill("s5", "sell", 3n, 60n, "2026-04-02T22:00:00Z"), // 3 April, one of three held: 20 - 15 = 5
    ];
    const options: PnlPeriodOptions = { timeZone: "Europe/Stockholm", unit: "day",
      from: at("2026-03-27T12:00:00Z"), to: at("2026-04-05T12:00:00Z") };
    const result = realizedPnlByPeriod(fills, WALLET, MINT, options);
    assert.deepEqual(result.periods.map((period) => [period.label, period.fills, period.realizedPnl, period.oversold]), [
      ["2026-03-27", 0, 0n, false], ["2026-03-28", 1, 0n, false], ["2026-03-29", 3, 30n, false],
      ["2026-03-30", 1, 5n, false], ["2026-03-31", 0, 0n, false], ["2026-04-01", 0, 0n, false],
      ["2026-04-02", 0, 0n, false], ["2026-04-03", 1, 5n, true], ["2026-04-04", 0, 0n, false],
      ["2026-04-05", 0, 0n, false],
    ]);
    assert.deepEqual([result.realizedBefore, result.realizedAfter, result.realizedPnl], [0n, 0n, 40n]);
    assert.deepEqual(result, replayed(fills, options));
    // The range edges follow the same rule: s4 is the first fill inside a range that starts on it.
    const later = realizedPnlByPeriod(fills, WALLET, MINT, { ...options, from: at("2026-03-29T22:00:00Z"),
      to: at("2026-04-02T22:00:00Z") });
    assert.deepEqual([later.realizedBefore, later.realizedAfter], [30n, 5n]);
    assert.deepEqual(later.periods.map((period) => period.fills), [1, 0, 0, 0]);
  });

  test("random histories match computePosition replayed at every boundary", () => {
    const next = generator(20261228);
    const pick = <T>(values: T[]): T => values[next(values.length)]!;
    const from = at("2026-03-10T12:00:00Z");
    const to = at("2026-04-20T12:00:00Z");
    const seen = { empty: 0, onEdge: 0, oversold: 0, conflict: 0, slotOrderOnly: 0, slotlessLater: 0, known: 0 };
    for (let round = 0; round < 200; round += 1) {
      const unit = pick<PnlPeriodOptions["unit"]>(["day", "day", "week", "month"]);
      const options: PnlPeriodOptions = { timeZone: pick(["Europe/Stockholm", "UTC", "America/St_Johns"]), unit, from, to };
      const layout = realizedPnlByPeriod([], WALLET, MINT, options).periods;
      const edges = [...layout.map((period) => period.start), layout[layout.length - 1]!.end];
      const instants = Array.from({ length: next(60) }, () => next(2) === 0
        ? pick(edges) + pick([-1, -0.5, 0, 0, 0, 1])
        : from - 5 * DAY + next(to - from + 10 * DAY)).sort((a, b) => a - b);
      // Kind 0 gives every fill a slot, 1 gives none, 2 gives some; 3 and 4 also move timestamps.
      const kind = round % 5;
      const exactOrder = next(2) === 0;
      let slot = 100;
      let fills = instants.map((instant, index): Fill => {
        if (exactOrder || index === 0 || instants[index - 1] !== instant || next(2) === 0) slot += 1 + next(3);
        const entry: Fill = { id: "f" + index, wallet: WALLET, mint: MINT, side: pick(["buy", "sell"]),
          baseSize: 1n + BigInt(next(12)), quoteSize: BigInt(next(200)), at: instant };
        // Amounts far beyond 2^53 share the history with single units.
        if (next(8) === 0) entry.baseSize *= 10n ** 24n;
        if (next(8) === 0) entry.quoteSize = entry.quoteSize * 10n ** 24n + 1n;
        if (kind === 1 || (kind === 2 && next(instants.length) < 2)) return entry;
        entry.slot = slot;
        if (exactOrder || next(3) > 0) entry.transactionIndex = next(3);
        if (!exactOrder && next(2) === 0) entry.index = next(3);
        if (!exactOrder && next(2) === 0) entry.source = pick(["a", "b"]);
        if (next(3) === 0) entry.signature = "sig-" + (exactOrder ? next(200) : next(4));
        if (next(6) === 0) entry.reportSequence = next(4);
        return entry;
      });
      if (kind >= 3) fills = fills.map((entry) => (next(8) === 0 ? { ...entry, at: pick(instants) } : entry));
      // The input order must not matter, apart from full ties, which it breaks in both computations.
      for (let index = fills.length - 1; index > 0; index -= 1) {
        const other = next(index + 1);
        [fills[index], fills[other]] = [fills[other]!, fills[index]!];
      }
      const others = fills.slice(0, 3)
        .map((entry, index) => ({ ...entry, ...(index === 0 ? { mint: "mint-2" } : { wallet: "wallet-2" }) }));
      const input = Object.freeze([...others, ...fills].map((entry) => Object.freeze(entry))) as Fill[];

      const result = realizedPnlByPeriod(input, WALLET, MINT, options);
      assert.deepEqual(result, replayed(input, options), "round " + round);
      const inside = result.periods.reduce((sum, period) => sum + period.realizedPnl, 0n);
      assert.equal(result.realizedBefore + inside + result.realizedAfter, computePosition(input, WALLET, MINT).realizedPnl);

      seen.empty += result.periods.filter((period) => period.fills === 0).length;
      seen.onEdge += fills.filter((entry) => edges.includes(entry.at)).length;
      seen.oversold += result.periods.filter((period) => period.oversold).length;
      if (result.timestampConflict) seen.conflict += 1;
      const firstSlotless = Math.min(...fills.filter((entry) => entry.slot === undefined).map((entry) => entry.at));
      if (firstSlotless === Infinity && fills.length > 0) seen.slotOrderOnly += 1;
      if (edges.some((edge) => edge <= firstSlotless && fills.some((entry) => entry.at < edge))
        && edges.some((edge) => edge > firstSlotless)) seen.slotlessLater += 1;
      if (fills.length > 1 && !result.orderUnknown) seen.known += 1;
    }
    // Every case the sweep treats differently was really generated.
    for (const [name, times] of Object.entries(seen)) assert.ok(times >= 20, name + " occurred " + times + " times");
  });

  test("short histories with contradictory chain evidence match the replay as well", () => {
    const next = generator(5551212);
    const pick = <T>(values: T[]): T => values[next(values.length)]!;
    const from = at("2026-07-01T00:00:00Z");
    const options: PnlPeriodOptions = { timeZone: "UTC", unit: "day", from, to: from + 4 * DAY };
    const layout = realizedPnlByPeriod([], WALLET, MINT, options);
    let known = 0;
    let onlyBetween = 0;
    let conflicts = 0;
    for (let round = 0; round < 1800; round += 1) {
      // Few distinct values, so that slots, transactions, signatures and amounts often collide or disagree.
      const evidence = (["complete", "partial", "slotless"] as const)[round % 3]!;
      const fills = Array.from({ length: 2 + next(4) }, (_, index): Fill => {
        const entry: Fill = { id: "f" + index, wallet: WALLET, mint: MINT, side: pick(["buy", "buy", "sell"]),
          baseSize: BigInt(1 + next(3)), quoteSize: BigInt(next(20)), at: from - DAY + next(24) * 6 * HOUR };
        if (evidence === "complete") {
          // Only a signature can contradict these positions.
          Object.assign(entry, { slot: next(8), transactionIndex: next(2), index, source: "a" });
        } else {
          // A slot that is no ordinal counts as absent, and so do the positions within it.
          if (evidence === "partial") entry.slot = next(6) === 0 ? pick([-1, 1.5, Number.NaN]) : next(4);
          else entry.at = from + next(2) * DAY;
          if (next(4) > 0) entry.transactionIndex = next(2);
          if (next(4) > 0) entry.index = next(3);
          if (next(4) > 0) entry.source = pick(["a", "a", "b", ""]);
        }
        if (next(2) === 0) entry.signature = pick(["x", "y", ""]);
        if (next(4) === 0) entry.reportSequence = next(3);
        return entry;
      });
      const result = realizedPnlByPeriod(fills, WALLET, MINT, options);
      assert.deepEqual(result, replayed(fills, options, layout), "round " + round);
      if (!result.orderUnknown) known += 1;
      else if (!computePosition(fills, WALLET, MINT).orderUnknown) onlyBetween += 1;
      if (result.timestampConflict) conflicts += 1;
    }
    for (const times of [known, onlyBetween, conflicts]) assert.ok(times >= 10, [known, onlyBetween, conflicts].join());
  });

  test("a slotless fill switches the earlier fills from slot order to time order", () => {
    const fills = [
      // On 1 July the slots say buy then sell, and the timestamps say the reverse.
      fill("s1", "sell", 1n, 6n, "2026-07-01T10:00:00Z", { slot: 11, transactionIndex: 0 }),
      fill("b1", "buy", 1n, 4n, "2026-07-01T12:00:00Z", { slot: 10, transactionIndex: 0 }),
      fill("b2", "buy", 1n, 9n, "2026-07-02T12:00:00Z"),
      fill("s2", "sell", 1n, 7n, "2026-07-03T12:00:00Z", { slot: 12, transactionIndex: 0 }),
    ];
    const options: PnlPeriodOptions = { timeZone: "UTC", unit: "day", from: at("2026-07-01T00:00:00Z"),
      to: at("2026-07-04T00:00:00Z") };
    const result = realizedPnlByPeriod(fills, WALLET, MINT, options);
    // Before b2 the sell is covered: 6 - 4 = 2. With b2 in the history time decides, the sell of 1 July is
    // unmatched and its 2 is taken back. On 3 July the oldest lot is b1 again: 7 - 4 = 3.
    assert.deepEqual(result.periods.map((period) => [period.label, period.fills, period.realizedPnl, period.oversold]),
      [["2026-07-01", 2, 2n, false], ["2026-07-02", 1, -2n, true], ["2026-07-03", 1, 3n, false]]);
    assert.deepEqual([result.realizedPnl, result.oversold, result.orderUnknown, result.timestampConflict],
      [3n, true, true, false]);
    assert.deepEqual(result, replayed(fills, options));
  });

  test("an order that is unknown only at one boundary still marks the report", () => {
    // One signature in two slots contradicts itself. The fill of slot 2 separates them once it arrives.
    const fills = [
      fill("b1", "buy", 4n, 40n, "2026-07-01T10:00:00Z", { slot: 1, transactionIndex: 0, signature: "sig-1" }),
      fill("s1", "sell", 2n, 30n, "2026-07-01T11:00:00Z", { slot: 3, transactionIndex: 0, signature: "sig-1" }),
      fill("s2", "sell", 1n, 13n, "2026-07-02T10:00:00Z", { slot: 2, transactionIndex: 0, signature: "sig-2" }),
    ];
    const options: PnlPeriodOptions = { timeZone: "UTC", unit: "day", from: at("2026-07-02T00:00:00Z"),
      to: at("2026-07-04T00:00:00Z") };
    const result = realizedPnlByPeriod(fills, WALLET, MINT, options);
    assert.equal(computePosition(fills, WALLET, MINT).orderUnknown, false);
    assert.deepEqual([result.orderUnknown, result.timestampConflict, result.realizedBefore], [true, true, 10n]);
    assert.deepEqual(result, replayed(fills, options));
    // A range from 3 July on never looks between the two days, so its order is known.
    const after = realizedPnlByPeriod(fills, WALLET, MINT, { ...options, from: at("2026-07-03T00:00:00Z") });
    assert.deepEqual([after.orderUnknown, after.timestampConflict, after.realizedBefore], [false, false, 13n]);
  });

  test("more periods never read the fills again", () => {
    const start = at("2025-01-01T00:00:00Z");
    const history = Array.from({ length: 360 }, (_, index): Fill => ({ id: "f" + index, wallet: WALLET, mint: MINT,
      side: index % 3 === 2 ? "sell" : "buy", baseSize: 5n, quoteSize: BigInt(index), at: start + index * DAY, slot: index,
      transactionIndex: 0 }));
    const reads = (fills: Fill[], unit: PnlPeriodOptions["unit"]) => {
      const input = counted(fills);
      const result = realizedPnlByPeriod(input.fills, WALLET, MINT,
        { timeZone: "UTC", unit, from: start, to: start + 360 * DAY });
      assert.equal(result.periods.reduce((sum, period) => sum + period.fills, 0), 360);
      assert.equal(result.periods.length, unit === "day" ? 360 : 12);
      return input.reads();
    };
    const once = reads(history, "month");
    assert.ok(once >= 360 && once <= 360 * 20, "monthly reads: " + once);
    assert.equal(reads(history, "day"), once);
    const legacy = history.map(({ slot: _slot, transactionIndex: _index, ...entry }) => entry);
    assert.equal(reads(legacy, "day"), reads(legacy, "month"));
    // One slotless fill or one late timestamp starts the sweep over once, not on every later day.
    const mixed = history.map((entry, index) => (index === 180 ? legacy[180]! : entry));
    const late = history.map((entry, index) => (index === 90 ? { ...entry, at: start + 200 * DAY } : entry));
    for (const fills of [mixed, late]) {
      const daily = reads(fills, "day");
      assert.ok(daily < 2 * once, "daily reads: " + daily + ", one sweep: " + once);
    }
  });

  test("a fill computePosition refuses is refused for every range", () => {
    const good = fill("b1", "buy", 5n, 10n, "2026-07-01T10:00:00Z");
    const bad: [Partial<Record<keyof Fill, unknown>>, RegExp][] = [
      [{ at: Number.NaN }, /timestamp/], [{ at: -1 }, /timestamp/], [{ side: "swap" }, /side must be/],
      [{ baseSize: 5 }, /unknown base amount/], [{ quoteSize: undefined }, /unknown quote amount/],
      [{ baseSize: 0n }, /non-positive size/], [{ quoteSize: -1n }, /negative quote amount/],
      [{ quoteMint: "unknown" }, /unknown quote denomination/], [{ quoteMint: "quote-2" }, /mixed quote denominations/],
    ];
    for (const [change, message] of bad) {
      const fills = [good, { ...good, id: "x1", at: at("2026-07-05T10:00:00Z"), ...change } as Fill];
      const refused = (run: () => unknown) => {
        try {
          run();
        } catch (error) {
          assert.ok(error instanceof PnlError);
          assert.match(error.message, message);
          return error.message;
        }
        return assert.fail("accepted " + message);
      };
      const expected = refused(() => computePosition(fills, WALLET, MINT));
      // The bad fill lies after the first of these days, on the second and before the third.
      for (const day of ["2026-07-02", "2026-07-05", "2026-07-08"]) {
        assert.equal(refused(() => report(fills, "UTC", "day", "2026-07-01T00:00:00Z", day + "T12:00:00Z")), expected);
        assert.equal(refused(() => report(fills, "UTC", "day", day + "T00:00:00Z", day + "T12:00:00Z")), expected);
      }
      // Another wallet's fills are never validated here.
      assert.equal(report([good, { ...fills[1]!, wallet: "wallet-2" }], "UTC", "day", "2026-07-01T00:00:00Z",
        "2026-07-02T00:00:00Z").periods[0]!.fills, 1);
    }
  });
});
