import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Candle } from "../src/candles.js";
import * as model from "../src/drawings.js";
import {
  DRAWING_ANCHOR_COUNT,
  DRAWING_KINDS,
  DRAWINGS_FORMAT,
  DRAWINGS_VERSION,
  MAX_DRAWINGS,
  MAX_HISTORY,
  MAX_TEXT_LENGTH,
  anchorCoverage,
  applyDrawingEdit,
  drawingsDocument,
  drawingsInWindow,
  editHistory,
  emptyDrawings,
  readDrawingsDocument,
  redoDrawing,
  startHistory,
  undoDrawing,
  type DrawingAnchor,
  type DrawingEdit,
  type DrawingHistory,
  type DrawingKind,
  type DrawingSeries,
  type DrawingSet,
} from "../src/drawings.js";

// Synthetic series identifiers; not real mints.
const SERIES: DrawingSeries = { mint: "SyntheticMintA", quoteMint: null };
const OTHER: DrawingSeries = { mint: "SyntheticMintB", quoteMint: null };

function at(time: number, price: number): DrawingAnchor {
  return { time, price };
}

function add(set: DrawingSet, kind: DrawingKind, anchors: DrawingAnchor[], text?: string): DrawingSet {
  return applyDrawingEdit(set, { type: "add", kind, anchors, ...(text === undefined ? {} : { text }) });
}

/** One drawing of every kind, ids d1..d5. */
function sample(): DrawingSet {
  let set = emptyDrawings(SERIES);
  set = add(set, "trend-line", [at(60, 1.5), at(180, 2.25)]);
  set = add(set, "horizontal-line", [at(120, 3)]);
  set = add(set, "vertical-line", [at(240, 1)]);
  set = add(set, "rectangle", [at(300, 1), at(420, 0.5)]);
  set = add(set, "text", [at(480, 2)], "breakout?");
  return set;
}

function ok<T>(result: model.DrawingsResult<T>): T {
  assert.equal(result.status, "ok", JSON.stringify(result));
  return (result as { status: "ok"; value: T }).value;
}

function candle(time: number): Candle {
  return { time, open: 1, high: 1, low: 1, close: 1, volumeBase: 1n, volumeQuote: 1n, trades: 1 };
}

describe("chart drawings model", () => {
  test("adds each kind with sequential ids; the input set stays unchanged", () => {
    const empty = emptyDrawings(SERIES);
    const set = sample();
    assert.equal(empty.drawings.length, 0);
    assert.equal(empty.nextId, 1);
    assert.deepEqual(set.drawings.map((d) => [d.id, d.kind, d.anchors.length]), [
      ["d1", "trend-line", 2],
      ["d2", "horizontal-line", 1],
      ["d3", "vertical-line", 1],
      ["d4", "rectangle", 2],
      ["d5", "text", 1],
    ]);
    assert.equal(set.nextId, 6);
    assert.equal(set.drawings[4]?.text, "breakout?");
    assert.equal(set.drawings[0]?.text, undefined);
    assert.ok(Object.isFrozen(set) && Object.isFrozen(set.drawings) && Object.isFrozen(set.drawings[0]));
    assert.ok(Object.isFrozen(set.drawings[0]?.anchors) && Object.isFrozen(set.drawings[0]?.anchors[0]));
    assert.deepEqual(DRAWING_KINDS, Object.keys(DRAWING_ANCHOR_COUNT));
  });

  test("copies anchors, so a caller mutating its input cannot move a stored drawing", () => {
    const anchors = [at(60, 1), at(120, 2)];
    const set = add(emptyDrawings(SERIES), "trend-line", anchors);
    (anchors[0] as DrawingAnchor).price = 99;
    assert.equal(set.drawings[0]?.anchors[0]?.price, 1);
  });

  test("refuses anchors outside the time and price contract", () => {
    const empty = emptyDrawings(SERIES);
    for (const time of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => add(empty, "vertical-line", [at(time, 1)]), /anchor time/);
    }
    for (const price of [0, -1, NaN, Infinity, -Infinity, "1" as unknown as number]) {
      assert.throws(() => add(empty, "horizontal-line", [at(60, price)]), /anchor price/);
    }
    assert.throws(() => add(empty, "vertical-line", [null as unknown as DrawingAnchor]), /anchor/);
    // Edges that are allowed: time zero, the largest safe integer, tiny and large prices.
    assert.doesNotThrow(() => add(empty, "vertical-line", [at(0, Number.MIN_VALUE)]));
    assert.doesNotThrow(() => add(empty, "vertical-line", [at(Number.MAX_SAFE_INTEGER, Number.MAX_VALUE)]));
  });

  test("refuses wrong anchor counts, degenerate shapes and unknown kinds", () => {
    const empty = emptyDrawings(SERIES);
    assert.throws(() => add(empty, "trend-line", [at(60, 1)]), /takes 2 anchor/);
    assert.throws(() => add(empty, "horizontal-line", [at(60, 1), at(120, 1)]), /takes 1 anchor/);
    assert.throws(() => add(empty, "rectangle", []), /takes 2 anchor/);
    assert.throws(() => add(empty, "trend-line", [at(60, 1), at(60, 1)]), /must differ/);
    assert.throws(() => add(empty, "rectangle", [at(60, 1), at(60, 2)]), /both time and price/);
    assert.throws(() => add(empty, "rectangle", [at(60, 1), at(120, 1)]), /both time and price/);
    // A vertical trend line (same time, different price) is a valid line.
    assert.doesNotThrow(() => add(empty, "trend-line", [at(60, 1), at(60, 2)]));
    for (const kind of ["order", "limit-order", "toString", ""]) {
      assert.throws(() => add(empty, kind as DrawingKind, [at(60, 1)]), /unsupported drawing kind/);
    }
    assert.throws(() => applyDrawingEdit(empty, { type: "buy" } as unknown as DrawingEdit), /unsupported drawing edit/);
  });

  test("text is required on text drawings only, bounded and free of control characters", () => {
    const empty = emptyDrawings(SERIES);
    assert.throws(() => add(empty, "text", [at(60, 1)]), /text/);
    assert.throws(() => add(empty, "text", [at(60, 1)], "   "), /nonempty/);
    assert.throws(() => add(empty, "text", [at(60, 1)], "x".repeat(MAX_TEXT_LENGTH + 1)), /longer/);
    assert.throws(() => add(empty, "text", [at(60, 1)], "line\nbreak"), /control/);
    assert.throws(() => add(empty, "text", [at(60, 1)], "bell\u0007"), /control/);
    assert.throws(() => add(empty, "horizontal-line", [at(60, 1)], "label"), /only text drawings/);
    assert.equal(add(empty, "text", [at(60, 1)], "x".repeat(MAX_TEXT_LENGTH)).drawings[0]?.text?.length, MAX_TEXT_LENGTH);
  });

  test("refuses every bidirectional and C1 control on add, on retext and on read", () => {
    const base = add(emptyDrawings(SERIES), "text", [at(60, 1)], "note");
    const good = drawingsDocument(base);
    const bidi: [string, string][] = [
      ["ALM", "\u061c"], ["LRM", "\u200e"], ["RLM", "\u200f"],
      ["LRE", "\u202a"], ["RLE", "\u202b"], ["PDF", "\u202c"], ["LRO", "\u202d"], ["RLO", "\u202e"],
      ["LRI", "\u2066"], ["RLI", "\u2067"], ["FSI", "\u2068"], ["PDI", "\u2069"],
    ];
    const c1 = Array.from({ length: 32 }, (_, i): [string, string] => ["C1 " + (0x80 + i).toString(16), String.fromCharCode(0x80 + i)]);
    const bidiMessage = "drawing text must not contain bidirectional control characters";
    const controlMessage = "drawing text must not contain control characters";
    const cases = [
      ...bidi.map(([name, char]) => ({ name, char, message: bidiMessage })),
      ...c1.map(([name, char]) => ({ name, char, message: controlMessage })),
    ];
    assert.equal(cases.length, 44);
    for (const { name, char, message } of cases) {
      // One hidden character is enough, wherever it sits in the label.
      for (const text of [char + "LOS", "buy " + char + "LOS", "LOS" + char]) {
        assert.throws(() => add(base, "text", [at(60, 1)], text), { message }, name);
        assert.throws(() => applyDrawingEdit(base, { type: "set-text", id: "d1", text }), { message }, name);
        // A shared document cannot carry it past the edit path, not even as a JSON escape.
        const raw = JSON.parse(JSON.stringify({ ...good, drawings: [{ ...good.drawings[0], text }] })) as unknown;
        assert.deepEqual(readDrawingsDocument(raw, SERIES),
          { status: "unavailable", reason: "invalid-drawings", detail: message }, name);
      }
    }
    // A balanced override or isolate pair is refused too, and the refused edits left the set alone.
    for (const text of ["\u202eLOS\u202c", "\u2067LOS\u2069"]) {
      assert.throws(() => add(base, "text", [at(60, 1)], text), { message: bidiMessage });
    }
    assert.equal(base.drawings[0]?.text, "note");
  });

  test("across the basic plane, only the control and bidirectional control characters are refused", () => {
    const base = add(emptyDrawings(SERIES), "text", [at(60, 1)], "note");
    const refused: number[] = [];
    for (let code = 0; code <= 0xffff; code += 1) {
      const text = "a" + String.fromCharCode(code) + "b";
      try {
        assert.equal(applyDrawingEdit(base, { type: "set-text", id: "d1", text }).drawings[0]?.text, text);
      } catch (error) {
        assert.match((error as Error).message, /^drawing text must not contain (bidirectional )?control characters$/);
        refused.push(code);
      }
    }
    const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);
    assert.deepEqual(refused, [
      ...range(0x00, 0x1f), ...range(0x7f, 0x9f), 0x061c, 0x200e, 0x200f, ...range(0x202a, 0x202e), ...range(0x2066, 0x2069),
    ]);
  });

  test("keeps normal multilingual labels, punctuation and emoji byte for byte", () => {
    const base = add(emptyDrawings(SERIES), "text", [at(60, 1)], "note");
    for (const text of [
      "Support @ 1.25 (70%)?",
      "motst\u00e5nd \u2013 n\u00e4sta niv\u00e5", // Swedish with an en dash
      "\u00a0\u00a1soporte!", // the first characters after the C1 block
      "\u0441\u043e\u043f\u0440\u043e\u0442\u0438\u0432\u043b\u0435\u043d\u0438\u0435", // Cyrillic
      "\u652f\u6491\u4f4d \u30b5\u30dd\u30fc\u30c8 \uc9c0\uc9c0\uc120", // Chinese, Japanese, Korean
      "\u05ea\u05de\u05d9\u05db\u05d4 1.25", // Hebrew with a number
      "\u062f\u0639\u0645\u060c \u0645\u0642\u0627\u0648\u0645\u0629 SOL", // Arabic with its comma and a Latin symbol
      "\u0938\u092e\u0930\u094d\u0925\u0928", // Devanagari with a combining sign
      "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645", // Persian needs the zero-width non-joiner
      "\u{1f680} \u2764\ufe0f \u{1f9d1}\u200d\u{1f4bb} \u{1f1f8}\u{1f1ea}", // emoji with a selector, a joiner and a flag
    ]) {
      const set = applyDrawingEdit(add(base, "text", [at(60, 1)], text), { type: "set-text", id: "d1", text });
      assert.deepEqual(set.drawings.map((drawing) => drawing.text), [text, text]);
      const back = ok(readDrawingsDocument(JSON.parse(JSON.stringify(drawingsDocument(set))), SERIES));
      assert.deepEqual(back, set);
    }
  });

  test("moves, retexts, removes and clears by id; removed ids are never reused", () => {
    const set = sample();
    const moved = applyDrawingEdit(set, { type: "move", id: "d1", anchors: [at(0, 1), at(600, 4)] });
    assert.deepEqual(moved.drawings[0]?.anchors, [at(0, 1), at(600, 4)]);
    assert.deepEqual(set.drawings[0]?.anchors, [at(60, 1.5), at(180, 2.25)]);
    assert.throws(() => applyDrawingEdit(set, { type: "move", id: "d1", anchors: [at(0, 1)] }), /takes 2/);
    assert.throws(() => applyDrawingEdit(set, { type: "move", id: "d4", anchors: [at(0, 1), at(0, 2)] }), /rectangle/);

    const retexted = applyDrawingEdit(set, { type: "set-text", id: "d5", text: "support" });
    assert.equal(retexted.drawings[4]?.text, "support");
    assert.throws(() => applyDrawingEdit(set, { type: "set-text", id: "d1", text: "x" }), /only text drawings/);
    assert.throws(() => applyDrawingEdit(set, { type: "set-text", id: "d5", text: "" }), /nonempty/);

    const removed = applyDrawingEdit(set, { type: "remove", id: "d3" });
    assert.deepEqual(removed.drawings.map((d) => d.id), ["d1", "d2", "d4", "d5"]);
    const readded = add(removed, "vertical-line", [at(60, 1)]);
    assert.equal(readded.drawings[readded.drawings.length - 1]?.id, "d6");

    for (const edit of [
      { type: "move", id: "d9", anchors: [at(0, 1)] },
      { type: "set-text", id: "d9", text: "x" },
      { type: "remove", id: "d3" },
    ] as DrawingEdit[]) {
      assert.throws(() => applyDrawingEdit(removed, edit), /no drawing with id/);
    }

    const cleared = applyDrawingEdit(set, { type: "clear" });
    assert.equal(cleared.drawings.length, 0);
    assert.equal(cleared.nextId, set.nextId);
    assert.equal(add(cleared, "vertical-line", [at(60, 1)]).drawings[0]?.id, "d6");
  });

  test("a set holds at most MAX_DRAWINGS drawings", () => {
    let set = emptyDrawings(SERIES);
    for (let i = 0; i < MAX_DRAWINGS; i += 1) set = add(set, "vertical-line", [at(i, 1)]);
    assert.equal(set.drawings.length, MAX_DRAWINGS);
    assert.throws(() => add(set, "vertical-line", [at(0, 1)]), /at most/);
    assert.doesNotThrow(() => add(applyDrawingEdit(set, { type: "remove", id: "d1" }), "vertical-line", [at(0, 1)]));
  });

  test("refuses an invalid series", () => {
    assert.throws(() => emptyDrawings({ mint: "", quoteMint: null }), /mint/);
    assert.throws(() => emptyDrawings({ mint: "A", quoteMint: "" }), /quote mint/);
    assert.throws(() => emptyDrawings(null as unknown as DrawingSeries), /series/);
  });

  test("undo and redo walk the history; an empty side is an explicit unavailable state", () => {
    let history: DrawingHistory = startHistory(emptyDrawings(SERIES));
    assert.deepEqual(undoDrawing(history), { status: "unavailable", reason: "nothing-to-undo" });
    assert.deepEqual(redoDrawing(history), { status: "unavailable", reason: "nothing-to-redo" });

    history = editHistory(history, { type: "add", kind: "horizontal-line", anchors: [at(60, 2)] });
    history = editHistory(history, { type: "add", kind: "vertical-line", anchors: [at(120, 2)] });
    assert.equal(history.present.drawings.length, 2);

    const once = ok(undoDrawing(history));
    assert.deepEqual(once.present.drawings.map((d) => d.id), ["d1"]);
    const twice = ok(undoDrawing(once));
    assert.equal(twice.present.drawings.length, 0);
    assert.equal(undoDrawing(twice).status, "unavailable");

    const again = ok(redoDrawing(ok(redoDrawing(twice))));
    assert.deepEqual(again.present, history.present);
    assert.equal(redoDrawing(again).status, "unavailable");

    // A new edit after an undo drops the redo branch, and ids keep counting from the undone state.
    const branched = editHistory(once, { type: "add", kind: "text", anchors: [at(60, 1)], text: "note" });
    assert.equal(redoDrawing(branched).status, "unavailable");
    assert.deepEqual(branched.present.drawings.map((d) => d.id), ["d1", "d2"]);
  });

  test("a refused edit throws and leaves the history as it was", () => {
    const history = editHistory(startHistory(emptyDrawings(SERIES)), {
      type: "add", kind: "horizontal-line", anchors: [at(60, 2)],
    });
    assert.throws(() => editHistory(history, { type: "remove", id: "d7" }), /no drawing/);
    assert.equal(history.past.length, 1);
    assert.equal(history.present.drawings.length, 1);
  });

  test("the undo history is bounded at MAX_HISTORY steps", () => {
    let history = startHistory(emptyDrawings(SERIES));
    for (let i = 0; i < MAX_HISTORY + 25; i += 1) {
      history = editHistory(history, { type: "add", kind: "vertical-line", anchors: [at(i, 1)] });
    }
    assert.equal(history.past.length, MAX_HISTORY);
    let steps = 0;
    for (let result = undoDrawing(history); result.status === "ok"; result = undoDrawing(result.value)) {
      history = result.value;
      steps += 1;
    }
    assert.equal(steps, MAX_HISTORY);
    assert.equal(history.present.drawings.length, 25);
    let redone = history;
    for (let result = redoDrawing(redone); result.status === "ok"; result = redoDrawing(result.value)) redone = result.value;
    assert.equal(redone.present.drawings.length, MAX_HISTORY + 25);
    assert.equal(redone.past.length, MAX_HISTORY);
  });

  test("the document is canonical: the same set gives the same bytes and reads back equal", () => {
    const set = sample();
    const text = JSON.stringify(drawingsDocument(set));
    assert.equal(JSON.stringify(drawingsDocument(sample())), text);
    assert.equal(
      text,
      '{"format":"bark.chart.drawings","version":1,"series":{"mint":"SyntheticMintA","quoteMint":null},"nextId":6,' +
        '"drawings":[{"id":"d1","kind":"trend-line","anchors":[{"time":60,"price":1.5},{"time":180,"price":2.25}]},' +
        '{"id":"d2","kind":"horizontal-line","anchors":[{"time":120,"price":3}]},' +
        '{"id":"d3","kind":"vertical-line","anchors":[{"time":240,"price":1}]},' +
        '{"id":"d4","kind":"rectangle","anchors":[{"time":300,"price":1},{"time":420,"price":0.5}]},' +
        '{"id":"d5","kind":"text","anchors":[{"time":480,"price":2}],"text":"breakout?"}]}',
    );
    const back = ok(readDrawingsDocument(JSON.parse(text), SERIES));
    assert.deepEqual(back, set);
    assert.equal(JSON.stringify(drawingsDocument(back)), text);
    // A removal gap and a quoted text survive the round trip; the id counter does too.
    const gapped = applyDrawingEdit(applyDrawingEdit(set, { type: "remove", id: "d2" }), {
      type: "set-text", id: "d5", text: "say \"hi\" é",
    });
    const gappedBack = ok(readDrawingsDocument(JSON.parse(JSON.stringify(drawingsDocument(gapped))), SERIES));
    assert.deepEqual(gappedBack, gapped);
    assert.equal(add(gappedBack, "vertical-line", [at(1, 1)]).drawings.at(-1)?.id, "d6");
    // A document for an explicit quote mint reads back for that series only.
    const quoted = { mint: "SyntheticMintA", quoteMint: "SyntheticQuote" };
    assert.equal(readDrawingsDocument(drawingsDocument(emptyDrawings(quoted)), quoted).status, "ok");
    assert.deepEqual(readDrawingsDocument(drawingsDocument(emptyDrawings(quoted)), SERIES), {
      status: "unavailable", reason: "series-mismatch",
    });
  });

  test("reading a document never throws and names why it is unavailable", () => {
    const good = drawingsDocument(sample());
    const reason = (raw: unknown, series: DrawingSeries = SERIES): string => {
      const result = readDrawingsDocument(raw, series);
      return result.status === "ok" ? "ok" : result.reason;
    };
    for (const raw of [null, undefined, 1, "text", [], [good], {}, { ...good, format: "other" }]) {
      assert.equal(reason(raw), "unsupported-format");
    }
    for (const version of [0, 2, "1", null]) assert.equal(reason({ ...good, version }), "unsupported-version");
    assert.equal(reason(good, OTHER), "series-mismatch");
    assert.equal(reason(good, { mint: "SyntheticMintA", quoteMint: "SyntheticQuote" }), "series-mismatch");
    assert.equal(reason(good, { mint: "", quoteMint: null }), "invalid-drawings");

    const broken: unknown[] = [
      { ...good, nextId: 0 },
      { ...good, nextId: 2.5 },
      { ...good, nextId: "6" },
      { ...good, nextId: 5 }, // d5 is not below nextId
      { ...good, drawings: "none" },
      { ...good, drawings: [null] },
      { ...good, series: "SyntheticMintA" },
      { ...good, drawings: [{ ...good.drawings[0], id: "d01" }] },
      { ...good, drawings: [{ ...good.drawings[0], id: "x1" }] },
      { ...good, drawings: [{ ...good.drawings[0], id: 1 }] },
      { ...good, drawings: [good.drawings[1], good.drawings[0]] }, // ids out of order
      { ...good, drawings: [good.drawings[0], good.drawings[0]] }, // duplicate id
      { ...good, drawings: [{ ...good.drawings[0], kind: "order" }] },
      { ...good, drawings: [{ ...good.drawings[0], anchors: "60,1" }] },
      { ...good, drawings: [{ ...good.drawings[0], anchors: [[60, 1], [120, 2]] }] },
      { ...good, drawings: [{ ...good.drawings[0], anchors: [{ time: 60, price: 0 }, { time: 120, price: 1 }] }] },
      { ...good, drawings: [{ ...good.drawings[0], text: "label on a line" }] },
      { ...good, drawings: Array.from({ length: MAX_DRAWINGS + 1 }, () => good.drawings[0]) },
    ];
    for (const raw of broken) assert.equal(reason(raw), "invalid-drawings", JSON.stringify(raw).slice(0, 120));
    const detail = readDrawingsDocument({ ...good, nextId: 0 }, SERIES);
    assert.equal(detail.status === "unavailable" && typeof detail.detail, "string");
  });

  test("refuses unknown fields instead of carrying them, so no order can ride inside a document", () => {
    const good = drawingsDocument(sample());
    const first = good.drawings[0] as Record<string, unknown>;
    const smuggled: unknown[] = [
      { ...good, order: { side: "buy", size: "1" } },
      { ...good, series: { ...good.series, wallet: "SyntheticWallet" } },
      { ...good, drawings: [{ ...first, order: { side: "sell" } }] },
      { ...good, drawings: [{ ...first, alert: true }] },
      { ...good, drawings: [{ ...first, anchors: [{ time: 60, price: 1, size: 5 }, { time: 120, price: 2 }] }] },
    ];
    for (const raw of smuggled) {
      const result = readDrawingsDocument(raw, SERIES);
      assert.equal(result.status, "unavailable");
      assert.match(result.status === "unavailable" ? result.detail ?? "" : "", /unknown field/);
    }
  });

  test("the module exposes no order, trade, signing or network path", () => {
    const forbidden = /order|trade|buy|sell|swap|sign|send|submit|transaction|wallet|fetch|alert|execute/i;
    const exported = Object.keys(model).sort();
    assert.deepEqual(exported.filter((name) => forbidden.test(name)), []);
    for (const value of Object.values(model)) {
      if (typeof value !== "function") continue;
      const source = value.toString();
      assert.doesNotMatch(source, /\bfetch\s*\(|\bimport\s*\(|\brequire\s*\(|WebSocket|XMLHttpRequest/);
    }
    assert.deepEqual(DRAWING_KINDS, ["trend-line", "horizontal-line", "vertical-line", "rectangle", "text"]);
    assert.ok(DRAWING_KINDS.every((kind) => !forbidden.test(kind)));
    // The document carries exactly these fields, none of which can express an order.
    const document = drawingsDocument(sample());
    assert.deepEqual(Object.keys(document), ["format", "version", "series", "nextId", "drawings"]);
    assert.equal(document.format, DRAWINGS_FORMAT);
    assert.equal(document.version, DRAWINGS_VERSION);
    const fieldNames = document.drawings.flatMap((d) => [
      ...Object.keys(d), ...d.anchors.flatMap((anchor) => Object.keys(anchor)),
    ]);
    assert.deepEqual(fieldNames.filter((name, i) => !fieldNames.slice(0, i).includes(name)).sort(),
      ["anchors", "id", "kind", "price", "text", "time"]);
  });

  test("drawings in a window: a horizontal line spans all time, others by their anchors", () => {
    const set = sample();
    const ids = (from: number, to: number): string[] => drawingsInWindow(set, from, to).map((d) => d.id);
    assert.deepEqual(ids(0, 1_000), ["d1", "d2", "d3", "d4", "d5"]);
    assert.deepEqual(ids(100, 110), ["d1", "d2"]); // inside the trend line's span
    assert.deepEqual(ids(240, 240), ["d2", "d3"]); // exact vertical line time
    assert.deepEqual(ids(181, 239), ["d2"]);
    assert.deepEqual(ids(420, 479), ["d2", "d4"]); // rectangle edge is inclusive
    assert.deepEqual(ids(10_000, 20_000), ["d2"]);
    assert.deepEqual(drawingsInWindow(emptyDrawings(SERIES), 0, 1), []);
    for (const [from, to] of [[2, 1], [NaN, 1], [0, Infinity]] as [number, number][]) {
      assert.throws(() => drawingsInWindow(set, from, to), /window/);
    }
  });

  test("anchor coverage says when an anchor is outside observed candle history", () => {
    const candles = [candle(120), candle(180), candle(300)];
    assert.deepEqual(anchorCoverage(at(60, 1), [], "1m"), { status: "unavailable", reason: "no-candles" });
    assert.deepEqual(anchorCoverage(at(119, 1), candles, "1m"), { status: "unavailable", reason: "before-history" });
    assert.deepEqual(anchorCoverage(at(120, 1), candles, "1m"), { status: "covered" });
    assert.deepEqual(anchorCoverage(at(250, 1), candles, "1m"), { status: "covered" });
    assert.deepEqual(anchorCoverage(at(359, 1), candles, "1m"), { status: "covered" });
    assert.deepEqual(anchorCoverage(at(360, 1), candles, "1m"), { status: "unavailable", reason: "after-history" });
    assert.deepEqual(anchorCoverage(at(360, 1), candles, "5m"), { status: "covered" });
    assert.throws(() => anchorCoverage(at(120, 1), candles, "7m" as "1m"), /interval/);
    assert.throws(() => anchorCoverage(at(-1, 1), candles, "1m"), /anchor time/);
  });
});
