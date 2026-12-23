// Synthetic validation and previews only. No trades or fees are charged.
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import {
  BOUNDS, LAMPORTS_PER_SOL, MAX_SCHEDULE_PERIODS, assertLaunchConfig, validateLaunchConfig,
  type ConfigError, type ConfigErrorCode, type FeeSchedule, type LaunchConfig,
} from "../src/config.js";
import { feeAtPeriod, isMonotonic, scheduleTable } from "../src/fee-schedule.js";

function checkConfig(overrides: Partial<LaunchConfig>, ...expected: ConfigErrorCode[]): void {
  const config: LaunchConfig = {
    totalSupply: 1_000_000n, onCurveBps: 5_000, targetLamports: 25n * LAMPORTS_PER_SOL,
    protocolFeeBps: 0, creatorFeeBps: 0, referralFeeBps: 0,
    feeSchedule: { mode: "fixed", cliffBps: 0, floorBps: 0, periods: 0 },
    migration: "cpmm", ...overrides,
  };
  const label = inspect(overrides);
  const errors: ConfigError[] = validateLaunchConfig(config);
  assert.deepEqual(errors.map(error => error.code), expected, label);
  if (expected.length === 0) {
    assert.doesNotThrow(() => assertLaunchConfig(config), label);
    return;
  }
  // ConfigError is a record. The thrown Error carries all records in order.
  const reasons = errors.map(({ code, message }) => {
    assert.match(message, /\S/);
    return `${code}: ${message}`;
  });
  assert.throws(() => assertLaunchConfig(config), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, "invalid launch config - " + reasons.join("; "), label);
    return true;
  }, label);
}

test("curve allocation includes both endpoints and excludes their outer neighbours", () => {
  const { minOnCurveBps, maxOnCurveBps } = BOUNDS;
  assert.deepEqual([minOnCurveBps, maxOnCurveBps], [1_000, 9_000]);
  checkConfig({ onCurveBps: minOnCurveBps - 1 }, "on-curve-out-of-range");
  checkConfig({ onCurveBps: minOnCurveBps });
  checkConfig({ onCurveBps: maxOnCurveBps });
  checkConfig({ onCurveBps: maxOnCurveBps + 1 }, "on-curve-out-of-range");
});

test("one reserved basis point can overfill an otherwise valid curve", () => {
  const onCurveBps = BOUNDS.maxOnCurveBps;
  const rounds = [{ opensAt: 1, shareBps: 10_000 }];
  checkConfig({ onCurveBps, reserved: { reservedBps: 1_000, rounds } });
  checkConfig({ onCurveBps, reserved: { reservedBps: 1_001, rounds } }, "reserved-overflows-supply");
  checkConfig({ onCurveBps, reserved: { reservedBps: 0, rounds } }, "reserved-invalid");
});

test("supply starts at one whole base unit", () => {
  checkConfig({ totalSupply: 0n }, "supply-zero");
  checkConfig({ totalSupply: 1n });
  checkConfig({ totalSupply: (1n << 64n) - 1n });
  checkConfig({ totalSupply: 1.5 as unknown as bigint }, "supply-invalid");
});

test("the graduation threshold distinguishes adjacent lamports", () => {
  assert.equal(LAMPORTS_PER_SOL, 1_000_000_000n);
  const minimum = BOUNDS.minTargetLamports;
  for (const targetLamports of [-1n, 0n, minimum - 1n]) {
    checkConfig({ targetLamports }, "target-too-small");
  }
  for (const targetLamports of [minimum, minimum + 1n, (1n << 53n) + 1n]) {
    checkConfig({ targetLamports });
  }
});

test("malformed lamports fail before threshold comparison or rounding", () => {
  for (const amount of [NaN, Infinity, -Infinity, -1, 24_000_000_000.5, 24_000_000_000, "24000000000", undefined]) {
    checkConfig({ targetLamports: amount as unknown as bigint }, "target-invalid");
  }
});

test("each fee has its own inclusive cap below the combined cap", () => {
  assert.equal(BOUNDS.maxFeeBps, 500);
  for (const field of ["protocolFeeBps", "creatorFeeBps", "referralFeeBps"] as const) {
    checkConfig({ [field]: -1 }, "fee-bps-negative");
    checkConfig({ [field]: 0 });
    checkConfig({ [field]: BOUNDS.maxFeeBps });
    checkConfig({ [field]: BOUNDS.maxFeeBps + 1 }, "fee-bps-sum-too-high");
    checkConfig({ [field]: 0.5 }, "fee-bps-invalid");
    checkConfig({ [field]: NaN }, "fee-bps-invalid");
    checkConfig({ [field]: Number.MAX_SAFE_INTEGER + 1 }, "fee-bps-invalid", "fee-bps-sum-too-high");
  }
});

test("three individually valid fees straddle the combined ceiling", () => {
  const rates = { protocolFeeBps: 311, creatorFeeBps: 347 };
  const remaining = BOUNDS.maxTotalFeeBps - rates.protocolFeeBps - rates.creatorFeeBps;
  checkConfig({ ...rates, referralFeeBps: remaining - 1 });
  checkConfig({ ...rates, referralFeeBps: remaining });
  checkConfig({ ...rates, referralFeeBps: remaining + 1 }, "fee-bps-sum-too-high");
});

test("assertion preserves simultaneous failures including both fee violations", () => {
  checkConfig({
    totalSupply: -1n, onCurveBps: BOUNDS.maxOnCurveBps + 1, targetLamports: -1n,
    protocolFeeBps: 501, creatorFeeBps: 500,
    feeSchedule: { mode: "exponential", cliffBps: 10_001, floorBps: 0, periods: 0 },
  },
    "supply-zero", "on-curve-out-of-range", "target-too-small",
    "fee-bps-sum-too-high", "fee-bps-sum-too-high",
    "schedule-cliff-out-of-range", "schedule-periods-invalid", "schedule-exponential-needs-floor",
  );
});

function checkRefusal(schedule: FeeSchedule, ...codes: ConfigErrorCode[]): void {
  checkConfig({ feeSchedule: schedule }, ...codes);
  assert.throws(() => feeAtPeriod(schedule, 0), RangeError);
  assert.throws(() => isMonotonic(schedule), RangeError);
  assert.throws(() => scheduleTable(schedule), RangeError);
}

const linear: FeeSchedule = { mode: "linear", cliffBps: 10_000, floorBps: 0, periods: 1 };
const exponential: FeeSchedule = { ...linear, mode: "exponential", floorBps: 1 };
const fixed: FeeSchedule = { ...linear, mode: "fixed", periods: 0 };

test("cliff and floor bounds agree across validation and preview", () => {
  checkRefusal({ ...linear, cliffBps: -1 }, "schedule-cliff-out-of-range", "schedule-floor-above-cliff");
  checkRefusal({ ...linear, cliffBps: 10_001 }, "schedule-cliff-out-of-range");
  checkRefusal({ ...linear, floorBps: -1 }, "schedule-floor-above-cliff");
  checkRefusal({ ...linear, cliffBps: 37, floorBps: 38 }, "schedule-floor-above-cliff");
  checkRefusal({ ...linear, floorBps: 10_001 }, "schedule-floor-above-cliff");
  checkRefusal({ ...exponential, floorBps: 0 }, "schedule-exponential-needs-floor");
  checkRefusal({ ...fixed, cliffBps: 1.5 }, "schedule-cliff-out-of-range");
  checkRefusal({ ...fixed, floorBps: NaN }, "schedule-floor-above-cliff");
});

test("only fixed schedules allow zero steps and they forbid nonzero counts", () => {
  for (const periods of [-1, 1, MAX_SCHEDULE_PERIODS + 1]) {
    checkRefusal({ ...fixed, periods }, "schedule-periods-invalid");
  }
  for (const schedule of [linear, exponential]) {
    checkRefusal({ ...schedule, periods: 0 }, "schedule-periods-invalid");
  }
});

test("decay rejects the first excess period and malformed counts", () => {
  assert.equal(MAX_SCHEDULE_PERIODS, 100_000);
  for (const schedule of [linear, exponential]) {
    for (const periods of [-1, 1.5, NaN, Infinity, MAX_SCHEDULE_PERIODS + 1]) {
      checkRefusal({ ...schedule, periods }, "schedule-periods-invalid");
    }
  }
});

function checkPreview(schedule: FeeSchedule): void {
  checkConfig({ feeSchedule: schedule });
  const { mode, cliffBps, floorBps, periods } = schedule;
  const rows = scheduleTable(schedule);
  const label = `${mode} ${cliffBps} to ${floorBps} over ${periods}`;
  assert.equal(rows.length, periods + 1, label);
  assert.equal(rows[0].feeBps, cliffBps, label);
  for (let p = 0; p <= periods; p++) {
    const fee = feeAtPeriod(schedule, p);
    assert.equal(rows[p].period, p, label);
    assert.equal(rows[p].feeBps, fee, label);
    assert.ok(Number.isInteger(fee) && floorBps <= fee && fee <= cliffBps, `${label} at ${p}`);
    if (mode === "linear") {
      // Nearest whole bps, ties upward. All products fit in safe integers.
      const weighted = cliffBps * (periods - p) + floorBps * p;
      const twiceError = 2 * (fee * periods - weighted);
      assert.ok(-periods < twiceError && twiceError <= periods, `${label} at ${p}`);
    }
  }
  const nonIncreasing = rows.every((row, i) => i === 0 || row.feeBps <= rows[i - 1].feeBps);
  assert.equal(isMonotonic(schedule), nonIncreasing, label);
  assert.ok(nonIncreasing, label);
  const terminal = mode === "fixed" ? cliffBps : floorBps;
  for (const p of [periods, periods + 0.5, periods + 1, Number.MAX_SAFE_INTEGER, Number.MAX_VALUE]) {
    assert.equal(feeAtPeriod(schedule, p), terminal, `${label} at ${p}`);
  }
}

test("fixed previews retain the cliff even with a lower floor", () => {
  checkPreview(fixed);
  checkPreview({ ...fixed, floorBps: 9_999 });
});

test("single steps and flat decays include both endpoint rows", () => {
  checkPreview(linear);
  checkPreview(exponential);
  checkPreview({ ...linear, cliffBps: 0 });
  for (const schedule of [linear, exponential]) {
    checkPreview({ ...schedule, floorBps: 10_000, periods: 17 });
  }
});

test("one basis point of decay allows long rounding plateaus", () => {
  for (const schedule of [linear, exponential]) {
    for (const periods of [2, 3, 31, 256]) {
      checkPreview({ ...schedule, floorBps: 9_999, periods });
    }
  }
});

test("maximum length linear decay rounds each row to the nearest bps", () => {
  checkPreview({ ...linear, periods: MAX_SCHEDULE_PERIODS });
});

test("maximum length exponential decay crosses exact powers of ten", () => {
  const schedule = { ...exponential, periods: MAX_SCHEDULE_PERIODS };
  checkPreview(schedule);
  assert.deepEqual([25_000, 50_000, 75_000].map(p => feeAtPeriod(schedule, p)), [1_000, 100, 10]);
});

test("fractional indices stay in their period and nonfinite indices restart", () => {
  for (const schedule of [linear, exponential]) {
    const decay = { ...schedule, cliffBps: 8, floorBps: 1, periods: 3 };
    checkPreview(decay);
    for (const p of [-Infinity, -0.5, NaN, Infinity, 0.99]) {
      assert.equal(feeAtPeriod(decay, p), 8);
    }
    const expected = schedule.mode === "linear" ? [6, 3] : [4, 2];
    assert.deepEqual([1.99, 2.99].map(p => feeAtPeriod(decay, p)), expected);
  }
});
