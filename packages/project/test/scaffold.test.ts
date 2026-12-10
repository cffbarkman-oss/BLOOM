import { test } from "node:test";
import assert from "node:assert/strict";
import * as project from "../src/index.js";

test("project package entry point loads", () => {
  assert.equal(typeof project, "object");
});
