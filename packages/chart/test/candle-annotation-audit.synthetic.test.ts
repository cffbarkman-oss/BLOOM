import assert from "node:assert/strict";
import { test } from "node:test";
import type { Annotation } from "../src/annotations.js";
import type { BarIdentityInput } from "../src/bar-identity.js";
import {
  summarizeChartCandleAnnotations,
  type ChartCandleAnnotationInput,
  type ChartCandleSource,
} from "../src/candle-annotation-audit.js";
import { buildCandles, type Candle, type Trade } from "../src/candles.js";

// Synthetic inputs only: every mint, trade, wallet and note below is made up. Nothing reads a chain.

const ASSET = "BarkTestAsset1111111111111111111111111111";
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const IDENTITY: BarIdentityInput = {
  asset: ASSET,
  venue: "pumpswap",
  quoteMint: SOL,
  quoteDecimals: 9,
  interval: "1m",
  dataVersion: "trades@3",
};

function trade(timestamp: number, price: number, quoteMint = SOL, quoteDecimals = 9): Trade {
  return { timestamp, price, baseSize: 10n, quoteSize: 100n, quoteMint, quoteDecimals };
}

/** One-minute candles from [unix seconds, price] pairs. */
function bars(prices: [number, number][], quoteMint = SOL, quoteDecimals = 9): Candle[] {
  return buildCandles(prices.map(([time, price]) => trade(time, price, quoteMint, quoteDecimals)), "1m");
}

function source(id: string, candles: Candle[], identity: BarIdentityInput = IDENTITY): ChartCandleSource {
  return { id, identity, candles };
}

function note(id: string, time: number): Annotation {
  return { id, time, kind: "note", audience: "public", label: "synthetic note" };
}

function ownFill(id: string, time: number, ownerId: string): Annotation {
  return { id, time, kind: "own-fill", audience: "private", label: "synthetic fill", ownerId, amount: 5n };
}

function input(overrides: Partial<ChartCandleAnnotationInput> = {}): ChartCandleAnnotationInput {
  return {
    identity: IDENTITY,
    sources: [source("live", bars([[60, 1], [120, 2]]))],
    annotations: [],
    request: { audience: "public" },
    ...overrides,
  };
}

test("an empty candle series merges with no bars", () => {
  const summary = summarizeChartCandleAnnotations(input({
    sources: [source("backfill", [])],
    annotations: [note("n1", 75)],
  }));
  assert.deepEqual(summary.series, { status: "merged", bars: [], first: null, last: null, overlapTimes: [] });
  assert.deepEqual(summary.sources, [{ id: "backfill", bars: 0, status: "matched" }]);
  assert.deepEqual(summary.annotations, {
    status: "available",
    audience: "public",
    count: 1,
    privateActivityCount: 0,
    placements: [{ id: "n1", kind: "note", audience: "public", time: 75, bucket: 60, placement: "outside" }],
    placementCounts: { observed: 0, missing: 0, outside: 1 },
  });
  assert.equal(summary.complete, true);
  assert.equal(summary.identity.status, "available");
});

test("no sources at all is an empty merged series", () => {
  const summary = summarizeChartCandleAnnotations(input({ sources: [] }));
  assert.deepEqual(summary.sources, []);
  assert.deepEqual(summary.series, { status: "merged", bars: [], first: null, last: null, overlapTimes: [] });
  assert.equal(summary.complete, true);
});

test("complementary sources merge and the overlap bucket is reported", () => {
  const summary = summarizeChartCandleAnnotations(input({
    sources: [source("backfill", bars([[60, 1], [130, 4]])), source("live", bars([[150, 2], [180, 3]]))],
  }));
  assert.equal(summary.series.status, "merged");
  if (summary.series.status !== "merged") return;
  assert.deepEqual(summary.series.bars.map((bar) => bar.time), [60, 120, 180]);
  assert.deepEqual(summary.series.overlapTimes, [120]);
  assert.equal(summary.series.first, 60);
  assert.equal(summary.series.last, 180);
  const overlap = summary.series.bars[1]!;
  // The earlier source keeps the open and the later one sets the close; volume is summed.
  assert.equal(overlap.open, 4);
  assert.equal(overlap.close, 2);
  assert.equal(overlap.volumeBase, 20n);
  assert.equal(overlap.volumeQuote, 200n);
  assert.equal(overlap.trades, 2);
  assert.deepEqual(summary.sources.map((report) => report.status), ["matched", "matched"]);
});

test("a mismatched source identity refuses the whole series", () => {
  const other = { ...IDENTITY, venue: "raydium-launchlab", dataVersion: "trades@4" };
  const summary = summarizeChartCandleAnnotations(input({
    sources: [source("good", bars([[60, 1]])), source("other", bars([[120, 2]]), other)],
    annotations: [note("n1", 60)],
  }));
  assert.deepEqual(summary.sources, [
    { id: "good", bars: 1, status: "matched" },
    { id: "other", bars: 1, status: "identity-mismatch", fields: ["venue", "dataVersion"] },
  ]);
  assert.deepEqual(summary.series, { status: "refused", reason: "source-refused" });
  assert.equal(summary.annotations.status, "available");
  if (summary.annotations.status !== "available") return;
  assert.equal(summary.annotations.placements, null);
  assert.equal(summary.annotations.placementCounts, null);
  assert.equal(summary.complete, false);
});

test("a source with a missing identity part is unavailable", () => {
  const partial = { ...IDENTITY, quoteDecimals: null, dataVersion: undefined };
  const summary = summarizeChartCandleAnnotations(input({ sources: [source("legacy", bars([[60, 1]]), partial)] }));
  assert.deepEqual(summary.sources, [
    { id: "legacy", bars: 1, status: "identity-unavailable", missing: ["quoteDecimals", "dataVersion"] },
  ]);
  assert.deepEqual(summary.series, { status: "refused", reason: "source-refused" });
  assert.equal(summary.complete, false);
});

test("an unavailable chart identity leaves sources unchecked", () => {
  const summary = summarizeChartCandleAnnotations(input({
    identity: { ...IDENTITY, venue: null },
    sources: [source("live", bars([[60, 1]])), source("legacy", bars([[120, 1]]), { ...IDENTITY, interval: null })],
  }));
  assert.deepEqual(summary.identity, { status: "unavailable", missing: ["venue"] });
  assert.deepEqual(summary.sources, [
    { id: "live", bars: 1, status: "unchecked" },
    { id: "legacy", bars: 1, status: "identity-unavailable", missing: ["interval"] },
  ]);
  assert.deepEqual(summary.series, { status: "refused", reason: "chart-identity-unavailable" });
  assert.equal(summary.complete, false);
});

test("bars that contradict a matching identity are listed by time", () => {
  const fiveMinute = { ...IDENTITY, interval: "5m" as const };
  const summary = summarizeChartCandleAnnotations(input({
    identity: fiveMinute,
    sources: [
      source("grid", bars([[0, 1], [300, 1], [420, 1]]), fiveMinute),
      source("usdc", bars([[600, 1]], USDC, 6), fiveMinute),
    ],
  }));
  assert.deepEqual(summary.sources, [
    { id: "grid", bars: 3, status: "bar-mismatch", times: [420] },
    { id: "usdc", bars: 1, status: "bar-mismatch", times: [600] },
  ]);
  assert.deepEqual(summary.series, { status: "refused", reason: "source-refused" });
});

test("a public audience never sees private activity, nor its trace", () => {
  const publicOnly = [note("n1", 60), note("n2", 125)];
  const mixed = [ownFill("f1", 61, "wallet-a"), ...publicOnly, ownFill("f2", 130, "wallet-b")];
  const withPrivate = summarizeChartCandleAnnotations(input({ annotations: mixed }));
  const without = summarizeChartCandleAnnotations(input({ annotations: publicOnly }));
  // Privacy-safe: no part of the summary reveals that private rows existed in the source.
  assert.deepEqual(withPrivate, without);
  assert.equal(withPrivate.annotations.status, "available");
  if (withPrivate.annotations.status !== "available") return;
  assert.equal(withPrivate.annotations.audience, "public");
  assert.equal(withPrivate.annotations.count, 2);
  assert.equal(withPrivate.annotations.privateActivityCount, 0);
  assert.deepEqual(withPrivate.annotations.placements?.map((entry) => entry.id), ["n1", "n2"]);
  assert.equal(withPrivate.annotations.placements?.some((entry) => entry.kind === "own-fill"), false);
});

test("a private audience sees only its own activity", () => {
  const summary = summarizeChartCandleAnnotations(input({
    annotations: [ownFill("theirs", 61, "wallet-b"), ownFill("mine", 125, "wallet-a"), note("n1", 60)],
    request: { audience: "private", viewerId: "wallet-a" },
  }));
  assert.equal(summary.annotations.status, "available");
  if (summary.annotations.status !== "available") return;
  assert.equal(summary.annotations.audience, "private");
  assert.equal(summary.annotations.count, 2);
  assert.equal(summary.annotations.privateActivityCount, 1);
  assert.deepEqual(summary.annotations.placements, [
    { id: "n1", kind: "note", audience: "public", time: 60, bucket: 60, placement: "observed" },
    { id: "mine", kind: "own-fill", audience: "private", time: 125, bucket: 120, placement: "observed" },
  ]);
});

test("private activity labelled public refuses the annotation set", () => {
  const leaked: Annotation = { ...ownFill("f1", 61, "wallet-a"), audience: "public" };
  const summary = summarizeChartCandleAnnotations(input({ annotations: [note("n1", 60), leaked] }));
  assert.equal(summary.annotations.status, "unavailable");
  if (summary.annotations.status !== "unavailable") return;
  assert.equal(summary.annotations.reason, "contradictory-audience");
  assert.match(summary.annotations.detail, /f1 is private trading activity labelled public/);
  assert.equal(summary.series.status, "merged");
  assert.equal(summary.complete, false);
});

test("an unreadable annotation source is unavailable, not empty", () => {
  for (const missing of [null, undefined]) {
    const summary = summarizeChartCandleAnnotations(input({ annotations: missing }));
    assert.deepEqual(summary.annotations, {
      status: "unavailable",
      reason: "source-unavailable",
      detail: "annotation source could not be read",
    });
    assert.equal(summary.complete, false);
  }
});

test("a private request without a viewer is refused", () => {
  const request = { audience: "private", viewerId: "" } as const;
  const summary = summarizeChartCandleAnnotations(input({ annotations: [note("n1", 60)], request }));
  assert.equal(summary.annotations.status, "unavailable");
  if (summary.annotations.status !== "unavailable") return;
  assert.equal(summary.annotations.reason, "viewer-required");
});

test("annotations land on observed, missing or outside buckets", () => {
  const summary = summarizeChartCandleAnnotations(input({
    sources: [source("live", bars([[60, 1], [180, 2], [240, 3]]))],
    annotations: [note("before", 30), note("on", 65), note("gap", 179), note("edge", 299), note("after", 300)],
  }));
  assert.equal(summary.annotations.status, "available");
  if (summary.annotations.status !== "available") return;
  assert.deepEqual(
    summary.annotations.placements?.map((entry) => [entry.id, entry.bucket, entry.placement]),
    [["before", 0, "outside"], ["on", 60, "observed"], ["gap", 120, "missing"], ["edge", 240, "observed"], ["after", 300, "outside"]],
  );
  assert.deepEqual(summary.annotations.placementCounts, { observed: 2, missing: 1, outside: 2 });
});

test("invalid sources and identities throw", () => {
  assert.throws(
    () => summarizeChartCandleAnnotations(input({ sources: [source("a", []), source("a", [])] })),
    /candle source id a appears twice/,
  );
  assert.throws(() => summarizeChartCandleAnnotations(input({ sources: [source("", [])] })), /non-empty id/);
  const broken = bars([[60, 1]]);
  broken[0]!.high = 0.5;
  assert.throws(() => summarizeChartCandleAnnotations(input({ sources: [source("x", broken)] })), /high is below its low/);
  assert.throws(
    () => summarizeChartCandleAnnotations(input({ identity: { ...IDENTITY, asset: "not-a-mint" } })),
    /asset must be a base58 mint/,
  );
  assert.throws(() => summarizeChartCandleAnnotations(null as unknown as ChartCandleAnnotationInput), /must be an object/);
});

test("inputs stay unchanged and the result holds copies", () => {
  const candles = bars([[60, 1], [120, 2]]);
  const before = structuredClone(candles);
  const annotations = [note("n1", 60)];
  const summary = summarizeChartCandleAnnotations(input({ sources: [source("live", candles)], annotations }));
  assert.equal(summary.series.status, "merged");
  if (summary.series.status !== "merged") return;
  assert.notEqual(summary.series.bars[0], candles[0]);
  summary.series.bars[0]!.close = 99;
  assert.deepEqual(candles, before);
  assert.deepEqual(annotations, [note("n1", 60)]);
  assert.deepEqual(summarizeChartCandleAnnotations(input()), summarizeChartCandleAnnotations(input()));
});
