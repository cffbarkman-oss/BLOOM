import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertBarSeries,
  barSlots,
  combineBarSeries,
  type BarIdentity,
  type BarSeries,
} from "../src/bar-identity.js";
import type { Candle } from "../src/candles.js";
import {
  applyDrawingEdit,
  drawingsDocument,
  editHistory,
  emptyDrawings,
  MAX_DRAWINGS,
  readDrawingsDocument,
  redoDrawing,
  startHistory,
  undoDrawing,
  type DrawingEdit,
  type DrawingHistory,
  type DrawingKind,
  type DrawingSet,
  type DrawingsResult,
} from "../src/drawings.js";

// Synthetic inputs only: every bar and drawing here is made up.

const SOL = "So11111111111111111111111111111111111111112";

const IDENTITY: BarIdentity = Object.freeze({
  asset: "BarkAsset1111111111111111111111111111111111",
  venue: "pumpswap",
  quoteMint: SOL,
  quoteDecimals: 9,
  interval: "1m",
  dataVersion: "trades@3",
});

/** Stands for a bar that has no `trades` property at all. */
const ABSENT = Symbol("absent");

function bar(time: number, trades: unknown = 4): Candle {
  const candle = {
    time, open: 2, high: 3, low: 1, close: 2, volumeBase: 10n, volumeQuote: 100n, quoteMint: SOL, quoteDecimals: 9,
  };
  return (trades === ABSENT ? candle : { ...candle, trades }) as Candle;
}

function series(...bars: Candle[]): BarSeries {
  return { identity: IDENTITY, bars };
}

const COUNTS: readonly unknown[] = [0, 1, 4, Number.MAX_SAFE_INTEGER, undefined, ABSENT];

const NOT_COUNTS: readonly unknown[] = [
  NaN, Infinity, -Infinity, 0.5, 4.000001, -1, -0.5, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1,
  Number.MAX_VALUE, Number.MIN_VALUE, null, "4", "", 4n, true, [4], {}, Object(4),
];

test("a trade count is refused unless it is a nonnegative safe integer, wherever its bar sits", () => {
  for (const trades of NOT_COUNTS) {
    for (const time of [60, 120, 180]) {
      const bad = series(...[60, 120, 180].map((at) => bar(at, at === time ? trades : 4)));
      const refused = { name: "Error", message: "bar at " + time + " trade count must be a nonnegative safe integer" };
      const label = typeof trades + " at " + time;
      assert.throws(() => assertBarSeries(bad), refused, label);
      // Every reader of a series takes the same check, also for a bar outside the asked window.
      assert.throws(() => barSlots(bad, 0, 60), refused, label);
      assert.throws(() => combineBarSeries(bad, series(bar(240))), refused, label);
      assert.throws(() => combineBarSeries(series(bar(240)), bad), refused, label);
    }
  }
});

test("each series that passes the check combines with itself into the same bars", () => {
  for (const trades of COUNTS) {
    const good = series(bar(60, trades), bar(120));
    assert.doesNotThrow(() => assertBarSeries(good), String(trades));
    assert.deepEqual(combineBarSeries(good, good), { status: "combined", series: good }, String(trades));
    assert.deepEqual(barSlots(good, 60, 120), [{ time: 60, status: "observed", bar: bar(60, trades) }], String(trades));
  }
  // An absent count is carried through as absent, never filled in as a zero.
  const combined = combineBarSeries(series(bar(60, ABSENT)), series(bar(120)));
  assert.equal(combined.status, "combined");
  if (combined.status === "combined") {
    assert.deepEqual(combined.series.bars.map((item) => Object.hasOwn(item, "trades")), [false, true]);
  }
});

test("an absent count still conflicts with any reported count, zero included", () => {
  const conflict = { status: "refused", reason: "conflicting-bars", times: [60] };
  for (const trades of [0, 4]) {
    assert.deepEqual(combineBarSeries(series(bar(60, ABSENT)), series(bar(60, trades))), conflict);
    assert.deepEqual(combineBarSeries(series(bar(60, trades)), series(bar(60, ABSENT))), conflict);
  }
});

test("a bar that breaks an older rule as well is still refused by the older rule", () => {
  assert.throws(() => assertBarSeries(series({ ...bar(60, NaN), volumeBase: -1n })), /volumes must be nonnegative bigints/);
  // The count is a rule of every candle since w40-05, so it now comes before the rules of an identity.
  const other = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const cases: [Partial<Candle>, RegExp][] = [
    [{ time: 61 }, /not aligned to the 1m interval/],
    [{ quoteMint: other }, /quote mint/],
    [{ quoteDecimals: 6 }, /quote precision/],
  ];
  for (const [change, message] of cases) {
    assert.throws(() => assertBarSeries(series({ ...bar(60, NaN), ...change })), /trade count/);
    assert.throws(() => assertBarSeries(series({ ...bar(60), ...change })), message);
  }
});

const MINT = "SyntheticMintA";

interface LooseDrawing {
  id: string;
  kind: DrawingKind;
  anchors: { time: number; price: number }[];
  text?: string;
}

interface LooseSet {
  series: { mint: string; quoteMint: string | null };
  nextId: number;
  drawings: LooseDrawing[];
}

/** A hand-built set, writable at every level, with one drawing of each kind. */
function handBuilt(): LooseSet {
  return {
    series: { mint: MINT, quoteMint: SOL },
    nextId: 6,
    drawings: [
      { id: "d1", kind: "trend-line", anchors: [{ time: 60, price: 1 }, { time: 120, price: 2 }] },
      { id: "d2", kind: "horizontal-line", anchors: [{ time: 60, price: 1 }] },
      { id: "d3", kind: "vertical-line", anchors: [{ time: 60, price: 1 }] },
      { id: "d4", kind: "rectangle", anchors: [{ time: 60, price: 1 }, { time: 120, price: 2 }] },
      { id: "d5", kind: "text", anchors: [{ time: 60, price: 1 }], text: "synthetic" },
    ],
  };
}

/** Changes every value the caller still holds, at every level. */
function overwrite(set: LooseSet): void {
  for (const drawing of set.drawings) {
    for (const anchor of drawing.anchors) {
      anchor.time += 6_000;
      anchor.price *= 100;
    }
    drawing.anchors.push({ time: 1, price: 1 });
    drawing.id = "x" + drawing.id;
    drawing.kind = "text";
    drawing.text = "changed by the caller";
  }
  set.drawings.reverse().pop();
  set.series.mint = "SyntheticMintB";
  set.nextId = 999;
}

function ok<T>(result: DrawingsResult<T>): T {
  assert.equal(result.status, "ok", JSON.stringify(result));
  return (result as { status: "ok"; value: T }).value;
}

/** Every object reachable from a value, the value itself first. */
function reachable(value: unknown): object[] {
  if (typeof value !== "object" || value === null) return [];
  return [value, ...Object.values(value).flatMap(reachable)];
}

test("a history shares no object with its given set and is frozen all the way down", () => {
  const set = handBuilt();
  const history = startHistory(set);
  assert.deepEqual(history.present, handBuilt());
  // The same bytes too: no field is added, dropped or put in another order.
  assert.equal(JSON.stringify(history.present), JSON.stringify(handBuilt()));

  const given = reachable(set);
  const stored = reachable(history);
  // The set, its series and list, and for each drawing itself, its anchor list and its anchors.
  assert.equal(given.length, 3 + 5 + 5 + 7);
  assert.equal(stored.length, given.length + 3);
  assert.ok(stored.every((object) => Object.isFrozen(object) && !given.includes(object)));
  assert.ok(given.every((object) => !Object.isFrozen(object)), "the caller's own objects stay writable");
});

test("a later change by the caller reaches no present, undo or redo step", () => {
  const original = JSON.stringify(handBuilt());
  const edits: DrawingEdit[] = [
    { type: "add", kind: "text", anchors: [{ time: 1, price: 1 }], text: "more" },
    { type: "move", id: "d2", anchors: [{ time: 9, price: 9 }] },
    { type: "set-text", id: "d5", text: "renamed" },
    { type: "remove", id: "d1" },
    { type: "clear" },
  ];
  for (const edit of edits) {
    // What the edit gives when no caller interferes.
    const expected = JSON.stringify(applyDrawingEdit(startHistory(handBuilt()).present, edit));

    const before = handBuilt();
    const started = startHistory(before);
    overwrite(before);
    assert.equal(JSON.stringify(started.present), original, edit.type);
    const late = editHistory(started, edit);

    const during = handBuilt();
    const early = editHistory(startHistory(during), edit);
    overwrite(during);

    for (const history of [late, early]) {
      assert.equal(JSON.stringify(history.present), expected, edit.type);
      const undone = ok(undoDrawing(history));
      assert.equal(JSON.stringify(undone.present), original, edit.type);
      assert.equal(JSON.stringify(ok(redoDrawing(undone)).present), expected, edit.type);
    }
  }
});

test("a stored drawing refuses every write", () => {
  const { present } = startHistory(handBuilt());
  for (const drawing of present.drawings as unknown as LooseDrawing[]) {
    const writes: (() => unknown)[] = [
      () => { drawing.id = "d9"; },
      () => { drawing.text = "changed"; },
      () => { delete (drawing as Partial<LooseDrawing>).kind; },
      () => { drawing.anchors = []; },
      () => drawing.anchors.push({ time: 1, price: 1 }),
      () => { drawing.anchors[0]!.price = 99; },
    ];
    for (const write of writes) assert.throws(write, TypeError, drawing.id);
  }
  assert.deepEqual(present, handBuilt());
});

test("a history keeps only the fields of the model and drops foreign objects", () => {
  const set = handBuilt();
  const order = { side: "buy", size: "1" };
  Object.assign(set.drawings[0]!, { order });
  Object.assign(set.drawings[0]!.anchors[0]!, { order });
  const history = startHistory(set);
  assert.deepEqual(history.present, handBuilt());
  assert.equal(reachable(history).includes(order), false);
});

test("a set made by the edits themselves starts the same history as before", () => {
  let built = emptyDrawings({ mint: MINT, quoteMint: SOL });
  for (const { kind, anchors, text } of handBuilt().drawings) {
    built = applyDrawingEdit(built, { type: "add", kind, anchors, ...(text === undefined ? {} : { text }) });
  }
  const history = startHistory(built);
  assert.deepEqual(history, { past: [], present: built, future: [] });
  assert.deepEqual(startHistory(history.present), history);
  // A history reads back from its document as the same set.
  const document = JSON.parse(JSON.stringify(drawingsDocument(history.present))) as unknown;
  assert.deepEqual(ok(readDrawingsDocument(document, built.series)), built);
});

/** A hand-built set of `count` vertical lines. */
function lines(count: number): DrawingSet {
  return {
    series: { mint: MINT, quoteMint: null },
    nextId: count + 1,
    drawings: Array.from({ length: count }, (_, i) => ({
      id: "d" + (i + 1), kind: "vertical-line" as const, anchors: [{ time: i, price: 1 }],
    })),
  };
}

const ADD: DrawingEdit = { type: "add", kind: "vertical-line", anchors: [{ time: 1, price: 1 }] };

/** The message a call throws; a call that does not throw fails the test. */
function messageOf(call: () => unknown): string {
  let message: string | null = null;
  try {
    call();
  } catch (error) {
    message = (error as Error).message;
  }
  assert.ok(message !== null, "expected a refusal");
  return message;
}

test("a history starts with up to the most drawings a set may hold, and with no more", () => {
  assert.equal(MAX_DRAWINGS, 500);
  for (const count of [0, 1, 499, 500]) {
    const history = startHistory(lines(count));
    assert.deepEqual(history.present, lines(count), String(count));
  }
  // The refusal is the one the next addition and the document reader give.
  const refusal = messageOf(() => editHistory(startHistory(lines(500)), ADD));
  assert.equal(refusal, "a drawing set holds at most 500");
  for (const count of [501, 502, 5_000]) {
    assert.equal(messageOf(() => startHistory(lines(count))), refusal, String(count));
    assert.equal(messageOf(() => applyDrawingEdit(lines(count), ADD)), refusal, String(count));
    const read = readDrawingsDocument(drawingsDocument(lines(count)), lines(count).series);
    assert.deepEqual(read, { status: "unavailable", reason: "invalid-drawings", detail: refusal }, String(count));
  }
  // The size is checked before any drawing is read, so a huge set costs nothing to refuse.
  const unreadable = { ...lines(0), drawings: Array.from({ length: 501 }, () => null) } as unknown as DrawingSet;
  assert.equal(messageOf(() => startHistory(unreadable)), refusal);
});

test("a history started at the bound takes every edit but an addition, until one is removed", () => {
  const full: DrawingHistory = startHistory(lines(500));
  assert.equal(editHistory(full, { type: "move", id: "d7", anchors: [{ time: 5, price: 5 }] }).present.drawings.length, 500);
  const removed = editHistory(full, { type: "remove", id: "d500" });
  const readded = editHistory(removed, ADD);
  assert.deepEqual([readded.present.drawings.length, readded.present.drawings.at(-1)?.id], [500, "d501"]);
  assert.throws(() => editHistory(readded, ADD), /holds at most 500/);
});
