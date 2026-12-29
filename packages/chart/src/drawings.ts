/**
 * Drawings.
 *
 * The data model behind user drawings on a chart: trend lines, horizontal and vertical lines,
 * rectangles and text notes, each anchored in time and price. It is pure and local. Every edit
 * returns a new value, undo and redo live in an in-memory history, and the only way out of the
 * module is a canonical, JSON-safe document (fixed key order, numbers and strings only) that the
 * caller turns into text and keeps where it likes. The module itself reads and writes no text.
 *
 * A drawing is an annotation, not an instruction. A line at a price is not an order, an alert or
 * an executable price, and nothing here can create one: the module imports nothing and exposes no
 * order, signing or network path. A serialised set that carries any field this model does not know
 * is refused rather than passed through, so an order cannot ride along inside a layout.
 *
 * Reading never throws: a document that is malformed, from another format or version, or for
 * another series comes back as an explicit `unavailable` result with a reason, never as an empty
 * set that would look like "the user drew nothing".
 */

import { INTERVAL_SECONDS, isInterval, type Candle, type Interval } from "./candles.js";

export type DrawingKind = "trend-line" | "horizontal-line" | "vertical-line" | "rectangle" | "text";

export const DRAWING_KINDS: readonly DrawingKind[] = Object.freeze([
  "trend-line",
  "horizontal-line",
  "vertical-line",
  "rectangle",
  "text",
]);

/** How many anchors each kind takes. */
export const DRAWING_ANCHOR_COUNT: Readonly<Record<DrawingKind, number>> = Object.freeze({
  "trend-line": 2,
  "horizontal-line": 1,
  "vertical-line": 1,
  rectangle: 2,
  text: 1,
});

/** Upper bounds that keep a stored set and its history small. */
export const MAX_DRAWINGS = 500;
export const MAX_TEXT_LENGTH = 280;
export const MAX_HISTORY = 100;

export const DRAWINGS_FORMAT = "bark.chart.drawings";
export const DRAWINGS_VERSION = 1;

export interface DrawingAnchor {
  /** Unix seconds, a nonnegative safe integer (the same clock as candle times). */
  time: number;
  /** Raw quote units per base unit, as a float for display (the same unit as candle prices). */
  price: number;
}

export interface Drawing {
  /** Assigned by the set, `d<n>`, never reused within a set. */
  id: string;
  kind: DrawingKind;
  anchors: readonly DrawingAnchor[];
  /** Only for `text` drawings. */
  text?: string;
}

/** The series a set of drawings belongs to; a set is never shown on another series. */
export interface DrawingSeries {
  mint: string;
  /** Explicit quote mint, or null for an implicit quote (as in `Candle.quoteMint`). */
  quoteMint: string | null;
}

export interface DrawingSet {
  series: DrawingSeries;
  /** Next id number; only grows, so a removed drawing's id is never handed out again. */
  nextId: number;
  drawings: readonly Drawing[];
}

export interface DrawingHistory {
  past: readonly DrawingSet[];
  present: DrawingSet;
  future: readonly DrawingSet[];
}

export type DrawingEdit =
  | { type: "add"; kind: DrawingKind; anchors: readonly DrawingAnchor[]; text?: string }
  | { type: "move"; id: string; anchors: readonly DrawingAnchor[] }
  | { type: "set-text"; id: string; text: string }
  | { type: "remove"; id: string }
  | { type: "clear" };

export type DrawingsUnavailableReason =
  | "unsupported-format"
  | "unsupported-version"
  | "series-mismatch"
  | "invalid-drawings"
  | "nothing-to-undo"
  | "nothing-to-redo";

export type DrawingsResult<T> =
  | { status: "ok"; value: T }
  | { status: "unavailable"; reason: DrawingsUnavailableReason; detail?: string };

export type AnchorCoverage =
  | { status: "covered" }
  | { status: "unavailable"; reason: "no-candles" | "before-history" | "after-history" };

function isDrawingKind(value: unknown): value is DrawingKind {
  return typeof value === "string" && Object.hasOwn(DRAWING_ANCHOR_COUNT, value);
}

function assertSeries(series: DrawingSeries): void {
  if (series === null || typeof series !== "object") throw new Error("drawing series must be an object");
  if (typeof series.mint !== "string" || series.mint.length === 0) {
    throw new Error("drawing series mint must be a nonempty string");
  }
  if (series.quoteMint !== null && (typeof series.quoteMint !== "string" || series.quoteMint.length === 0)) {
    throw new Error("drawing series quote mint must be a nonempty string or null");
  }
}

function assertAnchor(anchor: DrawingAnchor): void {
  if (anchor === null || typeof anchor !== "object") throw new Error("drawing anchor must be an object");
  if (!Number.isSafeInteger(anchor.time) || anchor.time < 0) {
    throw new Error("drawing anchor time must be a nonnegative safe integer");
  }
  if (typeof anchor.price !== "number" || !Number.isFinite(anchor.price) || anchor.price <= 0) {
    throw new Error("drawing anchor price must be a positive finite number");
  }
}

/** Every Unicode control character: C0 (U+0000 to U+001F), DEL (U+007F) and C1 (U+0080 to U+009F). */
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f-\u009f]/;

/**
 * Every Unicode bidirectional control: marks (U+061C, U+200E, U+200F), embeddings and overrides
 * (U+202A to U+202E), isolates (U+2066 to U+2069). They are invisible and reorder the text around
 * them: U+202E makes a stored "LOS" read as "SOL". Hebrew and Arabic letters carry their own
 * direction and need none of these.
 */
const BIDI_CONTROL = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

function assertText(text: unknown): asserts text is string {
  if (typeof text !== "string" || text.trim().length === 0) {
    throw new Error("drawing text must be a nonempty string");
  }
  if (text.length > MAX_TEXT_LENGTH) throw new Error("drawing text is longer than " + MAX_TEXT_LENGTH);
  // Neither kind has a place in a chart label: each would let a note disguise its content.
  if (CONTROL_CHARACTER.test(text)) throw new Error("drawing text must not contain control characters");
  if (BIDI_CONTROL.test(text)) throw new Error("drawing text must not contain bidirectional control characters");
}

/** A frozen copy of the anchors that holds only their time and price. */
function copyAnchors(anchors: readonly DrawingAnchor[]): readonly DrawingAnchor[] {
  return Object.freeze(anchors.map((anchor) => Object.freeze({ time: anchor.time, price: anchor.price })));
}

/** Validates the anchors (and text) of one drawing; returns a frozen copy of the anchors. */
function checkShape(kind: DrawingKind, anchors: readonly DrawingAnchor[], text: unknown): readonly DrawingAnchor[] {
  if (!isDrawingKind(kind)) throw new Error("unsupported drawing kind");
  if (!Array.isArray(anchors) || anchors.length !== DRAWING_ANCHOR_COUNT[kind]) {
    throw new Error(kind + " takes " + DRAWING_ANCHOR_COUNT[kind] + " anchor(s)");
  }
  // Not forEach: it skips a hole in the list, and the copy would keep that hole.
  for (const anchor of anchors) assertAnchor(anchor);
  const [a, b] = anchors;
  if (kind === "trend-line" && a !== undefined && b !== undefined && a.time === b.time && a.price === b.price) {
    throw new Error("trend-line anchors must differ");
  }
  if (kind === "rectangle" && a !== undefined && b !== undefined && (a.time === b.time || a.price === b.price)) {
    throw new Error("rectangle anchors must differ in both time and price");
  }
  if (kind === "text") assertText(text);
  else if (text !== undefined) throw new Error("only text drawings carry text");
  return copyAnchors(anchors);
}

/** The one size rule, shared by an addition, the document reader and the start of a history. */
function assertDrawingCount(count: number): void {
  if (count > MAX_DRAWINGS) throw new Error("a drawing set holds at most " + MAX_DRAWINGS);
}

function freezeDrawing(drawing: Drawing): Drawing {
  return Object.freeze({ ...drawing });
}

/**
 * Validates one drawing by the rules an edit and the document reader apply. Returns a frozen copy. It
 * shares nothing with the input and holds only the fields of the model.
 */
function checkedCopy(drawing: Drawing, afterId: number, nextId: number): Drawing {
  if (!isPlainObject(drawing)) throw new Error("drawing must be an object");
  const { id, kind, anchors, text } = drawing;
  checkId(id, afterId, nextId);
  const copied = checkShape(kind, anchors, text);
  return Object.freeze({ id, kind, anchors: copied, ...(text === undefined ? {} : { text }) });
}

/** Freezes the set and its list. The drawings are shared, so an edit copies only the one it changes. */
function freezeSet(set: DrawingSet): DrawingSet {
  return Object.freeze({
    series: Object.freeze({ mint: set.series.mint, quoteMint: set.series.quoteMint }),
    nextId: set.nextId,
    drawings: Object.freeze([...set.drawings]),
  });
}

/** An empty set for one series. */
export function emptyDrawings(series: DrawingSeries): DrawingSet {
  assertSeries(series);
  return freezeSet({ series, nextId: 1, drawings: [] });
}

function positionOf(set: DrawingSet, id: string): number {
  for (let position = 0; position < set.drawings.length; position += 1) {
    if (set.drawings[position]?.id === id) return position;
  }
  throw new Error("no drawing with id " + String(id));
}

/**
 * Applies one edit and returns the new set. Throws on a refused edit (bad anchors, unknown id,
 * full set); the input set is never changed.
 */
export function applyDrawingEdit(set: DrawingSet, edit: DrawingEdit): DrawingSet {
  switch (edit.type) {
    case "add": {
      assertDrawingCount(set.drawings.length + 1);
      if (!Number.isSafeInteger(set.nextId) || set.nextId < 1) throw new Error("drawing id counter exhausted");
      const anchors = checkShape(edit.kind, edit.anchors, edit.text);
      const drawing: Drawing = {
        id: "d" + set.nextId,
        kind: edit.kind,
        anchors,
        ...(edit.kind === "text" ? { text: edit.text as string } : {}),
      };
      return freezeSet({ series: set.series, nextId: set.nextId + 1, drawings: [...set.drawings, freezeDrawing(drawing)] });
    }
    case "move": {
      const index = positionOf(set, edit.id);
      const current = set.drawings[index] as Drawing;
      const anchors = checkShape(current.kind, edit.anchors, current.text);
      const drawings = [...set.drawings];
      drawings[index] = freezeDrawing({ ...current, anchors });
      return freezeSet({ ...set, drawings });
    }
    case "set-text": {
      const index = positionOf(set, edit.id);
      const current = set.drawings[index] as Drawing;
      if (current.kind !== "text") throw new Error("only text drawings carry text");
      assertText(edit.text);
      const drawings = [...set.drawings];
      drawings[index] = freezeDrawing({ ...current, text: edit.text });
      return freezeSet({ ...set, drawings });
    }
    case "remove": {
      const index = positionOf(set, edit.id);
      return freezeSet({ ...set, drawings: set.drawings.filter((_, i) => i !== index) });
    }
    case "clear":
      return freezeSet({ ...set, drawings: [] });
    default:
      throw new Error("unsupported drawing edit");
  }
}

/**
 * A history whose present is a copy of the given set, with nothing to undo or redo. A set may be
 * hand-built, so each drawing and its anchors are copied and frozen too. Later changes by the
 * caller then reach neither the present nor an undo step.
 *
 * Throws on a set over `MAX_DRAWINGS` and on a set with a malformed drawing: a shape an edit would
 * refuse, or an id the document reader would refuse. The error names every malformed drawing by its
 * position, so a caller can report or repair them all at once. None is kept, dropped or repaired here.
 */
export function startHistory(set: DrawingSet): DrawingHistory {
  const { series, nextId, drawings } = set;
  if (!Array.isArray(drawings)) throw new Error("drawings must be an array");
  assertDrawingCount(drawings.length);
  const copies: Drawing[] = [];
  const problems: string[] = [];
  for (let position = 0; position < drawings.length; position += 1) {
    const previous = copies[copies.length - 1];
    try {
      copies.push(checkedCopy(drawings[position] as Drawing, previous === undefined ? 0 : idNumberOf(previous), nextId));
    } catch (error) {
      problems.push("position " + position + ": " + (error as Error).message);
    }
  }
  if (problems.length > 0) throw new Error("malformed drawing at " + problems.join("; "));
  const present = freezeSet({ series, nextId, drawings: copies });
  return Object.freeze({ past: Object.freeze([]), present, future: Object.freeze([]) });
}

/**
 * Applies an edit as a new undo step. Any redo steps are dropped, as in every editor. The oldest
 * undo step is dropped past `MAX_HISTORY`, so a long session stays bounded.
 *
 * Undo restores an earlier set with its earlier `nextId`, while the undone sets in `future` still
 * hold the ids handed out since. Counting on from the restored value would give a new drawing the
 * id of an undone one, and a selection or note keyed by that id would then point at the wrong
 * drawing. So each edit counts on from the highest `nextId` in the present or the redo steps. Every
 * edit type carries it over, because any edit drops the redo steps and with them the only record
 * of the higher counter. The undo step keeps the present set itself, so undo returns that object.
 */
export function editHistory(history: DrawingHistory, edit: DrawingEdit): DrawingHistory {
  let nextId = history.present.nextId;
  for (const undone of history.future) {
    if (undone.nextId > nextId) nextId = undone.nextId;
  }
  const base = nextId === history.present.nextId ? history.present : freezeSet({ ...history.present, nextId });
  const present = applyDrawingEdit(base, edit);
  const past = [...history.past, history.present].slice(-MAX_HISTORY);
  return Object.freeze({ past: Object.freeze(past), present, future: Object.freeze([]) });
}

export function undoDrawing(history: DrawingHistory): DrawingsResult<DrawingHistory> {
  const previous = history.past[history.past.length - 1];
  if (previous === undefined) return { status: "unavailable", reason: "nothing-to-undo" };
  return {
    status: "ok",
    value: Object.freeze({
      past: Object.freeze(history.past.slice(0, -1)),
      present: previous,
      future: Object.freeze([history.present, ...history.future]),
    }),
  };
}

export function redoDrawing(history: DrawingHistory): DrawingsResult<DrawingHistory> {
  const next = history.future[0];
  if (next === undefined) return { status: "unavailable", reason: "nothing-to-redo" };
  return {
    status: "ok",
    value: Object.freeze({
      past: Object.freeze([...history.past, history.present].slice(-MAX_HISTORY)),
      present: next,
      future: Object.freeze(history.future.slice(1)),
    }),
  };
}

/** The canonical document for one set, as JSON-safe plain data. */
export interface DrawingsDocument {
  format: typeof DRAWINGS_FORMAT;
  version: typeof DRAWINGS_VERSION;
  series: DrawingSeries;
  nextId: number;
  drawings: { id: string; kind: DrawingKind; anchors: DrawingAnchor[]; text?: string }[];
}

/**
 * The document for a set, with a fixed key order, so the same set always gives the same bytes
 * under `JSON.stringify`. It holds anchors, text and ids only: no order, size or account field.
 */
export function drawingsDocument(set: DrawingSet): DrawingsDocument {
  return {
    format: DRAWINGS_FORMAT,
    version: DRAWINGS_VERSION,
    series: { mint: set.series.mint, quoteMint: set.series.quoteMint },
    nextId: set.nextId,
    drawings: set.drawings.map((drawing) => ({
      id: drawing.id,
      kind: drawing.kind,
      anchors: drawing.anchors.map((anchor) => ({ time: anchor.time, price: anchor.price })),
      ...(drawing.text === undefined ? {} : { text: drawing.text }),
    })),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertOnlyKeys(value: Record<string, unknown>, allowed: readonly string[], what: string): void {
  const extra = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extra.length > 0) throw new Error(what + " has unknown field(s): " + extra.join(", "));
}

/** The id rule; `afterId` is the previous drawing's id number (ids strictly increase). */
function checkId(id: unknown, afterId: number, nextId: number): asserts id is string {
  const match = typeof id === "string" ? /^d([1-9][0-9]{0,15})$/.exec(id) : null;
  if (match === null || typeof id !== "string") throw new Error("drawing id must look like d<n>");
  const idNumber = Number(match[1]);
  if (idNumber <= afterId) throw new Error("drawing ids must strictly increase (" + id + ")");
  if (idNumber >= nextId) throw new Error("drawing id " + id + " is not below nextId");
}

/** Reads one drawing from a document; `afterId` is the previous drawing's id number. */
function readDrawing(raw: unknown, afterId: number, nextId: number): Drawing {
  if (!isPlainObject(raw)) throw new Error("drawing must be an object");
  assertOnlyKeys(raw, ["id", "kind", "anchors", "text"], "drawing");
  const id = raw.id;
  checkId(id, afterId, nextId);
  if (!isDrawingKind(raw.kind)) throw new Error("unsupported drawing kind");
  if (!Array.isArray(raw.anchors)) throw new Error("drawing anchors must be an array");
  for (const anchor of raw.anchors) {
    if (!isPlainObject(anchor)) throw new Error("drawing anchor must be an object");
    assertOnlyKeys(anchor, ["time", "price"], "drawing anchor");
  }
  const anchors = checkShape(raw.kind, raw.anchors as DrawingAnchor[], raw.text);
  return freezeDrawing({ id, kind: raw.kind, anchors, ...(raw.text === undefined ? {} : { text: raw.text as string }) });
}

function idNumberOf(drawing: Drawing): number {
  return Number(drawing.id.slice(1));
}

/**
 * Reads a document (already turned from text into plain data by the caller) for the expected
 * series. Never throws: anything that is not a valid set of this format, version and series comes
 * back as `unavailable` with the reason. Unknown fields anywhere are refused, not dropped.
 */
export function readDrawingsDocument(raw: unknown, expected: DrawingSeries): DrawingsResult<DrawingSet> {
  if (!isPlainObject(raw) || raw.format !== DRAWINGS_FORMAT) {
    return { status: "unavailable", reason: "unsupported-format" };
  }
  if (raw.version !== DRAWINGS_VERSION) return { status: "unavailable", reason: "unsupported-version" };
  try {
    assertOnlyKeys(raw, ["format", "version", "series", "nextId", "drawings"], "drawing set");
    if (!isPlainObject(raw.series)) throw new Error("drawing series must be an object");
    assertOnlyKeys(raw.series, ["mint", "quoteMint"], "drawing series");
    const series = { mint: raw.series.mint, quoteMint: raw.series.quoteMint } as DrawingSeries;
    assertSeries(series);
    assertSeries(expected);
    if (series.mint !== expected.mint || series.quoteMint !== expected.quoteMint) {
      return { status: "unavailable", reason: "series-mismatch" };
    }
    const nextId = raw.nextId;
    if (typeof nextId !== "number" || !Number.isSafeInteger(nextId) || nextId < 1) {
      throw new Error("nextId must be a positive safe integer");
    }
    if (!Array.isArray(raw.drawings)) throw new Error("drawings must be an array");
    assertDrawingCount(raw.drawings.length);
    const drawings: Drawing[] = [];
    for (const item of raw.drawings) {
      const previous = drawings[drawings.length - 1];
      drawings.push(readDrawing(item, previous === undefined ? 0 : idNumberOf(previous), nextId));
    }
    return { status: "ok", value: freezeSet({ series, nextId, drawings }) };
  } catch (error) {
    return { status: "unavailable", reason: "invalid-drawings", detail: (error as Error).message };
  }
}

/** The time span a drawing covers; a horizontal line spans all time. */
function timeSpan(drawing: Drawing): [number, number] {
  if (drawing.kind === "horizontal-line") return [0, Number.MAX_SAFE_INTEGER];
  const times = drawing.anchors.map((anchor) => anchor.time);
  return [Math.min(...times), Math.max(...times)];
}

/** Drawings whose time span meets the displayed window [from, to], in set order. */
export function drawingsInWindow(set: DrawingSet, from: number, to: number): Drawing[] {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) {
    throw new Error("drawing window must be finite with from <= to");
  }
  return set.drawings.filter((drawing) => {
    const [start, end] = timeSpan(drawing);
    return end >= from && start <= to;
  });
}

/**
 * Whether an anchor time falls inside the history a candle series covers. A drawing outside the
 * covered history is still kept, but a surface must not present it as sitting on observed data.
 */
export function anchorCoverage(anchor: DrawingAnchor, candles: readonly Candle[], interval: Interval): AnchorCoverage {
  if (!isInterval(interval)) throw new Error("unsupported candle interval");
  assertAnchor(anchor);
  const first = candles[0];
  const last = candles[candles.length - 1];
  if (first === undefined || last === undefined) return { status: "unavailable", reason: "no-candles" };
  if (anchor.time < first.time) return { status: "unavailable", reason: "before-history" };
  if (anchor.time >= last.time + INTERVAL_SECONDS[interval]) return { status: "unavailable", reason: "after-history" };
  return { status: "covered" };
}
