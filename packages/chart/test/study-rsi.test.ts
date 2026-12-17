import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type Candle } from "../src/candles.js";
import { MAX_STUDY_PERIOD, MAX_STUDY_SAMPLES, samplesFromCandles, type StudySample } from "../src/studies.js";
import { MIN_RSI_PERIOD, rsi, RSI_FORMULA, type RsiPoint, type RsiSpec } from "../src/study-rsi.js";

function series(values: (number | null)[], start = 0, step = 60): StudySample[] {
  return values.map((value, index) => ({ time: start + index * step, value }));
}

function rsiSpec(period: number, significantDigits = 12): RsiSpec {
  return { formula: RSI_FORMULA, period, source: "close", significantDigits };
}

function values(points: RsiPoint[]): (number | string)[] {
  return points.map((point) => (point.status === "available" ? point.value : point.reason));
}

function candle(time: number, close: number): Candle {
  return { time, open: close, high: close, low: close, close, volumeBase: 1n, volumeQuote: 1n, trades: 1 };
}

/** Deterministic 32-bit LCG (Numerical Recipes constants), so the oracle sweep is reproducible. */
function generator(seed: number): () => number {
  let current = seed >>> 0;
  return () => {
    current = (Math.imul(current, 1_664_525) + 1_013_904_223) >>> 0;
    return current / 4_294_967_296;
  };
}

/**
 * Independent exact oracle: Wilder RSI over integer cents in bigint rationals. Both averages share
 * one denominator, so RSI = 100 * G / (G + L) needs only the numerators. Returns 18 fractional
 * digits, or a reason string. Written from the definition, not from the module.
 */
function exactRsi(cents: (bigint | null)[], period: number): (number | string)[] {
  const p = BigInt(period);
  const out: (number | string)[] = [];
  let run: bigint[] = [];
  let afterUnknown = false;
  let gains = 0n;
  let losses = 0n;
  // Shared denominator of both averages once seeded: period^(Wilder steps + 1).
  let scale = 1n;
  for (const value of cents) {
    if (value === null) {
      run = [];
      afterUnknown = true;
      out.push("unknown-input");
      continue;
    }
    run.push(value);
    const index = run.length - 1;
    if (index >= 1) {
      const change = value - (run[index - 1] as bigint);
      const gain = change > 0n ? change : 0n;
      const loss = change < 0n ? -change : 0n;
      if (index <= period) {
        gains += gain;
        losses += loss;
        if (index === period) scale = p;
      } else {
        // (G / D * (p - 1) + gain) / p = (G * (p - 1) + gain * D) / (D * p)
        gains = gains * (p - 1n) + gain * scale;
        losses = losses * (p - 1n) + loss * scale;
        scale *= p;
      }
    } else {
      gains = 0n;
      losses = 0n;
    }
    if (index < period) {
      out.push(afterUnknown ? "unknown-input" : "warm-up");
      continue;
    }
    if (gains + losses === 0n) {
      out.push("flat");
      continue;
    }
    const scaled = (100n * gains * 10n ** 18n) / (gains + losses);
    out.push(Number(scaled) / 1e18);
  }
  return out;
}

describe("rsi@1 Wilder relative strength index", () => {
  // StockCharts ChartSchool, "Relative Strength Index (RSI)", worked example spreadsheet cs-rsi.xls
  // (14-period Wilder RSI on 33 daily closes). The published RSI column, two decimals each.
  const chartSchoolCloses = [
    44.3389, 44.0902, 44.1497, 43.6124, 44.2778, 44.8264, 45.0955, 45.4245, 45.8433, 46.0826, 45.8931,
    46.0328, 45.614, 46.282, 46.282, 46.0028, 46.0328, 46.4116, 46.2222, 45.6439, 46.2122, 46.2521, 45.7137,
    46.4515, 45.7835, 45.3548, 44.0288, 44.1783, 44.2181, 44.5672, 43.4205, 42.6628, 43.1314,
  ];
  const chartSchoolRsi = [
    70.53, 66.32, 66.55, 69.41, 66.36, 57.97, 62.93, 63.26, 56.06, 62.38, 54.71, 50.42, 39.99, 41.46, 41.87,
    45.46, 37.3, 33.08, 37.77,
  ];

  test("matches the published 14-period ChartSchool example", () => {
    const result = rsi(series(chartSchoolCloses, 0, 86_400), rsiSpec(14, 4));
    assert.equal(result.warmUp, 14);
    assert.deepEqual(values(result.points), [...new Array(14).fill("warm-up"), ...chartSchoolRsi]);
    assert.deepEqual(result.points.map((point) => point.time), chartSchoolCloses.map((_, index) => index * 86_400));
  });

  test("warm-up is exactly period points, then the seed value", () => {
    for (const period of [2, 3, 14, 50]) {
      const input = series(Array.from({ length: period + 3 }, (_, index) => 10 + (index % 3)));
      const points = rsi(input, rsiSpec(period)).points;
      assert.ok(points.slice(0, period).every((point) => point.status === "unavailable" && point.reason === "warm-up"));
      assert.ok(points.slice(period).every((point) => point.status === "available"), "period " + period);
    }
    // Exactly period inputs give period changes minus one: still all warm-up, never a partial value.
    assert.deepEqual(values(rsi(series([1, 2, 3]), rsiSpec(3)).points), ["warm-up", "warm-up", "warm-up"]);
    assert.deepEqual(rsi([], rsiSpec(3)).points, []);
  });

  test("pins and freezes the spec it was computed with", () => {
    const loose = { ...rsiSpec(14), seed: "sma" } as RsiSpec;
    const result = rsi(series([1, 2]), loose);
    assert.deepEqual(result.spec, { formula: "rsi@1", period: 14, source: "close", significantDigits: 12 });
    assert.ok(Object.isFrozen(result.spec));
    assert.notEqual(result.spec, loose);
  });

  test("every change a gain draws exactly 100", () => {
    const points = rsi(series([1, 2, 3, 4, 5, 6]), rsiSpec(3)).points;
    assert.deepEqual(values(points), ["warm-up", "warm-up", "warm-up", 100, 100, 100]);
    // A tiny gain counts the same as a large one: no loss in the window means 100.
    assert.deepEqual(values(rsi(series([1e-9, 2e-9, 3e-9]), rsiSpec(2)).points), ["warm-up", "warm-up", 100]);
  });

  test("every change a loss draws exactly 0, not unavailable", () => {
    const points = rsi(series([6, 5, 4, 3, 2, 1]), rsiSpec(3)).points;
    assert.deepEqual(values(points), ["warm-up", "warm-up", "warm-up", 0, 0, 0]);
  });

  test("a flat window reads flat, never 0, 50 or 100", () => {
    const points = rsi(series([5, 5, 5, 5, 5]), rsiSpec(3)).points;
    assert.deepEqual(values(points), ["warm-up", "warm-up", "warm-up", "flat", "flat"]);
    // One change ends flat for the rest of the run: (0 * 2 + 1) / 3 gain against 0 loss is 100.
    assert.deepEqual(values(rsi(series([5, 5, 5, 5, 6, 6, 6]), rsiSpec(3)).points),
      ["warm-up", "warm-up", "warm-up", "flat", 100, 100, 100]);
    assert.deepEqual(values(rsi(series([5, 5, 5, 5, 4, 4]), rsiSpec(3)).points),
      ["warm-up", "warm-up", "warm-up", "flat", 0, 0]);
  });

  test("a motionless stretch after movement keeps the last value", () => {
    // Both averages decay by the same factor, so their ratio (and the RSI) holds.
    const input = series([10, 11, 10.5, 11.5, ...new Array(60).fill(11.5)]);
    const drawn = rsi(input, rsiSpec(3)).points.slice(3);
    assert.ok(drawn.every((point) => point.status === "available"));
    const first = drawn[0];
    assert.ok(first !== undefined && first.status === "available");
    // gains 1 + 1 = 2, losses 0.5: 100 * (2 / 3) / (2.5 / 3) = 80
    assert.equal(first.value, 80);
    assert.ok(drawn.every((point) => point.status === "available" && point.value === 80));
  });

  test("stated underflow limit: a very long motionless stretch ends flat", () => {
    // Period 2 halves both averages each bar; after roughly 1,075 bars both reach 0.
    const input = series([1, 2, 1.5, ...new Array(1_200).fill(1.5)]);
    const points = rsi(input, rsiSpec(2)).points;
    const atSeed = points[2];
    assert.ok(atSeed !== undefined && atSeed.status === "available");
    const last = points.at(-1);
    assert.deepEqual(last, { time: (points.length - 1) * 60, status: "unavailable", reason: "flat" });
    // Before the underflow the value never drifts from the seed's; every drawn value stays in range.
    const firstFlat = points.findIndex((point, index) => index > 2 && point.status === "unavailable");
    assert.ok(firstFlat > 1_000, "underflow came at " + firstFlat);
    for (const point of points.slice(3, 1_000)) {
      assert.ok(point.status === "available" && point.value === atSeed.value);
    }
  });

  test("unknown input propagates until a clean window, then recovers", () => {
    // Before the gap: losses. After the gap: gains. A carried average could not reach exactly 100.
    const input = series([9, 8, 7, 6, null, 5, 6, 7, 8, 9]);
    assert.deepEqual(values(rsi(input, rsiSpec(3)).points), [
      "warm-up", "warm-up", "warm-up", 0,
      "unknown-input",
      "unknown-input", "unknown-input", "unknown-input", 100, 100,
    ]);
    // The change across the gap (6 -> 5) is never measured: with it, the value at 8 would be below 100.
    const twoGaps = rsi(series([1, null, null, 2, 3, null, 4, 5, 6, 7]), rsiSpec(2)).points;
    assert.deepEqual(values(twoGaps), [
      "warm-up", "unknown-input", "unknown-input", "unknown-input", "unknown-input",
      "unknown-input", "unknown-input", "unknown-input", 100, 100,
    ]);
  });

  test("leading unknown buckets from candles read unknown-input, not warm-up", () => {
    const candles = [candle(120, 10), candle(180, 11), candle(240, 10), candle(300, 12), candle(420, 13)];
    const samples = samplesFromCandles(candles, "1m", "close", 0, 480);
    const points = rsi(samples, rsiSpec(2)).points;
    // Changes +1, -1: seed gain 0.5, loss 0.5 -> 50. Then +2: gain (0.5 + 2) / 2 = 1.25, loss 0.25 -> 83.33...
    assert.deepEqual(values(points).slice(0, 6),
      ["unknown-input", "unknown-input", "unknown-input", "unknown-input", 50, 83.3333333333]);
    assert.deepEqual(values(points).slice(6), ["unknown-input", "unknown-input", "unknown-input"]);
  });

  test("agrees with an exact bigint oracle on seeded random walks", () => {
    const next = generator(20_261_217);
    let compared = 0;
    for (let trial = 0; trial < 40; trial += 1) {
      const period = MIN_RSI_PERIOD + Math.floor(next() * 30);
      let cents = 100_000n;
      const walk: (bigint | null)[] = [];
      for (let index = 0; index < 300; index += 1) {
        if (next() < 0.01) {
          walk.push(null);
          continue;
        }
        const roll = next();
        // Mostly small moves, some repeats (zero change) and some large jumps.
        const move = roll < 0.15 ? 0n : BigInt(Math.floor((next() - 0.5) * (roll > 0.95 ? 40_000 : 400)));
        cents = cents + move > 1n ? cents + move : 1n;
        walk.push(cents);
      }
      const input = series(walk.map((value) => (value === null ? null : Number(value) / 100)));
      const got = values(rsi(input, rsiSpec(period, 17)).points);
      const want = exactRsi(walk, period);
      assert.equal(got.length, want.length);
      for (let index = 0; index < got.length; index += 1) {
        const a = got[index];
        const b = want[index];
        if (typeof b === "string") {
          assert.equal(a, b, "trial " + trial + " index " + index);
          continue;
        }
        assert.equal(typeof a, "number", "trial " + trial + " index " + index);
        assert.ok(Math.abs((a as number) - b) <= 1e-9, "trial " + trial + " index " + index + ": " + a + " vs " + b);
        assert.ok((a as number) >= 0 && (a as number) <= 100);
        compared += 1;
      }
    }
    assert.ok(compared > 8_000, "compared " + compared);
  });

  test("a low RSI keeps its significant digits", () => {
    // Losses 3, 3 then a gain g = 2^-38 (exact in binary): RSI = 100 * g / (g + 6) = 6.06329801182e-11
    // (50-digit decimal arithmetic). The textbook form 100 - 100 / (1 + G / L) cancels and gives 6.0637...e-11.
    const g = 2 ** -38;
    const points = rsi(series([10, 7, 4, 4 + g]), rsiSpec(3, 12)).points;
    assert.deepEqual(values(points), ["warm-up", "warm-up", "warm-up", 6.06329801182e-11]);
    assert.notEqual(Number((100 - 100 / (1 + g / 3 / 2)).toPrecision(12)), 6.06329801182e-11);
  });

  test("rounding uses the pinned significant digits and never exceeds 100", () => {
    const four = rsi(series(chartSchoolCloses), rsiSpec(14, 4)).points[14];
    const one = rsi(series(chartSchoolCloses), rsiSpec(14, 1)).points[14];
    assert.deepEqual(four, { time: 14 * 60, status: "available", value: 70.53 });
    assert.deepEqual(one, { time: 14 * 60, status: "available", value: 70 });
    // 100 * 3 / (3 + 0.001) = 99.966...: two significant digits round up to exactly 100, not past it.
    const high = rsi(series([10, 11, 12, 13, 12.999]), rsiSpec(4, 2)).points[4];
    assert.deepEqual(high, { time: 240, status: "available", value: 100 });
  });

  test("results are deterministic and leave the input untouched", () => {
    const input = series([3, 1, 4, 1, 5, 9, 2, 6, 5, 3, 5, null, 8, 9, 7, 9, 3, 2]);
    const copy = structuredClone(input);
    assert.deepEqual(rsi(input, rsiSpec(4)), rsi(input, rsiSpec(4)));
    assert.deepEqual(input, copy);
  });

  test("period bounds are enforced", () => {
    const input = series([1, 2, 3]);
    for (const period of [MIN_RSI_PERIOD - 1, 0, -14, MAX_STUDY_PERIOD + 1, 2.5, NaN, Infinity, "14", undefined]) {
      assert.throws(() => rsi(input, { ...rsiSpec(14), period: period as number }), /rsi period must be an integer from 2 to 1000/);
    }
    assert.equal(rsi(input, rsiSpec(MIN_RSI_PERIOD)).warmUp, 2);
    assert.equal(rsi(input, rsiSpec(MAX_STUDY_PERIOD)).warmUp, MAX_STUDY_PERIOD);
  });

  test("invalid specs are refused", () => {
    const input = series([1, 2, 3]);
    const bad: [unknown, RegExp][] = [
      [null, /spec must be an object/],
      [undefined, /spec must be an object/],
      [{ ...rsiSpec(14), formula: "rsi@2" }, /formula must be rsi@1/],
      [{ ...rsiSpec(14), formula: "sma@1" }, /formula must be rsi@1/],
      [{ ...rsiSpec(14), source: "volume" }, /source/],
      [{ ...rsiSpec(14), source: "toString" }, /source/],
      [{ ...rsiSpec(14), source: undefined }, /source/],
      [{ ...rsiSpec(14), significantDigits: 0 }, /significantDigits/],
      [{ ...rsiSpec(14), significantDigits: 18 }, /significantDigits/],
      [{ ...rsiSpec(14), significantDigits: 4.5 }, /significantDigits/],
      [{ ...rsiSpec(14), significantDigits: undefined }, /significantDigits/],
    ];
    for (const [spec, message] of bad) {
      assert.throws(() => rsi(input, spec as RsiSpec), message);
    }
  });

  test("invalid samples are refused; zero and NaN never mean unknown", () => {
    for (const value of [0, -1, NaN, Infinity, -Infinity, undefined, "1"]) {
      assert.throws(() => rsi([{ time: 0, value: value as number }], rsiSpec(2)),
        /value must be a positive finite number or null/);
    }
    assert.throws(() => rsi(series([1, 2]).reverse(), rsiSpec(2)), /strictly increasing/);
    assert.throws(() => rsi([{ time: 0, value: 1 }, { time: 0, value: 2 }], rsiSpec(2)), /strictly increasing/);
    for (const time of [-1, NaN, Infinity, "0"]) {
      assert.throws(() => rsi([{ time: time as number, value: 1 }], rsiSpec(2)), /time/);
    }
    assert.throws(() => rsi([{ time: 0, value: 1 }, { time: 60, value: 2 }, { time: 180, value: 3 }], rsiSpec(2)),
      /evenly spaced/);
    assert.throws(() => rsi([null] as unknown as StudySample[], rsiSpec(2)), /sample must be an object/);
    assert.throws(() => rsi({} as StudySample[], rsiSpec(2)), /array/);
  });

  test("the sample cap admits MAX_STUDY_SAMPLES and refuses one more", () => {
    const longest = Array.from({ length: MAX_STUDY_SAMPLES }, (_, index) => 100 + (index % 7));
    const result = rsi(series(longest), rsiSpec(MAX_STUDY_PERIOD));
    assert.equal(result.points.length, MAX_STUDY_SAMPLES);
    assert.equal(result.points.filter((point) => point.status === "available").length, MAX_STUDY_SAMPLES - MAX_STUDY_PERIOD);
    assert.throws(() => rsi(series([...longest, 1]), rsiSpec(14)), /at most 10000 samples/);
  });

  test("changes too large for a finite average are refused, never drawn", () => {
    // Two gains of about Number.MAX_VALUE overflow the seed sum.
    assert.throws(() => rsi(series([1, Number.MAX_VALUE, 1, Number.MAX_VALUE]), rsiSpec(3)), /not finite/);
    // A large seed average times (period - 1) overflows in the Wilder step.
    assert.throws(() => rsi(series([1, Number.MAX_VALUE, Number.MAX_VALUE, 1, Number.MAX_VALUE]), rsiSpec(3)), /not finite/);
  });
});
