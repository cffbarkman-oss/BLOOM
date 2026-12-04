import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { decodeCursor, encodeCursor, MAX_CURSOR_LENGTH, paginate } from "../src/pagination.js";

/**
 * The trades envelope is what a bot consumes.
 *
 * The shape is deliberately small - items, and a cursor only when there is a next page - and every
 * part of it is load-bearing: a cursor that appears on the last page causes an infinite poll, and a
 * cursor that disappears early silently truncates history.
 */

const items = Array.from({ length: 10 }, (_, index) => ({ id: "item-" + index }));

test("the envelope has items and a cursor only when more remain", () => {
  const first = paginate(items, 4);
  assert.deepEqual(Object.keys(first).sort(), ["items", "nextCursor"]);
  assert.equal(first.items.length, 4);
  assert.equal(typeof first.nextCursor, "string");

  const second = paginate(items, 4, first.nextCursor);
  assert.equal(second.items.length, 4);
  assert.equal(second.items[0]?.id, "item-4", "the cursor is exclusive, not inclusive");

  const third = paginate(items, 4, second.nextCursor);
  assert.equal(third.items.length, 2);
  assert.equal("nextCursor" in third, false, "no cursor on the last page");
});

test("an empty result is an empty items array with no cursor", () => {
  const page = paginate([], 10);
  assert.deepEqual(page.items, []);
  assert.equal("nextCursor" in page, false);
});

test("the limit is clamped rather than trusted", () => {
  assert.equal(paginate(items, 0).items.length, 1, "zero becomes one");
  assert.equal(paginate(items, -5).items.length, 1, "negative becomes one");
  assert.equal(paginate(items, 10_000).items.length, 10, "huge returns what exists");
});

test("an unreadable cursor starts from the beginning rather than failing", () => {
  const page = paginate(items, 3, "not-a-real-cursor");
  assert.equal(page.items[0]?.id, "item-0");
});

test("a cursor for an item that no longer exists starts from the beginning", () => {
  const first = paginate(items, 3);
  const evicted = items.slice(3);
  const page = paginate(evicted, 3, first.nextCursor);
  // the cursor points at item-2, which is gone; the safe answer is the start, not an error
  assert.equal(page.items[0]?.id, "item-3");
});

test("paging through everything visits each item exactly once", () => {
  const seen: string[] = [];
  let cursor: string | undefined;
  for (let guard = 0; guard < 20; guard += 1) {
    const page = paginate(items, 3, cursor);
    seen.push(...page.items.map((item) => item.id));
    if (page.nextCursor === undefined) break;
    cursor = page.nextCursor;
  }
  assert.deepEqual(seen, items.map((item) => item.id));
});

test("scoped cursor positions round-trip, including Unicode IDs", () => {
  fc.assert(fc.property(fc.string({ minLength: 1, maxLength: 128, unit: "binary" }), position => {
    const cursor = encodeCursor(position, "/trades");
    assert.equal(decodeCursor(cursor, "/trades"), position);
    assert.equal(decodeCursor(cursor, "/launchpad/discovery"), null);
    assert.equal(decodeCursor(cursor), null);
  }));
});

test("cursor contract rejects noncanonical and out-of-budget representations", () => {
  const cursor = encodeCursor("synthetic-item");
  assert.equal(decodeCursor(cursor + " "), null, "accidental whitespace is not part of the cursor");
  assert.equal(decodeCursor(""), null);
  assert.equal(decodeCursor("a".repeat(MAX_CURSOR_LENGTH + 1)), null);
  assert.throws(() => encodeCursor("a".repeat(MAX_CURSOR_LENGTH)), RangeError);
});
