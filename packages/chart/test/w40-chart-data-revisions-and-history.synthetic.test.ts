import assert from "node:assert/strict";
import { test } from "node:test";
import {
  advanceBarStream,
  openBarStream,
  reviseClosedBars,
  reviseStudyAsOf,
  seedBarStream,
  streamBars,
  streamTrade,
  studyAsOf,
  type AsOfStudyPoint,
  type BarRevision,
  type BarStream,
  type ClosureStudySpec,
  type RevisedStudyPoint,
} from "../src/bar-closure.js";
import {
  assertCandles,
  bucketStart,
  buildCandles,
  correctTrades,
  mergeCandles,
  sameCandle,
  type Candle,
  type IdentifiedTrade,
  type Trade,
  type TradeCorrections,
} from "../src/candles.js";
import {
  applyDrawingEdit,
  DRAWING_KINDS,
  drawingsDocument,
  emptyDrawings,
  MAX_DRAWINGS,
  readDrawingsDocument,
  startHistory,
  type Drawing,
  type DrawingSet,
} from "../src/drawings.js";
import * as entry from "../src/index.js";
import {
  computeStudy,
  EMA_FORMULA,
  MAX_STUDY_SAMPLES,
  samplesFromCandles,
  SMA_FORMULA,
  type EmaSpec,
  type SmaSpec,
  type StudySample,
} from "../src/studies.js";
import { bollinger, BOLLINGER_FORMULA, type BollingerSpec } from "../src/study-bollinger.js";
import { rsi, RSI_FORMULA, type RsiSpec } from "../src/study-rsi.js";
import { renderCandlesSvg as drawUnchecked } from "../src/svg.js";

// Synthetic inputs only: every trade, bar and drawing here is made up. No network and no clock.

const WSOL = "So11111111111111111111111111111111111111112";
const OTHER_QUOTE = "BarkToken1111111111111111111111111111111111";

function trade(id: string, timestamp: number, price: number, base = 10n, quote = 100n): IdentifiedTrade {
  return { id, timestamp, price, baseSize: base, quoteSize: quote, quoteMint: WSOL, quoteDecimals: 9 };
}

function late(...trades: IdentifiedTrade[]): TradeCorrections {
  return { trades, removed: [] };
}

function dropped(...removed: string[]): TradeCorrections {
  return { trades: [], removed };
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

/** One trade per 1m bucket, starting at 600, with the given prices in order. A null price leaves the bucket empty. */
function tape(prices: readonly (number | null)[]): IdentifiedTrade[] {
  return prices.flatMap((price, index) => price === null ? [] : [trade("t" + index, 600 + index * 60 + 30, price)]);
}

/** Deterministic linear congruential generator, so each run sees the same values. */
function seeded(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1_664_525) + 1_013_904_223) >>> 0;
    return x / 2 ** 32;
  };
}

const SMA3: SmaSpec = { formula: SMA_FORMULA, period: 3, source: "close", significantDigits: 12 };
const EMA3: EmaSpec = { formula: EMA_FORMULA, period: 3, source: "close", seed: "sma", significantDigits: 12 };
const RSI3: RsiSpec = { formula: RSI_FORMULA, period: 3, source: "close", significantDigits: 12 };
const BB3: BollingerSpec = {
  formula: BOLLINGER_FORMULA,
  period: 3,
  source: "close",
  deviation: "population",
  k: { numerator: 2, denominator: 1 },
  significantDigits: 12,
};

// ---- Revised bars ----

test("a late trade returns the closed bar before and after, without its neighbours", () => {
  const history = deepFreeze(tape([1, 2, 3, 4]));
  // The bucket at 660 closed at 720. The clock stands in the bucket at 780.
  const result = reviseClosedBars(history, deepFreeze(late(trade("late", 700, 5, 7n, 70n))), "1m", 815);
  const before: Candle = {
    time: 660, open: 2, high: 2, low: 2, close: 2, volumeBase: 10n, volumeQuote: 100n,
    quoteMint: WSOL, quoteDecimals: 9, trades: 1,
  };
  const after: Candle = { ...before, high: 5, close: 5, volumeBase: 17n, volumeQuote: 170n, trades: 2 };
  assert.deepEqual(result.revised, [{ time: 660, change: "changed", before, after }]);
  assert.deepEqual([result.interval, result.asOf, result.formingTime], ["1m", 815, 780]);
  assert.deepEqual(result.before, buildCandles([...history], "1m"));
  assert.deepEqual(result.after.map((bar) => bar.close), [1, 5, 3, 4]);
  assert.deepEqual(result.trades.map((item) => item.id), ["t0", "t1", "late", "t2", "t3"]);

  // The revised bars are copies. Editing one changes no other part of the result.
  (result.revised[0]!.after as Candle).close = 99;
  assert.equal(result.after[1]!.close, 5);
});

test("a late trade inside the range still revises the bar, because its volume and count moved", () => {
  const history = [trade("a", 600, 1), trade("b", 620, 4), trade("c", 650, 2)];
  const { revised } = reviseClosedBars(history, late(trade("late", 630, 3, 5n, 50n)), "1m", 700);
  assert.equal(revised.length, 1);
  const { before, after } = revised[0]!;
  assert.deepEqual(after, { ...before, volumeBase: 35n, volumeQuote: 350n, trades: 4 });
});

test("identical copies of a known trade revise nothing, however many arrive", () => {
  const history = [trade("a", 610, 1), trade("b", 610, 2), trade("c", 670, 3)];
  const copy = (index: number): IdentifiedTrade => ({ ...history[index]! });
  const cases: [string, TradeCorrections][] = [
    ["no correction", late()],
    ["one copy", late(copy(0))],
    ["every trade twice", late(copy(0), copy(1), copy(2), copy(2), copy(1), copy(0))],
    // The copy keeps its place. With "a" behind "b", the close would be 1, not 2.
    ["dropped and included again", { trades: [copy(0)], removed: ["a"] }],
  ];
  for (const [label, corrections] of cases) {
    const result = reviseClosedBars(history, corrections, "1m", 800);
    assert.deepEqual(result.revised, [], label);
    assert.deepEqual(result.trades, history, label);
    assert.deepEqual(result.after, result.before, label);
  }
  // An unknown precision may be absent or null. Both say the same, so this is a copy as well.
  const { quoteDecimals: _, ...quiet } = trade("q", 610, 1);
  const restated = reviseClosedBars([quiet], late({ ...quiet, quoteDecimals: null }), "1m", 800);
  assert.deepEqual([restated.revised, restated.trades], [[], [quiet]]);
});

test("a late trade that arrives twice counts once", () => {
  const history = tape([1, 2]);
  const once = reviseClosedBars(history, late(trade("late", 640, 9)), "1m", 800);
  const twice = reviseClosedBars(history, late(trade("late", 640, 9), trade("late", 640, 9)), "1m", 800);
  assert.deepEqual(twice, once);
  assert.equal(once.revised[0]!.after!.trades, 2);
  // It is part of the history now, so the next copy of it is a duplicate.
  assert.deepEqual(reviseClosedBars(once.trades, late(trade("late", 640, 9)), "1m", 800).revised, []);
});

test("two trades with equal fields and different ids are two trades", () => {
  const { revised } = reviseClosedBars([trade("a", 610, 1)], late(trade("b", 610, 1)), "1m", 800);
  assert.equal(revised.length, 1);
  assert.deepEqual([revised[0]!.after!.trades, revised[0]!.after!.volumeBase], [2, 20n]);
});

test("a reorganisation can change a closed bar, take it away, or move a trade to another one", () => {
  const history = [trade("a", 610, 1), trade("b", 620, 5), trade("c", 670, 3), trade("d", 790, 4)];

  const changed = reviseClosedBars(history, dropped("b"), "1m", 900);
  assert.deepEqual(changed.revised.map(({ time, change }) => [time, change]), [[600, "changed"]]);
  assert.deepEqual([changed.revised[0]!.before!.close, changed.revised[0]!.after!.close], [5, 1]);

  // The bucket has no bar left. It gets no bar with zero volume.
  const gone = reviseClosedBars(history, dropped("c"), "1m", 900);
  assert.deepEqual(gone.revised, [{ time: 660, change: "removed", before: gone.before[1], after: null }]);
  assert.deepEqual(gone.after.map((bar) => bar.time), [600, 780]);

  // The new fork holds "c" in a later block: one bucket loses its bar, an empty one gains a bar.
  const moved = reviseClosedBars(history, { trades: [trade("c", 725, 3)], removed: ["c"] }, "1m", 900);
  assert.deepEqual(moved.revised.map(({ time, change }) => [time, change]), [[660, "removed"], [720, "added"]]);
  assert.equal(moved.revised[1]!.before, null);
  assert.deepEqual(moved.revised[1]!.after, moved.after[1]);

  // Among trades of one second, a corrected trade keeps its place.
  const tied = [trade("x", 610, 1), trade("y", 610, 2)];
  const corrected = reviseClosedBars(tied, late(trade("x", 610, 1.5)), "1m", 900);
  assert.deepEqual([corrected.after[0]!.open, corrected.after[0]!.close], [1.5, 2]);

  // A notice may name a trade this chart never had.
  assert.deepEqual(reviseClosedBars(history, dropped("elsewhere"), "1m", 900).revised, []);
});

test("a change to the forming bar is no revision until that bar has closed", () => {
  const history = tape([1, 2]);
  const correction = late(trade("new", 690, 8));
  const forming = reviseClosedBars(history, correction, "1m", 719);
  assert.deepEqual(forming.revised, []);
  assert.equal(forming.after[1]!.high, 8);
  // One second later the bucket has ended. The same correction now changes a closed bar.
  assert.deepEqual(reviseClosedBars(history, correction, "1m", 720).revised.map((bar) => bar.time), [660]);
});

test("a correction that cannot be trusted is refused and changes nothing", () => {
  const history = deepFreeze(tape([1, 2]));
  const good = trade("new", 640, 3);
  const cases: [TradeCorrections, RegExp][] = [
    [late({ ...good, timestamp: 801 }), /trade at 801 is after the as-of time 800/],
    [late({ ...good, timestamp: NaN }), /timestamp must be a finite nonnegative number/],
    [late({ ...good, price: 0 }), /trade price must be a positive finite number/],
    [late({ ...good, baseSize: -1n }), /trade sizes must be nonnegative bigints/],
    [late({ ...good, quoteMint: OTHER_QUOTE }), /different quote mints/],
    [late({ ...good, quoteDecimals: 6 }), /incompatible quote precision/],
    [late({ ...good, id: "" }), /trade id must be a nonempty string/],
    [late({ ...good, id: undefined as unknown as string }), /trade id must be a nonempty string/],
    [late(null as unknown as IdentifiedTrade), /trade must be an object/],
    [dropped(7 as unknown as string), /trade id must be a nonempty string/],
    [null as unknown as TradeCorrections, /a trades list and a removed list/],
    // A misspelt list would otherwise read as "nothing to correct".
    [{ trades: [good], remove: ["t0"] } as unknown as TradeCorrections, /a trades list and a removed list/],
    [{ trades: [], removed: "t0" } as unknown as TradeCorrections, /a trades list and a removed list/],
  ];
  for (const [corrections, message] of cases) {
    assert.throws(() => reviseClosedBars(history, corrections, "1m", 800), message, String(message));
  }
  assert.throws(() => reviseClosedBars(history, late(), "1m", 650), /trade at 690 is after the as-of time 650/);
  assert.throws(() => reviseClosedBars([...history, history[0]!], late(), "1m", 800), /holds trade t0 twice/);
  assert.throws(() => reviseClosedBars("t0" as unknown as IdentifiedTrade[], late(), "1m", 800), /must be an array/);
  assert.throws(() => reviseClosedBars(history, late(), "2m" as "1m", 800), /unsupported candle interval/);
  assert.throws(() => reviseClosedBars(history, late(), "1m", 1.5), /as-of time must be a safe nonnegative integer/);
  // Replacing the whole history does not smuggle in another quote either.
  assert.throws(() => correctTrades(history, { trades: [{ ...good, quoteMint: OTHER_QUOTE }], removed: ["t0", "t1"] }),
    /different quote mints/);
});

/** A seeded history with ties, gaps and corrections of every kind. Each fifth seed gives copies only. */
function scenario(seed: number): { history: IdentifiedTrade[]; corrections: TradeCorrections; asOf: number } {
  const random = seeded(seed);
  const pick = (count: number): number => Math.floor(random() * count);
  const price = (): number => 1 + pick(800) / 100;
  const history: IdentifiedTrade[] = [];
  for (let bucket = 0; bucket < 24; bucket += 1) {
    if (random() < 0.15) continue;
    const count = 1 + pick(3);
    for (let index = 0; index < count; index += 1) {
      history.push(trade("s" + history.length, 600 + bucket * 60 + pick(6) * 10, price(), BigInt(1 + pick(50))));
    }
  }
  history.sort((a, b) => a.timestamp - b.timestamp);
  const asOf = 600 + 24 * 60 - 1 - pick(2) * 60 + pick(2);
  const seen = history.filter((item) => item.timestamp <= asOf);
  const copiesOnly = seed % 5 === 0;
  const corrections = {
    trades: Array.from({ length: 1 + pick(3) }, (_, index) => {
      const stamp = Math.min(asOf, 600 + pick(24 * 6) * 10);
      const kind = random();
      const known = seen[pick(seen.length)]!;
      if (copiesOnly || kind < 0.25) return { ...known };
      return trade(kind < 0.5 ? known.id : "late" + index, stamp, price());
    }),
    removed: Array.from({ length: copiesOnly ? 0 : pick(3) }, () => seen[pick(seen.length)]!.id),
  };
  return { history: seen, corrections, asOf };
}

/** The corrected history, made by plain list edits, one correction at a time. */
function correctedByHand(history: readonly IdentifiedTrade[], { trades, removed }: TradeCorrections): IdentifiedTrade[] {
  const list = history.filter((item) => !removed.includes(item.id) || trades.some((next) => next.id === item.id));
  for (const next of trades) {
    const at = list.findIndex((item) => item.id === next.id);
    if (at < 0) list.push(next);
    else list[at] = next;
  }
  return list;
}

test("two candles are the same bar only when every field agrees", () => {
  const [one] = buildCandles([trade("a", 610, 2), trade("b", 620, 3), trade("c", 630, 1), trade("d", 640, 2.5)], "1m");
  assert.ok(sameCandle(one!, { ...one! }));
  const other: Candle = {
    time: 660, open: 2.1, high: 4, low: 0.5, close: 2.6, volumeBase: 1n, volumeQuote: 1n,
    quoteMint: OTHER_QUOTE, quoteDecimals: 6, trades: 5,
  };
  for (const field of Object.keys(other) as (keyof Candle)[]) {
    assert.equal(sameCandle(one!, { ...one!, [field]: other[field] }), false, field);
  }
  // Absent and null both say that the precision is unknown. A known one differs from both.
  const { quoteDecimals: _, ...quiet } = one!;
  assert.ok(sameCandle(quiet, { ...quiet, quoteDecimals: null }) && sameCandle({ ...quiet, quoteDecimals: null }, quiet));
  assert.ok(!sameCandle(quiet, one!) && !sameCandle(one!, { ...quiet, quoteDecimals: null }));
});

test("random corrections: the revised bars are exactly where the two batch builds differ", () => {
  const seen = { changed: 0, added: 0, removed: 0, none: 0 };
  for (let seed = 1; seed <= 300; seed += 1) {
    const { history, corrections, asOf } = deepFreeze(scenario(seed));
    const result = reviseClosedBars(history, corrections, "1m", asOf);
    const before = buildCandles([...history], "1m");
    const after = buildCandles(correctedByHand(history, corrections), "1m");
    assert.deepEqual(result.before, before, "seed " + seed);
    assert.deepEqual(result.after, after, "seed " + seed);

    const text = (bar: Candle | undefined): string =>
      JSON.stringify(bar ?? null, (_, value: unknown) => typeof value === "bigint" ? value + "n" : value);
    const expected: [number, string, string][] = [];
    for (let time = 600; time + 60 <= asOf; time += 60) {
      const pair = [before, after].map((bars) => text(bars.find((bar) => bar.time === time)));
      if (pair[0] !== pair[1]) expected.push([time, pair[0]!, pair[1]!]);
    }
    assert.deepEqual(result.revised.map((bar) => [bar.time, text(bar.before ?? undefined), text(bar.after ?? undefined)]),
      expected, "seed " + seed);
    for (const { change } of result.revised) seen[change] += 1;
    if (result.revised.length === 0) seen.none += 1;
  }
  assert.ok(Object.values(seen).every((count) => count >= 10), JSON.stringify(seen));
});

// ---- Dependent study points ----

/** "time:value" for each marked point of a line; a point without a value shows its reason. */
function marked(points: readonly RevisedStudyPoint[]): string[] {
  const show = (point: AsOfStudyPoint): string => point.status === "available" ? String(point.value) : point.reason;
  return points.flatMap((point) => point.revised ? [point.time + ":" + show(point.before) + ">" + show(point)] : []);
}

test("sma marks the points whose window holds the revised bar, and no other", () => {
  const revision = reviseClosedBars(tape([1, 2, 3, 4, 5, 6, 7]), late(trade("late", 750, 9)), "1m", 1_030);
  const result = reviseStudyAsOf(revision, SMA3, 600, "close_only");
  // The bar at 720 closed at 3. Now it closes at 9. Its window reaches 720, 780 and 840.
  assert.deepEqual(marked(result.lines[0]!.points), ["720:2>4", "780:3>5", "840:4>6"]);
  assert.deepEqual(result.lines[0]!.points.map((point) => point.revised),
    [false, false, true, true, true, false, false, false]);
  const { lines, ...facts } = studyAsOf(revision.after, "1m", SMA3, 600, 1_030, "close_only");
  assert.deepEqual({ ...result, lines: null }, { ...facts, lines: null });
  assert.equal(lines.length, result.lines.length);
});

test("ema and rsi mark every point up to the next gap, and none after", () => {
  const prices = [1, 2, 3, 2, 4, 5, 4, null, 3, 4, 5, 6];
  const revision = reviseClosedBars(tape(prices), late(trade("late", 750, 9)), "1m", 1_330);
  for (const spec of [EMA3, RSI3]) {
    const [line] = reviseStudyAsOf(revision, spec, 600, "close_only").lines;
    const times = line!.points.filter((point) => point.revised).map((point) => point.time);
    // The first ema value sits at 720, the first rsi value one bar later. The gap is at 1020.
    assert.deepEqual(times, (spec === EMA3 ? [720] : []).concat([780, 840, 900, 960]), spec.formula);
    assert.ok(line!.points.some((point) => point.time > 1_020 && point.status === "available"), spec.formula);
  }
});

test("bollinger marks the same points on all three bands", () => {
  const revision = reviseClosedBars(tape([1, 2, 3, 2, 4, 5, 4]), late(trade("late", 690, 9)), "1m", 1_030);
  const result = reviseStudyAsOf(revision, BB3, 600, "close_only");
  assert.deepEqual(result.lines.map((line) => line.name), ["middle", "upper", "lower"]);
  for (const line of result.lines) {
    assert.deepEqual(line.points.filter((point) => point.revised).map((point) => point.time), [720, 780], line.name);
  }
});

test("a study marks nothing when its own field did not change", () => {
  const history = [trade("a", 600, 2), trade("b", 650, 3), ...tape([null, 4, 5, 6])];
  const revision = reviseClosedBars(history, late(trade("late", 620, 7)), "1m", 850);
  assert.equal(revision.revised.length, 1);
  assert.deepEqual(marked(reviseStudyAsOf(revision, SMA3, 600, "close_only").lines[0]!.points), []);
  const highs = reviseStudyAsOf(revision, { ...SMA3, source: "high" }, 600, "close_only").lines[0]!.points;
  assert.deepEqual(marked(highs), ["720:4>5.33333333333"]);
  // A window that starts after the revised bar never read it.
  assert.deepEqual(marked(reviseStudyAsOf(revision, { ...SMA3, source: "high" }, 660, "close_only").lines[0]!.points), []);
});

test("a dependent point is marked even when its value is equal", () => {
  // One bar closes 1 higher and the next 1 lower. A window over both keeps its sum.
  const corrections = late(trade("up", 640, 3), trade("down", 700, 2));
  const revision = reviseClosedBars(tape([2, 3, 4, 5]), corrections, "1m", 850);
  const { points } = reviseStudyAsOf(revision, SMA3, 600, "close_only").lines[0]!;
  assert.deepEqual(marked(points), ["720:3>3", "780:4>3.66666666667"]);
});

test("a filled gap or a lost bar changes the state of nearby points", () => {
  const filled = reviseClosedBars(tape([1, null, 3, 4, 5, 6]), late(trade("late", 670, 2)), "1m", 970);
  assert.deepEqual(marked(reviseStudyAsOf(filled, SMA3, 600, "close_only").lines[0]!.points),
    ["660:unknown-input>warm-up", "720:warm-up>2", "780:warm-up>3"]);
  // rsi blames the gap for the points after it, so filling the gap changes their reason too.
  assert.deepEqual(marked(reviseStudyAsOf(filled, RSI3, 600, "close_only").lines[0]!.points),
    ["660:unknown-input>warm-up", "720:unknown-input>warm-up", "780:unknown-input>100", "840:unknown-input>100", "900:100>100"]);

  const lost = reviseClosedBars(tape([1, 2, 3, 4, 5, 6]), dropped("t2"), "1m", 970);
  assert.deepEqual(marked(reviseStudyAsOf(lost, SMA3, 600, "close_only").lines[0]!.points),
    ["720:2>unknown-input", "780:3>warm-up", "840:4>warm-up"]);
});

test("a revision ends or starts the flat state of rsi, and both are marked", () => {
  const revision = reviseClosedBars(tape([2, 2, 2, 2, 2, 2]), late(trade("late", 640, 3)), "1m", 970);
  assert.deepEqual(marked(reviseStudyAsOf(revision, RSI3, 600, "close_only").lines[0]!.points),
    ["780:flat>0", "840:flat>0", "900:flat>0"]);
  const back = reviseClosedBars(revision.trades, dropped("late"), "1m", 970);
  assert.deepEqual(marked(reviseStudyAsOf(back, RSI3, 600, "close_only").lines[0]!.points),
    ["780:0>flat", "840:0>flat", "900:0>flat"]);
  // Every price moved to one new level. The run is as flat as before, but that is read from new prices.
  const lifted = reviseClosedBars(tape([2, 2, 2, 2]), late(...tape([3, 3, 3, 3])), "1m", 850);
  assert.deepEqual(marked(reviseStudyAsOf(lifted, RSI3, 600, "close_only").lines[0]!.points), ["780:flat>flat"]);
});

test("the provisional value is marked only when it reads a revised closed bar", () => {
  const history = tape([1, 2, 3, 4, 5]);
  const last = (revision: BarRevision, policy: "close_only" | "intrabar"): RevisedStudyPoint =>
    reviseStudyAsOf(revision, SMA3, 600, policy).lines[0]!.points.at(-1)!;

  // The forming bucket is 840. Its window holds 720 and 780.
  const near = reviseClosedBars(history, late(trade("late", 750, 9)), "1m", 875);
  assert.deepEqual(last(near, "intrabar"), {
    time: 840, bar: "forming", status: "available", value: 6, revised: true,
    before: { time: 840, bar: "forming", status: "available", value: 4 },
  });
  assert.deepEqual(last(near, "close_only"),
    { time: 840, bar: "forming", status: "unavailable", reason: "forming", revised: false });
  const far = reviseClosedBars(history, late(trade("late", 690, 9)), "1m", 875);
  assert.equal(last(far, "intrabar").revised, false);

  // The forming bar itself moved, or appeared. It had not closed, so nothing was revised.
  const open = reviseClosedBars(history, late(trade("new", 874, 8)), "1m", 875);
  assert.deepEqual(last(open, "intrabar"),
    { time: 840, bar: "forming", status: "available", value: 5, revised: false });
  const first = reviseClosedBars(history.slice(0, 1), late(trade("new", 670, 8)), "1m", 675);
  assert.deepEqual(last(first, "intrabar"),
    { time: 660, bar: "forming", status: "unavailable", reason: "warm-up", revised: false });
});

const STUDIES: readonly ClosureStudySpec[] = [
  { ...SMA3, significantDigits: 17 },
  { ...EMA3, seed: "first", significantDigits: 17 },
  { ...EMA3, period: 4, significantDigits: 17 },
  { ...RSI3, significantDigits: 17 },
  { ...BB3, source: "high", significantDigits: 17 },
  { ...SMA3, period: 1, source: "low", significantDigits: 17 },
];

/** One text per point and line, from the study's own module. */
function batch(samples: readonly StudySample[], spec: ClosureStudySpec): string[][] {
  const text = (points: readonly object[]): string[] => points.map((point) => JSON.stringify(point));
  if (spec.formula === RSI_FORMULA) return [text(rsi(samples, spec).points)];
  if (spec.formula !== BOLLINGER_FORMULA) return [text(computeStudy(samples, spec).points)];
  const bands = bollinger(samples, spec);
  return [text(bands.middle), text(bands.upper), text(bands.lower)];
}

test("random corrections: a mark means the point reads a changed input, found by disturbing each one", () => {
  let marks = 0;
  let clear = 0;
  for (let seed = 1; seed <= 60; seed += 1) {
    const { history, corrections, asOf } = scenario(seed);
    const revision = reviseClosedBars(history, corrections, "1m", asOf);
    const end = revision.formingTime - 60;
    for (const spec of STUDIES) {
      const label = "seed " + seed + " " + spec.formula + " " + spec.source;
      const sides = [revision.before, revision.after].map((bars) => {
        const samples = samplesFromCandles(bars, "1m", spec.source, 600, end);
        return { samples, points: batch(samples, spec) };
      });
      const moved = sides[0]!.samples.flatMap(({ value }, at) => value === sides[1]!.samples[at]!.value ? [] : [at]);
      // The oracle knows no formula. It swings one changed input at a time and looks which points react.
      const reacts = sides.map(({ samples, points }) => moved.flatMap((at) => [1_000, 0.001].map((factor) => {
        const swung = samples.map((sample, index) => index === at && sample.value !== null
          ? { ...sample, value: sample.value * factor } : sample);
        return batch(swung, spec).map((line, index) => line.map((text, position) => text !== points[index]![position]));
      })));
      const result = reviseStudyAsOf(revision, spec, 600, "close_only");
      const plain = studyAsOf(revision.after, "1m", spec, 600, asOf, "close_only");
      for (const [index, line] of result.lines.entries()) {
        for (const [position, point] of line.points.entries()) {
          const { revised, ...rest } = point;
          const was = studyPointText(sides[0]!.points[index]![position]);
          const now = studyPointText(sides[1]!.points[index]![position]);
          // Under close_only the forming point says nothing. It is never marked.
          const expected = position < sides[0]!.samples.length &&
            (was !== now || reacts.some((side) => side.some((lines) => lines[index]![position])));
          assert.equal(revised, expected, label + " at " + point.time);
          if (point.revised) {
            const { before, ...value } = rest as typeof rest & { before: AsOfStudyPoint };
            assert.deepEqual(value, plain.lines[index]!.points[position], label);
            assert.equal(studyPointText(JSON.stringify(before)), was, label);
            marks += 1;
          } else {
            assert.deepEqual(rest, plain.lines[index]!.points[position], label);
            clear += 1;
          }
        }
      }
    }
  }
  assert.ok(marks > 1_000 && clear > 1_000, marks + " marked, " + clear + " not");
});

test("random corrections: the provisional mark follows the closed bars, not the forming one", () => {
  let marks = 0;
  let clear = 0;
  let moving = 0;
  for (let seed = 1; seed <= 400; seed += 1) {
    const { history, corrections, asOf } = scenario(seed);
    const revision = reviseClosedBars(history, corrections, "1m", asOf);
    const bars = [revision.before, revision.after];
    if (bars.some((side) => side.at(-1)?.time !== revision.formingTime)) continue;
    for (const spec of STUDIES) {
      const windows = bars.map((side) => samplesFromCandles(side, "1m", spec.source, 600, revision.formingTime));
      const closed = windows.map((samples) => samples.slice(0, -1));
      const moved = closed[0]!.flatMap(({ value }, at) => value === closed[1]![at]!.value ? [] : [at]);
      const last = (samples: readonly StudySample[]): (string | undefined)[] => batch(samples, spec).map((line) => line.at(-1));
      // Hold the forming bar still, and swap or disturb only the closed ones.
      const pairs = windows.flatMap((samples) => {
        const base = last(samples);
        const swapped = closed.map((side) => last([...side, samples.at(-1)!]));
        const disturbed = moved.flatMap((at) => [1_000, 0.001].map((factor) => [base, last(samples.map((sample, position) =>
          position === at && sample.value !== null ? { ...sample, value: sample.value * factor } : sample))]));
        return [swapped, ...disturbed];
      });
      const result = reviseStudyAsOf(revision, spec, 600, "intrabar");
      for (const [index, line] of result.lines.entries()) {
        const expected = pairs.some(([one, other]) => one![index] !== other![index]);
        assert.equal(line.points.at(-1)!.revised, expected, "seed " + seed + " " + spec.formula);
        if (expected) marks += 1;
        else clear += 1;
        if (!expected && windows[0]!.at(-1)!.value !== windows[1]!.at(-1)!.value) moving += 1;
      }
    }
  }
  assert.ok(marks > 100 && clear > 100 && moving > 10, marks + " marked, " + clear + " not, " + moving + " moved alone");
});

/** A study point as text, without its `bar` label. Points of both paths then compare. */
function studyPointText(text: string | undefined): string {
  const { bar: _, ...point } = JSON.parse(text ?? "{}") as Record<string, unknown>;
  return JSON.stringify(point);
}

test("a study over a revision keeps every refusal of studyAsOf", () => {
  const revision = reviseClosedBars(tape([1, 2, 3]), late(), "1m", 800);
  assert.throws(() => reviseStudyAsOf(revision, { ...SMA3, period: 0 }, 600, "close_only"), /study period/);
  assert.throws(() => reviseStudyAsOf(revision, SMA3, 630, "close_only"), /window start must be a bucket start/);
  assert.throws(() => reviseStudyAsOf(revision, SMA3, 600, "tick" as "intrabar"), /update policy must be one of/);
  assert.throws(() => reviseStudyAsOf(null as unknown as BarRevision, SMA3, 600, "close_only"), /must come from reviseClosedBars/);
});

// ---- A stream seeded from history ----

/** The stream of a subscriber that was there for every trade. */
function streamed(history: readonly Trade[], asOf: number): BarStream {
  let stream = openBarStream("1m", 0);
  for (const next of history) stream = streamTrade(advanceBarStream(stream, Math.max(stream.asOf, next.timestamp)), next);
  return advanceBarStream(stream, asOf);
}

test("a seeded stream equals the stream that saw every trade, and stays equal", () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const { history, asOf } = deepFreeze(scenario(seed));
    for (let joined = 0; joined <= history.length; joined += 5) {
      const past = history.slice(0, joined);
      // Join inside a bucket, and exactly when it ends.
      const at = past.at(-1)?.timestamp ?? 600;
      for (const clock of [at, bucketStart(at, "1m") + 60]) {
        let early = streamed(past, clock);
        let joiner = seedBarStream(past, "1m", clock);
        assert.deepEqual(joiner, early, "seed " + seed + " joined " + joined);
        for (const next of history.slice(joined).filter((item) => item.timestamp >= clock)) {
          early = streamTrade(advanceBarStream(early, next.timestamp), next);
          joiner = streamTrade(advanceBarStream(joiner, next.timestamp), next);
        }
        assert.deepEqual(advanceBarStream(joiner, asOf + 60), advanceBarStream(early, asOf + 60), "seed " + seed);
      }
    }
  }
});

test("a seeded forming bar keeps the times that decide its open and close", () => {
  const history = [trade("a", 600, 1), trade("b", 670, 2), trade("c", 690, 3), trade("d", 690, 4)];
  const stream = seedBarStream(history, "1m", 700);
  assert.deepEqual([stream.forming?.openAt, stream.forming?.closeAt], [670, 690]);
  assert.deepEqual(stream.closed.map((bar) => bar.time), [600]);
  // A later arrival with an earlier time takes the open. The close stays.
  const next = streamTrade(stream, trade("e", 665, 9));
  assert.deepEqual([next.forming?.bar.open, next.forming?.bar.close], [9, 4]);
  assert.deepEqual(streamBars(next), buildCandles([...history, trade("e", 665, 9)], "1m"));
});

test("a seeded stream is frozen, detached, and bounded like any other", () => {
  const history = [trade("a", 0, 1), trade("b", 60, 2), trade("c", 120, 3)];
  const stream = seedBarStream(history, "1m", 150);
  for (const value of [stream, stream.closed, stream.closed[0], stream.forming, stream.forming?.bar, stream.quote]) {
    assert.ok(Object.isFrozen(value));
  }
  assert.ok(history.every((item) => !Object.isFrozen(item)) && !Object.isFrozen(history));
  history[2]!.price = 99;
  assert.equal(stream.forming?.bar.close, 3);

  // Bars that no study window can reach are dropped, exactly as an advancing stream drops them.
  const asOf = MAX_STUDY_SAMPLES * 60 + 30;
  const long = seedBarStream(history, "1m", asOf);
  assert.deepEqual(long.closed.map((bar) => bar.time), [60, 120]);
  assert.deepEqual(long, streamed(history, asOf));

  assert.deepEqual(seedBarStream([], "1m", 150), openBarStream("1m", 150));
});

test("a history that is not ordered, or runs past the clock, seeds no stream", () => {
  const history = [trade("a", 600, 1), trade("b", 610, 2), trade("c", 670, 3)];
  // Newest first is what many sources answer. It is refused, not sorted: ties would come out reversed.
  assert.throws(() => seedBarStream([...history].reverse(), "1m", 700),
    /must be in time order, oldest first: 610 follows 670/);
  assert.throws(() => seedBarStream(history, "1m", 669), /trade at 670 is after the as-of time 669/);
  assert.throws(() => seedBarStream([...history, { ...history[2]!, quoteMint: OTHER_QUOTE }], "1m", 700), /quote mints/);
  assert.throws(() => seedBarStream([{ ...history[0]!, price: NaN }], "1m", 700), /trade price/);
  assert.throws(() => seedBarStream([null as unknown as Trade], "1m", 700), /trade must be an object/);
  assert.throws(() => seedBarStream({} as unknown as Trade[], "1m", 700), /trade history must be an array/);
  assert.throws(() => seedBarStream(history, "2m" as "1m", 700), /unsupported candle interval/);
  assert.throws(() => seedBarStream(history, "1m", -1), /as-of time must be a safe nonnegative integer/);
});

test("a stream that refused a late trade continues from the revision", () => {
  const history = tape([1, 2, 3]);
  const missed = trade("late", 640, 9);
  const stream = streamed(history, 760);
  assert.throws(() => streamTrade(stream, missed), /late trade at 640/);

  const revision = reviseClosedBars(history, late(missed), "1m", stream.asOf);
  assert.deepEqual(revision.revised.map((bar) => bar.time), [600]);
  const next = streamTrade(seedBarStream(revision.trades, "1m", stream.asOf), trade("n", 755, 4));
  assert.deepEqual(streamBars(next), buildCandles([...history, missed, trade("n", 755, 4)], "1m"));
});

// ---- Malformed initial drawings ----

const SERIES = Object.freeze({ mint: "SyntheticMintA", quoteMint: null });
const A = Object.freeze({ time: 60, price: 1 });
const B = Object.freeze({ time: 120, price: 2 });

function setOf(...drawings: unknown[]): DrawingSet {
  return { series: SERIES, nextId: drawings.length + 1, drawings: drawings as Drawing[] };
}

test("a history does not start with a malformed drawing and says what is wrong", () => {
  const line = { id: "d1", kind: "trend-line", anchors: [A, B] };
  const cases: [unknown, string][] = [
    [{ ...line, anchors: [A, A] }, "trend-line anchors must differ"],
    [{ ...line, anchors: [A] }, "trend-line takes 2 anchor(s)"],
    [{ ...line, anchors: undefined }, "trend-line takes 2 anchor(s)"],
    [{ ...line, anchors: [A, { time: 120, price: NaN }] }, "drawing anchor price must be a positive finite number"],
    [{ ...line, anchors: [A, { time: 1.5, price: 1 }] }, "drawing anchor time must be a nonnegative safe integer"],
    [{ ...line, anchors: [A, null] }, "drawing anchor must be an object"],
    // A hole in the list. Both forEach and map would skip it.
    [{ ...line, anchors: Object.assign(new Array(2), { 0: A }) }, "drawing anchor must be an object"],
    [{ ...line, kind: "rectangle", anchors: [A, { time: 60, price: 2 }] }, "rectangle anchors must differ in both time and price"],
    [{ ...line, kind: "order" }, "unsupported drawing kind"],
    [{ ...line, text: "note" }, "only text drawings carry text"],
    [{ id: "d1", kind: "text", anchors: [A] }, "drawing text must be a nonempty string"],
    [{ id: "d1", kind: "text", anchors: [A], text: "LOS\u202e" }, "drawing text must not contain bidirectional control characters"],
    [{ ...line, id: undefined }, "drawing id must look like d<n>"],
    [{ ...line, id: "x1" }, "drawing id must look like d<n>"],
    [{ ...line, id: "d2" }, "drawing id d2 is not below nextId"],
    [null, "drawing must be an object"],
    [undefined, "drawing must be an object"],
  ];
  for (const [drawing, reason] of cases) {
    assert.throws(() => startHistory(setOf(drawing)), { name: "Error", message: "malformed drawing at position 0: " + reason });
  }
  assert.throws(() => startHistory({ ...setOf(), drawings: null as unknown as Drawing[] }), /drawings must be an array/);
});

test("every malformed drawing is named by its position, and the set is unchanged", () => {
  const good = (id: string): unknown => ({ id, kind: "vertical-line", anchors: [A] });
  const set = setOf(good("d1"), { id: "d2", kind: "text", anchors: [A], text: " " }, good("d3"), good("d3"), good("d5"));
  const copy = JSON.stringify(set);
  assert.throws(() => startHistory(deepFreeze(set)), {
    message: "malformed drawing at position 1: drawing text must be a nonempty string; " +
      "position 3: drawing ids must strictly increase (d3)",
  });
  assert.equal(JSON.stringify(set), copy);
  // The size is checked first, as before.
  assert.throws(() => startHistory(setOf(...Array.from({ length: MAX_DRAWINGS + 1 }, () => null))),
    { message: "a drawing set holds at most 500" });
});

test("a history starts exactly when the set reads back from its own document", () => {
  let full = emptyDrawings(SERIES);
  for (const kind of DRAWING_KINDS) {
    const anchors = kind === "trend-line" || kind === "rectangle" ? [A, B] : [A];
    full = applyDrawingEdit(full, { type: "add", kind, anchors, ...(kind === "text" ? { text: "synthetic" } : {}) });
  }
  const random = seeded(20_261_229);
  const odd: unknown[] = [NaN, -1, 1.5, "60", null, 0, 60, 120, 1, 2];
  let started = 0;
  let refused = 0;
  for (let run = 0; run < 2_000; run += 1) {
    const value = (): unknown => odd[Math.floor(random() * odd.length)];
    const loose = JSON.parse(JSON.stringify(full)) as { drawings: Record<string, unknown>[] };
    const set = loose as unknown as DrawingSet;
    const target = loose.drawings[Math.floor(random() * loose.drawings.length)]!;
    const field = Math.floor(random() * 5);
    if (field === 0) target.kind = DRAWING_KINDS[Math.floor(random() * DRAWING_KINDS.length)];
    else if (field === 1) target.id = "d" + Math.floor(random() * 7);
    else if (field === 2) target.text = "note";
    else (target.anchors as Record<string, unknown>[])[0]![field === 3 ? "time" : "price"] = value();
    const starts = ((): boolean => {
      try {
        startHistory(set);
        return true;
      } catch {
        return false;
      }
    })();
    const read = readDrawingsDocument(drawingsDocument(set), SERIES);
    assert.equal(starts, read.status === "ok", JSON.stringify(set.drawings));
    if (starts) started += 1;
    else refused += 1;
  }
  assert.ok(started > 200 && refused > 200, started + " started, " + refused + " refused");
});

// ---- One rule for a trade count ----

function bar(time: number, trades: unknown): Candle {
  return { time, open: 2, high: 3, low: 1, close: 2, volumeBase: 10n, volumeQuote: 100n, trades } as Candle;
}

test("the merge, the series check and the exposed renderer refuse the same trade counts", () => {
  const counts = [NaN, Infinity, 0.5, -1, Number.MAX_SAFE_INTEGER + 1, null, "4", 4n, true, {}];
  for (const count of counts) {
    const bad = bar(120, count);
    const refused = { name: "Error", message: "bar at 120 trade count must be a nonnegative safe integer" };
    const label = typeof count + " " + String(count);
    assert.throws(() => assertCandles([bar(60, 1), bad]), refused, label);
    assert.throws(() => mergeCandles([bar(60, 1), bad], []), refused, label);
    assert.throws(() => mergeCandles([], [bad]), refused, label);
    assert.throws(() => mergeCandles([bar(120, 1)], [bad]), refused, label);
    assert.throws(() => entry.renderCandlesSvg([bar(60, 1), bad]), refused, label);
  }
  for (const count of [0, 1, Number.MAX_SAFE_INTEGER, undefined]) {
    const good = [bar(60, 1), bar(120, count)];
    assert.deepEqual(mergeCandles(good, []), good, String(count));
    // A valid series still renders to the same bytes.
    assert.equal(entry.renderCandlesSvg(good, { width: 400 }), drawUnchecked(good, { width: 400 }), String(count));
  }
  assert.equal(entry.renderCandlesSvg([]), drawUnchecked([]));
});

test("the exposed renderer refuses each series the chart contract refuses", () => {
  assert.throws(() => entry.renderCandlesSvg([bar(120, 1), bar(60, 1)]), /strictly increasing/);
  assert.throws(() => entry.renderCandlesSvg([{ ...bar(60, 1), high: Infinity }]), /positive finite/);
  assert.throws(() => entry.renderCandlesSvg([{ ...bar(60, 1), volumeQuote: -1n }]), /volumes/);
});

test("a merged count is unknown when one side did not report it, and never a wrong number", () => {
  const { trades: _, ...silent } = bar(60, 1);
  for (const [left, right] of [[silent, bar(60, 4)], [bar(60, 4), silent], [silent, silent]] as [Candle, Candle][]) {
    const [merged] = mergeCandles([left], [right]);
    assert.equal(Object.hasOwn(merged!, "trades"), false);
    assert.equal(merged!.volumeBase, 20n);
  }
  assert.equal(mergeCandles([bar(60, 0)], [bar(60, 4)])[0]!.trades, 4);
  // Each count is exact. Their total is not, so it is refused instead of rounded.
  assert.throws(() => mergeCandles([bar(60, Number.MAX_SAFE_INTEGER)], [bar(60, 1)]), /trade count/);
});

test("the package entry exposes the revision and the seeded stream", () => {
  assert.equal(entry.reviseClosedBars, reviseClosedBars);
  assert.equal(entry.reviseStudyAsOf, reviseStudyAsOf);
  assert.equal(entry.seedBarStream, seedBarStream);
});
