import { test } from "node:test";
import assert from "node:assert/strict";
import * as curve from "../src/index.js";

test("curve package entry point loads", () => {
  assert.equal(typeof curve, "object");
});
