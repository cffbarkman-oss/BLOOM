import assert from "node:assert/strict";
import { test } from "node:test";
import { selectTargets } from "../src/targets.js";

const rows = [{ mint: "a" }, { mint: "b" }, { mint: "c" }];

test("selection keeps row order and reports duplicates once", () => {
  const result = selectTargets(rows, ["c", "a", "a"]);
  assert.deepEqual(result.selected.map((row) => row.mint), ["a", "c"]);
  assert.equal(result.requested, 2);
  assert.deepEqual(result.missing, []);
});

test("a mint with no matching row is reported, so a typo cannot shrink the run silently", () => {
  const result = selectTargets(rows, ["a", "zzz"]);
  assert.deepEqual(result.selected.map((row) => row.mint), ["a"]);
  assert.deepEqual(result.missing, ["zzz"]);
});

test("an empty request selects nothing", () => {
  const result = selectTargets(rows, []);
  assert.equal(result.selected.length, 0);
  assert.equal(result.requested, 0);
});
