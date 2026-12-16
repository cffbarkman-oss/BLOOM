// CLAUDE-execution-003: tick() evaluated every order against one price with no mint binding.
// Uses only the repository's own snapshot builder, with synthetic events for mint A.
//
// Fixed by queue item `exec-01-keeper-market-mint`: `Market` and `MarketSnapshot` carry the mint
// they were observed for, `marketFromStore` sets it, and `tick` / `evaluate` / `usablePrice` refuse
// an order for any other mint. The first test is the review's reproduction, carried unchanged
// apart from the removed `todo`; the gated copies of these checks live in
// packages/orders/test/keeper.test.ts, orders.test.ts and packages/integration (scenario.ts).
//
// The same failure reached through the unit (post-merge Fable review of #48, H1): the snapshot took
// the last trade of the mint from any pool and quote asset. Fixed by queue item
// `exec-02-keeper-quote-binding`: the snapshot carries the quote mint, venue and pool of the trade
// it used, a price-dependent order records the quote it was set against, and the keeper refuses
// and reports a price from any other quote mint, venue or pool. The last two tests reproduce that
// through the snapshot builder; the gated copies live in keeper.test.ts, orders.test.ts,
// packages/runner/test/market.test.ts and scenario.ts.
//
// Run from the repository root after `npm run build`:
//   node --test review-tests/execution/CLAUDE-execution-003.review.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyState, tick } from "../../packages/orders/dist/src/index.js";
import { marketFromStore } from "../../packages/runner/dist/src/market.js";

const QUOTE = { quoteMint: "SYNTHETIC-quote-sol", venue: "synthetic", pool: "SYNTHETIC-pool-A" };
const trade = (signature, slot, price, overrides = {}) => ({
  id: signature + ":0", signature, kind: "trade", source: QUOTE.venue, mint: "SYNTHETIC-mint-A", pool: QUOTE.pool,
  slot, index: 0, blockTime: 99 + slot, payload: { price, quoteMint: QUOTE.quoteMint }, ...overrides,
});
const events = [trade("SYNTHETIC", 1, 0.001)];
const stopLoss = (mint, quote = QUOTE) => ({
  id: "stop-" + mint, mint, side: "sell", sizeLamports: 1n, status: "open", createdAt: 1,
  trigger: { kind: "price", op: "below", price: 5 },
  settings: { slippageBps: 100, priorityLamports: 0n, maxPriceAgeSeconds: 60 }, quote,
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

test("CLAUDE-execution-003 (H1): another quote asset's or pool's print for the same mint does not fire the stop", () => {
  // The review's probe: a stop "below 5" (here, against SOL on pool A) and a later print for the same mint
  // in another quote asset, or on another pool, that crosses it. Both used to fire it.
  for (const [overrides, reason] of [
    [{ payload: { price: 1, quoteMint: "SYNTHETIC-quote-usdc" } },
      "price quote asset is SYNTHETIC-quote-usdc, not this order's quote asset SYNTHETIC-quote-sol"],
    [{ pool: "SYNTHETIC-pool-B", payload: { price: 1, quoteMint: QUOTE.quoteMint } },
      "price pool is SYNTHETIC-pool-B, not this order's pool SYNTHETIC-pool-A"],
    [{ pool: undefined, payload: { price: 1 } }, "price quote asset unknown: the market input does not name the quote asset of its price"],
  ]) {
    const store = { all: () => [trade("a", 1, 10), trade("b", 2, 1, overrides)] };
    const market = marketFromStore(store, "SYNTHETIC-mint-A", 101);
    assert.equal(market.price, 1);
    const result = tick([stopLoss("SYNTHETIC-mint-A")], market, emptyState());
    assert.deepEqual(result.fired, [], "fired on " + reason + ": " + result.fired[0]?.evaluation.reason);
    assert.deepEqual(result.refused.map((r) => r.evaluation.reason), [reason]);
    // the order's own market is still read: built for its binding, the snapshot holds pool A's price of 10
    const own = marketFromStore(store, "SYNTHETIC-mint-A", 101, QUOTE);
    assert.equal(own.price, 10);
    assert.deepEqual(tick([stopLoss("SYNTHETIC-mint-A")], own, emptyState()).waiting.map((w) => w.evaluation.state), ["not-met"]);
  }
});

test("CLAUDE-execution-003 (H1): a second pool's print never moves a trailing stop's high-water mark", () => {
  // The review's probe: a 1000 bps trailing stop saw 30, then 150 on another pool, then 30 again. The 150
  // print moved the high-water mark for good, and the stop fired on the next normal print.
  const all = [trade("a", 1, 30), trade("b", 2, 150, { pool: "SYNTHETIC-pool-B" }), trade("c", 3, 30)];
  const stop = { ...stopLoss("SYNTHETIC-mint-A"), id: "trail", trigger: { kind: "immediate" }, trailing: { distanceBps: 1_000 } };
  let state = emptyState();
  const fired = [];
  for (const now of [100, 101, 102]) {
    const result = tick([stop], marketFromStore({ all: () => all }, "SYNTHETIC-mint-A", now), state);
    fired.push(...result.fired.map((f) => f.evaluation.reason));
    state = result.state;
  }
  assert.deepEqual(fired, [], "fired on a mark another pool set");
  assert.equal(state.trailing.trail.highWater, 30);
});
