import assert from "node:assert/strict";
import test from "node:test";
import { evaluateF3RetryVector, f3RetryVectors, f3RetryExpected } from "../src/f3-retry.synthetic.js";

for (const vector of f3RetryVectors) {
  test("F3 Table D independent synthetic vector " + vector.id, () => {
    assert.equal(vector.synthetic, true);
    assert.deepEqual(evaluateF3RetryVector(vector.input), f3RetryExpected[vector.id]);
  });
}

test("F3 Table D independent expectations cover every fixed vector", () => {
  assert.deepEqual(f3RetryVectors.map(vector => vector.id).sort(), Object.keys(f3RetryExpected).sort());
  assert.equal(new Set(f3RetryVectors.map(vector => vector.id)).size, f3RetryVectors.length);
});
