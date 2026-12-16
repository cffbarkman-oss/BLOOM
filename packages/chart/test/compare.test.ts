import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCandles, type Candle, type Trade } from "../src/candles.js";
import { compareSeries, type CompareSeriesInput, type PerformanceSeries } from "../src/compare.js";

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

function trade(timestamp: number, price: number, quoteMint?: string, quoteDecimals?: number | null): Trade {
  return {
    timestamp,
    price,
    baseSize: 10n,
    quoteSize: 100n,
    ...(quoteMint === undefined ? {} : { quoteMint }),
    ...(quoteDecimals === undefined ? {} : { quoteDecimals }),
  };
}

function series(prices: [number, number][], quoteMint?: string, quoteDecimals?: number | null): Candle[] {
  return buildCandles(prices.map(([time, price]) => trade(time, price, quoteMint, quoteDecimals)), "1m");
}

function availablePerformance(entry: PerformanceSeries | undefined): Extract<PerformanceSeries, { status: "available" }> {
  assert.ok(entry !== undefined);
  assert.equal(entry.status, "available");
  return entry as Extract<PerformanceSeries, { status: "available" }>;
}

test("common start is the latest first candle, and each line is 0% there", () => {
  const early = series([[60, 1], [120, 2], [180, 3]], SOL, 9);
  const late = series([[120, 10], [180, 5]], SOL, 9);
  const result = compareSeries([
    { id: "early", candles: early, baseDecimals: 6 },
    { id: "late", candles: late, baseDecimals: 6 },
  ]);
  assert.deepEqual(result.performance.basis, { status: "available", basisTime: 120, source: "common-start" });
  assert.equal(result.performance.quoteRelation, "same-quote");
  const [a, b] = result.performance.series.map(availablePerformance);
  assert.equal(a.historyStart, 60);
  assert.equal(a.basisCandleTime, 120);
  assert.equal(a.basisClose, 2);
  assert.deepEqual(a.points, [{ time: 120, percent: 0 }, { time: 180, percent: 50 }]);
  assert.equal(b.historyStart, 120);
  assert.deepEqual(b.points, [{ time: 120, percent: 0 }, { time: 180, percent: -50 }]);
  assert.deepEqual(result.raw.axis, { status: "shared", quoteMint: SOL, quoteDecimals: 9, baseDecimals: 6 });
});

test("raw price stays separate from performance and unchanged", () => {
  const candles = series([[60, 1.5], [120, 3]], SOL, 9);
  const before = structuredClone(candles);
  const result = compareSeries([{ id: "x", candles, baseDecimals: 6 }]);
  const raw = result.raw.series[0]!;
  assert.equal(raw.kind, "raw-price");
  assert.deepEqual(raw.candles, before);
  assert.notEqual(raw.candles[0], candles[0]);
  assert.equal(raw.historyStart, 60);
  assert.equal(raw.lastTime, 120);
  assert.equal(result.performance.series[0]!.kind, "performance-percent");
  raw.candles[0]!.close = 99;
  assert.equal(candles[0]!.close, 1.5);
});

test("a declared basis before a series starts makes that series unavailable, not re-based", () => {
  const early = series([[60, 1], [120, 2]], SOL, 9);
  const late = series([[180, 10], [240, 20]], SOL, 9);
  const result = compareSeries([{ id: "early", candles: early }, { id: "late", candles: late }], { basisTime: 60 });
  assert.deepEqual(result.performance.basis, { status: "available", basisTime: 60, source: "declared" });
  const a = availablePerformance(result.performance.series[0]);
  assert.deepEqual(a.points, [{ time: 60, percent: 0 }, { time: 120, percent: 100 }]);
  assert.deepEqual(result.performance.series[1], {
    id: "late",
    kind: "performance-percent",
    status: "unavailable",
    reason: "history-starts-after-basis",
    quote: { status: "known", quoteMint: SOL, quoteDecimals: 9 },
    historyStart: 180,
  });
});

test("a basis between candles uses the last close before it and keeps the gap visible", () => {
  const sparse = series([[60, 4], [600, 5], [900, 2]], SOL, 9);
  const result = compareSeries([{ id: "s", candles: sparse }], { basisTime: 300 });
  const s = availablePerformance(result.performance.series[0]);
  assert.equal(s.basisCandleTime, 60);
  assert.equal(s.basisClose, 4);
  assert.deepEqual(s.points, [{ time: 600, percent: 25 }, { time: 900, percent: -50 }]);
});

test("a basis after the last candle gives a basis but no points", () => {
  const result = compareSeries([{ id: "s", candles: series([[60, 4]], SOL, 9) }], { basisTime: 6_000 });
  const s = availablePerformance(result.performance.series[0]);
  assert.equal(s.basisCandleTime, 60);
  assert.deepEqual(s.points, []);
});

test("different quote currencies: performance is drawn but marked, raw axis is unavailable", () => {
  const inSol = series([[60, 1], [120, 2]], SOL, 9);
  const inUsdc = series([[60, 100], [120, 150]], USDC, 6);
  const result = compareSeries([
    { id: "a", candles: inSol, baseDecimals: 6 },
    { id: "b", candles: inUsdc, baseDecimals: 6 },
  ]);
  assert.deepEqual(result.raw.axis, { status: "unavailable", reason: "quote-mismatch" });
  assert.equal(result.performance.quoteRelation, "different-quote");
  const [a, b] = result.performance.series.map(availablePerformance);
  assert.deepEqual(a.quote, { status: "known", quoteMint: SOL, quoteDecimals: 9 });
  assert.deepEqual(b.quote, { status: "known", quoteMint: USDC, quoteDecimals: 6 });
  assert.deepEqual(b.points.at(-1), { time: 120, percent: 50 });
});

test("unknown quote or precision never shares a raw axis", () => {
  const known = series([[60, 1]], SOL, 9);
  const implicit = series([[60, 1]]);
  const noDecimals = series([[60, 1]], SOL, null);
  const otherDecimals = series([[60, 1]], SOL, 6);
  const axis = (inputs: CompareSeriesInput[]) => compareSeries(inputs).raw.axis;

  assert.deepEqual(axis([{ id: "a", candles: known, baseDecimals: 6 }, { id: "b", candles: implicit, baseDecimals: 6 }]),
    { status: "unavailable", reason: "quote-unknown" });
  assert.equal(compareSeries([{ id: "a", candles: known }, { id: "b", candles: implicit }]).performance.quoteRelation,
    "quote-unknown");
  assert.deepEqual(axis([{ id: "a", candles: known, baseDecimals: 6 }, { id: "b", candles: noDecimals, baseDecimals: 6 }]),
    { status: "unavailable", reason: "quote-decimals-unknown" });
  assert.deepEqual(axis([{ id: "a", candles: known, baseDecimals: 6 }, { id: "b", candles: otherDecimals, baseDecimals: 6 }]),
    { status: "unavailable", reason: "quote-decimals-mismatch" });
  assert.deepEqual(axis([{ id: "a", candles: known, baseDecimals: 6 }, { id: "b", candles: known }]),
    { status: "unavailable", reason: "base-decimals-unknown" });
  assert.deepEqual(axis([{ id: "a", candles: known, baseDecimals: 6 }, { id: "b", candles: known, baseDecimals: null }]),
    { status: "unavailable", reason: "base-decimals-unknown" });
  assert.deepEqual(axis([{ id: "a", candles: known, baseDecimals: 6 }, { id: "b", candles: known, baseDecimals: 9 }]),
    { status: "unavailable", reason: "base-decimals-mismatch" });
  assert.deepEqual(axis([]), { status: "unavailable", reason: "no-series" });
});

test("empty series are explicit and do not move the common start", () => {
  const result = compareSeries([
    { id: "empty", candles: [] },
    { id: "full", candles: series([[120, 2], [180, 4]], SOL, 9) },
  ]);
  assert.deepEqual(result.performance.basis, { status: "available", basisTime: 120, source: "common-start" });
  assert.deepEqual(result.performance.series[0], {
    id: "empty",
    kind: "performance-percent",
    status: "unavailable",
    reason: "series-empty",
    quote: { status: "unknown" },
    historyStart: null,
  });
  assert.equal(result.raw.series[0]!.historyStart, null);
  assert.equal(result.raw.series[0]!.lastTime, null);
  assert.equal(result.raw.axis.status, "unavailable");

  const none = compareSeries([{ id: "e", candles: [] }]);
  assert.deepEqual(none.performance.basis, { status: "unavailable", reason: "no-history" });
  assert.equal(none.performance.series[0]!.status, "unavailable");
});

test("a percent that does not fit in a finite number makes the series unavailable", () => {
  const huge = series([[60, Number.MIN_VALUE], [120, Number.MAX_VALUE]], SOL, 9);
  const result = compareSeries([{ id: "h", candles: huge }]);
  const entry = result.performance.series[0]!;
  assert.equal(entry.status, "unavailable");
  assert.equal(entry.status === "unavailable" ? entry.reason : null, "out-of-range");
});

test("caller errors are refused", () => {
  const ok = series([[60, 1]], SOL, 9);
  assert.throws(() => compareSeries([{ id: "", candles: ok }]), /id/);
  assert.throws(() => compareSeries([{ id: "a", candles: ok }, { id: "a", candles: ok }]), /duplicate/);
  assert.throws(() => compareSeries([{ id: "a", candles: ok, baseDecimals: 1.5 }]), /base decimals/);
  assert.throws(() => compareSeries([{ id: "a", candles: ok, baseDecimals: 256 }]), /base decimals/);
  assert.throws(() => compareSeries([{ id: "a", candles: null as unknown as Candle[] }]), /array/);
  for (const basisTime of [NaN, Infinity, -1]) {
    assert.throws(() => compareSeries([{ id: "a", candles: ok }], { basisTime }), /basis time/);
  }
  const unordered = [...series([[60, 1], [120, 2]], SOL, 9)].reverse();
  assert.throws(() => compareSeries([{ id: "a", candles: unordered }]), /increasing/);
  const mixed: Candle[] = [{ ...ok[0]! }, { ...ok[0]!, time: 120, quoteMint: USDC }];
  assert.throws(() => compareSeries([{ id: "a", candles: mixed }]), /quote/);
});

test("the comparison is deterministic and keeps input order", () => {
  const inputs: CompareSeriesInput[] = [
    { id: "z", candles: series([[60, 3], [120, 6]], SOL, 9), baseDecimals: 6 },
    { id: "a", candles: series([[60, 1], [120, 1]], SOL, 9), baseDecimals: 6 },
  ];
  const first = compareSeries(inputs);
  assert.deepEqual(compareSeries(inputs), first);
  assert.deepEqual(first.raw.series.map((entry) => entry.id), ["z", "a"]);
  assert.deepEqual(first.performance.series.map((entry) => entry.id), ["z", "a"]);
});
