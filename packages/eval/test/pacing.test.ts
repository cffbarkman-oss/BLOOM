import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_PACING, RateBudget, acquire, pacingDelayMs } from "../src/pacing.js";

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

const HOUR_MS = 3_600_000;

test("BUG-12: after a backwards clock step the budget refills within 60 seconds", () => {
  const budget = new RateBudget(2);
  assert.equal(budget.take(HOUR_MS), true);
  assert.equal(budget.take(HOUR_MS + 1_000), true);
  // The clock steps back one hour. Both requests still count, as if sent at the step.
  assert.equal(budget.take(0), false);
  assert.equal(budget.take(59_999), false);
  assert.equal(budget.take(60_000), true);
  assert.equal(budget.take(60_000), true);
  assert.equal(budget.take(60_000), false);
});

test("BUG-12: a backwards step never lets a second full batch through", () => {
  const budget = new RateBudget(3);
  for (let sent = 0; sent < 3; sent += 1) assert.equal(budget.take(HOUR_MS), true);
  for (const nowMs of [HOUR_MS - 1, HOUR_MS - 60_000, HOUR_MS - 60_001, 0, -HOUR_MS]) {
    assert.equal(budget.take(nowMs), false, `granted at ${nowMs}`);
  }
  // Each step restarted the wait, so the last one decides when the window frees.
  assert.equal(budget.take(-HOUR_MS + 59_999), false);
  assert.equal(budget.take(-HOUR_MS + 60_000), true);
});

test("BUG-12: a step moves only the stamps ahead of the clock and keeps the older ones on schedule", () => {
  const budget = new RateBudget(3);
  assert.equal(budget.take(0), true);
  assert.equal(budget.take(40_000), true);
  // Back to 10 s: the stamp at 40 s becomes 10 s, the stamp at 0 s stays, and this request is granted.
  assert.equal(budget.take(10_000), true);
  assert.equal(budget.take(59_999), false);
  assert.equal(budget.take(60_000), true);
  assert.equal(budget.take(69_999), false);
  assert.equal(budget.take(70_000), true);
  assert.equal(budget.take(70_000), true);
  assert.equal(budget.take(70_000), false);
});

test("BUG-12: a refused clock reading does not move the recorded stamps", () => {
  const budget = new RateBudget(1);
  assert.equal(budget.take(100_000), true);
  assert.throws(() => budget.take(Number.NEGATIVE_INFINITY), RangeError);
  assert.throws(() => budget.take(-(2 ** 53)), RangeError);
  assert.equal(budget.take(159_999), false);
  assert.equal(budget.take(160_000), true);
});

test("BUG-12: acquire is granted 60 seconds after a one hour backwards step", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const budget = new RateBudget(1);
  assert.equal(budget.take(HOUR_MS), true);
  let nowMs = 0;
  let granted = false;
  const waiting = acquire(budget, () => nowMs).then(() => { granted = true; });
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  await settle();
  // Bounded: a stalled budget then fails the assert below and cannot hang the run.
  while (!granted && nowMs < 120_000) {
    nowMs += 1_000;
    t.mock.timers.tick(1_000);
    await settle();
  }
  assert.equal(granted, true, "acquire was still waiting two minutes after the step");
  assert.equal(nowMs, 60_000);
  await waiting;
});
