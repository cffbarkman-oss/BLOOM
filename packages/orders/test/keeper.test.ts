import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyState, tick } from "../src/keeper.js";
import type { Order } from "../src/orders.js";

function order(id: string, overrides: Partial<Order> = {}): Order {
  return {
    id,
    mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    side: "buy",
    sizeLamports: 1_000_000n,
    trigger: { kind: "immediate" },
    settings: { slippageBps: 300, priorityLamports: 1_000n },
    createdAt: 1_000,
    status: "open",
    ...overrides,
  };
}

test("a tick fires immediate orders and counts the rest as waiting", () => {
  const result = tick(
    [order("a"), order("b", { trigger: { kind: "time", at: 5_000 } })],
    { now: 1_100 },
    emptyState(),
  );
  assert.equal(result.fired.length, 1);
  assert.equal(result.fired[0]?.order.id, "a");
  assert.equal(result.waiting, 1);
});

test("fired orders are reported in creation order, then by id", () => {
  const result = tick(
    [order("c", { createdAt: 2_000 }), order("b", { createdAt: 1_000 }), order("a", { createdAt: 1_000 })],
    { now: 3_000 },
    emptyState(),
  );
  assert.deepEqual(result.fired.map((f) => f.order.id), ["a", "b", "c"]);
});

test("expired orders are reported separately from fires", () => {
  const result = tick([order("old", { expiresAt: 1_050 })], { now: 1_100 }, emptyState());
  assert.equal(result.fired.length, 0);
  assert.equal(result.expired.length, 1);
  assert.equal(result.expired[0]?.order.id, "old");
});

test("closed orders are skipped entirely", () => {
  const result = tick([order("done", { status: "fired" })], { now: 1_100 }, emptyState());
  assert.equal(result.fired.length, 0);
  assert.equal(result.waiting, 0);
});

test("a trailing stop carries its high-water mark across ticks", () => {
  const stop = order("t", { side: "sell", positionId: "p-1", trailing: { distanceBps: 1_000 } });

  const first = tick([stop], { now: 1_100, price: 10 }, emptyState());
  assert.equal(first.fired.length, 0);
  assert.equal(first.state.trailing["t"]?.highWater, 10);

  const second = tick([stop], { now: 1_200, price: 12 }, first.state);
  assert.equal(second.state.trailing["t"]?.highWater, 12);
  assert.equal(second.fired.length, 0);

  const third = tick([stop], { now: 1_300, price: 10.7 }, second.state);
  assert.equal(third.fired.length, 1);
  assert.match(third.fired[0]?.evaluation.reason ?? "", /trailing stop/);
});

test("a trailing stop without a price waits rather than firing", () => {
  const stop = order("t", { trailing: { distanceBps: 1_000 } });
  const result = tick([stop], { now: 1_100 }, emptyState());
  assert.equal(result.fired.length, 0);
  assert.equal(result.waiting, 1);
  assert.equal(result.state.trailing["t"], undefined);
});

test("a trailing order does not also fire its base trigger", () => {
  // an immediate sell with a trailing stop must not execute on the first tick
  const stop = order("t", { side: "sell", positionId: "p-1", trailing: { distanceBps: 1_000 } });
  const result = tick([stop], { now: 1_100, price: 10 }, emptyState());
  assert.equal(result.fired.length, 0);
  assert.equal(result.waiting, 1);
});

test("the state object is not mutated in place", () => {
  const stop = order("t", { trailing: { distanceBps: 500 } });
  const initial = emptyState();
  tick([stop], { now: 1_100, price: 8 }, initial);
  assert.deepEqual(initial.trailing, {});
});

test("a tick with no orders is a no-op that preserves state", () => {
  const state = { trailing: { x: { highWater: 5, distanceBps: 100 } } };
  const result = tick([], { now: 1_100 }, state);
  assert.deepEqual(result.state, state);
  assert.equal(result.waiting, 0);
});

test("AUD-045: expiry wins before trailing price and state updates", () => {
  const stop = order("t", { expiresAt: 1050, trailing: { distanceBps: 100 } });
  for (const price of [undefined, 1]) {
    const result = tick([stop], { now: 1100, price }, emptyState());
    assert.equal(result.expired.length, 1);
    assert.equal(result.fired.length, 0);
    assert.deepEqual(result.state, emptyState());
  }
});

test("AUD-047: explicit price age bounds apply before firing or changing trailing state", () => {
  const settings = { slippageBps: 0, priorityLamports: 0n, maxPriceAgeSeconds: 10 };
  const limit = order("limit", { trigger: { kind: "price", op: "above", price: 1 }, settings });
  const trailing = order("trail", { trailing: { distanceBps: 100 }, settings });
  for (const priceObservedAt of [undefined, 89, 101]) {
    const result = tick([limit, trailing], { now: 100, price: 2, priceSlot: 3, priceObservedAt }, emptyState());
    assert.equal(result.waiting, 2);
    assert.deepEqual(result.state, emptyState());
  }
  const recovered = tick([limit, trailing], { now: 100, price: 2, priceSlot: 3, priceObservedAt: 90 }, emptyState());
  assert.equal(recovered.fired[0]?.order.id, "limit");
  assert.equal(recovered.state.trailing.trail?.highWater, 2);
});
