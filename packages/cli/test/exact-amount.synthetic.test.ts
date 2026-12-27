import assert from "node:assert/strict";
import { test } from "node:test";
import { parseExactAmount } from "../src/exact-amount.js";

test("exact CLI amounts accept only safe numeric base units", () => {
  assert.equal(parseExactAmount(Number.MAX_SAFE_INTEGER, 0), 9007199254740991n);
  for (const value of [9007199254740992, -1, -0, 1.5, NaN, Infinity]) {
    assert.throws(() => parseExactAmount(value, 0, "amount"), /amount.*non-negative safe integer/);
  }
  assert.throws(() => parseExactAmount(0.1, 9, "amount"), /amount.*decimal string/);
});
