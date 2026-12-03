import assert from "node:assert/strict";
import test from "node:test";
import { PAPER_MODE } from "../src/index.js";

test("paper package identifies a distinct simulation-only mode", () => {
  assert.equal(PAPER_MODE, "paper");
});
