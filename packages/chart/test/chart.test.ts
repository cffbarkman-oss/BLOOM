import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertCandles,
  bucketStart,
  buildCandles,
  mergeCandles,
  type Candle,
  type Interval,
  type Trade,
} from "../src/candles.js";
import { feeChangeMarkers, launchMarker, markersInWindow, reserveMarkers } from "../src/markers.js";

function trade(timestamp: number, price: number, base = 10n, quote = 100n): Trade {
  return { timestamp, price, baseSize: base, quoteSize: quote };
}

test("buckets align to the interval", () => {
  assert.equal(bucketStart(1_700_000_045, "1m"), 1_700_000_040);
  assert.equal(bucketStart(1_700_000_045, "5m"), 1_699_999_800);
  assert.equal(bucketStart(1_700_003_999, "1h"), 1_700_002_800);
});

test("unsupported interval values are refused even for an empty series", () => {
  for (const value of ["7m", "toString"]) {
    const interval = value as Interval;
    assert.throws(() => bucketStart(60, interval), /interval/);
    assert.throws(() => buildCandles([trade(60, 1)], interval), /interval/);
    assert.throws(() => buildCandles([], interval), /interval/);
  }
});

test("timestamps must be finite and nonnegative", () => {
  for (const timestamp of [NaN, Infinity, -Infinity, -1]) {
    assert.throws(() => bucketStart(timestamp, "1m"), /timestamp/);
    assert.throws(() => buildCandles([trade(timestamp, 1)], "1m"), /timestamp/);
  }
  assert.equal(bucketStart(60.5, "1m"), 60);
  assert.equal(bucketStart(0, "1m"), 0);
  assert.ok(Number.isFinite(bucketStart(Number.MAX_VALUE, "1m")));
});

test("trade sizes must be nonnegative bigints", () => {
  for (const size of [-1n, 1 as unknown as bigint]) {
    assert.throws(() => buildCandles([trade(60, 1, size, 1n)], "1m"), /size/);
    assert.throws(() => buildCandles([trade(60, 1, 1n, size)], "1m"), /size/);
  }
  const candles = buildCandles([trade(60, 1, 0n, 0n)], "1m");
  assert.equal(candles[0]?.volumeBase, 0n);
  assert.equal(candles[0]?.volumeQuote, 0n);
  assert.doesNotThrow(() => assertCandles(candles));
});

test("candles carry open, high, low, close and volume", () => {
  const candles = buildCandles(
    [trade(100, 1.0), trade(110, 1.5), trade(120, 0.8), trade(130, 1.2)],
    "1m",
  );
  // 100 and 110 fall in bucket 60; 120 and 130 fall in bucket 120
  assert.equal(candles.length, 2);
  const [first, second] = candles as [Candle, Candle];
  assert.equal(first.time, 60);
  assert.equal(first.open, 1.0);
  assert.equal(first.high, 1.5);
  assert.equal(first.low, 1.0);
  assert.equal(first.close, 1.5);
  assert.equal(first.trades, 2);
  assert.equal(first.volumeBase, 20n);
  assert.equal(second.time, 120);
  assert.equal(second.open, 0.8);
  assert.equal(second.close, 1.2);
  assert.equal(second.trades, 2);
});

test("unsorted trades land in the right buckets in order", () => {
  const candles = buildCandles([trade(300, 2), trade(100, 1), trade(200, 1.5)], "1m");
  // only buckets that contain trades exist; no synthetic bars in between
  assert.deepEqual(candles.map((c) => c.time), [60, 180, 300]);
  assert.equal(candles[0]?.open, 1);
  assert.equal(candles[2]?.close, 2);
});

test("unsorted trades use chronological open and close without changing the input", () => {
  const trades = [trade(130, 4), trade(110, 2), trade(120, 3), trade(100, 1)];
  const original = [...trades];
  const candles = buildCandles(trades, "1m");
  assert.deepEqual(trades, original);
  assert.deepEqual(candles, [
    { time: 60, open: 1, high: 2, low: 1, close: 2, volumeBase: 20n, volumeQuote: 200n, trades: 2 },
    { time: 120, open: 3, high: 4, low: 3, close: 4, volumeBase: 20n, volumeQuote: 200n, trades: 2 },
  ]);
});

test("trades with equal timestamps retain their input order", () => {
  const candles = buildCandles([trade(110, 4), trade(100, 2), trade(110, 3), trade(100, 1)], "1m");
  assert.deepEqual(candles, [
    { time: 60, open: 2, high: 4, low: 1, close: 3, volumeBase: 40n, volumeQuote: 400n, trades: 4 },
  ]);
});

test("a non-positive price is refused rather than charted", () => {
  assert.throws(() => buildCandles([trade(100, 0)], "1m"), /positive finite/);
  assert.throws(() => buildCandles([trade(-5, 1)], "1m"), /timestamp/);
});

test("merging sums volumes per bucket and stays sorted", () => {
  const early = buildCandles([trade(100, 1), trade(200, 2)], "1m");
  const live = buildCandles([trade(200, 3), trade(300, 4)], "1m");
  const merged = mergeCandles(early, live);
  assert.deepEqual(merged.map((c) => c.time), [60, 180, 300]);
  const shared = merged.find((c) => c.time === 180);
  assert.equal(shared?.volumeBase, 20n);
  assert.equal(shared?.trades, 2);
  assert.equal(shared?.high, 3);
  assert.doesNotThrow(() => assertCandles(merged));
});

test("candles retain quote denominations and cannot combine unlike quotes", () => {
  const quoteMint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const first = { ...trade(100, 2, 100n, 200n), quoteMint };
  const second = { ...trade(110, 3, 100n, 300n), quoteMint };
  const expected = [
    { time: 60, open: 2, high: 3, low: 2, close: 3, volumeBase: 200n, volumeQuote: 500n, trades: 2, quoteMint },
  ];
  assert.deepEqual(buildCandles([first, second], "1m"), expected);
  assert.deepEqual(mergeCandles(buildCandles([first], "1m"), buildCandles([second], "1m")), expected);

  for (const other of [trade(110, 3), { ...second, quoteMint: "So11111111111111111111111111111111111111112" }, trade(200, 3)]) {
    assert.throws(() => buildCandles([first, other], "1m"), /quote mint/);
    assert.throws(() => mergeCandles(buildCandles([first], "1m"), buildCandles([other], "1m")), /quote mint/);
  }
  assert.throws(() => assertCandles([...expected, ...buildCandles([trade(200, 3)], "1m")]), /quote mint/);
});

test("AUD-021: candles preserve supplied quote precision and reject inconsistent evidence", () => {
  const first = { ...trade(100, 2), quoteMint: "synthetic-quote", quoteDecimals: 6 };
  const second = { ...first, timestamp: 110 };
  const bars = buildCandles([first, second], "1m");
  assert.equal(bars[0]?.quoteDecimals, 6);
  assert.equal(mergeCandles(buildCandles([first], "1m"), buildCandles([second], "1m"))[0]?.quoteDecimals, 6);
  for (const quoteDecimals of [undefined, 9, 256]) {
    const incompatible = { ...second, quoteDecimals };
    assert.throws(() => buildCandles([first, incompatible], "1m"), /quote precision/);
    if (quoteDecimals !== 256) {
      assert.throws(() => mergeCandles(bars, buildCandles([incompatible], "1m")), /quote precision/);
      assert.throws(() => assertCandles([...bars, ...buildCandles([{ ...incompatible, timestamp: 120 }], "1m")]), /quote precision/);
    }
  }
});

test("a broken series is rejected before it reaches a renderer", () => {
  const base = buildCandles([trade(100, 1), trade(200, 2)], "1m");
  assert.doesNotThrow(() => assertCandles(base));
  assert.throws(() => assertCandles([...base].reverse()), /increasing/);
  const impossible: Candle = { time: 0, open: 5, high: 1, low: 10, close: 5, volumeBase: 0n, volumeQuote: 0n, trades: 1 };
  assert.throws(() => assertCandles([impossible]), /high is below its low/);
});

test("invalid candle times, prices and volumes are rejected", () => {
  const candle = buildCandles([trade(60, 1)], "1m")[0]!;
  for (const time of [NaN, Infinity, -Infinity, -1]) {
    assert.throws(() => assertCandles([{ ...candle, time }]), /time/);
  }
  for (const field of ["open", "high", "low", "close"] as const) {
    for (const price of [NaN, Infinity, 0, -1]) {
      assert.throws(
        () => assertCandles([{ ...candle, [field]: price }]),
        /positive finite|high is below its low|outside its range/,
      );
    }
  }
  for (const field of ["volumeBase", "volumeQuote"] as const) {
    for (const volume of [-1n, 1 as unknown as bigint]) {
      assert.throws(() => assertCandles([{ ...candle, [field]: volume }]), /volume/);
    }
  }
});

test("merging candles rejects invalid inputs before combining their volumes", () => {
  const candle = buildCandles([trade(60, 1)], "1m")[0]!;
  assert.throws(() => mergeCandles([candle], [{ ...candle, volumeBase: -1n }]), /volume/);
  assert.throws(() => mergeCandles([{ ...candle, time: NaN }], []), /time/);
  assert.throws(() => mergeCandles([], [{ ...candle, close: NaN }]), /positive finite/);
});

test("fee schedule markers appear once per period", () => {
  const markers = feeChangeMarkers(1_000, { mode: "linear", cliffBps: 500, floorBps: 100, periods: 3 }, 60);
  assert.deepEqual(markers.map((m) => m.time), [1_060, 1_120, 1_180]);
  assert.ok(markers.every((m) => m.kind === "fee-change"));
  assert.deepEqual(feeChangeMarkers(1_000, { mode: "fixed", cliffBps: 300, floorBps: 300, periods: 0 }, 60), []);
});

test("reserve markers come from the staged rounds", () => {
  const markers = reserveMarkers({
    reservedBps: 3_500,
    rounds: [
      { opensAt: 2_000, shareBps: 1_000 },
      { opensAt: 3_000, shareBps: 2_500 },
    ],
  });
  assert.equal(markers.length, 2);
  assert.equal(markers[0]?.label, "reserve round 1 (10.00%)");
  assert.equal(markers[1]?.amount, 2_500n);
});

test("the window filter keeps order and drops the rest", () => {
  const all = [launchMarker(100), ...reserveMarkers({ reservedBps: 3_500, rounds: [{ opensAt: 5_000, shareBps: 10_000 }] })];
  const visible = markersInWindow(all, 0, 1_000);
  assert.equal(visible.length, 1);
  assert.equal(visible[0]?.kind, "launch");
});
