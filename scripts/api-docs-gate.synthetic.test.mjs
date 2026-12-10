import assert from "node:assert/strict";
import { test } from "node:test";
import { GATES } from "./check-all.mjs";

test("api-docs drift and changelog checks are registered once after the OpenAPI compatibility gate", () => {
  const expected = [
    ["api-docs", ["node", "scripts/gen-api-docs.mjs", "--check"]],
    ["api-changelog", ["node", "scripts/gen-api-changelog.mjs", "--check"]],
    ["api-docs selftests", ["node", "--test", "--test-reporter=tap", "scripts/gen-api-docs.synthetic.test.mjs", "scripts/gen-api-changelog.synthetic.test.mjs", "scripts/api-docs-gate.synthetic.test.mjs"]],
  ];
  const compatibilityIndex = GATES.findIndex(([name]) => name === "OpenAPI contract");
  assert.ok(compatibilityIndex >= 0);
  for (const gate of expected) {
    assert.deepEqual(GATES.filter(([name]) => name === gate[0]), [gate]);
    assert.ok(GATES.findIndex(([name]) => name === gate[0]) > compatibilityIndex);
  }
});
