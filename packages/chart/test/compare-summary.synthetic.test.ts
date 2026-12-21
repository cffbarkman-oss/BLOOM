import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCandles, type Candle, type Trade } from "../src/candles.js";
import { compareSeries, type CompareSeriesInput, type Comparison } from "../src/compare.js";
import * as chart from "../src/index.js";
import { summarizeComparison } from "../src/index.js";

// Synthetic inputs only: every trade below is made up, and nothing is read from a chain.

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

/** One-minute candles from [unix seconds, price] pairs. */
function series(prices: [number, number][], quoteMint?: string, quoteDecimals?: number | null): Candle[] {
  return buildCandles(prices.map(([time, price]) => trade(time, price, quoteMint, quoteDecimals)), "1m");
}

function summarize(inputs: CompareSeriesInput[], basisTime?: number) {
  return summarizeComparison(compareSeries(inputs, basisTime === undefined ? {} : { basisTime }));
}

test("index re-exports the comparison summary", () => {
  assert.equal(chart.summarizeComparison, summarizeComparison);
  assert.equal(typeof chart.summarizeComparison, "function");
});

test("identical quote mint and decimals share one raw axis", () => {
  const summary = summarize([
    { id: "early", candles: series([[60, 1], [120, 2], [180, 3]], SOL, 9), baseDecimals: 6 },
    { id: "late", candles: series([[120, 10], [180, 5]], SOL, 9), baseDecimals: 6 },
  ]);
  assert.deepEqual(summary, {
    seriesCount: 2,
    sharedRawAxisAvailable: true,
    sharedRawAxis: { quoteMint: SOL, quoteDecimals: 9, baseDecimals: 6 },
    rawAxisUnavailableReason: null,
    quoteRelation: "same-quote",
    normalizedOnlyReason: null,
    basis: { status: "available", basisTime: 120, source: "common-start" },
    availableSeriesIds: ["early", "late"],
    unavailableSeries: [],
    earliestCommonBasisTime: 120,
  });
});

test("different quote mints fall back to normalized-only and convert nothing", () => {
  const summary = summarize([
    { id: "sol-pair", candles: series([[60, 2], [120, 4]], SOL, 9), baseDecimals: 6 },
    { id: "usdc-pair", candles: series([[60, 300], [120, 150]], USDC, 6), baseDecimals: 6 },
  ]);
  assert.equal(summary.sharedRawAxisAvailable, false);
  assert.equal(summary.sharedRawAxis, null);
  assert.equal(summary.rawAxisUnavailableReason, "quote-mismatch");
  assert.equal(summary.quoteRelation, "different-quote");
  assert.equal(summary.normalizedOnlyReason, "different-quote");
  // Each line stays against its own basis close; no rate joins the two quotes.
  assert.deepEqual(summary.availableSeriesIds, ["sol-pair", "usdc-pair"]);
  assert.deepEqual(summary.unavailableSeries, []);
  assert.equal(Object.keys(summary).some((key) => /rate|fx|convert/iu.test(key)), false);
});

test("a series without a declared quote makes the fallback quote-unknown", () => {
  const summary = summarize([
    { id: "known", candles: series([[60, 1], [120, 2]], SOL, 9), baseDecimals: 6 },
    { id: "legacy", candles: series([[60, 5], [120, 6]]), baseDecimals: 6 },
  ]);
  assert.equal(summary.sharedRawAxisAvailable, false);
  assert.equal(summary.rawAxisUnavailableReason, "quote-unknown");
  assert.equal(summary.quoteRelation, "quote-unknown");
  assert.equal(summary.normalizedOnlyReason, "quote-unknown");
  assert.deepEqual(summary.availableSeriesIds, ["known", "legacy"]);
});

test("mismatched base decimals block the raw axis but keep one quote", () => {
  const summary = summarize([
    { id: "six", candles: series([[60, 1], [120, 2]], SOL, 9), baseDecimals: 6 },
    { id: "nine", candles: series([[60, 1], [120, 2]], SOL, 9), baseDecimals: 9 },
  ]);
  assert.equal(summary.sharedRawAxisAvailable, false);
  assert.equal(summary.rawAxisUnavailableReason, "base-decimals-mismatch");
  assert.equal(summary.quoteRelation, "same-quote");
  assert.equal(summary.normalizedOnlyReason, null);
  assert.deepEqual(summary.availableSeriesIds, ["six", "nine"]);
});

test("unknown or differing precision is named exactly, never defaulted", () => {
  const base = series([[60, 1], [120, 2]], SOL, 9);
  const cases: [CompareSeriesInput[], string][] = [
    [[{ id: "a", candles: base, baseDecimals: 6 }, { id: "b", candles: base }], "base-decimals-unknown"],
    [[{ id: "a", candles: base, baseDecimals: 6 }, { id: "b", candles: series([[60, 1]], SOL, 6), baseDecimals: 6 }], "quote-decimals-mismatch"],
    [[{ id: "a", candles: base, baseDecimals: 6 }, { id: "b", candles: series([[60, 1]], SOL, null), baseDecimals: 6 }], "quote-decimals-unknown"],
  ];
  for (const [inputs, reason] of cases) {
    const summary = summarize(inputs);
    assert.equal(summary.sharedRawAxisAvailable, false, reason);
    assert.equal(summary.sharedRawAxis, null, reason);
    assert.equal(summary.rawAxisUnavailableReason, reason);
    assert.equal(summary.normalizedOnlyReason, null, reason);
  }
});

test("a late series keeps its own start and the declared basis is not moved", () => {
  const summary = summarize([
    { id: "old", candles: series([[60, 1], [120, 2], [180, 3], [240, 4]], SOL, 9), baseDecimals: 6 },
    { id: "new", candles: series([[180, 7], [240, 8]], SOL, 9), baseDecimals: 6 },
  ], 60);
  assert.deepEqual(summary.basis, { status: "available", basisTime: 60, source: "declared" });
  assert.deepEqual(summary.availableSeriesIds, ["old"]);
  assert.deepEqual(summary.unavailableSeries, [
    { id: "new", reason: "history-starts-after-basis", historyStart: 180, startsAfterBasisBy: 120 },
  ]);
  assert.equal(summary.earliestCommonBasisTime, 180);
  // The raw axis does not depend on the basis.
  assert.equal(summary.sharedRawAxisAvailable, true);
});

test("the basis boundary is inclusive and a one-second gap is reported", () => {
  const at = summarize([
    { id: "a", candles: series([[60, 1], [120, 2]], SOL, 9), baseDecimals: 6 },
    { id: "b", candles: series([[120, 5]], SOL, 9), baseDecimals: 6 },
  ], 120);
  assert.deepEqual(at.availableSeriesIds, ["a", "b"]);
  const before = summarize([
    { id: "a", candles: series([[60, 1], [120, 2]], SOL, 9), baseDecimals: 6 },
    { id: "b", candles: series([[120, 5]], SOL, 9), baseDecimals: 6 },
  ], 119);
  assert.deepEqual(before.availableSeriesIds, ["a"]);
  assert.deepEqual(before.unavailableSeries, [
    { id: "b", reason: "history-starts-after-basis", historyStart: 120, startsAfterBasisBy: 1 },
  ]);
  assert.equal(before.basis.status === "available" ? before.basis.basisTime : null, 119);
});

test("an empty series list has no axis, no basis and no common start", () => {
  assert.deepEqual(summarizeComparison(compareSeries([])), {
    seriesCount: 0,
    sharedRawAxisAvailable: false,
    sharedRawAxis: null,
    rawAxisUnavailableReason: "no-series",
    quoteRelation: "same-quote",
    normalizedOnlyReason: null,
    basis: { status: "unavailable", reason: "no-history" },
    availableSeriesIds: [],
    unavailableSeries: [],
    earliestCommonBasisTime: null,
  });
});

test("an empty series is unavailable and leaves no common basis", () => {
  const summary = summarize([
    { id: "full", candles: series([[60, 1], [120, 2]], SOL, 9), baseDecimals: 6 },
    { id: "blank", candles: [], baseDecimals: 6 },
  ]);
  assert.equal(summary.earliestCommonBasisTime, null);
  assert.deepEqual(summary.basis, { status: "available", basisTime: 60, source: "common-start" });
  assert.deepEqual(summary.availableSeriesIds, ["full"]);
  assert.deepEqual(summary.unavailableSeries, [
    { id: "blank", reason: "series-empty", historyStart: null, startsAfterBasisBy: null },
  ]);
  // An empty series declares no quote, so it cannot join a raw axis.
  assert.equal(summary.rawAxisUnavailableReason, "quote-unknown");
  assert.equal(summary.normalizedOnlyReason, "quote-unknown");
});

test("a percent outside finite range is unavailable with no gap", () => {
  const summary = summarize([
    { id: "huge", candles: series([[60, Number.MIN_VALUE], [120, Number.MAX_VALUE]], SOL, 9), baseDecimals: 6 },
  ]);
  assert.deepEqual(summary.availableSeriesIds, []);
  assert.deepEqual(summary.unavailableSeries, [
    { id: "huge", reason: "out-of-range", historyStart: 60, startsAfterBasisBy: null },
  ]);
  assert.equal(summary.earliestCommonBasisTime, 60);
});

function twoQuoteComparison(): Comparison {
  return compareSeries([
    { id: "sol-pair", candles: series([[60, 2], [120, 4]], SOL, 9), baseDecimals: 6 },
    { id: "usdc-pair", candles: series([[60, 300], [120, 150]], USDC, 6), baseDecimals: 6 },
  ]);
}

test("a forged shared axis across two quotes is refused", () => {
  const forged = twoQuoteComparison();
  forged.raw.axis = { status: "shared", quoteMint: SOL, quoteDecimals: 9, baseDecimals: 6 };
  assert.throws(() => summarizeComparison(forged), /comparison axis does not match/u);
  const relabelled = twoQuoteComparison();
  relabelled.performance.quoteRelation = "same-quote";
  assert.throws(() => summarizeComparison(relabelled), /comparison quoteRelation does not match/u);
  const requoted = twoQuoteComparison();
  requoted.raw.series[1]!.quote = { status: "known", quoteMint: SOL, quoteDecimals: 9 };
  assert.throws(() => summarizeComparison(requoted), /comparison raw does not match/u);
});

test("a basis moved forward or a re-based late series is refused", () => {
  const inputs: CompareSeriesInput[] = [
    { id: "old", candles: series([[60, 1], [120, 2], [180, 3]], SOL, 9), baseDecimals: 6 },
    { id: "new", candles: series([[180, 7]], SOL, 9), baseDecimals: 6 },
  ];
  const shifted = compareSeries(inputs);
  assert.equal(shifted.performance.basis.status === "available" ? shifted.performance.basis.basisTime : null, 180);
  shifted.performance.basis = { status: "available", basisTime: 240, source: "common-start" };
  assert.throws(() => summarizeComparison(shifted), /comparison basis does not match/u);

  const rebased = compareSeries(inputs, { basisTime: 60 });
  rebased.performance.series[1] = {
    id: "new",
    kind: "performance-percent",
    status: "available",
    quote: { status: "known", quoteMint: SOL, quoteDecimals: 9 },
    historyStart: 180,
    basisCandleTime: 180,
    basisClose: 7,
    points: [{ time: 180, percent: 0 }],
  };
  assert.throws(() => summarizeComparison(rebased), /comparison performance does not match/u);

  const edited = compareSeries(inputs, { basisTime: 60 });
  const line = edited.performance.series[0]!;
  assert.equal(line.status, "available");
  if (line.status === "available") line.points[0] = { time: 60, percent: 5 };
  assert.throws(() => summarizeComparison(edited), /comparison performance does not match/u);
});

test("raw candles that disagree with the reported history are refused", () => {
  const comparison = compareSeries([
    { id: "a", candles: series([[60, 1], [120, 2]], SOL, 9), baseDecimals: 6 },
  ]);
  comparison.raw.series[0]!.candles.shift();
  assert.throws(() => summarizeComparison(comparison), /does not match what its raw candles give/u);
  const broken = compareSeries([{ id: "a", candles: series([[60, 1], [120, 2]], SOL, 9), baseDecimals: 6 }]);
  broken.raw.series[0]!.candles.reverse();
  assert.throws(() => summarizeComparison(broken), /increasing/u);
  const blank = compareSeries([{ id: "e", candles: [] }]);
  blank.raw.series[0]!.historyStart = NaN;
  assert.throws(() => summarizeComparison(blank), /comparison raw does not match/u);
});

test("input that is not a comparison is refused", () => {
  const bad = (value: unknown): Comparison => value as Comparison;
  for (const value of [null, undefined, 7, "comparison", {}, { raw: { series: [] } }]) {
    assert.throws(() => summarizeComparison(bad(value)), /must be the output of compareSeries/u);
  }
  const noAxis = twoQuoteComparison() as unknown as { raw: { axis: unknown } };
  noAxis.raw.axis = null;
  assert.throws(() => summarizeComparison(bad(noAxis)), /must be the output of compareSeries/u);
  const holey = twoQuoteComparison() as unknown as { raw: { series: unknown[] } };
  holey.raw.series[0] = null;
  assert.throws(() => summarizeComparison(bad(holey)), /raw series must be the output/u);
  const pointless = twoQuoteComparison() as unknown as { performance: { series: { points?: unknown }[] } };
  delete pointless.performance.series[0]!.points;
  assert.throws(() => summarizeComparison(bad(pointless)), /performance series must be the output/u);
});

test("the summary changes nothing and shares no references", () => {
  const comparison = compareSeries([
    { id: "old", candles: series([[60, 1], [120, 2]], SOL, 9), baseDecimals: 6 },
    { id: "new", candles: series([[120, 3]], SOL, 9), baseDecimals: 6 },
  ], { basisTime: 60 });
  const before = structuredClone(comparison);
  const first = summarizeComparison(comparison);
  assert.deepEqual(comparison, before);
  assert.deepEqual(summarizeComparison(comparison), first);
  first.basis = { status: "unavailable", reason: "no-history" };
  first.availableSeriesIds.push("ghost");
  first.unavailableSeries[0]!.historyStart = 0;
  first.sharedRawAxis!.quoteMint = USDC;
  assert.deepEqual(comparison, before);
  assert.deepEqual(summarizeComparison(comparison).unavailableSeries, [
    { id: "new", reason: "history-starts-after-basis", historyStart: 120, startsAfterBasisBy: 60 },
  ]);
});
