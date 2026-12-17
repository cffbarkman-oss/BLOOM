import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCandles, type Candle, type Trade } from "../src/candles.js";
import { MAX_SIGNIFICANT_DIGITS, MAX_STUDY_PERIOD, MAX_STUDY_SAMPLES } from "../src/studies.js";
import {
  MAX_VWAP_BAR_VOLUME,
  MAX_VWAP_SESSIONS,
  roundRatioToSignificant,
  vwap,
  VWAP_FORMULA,
  vwapSamplesFromCandles,
  type VwapBar,
  type VwapPoint,
  type VwapSample,
  type VwapSpec,
} from "../src/study-vwap.js";

// 2023-11-15 00:00:00 UTC, a bucket start of every interval.
const DAY = 1_700_006_400;
const MINUTE = 60;
const HOUR = 3_600;

function spec(warmUpBars = 0, significantDigits = 12, interval: VwapSpec["interval"] = "1m"): VwapSpec {
  return { formula: VWAP_FORMULA, interval, warmUpBars, significantDigits };
}

function bar(high: number, low: number, close: number, volume: bigint | null): VwapBar {
  return { high, low, close, volume };
}

/** Flat bar: high, low and close all equal, so the typical price is that price exactly. */
function flat(price: number, volume: bigint | null): VwapBar {
  return bar(price, price, price, volume);
}

function series(bars: VwapSample["bar"][], start = DAY, step = MINUTE): VwapSample[] {
  return bars.map((entry, slot) => ({ time: start + slot * step, bar: entry }));
}

function shown(points: VwapPoint[]): (number | string)[] {
  return points.map((point) => (point.status === "available" ? point.value : point.reason));
}

function ms(seconds: number): number {
  return seconds * 1_000;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

test("vwap@1 matches a hand-computed three bar session and pins its spec", () => {
  // typical prices 11, 12, 8 with volumes 100, 200, 100:
  //   t0 = 1100 / 100 = 11
  //   t1 = (1100 + 2400) / 300 = 11.666...  -> 11.6666666667 at 12 significant digits
  //   t2 = (3500 + 800) / 400 = 10.75
  const samples = series([bar(12, 9, 12, 100n), bar(14, 11, 11, 200n), bar(10, 7, 7, 100n)]);
  const result = vwap(samples, [ms(DAY)], spec());
  assert.deepEqual(shown(result.points), [11, 11.6666666667, 10.75]);
  assert.deepEqual(result.points.map((point) => point.time), [DAY, DAY + 60, DAY + 120]);
  assert.deepEqual(result.spec, { formula: "vwap@1", interval: "1m", warmUpBars: 0, significantDigits: 12 });
  assert.deepEqual(result.sessionStartsMs, [ms(DAY)]);
  assert.equal(result.warmUp, 0);
  assert.ok(Object.isFrozen(result.spec));
  assert.ok(Object.isFrozen(result.sessionStartsMs));
});

test("the session resets at each caller-given start and earlier bars no longer weigh", () => {
  const samples = series([flat(10, 1n), flat(20, 1n), flat(30, 2n), flat(100, 1n), flat(50, 3n)], DAY, HOUR);
  const result = vwap(samples, [ms(DAY), ms(DAY + 3 * HOUR)], spec(0, 12, "1h"));
  // Session one: 10, 15, (10 + 20 + 60) / 4 = 22.5. Session two restarts: 100, (100 + 150) / 4 = 62.5.
  assert.deepEqual(shown(result.points), [10, 15, 22.5, 100, 62.5]);
  // Daily sessions at 00:00 UTC on one-hour bars.
  const daily = vwap(series([flat(4, 1n), flat(8, 1n), flat(2, 1n)], DAY + 23 * HOUR, HOUR), [ms(DAY), ms(DAY + 24 * HOUR)],
    spec(0, 12, "1h"));
  assert.deepEqual(shown(daily.points), ["unknown-input", 8, 5]);
});

test("one session start gives an anchored vwap@1 over the whole series", () => {
  const result = vwap(series([flat(1, 1n), flat(2, 1n), flat(3, 1n), flat(4, 1n)]), [ms(DAY)], spec());
  assert.deepEqual(shown(result.points), [1, 1.5, 2, 2.5]);
});

test("unknown volume makes the rest of its session unknown and never weighs zero", () => {
  const samples = series([flat(10, 1n), flat(20, null), flat(30, 1n), flat(40, 1n), flat(7, 1n)]);
  const result = vwap(samples, [ms(DAY), ms(DAY + 4 * MINUTE)], spec());
  // A zero weight would have drawn 10 at t1 and 20 at t2. The next session is complete again.
  assert.deepEqual(shown(result.points), [10, "unknown-input", "unknown-input", "unknown-input", 7]);
});

test("an unknown bar (null) is unknown input too, and the next session recovers", () => {
  const samples = series([null, flat(10, 1n), flat(30, 1n), flat(6, 1n), null]);
  const result = vwap(samples, [ms(DAY), ms(DAY + 2 * MINUTE)], spec());
  assert.deepEqual(shown(result.points), ["unknown-input", "unknown-input", 30, 18, "unknown-input"]);
});

test("a session that began before the first sample, or has no start, is unknown", () => {
  const samples = series([flat(5, 1n), flat(6, 1n), flat(7, 1n), flat(9, 1n)], DAY + MINUTE);
  // The first start is before the window: the bar at DAY is missing from session one.
  const partial = vwap(samples, [ms(DAY), ms(DAY + 3 * MINUTE)], spec());
  assert.deepEqual(shown(partial.points), ["unknown-input", "unknown-input", 7, 8]);
  // No start at or before the first two samples: their session's beginning is not known.
  const early = vwap(samples, [ms(DAY + 3 * MINUTE)], spec());
  assert.deepEqual(shown(early.points), ["unknown-input", "unknown-input", 7, 8]);
  // Starts after the last sample are allowed and change nothing.
  const later = vwap(samples, [ms(DAY + MINUTE), ms(DAY + 100 * MINUTE)], spec());
  assert.deepEqual(shown(later.points), [5, 5.5, 6, 6.75]);
});

test("zero cumulative volume is unavailable, not a price and not zero", () => {
  const samples = series([flat(10, 0n), "no-trades", flat(4, 2n), "no-trades", flat(10, 1n)]);
  const result = vwap(samples, [ms(DAY)], spec());
  // The zero-volume bar's price never enters the average; "no-trades" buckets weigh nothing.
  assert.deepEqual(shown(result.points), ["zero-volume", "zero-volume", 4, 4, 6]);
  const empty = vwap(series(["no-trades", "no-trades"]), [ms(DAY)], spec());
  assert.ok(empty.points.every((point) => point.status === "unavailable" && point.reason === "zero-volume"));
});

test("warm-up hides the first bars of each session; they still count", () => {
  const samples = series([flat(10, 1n), flat(20, 1n), flat(30, 1n), flat(40, 1n), flat(50, 1n), flat(60, 1n)]);
  const result = vwap(samples, [ms(DAY), ms(DAY + 3 * MINUTE)], spec(2));
  assert.deepEqual(shown(result.points), ["warm-up", "warm-up", 20, "warm-up", "warm-up", 50]);
  assert.equal(result.warmUp, 2);
  // Unknown input outranks warm-up; warm-up outranks zero volume.
  const mixed = vwap(series([flat(1, 0n), null, flat(3, 1n)]), [ms(DAY)], spec(1));
  assert.deepEqual(shown(mixed.points), ["warm-up", "unknown-input", "unknown-input"]);
  const quiet = vwap(series(["no-trades", "no-trades", flat(3, 1n)]), [ms(DAY)], spec(1));
  assert.deepEqual(shown(quiet.points), ["warm-up", "zero-volume", 3]);
  // A warm-up longer than the session leaves every point unavailable.
  const long = vwap(series([flat(1, 1n), flat(2, 1n)]), [ms(DAY)], spec(MAX_STUDY_PERIOD));
  assert.deepEqual(shown(long.points), ["warm-up", "warm-up"]);
});

test("rounding is to significant digits of the exact value, half up", () => {
  // Session sums: 1 * (0.5 + 0.25 + 0.5) + 4 * (0.125 + 0.0625 + 0.0625) = 2.25 over 3 * 5, exactly 0.15.
  const tie = series([bar(0.5, 0.25, 0.5, 1n), bar(0.125, 0.0625, 0.0625, 4n)]);
  assert.deepEqual(shown(vwap(tie, [ms(DAY)], spec(0, 1)).points), [0.4, 0.2]);
  assert.deepEqual(shown(vwap(tie, [ms(DAY)], spec(0, 2)).points), [0.42, 0.15]);
  // Dividing in floats first lands just below the tie and would round down to 0.1.
  assert.equal((2.25 / 15).toPrecision(1), "0.1");

  // 1 * (10 + 9.25 + 10) + 4 * 30 = 149.25 over 15, exactly 9.95: a tie that carries to 10.
  // The first point alone is 29.25 / 3 = 9.75, itself a tie at two digits.
  const carry = series([bar(10, 9.25, 10, 1n), flat(10, 4n)]);
  assert.deepEqual(shown(vwap(carry, [ms(DAY)], spec(0, 2)).points), [9.8, 10]);
  assert.deepEqual(shown(vwap(carry, [ms(DAY)], spec(0, 3)).points), [9.75, 9.95]);
  assert.deepEqual(shown(vwap(carry, [ms(DAY)], spec(0, 1)).points), [10, 10]);

  // (0.3 + 0.1 + 0.2) / 3 is 0.20000000000000000370... exactly, so 17 digits give 0.2. Float sums do not.
  const tenths = vwap(series([bar(0.3, 0.1, 0.2, 1n)]), [ms(DAY)], spec(0, MAX_SIGNIFICANT_DIGITS));
  assert.deepEqual(shown(tenths.points), [0.2]);
  assert.notEqual(Number(((0.3 + 0.1 + 0.2) / 3).toPrecision(17)), 0.2);

  // A tiny price keeps its significant digits and never becomes zero.
  assert.deepEqual(shown(vwap(series([flat(1.234e-12, 7n)]), [ms(DAY)], spec(0, 2)).points), [1.2e-12]);
  assert.deepEqual(shown(vwap(series([flat(Number.MIN_VALUE, 1n)]), [ms(DAY)], spec(0, 1)).points), [Number.MIN_VALUE]);
});

test("the exact ratio rounding helper", () => {
  assert.equal(roundRatioToSignificant(1n, 3n, 5), 0.33333);
  assert.equal(roundRatioToSignificant(2n, 3n, 5), 0.66667);
  assert.equal(roundRatioToSignificant(5n, 2n, 1), 3);
  assert.equal(roundRatioToSignificant(15n, 100n, 1), 0.2);
  assert.equal(roundRatioToSignificant(999_999n, 1n, 3), 1_000_000);
  assert.equal(roundRatioToSignificant(10n ** 400n, 10n ** 401n, 17), 0.1);
  assert.equal(roundRatioToSignificant(1n, 10n ** 320n, 3), 1e-320);
  for (const [numerator, denominator, digits] of [[0n, 1n, 3], [1n, 0n, 3], [-1n, 1n, 3], [1n, 1n, 0], [1n, 1n, 18]] as const) {
    assert.throws(() => roundRatioToSignificant(numerator, denominator, digits));
  }
  // Past the largest finite number after rounding: refused, never Infinity.
  assert.throws(() => roundRatioToSignificant(10n ** 309n, 1n, 3), /not a positive finite number/);
});

test("large prices and volumes stay exact and rounding overflow is refused", () => {
  const max = Number.MAX_VALUE;
  assert.deepEqual(shown(vwap(series([flat(max, MAX_VWAP_BAR_VOLUME)]), [ms(DAY)], spec(0, 17)).points), [max]);
  assert.throws(() => vwap(series([flat(max, 1n)]), [ms(DAY)], spec(0, 1)), /not a positive finite number/);
  // Volumes past 2^53 keep their low bits: 1 * 2^80 + 3 * (2^80 + 1) over 2^81 + 1 is exactly 2 + 1 / (2^81 + 1).
  const big = 1n << 80n;
  const result = vwap(series([flat(1, big), flat(3, big + 1n)]), [ms(DAY)], spec(0, 17));
  assert.deepEqual(shown(result.points), [1, 2]);
  // Scaling every volume by the same factor cannot move any value.
  const base = series([bar(3.1, 2.7, 2.9, 7n), bar(3.3, 2.2, 3.0, 11n), bar(2.8, 1.9, 2.1, 5n)]);
  const scaled = base.map((sample) => ({
    time: sample.time,
    bar: { ...(sample.bar as VwapBar), volume: ((sample.bar as VwapBar).volume as bigint) * 1_000_003n },
  }));
  assert.deepEqual(vwap(scaled, [ms(DAY)], spec(0, 17)).points, vwap(base, [ms(DAY)], spec(0, 17)).points);
});

test("seeded random sessions stay within the typical price range and near a float reference", () => {
  let seed = 0x2545f491;
  const next = (): number => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    return seed / 2 ** 32;
  };
  for (let round = 0; round < 40; round += 1) {
    const bars: VwapBar[] = [];
    for (let slot = 0; slot < 30; slot += 1) {
      const low = 1e-6 + next() * 10;
      const high = low + next() * 5;
      const close = low + (high - low) * next();
      bars.push(bar(high, low, close, 1n + (1n << 40n) * (next() < 0.5 ? 1n : 0n) + (next() < 0.5 ? 0n : 999n)));
    }
    const result = vwap(series(bars), [ms(DAY)], spec(0, 15));
    let weighted = 0;
    let volume = 0;
    let lowest = Infinity;
    let highest = 0;
    for (const [slot, point] of result.points.entries()) {
      const current = bars[slot] as VwapBar;
      const typical = (current.high + current.low + current.close) / 3;
      weighted += typical * Number(current.volume);
      volume += Number(current.volume);
      lowest = Math.min(lowest, typical);
      highest = Math.max(highest, typical);
      assert.equal(point.status, "available");
      if (point.status !== "available") continue;
      assert.ok(point.value >= lowest * (1 - 1e-14) && point.value <= highest * (1 + 1e-14));
      assert.ok(Math.abs(point.value - weighted / volume) <= 1e-12 * point.value);
    }
  }
});

test("the sample cap and the session cap are enforced", () => {
  const atCap = series(Array.from({ length: MAX_STUDY_SAMPLES }, (_, slot) => flat(1 + (slot % 7), slot % 2 === 0 ? 3n : 1n)));
  const result = vwap(atCap, [ms(DAY)], spec(0, 17));
  assert.equal(result.points.length, MAX_STUDY_SAMPLES);
  assert.ok(result.points.every((point) => point.status === "available"));
  const overCap = series(Array.from({ length: MAX_STUDY_SAMPLES + 1 }, () => flat(1, 1n)));
  assert.throws(() => vwap(overCap, [ms(DAY)], spec()), /at most 10000 samples/);

  const starts = Array.from({ length: MAX_VWAP_SESSIONS }, (_, slot) => ms(DAY + slot * MINUTE));
  assert.equal(vwap(series([flat(2, 1n)]), starts, spec()).sessionStartsMs.length, MAX_VWAP_SESSIONS);
  assert.throws(() => vwap(series([flat(2, 1n)]), [...starts, ms(DAY + MAX_VWAP_SESSIONS * MINUTE)], spec()),
    /at most 10000 session starts/);
  assert.equal(MAX_VWAP_SESSIONS, MAX_STUDY_SAMPLES);
});

test("an invalid spec is refused", () => {
  const samples = series([flat(1, 1n)]);
  const bad: unknown[] = [
    null,
    "vwap@1",
    { ...spec(), formula: "vwap@2" },
    { ...spec(), formula: "sma@1" },
    { ...spec(), interval: "2m" },
    { ...spec(), interval: undefined },
    { ...spec(), warmUpBars: -1 },
    { ...spec(), warmUpBars: 1.5 },
    { ...spec(), warmUpBars: MAX_STUDY_PERIOD + 1 },
    { ...spec(), warmUpBars: undefined },
    { ...spec(), significantDigits: 0 },
    { ...spec(), significantDigits: MAX_SIGNIFICANT_DIGITS + 1 },
    { ...spec(), significantDigits: undefined },
  ];
  for (const candidate of bad) {
    assert.throws(() => vwap(samples, [ms(DAY)], candidate as VwapSpec), /vwap/);
  }
});

test("invalid session starts are refused", () => {
  const samples = series([flat(1, 1n)]);
  const bad: unknown[] = [
    null,
    [],
    [ms(DAY), ms(DAY)],
    [ms(DAY + MINUTE), ms(DAY)],
    [ms(DAY) + 1],
    [ms(DAY + 30)],
    [ms(DAY) / 1_000 / 1_000 + 0.5],
    [-60_000],
    [Number.NaN],
    [Number.MAX_SAFE_INTEGER + 1],
    ["1700006400000"],
  ];
  for (const candidate of bad) {
    assert.throws(() => vwap(samples, candidate as number[], spec()), /vwap/);
  }
  // A start that is a minute boundary but not an hour boundary is not a bar start of 1h bars.
  assert.throws(() => vwap(series([flat(1, 1n)], DAY, HOUR), [ms(DAY + MINUTE)], spec(0, 12, "1h")), /bar start/);
});

test("invalid samples are refused, never averaged", () => {
  const good = flat(1, 1n);
  const cases: [string, unknown][] = [
    ["not an array", "samples"],
    ["null sample", [null]],
    ["gap", [{ time: DAY, bar: good }, { time: DAY + 2 * MINUTE, bar: good }]],
    ["unsorted", [{ time: DAY + MINUTE, bar: good }, { time: DAY, bar: good }]],
    ["duplicate", [{ time: DAY, bar: good }, { time: DAY, bar: good }]],
    ["misaligned", [{ time: DAY + 1, bar: good }]],
    ["fractional", [{ time: DAY + 0.5, bar: good }]],
    ["negative time", [{ time: -60, bar: good }]],
    ["high below low", [{ time: DAY, bar: bar(1, 2, 1.5, 1n) }]],
    ["close above high", [{ time: DAY, bar: bar(2, 1, 3, 1n) }]],
    ["close below low", [{ time: DAY, bar: bar(2, 1, 0.5, 1n) }]],
    ["zero price", [{ time: DAY, bar: bar(1, 0, 1, 1n) }]],
    ["negative price", [{ time: DAY, bar: bar(-1, -2, -1, 1n) }]],
    ["NaN price", [{ time: DAY, bar: bar(Number.NaN, 1, 1, 1n) }]],
    ["infinite price", [{ time: DAY, bar: bar(Infinity, 1, 1, 1n) }]],
    ["string price", [{ time: DAY, bar: { high: "2", low: 1, close: 1, volume: 1n } }]],
    ["number volume", [{ time: DAY, bar: { high: 1, low: 1, close: 1, volume: 1 } }]],
    ["missing volume", [{ time: DAY, bar: { high: 1, low: 1, close: 1 } }]],
    ["negative volume", [{ time: DAY, bar: flat(1, -1n) }]],
    ["volume past u128", [{ time: DAY, bar: flat(1, MAX_VWAP_BAR_VOLUME + 1n) }]],
    ["other bar word", [{ time: DAY, bar: "no-volume" }]],
    ["numeric bar", [{ time: DAY, bar: 0 }]],
  ];
  for (const [label, samples] of cases) {
    assert.throws(() => vwap(samples as VwapSample[], [ms(DAY)], spec()), /vwap/, label);
  }
});

test("inputs are not mutated and repeated runs are identical", () => {
  const samples = deepFreeze(series([bar(12, 9, 12, 100n), null, "no-trades", flat(4, 3n)]));
  const starts = deepFreeze([ms(DAY), ms(DAY + 2 * MINUTE)]);
  const pinned = deepFreeze(spec(1, 9));
  const before = structuredClone(samples);
  const first = vwap(samples, starts, pinned);
  const second = vwap(samples, starts, pinned);
  assert.deepEqual(samples, before);
  assert.deepEqual(starts, [ms(DAY), ms(DAY + 2 * MINUTE)]);
  assert.deepEqual(first, second);
  assert.notEqual(first.spec, pinned);
  assert.notEqual(first.sessionStartsMs, starts);
  assert.deepEqual(shown(first.points), ["warm-up", "unknown-input", "warm-up", 4]);
});

test("candles become samples with base volume and an explicit empty-bucket policy", () => {
  const trades: Trade[] = [
    { timestamp: DAY + 5, price: 10, baseSize: 3n, quoteSize: 30n },
    { timestamp: DAY + 20, price: 12, baseSize: 1n, quoteSize: 12n },
    { timestamp: DAY + 2 * MINUTE + 1, price: 6, baseSize: 4n, quoteSize: 24n },
  ];
  const candles: Candle[] = buildCandles(trades, "1m");
  const unknown = vwapSamplesFromCandles(candles, "1m", DAY, DAY + 3 * MINUTE, "unknown");
  assert.deepEqual(unknown, [
    { time: DAY, bar: { high: 12, low: 10, close: 12, volume: 4n } },
    { time: DAY + MINUTE, bar: null },
    { time: DAY + 2 * MINUTE, bar: { high: 6, low: 6, close: 6, volume: 4n } },
    { time: DAY + 3 * MINUTE, bar: null },
  ]);
  // Typical price of the first bar is 34 / 3; with the second known bar it is (136 / 3 + 24) / 8.
  assert.deepEqual(shown(vwap(unknown, [ms(DAY)], spec(0, 6)).points),
    [11.3333, "unknown-input", "unknown-input", "unknown-input"]);
  const covered = vwapSamplesFromCandles(candles, "1m", DAY, DAY + 3 * MINUTE, "no-trades");
  assert.deepEqual(covered.map((sample) => sample.bar === "no-trades"), [false, true, false, true]);
  assert.deepEqual(shown(vwap(covered, [ms(DAY)], spec(0, 6)).points), [11.3333, 11.3333, 8.66667, 8.66667]);
  // Candles outside the window are ignored.
  assert.deepEqual(vwapSamplesFromCandles(candles, "1m", DAY + 2 * MINUTE, DAY + 2 * MINUTE, "unknown"),
    [{ time: DAY + 2 * MINUTE, bar: { high: 6, low: 6, close: 6, volume: 4n } }]);
});

test("candle sampling refuses a missing policy, bad bounds, bad candles and an oversized window", () => {
  const candles = buildCandles([{ timestamp: DAY, price: 1, baseSize: 1n, quoteSize: 1n }], "1m");
  assert.throws(() => vwapSamplesFromCandles(candles, "1m", DAY, DAY, undefined as unknown as "unknown"), /emptyBucket/);
  assert.throws(() => vwapSamplesFromCandles(candles, "2m" as "1m", DAY, DAY, "unknown"), /interval/);
  assert.throws(() => vwapSamplesFromCandles(candles, "1m", DAY + 1, DAY + MINUTE, "unknown"), /bucket starts/);
  assert.throws(() => vwapSamplesFromCandles(candles, "1m", DAY + MINUTE, DAY, "unknown"), /end before/);
  assert.throws(() => vwapSamplesFromCandles(candles, "1m", DAY, DAY + MAX_STUDY_SAMPLES * MINUTE, "unknown"),
    /at most 10000 buckets/);
  const offGrid: Candle[] = [{ ...(candles[0] as Candle), time: DAY + 60 }];
  assert.throws(() => vwapSamplesFromCandles(offGrid, "5m", DAY, DAY + 300, "unknown"), /not a bucket start/);
  const broken: Candle[] = [{ ...(candles[0] as Candle), high: 0.5 }];
  assert.throws(() => vwapSamplesFromCandles(broken, "1m", DAY, DAY, "unknown"), /candle/);
});
