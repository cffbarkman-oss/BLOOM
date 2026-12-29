import assert from "node:assert/strict";
import { test } from "node:test";
import {
  advanceBarStream,
  barClosureAt,
  barsAsOf,
  openBarStream,
  streamBars,
  streamTrade,
  studyAsOf,
  UPDATE_POLICIES,
  type AsOfStudyPoint,
  type BarStream,
  type ClosureStudySpec,
  type UpdatePolicy,
} from "../src/bar-closure.js";
import { bucketStart, buildCandles, INTERVAL_SECONDS, type Candle, type Interval, type Trade } from "../src/candles.js";
import {
  ema,
  EMA_FORMULA,
  MAX_STUDY_SAMPLES,
  samplesFromCandles,
  sma,
  SMA_FORMULA,
  type EmaSpec,
  type SmaSpec,
  type StudyPoint,
} from "../src/studies.js";
import { rsi, RSI_FORMULA, type RsiPoint, type RsiSpec } from "../src/study-rsi.js";
import { bollinger, BOLLINGER_FORMULA, type BollingerSpec } from "../src/study-bollinger.js";

// Synthetic fixtures only: the wrapped-SOL quote mint, made-up prices and a seeded generator. No network.
const WSOL = "So11111111111111111111111111111111111111112";
const OTHER_QUOTE = "BarkToken1111111111111111111111111111111111";

function trade(timestamp: number, price: number, base = 10n, quote = 100n): Trade {
  return { timestamp, price, baseSize: base, quoteSize: quote, quoteMint: WSOL, quoteDecimals: 9 };
}

const SMA5: SmaSpec = { formula: SMA_FORMULA, period: 5, source: "close", significantDigits: 12 };
const EMA4: EmaSpec = { formula: EMA_FORMULA, period: 4, source: "close", seed: "sma", significantDigits: 12 };
const EMA6_HIGH: EmaSpec = { formula: EMA_FORMULA, period: 6, source: "high", seed: "first", significantDigits: 15 };
const RSI3: RsiSpec = { formula: RSI_FORMULA, period: 3, source: "close", significantDigits: 10 };
const BB5_LOW: BollingerSpec = {
  formula: BOLLINGER_FORMULA,
  period: 5,
  source: "low",
  deviation: "population",
  k: { numerator: 2, denominator: 1 },
  significantDigits: 12,
};
const STUDIES: readonly ClosureStudySpec[] = [SMA5, EMA4, EMA6_HIGH, RSI3, BB5_LOW];

type BatchPoint = StudyPoint | RsiPoint;

/** The batch reference: the study modules' own entry points over `samplesFromCandles`, buckets from..to. */
function batchLines(candles: Candle[], spec: ClosureStudySpec, from: number, to: number): Record<string, BatchPoint[]> {
  const samples = samplesFromCandles(candles, "1m", spec.source, from, to);
  switch (spec.formula) {
    case SMA_FORMULA:
      return { value: sma(samples, spec).points };
    case EMA_FORMULA:
      return { value: ema(samples, spec).points };
    case RSI_FORMULA:
      return { value: rsi(samples, spec).points };
    case BOLLINGER_FORMULA: {
      const bands = bollinger(samples, spec);
      return { middle: bands.middle, upper: bands.upper, lower: bands.lower };
    }
  }
}

function closedPoint(point: BatchPoint): AsOfStudyPoint {
  return { ...point, bar: "closed" };
}

const WITHHELD = (time: number): AsOfStudyPoint => ({ time, bar: "forming", status: "unavailable", reason: "forming" });

/** Ten closed 1m bars at 600..1140 with known closes. One forming bar at 1200. */
function tenClosedAndForming(formingPrice: number): Trade[] {
  const closes = [1.0, 1.1, 1.05, 1.2, 1.3, 1.25, 1.4, 1.35, 1.5, 1.45];
  const trades = closes.flatMap((close, index) => [
    trade(600 + index * 60 + 5, close * 0.98),
    trade(600 + index * 60 + 50, close),
  ]);
  trades.push(trade(1_210, formingPrice));
  return trades;
}

test("a bar is forming exactly when time + interval > asOf", () => {
  for (const [interval, size] of Object.entries(INTERVAL_SECONDS) as [Interval, number][]) {
    const time = 7 * size;
    assert.equal(barClosureAt(time, interval, time), "forming", interval);
    assert.equal(barClosureAt(time, interval, time + size - 1), "forming", interval);
    assert.equal(barClosureAt(time, interval, time + size), "closed", interval);
    assert.equal(barClosureAt(time, interval, time + 10 * size), "closed", interval);
  }
  // Every second around one 1m bar: forming exactly when time + interval > asOf.
  for (let asOf = 120; asOf < 300; asOf += 1) {
    assert.equal(barClosureAt(120, "1m", asOf), 120 + 60 > asOf ? "forming" : "closed", String(asOf));
  }
  // Near the safe integer limit time + interval is inexact. The rule still holds.
  const lastDay = bucketStart(Number.MAX_SAFE_INTEGER, "1d");
  assert.ok(lastDay + 86_400 > Number.MAX_SAFE_INTEGER);
  assert.equal(barClosureAt(lastDay, "1d", Number.MAX_SAFE_INTEGER), "forming");
  assert.equal(barClosureAt(lastDay - 86_400, "1d", lastDay), "closed");
  assert.equal(barClosureAt(lastDay - 86_400, "1d", lastDay - 1), "forming");
});

test("an as-of time before a bar's start is refused, never read as forming", () => {
  assert.throws(() => barClosureAt(120, "1m", 119), /as-of time 119 is before the bar that starts at 120/);
  assert.throws(() => barClosureAt(120, "1m", 0), /before the bar that starts at 120/);
  const candles = buildCandles([trade(70, 1), trade(130, 2), trade(190, 3)], "1m");
  assert.throws(() => barsAsOf(candles, "1m", 179), /as-of time 179 is before the bar that starts at 180/);
  assert.throws(() => studyAsOf(candles, "1m", SMA5, 60, 179, "close_only"), /before the bar that starts at 180/);
  assert.throws(() => studyAsOf(candles, "1m", SMA5, 60, 179, "intrabar"), /before the bar that starts at 180/);
  // A bar exists from its own start onwards.
  assert.equal(barsAsOf(candles, "1m", 180).forming?.time, 180);
});

test("bad as-of times, bar times and intervals are refused", () => {
  for (const asOf of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, "180"]) {
    assert.throws(() => barClosureAt(120, "1m", asOf as number), /as-of time must be a safe nonnegative integer/);
    assert.throws(() => barsAsOf([], "1m", asOf as number), /as-of time must be a safe nonnegative integer/);
    assert.throws(() => openBarStream("1m", asOf as number), /as-of time must be a safe nonnegative integer/);
  }
  for (const time of [-60, 1.5, 2 ** 53]) {
    assert.throws(() => barClosureAt(time, "1m", 180), /bar time must be a safe nonnegative integer/);
  }
  assert.throws(() => barClosureAt(90, "1m", 180), /bar at 90 is not aligned to the 1m interval/);
  assert.throws(() => barClosureAt(120, "2m" as Interval, 180), /unsupported candle interval/);
  assert.throws(() => barsAsOf([], "2m" as Interval, 180), /unsupported candle interval/);
  assert.throws(() => barsAsOf(null as unknown as Candle[], "1m", 180), /candles must be an array/);
  // 1m candles read as 5m bars do not line up with the buckets: refused, not guessed.
  const candles = buildCandles([trade(60, 1), trade(130, 2)], "1m");
  assert.throws(() => barsAsOf(candles, "5m", 600), /bar at 60 is not aligned to the 5m interval/);
  // An invalid series is refused by assertCandles before any split.
  const unordered = [...buildCandles([trade(130, 2)], "1m"), ...buildCandles([trade(70, 1)], "1m")];
  assert.throws(() => barsAsOf(unordered, "1m", 600), /strictly increasing/);
});

test("barsAsOf splits the closed bars from the one forming bar", () => {
  const candles = buildCandles([trade(65, 1), trade(130, 2), trade(170, 2.5), trade(245, 3)], "1m");
  const at250 = barsAsOf(candles, "1m", 250);
  assert.deepEqual(at250.closed.map((bar) => bar.time), [60, 120]);
  assert.equal(at250.forming?.time, 240);
  assert.equal(at250.formingTime, 240);
  assert.deepEqual(barsAsOf(candles, "1m", 299), { ...at250, asOf: 299 });

  // The bar closes when its bucket ends. The new forming bucket has no bar yet.
  const at300 = barsAsOf(candles, "1m", 300);
  assert.deepEqual(at300.closed.map((bar) => bar.time), [60, 120, 240]);
  assert.equal(at300.forming, null);
  assert.equal(at300.formingTime, 300);
  assert.deepEqual(barsAsOf([], "1m", 300), { interval: "1m", asOf: 300, formingTime: 300, closed: [], forming: null });

  // Results are copies: editing them leaves the input alone.
  at250.closed[0]!.close = 999;
  at250.forming!.close = 999;
  assert.equal(candles[0]!.close, 1);
  assert.equal(candles[2]!.close, 3);
});

test("close_only gives every study no value on a forming bar", () => {
  const candles = buildCandles(tenClosedAndForming(1.6), "1m");
  for (const spec of STUDIES) {
    const result = studyAsOf(candles, "1m", spec, 600, 1_230, "close_only");
    assert.equal(result.formingTime, 1_200);
    assert.equal(result.policy, "close_only");
    const batch = batchLines(candles.slice(0, 10), spec, 600, 1_140);
    assert.deepEqual(result.lines.map((line) => line.name), Object.keys(batch));
    for (const line of result.lines) {
      assert.equal(line.points.length, 11);
      assert.deepEqual(line.points.at(-1), WITHHELD(1_200), spec.formula + " " + line.name);
      assert.deepEqual(line.points.slice(0, -1), batch[line.name]!.map(closedPoint), spec.formula + " " + line.name);
      assert.ok(line.points.some((point) => point.status === "available"), spec.formula + " has values");
    }
  }
});

test("under close_only the forming bar cannot move any point", () => {
  // Same closed bars, wildly different forming bars: no look-ahead means identical results.
  const calm = buildCandles(tenClosedAndForming(1.46), "1m");
  const wild = buildCandles([...tenClosedAndForming(1_460), trade(1_215, 0.000_1)], "1m");
  for (const spec of STUDIES) {
    assert.deepEqual(
      studyAsOf(wild, "1m", spec, 600, 1_259, "close_only"),
      studyAsOf(calm, "1m", spec, 600, 1_259, "close_only"),
      spec.formula,
    );
    // Intrabar may see the forming bar, and here it does.
    const calmLast = studyAsOf(calm, "1m", spec, 600, 1_259, "intrabar").lines[0]!.points.at(-1);
    const wildLast = studyAsOf(wild, "1m", spec, 600, 1_259, "intrabar").lines[0]!.points.at(-1);
    assert.notDeepEqual(wildLast, calmLast, spec.formula);
  }
});

test("replaying history: close_only needs no trade filter, the forming bar does", () => {
  // The whole history is known. The replay clock stands inside the bucket at 1200.
  const history = [...tenClosedAndForming(1.6), trade(1_250, 3), trade(1_255, 0.5)];
  const asOf = 1_230;
  const unfiltered = buildCandles(history, "1m");
  const filtered = buildCandles(history.filter((entry) => entry.timestamp <= asOf), "1m");
  let stream = openBarStream("1m", 0);
  for (const entry of history.filter((item) => item.timestamp <= asOf)) {
    stream = streamTrade(advanceBarStream(stream, entry.timestamp), entry);
  }
  stream = advanceBarStream(stream, asOf);
  assert.deepEqual(barsAsOf(streamBars(stream), "1m", asOf), barsAsOf(filtered, "1m", asOf));
  // Unfiltered candles carry trades from after the clock into the forming bar; a candle cannot reveal that.
  assert.equal(barsAsOf(unfiltered, "1m", asOf).forming?.close, 0.5);
  assert.equal(barsAsOf(filtered, "1m", asOf).forming?.close, 1.6);
  for (const spec of STUDIES) {
    assert.deepEqual(
      studyAsOf(unfiltered, "1m", spec, 600, asOf, "close_only"),
      studyAsOf(streamBars(stream), "1m", spec, 600, asOf, "close_only"),
      spec.formula,
    );
  }
});

test("intrabar marks the forming value provisional and leaves closed points alone", () => {
  const candles = buildCandles(tenClosedAndForming(1.6), "1m");
  for (const spec of STUDIES) {
    const closeOnly = studyAsOf(candles, "1m", spec, 600, 1_230, "close_only");
    const intrabar = studyAsOf(candles, "1m", spec, 600, 1_230, "intrabar");
    const withForming = batchLines(candles, spec, 600, 1_200);
    for (const [index, line] of intrabar.lines.entries()) {
      assert.deepEqual(line.points.slice(0, -1), closeOnly.lines[index]!.points.slice(0, -1), spec.formula);
      const expected = withForming[line.name]!.at(-1)!;
      assert.equal(expected.status, "available", spec.formula);
      assert.deepEqual(line.points.at(-1), { ...expected, bar: "forming" }, spec.formula + " " + line.name);
    }
  }
  // No trade in the forming bucket yet: nothing to be provisional about.
  const empty = studyAsOf(candles.slice(0, 10), "1m", SMA5, 600, 1_230, "intrabar");
  assert.deepEqual(empty.lines[0]!.points.at(-1), WITHHELD(1_200));
  // A forming bar still in warm-up keeps the study's own reason, marked forming.
  const early = studyAsOf(candles.slice(0, 2), "1m", SMA5, 600, 660, "intrabar");
  assert.deepEqual(early.lines[0]!.points, [
    { time: 600, bar: "closed", status: "unavailable", reason: "warm-up" },
    { time: 660, bar: "forming", status: "unavailable", reason: "warm-up" },
  ]);
});

test("closed buckets without a bar stay unknown inputs, never zero", () => {
  // Bars at 600, 660, 720, nothing at 780 or 840, forming bar at 900.
  const candles = buildCandles([trade(600, 2), trade(660, 4), trade(720, 6), trade(905, 8)], "1m");
  const result = studyAsOf(candles, "1m", { ...SMA5, period: 2 }, 600, 910, "close_only");
  assert.deepEqual(result.lines[0]!.points, [
    { time: 600, bar: "closed", status: "unavailable", reason: "warm-up" },
    { time: 660, bar: "closed", status: "available", value: 3 },
    { time: 720, bar: "closed", status: "available", value: 5 },
    { time: 780, bar: "closed", status: "unavailable", reason: "unknown-input" },
    { time: 840, bar: "closed", status: "unavailable", reason: "unknown-input" },
    WITHHELD(900),
  ]);
});

test("study windows, policies and specs are checked", () => {
  const candles = buildCandles(tenClosedAndForming(1.6), "1m");
  assert.throws(() => studyAsOf(candles, "1m", SMA5, 1_260, 1_230, "close_only"),
    /must start at or before the forming bucket 1200/);
  for (const from of [630, -60, 1.5, Number.NaN]) {
    assert.throws(() => studyAsOf(candles, "1m", SMA5, from, 1_230, "close_only"), /window start must be a bucket start/);
  }
  // The window limit counts the forming bucket.
  const late = buildCandles([trade(600_010, 1.5)], "1m");
  const longest = 600_000 - (MAX_STUDY_SAMPLES - 1) * 60;
  assert.equal(longest, 60);
  assert.equal(studyAsOf(late, "1m", SMA5, longest, 600_030, "close_only").lines[0]!.points.length, MAX_STUDY_SAMPLES);
  assert.throws(() => studyAsOf(late, "1m", SMA5, longest - 60, 600_030, "close_only"),
    /at most 10000 buckets, the forming bucket included/);
  // A window that is only the forming bucket has one point per line.
  const only = studyAsOf(candles, "1m", BB5_LOW, 1_200, 1_230, "close_only");
  assert.deepEqual(only.lines.map((line) => line.points), [[WITHHELD(1_200)], [WITHHELD(1_200)], [WITHHELD(1_200)]]);

  assert.deepEqual(UPDATE_POLICIES, ["close_only", "intrabar"]);
  assert.ok(Object.isFrozen(UPDATE_POLICIES));
  for (const policy of ["tick", "CLOSE_ONLY", undefined]) {
    assert.throws(() => studyAsOf(candles, "1m", SMA5, 600, 1_230, policy as UpdatePolicy), /update policy must be one of/);
  }
  assert.throws(() => studyAsOf(candles, "1m", null as unknown as SmaSpec, 600, 1_230, "close_only"),
    /study spec must be an object/);
  assert.throws(() => studyAsOf(candles, "1m", { ...SMA5, formula: "wma@1" } as unknown as SmaSpec, 600, 1_230, "close_only"),
    /study formula must be one of sma@1, ema@1, rsi@1, bb@1/);
  // Each study module still validates its own spec.
  assert.throws(() => studyAsOf(candles, "1m", { ...SMA5, period: 0 }, 600, 1_230, "close_only"), /study period/);
  assert.throws(() => studyAsOf(candles, "1m", { ...RSI3, period: 1 }, 600, 1_230, "close_only"), /rsi period/);
  assert.throws(() => studyAsOf(candles, "1m", { ...BB5_LOW, deviation: "sample" } as unknown as BollingerSpec, 600,
    1_230, "intrabar"), /bollinger deviation/);
  assert.throws(() => studyAsOf(candles, "1m", { ...SMA5, source: "volume" } as unknown as SmaSpec, 600, 1_230,
    "close_only"), /study source must be one of/);
  // The spec is echoed back as validated by its own module.
  assert.deepEqual(studyAsOf(candles, "1m", EMA4, 600, 1_230, "close_only").spec, EMA4);
});

test("a stream builds the bar buildCandles builds from out-of-order trades", () => {
  const arrivals = [trade(130, 2.0), trade(121, 1.0), trade(130, 3.0), trade(121, 5.0), trade(175, 0.5), trade(150, 2.2)];
  let stream = openBarStream("1m", 179);
  for (const next of arrivals) stream = streamTrade(stream, next);
  const expected = buildCandles(arrivals, "1m");
  assert.deepEqual(streamBars(stream), expected);
  // Open is the earliest trade, close the latest. Ties go by arrival.
  assert.equal(stream.forming?.bar.open, 1.0);
  assert.equal(stream.forming?.bar.close, 0.5);
  assert.equal(stream.forming?.openAt, 121);
  assert.equal(stream.forming?.closeAt, 175);
  assert.equal(stream.forming?.bar.volumeBase, 60n);

  // Equal-time trades: the close follows arrival order exactly as in buildCandles.
  const ties = [trade(200, 1.5), trade(200, 1.7), trade(200, 1.6)];
  let tied = openBarStream("1m", 200);
  for (const next of ties) tied = streamTrade(tied, next);
  assert.deepEqual(streamBars(tied), buildCandles(ties, "1m"));
  assert.equal(tied.forming?.bar.close, 1.6);

  // Quote fields follow the open trade; an absent precision and null compare equal, as in buildCandles.
  const quiet: Trade = { timestamp: 250, price: 1, baseSize: 1n, quoteSize: 1n, quoteMint: WSOL };
  const early: Trade = { timestamp: 245, price: 2, baseSize: 1n, quoteSize: 1n, quoteMint: WSOL, quoteDecimals: null };
  const quotes = streamTrade(streamTrade(openBarStream("1m", 259), quiet), early);
  assert.deepEqual(streamBars(quotes), buildCandles([quiet, early], "1m"));
  assert.equal(Object.hasOwn(streamBars(quotes)[0]!, "quoteDecimals"), true);
});

test("a stream refuses future, late and mixed-quote trades and stays usable", () => {
  const start = streamTrade(openBarStream("1m", 179), trade(150, 2));
  const before = streamBars(start);
  assert.throws(() => streamTrade(start, trade(180, 2)), /trade at 180 is after the as-of time 179; advance the stream first/);
  assert.throws(() => streamTrade(start, trade(179.5, 2)), /after the as-of time 179/);
  assert.throws(() => streamTrade(start, { ...trade(160, 2), quoteMint: OTHER_QUOTE }), /different quote mints/);
  assert.throws(() => streamTrade(start, { ...trade(160, 2), quoteDecimals: 6 }), /different quote mints or precisions/);
  // A malformed trade fails exactly as buildCandles fails on it.
  assert.throws(() => streamTrade(start, trade(160, 0)), /trade price must be a positive finite number/);
  assert.throws(() => streamTrade(start, { ...trade(160, 2), baseSize: -1n }), /trade sizes must be nonnegative bigints/);
  assert.throws(() => streamTrade(start, null as unknown as Trade), /trade must be an object/);
  assert.throws(() => streamTrade(null as unknown as BarStream, trade(160, 2)), /must come from openBarStream/);
  assert.deepEqual(streamBars(start), before);

  // Once the bucket has ended its bar is final: a late trade for it is refused, not merged.
  const next = advanceBarStream(start, 185);
  assert.throws(() => streamTrade(next, trade(179, 9)), /late trade at 179: its bar closed at 180; rebuild from the batch path/);
  assert.throws(() => streamTrade(next, trade(0, 9)), /late trade at 0/);
  assert.deepEqual(streamBars(streamTrade(next, trade(180, 3))), buildCandles([trade(150, 2), trade(180, 3)], "1m"));

  // The clock never runs backwards; the same time is a no-op.
  assert.throws(() => advanceBarStream(next, 184), /as-of time cannot move backwards: 184 is before 185/);
  assert.deepEqual(advanceBarStream(next, 185), next);
  assert.throws(() => advanceBarStream(next, 185.5), /as-of time must be a safe nonnegative integer/);
});

test("a stream is a frozen value that later steps never change", () => {
  const first = streamTrade(openBarStream("1m", 130), trade(125, 2));
  const second = streamTrade(first, trade(126, 3));
  const third = advanceBarStream(second, 200);
  assert.equal(first.forming?.bar.close, 2);
  assert.equal(second.forming?.bar.close, 3);
  assert.deepEqual(third.closed.map((bar) => bar.close), [3]);
  for (const value of [first, second, third, third.closed, third.closed[0], second.forming, second.forming?.bar, first.quote]) {
    assert.ok(Object.isFrozen(value));
  }
  assert.throws(() => {
    (third as { asOf: number }).asOf = 0;
  }, TypeError);
  assert.throws(() => (third.closed as Candle[]).push(third.closed[0]!), TypeError);
  // streamBars hands out copies the caller may edit.
  const copies = streamBars(third);
  copies[0]!.close = 99;
  assert.equal(third.closed[0]!.close, 3);
});

test("advancing the clock closes the forming bar and invents no bar for empty buckets", () => {
  let stream = streamTrade(openBarStream("1m", 120), trade(120, 2));
  stream = advanceBarStream(stream, 179);
  assert.equal(stream.forming?.bar.time, 120);
  assert.equal(stream.closed.length, 0);
  stream = advanceBarStream(stream, 180);
  assert.equal(stream.forming, null);
  assert.deepEqual(stream.closed.map((bar) => bar.time), [120]);
  assert.deepEqual(barsAsOf(streamBars(stream), "1m", stream.asOf).formingTime, 180);
  stream = advanceBarStream(stream, 500);
  assert.deepEqual(stream.closed.map((bar) => bar.time), [120]);
  const result = studyAsOf(streamBars(stream), "1m", { ...SMA5, period: 1 }, 120, stream.asOf, "intrabar");
  assert.deepEqual(result.lines[0]!.points.map((point) => point.status === "available" ? point.value : point.reason),
    [2, "unknown-input", "unknown-input", "unknown-input", "unknown-input", "unknown-input", "forming"]);
});

test("a long stream drops only bars outside every study window", () => {
  const trades = [trade(0, 1), trade(60, 2), trade(120, 3)];
  let stream = openBarStream("1m", 0);
  stream = streamTrade(stream, trades[0]!);
  stream = streamTrade(advanceBarStream(stream, 60), trades[1]!);
  stream = streamTrade(advanceBarStream(stream, 120), trades[2]!);
  // The forming bucket moves on. Now the earliest valid window starts at 60.
  const asOf = MAX_STUDY_SAMPLES * 60 + 30;
  stream = advanceBarStream(stream, asOf);
  assert.deepEqual(stream.closed.map((bar) => bar.time), [60, 120]);
  const spec = { ...SMA5, period: 1 };
  const streamed = studyAsOf(streamBars(stream), "1m", spec, 60, asOf, "close_only");
  assert.deepEqual(streamed, studyAsOf(buildCandles(trades, "1m"), "1m", spec, 60, asOf, "close_only"));
  assert.deepEqual(streamed.lines[0]!.points.slice(0, 2).map((point) => point.status === "available" && point.value), [2, 3]);
  // The dropped bar is outside every window the study accepts.
  assert.throws(() => studyAsOf(buildCandles(trades, "1m"), "1m", spec, 0, asOf, "close_only"), /at most 10000 buckets/);
  // One bucket later the bar at 60 is dropped too.
  assert.deepEqual(advanceBarStream(stream, asOf + 60).closed.map((bar) => bar.time), [120]);
});

// ---- Streaming against batch over a seeded tape ----

const TAPE_START = 6_000;
const TAPE_BUCKETS = 60;

type TapeEvent =
  | { kind: "clock"; asOf: number }
  | { kind: "trade"; trade: Trade }
  | { kind: "late"; trade: Trade }
  | { kind: "future"; trade: Trade };

/** Deterministic linear congruential generator, so the tape is the same on every run. */
function seeded(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1_664_525) + 1_013_904_223) >>> 0;
    return x / 2 ** 32;
  };
}

/**
 * A 1m tape: one to four trades per bucket in shuffled time order with repeated timestamps, a
 * bucket with no trade every 13 buckets, a flat stretch after one of those gaps (rsi "flat"), clock
 * steps inside buckets and exactly on bucket ends, and refused late and future trades mixed in.
 */
function makeTape(): TapeEvent[] {
  const random = seeded(20_261_219);
  const events: TapeEvent[] = [];
  let price = 1.25;
  let clock = TAPE_START;
  for (let bucket = 0; bucket < TAPE_BUCKETS; bucket += 1) {
    const time = TAPE_START + bucket * 60;
    if (bucket % 13 === 7) continue;
    const flat = bucket > 20 && bucket < 30;
    const stamps: number[] = [];
    const count = 1 + Math.floor(random() * 4);
    for (let index = 0; index < count; index += 1) {
      const repeat = stamps.length > 0 && random() < 0.3;
      const stamp = repeat ? stamps[Math.floor(random() * stamps.length)]! : time + Math.floor(random() * 60);
      stamps.push(stamp);
      if (!flat) price *= 1 + (random() - 0.5) * 0.1;
      const target = Math.min(time + 59, stamp + Math.floor(random() * 3));
      if (target > clock) {
        clock = target;
        events.push({ kind: "clock", asOf: clock });
      }
      if (bucket > 0 && index === 0 && random() < 0.4) {
        events.push({ kind: "late", trade: trade(time - 1 - Math.floor(random() * 90), price) });
      }
      if (random() < 0.15) events.push({ kind: "future", trade: trade(clock + 1 + Math.floor(random() * 90), price) });
      const size = BigInt(1 + Math.floor(random() * 50));
      events.push({ kind: "trade", trade: trade(stamp, flat ? 2.5 : price, size, size * 3n) });
    }
    if (random() < 0.5) {
      clock = time + 60;
      events.push({ kind: "clock", asOf: clock });
    }
  }
  events.push({ kind: "clock", asOf: TAPE_START + (TAPE_BUCKETS + 2) * 60 + 17 });
  return events;
}

interface Replay {
  /** First closed point seen per `study|line|time`; later sightings must be identical. */
  closed: Record<string, AsOfStudyPoint>;
  /** First and last intrabar value seen per key while the bar was forming. */
  firstProvisional: Record<string, AsOfStudyPoint>;
  lastProvisional: Record<string, AsOfStudyPoint>;
  accepted: Trade[];
  final: BarStream;
  checkedSteps: number;
  late: number;
  future: number;
}

function replayTape(): Replay {
  const replay: Replay = {
    closed: {}, firstProvisional: {}, lastProvisional: {}, accepted: [],
    final: openBarStream("1m", TAPE_START), checkedSteps: 0, late: 0, future: 0,
  };
  let stream = replay.final;
  for (const event of makeTape()) {
    if (event.kind === "late") {
      assert.throws(() => streamTrade(stream, event.trade), /late trade/);
      replay.late += 1;
      continue;
    }
    if (event.kind === "future") {
      assert.throws(() => streamTrade(stream, event.trade), /after the as-of time/);
      replay.future += 1;
      continue;
    }
    if (event.kind === "clock") {
      stream = advanceBarStream(stream, event.asOf);
    } else {
      stream = streamTrade(stream, event.trade);
      replay.accepted.push(event.trade);
    }
    const bars = streamBars(stream);
    const batchBars = buildCandles(replay.accepted, "1m");
    // The streamed bars are the batch bars of the same trades, split at the same clock.
    assert.deepEqual(barsAsOf(bars, "1m", stream.asOf), barsAsOf(batchBars, "1m", stream.asOf));
    const formingTime = bucketStart(stream.asOf, "1m");
    const hasForming = batchBars.at(-1)?.time === formingTime;

    for (const [index, spec] of STUDIES.entries()) {
      const closeOnly = studyAsOf(bars, "1m", spec, TAPE_START, stream.asOf, "close_only");
      const intrabar = studyAsOf(bars, "1m", spec, TAPE_START, stream.asOf, "intrabar");
      const provisionalBatch = hasForming ? batchLines(batchBars, spec, TAPE_START, formingTime) : undefined;
      for (const [lineIndex, line] of closeOnly.lines.entries()) {
        assert.deepEqual(line.points.at(-1), WITHHELD(formingTime));
        for (const point of line.points.slice(0, -1)) {
          const key = index + "|" + line.name + "|" + point.time;
          const seen = replay.closed[key];
          if (seen === undefined) replay.closed[key] = point;
          else assert.deepEqual(point, seen, "closed point repainted at " + key);
        }
        const other = intrabar.lines[lineIndex]!;
        assert.deepEqual(other.points.slice(0, -1), line.points.slice(0, -1));
        const provisional = other.points.at(-1)!;
        const expected = provisionalBatch?.[line.name]?.at(-1);
        assert.deepEqual(provisional, expected === undefined ? WITHHELD(formingTime) : { ...expected, bar: "forming" });
        if (expected !== undefined) {
          const key = index + "|" + line.name + "|" + formingTime;
          replay.firstProvisional[key] ??= provisional;
          replay.lastProvisional[key] = provisional;
        }
      }
    }
    replay.checkedSteps += 1;
  }
  replay.final = stream;
  return replay;
}

let replayed: Replay | undefined;
function replay(): Replay {
  replayed ??= replayTape();
  return replayed;
}

test("close_only: streaming and batch agree for sma, ema, rsi and bollinger on every closed bar", () => {
  const { closed, accepted, final, checkedSteps, late, future } = replay();
  assert.ok(checkedSteps > 150 && late > 10 && future > 10, "the tape exercises the stream");
  const lastClosed = bucketStart(final.asOf, "1m") - 60;
  const batchBars = buildCandles(accepted, "1m");
  const buckets = (lastClosed - TAPE_START) / 60 + 1;
  for (const [index, spec] of STUDIES.entries()) {
    const batch = batchLines(batchBars, spec, TAPE_START, lastClosed);
    for (const [name, points] of Object.entries(batch)) {
      assert.equal(points.length, buckets);
      for (const point of points) {
        // The value published when the bar closed is the value of the batch over the whole history.
        assert.deepEqual(closed[index + "|" + name + "|" + point.time], closedPoint(point), spec.formula + " " + name);
      }
      const available = points.filter((point) => point.status === "available").length;
      assert.ok(available >= 25, spec.formula + " " + name + " has " + available + " values");
      assert.ok(points.some((point) => point.status === "unavailable" && point.reason === "unknown-input"));
    }
  }
  // The tape reaches rsi's flat state and Bollinger's zero-width bands.
  const rsiIndex = STUDIES.indexOf(RSI3);
  assert.ok(Object.entries(closed).some(([key, point]) =>
    key.startsWith(rsiIndex + "|") && point.status === "unavailable" && point.reason === "flat"));
});

test("an intrabar value can repaint while close_only never shows one", () => {
  const { closed, firstProvisional, lastProvisional } = replay();
  // The last provisional value equals the closed one.
  assert.ok(Object.keys(lastProvisional).length > 100);
  for (const [key, point] of Object.entries(lastProvisional)) {
    assert.deepEqual({ ...point, bar: "closed" }, closed[key], key);
  }
  // Earlier in the bucket it often was not: that is the repaint close_only refuses to draw.
  const repainted = Object.entries(firstProvisional).filter(([key, point]) => {
    const final = closed[key];
    return point.status === "available" && final?.status === "available" && final.value !== point.value;
  });
  assert.ok(repainted.length >= 20, repainted.length + " provisional values changed before close");
});
