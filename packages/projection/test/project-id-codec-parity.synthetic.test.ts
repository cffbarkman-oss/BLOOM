import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  decodeCursor, encodeCursor, LAUNCHPAD_DISCOVERY_CURSOR_SCOPE, MAX_CURSOR_LENGTH, R1_DISCOVERY_CURSOR_SCOPE,
} from "@bark/api";
import { assertFixtureEvent, FixtureProjectIdError } from "../src/index.js";
import { pumpEvents } from "./fixtures/replay.synthetic.js";

// Synthetic, offline inputs only. The admission check skips the cursor codec for plain ids, so these
// tests hold it to the real codec: the same ids are accepted, refusals are the same, and no other id
// skips the codec.

const base = pumpEvents[0]!;
const scopes = [undefined, LAUNCHPAD_DISCOVERY_CURSOR_SCOPE, R1_DISCOVERY_CURSOR_SCOPE] as const;
/** Spelled out by hand, so a changed source pattern cannot change this list too. */
const PLAIN = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._:-"];
const PLAIN_LIMIT = 128;

type Outcome = "accepted" | FixtureProjectIdError["code"];

function admit(projectId: unknown): Outcome {
  try {
    assertFixtureEvent({ ...base, projectId } as typeof base);
    return "accepted";
  } catch (error) {
    if (error instanceof FixtureProjectIdError) return error.code;
    throw error;
  }
}

/** The full check in its documented order, with the real codec and no shortcut. */
function fullCheck(value: unknown): Outcome {
  if (typeof value !== "string") return "invalid-project-id";
  if (value.length > MAX_CURSOR_LENGTH) return "unrepresentable-project-id";
  if (value.trim() === "" || Buffer.from(value, "utf8").toString("utf8") !== value) return "invalid-project-id";
  for (const scope of scopes) {
    try {
      if (decodeCursor(encodeCursor(value, scope), scope) !== value) return "unrepresentable-project-id";
    } catch (error) {
      if (error instanceof RangeError) return "unrepresentable-project-id";
      throw error;
    }
  }
  return "accepted";
}

/** Everything handed to Buffer.from during `run`. The UTF-8 check and the codec both encode through it,
 * so an empty list means neither of them ran. */
function encoded(t: TestContext, run: () => void): unknown[] {
  const from = t.mock.method(Buffer, "from");
  try {
    run();
    return from.mock.calls.map(call => call.arguments[0] as unknown);
  } finally {
    from.mock.restore();
  }
}

/** Readable name for an id in a failure message. */
const show = (value: unknown): string => typeof value === "string"
  ? JSON.stringify(value.slice(0, 24)) + " (length " + value.length + ")" : typeof value + " " + String(value);

test("the real codec round-trips every plain character in all three scopes", () => {
  assert.equal(new Set(PLAIN).size, 66);
  for (const scope of scopes) {
    for (const id of [...PLAIN, ...PLAIN.map(character => character.repeat(PLAIN_LIMIT)), PLAIN.join("")]) {
      const cursor = encodeCursor(id, scope);
      assert.equal(decodeCursor(cursor, scope), id, String(scope) + " " + show(id));
      // The source's reasons for skipping the codec: no escapes, one byte each, far from the limit.
      assert.equal(JSON.stringify(id), '"' + id + '"');
      assert.equal(Buffer.byteLength(id, "utf8"), id.length);
      assert.ok(cursor.length < MAX_CURSOR_LENGTH / 16, String(scope) + " " + cursor.length);
    }
  }
});

test("plain ids are admitted without running the cursor codec", t => {
  const ids = [...PLAIN, ...PLAIN.map(character => character.repeat(PLAIN_LIMIT)), PLAIN.join(""), base.projectId];
  for (const id of ids) assert.equal(fullCheck(id), "accepted", show(id));
  const outcomes: Outcome[] = [];
  // Two passes, so a pattern that keeps a position between calls is caught.
  assert.deepEqual(encoded(t, () => { for (const id of [...ids, ...ids]) outcomes.push(admit(id)); }), []);
  assert.deepEqual(outcomes, Array(ids.length * 2).fill("accepted"));
});

test("only the listed characters skip the codec, wherever they stand in the id", t => {
  // ASCII, Latin-1 and Latin Extended-A, then lookalikes, line separators, case-folding traps and the two
  // surrogate halves.
  const units = [...Array(0x180).keys(), 0x0430, 0x2010, 0x2028, 0x2029, 0x212a, 0xa789, 0xd800, 0xdfff, 0xfeff, 0xff21, 0xffff];
  let skipped = 0;
  for (const unit of units) {
    const character = String.fromCharCode(unit);
    for (const id of [character, character + "ab", "a" + character + "b", "ab" + character]) {
      let outcome: Outcome | undefined;
      const calls = encoded(t, () => { outcome = admit(id); });
      const name = "unit 0x" + unit.toString(16) + " in " + show(id);
      assert.equal(outcome, fullCheck(id), name);
      if (PLAIN.includes(character)) {
        assert.deepEqual(calls, [], name);
        skipped++;
      } else if (outcome === "accepted") {
        assert.equal(calls[0], id, name);
      }
    }
  }
  assert.equal(skipped, PLAIN.length * 4);
});

test("length 128 is the last one to skip the codec", t => {
  for (const length of [1, 2, 127, 128, 129, 130, 256]) {
    const id = "a".repeat(length);
    let outcome: Outcome | undefined;
    const calls = encoded(t, () => { outcome = admit(id); });
    assert.equal(outcome, "accepted", show(id));
    assert.equal(calls.length === 0, length <= PLAIN_LIMIT, show(id));
  }
});

test("any other accepted id still runs the UTF-8 check and the codec in all three scopes", t => {
  const ids = [
    "a".repeat(PLAIN_LIMIT + 1), "synthetic project", " synthetic", 'synthetic"project', "synthetic\\project",
    "synthetic\u0000project", "synthetic-project\n", "synthétic", "🐾", "synthetic/project", "a".repeat(3_000),
  ];
  for (const id of ids) {
    const codec = encoded(t, () => {
      for (const scope of scopes) assert.equal(decodeCursor(encodeCursor(id, scope), scope), id, show(id));
    });
    assert.ok(codec.length >= scopes.length, show(id));
    let outcome: Outcome | undefined;
    const calls = encoded(t, () => { outcome = admit(id); });
    assert.equal(outcome, "accepted", show(id));
    // The same texts in the same order: first the id itself, then the codec for each scope.
    assert.deepEqual(calls, [id, ...codec], show(id));
  }
});

test("refused ids keep their error code, message and order of checks", () => {
  const invalid = "invalid-project-id";
  const unrepresentable = "unrepresentable-project-id";
  const messages = {
    [invalid]: "Expected explicit project identity with valid UTF-8 text",
    [unrepresentable]: "Project identity exceeds the supported discovery cursor representation",
  };
  const cases: readonly (readonly [unknown, typeof invalid | typeof unrepresentable])[] = [
    ["", invalid], [" ", invalid], [" \t\r\n", invalid], ["\u00a0\u2028", invalid],
    ["\ud800", invalid], ["\udc00", invalid], ["plain\ud800", invalid], ["\udc00\ud800", invalid],
    // Values that would read as a plain id if the pattern saw them before the type check.
    [undefined, invalid], [null, invalid], [7, invalid], [7n, invalid], [true, invalid], [Symbol("plain"), invalid],
    [["plain"], invalid], [new String("plain"), invalid], [{ toString: () => "plain" }, invalid],
    ["a".repeat(MAX_CURSOR_LENGTH), unrepresentable], ["a".repeat(MAX_CURSOR_LENGTH + 1), unrepresentable],
    // The length limit answers before the text check, which answers before the codec.
    [" ".repeat(MAX_CURSOR_LENGTH + 1), unrepresentable], ["\ud800".repeat(MAX_CURSOR_LENGTH + 1), unrepresentable],
    [" ".repeat(MAX_CURSOR_LENGTH), invalid], ["\ud800" + "a".repeat(MAX_CURSOR_LENGTH - 1), invalid],
  ];
  for (const [projectId, code] of cases) {
    const name = typeof projectId === "object" ? "object" : show(projectId);
    assert.equal(fullCheck(projectId), code, name);
    assert.throws(() => assertFixtureEvent({ ...base, projectId } as unknown as typeof base), (error: unknown) => {
      assert.ok(error instanceof FixtureProjectIdError, name);
      assert.equal(error.code, code, name);
      assert.equal(error.message, messages[code], name);
      return true;
    });
  }
});
