// CLAUDE-execution-003: tick() evaluates every order against one price with no mint binding.
// Uses only the repository's own snapshot builder, with synthetic events for mint A.
import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyState, tick } from "../../packages/orders/dist/src/index.js";
import { marketFromStore } from "../../packages/runner/dist/src/market.js";

test("CLAUDE-execution-003: mint A's price must not fire mint B's stop-loss", () => {
  const events = [{
    id: "SYNTHETIC:0", signature: "SYNTHETIC", kind: "trade", source: "synthetic", mint: "SYNTHETIC-mint-A",
    slot: 1, index: 0, blockTime: 100, payload: { price: 0.001 },
  }];
  const market = marketFromStore({ all: () => events }, "SYNTHETIC-mint-A", 100);
  assert.equal(market.price, 0.001);

  const stopLossOnB = {
    id: "stop-B", mint: "SYNTHETIC-mint-B", side: "sell", sizeLamports: 1n, status: "open", createdAt: 1,
    trigger: { kind: "price", op: "below", price: 5 },
    settings: { slippageBps: 100, priorityLamports: 0n, maxPriceAgeSeconds: 60 },
  };
  const result = tick([stopLossOnB], market, emptyState());

  assert.equal(result.fired.length, 0, "fired on another mint's price: " + result.fired[0]?.evaluation.reason);
});
