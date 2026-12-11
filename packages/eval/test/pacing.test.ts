import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_PACING, RateBudget, pacingDelayMs } from "../src/pacing.js";

test("delay stays within base and base plus jitter", () => {
  for (const value of [0, 0.25, 0.5, 1]) {
    const delay = pacingDelayMs({ baseMs: 1000, jitterMs: 500, maxPerMinute: 20 }, () => value);
    assert.equal(delay >= 1000 && delay <= 1500, true);
  }
});

test("the budget grants at most N requests in a 60 second window and refills after it", () => {
  const budget = new RateBudget(3);
  assert.equal(budget.take(0), true);
  assert.equal(budget.take(1_000), true);
  assert.equal(budget.take(2_000), true);
  assert.equal(budget.take(3_000), false);
  assert.equal(budget.take(61_000), true);
});

test("a negative delay is refused rather than silently negative", () => {
  assert.throws(() => pacingDelayMs({ baseMs: -1, jitterMs: 0, maxPerMinute: 20 }), /negative/);
  assert.throws(() => new RateBudget(0), /positive integer/);
});

test("the defaults are a policy, not an accident", () => {
  assert.equal(DEFAULT_PACING.maxPerMinute, 20);
  assert.equal(DEFAULT_PACING.baseMs, 1200);
});
