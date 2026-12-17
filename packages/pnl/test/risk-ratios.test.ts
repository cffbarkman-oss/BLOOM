import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { PnlError } from "../src/pnl.js";
import {
  RISK_RATIO_SCALE, RiskRatioInputError, downsideDeviation, meanReturn, sampleStandardDeviation, sharpeRatio, sortinoRatio,
  type DownsideDeviationOptions, type PeriodReturnBps, type RiskRatioInputCode, type SharpeRatioOptions,
  type SortinoRatioOptions,
} from "../src/risk-ratios.js";

// Synthetic per-period returns in bps only: no fills, venues or network.
const show = (value: unknown): string => JSON.stringify(value, (_, v) => typeof v === "bigint" ? v + "n" : v);

/** Lets a test pass the functions input that their types would otherwise reject. */
const loose = (value: unknown) => value as readonly PeriodReturnBps[];

/** The value of an observed figure; any other state makes the test fail. */
function figure(result: { readonly status: string }): bigint {
  assert.equal(result.status, "observed", show(result));
  const { value } = result as { readonly value?: unknown };
  assert.equal(typeof value, "bigint", show(result));
  return value as bigint;
}

const everyFigure: readonly (readonly [string, (returnsBps: readonly PeriodReturnBps[]) => { readonly status: string }])[] = [
  ["meanReturn", (returnsBps) => meanReturn(returnsBps)],
  ["sampleStandardDeviation", (returnsBps) => sampleStandardDeviation(returnsBps)],
  ["downsideDeviation", (returnsBps) => downsideDeviation(returnsBps)],
  ["sharpeRatio", (returnsBps) => sharpeRatio(returnsBps)],
  ["sortinoRatio", (returnsBps) => sortinoRatio(returnsBps)],
];

function refused(call: () => unknown, code: RiskRatioInputCode, index: number | null, message: RegExp): void {
  assert.throws(call, (error: unknown) => {
    assert.ok(error instanceof RiskRatioInputError, String(error));
    assert.ok(error instanceof PnlError);
    assert.equal(error.name, "PnlError");
    assert.equal(error.code, code);
    assert.equal(error.index, index);
    assert.match(error.message, message);
    return true;
  });
}

/** y = floor(sign * sqrt(square / divisor)) with square >= 0, divisor > 0; checked by squaring both bounds. */
function isFlooredRoot(y: bigint, negative: boolean, square: bigint, divisor: bigint): boolean {
  if (!negative) return y >= 0n && y * y * divisor <= square && square < (y + 1n) * (y + 1n) * divisor;
  // floor(-x) = -ceil(x) for x > 0: with m = -y, (m - 1)^2 < x^2 <= m^2.
  const m = -y;
  return m >= 1n && (m - 1n) * (m - 1n) * divisor < square && square <= m * m * divisor;
}

/** y = ceil(sqrt(square / divisor)) for square >= 0 and divisor > 0. */
function isCeiledRoot(y: bigint, square: bigint, divisor: bigint): boolean {
  return y >= 0n && y * y * divisor >= square && (y === 0n || (y - 1n) * (y - 1n) * divisor < square);
}

/**
 * Independent exact model. It shares no code with the module: the spread is the sum of
 * (n * r_i - sum)^2, which is n^2 times the sum of squared deviations, rather than n * sum of squares - sum^2,
 * and every rounded figure is checked by squaring its bounds, with no square root at all.
 * It returns the figures it checked, so the caller can see that the generator reached every state.
 */
function matchesModel(returns: readonly bigint[], targetBps: bigint, riskFreeBps: bigint, periodsPerYear: bigint | null) {
  const n = BigInt(returns.length);
  const k = periodsPerYear ?? 1n;
  const million = RISK_RATIO_SCALE * RISK_RATIO_SCALE;
  let sum = 0n;
  for (const r of returns) sum += r;
  let spread = 0n;
  let downside = 0n;
  let below = 0;
  for (const r of returns) {
    spread += (n * r - sum) ** 2n;
    if (r < targetBps) {
      downside += (targetBps - r) ** 2n;
      below++;
    }
  }

  const mean = figure(meanReturn(returns));
  assert.ok(mean * n <= RISK_RATIO_SCALE * sum && RISK_RATIO_SCALE * sum < (mean + 1n) * n, "mean " + mean);
  // s^2 = spread / (n^2 (n - 1)).
  const deviation = figure(sampleStandardDeviation(returns));
  assert.ok(isCeiledRoot(deviation, million * spread, n * n * (n - 1n)), "deviation " + deviation);
  // d^2 = downside / n.
  const lower = downsideDeviation(returns, { targetBps });
  assert.ok(isCeiledRoot(figure(lower), million * downside, n), "downside " + show(lower));
  assert.equal(lower.status === "observed" && lower.periodsBelowTarget, below);

  // Sharpe^2 = ((sum - n f) / n)^2 / s^2 = (sum - n f)^2 (n - 1) / spread, times k.
  const sharpe = sharpeRatio(returns, { riskFreeBps, periodsPerYear });
  const excess = sum - n * riskFreeBps;
  if (spread === 0n) {
    assert.deepEqual(sharpe, {
      purpose: "reporting-only", status: "undefined-ratio", reason: "zero-deviation",
      periods: returns.length, riskFreeBps, periodsPerYear,
    });
  } else {
    assert.ok(isFlooredRoot(figure(sharpe), excess < 0n, million * k * excess * excess * (n - 1n), spread), "sharpe " + show(sharpe));
  }

  // Sortino^2 = ((sum - n T) / n)^2 / d^2 = (sum - n T)^2 / (n * downside), times k.
  const sortino = sortinoRatio(returns, { targetBps, periodsPerYear });
  const over = sum - n * targetBps;
  if (downside === 0n) {
    assert.deepEqual(sortino, {
      purpose: "reporting-only", status: "undefined-ratio", reason: "no-downside",
      periods: returns.length, targetBps, periodsPerYear,
    });
  } else {
    assert.ok(isFlooredRoot(figure(sortino), over < 0n, million * k * over * over, n * downside), "sortino " + show(sortino));
  }
  return { sharpe, sortino, mean, deviation, downside: figure(lower) };
}

/** Deterministic 32-bit xorshift; the same seed gives the same series on every run. */
function generator(seed: number) {
  let state = seed >>> 0 || 1;
  return (bound: number): number => {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    return state % bound;
  };
}

describe("risk-adjusted ratios from period returns", () => {
  test("six hand-computed monthly returns give the exact figures", () => {
    // Returns 250, -120, 80, 310, -40 and 150 bps: sum 630 over 6 periods, so the mean is 105 bps.
    // Deviations from 105 are 145, -225, -25, 205, -145 and 45; their squares add up to 137,350.
    // Sample variance 137,350 / 5 = 27,470, so s = sqrt(27,470) = 165.7407.. bps.
    // Below a target of 0: -120 and -40. (14,400 + 1,600) / 6 = 2,666.66.., so d = 51.6397.. bps.
    // Sharpe = 105 / 165.7407.. = 0.63351.. and Sortino = 105 / 51.6397.. = 2.03331..
    const month = [250n, -120n, 80n, 310n, -40n, 150n];
    const base = { purpose: "reporting-only", status: "observed", scale: 1_000n, periods: 6 };
    assert.deepEqual(meanReturn(month), { ...base, value: 105_000n, rounding: "floor" });
    assert.deepEqual(sampleStandardDeviation(month), { ...base, value: 165_741n, rounding: "ceil" });
    assert.deepEqual(downsideDeviation(month), { ...base, value: 51_640n, rounding: "ceil", targetBps: 0n, periodsBelowTarget: 2 });
    assert.deepEqual(sharpeRatio(month), { ...base, value: 633n, rounding: "floor", riskFreeBps: 0n, periodsPerYear: null });
    assert.deepEqual(sortinoRatio(month), { ...base, value: 2_033n, rounding: "floor", targetBps: 0n, periodsPerYear: null });

    // Annualised from months: 0.63351.. * sqrt(12) = 2.19457.. and 2.03331.. * sqrt(12) = 7.04361..
    assert.deepEqual(sharpeRatio(month, { periodsPerYear: 12n }),
      { ...base, value: 2_194n, rounding: "floor", riskFreeBps: 0n, periodsPerYear: 12n });
    assert.deepEqual(sortinoRatio(month, { periodsPerYear: 12n }),
      { ...base, value: 7_043n, rounding: "floor", targetBps: 0n, periodsPerYear: 12n });
    assert.equal(RISK_RATIO_SCALE, 1_000n);
  });

  test("fewer than two periods are insufficient for every figure, never zero", () => {
    for (const [name, compute] of everyFigure) {
      assert.deepEqual(compute([]),
        { purpose: "reporting-only", status: "insufficient", reason: "no-periods", periods: 0 }, name);
      // An unknown single period is still one period: too few comes before unknown.
      for (const only of [0n, -5n, 10n ** 30n, null]) {
        const result = compute([only]);
        assert.deepEqual(result, { purpose: "reporting-only", status: "insufficient", reason: "single-period", periods: 1 }, name);
        assert.ok(!("value" in result), name);
      }
    }
    // Options do not change the state.
    assert.equal(sharpeRatio([7n], { riskFreeBps: 1n, periodsPerYear: 365n }).status, "insufficient");
    assert.equal(sortinoRatio([], { targetBps: 50n, periodsPerYear: 12n }).status, "insufficient");
    assert.equal(downsideDeviation([-70n], { targetBps: 0n }).status, "insufficient");
  });

  test("an unknown period withholds every figure rather than using the rest", () => {
    // Without the null the known periods would show a Sharpe ratio of 2.
    assert.equal(figure(sharpeRatio([100n, 300n, 200n])), 2_000n);
    for (const [name, compute] of everyFigure) {
      const result = compute([100n, 300n, null, 200n]);
      assert.deepEqual(result,
        { purpose: "reporting-only", status: "unavailable", reason: "unknown-return", periods: 4, unknownPeriods: 1 }, name);
      assert.ok(!("value" in result), name);
      assert.deepEqual(compute([null, null]),
        { purpose: "reporting-only", status: "unavailable", reason: "unknown-return", periods: 2, unknownPeriods: 2 }, name);
      assert.deepEqual(compute([null, -9_000n, null]),
        { purpose: "reporting-only", status: "unavailable", reason: "unknown-return", periods: 3, unknownPeriods: 2 }, name);
    }
    assert.equal(sortinoRatio([-100n, null], { targetBps: 0n, periodsPerYear: 12n }).status, "unavailable");
  });

  test("equal returns have zero deviation and no finite Sharpe ratio", () => {
    const flat = [50n, 50n, 50n];
    const base = { purpose: "reporting-only", periods: 3 };
    assert.deepEqual(meanReturn(flat), { ...base, status: "observed", value: 50_000n, scale: 1_000n, rounding: "floor" });
    assert.deepEqual(sampleStandardDeviation(flat), { ...base, status: "observed", value: 0n, scale: 1_000n, rounding: "ceil" });
    assert.deepEqual(sharpeRatio(flat),
      { ...base, status: "undefined-ratio", reason: "zero-deviation", riskFreeBps: 0n, periodsPerYear: null });
    // A positive excess over a zero deviation is still undefined and never Infinity, whatever the options are.
    assert.deepEqual(sharpeRatio(flat, { riskFreeBps: -10n, periodsPerYear: 365n }),
      { ...base, status: "undefined-ratio", reason: "zero-deviation", riskFreeBps: -10n, periodsPerYear: 365n });
    assert.deepEqual(sharpeRatio([10n ** 40n, 10n ** 40n]),
      { purpose: "reporting-only", periods: 2, status: "undefined-ratio", reason: "zero-deviation", riskFreeBps: 0n, periodsPerYear: null });

    // Zero returns: every figure is an exact 0 or undefined.
    assert.equal(figure(meanReturn([0n, 0n])), 0n);
    assert.equal(figure(sampleStandardDeviation([0n, 0n])), 0n);
    assert.equal(sharpeRatio([0n, 0n]).status, "undefined-ratio");
    assert.equal(sortinoRatio([0n, 0n]).status, "undefined-ratio");

    // Equal returns below the target do have a downside: d = 50 and Sortino = (50 - 100) / 50 = -1.
    assert.deepEqual(downsideDeviation(flat, { targetBps: 100n }),
      { ...base, status: "observed", value: 50_000n, scale: 1_000n, rounding: "ceil", targetBps: 100n, periodsBelowTarget: 3 });
    assert.deepEqual(sortinoRatio(flat, { targetBps: 100n }),
      { ...base, status: "observed", value: -1_000n, scale: 1_000n, rounding: "floor", targetBps: 100n, periodsPerYear: null });
  });

  test("no period below the target leaves Sortino undefined, never infinite", () => {
    // A return equal to the target is not downside.
    const rising = [0n, 10n, 20n];
    assert.deepEqual(downsideDeviation(rising), {
      purpose: "reporting-only", status: "observed", value: 0n, scale: 1_000n, rounding: "ceil", periods: 3,
      targetBps: 0n, periodsBelowTarget: 0,
    });
    const expected = {
      purpose: "reporting-only", status: "undefined-ratio", reason: "no-downside", periods: 3, targetBps: 0n, periodsPerYear: null,
    };
    assert.deepEqual(sortinoRatio(rising), expected);
    assert.deepEqual(sortinoRatio(rising, { targetBps: 0n, periodsPerYear: null }), expected);
    // Mean 10 and s = 10, so Sharpe is exactly 1 while Sortino has no finite value.
    assert.equal(figure(sharpeRatio(rising)), 1_000n);

    // A negative mean above a lower target has no downside either.
    assert.deepEqual(sortinoRatio([-50n, -10n], { targetBps: -100n, periodsPerYear: 12n }), {
      purpose: "reporting-only", status: "undefined-ratio", reason: "no-downside", periods: 2, targetBps: -100n, periodsPerYear: 12n,
    });

    // One period 1 bp under a target of 1: d = sqrt(1 / 3) = 0.57735.. and Sortino = (10 - 1) / d = 15.58845..
    assert.deepEqual(downsideDeviation(rising, { targetBps: 1n }), {
      purpose: "reporting-only", status: "observed", value: 578n, scale: 1_000n, rounding: "ceil", periods: 3,
      targetBps: 1n, periodsBelowTarget: 1,
    });
    assert.equal(figure(sortinoRatio(rising, { targetBps: 1n })), 15_588n);
  });

  test("a negative mean rounds both ratios down, away from zero", () => {
    // Mean -100, deviations 0, 300, -300: s = sqrt(180,000 / 2) = 300, so Sharpe = -1/3 = -0.333.., floored to -0.334.
    // Downside below 0: (100^2 + 400^2) / 3 = 56,666.66.., so d = 238.0476.. and Sortino = -0.42008..
    const losing = [-100n, 200n, -400n];
    assert.equal(figure(meanReturn(losing)), -100_000n);
    assert.equal(figure(sampleStandardDeviation(losing)), 300_000n);
    assert.equal(figure(downsideDeviation(losing)), 238_048n);
    assert.equal(figure(sharpeRatio(losing)), -334n);
    assert.equal(figure(sortinoRatio(losing)), -421n);

    // Exactly -2 stays -2.000: rounding down never steps past an exact value.
    const falling = [-100n, -300n, -200n];
    assert.equal(figure(sharpeRatio(falling)), -2_000n);
    // d = sqrt((100^2 + 300^2 + 200^2) / 3) = 216.0246.. and Sortino = -200 / d = -0.92582..
    assert.equal(figure(sortinoRatio(falling)), -926n);

    // A tiny negative mean never reads as 0: -1/2,001 bps is -0.0004998.. bps, floored to -0.001.
    const nearlyFlat = [-1n, ...Array.from({ length: 2_000 }, () => 0n)];
    assert.equal(figure(meanReturn(nearlyFlat)), -1n);
    // Nor does a tiny negative ratio. Mean -0.5 and s = 14,142.84.., so Sharpe = -0.0000353..;
    // d = sqrt(10,001^2 / 2) = 7,071.77.., so Sortino = -0.0000707..; both floor to -0.001.
    const balanced = [-10_001n, 10_000n];
    assert.equal(figure(sharpeRatio(balanced)), -1n);
    assert.equal(figure(sortinoRatio(balanced)), -1n);
    // Mean 1/3 bps: positive figures round down, so 0.333.. bps reads 0.333.
    assert.equal(figure(meanReturn([1n, 0n, 0n])), 333n);
    assert.equal(figure(meanReturn([-1n, 0n, 0n])), -334n);
  });

  test("annualisation multiplies by the exact square root before the one rounding", () => {
    // Mean 200 and s = 100, so the per-period Sharpe ratio is exactly 2.
    const steady = [100n, 300n, 200n];
    const sharpe = (periodsPerYear: bigint | null) => figure(sharpeRatio(steady, { periodsPerYear }));
    assert.equal(sharpe(null), 2_000n);
    assert.deepEqual(sharpeRatio(steady, { periodsPerYear: 1n }), {
      purpose: "reporting-only", status: "observed", value: 2_000n, scale: 1_000n, rounding: "floor", periods: 3,
      riskFreeBps: 0n, periodsPerYear: 1n,
    });
    assert.equal(sharpe(4n), 4_000n);
    // Then 2 * sqrt(12) = 6.92820.., 2 * sqrt(52) = 14.42220.. and 2 * sqrt(365) = 38.20994..
    assert.equal(sharpe(12n), 6_928n);
    assert.equal(sharpe(52n), 14_422n);
    assert.equal(sharpe(365n), 38_209n);
    // sqrt(10^30) = 10^15 exactly.
    assert.equal(sharpe(10n ** 30n), 2_000n * 10n ** 15n);

    // Rounding first and then annualising would lose units: 0.633 * sqrt(12) is 2.1928.., not 2.1945..
    const month = [250n, -120n, 80n, 310n, -40n, 150n];
    const perMonth = figure(sharpeRatio(month));
    assert.equal(perMonth, 633n);
    assert.equal(Math.floor(Number(perMonth) * Math.sqrt(12)), 2_192);
    assert.equal(figure(sharpeRatio(month, { periodsPerYear: 12n })), 2_194n);
    assert.equal(Math.floor(Number(figure(sortinoRatio(month))) * Math.sqrt(12)), 7_042);
    assert.equal(figure(sortinoRatio(month, { periodsPerYear: 12n })), 7_043n);

    // Negative ratios: -1/3 * sqrt(12) = -1.15470.., floored to -1.155; rounding first gives -1.158.
    const losing = [-100n, 200n, -400n];
    assert.equal(figure(sharpeRatio(losing, { periodsPerYear: 12n })), -1_155n);
    assert.equal(Math.floor(-334 * Math.sqrt(12)), -1_158);
    // Sortino -0.42008.. * sqrt(365) = -8.02566..
    assert.equal(figure(sortinoRatio(losing, { periodsPerYear: 365n })), -8_026n);
  });

  test("rounding at an exact thousandth boundary has no off-by-one", () => {
    // Sharpe 2 with k = 4,000,002: (1,000 * 2)^2 * k = 4,000,001^2 - 1, so the exact value is
    // 4,000,000.99999.. thousandths. Rounding down gives 4,000,000, and -4,000,001 for Sharpe -2.
    assert.equal(figure(sharpeRatio([100n, 300n, 200n], { periodsPerYear: 4_000_002n })), 4_000_000n);
    assert.equal(figure(sharpeRatio([-100n, -300n, -200n], { periodsPerYear: 4_000_002n })), -4_000_001n);
    // With k = 4,000,001^2 the square root is whole and the figure is exact in both signs.
    const k = 4_000_001n * 4_000_001n;
    assert.equal(figure(sharpeRatio([100n, 300n, 200n], { periodsPerYear: k })), 8_000_002_000n);
    assert.equal(figure(sharpeRatio([-100n, -300n, -200n], { periodsPerYear: k })), -8_000_002_000n);
    // A deviation that is a whole number of bps is exact, not one unit above it.
    assert.equal(figure(sampleStandardDeviation([100n, 300n, 200n])), 100_000n);
    assert.equal(figure(downsideDeviation([-300n, -400n, 0n, 0n], { targetBps: 0n })), 250_000n);
  });

  test("risk-free return and target move the numerators exactly", () => {
    const month = [250n, -120n, 80n, 310n, -40n, 150n];
    // (105 - 50) / 165.7407.. = 0.33184..; (105 - 200) / 165.7407.. = -0.57318..
    assert.equal(figure(sharpeRatio(month, { riskFreeBps: 50n })), 331n);
    assert.equal(figure(sharpeRatio(month, { riskFreeBps: 200n })), -574n);
    assert.equal(figure(sharpeRatio(month, { riskFreeBps: 105n })), 0n);
    // Below a target of 100 lie -120, 80 and -40: (220^2 + 20^2 + 140^2) / 6 = 11,400, so d = 106.7707..
    assert.deepEqual(downsideDeviation(month, { targetBps: 100n }), {
      purpose: "reporting-only", status: "observed", value: 106_771n, scale: 1_000n, rounding: "ceil", periods: 6,
      targetBps: 100n, periodsBelowTarget: 3,
    });
    // Sortino = (105 - 100) / 106.7707.. = 0.04682..
    assert.equal(figure(sortinoRatio(month, { targetBps: 100n })), 46n);
    // A mean exactly on the target gives an observed 0, not a missing figure.
    assert.deepEqual(sortinoRatio(month, { targetBps: 105n }), {
      purpose: "reporting-only", status: "observed", value: 0n, scale: 1_000n, rounding: "floor", periods: 6,
      targetBps: 105n, periodsPerYear: null,
    });
    // The risk-free rate never changes the deviation, and the target never changes Sharpe.
    assert.equal(figure(sampleStandardDeviation(month)), 165_741n);
    assert.equal(figure(sharpeRatio(month)), 633n);
  });

  test("returns far beyond 2^53 stay exact where floating point drifts", () => {
    const big = 10n ** 20n;
    const returns = [big + 1n, big + 2n, big + 3n];
    // Doubles cannot tell these three returns apart, so a float model would see no deviation at all.
    assert.equal(Number(returns[0]), Number(returns[2]));
    assert.equal(figure(meanReturn(returns)), (big + 2n) * 1_000n);
    // s = sqrt((1 + 0 + 1) / 2) = 1 bp exactly.
    assert.equal(figure(sampleStandardDeviation(returns)), 1_000n);
    assert.equal(figure(sharpeRatio(returns)), (big + 2n) * 1_000n);
    // One period 1 bp below a target at the mean: d = sqrt(1 / 3) and Sortino is exactly 0.
    assert.equal(figure(downsideDeviation(returns, { targetBps: big + 2n })), 578n);
    assert.equal(figure(sortinoRatio(returns, { targetBps: big + 2n })), 0n);
    // With the target at the top return: the mean is 1 bp below it and d = sqrt((4 + 1) / 3), so Sortino = -0.77459..
    assert.equal(figure(sortinoRatio(returns, { targetBps: big + 3n })), -775n);

    // Magnitudes near 2^200 of both signs, checked against the exact model.
    const huge = 2n ** 200n;
    const swings = [huge, -huge, huge - 7n, 3n - huge];
    matchesModel(swings, 0n, 0n, null);
    matchesModel(swings, -huge, huge / 3n, 365n);
    // mean 0 exactly: the deviation is huge but both ratios are 0, not a missing figure.
    assert.equal(figure(sharpeRatio([huge, -huge])), 0n);
    assert.equal(figure(sortinoRatio([huge, -huge])), 0n);
  });

  test("ten thousand periods near 2^62 match the exact model", () => {
    const next = generator(0x2_0262);
    const offset = 2n ** 62n;
    const returns = Array.from({ length: 10_000 }, () => offset + BigInt(next(2_000_001)) - 1_000_000n);
    const seen = matchesModel(returns, offset, offset - 5n, 365n);
    assert.equal(seen.sharpe.status, "observed");
    assert.equal(seen.sortino.status, "observed");
  });

  test("seeded random series agree with an independent exact model", () => {
    const next = generator(0x5eed_2026);
    const yearly: readonly (bigint | null)[] = [null, 1n, 4n, 12n, 52n, 365n, 8_760n, 10n ** 30n];
    let undefinedSharpe = 0;
    let undefinedSortino = 0;
    let negativeSharpe = 0;
    let negativeSortino = 0;
    let floatChecked = 0;
    for (let round = 0; round < 2_000; round++) {
      const regime = round % 4;
      // Regime 0: tiny values, many equal series. 1: typical bps. 2: tight around 2^70. 3: up to about 2^100 either way.
      const length = regime === 0 ? 2 + next(4) : 2 + next(30);
      const draw = (): bigint => {
        if (regime === 0) return BigInt(next(3)) - 1n;
        if (regime === 1) return BigInt(next(6_001)) - 2_000n;
        if (regime === 2) return 2n ** 70n + BigInt(next(21)) - 10n;
        return (BigInt(next(2 ** 31)) - 2n ** 30n) * 2n ** 69n + BigInt(next(1_000));
      };
      const returns = Array.from({ length }, draw);
      const targetBps = regime === 1 ? BigInt(next(1_001)) - 500n : draw();
      const riskFreeBps = regime === 1 ? BigInt(next(201)) - 100n : draw();
      const periodsPerYear = yearly[next(yearly.length)]!;
      const seen = matchesModel(returns, targetBps, riskFreeBps, periodsPerYear);
      if (seen.sharpe.status === "undefined-ratio") undefinedSharpe++;
      else if (figure(seen.sharpe) < 0n) negativeSharpe++;
      if (seen.sortino.status === "undefined-ratio") undefinedSortino++;
      else if (figure(seen.sortino) < 0n) negativeSortino++;

      // The order of the periods changes no figure.
      const reversed = [...returns].reverse();
      assert.deepEqual(sharpeRatio(reversed, { riskFreeBps, periodsPerYear }), seen.sharpe);
      assert.deepEqual(sortinoRatio(reversed, { targetBps, periodsPerYear }), seen.sortino);

      // A plain floating-point reading of the textbook definitions agrees within the stated rounding.
      if (regime === 1 && periodsPerYear !== 10n ** 30n) {
        floatChecked++;
        const r = returns.map(Number);
        const n = r.length;
        const k = Number(periodsPerYear ?? 1n);
        const mean = r.reduce((a, b) => a + b, 0) / n;
        const s = Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
        const d = Math.sqrt(r.reduce((a, b) => a + Math.min(0, b - Number(targetBps)) ** 2, 0) / n);
        const near = (actual: bigint, exact: number, rounding: "floor" | "ceil") => {
          const shown = Number(actual) / 1_000;
          const slack = 1e-9 * Math.max(1, Math.abs(exact));
          assert.ok(rounding === "floor"
            ? shown <= exact + slack && shown > exact - 0.001 - slack
            : shown >= exact - slack && shown < exact + 0.001 + slack, show({ actual, exact, rounding }));
        };
        near(seen.mean, mean, "floor");
        near(seen.deviation, s, "ceil");
        near(seen.downside, d, "ceil");
        if (seen.sharpe.status === "observed") near(seen.sharpe.value, (mean - Number(riskFreeBps)) / s * Math.sqrt(k), "floor");
        if (seen.sortino.status === "observed") near(seen.sortino.value, (mean - Number(targetBps)) / d * Math.sqrt(k), "floor");
      }
    }
    // The generator really reached every state and both signs.
    assert.ok(undefinedSharpe > 30 && undefinedSortino > 30, undefinedSharpe + " / " + undefinedSortino);
    assert.ok(negativeSharpe > 200 && negativeSortino > 200, negativeSharpe + " / " + negativeSortino);
    assert.ok(floatChecked > 300, String(floatChecked));
  });

  test("malformed returns are refused with typed errors before any result", () => {
    for (const [name, compute] of everyFigure) {
      for (const input of ["returns", { length: 2, 0: 1n, 1: 2n }, undefined, null, 5n, new Set([1n, 2n])]) {
        refused(() => compute(loose(input)), "invalid-returns", null, /period returns must be an array/);
      }
      for (const bad of [1, 1.5, "1", undefined, Number.NaN, Object(1n), {}, [1n]]) {
        refused(() => compute(loose([1n, bad, 2n])), "invalid-return", 1,
          /period return 1 must be a bigint of basis points, or null when unknown/);
      }
      // A hole reads as undefined; a bad element is found after good ones and before any state is chosen.
      refused(() => compute(loose([1n, , 2n])), "invalid-return", 1, /period return 1/);
      refused(() => compute(loose([1n, 2n, 3n, 4])), "invalid-return", 3, /period return 3/);
      refused(() => compute(loose(["5"])), "invalid-return", 0, /period return 0/);
      refused(() => compute(loose([null, 2n, -1])), "invalid-return", 2, /period return 2/);
    }
    // Bad options are refused even when there are too few periods for any figure.
    refused(() => sharpeRatio([], { periodsPerYear: 0n }), "invalid-periods-per-year", null, /periodsPerYear/);
    refused(() => sortinoRatio([5n], { targetBps: 5 as unknown as bigint }), "invalid-target", null, /targetBps/);
  });

  test("options are checked strictly, so none falls back to a default", () => {
    const steady = [100n, 300n, 200n];
    const sharpe = (options: unknown) => sharpeRatio(steady, options as SharpeRatioOptions);
    const sortino = (options: unknown) => sortinoRatio(steady, options as SortinoRatioOptions);
    const downside = (options: unknown) => downsideDeviation(steady, options as DownsideDeviationOptions);

    class Settings { periodsPerYear = 12n; }
    for (const options of [null, 5, "periodsPerYear", [], [12n], new Date(0), new Map(), new Settings(), Object.create({ periodsPerYear: 12n })]) {
      refused(() => sharpe(options), "invalid-options", null, /sharpeRatio options must be a plain object/);
      refused(() => sortino(options), "invalid-options", null, /sortinoRatio options must be a plain object/);
      refused(() => downside(options), "invalid-options", null, /downsideDeviation options must be a plain object/);
    }
    // A misplaced or misspelt key is refused rather than ignored.
    refused(() => sharpe({ targetBps: 0n }), "invalid-options", null,
      /sharpeRatio does not take the option targetBps; it takes riskFreeBps and periodsPerYear/);
    refused(() => sortino({ riskFreeBps: 0n }), "invalid-options", null,
      /sortinoRatio does not take the option riskFreeBps; it takes targetBps and periodsPerYear/);
    refused(() => downside({ periodsPerYear: 12n }), "invalid-options", null,
      /downsideDeviation does not take the option periodsPerYear; it takes targetBps/);
    refused(() => sharpe({ periodPerYear: 12n }), "invalid-options", null, /option periodPerYear/);
    refused(() => sharpe({ periodsPerYear: 12n, [Symbol("periodsPerYear")]: 4n }), "invalid-options", null,
      /option Symbol\(periodsPerYear\)/);

    for (const targetBps of [0, 1.5, "0", null, Number.NaN, Object(0n)]) {
      refused(() => sortino({ targetBps }), "invalid-target", null, /targetBps must be a bigint of basis points per period/);
      refused(() => downside({ targetBps }), "invalid-target", null, /targetBps must be a bigint/);
    }
    for (const riskFreeBps of [0, "0", null, 2.5]) {
      refused(() => sharpe({ riskFreeBps }), "invalid-risk-free", null, /riskFreeBps must be a bigint of basis points per period/);
    }
    for (const periodsPerYear of [0n, -1n, -365n, 12, 365.25, "12", Number.POSITIVE_INFINITY, Object(12n)]) {
      refused(() => sharpe({ periodsPerYear }), "invalid-periods-per-year", null,
        /periodsPerYear must be a bigint of 1 or more, or null for per-period ratios/);
      refused(() => sortino({ periodsPerYear }), "invalid-periods-per-year", null, /periodsPerYear must be a bigint/);
    }

    // Accepted forms: absent, undefined or null mean per period; a null-prototype object; a non-enumerable own key.
    assert.equal(figure(sharpe(undefined)), 2_000n);
    assert.equal(figure(sharpe({})), 2_000n);
    assert.deepEqual(sharpe({ riskFreeBps: undefined, periodsPerYear: undefined }), sharpe({ riskFreeBps: 0n, periodsPerYear: null }));
    assert.equal(figure(sharpe(Object.assign(Object.create(null), { periodsPerYear: 4n }))), 4_000n);
    assert.equal(figure(sharpe(Object.defineProperty({}, "periodsPerYear", { value: 4n, enumerable: false }))), 4_000n);

    // A key planted on Object.prototype is not an option of the caller's object.
    Object.defineProperty(Object.prototype, "periodsPerYear", { value: 365n, configurable: true, writable: true });
    try {
      assert.equal(({} as { periodsPerYear?: unknown }).periodsPerYear, 365n);
      assert.deepEqual(sharpe({}), sharpe(undefined));
      assert.equal((sharpe({}) as { periodsPerYear?: unknown }).periodsPerYear, null);
      assert.equal(figure(sortino({ targetBps: 150n })), 1_732n);
    } finally {
      delete (Object.prototype as { periodsPerYear?: unknown }).periodsPerYear;
    }
    assert.equal(({} as { periodsPerYear?: unknown }).periodsPerYear, undefined);
  });

  test("inputs are read once and never modified", () => {
    const frozen = Object.freeze([100n, 300n, 200n]);
    const options = Object.freeze({ riskFreeBps: 0n, periodsPerYear: 4n });
    assert.equal(figure(sharpeRatio(frozen, options)), 4_000n);
    assert.deepEqual(frozen, [100n, 300n, 200n]);

    // A getter that changes its answer is read once, so the check and the maths see the same value.
    let reads = 0;
    const shifting: bigint[] = [100n, 0n, 200n];
    Object.defineProperty(shifting, 1, {
      enumerable: true,
      get(): unknown {
        reads++;
        return reads === 1 ? 300n : "not a bigint";
      },
    });
    assert.equal(figure(sharpeRatio(shifting)), 2_000n);
    assert.equal(reads, 1);

    let optionReads = 0;
    const changing = {
      get periodsPerYear(): unknown {
        optionReads++;
        return optionReads === 1 ? 4n : 0n;
      },
    };
    assert.equal(figure(sharpeRatio([100n, 300n, 200n], changing as SharpeRatioOptions)), 4_000n);
    assert.equal(optionReads, 1);
  });
});
