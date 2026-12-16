import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCandles, type Candle, type Trade } from "../src/candles.js";
import {
  computeStudy,
  ema,
  EMA_FORMULA,
  MAX_STUDY_PERIOD,
  MAX_STUDY_SAMPLES,
  samplesFromCandles,
  sma,
  SMA_FORMULA,
  unavailableSpans,
  type EmaSpec,
  type SmaSpec,
  type StudyPoint,
  type StudySample,
  type StudySpec,
} from "../src/studies.js";

function series(values: (number | null)[], start = 0, step = 60): StudySample[] {
  return values.map((value, index) => ({ time: start + index * step, value }));
}

function smaSpec(period: number, significantDigits = 12): SmaSpec {
  return { formula: SMA_FORMULA, period, source: "close", significantDigits };
}

function emaSpec(period: number, seed: EmaSpec["seed"] = "sma", significantDigits = 12): EmaSpec {
  return { formula: EMA_FORMULA, period, source: "close", seed, significantDigits };
}

function values(points: StudyPoint[]): (number | string)[] {
  return points.map((point) => (point.status === "available" ? point.value : point.reason));
}

function candle(time: number, close: number, open = close): Candle {
  const high = Math.max(open, close);
  const low = Math.min(open, close);
  return { time, open, high, low, close, volumeBase: 1n, volumeQuote: 1n, trades: 1 };
}

test("sma@1 averages the last period inputs and pins its spec", () => {
  const result = sma(series([1, 2, 3, 4, 5, 6]), smaSpec(3));
  assert.deepEqual(values(result.points), ["warm-up", "warm-up", 2, 3, 4, 5]);
  assert.equal(result.warmUp, 2);
  assert.deepEqual(result.spec, { formula: "sma@1", period: 3, source: "close", significantDigits: 12 });
  assert.ok(Object.isFrozen(result.spec));
  assert.deepEqual(result.points.map((point) => point.time), [0, 60, 120, 180, 240, 300]);
});

test("ema@1 with an sma seed starts from the first full window", () => {
  // alpha = 2 / (3 + 1) = 0.5; seed = (1 + 2 + 3) / 3 = 2
  const result = ema(series([1, 2, 3, 4, 5]), emaSpec(3, "sma"));
  assert.deepEqual(values(result.points), ["warm-up", "warm-up", 2, 3, 4]);
  assert.deepEqual(result.spec, { formula: "ema@1", period: 3, source: "close", seed: "sma", significantDigits: 12 });
});

test("ema@1 with a first seed recurses from the first input but still warms up", () => {
  // 1 -> 1.5 -> 2.25 -> 3.125
  const result = ema(series([1, 2, 3, 4]), emaSpec(3, "first"));
  assert.deepEqual(values(result.points), ["warm-up", "warm-up", 2.25, 3.125]);
  assert.equal(result.warmUp, 2);
});

test("period 1 has no warm-up and returns the inputs", () => {
  assert.deepEqual(values(sma(series([5, 7, 9]), smaSpec(1)).points), [5, 7, 9]);
  assert.deepEqual(values(ema(series([5, 7, 9]), emaSpec(1)).points), [5, 7, 9]);
  assert.deepEqual(values(ema(series([5, 7, 9]), emaSpec(1, "first")).points), [5, 7, 9]);
});

test("fewer inputs than the period leave every point in warm-up, never zero or a partial average", () => {
  for (const spec of [smaSpec(5), emaSpec(5), emaSpec(5, "first")] as StudySpec[]) {
    const result = computeStudy(series([10, 20, 30]), spec);
    assert.deepEqual(values(result.points), ["warm-up", "warm-up", "warm-up"]);
    assert.ok(result.points.every((point) => point.status === "unavailable"));
  }
  assert.deepEqual(computeStudy([], smaSpec(3)).points, []);
});

test("an unknown input is unavailable and restarts the warm-up; it is never counted as zero", () => {
  const input = series([1, 2, 3, null, 4, 5, 6, 7]);
  const smaResult = sma(input, smaSpec(3));
  assert.deepEqual(values(smaResult.points), ["warm-up", "warm-up", 2, "unknown-input", "warm-up", "warm-up", 5, 6]);

  const emaResult = ema(input, emaSpec(3));
  // After the gap the seed is the sma of 4, 5, 6 = 5, not a value carried from before the gap.
  assert.deepEqual(values(emaResult.points), ["warm-up", "warm-up", 2, "unknown-input", "warm-up", "warm-up", 5, 6]);

  const firstSeed = ema(input, emaSpec(3, "first"));
  // Restart at 4: 4 -> 4.5 -> 5.25 -> 6.125
  assert.deepEqual(values(firstSeed.points), ["warm-up", "warm-up", 2.25, "unknown-input", "warm-up", "warm-up", 5.25, 6.125]);

  for (const result of [smaResult, emaResult, firstSeed]) {
    assert.ok(result.points.every((point) => point.status === "unavailable" || point.value > 0));
  }
});

test("unavailable spans group warm-up and unknown inputs separately", () => {
  const result = sma(series([1, 2, 3, null, null, 4, 5, 6]), smaSpec(3));
  assert.deepEqual(unavailableSpans(result.points), [
    { from: 0, to: 60, reason: "warm-up", points: 2 },
    { from: 180, to: 240, reason: "unknown-input", points: 2 },
    { from: 300, to: 360, reason: "warm-up", points: 2 },
  ]);
  assert.deepEqual(unavailableSpans(sma(series([1, 2]), smaSpec(1)).points), []);
});

test("rounding uses the pinned significant digits, and a tiny price never rounds to zero", () => {
  // (1 + 1 + 2) / 3 = 1.333...
  assert.deepEqual(values(sma(series([1, 1, 2]), smaSpec(3, 4)).points), ["warm-up", "warm-up", 1.333]);
  assert.deepEqual(values(sma(series([1, 1, 2]), smaSpec(3, 1)).points), ["warm-up", "warm-up", 1]);
  const tiny = sma(series([3e-9, 4e-9]), smaSpec(2, 2));
  assert.deepEqual(values(tiny.points), ["warm-up", 3.5e-9]);
  // Internal state is not rounded: the ema keeps full precision between points.
  // Seed 1, then 1.4 (shown as 1), then 1.6 (shown as 2). Re-rounding 1.4 to 1 would give 1.4 again.
  const kept = ema(series([1, 1, 1, 1.8, 1.8]), emaSpec(3, "sma", 1));
  assert.deepEqual(values(kept.points), ["warm-up", "warm-up", 1, 1, 2]);
});

test("results are deterministic and do not mutate the input", () => {
  const input = series([3, 1, 4, 1, 5, 9, 2, 6, 5, 3, 5]);
  const copy = structuredClone(input);
  const first = computeStudy(input, emaSpec(4));
  const second = computeStudy(input, emaSpec(4));
  assert.deepEqual(first, second);
  assert.deepEqual(input, copy);
});

test("sma@1 recomputes each window, so long series do not drift", () => {
  const input = series(Array.from({ length: 2_000 }, (_, index) => (index % 2 === 0 ? 0.1 : 0.2)));
  const result = sma(input, smaSpec(2, 15));
  for (const point of result.points.slice(1)) {
    assert.equal(point.status, "available");
    assert.equal(point.status === "available" ? point.value : NaN, 0.15);
  }
});

test("invalid specs are refused", () => {
  const input = series([1, 2, 3]);
  const bad: unknown[] = [
    null,
    { ...smaSpec(3), formula: "sma@2" },
    { ...smaSpec(3), formula: "wma@1" },
    { ...smaSpec(3), period: 0 },
    { ...smaSpec(3), period: 2.5 },
    { ...smaSpec(3), period: MAX_STUDY_PERIOD + 1 },
    { ...smaSpec(3), period: "3" },
    { ...smaSpec(3), source: "volume" },
    { ...smaSpec(3), source: "toString" },
    { ...smaSpec(3), significantDigits: 0 },
    { ...smaSpec(3), significantDigits: 18 },
    { ...smaSpec(3), significantDigits: undefined },
    { ...emaSpec(3), seed: undefined },
    { ...emaSpec(3), seed: "zero" },
  ];
  for (const spec of bad) {
    assert.throws(() => computeStudy(input, spec as StudySpec), /study|ema seed/);
  }
  assert.throws(() => sma(input, emaSpec(3) as unknown as SmaSpec), /sma needs/);
  assert.throws(() => ema(input, smaSpec(3) as unknown as EmaSpec), /ema needs/);
});

test("invalid samples are refused; zero and NaN are not stand-ins for unknown", () => {
  for (const value of [0, -1, NaN, Infinity, undefined, "1"]) {
    assert.throws(
      () => computeStudy([{ time: 0, value: value as number }], smaSpec(1)),
      /value must be a positive finite number or null/,
    );
  }
  assert.throws(() => computeStudy(series([1, 2]).reverse(), smaSpec(1)), /strictly increasing/);
  assert.throws(() => computeStudy([{ time: 0, value: 1 }, { time: 0, value: 2 }], smaSpec(1)), /strictly increasing/);
  for (const time of [-1, NaN, Infinity]) {
    assert.throws(() => computeStudy([{ time, value: 1 }], smaSpec(1)), /time/);
  }
  assert.throws(() => computeStudy(series(new Array(MAX_STUDY_SAMPLES + 1).fill(1)), smaSpec(1)), /at most/);
  assert.throws(() => computeStudy({} as StudySample[], smaSpec(1)), /array/);
});

test("an overflowing average is refused instead of drawn as Infinity", () => {
  assert.throws(() => sma(series([Number.MAX_VALUE, Number.MAX_VALUE]), smaSpec(2)), /positive finite/);
});

test("an overflow from rounding is refused instead of drawn as Infinity", () => {
  assert.throws(() => sma(series([Number.MAX_VALUE]), smaSpec(1, 1)), /positive finite/);
});

test("unevenly spaced samples are refused, so a missing bucket cannot be averaged across", () => {
  assert.throws(
    () => computeStudy([{ time: 0, value: 1 }, { time: 60, value: 2 }, { time: 180, value: 3 }], smaSpec(2)),
    /evenly spaced/,
  );
  // Candles mapped straight from buildCandles skip the empty buckets between t=60 and t=6000.
  const trades = [0, 60, 6000].map((timestamp, index) => ({
    timestamp,
    price: [1, 2, 100][index] as number,
    baseSize: 1n,
    quoteSize: 1n,
  })) as Trade[];
  const direct = buildCandles(trades, "1m").map((bar) => ({ time: bar.time, value: bar.close }));
  for (const spec of [smaSpec(2), emaSpec(2), emaSpec(2, "first")] as StudySpec[]) {
    assert.throws(() => computeStudy(direct, spec), /evenly spaced/);
  }
  // Through samplesFromCandles the hole is explicit, so t=6000 starts a fresh warm-up.
  const filled = samplesFromCandles(buildCandles(trades, "1m"), "1m", "close", 0, 6000);
  const points = sma(filled, smaSpec(2)).points;
  assert.deepEqual(points.at(-1), { time: 6000, status: "unavailable", reason: "warm-up" });
  assert.ok(points.every((point) => point.status === "unavailable" || point.value < 3));
});

test("candle samples fill every bucket and keep a missing bar unknown", () => {
  const candles = [candle(60, 2, 1), candle(120, 3, 2), candle(240, 5, 4)];
  const closes = samplesFromCandles(candles, "1m", "close", 0, 300);
  assert.deepEqual(closes, [
    { time: 0, value: null },
    { time: 60, value: 2 },
    { time: 120, value: 3 },
    { time: 180, value: null },
    { time: 240, value: 5 },
    { time: 300, value: null },
  ]);
  assert.deepEqual(samplesFromCandles(candles, "1m", "open", 60, 120).map((sample) => sample.value), [1, 2]);
  assert.deepEqual(samplesFromCandles(candles, "1m", "high", 240, 240), [{ time: 240, value: 5 }]);
  assert.deepEqual(samplesFromCandles(candles, "1m", "low", 240, 240), [{ time: 240, value: 4 }]);

  const result = sma(closes, smaSpec(2));
  assert.deepEqual(values(result.points), ["unknown-input", "warm-up", 2.5, "unknown-input", "warm-up", "unknown-input"]);
});

test("candle sampling refuses bad windows, intervals, sources and misaligned candles", () => {
  const candles = [candle(60, 2)];
  assert.throws(() => samplesFromCandles(candles, "7m" as "1m", "close", 0, 60), /interval/);
  assert.throws(() => samplesFromCandles(candles, "1m", "volumeBase" as "close", 0, 60), /source/);
  assert.throws(() => samplesFromCandles(candles, "1m", "close", 30, 60), /bucket starts/);
  assert.throws(() => samplesFromCandles(candles, "1m", "close", 0, NaN), /bucket starts|timestamp/);
  assert.throws(() => samplesFromCandles(candles, "1m", "close", 120, 60), /end before/);
  assert.throws(() => samplesFromCandles(candles, "1m", "close", 0, MAX_STUDY_SAMPLES * 60), /at most/);
  assert.doesNotThrow(() => samplesFromCandles(candles, "1m", "close", 0, (MAX_STUDY_SAMPLES - 1) * 60));
  assert.throws(() => samplesFromCandles([candle(90, 2)], "1m", "close", 0, 120), /bucket start/);
  assert.throws(() => samplesFromCandles([candle(120, 2), candle(60, 2)], "1m", "close", 0, 120), /increasing/);
});
