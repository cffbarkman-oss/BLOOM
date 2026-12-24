import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import {
  assertCandles,
  bucketStart,
  buildCandles,
  INTERVAL_SECONDS,
  isInterval,
  type Candle,
  type Interval,
  type Trade,
} from "../src/candles.js";

// The bucketing contract behind every chart: which bar a trade belongs to, and what that bar says.
// Synthetic trades only. Expected values are written out or come from integer maths, never from the source.

const SECONDS: readonly (readonly [Interval, number])[] = [
  ["1m", 60], ["5m", 300], ["15m", 900], ["1h", 3_600], ["4h", 14_400], ["1d", 86_400],
];
const INTERVALS = SECONDS.map(([interval]) => interval);

/** 2023-11-15T00:00:00Z starts a bucket in all six intervals. */
const MIDNIGHT = 1_700_006_400;

const UNSUPPORTED = { name: "Error", message: "unsupported candle interval" };
const BAD_TIMESTAMP = { name: "Error", message: "timestamp must be a finite nonnegative number" };
const MIXED_MINTS = { name: "Error", message: "cannot combine different quote mints in one candle series" };

const NOT_INTERVALS: readonly unknown[] = [
  "", " ", "1M", "1H", "1D", "1m ", " 1m", "1m\n", "01m", "1", "m", "m1", "1s", "2m", "30m", "60m", "24h", "1w", "60",
  "1m,5m", "toString", "constructor", "hasOwnProperty", "__proto__",
  60, 1n, NaN, true, null, undefined, Symbol("1m"), ["1m"], { interval: "1m" }, new String("1m"),
  { toString: () => "1m" }, () => "1m",
];

const BAD_TIMESTAMPS: readonly unknown[] = [
  NaN, Infinity, -Infinity, -1, -0.5, -Number.MIN_VALUE, -Number.MAX_VALUE,
  "60", 60n, null, undefined, true, [60], new Date(60_000),
];

function trade(timestamp: number, price: number, baseSize = 1n, quoteSize = 1n): Trade {
  return { timestamp, price, baseSize, quoteSize };
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, index) =>
    permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]));
}

/** Integer floor, independent of the float remainder in the source. */
function floorTo(timestamp: number, size: number): number {
  return Number((BigInt(Math.floor(timestamp)) / BigInt(size)) * BigInt(size));
}

/** The same bars by plain selection, without sorting trades or updating a bar. */
function referenceCandles(trades: readonly Trade[], size: number): Candle[] {
  const starts = [...new Set(trades.map((entry) => floorTo(entry.timestamp, size)))].sort((a, b) => a - b);
  return starts.map((time) => {
    const inside = trades.filter((entry) => floorTo(entry.timestamp, size) === time);
    const first = Math.min(...inside.map((entry) => entry.timestamp));
    const last = Math.max(...inside.map((entry) => entry.timestamp));
    const prices = inside.map((entry) => entry.price);
    return {
      time,
      // On equal timestamps the first input opens the bar and the last closes it.
      open: inside.filter((entry) => entry.timestamp === first)[0]!.price,
      high: Math.max(...prices),
      low: Math.min(...prices),
      close: inside.filter((entry) => entry.timestamp === last).at(-1)!.price,
      volumeBase: inside.reduce((sum, entry) => sum + entry.baseSize, 0n),
      volumeQuote: inside.reduce((sum, entry) => sum + entry.quoteSize, 0n),
      trades: inside.length,
    };
  });
}

test("the interval table holds exactly six widths and cannot be changed by an importer", () => {
  assert.deepEqual(Object.entries(INTERVAL_SECONDS), SECONDS);
  assert.ok(Object.isFrozen(INTERVAL_SECONDS), "one importer could move the bars of every chart surface");
  assert.equal(Reflect.set(INTERVAL_SECONDS, "1m", 61), false);
  assert.equal(Reflect.set(INTERVAL_SECONDS, "2m", 120), false);
  assert.equal(Reflect.deleteProperty(INTERVAL_SECONDS, "1d"), false);
  assert.equal(isInterval("2m"), false);
  assert.equal(isInterval("1d"), true);
  assert.equal(bucketStart(119, "1m"), 60);
});

test("isInterval accepts the six labels and nothing else", () => {
  for (const interval of INTERVALS) assert.equal(isInterval(interval), true, interval);
  for (const value of NOT_INTERVALS) assert.equal(isInterval(value), false, String(typeof value) + " " + String(value));
  const nearMiss = fc.stringMatching(/^[0-9]{0,2}[smhdwMHD]?$/);
  fc.assert(fc.property(fc.oneof(fc.string(), nearMiss, fc.constantFrom(...INTERVALS)), (value) => {
    assert.equal(isInterval(value), (INTERVALS as string[]).includes(value));
  }), { seed: 18, numRuns: 500 });
});

test("an unsupported interval is refused before any other input is read", () => {
  for (const value of NOT_INTERVALS) {
    const interval = value as Interval;
    assert.throws(() => bucketStart(60, interval), UNSUPPORTED);
    assert.throws(() => bucketStart(NaN, interval), UNSUPPORTED);
    assert.throws(() => buildCandles([], interval), UNSUPPORTED);
    assert.throws(() => buildCandles([trade(60, 1)], interval), UNSUPPORTED);
  }
});

test("a negative, non-finite or non-number timestamp is refused in every interval", () => {
  for (const interval of INTERVALS) {
    for (const value of BAD_TIMESTAMPS) {
      const timestamp = value as number;
      assert.throws(() => bucketStart(timestamp, interval), BAD_TIMESTAMP);
      assert.throws(() => buildCandles([trade(timestamp, 1)], interval), BAD_TIMESTAMP);
    }
    // One bad trade refuses the whole series instead of being dropped from it.
    assert.throws(() => buildCandles([trade(60, 1), trade(-1, 1), trade(120, 1)], interval), BAD_TIMESTAMP);
    assert.throws(() => buildCandles([trade(60, 1), trade(Infinity, 1), trade(120, 1)], interval), BAD_TIMESTAMP);
  }
});

test("a wall-clock time floors to the UTC start of its bar", () => {
  const at = Date.parse("2026-12-24T13:47:59Z") / 1_000;
  const starts: Record<Interval, string> = {
    "1m": "2026-12-24T13:47:00.000Z",
    "5m": "2026-12-24T13:45:00.000Z",
    "15m": "2026-12-24T13:45:00.000Z",
    "1h": "2026-12-24T13:00:00.000Z",
    "4h": "2026-12-24T12:00:00.000Z",
    "1d": "2026-12-24T00:00:00.000Z",
  };
  for (const interval of INTERVALS) {
    assert.equal(new Date(bucketStart(at, interval) * 1_000).toISOString(), starts[interval], interval);
  }
});

test("a boundary second opens its own bucket and the second before it does not", () => {
  for (const [interval, size] of SECONDS) {
    for (const start of [0, size, MIDNIGHT, MIDNIGHT + 7 * size]) {
      const label = interval + " from " + start;
      assert.equal(bucketStart(start, interval), start, label);
      assert.equal(bucketStart(start + 1, interval), start, label);
      assert.equal(bucketStart(start + size - 1, interval), start, label);
      assert.equal(bucketStart(start + size - 0.001, interval), start, label);
      assert.equal(bucketStart(start + size, interval), start + size, label);
    }
    assert.equal(bucketStart(MIDNIGHT - 1, interval), MIDNIGHT - size, interval);
    assert.ok(Object.is(bucketStart(-0, interval), 0), "negative zero must not become a bar time");
  }
});

test("flooring matches integer division up to the largest safe integer", () => {
  const safe = fc.maxSafeNat();
  const recent = fc.integer({ min: 1_500_000_000, max: 2_000_000_000 });
  fc.assert(fc.property(fc.oneof(safe, recent), fc.constantFrom(...SECONDS), (timestamp, [interval, size]) => {
    const start = bucketStart(timestamp, interval);
    assert.equal(start, floorTo(timestamp, size));
    assert.equal(bucketStart(start, interval), start);
    // Buckets nest: going through the minute never changes the coarser bar.
    assert.equal(bucketStart(bucketStart(timestamp, "1m"), interval), start);
  }), { seed: 18, numRuns: 1_000, examples: [[Number.MAX_SAFE_INTEGER, SECONDS[0]!], [Number.MAX_SAFE_INTEGER, SECONDS[5]!]] });
  const fraction = fc.double({ min: 0, max: 4_000_000_000, noNaN: true });
  fc.assert(fc.property(fraction, fc.constantFrom(...SECONDS), (timestamp, [interval, size]) => {
    assert.equal(bucketStart(timestamp, interval), floorTo(timestamp, size));
  }), { seed: 18, numRuns: 1_000 });
});

test("no trades make no candles in any interval", () => {
  for (const interval of INTERVALS) assert.deepEqual(buildCandles([], interval), []);
});

test("a single trade is a flat bar without invented quote details", () => {
  for (const [interval, size] of SECONDS) {
    assert.deepEqual(buildCandles([trade(MIDNIGHT + size - 1, 0.1, 3n, 7n)], interval), [
      { time: MIDNIGHT, open: 0.1, high: 0.1, low: 0.1, close: 0.1, volumeBase: 3n, volumeQuote: 7n, trades: 1 },
    ]);
  }
});

test("trades on both sides of a boundary get separate bars, and gaps stay empty", () => {
  for (const [interval, size] of SECONDS) {
    const candles = buildCandles([
      trade(MIDNIGHT - 1, 9, 1n, 10n),
      trade(MIDNIGHT, 5, 2n, 20n),
      trade(MIDNIGHT + size - 1, 6, 4n, 40n),
      trade(MIDNIGHT + size, 7, 8n, 80n),
      trade(MIDNIGHT + 4 * size, 8, 16n, 160n),
    ], interval);
    assert.deepEqual(candles, [
      { time: MIDNIGHT - size, open: 9, high: 9, low: 9, close: 9, volumeBase: 1n, volumeQuote: 10n, trades: 1 },
      { time: MIDNIGHT, open: 5, high: 6, low: 5, close: 6, volumeBase: 6n, volumeQuote: 60n, trades: 2 },
      { time: MIDNIGHT + size, open: 7, high: 7, low: 7, close: 7, volumeBase: 8n, volumeQuote: 80n, trades: 1 },
      { time: MIDNIGHT + 4 * size, open: 8, high: 8, low: 8, close: 8, volumeBase: 16n, volumeQuote: 160n, trades: 1 },
    ], interval);
    assert.doesNotThrow(() => assertCandles(candles));
  }
});

test("every arrival order of one trade set gives the same bars", () => {
  for (const [interval, size] of SECONDS) {
    // Open, high, low and close are four different trades, so any mix-up shows.
    const trades = [
      trade(MIDNIGHT, 0.3, 1n, 10n),
      trade(MIDNIGHT + 1, 0.7, 2n, 20n),
      trade(MIDNIGHT + size / 2, 0.1, 4n, 40n),
      trade(MIDNIGHT + size - 1, 0.2, 8n, 80n),
      trade(MIDNIGHT + size, 0.9, 16n, 160n),
    ];
    for (const arrival of permutations(trades)) {
      assert.deepEqual(buildCandles(arrival, interval), [
        { time: MIDNIGHT, open: 0.3, high: 0.7, low: 0.1, close: 0.2, volumeBase: 15n, volumeQuote: 150n, trades: 4 },
        { time: MIDNIGHT + size, open: 0.9, high: 0.9, low: 0.9, close: 0.9, volumeBase: 16n, volumeQuote: 160n, trades: 1 },
      ], interval);
    }
  }
});

test("volumes stay exact to the last raw unit beyond float precision", () => {
  const u64 = (1n << 64n) - 1n;
  const trades = [
    trade(MIDNIGHT, 1, 1n << 53n, u64),
    trade(MIDNIGHT + 1, 1, 1n, u64),
    trade(MIDNIGHT + 2, 1, 0n, 1n),
  ];
  for (const interval of INTERVALS) {
    const [candle, ...rest] = buildCandles(trades, interval);
    assert.equal(rest.length, 0);
    assert.equal(candle?.volumeBase, 9_007_199_254_740_993n);
    assert.equal(candle?.volumeQuote, 36_893_488_147_419_103_231n);
  }
});

test("random trades agree with an independent reference in every interval", () => {
  const anyTrade = fc.record({
    // A narrow range of whole and half seconds makes ties and boundary hits common.
    timestamp: fc.oneof(
      fc.integer({ min: 0, max: 400 }).map((half) => MIDNIGHT - 100 + half / 2),
      fc.integer({ min: -3, max: 3 }).chain((day) => fc.integer({ min: -2, max: 2 }).map((s) => MIDNIGHT + day * 86_400 + s)),
      fc.integer({ min: MIDNIGHT - 100_000, max: MIDNIGHT + 100_000 }),
    ),
    price: fc.double({ min: 1e-12, max: 1e12, noNaN: true }),
    baseSize: fc.bigInt({ min: 0n, max: (1n << 64n) - 1n }),
    quoteSize: fc.bigInt({ min: 0n, max: (1n << 64n) - 1n }),
  });
  fc.assert(fc.property(fc.array(anyTrade, { maxLength: 40 }), (generated) => {
    const trades = generated.map((entry) => Object.freeze({ ...entry }));
    Object.freeze(trades);
    for (const [interval, size] of SECONDS) {
      const candles = buildCandles(trades as Trade[], interval);
      assert.deepEqual(candles, referenceCandles(trades, size), interval);
      assertCandles(candles);
    }
  }), { seed: 18, numRuns: 300 });
});

test("trades in different quote mints never share a series", () => {
  const inMint = (timestamp: number, quoteMint?: string): Trade =>
    ({ ...trade(timestamp, 1), ...(quoteMint === undefined ? {} : { quoteMint }) });
  // The odd one may differ by case, be empty, or have no mint.
  const others = ["synthetic-mint-b", "Synthetic-mint-a", "synthetic-mint-a ", "", undefined];
  for (const [interval, size] of SECONDS) {
    for (const other of others) {
      for (const odd of [0, 1, 2]) {
        for (const step of [1, size]) {
          const mixed = [0, 1, 2].map((index) =>
            inMint(MIDNIGHT + index * step, index === odd ? other : "synthetic-mint-a"));
          assert.throws(() => buildCandles(mixed, interval), MIXED_MINTS);
        }
      }
    }
    // Precision never decides this: two mints stay incomparable at equal decimals.
    for (const quoteDecimals of [6, 9]) {
      assert.throws(() => buildCandles([
        { ...inMint(MIDNIGHT, "synthetic-mint-a"), quoteDecimals: 6 },
        { ...inMint(MIDNIGHT + 1, "synthetic-mint-b"), quoteDecimals },
      ], interval), MIXED_MINTS);
    }
  }
});

test("one shared quote mint is accepted and named on every bar", () => {
  for (const [interval, size] of SECONDS) {
    const quote = { quoteMint: "synthetic-mint-a", quoteDecimals: 6 };
    const candles = buildCandles([
      { ...trade(MIDNIGHT + size, 3, 4n, 40n), ...quote },
      { ...trade(MIDNIGHT + 1, 2, 2n, 20n), ...quote },
      { ...trade(MIDNIGHT, 1, 1n, 10n), ...quote },
    ], interval);
    assert.deepEqual(candles, [
      { time: MIDNIGHT, open: 1, high: 2, low: 1, close: 2, volumeBase: 3n, volumeQuote: 30n, trades: 2, ...quote },
      { time: MIDNIGHT + size, open: 3, high: 3, low: 3, close: 3, volumeBase: 4n, volumeQuote: 40n, trades: 1, ...quote },
    ], interval);
  }
});
