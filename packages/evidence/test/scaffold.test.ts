import test from "node:test";
import assert from "node:assert/strict";
import * as evidence from "../src/index.js";

test("evidence workspace loads as ESM", () => {
  assert.equal(typeof evidence, "object");
});
