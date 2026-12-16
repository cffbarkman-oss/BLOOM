import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCandles, type Candle, type Trade } from "../src/candles.js";
import {
  declarePercentBasis,
  firstOpenPercentBasis,
  fromPercent,
  percentCandles,
  toPercent,
  type PercentBasis,
} from "../src/percent-scale.js";

function trade(timestamp: number, price: number, base = 10n, quote = 100n): Trade {
  return { timestamp, price, baseSize: base, quoteSize: quote };
}

function available(basis: PercentBasis): Extract<PercentBasis, { status: "available" }> {
  assert.equal(basis.status, "available");
  return basis as Extract<PercentBasis, { status: "available" }>;
}

test("percent scale maps prices relative to a declared basis", () => {
  const basis = available(declarePercentBasis(2, 1_700_000_000));
  assert.deepEqual(basis, { status: "available", basis: 2, source: "declared", basisTime: 1_700_000_000 });
  assert.deepEqual(declarePercentBasis(2), { status: "available", basis: 2, source: "declared", basisTime: null });

  assert.deepEqual(toPercent(2, basis), { status: "available", percent: 0 });
  assert.deepEqual(toPercent(3, basis), { status: "available", percent: 50 });
  assert.deepEqual(toPercent(1, basis), { status: "available", percent: -50 });
  assert.deepEqual(toPercent(8, basis), { status: "available", percent: 300 });

  assert.deepEqual(fromPercent(0, basis), { status: "available", price: 2 });
  assert.deepEqual(fromPercent(50, basis), { status: "available", price: 3 });
  assert.deepEqual(fromPercent(-50, basis), { status: "available", price: 1 });
  assert.deepEqual(fromPercent(300, basis), { status: "available", price: 8 });

  // The basis is exactly 0% even for awkward floats, and the result is never -0.
  for (const value of [0.1 + 0.2, 1e-9, 123_456.789, Number.MIN_VALUE, Number.MAX_VALUE]) {
    const result = toPercent(value, available(declarePercentBasis(value)));
    assert.deepEqual(result, { status: "available", percent: 0 });
    assert.ok(result.status === "available" && Object.is(result.percent, 0));
  }

  // Round trip within float precision.
  const tiny = available(declarePercentBasis(0.000_001_234));
  for (const price of [0.000_000_5, 0.000_001_234, 0.000_002, 0.01]) {
    const percent = toPercent(price, tiny);
    assert.equal(percent.status, "available");
    const back = fromPercent(percent.status === "available" ? percent.percent : NaN, tiny);
    assert.equal(back.status, "available");
    assert.ok(back.status === "available" && Math.abs(back.price - price) <= price * 1e-12);
  }
});

test("a missing, non-finite or non-positive basis makes the scale unavailable, never invented", () => {
  const cases: [unknown, string][] = [
    [undefined, "basis-missing"],
    [null, "basis-missing"],
    ["2", "basis-missing"],
    [2n, "basis-missing"],
    [NaN, "basis-not-finite"],
    [Infinity, "basis-not-finite"],
    [-Infinity, "basis-not-finite"],
    [0, "basis-not-positive"],
    [-0, "basis-not-positive"],
    [-1, "basis-not-positive"],
    [-Number.MIN_VALUE, "basis-not-positive"],
  ];
  for (const [value, reason] of cases) {
    const basis = declarePercentBasis(value as number);
    assert.deepEqual(basis, { status: "unavailable", reason }, String(value));
    // Every use of an unavailable basis carries the same reason through; no number appears.
    assert.deepEqual(toPercent(1, basis), { status: "unavailable", reason });
    assert.deepEqual(fromPercent(0, basis), { status: "unavailable", reason });
    assert.deepEqual(percentCandles(buildCandles([trade(60, 1)], "1m"), basis), { status: "unavailable", reason });
  }
});

test("bad basis times are refused", () => {
  for (const time of [NaN, Infinity, -1, "60" as unknown as number]) {
    assert.throws(() => declarePercentBasis(1, time), /basis time/);
  }
  assert.equal(available(declarePercentBasis(1, 0)).basisTime, 0);
});

test("prices and percents outside the scale are unavailable values", () => {
  const basis = declarePercentBasis(2);
  for (const price of [NaN, Infinity, -Infinity, "3" as unknown as number]) {
    assert.deepEqual(toPercent(price, basis), { status: "unavailable", reason: "value-not-finite" });
  }
  for (const price of [0, -0, -1]) {
    assert.deepEqual(toPercent(price, basis), { status: "unavailable", reason: "price-not-positive" });
  }
  for (const percent of [NaN, Infinity, -Infinity]) {
    assert.deepEqual(fromPercent(percent, basis), { status: "unavailable", reason: "value-not-finite" });
  }
  for (const percent of [-100, -100.5, -1e9]) {
    assert.deepEqual(fromPercent(percent, basis), { status: "unavailable", reason: "percent-at-or-below-minus-100" });
  }
  // Just above -100% is still a positive price.
  const nearZero = fromPercent(-99.999, basis);
  assert.ok(nearZero.status === "available" && nearZero.price > 0);

  // Overflow is reported, not clamped.
  assert.deepEqual(toPercent(Number.MAX_VALUE, declarePercentBasis(1e-300)), { status: "unavailable", reason: "out-of-range" });
  assert.deepEqual(fromPercent(Number.MAX_VALUE, declarePercentBasis(1e10)), { status: "unavailable", reason: "out-of-range" });
});

test("first-open basis comes from the first candle and an empty series has none", () => {
  const candles = buildCandles([trade(130, 1.2), trade(100, 1.0), trade(110, 1.5), trade(120, 0.8)], "1m");
  assert.deepEqual(firstOpenPercentBasis(candles), { status: "available", basis: 1.0, source: "first-open", basisTime: 60 });
  assert.deepEqual(firstOpenPercentBasis([]), { status: "unavailable", reason: "series-empty" });
  // An inconsistent series is refused before it can define 0%.
  const broken: Candle = { ...candles[0]!, high: 0.5 };
  assert.throws(() => firstOpenPercentBasis([broken]), /high is below its low/);
  assert.throws(() => firstOpenPercentBasis([candles[1]!, candles[0]!]), /strictly increasing/);
});

test("percent candles keep time, volume, denomination and order", () => {
  const trades: Trade[] = [
    { ...trade(100, 1.0, 10n, 100n), quoteMint: "So11111111111111111111111111111111111111112", quoteDecimals: 9 },
    { ...trade(110, 1.5, 5n, 75n), quoteMint: "So11111111111111111111111111111111111111112", quoteDecimals: 9 },
    { ...trade(120, 0.75, 4n, 30n), quoteMint: "So11111111111111111111111111111111111111112", quoteDecimals: 9 },
    { ...trade(130, 1.25, 2n, 25n), quoteMint: "So11111111111111111111111111111111111111112", quoteDecimals: 9 },
  ];
  const candles = buildCandles(trades, "1m");
  const series = percentCandles(candles, firstOpenPercentBasis(candles));
  assert.equal(series.status, "available");
  if (series.status !== "available") return;
  assert.equal(series.basis, 1);
  assert.equal(series.source, "first-open");
  assert.equal(series.basisTime, 60);
  assert.deepEqual(series.candles, [
    { time: 60, open: 0, high: 50, low: 0, close: 50, volumeBase: 15n, volumeQuote: 175n,
      quoteMint: "So11111111111111111111111111111111111111112", quoteDecimals: 9, trades: 2 },
    { time: 120, open: -25, high: 25, low: -25, close: 25, volumeBase: 6n, volumeQuote: 55n,
      quoteMint: "So11111111111111111111111111111111111111112", quoteDecimals: 9, trades: 2 },
  ]);
  for (const candle of series.candles) {
    assert.ok(candle.low <= candle.open && candle.open <= candle.high);
    assert.ok(candle.low <= candle.close && candle.close <= candle.high);
  }
  // The source series is not mutated.
  assert.equal(candles[0]?.open, 1);

  // Legacy candles without a quote mint stay without one.
  const legacy = percentCandles(buildCandles([trade(60, 4)], "1m"), declarePercentBasis(2));
  assert.ok(legacy.status === "available");
  assert.deepEqual(legacy.candles, [
    { time: 60, open: 100, high: 100, low: 100, close: 100, volumeBase: 10n, volumeQuote: 100n, trades: 1 },
  ]);
  assert.ok(!Object.hasOwn(legacy.candles[0]!, "quoteMint"));

  // An empty series with a declared basis is an empty available series.
  assert.deepEqual(percentCandles([], declarePercentBasis(2)), {
    status: "available", basis: 2, source: "declared", basisTime: null, candles: [],
  });
});

test("one overflowing price makes the whole percent series unavailable", () => {
  const candles = buildCandles([trade(60, 1), trade(120, Number.MAX_VALUE)], "1m");
  assert.deepEqual(percentCandles(candles, declarePercentBasis(1e-300)), { status: "unavailable", reason: "out-of-range" });
  assert.throws(() => percentCandles([{ ...candles[0]!, close: 0 }], declarePercentBasis(1)), /outside its range|positive/);
});

test("percent scale is deterministic", () => {
  const candles = buildCandles([trade(100, 1.0), trade(160, 1.3), trade(230, 0.9)], "1m");
  const basis = firstOpenPercentBasis(candles);
  assert.deepEqual(percentCandles(candles, basis), percentCandles(candles, basis));
  assert.deepEqual(toPercent(1.3, basis), toPercent(1.3, basis));
});
