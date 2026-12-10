import assert from "node:assert/strict";
import { test } from "node:test";
import { timestamp } from "../src/validate.js";
import { assertNoSecrets } from "../src/secrets.js";

// Bounded, local, synthetic validation inputs only.
const synthetic = { synthetic: true, huge: "x".repeat(32_768), unsafe: Number.MAX_SAFE_INTEGER + 1, reserved: JSON.parse('{"__proto__":null}') as Record<string, unknown> };

test("synthetic support timestamp parser rejects wrong JSON types and invalid timestamp strings", () => {
  for (const input of [null, [], {}, synthetic.huge, synthetic.unsafe, "-1", synthetic.reserved]) {
    assert.throws(() => timestamp(input));
  }
  assert.equal(timestamp("2026-01-01T00:00:00.000Z"), Date.UTC(2026, 0, 1));
});

test("synthetic support input scan handles bounded ordinary JSON data without treating it as verified", () => {
  // This scanner is not a numeric/domain validator. A plain data value that does not
  // match a suspicious shape is only not-detected, not safe or trusted.
  assert.doesNotThrow(() => assertNoSecrets({ synthetic: true, sample: [synthetic.unsafe, "-1", synthetic.huge, synthetic.reserved] }));
  assert.throws(() => assertNoSecrets({ synthetic: true, sample: Number.POSITIVE_INFINITY }));
});
