import assert from "node:assert/strict";
import { test } from "node:test";
import { beliefSplit } from "../src/belief-sentiment.js";

test("the observed page split reproduces the 48% gauge", () => {
  const split = beliefSplit(1_209, 1_318);
  assert.equal(split.total, 2_527);
  assert.equal(split.beliefPct, 48);
});

test("an empty person has no percentage rather than a division by zero", () => {
  assert.equal(beliefSplit(0, 0).beliefPct, null);
  assert.equal(beliefSplit(0, 10).beliefPct, 0);
  assert.equal(beliefSplit(10, 0).beliefPct, 100);
});

test("negative or fractional counts are refused", () => {
  assert.throws(() => beliefSplit(-1, 5), /non-negative/);
  assert.throws(() => beliefSplit(1.5, 5), /non-negative/);
});
