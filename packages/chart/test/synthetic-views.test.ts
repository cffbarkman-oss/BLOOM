import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildCandles, type Candle, type Interval, type Trade } from "../src/candles.js";
import {
  checkTriggerSource,
  deriveHeikinAshi,
  observedSeries,
  syntheticBadge,
  type HeikinAshiParameters,
  type SyntheticSeries,
} from "../src/synthetic-views.js";

// All tests sit inside one describe block. The generated test totals in README.md and
// docs/package-index.md count top-level test() calls only; those files are outside this item's areas.

function candle(time: number, open: number, high: number, low: number, close: number, trades = 1): Candle {
  return { time, open, high, low, close, volumeBase: 10n * BigInt(trades), volumeQuote: 100n * BigInt(trades), trades };
}

function available(candles: readonly Candle[], interval: Interval = "1m"): SyntheticSeries {
  const result = deriveHeikinAshi(candles, interval);
  assert.equal(result.status, "available");
  if (result.status !== "available") throw new Error("unreachable");
  return result.series;
}

describe("synthetic views (CH02-SYNTHETIC)", () => {
  test("Heikin Ashi follows the published formulas on a contiguous series", () => {
    const series = available([
      candle(60, 2, 4, 1, 3),
      candle(120, 3, 6, 2, 5),
      candle(180, 5, 5.5, 3, 4),
    ]);
    // bar 1: seed open = (2+3)/2, close = (2+4+1+3)/4
    // bar 2: open = (2.5+2.5)/2, close = (3+6+2+5)/4
    // bar 3: open = (2.5+4)/2, close = (5+5.5+3+4)/4
    assert.deepEqual(series.bars.map((b) => [b.time, b.open, b.high, b.low, b.close, b.seeded]), [
      [60, 2.5, 4, 1, 2.5, true],
      [120, 2.5, 6, 2, 4, false],
      [180, 3.25, 5.5, 3, 4.375, false],
    ]);
  });

  test("high and low enclose the synthetic open and close", () => {
    // a gap-down bar whose synthetic open lies above the source high
    const series = available([candle(60, 10, 12, 9, 11), candle(120, 2, 3, 1, 2)]);
    const bar = series.bars[1];
    assert.ok(bar !== undefined);
    assert.equal(bar.open, 10.5);
    assert.equal(bar.high, 10.5);
    assert.equal(bar.low, 1);
    for (const b of series.bars) {
      assert.ok(b.high >= Math.max(b.open, b.close) && b.low <= Math.min(b.open, b.close));
      assert.ok(b.low > 0 && Number.isFinite(b.high));
    }
  });

  test("the series is marked synthetic with method, parameters and badge visible", () => {
    const series = available([candle(60, 2, 4, 1, 3)]);
    const parameters: HeikinAshiParameters = {
      interval: "1m",
      seed: "source-open-close-midpoint",
      gapPolicy: "reseed-after-gap",
      closeFormula: "ohlc-mean",
      openFormula: "previous-synthetic-open-close-midpoint",
    };
    assert.equal(series.kind, "synthetic");
    assert.equal(series.synthetic, true);
    assert.equal(series.method, "heikin-ashi");
    assert.equal(series.orderTrigger, "refused");
    assert.deepEqual(series.parameters, parameters);
    assert.equal(series.sourceCandles, 1);
    assert.equal(series.badge, syntheticBadge("heikin-ashi", parameters));
    assert.match(series.badge, /^Synthetic: Heikin Ashi \(1m, /);
    assert.match(series.badge, /reseed-after-gap/);
    assert.match(series.badge, /Not traded prices\. Not an order trigger\.$/);
    assert.ok(series.bars.every((b) => b.synthetic === true));
    assert.throws(() => syntheticBadge("renko" as "heikin-ashi", parameters), /unsupported synthetic method/);
  });

  test("volumes, trade counts and the quote denomination are copied unchanged", () => {
    const trades: Trade[] = [
      { timestamp: 61, price: 2, baseSize: 5n, quoteSize: 10n, quoteMint: "quote-mint", quoteDecimals: 9 },
      { timestamp: 62, price: 3, baseSize: 7n, quoteSize: 21n, quoteMint: "quote-mint", quoteDecimals: 9 },
      { timestamp: 125, price: 4, baseSize: 1n, quoteSize: 4n, quoteMint: "quote-mint", quoteDecimals: 9 },
    ];
    const source = buildCandles(trades, "1m");
    const series = available(source);
    assert.deepEqual(series.bars.map((b) => [b.volumeBase, b.volumeQuote, b.trades]), [[12n, 31n, 2], [1n, 4n, 1]]);
    assert.equal(series.quoteMint, "quote-mint");
    assert.equal(series.quoteDecimals, 9);
    assert.equal(Object.hasOwn(available([candle(60, 1, 1, 1, 1)]), "quoteMint"), false);
  });

  test("a missing bucket reseeds instead of averaging across the gap", () => {
    const series = available([
      candle(60, 2, 4, 1, 3),
      candle(120, 3, 6, 2, 5),
      candle(300, 9, 10, 8, 9),
      candle(360, 9, 9, 9, 9),
    ]);
    assert.deepEqual(series.bars.map((b) => b.seeded), [true, false, true, false]);
    assert.equal(series.segments, 2);
    assert.equal(series.bars[2]?.open, 9);
    assert.equal(series.bars[3]?.open, 9);
  });

  test("the derivation is deterministic and leaves its input untouched", () => {
    const source = [candle(60, 2, 4, 1, 3), candle(120, 3, 6, 2, 5)];
    const copy = structuredClone(source);
    assert.deepEqual(deriveHeikinAshi(source, "1m"), deriveHeikinAshi(copy, "1m"));
    assert.deepEqual(source, copy);
  });

  test("extreme finite prices stay finite and positive", () => {
    const max = Number.MAX_VALUE;
    const series = available([candle(60, max, max, max / 2, max), candle(120, max / 2, max, max / 4, max)]);
    for (const b of series.bars) {
      assert.ok([b.open, b.high, b.low, b.close].every((p) => Number.isFinite(p) && p > 0));
    }
  });

  test("an empty series is unavailable, not an empty synthetic chart", () => {
    assert.deepEqual(deriveHeikinAshi([], "1m"), {
      status: "unavailable",
      reason: "no-source-candles",
      detail: "no trade candles to derive from",
    });
  });

  test("invalid source candles are unavailable with the contract reason", () => {
    const cases: [Candle[], RegExp][] = [
      [[candle(120, 1, 1, 1, 1), candle(60, 1, 1, 1, 1)], /strictly increasing/],
      [[candle(60, 1, 1, 2, 1)], /high is below its low/],
      [[candle(60, 0, 1, 0, 1)], /positive finite/],
      [[candle(90, 1, 1, 1, 1)], /not aligned to 1m/],
      [[{ ...candle(60, 1, 1, 1, 1), trades: 1.5 }], /trade count/],
      [[{ ...candle(60, 1, 1, 1, 1), volumeBase: -1n }], /volumes/],
    ];
    for (const [source, detail] of cases) {
      const result = deriveHeikinAshi(source, "1m");
      assert.equal(result.status, "unavailable");
      if (result.status === "unavailable") {
        assert.equal(result.reason, "invalid-source-candles");
        assert.match(result.detail, detail);
      }
    }
  });

  test("synthetic bars are refused as Heikin Ashi source", () => {
    const series = available([candle(60, 2, 4, 1, 3), candle(120, 3, 6, 2, 5)]);
    for (const source of [series.bars, [candle(0, 1, 1, 1, 1), ...series.bars]]) {
      assert.deepEqual(deriveHeikinAshi(source, "1m"), {
        status: "unavailable",
        reason: "invalid-source-candles",
        detail: "synthetic bars are not trade candles",
      });
    }
    // an explicit synthetic: false still counts as a trade candle
    const explicit = [{ ...candle(60, 2, 4, 1, 3), synthetic: false }];
    assert.equal(deriveHeikinAshi(explicit, "1m").status, "available");
  });

  test("an unsupported interval is a caller error", () => {
    assert.throws(() => deriveHeikinAshi([candle(60, 1, 1, 1, 1)], "7m" as Interval), /interval/);
    assert.throws(() => deriveHeikinAshi([], "toString" as Interval), /interval/);
  });

  test("order triggers refuse a synthetic series", () => {
    const series = available([candle(60, 2, 4, 1, 3)]);
    assert.deepEqual(checkTriggerSource(series), {
      status: "refused",
      reason: "synthetic-series",
      detail: "synthetic prices were not traded",
    });
    // stripping one marker is not enough while another remains
    for (const tampered of [
      { ...series, kind: "observed" },
      { ...series, kind: "observed", synthetic: false },
      { kind: "observed", synthetic: "yes", candles: [] },
    ]) {
      assert.equal(checkTriggerSource(tampered).status, "refused");
    }
  });

  test("order triggers refuse synthetic bars inside an observed wrapper", () => {
    const bars = available([candle(60, 2, 4, 1, 3)]).bars;
    const smuggled = { kind: "observed", synthetic: false, candles: bars };
    const result = checkTriggerSource(smuggled);
    assert.equal(result.status, "refused");
    if (result.status === "refused") assert.equal(result.reason, "synthetic-series");
    assert.throws(() => observedSeries(bars as unknown as Candle[]), /synthetic bars/);
  });

  test("order triggers refuse an unmarked or invalid source as unknown", () => {
    const candles = [candle(60, 2, 4, 1, 3)];
    for (const value of [
      undefined,
      null,
      42,
      "candles",
      candles,
      { candles },
      { kind: "observed", candles },
      { kind: "observed", synthetic: false },
      { kind: "observed", synthetic: false, candles: [candle(60, 1, 1, 2, 1)] },
      { kind: "observed", synthetic: false, candles: [null] },
    ]) {
      const result = checkTriggerSource(value);
      assert.equal(result.status, "refused");
      if (result.status === "refused") assert.equal(result.reason, "unknown-source");
    }
  });

  test("order triggers accept observed trade candles", () => {
    const candles = [candle(60, 2, 4, 1, 3), candle(120, 3, 6, 2, 5)];
    const observed = observedSeries(candles);
    assert.deepEqual(observed, { kind: "observed", synthetic: false, candles });
    const result = checkTriggerSource(observed);
    assert.equal(result.status, "accepted");
    if (result.status === "accepted") assert.deepEqual(result.candles, candles);
    assert.throws(() => observedSeries([candle(60, 1, 1, 2, 1)]), /high is below its low/);
    // candles with an explicit synthetic: false are still observed
    const explicit = candles.map((c) => ({ ...c, synthetic: false }));
    assert.equal(checkTriggerSource({ kind: "observed", synthetic: false, candles: explicit }).status, "accepted");
  });
});
