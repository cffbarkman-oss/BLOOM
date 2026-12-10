import assert from "node:assert/strict";
import { test } from "node:test";
import { OrderError, evaluate, evaluateTrailing, usablePrice, validateOrder, type Order } from "../src/orders.js";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const OTHER_MINT = "So11111111111111111111111111111111111111112";

function order(overrides: Partial<Order> = {}): Order {
  return {
    id: "o-1",
    mint: MINT,
    side: "buy",
    sizeLamports: 1_000_000n,
    trigger: { kind: "immediate" },
    settings: { slippageBps: 300, priorityLamports: 1_000n },
    createdAt: 1_000,
    status: "open",
    ...overrides,
  };
}

test("an immediate order fires at once", () => {
  assert.deepEqual(evaluate(order(), { mint: MINT, now: 1_100 }), { decision: "fire", reason: "immediate order" });
  // CLAUDE-execution-003: not on an input for another mint, and not on one that names no mint
  assert.deepEqual(evaluate(order(), { mint: OTHER_MINT, now: 1_100 }), {
    decision: "refuse",
    reason: "market input is for mint " + OTHER_MINT + ", not this order's mint",
  });
  for (const mint of [undefined, "", 7]) {
    assert.deepEqual(evaluate(order(), { now: 1_100, mint } as never), { decision: "refuse", reason: "market input names no mint" });
  }
  assert.equal(evaluate(order({ mint: "" }), { mint: "", now: 1_100 }).decision, "refuse");
});

test("a price trigger fires only when the price crosses it", () => {
  const below = order({ trigger: { kind: "price", op: "below", price: 2 } });
  assert.equal(evaluate(below, { mint: MINT, now: 1_100, price: 2.5 }).decision, "wait");
  assert.equal(evaluate(below, { mint: MINT, now: 1_100, price: 1.99 }).decision, "fire");

  const above = order({ trigger: { kind: "price", op: "above", price: 2 } });
  assert.equal(evaluate(above, { mint: MINT, now: 1_100, price: 1.5 }).decision, "wait");
  assert.equal(evaluate(above, { mint: MINT, now: 1_100, price: 2.01 }).decision, "fire");

  // CLAUDE-execution-003: the same crossing prices, observed for another mint, decide nothing
  assert.equal(evaluate(below, { mint: OTHER_MINT, now: 1_100, price: 1.99 }).decision, "refuse");
  assert.equal(evaluate(above, { mint: OTHER_MINT, now: 1_100, price: 2.01 }).decision, "refuse");
  assert.equal(usablePrice(below, { mint: MINT, now: 1_100, price: 1.99 }), true);
  assert.equal(usablePrice(below, { mint: OTHER_MINT, now: 1_100, price: 1.99 }), false);
  assert.equal(usablePrice(below, { now: 1_100, price: 1.99 } as never), false);
});

test("a price trigger with no price waits rather than guessing", () => {
  const result = evaluate(order({ trigger: { kind: "price", op: "below", price: 2 } }), { mint: MINT, now: 1_100 });
  assert.equal(result.decision, "wait");
  assert.match(result.reason, /no price/);
});

test("an event trigger fires only for an event after the order existed", () => {
  const snipe = order({ trigger: { kind: "event", event: "migration" }, createdAt: 1_000 });
  assert.equal(evaluate(snipe, { mint: MINT, now: 1_100 }).decision, "wait");
  assert.equal(
    evaluate(snipe, { mint: MINT, now: 1_100, lastEvent: { kind: "migration", at: 900 } }).decision,
    "wait",
  );
  const fired = evaluate(snipe, { mint: MINT, now: 1_100, lastEvent: { kind: "migration", at: 1_050 } });
  assert.equal(fired.decision, "fire");
  assert.match(fired.reason, /migration observed/);
  // CLAUDE-execution-003: another mint's migration is not this order's migration
  const foreign = evaluate(snipe, { mint: OTHER_MINT, now: 1_100, lastEvent: { kind: "migration", at: 1_050 } });
  assert.equal(foreign.decision, "refuse");
  // research-02 F5: the runner's keeper input always says migrationSupport "unsupported"
  // (packages/runner/src/market.ts), so the same migration, after the order existed, must not fire it there.
  const unobservable = {
    mint: MINT, now: 1_100, migrationSupport: "unsupported" as const, lastEvent: { kind: "migration" as const, at: 1_050 },
  };
  assert.deepEqual(evaluate(snipe, unobservable), { decision: "wait", reason: "market source cannot observe verified migration" });
  // expiry is still decided before the gate, and the gate holds only migration orders
  assert.equal(evaluate({ ...snipe, expiresAt: 1_050 }, unobservable).decision, "expire");
  const graduation = order({ trigger: { kind: "event", event: "graduation" } });
  assert.deepEqual(evaluate(graduation, { ...unobservable, lastEvent: { kind: "graduation", at: 1_050 } }), {
    decision: "fire", reason: "graduation observed",
  });
});

test("the wrong event kind does not fire", () => {
  const snipe = order({ trigger: { kind: "event", event: "graduation" } });
  assert.equal(
    evaluate(snipe, { mint: MINT, now: 1_100, lastEvent: { kind: "migration", at: 1_050 } }).decision,
    "wait",
  );
});

test("a time trigger fires at or after its moment", () => {
  const scheduled = order({ trigger: { kind: "time", at: 2_000 } });
  assert.equal(evaluate(scheduled, { mint: MINT, now: 1_999 }).decision, "wait");
  assert.equal(evaluate(scheduled, { mint: MINT, now: 2_000 }).decision, "fire");
  assert.equal(evaluate(scheduled, { mint: OTHER_MINT, now: 2_000 }).decision, "refuse");
});

test("expiry wins over every trigger", () => {
  const expiring = order({ expiresAt: 1_500 });
  const result = evaluate(expiring, { mint: MINT, now: 1_501 });
  assert.equal(result.decision, "expire");
  // ...but not over the mint binding: another mint's input does not even expire this order
  assert.equal(evaluate(expiring, { mint: OTHER_MINT, now: 1_501 }).decision, "refuse");
});

test("a closed order is not re-evaluated", () => {
  assert.equal(evaluate(order({ status: "fired" }), { mint: MINT, now: 1_100 }).decision, "cancelled");
  assert.equal(evaluate(order({ status: "fired" }), { mint: OTHER_MINT, now: 1_100 }).decision, "cancelled");
});

test("validation refuses impossible orders", () => {
  assert.throws(() => validateOrder(order({ sizeLamports: 0n })), OrderError);
  assert.throws(() => validateOrder(order({ settings: { slippageBps: 20_000, priorityLamports: 1n } })), /slippage/);
  assert.throws(() => validateOrder(order({ trigger: { kind: "price", op: "below", price: 0 } })), /positive price/);
  assert.throws(
    () => validateOrder(order({ positionId: "p-1", side: "buy" })),
    /protective orders belong to sells/,
  );
  assert.doesNotThrow(() => validateOrder(order({ positionId: "p-1", side: "sell" })));
});

test("a trailing stop tracks its high water mark and fires on the drawdown", () => {
  let state = { highWater: 10, distanceBps: 1_000 };
  let result = evaluateTrailing(state, 12);
  state = result.updated;
  assert.equal(result.fire, false);
  assert.equal(state.highWater, 12);

  result = evaluateTrailing(state, 11);
  assert.equal(result.fire, false);

  result = evaluateTrailing(state, 10.5);
  assert.equal(result.fire, true);
});

test("AUD-046: invalid prices preserve the last valid high water", () => {
  const state = { highWater: 12, distanceBps: 1000 };
  for (const price of [NaN, Infinity, 0, -1]) {
    assert.deepEqual(evaluateTrailing(state, price), { updated: state, fire: false });
  }
  for (const highWater of [Infinity, NaN, -1, 0]) {
    const corrupt = { ...state, highWater };
    assert.deepEqual(evaluateTrailing(corrupt, 9), { updated: corrupt, fire: false });
  }
  assert.equal(evaluateTrailing(state, 9).fire, true);
});

test("AUD-052: numeric settings and timestamp domains are validated", () => {
  for (const overrides of [
    { settings: { slippageBps: 0.1, priorityLamports: 0n } }, { settings: { slippageBps: 0, priorityLamports: -1n } },
    { trigger: { kind: "price" as const, op: "above" as const, price: NaN } },
    { expiresAt: 999 }, { createdAt: Infinity }, { trailing: { distanceBps: 0 } },
  ]) assert.throws(() => validateOrder(order(overrides)), OrderError);
});

test("AUD-047: price-dependent order admission requires an explicit freshness limit", () => {
  for (const candidate of [order({ trailing: { distanceBps: 100 } }),
    order({ trigger: { kind: "price", op: "above", price: 2 } })]) {
    assert.throws(() => validateOrder(candidate), /maximum price age/);
    validateOrder({ ...candidate, settings: { ...candidate.settings, maxPriceAgeSeconds: 0 } });
  }
});
