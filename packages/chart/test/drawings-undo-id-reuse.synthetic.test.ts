import assert from "node:assert/strict";
import { test } from "node:test";
import {
  drawingsDocument,
  editHistory,
  emptyDrawings,
  MAX_HISTORY,
  readDrawingsDocument,
  redoDrawing,
  startHistory,
  undoDrawing,
  type DrawingEdit,
  type DrawingHistory,
  type DrawingsResult,
  type DrawingSeries,
  type DrawingSet,
} from "../src/drawings.js";

// Synthetic inputs only: the series and all notes are made up.
// Each added note gets a label no other note has, and no edit below changes a label.
// The label is therefore the drawing's true identity, independent of the id under test.

const SERIES: DrawingSeries = { mint: "SyntheticMintA", quoteMint: null };

type Step = "add" | "move" | "remove" | "clear" | "undo" | "redo";

interface Session {
  history: DrawingHistory;
  /** Every id ever handed out, with the label of the drawing that got it. Never forgets one. */
  owners: Readonly<Record<string, string>>;
  added: number;
}

function ok<T>(result: DrawingsResult<T>): T {
  assert.equal(result.status, "ok", JSON.stringify(result));
  return (result as { status: "ok"; value: T }).value;
}

function ids(set: DrawingSet): string[] {
  return set.drawings.map((drawing) => drawing.id);
}

function open(set: DrawingSet = emptyDrawings(SERIES)): Session {
  return { history: startHistory(set), owners: {}, added: 0 };
}

/** The edit a step stands for. Move and remove act on the oldest drawing; null when there is none. */
function editFor(step: Step, session: Session): DrawingEdit | null {
  const target = session.history.present.drawings[0];
  if (step === "add") {
    return { type: "add", kind: "text", anchors: [{ time: 60, price: 1 }], text: "note " + (session.added + 1) };
  }
  if (step === "clear") return { type: "clear" };
  if (target === undefined) return null;
  if (step === "remove") return { type: "remove", id: target.id };
  return { type: "move", id: target.id, anchors: [{ time: (target.anchors[0]?.time ?? 0) + 60, price: 2 }] };
}

/** Takes one step and checks every promise about it; null when the step does not apply. */
function take(session: Session, step: Step, path: string): Session | null {
  const before = session.history;
  if (step === "undo" || step === "redo") {
    const result = step === "undo" ? undoDrawing(before) : redoDrawing(before);
    const expected = step === "undo" ? before.past.at(-1) : before.future[0];
    if (expected === undefined) {
      assert.equal(result.status, "unavailable", path);
      return null;
    }
    // Undo and redo hand back the stored set itself, not an adjusted copy.
    const history = ok(result);
    assert.equal(history.present, expected, path);
    return { ...session, history };
  }

  const edit = editFor(step, session);
  if (edit === null) return null;
  const history = editHistory(before, edit);
  const { present } = history;
  // The undo step is the previous present set itself, with its own counter.
  assert.equal(history.past.at(-1), before.present, path);
  assert.equal(history.future.length, 0, path);
  assert.ok(Object.isFrozen(present) && Object.isFrozen(present.series) && Object.isFrozen(present.drawings), path);
  assert.deepEqual(present.series, SERIES, path);

  let { owners, added } = session;
  if (step === "add") {
    const drawing = present.drawings.at(-1);
    assert.ok(drawing?.text !== undefined, path);
    assert.equal(owners[drawing.id], undefined, path + ": " + drawing.id + " was already given out");
    added += 1;
    owners = { ...owners, [drawing.id]: drawing.text };
    // No number is skipped either: a counter that jumps ahead is also wrong.
    assert.equal(drawing.id, "d" + added, path);
  }
  assert.equal(present.nextId, added + 1, path);
  for (const drawing of present.drawings) assert.equal(drawing.text, owners[drawing.id], path + ": " + drawing.id);
  return { history, owners, added };
}

/** Runs a sequence in which every step must apply. */
function run(steps: readonly Step[], from: Session = open()): Session {
  let session = from;
  for (const [position, step] of steps.entries()) {
    const path = steps.slice(0, position + 1).join(", ");
    const next = take(session, step, path);
    assert.ok(next !== null, "step does not apply: " + path);
    session = next;
  }
  return session;
}

const SEQUENCES: readonly { steps: readonly Step[]; left: readonly string[] }[] = [
  { steps: ["add", "add", "undo", "add"], left: ["d1", "d3"] },
  { steps: ["add", "add", "undo", "undo", "add"], left: ["d3"] },
  { steps: ["add", "add", "undo", "move", "add"], left: ["d1", "d3"] },
  { steps: ["add", "add", "undo", "remove", "add"], left: ["d3"] },
  { steps: ["add", "add", "undo", "clear", "add"], left: ["d3"] },
  { steps: ["add", "add", "undo", "redo", "add"], left: ["d1", "d2", "d3"] },
  // Two steps are undone and only one is redone: the last still counts.
  { steps: ["add", "add", "add", "undo", "undo", "redo", "add"], left: ["d1", "d2", "d4"] },
  // Two branches in a row, then one that goes back below both of them.
  { steps: ["add", "add", "undo", "add", "undo", "add"], left: ["d1", "d4"] },
  { steps: ["add", "add", "undo", "add", "undo", "undo", "add"], left: ["d4"] },
  // The move drops the redo steps, and is then undone itself.
  { steps: ["add", "add", "undo", "move", "undo", "add"], left: ["d1", "d3"] },
];

for (const { steps, left } of SEQUENCES) {
  test("ids stay unique: " + steps.join(", "), () => {
    assert.deepEqual(ids(run(steps).history.present), left);
  });
}

test("no sequence of up to seven steps gives one id to two drawings", () => {
  const all: readonly Step[] = ["add", "move", "remove", "clear", "undo", "redo"];
  let sequences = 0;
  let branches = 0;
  const explore = (session: Session, path: string, depth: number): void => {
    if (depth === 0) return;
    for (const step of all) {
      const next = take(session, step, path + " " + step);
      if (next === null) continue;
      sequences += 1;
      if (step === "add" && session.history.future.length > 0) branches += 1;
      explore(next, path + " " + step, depth - 1);
    }
  };
  explore(open(), "", 7);
  // Guards against a walk that quietly stops visiting the tested case.
  assert.ok(sequences > 10_000, String(sequences));
  assert.ok(branches > 500, String(branches));
});

test("changing a note's text after an undo also keeps the undone id used", () => {
  const undone = run(["add", "add", "undo"]).history;
  const retexted = editHistory(undone, { type: "set-text", id: "d1", text: "renamed" });
  assert.equal(retexted.present.nextId, 3);
  const added = editHistory(retexted, { type: "add", kind: "horizontal-line", anchors: [{ time: 60, price: 1 }] });
  assert.deepEqual(ids(added.present), ["d1", "d3"]);
});

test("ids stay unique when the history is full and its oldest steps are gone", () => {
  assert.equal(MAX_HISTORY, 100);
  const repeat = (step: Step, count: number): Step[] => Array.from({ length: count }, () => step);
  const full = run(repeat("add", MAX_HISTORY + 5));
  assert.equal(full.history.past.length, MAX_HISTORY);

  const bottom = run(repeat("undo", MAX_HISTORY), full);
  assert.equal(undoDrawing(bottom.history).status, "unavailable");
  assert.equal(bottom.history.future.length, MAX_HISTORY);
  assert.deepEqual([bottom.history.present.drawings.length, bottom.history.present.nextId], [5, 6]);
  // The highest counter sits in the farthest redo step here.
  assert.deepEqual(ids(run(["add"], bottom).history.present), ["d1", "d2", "d3", "d4", "d5", "d106"]);
  assert.deepEqual(ids(run(["clear", "add"], bottom).history.present), ["d106"]);

  // A branch at the bound drops one oldest step and still counts on.
  const branched = run(["undo", "add", "add"], full);
  assert.equal(branched.history.past.length, MAX_HISTORY);
  assert.deepEqual(ids(branched.history.present).slice(-2), ["d106", "d107"]);
});

test("undo and redo return the same sets after a branch as before it", () => {
  const { history } = run(["add", "add"]);
  const undone = ok(undoDrawing(history));
  const restored = undone.present;
  assert.deepEqual([ids(restored), restored.nextId], [["d1"], 2]);
  assert.equal(ok(redoDrawing(undone)).present, history.present);

  const branched = editHistory(undone, { type: "clear" });
  const back = ok(undoDrawing(branched));
  assert.equal(back.present, restored);
  assert.deepEqual([ids(back.present), back.present.nextId], [["d1"], 2]);
  assert.deepEqual(ok(redoDrawing(back)), branched);
});

test("a refused edit after an undo changes nothing and keeps redo", () => {
  const undone = run(["add", "add", "undo"]).history;
  const { past, present, future } = undone;
  const refused: [DrawingEdit, RegExp][] = [
    [{ type: "move", id: "d2", anchors: [{ time: 60, price: 1 }] }, /no drawing with id d2/],
    [{ type: "remove", id: "d2" }, /no drawing with id d2/],
    [{ type: "add", kind: "text", anchors: [{ time: 60, price: 0 }], text: "note" }, /anchor price/],
    [{ type: "set-text", id: "d1", text: "" }, /nonempty/],
    [{ type: "buy" } as unknown as DrawingEdit, /unsupported drawing edit/],
  ];
  for (const [edit, message] of refused) assert.throws(() => editHistory(undone, edit), message);
  assert.ok(undone.past === past && undone.present === present && undone.future === future);
  assert.deepEqual([past.length, present.nextId, future.length], [1, 2, 1]);
  assert.deepEqual(ids(ok(redoDrawing(undone)).present), ["d1", "d2"]);
});

test("undoing the last possible id does not hand it out again", () => {
  const last: DrawingSet = { series: SERIES, nextId: Number.MAX_SAFE_INTEGER, drawings: [] };
  const add: DrawingEdit = { type: "add", kind: "vertical-line", anchors: [{ time: 60, price: 1 }] };
  const used = editHistory(startHistory(last), add);
  assert.deepEqual(ids(used.present), ["d9007199254740991"]);
  const undone = ok(undoDrawing(used));
  assert.throws(() => editHistory(undone, add), { message: "drawing id counter exhausted" });
  assert.deepEqual([undone.present.nextId, undone.future.length], [Number.MAX_SAFE_INTEGER, 1]);
});

test("a document saved after a branch carries the higher counter through a reload", () => {
  const branched = run(["add", "add", "undo", "move"]).history;
  const reload = (set: DrawingSet): DrawingSet =>
    ok(readDrawingsDocument(JSON.parse(JSON.stringify(drawingsDocument(set))), SERIES));
  assert.equal(reload(branched.present).nextId, 3);
  // Known limit: after an undo the document still stores the restored, lower counter.
  assert.equal(reload(run(["add", "add", "undo"]).history.present).nextId, 2);
});
