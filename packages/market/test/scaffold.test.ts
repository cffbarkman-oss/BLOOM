import { test } from "node:test";
import assert from "node:assert/strict";
import { discoveryRows } from "../src/index.js";

test("market workspace exports the projection reader adapter", () => {
  assert.equal(typeof discoveryRows, "function");
});
