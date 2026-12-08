// CLAUDE-execution-003: tick() evaluates every order against one price with no mint binding.
// Uses only the repository's own snapshot builder, with synthetic events for mint A.
//
// STILL OPEN after the review-fix batch `rf-execution`: this test is carried unchanged from the
// review and still fails, so it is marked todo rather than deleted. A required `mint` on `Market`
// and on `MarketSnapshot` cannot land without changing callers and tests the batch was not
// allowed to touch: packages/orders/test/keeper.test.ts and orders.test.ts (every market literal,
// including the pinned AUD-045 test), packages/runner/test/market.test.ts (it compares the whole
// snapshot) and packages/integration/src/scenario.ts. Remove the todo with that fix.
import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyState, tick } from "../../packages/orders/dist/src/index.js";
import { marketFromStore } from "../../packages/runner/dist/src/market.js";

test("CLAUDE-execution-003: mint A's price must not fire mint B's stop-loss", { todo: "open: needs files outside the rf-execution areas" }, () => {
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
