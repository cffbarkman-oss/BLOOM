import assert from "node:assert/strict";
import { test } from "node:test";
import type { Annotation } from "../src/annotations.js";
import {
  assertBarSeries,
  BAR_IDENTITY_FIELDS,
  barIdentityDifferences,
  barIdentityKey,
  barSlots,
  combineBarSeries,
  MAX_BAR_SLOTS,
  resolveBarIdentity,
  sameBarIdentity,
  type BarIdentity,
  type BarIdentityField,
  type BarSeries,
} from "../src/bar-identity.js";
import {
  summarizeChartCandleAnnotations,
  type ChartCandleAnnotationInput,
  type ChartCandleSource,
} from "../src/candle-annotation-audit.js";
import { INTERVAL_SECONDS, type Candle, type Interval } from "../src/candles.js";
import { summarizeComparison } from "../src/compare-summary.js";
import { compareSeries, type CompareSeriesInput, type Comparison } from "../src/compare.js";
import {
  applyDrawingEdit,
  DRAWING_ANCHOR_COUNT,
  DRAWING_KINDS,
  drawingsDocument,
  editHistory,
  emptyDrawings,
  MAX_DRAWINGS,
  MAX_HISTORY,
  MAX_TEXT_LENGTH,
  readDrawingsDocument,
  redoDrawing,
  startHistory,
  undoDrawing,
  type Drawing,
  type DrawingAnchor,
  type DrawingEdit,
  type DrawingHistory,
  type DrawingKind,
  type DrawingSeries,
  type DrawingSet,
} from "../src/drawings.js";

// Synthetic inputs only: every mint, bar, note and drawing here is made up.
// Each assertion marked "Current behavior" pins what the source does today, not what it should do.
// A follow-up that tightens the source must update such an assertion on purpose.

const ASSET = "BarkAsset1111111111111111111111111111111111";
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const IDENTITY: BarIdentity = Object.freeze({
  asset: ASSET,
  venue: "pumpswap",
  quoteMint: SOL,
  quoteDecimals: 9,
  interval: "1m",
  dataVersion: "trades@3",
});

/** A second valid value per field. The Record type makes a new identity field a compile error. */
const ALTERNATE: Readonly<Record<BarIdentityField, BarIdentity[BarIdentityField]>> = {
  asset: "BarkToken1111111111111111111111111111111111",
  venue: "raydium-launchlab",
  quoteMint: USDC,
  quoteDecimals: 6,
  interval: "5m",
  dataVersion: "trades@4",
};

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Fails on any NaN or infinite number anywhere in a result. */
function assertOnlyFiniteNumbers(value: unknown, path = "result"): void {
  if (typeof value === "number") assert.ok(Number.isFinite(value), path + " is " + value);
  else if (typeof value === "object" && value !== null) {
    for (const [key, child] of Object.entries(value)) assertOnlyFiniteNumbers(child, path + "." + key);
  }
}

function bar(time: number, over: Partial<Candle> = {}): Candle {
  return {
    time,
    open: 2,
    high: 3,
    low: 1,
    close: 2,
    volumeBase: 10n,
    volumeQuote: 100n,
    quoteMint: SOL,
    quoteDecimals: 9,
    trades: 4,
    ...over,
  };
}

/** A series whose bars agree with whatever identity it is given. */
function seriesFor(identity: BarIdentity, times: number[]): BarSeries {
  return {
    identity,
    bars: times.map((time) => bar(time, { quoteMint: identity.quoteMint, quoteDecimals: identity.quoteDecimals })),
  };
}

test("identity equality, keys and differences agree over all field combinations", () => {
  assert.deepEqual(BAR_IDENTITY_FIELDS, ["asset", "venue", "quoteMint", "quoteDecimals", "interval", "dataVersion"]);
  assert.ok(Object.isFrozen(BAR_IDENTITY_FIELDS));

  // Bit i of a mask says that field i takes its alternate value.
  const variants = Array.from({ length: 1 << BAR_IDENTITY_FIELDS.length }, (_, mask) => ({
    mask,
    identity: Object.fromEntries(BAR_IDENTITY_FIELDS.map((field, i) => [
      field,
      (mask & (1 << i)) === 0 ? IDENTITY[field] : ALTERNATE[field],
    ])) as unknown as BarIdentity,
  }));
  assert.equal(new Set(variants.map((v) => barIdentityKey(v.identity))).size, variants.length);

  for (const left of variants) {
    const copy = { ...left.identity };
    assert.ok(sameBarIdentity(left.identity, copy), "reflexive by value, mask " + left.mask);
    assert.equal(barIdentityKey(copy), barIdentityKey(left.identity));
    assert.deepEqual(
      barIdentityKey(left.identity).split("|"),
      ["bar-identity/v1", ...BAR_IDENTITY_FIELDS.map((field) => String(left.identity[field]))],
    );
    for (const right of variants) {
      const expected: BarIdentityField[] = BAR_IDENTITY_FIELDS.filter((_, i) => ((left.mask ^ right.mask) & (1 << i)) !== 0);
      assert.deepEqual(barIdentityDifferences(left.identity, right.identity), expected);
      assert.equal(sameBarIdentity(left.identity, right.identity), expected.length === 0);
      assert.equal(sameBarIdentity(right.identity, left.identity), expected.length === 0);
      assert.equal(barIdentityKey(left.identity) === barIdentityKey(right.identity), expected.length === 0);
    }
  }
});

test("identity bounds are inclusive and unknown properties never enter a key", () => {
  const atBounds: Partial<BarIdentity>[] = [
    { asset: "2".repeat(32) },
    { asset: "2".repeat(44) },
    { venue: "a" },
    { venue: "a".repeat(32) },
    { quoteDecimals: 0 },
    { quoteDecimals: 255 },
    { dataVersion: "7" },
    { dataVersion: "v".repeat(64) },
  ];
  for (const change of atBounds) {
    const identity = { ...IDENTITY, ...change };
    assert.equal(resolveBarIdentity(identity).status, "available", JSON.stringify(change));
    assert.equal(barIdentityKey(identity).split("|").length, 1 + BAR_IDENTITY_FIELDS.length);
  }
  for (const asset of ["2".repeat(31), "2".repeat(45)]) {
    assert.throws(() => barIdentityKey({ ...IDENTITY, asset }), /asset must be a base58/);
  }
  assert.throws(() => barIdentityKey({ ...IDENTITY, venue: "pumpswap-" }), /venue/);
  for (const quoteDecimals of [NaN, Infinity]) {
    assert.throws(() => barIdentityKey({ ...IDENTITY, quoteDecimals }), /quoteDecimals/);
  }

  const extended = { ...IDENTITY, pool: "another-pool" } as BarIdentity;
  assert.equal(barIdentityKey(extended), barIdentityKey(IDENTITY));
  assert.ok(sameBarIdentity(extended, IDENTITY));
  const resolved = resolveBarIdentity(extended);
  assert.equal(resolved.status, "available");
  if (resolved.status === "available") assert.deepEqual(Object.keys(resolved.identity), [...BAR_IDENTITY_FIELDS]);
});

test("combining refuses a mismatch in any identity field, in either order", () => {
  const base = seriesFor(IDENTITY, [300]);
  for (const field of BAR_IDENTITY_FIELDS) {
    const other = seriesFor({ ...IDENTITY, [field]: ALTERNATE[field] } as BarIdentity, [300]);
    assert.doesNotThrow(() => assertBarSeries(other), field);
    const refused = { status: "refused", reason: "identity-mismatch", fields: [field] };
    assert.deepEqual(combineBarSeries(base, other), refused, field);
    assert.deepEqual(combineBarSeries(other, base), refused, field);
  }
  // A mismatch is reported before bar conflicts, with all fields in canonical order.
  const far = seriesFor({ ...IDENTITY, dataVersion: "trades@9", venue: "meteora-dbc" }, [300]);
  far.bars[0]!.trades = 99;
  assert.deepEqual(combineBarSeries(base, far), {
    status: "refused",
    reason: "identity-mismatch",
    fields: ["venue", "dataVersion"],
  });
  // Bars cannot be filed under an identity they contradict.
  const contradictions: [BarIdentity, RegExp][] = [
    [{ ...IDENTITY, quoteMint: USDC }, /quote mint/],
    [{ ...IDENTITY, quoteDecimals: 6 }, /quote precision/],
    [{ ...IDENTITY, interval: "1d" }, /not aligned to the 1d interval/],
  ];
  for (const [identity, message] of contradictions) {
    assert.throws(() => assertBarSeries({ identity, bars: base.bars }), message);
    assert.throws(() => combineBarSeries(base, { identity, bars: base.bars }), message);
  }
});

test("every bar value takes part in conflict detection, and all conflicts are listed", () => {
  const base: BarSeries = { identity: IDENTITY, bars: [bar(60), bar(120), bar(180)] };
  const changes: Partial<Candle>[] = [
    { open: 2.5 },
    { high: 4 },
    { low: 0.5 },
    { close: 2.5 },
    { volumeBase: 11n },
    { volumeQuote: 101n },
    { trades: 5 },
  ];
  for (const change of changes) {
    const other: BarSeries = { identity: IDENTITY, bars: [bar(60), bar(120, change), bar(180)] };
    const refused = { status: "refused", reason: "conflicting-bars", times: [120] };
    assert.deepEqual(combineBarSeries(base, other), refused, Object.keys(change).join());
    assert.deepEqual(combineBarSeries(other, base), refused, Object.keys(change).join());
  }
  const twice: BarSeries = { identity: IDENTITY, bars: [bar(60, { trades: 1 }), bar(180, { trades: 2 })] };
  assert.deepEqual(combineBarSeries(base, twice), { status: "refused", reason: "conflicting-bars", times: [60, 180] });
});

test("a successful combination is order independent, idempotent and detached from inputs", () => {
  const left: BarSeries = deepFreeze({ identity: { ...IDENTITY }, bars: [bar(60), bar(180), bar(240)] });
  const right: BarSeries = deepFreeze({ identity: { ...IDENTITY }, bars: [bar(120), bar(180), bar(300)] });
  const forward = combineBarSeries(left, right);
  assert.deepEqual(forward, combineBarSeries(right, left));
  assert.equal(forward.status, "combined");
  if (forward.status !== "combined") return;
  assert.deepEqual(forward.series.bars, [bar(60), bar(120), bar(180), bar(240), bar(300)]);
  assert.deepEqual(combineBarSeries(forward.series, forward.series), forward);
  assert.deepEqual(combineBarSeries(forward.series, left), forward);
  // Frozen inputs give unfrozen copies, so neither the identity nor any bar is an input object.
  assert.notEqual(forward.series.identity, left.identity);
  for (const item of forward.series.bars) assert.equal(Object.isFrozen(item), false);
});

test("the slot cap holds for every interval and limits windows, not series length", () => {
  for (const [interval, size] of Object.entries(INTERVAL_SECONDS) as [Interval, number][]) {
    const series = seriesFor({ ...IDENTITY, interval }, []);
    const from = 7 * size;
    const slots = barSlots(series, from, from + MAX_BAR_SLOTS * size);
    assert.equal(slots.length, 10_000, interval);
    assert.equal(slots.at(-1)!.time, from + 9_999 * size, interval);
    assert.throws(() => barSlots(series, from, from + (MAX_BAR_SLOTS + 1) * size), /exceeds 10000 slots/, interval);
  }
  // Current behavior: MAX_BAR_SLOTS bounds a display window only. A longer series is still valid.
  const long = seriesFor(IDENTITY, Array.from({ length: MAX_BAR_SLOTS + 1 }, (_, i) => i * 60));
  assert.doesNotThrow(() => assertBarSeries(long));
  const combined = combineBarSeries(long, seriesFor(IDENTITY, []));
  assert.equal(combined.status === "combined" ? combined.series.bars.length : -1, MAX_BAR_SLOTS + 1);
});

test("a non-numeric trade count fails the series checks and never reaches a combination", () => {
  // NaN !== NaN, so an admitted bar would be reported as a conflict with its own copy.
  const series: BarSeries = { identity: IDENTITY, bars: [bar(60, { trades: NaN })] };
  const refused = { message: "bar at 60 trade count must be a nonnegative safe integer" };
  assert.throws(() => assertBarSeries(series), refused);
  assert.throws(() => combineBarSeries(series, series), refused);
});

const SERIES: DrawingSeries = Object.freeze({ mint: "SyntheticMintA", quoteMint: null });

/** Valid anchors and text for one drawing of each kind. */
const SHAPES: Readonly<Record<DrawingKind, { anchors: DrawingAnchor[]; text?: string }>> = deepFreeze({
  "trend-line": { anchors: [{ time: 60, price: 1 }, { time: 120, price: 2 }] },
  "horizontal-line": { anchors: [{ time: 60, price: 1 }] },
  "vertical-line": { anchors: [{ time: 60, price: 1 }] },
  rectangle: { anchors: [{ time: 60, price: 1 }, { time: 120, price: 2 }] },
  text: { anchors: [{ time: 60, price: 1 }], text: "synthetic" },
});

function addKind(set: DrawingSet, kind: DrawingKind): DrawingSet {
  return applyDrawingEdit(set, { type: "add", kind, ...SHAPES[kind] });
}

function oneOfEach(): DrawingSet {
  return DRAWING_KINDS.reduce(addKind, emptyDrawings(SERIES));
}

test("add and move enforce the exact anchor count of every kind", () => {
  assert.deepEqual(DRAWING_ANCHOR_COUNT, {
    "trend-line": 2,
    "horizontal-line": 1,
    "vertical-line": 1,
    rectangle: 2,
    text: 1,
  });
  assert.ok(Object.isFrozen(DRAWING_ANCHOR_COUNT) && Object.isFrozen(DRAWING_KINDS));
  const full = oneOfEach();
  const pool: DrawingAnchor[] = [{ time: 60, price: 1 }, { time: 120, price: 2 }, { time: 180, price: 3 }];
  DRAWING_KINDS.forEach((kind, position) => {
    const id = "d" + (position + 1);
    for (let count = 0; count <= pool.length; count += 1) {
      const anchors = pool.slice(0, count);
      const text = SHAPES[kind].text;
      const edits: DrawingEdit[] = [
        { type: "add", kind, anchors, ...(text === undefined ? {} : { text }) },
        { type: "move", id, anchors },
      ];
      for (const edit of edits) {
        if (count === DRAWING_ANCHOR_COUNT[kind]) {
          assert.doesNotThrow(() => applyDrawingEdit(full, edit), kind + " " + edit.type);
        } else {
          assert.throws(() => applyDrawingEdit(full, edit), /takes [12] anchor/, kind + " " + edit.type + " " + count);
        }
      }
    }
  });
});

test("every anchor is checked and only time and price are stored", () => {
  const full = oneOfEach();
  for (const [kind, id] of [["trend-line", "d1"], ["rectangle", "d4"]] as const) {
    const good = SHAPES[kind].anchors[0]!;
    for (const second of [{ time: -1, price: 2 }, { time: 120, price: NaN }, { time: 120.5, price: 2 }]) {
      assert.throws(() => applyDrawingEdit(full, { type: "add", kind, anchors: [good, second] }), /drawing anchor/);
      assert.throws(() => applyDrawingEdit(full, { type: "move", id, anchors: [good, second] }), /drawing anchor/);
    }
  }
  const loaded = [{ time: 600, price: 5, size: 9, side: "buy" }] as unknown as DrawingAnchor[];
  const added = applyDrawingEdit(full, { type: "add", kind: "vertical-line", anchors: loaded });
  const moved = applyDrawingEdit(full, { type: "move", id: "d3", anchors: loaded });
  for (const stored of [added.drawings.at(-1)!.anchors[0], moved.drawings[2]!.anchors[0]]) {
    assert.deepEqual(stored, { time: 600, price: 5 });
  }
});

test("every edit kind leaves its frozen input intact and returns a frozen set", () => {
  const before = oneOfEach();
  const snapshot = JSON.stringify(drawingsDocument(before));
  const edits: DrawingEdit[] = [
    { type: "add", kind: "text", anchors: [{ time: 1, price: 1 }], text: "more" },
    { type: "move", id: "d2", anchors: [{ time: 9, price: 9 }] },
    { type: "set-text", id: "d5", text: "changed" },
    { type: "remove", id: "d1" },
    { type: "clear" },
  ];
  for (const edit of edits) {
    const after = applyDrawingEdit(before, edit);
    assert.notEqual(after, before, edit.type);
    assert.notDeepEqual(after, before, edit.type);
    assert.equal(JSON.stringify(drawingsDocument(before)), snapshot, edit.type);
    assert.ok(Object.isFrozen(after) && Object.isFrozen(after.series) && Object.isFrozen(after.drawings), edit.type);
    for (const drawing of after.drawings) {
      assert.ok(Object.isFrozen(drawing) && Object.isFrozen(drawing.anchors), edit.type + " " + drawing.id);
      assert.ok(drawing.anchors.every((anchor) => Object.isFrozen(anchor)), edit.type + " " + drawing.id);
    }
  }
});

test("starting a history copies a set and freezes every copied drawing and array", () => {
  const stored: Drawing = { id: "d1", kind: "vertical-line", anchors: [{ time: 1, price: 1 }] };
  const drawings: Drawing[] = [stored];
  const set: DrawingSet = { series: { mint: "SyntheticMintA", quoteMint: null }, nextId: 2, drawings };
  const history = startHistory(set);

  assert.equal(Object.isFrozen(set), false);
  assert.notEqual(history.present, set);
  assert.notEqual(history.present.series, set.series);
  drawings.push({ ...stored, id: "d2" });
  set.series.mint = "SyntheticMintB";
  assert.equal(history.present.drawings.length, 1);
  assert.equal(history.present.series.mint, "SyntheticMintA");
  // The caller's own drawing is copied too, and only that copy is frozen.
  const copied = history.present.drawings[0]!;
  assert.notEqual(copied, stored);
  assert.notEqual(copied.anchors, stored.anchors);
  assert.notEqual(copied.anchors[0], stored.anchors[0]);
  assert.ok(Object.isFrozen(copied) && Object.isFrozen(copied.anchors) && Object.isFrozen(copied.anchors[0]));
  assert.ok(!Object.isFrozen(stored) && !Object.isFrozen(stored.anchors) && !Object.isFrozen(stored.anchors[0]));
  stored.anchors[0]!.price = 99;
  stored.kind = "horizontal-line";
  assert.deepEqual(copied, { id: "d1", kind: "vertical-line", anchors: [{ time: 1, price: 1 }] });

  assert.ok(Object.isFrozen(history) && Object.isFrozen(history.present));
  assert.deepEqual([history.past.length, history.future.length], [0, 0]);
  for (const list of [history.past, history.future, history.present.drawings]) {
    assert.throws(() => (list as unknown[]).push(null), TypeError);
  }
});

test("a full set refuses only additions, including through a history", () => {
  let set = emptyDrawings(SERIES);
  for (let i = 0; i < MAX_DRAWINGS; i += 1) set = addKind(set, DRAWING_KINDS[i % DRAWING_KINDS.length]!);
  assert.equal(set.drawings.length, 500);
  for (const kind of DRAWING_KINDS) assert.throws(() => addKind(set, kind), /at most 500/, kind);

  const moved = applyDrawingEdit(set, { type: "move", id: "d2", anchors: [{ time: 5, price: 5 }] });
  const retexted = applyDrawingEdit(set, { type: "set-text", id: "d500", text: "still editable" });
  assert.equal(moved.drawings.length, MAX_DRAWINGS);
  assert.equal(retexted.drawings[499]!.text, "still editable");
  assert.equal(applyDrawingEdit(set, { type: "clear" }).drawings.length, 0);

  const history = startHistory(set);
  assert.throws(() => editHistory(history, { type: "add", kind: "text", ...SHAPES.text }), /at most 500/);
  assert.deepEqual([history.past.length, history.present.nextId], [0, 501]);

  // A set over the bound cannot start a history. An addition to it gives the same error.
  const extra: Drawing = { ...set.drawings[0]!, id: "d501" };
  const over: DrawingSet = { series: SERIES, nextId: 502, drawings: [...set.drawings, extra] };
  const refused = { message: "a drawing set holds at most 500" };
  assert.throws(() => startHistory(over), refused);
  assert.throws(() => addKind(over, "text"), refused);
});

test("an exhausted id counter refuses, and its last set cannot be read back", () => {
  const set: DrawingSet = { series: SERIES, nextId: Number.MAX_SAFE_INTEGER, drawings: [] };
  const last = addKind(set, "vertical-line");
  assert.equal(last.drawings[0]!.id, "d9007199254740991");
  assert.throws(() => addKind(last, "vertical-line"), /id counter exhausted/);
  for (const nextId of [0, -1, 1.5, NaN]) {
    assert.throws(() => addKind({ ...set, nextId }, "vertical-line"), /id counter exhausted/, String(nextId));
  }
  // Current behavior: the final nextId is no longer a safe integer, so the reader refuses it.
  const result = readDrawingsDocument(drawingsDocument(last), SERIES);
  assert.equal(result.status === "unavailable" && result.reason, "invalid-drawings");
});

test("the text bound and control character rule hold on add and on retext", () => {
  assert.equal(MAX_TEXT_LENGTH, 280);
  const base = addKind(emptyDrawings(SERIES), "text");
  const both = (text: string): DrawingEdit[] => [
    { type: "add", kind: "text", anchors: [{ time: 1, price: 1 }], text },
    { type: "set-text", id: "d1", text },
  ];
  // The bound counts UTF-16 code units, so one astral symbol costs two units.
  for (const text of ["x".repeat(280), "\u{1F680}".repeat(140), "  padded  "]) {
    for (const edit of both(text)) assert.equal(applyDrawingEdit(base, edit).drawings.at(-1)!.text, text);
  }
  for (const text of ["x".repeat(281), "\u{1F680}".repeat(141)]) {
    for (const edit of both(text)) assert.throws(() => applyDrawingEdit(base, edit), /longer than 280/);
  }
  // C0, DEL and C1 controls.
  for (const code of [...Array.from({ length: 32 }, (_, i) => i), ...Array.from({ length: 33 }, (_, i) => 127 + i)]) {
    for (const edit of both("a" + String.fromCharCode(code) + "b")) {
      assert.throws(() => applyDrawingEdit(base, edit), /must not contain control characters/, "code " + code);
    }
  }
  // Bidirectional marks, embeddings, overrides and isolates.
  for (const code of [0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069]) {
    for (const edit of both("a" + String.fromCharCode(code) + "b")) {
      assert.throws(() => applyDrawingEdit(base, edit), /must not contain bidirectional control characters/, "code " + code);
    }
  }
});

test("bounded history drops the oldest steps and never rewrites earlier values", () => {
  assert.equal(MAX_HISTORY, 100);
  const vertical: DrawingEdit = { type: "add", kind: "vertical-line", ...SHAPES["vertical-line"] };
  let history: DrawingHistory = startHistory(emptyDrawings(SERIES));
  for (let i = 0; i < MAX_HISTORY + 3; i += 1) history = editHistory(history, vertical);
  // The three oldest states (0, 1 and 2 drawings) are gone; order is oldest first.
  assert.deepEqual(history.past.map((set) => set.drawings.length), Array.from({ length: 100 }, (_, i) => i + 3));

  const kept = history;
  const oldest = kept.past[0];
  const undone = undoDrawing(kept);
  assert.equal(undone.status, "ok");
  if (undone.status !== "ok") return;
  assert.equal(undone.value.present, kept.past[99]);
  assert.equal(undone.value.future[0], kept.present);
  const redone = redoDrawing(undone.value);
  assert.equal(redone.status, "ok");
  if (redone.status !== "ok") return;
  assert.deepEqual(redone.value, kept);
  for (const value of [undone.value, redone.value]) {
    assert.ok(Object.isFrozen(value) && Object.isFrozen(value.past) && Object.isFrozen(value.future));
  }
  const branched = editHistory(undone.value, vertical);
  assert.deepEqual([branched.past.length, branched.future.length], [100, 0]);
  assert.equal(branched.past[0], oldest);
  assert.deepEqual([kept.past.length, kept.present.drawings.length, undone.value.future.length], [100, 103, 1]);

  // Redo applies the same bound to a history already holding the most undo steps.
  const forward = redoDrawing({ past: kept.past, present: kept.present, future: [emptyDrawings(SERIES)] });
  assert.equal(forward.status === "ok" ? forward.value.past.length : -1, 100);
  assert.equal(forward.status === "ok" ? forward.value.past[0] : null, kept.past[1]);
});

const CHART = { ...IDENTITY };

function source(id: string, bars: Candle[]): ChartCandleSource {
  return { id, identity: CHART, candles: bars };
}

function note(id: string, time: number): Annotation {
  return { id, time, kind: "note", audience: "public", label: "synthetic note" };
}

function auditInput(over: Partial<ChartCandleAnnotationInput> = {}): ChartCandleAnnotationInput {
  return { identity: CHART, sources: [], annotations: [], request: { audience: "public" }, ...over };
}

test("auditing three overlapping sources gives exact sums, counts and order", () => {
  const first = source("a", [bar(60), bar(120, { open: 1.5 }), bar(180, { open: 1.25, low: 0.5 })]);
  const second = source("b", [bar(120, { close: 2.5 }), bar(180, { high: 9 }), bar(240)]);
  const third = source("c", [bar(180, { close: 2.75, volumeBase: 0n, volumeQuote: 0n, trades: 0 }), bar(360)]);
  const annotations = [note("late", 480), note("gap", 300), note("tie-2", 119.999), note("tie-1", 119.999), note("on", 360)];
  const input = deepFreeze(auditInput({ sources: [first, second, third], annotations }));
  const summary = summarizeChartCandleAnnotations(input);
  assert.deepEqual(summary, summarizeChartCandleAnnotations(input));
  assertOnlyFiniteNumbers(summary);

  assert.equal(summary.series.status, "merged");
  if (summary.series.status !== "merged") return;
  assert.deepEqual(summary.series.bars.map((item) => item.time), [60, 120, 180, 240, 360]);
  assert.deepEqual(summary.series.overlapTimes, [120, 180]);
  assert.deepEqual(
    summary.series.bars[2],
    bar(180, { open: 1.25, high: 9, low: 0.5, close: 2.75, volumeBase: 20n, volumeQuote: 200n, trades: 8 }),
  );
  assert.deepEqual([summary.series.first, summary.series.last], [60, 360]);

  assert.equal(summary.annotations.status, "available");
  if (summary.annotations.status !== "available") return;
  assert.deepEqual(
    summary.annotations.placements?.map((entry) => [entry.id, entry.bucket, entry.placement]),
    [
      ["tie-2", 60, "observed"],
      ["tie-1", 60, "observed"],
      ["gap", 300, "missing"],
      ["on", 360, "observed"],
      ["late", 480, "outside"],
    ],
  );
  assert.deepEqual(summary.annotations.placementCounts, { observed: 3, missing: 1, outside: 1 });
  assert.equal(summary.annotations.count, 5);
  assert.equal(summary.complete, true);
});

test("a degenerate audit keeps zero, empty and unreadable apart", () => {
  const empty = summarizeChartCandleAnnotations(deepFreeze(auditInput()));
  assertOnlyFiniteNumbers(empty);
  assert.deepEqual(empty.series, { status: "merged", bars: [], first: null, last: null, overlapTimes: [] });
  assert.deepEqual(empty.annotations, {
    status: "available",
    audience: "public",
    count: 0,
    privateActivityCount: 0,
    placements: [],
    placementCounts: { observed: 0, missing: 0, outside: 0 },
  });
  const silent = summarizeChartCandleAnnotations(deepFreeze(auditInput({
    sources: [source("a", [bar(60, { volumeBase: 0n, volumeQuote: 0n, trades: 0 })])],
    annotations: null,
  })));
  assertOnlyFiniteNumbers(silent);
  assert.equal(silent.series.status, "merged");
  if (silent.series.status !== "merged") return;
  assert.deepEqual([silent.series.first, silent.series.last, silent.series.bars[0]!.volumeQuote], [60, 60, 0n]);
  assert.equal(silent.annotations.status, "unavailable");
  assert.equal(silent.complete, false);
});

function compared(id: string, times: number[], baseDecimals = 6): CompareSeriesInput {
  return { id, candles: times.map((time, i) => bar(time, { close: 1 + i, high: 1 + i + 2 })), baseDecimals };
}

test("comparison deltas are exact and ids are partitioned in input order", () => {
  const inputs = [compared("c", [300]), compared("a", [60, 120]), compared("e", []), compared("b", [120, 180])];
  const comparison = deepFreeze(compareSeries(inputs, { basisTime: 90.5 }));
  const summary = summarizeComparison(comparison);
  assert.deepEqual(summary, summarizeComparison(comparison));
  assertOnlyFiniteNumbers(summary);
  assert.equal(summary.seriesCount, 4);
  assert.deepEqual(summary.availableSeriesIds, ["a"]);
  assert.deepEqual(summary.unavailableSeries, [
    { id: "c", reason: "history-starts-after-basis", historyStart: 300, startsAfterBasisBy: 209.5 },
    { id: "e", reason: "series-empty", historyStart: null, startsAfterBasisBy: null },
    { id: "b", reason: "history-starts-after-basis", historyStart: 120, startsAfterBasisBy: 29.5 },
  ]);
  assert.equal(summary.earliestCommonBasisTime, null);

  // A basis past every last candle leaves lines with no points; they stay available and unmoved.
  const past = summarizeComparison(compareSeries([inputs[1]!, inputs[3]!], { basisTime: 900 }));
  assert.deepEqual(past.availableSeriesIds, ["a", "b"]);
  assert.deepEqual(past.basis, { status: "available", basisTime: 900, source: "declared" });
  assert.equal(past.earliestCommonBasisTime, 120);
});

test("a comparison of only empty series has no basis and no invented numbers", () => {
  const summary = summarizeComparison(deepFreeze(compareSeries([compared("x", []), compared("y", [])])));
  assertOnlyFiniteNumbers(summary);
  assert.deepEqual(summary.basis, { status: "unavailable", reason: "no-history" });
  assert.deepEqual(summary.availableSeriesIds, []);
  assert.deepEqual(summary.unavailableSeries.map((entry) => [entry.id, entry.reason, entry.startsAfterBasisBy]), [
    ["x", "series-empty", null],
    ["y", "series-empty", null],
  ]);
  assert.equal(summary.earliestCommonBasisTime, null);
});

test("a comparison altered in any small reported detail is refused", () => {
  const build = (): Comparison => compareSeries([compared("a", [60, 120]), compared("b", [120])], { basisTime: 60 });
  assert.doesNotThrow(() => summarizeComparison(build()));
  const forgeries: [string, RegExp, (comparison: Comparison) => void][] = [
    ["negative zero percent", /performance does not match/, (c) => {
      const line = c.performance.series[0]!;
      if (line.status === "available") line.points[0]!.percent = -0;
    }],
    ["dropped last point", /performance does not match/, (c) => {
      const line = c.performance.series[0]!;
      if (line.status === "available") line.points.pop();
    }],
    ["moved last time", /raw does not match/, (c) => {
      c.raw.series[0]!.lastTime = 180;
    }],
    ["relabelled reason", /performance does not match/, (c) => {
      const line = c.performance.series[1]!;
      if (line.status === "unavailable") line.reason = "series-empty";
    }],
    ["dropped performance line", /performance does not match/, (c) => {
      c.performance.series.pop();
    }],
    ["basis relabelled as derived", /basis does not match/, (c) => {
      c.performance.basis = { status: "available", basisTime: 60, source: "common-start" };
    }],
  ];
  for (const [name, message, forge] of forgeries) {
    const comparison = build();
    const untouched = structuredClone(comparison);
    forge(comparison);
    assert.notDeepEqual(comparison, untouched, name + " must change the comparison");
    assert.throws(() => summarizeComparison(comparison), message, name);
  }
});
