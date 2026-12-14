// CLAUDE-execution-003: tick() evaluated every order against one price with no mint binding.
// Uses only the repository's own snapshot builder, with synthetic events for mint A.
//
// Fixed by queue item `exec-01-keeper-market-mint`: `Market` and `MarketSnapshot` carry the mint
// they were observed for, `marketFromStore` sets it, and `tick` / `evaluate` / `usablePrice` refuse
// an order for any other mint. The first test is the review's reproduction, carried unchanged
// apart from the removed `todo`; the gated copies of these checks live in
// packages/orders/test/keeper.test.ts, orders.test.ts and packages/integration (scenario.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyState, tick } from "../../packages/orders/dist/src/index.js";
import { marketFromStore } from "../../packages/runner/dist/src/market.js";

const events = [{
  id: "SYNTHETIC:0", signature: "SYNTHETIC", kind: "trade", source: "synthetic", mint: "SYNTHETIC-mint-A",
  slot: 1, index: 0, blockTime: 100, payload: { price: 0.001 },
}];
const stopLoss = (mint) => ({
  id: "stop-" + mint, mint, side: "sell", sizeLamports: 1n, status: "open", createdAt: 1,
  trigger: { kind: "price", op: "below", price: 5 },
  settings: { slippageBps: 100, priorityLamports: 0n, maxPriceAgeSeconds: 60 },
});

test("CLAUDE-execution-003: mint A's price must not fire mint B's stop-loss", () => {
  const market = marketFromStore({ all: () => events }, "SYNTHETIC-mint-A", 100);
  assert.equal(market.price, 0.001);

  const stopLossOnB = stopLoss("SYNTHETIC-mint-B");
  const result = tick([stopLossOnB], market, emptyState());

  assert.equal(result.fired.length, 0, "fired on another mint's price: " + result.fired[0]?.evaluation.reason);
});

test("CLAUDE-execution-003: the snapshot names its mint and the keeper reports the refusal", () => {
  const market = marketFromStore({ all: () => events }, "SYNTHETIC-mint-A", 100);
  assert.equal(market.mint, "SYNTHETIC-mint-A");

  const result = tick([stopLoss("SYNTHETIC-mint-B"), stopLoss("SYNTHETIC-mint-A")], market, emptyState());
  assert.deepEqual(result.fired.map((f) => f.order.id), ["stop-SYNTHETIC-mint-A"], "the same mint still fires");
  assert.deepEqual(result.refused.map((r) => r.order.id), ["stop-SYNTHETIC-mint-B"]);
  assert.equal(result.refused[0].evaluation.decision, "refuse");
  assert.deepEqual(result.waiting, []);
  assert.deepEqual(result.expired, []);
});

test("CLAUDE-execution-003: a snapshot built for an empty mint is refused for every order", () => {
  const market = marketFromStore({ all: () => events }, "", 100);
  const result = tick([stopLoss("SYNTHETIC-mint-A"), stopLoss("")], market, emptyState());
  assert.deepEqual(result.fired, []);
  assert.equal(result.refused.length, 2);
});
