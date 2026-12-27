import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { Candle } from "../src/candles.js";
import {
  declarePercentBasis,
  firstOpenPercentBasis,
  fromPercent,
  percentCandles,
  toPercent,
  type PercentBasis,
  type PercentUnavailableReason,
} from "../src/percent-scale.js";

// The edges of the percent axis: the last input that still has a value, the first that does not, and
// the reason given for it. Synthetic numbers only. Expected values are written out by hand; the
// round-trip bounds come from the rounding of each step, not from what the source returns.

const MIN = Number.MIN_VALUE;
const MAX = Number.MAX_VALUE;
const MINT = "So11111111111111111111111111111111111111112";
const NOT_POSITIVE = { name: "Error", message: "candle prices must be positive finite numbers" };

function refused(reason: PercentUnavailableReason): { status: "unavailable"; reason: PercentUnavailableReason } {
  return { status: "unavailable", reason };
}

/** A usable basis, checked here so that no test passes on an unavailable one. */
function basisOf(price: number): PercentBasis {
  const basis = declarePercentBasis(price);
  assert.equal(basis.status, "available", String(price));
  return basis;
}

function percentOf(price: number, basis: PercentBasis): number {
  const result = toPercent(price, basis);
  if (result.status !== "available") assert.fail(`${price} has no percent: ${result.reason}`);
  return result.percent;
}

/** A flat bar at one price unless told otherwise. */
function candle(time: number, price: number, changes: Partial<Candle> = {}): Candle {
  return { time, open: price, high: price, low: price, close: price, volumeBase: 1n, volumeQuote: 1n, trades: 1, ...changes };
}

test("a declared basis is available from the smallest to the largest positive double", () => {
  for (const basis of [MIN, 1e-9, 1, MAX]) {
    for (const time of [0, 1_700_000_000, null]) {
      assert.deepEqual(declarePercentBasis(basis, time), { status: "available", basis, source: "declared", basisTime: time });
    }
  }
});

test("a refused basis says why and carries neither a number nor its time", () => {
  const cases: readonly (readonly [number | null | undefined, PercentUnavailableReason])[] = [
    [null, "basis-missing"],
    [undefined, "basis-missing"],
    [NaN, "basis-not-finite"],
    [Infinity, "basis-not-finite"],
    [-Infinity, "basis-not-finite"],
    [0, "basis-not-positive"],
    [-0, "basis-not-positive"],
    [-MIN, "basis-not-positive"],
    [-MAX, "basis-not-positive"],
  ];
  for (const [value, reason] of cases) {
    assert.deepEqual(declarePercentBasis(value, 1_700_000_000), refused(reason), String(value));
  }
});

test("an unavailable basis is handed on unchanged, before the value is looked at", () => {
  const basis = declarePercentBasis(null);
  assert.deepEqual(basis, refused("basis-missing"));
  // Each of these values has a reason of its own, which must not hide the missing basis.
  for (const value of [1, 0, -1, -100, NaN, Infinity]) {
    assert.equal(toPercent(value, basis), basis, `toPercent ${value}`);
    assert.equal(fromPercent(value, basis), basis, `fromPercent ${value}`);
  }
  assert.equal(percentCandles([candle(60, 1)], basis), basis);
  assert.equal(percentCandles([], basis), basis);
});

test("the first-open basis is the open and time of the first bar only", () => {
  // Every price is different, so a basis read from another field or another bar cannot match.
  const first = candle(0, 3, { high: 5, low: 2, close: 4 });
  const last = candle(60, 7, { high: 9, low: 6, close: 8 });
  const expected = { status: "available", basis: 3, source: "first-open", basisTime: 0 };
  assert.deepEqual(firstOpenPercentBasis([first, last]), expected);
  assert.deepEqual(firstOpenPercentBasis([first]), expected);
  assert.deepEqual(firstOpenPercentBasis([]), refused("series-empty"));

  const series = percentCandles([first, last], firstOpenPercentBasis([first, last]));
  if (series.status !== "available") assert.fail(series.reason);
  assert.deepEqual([series.source, series.basis, series.basisTime], ["first-open", 3, 0]);
  assert.equal(series.candles[0]!.open, 0);

  // The reason survives the whole pipeline: an empty chart is not reported as an undeclared basis.
  assert.deepEqual(percentCandles([], firstOpenPercentBasis([])), refused("series-empty"));
});

test("only the basis itself is 0%, and the doubles next to it keep their sign", () => {
  const basis = basisOf(1);
  assert.ok(Object.is(percentOf(1, basis), 0));
  assert.equal(percentOf(1 + 2 ** -52, basis), 100 * 2 ** -52);
  assert.equal(percentOf(1 - 2 ** -53, basis), -100 * 2 ** -53);
  // Subtracting before dividing keeps this step exact. Dividing first would be off by half of it.
  const step = (100 * 2 ** -52) / 1.5;
  assert.ok(Math.abs(percentOf(1.5 + 2 ** -52, basisOf(1.5)) - step) <= 1e-15 * step);
});

test("a price is refused as not finite or as not positive, up to the smallest double", () => {
  const basis = basisOf(2);
  for (const price of [NaN, Infinity, -Infinity]) {
    assert.deepEqual(toPercent(price, basis), refused("value-not-finite"), String(price));
  }
  for (const price of [0, -0, -MIN, -2, -MAX]) {
    assert.deepEqual(toPercent(price, basis), refused("price-not-positive"), String(price));
  }
  // The smallest positive price is still a price. It is so far below the basis that it rounds to -100.
  assert.deepEqual(toPercent(MIN, basis), { status: "available", percent: -100 });
  assert.deepEqual(toPercent(MIN, basisOf(MIN)), { status: "available", percent: 0 });
});

test("a percent that overflows in either step is out of range, and a large one that fits is kept", () => {
  // The ratio itself overflows.
  assert.deepEqual(toPercent(1, basisOf(MIN)), refused("out-of-range"));
  // The ratio is finite, so only the step to percent overflows.
  assert.deepEqual(toPercent(MAX, basisOf(1)), refused("out-of-range"));
  assert.deepEqual(toPercent(2 ** 1018, basisOf(1)), refused("out-of-range"));
  // One power of two lower fits: 100 * 2^1017 is below 2^1024.
  assert.deepEqual(toPercent(2 ** 1017, basisOf(1)), { status: "available", percent: 100 * 2 ** 1017 });
});

test("-100% and below has no price, while the first double above it has one", () => {
  for (const price of [MIN, 1e-9, 1, 2, 1e9, MAX]) {
    const basis = basisOf(price);
    for (const percent of [-100, -100 - 2 ** -46, -101, -MAX]) {
      assert.deepEqual(fromPercent(percent, basis), refused("percent-at-or-below-minus-100"), `${percent} of ${price}`);
    }
  }
  // Doubles just inside -100 are 2^-46 apart. The price left is 2^-46 / 100 of the basis.
  const nearest = fromPercent(-100 + 2 ** -46, basisOf(1));
  if (nearest.status !== "available") assert.fail(nearest.reason);
  assert.ok(nearest.price > 0 && nearest.price <= 2 ** -52, String(nearest.price));
});

test("a percent that is not finite or gives no finite positive price is refused", () => {
  for (const percent of [NaN, Infinity, -Infinity]) {
    assert.deepEqual(fromPercent(percent, basisOf(2)), refused("value-not-finite"), String(percent));
  }
  assert.deepEqual(fromPercent(MAX, basisOf(1_000)), refused("out-of-range"));
  // -60% of the smallest double rounds to a price of zero, which no chart price can be.
  assert.deepEqual(fromPercent(-60, basisOf(MIN)), refused("out-of-range"));
  assert.deepEqual(fromPercent(0, basisOf(MIN)), { status: "available", price: MIN });
});

test("representative prices survive the round trip through percent", () => {
  // Pairs of basis and price: micro-cap to large-cap, below, at and above the basis.
  const cases: readonly (readonly [number, number])[] = [
    [0.000_000_028, 0.000_000_028], [0.000_000_028, 0.000_41], [0.000_000_028, 0.000_000_009],
    [0.3, 0.1], [1, 1.000_001], [3, 7], [150.25, 149.99], [97_000.5, 12.75], [1e-6, 69_000],
  ];
  for (const [declared, price] of cases) {
    const basis = basisOf(declared);
    const back = fromPercent(percentOf(price, basis), basis);
    if (back.status !== "available") assert.fail(`${price} of ${declared}: ${back.reason}`);
    assert.ok(Math.abs(back.price - price) <= 1e-12 * price, `${price} of ${declared} came back as ${back.price}`);
  }
});

test("over all positive doubles the round trip is accurate or refused, never wrong", () => {
  const positive = fc.double({ min: MIN, max: MAX, noNaN: true });
  const everyday = fc.double({ min: 1e-12, max: 1e12, noNaN: true });
  let returned = 0;
  fc.assert(
    fc.property(fc.oneof(fc.tuple(positive, positive), fc.tuple(everyday, everyday)), ([declared, price]) => {
      const basis = basisOf(declared);
      const there = toPercent(price, basis);
      if (there.status !== "available") {
        // Only a price far above the basis can overflow.
        assert.equal(there.reason, "out-of-range");
        assert.ok(price / declared > 1e306);
        return;
      }
      const back = fromPercent(there.percent, basis);
      // Six roundings of half an epsilon each, plus the absolute error among subnormals.
      const bound = 4 * Number.EPSILON * Math.max(declared, price) + 2 * MIN;
      if (back.status === "available") {
        returned += 1;
        assert.ok(Math.abs(back.price - price) <= bound, `came back as ${back.price}`);
      } else {
        assert.ok(back.reason === "percent-at-or-below-minus-100" || back.reason === "out-of-range", back.reason);
        // Refused only where doubles run out. Either the price is no larger than the rounding error,
        // or basis times percent overflows, which needs one of the two above a hundredth of MAX.
        assert.ok(price <= bound || Math.max(declared, price) > 1e306, "refused although every step fits");
      }
    }),
    { seed: 20_261_227, numRuns: 2_000 },
  );
  assert.ok(returned > 500, `only ${returned} round trips returned a price`);
});

test("percent bars keep high at or above low, with open and close inside", () => {
  const price = fc.double({ min: 1e-12, max: 1e12, noNaN: true });
  fc.assert(
    fc.property(price, fc.array(fc.tuple(price, price, price, price), { minLength: 1, maxLength: 5 }), (declared, bars) => {
      const source = bars.map((prices, index): Candle => {
        const sorted = [...prices].sort((a, b) => a - b);
        return candle(index * 60, prices[0], { close: prices[1], low: sorted[0]!, high: sorted[3]! });
      });
      const series = percentCandles(source, basisOf(declared));
      if (series.status !== "available") assert.fail(series.reason);
      assert.equal(series.candles.length, source.length);
      series.candles.forEach((bar, index) => {
        assert.ok(bar.low <= bar.open && bar.open <= bar.high, "open left the bar");
        assert.ok(bar.low <= bar.close && bar.close <= bar.high, "close left the bar");
        // Same side of 0% as the source price is of the basis.
        assert.equal(Math.sign(bar.high), Math.sign(source[index]!.high - declared));
        assert.equal(Math.sign(bar.low), Math.sign(source[index]!.low - declared));
      });
    }),
    { seed: 20_261_227, numRuns: 500 },
  );
});

test("percent bars change the four prices only", () => {
  const volumeBase = 2n ** 64n + 1n;
  const volumeQuote = 2n ** 53n + 1n;
  const prices = { open: 3, high: 5, low: 1, close: 4 };
  const percents = { open: 50, high: 150, low: -50, close: 100 };
  const rest = { volumeBase, volumeQuote, trades: 7 };
  const denominations: readonly Partial<Candle>[] = [
    {},
    { quoteMint: MINT },
    { quoteMint: MINT, quoteDecimals: 0 },
    // Null means the precision is known to be unknown. It must not disappear or become a number.
    { quoteMint: MINT, quoteDecimals: null },
    { quoteDecimals: null },
  ];
  for (const denomination of denominations) {
    const source = Object.freeze({ time: 0, ...prices, ...rest, ...denomination });
    assert.deepEqual(percentCandles([source], declarePercentBasis(2, 30)), {
      status: "available", basis: 2, source: "declared", basisTime: 30,
      candles: [{ time: 0, ...percents, ...rest, ...denomination }],
    });
  }
});

test("one price that overflows withholds the whole series", () => {
  const basis = basisOf(1);
  const good = candle(60, 2);
  // Open, low and close of the last bar fit; its high alone does not.
  const spike = candle(120, 2, { high: MAX });
  assert.equal(percentCandles([good], basis).status, "available");
  assert.deepEqual(percentCandles([good, spike], basis), refused("out-of-range"));
  assert.deepEqual(percentCandles([good, candle(120, MAX)], basis), refused("out-of-range"));
});

test("a series with a price that is not positive is refused by a throw, whatever the basis", () => {
  // Series validation runs first, so such a series never reaches the unavailable result.
  const good = candle(60, 2);
  for (const bad of [0, -0, -MIN, -1, NaN]) {
    const broken: readonly Candle[] = [candle(120, 2, { low: bad }), candle(120, bad)];
    for (const last of broken) {
      for (const basis of [declarePercentBasis(2), declarePercentBasis(null)]) {
        assert.throws(() => percentCandles([good, last], basis), NOT_POSITIVE, `${bad} with a basis that is ${basis.status}`);
      }
      assert.throws(() => firstOpenPercentBasis([last]), NOT_POSITIVE, String(bad));
    }
  }
});
