import assert from "node:assert/strict";
import test from "node:test";
import {
  confusableSkeleton, foldText, MAX_TEXT_LENGTH, MAX_TITLE_LENGTH, SearchIndex, tokenize,
  type SearchDocument,
} from "../src/index.js";

const refused = { name: "RangeError", message: "invalid search text" };
const readers = [foldText, tokenize, confusableSkeleton] as const;
// A single UTF-16 unit that NFKC expands to 18 units.
const LIGATURE = "\u{FDFA}";

function rejects(value: string): void {
  for (const read of readers) assert.throws(() => read(value), refused, read.name);
}

test("the input bound is exactly 4096 units", () => {
  assert.equal(MAX_TEXT_LENGTH, 4096);
  const limit = "A".repeat(4096);
  assert.equal(foldText(limit), "a".repeat(4096));
  assert.deepEqual(tokenize(limit), ["a".repeat(4096)]);
  assert.equal(confusableSkeleton(limit), "a".repeat(4096));
  rejects("a".repeat(4097));
});

test("compatibility expansion cannot exceed the bound", () => {
  assert.equal(foldText(LIGATURE).length, 18);
  rejects(LIGATURE.repeat(4096));
});

test("the folded length is bounded to the exact unit", () => {
  // 227 ligatures give 4086 units, so ten more ASCII units reach the limit.
  const limit = LIGATURE.repeat(227) + "a".repeat(10);
  assert.equal(foldText(limit).length, 4096);
  assert.ok(tokenize(limit).join(" ").length <= 4096);
  assert.ok(confusableSkeleton(limit).length <= 4096);
  assert.throws(() => foldText(limit + "a"), refused);
  assert.throws(() => tokenize(limit + "a"), refused);
  rejects(LIGATURE.repeat(228));
});

test("expansion by case folding after NFKC is bounded too", () => {
  // NFKC keeps U+0130, and lowercasing then makes it two units.
  assert.equal(foldText("\u{130}".repeat(2048)).length, 4096);
  rejects("\u{130}".repeat(2049));
});

test("a skeleton longer than its folded text is refused", () => {
  // U+1F50 folds to one unit, while its skeleton needs two units.
  const letter = "\u{1F50}";
  assert.equal(foldText(letter.repeat(4096)).length, 4096);
  assert.equal(confusableSkeleton(letter.repeat(2048)).length, 4096);
  assert.throws(() => confusableSkeleton(letter.repeat(2049)), refused);
});

test("lone surrogates fail and a surrogate pair passes", () => {
  for (const value of ["\ud800", "\udc00", "a\ud800b", "\udc00\ud800"]) rejects(value);
  // Mathematical bold capital A is one pair that folds to a single letter.
  assert.equal(foldText("\u{1D400}"), "a");
  assert.deepEqual(tokenize("\u{1D400}"), ["a"]);
  assert.equal(confusableSkeleton("\u{1D400}"), "a");
  // A pair is two units for the bound.
  assert.equal(foldText("\u{20000}".repeat(2048)).length, 4096);
  rejects("\u{20000}".repeat(2048) + "a");
});

test("an index update that expands past the bound leaves no stale search row", () => {
  const index = new SearchIndex();
  const audience = { viewerId: null, canView: () => true };
  const row: SearchDocument = {
    synthetic: true, kind: "token", id: "bounded", title: "Orchard", ticker: null, text: "",
    address: null, ownerId: null, visibility: "public", state: "visible",
    observedAt: null, barkLaunched: false, verifiedProject: null,
  };
  index.upsert(row);
  assert.equal(index.search("orchard", audience).total, 1);
  // The raw title fits the title limit, while its folded form does not.
  const title = "Orchard " + LIGATURE.repeat(300);
  assert.ok(title.length <= MAX_TITLE_LENGTH);
  assert.throws(() => index.upsert({ ...row, title }), refused);
  assert.equal(index.search("orchard", audience).total, 0);
});
