import assert from "node:assert/strict";
import { test } from "node:test";
import { HARNESS_RESULT_LABEL } from "../src/index.js";

test("harness explicitly disclaims provider qualification", () => {
  assert.equal(HARNESS_RESULT_LABEL, "synthetic harness result, not provider qualification");
});
