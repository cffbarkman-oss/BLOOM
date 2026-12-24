// Synthetic schedules only. This is the disclosure preview: no trade is made and no fee is charged.
//
// The preview works in floating point. Expected rates come from BigInt arithmetic or are written out.
// The module is never compared with a second copy of its own formula.
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { MAX_SCHEDULE_PERIODS, type FeeSchedule } from "../src/config.js";
import { BPS, feeAtPeriod, isMonotonic, scheduleTable } from "../src/fee-schedule.js";

const UNKNOWN_MODE = "unknown schedule mode: it must be fixed, linear or exponential";
const BAD_PERIODS = "invalid schedule period count";
const BAD_RATES = "invalid schedule rates";

const fixed: FeeSchedule = { mode: "fixed", cliffBps: 300, floorBps: 100, periods: 0 };
const linear: FeeSchedule = { mode: "linear", cliffBps: 500, floorBps: 100, periods: 4 };
const exponential: FeeSchedule = { mode: "exponential", cliffBps: 1_600, floorBps: 100, periods: 4 };
const MODES = [fixed, linear, exponential];

/** The rate a schedule ends on. A fixed schedule holds its cliff, whatever its floor says. */
const finalFee = ({ mode, cliffBps, floorBps }: FeeSchedule) => (mode === "fixed" ? cliffBps : floorBps);
const fees = (schedule: FeeSchedule) => scheduleTable(schedule).map((row) => row.feeBps);

/** Exact linear rate as a whole number of bps, with a tie rounded up. */
function exactLinear({ cliffBps, floorBps, periods }: FeeSchedule, period: number): number {
  const weighted = BigInt(cliffBps) * BigInt(periods - period) + BigInt(floorBps) * BigInt(period);
  return Number((2n * weighted + BigInt(periods)) / (2n * BigInt(periods)));
}

/**
 * True when `rate` is the whole bps nearest to cliff * (floor / cliff) ** (period / periods).
 *
 * Both sides are doubled and raised to `periods`, which leaves only integers to compare. No tie can
 * happen. The root of a whole number is whole or irrational, never a half.
 */
function isNearestExponential({ cliffBps, floorBps, periods }: FeeSchedule, period: number, rate: number): boolean {
  const n = BigInt(periods);
  const target = 2n ** n * BigInt(cliffBps) ** BigInt(periods - period) * BigInt(floorBps) ** BigInt(period);
  return BigInt(2 * rate - 1) ** n < target && target < BigInt(2 * rate + 1) ** n;
}

/** Holds a valid schedule to every property its table must have, and returns the previewed rates. */
function checkTable(schedule: FeeSchedule): number[] {
  const label = inspect(schedule);
  const { cliffBps, floorBps, periods } = schedule;
  const rows = scheduleTable(schedule);
  assert.equal(rows.length, periods + 1, label);
  assert.equal(rows[0].feeBps, cliffBps, label);
  assert.equal(rows[periods].feeBps, finalFee(schedule), label);
  rows.forEach(({ period, feeBps }, index) => {
    assert.equal(period, index, label);
    assert.equal(feeBps, feeAtPeriod(schedule, index), label);
    // Number.isInteger is false for NaN and for both infinities.
    assert.ok(Number.isInteger(feeBps) && floorBps <= feeBps && feeBps <= cliffBps, `${feeBps} at ${index} of ${label}`);
    assert.ok(index === 0 || feeBps <= rows[index - 1].feeBps, `rises at ${index} of ${label}`);
  });
  assert.equal(isMonotonic(schedule), true, label);
  return rows.map((row) => row.feeBps);
}

/** Every cliff up to `maxCliff`, every floor from `minFloor` to that cliff, and 1 to 12 periods. */
function* smallSchedules(mode: "linear" | "exponential", minFloor: number, maxCliff: number): Generator<FeeSchedule> {
  for (let cliffBps = minFloor; cliffBps <= maxCliff; cliffBps++) {
    for (let floorBps = minFloor; floorBps <= cliffBps; floorBps++) {
      for (let periods = 1; periods <= 12; periods++) yield { mode, cliffBps, floorBps, periods };
    }
  }
}

function assertRefused(schedule: unknown, message: string): void {
  const input = schedule as FeeSchedule;
  const error = { name: "RangeError", message };
  // No period skips the checks, including those that would clamp to the opening fee.
  for (const period of [0, 1, -1, 1e9, NaN, Infinity, -Infinity]) {
    assert.throws(() => feeAtPeriod(input, period), error, `${inspect(schedule)} at ${period}`);
  }
  assert.throws(() => isMonotonic(input), error, inspect(schedule));
  assert.throws(() => scheduleTable(input), error, inspect(schedule));
}

test("an unknown mode is refused by name in all three functions", () => {
  for (const mode of ["quadratic", "", "Linear", " linear", "toString", "constructor", "__proto__", undefined, null, 0, true, ["linear"]]) {
    for (const schedule of MODES) assertRefused({ ...schedule, mode }, UNKNOWN_MODE);
  }
  // The mode is named first, even when nothing else in the schedule is valid.
  assertRefused({ mode: "quadratic", cliffBps: NaN, floorBps: -1, periods: -1 }, UNKNOWN_MODE);
});

test("a missing schedule is refused like an unknown mode", () => {
  for (const schedule of [undefined, null, {}, [], 500, "linear"]) assertRefused(schedule, UNKNOWN_MODE);
});

test("an invalid period count is refused before the rates are judged", () => {
  const malformed = [-1, 0.5, 1.5, NaN, Infinity, -Infinity, MAX_SCHEDULE_PERIODS + 1, 2 ** 53, "4", 4n, null, undefined];
  for (const periods of malformed) {
    for (const schedule of MODES) {
      assertRefused({ ...schedule, periods }, BAD_PERIODS);
      assertRefused({ ...schedule, periods, cliffBps: NaN }, BAD_PERIODS);
    }
  }
  // Zero steps belong to the fixed mode alone, and one step or more to the other two.
  assertRefused({ ...linear, periods: 0 }, BAD_PERIODS);
  assertRefused({ ...exponential, periods: 0 }, BAD_PERIODS);
  assertRefused({ ...fixed, periods: 1 }, BAD_PERIODS);
  assertRefused({ ...fixed, periods: MAX_SCHEDULE_PERIODS }, BAD_PERIODS);
});

test("an invalid rate is refused in every mode", () => {
  const malformed = [-1, -0.5, 100.5, NaN, Infinity, -Infinity, BPS + 1, Number.MAX_VALUE, "100", 100n, null, undefined, true];
  for (const schedule of MODES) {
    for (const rate of malformed) {
      assertRefused({ ...schedule, cliffBps: rate }, BAD_RATES);
      assertRefused({ ...schedule, floorBps: rate }, BAD_RATES);
    }
    assertRefused({ ...schedule, floorBps: schedule.cliffBps + 1 }, BAD_RATES);
    assert.equal(feeAtPeriod({ ...schedule, floorBps: schedule.cliffBps }, 0), schedule.cliffBps);
    assert.equal(feeAtPeriod({ ...schedule, cliffBps: BPS }, 0), BPS);
  }
  // Only an exponential decay needs a floor above zero, because no ratio reaches zero.
  assertRefused({ ...exponential, floorBps: 0 }, BAD_RATES);
  assertRefused({ ...exponential, cliffBps: 0, floorBps: 0 }, BAD_RATES);
  assert.equal(feeAtPeriod({ ...linear, floorBps: 0 }, 4), 0);
});

test("the rates that were checked are the rates that are previewed", () => {
  const invalid = { mode: ["cubic", UNKNOWN_MODE], periods: [Infinity, BAD_PERIODS], cliffBps: [NaN, BAD_RATES], floorBps: [-5_000, BAD_RATES] } as const;
  const readings = [(s: FeeSchedule) => feeAtPeriod(s, 2), isMonotonic, scheduleTable];
  /** A copy whose `field` gives `first` on the first read and `later` on every read after it. */
  const changing = (schedule: FeeSchedule, field: keyof FeeSchedule, first: unknown, later: unknown): FeeSchedule => {
    let reads = 0;
    return Object.defineProperty({ ...schedule }, field, { enumerable: true, get: () => (reads++ === 0 ? first : later) });
  };
  for (const schedule of MODES) {
    for (const field of ["mode", "periods", "cliffBps", "floorBps"] as const) {
      const [bad, message] = invalid[field];
      for (const read of readings) {
        const label = `${read.name || "feeAtPeriod"} ${schedule.mode} ${field}`;
        // A value that is invalid when read is refused, though a second look would pass it.
        assert.throws(() => read(changing(schedule, field, bad, schedule[field])), { name: "RangeError", message }, label);
        // A value that turns bad after its check is never previewed.
        assert.deepEqual(read(changing(schedule, field, schedule[field], bad)), read(schedule), label);
      }
    }
  }
});

test("a period that is zero, negative or not finite previews the opening fee", () => {
  for (const schedule of [...MODES, { ...linear, periods: 1 }, { ...exponential, periods: MAX_SCHEDULE_PERIODS }]) {
    for (const period of [0, -0, -Number.MIN_VALUE, -0.5, -1, -Number.MAX_VALUE, NaN, Infinity, -Infinity]) {
      assert.equal(feeAtPeriod(schedule, period), schedule.cliffBps, `${schedule.mode} at ${period}`);
    }
  }
});

test("a period at or past the end previews the final fee", () => {
  for (const schedule of [...MODES, { ...linear, periods: 1 }, { ...exponential, periods: MAX_SCHEDULE_PERIODS }]) {
    const { periods } = schedule;
    // The largest double is a finite period and ends the decay. Infinity restarts it instead.
    for (const period of [periods, periods + 0.5, periods + 1, 2 ** 53, Number.MAX_VALUE]) {
      assert.equal(feeAtPeriod(schedule, period), finalFee(schedule), `${schedule.mode} at ${period}`);
    }
  }
});

test("a fractional period keeps the fee of its whole period", () => {
  // Every step moves the fee here, so a period read one too early or too late shows.
  for (const [schedule, expected] of [[linear, [500, 400, 300, 200, 100]], [exponential, [1_600, 800, 400, 200, 100]]] as const) {
    assert.deepEqual(fees(schedule), expected);
    expected.forEach((fee, period) => {
      // The last offset stops just short of the next period.
      for (const offset of [0, Number.EPSILON * 4, 0.5, 1 - Number.EPSILON * 4]) {
        assert.equal(feeAtPeriod(schedule, period + offset), fee, `${schedule.mode} at ${period + offset}`);
      }
    });
  }
});

test("fixed schedules preview one row at the cliff for any floor", () => {
  for (const cliffBps of [0, 1, 135, 9_999, BPS]) {
    for (const floorBps of [0, cliffBps]) {
      const schedule: FeeSchedule = { mode: "fixed", cliffBps, floorBps, periods: 0 };
      assert.deepEqual(checkTable(schedule), [cliffBps]);
      for (const period of [-1, 0.5, 1, 1e6, NaN]) assert.equal(feeAtPeriod(schedule, period), cliffBps);
    }
  }
});

test("linear previews match exact integer rounding", () => {
  // Written out: 2.5 and 7.5 are ties, and both round up.
  assert.deepEqual(fees({ mode: "linear", cliffBps: 10, floorBps: 0, periods: 4 }), [10, 8, 5, 3, 0]);
  const large: FeeSchedule[] = [
    { mode: "linear", cliffBps: BPS, floorBps: 0, periods: 7 },
    { mode: "linear", cliffBps: 9_999, floorBps: 1, periods: 4_096 },
    { mode: "linear", cliffBps: BPS, floorBps: 9_999, periods: 1_001 },
    { mode: "linear", cliffBps: 9_973, floorBps: 17, periods: 99_991 },
    { mode: "linear", cliffBps: 1, floorBps: 0, periods: MAX_SCHEDULE_PERIODS },
  ];
  let ties = 0;
  for (const schedule of [...smallSchedules("linear", 0, 12), ...large]) {
    checkTable(schedule).forEach((fee, period) => {
      const exact = exactLinear(schedule, period);
      if (fee !== exact) assert.fail(`${fee} is not ${exact} at ${period} of ${inspect(schedule)}`);
      if ((2 * (schedule.cliffBps - schedule.floorBps) * period) % (2 * schedule.periods) === schedule.periods) ties++;
    });
  }
  assert.ok(ties > 500, `only ${ties} ties were rounded`);
});

test("exponential previews match the exact root of an integer power", () => {
  // Written out: every second rate is an exact power of ten.
  assert.deepEqual(fees({ mode: "exponential", cliffBps: BPS, floorBps: 1, periods: 8 }), [10_000, 3_162, 1_000, 316, 100, 32, 10, 3, 1]);
  const large: FeeSchedule[] = [];
  for (const cliffBps of [135, 500, 9_004, BPS]) {
    for (const floorBps of [1, 7, 100, cliffBps - 1, cliffBps]) {
      for (const periods of [5, 31, 96]) large.push({ mode: "exponential", cliffBps, floorBps, periods });
    }
  }
  for (const schedule of [...smallSchedules("exponential", 1, 12), ...large]) {
    checkTable(schedule).forEach((fee, period) => {
      assert.ok(isNearestExponential(schedule, period, fee), `${fee} is not nearest at ${period} of ${inspect(schedule)}`);
    });
  }
});

test("the documented floating point gap stays within one bps", () => {
  const schedule: FeeSchedule = { mode: "exponential", cliffBps: 9_004, floorBps: 6_520, periods: MAX_SCHEDULE_PERIODS };
  // The module header names this period. The exact side is proven here, in integers.
  assert.equal(isNearestExponential(schedule, 69_460, 7_195), true);
  assert.equal(isNearestExponential(schedule, 69_460, 7_196), false);
  // Math.pow may differ by engine in its last bit, so either neighbour is accepted.
  assert.ok([7_195, 7_196].includes(feeAtPeriod(schedule, 69_460)));
  checkTable(schedule);
});

test("the longest decay lands on its floor from every cliff", () => {
  // Rounding error grows with the period count, so this is where a drift would miss the floor.
  const periods = MAX_SCHEDULE_PERIODS;
  for (let cliffBps = 1; cliffBps <= BPS; cliffBps++) {
    for (const floorBps of [1, Math.ceil(cliffBps / 2), cliffBps]) {
      for (const mode of ["linear", "exponential"] as const) {
        const schedule: FeeSchedule = { mode, cliffBps, floorBps, periods };
        assert.equal(feeAtPeriod(schedule, 0), cliffBps);
        assert.equal(feeAtPeriod(schedule, periods), floorBps);
      }
    }
  }
});

test("an exponential decay never previews above a linear one", () => {
  // A geometric mean is at most the arithmetic mean, and rounding keeps that order.
  let below = 0;
  for (const schedule of [...smallSchedules("exponential", 1, 12), { ...exponential, periods: 5_000 }]) {
    const upper = fees({ ...schedule, mode: "linear" });
    fees(schedule).forEach((fee, period) => {
      assert.ok(fee <= upper[period], `${fee} above ${upper[period]} at ${period} of ${inspect(schedule)}`);
      if (fee < upper[period]) below++;
    });
  }
  assert.ok(below > 1_000, `only ${below} rows were strictly below`);
});

test("the monotonic check refuses a rise and a missed floor", (t) => {
  const round = Math.round;
  // No valid schedule misbehaves, so one previewed rate is replaced through the rounding step.
  const withRate = (from: number, to: number): [number[], boolean] => {
    const { mock } = t.mock.method(Math, "round", (value: number) => (value === from ? to : round(value)));
    try {
      return [fees(linear), isMonotonic(linear)];
    } finally {
      mock.restore();
    }
  };
  assert.deepEqual(withRate(100, 101), [[500, 400, 300, 200, 101], false]);
  assert.deepEqual(withRate(100, 99), [[500, 400, 300, 200, 99], false]);
  assert.deepEqual(withRate(300, 401), [[500, 400, 401, 200, 100], false]);
  // A plateau is not a rise.
  assert.deepEqual(withRate(300, 400), [[500, 400, 400, 200, 100], true]);
  assert.equal(isMonotonic(linear), true);
});

test("a zero fee schedule previews zero at every period", () => {
  for (const schedule of [{ ...fixed, cliffBps: 0, floorBps: 0 }, { ...linear, cliffBps: 0, floorBps: 0 }]) {
    assert.ok(checkTable(schedule).every((fee) => fee === 0));
    for (const period of [-1, 0, 1, 1e6, NaN, Infinity]) assert.equal(feeAtPeriod(schedule, period), 0);
  }
});

test("previews repeat exactly and leave the schedule alone", () => {
  for (const mode of MODES) {
    const schedule = Object.freeze({ ...mode, cliffBps: 9_973, floorBps: 17, periods: mode.mode === "fixed" ? 0 : 997 });
    const first = scheduleTable(schedule);
    // Read backwards, with the fields in another order. No state carries over.
    const { periods, floorBps, cliffBps } = schedule;
    const reordered: FeeSchedule = { periods, floorBps, cliffBps, mode: mode.mode };
    for (let period = periods; period >= 0; period--) {
      assert.equal(feeAtPeriod(reordered, period), first[period].feeBps, `${mode.mode} at ${period}`);
    }
    const expected = structuredClone(first);
    first[0].feeBps = -1;
    first.length = 1;
    assert.deepEqual(scheduleTable(schedule), expected, "a table the caller changed must not reach the next one");
  }
});
