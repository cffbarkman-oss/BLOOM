import assert from "node:assert/strict";
import test from "node:test";
import { LIFECYCLE_SCHEMA_VERSION } from "../src/index.js";

test("lifecycle package declares its initial schema version", () => {
  assert.equal(LIFECYCLE_SCHEMA_VERSION, 1);
});
