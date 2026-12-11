import assert from "node:assert/strict";
import { test } from "node:test";
import { isObservationTime } from "../src/source.js";

// Bounded, local, synthetic validation inputs only.
const synthetic = { synthetic: true, huge: "x".repeat(32_768), unsafe: Number.MAX_SAFE_INTEGER + 1, reserved: JSON.parse('{"__proto__":null}') as Record<string, unknown> };

test("synthetic observation-time parser never coerces arbitrary JSON to a timestamp", () => {
  for (const input of [null, [], {}, synthetic.huge, synthetic.unsafe, "-1", synthetic.reserved]) {
    assert.equal(isObservationTime(input), false);
  }
  assert.equal(isObservationTime("2026-01-01T00:00:00.000Z"), true);
});
