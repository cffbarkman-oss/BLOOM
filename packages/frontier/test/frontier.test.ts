import assert from "node:assert/strict";
import test from "node:test";
import { FrontierPendingError, frontierDeny, isFrontierPending } from "../src/index.js";

test("pending error carries a stable item, site and blocking question", () => {
  const error = new FrontierPendingError("F3", "synthetic-consent");
  assert.ok(error instanceof Error);
  assert.ok(isFrontierPending(error));
  assert.equal(error.name, "NotImplementedError");
  assert.equal(error.message, "TODO(frontier: F3)");
  assert.equal(error.item, "F3");
  assert.equal(error.site, "synthetic-consent");
  assert.equal(error.question, "Q03");
  assert.equal(new FrontierPendingError("F15", "synthetic-payment", "Q06").question, "Q06");
  assert.equal(new FrontierPendingError("F17", "synthetic-review").question, undefined);
});

test("frontier detection rejects unrelated errors and lookalike values", () => {
  const actual = new FrontierPendingError("F4", "synthetic-reconciliation");
  const unrelated = new Error(actual.message);
  unrelated.name = actual.name;
  for (const value of [undefined, null, actual.message, unrelated, { ...actual }, 42]) {
    assert.equal(isFrontierPending(value), false);
  }
});

test("frontier guard always denies and reports the item and supplied reason", () => {
  assert.deepEqual(frontierDeny("F4"), { allowed: false, reason: "TODO(frontier: F4)" });
  assert.deepEqual(frontierDeny("F3", "consent not implemented"), {
    allowed: false, reason: "TODO(frontier: F3): consent not implemented",
  });
});

// The legacy precise cashback unit is implemented under a different denominator
// than its name suggests. Do not reinterpret existing amounts or change rewards
// while the fee/reward boundary remains protected.
test.todo("TODO(frontier: F16) AUD-112: agree precise legacy centi-bps terminology and explicit unit representation before any reward-unit migration");
