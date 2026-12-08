// CLAUDE-execution-009: after the first tick the keeper took a trailing stop's distance from its
// own carried state, not from the order, so a stop the user tightened stayed on the old, looser
// distance while the fire reason printed the new one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyState, tick } from "../../packages/orders/dist/src/index.js";

const MINT = "SYNTHETIC-mint";
const stop = (distanceBps) => ({
  id: "trail", mint: MINT, side: "sell", positionId: "SYNTHETIC-position", sizeLamports: 1n,
  status: "open", createdAt: 1, trigger: { kind: "immediate" }, trailing: { distanceBps },
  settings: { slippageBps: 100, priorityLamports: 0n },
});

test("CLAUDE-execution-009: a tightened trailing stop applies from the next tick", () => {
  const first = tick([stop(5_000)], { mint: MINT, now: 10, price: 100 }, emptyState());
  assert.equal(first.fired.length, 0);
  assert.deepEqual(first.state.trailing.trail, { highWater: 100, distanceBps: 5_000 });

  // The user tightens the stop to 5%. A 10% fall from the peak must now fire it.
  const second = tick([stop(500)], { mint: MINT, now: 20, price: 90 }, first.state);
  assert.equal(second.fired.length, 1, "the keeper is still using the old 50% distance");
  assert.equal(second.fired[0].evaluation.reason, "trailing stop: price 90 fell 500 bps below the high-water mark 100");
  assert.deepEqual(second.state.trailing.trail, { highWater: 100, distanceBps: 500 });
  // The carried state is not edited in place.
  assert.deepEqual(first.state.trailing.trail, { highWater: 100, distanceBps: 5_000 });
});

test("CLAUDE-execution-009: a loosened trailing stop stops firing, and the peak is kept", () => {
  const first = tick([stop(500)], { mint: MINT, now: 10, price: 100 }, emptyState());
  const second = tick([stop(5_000)], { mint: MINT, now: 20, price: 90 }, first.state);
  assert.equal(second.fired.length, 0);
  assert.equal(second.waiting, 1);
  assert.deepEqual(second.state.trailing.trail, { highWater: 100, distanceBps: 5_000 });
  // Back to 5%: the peak of 100 was never lost, so 95 is the stop level again.
  assert.equal(tick([stop(500)], { mint: MINT, now: 30, price: 95.1 }, second.state).fired.length, 0);
  assert.equal(tick([stop(500)], { mint: MINT, now: 30, price: 95 }, second.state).fired.length, 1);
});

test("CLAUDE-execution-009: state written by an earlier keeper follows the order too", () => {
  const carried = { trailing: { trail: { highWater: 100, distanceBps: 5_000 } } };
  assert.equal(tick([stop(500)], { mint: MINT, now: 10, price: 94 }, carried).fired.length, 1);
  assert.equal(tick([stop(500)], { mint: MINT, now: 10, price: 96 }, carried).fired.length, 0);
});

test("CLAUDE-execution-009: an unchanged trailing stop behaves as before", () => {
  const first = tick([stop(1_000)], { mint: MINT, now: 10, price: 10 }, emptyState());
  const second = tick([stop(1_000)], { mint: MINT, now: 20, price: 12 }, first.state);
  assert.equal(second.state.trailing.trail.highWater, 12);
  assert.equal(second.fired.length, 0);
  const third = tick([stop(1_000)], { mint: MINT, now: 30, price: 10.8 }, second.state);
  assert.equal(third.fired.length, 1);
  assert.match(third.fired[0].evaluation.reason, /fell 1000 bps below the high-water mark 12$/);
});
