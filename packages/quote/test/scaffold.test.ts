import { test } from "node:test";
import assert from "node:assert/strict";
import * as quote from "../src/index.js";

test("quote package entry point loads", () => {
  assert.equal(typeof quote, "object");
});
