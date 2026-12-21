import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { MAX_CURSOR_LENGTH, decodeCursor, encodeCursor, paginate } from "../src/pagination.js";

// Synthetic, offline fixtures only. Ids and scopes below are made-up labels, not real records.

type Row = { id: string };

/** The bytes the encoder would emit for a tuple, built independently. */
function wireFor(scope: unknown, id: unknown): string {
  return Buffer.from(JSON.stringify([1, scope, id]), "utf8").toString("base64url");
}

/** Independent oracle: only text without a lone surrogate survives a UTF-8 round trip. */
function wellFormed(text: string): boolean {
  return Buffer.from(text, "utf8").toString("utf8") === text;
}

function rows(count: number, prefix = "synthetic-"): Row[] {
  return Array.from({ length: count }, (_, position) => ({ id: prefix + position }));
}

function walk(list: Row[], width: number, scope?: string): string[] {
  const seen: string[] = [];
  let cursor: string | undefined;
  for (let guard = 0; guard <= list.length + 1; guard += 1) {
    const page = paginate(list, width, cursor, scope);
    seen.push(...page.items.map((row) => row.id));
    if (page.nextCursor === undefined) return seen;
    assert.equal(decodeCursor(page.nextCursor, scope), page.items.at(-1)?.id);
    cursor = page.nextCursor;
  }
  assert.fail("paging did not terminate");
}

const loneSurrogates = ["\uD800", "\uDBFF", "\uDC00", "\uDFFF", "tail-\uD83D", "\uDE00-head", "\uDE00\uD83D", "a\uD800b"];
const nonStrings: unknown[] = [42, 0, true, null, ["synthetic"], { length: 1 }, new String("synthetic"), Symbol("synthetic")];

test("encodeCursor refuses lone surrogates in a position", () => {
  for (const id of loneSurrogates) {
    assert.throws(() => encodeCursor(id), (error: unknown) => error instanceof RangeError && /lone UTF-16 surrogate/.test(error.message), JSON.stringify(id));
    assert.throws(() => encodeCursor(id, "/synthetic"), RangeError);
  }
});

test("encodeCursor refuses lone surrogates in a scope", () => {
  for (const scope of loneSurrogates) {
    assert.throws(() => encodeCursor("synthetic-1", scope), (error: unknown) => error instanceof RangeError && /scope/.test(error.message), JSON.stringify(scope));
  }
});

test("encodeCursor refuses non-string positions and scopes with TypeError", () => {
  for (const value of nonStrings) {
    assert.throws(() => encodeCursor(value as string), TypeError, String(typeof value));
    assert.throws(() => encodeCursor("synthetic-1", value as string), TypeError, String(typeof value));
  }
  assert.throws(() => encodeCursor(undefined as unknown as string), TypeError);
  // An explicit undefined scope is the default list scope, as before.
  assert.equal(encodeCursor("synthetic-1", undefined), encodeCursor("synthetic-1"));
});

test("encodeCursor keeps empty and oversized inputs as RangeError", () => {
  assert.throws(() => encodeCursor(""), RangeError);
  assert.throws(() => encodeCursor("synthetic-1", ""), RangeError);
  assert.throws(() => encodeCursor("x".repeat(MAX_CURSOR_LENGTH)), RangeError);
});

test("paired surrogates and other astral text stay valid positions", () => {
  for (const id of ["\uD83D\uDE00", "\uD800\uDC00", "\uDBFF\uDFFF", "é-界-Å", "mixed-\uD83D\uDE80-end"]) {
    const cursor = encodeCursor(id, "/synthetic/\uD83D\uDE00");
    assert.equal(cursor, wireFor("/synthetic/\uD83D\uDE00", id), "the wire format is unchanged");
    assert.equal(decodeCursor(cursor, "/synthetic/\uD83D\uDE00"), id);
  }
  fc.assert(fc.property(fc.integer({ min: 0x10000, max: 0x10FFFF }), (codePoint) => {
    const id = String.fromCodePoint(codePoint);
    assert.equal(decodeCursor(encodeCursor(id)), id);
  }), { seed: 5201, numRuns: 200 });
});

test("decodeCursor refuses a lone surrogate spelled as a JSON escape", () => {
  for (const id of loneSurrogates) {
    const wire = wireFor("list", id);
    assert.match(wire, /^[A-Za-z0-9_-]+$/, "JSON escapes keep the forged cursor inside the alphabet");
    assert.equal(decodeCursor(wire), null, JSON.stringify(id));
  }
});

test("decodeCursor refuses an escaped spelling of a valid surrogate pair", () => {
  const canonical = encodeCursor("\uD83D\uDE00");
  const escaped = Buffer.from('[1,"list","\\ud83d\\ude00"]', "utf8").toString("base64url");
  assert.notEqual(escaped, canonical);
  assert.equal(decodeCursor(canonical), "\uD83D\uDE00");
  assert.equal(decodeCursor(escaped), null, "only the canonical encoding names a position");
});

test("decodeCursor returns null for an invalid expected scope", () => {
  const forged = wireFor("\uD800", "synthetic-1");
  assert.equal(decodeCursor(forged, "\uD800"), null, "a lone-surrogate scope matches no list");
  const cursor = encodeCursor("synthetic-1");
  for (const scope of ["", ...nonStrings]) {
    assert.equal(decodeCursor(cursor, scope as string), null, String(typeof scope));
  }
  assert.equal(decodeCursor(cursor, undefined), "synthetic-1", "undefined still means the default scope");
});

test("decodeCursor refuses surrogates and characters outside the base64url alphabet", () => {
  const cursor = encodeCursor("synthetic-1");
  const variants = [
    "\uD800", "\uDC00", "\uD83D\uDE00", cursor + "\uD800", "\uDFFF" + cursor, cursor.slice(0, 4) + "\uD83D\uDE00" + cursor.slice(4),
    cursor + "=", cursor + "==", "ab+c", "ab/c", cursor.replace(/^./, "."), " " + cursor, cursor + "\n",
  ];
  for (const wire of variants) assert.equal(decodeCursor(wire), null, JSON.stringify(wire));
});

test("decodeCursor refuses base64url that does not decode to the canonical bytes", () => {
  // One leftover character holds only six bits, never a whole byte.
  for (const wire of ["A", "AAAAA", encodeCursor("synthetic-1") + "A", encodeCursor("synthetic-1") + "AAAA"]) {
    assert.equal(decodeCursor(wire), null, wire);
  }
  // Flipping the lowest bit of a final partial group keeps the decoded bytes but not the spelling.
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const id = ["synthetic-1", "synthetic-22", "synthetic-333"].find((candidate) => encodeCursor(candidate).length % 4 !== 0);
  assert.ok(id !== undefined, "a fixture id with a partial final group exists");
  const cursor = encodeCursor(id);
  const last = alphabet.indexOf(cursor.at(-1) ?? "");
  const tampered = cursor.slice(0, -1) + alphabet[last ^ 1];
  assert.deepEqual(Buffer.from(tampered, "base64url"), Buffer.from(cursor, "base64url"));
  assert.notEqual(tampered, cursor);
  assert.equal(decodeCursor(cursor), id);
  assert.equal(decodeCursor(tampered), null);
});

test("the codec accepts exactly the strings it emits, lone surrogates included", () => {
  const unit = fc.oneof(
    fc.integer({ min: 0xD800, max: 0xDFFF }),
    fc.integer({ min: 0, max: 0xFFFF }),
  ).map((code) => String.fromCharCode(code));
  fc.assert(fc.property(fc.string({ unit, minLength: 0, maxLength: 24 }), (id) => {
    const wire = wireFor("list", id);
    const representable = id.length > 0 && wellFormed(id) && wire.length <= MAX_CURSOR_LENGTH;
    if (representable) {
      assert.equal(encodeCursor(id), wire);
      assert.equal(decodeCursor(wire), id);
    } else {
      assert.throws(() => encodeCursor(id), RangeError);
      assert.equal(decodeCursor(wire), null);
    }
  }), { seed: 5202, numRuns: 400 });
});

test("inserting one surrogate unit into valid text always makes it unencodable", () => {
  fc.assert(fc.property(
    fc.string({ unit: "binary", minLength: 1, maxLength: 40 }),
    fc.nat(),
    fc.integer({ min: 0xD800, max: 0xDFFF }),
    (text, at, code) => {
      const split = at % (text.length + 1);
      const broken = text.slice(0, split) + String.fromCharCode(code) + text.slice(split);
      assert.equal(wellFormed(broken), false);
      assert.throws(() => encodeCursor(broken), RangeError);
      assert.throws(() => encodeCursor("synthetic-1", broken), RangeError);
      assert.equal(decodeCursor(wireFor("list", broken)), null);
    },
  ), { seed: 5203, numRuns: 300 });
});

test("paginate refuses a list that is not an array", () => {
  const notArrays: unknown[] = [
    null, undefined, "synthetic", 7, { length: 2, 0: { id: "a" }, 1: { id: "b" } },
    new Set([{ id: "a" }]), new Uint8Array(3), { items: rows(2) },
  ];
  for (const value of notArrays) {
    assert.throws(() => paginate(value as Row[], 2), (error: unknown) => error instanceof TypeError && /must be an array/.test(error.message), String(value));
  }
});

test("paginate refuses holes instead of silently truncating history", () => {
  const holed = rows(6);
  delete holed[3];
  // Before the guard, page one ended on the hole and dropped its next cursor with items left.
  assert.throws(() => paginate(holed, 4), (error: unknown) => error instanceof TypeError && /index 3 is a hole/.test(error.message));
  const trailing = rows(3);
  trailing.length = 5;
  assert.throws(() => paginate(trailing, 2), /index 3 is a hole/);
  const leading = [, ...rows(2)] as Row[];
  assert.throws(() => paginate(leading, 1), /index 0 is a hole/);
});

test("paginate checks the whole list, not only the requested page", () => {
  const farHole = rows(10);
  delete farHole[9];
  assert.throws(() => paginate(farHole, 2), TypeError);
  const first = paginate(rows(10), 2);
  assert.throws(() => paginate(farHole, 2, first.nextCursor), TypeError);
});

test("paginate refuses null and undefined entries", () => {
  for (const missing of [undefined, null]) {
    const list = rows(5) as (Row | null | undefined)[];
    list[2] = missing;
    assert.throws(() => paginate(list as Row[], 3), (error: unknown) => error instanceof TypeError && /index 2/.test(error.message), String(missing));
  }
});

test("paginate validates the scope even when no next cursor is due", () => {
  const single = rows(2);
  assert.throws(() => paginate(single, 50, undefined, ""), RangeError);
  assert.throws(() => paginate(single, 50, undefined, "\uD800"), RangeError);
  assert.throws(() => paginate([], 50, undefined, "/synthetic\uDC00"), RangeError);
  for (const scope of nonStrings) {
    assert.throws(() => paginate(single, 50, undefined, scope as string), TypeError, String(typeof scope));
  }
});

test("paginate refuses to emit a cursor for a lone-surrogate id", () => {
  const list = [{ id: "synthetic-0" }, { id: "broken-\uD800" }, { id: "synthetic-2" }];
  assert.throws(() => paginate(list, 2), RangeError, "the page that would end on it fails closed");
  assert.deepEqual(paginate(list, 1).items, [{ id: "synthetic-0" }]);
});

test("valid lists still page every item exactly once in order", () => {
  const astral = rows(7, "\uD83D\uDE00-");
  for (const width of [1, 2, 3, 7, 50]) {
    assert.deepEqual(walk(astral, width), astral.map((row) => row.id));
    assert.deepEqual(walk(astral, width, "/synthetic/feed"), astral.map((row) => row.id));
  }
  assert.deepEqual(paginate([], 10), { items: [] });
});

test("an unreadable or foreign cursor still restarts from the first page", () => {
  const list = rows(4);
  for (const cursor of ["not-a-real-cursor", "\uD800", wireFor("list", "\uD800"), encodeCursor("synthetic-1", "/other")]) {
    assert.equal(paginate(list, 2, cursor).items[0]?.id, "synthetic-0", JSON.stringify(cursor));
  }
  assert.equal(paginate(list, 2, 42 as unknown as string).items[0]?.id, "synthetic-0");
});
